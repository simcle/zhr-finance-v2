
import Fastify from 'fastify';

import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';

import {
    createAuthGuards
} from './modules/auth/auth-guards.js';

import {
    registerAuthRoutes
} from './modules/auth/auth-routes.js';

import {
    registerAccountRoutes
} from './modules/accounts/account-routes.js';

import {
    registerTransactionRoutes
} from './modules/transactions/transaction-routes.js';

const JWT_ISSUER = 'zhr-finance-v2';
const JWT_AUDIENCE = 'zhr-finance-v2-web';

export function createApp({
    checkDatabase,
    auth,
    accounts,
    bookTransfers
} = {}) {
    const app = Fastify({
        logger: false
    });

    app.get('/health', async () => {
        return {
            status: 'ok',
            service: 'zhr-finance-v2-api'
        };
    });

    app.get('/ready', async (request, reply) => {
        try {
            if (!checkDatabase) {
                throw new Error(
                    'Database checker not configured'
                );
            }

            await checkDatabase();

            return {
                status: 'ok',
                database: 'ready'
            };
        } catch {
            return reply.code(503).send({
                status: 'unavailable',
                database: 'unavailable'
            });
        }
    });

    if (auth) {
        const {
            users,
            sessions,
            authConfig
        } = auth;

        app.register(cookie);

        app.register(jwt, {
            secret: authConfig.jwtSecret,
            cookie: {
                cookieName: authConfig.cookieName,
                signed: false
            },
            sign: {
                algorithm: 'HS256',
                expiresIn: '8h',
                iss: JWT_ISSUER,
                aud: JWT_AUDIENCE
            },
            verify: {
                allowedIss: JWT_ISSUER,
                allowedAud: JWT_AUDIENCE
            }
        });

        app.register(rateLimit, {
            global: false
        });

        const guards = createAuthGuards({
            users,
            sessions
        });

        app.register(registerAuthRoutes, {
            prefix: '/api/v1/auth',
            users,
            sessions,
            authConfig,
            guards
        });
        if (accounts) {
            app.register(registerAccountRoutes, {
                prefix: '/api/v1/accounts',
                accounts,
                guards,
                allowedOrigin: authConfig.allowedOrigin
            });
        }
        if (bookTransfers) {
            app.register(registerTransactionRoutes, {
                prefix: '/api/v1/transactions',
                bookTransfers,
                guards,
                allowedOrigin: authConfig.allowedOrigin
            });
        }
    }

    app.setNotFoundHandler((request, reply) => {
        return reply.code(404).send({
            error: {
                code: 'NOT_FOUND',
                message: 'Resource not found.',
                requestId: request.id
            }
        });
    });

    app.setErrorHandler((error, request, reply) => {
        request.log.error(error);

        const statusCode =
            error.statusCode >= 400 &&
            error.statusCode < 500
                ? error.statusCode
                : 500;

        return reply.code(statusCode).send({
            error: {
                code: statusCode === 500
                    ? 'INTERNAL_SERVER_ERROR'
                    : 'REQUEST_ERROR',
                message: statusCode === 500
                    ? 'Internal server error.'
                    : error.message,
                requestId: request.id
            }
        });
    });

    return app;
}
