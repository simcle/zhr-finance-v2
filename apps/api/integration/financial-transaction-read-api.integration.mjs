
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    ACCOUNT_STATUS,
    USER_ROLE,
    USER_STATUS,
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import { createApp } from '../src/app.js';

import {
    BookTransferPostingService
} from '../src/modules/transactions/book-transfer-posting-service.js';

import {
    CashInPostingService
} from '../src/modules/transactions/cash-in-posting-service.js';

import {
    CashOutPostingService
} from '../src/modules/transactions/cash-out-posting-service.js';

import {
    AllocationReallocationPostingService
} from '../src/modules/transactions/allocation-reallocation-posting-service.js';

import {
    FinancialTransactionReadRepository
} from '../src/modules/transactions/financial-transaction-read-repository.js';

const PREFIX = 'zhr_finance_v2_read_api_test_';
const ORIGIN = 'http://localhost:5173';
const COOKIE_NAME = 'zhr_read_api_test_session';
const SESSION_ID = 'd'.repeat(64);
const EFFECTIVE_AT = '2026-11-07T10:00:00.000+07:00';
const BASE = '/api/v1/transactions';

let client;

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Read API integration requires local MongoDB port 27018'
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

function authRepositoryStub(methods) {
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

function post(fixture, path, payload) {
    return fixture.app.inject({
        method: 'POST',
        url: `${BASE}${path}`,
        headers: {
            origin: ORIGIN,
            cookie: `${COOKIE_NAME}=${fixture.token}`
        },
        payload
    });
}

function get(
    fixture,
    path = BASE,
    { cookie = true, bearer = false, origin = null } = {}
) {
    const headers = {};

    if (cookie) {
        headers.cookie = `${COOKIE_NAME}=${fixture.token}`;
    }

    if (bearer) {
        headers.authorization = `Bearer ${fixture.token}`;
    }

    if (origin !== null) {
        headers.origin = origin;
    }

    return fixture.app.inject({
        method: 'GET',
        url: path,
        headers
    });
}

async function seedPostedTransactions(fixture) {
    const input = [
        {
            key: 'cashIn',
            path: '/cash-in',
            type: TRANSACTION_TYPE.CASH_IN,
            status: 201,
            payload: {
                accountId: fixture.accountId.toHexString(),
                amount: 101,
                origin: 'MANUAL',
                transactionAt: EFFECTIVE_AT,
                idempotencyKey: randomUUID(),
                description: 'Penerimaan integration'
            }
        },
        {
            key: 'cashOut',
            path: '/cash-out',
            type: TRANSACTION_TYPE.CASH_OUT,
            status: 201,
            payload: {
                accountId: fixture.accountId.toHexString(),
                allocationId:
                    fixture.operational._id.toHexString(),
                amount: 20,
                transactionAt: EFFECTIVE_AT,
                idempotencyKey: randomUUID(),
                description: 'Pengeluaran integration'
            }
        },
        {
            key: 'reallocation',
            path: '/reallocation',
            type:
                TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
            status: 201,
            payload: {
                sourceAllocationId:
                    fixture.operational._id.toHexString(),
                destinationAllocationId:
                    fixture.reserve._id.toHexString(),
                amount: 15,
                transactionAt: EFFECTIVE_AT,
                idempotencyKey: randomUUID(),
                description: 'Reallocation integration'
            }
        },
        {
            key: 'bookTransfer',
            path: '/book-transfers',
            type: TRANSACTION_TYPE.BOOK_TRANSFER,
            status: 200,
            payload: {
                sourceAccountId:
                    fixture.accountId.toHexString(),
                destinationAccountId:
                    fixture.destinationAccountId.toHexString(),
                amount: 25,
                idempotencyKey: randomUUID()
            }
        }
    ];

    const posted = {};

    for (const operation of input) {
        const response = await post(
            fixture,
            operation.path,
            operation.payload
        );

        assert.equal(
            response.statusCode,
            operation.status,
            `${operation.key}: ${response.body}`
        );

        const body = response.json();
        const record = operation.key === 'bookTransfer'
            ? body.transaction
            : body.data;

        assert.equal(record.type, operation.type);

        posted[operation.key] = record;
    }

    return posted;
}

async function withFixture(run) {
    const databaseName =
        PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    const db = client.db(databaseName);
    const actorId = new ObjectId();

    let app;

    try {
        const bookTransfers =
            new BookTransferPostingService({
                client,
                databaseName
            });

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

        const financialReads =
            new FinancialTransactionReadRepository({
                client,
                databaseName
            });

        await bookTransfers.ensureIndexes();
        await cashIn.ensureIndexes();
        await cashOut.ensureIndexes();
        await reallocation.ensureIndexes();

        const accountId = new ObjectId();
        const destinationAccountId = new ObjectId();
        const now = new Date();

        await db.collection('physical_accounts')
            .insertMany([
                {
                    _id: accountId,
                    code: 'CASH-READ-API',
                    name: 'Kas Integration',
                    type: 'CASH',
                    description: null,
                    status: ACCOUNT_STATUS.ACTIVE,
                    createdAt: now,
                    updatedAt: now
                },
                {
                    _id: destinationAccountId,
                    code: 'BANK-READ-API',
                    name: 'Bank Integration',
                    type: 'BANK',
                    description: null,
                    status: ACCOUNT_STATUS.ACTIVE,
                    createdAt: now,
                    updatedAt: now
                }
            ]);

        const hierarchy = cashIn.policies.hierarchy;

        const root = await hierarchy.create({
            input: {
                name: 'Keuangan',
                nodeKind: 'GROUP'
            },
            actorId
        });

        const operational = await hierarchy.create({
            input: {
                name: 'Operasional',
                nodeKind: 'LEAF',
                parentId: root._id
            },
            actorId
        });

        const reserve = await hierarchy.create({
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
                    name: 'Read API Policy V1',
                    shares: [
                        {
                            allocationId: root._id,
                            basisPoints: 10000
                        },
                        {
                            allocationId: operational._id,
                            basisPoints: 6000
                        },
                        {
                            allocationId: reserve._id,
                            basisPoints: 4000
                        }
                    ]
                },
                actorId
            });

        await cashIn.policies.activateVersion({
            version: policy.version,
            actorId
        });

        const state = {
            role: USER_ROLE.ADMIN,
            sessionActive: true,
            userActive: true
        };

        const users = authRepositoryStub({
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

        const sessions = authRepositoryStub({
            async isActive({ jti, userId }) {
                return (
                    state.sessionActive &&
                    jti === SESSION_ID &&
                    userId.equals(actorId)
                );
            }
        });

        app = createApp({
            auth: {
                users,
                sessions,
                authConfig: {
                    jwtSecret:
                        'read-api-local-integration-secret-2026',
                    cookieName: COOKIE_NAME,
                    allowedOrigin: ORIGIN
                }
            },

            bookTransfers,

            financialPostings: {
                cashIn,
                cashOut,
                reallocation
            },

            financialReads
        });

        await app.ready();

        const token = app.jwt.sign({
            sub: actorId.toHexString(),
            jti: SESSION_ID
        });

        const fixture = {
            db,
            app,
            token,
            state,
            actorId,
            accountId,
            destinationAccountId,
            operational,
            reserve
        };

        fixture.posted =
            await seedPostedTransactions(fixture);

        await run(fixture);
    } finally {
        try {
            await app?.close();
        } finally {
            if (databaseName.startsWith(PREFIX)) {
                await db.dropDatabase();
            }
        }
    }
}

async function financialSnapshot(fixture) {
    const names = [
        'financial_transactions',
        'physical_account_balances',
        'physical_account_ledgers',
        'allocation_balances',
        'allocation_ledgers'
    ];

    const results = await Promise.all(
        names.map((name) =>
            fixture.db.collection(name)
                .find({})
                .sort({ _id: 1 })
                .toArray()
        )
    );

    return Object.fromEntries(
        names.map((name, index) => [
            name,
            results[index]
        ])
    );
}

function assertPublicResponse(response) {
    assert.equal(
        response.headers['cache-control'],
        'no-store'
    );

    for (const field of [
        'idempotencyKey',
        'requestHash',
        'postedBy',
        'createdBy',
        'internalSecret'
    ]) {
        assert.equal(
            response.body.includes(field),
            false,
            `Internal financial field exposed: ${field}`
        );
    }
}

// 01
test('GET list returns all four actually posted transaction types', async () => {
    await withFixture(async (fixture) => {
        const response = await get(fixture);

        assert.equal(response.statusCode, 200);
        assertPublicResponse(response);

        const body = response.json();

        assert.equal(body.items.length, 4);
        assert.equal(body.pagination.hasMore, false);

        const expectedIds = Object.values(fixture.posted)
            .map((item) => item.id)
            .sort();

        const actualIds = body.items
            .map((item) => item.id)
            .sort();

        assert.deepEqual(actualIds, expectedIds);

        assert.deepEqual(
            new Set(body.items.map((item) => item.type)),
            new Set(Object.values(TRANSACTION_TYPE))
        );
    });
});

// 02
test('GET pagination preserves deterministic postedAt and ID ordering', async () => {
    await withFixture(async (fixture) => {
        const first = await get(
            fixture,
            `${BASE}?limit=2&skip=0`
        );

        const second = await get(
            fixture,
            `${BASE}?limit=2&skip=2`
        );

        assert.equal(first.statusCode, 200);
        assert.equal(second.statusCode, 200);

        const firstBody = first.json();
        const secondBody = second.json();

        assert.equal(firstBody.items.length, 2);
        assert.equal(secondBody.items.length, 2);

        assert.equal(firstBody.pagination.hasMore, true);
        assert.equal(firstBody.pagination.nextSkip, 2);
        assert.equal(secondBody.pagination.hasMore, false);
        assert.equal(secondBody.pagination.nextSkip, null);

        const combined = [
            ...firstBody.items,
            ...secondBody.items
        ];

        const expected = [...combined].sort(
            (a, b) =>
                b.postedAt.localeCompare(a.postedAt) ||
                b.id.localeCompare(a.id)
        );

        assert.deepEqual(combined, expected);

        assert.equal(
            new Set(combined.map((item) => item.id)).size,
            4
        );
    });
});

// 03
test('GET filters persisted type, status and postedAt boundaries', async () => {
    await withFixture(async (fixture) => {
        for (const type of Object.values(TRANSACTION_TYPE)) {
            const response = await get(
                fixture,
                `${BASE}?type=${encodeURIComponent(type)}&status=POSTED`
            );

            assert.equal(response.statusCode, 200);

            const items = response.json().items;

            assert.equal(items.length, 1);
            assert.equal(items[0].type, type);
        }

        const list = await get(fixture);
        const items = list.json().items;

        const times = items.map(
            (item) => item.postedAt
        ).sort();

        const from = encodeURIComponent(times[0]);
        const to = encodeURIComponent(
            times[times.length - 1]
        );

        const inRange = await get(
            fixture,
            `${BASE}?postedFrom=${from}&postedTo=${to}`
        );

        assert.equal(inRange.statusCode, 200);
        assert.equal(inRange.json().items.length, 4);
    });
});

// 04
test('GET detail preserves the persisted contract for all four types', async () => {
    await withFixture(async (fixture) => {
        const { posted } = fixture;

        for (const item of Object.values(posted)) {
            const response = await get(
                fixture,
                `${BASE}/${item.id}`
            );

            assert.equal(response.statusCode, 200);
            assertPublicResponse(response);

            const transaction =
                response.json().transaction;

            assert.equal(transaction.id, item.id);
            assert.equal(transaction.type, item.type);
            assert.equal(transaction.amount, item.amount);
        }

        const book = await get(
            fixture,
            `${BASE}/${posted.bookTransfer.id}`
        );

        const bookRecord = book.json().transaction;

        assert.equal(
            Object.hasOwn(bookRecord, 'transactionAt'),
            false
        );

        assert.equal(
            Object.hasOwn(bookRecord, 'description'),
            false
        );

        const incoming = await get(
            fixture,
            `${BASE}/${posted.cashIn.id}`
        );

        assert.equal(
            incoming.json().transaction.origin,
            'MANUAL'
        );

        assert.equal(
            incoming.json().transaction.policyVersion,
            1
        );

        const outgoing = await get(
            fixture,
            `${BASE}/${posted.cashOut.id}`
        );

        assert.equal(
            outgoing.json().transaction.allocationId,
            fixture.operational._id.toHexString()
        );

        const moving = await get(
            fixture,
            `${BASE}/${posted.reallocation.id}`
        );

        assert.equal(
            moving.json().transaction.destinationAllocationId,
            fixture.reserve._id.toHexString()
        );
    });
});

// 05
test('GET ledger shows correct physical and allocation movements', async () => {
    await withFixture(async (fixture) => {
        const expected = [
            ['cashIn', 1, 2],
            ['cashOut', 1, 1],
            ['reallocation', 0, 2],
            ['bookTransfer', 2, 0]
        ];

        for (const [
            kind,
            physicalCount,
            allocationCount
        ] of expected) {
            const response = await get(
                fixture,
                `${BASE}/${fixture.posted[kind].id}/ledger`
            );

            assert.equal(response.statusCode, 200);
            assertPublicResponse(response);

            const ledger = response.json().ledger;

            assert.equal(
                ledger.transactionId,
                fixture.posted[kind].id
            );

            assert.equal(
                ledger.physicalLedger.length,
                physicalCount
            );

            assert.equal(
                ledger.allocationLedger.length,
                allocationCount
            );

            for (const entries of [
                ledger.physicalLedger,
                ledger.allocationLedger
            ]) {
                assert.deepEqual(
                    entries.map((entry) => entry.entryNo),
                    entries.map((entry) => entry.entryNo)
                        .sort((a, b) => a - b)
                );
            }
        }
    });
});

// 06
test('ADMIN, FINANCE and VIEWER can read actual MongoDB transactions', async () => {
    await withFixture(async (fixture) => {
        for (const role of [
            USER_ROLE.ADMIN,
            USER_ROLE.FINANCE,
            USER_ROLE.VIEWER
        ]) {
            fixture.state.role = role;

            for (const path of [
                BASE,
                `${BASE}/${fixture.posted.cashIn.id}`,
                `${BASE}/${fixture.posted.cashIn.id}/ledger`
            ]) {
                const response = await get(
                    fixture,
                    path
                );

                assert.equal(
                    response.statusCode,
                    200,
                    `${role}: ${path}`
                );
            }
        }
    });
});

// 07
test('JWT cookie, active session and RBAC protect MongoDB reads', async () => {
    await withFixture(async (fixture) => {
        const noCookie = await get(
            fixture,
            BASE,
            { cookie: false }
        );

        assert.equal(noCookie.statusCode, 401);

        const bearerOnly = await get(
            fixture,
            BASE,
            {
                cookie: false,
                bearer: true
            }
        );

        assert.equal(bearerOnly.statusCode, 401);

        fixture.state.role = 'UNRECOGNIZED_ROLE';

        const unknownRole = await get(
            fixture,
            BASE
        );

        assert.equal(unknownRole.statusCode, 403);

        fixture.state.role = USER_ROLE.ADMIN;
        fixture.state.sessionActive = false;

        const revoked = await get(
            fixture,
            BASE
        );

        assert.equal(revoked.statusCode, 401);

        fixture.state.sessionActive = true;
        fixture.state.userActive = false;

        const inactive = await get(
            fixture,
            BASE
        );

        assert.equal(inactive.statusCode, 401);
    });
});

// 08
test('Invalid query and ID return 400; missing transactions return 404', async () => {
    await withFixture(async (fixture) => {
        for (const path of [
            `${BASE}?limit=101`,
            `${BASE}?skip=-1`,
            `${BASE}?type=INVALID`,
            `${BASE}?postedBy=forged`,
            `${BASE}/INVALID`,
            `${BASE}/INVALID/ledger`
        ]) {
            const response = await get(
                fixture,
                path
            );

            assert.equal(response.statusCode, 400);
        }

        const unknown = new ObjectId().toHexString();

        for (const path of [
            `${BASE}/${unknown}`,
            `${BASE}/${unknown}/ledger`
        ]) {
            const response = await get(
                fixture,
                path
            );

            assert.equal(response.statusCode, 404);
        }
    });
});

// 09
test('Read responses are sanitized and do not require Origin', async () => {
    await withFixture(async (fixture) => {
        for (const path of [
            BASE,
            `${BASE}/${fixture.posted.cashIn.id}`,
            `${BASE}/${fixture.posted.cashIn.id}/ledger`
        ]) {
            const response = await get(
                fixture,
                path,
                { origin: null }
            );

            assert.equal(response.statusCode, 200);
            assertPublicResponse(response);
        }
    });
});

// 10
test('GET operations never modify financial transactions or balances', async () => {
    await withFixture(async (fixture) => {
        const before = await financialSnapshot(fixture);

        assert.equal(
            before.financial_transactions.length,
            4
        );

        assert.equal(
            before.physical_account_ledgers.length,
            4
        );

        assert.equal(
            before.allocation_ledgers.length,
            5
        );

        for (const path of [
            BASE,
            `${BASE}?limit=2&skip=2`,
            `${BASE}/${fixture.posted.cashIn.id}`,
            `${BASE}/${fixture.posted.cashOut.id}/ledger`,
            `${BASE}/${fixture.posted.reallocation.id}/ledger`,
            `${BASE}/${fixture.posted.bookTransfer.id}/ledger`
        ]) {
            const response = await get(
                fixture,
                path
            );

            assert.equal(response.statusCode, 200);
        }

        const afterSnapshot =
            await financialSnapshot(fixture);

        assert.deepEqual(afterSnapshot, before);
    });
});
