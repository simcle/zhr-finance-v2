
export const TRANSACTION_TYPE = Object.freeze({
    CASH_IN: 'CASH_IN',
    CASH_OUT: 'CASH_OUT',
    BOOK_TRANSFER: 'BOOK_TRANSFER',
    ALLOCATION_REALLOCATION: 'ALLOCATION_REALLOCATION'
});

// Read recognition is intentionally separate from the four supported writers.
export const READ_TRANSACTION_TYPE = Object.freeze({
    ...TRANSACTION_TYPE, CASH_IN_REVERSAL: 'CASH_IN_REVERSAL', CASH_OUT_REVERSAL: 'CASH_OUT_REVERSAL'
});

export const CASH_IN_ORIGIN = Object.freeze({
    AUTO: 'AUTO',
    MANUAL: 'MANUAL'
});

export const ACCOUNT_TYPE = Object.freeze({
    CASH: 'CASH',
    BANK: 'BANK',
    MARKETPLACE: 'MARKETPLACE'
});

export const ACCOUNT_STATUS = Object.freeze({
    ACTIVE: 'ACTIVE',
    INACTIVE: 'INACTIVE'
});

export const ALLOCATION_STATUS = Object.freeze({
    ACTIVE: 'ACTIVE',
    INACTIVE: 'INACTIVE',
    ARCHIVED: 'ARCHIVED'
});

export const TRANSACTION_STATUS = Object.freeze({
    POSTED: 'POSTED',
    VOIDED: 'VOIDED'
});

export const LEDGER_DIRECTION = Object.freeze({
    IN: 'IN',
    OUT: 'OUT'
});

export const USER_ROLE = Object.freeze({
    ADMIN: 'ADMIN',
    FINANCE: 'FINANCE',
    VIEWER: 'VIEWER'
});

export const USER_STATUS = Object.freeze({
    ACTIVE: 'ACTIVE',
    INACTIVE: 'INACTIVE'
});

export const API_ERROR_CODE = Object.freeze({
    VALIDATION_ERROR: 'VALIDATION_ERROR',
    UNAUTHORIZED: 'UNAUTHORIZED',
    FORBIDDEN: 'FORBIDDEN',
    NOT_FOUND: 'NOT_FOUND',
    CONFLICT: 'CONFLICT',
    INSUFFICIENT_BALANCE: 'INSUFFICIENT_BALANCE',
    IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
    INTERNAL_SERVER_ERROR: 'INTERNAL_SERVER_ERROR'
});

export function isEnumValue(enumObject, value) {
    if (
        !enumObject ||
        typeof enumObject !== 'object' ||
        typeof value !== 'string'
    ) {
        return false;
    }

    return Object.values(enumObject).includes(value);
}
