
import { ObjectId } from 'mongodb';

import {
    USER_ROLE,
    READ_TRANSACTION_TYPE as TRANSACTION_TYPE,
    TRANSACTION_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

import {
    FinancialTransactionReadValidationError
} from './financial-transaction-read-repository.js';

const READ_QUERY_FIELDS = new Set([
    'type',
    'status',
    'postedFrom',
    'postedTo',
    'limit',
    'skip'
]);

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

const ISO_TIMESTAMP_PATTERN =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):(\d{2}))$/;

function validationError(message) {
    return new FinancialTransactionReadValidationError(
        message
    );
}

function parseObjectId(value) {
    if (
        typeof value !== 'string' ||
        !OBJECT_ID_PATTERN.test(value)
    ) {
        throw validationError(
            'Invalid financial transaction ID'
        );
    }

    return new ObjectId(value);
}

function parseIntegerQuery(
    value,
    fieldName,
    defaultValue,
    min,
    max
) {
    if (value === undefined) {
        return defaultValue;
    }

    if (
        typeof value !== 'string' ||
        !/^(0|[1-9]\d*)$/.test(value)
    ) {
        throw validationError(
            `Invalid ${fieldName} query parameter`
        );
    }

    const number = Number(value);

    if (
        !Number.isSafeInteger(number) ||
        number < min ||
        number > max
    ) {
        throw validationError(
            `Invalid ${fieldName} query parameter`
        );
    }

    return number;
}

/**
 * Strict ISO8601 timestamp with explicit timezone.
 *
 * Examples:
 * 2026-11-08T10:00:00Z
 * 2026-11-08T10:00:00.000+07:00
 *
 * Timezone-less dates and invalid calendar dates
 * are rejected rather than silently normalized.
 */
function parsePostedAt(value, fieldName) {
    if (value === undefined) {
        return undefined;
    }

    if (typeof value !== 'string') {
        throw validationError(
            `${fieldName} must be an ISO8601 timestamp`
        );
    }

    const match = ISO_TIMESTAMP_PATTERN.exec(value);

    if (!match) {
        throw validationError(
            `${fieldName} must include an explicit timezone`
        );
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);

    const millisecond = Number(
        (match[7] ?? '0').padEnd(3, '0')
    );

    if (
        year < 1000 ||
        month < 1 ||
        month > 12 ||
        day < 1 ||
        day > 31 ||
        hour > 23 ||
        minute > 59 ||
        second > 59
    ) {
        throw validationError(
            `Invalid ${fieldName} calendar timestamp`
        );
    }

    const wallTime = new Date(
        Date.UTC(
            year,
            month - 1,
            day,
            hour,
            minute,
            second,
            millisecond
        )
    );

    if (
        wallTime.getUTCFullYear() !== year ||
        wallTime.getUTCMonth() !== month - 1 ||
        wallTime.getUTCDate() !== day ||
        wallTime.getUTCHours() !== hour ||
        wallTime.getUTCMinutes() !== minute ||
        wallTime.getUTCSeconds() !== second
    ) {
        throw validationError(
            `Invalid ${fieldName} calendar timestamp`
        );
    }

    let offsetMinutes = 0;

    if (match[8] !== 'Z') {
        const offsetHour = Number(match[10]);
        const offsetMinute = Number(match[11]);

        if (
            offsetHour > 14 ||
            offsetMinute > 59 ||
            (offsetHour === 14 && offsetMinute !== 0)
        ) {
            throw validationError(
                `Invalid ${fieldName} timezone offset`
            );
        }

        const sign = match[9] === '+' ? 1 : -1;

        offsetMinutes = sign * (
            offsetHour * 60 + offsetMinute
        );
    }

    const result = new Date(
        wallTime.getTime() -
        offsetMinutes * 60_000
    );

    if (!Number.isFinite(result.getTime())) {
        throw validationError(
            `Invalid ${fieldName} timestamp`
        );
    }

    return result;
}

