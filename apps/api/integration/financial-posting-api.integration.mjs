
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    ACCOUNT_STATUS,
    USER_ROLE,
    USER_STATUS
} from '@zhr-finance/contracts';

import {
    createApp
} from '../src/app.js';

import {
    CashInPostingService
} from '../src/modules/transactions/cash-in-posting-service.js';

import {
    CashOutPostingService
} from '../src/modules/transactions/cash-out-posting-service.js';

import {
    AllocationReallocationPostingService
} from '../src/modules/transactions/allocation-reallocation-posting-service.js';

const PREFIX =
    'zhr_finance_v2_financial_api_test_';

const ORIGIN = 'http://localhost:5173';
const COOKIE_NAME = 'zhr_financial_api_test_session';
const JTI = 'b'.repeat(64);

const EFFECTIVE_AT =
    '2026-11-07T10:00:00.000+07:00';

const PATHS = {
    cashIn: '/api/v1/transactions/cash-in',
    cashOut: '/api/v1/transactions/cash-out',
    reallocation:
        '/api/v1/transactions/reallocation'
};

let client;

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Financial API integration requires local MongoDB port 27018'
        );
    }

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();
});

after(async () => {
    await client?.close();
});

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
                    `Unexpected auth repository call: ${String(property)}`
                );
            };
        }
    });
}

async function withFixture(
    run,
    {
        activatePolicy = true
    } = {}
) {
    const databaseName =
        PREFIX +
        randomUUID()
            .replaceAll('-', '')
            .slice(0, 16);

    const db = client.db(databaseName);
    const actorId = new ObjectId();

    let app;

    try {
        const cashIn = new CashInPostingService({
            client,
            databaseName
        });

        const cashOut = new CashOutPostingService({
            client,
            databaseName
        });

        const reallocation =
            new AllocationReallocationPostingService({
                client,
                databaseName
            });

        await cashIn.ensureIndexes();
        await cashOut.ensureIndexes();
        await reallocation.ensureIndexes();

        const accountId = new ObjectId();
        const now = new Date();

        await db.collection(
            'physical_accounts'
        ).insertOne({
            _id: accountId,
            code: 'CASH-API-TEST',
            name: 'Kas API Integration',
            type: 'CASH',
            description: null,
            status: ACCOUNT_STATUS.ACTIVE,
            createdAt: now,
            updatedAt: now
        });

        const allocations =
            cashIn.policies.hierarchy;

        const root = await allocations.create({
            input: {
                name: 'Penerimaan',
                nodeKind: 'GROUP'
            },
            actorId
        });

        const operational = await allocations.create({
            input: {
                name: 'Operasional',
                nodeKind: 'LEAF',
                parentId: root._id
            },
            actorId
        });

        const reserve = await allocations.create({
            input: {
                name: 'Cadangan',
                nodeKind: 'LEAF',
                parentId: root._id
            },
            actorId
        });

        const policy =
            await cashIn.policies.createVersion({
                input: {
                    name: 'API Policy V1',
                    shares: [
                        {
                            allocationId: root._id,
                            basisPoints: 10000
                        },
                        {
                            allocationId:
                                operational._id,
                            basisPoints: 6000
                        },
                        {
                            allocationId:
                                reserve._id,
                            basisPoints: 4000
                        }
                    ]
                },
                actorId
            });

        if (activatePolicy) {
            await cashIn.policies.activateVersion({
                version: policy.version,
                actorId
            });
        }

        const state = {
            role: USER_ROLE.ADMIN,
            sessionActive: true,
            userActive: true
        };

        const users = repositoryStub({
            async findById(id) {
                if (
                    !state.userActive ||
                    !id.equals(actorId)
                ) {
                    return null;
                }

                return {
                    _id: actorId,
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
                    userId.equals(actorId)
                );
            }
        });

        app = createApp({
            checkDatabase: async () => {
                await db.command({
                    ping: 1
                });
            },

            auth: {
                users,
                sessions,
                authConfig: {
                    jwtSecret:
                        'financial-api-integration-local-test-secret-2026',
                    cookieName: COOKIE_NAME,
                    allowedOrigin: ORIGIN
                }
            },

            financialPostings: {
                cashIn,
                cashOut,
                reallocation
            }
        });

        await app.ready();

        const token = app.jwt.sign({
            sub: actorId.toHexString(),
            jti: JTI
        });

        const fixture = {
            db,
            app,
            token,
            state,
            actorId,
            accountId,
            root,
            operational,
            reserve,
            policy,
            cashIn,
            cashOut,
            reallocation
        };

        await run(fixture);
    } finally {
        await app?.close();

        if (databaseName.startsWith(PREFIX)) {
            await db.dropDatabase();
        }
    }
}

