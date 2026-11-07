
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
    CashOutPostingService
} from '../src/modules/transactions/cash-out-posting-service.js';

import {
    AllocationReallocationPostingService,
    AllocationReallocationIdempotencyConflictError,
    createAllocationReallocationTransactionNo
} from '../src/modules/transactions/allocation-reallocation-posting-service.js';

const PREFIX =
    'zhr_finance_v2_reallocation_test_';

const ACTOR = new ObjectId();
const SECOND_ACTOR = new ObjectId();

const TX_OPTIONS = {
    readPreference: 'primary',
    readConcern: { level: 'snapshot' },
    writeConcern: { w: 'majority' }
};

let client;

// ============================================================
// TEST DATABASE SAFETY
// ============================================================

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string'
    ) {
        throw new Error(
            'Reallocation integration requires local MongoDB port 27018'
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

// ============================================================
// FIXTURE
// ============================================================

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

        await db.collection('physical_accounts').insertOne({
            _id: accountId,
            code: 'REALLOCATION-TEST',
            name: 'Reallocation Test Account',
            type: 'CASH',
            description: null,
            status: ACCOUNT_STATUS.ACTIVE,
            createdAt: now,
            updatedAt: now
        });

        const hierarchy =
            cashIn.policies.hierarchy;

        const root = await hierarchy.create({
            input: {
                name: 'Dana Usaha',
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

        const policy =
            await cashIn.policies.createVersion({
                input: {
                    name: 'Reallocation Seed Policy',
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
                            basisPoints:
                                10000 - operationalBps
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
            description: 'Initial Allocation Funding'
        };

        const seedRecord = await cashIn.postCashIn({
            input: seedInput,
            actorId: ACTOR
        });

        const fixture = {
            db,
            databaseName,
            accountId,
            hierarchy,
            root,
            operational,
            reserve,
            policy,
            cashIn,
            cashOut,
            reallocation,
            seedInput,
            seedRecord
        };

        await run(fixture);
    } finally {
        // Never drop the main application database.
        if (databaseName.startsWith(PREFIX)) {
            await db.dropDatabase();
        }
    }
}

// ============================================================
// COMMAND HELPERS
// ============================================================

function reallocationCommand(fixture, overrides = {}) {
    return {
        sourceAllocationId:
            fixture.operational._id,
        destinationAllocationId:
            fixture.reserve._id,
        amount: 100,
        transactionAt:
            new Date('2026-11-07T03:00:00.000Z'),
        idempotencyKey: randomUUID(),
        description: 'Penyesuaian dana antar alokasi',
        ...overrides
    };
}

function post(fixture, input, actorId = ACTOR) {
    return fixture.reallocation
        .postAllocationReallocation({
            input,
            actorId
        });
}

// ============================================================
// DATABASE SNAPSHOTS
// ============================================================

async function snapshot(fixture) {
    const collections = {
        transactions: 'financial_transactions',
        physicalBalances: 'physical_account_balances',
        physicalLedger: 'physical_account_ledgers',
        allocationBalances: 'allocation_balances',
        allocationLedger: 'allocation_ledgers',
        policyVersions: 'allocation_policy_versions',
        policyState: 'allocation_policy_state',
        policyAudits: 'allocation_policy_audits'
    };

    const result = {};

    for (const [key, collection] of Object.entries(
        collections
    )) {
        result[key] = await fixture.db
            .collection(collection)
            .find({})
            .sort({ _id: 1 })
            .toArray();
    }

    return result;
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
        (entry) => entry.allocationId.equals(allocationId)
    );
}

function entriesByTransaction(state, transactionId) {
    return state.allocationLedger.filter(
        (entry) => entry.transactionId.equals(transactionId)
    );
}

function assertPhysicalAndPolicyUnchanged(beforeState, afterState) {
    assert.deepStrictEqual(
        afterState.physicalBalances,
        beforeState.physicalBalances
    );

    assert.deepStrictEqual(
        afterState.physicalLedger,
        beforeState.physicalLedger
    );

    assert.deepStrictEqual(
        afterState.policyVersions,
        beforeState.policyVersions
    );

    assert.deepStrictEqual(
        afterState.policyState,
        beforeState.policyState
    );

    assert.deepStrictEqual(
        afterState.policyAudits,
        beforeState.policyAudits
    );
}

async function assertUnchanged(fixture, beforeState) {
    const afterState = await snapshot(fixture);

    assert.deepStrictEqual(
        afterState,
        beforeState
    );
}

async function reconcileAllocation(
    fixture,
    allocationId
) {
    const session = client.startSession();

    try {
        return await session.withTransaction(
            () => fixture.reallocation.allocationLedger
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

// ============================================================
// AMBIGUOUS COMMIT SIMULATION
// ============================================================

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

test('Reallocation transaction number uses WIB calendar date', () => {
    const uuid =
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    const beforeMidnight =
        createAllocationReallocationTransactionNo({
            at: new Date('2026-11-06T16:59:59.000Z'),
            uuid
        });

    const afterMidnight =
        createAllocationReallocationTransactionNo({
            at: new Date('2026-11-06T17:00:00.000Z'),
            uuid
        });

    assert.equal(
        beforeMidnight,
        'AR-20261106-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA'
    );

    assert.equal(
        afterMidnight,
        'AR-20261107-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA'
    );
});

// ============================================================
// 02 - SUCCESSFUL ATOMIC REALLOCATION
// ============================================================

test('Reallocation atomically moves funds between two LEAFs', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        const record = await post(
            f,
            reallocationCommand(f, {
                amount: 150
            })
        );

        const state = await snapshot(f);

        assert.equal(
            record.type,
            'ALLOCATION_REALLOCATION'
        );

        assert.equal(record.status, 'POSTED');
        assert.equal(record.amount, 150);

        assert.match(
            record.transactionNo,
            /^AR-[0-9]{8}-[0-9A-F]{32}$/
        );

        assert.equal(state.transactions.length, 2);
        assert.equal(state.allocationLedger.length, 4);

        assert.equal(
            allocationBalance(
                state,
                f.operational._id
            ),
            450
        );

        assert.equal(
            allocationBalance(
                state,
                f.reserve._id
            ),
            550
        );

        const entries = entriesByTransaction(
            state,
            record._id
        ).sort((a, b) => a.entryNo - b.entryNo);

        assert.equal(entries.length, 2);

        assert.equal(entries[0].entryNo, 1);
        assert.equal(entries[0].direction, 'OUT');
        assert.equal(entries[0].amount, 150);
        assert.equal(entries[0].balanceBefore, 600);
        assert.equal(entries[0].balanceAfter, 450);

        assert.equal(entries[1].entryNo, 2);
        assert.equal(entries[1].direction, 'IN');
        assert.equal(entries[1].amount, 150);
        assert.equal(entries[1].balanceBefore, 400);
        assert.equal(entries[1].balanceAfter, 550);

        assertPhysicalAndPolicyUnchanged(
            beforeState,
            state
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.operational._id
            )).balance,
            450
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.reserve._id
            )).balance,
            550
        );
    });
});

