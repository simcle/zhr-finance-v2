
import {
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    apiRequest,
    ApiError
} from './api.js';

const BASE_PATH = '/api/v1/transactions/reallocation';

const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const UTC_TIMESTAMP_PATTERN =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const INPUT_FIELDS = new Set([
    'sourceAllocationId',
    'destinationAllocationId',
    'amount',
    'transactionAt',
    'description',
    'idempotencyKey'
]);

export class ReallocationValidationError extends TypeError {
    constructor(field, message) {
        super(message);

        this.name = 'ReallocationValidationError';
        this.field = field;
    }
}

function invalidResponse(message) {
    return new ApiError(
        502,
        'INVALID_RESPONSE',
        message
    );
}

function isRecord(value) {
    return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value)
    );
}

function isPlainRecord(value) {
    return (
        isRecord(value) &&
        Object.getPrototypeOf(value) ===
            Object.prototype
    );
}

function isObjectId(value) {
    return (
        typeof value === 'string' &&
        OBJECT_ID_PATTERN.test(value)
    );
}

function isUtcTimestamp(value) {
    if (
        typeof value !== 'string' ||
        !UTC_TIMESTAMP_PATTERN.test(value)
    ) {
        return false;
    }

    const date = new Date(value);

    return (
        Number.isFinite(date.getTime()) &&
        date.toISOString() === value
    );
}

function normalizeAmount(value) {
    let amount = value;

    if (typeof value === 'string') {
        if (!/^[1-9]\d*$/.test(value)) {
            throw new ReallocationValidationError(
                'amount',
                'Amount harus berupa bilangan Rupiah positif.'
            );
        }

        amount = Number(value);
    }

    if (
        !Number.isSafeInteger(amount) ||
        amount <= 0
    ) {
        throw new ReallocationValidationError(
            'amount',
            'Amount harus berupa integer positif yang aman.'
        );
    }

    return amount;
}

function assertInputFields(input) {
    if (!isPlainRecord(input)) {
        throw new ReallocationValidationError(
            'form',
            'Data Reallocation harus berupa objek.'
        );
    }

    for (const field of Reflect.ownKeys(input)) {
        if (
            typeof field !== 'string' ||
            !INPUT_FIELDS.has(field)
        ) {
            throw new ReallocationValidationError(
                'form',
                'Data Reallocation memiliki field yang tidak diizinkan.'
            );
        }

        const descriptor =
            Object.getOwnPropertyDescriptor(
                input,
                field
            );

        if (
            !descriptor ||
            !descriptor.enumerable ||
            !Object.hasOwn(descriptor, 'value')
        ) {
            throw new ReallocationValidationError(
                'form',
                'Properti input Reallocation tidak valid.'
            );
        }
    }
}

export function normalizeReallocationInput(input) {
    assertInputFields(input);

    if (!isObjectId(input.sourceAllocationId)) {
        throw new ReallocationValidationError(
            'sourceAllocationId',
            'Pilih Allocation LEAF sumber yang valid.'
        );
    }

    if (!isObjectId(input.destinationAllocationId)) {
        throw new ReallocationValidationError('destinationAllocationId', 'Pilih Allocation LEAF tujuan yang valid.');
    }

    if (input.sourceAllocationId.toLowerCase() === input.destinationAllocationId.toLowerCase()) {
        throw new ReallocationValidationError('destinationAllocationId', 'Sumber dan tujuan harus berbeda.');
    }

    const amount = normalizeAmount(input.amount);

    if (!isUtcTimestamp(input.transactionAt)) {
        throw new ReallocationValidationError(
            'transactionAt',
            'Tanggal transaksi harus berupa ISO UTC yang valid.'
        );
    }

    if (
        typeof input.idempotencyKey !== 'string' ||
        !UUID_V4_PATTERN.test(input.idempotencyKey)
    ) {
        throw new ReallocationValidationError(
            'idempotencyKey',
            'Idempotency key harus UUID v4.'
        );
    }

    if (
        input.description !== undefined &&
        input.description !== null &&
        typeof input.description !== 'string'
    ) {
        throw new ReallocationValidationError(
            'description',
            'Description harus berupa teks.'
        );
    }

    const description =
        (input.description ?? '').trim() || null;

    if (
        description !== null &&
        description.length > 500
    ) {
        throw new ReallocationValidationError(
            'description',
            'Description maksimal 500 karakter.'
        );
    }

    return {
        sourceAllocationId: input.sourceAllocationId.toLowerCase(),
        destinationAllocationId: input.destinationAllocationId.toLowerCase(),
        amount,
        transactionAt: input.transactionAt,
        description,
        idempotencyKey:
            input.idempotencyKey.toLowerCase()
    };
}

function normalizePostedReallocation(record, input) {
    if (
        !isRecord(record) ||
        !isObjectId(record.id) ||
        typeof record.transactionNo !== 'string' ||
        record.transactionNo.length === 0 ||
        record.type !== TRANSACTION_TYPE.ALLOCATION_REALLOCATION ||
        record.status !== 'POSTED' ||
        !Number.isSafeInteger(record.amount) ||
        record.amount <= 0 ||
        !isUtcTimestamp(record.transactionAt) ||
        !isUtcTimestamp(record.postedAt) ||
        !isObjectId(record.sourceAllocationId) ||
        !isObjectId(record.destinationAllocationId) ||
        (
            record.description !== null &&
            typeof record.description !== 'string'
        )
    ) {
        throw invalidResponse(
            'Respons posting Reallocation tidak valid.'
        );
    }

    if (
        record.sourceAllocationId.toLowerCase() !==
            input.sourceAllocationId ||
        record.destinationAllocationId.toLowerCase() !== input.destinationAllocationId ||
        record.description !== input.description ||
        record.amount !== input.amount ||
        record.transactionAt !== input.transactionAt
    ) {
        throw invalidResponse(
            'Respons posting Reallocation tidak sesuai dengan request.'
        );
    }

    // Explicit public allowlist.
    // Never expose requestHash, postedBy,
    // idempotencyKey, or internal metadata.
    return {
        id: record.id.toLowerCase(),
        transactionNo: record.transactionNo,
        type: record.type,
        status: record.status,
        amount: record.amount,
        transactionAt: record.transactionAt,
        postedAt: record.postedAt,
        description: record.description,
        sourceAllocationId: record.sourceAllocationId.toLowerCase(),
        destinationAllocationId: record.destinationAllocationId.toLowerCase()
    };
}

export async function postReallocation(input) {
    // Validation runs before any HTTP request.
    const payload = normalizeReallocationInput(input);

    const response = await apiRequest(
        BASE_PATH,
        {
            method: 'POST',
            body: payload
        }
    );

    // If HTTP has succeeded but the response is
    // malformed, the posting outcome may already
    // be committed. The caller must preserve the
    // original idempotencyKey.
    return normalizePostedReallocation(
        response?.data,
        payload
    );
}
