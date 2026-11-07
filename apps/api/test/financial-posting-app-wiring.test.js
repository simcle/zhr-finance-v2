
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    USER_ROLE,
    USER_STATUS,
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    createApp
} from '../src/app.js';

const USER_ID = new ObjectId();
const ACCOUNT_ID = new ObjectId();
const OTHER_ACCOUNT_ID = new ObjectId();
const SOURCE_ID = new ObjectId();
const DESTINATION_ID = new ObjectId();
const POLICY_ID = new ObjectId();

const JTI = 'a'.repeat(64);
const ORIGIN = 'http://localhost:5173';
const COOKIE_NAME = 'zhr_finance_test_session';
const TRANSACTION_AT =
    '2026-11-07T10:00:00.000+07:00';

const ROUTES = {
    cashIn: '/api/v1/transactions/cash-in',
    cashOut: '/api/v1/transactions/cash-out',
    reallocation:
        '/api/v1/transactions/reallocation',
    bookTransfer:
        '/api/v1/transactions/book-transfers'
};

function cashInBody(overrides = {}) {
    return {
        accountId: ACCOUNT_ID.toHexString(),
        amount: 1000,
        origin: 'MANUAL',
        transactionAt: TRANSACTION_AT,
        idempotencyKey: randomUUID(),
        description: 'Cash In test',
        ...overrides
    };
}

function cashOutBody(overrides = {}) {
    return {
        accountId: ACCOUNT_ID.toHexString(),
        allocationId: SOURCE_ID.toHexString(),
        amount: 200,
        transactionAt: TRANSACTION_AT,
        idempotencyKey: randomUUID(),
        description: 'Cash Out test',
        ...overrides
    };
}

function reallocationBody(overrides = {}) {
    return {
        sourceAllocationId:
            SOURCE_ID.toHexString(),
        destinationAllocationId:
            DESTINATION_ID.toHexString(),
        amount: 100,
        transactionAt: TRANSACTION_AT,
        idempotencyKey: randomUUID(),
        description: 'Reallocation test',
        ...overrides
    };
}

function bookTransferBody() {
    return {
        sourceAccountId:
            ACCOUNT_ID.toHexString(),
        destinationAccountId:
            OTHER_ACCOUNT_ID.toHexString(),
        amount: 100,
        idempotencyKey: randomUUID()
    };
}

/**
 * A test-only repository stub.
 *
 * Unused auth routes may reference additional repository
 * methods during registration. Any unexpected invocation
 * will throw instead of producing fake authenticated data.
 */
function repositoryStub(methods) {
    return new Proxy(methods, {
        get(target, property, receiver) {
            if (Reflect.has(target, property)) {
                return Reflect.get(
                    target,
                    property,
                    receiver
                );
            }

            if (
                typeof property === 'symbol' ||
                property === 'then'
            ) {
                return undefined;
            }

            return async () => {
                throw new Error(
                    `Unexpected repository call: ${String(property)}`
                );
            };
        }
    });
}