// ============================================================
// 03 - SEQUENTIAL REALLOCATION
// ============================================================

test('Repeated reallocations advance both LEAF sequences', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        for (let index = 0; index < 3; index++) {
            await post(
                f,
                reallocationCommand(f)
            );
        }

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 4);
        assert.equal(state.allocationLedger.length, 8);

        assert.equal(
            allocationBalance(state, f.operational._id),
            300
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            700
        );

        const source = state.allocationBalances.find(
            (item) =>
                item.allocationId.equals(
                    f.operational._id
                )
        );

        const destination = state.allocationBalances.find(
            (item) =>
                item.allocationId.equals(
                    f.reserve._id
                )
        );

        assert.equal(source.sequence, 4);
        assert.equal(destination.sequence, 4);

        assertPhysicalAndPolicyUnchanged(
            beforeState,
            state
        );
    });
});

// ============================================================
// 04 - EXACT ZERO SOURCE BALANCE
// ============================================================

test('Reallocation may debit source LEAF exactly to zero', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        await post(
            f,
            reallocationCommand(f, {
                amount: 600
            })
        );

        const state = await snapshot(f);

        assert.equal(
            allocationBalance(state, f.operational._id),
            0
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            1000
        );

        assertPhysicalAndPolicyUnchanged(
            beforeState,
            state
        );
    });
});

// ============================================================
// 05 - INSUFFICIENT SOURCE BALANCE
// ============================================================

test('Insufficient source LEAF balance rolls back reallocation', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f, {
                    amount: 601
                })
            )
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 06 - SOURCE GROUP REJECTION
// ============================================================

test('GROUP allocation cannot be a reallocation source', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f, {
                    sourceAllocationId:
                        f.root._id
                })
            )
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 07 - DESTINATION GROUP REJECTION
// ============================================================

