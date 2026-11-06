
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    ACCOUNT_STATUS
} from '@zhr-finance/contracts';

import {
    CashInPostingService
} from '../src/modules/transactions/cash-in-posting-service.js';

import {
    CashOutPostingService,
    CashOutIdempotencyConflictError,
    createCashOutTransactionNo
} from '../src/modules/transactions/cash-out-posting-service.js';

const PREFIX = 'zhr_finance_v2_cash_out_test_';

const ACTOR = new ObjectId();
const SECOND_ACTOR = new ObjectId();

const TX_OPTIONS = {
    readPreference: 'primary',
    readConcern: { level: 'snapshot' },
    writeConcern: { w: 'majority' }
};

let client;

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string'
    ) {
        throw new Error(
            'Cash Out integration requires local MongoDB port 27018'
        );
    }

    const parsed = new URL(uri);

    if (
        parsed.protocol !== 'mongodb:' ||
        !['127.0.0.1', 'localhost'].includes(
            parsed.hostname
        ) ||
        parsed.port !== '27018'
    ) {
        throw new Error(
            'Refusing to run against a non-test MongoDB server'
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

/**
 * Creates a fresh database for each integration test.
 *
 * Initial balances are established by a real Cash In,
 * allowing Cash Out tests to validate subsequent
 * financial movements against actual ledger history.
 */
async function withFixture(
    run,
    {
        seedAmount = 1000,
        operationalBps = 6000
    } = {}
) {
    const databaseName =
        PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 20);

    const db = client.db(databaseName);

    try {
        const cashIn = new CashInPostingService({
            client,
            databaseName
        });

        const cashOut = new CashOutPostingService({
            client,
            databaseName
        });

        await cashIn.ensureIndexes();
        await cashOut.ensureIndexes();

        const accountId = new ObjectId();
        const now = new Date();

        await db.collection('physical_accounts').insertOne({
            _id: accountId,
            code: 'CASH-OUT-TEST',
            name: 'Cash Out Integration Account',
            type: 'CASH',
            description: null,
            status: ACCOUNT_STATUS.ACTIVE,
            createdAt: now,
            updatedAt: now
        });

        const hierarchy = cashIn.policies.hierarchy;

        const root = await hierarchy.create({
            input: {
                name: 'Penerimaan',
                nodeKind: 'GROUP'
            },
            actorId: ACTOR
        });

        const operational = await hierarchy.create({
            input: {
                name: 'Operasional',
                nodeKind: 'LEAF',
                parentId: root._id
            },
            actorId: ACTOR
        });

        const reserve = await hierarchy.create({
            input: {
                name: 'Cadangan',
                nodeKind: 'LEAF',
                parentId: root._id
            },
            actorId: ACTOR
        });

        const policy = await cashIn.policies.createVersion({
            input: {
                name: 'Initial Test Allocation Policy',
                shares: [
                    {
                        allocationId: root._id,
                        basisPoints: 10000
                    },
                    {
                        allocationId: operational._id,
                        basisPoints: operationalBps
                    },
                    {
                        allocationId: reserve._id,
                        basisPoints: 10000 - operationalBps
                    }
                ]
            },
            actorId: ACTOR
        });

        await cashIn.policies.activateVersion({
            version: policy.version,
            actorId: ACTOR
        });

        const seedInput = {
            accountId,
            amount: seedAmount,
            origin: 'MANUAL',
            transactionAt:
                new Date('2026-11-06T03:00:00.000Z'),
            idempotencyKey: randomUUID(),
            description: 'Initial Cash In Test Balance'
        };

        const seedRecord = await cashIn.postCashIn({
            input: seedInput,
            actorId: ACTOR
        });

        const fixture = {
            db,
            databaseName,
            accountId,
            root,
            operational,
            reserve,
            policy,
            hierarchy,
            cashIn,
            cashOut,
            seedInput,
            seedRecord
        };

        await run(fixture);
    } finally {
        if (databaseName.startsWith(PREFIX)) {
            await db.dropDatabase();
        }
    }
}

function cashOutCommand(fixture, overrides = {}) {
    return {
        accountId: fixture.accountId,
        allocationId: fixture.operational._id,
        amount: 100,
        transactionAt:
            new Date('2026-11-07T03:00:00.000Z'),
        idempotencyKey: randomUUID(),
        description: 'Biaya operasional toko',
        ...overrides
    };
}

function post(fixture, input, actorId = ACTOR) {
    return fixture.cashOut.postCashOut({
        input,
        actorId
    });
}

async function snapshot(fixture) {
    const db = fixture.db;

    const [
        transactions,
        physicalBalances,
        physicalLedger,
        allocationBalances,
        allocationLedger
    ] = await Promise.all([
        db.collection('financial_transactions')
            .find({})
            .sort({ _id: 1 })
            .toArray(),

        db.collection('physical_account_balances')
            .find({})
            .sort({ _id: 1 })
            .toArray(),

        db.collection('physical_account_ledgers')
            .find({})
            .sort({ _id: 1 })
            .toArray(),

        db.collection('allocation_balances')
            .find({})
            .sort({ _id: 1 })
            .toArray(),

        db.collection('allocation_ledgers')
            .find({})
            .sort({ _id: 1 })
            .toArray()
    ]);

    return {
        transactions,
        physicalBalances,
        physicalLedger,
        allocationBalances,
        allocationLedger
    };
}

function physicalBalance(state, accountId) {
    return state.physicalBalances.find(
        (item) => item.accountId.equals(accountId)
    )?.balance ?? 0;
}

function allocationBalance(state, allocationId) {
    return state.allocationBalances.find(
        (item) => item.allocationId.equals(allocationId)
    )?.balance ?? 0;
}

function allocationEntries(state, allocationId) {
    return state.allocationLedger.filter(
        (item) => item.allocationId.equals(allocationId)
    );
}

async function assertUnchanged(fixture, before) {
    const afterState = await snapshot(fixture);

    assert.deepStrictEqual(afterState, before);
}

async function reconcileAllocation(fixture, allocationId) {
    const session = client.startSession();

    try {
        return await session.withTransaction(
            () => fixture.cashOut.allocationLedger
                .reconcileAllocation({
                    allocationId,
                    session
                }),
            TX_OPTIONS
        );
    } finally {
        await session.endSession();
    }
}

function unknownCommitError() {
    const error = new Error(
        'Simulated unknown transaction commit result'
    );

    error.hasErrorLabel = (label) =>
        label === 'UnknownTransactionCommitResult';

    return error;
}

function interceptTransaction({ commit }) {
    return {
        startSession() {
            const session = client.startSession();

            const original =
                session.withTransaction.bind(session);

            session.withTransaction = async (
                callback,
                options
            ) => {
                if (commit) {
                    await original(callback, options);
                }

                throw unknownCommitError();
            };

            return session;
        }
    };
}

// ============================================================
// 01 - TRANSACTION NUMBER
// ============================================================

test('Cash Out transaction number uses WIB calendar date', () => {
    const uuid =
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    const beforeMidnight = createCashOutTransactionNo({
        at: new Date('2026-11-06T16:59:59.000Z'),
        uuid
    });

    const afterMidnight = createCashOutTransactionNo({
        at: new Date('2026-11-06T17:00:00.000Z'),
        uuid
    });

    assert.equal(
        beforeMidnight,
        'CO-20261106-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA'
    );

    assert.equal(
        afterMidnight,
        'CO-20261107-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA'
    );
});

// ============================================================
// 02 - SUCCESSFUL ATOMIC POSTING
// ============================================================

test('Cash Out atomically debits physical and allocation balances', async () => {
    await withFixture(async (f) => {
        const command = cashOutCommand(f);

        const record = await post(f, command);
        const state = await snapshot(f);

        assert.equal(record.type, 'CASH_OUT');
        assert.equal(record.status, 'POSTED');
        assert.equal(record.amount, 100);

        assert.ok(record.accountId.equals(f.accountId));
        assert.ok(
            record.allocationId.equals(f.operational._id)
        );

        assert.match(
            record.transactionNo,
            /^CO-[0-9]{8}-[0-9A-F]{32}$/
        );

        assert.equal(state.transactions.length, 2);
        assert.equal(state.physicalLedger.length, 2);
        assert.equal(state.allocationLedger.length, 3);

        assert.equal(
            physicalBalance(state, f.accountId),
            900
        );

        assert.equal(
            allocationBalance(state, f.operational._id),
            500
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            400
        );

        const physicalEntry = state.physicalLedger.find(
            (entry) => entry.transactionId.equals(record._id)
        );

        const allocationEntry = state.allocationLedger.find(
            (entry) => entry.transactionId.equals(record._id)
        );

        assert.equal(physicalEntry.direction, 'OUT');
        assert.equal(physicalEntry.amount, 100);
        assert.equal(physicalEntry.balanceBefore, 1000);
        assert.equal(physicalEntry.balanceAfter, 900);

        assert.equal(allocationEntry.direction, 'OUT');
        assert.equal(allocationEntry.amount, 100);
        assert.equal(allocationEntry.balanceBefore, 600);
        assert.equal(allocationEntry.balanceAfter, 500);

        assert.equal(
            (await reconcileAllocation(
                f,
                f.operational._id
            )).balance,
            500
        );
    });
});

// ============================================================
// 03 - SEQUENTIAL DEBITS
// ============================================================

test('Repeated Cash Out advances both balance sequences', async () => {
    await withFixture(async (f) => {
        for (let index = 0; index < 3; index++) {
            await post(f, cashOutCommand(f));
        }

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 4);
        assert.equal(state.physicalLedger.length, 4);
        assert.equal(state.allocationLedger.length, 5);

        assert.equal(
            physicalBalance(state, f.accountId),
            700
        );

        assert.equal(
            allocationBalance(state, f.operational._id),
            300
        );

        const physicalGuard =
            state.physicalBalances[0];

        assert.equal(physicalGuard.version, 4);

        const operationalGuard =
            state.allocationBalances.find((item) =>
                item.allocationId.equals(f.operational._id)
            );

        assert.equal(operationalGuard.sequence, 4);

        const reconciled = await reconcileAllocation(
            f,
            f.operational._id
        );

        assert.equal(reconciled.balance, 300);
        assert.equal(reconciled.sequence, 4);
    });
});

