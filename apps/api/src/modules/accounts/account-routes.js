
import { ObjectId } from 'mongodb';

import {
    USER_ROLE,
    ACCOUNT_TYPE,
    ACCOUNT_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

import {
    AccountValidationError
} from './account-domain.js';

import {
    AccountConflictError,
    AccountNotFoundError
} from './account-repository.js';

function sendError(request, reply, status, code, message) {
    return reply.code(status).send({
        error: {
            code,
            message,
            requestId: request.id
        }
    });
}

function parseAccountId(value) {
    if (
        typeof value !== 'string' ||
        !/^[a-fA-F0-9]{24}$/.test(value)
    ) {
        throw new AccountValidationError(
            'Invalid account ID'
        );
    }

    return new ObjectId(value);
}

function parseInteger(value, defaultValue, min, max) {
    if (value === undefined) {
        return defaultValue;
    }

    if (
        typeof value !== 'string' ||
        !/^(0|[1-9]\d*)$/.test(value)
    ) {
        throw new AccountValidationError(
            'Invalid pagination parameter'
        );
    }

    const number = Number(value);

    if (
        !Number.isSafeInteger(number) ||
        number < min ||
        number > max
    ) {
        throw new AccountValidationError(
            'Invalid pagination parameter'
        );
    }

    return number;
}

function parseListQuery(query = {}) {
    const allowed = [
        'type',
        'status',
        'limit',
        'skip'
    ];

    for (const field of Object.keys(query)) {
        if (!allowed.includes(field)) {
            throw new AccountValidationError(
                `Unsupported query parameter: ${field}`
            );
        }
    }

    if (
        query.type !== undefined &&
        !isEnumValue(ACCOUNT_TYPE, query.type)
    ) {
        throw new AccountValidationError(
            'Invalid account type filter'
        );
    }

    if (
        query.status !== undefined &&
        !isEnumValue(ACCOUNT_STATUS, query.status)
    ) {
        throw new AccountValidationError(
            'Invalid account status filter'
        );
    }

    return {
        type: query.type,
        status: query.status,
        limit: parseInteger(query.limit, 50, 1, 100),
        skip: parseInteger(
            query.skip,
            0,
            0,
            Number.MAX_SAFE_INTEGER
        )
    };
}

function publicAccount(account) {
    return {
        id: String(account._id),
        code: account.code,
        name: account.name,
        type: account.type,
        status: account.status,
        description: account.description,
        version: account.version,
        createdAt: account.createdAt,
        updatedAt: account.updatedAt
    };
}

async function execute(request, reply, operation) {
    try {
        return await operation();
    } catch (error) {
        if (error instanceof AccountValidationError) {
            return sendError(
                request,
                reply,
                400,
                'VALIDATION_ERROR',
                error.message
            );
        }

        if (error instanceof AccountConflictError) {
            return sendError(
                request,
                reply,
                409,
                'CONFLICT',
                error.message
            );
        }

        if (error instanceof AccountNotFoundError) {
            return sendError(
                request,
                reply,
                404,
                'NOT_FOUND',
                error.message
            );
        }

        throw error;
    }
}

export async function registerAccountRoutes(app, options) {
    const {
        accounts,
        guards,
        allowedOrigin
    } = options;

    if (
        !accounts ||
        typeof accounts.list !== 'function' ||
        typeof accounts.findById !== 'function' ||
        typeof accounts.create !== 'function' ||
        typeof accounts.updateMetadata !== 'function'
    ) {
        throw new Error(
            'Physical Account Repository is required'
        );
    }

    if (
        typeof guards?.requireAuth !== 'function' ||
        typeof guards?.authorizeRoles !== 'function' ||
        typeof allowedOrigin !== 'string'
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
                'FORBIDDEN',
                'Request origin is not allowed.'
            );
        }
    }

    const readGuards = [
        guards.requireAuth,
        guards.authorizeRoles(
            USER_ROLE.ADMIN,
            USER_ROLE.FINANCE,
            USER_ROLE.VIEWER
        )
    ];

    const writeGuards = [
        guards.requireAuth,
        guards.authorizeRoles(
            USER_ROLE.ADMIN,
            USER_ROLE.FINANCE
        ),
        requireAllowedOrigin
    ];

    app.get('/', {
        preHandler: readGuards
    }, async (request, reply) => {
        return execute(request, reply, async () => {
            const filters = parseListQuery(request.query);

            const items = await accounts.list(filters);

            reply.header('Cache-Control', 'no-store');

            return {
                items: items.map(publicAccount),
                pagination: {
                    limit: filters.limit,
                    skip: filters.skip
                }
            };
        });
    });

    app.get('/:id', {
        preHandler: readGuards
    }, async (request, reply) => {
        return execute(request, reply, async () => {
            const accountId = parseAccountId(
                request.params.id
            );

            const account = await accounts.findById(
                accountId
            );

            if (!account) {
                throw new AccountNotFoundError();
            }

            reply.header('Cache-Control', 'no-store');

            return {
                account: publicAccount(account)
            };
        });
    });

    app.post('/', {
        preHandler: writeGuards
    }, async (request, reply) => {
        return execute(request, reply, async () => {
            const account = await accounts.create({
                input: request.body,
                actorId: request.authUser._id
            });

            const result = publicAccount(account);

            return reply
                .code(201)
                .header('Cache-Control', 'no-store')
                .header(
                    'Location',
                    `/api/v1/accounts/${result.id}`
                )
                .send({
                    account: result
                });
        });
    });

    app.patch('/:id', {
        preHandler: writeGuards
    }, async (request, reply) => {
        return execute(request, reply, async () => {
            const accountId = parseAccountId(
                request.params.id
            );

            const account = await accounts.updateMetadata({
                accountId,
                changes: request.body,
                actorId: request.authUser._id
            });

            reply.header('Cache-Control', 'no-store');

            return {
                account: publicAccount(account)
            };
        });
    });
}
