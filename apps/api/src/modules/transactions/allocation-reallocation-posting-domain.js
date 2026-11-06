
import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

const ALLOWED_COMMAND_FIELDS = new Set([
    'sourceAllocationId',
    'destinationAllocationId',
    'amount',
    'transactionAt',
    'idempotencyKey',
    'description'
]);

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class AllocationReallocationPostingValidationError
    extends Error {
    constructor(message) {
        super(message);

        this.name =
            'AllocationReallocationPostingValidationError';

        this.code = 'VALIDATION_ERROR';
    }
}

function invalid(message) {
    throw new AllocationReallocationPostingValidationError(
        message
    );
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

function assertObjectId(value, fieldName) {
    if (!(value instanceof ObjectId)) {
        invalid(
            `${fieldName} must be a MongoDB ObjectId`
        );
    }

    return value;
}

function assertAmount(value) {
    if (
        !Number.isSafeInteger(value) ||
        value <= 0
    ) {
        invalid(
            'Reallocation amount must be a positive safe integer Rupiah'
        );
    }

    return value;
}

function assertTransactionAt(value) {
    if (
        !(value instanceof Date) ||
        !Number.isFinite(value.getTime())
    ) {
        invalid(
            'transactionAt must be a valid Date'
        );
    }

    return new Date(value.getTime());
}

function normalizeIdempotencyKey(value) {
    if (
        typeof value !== 'string' ||
        !UUID_V4_PATTERN.test(value)
    ) {
        invalid(
            'idempotencyKey must be a UUID v4'
        );
    }

    return value.toLowerCase();
}

function normalizeDescription(value) {
    if (
        value === undefined ||
        value === null
    ) {
        return null;
    }

    if (typeof value !== 'string') {
        invalid(
            'description must be a string'
        );
    }

    const description = value.trim();

    if (description.length > 500) {
        invalid(
            'description exceeds 500 characters'
        );
    }

    return description || null;
}

/**
 * Strict, user-supplied reallocation command.
 *
 * Reallocation moves existing allocation funds:
 *
 *   SOURCE LEAF      OUT amount
 *   DESTINATION LEAF IN  amount
 *
 * It does NOT mutate:
 *   - Physical Account Balance
 *   - Physical Account Ledger
 *   - Allocation Policy
 *
 * Financial and actor metadata must be generated
 * by the trusted application layer.
 *
 * ACTIVE LEAF and sufficient balance checks belong
 * to the authoritative repositories inside the
 * atomic MongoDB transaction.
 */
export function normalizeAllocationReallocationPostingCommand(
    input
) {
    assertPlainObject(
        input,
        'Allocation Reallocation command'
    );

    for (const field of Object.keys(input)) {
        if (!ALLOWED_COMMAND_FIELDS.has(field)) {
            invalid(
                `Unsupported reallocation field: ${field}`
            );
        }
    }

    const sourceAllocationId = assertObjectId(
        input.sourceAllocationId,
        'sourceAllocationId'
    );

    const destinationAllocationId = assertObjectId(
        input.destinationAllocationId,
        'destinationAllocationId'
    );

    if (
        sourceAllocationId.equals(
            destinationAllocationId
        )
    ) {
        invalid(
            'Source and destination allocations must be different'
        );
    }

    const amount = assertAmount(
        input.amount
    );

    const transactionAt = assertTransactionAt(
        input.transactionAt
    );

    const idempotencyKey = normalizeIdempotencyKey(
        input.idempotencyKey
    );

    const description = normalizeDescription(
        input.description
    );

    return {
        sourceAllocationId,
        destinationAllocationId,
        amount,
        transactionAt,
        idempotencyKey,
        description
    };
}

/**
 * Canonical SHA-256 fingerprint.
 *
 * Actor identity and idempotencyKey are excluded.
 * The posting service uses the pair
 * (actorId, idempotencyKey) for lookup.
 *
 * A replay with a different fingerprint is a conflict.
 */
export function fingerprintAllocationReallocationCommand(
    input
) {
    const command =
        normalizeAllocationReallocationPostingCommand(
            input
        );

    const canonicalPayload = JSON.stringify({
        type: TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
        sourceAllocationId:
            command.sourceAllocationId.toHexString(),
        destinationAllocationId:
            command.destinationAllocationId.toHexString(),
        amount: command.amount,
        transactionAt:
            command.transactionAt.toISOString(),
        description: command.description
    });

    return createHash('sha256')
        .update(canonicalPayload, 'utf8')
        .digest('hex');
}

/**
 * Pure deterministic reallocation plan.
 *
 * Produces exactly two movements:
 *
 *   entryNo 1: OUT sourceAllocationId
 *   entryNo 2: IN  destinationAllocationId
 *
 * Both movements are attached to the same financial
 * transaction and carry the same amount.
 *
 * No MongoDB mutation or balance validation is
 * performed here.
 */
export function createAllocationReallocationPostingPlan({
    command,
    transactionId
}) {
    const normalized =
        normalizeAllocationReallocationPostingCommand(
            command
        );

    assertObjectId(
        transactionId,
        'transactionId'
    );

    const requestHash =
        fingerprintAllocationReallocationCommand(
            normalized
        );

    const sourceMovement = {
        allocationId:
            normalized.sourceAllocationId,
        transactionId,
        transactionType:
            TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
        entryNo: 1,
        direction: LEDGER_DIRECTION.OUT,
        amount: normalized.amount
    };

    const destinationMovement = {
        allocationId:
            normalized.destinationAllocationId,
        transactionId,
        transactionType:
            TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
        entryNo: 2,
        direction: LEDGER_DIRECTION.IN,
        amount: normalized.amount
    };

    return {
        transactionId,
        transactionType:
            TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
        sourceAllocationId:
            normalized.sourceAllocationId,
        destinationAllocationId:
            normalized.destinationAllocationId,
        amount: normalized.amount,
        transactionAt: normalized.transactionAt,
        idempotencyKey: normalized.idempotencyKey,
        description: normalized.description,
        requestHash,
        allocationMovements: [
            sourceMovement,
            destinationMovement
        ]
    };
}
