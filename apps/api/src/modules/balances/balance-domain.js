
import {
    LEDGER_DIRECTION,
    isEnumValue,
    isPositiveRupiah,
    isRupiahInteger
} from '@zhr-finance/contracts';

export const MAX_BALANCE = Number.MAX_SAFE_INTEGER;

export class BalanceValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'BalanceValidationError';
        this.code = 'VALIDATION_ERROR';
    }
}

export class InsufficientBalanceError extends Error {
    constructor() {
        super('Insufficient physical account balance');
        this.name = 'InsufficientBalanceError';
        this.code = 'INSUFFICIENT_BALANCE';
    }
}

export class BalanceOverflowError extends Error {
    constructor() {
        super('Physical account balance exceeds safe integer range');
        this.name = 'BalanceOverflowError';
        this.code = 'BALANCE_OVERFLOW';
    }
}

function assertPlainObject(input, allowedFields) {
    if (
        input === null ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.getPrototypeOf(input) !== Object.prototype
    ) {
        throw new BalanceValidationError(
            'Balance input must be a plain object'
        );
    }

    for (const field of Object.keys(input)) {
        if (!allowedFields.includes(field)) {
            throw new BalanceValidationError(
                `Unsupported balance field: ${field}`
            );
        }
    }
}

export function normalizeBalanceMovement(input) {
    assertPlainObject(input, [
        'direction',
        'amount'
    ]);

    if (!isEnumValue(LEDGER_DIRECTION, input.direction)) {
        throw new BalanceValidationError(
            'Invalid balance direction'
        );
    }

    if (!isPositiveRupiah(input.amount)) {
        throw new BalanceValidationError(
            'Balance movement amount must be a positive safe integer Rupiah'
        );
    }

    return {
        direction: input.direction,
        amount: input.amount
    };
}

export function calculateBalanceTransition(input) {
    assertPlainObject(input, [
        'balanceBefore',
        'versionBefore',
        'direction',
        'amount'
    ]);

    const movement = normalizeBalanceMovement({
        direction: input.direction,
        amount: input.amount
    });

    const { balanceBefore, versionBefore } = input;

    if (
        !isRupiahInteger(balanceBefore) ||
        balanceBefore < 0
    ) {
        throw new BalanceValidationError(
            'Existing balance must be a non-negative safe integer Rupiah'
        );
    }

    if (
        !Number.isSafeInteger(versionBefore) ||
        versionBefore < 0
    ) {
        throw new BalanceValidationError(
            'Existing balance version must be a non-negative safe integer'
        );
    }

    if (versionBefore === Number.MAX_SAFE_INTEGER) {
        throw new BalanceOverflowError();
    }

    if (
        movement.direction === LEDGER_DIRECTION.OUT &&
        movement.amount > balanceBefore
    ) {
        throw new InsufficientBalanceError();
    }

    if (
        movement.direction === LEDGER_DIRECTION.IN &&
        movement.amount > MAX_BALANCE - balanceBefore
    ) {
        throw new BalanceOverflowError();
    }

    const balanceAfter =
        movement.direction === LEDGER_DIRECTION.IN
            ? balanceBefore + movement.amount
            : balanceBefore - movement.amount;

    const versionAfter = versionBefore + 1;

    return {
        direction: movement.direction,
        amount: movement.amount,
        balanceBefore,
        balanceAfter,
        versionBefore,
        versionAfter,
        sequence: versionAfter
    };
}