// ============================================================
// 04 - EXACT ZERO BALANCE
// ============================================================

test('Cash Out may debit physical and allocation balances to zero', async () => {
    await withFixture(
        async (f) => {
            await post(
                f,
                cashOutCommand(f, {
                    amount: 1000
                })
            );

            const state = await snapshot(f);

            assert.equal(
                physicalBalance(state, f.accountId),
                0
            );

            assert.equal(
                allocationBalance(
                    state,
                    f.operational._id
                ),
                0
            );

            assert.equal(
                (await reconcileAllocation(
                    f,
                    f.operational._id
                )).balance,
                0
            );
        },
        { operationalBps: 10000 }
    );
});

// ============================================================
// 05 - INSUFFICIENT ALLOCATION
// ============================================================

test('Insufficient allocation balance rolls back physical debit', async () => {
    await withFixture(async (f) => {
        const before = await snapshot(f);

        // Physical = 1000, operational LEAF = 600.
        await assert.rejects(
            () => post(
                f,
                cashOutCommand(f, {
                    amount: 601
                })
            )
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 06 - INSUFFICIENT PHYSICAL ACCOUNT
// ============================================================

test('Insufficient physical balance prevents Cash Out', async () => {
    await withFixture(async (f) => {
        // Simulate a physical balance guard containing
        // fewer funds than the requested debit.
        //
        // This test intentionally changes only the
        // physical balance guard to isolate its defense.
        await f.db.collection('physical_account_balances')
            .updateOne(
                { accountId: f.accountId },
                { $set: { balance: 50 } }
            );

        const before = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                cashOutCommand(f, {
                    amount: 100
                })
            )
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 07 - GROUP IS NOT A POSTING TARGET
// ============================================================

test('GROUP allocation cannot be debited', async () => {
    await withFixture(async (f) => {
        const before = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                cashOutCommand(f, {
                    allocationId: f.root._id
                })
            )
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 08 - INACTIVE LEAF
// ============================================================

test('INACTIVE allocation LEAF cannot be debited', async () => {
    await withFixture(async (f) => {
        await f.db.collection('allocations').updateOne(
            { _id: f.operational._id },
            { $set: { status: 'INACTIVE' } }
        );

        const before = await snapshot(f);

        await assert.rejects(
            () => post(f, cashOutCommand(f))
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 09 - ARCHIVED LEAF
// ============================================================

test('ARCHIVED allocation LEAF cannot be debited', async () => {
    await withFixture(async (f) => {
        await f.db.collection('allocations').updateOne(
            { _id: f.operational._id },
            { $set: { status: 'ARCHIVED' } }
        );

        const before = await snapshot(f);

        await assert.rejects(
            () => post(f, cashOutCommand(f))
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 10 - MISSING ALLOCATION
// ============================================================

test('Unknown allocation LEAF rejects Cash Out', async () => {
    await withFixture(async (f) => {
        const before = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                cashOutCommand(f, {
                    allocationId: new ObjectId()
                })
            )
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 11 - MISSING PHYSICAL ACCOUNT
// ============================================================

test('Missing physical account rejects Cash Out', async () => {
    await withFixture(async (f) => {
        const before = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                cashOutCommand(f, {
                    accountId: new ObjectId()
                })
            )
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 12 - INACTIVE PHYSICAL ACCOUNT
// ============================================================

test('INACTIVE physical account rejects Cash Out', async () => {
    await withFixture(async (f) => {
        await f.db.collection('physical_accounts').updateOne(
            { _id: f.accountId },
            { $set: { status: 'INACTIVE' } }
        );

        const before = await snapshot(f);

        await assert.rejects(
            () => post(f, cashOutCommand(f))
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 13 - NO ACTIVE POLICY REQUIRED
// ============================================================

test('Cash Out debits selected LEAF without selecting an active policy', async () => {
    await withFixture(async (f) => {
        // This deliberately removes the active policy pointer.
        // Cash Out must still work against an ACTIVE LEAF
        // with sufficient funds.
        await f.db.collection('allocation_policy_state')
            .updateOne(
                { _id: 'GLOBAL' },
                {
                    $set: {
                        activePolicyId: null,
                        activeVersion: null
                    }
                }
            );

        const record = await post(
            f,
            cashOutCommand(f)
        );

        const state = await snapshot(f);

        assert.equal(record.type, 'CASH_OUT');
        assert.equal(
            physicalBalance(state, f.accountId),
            900
        );
        assert.equal(
            allocationBalance(state, f.operational._id),
            500
        );
    });
});

// ============================================================
// 14 - IDEMPOTENT REPLAY
// ============================================================

test('Idempotent replay never posts Cash Out twice', async () => {
    await withFixture(async (f) => {
        const command = cashOutCommand(f);

        const first = await post(f, command);
        const replay = await post(f, command);

        assert.ok(first._id.equals(replay._id));

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 2);
        assert.equal(state.physicalLedger.length, 2);
        assert.equal(state.allocationLedger.length, 3);

        assert.equal(
            physicalBalance(state, f.accountId),
            900
        );
    });
});

// ============================================================
// 15 - IDEMPOTENCY PAYLOAD CONFLICT
// ============================================================

test('Same idempotency key with changed amount is rejected', async () => {
    await withFixture(async (f) => {
        const command = cashOutCommand(f);

        await post(f, command);

        const before = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                {
                    ...command,
                    amount: 101
                }
            ),
            CashOutIdempotencyConflictError
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 16 - CROSS-TYPE IDEMPOTENCY CONFLICT
// ============================================================

test('Cash In idempotency key cannot be reused for Cash Out', async () => {
    await withFixture(async (f) => {
        const before = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                cashOutCommand(f, {
                    idempotencyKey:
                        f.seedInput.idempotencyKey
                })
            ),
            CashOutIdempotencyConflictError
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 17 - ACTOR-SCOPED IDEMPOTENCY
// ============================================================

test('Different actors may use the same Cash Out idempotency key', async () => {
    await withFixture(async (f) => {
        const command = cashOutCommand(f);

        const first = await post(
            f,
            command,
            ACTOR
        );

        const second = await post(
            f,
            command,
            SECOND_ACTOR
        );

        assert.ok(!first._id.equals(second._id));

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 3);
        assert.equal(state.physicalLedger.length, 3);
        assert.equal(state.allocationLedger.length, 4);

        assert.equal(
            physicalBalance(state, f.accountId),
            800
        );

        assert.equal(
            allocationBalance(state, f.operational._id),
            400
        );
    });
});

// ============================================================
// 18 - CONCURRENT IDENTICAL REQUESTS
// ============================================================

test('Eight identical concurrent Cash Out requests post once', async () => {
    await withFixture(async (f) => {
        const command = cashOutCommand(f);

        const results = await Promise.all(
            Array.from(
                { length: 8 },
                () => post(f, command)
            )
        );

        const firstId = results[0]._id.toHexString();

        assert.ok(
            results.every(
                (record) =>
                    record._id.toHexString() === firstId
            )
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 2);
        assert.equal(state.physicalLedger.length, 2);
        assert.equal(state.allocationLedger.length, 3);

        assert.equal(
            physicalBalance(state, f.accountId),
            900
        );

        assert.equal(
            allocationBalance(state, f.operational._id),
            500
        );
    });
});

// ============================================================
// 19 - CONCURRENT DISTINCT DEBITS
// ============================================================

test('Concurrent distinct Cash Out debits preserve sequences', async () => {
    await withFixture(async (f) => {
        const commands = Array.from(
            { length: 6 },
            () => cashOutCommand(f, {
                amount: 50
            })
        );

        await Promise.all(
            commands.map((command) => post(f, command))
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 7);
        assert.equal(state.physicalLedger.length, 7);
        assert.equal(state.allocationLedger.length, 8);

        assert.equal(
            physicalBalance(state, f.accountId),
            700
        );

        assert.equal(
            allocationBalance(state, f.operational._id),
            300
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.operational._id
            )).sequence,
            7
        );
    });
});

// ============================================================
// 20 - CONCURRENT OVERSPENDING
// ============================================================

test('Concurrent Cash Out cannot overspend allocation LEAF', async () => {
    await withFixture(async (f) => {
        // Operational LEAF starts with 600 Rupiah.
        // Eight debits of 150 cannot all succeed.
        const commands = Array.from(
            { length: 8 },
            () => cashOutCommand(f, {
                amount: 150
            })
        );

        const results = await Promise.allSettled(
            commands.map((command) => post(f, command))
        );

        const succeeded = results.filter(
            (item) => item.status === 'fulfilled'
        );

        const failed = results.filter(
            (item) => item.status === 'rejected'
        );

        assert.equal(succeeded.length, 4);
        assert.equal(failed.length, 4);

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 5);
        assert.equal(state.physicalLedger.length, 5);
        assert.equal(state.allocationLedger.length, 6);

        assert.equal(
            physicalBalance(state, f.accountId),
            400
        );

        assert.equal(
            allocationBalance(state, f.operational._id),
            0
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            400
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.operational._id
            )).balance,
            0
        );
    });
});

// ============================================================
// 21 - PHYSICAL LEDGER FAILURE ROLLBACK
// ============================================================

test('Physical ledger failure rolls back Cash Out', async () => {
    await withFixture(async (f) => {
        const before = await snapshot(f);

        f.cashOut.ledger.append = async () => {
            throw new Error(
                'Injected Physical Ledger Failure'
            );
        };

        await assert.rejects(
            () => post(f, cashOutCommand(f)),
            /Injected Physical Ledger Failure/
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 22 - ALLOCATION LEDGER FAILURE ROLLBACK
// ============================================================

test('Allocation ledger failure rolls back both debits', async () => {
    await withFixture(async (f) => {
        const before = await snapshot(f);

        f.cashOut.allocationLedger.append = async () => {
            throw new Error(
                'Injected Allocation Ledger Failure'
            );
        };

        await assert.rejects(
            () => post(f, cashOutCommand(f)),
            /Injected Allocation Ledger Failure/
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 23 - AMBIGUOUS COMMIT WITH DURABLE RECORD
// ============================================================

test('Unknown commit with durable Cash Out resolves idempotently', async () => {
    await withFixture(async (f) => {
        f.cashOut.client = interceptTransaction({
            commit: true
        });

        const record = await post(
            f,
            cashOutCommand(f)
        );

        const state = await snapshot(f);

        assert.equal(record.type, 'CASH_OUT');
        assert.equal(state.transactions.length, 2);
        assert.equal(state.physicalLedger.length, 2);
        assert.equal(state.allocationLedger.length, 3);

        assert.equal(
            physicalBalance(state, f.accountId),
            900
        );
    });
});

// ============================================================
// 24 - AMBIGUOUS COMMIT WITHOUT DURABLE RECORD
// ============================================================

test('Unknown commit without durable Cash Out fails closed', async () => {
    await withFixture(async (f) => {
        const before = await snapshot(f);

        f.cashOut.client = interceptTransaction({
            commit: false
        });

        await assert.rejects(
            () => post(f, cashOutCommand(f)),
            /Simulated unknown transaction commit result/
        );

        await assertUnchanged(f, before);
    });
});

// ============================================================
// 25 - CASH IN AND CASH OUT CONCURRENT POSTING
// ============================================================

test('Concurrent Cash In and Cash Out reconcile physical and allocation totals', async () => {
    await withFixture(async (f) => {
        const incoming = {
            accountId: f.accountId,
            amount: 500,
            origin: 'AUTO',
            transactionAt:
                new Date('2026-11-07T04:00:00.000Z'),
            idempotencyKey: randomUUID(),
            description: 'Concurrent Cash In'
        };

        const outgoing = cashOutCommand(f, {
            amount: 200
        });

        await Promise.all([
            f.cashIn.postCashIn({
                input: incoming,
                actorId: ACTOR
            }),
            post(f, outgoing)
        ]);

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 3);
        assert.equal(state.physicalLedger.length, 3);
        assert.equal(state.allocationLedger.length, 5);

        assert.equal(
            physicalBalance(state, f.accountId),
            1300
        );

        assert.equal(
            allocationBalance(state, f.operational._id),
            700
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            600
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.operational._id
            )).balance,
            700
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.reserve._id
            )).balance,
            600
        );
    });
});
