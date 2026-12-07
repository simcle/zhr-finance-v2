
import { ObjectId } from 'mongodb';
import { mapTransactionNumberError } from './transaction-number-http-contract.js';

import {
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    parseCashInHttpCommand,
    parseCashOutHttpCommand,
    parseReallocationHttpCommand
} from './financial-posting-http-contract.js';

import {
    AllocationNotFoundError
} from '../allocations/allocation-repository.js';

import {
    AllocationPolicyNotFoundError
} from '../allocations/allocation-policy-repository.js';

const CONFLICT_CODES = new Set([
    'CONFLICT',
    'ACCOUNT_UNAVAILABLE',
    'ALLOCATION_UNAVAILABLE',
    'INSUFFICIENT_BALANCE',
    'INSUFFICIENT_FUNDS',
    'BALANCE_NOT_INITIALIZED',
    'BALANCE_OVERFLOW'
]);

const ROUTES = [
    {
        path: '/api/v1/transactions/cash-in',
        service: 'cashIn',
        method: 'postCashIn',
        parse: parseCashInHttpCommand,
        type: TRANSACTION_TYPE.CASH_IN
    },
    {
        path: '/api/v1/transactions/cash-out',
        service: 'cashOut',
        method: 'postCashOut',
        parse: parseCashOutHttpCommand,
        type: TRANSACTION_TYPE.CASH_OUT
    },
    {
        path: '/api/v1/transactions/reallocation',
        service: 'reallocation',
        method: 'postAllocationReallocation',
        parse: parseReallocationHttpCommand,
        type: TRANSACTION_TYPE.ALLOCATION_REALLOCATION
    }
];

function requiredFunction(value, name) {
    if (typeof value !== 'function') {
        throw new TypeError(
            `${name} must be a function`
        );
    }

    return value;
}

function requireObjectId(value, fieldName) {
    if (!(value instanceof ObjectId)) {
        throw new TypeError(
            `${fieldName} must be a MongoDB ObjectId`
        );
    }

    return value.toHexString();
}

function requireDate(value, fieldName) {
    if (
        !(value instanceof Date) ||
        !Number.isFinite(value.getTime())
    ) {
        throw new TypeError(
            `${fieldName} must be a valid Date`
        );
    }

    return value.toISOString();
}

/**
 * Public response allowlist.
 *
 * Internal fields must never be returned to clients:
 * - postedBy
 * - requestHash
 * - balance guard state
 * - ledger internal sequence
 * - session metadata
 */
export function serializeFinancialPosting(
    record,
    expectedType
) {
    if (
        !record ||
        typeof record !== 'object' ||
        record.type !== expectedType ||
        record.status !== 'POSTED'
    ) {
        throw new TypeError(
            'Invalid financial posting result'
        );
    }

    if (
        typeof record.transactionNo !== 'string' ||
        !record.transactionNo
    ) {
        throw new TypeError(
            'Invalid transaction number'
        );
    }

    if (
        !Number.isSafeInteger(record.amount) ||
        record.amount <= 0
    ) {
        throw new TypeError(
            'Invalid posted transaction amount'
        );
    }

    const result = {
        id: requireObjectId(
            record._id,
            'transactionId'
        ),
        transactionNo: record.transactionNo,
        type: record.type,
        status: record.status,
        amount: record.amount,
        transactionAt: requireDate(
            record.transactionAt,
            'transactionAt'
        ),
        description: record.description ?? null,
        postedAt: requireDate(
            record.postedAt,
            'postedAt'
        )
    };

    switch (expectedType) {
        case TRANSACTION_TYPE.CASH_IN:
            result.accountId = requireObjectId(
                record.accountId,
                'accountId'
            );

            result.origin = record.origin;

            result.policyId = requireObjectId(
                record.policyId,
                'policyId'
            );

            result.policyVersion =
                record.policyVersion;

            return result;

        case TRANSACTION_TYPE.CASH_OUT:
            result.accountId = requireObjectId(
                record.accountId,
                'accountId'
            );

            result.allocationId = requireObjectId(
                record.allocationId,
                'allocationId'
            );

            return result;

        case TRANSACTION_TYPE.ALLOCATION_REALLOCATION:
            result.sourceAllocationId =
                requireObjectId(
                    record.sourceAllocationId,
                    'sourceAllocationId'
                );

            result.destinationAllocationId =
                requireObjectId(
                    record.destinationAllocationId,
                    'destinationAllocationId'
                );

            return result;

        default:
            throw new TypeError(
                'Unsupported financial posting type'
            );
    }
}

function publicError(
    statusCode,
    code,
    message
) {
    return {
        statusCode,
        body: {
            error: {
                code,
                message
            }
        }
    };
}