function bodyCashIn(
    fixture,
    overrides = {}
) {
    return {
        accountId:
            fixture.accountId.toHexString(),
        amount: 101,
        origin: 'MANUAL',
        transactionAt: EFFECTIVE_AT,
        idempotencyKey: randomUUID(),
        description: 'Penerimaan API integration',
        ...overrides
    };
}

function bodyCashOut(
    fixture,
    overrides = {}
) {
    return {
        accountId:
            fixture.accountId.toHexString(),
        allocationId:
            fixture.operational._id.toHexString(),
        amount: 20,
        transactionAt: EFFECTIVE_AT,
        idempotencyKey: randomUUID(),
        description: 'Pengeluaran API integration',
        ...overrides
    };
}

function bodyReallocation(
    fixture,
    overrides = {}
) {
    return {
        sourceAllocationId:
            fixture.operational._id.toHexString(),
        destinationAllocationId:
            fixture.reserve._id.toHexString(),
        amount: 15,
        transactionAt: EFFECTIVE_AT,
        idempotencyKey: randomUUID(),
        description: 'Reallocation API integration',
        ...overrides
    };
}

async function post(
    fixture,
    path,
    payload,
    {
        cookie = true,
        origin = ORIGIN
    } = {}
) {
    const headers = {};

    if (origin !== null) {
        headers.origin = origin;
    }

    if (cookie) {
        headers.cookie =
            `${COOKIE_NAME}=${fixture.token}`;
    }

    return fixture.app.inject({
        method: 'POST',
        url: path,
        headers,
        payload
    });
}

async function snapshot(fixture) {
    const collections = [
        'financial_transactions',
        'physical_account_balances',
        'physical_account_ledgers',
        'allocation_balances',
        'allocation_ledgers'
    ];

    const results = await Promise.all(
        collections.map((name) =>
            fixture.db.collection(name)
                .find({})
                .toArray()
        )
    );

    return Object.fromEntries(
        collections.map((name, index) => [
            name,
            results[index]
        ])
    );
}

function balanceOf(
    records,
    idField,
    id
) {
    const record = records.find(
        (item) => item[idField]?.equals(id)
    );

    return record?.balance ?? 0;
}

function assertNoInternalFields(response) {
    const body = response.json();

    assert.equal(
        Object.hasOwn(body.data, 'requestHash'),
        false
    );

    assert.equal(
        Object.hasOwn(body.data, 'postedBy'),
        false
    );

    assert.equal(
        Object.hasOwn(body.data, 'balanceAfter'),
        false
    );
}

// 01
test('HTTP Cash In commits physical and allocation ledgers', async () => {
    await withFixture(async (fixture) => {
        const response = await post(
            fixture,
            PATHS.cashIn,
            bodyCashIn(fixture)
        );

        assert.equal(response.statusCode, 201);
        assert.equal(response.json().data.amount, 101);
        assert.equal(
            response.json().data.type,
            'CASH_IN'
        );

        assert.equal(
            response.headers['cache-control'],
            'no-store'
        );

        assertNoInternalFields(response);

        const data = await snapshot(fixture);

        assert.equal(
            data.financial_transactions.length,
            1
        );

        assert.equal(
            data.physical_account_ledgers.length,
            1
        );

        assert.equal(
            data.allocation_ledgers.length,
            2
        );

        assert.equal(
            balanceOf(
                data.physical_account_balances,
                'accountId',
                fixture.accountId
            ),
            101
        );

        assert.equal(
            balanceOf(
                data.allocation_balances,
                'allocationId',
                fixture.operational._id
            ),
            61
        );

        assert.equal(
            balanceOf(
                data.allocation_balances,
                'allocationId',
                fixture.reserve._id
            ),
            40
        );
    });
});