function makeDependencies() {
    const state = {
        role: USER_ROLE.ADMIN,
        userActive: true,
        sessionActive: true,
        serviceError: null
    };

    const calls = [];

    const users = repositoryStub({
        async findById(userId) {
            if (
                !userId.equals(USER_ID) ||
                !state.userActive
            ) {
                return null;
            }

            return {
                _id: USER_ID,
                role: state.role,
                status: USER_STATUS.ACTIVE
            };
        }
    });

    const sessions = repositoryStub({
        async isActive({ jti, userId }) {
            return (
                state.sessionActive &&
                jti === JTI &&
                userId.equals(USER_ID)
            );
        }
    });

    function makeRecord(type, input) {
        const base = {
            _id: new ObjectId(),
            transactionNo:
                `${type}-TEST`,
            type,
            status: 'POSTED',
            amount: input.amount,
            transactionAt:
                input.transactionAt,
            description:
                input.description ?? null,
            postedAt:
                new Date('2026-11-07T03:01:00.000Z'),

            // Internal fields that must never
            // appear in the public response.
            postedBy: USER_ID,
            requestHash: 'INTERNAL_HASH'
        };

        if (type === TRANSACTION_TYPE.CASH_IN) {
            return {
                ...base,
                accountId: input.accountId,
                origin: input.origin,
                policyId: POLICY_ID,
                policyVersion: 1
            };
        }

        if (type === TRANSACTION_TYPE.CASH_OUT) {
            return {
                ...base,
                accountId: input.accountId,
                allocationId: input.allocationId
            };
        }

        return {
            ...base,
            sourceAllocationId:
                input.sourceAllocationId,
            destinationAllocationId:
                input.destinationAllocationId
        };
    }

    function postingMethod(type) {
        return async ({ input, actorId }) => {
            calls.push({
                type,
                input,
                actorId
            });

            if (state.serviceError) {
                throw state.serviceError;
            }

            return makeRecord(
                type,
                input
            );
        };
    }

    const financialPostings = {
        cashIn: {
            postCashIn:
                postingMethod(
                    TRANSACTION_TYPE.CASH_IN
                )
        },

        cashOut: {
            postCashOut:
                postingMethod(
                    TRANSACTION_TYPE.CASH_OUT
                )
        },

        reallocation: {
            postAllocationReallocation:
                postingMethod(
                    TRANSACTION_TYPE.ALLOCATION_REALLOCATION
                )
        }
    };

    const bookTransfers = {
        async postBookTransfer({
            input,
            actorId
        }) {
            calls.push({
                type: 'BOOK_TRANSFER',
                input,
                actorId
            });

            return {
                _id: new ObjectId(),
                transactionNo:
                    'BT-20261107-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA',
                type: 'BOOK_TRANSFER',
                status: 'POSTED',
                sourceAccountId:
                    input.sourceAccountId,
                destinationAccountId:
                    input.destinationAccountId,
                amount: input.amount,
                postedAt: new Date()
            };
        }
    };

    const auth = {
        users,
        sessions,
        authConfig: {
            jwtSecret:
                'test-secret-for-financial-posting-wiring-2026',
            cookieName: COOKIE_NAME,
            allowedOrigin: ORIGIN
        }
    };

    return {
        state,
        calls,
        auth,
        financialPostings,
        bookTransfers
    };
}

async function withApp(
    run,
    {
        includeFinancial = true,
        includeBookTransfer = true
    } = {}
) {
    const dependencies =
        makeDependencies();

    const app = createApp({
        checkDatabase: async () => {},

        auth: dependencies.auth,

        bookTransfers: includeBookTransfer
            ? dependencies.bookTransfers
            : undefined,

        financialPostings: includeFinancial
            ? dependencies.financialPostings
            : undefined
    });

    try {
        await app.ready();

        const token = app.jwt.sign({
            sub: USER_ID.toHexString(),
            jti: JTI
        });

        await run({
            app,
            token,
            ...dependencies
        });
    } finally {
        await app.close();
    }
}

function postRequest(
    context,
    path,
    payload,
    {
        cookie = true,
        origin = ORIGIN,
        bearer = false
    } = {}
) {
    const headers = {};

    if (origin !== null) {
        headers.origin = origin;
    }

    if (cookie) {
        headers.cookie =
            `${COOKIE_NAME}=${context.token}`;
    }

    if (bearer) {
        headers.authorization =
            `Bearer ${context.token}`;
    }

    return context.app.inject({
        method: 'POST',
        url: path,
        headers,
        payload
    });
}

// 01
test('ADMIN posts Cash In using real JWT cookie', async () => {
    await withApp(async (ctx) => {
        const response = await postRequest(
            ctx,
            ROUTES.cashIn,
            cashInBody()
        );

        assert.equal(response.statusCode, 201);
        assert.equal(ctx.calls.length, 1);

        assert.ok(
            ctx.calls[0].actorId.equals(USER_ID)
        );

        assert.ok(
            ctx.calls[0].input.accountId
                .equals(ACCOUNT_ID)
        );

        assert.equal(
            response.json().data.type,
            TRANSACTION_TYPE.CASH_IN
        );

        assert.equal(
            response.headers['cache-control'],
            'no-store'
        );

        assert.equal(
            Object.hasOwn(
                response.json().data,
                'requestHash'
            ),
            false
        );
    });
});