export function parseFinancialReadQuery(query = {}) {
    if (
        query === null ||
        typeof query !== 'object' ||
        Array.isArray(query)
    ) {
        throw validationError(
            'Invalid transaction list query'
        );
    }

    for (const field of Object.keys(query)) {
        if (!READ_QUERY_FIELDS.has(field)) {
            throw validationError(
                `Unsupported query parameter: ${field}`
            );
        }
    }

    if (
        query.type !== undefined &&
        !isEnumValue(
            TRANSACTION_TYPE,
            query.type
        )
    ) {
        throw validationError(
            'Invalid financial transaction type'
        );
    }

    if (
        query.status !== undefined &&
        !isEnumValue(
            TRANSACTION_STATUS,
            query.status
        )
    ) {
        throw validationError(
            'Invalid financial transaction status'
        );
    }

    const postedFrom = parsePostedAt(
        query.postedFrom,
        'postedFrom'
    );

    const postedTo = parsePostedAt(
        query.postedTo,
        'postedTo'
    );

    if (
        postedFrom &&
        postedTo &&
        postedFrom.getTime() > postedTo.getTime()
    ) {
        throw validationError(
            'postedFrom must not exceed postedTo'
        );
    }

    return {
        type: query.type,
        status: query.status,
        postedFrom,
        postedTo,

        limit: parseIntegerQuery(
            query.limit,
            'limit',
            20,
            1,
            100
        ),

        skip: parseIntegerQuery(
            query.skip,
            'skip',
            0,
            0,
            100000
        )
    };
}

function publicId(value) {
    if (!(value instanceof ObjectId)) {
        throw new TypeError(
            'Invalid persisted MongoDB identifier'
        );
    }

    return value.toHexString();
}

function publicDate(value) {
    if (
        !(value instanceof Date) ||
        !Number.isFinite(value.getTime())
    ) {
        throw new TypeError(
            'Invalid persisted transaction timestamp'
        );
    }

    return value.toISOString();
}

export function publicFinancialTransaction(
    record
) {
    if (
        !record ||
        !isEnumValue(TRANSACTION_TYPE, record.type) ||
        !isEnumValue(TRANSACTION_STATUS, record.status) ||
        typeof record.transactionNo !== 'string' ||
        record.transactionNo.length === 0 ||
        !Number.isSafeInteger(record.amount) ||
        record.amount <= 0
    ) {
        throw new TypeError(
            'Invalid persisted financial transaction'
        );
    }

    const result = {
        id: publicId(record._id),
        transactionNo: record.transactionNo,
        type: record.type,
        status: record.status,
        amount: record.amount,
        postedAt: publicDate(record.postedAt)
    };

    // Book Transfer existing does not have these
    // fields. Do not synthesize or backfill them.
    if (record.transactionAt !== undefined) {
        result.transactionAt = publicDate(
            record.transactionAt
        );
    }

    if (record.description !== undefined) {
        if (
            record.description !== null &&
            typeof record.description !== 'string'
        ) {
            throw new TypeError(
                'Invalid persisted transaction description'
            );
        }

        result.description = record.description;
    }

    switch (record.type) {
        case TRANSACTION_TYPE.BOOK_TRANSFER:
            result.sourceAccountId = publicId(
                record.sourceAccountId
            );

            result.destinationAccountId = publicId(
                record.destinationAccountId
            );

            break;

        case TRANSACTION_TYPE.CASH_IN_REVERSAL:
        case TRANSACTION_TYPE.CASH_IN:
            result.accountId = publicId(
                record.accountId
            );

            result.origin = record.origin;
            result.policyId = publicId(
                record.policyId
            );
            result.policyVersion =
                record.policyVersion;

            break;

        case TRANSACTION_TYPE.CASH_OUT_REVERSAL:
        case TRANSACTION_TYPE.CASH_OUT:
            result.accountId = publicId(
                record.accountId
            );

            result.allocationId = publicId(
                record.allocationId
            );

            break;

        case TRANSACTION_TYPE.ALLOCATION_REALLOCATION:
            result.sourceAllocationId = publicId(
                record.sourceAllocationId
            );

            result.destinationAllocationId = publicId(
                record.destinationAllocationId
            );

            break;

        default:
            throw new TypeError(
                'Unsupported financial transaction type'
            );
    }

    Object.assign(result, publicRevisionFields(record));

    // Explicit allowlist:
    // idempotencyKey and requestHash
    // are intentionally excluded.
    return result;
}

