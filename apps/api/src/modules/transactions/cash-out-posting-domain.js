
import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

const ALLOWED_COMMAND_FIELDS = new Set([
    'accountId',
    'allocationId',
    'amount',
    'transactionAt',
    'idempotencyKey',
    'description'
]);

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class CashOutPostingValidationError extends Error {
    constructor(message) {
        super(message);

        this.name = 'CashOutPostingValidationError';
        this.code = 'VALIDATION_ERROR';
    }
}

function invalid(message) {
    throw new CashOutPostingValidationError(message);
}

function assertPlainObject(value, description) {
    if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.getPrototypeOf(value) !== Object.prototype
    ) {
        invalid(`${description} must be a plain object`);
    }
}

function assertObjectId(value, description) {
    if (!(value instanceof ObjectId)) {
        invalid(`${description} must be a MongoDB ObjectId`);
    }

    return value;
}

function assertPositiveAmount(value) {
    if (
        !Number.isSafeInteger(value) ||
        value <= 0
    ) {
        invalid(
            'Cash Out amount must be a positive safe integer Rupiah'
        );
    }

    return value;
}

function normalizeIdempotencyKey(value) {
    if (
        typeof value !== 'string' ||
        !UUID_V4_PATTERN.test(value)
    ) {
        invalid('idempotencyKey must be a UUID v4');
    }

    return value.toLowerCase();
}

function normalizeTransactionAt(value) {
    if (
        !(value instanceof Date) ||
        !Number.isFinite(value.getTime())
    ) {
        invalid('transactionAt must be a valid Date');
    }

    return new Date(value.getTime());
}

function normalizeDescription(value) {
    if (
        value === undefined ||
        value === null
    ) {
        return null;
    }

    if (typeof value !== 'string') {
        invalid('description must be a string');
    }

    const description = value.trim();

    if (description.length > 500) {
        invalid('description exceeds 500 characters');
    }

    return description || null;
}

/**
 * Normalizes a Cash Out command.
 *
 * Cash Out debits:
 * - Exactly one Physical Account.
 * - Exactly one Allocation LEAF.
 *
 * The command never accepts:
 * - Actor identity.
 * - Transaction number or status.
 * - Stored balances or ledger sequences.
 * - Allocation policy selection.
 * - Client-calculated balance transitions.
 *
 * Physical Account and Allocation LEAF availability
 * must be checked by their authoritative repositories
 * during the atomic posting transaction.
 */
export function normalizeCashOutPostingCommand(input) {
    assertPlainObject(input, 'Cash Out command');

    for (const field of Object.keys(input)) {
        if (!ALLOWED_COMMAND_FIELDS.has(field)) {
            invalid(`Unsupported Cash Out field: ${field}`);
        }
    }

    const accountId = assertObjectId(
        input.accountId,
        'accountId'
    );

    const allocationId = assertObjectId(
        input.allocationId,
        'allocationId'
    );

    const amount = assertPositiveAmount(
        input.amount
    );

    const transactionAt = normalizeTransactionAt(
        input.transactionAt
    );

    const idempotencyKey = normalizeIdempotencyKey(
        input.idempotencyKey
    );

    const description = normalizeDescription(
        input.description
    );

    return {
        accountId,
        allocationId,
        amount,
        transactionAt,
        idempotencyKey,
        description
    };
}

/**
 * Canonical SHA-256 fingerprint.
 *
 * The idempotencyKey itself is deliberately excluded.
 * The fingerprint represents the financial request,
 * not the identifier used for replay lookup.
 *
 * A request using the same actor + idempotency key
 * but a different fingerprint must be rejected by
 * the posting service.
 */
export function fingerprintCashOutCommand(input) {
    const normalized =
        normalizeCashOutPostingCommand(input);

    const canonicalPayload = JSON.stringify({
        type: TRANSACTION_TYPE.CASH_OUT,
        accountId:
            normalized.accountId.toHexString(),
        allocationId:
            normalized.allocationId.toHexString(),
        amount: normalized.amount,
        transactionAt:
            normalized.transactionAt.toISOString(),
        description: normalized.description
    });

    return createHash('sha256')
        .update(canonicalPayload, 'utf8')
        .digest('hex');
}

/**
 * Creates a pure, deterministic Cash Out posting plan.
 *
 * This does NOT:
 * - Write to MongoDB.
 * - Check stored balances.
 * - Generate a transaction number.
 * - Create ledger sequences.
 * - Commit any financial mutation.
 *
 * Those operations belong to the atomic posting
 * service using one MongoDB transaction session.
 */
export function createCashOutPostingPlan({
    command,
    transactionId
}) {
    const normalized =
        normalizeCashOutPostingCommand(command);

    assertObjectId(
        transactionId,
        'transactionId'
    );

    const requestHash =
        fingerprintCashOutCommand(normalized);

    const physicalMovement = {
        accountId: normalized.accountId,
        direction: LEDGER_DIRECTION.OUT,
        amount: normalized.amount
    };

    const physicalLedgerEntry = {
        transactionId,
        accountId: normalized.accountId,
        entryNo: 1,
        direction: LEDGER_DIRECTION.OUT,
        amount: normalized.amount
    };

    const allocationMovement = {
        allocationId: normalized.allocationId,
        transactionId,
        transactionType: TRANSACTION_TYPE.CASH_OUT,
        entryNo: 1,
        direction: LEDGER_DIRECTION.OUT,
        amount: normalized.amount
    };

    return {
        transactionId,
        transactionType: TRANSACTION_TYPE.CASH_OUT,
        accountId: normalized.accountId,
        allocationId: normalized.allocationId,
        amount: normalized.amount,
        transactionAt: normalized.transactionAt,
        idempotencyKey: normalized.idempotencyKey,
        description: normalized.description,
        requestHash,
        physicalMovement,
        physicalLedgerEntry,
        allocationMovement
    };
}