test('GROUP allocation cannot be a reallocation destination', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f, {
                    destinationAllocationId:
                        f.root._id
                })
            )
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 08 - INACTIVE SOURCE
// ============================================================

test('INACTIVE source LEAF rejects reallocation', async () => {
    await withFixture(async (f) => {
        await f.db.collection('allocations').updateOne(
            { _id: f.operational._id },
            { $set: { status: 'INACTIVE' } }
        );

        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f)
            )
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 09 - INACTIVE DESTINATION
// ============================================================

test('INACTIVE destination LEAF rejects reallocation', async () => {
    await withFixture(async (f) => {
        await f.db.collection('allocations').updateOne(
            { _id: f.reserve._id },
            { $set: { status: 'INACTIVE' } }
        );

        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f)
            )
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 10 - ARCHIVED SOURCE
// ============================================================

test('ARCHIVED source LEAF rejects reallocation', async () => {
    await withFixture(async (f) => {
        await f.db.collection('allocations').updateOne(
            { _id: f.operational._id },
            { $set: { status: 'ARCHIVED' } }
        );

        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f)
            )
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 11 - ARCHIVED DESTINATION
// ============================================================

test('ARCHIVED destination LEAF rejects reallocation', async () => {
    await withFixture(async (f) => {
        await f.db.collection('allocations').updateOne(
            { _id: f.reserve._id },
            { $set: { status: 'ARCHIVED' } }
        );

        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f)
            )
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 12 - MISSING SOURCE
// ============================================================

test('Unknown source Allocation rejects reallocation', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f, {
                    sourceAllocationId: new ObjectId()
                })
            )
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 13 - MISSING DESTINATION
// ============================================================

test('Unknown destination Allocation rejects reallocation', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f, {
                    destinationAllocationId: new ObjectId()
                })
            )
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 14 - NO ACTIVE POLICY REQUIRED
// ============================================================

test('Reallocation works without an active policy pointer', async () => {
    await withFixture(async (f) => {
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

        const beforeState = await snapshot(f);

        const record = await post(
            f,
            reallocationCommand(f)
        );

        const state = await snapshot(f);

        assert.equal(
            record.type,
            'ALLOCATION_REALLOCATION'
        );

        assert.equal(
            allocationBalance(state, f.operational._id),
            500
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            500
        );

        assertPhysicalAndPolicyUnchanged(
            beforeState,
            state
        );
    });
});

// ============================================================
// 15 - IDEMPOTENT REPLAY
// ============================================================

test('Idempotent replay does not transfer allocation twice', async () => {
    await withFixture(async (f) => {
        const command = reallocationCommand(f);

        const first = await post(f, command);
        const replay = await post(f, command);

        assert.ok(
            first._id.equals(replay._id)
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 2);
        assert.equal(state.allocationLedger.length, 4);

        assert.equal(
            allocationBalance(state, f.operational._id),
            500
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            500
        );
    });
});

// ============================================================
// 16 - IDEMPOTENCY PAYLOAD CONFLICT
// ============================================================

test('Same idempotency key with changed amount is rejected', async () => {
    await withFixture(async (f) => {
        const command = reallocationCommand(f);

        await post(f, command);

        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                {
                    ...command,
                    amount: 101
                }
            ),
            AllocationReallocationIdempotencyConflictError
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 17 - CROSS-TYPE IDEMPOTENCY
// ============================================================

test('Cash In idempotency key cannot be reused for reallocation', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f, {
                    idempotencyKey:
                        f.seedInput.idempotencyKey
                })
            ),
            AllocationReallocationIdempotencyConflictError
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 18 - ACTOR-SCOPED IDEMPOTENCY
// ============================================================

test('Different actors may use the same reallocation key', async () => {
    await withFixture(async (f) => {
        const command = reallocationCommand(f);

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

        assert.ok(
            !first._id.equals(second._id)
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 3);
        assert.equal(state.allocationLedger.length, 6);

        assert.equal(
            allocationBalance(state, f.operational._id),
            400
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            600
        );
    });
});

// ============================================================
// 19 - CONCURRENT IDENTICAL REQUESTS
// ============================================================

test('Eight identical reallocation requests post exactly once', async () => {
    await withFixture(async (f) => {
        const command = reallocationCommand(f);

        const results = await Promise.all(
            Array.from(
                { length: 8 },
                () => post(f, command)
            )
        );

        const transactionId =
            results[0]._id.toHexString();

        assert.ok(
            results.every(
                (item) =>
                    item._id.toHexString() === transactionId
            )
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 2);
        assert.equal(state.allocationLedger.length, 4);

        assert.equal(
            allocationBalance(state, f.operational._id),
            500
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            500
        );
    });
});

// ============================================================
// 20 - CONCURRENT DISTINCT REALLOCATIONS
// ============================================================

test('Six concurrent reallocations preserve all Rupiah and sequences', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        const commands = Array.from(
            { length: 6 },
            () => reallocationCommand(f, {
                amount: 50
            })
        );

        await Promise.all(
            commands.map((command) => post(f, command))
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 7);
        assert.equal(state.allocationLedger.length, 14);

        assert.equal(
            allocationBalance(state, f.operational._id),
            300
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            700
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.operational._id
            )).sequence,
            7
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.reserve._id
            )).sequence,
            7
        );

        assertPhysicalAndPolicyUnchanged(
            beforeState,
            state
        );
    });
});

// ============================================================
// 21 - CONCURRENT SOURCE OVERSPENDING
// ============================================================

test('Concurrent reallocations cannot overspend source LEAF', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        // Source starts with 600 Rupiah.
        // Only four of eight 150-Rupiah debits
        // can succeed.
        const commands = Array.from(
            { length: 8 },
            () => reallocationCommand(f, {
                amount: 150
            })
        );

        const results = await Promise.allSettled(
            commands.map((command) => post(f, command))
        );

        const succeeded = results.filter(
            (result) => result.status === 'fulfilled'
        );

        const failed = results.filter(
            (result) => result.status === 'rejected'
        );

        assert.equal(succeeded.length, 4);
        assert.equal(failed.length, 4);

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 5);
        assert.equal(state.allocationLedger.length, 10);

        assert.equal(
            allocationBalance(state, f.operational._id),
            0
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            1000
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.operational._id
            )).balance,
            0
        );

        assertPhysicalAndPolicyUnchanged(
            beforeState,
            state
        );
    });
});

