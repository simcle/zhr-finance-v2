
import { ObjectId } from 'mongodb';
import { mapTransactionNumberError } from './transaction-number-http-contract.js';

import {
    USER_ROLE,
    API_ERROR_CODE
} from '@zhr-finance/contracts';

import {
    normalizeBookTransferCommand,
    TransactionValidationError
} from './transaction-domain.js';

import {
    IdempotencyConflictError
} from './book-transfer-posting-service.js';

import {
    FinancialTransactionConflictError
} from './financial-transaction-repository.js';

import {
    InsufficientBalanceError,
    BalanceOverflowError,
    BalanceValidationError
} from '../balances/balance-domain.js';

import {
    BalanceAccountUnavailableError,
    BalanceNotInitializedError,
    BalanceGuardConflictError
} from '../balances/balance-guard-repository.js';

const ACCOUNT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;

const ALLOWED_FIELDS = new Set([
    'sourceAccountId',
    'destinationAccountId',
    'amount',
    'idempotencyKey'
]);

function sendError(request, reply, status, code, message) {
    return reply
        .code(status)
        .header('Cache-Control', 'no-store')
        .send({
            error: {
                code,
                message,
                requestId: request.id
            }
        });
}

function parseAccountId(value, fieldName) {
    if (
        typeof value !== 'string' ||
        !ACCOUNT_ID_PATTERN.test(value)
    ) {
        throw new TransactionValidationError(
            `${fieldName} must be a valid account ID`
        );
    }

    return new ObjectId(value);
}

function parseBookTransferBody(body) {
    if (
        body === null ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.getPrototypeOf(body) !== Object.prototype
    ) {
        throw new TransactionValidationError(
            'Book Transfer body must be an object'
        );
    }

    for (const field of Object.keys(body)) {
        if (!ALLOWED_FIELDS.has(field)) {
            throw new TransactionValidationError(
                `Unsupported transaction field: ${field}`
            );
        }
    }

    const input = {
        sourceAccountId: parseAccountId(
            body.sourceAccountId,
            'sourceAccountId'
        ),
        destinationAccountId: parseAccountId(
            body.destinationAccountId,
            'destinationAccountId'
        ),
        amount: body.amount,
        idempotencyKey: body.idempotencyKey
    };

    // Reuse the M02.3A domain contract.
    // The posting service independently normalizes
    // the command before writing any financial data.
    normalizeBookTransferCommand(input);

    return input;
}

function publicBookTransfer(transaction) {
    return {
        id: String(transaction._id),
        transactionNo: transaction.transactionNo,
        type: transaction.type,
        status: transaction.status,
        sourceAccountId:
            String(transaction.sourceAccountId),
        destinationAccountId:
            String(transaction.destinationAccountId),
        amount: transaction.amount,
        postedAt: transaction.postedAt
    };
}

async function execute(request, reply, operation) {
    try {
        return await operation();
    } catch (error) {
        const numbering = mapTransactionNumberError(error, 'INTERNAL_SERVER_ERROR');
        if (numbering) return sendError(request, reply, numbering.statusCode, numbering.code, numbering.message);

        if (
            error instanceof TransactionValidationError ||
            error instanceof BalanceValidationError
        ) {
            return sendError(
                request,
                reply,
                400,
                API_ERROR_CODE.VALIDATION_ERROR,
                error.message
            );
        }

        if (error instanceof IdempotencyConflictError) {
            return sendError(
                request,
                reply,
                409,
                API_ERROR_CODE.IDEMPOTENCY_CONFLICT,
                error.message
            );
        }

        if (error instanceof InsufficientBalanceError) {
            return sendError(
                request,
                reply,
                409,
                API_ERROR_CODE.INSUFFICIENT_BALANCE,
                error.message
            );
        }

        if (error instanceof BalanceAccountUnavailableError) {
            return sendError(
                request,
                reply,
                409,
                API_ERROR_CODE.CONFLICT,
                'Source or destination account is unavailable.'
            );
        }

        if (
            error instanceof BalanceOverflowError ||
            error instanceof BalanceNotInitializedError ||
            error instanceof BalanceGuardConflictError ||
            error instanceof FinancialTransactionConflictError
        ) {
            return sendError(
                request,
                reply,
                409,
                API_ERROR_CODE.CONFLICT,
                'Financial posting could not be completed.'
            );
        }

        if (
            error?.hasErrorLabel?.(
                'UnknownTransactionCommitResult'
            ) === true
        ) {
            return sendError(
                request,
                reply,
                503,
                'POSTING_OUTCOME_UNKNOWN',
                'Posting outcome is uncertain. Retry using the same idempotency key.'
            );
        }

        // Unexpected errors are handled by the existing
        // global Fastify error handler, not exposed here.
        throw error;
    }
}

export async function registerTransactionRoutes(app, options) {
    const {
        bookTransfers,
        guards,
        allowedOrigin
    } = options;

    if (
        typeof bookTransfers?.postBookTransfer !== 'function'
    ) {
        throw new Error(
            'Book Transfer Posting Service is required'
        );
    }

    if (
        typeof guards?.requireAuth !== 'function' ||
        typeof guards?.authorizeRoles !== 'function' ||
        typeof allowedOrigin !== 'string' ||
        allowedOrigin.length === 0
    ) {
        throw new Error(
            'Authentication and origin protection are required'
        );
    }

    async function requireAllowedOrigin(request, reply) {
        if (request.headers.origin !== allowedOrigin) {
            return sendError(
                request,
                reply,
                403,
                API_ERROR_CODE.FORBIDDEN,
                'Request origin is not allowed.'
            );
        }
    }

    const writeGuards = [
        guards.requireAuth,
        guards.authorizeRoles(
            USER_ROLE.ADMIN,
            USER_ROLE.FINANCE
        ),
        requireAllowedOrigin
    ];

    app.post('/book-transfers', {
        onRequest: async (request, reply) => {
            reply.header('Cache-Control', 'no-store');
        },
        preHandler: writeGuards
    }, async (request, reply) => {
        return execute(request, reply, async () => {
            const input = parseBookTransferBody(
                request.body
            );

            // Identity is authoritative from the
            // authenticated backend session.
            const transaction =
                await bookTransfers.postBookTransfer({
                    input,
                    actorId: request.authUser._id
                });

            return reply
                .code(200)
                .header('Cache-Control', 'no-store')
                .send({
                    transaction:
                        publicBookTransfer(transaction)
                });
        });
    });
}
