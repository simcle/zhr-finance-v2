
import { ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    parseCashInHttpCommand,
    parseCashOutHttpCommand,
    parseReallocationHttpCommand
} from './financial-posting-http-contract.js';

const CONFLICT_CODES = new Set([
    'CONFLICT',
    'IDEMPOTENCY_CONFLICT',
    'ACCOUNT_UNAVAILABLE',
    'ALLOCATION_UNAVAILABLE',
    'INSUFFICIENT_BALANCE',
    'INSUFFICIENT_FUNDS',
    'BALANCE_NOT_INITIALIZED'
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

    if (expectedType === TRANSACTION_TYPE.CASH_IN) {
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
    }

    if (expectedType === TRANSACTION_TYPE.CASH_OUT) {
        result.accountId = requireObjectId(
            record.accountId,
            'accountId'
        );

        result.allocationId = requireObjectId(
            record.allocationId,
            'allocationId'
        );

        return result;
    }

    if (
        expectedType ===
        TRANSACTION_TYPE.ALLOCATION_REALLOCATION
    ) {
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
    }

    throw new TypeError(
        'Unsupported financial posting type'
    );
}

export function mapFinancialPostingError(error) {
    if (
        error?.hasErrorLabel?.(
            'UnknownTransactionCommitResult'
        ) === true
    ) {
        return {
            statusCode: 503,
            body: {
                error: {
                    code: 'COMMIT_OUTCOME_UNKNOWN',
                    message:
                        'Transaction outcome could not be confirmed. Check using the same idempotency key.'
                }
            }
        };
    }

    if (error?.code === 'VALIDATION_ERROR') {
        return {
            statusCode: 400,
            body: {
                error: {
                    code: 'VALIDATION_ERROR',
                    message: error.message
                }
            }
        };
    }

    if (error?.code === 'IDEMPOTENCY_CONFLICT') {
        return {
            statusCode: 409,
            body: {
                error: {
                    code: 'IDEMPOTENCY_CONFLICT',
                    message:
                        'Idempotency key has already been used for a different transaction'
                }
            }
        };
    }

    if (CONFLICT_CODES.has(error?.code)) {
        return {
            statusCode: 409,
            body: {
                error: {
                    code: error.code,
                    message:
                        'Financial transaction cannot be posted'
                }
            }
        };
    }

    // Fail closed and do not expose unexpected
    // database, configuration, or internal error text.
    return {
        statusCode: 500,
        body: {
            error: {
                code: 'INTERNAL_ERROR',
                message: 'Internal server error'
            }
        }
    };
}

/**
 * Registers Cash In, Cash Out, and Reallocation.
 *
 * Every endpoint requires:
 * - Authenticated session
 * - Write authorization (ADMIN / FINANCE)
 * - Valid Origin
 * - Trusted actor ObjectId
 *
 * Security dependencies must come from the
 * existing application authentication framework.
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

                    const record = await postingMethod.call(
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

                    return reply.code(201).send({
                        data
                    });
                } catch (error) {
                    // Preserve the internal error in
                    // application logging while sending
                    // only a safe public response.
                    request.log.error(
                        { err: error },
                        'Financial posting request failed'
                    );

                    const mapped =
                        mapFinancialPostingError(error);

                    return reply
                        .code(mapped.statusCode)
                        .send(mapped.body);
                }
            }
        );
    }
}
