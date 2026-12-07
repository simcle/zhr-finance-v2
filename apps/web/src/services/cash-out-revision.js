import { transactionNumberErrorMessage } from './transaction-number-errors.js';
export { transactionNumberErrorMessage };
import { apiRequest, ApiError } from './api.js';
import { getFinancialTransaction, getFinancialTransactionLedger } from './financial-transactions.js';
const ID = /^[a-f0-9]{24}$/;
const KEY = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const operations = ['REVERSE_CASH_OUT', 'CORRECT_CASH_OUT'];
const invalid = () => { throw new ApiError(502, 'INVALID_RESPONSE', 'Respons revisi Cash Out tidak valid.'); };
const object = v => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const exact = (v, keys) => object(v) && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k)) && Reflect.ownKeys(v).every(k => keys.includes(k) && Object.getOwnPropertyDescriptor(v,k).enumerable && Object.hasOwn(Object.getOwnPropertyDescriptor(v,k),'value'));
const positive = v => Number.isSafeInteger(v) && v > 0;
const money = v => Number.isSafeInteger(v) && v >= 0;
const id = v => typeof v === 'string' && ID.test(v);
const date = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
export { cashOutRevisionCapability } from './cash-out-revision-capability.js';
export function cashOutRevisionEligible(user, transaction, available) {
    return available === true && user?.role === 'ADMIN' && user.status === 'ACTIVE' && id(user.id) &&
        transaction?.type === 'CASH_OUT' && transaction.status === 'POSTED' && typeof transaction.transactionNo === 'string' && !!transaction.transactionNo.trim() && date(transaction.transactionAt) && date(transaction.postedAt) && (transaction.description == null || typeof transaction.description === 'string' && transaction.description.length <= 500) && id(transaction.id) && positive(transaction.amount) && id(transaction.accountId) && id(transaction.allocationId) &&
        (transaction.resolutionState === 'NONE' || transaction.resolutionState === undefined && ['correctionTransactionId','compensationTransactionId','reversesTransactionId','replacementTransactionId','operation','reason'].every(k => transaction[k] === undefined)) &&
        ['compensationTransactionId','reversesTransactionId','replacementTransactionId','operation','reason'].every(k => transaction[k] === undefined) &&
        (transaction.correctionTransactionId === undefined || id(transaction.correctionTransactionId)) &&
        (transaction.category === undefined || transaction.category === (transaction.correctionTransactionId ? 'replacementDebit' : 'ordinaryCashOut'));
}
export function correctedCashOutRupiah(raw) {
    if (typeof raw !== 'string' || !/^\d{1,16}$/.test(raw)) return null;
    const amount = BigInt(raw);return amount > 0n && amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : null;
}
export function normalizeCashOutRevisionIntent(value, posting = false) {
    const correct = value?.operation === 'CORRECT_CASH_OUT';
    if (!exact(value,['sourceId','operation','reason',...(correct?['correctedAmount']:[]),...(posting?['idempotencyKey']:[])]) ||
        !id(value.sourceId) || !operations.includes(value.operation) || typeof value.reason !== 'string' || !value.reason.trim() || value.reason.trim().length > 500 ||
        correct && !positive(value.correctedAmount) || posting && (typeof value.idempotencyKey !== 'string' || !KEY.test(value.idempotencyKey))) throw new TypeError('Invalid Cash Out revision intent');
    return Object.freeze({sourceId:value.sourceId,operation:value.operation,reason:value.reason.trim(),...(correct?{correctedAmount:value.correctedAmount}:{}),...(posting?{idempotencyKey:value.idempotencyKey.toLowerCase()}:{})});
}
const baseKeys = ['operation','originalTransactionId','reason','originalAmount','correctedAmount','netChange'];
function base(value,intent) {
    if (!object(value) || value.operation !== intent.operation || value.originalTransactionId !== intent.sourceId || value.reason !== intent.reason || !positive(value.originalAmount) ||
        (intent.operation === 'CORRECT_CASH_OUT' ? value.correctedAmount !== intent.correctedAmount || value.correctedAmount === value.originalAmount : value.correctedAmount !== null) ||
        !Number.isSafeInteger(value.netChange) || BigInt(value.netChange) !== BigInt(value.originalAmount)-BigInt(value.correctedAmount??0)) invalid();
    return Object.fromEntries(baseKeys.map(k=>[k,value[k]]));
}
export function cashOutRevisionReceipt(value,request) {
    const intent=normalizeCashOutRevisionIntent(request,true),correct=intent.operation==='CORRECT_CASH_OUT';
    if (!exact(value,[...baseKeys,'reversalTransactionId','replacementTransactionId','postedBy','postedAt','resolutionState','replayed'])) invalid();
    const result=base(value,intent);
    if (!id(value.reversalTransactionId)||!id(value.postedBy)||!date(value.postedAt)||typeof value.replayed!=='boolean'||value.resolutionState!==(correct?'CORRECTED':'REVERSED')||
        (correct?!id(value.replacementTransactionId):value.replacementTransactionId!==null)||new Set([intent.sourceId,value.reversalTransactionId,...(correct?[value.replacementTransactionId]:[])]).size!==(correct?3:2)) invalid();
    return {...result,reversalTransactionId:value.reversalTransactionId,replacementTransactionId:value.replacementTransactionId,postedBy:value.postedBy,postedAt:value.postedAt,resolutionState:value.resolutionState,replayed:value.replayed};
}
export function cashOutRevisionPreview(value,request) {
    const intent=normalizeCashOutRevisionIntent(request),correct=intent.operation==='CORRECT_CASH_OUT';
    if (!exact(value,[...baseKeys,'movementOrder','snapshotAt','account','allocation','accountImpact','allocationImpacts','canCommit'])) invalid();
    const result=base(value,intent),account=value.account,allocation=value.allocation;
    if(value.canCommit!==true||!date(value.snapshotAt)||!exact(account,['accountId','code','name','type','status'])||!id(account.accountId)||!['BANK','CASH','MARKETPLACE'].includes(account.type)||account.status!=='ACTIVE'||
        !['code','name'].every(k=>typeof account[k]==='string'&&account[k].trim())||!exact(allocation,['allocationId','parentId','name','nodeKind','status'])||!id(allocation.allocationId)||!id(allocation.parentId)||allocation.nodeKind!=='LEAF'||allocation.status!=='ACTIVE'||typeof allocation.name!=='string'||!allocation.name.trim()||
        !Array.isArray(value.movementOrder)||JSON.stringify(value.movementOrder)!==JSON.stringify(correct?['REVERSAL','REPLACEMENT']:['REVERSAL'])||!Array.isArray(value.allocationImpacts)||value.allocationImpacts.length!==1) invalid();
    const impact=(row,owner,ownerId)=>{
        const keys=['balanceBefore','intermediateBalance','balanceAfter','reversalCredit','replacementDebit','netChange'];
        if(!exact(row,[owner,...keys])||row[owner]!==ownerId||!keys.filter(k=>k!=='netChange').every(k=>money(row[k]))||row.netChange!==result.netChange||row.reversalCredit!==result.originalAmount||row.replacementDebit!==(result.correctedAmount??0)||
            BigInt(row.balanceBefore)+BigInt(row.reversalCredit)!==BigInt(row.intermediateBalance)||BigInt(row.intermediateBalance)-BigInt(row.replacementDebit)!==BigInt(row.balanceAfter)) invalid();
        return {...row};
    };
    return {...result,movementOrder:[...value.movementOrder],snapshotAt:value.snapshotAt,account:{...account},allocation:{...allocation},
        accountImpact:impact(value.accountImpact,'accountId',account.accountId),allocationImpacts:[impact(value.allocationImpacts[0],'allocationId',allocation.allocationId)],canCommit:true};
}
function path(intent,preview){return `/api/v1/transactions/${intent.sourceId}/cash-out/${intent.operation==='CORRECT_CASH_OUT'?'correction':'reversal'}${preview?'/preview':''}`;}
export async function previewCashOutRevision(request) {
    const intent=normalizeCashOutRevisionIntent(request),{sourceId,operation,...body}=intent;
    const response=await apiRequest(path(intent,true),{method:'POST',body,includeErrorDetails:true});
    if(!exact(response,['data']))invalid();return cashOutRevisionPreview(response.data,intent);
}
export async function postCashOutRevision(request) {
    const intent=normalizeCashOutRevisionIntent(request,true),{sourceId,operation,...body}=intent;
    const response=await apiRequest(path(intent,false),{method:'POST',body,includeErrorDetails:true});
    if(!exact(response,['data']))invalid();return cashOutRevisionReceipt(response.data,intent);
}
// Receipt DTO has no final balances: read existing immutable posted ledger evidence.
// A failed GET never reverses a confirmed success or dispatches another financial request.
export async function cashOutRevisionLedgerEvidence(receipt) {
    const finalId=receipt.replacementTransactionId??receipt.reversalTransactionId;
    const [source,reversal,replacement]=await Promise.all([getFinancialTransaction(receipt.originalTransactionId),getFinancialTransactionLedger(receipt.reversalTransactionId),receipt.replacementTransactionId?getFinancialTransactionLedger(finalId):null]);
    if(source.type!=='CASH_OUT'||source.status!=='POSTED'||source.amount!==receipt.originalAmount||
        source.compensationTransactionId!==receipt.reversalTransactionId||source.resolutionState!==receipt.resolutionState)invalid();
    const rows=(ledger,direction,amount,type)=>{
        if(ledger.physicalLedger.length!==1||ledger.allocationLedger.length!==1)invalid();
        const p=ledger.physicalLedger[0],a=ledger.allocationLedger[0];
        for(const row of [p,a])if(row.direction!==direction||row.entryNo!==1||row.amount!==amount||BigInt(row.balanceBefore)+(direction==='IN'?1n:-1n)*BigInt(amount)!==BigInt(row.balanceAfter))invalid();
        if(p.accountId!==source.accountId||a.allocationId!==source.allocationId||a.transactionType!==type||p.transactionType!==undefined&&p.transactionType!==type)invalid();return [p,a];
    };
    const credits=rows(reversal,'IN',receipt.originalAmount,'CASH_OUT_REVERSAL'),final=replacement?rows(replacement,'OUT',receipt.correctedAmount,'CASH_OUT'):credits;
    if(replacement)for(let n=0;n<2;n++)if(credits[n].balanceAfter!==final[n].balanceBefore||BigInt(credits[n].sequence)+1n!==BigInt(final[n].sequence))invalid();
    return {transactionId:finalId,physical:{...final[0]},allocation:{...final[1]}};
}
export function cashOutRevisionError(error,posting=false) {
    const numberingMessage = transactionNumberErrorMessage(error);
    if (numberingMessage) return numberingMessage;
    if(error instanceof ApiError){
        const outcome=error.details?.outcome;
        if(error.status===401)return 'Sesi berakhir. Masuk kembali untuk memulihkan percobaan yang sama.';
        if(error.status===403)return 'Akun atau sesi tidak memiliki izin revisi Cash Out.';
        if(error.code==='REVISION_LIMIT_EXCEEDED')return 'Batas riwayat revisi yang didukung telah tercapai. Jangan retry otomatis, mengganti key, atau mengubah data tersimpan untuk melewati batas ini.';
        if(error.code==='IDEMPOTENCY_CONFLICT')return 'Kunci operasi memiliki intent berbeda. Intent tetap dikunci; periksa Transaction History bersama pengelola.';
        if(error.code==='INSUFFICIENT_BALANCE')return outcome==='INSUFFICIENT_PHYSICAL_BALANCE'?'Saldo Physical Account tidak mencukupi.':outcome==='INSUFFICIENT_ALLOCATION_BALANCE'?'Saldo Allocation LEAF tidak mencukupi.':'Saldo Physical Account atau Allocation LEAF tidak mencukupi.';
        if(outcome==='BALANCE_OVERFLOW')return 'Saldo antara atau saldo akhir melampaui batas nominal yang aman.';
        if(outcome==='COUNTER_OVERFLOW')return 'Sequence atau counter saldo telah mencapai batas yang didukung.';
        if(outcome==='ALREADY_COMPENSATED')return 'Transaksi sudah memiliki kompensasi. Muat ulang detail dan periksa transaksi terkait.';
        if(outcome==='NOT_ELIGIBLE'||outcome==='ACCOUNT_UNAVAILABLE')return 'Transaksi atau pemilik saldo tidak lagi eligible. Muat ulang detail.';
        if(error.code==='CASH_OUT_REVISION_DISABLED')return 'Writer revisi Cash Out dinonaktifkan. Intent yang belum selesai tetap disimpan.';
        if(error.code==='REVISION_NOT_READY')return 'Writer revisi Cash Out belum siap. Tunggu verifikasi layanan sebelum melanjutkan intent yang sama.';
        if(error.code==='COMMIT_OUTCOME_UNKNOWN')return 'Hasil posting belum pasti. Pertahankan intent dan key; retry hanya percobaan yang sama secara eksplisit.';
        if(error.status===409)return 'Kondisi finansial atau transaksi berubah. Muat ulang detail dan periksa data.';
        if(error.status===400)return 'Gunakan nominal Rupiah bulat positif yang aman, berbeda dari nominal asli, dan alasan 1–500 karakter.';
        if(error.status===404)return 'Transaksi asal tidak ditemukan.';
        if(!posting&&error.status>=500)return 'Preview tidak dapat divalidasi. Periksa layanan atau data bersama pengelola; belum ada posting.';
    }
    return posting?'Hasil operasi belum dapat dipastikan. Jangan buat operasi baru; pulihkan percobaan yang sama.':'Preview gagal. Periksa koneksi lalu coba lagi; belum ada posting.';
}
