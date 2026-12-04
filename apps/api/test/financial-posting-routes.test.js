
import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { ObjectId } from 'mongodb';

import {
    financialPostingRoutes
} from '../src/modules/transactions/financial-posting-routes.js';

const ACTOR_ID = new ObjectId();
const ACCOUNT_ID = new ObjectId();
const SOURCE_ID = new ObjectId();
const DESTINATION_ID = new ObjectId();
const POLICY_ID = new ObjectId();

const ORIGIN = 'https://finance.example.test';
const KEY =
    '3b6ad8fc-0900-4a3d-8f78-f9ce4f934cf6';

const TRANSACTION_AT =
    '2026-11-07T10:00:00.000+07:00';

const PATHS = {
    cashIn: '/api/v1/transactions/cash-in',
    cashOut: '/api/v1/transactions/cash-out',
    reallocation:
        '/api/v1/transactions/reallocation'
};

function cashInBody(overrides = {}) {
    return {
        accountId: ACCOUNT_ID.toHexString(),
        amount: 1000,
        origin: 'MANUAL',
        transactionAt: TRANSACTION_AT,
        idempotencyKey: KEY,
        description: 'Penerimaan toko',
        ...overrides
    };
}

function cashOutBody(overrides = {}) {
    return {
        accountId: ACCOUNT_ID.toHexString(),
        allocationId: SOURCE_ID.toHexString(),
        amount: 200,
        transactionAt: TRANSACTION_AT,
        idempotencyKey: KEY,
        description: 'Biaya toko',
        ...overrides
    };
}

function reallocationBody(overrides = {}) {
    return {
        sourceAllocationId: SOURCE_ID.toHexString(),
        destinationAllocationId:
            DESTINATION_ID.toHexString(),
        amount: 100,
        transactionAt: TRANSACTION_AT,
        idempotencyKey: KEY,
        description: 'Pemindahan alokasi',
        ...overrides
    };
}

function createRecord(type, input) {
    const common = {
        _id: new ObjectId(),
        transactionNo:
            `${type}-TEST`,
        type,
        status: 'POSTED',
        amount: input.amount,
        transactionAt: input.transactionAt,
        description: input.description,
        postedAt: new Date(
            '2026-11-07T03:01:00.000Z'
        ),
        postedBy: ACTOR_ID,
        requestHash: 'INTERNAL_HASH_MUST_NOT_LEAK',
        internalSecret: 'PRIVATE_VALUE'
    };

    if (type === 'CASH_IN') {
        return {
            ...common,
            accountId: input.accountId,
            origin: input.origin,
            policyId: POLICY_ID,
            policyVersion: 1
        };
    }

    if (type === 'CASH_OUT') {
        return {
            ...common,
            accountId: input.accountId,
            allocationId: input.allocationId
        };
    }

    return {
        ...common,
        sourceAllocationId:
            input.sourceAllocationId,
        destinationAllocationId:
            input.destinationAllocationId
    };
}

function makeSecurity() {
    return {
        async authenticate(request, reply) {
            const role =
                request.headers['x-test-role'];

            if (!role) {
                return reply.code(401).send({
                    error: {
                        code: 'UNAUTHORIZED'
                    }
                });
            }

            // Test-only identity injection.
            // Real integration must use JWT session.
            request.testIdentity = {
                actorId: ACTOR_ID,
                role
            };
        },

        async authorizeWrite(request, reply) {
            const role =
                request.testIdentity?.role;

            if (
                role !== 'ADMIN' &&
                role !== 'FINANCE'
            ) {
                return reply.code(403).send({
                    error: {
                        code: 'FORBIDDEN'
                    }
                });
            }
        },

        async verifyOrigin(request, reply) {
            if (request.headers.origin !== ORIGIN) {
                return reply.code(403).send({
                    error: {
                        code: 'ORIGIN_REJECTED'
                    }
                });
            }
        },

        getActorId(request) {
            return request.testIdentity?.actorId;
        }
    };
}

async function withApp(run, options = {}) {
    const app = Fastify({
        logger: false
    });

    const calls = [];

    function serviceMethod(type) {
        return async ({ input, actorId }) => {
            calls.push({
                type,
                input,
                actorId
            });

            if (options.error) {
                throw options.error;
            }

            return createRecord(type, input);
        };
    }

    const services = {
        cashIn: {
            postCashIn:
                serviceMethod('CASH_IN')
        },
        cashOut: {
            postCashOut:
                serviceMethod('CASH_OUT')
        },
        reallocation: {
            postAllocationReallocation:
                serviceMethod(
                    'ALLOCATION_REALLOCATION'
                )
        }
    };

    try {
        await app.register(
            financialPostingRoutes,
            {
                services,
                security: makeSecurity()
            }
        );

        await app.ready();

        await run({
            app,
            calls
        });
    } finally {
        await app.close();
    }
}

