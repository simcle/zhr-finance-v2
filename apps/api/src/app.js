
import Fastify from 'fastify';

import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';

import {
    USER_ROLE,
    API_ERROR_CODE
} from '@zhr-finance/contracts';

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

import {
    financialPostingRoutes
} from './modules/transactions/financial-posting-routes.js';

const JWT_ISSUER = 'zhr-finance-v2';
const JWT_AUDIENCE = 'zhr-finance-v2-web';

export function createApp({
    checkDatabase,
    auth,
    accounts,
    bookTransfers,
    financialPostings
} = {}) {
    // Never register financial posting endpoints without
    // the existing authenticated application context.
    if (financialPostings) {
        if (
            !auth ||
            typeof auth.authConfig?.allowedOrigin !== 'string' ||
            auth.authConfig.allowedOrigin.length === 0
        ) {
            throw new Error(
                'Financial posting requires authentication and a configured allowed origin'
            );
        }
    }

    const app = Fastify({
        logger: false
    });

    // ========================================================
    // HEALTH & READINESS
    // ========================================================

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

    // ========================================================
    // AUTHENTICATED APPLICATION
    // ========================================================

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

        // ====================================================
        // AUTH ROUTES — EXISTING
        // ====================================================

        app.register(registerAuthRoutes, {
            prefix: '/api/v1/auth',
            users,
            sessions,
            authConfig,
            guards
        });

        // ====================================================
        // PHYSICAL ACCOUNTS — EXISTING
        // ====================================================

        if (accounts) {
            app.register(registerAccountRoutes, {
                prefix: '/api/v1/accounts',
                accounts,
                guards,
                allowedOrigin: authConfig.allowedOrigin
            });
        }

        // ====================================================
        // BOOK TRANSFER — EXISTING / LOCKED
        // ====================================================

        if (bookTransfers) {
            app.register(registerTransactionRoutes, {
                prefix: '/api/v1/transactions',
                bookTransfers,
                guards,
                allowedOrigin: authConfig.allowedOrigin
            });
        }

        // ====================================================
        // M02.4D3 — CASH IN, CASH OUT, REALLOCATION
        // ====================================================

        if (financialPostings) {
            const authorizeFinancialWrite =
                guards.authorizeRoles(
                    USER_ROLE.ADMIN,
                    USER_ROLE.FINANCE
                );

            async function authenticateFinancial(
                request,
                reply
            ) {
                // Sensitive financial responses must not
                // be cached, including authorization errors.
                reply.header(
                    'Cache-Control',
                    'no-store'
                );

                // Uses real JWT HttpOnly cookie and active
                // session verification from auth-guards.js.
                return guards.requireAuth(
                    request,
                    reply
                );
            }

            async function requireFinancialOrigin(
                request,
                reply
            ) {
                if (
                    request.headers.origin !==
                    authConfig.allowedOrigin
                ) {
                    return reply
                        .code(403)
                        .header(
                            'Cache-Control',
                            'no-store'
                        )
                        .send({
                            error: {
                                code:
                                    API_ERROR_CODE.FORBIDDEN,
                                message:
                                    'Request origin is not allowed.',
                                requestId: request.id
                            }
                        });
                }
            }

            const financialSecurity = {
                authenticate: authenticateFinancial,

                authorizeWrite:
                    authorizeFinancialWrite,

                verifyOrigin:
                    requireFinancialOrigin,

                getActorId(request) {
                    // Authoritative backend session identity.
                    // Never read actorId from request body,
                    // URL parameters or client headers.
                    return request.authUser?._id;
                }
            };

            // IMPORTANT:
            // financial-posting-routes.js already declares
            // full /api/v1/transactions/... paths.
            //
            // DO NOT add a Fastify prefix here.
            app.register(
                financialPostingRoutes,
                {
                    services: financialPostings,
                    security: financialSecurity
                }
            );
        }
    }

    // ========================================================
    // NOT FOUND — EXISTING CONTRACT
    // ========================================================

    app.setNotFoundHandler((request, reply) => {
        return reply.code(404).send({
            error: {
                code: 'NOT_FOUND',
                message: 'Resource not found.',
                requestId: request.id
            }
        });
    });

    // ========================================================
    // GLOBAL ERROR HANDLER — EXISTING CONTRACT
    // ========================================================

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
