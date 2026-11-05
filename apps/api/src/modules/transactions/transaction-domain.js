
import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    isPositiveRupiah
} from '@zhr-finance/contracts';

const BOOK_TRANSFER_FIELDS = new Set([
    'sourceAccountId',
    'destinationAccountId',
    'amount',
    'idempotencyKey'
]);

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class TransactionValidationError extends Error {
    constructor(message) {
        super(message);

        this.name = 'TransactionValidationError';
        this.code = 'VALIDATION_ERROR';
    }
}

function assertPlainObject(input) {
    if (
        input === null ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.getPrototypeOf(input) !== Object.prototype
    ) {
        throw new TransactionValidationError(
            'Transaction command must be a plain object'
        );
    }
}

function assertAllowedFields(input) {
    for (const field of Object.keys(input)) {
        if (!BOOK_TRANSFER_FIELDS.has(field)) {
            throw new TransactionValidationError(
                `Unsupported transaction field: ${field}`
            );
        }
    }
}

function assertObjectId(value, fieldName) {
    if (!(value instanceof ObjectId)) {
        throw new TransactionValidationError(
            `${fieldName} must be a MongoDB ObjectId`
        );
    }

    return value;
}

function normalizeIdempotencyKey(value) {
    if (
        typeof value !== 'string' ||
        !UUID_V4_PATTERN.test(value)
    ) {
        throw new TransactionValidationError(
            'idempotencyKey must be a UUID v4'
        );
    }

    return value.toLowerCase();
}

function fingerprintBookTransfer({
    sourceAccountId,
    destinationAccountId,
    amount
}) {
    const canonicalPayload = JSON.stringify({
        type: TRANSACTION_TYPE.BOOK_TRANSFER,
        sourceAccountId: sourceAccountId.toHexString(),
        destinationAccountId: destinationAccountId.toHexString(),
        amount
    });

    return createHash('sha256')
        .update(canonicalPayload, 'utf8')
        .digest('hex');
}

export function normalizeBookTransferCommand(input) {
    assertPlainObject(input);
    assertAllowedFields(input);

    const sourceAccountId = assertObjectId(
        input.sourceAccountId,
        'sourceAccountId'
    );

    const destinationAccountId = assertObjectId(
        input.destinationAccountId,
        'destinationAccountId'
    );

    if (sourceAccountId.equals(destinationAccountId)) {
        throw new TransactionValidationError(
            'Source and destination accounts must be different'
        );
    }

    if (!isPositiveRupiah(input.amount)) {
        throw new TransactionValidationError(
            'Transfer amount must be a positive safe integer Rupiah'
        );
    }

    const idempotencyKey = normalizeIdempotencyKey(
        input.idempotencyKey
    );

    const command = {
        type: TRANSACTION_TYPE.BOOK_TRANSFER,
        sourceAccountId,
        destinationAccountId,
        amount: input.amount,
        idempotencyKey
    };

    return {
        ...command,
        requestHash: fingerprintBookTransfer(command)
    };
}
