import { apiRequest, ApiError } from './api.js';
const isId = value => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
export async function readPhysicalBalances(sourceId, destinationId) {
    if (![sourceId, destinationId].every(isId) || sourceId.toLowerCase() === destinationId.toLowerCase()) throw new TypeError('Two distinct Physical Account IDs are required.');
    const ids = [sourceId.toLowerCase(), destinationId.toLowerCase()];
    const response = await apiRequest(`/api/v1/accounts/balances?${new URLSearchParams({ accountIds: ids.join(',') })}`);
    const invalid = () => new ApiError(502, 'INVALID_RESPONSE', 'Respons saldo Physical Account tidak valid.');
    if (!Array.isArray(response?.items) || response.items.length !== 2 || typeof response.snapshotAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(response.snapshotAt) || !Number.isFinite(Date.parse(response.snapshotAt)) || new Date(response.snapshotAt).toISOString() !== response.snapshotAt) throw invalid();
    const seen = new Set();
    const items = response.items.map(row => {
        if (!isId(row?.accountId) || !ids.includes(row.accountId.toLowerCase()) || seen.has(row.accountId.toLowerCase()) || !Number.isSafeInteger(row.balance) || row.balance < 0) throw invalid();
        seen.add(row.accountId.toLowerCase());
        return Object.freeze({ accountId: row.accountId.toLowerCase(), balance: row.balance });
    });
    return Object.freeze({ items: Object.freeze(items), snapshotAt: response.snapshotAt });
}

export function estimateBookTransferBalances(snapshot, payload) {
    const source = snapshot?.items.find(row => row.accountId === payload.sourceAccountId);
    const destination = snapshot?.items.find(row => row.accountId === payload.destinationAccountId);
    if (!source || !destination) return null;
    if (!Number.isSafeInteger(payload.amount) || payload.amount <= 0) return null;
    if (payload.amount > source.balance) return { error: 'Saldo Physical Account sumber pada snapshot tidak mencukupi.' };
    if (destination.balance > Number.MAX_SAFE_INTEGER - payload.amount) return { error: 'Saldo tujuan akan melampaui batas integer Rupiah yang aman.' };
    return { sourceBefore: source.balance, sourceAfter: source.balance - payload.amount, destinationBefore: destination.balance, destinationAfter: destination.balance + payload.amount };
}
