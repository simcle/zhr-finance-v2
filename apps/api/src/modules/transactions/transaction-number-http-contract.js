import { TransactionNumberRepositoryError } from './transaction-number-repository.js';
import { TransactionNumberDomainError } from '../../../../../packages/contracts/src/transaction-number.js';

// Narrow ordinary-writer mapping; do not use a numbering failure to resolve an earlier unknown commit.
export function mapTransactionNumberError(error, integrityCode = 'INTERNAL_ERROR') {
    if (error?.hasErrorLabel?.('UnknownTransactionCommitResult')) return null;
    if (error instanceof TransactionNumberDomainError && error.code === 'TRANSACTION_NUMBER_EXHAUSTED') {
        return { statusCode: 409, code: 'TRANSACTION_NUMBER_EXHAUSTED',
            message: 'Transaction numbering is exhausted for this posting day. Check any earlier uncertain attempt using the same idempotency key.' };
    }
    if (!(error instanceof TransactionNumberRepositoryError)) return null;
    if (['TRANSACTION_NUMBER_NOT_READY', 'INTEGRITY_PROBE_BUDGET_EXCEEDED'].includes(error.code)) {
        return { statusCode: 503, code: 'TRANSACTION_NUMBER_NOT_READY',
            message: 'Transaction numbering is unavailable. Preserve the same idempotency key for any uncertain attempt.' };
    }
    if (error.code === 'TRANSACTION_NUMBER_BUSY') {
        return { statusCode: 503, code: 'TRANSACTION_NUMBER_BUSY',
            message: 'Transaction numbering is busy. Preserve the same idempotency key for any uncertain attempt.' };
    }
    return { statusCode: 500, code: integrityCode, message: 'Internal server error.' };
}
