import { ReallocationValidationError, normalizeReallocationInput } from '../services/reallocation.js';
import { wibLocalToUtcIso } from './cash-in-wib.js';

// Review validates and snapshots only. It never creates a real attempt key or posts.
export function buildReallocationReview(form, allocations) {
    for (const field of ['sourceAllocationId', 'destinationAllocationId']) {
        if (!allocations.some(node => node.id === form[field])) {
            throw new ReallocationValidationError(field, 'Pilih Allocation LEAF ACTIVE dari katalog.');
        }
    }
    let transactionAt;
    try { transactionAt = wibLocalToUtcIso(form.transactionLocal); }
    catch (error) { throw new ReallocationValidationError('transactionAt', error.message); }
    const normalized = normalizeReallocationInput({
        sourceAllocationId: form.sourceAllocationId, destinationAllocationId: form.destinationAllocationId,
        amount: form.amount, transactionAt, description: form.description,
        idempotencyKey: '00000000-0000-4000-8000-000000000000'
    });
    return Object.freeze(normalized);
}
