const bad=()=>{throw Error('Invalid revision response');};
const id=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v)?v:bad();
const uint=v=>Number.isSafeInteger(v)&&v>=0?v:bad();
const signed=v=>Number.isSafeInteger(v)?v:bad();
const positive=v=>uint(v)>0?v:bad();
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?v:bad();
export function publicRevisionResponse(value,preview){
    if(!value||!['REVERSE_CASH_IN','CORRECT_CASH_IN'].includes(value.operation)||typeof value.reason!=='string'||!value.reason||value.reason.trim()!==value.reason||value.reason.length>500)bad();
    const correct=value.operation==='CORRECT_CASH_IN',amount=positive(value.originalAmount),replacement=correct?positive(value.correctedAmount):value.correctedAmount===null?0:bad();
    if(correct&&amount===replacement||BigInt(signed(value.netChange))!==BigInt(replacement)-BigInt(amount))bad();
    const result={operation:value.operation,originalTransactionId:id(value.originalTransactionId),reason:value.reason,originalAmount:amount,correctedAmount:correct?replacement:null,netChange:value.netChange};
    if(!preview){
        const reversalTransactionId=id(value.reversalTransactionId),replacementTransactionId=correct?id(value.replacementTransactionId):value.replacementTransactionId===null?null:bad();
        if(reversalTransactionId===result.originalTransactionId||replacementTransactionId===result.originalTransactionId||replacementTransactionId===reversalTransactionId||value.resolutionState!==(correct?'CORRECTED':'REVERSED')||typeof value.replayed!=='boolean')bad();
        return {...result,reversalTransactionId,replacementTransactionId,postedBy:id(value.postedBy),postedAt:date(value.postedAt),resolutionState:value.resolutionState,replayed:value.replayed};
    }
    const impact=row=>{
        const out={balanceBefore:uint(row.balanceBefore),replacementCredit:uint(row.replacementCredit),reversalDebit:uint(row.reversalDebit),balanceAfter:uint(row.balanceAfter)};
        const intermediate=BigInt(out.balanceBefore)+BigInt(out.replacementCredit);
        if(intermediate>BigInt(Number.MAX_SAFE_INTEGER)||intermediate-BigInt(out.reversalDebit)!==BigInt(out.balanceAfter))bad();
        return out;
    };
    if(value.canCommit!==true||!Array.isArray(value.allocationImpacts)||value.allocationImpacts.length>10000)bad();
    const accountImpact={accountId:id(value.accountImpact.accountId),...impact(value.accountImpact)};
    if(accountImpact.replacementCredit!==replacement||accountImpact.reversalDebit!==amount)bad();
    const seen=new Set(),allocationImpacts=value.allocationImpacts.map(row=>{const allocationId=id(row.allocationId);if(seen.has(allocationId))bad();seen.add(allocationId);return {allocationId,...impact(row)};});
    for(const [field,total] of [['replacementCredit',replacement],['reversalDebit',amount]])if(allocationImpacts.reduce((sum,row)=>sum+BigInt(row[field]),0n)!==BigInt(total))bad();
    return {...result,policyId:id(value.policyId),policyVersion:positive(value.policyVersion),snapshotAt:date(value.snapshotAt),accountImpact,allocationImpacts,canCommit:true};
}