// ============================================================
// 22 - OPPOSITE-DIRECTION CONCURRENT REALLOCATION
// ============================================================

test('Opposite-direction concurrent reallocations reconcile', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        const forward = Array.from(
            { length: 4 },
            () => reallocationCommand(f, {
                amount: 25
            })
        );

        const reverse = Array.from(
            { length: 4 },
            () => reallocationCommand(f, {
                sourceAllocationId:
                    f.reserve._id,
                destinationAllocationId:
                    f.operational._id,
                amount: 25
            })
        );

        await Promise.all(
            [...forward, ...reverse]
                .map((command) => post(f, command))
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 9);
        assert.equal(state.allocationLedger.length, 18);

        assert.equal(
            allocationBalance(state, f.operational._id),
            600
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            400
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.operational._id
            )).sequence,
            9
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.reserve._id
            )).sequence,
            9
        );

        assertPhysicalAndPolicyUnchanged(
            beforeState,
            state
        );
    });
});

// ============================================================
// 23 - SOURCE LEDGER FAILURE
// ============================================================

test('Source Allocation Ledger failure rolls back all writes', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        f.reallocation.allocationLedger.append =
            async () => {
                throw new Error(
                    'Injected Source Allocation Ledger Failure'
                );
            };

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f)
            ),
            /Injected Source Allocation Ledger Failure/
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 24 - DESTINATION LEDGER FAILURE
// ============================================================

test('Destination Ledger failure rolls back source debit', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        const original =
            f.reallocation.allocationLedger
                .append.bind(
                    f.reallocation.allocationLedger
                );

        let appendCount = 0;

        f.reallocation.allocationLedger.append =
            async (args) => {
                appendCount++;

                if (appendCount === 2) {
                    throw new Error(
                        'Injected Destination Ledger Failure'
                    );
                }

                return original(args);
            };

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f)
            ),
            /Injected Destination Ledger Failure/
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 25 - DESTINATION BALANCE GUARD FAILURE
// ============================================================

test('Destination guard failure rolls back source debit and ledger', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        const original =
            f.reallocation.allocationBalances
                .applyMovement.bind(
                    f.reallocation.allocationBalances
                );

        let movementCount = 0;

        f.reallocation.allocationBalances.applyMovement =
            async (args) => {
                movementCount++;

                if (movementCount === 2) {
                    throw new Error(
                        'Injected Destination Guard Failure'
                    );
                }

                return original(args);
            };

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f)
            ),
            /Injected Destination Guard Failure/
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 26 - DESTINATION OVERFLOW
// ============================================================