// 02
test('HTTP Cash Out debits both financial dimensions', async () => {
    await withFixture(async (fixture) => {
        const incoming = await post(
            fixture,
            PATHS.cashIn,
            bodyCashIn(fixture)
        );

        assert.equal(incoming.statusCode, 201);

        const outgoing = await post(
            fixture,
            PATHS.cashOut,
            bodyCashOut(fixture)
        );

        assert.equal(outgoing.statusCode, 201);
        assert.equal(
            outgoing.json().data.type,
            'CASH_OUT'
        );

        const data = await snapshot(fixture);

        assert.equal(
            data.financial_transactions.length,
            2
        );

        assert.equal(
            data.physical_account_ledgers.length,
            2
        );

        assert.equal(
            data.allocation_ledgers.length,
            3
        );

        assert.equal(
            balanceOf(
                data.physical_account_balances,
                'accountId',
                fixture.accountId
            ),
            81
        );

        assert.equal(
            balanceOf(
                data.allocation_balances,
                'allocationId',
                fixture.operational._id
            ),
            41
        );

        assert.equal(
            balanceOf(
                data.allocation_balances,
                'allocationId',
                fixture.reserve._id
            ),
            40
        );
    });
});

// 03
test('HTTP Reallocation moves LEAF funds without physical writes', async () => {
    await withFixture(async (fixture) => {
        const incoming = await post(
            fixture,
            PATHS.cashIn,
            bodyCashIn(fixture)
        );

        assert.equal(incoming.statusCode, 201);

        const beforeMove = await snapshot(fixture);

        const moving = await post(
            fixture,
            PATHS.reallocation,
            bodyReallocation(fixture)
        );

        assert.equal(moving.statusCode, 201);
        assert.equal(
            moving.json().data.type,
            'ALLOCATION_REALLOCATION'
        );

        assertNoInternalFields(moving);

        const afterMove = await snapshot(fixture);

        assert.equal(
            afterMove.financial_transactions.length,
            2
        );

        assert.equal(
            afterMove.physical_account_ledgers.length,
            beforeMove.physical_account_ledgers.length
        );

        assert.equal(
            balanceOf(
                afterMove.physical_account_balances,
                'accountId',
                fixture.accountId
            ),
            101
        );

        assert.equal(
            balanceOf(
                afterMove.allocation_balances,
                'allocationId',
                fixture.operational._id
            ),
            46
        );

        assert.equal(
            balanceOf(
                afterMove.allocation_balances,
                'allocationId',
                fixture.reserve._id
            ),
            55
        );

        assert.equal(
            afterMove.allocation_ledgers.length,
            4
        );
    });
});

// 04
test('HTTP idempotent replay does not post Cash In twice', async () => {
    await withFixture(async (fixture) => {
        const payload = bodyCashIn(fixture);

        const first = await post(
            fixture,
            PATHS.cashIn,
            payload
        );

        const replay = await post(
            fixture,
            PATHS.cashIn,
            payload
        );

        assert.equal(first.statusCode, 201);
        assert.equal(replay.statusCode, 201);

        assert.equal(
            first.json().data.id,
            replay.json().data.id
        );

        const data = await snapshot(fixture);

        assert.equal(
            data.financial_transactions.length,
            1
        );

        assert.equal(
            data.physical_account_ledgers.length,
            1
        );

        assert.equal(
            data.allocation_ledgers.length,
            2
        );
    });
});