function request(
    app,
    path,
    payload,
    {
        role = 'ADMIN',
        origin = ORIGIN
    } = {}
) {
    const headers = {};

    if (role !== null) {
        headers['x-test-role'] = role;
    }

    if (origin !== null) {
        headers.origin = origin;
    }

    return app.inject({
        method: 'POST',
        url: path,
        headers,
        payload
    });
}

// 01
test('ADMIN posts Cash In with session-owned actor', async () => {
    await withApp(async ({ app, calls }) => {
        const response = await request(
            app,
            PATHS.cashIn,
            cashInBody()
        );

        assert.equal(response.statusCode, 201);
        assert.equal(calls.length, 1);
        assert.equal(
            calls[0].type,
            'CASH_IN'
        );

        assert.ok(
            calls[0].actorId.equals(ACTOR_ID)
        );

        assert.ok(
            calls[0].input.accountId
                .equals(ACCOUNT_ID)
        );

        assert.equal(
            response.json().data.type,
            'CASH_IN'
        );
    });
});

// 02
test('FINANCE posts Cash Out', async () => {
    await withApp(async ({ app, calls }) => {
        const response = await request(
            app,
            PATHS.cashOut,
            cashOutBody(),
            { role: 'FINANCE' }
        );

        assert.equal(response.statusCode, 201);
        assert.equal(calls.length, 1);

        assert.equal(
            response.json().data.allocationId,
            SOURCE_ID.toHexString()
        );

        assert.equal(
            response.json().data.amount,
            200
        );
    });
});

// 03
test('ADMIN posts Allocation Reallocation', async () => {
    await withApp(async ({ app, calls }) => {
        const response = await request(
            app,
            PATHS.reallocation,
            reallocationBody()
        );

        assert.equal(response.statusCode, 201);
        assert.equal(calls.length, 1);

        assert.equal(
            response.json().data.type,
            'ALLOCATION_REALLOCATION'
        );

        assert.equal(
            response.json().data
                .sourceAllocationId,
            SOURCE_ID.toHexString()
        );

        assert.equal(
            response.json().data
                .destinationAllocationId,
            DESTINATION_ID.toHexString()
        );
    });
});

// 04
test('All posting endpoints reject anonymous users', async () => {
    await withApp(async ({ app, calls }) => {
        for (const [path, body] of [
            [PATHS.cashIn, cashInBody()],
            [PATHS.cashOut, cashOutBody()],
            [
                PATHS.reallocation,
                reallocationBody()
            ]
        ]) {
            const response = await request(
                app,
                path,
                body,
                { role: null }
            );

            assert.equal(response.statusCode, 401);
        }

        assert.equal(calls.length, 0);
    });
});

// 05
test('VIEWER cannot post any financial transaction', async () => {
    await withApp(async ({ app, calls }) => {
        for (const [path, body] of [
            [PATHS.cashIn, cashInBody()],
            [PATHS.cashOut, cashOutBody()],
            [
                PATHS.reallocation,
                reallocationBody()
            ]
        ]) {
            const response = await request(
                app,
                path,
                body,
                { role: 'VIEWER' }
            );

            assert.equal(response.statusCode, 403);
        }

        assert.equal(calls.length, 0);
    });
});

// 06
test('Unsupported roles fail closed', async () => {
    await withApp(async ({ app, calls }) => {
        const response = await request(
            app,
            PATHS.cashIn,
            cashInBody(),
            { role: 'UNKNOWN' }
        );

        assert.equal(response.statusCode, 403);
        assert.equal(calls.length, 0);
    });
});

// 07
test('Missing Origin blocks financial posting', async () => {
    await withApp(async ({ app, calls }) => {
        const response = await request(
            app,
            PATHS.cashIn,
            cashInBody(),
            { origin: null }
        );

        assert.equal(response.statusCode, 403);
        assert.equal(calls.length, 0);
    });
});

// 08
test('Foreign Origin blocks financial posting', async () => {
    await withApp(async ({ app, calls }) => {
        const response = await request(
            app,
            PATHS.cashOut,
            cashOutBody(),
            {
                origin:
                    'https://foreign.example.test'
            }
        );

        assert.equal(response.statusCode, 403);
        assert.equal(calls.length, 0);
    });
});

