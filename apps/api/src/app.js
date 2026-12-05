import {registerCashOutRevisionRoutes} from './modules/transactions/cash-out-revision-routes.js';
import {registerCashInRevisionRoutes} from './modules/transactions/cash-in-revision-routes.js';
import {registerReportExportRoutes} from './modules/reports/report-export-routes.js';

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

import {
    registerFinancialReadRoutes
} from './modules/transactions/financial-transaction-read-routes.js';

import { registerAllocationReportReadRoutes } from './modules/reports/allocation-report-read-routes.js';
import { registerCashOutSummaryReadRoutes } from './modules/reports/cash-out-summary-read-routes.js';
import { registerAllocationMovementReadRoutes } from './modules/reports/allocation-movement-read-routes.js';
import { registerAccountMovementReadRoutes } from './modules/reports/account-movement-read-routes.js';
import { registerAccountBalanceReportRoutes } from './modules/reports/account-balance-read-routes.js';
import { registerCashFlowReadRoutes } from './modules/reports/cash-flow-read-routes.js';
import { registerDashboardReadRoutes } from './modules/dashboard/dashboard-read-routes.js';
import { registerPhysicalBalanceReadRoutes } from './modules/accounts/physical-balance-read-routes.js';
import { registerAllocationBalanceReadRoutes } from './modules/allocations/allocation-balance-read-routes.js';
import { registerCashOutTargetReadRoutes } from './modules/allocations/cash-out-target-read-routes.js';

import { registerPolicyAdministrationRoutes, validPolicyAdministrationOrigin } from './modules/allocations/allocation-policy-admin-routes.js';

import { registerAllocationSettingsReadRoutes } from './modules/allocations/allocation-settings-read-routes.js';

const JWT_ISSUER = 'zhr-finance-v2';
const JWT_AUDIENCE = 'zhr-finance-v2-web';

