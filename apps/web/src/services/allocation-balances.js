import { apiRequest, ApiError } from './api.js';
const isId = value => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
export async function readAllocationBalances(sourceId, destinationId) {
    if (![sourceId, destinationId].every(isId) || sourceId.toLowerCase() === destinationId.toLowerCase()) throw new TypeError('Two distinct Allocation IDs are required.');
    const ids = [sourceId.toLowerCase(), destinationId.toLowerCase()];
    const response = await apiRequest(`/api/v1/allocations/balances?${new URLSearchParams({ allocationIds: ids.join(',') })}`);
    const invalid = () => new ApiError(502, 'INVALID_RESPONSE', 'Respons saldo Allocation tidak valid.');
    if (!Array.isArray(response?.items) || response.items.length !== 2 || typeof response.snapshotAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(response.snapshotAt) || !Number.isFinite(Date.parse(response.snapshotAt)) || new Date(response.snapshotAt).toISOString() !== response.snapshotAt) throw invalid();
    const seen = new Set();
    const items = response.items.map(row => {
        if (!isId(row?.allocationId) || !ids.includes(row.allocationId.toLowerCase()) || seen.has(row.allocationId.toLowerCase()) || !Number.isSafeInteger(row.balance) || row.balance < 0) throw invalid();
        seen.add(row.allocationId.toLowerCase());
        return Object.freeze({ allocationId: row.allocationId.toLowerCase(), balance: row.balance });
    });
    return Object.freeze({ items: Object.freeze(items), snapshotAt: response.snapshotAt });
}

export function estimateReallocationBalances(snapshot, payload) {
    const source = snapshot?.items.find(row => row.allocationId === payload.sourceAllocationId);
    const destination = snapshot?.items.find(row => row.allocationId === payload.destinationAllocationId);
    if (!source || !destination) return null;
    if (!Number.isSafeInteger(payload.amount) || payload.amount <= 0) return null;
    if (payload.amount > source.balance) return { error: 'Saldo Allocation sumber pada snapshot tidak mencukupi.' };
    if (destination.balance > Number.MAX_SAFE_INTEGER - payload.amount) return { error: 'Saldo tujuan akan melampaui batas integer Rupiah yang aman.' };
    return { sourceBefore: source.balance, sourceAfter: source.balance - payload.amount, destinationBefore: destination.balance, destinationAfter: destination.balance + payload.amount };
}
