
import { ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

const CASH_IN_ORIGINS = new Set([
    'AUTO',
    'MANUAL'
]);

const ALLOWED_COMMAND_FIELDS = new Set([
    'accountId',
    'amount',
    'origin',
    'transactionAt',
    'idempotencyKey',
    'description'
]);

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class CashInPostingValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'CashInPostingValidationError';
        this.code = 'VALIDATION_ERROR';
    }
}

export class CashInPostingConflictError extends Error {
    constructor(message) {
        super(message);
        this.name = 'CashInPostingConflictError';
        this.code = 'CONFLICT';
    }
}

function invalid(message) {
    throw new CashInPostingValidationError(message);
}

function conflict(message) {
    throw new CashInPostingConflictError(message);
}

function isPlainObject(value) {
    return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype
    );
}

function requireObjectId(value, field) {
    if (!(value instanceof ObjectId)) {
        invalid(`${field} must be an ObjectId`);
    }
}

function isNonNegativeRupiah(value) {
    return Number.isSafeInteger(value) && value >= 0;
}

function normalizeDescription(value) {
    if (value === undefined || value === null) {
        return null;
    }

    if (typeof value !== 'string') {
        invalid('Description must be a string');
    }

    const normalized = value.trim();

    if (normalized.length > 500) {
        invalid('Description exceeds 500 characters');
    }

    return normalized || null;
}

/**
 * Pure domain validation.
 *
 * Actor identity, transaction number, policy pointer,
 * posting timestamp and ledger balances must be supplied
 * by the trusted posting service, never by this command.
 */
export function normalizeCashInPostingCommand(input) {
    if (!isPlainObject(input)) {
        invalid('Cash In command must be a plain object');
    }

    for (const field of Object.keys(input)) {
        if (!ALLOWED_COMMAND_FIELDS.has(field)) {
            invalid(`Unsupported Cash In field: ${field}`);
        }
    }

    requireObjectId(input.accountId, 'Physical Account ID');

    if (
        !Number.isSafeInteger(input.amount) ||
        input.amount <= 0
    ) {
        invalid('Cash In amount must be a positive integer Rupiah');
    }

    if (!CASH_IN_ORIGINS.has(input.origin)) {
        invalid('Cash In origin must be AUTO or MANUAL');
    }

    if (
        !(input.transactionAt instanceof Date) ||
        !Number.isFinite(input.transactionAt.getTime())
    ) {
        invalid('transactionAt must be a valid Date');
    }

    if (
        typeof input.idempotencyKey !== 'string' ||
        !UUID_V4_PATTERN.test(input.idempotencyKey)
    ) {
        invalid('Idempotency key must be UUID v4');
    }

    return {
        accountId: input.accountId,
        amount: input.amount,
        origin: input.origin,
        transactionAt: new Date(
            input.transactionAt.getTime()
        ),
        idempotencyKey:
            input.idempotencyKey.toLowerCase(),
        description: normalizeDescription(
            input.description
        )
    };
}

/**
 * Validates an immutable policy version supplied by the
 * posting service.
 *
 * This function does NOT decide which policy is active.
 * The posting transaction must verify the active pointer
 * and hierarchy revision before committing.
 */
function collectPolicyLeaves(policy) {
    if (
        !isPlainObject(policy) ||
        !(policy._id instanceof ObjectId) ||
        !Number.isSafeInteger(policy.version) ||
        policy.version < 1 ||
        !Array.isArray(policy.entries)
    ) {
        conflict('Invalid allocation policy snapshot');
    }

    const leaves = new Map();

    for (const entry of policy.entries) {
        if (!isPlainObject(entry)) {
            conflict('Invalid allocation policy entry');
        }

        if (entry.nodeKind !== 'LEAF') {
            continue;
        }

        if (!(entry.allocationId instanceof ObjectId)) {
            conflict('Invalid policy LEAF allocation ID');
        }

        const key = entry.allocationId.toHexString();

        if (leaves.has(key)) {
            conflict('Duplicate LEAF in allocation policy');
        }

        leaves.set(key, entry.allocationId);
    }

    if (leaves.size === 0) {
        conflict('Allocation policy has no LEAF destinations');
    }

    return leaves;
}

/**
 * Convert a validated allocation distribution into
 * Allocation Balance / Ledger movement commands.
 *
 * distribution must contain one row for every policy
 * LEAF, including LEAFs receiving zero Rupiah:
 *
 * [
 *   { allocationId: ObjectId, amount: integer },
 *   ...
 * ]
 *
 * Zero amounts are validated but do not create ledger
 * entries. All positive amounts must sum to Cash In.
 */
export function createCashInAllocationPostingPlan({
    command,
    policy,
    distribution,
    transactionId
}) {
    const normalized =
        normalizeCashInPostingCommand(command);

    requireObjectId(transactionId, 'Transaction ID');

    const eligibleLeaves = collectPolicyLeaves(policy);

    if (!Array.isArray(distribution)) {
        invalid('Allocation distribution must be an array');
    }

    const seen = new Set();
    const positiveRows = [];
    let total = 0n;

    for (const row of distribution) {
        if (!isPlainObject(row)) {
            invalid('Invalid allocation distribution row');
        }

        for (const field of Object.keys(row)) {
            if (
                field !== 'allocationId' &&
                field !== 'amount'
            ) {
                invalid(
                    `Unsupported allocation distribution field: ${field}`
                );
            }
        }

        requireObjectId(
            row.allocationId,
            'Distribution allocation ID'
        );

        if (!isNonNegativeRupiah(row.amount)) {
            invalid(
                'Distribution amount must be a non-negative integer Rupiah'
            );
        }

        const key = row.allocationId.toHexString();

        if (seen.has(key)) {
            conflict('Duplicate allocation distribution destination');
        }

        if (!eligibleLeaves.has(key)) {
            conflict(
                'Distribution references a LEAF outside the policy'
            );
        }

        seen.add(key);
        total += BigInt(row.amount);

        if (row.amount > 0) {
            positiveRows.push({
                allocationId: row.allocationId,
                amount: row.amount
            });
        }
    }

    if (seen.size !== eligibleLeaves.size) {
        conflict(
            'Allocation distribution is missing policy LEAFs'
        );
    }

    if (total !== BigInt(normalized.amount)) {
        conflict(
            'Allocation distribution does not conserve Cash In amount'
        );
    }

    // Stable order, independent of input array ordering.
    positiveRows.sort((left, right) =>
        left.allocationId.toHexString().localeCompare(
            right.allocationId.toHexString()
        )
    );

    const allocationMovements = positiveRows.map(
        (row, index) => ({
            allocationId: row.allocationId,
            transactionId,
            transactionType: TRANSACTION_TYPE.CASH_IN,
            entryNo: index + 1,
            direction: LEDGER_DIRECTION.IN,
            amount: row.amount
        })
    );

    return {
        transactionId,
        transactionType: TRANSACTION_TYPE.CASH_IN,
        accountId: normalized.accountId,
        amount: normalized.amount,
        origin: normalized.origin,
        transactionAt: normalized.transactionAt,
        idempotencyKey: normalized.idempotencyKey,
        description: normalized.description,
        policyId: policy._id,
        policyVersion: policy.version,
        allocationMovements
    };
}
