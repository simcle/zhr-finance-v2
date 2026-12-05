
import {
    READ_TRANSACTION_TYPE as TRANSACTION_TYPE
} from '@zhr-finance/contracts';

export function transactionReferenceFields(transaction) {
    if (
        transaction === null ||
        typeof transaction !== 'object' ||
        Array.isArray(transaction)
    ) {
        return [];
    }

    switch (transaction.type) {
        case TRANSACTION_TYPE.BOOK_TRANSFER:
            return [
                {
                    label: 'Source Account ID',
                    value: transaction.sourceAccountId
                },
                {
                    label: 'Destination Account ID',
                    value: transaction.destinationAccountId
                }
            ];

        case TRANSACTION_TYPE.CASH_IN_REVERSAL:
        case TRANSACTION_TYPE.CASH_IN:
            return [
                {
                    label: 'Physical Account ID',
                    value: transaction.accountId
                },
                {
                    label: 'Origin',
                    value: transaction.origin
                },
                {
                    label: 'Allocation Policy ID',
                    value: transaction.policyId
                },
                {
                    label: 'Policy Version',
                    value: String(transaction.policyVersion)
                }
            ];

        case TRANSACTION_TYPE.CASH_OUT_REVERSAL:
        case TRANSACTION_TYPE.CASH_OUT:
            return [
                {
                    label: 'Physical Account ID',
                    value: transaction.accountId
                },
                {
                    label: 'Allocation LEAF ID',
                    value: transaction.allocationId
                }
            ];

        case TRANSACTION_TYPE.ALLOCATION_REALLOCATION:
            return [
                {
                    label: 'Source Allocation LEAF ID',
                    value: transaction.sourceAllocationId
                },
                {
                    label: 'Destination Allocation LEAF ID',
                    value: transaction.destinationAllocationId
                }
            ];

        default:
            return [];
    }
}