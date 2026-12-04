
import test from 'node:test';
import assert from 'node:assert/strict';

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
const TRANSACTION_ID = new ObjectId();
const BOOK_ID = new ObjectId();
const UNKNOWN_ID = new ObjectId();

const ACCOUNT_ID = new ObjectId();
const ALLOCATION_ID = new ObjectId();
const POLICY_ID = new ObjectId();

const JTI = 'c'.repeat(64);
const COOKIE_NAME = 'zhr_financial_read_session';
const ORIGIN = 'http://localhost:5173';

const BASE = '/api/v1/transactions';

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
        sessionActive: true,
        userActive: true,
        readError: null,
        calls: []
    };

    const cashIn = {
        _id: TRANSACTION_ID,
        transactionNo:
            `CI-20261108-${'A'.repeat(32)}`,
        type: TRANSACTION_TYPE.CASH_IN,
        status: 'POSTED',
        accountId: ACCOUNT_ID,
        amount: 101,
        origin: 'MANUAL',
        policyId: POLICY_ID,
        policyVersion: 1,
        transactionAt:
            new Date('2026-11-07T03:00:00.000Z'),
        description: 'Penerimaan',
        postedAt:
            new Date('2026-11-08T03:00:00.000Z'),

        postedBy: USER_ID,
        idempotencyKey: 'PRIVATE_KEY',
        requestHash: 'PRIVATE_HASH'
    };

    const bookTransfer = {
        _id: BOOK_ID,
        transactionNo:
            `BT-20261108-${'B'.repeat(32)}`,
        type: TRANSACTION_TYPE.BOOK_TRANSFER,
        status: 'POSTED',
        sourceAccountId: ACCOUNT_ID,
        destinationAccountId:
            new ObjectId(),
        amount: 25,
        postedAt:
            new Date('2026-11-08T02:00:00.000Z'),

        postedBy: USER_ID,
        requestHash: 'PRIVATE_HASH'

        // Intentionally no transactionAt/description.
    };

    function physicalEntry() {
        return {
            _id: new ObjectId(),
            transactionId: TRANSACTION_ID,
            transactionType: TRANSACTION_TYPE.CASH_IN,
            accountId: ACCOUNT_ID,
            entryNo: 1,
            sequence: 1,
            direction: 'IN',
            amount: 101,
            balanceBefore: 0,
            balanceAfter: 101,
            createdAt: new Date(),
            createdBy: USER_ID,
            internalSecret: 'PRIVATE_LEDGER'
        };
    }

    function allocationEntry() {
        return {
            _id: new ObjectId(),
            transactionId: TRANSACTION_ID,
            transactionType: TRANSACTION_TYPE.CASH_IN,
            allocationId: ALLOCATION_ID,
            entryNo: 1,
            sequence: 1,
            direction: 'IN',
            amount: 61,
            balanceBefore: 0,
            balanceAfter: 61,
            createdAt: new Date(),
            createdBy: USER_ID,
            internalSecret: 'PRIVATE_LEDGER'
        };
    }

    const transactions = {
        async list(filters) {
            state.calls.push({
                method: 'list',
                filters
            });

            if (state.readError) {
                throw state.readError;
            }

            return {
                items: [cashIn, bookTransfer],
                pagination: {
                    limit: filters.limit,
                    skip: filters.skip,
                    hasMore: false,
                    nextSkip: null
                }
            };
        },

        async findById(id) {
            state.calls.push({
                method: 'findById',
                id
            });

            if (state.readError) {
                throw state.readError;
            }

            if (id.equals(TRANSACTION_ID)) {
                return cashIn;
            }

            if (id.equals(BOOK_ID)) {
                return bookTransfer;
            }

            return null;
        },

        async listLedgersByTransaction(id) {
            state.calls.push({
                method: 'listLedgersByTransaction',
                id
            });

            if (state.readError) {
                throw state.readError;
            }

            if (id.equals(TRANSACTION_ID)) {
                return {
                    transactionId: TRANSACTION_ID,
                    physicalLedger: [
                        physicalEntry()
                    ],
                    allocationLedger: [
                        allocationEntry()
                    ]
                };
            }

            if (id.equals(BOOK_ID)) {
                return {
                    transactionId: BOOK_ID,
                    physicalLedger: [],
                    allocationLedger: []
                };
            }

            return null;
        }
    };

    const users = repositoryStub({
        async findById(id) {
            if (
                !state.userActive ||
                !id.equals(USER_ID)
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

    const auth = {
        users,
        sessions,
        authConfig: {
            jwtSecret:
                'financial-read-route-integration-test-secret-2026',
            cookieName: COOKIE_NAME,
            allowedOrigin: ORIGIN
        }
    };

    return {
        state,
        transactions,
        auth
    };
}

async function withApp(
    run,
    {
        includeReads = true,
        cashInRevisions
    } = {}
) {
    const dependencies =
        makeDependencies();

    const app = createApp({
        checkDatabase: async () => {},

        auth: dependencies.auth,
        cashInRevisions,

        financialReads: includeReads
            ? dependencies.transactions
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

function get(
    ctx,
    path,
    {
        cookie = true,
        bearer = false,
        origin = null
    } = {}
) {
    const headers = {};

    if (cookie) {
        headers.cookie =
            `${COOKIE_NAME}=${ctx.token}`;
    }

    if (bearer) {
        headers.authorization =
            `Bearer ${ctx.token}`;
    }

    if (origin !== null) {
        headers.origin = origin;
    }

    return ctx.app.inject({
        method: 'GET',
        url: path,
        headers
    });
}

// 01
test('ADMIN can list financial transactions', async () => {
    await withApp(async (ctx) => {
        const response = await get(
            ctx,
            BASE
        );

        assert.equal(response.statusCode, 200);

        const body = response.json();

        assert.equal(body.items.length, 2);
        assert.equal(body.pagination.limit, 20);

        assert.equal(
            response.headers['cache-control'],
            'no-store'
        );

        assert.equal(
            body.items[0].id,
            TRANSACTION_ID.toHexString()
        );
    });
});

// 02
test('FINANCE can read financial transaction list', async () => {
    await withApp(async (ctx) => {
        ctx.state.role = USER_ROLE.FINANCE;

        const response = await get(
            ctx,
            BASE
        );

        assert.equal(response.statusCode, 200);
    });
});

// 03
test('VIEWER can read financial transaction list', async () => {
    await withApp(async (ctx) => {
        ctx.state.role = USER_ROLE.VIEWER;

        const response = await get(
            ctx,
            BASE
        );

        assert.equal(response.statusCode, 200);
        assert.equal(response.json().items.length, 2);
    });
});

// 04
test('Transaction detail returns canonical fields', async () => {
    await withApp(async (ctx) => {
        const response = await get(
            ctx,
            `${BASE}/${TRANSACTION_ID}`
        );

        assert.equal(response.statusCode, 200);

        const transaction =
            response.json().transaction;

        assert.equal(
            transaction.type,
            TRANSACTION_TYPE.CASH_IN
        );

        assert.equal(transaction.amount, 101);
        assert.equal(transaction.origin, 'MANUAL');

        assert.equal(
            transaction.transactionAt,
            '2026-11-07T03:00:00.000Z'
        );
    });
});

// 05
test('Book Transfer detail does not invent transactionAt', async () => {
    await withApp(async (ctx) => {
        const response = await get(
            ctx,
            `${BASE}/${BOOK_ID}`
        );

        assert.equal(response.statusCode, 200);

        const transaction =
            response.json().transaction;

        assert.equal(
            transaction.type,
            TRANSACTION_TYPE.BOOK_TRANSFER
        );

        assert.equal(
            Object.hasOwn(
                transaction,
                'transactionAt'
            ),
            false
        );

        assert.equal(
            Object.hasOwn(
                transaction,
                'description'
            ),
            false
        );
    });
});

// 06
test('Ledger endpoint returns physical and allocation dimensions', async () => {
    await withApp(async (ctx) => {
        const response = await get(
            ctx,
            `${BASE}/${TRANSACTION_ID}/ledger`
        );

        assert.equal(response.statusCode, 200);

        const ledger = response.json().ledger;

        assert.equal(
            ledger.transactionId,
            TRANSACTION_ID.toHexString()
        );

        assert.equal(
            ledger.physicalLedger.length,
            1
        );

        assert.equal(
            ledger.allocationLedger.length,
            1
        );

        assert.equal(
            ledger.physicalLedger[0].direction,
            'IN'
        );

        assert.equal(
            ledger.allocationLedger[0].amount,
            61
        );
    });
});

// 07
test('Existing transaction can have empty ledger arrays', async () => {
    await withApp(async (ctx) => {
        const response = await get(
            ctx,
            `${BASE}/${BOOK_ID}/ledger`
        );

        assert.equal(response.statusCode, 200);

        const ledger = response.json().ledger;

        assert.deepEqual(
            ledger.physicalLedger,
            []
        );

        assert.deepEqual(
            ledger.allocationLedger,
            []
        );
    });
});

// 08
test('All financial read routes require JWT cookie', async () => {
    await withApp(async (ctx) => {
        for (const path of [
            BASE,
            `${BASE}/${TRANSACTION_ID}`,
            `${BASE}/${TRANSACTION_ID}/ledger`
        ]) {
            const response = await get(
                ctx,
                path,
                { cookie: false }
            );

            assert.equal(response.statusCode, 401);
        }

        assert.equal(ctx.state.calls.length, 0);
    });
});

// 09
test('Bearer token without cookie is denied', async () => {
    await withApp(async (ctx) => {
        const response = await get(
            ctx,
            BASE,
            {
                cookie: false,
                bearer: true
            }
        );

        assert.equal(response.statusCode, 401);
        assert.equal(ctx.state.calls.length, 0);
    });
});

// 10
test('Unknown user role cannot read financial transactions', async () => {
    await withApp(async (ctx) => {
        ctx.state.role = 'UNRECOGNIZED_ROLE';

        const response = await get(
            ctx,
            BASE
        );

        assert.equal(response.statusCode, 403);
        assert.equal(ctx.state.calls.length, 0);
    });
});

// 11
test('Revoked session cannot read transactions', async () => {
    await withApp(async (ctx) => {
        ctx.state.sessionActive = false;

        const response = await get(
            ctx,
            `${BASE}/${TRANSACTION_ID}`
        );

        assert.equal(response.statusCode, 401);
        assert.equal(ctx.state.calls.length, 0);
    });
});

// 12
test('Inactive user cannot read transactions', async () => {
    await withApp(async (ctx) => {
        ctx.state.userActive = false;

        const response = await get(
            ctx,
            BASE
        );

        assert.equal(response.statusCode, 401);
        assert.equal(ctx.state.calls.length, 0);
    });
});

// 13
test('Invalid transaction IDs return HTTP 400', async () => {
    await withApp(async (ctx) => {
        for (const path of [
            `${BASE}/INVALID`,
            `${BASE}/INVALID/ledger`
        ]) {
            const response = await get(
                ctx,
                path
            );

            assert.equal(response.statusCode, 400);
            assert.equal(
                response.json().error.code,
                'VALIDATION_ERROR'
            );
        }

        assert.equal(ctx.state.calls.length, 0);
    });
});

// 14
test('Missing transaction detail and ledger return 404', async () => {
    await withApp(async (ctx) => {
        for (const path of [
            `${BASE}/${UNKNOWN_ID}`,
            `${BASE}/${UNKNOWN_ID}/ledger`
        ]) {
            const response = await get(
                ctx,
                path
            );

            assert.equal(response.statusCode, 404);

            assert.equal(
                response.json().error.code,
                'NOT_FOUND'
            );
        }
    });
});

// 15
test('Unsupported and malformed filters return HTTP 400', async () => {
    await withApp(async (ctx) => {
        const paths = [
            `${BASE}?actorId=forged`,
            `${BASE}?limit=0`,
            `${BASE}?limit=101`,
            `${BASE}?limit=01`,
            `${BASE}?skip=-1`,
            `${BASE}?skip=100001`,
            `${BASE}?type=UNKNOWN`,
            `${BASE}?status=UNKNOWN`
        ];

        for (const path of paths) {
            const response = await get(
                ctx,
                path
            );

            assert.equal(
                response.statusCode,
                400,
                path
            );
        }

        assert.equal(ctx.state.calls.length, 0);
    });
});

// 16
test('Query pagination and timestamp offsets are normalized', async () => {
    await withApp(async (ctx) => {
        const from =
            '2026-11-08T10:00:00.000+07:00';

        const to =
            '2026-11-08T11:00:00.000+07:00';

        const path =
            `${BASE}?limit=10&skip=20` +
            `&postedFrom=${encodeURIComponent(from)}` +
            `&postedTo=${encodeURIComponent(to)}`;

        const response = await get(
            ctx,
            path
        );

        assert.equal(response.statusCode, 200);

        const call = ctx.state.calls[0];

        assert.equal(call.method, 'list');
        assert.equal(call.filters.limit, 10);
        assert.equal(call.filters.skip, 20);

        assert.equal(
            call.filters.postedFrom.toISOString(),
            '2026-11-08T03:00:00.000Z'
        );

        assert.equal(
            call.filters.postedTo.toISOString(),
            '2026-11-08T04:00:00.000Z'
        );
    });
});

// 17
test('Invalid calendar and reversed timestamp ranges return 400', async () => {
    await withApp(async (ctx) => {
        const invalid = [
            '2026-02-30T10:00:00Z',
            '2026-11-08T25:00:00Z',
            '2026-11-08T10:00:00',
            '2026-11-08T10:00:00+15:00'
        ];

        for (const value of invalid) {
            const response = await get(
                ctx,
                `${BASE}?postedFrom=${encodeURIComponent(value)}`
            );

            assert.equal(
                response.statusCode,
                400,
                value
            );
        }

        const reversed = await get(
            ctx,
            `${BASE}?postedFrom=2026-11-09T00%3A00%3A00Z` +
            '&postedTo=2026-11-08T00%3A00%3A00Z'
        );

        assert.equal(reversed.statusCode, 400);
        assert.equal(ctx.state.calls.length, 0);
    });
});

// 18
test('GET does not require Origin header', async () => {
    await withApp(async (ctx) => {
        const response = await get(
            ctx,
            BASE,
            {
                origin: null
            }
        );

        assert.equal(response.statusCode, 200);
    });
});

// 19
test('Unexpected repository errors return sanitized HTTP 500', async () => {
    await withApp(async (ctx) => {
        ctx.state.readError = new Error(
            'PRIVATE_MONGODB_CONNECTION_DETAIL'
        );

        const response = await get(
            ctx,
            BASE
        );

        assert.equal(response.statusCode, 500);

        assert.equal(
            response.json().error.code,
            'INTERNAL_SERVER_ERROR'
        );

        assert.ok(
            !response.body.includes(
                'PRIVATE_MONGODB_CONNECTION_DETAIL'
            )
        );

        assert.equal(
            response.headers['cache-control'],
            'no-store'
        );
    });
});

// 20
test('Read responses never expose internal financial metadata', async () => {
    await withApp(async (ctx) => {
        const list = await get(
            ctx,
            BASE
        );

        const detail = await get(
            ctx,
            `${BASE}/${TRANSACTION_ID}`
        );

        const ledger = await get(
            ctx,
            `${BASE}/${TRANSACTION_ID}/ledger`
        );

        for (const response of [
            list,
            detail,
            ledger
        ]) {
            assert.equal(response.statusCode, 200);

            for (const secret of [
                'PRIVATE_KEY',
                'PRIVATE_HASH',
                'PRIVATE_LEDGER',
                'idempotencyKey',
                'requestHash',
                'createdBy',
                'postedBy',
                'internalSecret'
            ]) {
                assert.equal(
                    response.body.includes(secret),
                    false,
                    `Leaked internal field: ${secret}`
                );
            }
        }
    });
});

// 21
test('Without read repository, read endpoints are not exposed', async () => {
    await withApp(
        async (ctx) => {
            const response = await get(
                ctx,
                BASE
            );

            assert.equal(response.statusCode, 404);
        },
        {
            includeReads: false
        }
    );
});

// 22
test('Read routes cannot be configured without authentication', () => {
    assert.throws(
        () => createApp({
            financialReads: {
                list() {},
                findById() {},
                listLedgersByTransaction() {}
            }
        }),
        /require authentication/
    );
});

for(const role of ['ADMIN','FINANCE','VIEWER'])test(`Revision transaction read-only DTO and existing ${role} history permission`,async()=>{
    const {cashInRevisionFixture}=await import('../test-support/cash-in-revision-fixtures.js');
    const {validateCashInRevisionGraph}=await import('../src/modules/transactions/cash-in-revision-read.js');
    const f=cashInRevisionFixture(),metadata=validateCashInRevisionGraph(f.records,f.policies,f.physical,f.allocations);
    await withApp(async ctx=>{
        ctx.state.role=role;
        ctx.transactions.findById=async id=>{const row=f.records.find(row=>row._id.equals(id));return row?{...row,...metadata.get(String(row._id)),requestHash:'PRIVATE',idempotencyKey:'PRIVATE'}:null;};
        const response=await get(ctx,BASE+'/'+f.reversal._id);
        assert.equal(response.statusCode,200);assert.equal(response.headers['cache-control'],'no-store');
        const row=response.json().transaction;
        assert.equal(row.type,'CASH_IN_REVERSAL');assert.equal(row.status,'POSTED');
        assert.equal(row.reversesTransactionId,String(f.original._id));assert.equal(row.replacementTransactionId,String(f.replacement._id));
        assert.equal(row.reason,'Amount corrected');assert.equal(row.postedBy,String(f.reversal.postedBy));
        assert.equal(row.historicalPolicy.name,'Original historical policy');assert.ok(!response.body.includes('PRIVATE'));
        const source=(await get(ctx,BASE+'/'+f.original._id)).json().transaction;
        assert.equal(source.resolutionState,'CORRECTED');assert.equal(source.status,'POSTED');
        const anonymous=await get(ctx,BASE+'/'+f.reversal._id,{cookie:false});assert.equal(anonymous.statusCode,401);
    });
});


for (const scenario of ['ADMIN ready', 'ADMIN disabled', 'ADMIN unready', 'ADMIN failed', 'FINANCE ready', 'VIEWER ready']) {
    test('Detail capability fails closed: ' + scenario, async () => {
        let checks = 0;
        const writer = {enabled: !scenario.includes('disabled'), ready: !scenario.includes('unready'),
            authorize: async () => { checks++; if (scenario.includes('failed')) throw Error('PRIVATE index configuration'); },
            preview: async () => { throw Error('must not preview'); }, execute: async () => { throw Error('must not post'); }};
        await withApp(async ctx => {
            ctx.state.role = scenario.split(' ')[0];
            const first = await get(ctx, `${BASE}/${TRANSACTION_ID}`);
            const second = await get(ctx, `${BASE}/${TRANSACTION_ID}`);
            assert.equal(first.statusCode, 200);
            assert.equal(first.json().capabilities.cashInRevision.available, scenario === 'ADMIN ready');
            assert.deepEqual(first.json().transaction, second.json().transaction);
            assert.equal(first.json().transaction.id, String(TRANSACTION_ID));
            assert.equal(first.headers['cache-control'], 'no-store');
            assert.ok(!first.body.includes('PRIVATE'));
            assert.equal(checks, ['ADMIN ready', 'ADMIN failed'].includes(scenario) ? 1 : 0);
            assert.ok(ctx.state.calls.every(call => !String(call).includes('insert')));
        }, {cashInRevisions: writer});
    });
}

test('Capability coalesces concurrent probes, expires its cache and fails closed after readiness loss', async () => {
    const {cashInRevisionCapability} = await import('../src/modules/transactions/financial-transaction-read-routes.js');
    let now=0, calls=0, failure=false;
    const writer={enabled:true,ready:true,authorize:async()=>{calls++;if(failure)throw Error('private');}};
    const probe=cashInRevisionCapability(writer,()=>now), user={role:'ADMIN',status:'ACTIVE'};
    assert.deepEqual(await Promise.all([probe(user),probe(user),probe(user)]),[true,true,true]);assert.equal(calls,1);
    now=4999;assert.equal(await probe(user),true);assert.equal(calls,1);
    now=5001;failure=true;assert.equal(await probe(user),false);assert.equal(calls,2);
    writer.ready=false;assert.equal(await probe(user),false);assert.equal(calls,2);
    now=10002;writer.ready=true;failure=false;assert.equal(await probe(user),true);assert.equal(calls,3);
    assert.equal(await probe({role:'VIEWER',status:'ACTIVE'}),false);assert.equal(calls,3);
});
