import { CashOutValidationError, normalizeCashOutInput } from '../services/cash-out.js';
import { wibLocalToUtcIso } from './cash-in-wib.js';

// Review validates and snapshots only. It never creates a real attempt key or posts.
export function buildCashOutReview(form, accounts, allocations) {
    if (!accounts.some(account => account.id === form.accountId && account.status === 'ACTIVE')) {
        throw new CashOutValidationError('accountId', 'Pilih Physical Account ACTIVE.');
    }
    if (!allocations.some(allocation => allocation.id === form.allocationId)) {
        throw new CashOutValidationError('allocationId', 'Pilih Allocation LEAF ACTIVE dari katalog.');
    }
    let transactionAt;
    try { transactionAt = wibLocalToUtcIso(form.transactionLocal); }
    catch (error) { throw new CashOutValidationError('transactionAt', error.message); }
    const normalized = normalizeCashOutInput({
        accountId: form.accountId, allocationId: form.allocationId,
        amount: form.amount, transactionAt, description: form.description,
        idempotencyKey: '00000000-0000-4000-8000-000000000000'
    });
    return Object.freeze(normalized);
}
