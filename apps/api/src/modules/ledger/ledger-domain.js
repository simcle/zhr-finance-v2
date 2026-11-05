
import { ObjectId } from 'mongodb';

import {
    LEDGER_DIRECTION,
    isEnumValue,
    isRupiahInteger,
    isPositiveRupiah
} from '@zhr-finance/contracts';

export class LedgerValidationError extends Error {
    constructor(message) {
        super(message);

        this.name = 'LedgerValidationError';
        this.code = 'VALIDATION_ERROR';
    }
}

function assertPlainObject(value) {
    if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.getPrototypeOf(value) !== Object.prototype
    ) {
        throw new LedgerValidationError(
            'Ledger input must be a plain object'
        );
    }
}

export function assertLedgerObjectId(value, fieldName) {
    if (!(value instanceof ObjectId)) {
        throw new LedgerValidationError(
            `${fieldName} must be a MongoDB ObjectId`
        );
    }

    return value;
}

function assertPositiveSequence(value, fieldName) {
    if (
        !Number.isSafeInteger(value) ||
        value < 1
    ) {
        throw new LedgerValidationError(
            `${fieldName} must be a positive safe integer`
        );
    }

    return value;
}

function assertNonNegativeBalance(value, fieldName) {
    if (
        !isRupiahInteger(value) ||
        value < 0
    ) {
        throw new LedgerValidationError(
            `${fieldName} must be a non-negative safe integer Rupiah`
        );
    }

    return value;
}

export function normalizeLedgerEntry(input) {
    assertPlainObject(input);

    const allowedFields = [
        'transactionId',
        'accountId',
        'entryNo',
        'direction',
        'amount',
        'sequence',
        'balanceBefore',
        'balanceAfter'
    ];

    for (const field of Object.keys(input)) {
        if (!allowedFields.includes(field)) {
            throw new LedgerValidationError(
                `Unsupported ledger field: ${field}`
            );
        }
    }

    const transactionId = assertLedgerObjectId(
        input.transactionId,
        'transactionId'
    );

    const accountId = assertLedgerObjectId(
        input.accountId,
        'accountId'
    );

    const entryNo = assertPositiveSequence(
        input.entryNo,
        'entryNo'
    );

    const sequence = assertPositiveSequence(
        input.sequence,
        'sequence'
    );

    if (
        !isEnumValue(
            LEDGER_DIRECTION,
            input.direction
        )
    ) {
        throw new LedgerValidationError(
            'Invalid ledger direction'
        );
    }

    if (!isPositiveRupiah(input.amount)) {
        throw new LedgerValidationError(
            'Ledger amount must be a positive safe integer Rupiah'
        );
    }

    const balanceBefore = assertNonNegativeBalance(
        input.balanceBefore,
        'balanceBefore'
    );

    const balanceAfter = assertNonNegativeBalance(
        input.balanceAfter,
        'balanceAfter'
    );

    const expectedBalanceAfter =
        input.direction === LEDGER_DIRECTION.IN
            ? balanceBefore + input.amount
            : balanceBefore - input.amount;

    if (
        !Number.isSafeInteger(expectedBalanceAfter) ||
        expectedBalanceAfter < 0
    ) {
        throw new LedgerValidationError(
            'Ledger balance transition is outside the allowed range'
        );
    }

    if (balanceAfter !== expectedBalanceAfter) {
        throw new LedgerValidationError(
            'Ledger balance transition does not match direction and amount'
        );
    }

    return {
        transactionId,
        accountId,
        entryNo,
        direction: input.direction,
        amount: input.amount,
        sequence,
        balanceBefore,
        balanceAfter
    };
}