test('Destination balance overflow rolls back entire reallocation', async () => {
    await withFixture(async (f) => {
        // Intentionally modify an isolated test guard
        // to trigger the destination overflow defense.
        await f.db.collection('allocation_balances')
            .updateOne(
                {
                    allocationId:
                        f.reserve._id
                },
                {
                    $set: {
                        balance:
                            Number.MAX_SAFE_INTEGER
                    }
                }
            );

        const beforeState = await snapshot(f);

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f, {
                    amount: 1
                })
            )
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 27 - UNKNOWN COMMIT WITH DURABLE RECORD
// ============================================================

test('Unknown commit with durable record resolves idempotently', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        f.reallocation.client =
            interceptTransaction({
                commit: true
            });

        const record = await post(
            f,
            reallocationCommand(f)
        );

        const state = await snapshot(f);

        assert.equal(
            record.type,
            'ALLOCATION_REALLOCATION'
        );

        assert.equal(state.transactions.length, 2);
        assert.equal(state.allocationLedger.length, 4);

        assert.equal(
            allocationBalance(state, f.operational._id),
            500
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            500
        );

        assertPhysicalAndPolicyUnchanged(
            beforeState,
            state
        );
    });
});

// ============================================================
// 28 - UNKNOWN COMMIT WITHOUT DURABLE RECORD
// ============================================================

test('Unknown commit without durable record fails closed', async () => {
    await withFixture(async (f) => {
        const beforeState = await snapshot(f);

        f.reallocation.client =
            interceptTransaction({
                commit: false
            });

        await assert.rejects(
            () => post(
                f,
                reallocationCommand(f)
            ),
            /Simulated unknown transaction commit result/
        );

        await assertUnchanged(f, beforeState);
    });
});

// ============================================================
// 29 - CONCURRENT CASH IN + REALLOCATION
// ============================================================

test('Concurrent Cash In and Reallocation reconcile all balances', async () => {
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

        await Promise.all([
            f.cashIn.postCashIn({
                input: incoming,
                actorId: ACTOR
            }),
            post(
                f,
                reallocationCommand(f, {
                    amount: 100
                })
            )
        ]);

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 3);
        assert.equal(state.physicalLedger.length, 2);
        assert.equal(state.allocationLedger.length, 6);

        assert.equal(
            physicalBalance(state, f.accountId),
            1500
        );

        assert.equal(
            allocationBalance(state, f.operational._id),
            800
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            700
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.operational._id
            )).balance,
            800
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.reserve._id
            )).balance,
            700
        );
    });
});

// ============================================================
// 30 - CONCURRENT CASH OUT + REALLOCATION
// ============================================================

test('Concurrent Cash Out and Reallocation preserve financial totals', async () => {
    await withFixture(async (f) => {
        const outgoing = {
            accountId: f.accountId,
            allocationId: f.operational._id,
            amount: 200,
            transactionAt:
                new Date('2026-11-07T05:00:00.000Z'),
            idempotencyKey: randomUUID(),
            description: 'Concurrent Cash Out'
        };

        await Promise.all([
            f.cashOut.postCashOut({
                input: outgoing,
                actorId: ACTOR
            }),
            post(
                f,
                reallocationCommand(f, {
                    amount: 100
                })
            )
        ]);

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 3);
        assert.equal(state.physicalLedger.length, 2);
        assert.equal(state.allocationLedger.length, 5);

        assert.equal(
            physicalBalance(state, f.accountId),
            800
        );

        assert.equal(
            allocationBalance(state, f.operational._id),
            300
        );

        assert.equal(
            allocationBalance(state, f.reserve._id),
            500
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.operational._id
            )).balance,
            300
        );

        assert.equal(
            (await reconcileAllocation(
                f,
                f.reserve._id
            )).balance,
            500
        );
    });
});

// ============================================================
// 31 - REPLAY AFTER HIERARCHY REVISION
// ============================================================

test('Idempotent replay remains valid after hierarchy revision', async () => {
    await withFixture(async (f) => {
        const command = reallocationCommand(f);

        const first = await post(f, command);

        // Change hierarchy after the successful commit.
        await f.hierarchy.create({
            input: {
                name: 'Alokasi Tambahan',
                nodeKind: 'LEAF',
                parentId: f.root._id
            },
            actorId: ACTOR
        });

        const beforeReplay = await snapshot(f);

        const replay = await post(f, command);

        assert.ok(
            first._id.equals(replay._id)
        );

        await assertUnchanged(
            f,
            beforeReplay
        );
    });
});