export function createApp({
    checkDatabase,
    auth,
    accounts,
    bookTransfers,
    financialPostings,
    financialReads,
    cashInRevisions,
    cashOutRevisions,
    cashOutTargets,
    allocationBalances,
    physicalBalances,
    dashboard,
    cashFlow,
    cashOutSummary,
    reportExports,
    accountBalanceReport,
    accountMovements,
    allocationMovements,
    allocationReport,
    allocationSettings,
    allocationPolicyAdministration,
    allocationPolicyMutations
} = {}) {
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

    if(cashOutRevisions&&(!auth||typeof auth.authConfig?.allowedOrigin!=='string'||!auth.authConfig.allowedOrigin))throw Error('Cash Out revisions require authentication and an exact Origin');
    if(cashInRevisions&&(!auth||typeof auth.authConfig?.allowedOrigin!=='string'||!auth.authConfig.allowedOrigin))throw Error('Cash In revisions require authentication and an exact Origin');

    if (financialReads && !auth) {
        throw new Error(
            'Financial read routes require authentication'
        );
    }

    if (reportExports && (!auth || typeof auth.authConfig?.allowedOrigin !== 'string' || !auth.authConfig.allowedOrigin)) throw new Error('Reporting exports require authentication and an allowed origin');
    if (allocationReport && !auth) throw new Error('Allocation reports require authentication');
    if (allocationMovements && !auth) throw new Error('Allocation movement reports require authentication');
    if (accountMovements && !auth) throw new Error('Account movement reports require authentication');
    if (accountBalanceReport && !auth) throw new Error('Account balance reports require authentication');
    if (cashFlow && !auth) throw new Error('Cash flow reads require authentication');
    if (cashOutSummary && !auth) throw new Error('Cash Out Summary requires authentication');

    if (dashboard && !auth) throw new Error('Dashboard reads require authentication');

    if (physicalBalances && !auth) throw new Error('Physical balance reads require authentication');

    if (allocationBalances && !auth) throw new Error('Allocation balance reads require authentication');

    if (cashOutTargets && !auth) {
        throw new Error('Allocation target read routes require authentication');
    }

    if (allocationSettings && !auth) {
        throw new Error('Allocation settings read routes require authentication');
    }

    if (allocationPolicyMutations && !allocationPolicyAdministration) throw new Error('Policy mutations require authenticated administration routes');
    if (allocationPolicyAdministration && (!auth || !validPolicyAdministrationOrigin(auth.authConfig?.allowedOrigin))) {
        throw new Error('Policy administration requires authentication and an exact configured Origin');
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
        // EXISTING AUTH
        // ====================================================

        app.register(registerAuthRoutes, {
            prefix: '/api/v1/auth',
            users,
            sessions,
            authConfig,
            guards
        });

        // ====================================================
        // EXISTING PHYSICAL ACCOUNTS
        // ====================================================

        if (accounts) {
            app.register(registerAccountRoutes, {
                prefix: '/api/v1/accounts',
                accounts,
                guards,
                allowedOrigin:
                    authConfig.allowedOrigin
            });
        }

        if (reportExports) app.register(registerReportExportRoutes, {prefix:'/api/v1/reports',reportExports,guards,allowedOrigin:authConfig.allowedOrigin});
        if (allocationReport) app.register(registerAllocationReportReadRoutes, { prefix: '/api/v1/reports', allocationReport, guards });
        if (allocationMovements) app.register(registerAllocationMovementReadRoutes, { prefix: '/api/v1/reports', allocationMovements, guards });
        if (accountMovements) app.register(registerAccountMovementReadRoutes, { prefix: '/api/v1/reports', accountMovements, guards });
        if (accountBalanceReport) app.register(registerAccountBalanceReportRoutes, { prefix: '/api/v1/reports', accountBalanceReport, guards });
        if (cashFlow) app.register(registerCashFlowReadRoutes, { prefix: '/api/v1/reports', cashFlow, guards });
        if (cashOutSummary) app.register(registerCashOutSummaryReadRoutes, { prefix: '/api/v1/reports', cashOutSummary, guards });

        if (dashboard) app.register(registerDashboardReadRoutes, { prefix: '/api/v1/dashboard', dashboard, guards });

        if (physicalBalances) {
            app.register(registerPhysicalBalanceReadRoutes, { prefix: '/api/v1/accounts', balances: physicalBalances, guards });
        }

        if (allocationBalances) {
            app.register(registerAllocationBalanceReadRoutes, { prefix: '/api/v1/allocations', balances: allocationBalances, guards });
        }

        if (cashOutTargets) {
            app.register(registerCashOutTargetReadRoutes, {
                prefix: '/api/v1/allocations',
                targets: cashOutTargets,
                guards
            });
        }

        if (allocationSettings) {
            app.register(registerAllocationSettingsReadRoutes, {
                prefix: '/api/v1/allocations', settings: allocationSettings, guards
            });
        }

        if (allocationPolicyAdministration) {
            app.register(registerPolicyAdministrationRoutes, {
                prefix: '/api/v1/allocations', settings: allocationPolicyAdministration, mutations: allocationPolicyMutations, guards, allowedOrigin: authConfig.allowedOrigin
            });
        }

        // ====================================================
        // EXISTING BOOK TRANSFER
        // ====================================================

        if (bookTransfers) {
            app.register(registerTransactionRoutes, {
                prefix: '/api/v1/transactions',
                bookTransfers,
                guards,
                allowedOrigin:
                    authConfig.allowedOrigin
            });
        }

        // ====================================================
        // M02.4D — FINANCIAL POSTING (LOCKED)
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
                reply.header(
                    'Cache-Control',
                    'no-store'
                );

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
                    return request.authUser?._id;
                }
            };

            // Posting routes already contain full paths.
            // Do not add a Fastify prefix.
            app.register(
                financialPostingRoutes,
                {
                    services: financialPostings,
                    security: financialSecurity
                }
            );
        }

        // ====================================================
        // M02.4E2 — FINANCIAL READ ROUTES
        // ====================================================

        if(cashOutRevisions)app.register(registerCashOutRevisionRoutes,{service:cashOutRevisions,guards,allowedOrigin:authConfig.allowedOrigin});
        if(cashInRevisions)app.register(registerCashInRevisionRoutes,{service:cashInRevisions,guards,allowedOrigin:authConfig.allowedOrigin});

        if (financialReads) {
            app.register(
                registerFinancialReadRoutes,
                {
                    prefix: '/api/v1/transactions',
                    transactions: financialReads,
                    cashInRevisions,
                    cashOutRevisions,
                    guards
                }
            );
        }
    }

    // ========================================================
    // NOT FOUND — EXISTING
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
    // GLOBAL ERROR HANDLER — EXISTING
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
