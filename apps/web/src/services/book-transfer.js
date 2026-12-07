import { apiRequest, ApiError } from './api.js';
import { TRANSACTION_TYPE, recognizeTransactionNumber } from '@zhr-finance/contracts';

const isId = value => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
const isKey = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const fields = new Set(['sourceAccountId', 'destinationAccountId', 'amount', 'idempotencyKey']);
export class BookTransferValidationError extends TypeError {
    constructor(field, message) { super(message); this.name = 'BookTransferValidationError'; this.field = field; }
}
export function normalizeBookTransferInput(input) {
    if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype) throw new BookTransferValidationError('form', 'Data Book Transfer harus berupa objek.');
    for (const field of Reflect.ownKeys(input)) {
        const descriptor = Object.getOwnPropertyDescriptor(input, field);
        if (!fields.has(field) || !descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new BookTransferValidationError('form', 'Field Book Transfer tidak diizinkan.');
    }
    for (const field of ['sourceAccountId', 'destinationAccountId']) {
        if (!isId(input[field])) throw new BookTransferValidationError(field, 'Pilih Physical Account yang valid.');
    }
    if (input.sourceAccountId.toLowerCase() === input.destinationAccountId.toLowerCase()) throw new BookTransferValidationError('destinationAccountId', 'Rekening sumber dan tujuan harus berbeda.');
    let amount = input.amount;
    if (typeof amount === 'string' && /^[1-9]\d*$/.test(amount)) amount = Number(amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new BookTransferValidationError('amount', 'Amount harus integer Rupiah positif tanpa pemisah dan dalam batas aman.');
    if (!isKey(input.idempotencyKey)) throw new BookTransferValidationError('idempotencyKey', 'Idempotency key harus UUID v4.');
    return { sourceAccountId: input.sourceAccountId.toLowerCase(), destinationAccountId: input.destinationAccountId.toLowerCase(), amount, idempotencyKey: input.idempotencyKey.toLowerCase() };
}
function isTimestamp(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function isBookTransferNumber(value) {
    // Preserve the exact prior legacy acceptance boundary; do not tighten historical reads.
    if (typeof value === 'string' && /^BT-\d{8}-[A-F0-9]{32}$/.test(value)) return true;
    try { return recognizeTransactionNumber(value, TRANSACTION_TYPE.BOOK_TRANSFER).format === 'short'; }
    catch { return false; }
}
export async function postBookTransfer(input) {
    const payload = normalizeBookTransferInput(input);
    const response = await apiRequest('/api/v1/transactions/book-transfers', { method: 'POST', body: payload });
    const record = response?.transaction;
    // Initial posting and idempotent replay both use HTTP 200 and this envelope.
    // Malformed HTTP success is ambiguous; recovery retains the original intent.
    if (!record || !isId(record.id) || record.type !== TRANSACTION_TYPE.BOOK_TRANSFER || record.status !== 'POSTED' ||
        !isBookTransferNumber(record.transactionNo) || !isTimestamp(record.postedAt) ||
        !isId(record.sourceAccountId) || !isId(record.destinationAccountId) ||
        record.sourceAccountId.toLowerCase() !== payload.sourceAccountId || record.destinationAccountId.toLowerCase() !== payload.destinationAccountId || record.amount !== payload.amount) {
        throw new ApiError(502, 'INVALID_RESPONSE', 'Respons posting Book Transfer tidak valid atau tidak sesuai request.');
    }
    return { id: record.id.toLowerCase(), transactionNo: record.transactionNo, type: record.type, status: record.status,
        sourceAccountId: record.sourceAccountId.toLowerCase(), destinationAccountId: record.destinationAccountId.toLowerCase(), amount: record.amount, postedAt: record.postedAt };
}