// 09
test('Invalid ObjectId is rejected before service call', async () => {
    await withApp(async ({ app, calls }) => {
        const response = await request(
            app,
            PATHS.cashOut,
            cashOutBody({
                allocationId: 'INVALID'
            })
        );

        assert.equal(response.statusCode, 400);

        assert.equal(
            response.json().error.code,
            'VALIDATION_ERROR'
        );

        assert.equal(calls.length, 0);
    });
});

// 10
test('Forged actor metadata is rejected', async () => {
    await withApp(async ({ app, calls }) => {
        const response = await request(
            app,
            PATHS.cashIn,
            cashInBody({
                actorId: new ObjectId()
                    .toHexString()
            })
        );

        assert.equal(response.statusCode, 400);
        assert.equal(calls.length, 0);
    });
});

// 11
test('Cash Out cannot inject an Allocation Policy', async () => {
    await withApp(async ({ app, calls }) => {
        const response = await request(
            app,
            PATHS.cashOut,
            cashOutBody({
                policyId:
                    POLICY_ID.toHexString()
            })
        );

        assert.equal(response.statusCode, 400);
        assert.equal(calls.length, 0);
    });
});

// 12
test('Idempotency conflict returns distinct HTTP 409', async () => {
    const error = new Error(
        'Idempotency conflict'
    );

    error.code = 'IDEMPOTENCY_CONFLICT';

    await withApp(
        async ({ app }) => {
            const response = await request(
                app,
                PATHS.reallocation,
                reallocationBody()
            );

            assert.equal(response.statusCode, 409);

            assert.equal(
                response.json().error.code,
                'IDEMPOTENCY_CONFLICT'
            );
        },
        { error }
    );
});

// 13
test('Insufficient balance conflict returns HTTP 409', async () => {
    const error = new Error(
        'Insufficient balance'
    );

    error.code = 'INSUFFICIENT_BALANCE';

    await withApp(
        async ({ app }) => {
            const response = await request(
                app,
                PATHS.cashOut,
                cashOutBody()
            );

            assert.equal(response.statusCode, 409);
        },
        { error }
    );
});

// 14
test('Unknown commit returns HTTP 503', async () => {
    const error = new Error(
        'Unknown commit result'
    );

    error.hasErrorLabel = (label) =>
        label === 'UnknownTransactionCommitResult';

    await withApp(
        async ({ app }) => {
            const response = await request(
                app,
                PATHS.cashIn,
                cashInBody()
            );

            assert.equal(response.statusCode, 503);

            assert.equal(
                response.json().error.code,
                'COMMIT_OUTCOME_UNKNOWN'
            );
        },
        { error }
    );
});

// 15
test('Unexpected errors never leak exception messages', async () => {
    const error = new Error(
        'PRIVATE_DATABASE_SECRET'
    );

    await withApp(
        async ({ app }) => {
            const response = await request(
                app,
                PATHS.cashOut,
                cashOutBody()
            );

            assert.equal(response.statusCode, 500);

            assert.ok(
                !response.body.includes(
                    'PRIVATE_DATABASE_SECRET'
                )
            );
        },
        { error }
    );
});

// 16
test('Response sanitization excludes internal fields', async () => {
    await withApp(async ({ app }) => {
        const response = await request(
            app,
            PATHS.cashIn,
            cashInBody()
        );

        assert.equal(response.statusCode, 201);

        const data = response.json().data;

        assert.equal(
            Object.hasOwn(data, 'requestHash'),
            false
        );

        assert.equal(
            Object.hasOwn(data, 'postedBy'),
            false
        );

        assert.equal(
            Object.hasOwn(data, 'internalSecret'),
            false
        );
    });
});

// 17
test('Reallocation request cannot select Physical Account', async () => {
    await withApp(async ({ app, calls }) => {
        const response = await request(
            app,
            PATHS.reallocation,
            reallocationBody({
                accountId:
                    ACCOUNT_ID.toHexString()
            })
        );

        assert.equal(response.statusCode, 400);
        assert.equal(calls.length, 0);
    });
});

for(const [path,body] of [[PATHS.cashIn,cashInBody],[PATHS.cashOut,cashOutBody],[PATHS.reallocation,reallocationBody]]){
    test(`Read-type recognition cannot enable reversal through ${path}`,async()=>withApp(async({app,calls})=>{
        const response=await request(app,path,body({type:'CASH_IN_REVERSAL',reversesTransactionId:ACTOR_ID.toHexString()}));
        assert.equal(response.statusCode,400);assert.equal(response.json().error.code,'VALIDATION_ERROR');assert.equal(calls.length,0);
        const unsupported=await request(app,`/api/v1/transactions/${ACTOR_ID}/reversal`,{reason:'Synthetic reason'});
        assert.equal(unsupported.statusCode,404);assert.equal(calls.length,0);
    }));
}
