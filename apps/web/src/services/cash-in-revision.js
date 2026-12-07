import { transactionNumberErrorMessage } from './transaction-number-errors.js';
export { transactionNumberErrorMessage };
import { apiRequest, ApiError } from './api.js';

const ID = /^[a-f0-9]{24}$/i;
const KEY = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const operations = ['REVERSE_CASH_IN', 'CORRECT_CASH_IN'];
const invalid = () => { throw new ApiError(502, 'INVALID_RESPONSE', 'Respons revisi transaksi tidak valid.'); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const money = value => Number.isSafeInteger(value) && value >= 0;
const id = value => typeof value === 'string' && ID.test(value);
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

export function revisionEligible(user, transaction, available) {
    return available === true && user?.role === 'ADMIN' && user.status === 'ACTIVE' &&
        transaction?.type === 'CASH_IN' && transaction.status === 'POSTED' &&
        (transaction.resolutionState === 'NONE' || transaction.resolutionState === undefined &&
            ['correctionTransactionId', 'compensationTransactionId', 'reversesTransactionId', 'replacementTransactionId', 'operation', 'reason'].every(field => transaction[field] === undefined)) &&
        transaction.compensationTransactionId === undefined && transaction.reversesTransactionId === undefined &&
        transaction.replacementTransactionId === undefined && transaction.operation === undefined && transaction.reason === undefined && id(transaction.id) && positive(transaction.amount);
}
export function correctedRupiah(raw) {
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
    const amount = BigInt(raw);
    return amount > 0n && amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : null;
}
export function normalizeRevisionIntent(value, posting = false) {
    if (!object(value) || Object.keys(value).some(key => !['sourceId', 'operation', 'reason', 'correctedAmount', ...(posting ? ['idempotencyKey'] : [])].includes(key)) ||
        !id(value.sourceId) || !operations.includes(value.operation) || typeof value.reason !== 'string' || !value.reason.trim() || value.reason.trim().length > 500 ||
        (value.operation === 'CORRECT_CASH_IN' ? !positive(value.correctedAmount) : Object.hasOwn(value, 'correctedAmount')) ||
        posting && (typeof value.idempotencyKey !== 'string' || !KEY.test(value.idempotencyKey))) throw new TypeError('Invalid revision intent');
    return Object.freeze({sourceId: value.sourceId.toLowerCase(), operation: value.operation, reason: value.reason.trim(),
        ...(value.operation === 'CORRECT_CASH_IN' ? {correctedAmount: value.correctedAmount} : {}),
        ...(posting ? {idempotencyKey: value.idempotencyKey.toLowerCase()} : {})});
}
function base(value, intent) {
    if (!object(value) || value.operation !== intent.operation || value.originalTransactionId !== intent.sourceId || value.reason !== intent.reason ||
        !positive(value.originalAmount) || (intent.operation === 'CORRECT_CASH_IN' ? value.correctedAmount !== intent.correctedAmount || value.correctedAmount === value.originalAmount : value.correctedAmount !== null) ||
        !Number.isSafeInteger(value.netChange) || BigInt(value.netChange) !== BigInt(value.correctedAmount ?? 0) - BigInt(value.originalAmount)) invalid();
    return {operation: value.operation, originalTransactionId: value.originalTransactionId, reason: value.reason,
        originalAmount: value.originalAmount, correctedAmount: value.correctedAmount, netChange: value.netChange};
}
export function revisionReceipt(value, request) {
    const intent = normalizeRevisionIntent(request, true), result = base(value, intent), correct = intent.operation === 'CORRECT_CASH_IN';
    if (!id(value.reversalTransactionId) || !id(value.postedBy) || !date(value.postedAt) || typeof value.replayed !== 'boolean' ||
        value.resolutionState !== (correct ? 'CORRECTED' : 'REVERSED') ||
        (correct ? !id(value.replacementTransactionId) : value.replacementTransactionId !== null) ||
        new Set([intent.sourceId, value.reversalTransactionId, ...(correct ? [value.replacementTransactionId] : [])]).size !== (correct ? 3 : 2)) invalid();
    return {...result, reversalTransactionId: value.reversalTransactionId, replacementTransactionId: value.replacementTransactionId,
        postedBy: value.postedBy, postedAt: value.postedAt, resolutionState: value.resolutionState, replayed: value.replayed};
}
export function revisionPreview(value, request) {
    const intent = normalizeRevisionIntent(request), result = base(value, intent);
    const impact = row => {
        if (!object(row) || !['balanceBefore', 'replacementCredit', 'reversalDebit', 'balanceAfter'].every(key => money(row[key]))) invalid();
        const intermediate = BigInt(row.balanceBefore) + BigInt(row.replacementCredit);
        if (intermediate > BigInt(Number.MAX_SAFE_INTEGER) || intermediate - BigInt(row.reversalDebit) !== BigInt(row.balanceAfter)) invalid();
        return Object.fromEntries(['balanceBefore', 'replacementCredit', 'reversalDebit', 'balanceAfter'].map(key => [key, row[key]]));
    };
    if (value.canCommit !== true || !id(value.policyId) || !positive(value.policyVersion) || !date(value.snapshotAt) ||
        !id(value.accountImpact?.accountId) || !Array.isArray(value.allocationImpacts) || value.allocationImpacts.length === 0 || value.allocationImpacts.length > 10000) invalid();
    const accountImpact = {accountId: value.accountImpact.accountId, ...impact(value.accountImpact)};
    if (accountImpact.reversalDebit !== result.originalAmount || accountImpact.replacementCredit !== (result.correctedAmount ?? 0)) invalid();
    const seen = new Set();
    const allocationImpacts = value.allocationImpacts.map(row => {
        if (!id(row?.allocationId) || seen.has(row.allocationId)) invalid();
        seen.add(row.allocationId);
        return {allocationId: row.allocationId, ...impact(row)};
    });
    // Contract checks only; displayed distribution and balances always come from the API.
    for (const field of ['replacementCredit', 'reversalDebit']) if (allocationImpacts.reduce((sum, row) => sum + BigInt(row[field]), 0n) !== BigInt(accountImpact[field])) invalid();
    return {...result, policyId: value.policyId, policyVersion: value.policyVersion, snapshotAt: value.snapshotAt,
        accountImpact, allocationImpacts, canCommit: true};
}
function path(intent, preview) {
    return `/api/v1/transactions/${intent.sourceId}/${intent.operation === 'CORRECT_CASH_IN' ? 'correction' : 'reversal'}${preview ? '/preview' : ''}`;
}
export async function previewCashInRevision(request) {
    const intent = normalizeRevisionIntent(request), {sourceId, operation, ...body} = intent;
    const response = await apiRequest(path(intent, true), {method: 'POST', body});
    return revisionPreview(response?.data, intent);
}
export async function postCashInRevision(request) {
    const intent = normalizeRevisionIntent(request, true), {sourceId, operation, ...body} = intent;
    const response = await apiRequest(path(intent, false), {method: 'POST', body});
    return revisionReceipt(response?.data, intent);
}
export function revisionError(error, posting = false) {
    const numberingMessage = transactionNumberErrorMessage(error);
    if (numberingMessage) return numberingMessage;
    if (error instanceof ApiError) {
        if (error.status === 401) return 'Sesi berakhir. Masuk kembali untuk memulihkan percobaan yang sama.';
        if (error.status === 403) return 'Akun tidak memiliki izin revisi transaksi atau sesi tidak diizinkan.';
        if (error.code === 'IDEMPOTENCY_CONFLICT') return 'Kunci operasi memiliki intent berbeda. Posting diblokir; periksa Transaction History.';
        if (error.code === 'INSUFFICIENT_BALANCE') return 'Saldo Physical Account atau salah satu Allocation LEAF tidak mencukupi. Tidak ada perubahan yang dikonfirmasi.';
        if (error.status === 409) return 'Transaksi sudah direvisi, pemilik tidak eligible, atau kondisi saldo berubah. Muat ulang detail dan periksa data.';
        if (error.status === 400) return 'Nominal atau alasan ditolak. Gunakan nominal Rupiah bulat positif yang berbeda dan alasan 1–500 karakter.';
        if (error.status === 404) return 'Transaksi tidak ditemukan atau writer revisi dinonaktifkan.';
        if (!posting && error.status === 503) return 'Writer revisi belum tersedia. Coba lagi setelah kesiapan layanan dipastikan.';
        if (!posting && error.status >= 500) return 'Preview gagal: layanan, data finansial asli, atau policy historis tidak dapat divalidasi. Hubungi pengelola.';
    }
    return posting ? 'Hasil operasi belum dapat dipastikan. Jangan membuat intent baru. Periksa histori atau retry percobaan yang sama.' : 'Preview gagal. Periksa koneksi lalu coba lagi; belum ada posting.';
}