export function publicRevisionFields(record) {
    const result={};
    if(record.resolutionState!==undefined){
        if(![TRANSACTION_TYPE.CASH_IN,TRANSACTION_TYPE.CASH_OUT].includes(record.type)||record.status!=='POSTED'||!['NONE','REVERSED','CORRECTED'].includes(record.resolutionState))throw new TypeError('Invalid resolution state');
        result.resolutionState=record.resolutionState;
    }
    for(const field of ['reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId']){
        if(record[field]!==undefined)result[field]=publicId(record[field]);
    }
    if(record.type===TRANSACTION_TYPE.CASH_OUT_REVERSAL){
        if(record.status!=='POSTED'||!(record.postedBy instanceof ObjectId)||!result.reversesTransactionId||!['REVERSE_CASH_OUT','CORRECT_CASH_OUT'].includes(record.operation)||
            (record.operation==='CORRECT_CASH_OUT')!==!!result.replacementTransactionId||typeof record.reason!=='string'||record.reason.trim()!==record.reason||!record.reason||record.reason.length>500)throw new TypeError('Invalid Cash Out reversal');
        result.operation=record.operation;result.reason=record.reason;
    }
    if(record.type===TRANSACTION_TYPE.CASH_IN_REVERSAL){
        if(record.status!=='POSTED'||!(record.postedBy instanceof ObjectId)||!result.reversesTransactionId||!['REVERSE_CASH_IN','CORRECT_CASH_IN'].includes(record.operation)||
            (record.operation==='CORRECT_CASH_IN')!==!!result.replacementTransactionId||
            typeof record.reason!=='string'||record.reason.trim()!==record.reason||!record.reason||record.reason.length>500)throw new TypeError('Invalid reversal');
        result.operation=record.operation;result.reason=record.reason;
    }
    if(Object.keys(result).length&&record.postedBy!==undefined)result.postedBy=publicId(record.postedBy);
    if(record.historicalPolicy){const policy=record.historicalPolicy;
        if(!Number.isSafeInteger(policy.version)||policy.version<1||typeof policy.name!=='string'||!policy.name.trim()||publicId(policy.id)!==publicId(record.policyId)||policy.version!==record.policyVersion)throw new TypeError('Invalid historical policy');
        result.historicalPolicy={id:publicId(policy.id),version:policy.version,name:policy.name};
    }
    return result;
}

function publicLedgerEntry(entry, dimension) {
    const result = {
        id: publicId(entry._id),
        transactionId: publicId(
            entry.transactionId
        ),
        transactionType: entry.transactionType,
        entryNo: entry.entryNo,
        sequence: entry.sequence,
        direction: entry.direction,
        amount: entry.amount,
        balanceBefore: entry.balanceBefore,
        balanceAfter: entry.balanceAfter,
        createdAt: publicDate(entry.createdAt)
    };

    if (dimension === 'physical') {
        result.accountId = publicId(
            entry.accountId
        );
    } else {
        result.allocationId = publicId(
            entry.allocationId
        );
    }

    // Explicit allowlist:
    // createdBy and internal metadata excluded.
    return result;
}

export function publicFinancialLedgers(result) {
    if (
        !result ||
        !Array.isArray(result.physicalLedger) ||
        !Array.isArray(result.allocationLedger)
    ) {
        throw new TypeError(
            'Invalid persisted financial ledger result'
        );
    }

    return {
        transactionId: publicId(
            result.transactionId
        ),

        physicalLedger: result.physicalLedger.map(
            (entry) => publicLedgerEntry(
                entry,
                'physical'
            )
        ),

        allocationLedger: result.allocationLedger.map(
            (entry) => publicLedgerEntry(
                entry,
                'allocation'
            )
        )
    };
}

function sendError(
    request,
    reply,
    statusCode,
    code,
    message
) {
    return reply
        .code(statusCode)
        .header('Cache-Control', 'no-store')
        .send({
            error: {
                code,
                message,
                requestId: request.id
            }
        });
}

async function executeRead(
    request,
    reply,
    operation
) {
    try {
        return await operation();
    } catch (error) {
        if(error?.code==='REVISION_LIMIT_EXCEEDED')return sendError(request,reply,409,'REVISION_LIMIT_EXCEEDED','Revision read resource limit exceeded.');
        if (
            error instanceof
                FinancialTransactionReadValidationError
        ) {
            return sendError(
                request,
                reply,
                400,
                'VALIDATION_ERROR',
                error.message
            );
        }

        request.log.error(
            { err: error },
            'Financial transaction read failed'
        );

        return sendError(
            request,
            reply,
            500,
            'INTERNAL_SERVER_ERROR',
            'Internal server error.'
        );
    }
}