// 02
test('FINANCE posts Cash Out through real role guard', async () => {
    await withApp(async (ctx) => {
        ctx.state.role = USER_ROLE.FINANCE;

        const response = await postRequest(
            ctx,
            ROUTES.cashOut,
            cashOutBody()
        );

        assert.equal(response.statusCode, 201);
        assert.equal(ctx.calls.length, 1);

        assert.equal(
            response.json().data.type,
            TRANSACTION_TYPE.CASH_OUT
        );
    });
});

// 03
test('FINANCE posts Reallocation through real role guard', async () => {
    await withApp(async (ctx) => {
        ctx.state.role = USER_ROLE.FINANCE;

        const response = await postRequest(
            ctx,
            ROUTES.reallocation,
            reallocationBody()
        );

        assert.equal(response.statusCode, 201);

        assert.equal(
            response.json().data
                .sourceAllocationId,
            SOURCE_ID.toHexString()
        );
    });
});

// 04
test('All financial routes reject requests without cookies', async () => {
    await withApp(async (ctx) => {
        for (const [path, payload] of [
            [ROUTES.cashIn, cashInBody()],
            [ROUTES.cashOut, cashOutBody()],
            [ROUTES.reallocation, reallocationBody()]
        ]) {
            const response = await postRequest(
                ctx,
                path,
                payload,
                { cookie: false }
            );

            assert.equal(response.statusCode, 401);
        }

        assert.equal(ctx.calls.length, 0);
    });
});

// 05
test('Bearer token without cookie cannot post', async () => {
    await withApp(async (ctx) => {
        const response = await postRequest(
            ctx,
            ROUTES.cashIn,
            cashInBody(),
            {
                cookie: false,
                bearer: true
            }
        );

        assert.equal(response.statusCode, 401);
        assert.equal(ctx.calls.length, 0);
    });
});

// 06
test('VIEWER is denied on all financial posting routes', async () => {
    await withApp(async (ctx) => {
        ctx.state.role = USER_ROLE.VIEWER;

        for (const [path, payload] of [
            [ROUTES.cashIn, cashInBody()],
            [ROUTES.cashOut, cashOutBody()],
            [ROUTES.reallocation, reallocationBody()]
        ]) {
            const response = await postRequest(
                ctx,
                path,
                payload
            );

            assert.equal(response.statusCode, 403);
        }

        assert.equal(ctx.calls.length, 0);
    });
});

// 07
test('Unknown user role is denied', async () => {
    await withApp(async (ctx) => {
        ctx.state.role = 'UNRECOGNIZED_ROLE';

        const response = await postRequest(
            ctx,
            ROUTES.cashOut,
            cashOutBody()
        );

        assert.equal(response.statusCode, 403);
        assert.equal(ctx.calls.length, 0);
    });
});

// 08
test('Revoked session is denied even with valid JWT', async () => {
    await withApp(async (ctx) => {
        ctx.state.sessionActive = false;

        const response = await postRequest(
            ctx,
            ROUTES.cashIn,
            cashInBody()
        );

        assert.equal(response.statusCode, 401);
        assert.equal(ctx.calls.length, 0);
    });
});

// 09
test('Inactive user cannot post financial transactions', async () => {
    await withApp(async (ctx) => {
        ctx.state.userActive = false;

        const response = await postRequest(
            ctx,
            ROUTES.reallocation,
            reallocationBody()
        );

        assert.equal(response.statusCode, 401);
        assert.equal(ctx.calls.length, 0);
    });
});

// 10
test('Role changes take effect without issuing a new JWT', async () => {
    await withApp(async (ctx) => {
        const first = await postRequest(
            ctx,
            ROUTES.cashIn,
            cashInBody()
        );

        assert.equal(first.statusCode, 201);

        ctx.state.role = USER_ROLE.VIEWER;

        const second = await postRequest(
            ctx,
            ROUTES.cashIn,
            cashInBody()
        );

        assert.equal(second.statusCode, 403);
        assert.equal(ctx.calls.length, 1);
    });
});