// 05
test('Changed payload with the same key returns HTTP 409', async () => {
    await withFixture(async (fixture) => {
        const payload = bodyCashIn(fixture);

        const first = await post(
            fixture,
            PATHS.cashIn,
            payload
        );

        assert.equal(first.statusCode, 201);

        const conflict = await post(
            fixture,
            PATHS.cashIn,
            {
                ...payload,
                amount: 102
            }
        );

        assert.equal(conflict.statusCode, 409);

        assert.equal(
            conflict.json().error.code,
            'IDEMPOTENCY_CONFLICT'
        );

        const data = await snapshot(fixture);

        assert.equal(
            data.financial_transactions.length,
            1
        );
    });
});

// 06
test('Insufficient Allocation balance returns HTTP 409 and rolls back', async () => {
    await withFixture(async (fixture) => {
        const incoming = await post(
            fixture,
            PATHS.cashIn,
            bodyCashIn(fixture)
        );

        assert.equal(incoming.statusCode, 201);

        const before = await snapshot(fixture);

        const outgoing = await post(
            fixture,
            PATHS.cashOut,
            bodyCashOut(
                fixture,
                {
                    amount: 62
                }
            )
        );

        assert.equal(outgoing.statusCode, 409);

        assert.equal(
            outgoing.json().error.code,
            'INSUFFICIENT_BALANCE'
        );

        const afterSnapshot =
            await snapshot(fixture);

        assert.deepEqual(
            afterSnapshot.financial_transactions,
            before.financial_transactions
        );

        assert.deepEqual(
            afterSnapshot.physical_account_balances,
            before.physical_account_balances
        );

        assert.deepEqual(
            afterSnapshot.allocation_balances,
            before.allocation_balances
        );

        assert.deepEqual(
            afterSnapshot.physical_account_ledgers,
            before.physical_account_ledgers
        );

        assert.deepEqual(
            afterSnapshot.allocation_ledgers,
            before.allocation_ledgers
        );
    });
});

// 07
test('Insufficient source LEAF returns HTTP 409 for Reallocation', async () => {
    await withFixture(async (fixture) => {
        const incoming = await post(
            fixture,
            PATHS.cashIn,
            bodyCashIn(fixture)
        );

        assert.equal(incoming.statusCode, 201);

        const before = await snapshot(fixture);

        const result = await post(
            fixture,
            PATHS.reallocation,
            bodyReallocation(
                fixture,
                {
                    amount: 62
                }
            )
        );

        assert.equal(result.statusCode, 409);
        assert.equal(
            result.json().error.code,
            'INSUFFICIENT_BALANCE'
        );

        const afterSnapshot =
            await snapshot(fixture);

        assert.deepEqual(
            afterSnapshot.financial_transactions,
            before.financial_transactions
        );

        assert.deepEqual(
            afterSnapshot.allocation_balances,
            before.allocation_balances
        );

        assert.deepEqual(
            afterSnapshot.allocation_ledgers,
            before.allocation_ledgers
        );
    });
});

// 08
test('Cash In without active Policy returns HTTP 409', async () => {
    await withFixture(
        async (fixture) => {
            const result = await post(
                fixture,
                PATHS.cashIn,
                bodyCashIn(fixture)
            );

            assert.equal(result.statusCode, 409);

            const data = await snapshot(fixture);

            assert.equal(
                data.financial_transactions.length,
                0
            );

            assert.equal(
                data.physical_account_ledgers.length,
                0
            );

            assert.equal(
                data.allocation_ledgers.length,
                0
            );
        },
        {
            activatePolicy: false
        }
    );
});

// 09
test('Cross-type idempotency key cannot be reused', async () => {
    await withFixture(async (fixture) => {
        const key = randomUUID();

        const incoming = await post(
            fixture,
            PATHS.cashIn,
            bodyCashIn(
                fixture,
                {
                    idempotencyKey: key
                }
            )
        );

        assert.equal(incoming.statusCode, 201);

        const conflict = await post(
            fixture,
            PATHS.reallocation,
            bodyReallocation(
                fixture,
                {
                    idempotencyKey: key
                }
            )
        );

        assert.equal(conflict.statusCode, 409);

        assert.equal(
            conflict.json().error.code,
            'IDEMPOTENCY_CONFLICT'
        );

        const data = await snapshot(fixture);

        assert.equal(
            data.financial_transactions.length,
            1
        );
    });
});