// Informational only: reuse the writer's authoritative authorization/readiness
// check, coalesced and cached for five seconds to avoid per-detail index discovery.
export function cashInRevisionCapability(service, now = Date.now) {
    let expires = 0, available = false, pending = null;
    return async user => {
        if (user?.role !== USER_ROLE.ADMIN || user.status !== 'ACTIVE' ||
            service?.enabled !== true || service.ready !== true ||
            typeof service.authorize !== 'function') return false;
        if (now() < expires) return available;
        if (!pending) pending = Promise.resolve().then(() => service.authorize(user))
            .then(() => true, () => false).then(value => {
                available = value;
                expires = now() + 5000;
                pending = null;
                return available;
            });
        const result = await pending;
        return result && service.enabled === true && service.ready === true;
    };
}

export async function registerFinancialReadRoutes(
    app,
    options
) {
    const {
        transactions,
        guards,
        cashInRevisions,
        cashOutRevisions
    } = options ?? {};

    if (
        typeof transactions?.list !== 'function' ||
        typeof transactions?.findById !== 'function' ||
        typeof transactions?.listLedgersByTransaction !==
            'function'
    ) {
        throw new Error(
            'Financial Transaction Read Repository is required'
        );
    }

    if (
        typeof guards?.requireAuth !== 'function' ||
        typeof guards?.authorizeRoles !== 'function'
    ) {
        throw new Error(
            'Authentication and read authorization are required'
        );
    }

    const revisionAvailable = cashInRevisionCapability(cashInRevisions);
    const cashOutRevisionAvailable = cashInRevisionCapability(cashOutRevisions);

    const readGuards = [
        guards.requireAuth,

        guards.authorizeRoles(
            USER_ROLE.ADMIN,
            USER_ROLE.FINANCE,
            USER_ROLE.VIEWER
        )
    ];

    const routeOptions = {
        onRequest: async (request, reply) => {
            reply.header(
                'Cache-Control',
                'no-store'
            );
        },

        preHandler: readGuards
    };

    // ====================================================
    // GET /api/v1/transactions
    // ====================================================

    app.get(
        '/',
        routeOptions,
        async (request, reply) => {
            return executeRead(
                request,
                reply,
                async () => {
                    const filters =
                        parseFinancialReadQuery(
                            request.query
                        );

                    const result =
                        await transactions.list(filters);

                    if (
                        !result ||
                        !Array.isArray(result.items)
                    ) {
                        throw new TypeError(
                            'Invalid transaction list result'
                        );
                    }

                    return reply.code(200).send({
                        items: result.items.map(
                            publicFinancialTransaction
                        ),

                        pagination: result.pagination
                    });
                }
            );
        }
    );

    // ====================================================
    // GET /api/v1/transactions/:id
    // ====================================================

    app.get(
        '/:id',
        routeOptions,
        async (request, reply) => {
            return executeRead(
                request,
                reply,
                async () => {
                    const transactionId =
                        parseObjectId(
                            request.params.id
                        );

                    const transaction =
                        await transactions.findById(
                            transactionId
                        );

                    if (!transaction) {
                        return sendError(
                            request,
                            reply,
                            404,
                            'NOT_FOUND',
                            'Financial transaction not found.'
                        );
                    }

                    return reply.code(200).send({
                        transaction:
                            publicFinancialTransaction(
                                transaction
                            ),
                        capabilities: {cashInRevision: {
                            available: await revisionAvailable(request.authUser)
                        },cashOutRevision:{available:await cashOutRevisionAvailable(request.authUser)}}
                    });
                }
            );
        }
    );

    // ====================================================
    // GET /api/v1/transactions/:id/ledger
    // ====================================================

    app.get(
        '/:id/ledger',
        routeOptions,
        async (request, reply) => {
            return executeRead(
                request,
                reply,
                async () => {
                    const transactionId =
                        parseObjectId(
                            request.params.id
                        );

                    const ledger =
                        await transactions
                            .listLedgersByTransaction(
                                transactionId
                            );

                    if (!ledger) {
                        return sendError(
                            request,
                            reply,
                            404,
                            'NOT_FOUND',
                            'Financial transaction not found.'
                        );
                    }

                    return reply.code(200).send({
                        ledger: publicFinancialLedgers(
                            ledger
                        )
                    });
                }
            );
        }
    );
}