// 11
test('Foreign and missing Origin are denied', async () => {
    await withApp(async (ctx) => {
        for (const origin of [
            null,
            'https://foreign.example.test'
        ]) {
            for (const [path, payload] of [
                [ROUTES.cashIn, cashInBody()],
                [ROUTES.cashOut, cashOutBody()],
                [
                    ROUTES.reallocation,
                    reallocationBody()
                ]
            ]) {
                const response = await postRequest(
                    ctx,
                    path,
                    payload,
                    { origin }
                );

                assert.equal(
                    response.statusCode,
                    403
                );
            }
        }

        assert.equal(ctx.calls.length, 0);
    });
});

// 12
test('Invalid allocation ID is rejected before posting', async () => {
    await withApp(async (ctx) => {
        const response = await postRequest(
            ctx,
            ROUTES.cashOut,
            cashOutBody({
                allocationId: 'INVALID'
            })
        );

        assert.equal(response.statusCode, 400);
        assert.equal(ctx.calls.length, 0);
    });
});

// 13
test('Forged actor identity is rejected before posting', async () => {
    await withApp(async (ctx) => {
        const response = await postRequest(
            ctx,
            ROUTES.cashIn,
            cashInBody({
                actorId: new ObjectId()
                    .toHexString()
            })
        );

        assert.equal(response.statusCode, 400);
        assert.equal(ctx.calls.length, 0);
    });
});

// 14
test('Idempotency conflict maps to HTTP 409', async () => {
    await withApp(async (ctx) => {
        const error = new Error(
            'Duplicate idempotency key'
        );

        error.code = 'IDEMPOTENCY_CONFLICT';
        ctx.state.serviceError = error;

        const response = await postRequest(
            ctx,
            ROUTES.reallocation,
            reallocationBody()
        );

        assert.equal(response.statusCode, 409);

        assert.equal(
            response.json().error.code,
            'IDEMPOTENCY_CONFLICT'
        );
    });
});

// 15
test('Ambiguous commit maps to HTTP 503', async () => {
    await withApp(async (ctx) => {
        const error = new Error(
            'Unknown commit'
        );

        error.hasErrorLabel = (label) =>
            label === 'UnknownTransactionCommitResult';

        ctx.state.serviceError = error;

        const response = await postRequest(
            ctx,
            ROUTES.cashIn,
            cashInBody()
        );

        assert.equal(response.statusCode, 503);
        assert.equal(ctx.calls.length, 1);
    });
});

// 16
test('Existing Book Transfer endpoint remains operational', async () => {
    await withApp(async (ctx) => {
        const response = await postRequest(
            ctx,
            ROUTES.bookTransfer,
            bookTransferBody()
        );

        assert.equal(response.statusCode, 200);
        assert.equal(ctx.calls.length, 1);

        assert.equal(
            ctx.calls[0].type,
            'BOOK_TRANSFER'
        );

        assert.ok(
            ctx.calls[0].actorId.equals(USER_ID)
        );
    });
});

// 17
test('Financial routes have no duplicated API prefix', async () => {
    await withApp(async (ctx) => {
        const wrongPath =
            '/api/v1/transactions' +
            ROUTES.cashIn;

        const response = await postRequest(
            ctx,
            wrongPath,
            cashInBody()
        );

        assert.equal(response.statusCode, 404);
        assert.equal(ctx.calls.length, 0);
    });
});

// 18
test('Financial routes cannot register without auth', () => {
    assert.throws(
        () => createApp({
            financialPostings: {
                cashIn: {},
                cashOut: {},
                reallocation: {}
            }
        }),
        /requires authentication/
    );
});

// 19
test('Incomplete financial services fail application startup', async () => {
    const dependencies =
        makeDependencies();

    const app = createApp({
        auth: dependencies.auth,
        financialPostings: {
            cashIn:
                dependencies.financialPostings.cashIn,
            cashOut:
                dependencies.financialPostings.cashOut
        }
    });

    try {
        await assert.rejects(
            () => app.ready(),
            /Missing financial posting service: reallocation/
        );
    } finally {
        await app.close().catch(() => {});
    }
});

// 20
test('Without financial services, new routes are not exposed', async () => {
    await withApp(
        async (ctx) => {
            const response = await postRequest(
                ctx,
                ROUTES.cashIn,
                cashInBody()
            );

            assert.equal(
                response.statusCode,
                404
            );

            assert.equal(ctx.calls.length, 0);
        },
        {
            includeFinancial: false
        }
    );
});