/**
 * This mapping is deliberately restrictive:
 *
 * - Known business conflicts use HTTP 409.
 * - Known request validation uses HTTP 400.
 * - Unknown commit outcome uses HTTP 503.
 * - Unexpected internal failures use HTTP 500.
 *
 * Do not map raw MongoDB duplicate key errors
 * directly into a successful or replayed posting.
 */
export function mapFinancialPostingError(error) {
    if (
        error?.hasErrorLabel?.(
            'UnknownTransactionCommitResult'
        ) === true
    ) {
        return publicError(
            503,
            'COMMIT_OUTCOME_UNKNOWN',
            'Transaction outcome could not be confirmed. Check using the same idempotency key.'
        );
    }

    const numbering = mapTransactionNumberError(error);
    if (numbering) return publicError(numbering.statusCode, numbering.code, numbering.message);

    if (error?.code === 'VALIDATION_ERROR') {
        return publicError(
            400,
            'VALIDATION_ERROR',
            error.message
        );
    }

    if (error?.code === 'IDEMPOTENCY_CONFLICT') {
        return publicError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'Idempotency key has already been used for a different transaction.'
        );
    }

    // A known unavailable Allocation or Policy is a
    // business posting conflict, not a missing URL.
    if (
        error instanceof AllocationNotFoundError ||
        error instanceof AllocationPolicyNotFoundError
    ) {
        return publicError(
            409,
            'CONFLICT',
            'Required allocation or allocation policy is unavailable.'
        );
    }

    if (CONFLICT_CODES.has(error?.code)) {
        const code =
            error.code === 'INSUFFICIENT_BALANCE'
                ? 'INSUFFICIENT_BALANCE'
                : 'CONFLICT';

        return publicError(
            409,
            code,
            'Financial transaction cannot be posted.'
        );
    }

    // TRANSACTION_REQUIRED, unknown NOT_FOUND,
    // unexpected MongoDB errors and all other
    // infrastructure failures must fail closed.
    return publicError(
        500,
        'INTERNAL_ERROR',
        'Internal server error.'
    );
}

/**
 * Requires security hooks supplied by createApp():
 *
 * authenticate:
 *   Real JWT HttpOnly cookie and active session.
 *
 * authorizeWrite:
 *   ADMIN or FINANCE.
 *
 * verifyOrigin:
 *   Exact configured allowed origin.
 *
 * getActorId:
 *   Authenticated request.authUser._id.
 */
export async function financialPostingRoutes(
    fastify,
    options
) {
    const { services, security } = options ?? {};

    if (!services || !security) {
        throw new TypeError(
            'Financial posting services and security are required'
        );
    }

    const authenticate = requiredFunction(
        security.authenticate,
        'security.authenticate'
    );

    const authorizeWrite = requiredFunction(
        security.authorizeWrite,
        'security.authorizeWrite'
    );

    const verifyOrigin = requiredFunction(
        security.verifyOrigin,
        'security.verifyOrigin'
    );

    const getActorId = requiredFunction(
        security.getActorId,
        'security.getActorId'
    );

    for (const route of ROUTES) {
        const service = services[route.service];

        if (!service) {
            throw new TypeError(
                `Missing financial posting service: ${route.service}`
            );
        }

        const postingMethod = requiredFunction(
            service[route.method],
            `services.${route.service}.${route.method}`
        );

        fastify.post(
            route.path,
            {
                onRequest: async (request, reply) => {
                    reply.header(
                        'Cache-Control',
                        'no-store'
                    );
                },

                preHandler: [
                    authenticate,
                    authorizeWrite,
                    verifyOrigin
                ]
            },
            async (request, reply) => {
                try {
                    const actorId =
                        getActorId(request);

                    if (!(actorId instanceof ObjectId)) {
                        throw new TypeError(
                            'Authenticated actor is missing or invalid'
                        );
                    }

                    const input = route.parse(
                        request.body
                    );

                    const record =
                        await postingMethod.call(
                            service,
                            {
                                input,
                                actorId
                            }
                        );

                    const data =
                        serializeFinancialPosting(
                            record,
                            route.type
                        );

                    return reply
                        .code(201)
                        .header(
                            'Cache-Control',
                            'no-store'
                        )
                        .send({ data });
                } catch (error) {
                    request.log.error(
                        { err: error },
                        'Financial posting request failed'
                    );

                    const mapped =
                        mapFinancialPostingError(error);

                    return reply
                        .code(mapped.statusCode)
                        .header(
                            'Cache-Control',
                            'no-store'
                        )
                        .send({
                            error: {
                                ...mapped.body.error,
                                requestId: request.id
                            }
                        });
                }
            }
        );
    }
}
