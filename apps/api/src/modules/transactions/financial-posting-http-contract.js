
import { ObjectId } from 'mongodb';

import {
    normalizeCashInPostingCommand
} from './cash-in-posting-domain.js';

import {
    normalizeCashOutPostingCommand
} from './cash-out-posting-domain.js';

import {
    normalizeAllocationReallocationPostingCommand
} from './allocation-reallocation-posting-domain.js';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

const ISO_TIMESTAMP_PATTERN =
    /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,3}))?(Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;

const CASH_IN_FIELDS = new Set([
    'accountId',
    'amount',
    'origin',
    'transactionAt',
    'idempotencyKey',
    'description'
]);

const CASH_OUT_FIELDS = new Set([
    'accountId',
    'allocationId',
    'amount',
    'transactionAt',
    'idempotencyKey',
    'description'
]);

const REALLOCATION_FIELDS = new Set([
    'sourceAllocationId',
    'destinationAllocationId',
    'amount',
    'transactionAt',
    'idempotencyKey',
    'description'
]);

export class FinancialPostingHttpValidationError
    extends Error {
    constructor(message) {
        super(message);

        this.name =
            'FinancialPostingHttpValidationError';

        this.code = 'VALIDATION_ERROR';
    }
}

function invalid(message) {
    throw new FinancialPostingHttpValidationError(
        message
    );
}

function assertPlainBody(body) {
    if (
        body === null ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.getPrototypeOf(body) !==
            Object.prototype
    ) {
        invalid('Request body must be a JSON object');
    }
}

/**
 * Allow only the exact public command fields.
 *
 * In particular:
 * - actorId must come from authenticated session.
 * - transactionNo must be server-generated.
 * - status must be server-generated.
 * - balances and ledger movements are forbidden.
 * - policy selection is forbidden.
 */
function assertAllowedFields(body, allowedFields) {
    assertPlainBody(body);

    for (const field of Reflect.ownKeys(body)) {
        if (
            typeof field !== 'string' ||
            !allowedFields.has(field)
        ) {
            invalid(
                `Unsupported request field: ${String(field)}`
            );
        }

        const descriptor =
            Object.getOwnPropertyDescriptor(
                body,
                field
            );

        if (
            !descriptor ||
            !descriptor.enumerable ||
            !Object.hasOwn(descriptor, 'value')
        ) {
            invalid(
                `Invalid request field: ${field}`
            );
        }
    }
}

/**
 * Accept a 24-character hexadecimal ObjectId string.
 *
 * Do not accept arbitrary ObjectId-like values,
 * numeric values, or instantiated ObjectIds from
 * an HTTP request.
 */
export function parseHttpObjectId(
    value,
    fieldName
) {
    if (
        typeof value !== 'string' ||
        !OBJECT_ID_PATTERN.test(value)
    ) {
        invalid(
            `${fieldName} must be a 24-character hexadecimal ObjectId`
        );
    }

    return new ObjectId(value);
}

/**
 * Accept an ISO 8601 timestamp with explicit zone:
 *
 * 2026-11-07T10:00:00.000+07:00
 * 2026-11-07T03:00:00.000Z
 * 2026-11-07T03:00:00Z
 *
 * Reject date-only and timezone-less timestamps.
 * The calendar date must also be valid.
 */
export function parseHttpTransactionAt(value) {
    if (typeof value !== 'string') {
        invalid(
            'transactionAt must be an ISO 8601 string with timezone'
        );
    }

    const match =
        ISO_TIMESTAMP_PATTERN.exec(value);

    if (!match) {
        invalid(
            'transactionAt must be an ISO 8601 string with timezone'
        );
    }

    const [
        ,
        year,
        month,
        day,
        ,
        ,
        ,
        ,
        timezone
    ] = match;

    const calendarPart =
        `${year}-${month}-${day}`;

    const calendarDate = new Date(
        `${calendarPart}T00:00:00.000Z`
    );

    if (
        !Number.isFinite(calendarDate.getTime()) ||
        calendarDate.toISOString().slice(0, 10) !==
            calendarPart
    ) {
        invalid(
            'transactionAt contains an invalid calendar date'
        );
    }

    if (timezone !== 'Z') {
        const hour = Number(
            timezone.slice(1, 3)
        );

        const minute = Number(
            timezone.slice(4, 6)
        );

        if (hour === 14 && minute !== 0) {
            invalid(
                'transactionAt contains an invalid timezone offset'
            );
        }
    }

    const date = new Date(value);

    if (!Number.isFinite(date.getTime())) {
        invalid(
            'transactionAt must be a valid timestamp'
        );
    }

    return date;
}

function convertBody(
    body,
    allowedFields,
    objectIdFields
) {
    assertAllowedFields(
        body,
        allowedFields
    );

    const converted = {
        ...body
    };

    for (const field of objectIdFields) {
        if (Object.hasOwn(body, field)) {
            converted[field] =
                parseHttpObjectId(
                    body[field],
                    field
                );
        }
    }

    if (
        Object.hasOwn(
            body,
            'transactionAt'
        )
    ) {
        converted.transactionAt =
            parseHttpTransactionAt(
                body.transactionAt
            );
    }

    return converted;
}

/**
 * HTTP -> trusted Cash In domain command.
 *
 * MANUAL and AUTO retain the same domain
 * and active allocation policy semantics.
 */
export function parseCashInHttpCommand(body) {
    const converted = convertBody(
        body,
        CASH_IN_FIELDS,
        ['accountId']
    );

    return normalizeCashInPostingCommand(
        converted
    );
}

/**
 * HTTP -> trusted Cash Out domain command.
 *
 * The user selects exactly one Allocation LEAF.
 * The posting service validates its current state
 * and sufficient funds transactionally.
 */
export function parseCashOutHttpCommand(body) {
    const converted = convertBody(
        body,
        CASH_OUT_FIELDS,
        [
            'accountId',
            'allocationId'
        ]
    );

    return normalizeCashOutPostingCommand(
        converted
    );
}

/**
 * HTTP -> trusted Allocation Reallocation command.
 *
 * Does not accept Physical Account identifiers,
 * allocation policy identifiers or ledger metadata.
 */
export function parseReallocationHttpCommand(
    body
) {
    const converted = convertBody(
        body,
        REALLOCATION_FIELDS,
        [
            'sourceAllocationId',
            'destinationAllocationId'
        ]
    );

    return normalizeAllocationReallocationPostingCommand(
        converted
    );
}
