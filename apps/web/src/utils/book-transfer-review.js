import { BookTransferValidationError, normalizeBookTransferInput } from '../services/book-transfer.js';
// Review creates no real attempt key and performs no posting/storage operation.
export function buildBookTransferReview(form, accounts) {
    for (const field of ['sourceAccountId', 'destinationAccountId']) {
        if (!accounts.some(account => account.id === form[field] && account.status === 'ACTIVE')) throw new BookTransferValidationError(field, 'Pilih rekening ACTIVE dari katalog.');
    }
    return Object.freeze(normalizeBookTransferInput({ sourceAccountId: form.sourceAccountId, destinationAccountId: form.destinationAccountId, amount: form.amount, idempotencyKey: '00000000-0000-4000-8000-000000000000' }));
}