// 10
test('Malformed or forged HTTP input cannot reach posting', async () => {
    await withFixture(async (fixture) => {
        const badId = await post(
            fixture,
            PATHS.cashOut,
            bodyCashOut(
                fixture,
                {
                    allocationId: 'INVALID'
                }
            )
        );

        const forged = await post(
            fixture,
            PATHS.cashIn,
            bodyCashIn(
                fixture,
                {
                    postedBy:
                        new ObjectId().toHexString()
                }
            )
        );

        assert.equal(badId.statusCode, 400);
        assert.equal(forged.statusCode, 400);

        const data = await snapshot(fixture);

        assert.equal(
            data.financial_transactions.length,
            0
        );
    });
});

// 11
test('Real JWT, role and Origin guards reject unauthorized posting', async () => {
    await withFixture(async (fixture) => {
        const payload = bodyCashIn(fixture);

        const anonymous = await post(
            fixture,
            PATHS.cashIn,
            payload,
            {
                cookie: false
            }
        );

        assert.equal(anonymous.statusCode, 401);

        fixture.state.role = USER_ROLE.VIEWER;

        const viewer = await post(
            fixture,
            PATHS.cashIn,
            payload
        );

        assert.equal(viewer.statusCode, 403);

        fixture.state.role = USER_ROLE.ADMIN;

        const foreignOrigin = await post(
            fixture,
            PATHS.cashIn,
            payload,
            {
                origin:
                    'https://untrusted.example.test'
            }
        );

        assert.equal(foreignOrigin.statusCode, 403);

        fixture.state.sessionActive = false;

        const revoked = await post(
            fixture,
            PATHS.cashIn,
            payload
        );

        assert.equal(revoked.statusCode, 401);

        const data = await snapshot(fixture);

        assert.equal(
            data.financial_transactions.length,
            0
        );
    });
});

// 12
test('Concurrent identical Cash In HTTP requests post once', async () => {
    await withFixture(async (fixture) => {
        const payload = bodyCashIn(fixture);

        const responses = await Promise.all(
            Array.from(
                { length: 6 },
                () => post(
                    fixture,
                    PATHS.cashIn,
                    payload
                )
            )
        );

        for (const response of responses) {
            assert.equal(response.statusCode, 201);
        }

        const uniqueIds = new Set(
            responses.map(
                (response) =>
                    response.json().data.id
            )
        );

        assert.equal(uniqueIds.size, 1);

        const data = await snapshot(fixture);

        assert.equal(
            data.financial_transactions.length,
            1
        );

        assert.equal(
            data.physical_account_ledgers.length,
            1
        );

        assert.equal(
            data.allocation_ledgers.length,
            2
        );
    });
});

// 13
test('Unknown destination Allocation maps to HTTP 409', async () => {
    await withFixture(async (fixture) => {
        const incoming = await post(
            fixture,
            PATHS.cashIn,
            bodyCashIn(fixture)
        );

        assert.equal(incoming.statusCode, 201);

        const before = await snapshot(fixture);

        const response = await post(
            fixture,
            PATHS.reallocation,
            bodyReallocation(
                fixture,
                {
                    destinationAllocationId:
                        new ObjectId().toHexString()
                }
            )
        );

        assert.equal(response.statusCode, 409);
        assert.equal(
            response.json().error.code,
            'CONFLICT'
        );

        const afterSnapshot =
            await snapshot(fixture);

        assert.deepEqual(
            afterSnapshot.financial_transactions,
            before.financial_transactions
        );

        assert.deepEqual(
            afterSnapshot.allocation_balances,
            before.allocation_balances
        );
    });
});
