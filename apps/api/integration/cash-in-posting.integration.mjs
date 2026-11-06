
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    ACCOUNT_STATUS
} from '@zhr-finance/contracts';

import {
    CashInPostingService,
    CashInIdempotencyConflictError,
    createCashInTransactionNo
} from '../src/modules/transactions/cash-in-posting-service.js';

import {
    AllocationPolicyConflictError
} from '../src/modules/allocations/allocation-policy-repository.js';

import {
    AllocationPolicyValidationError
} from '../src/modules/allocations/allocation-policy-domain.js';

import {
    BalanceAccountUnavailableError
} from '../src/modules/balances/balance-guard-repository.js';

const PREFIX = 'zhr_finance_v2_cash_in_test_';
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
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Cash In integration tests require local MongoDB port 27018'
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

async function withFixture(run, { activate = true } = {}) {
    const databaseName =
        PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    const db = client.db(databaseName);

    try {
        const service = new CashInPostingService({
            client,
            databaseName
        });

        await service.ensureIndexes();

        const accountId = new ObjectId();
        const now = new Date();

        await db.collection('physical_accounts').insertOne({
            _id: accountId,
            code: 'CASH-TEST',
            name: 'Kas Integration Test',
            type: 'CASH',
            description: null,
            status: ACCOUNT_STATUS.ACTIVE,
            createdAt: now,
            updatedAt: now
        });

        const allocations = service.policies.hierarchy;

        const root = await allocations.create({
            input: {
                name: 'Penerimaan',
                nodeKind: 'GROUP'
            },
            actorId: ACTOR
        });

        const operational = await allocations.create({
            input: {
                name: 'Operasional',
                nodeKind: 'LEAF',
                parentId: root._id
            },
            actorId: ACTOR
        });

        const reserve = await allocations.create({
            input: {
                name: 'Cadangan',
                nodeKind: 'LEAF',
                parentId: root._id
            },
            actorId: ACTOR
        });

        async function createPolicy({
            operationalBps = 6000,
            name = 'Allocation Policy'
        } = {}) {
            return service.policies.createVersion({
                input: {
                    name,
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
        }

        const policy = await createPolicy({
            name: 'Policy V1'
        });

        if (activate) {
            await service.policies.activateVersion({
                version: policy.version,
                actorId: ACTOR
            });
        }

        await run({
            databaseName,
            db,
            service,
            accountId,
            allocations,
            root,
            operational,
            reserve,
            policy,
            createPolicy
        });
    } finally {
        // Only this randomly named, isolated test DB
        // may be dropped.
        if (databaseName.startsWith(PREFIX)) {
            await db.dropDatabase();
        }
    }
}

function cashIn(fixture, overrides = {}) {
    return {
        accountId: fixture.accountId,
        amount: 101,
        origin: 'MANUAL',
        transactionAt:
            new Date('2026-11-06T03:00:00.000Z'),
        idempotencyKey: randomUUID(),
        description: 'Integration test penerimaan',
        ...overrides
    };
}

function post(
    fixture,
    input,
    actorId = ACTOR
) {
    return fixture.service.postCashIn({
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
            .find({}).toArray(),

        db.collection('physical_account_balances')
            .find({}).toArray(),

        db.collection('physical_account_ledgers')
            .find({}).toArray(),

        db.collection('allocation_balances')
            .find({}).toArray(),

        db.collection('allocation_ledgers')
            .find({}).toArray()
    ]);

    return {
        transactions,
        physicalBalances,
        physicalLedger,
        allocationBalances,
        allocationLedger
    };
}

function allocationAmount(records, allocationId) {
    return records
        .filter((record) =>
            record.allocationId.equals(allocationId)
        )
        .reduce(
            (total, record) => total + record.amount,
            0
        );
}

function allocationBalance(records, allocationId) {
    return records.find((record) =>
        record.allocationId.equals(allocationId)
    )?.balance ?? 0;
}

async function assertNoFinancialPosting(fixture) {
    const state = await snapshot(fixture);

    assert.equal(state.transactions.length, 0);
    assert.equal(state.physicalBalances.length, 0);
    assert.equal(state.physicalLedger.length, 0);
    assert.equal(state.allocationBalances.length, 0);
    assert.equal(state.allocationLedger.length, 0);
}

async function reconcile(fixture, allocationId) {
    const session = client.startSession();

    try {
        return await session.withTransaction(
            () => fixture.service.allocationLedger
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

function interceptTransaction({
    throwAfterCommit
}) {
    return {
        startSession() {
            const session = client.startSession();
            const original =
                session.withTransaction.bind(session);

            session.withTransaction = async (
                callback,
                options
            ) => {
                if (throwAfterCommit) {
                    await original(callback, options);
                }

                throw unknownCommitError();
            };

            return session;
        }
    };
}

test('Transaction number uses WIB calendar date', () => {
    const uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    const beforeMidnight = createCashInTransactionNo({
        at: new Date('2026-11-06T16:59:59.000Z'),
        uuid
    });

    const afterMidnight = createCashInTransactionNo({
        at: new Date('2026-11-06T17:00:00.000Z'),
        uuid
    });

    assert.equal(
        beforeMidnight,
        'CI-20261106-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA'
    );

    assert.equal(
        afterMidnight,
        'CI-20261107-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA'
    );
});

test('MANUAL Cash In commits transaction and both ledgers', async () => {
    await withFixture(async (f) => {
        const input = cashIn(f);

        const result = await post(f, input);
        const state = await snapshot(f);

        assert.equal(result.type, 'CASH_IN');
        assert.equal(result.status, 'POSTED');
        assert.equal(result.origin, 'MANUAL');
        assert.equal(result.amount, 101);
        assert.equal(result.policyVersion, 1);

        assert.ok(
            result.policyId.equals(f.policy._id)
        );

        assert.equal(state.transactions.length, 1);
        assert.equal(state.physicalBalances.length, 1);
        assert.equal(state.physicalLedger.length, 1);
        assert.equal(state.allocationBalances.length, 2);
        assert.equal(state.allocationLedger.length, 2);

        assert.equal(
            state.physicalBalances[0].balance,
            101
        );

        assert.equal(
            state.physicalBalances[0].version,
            1
        );

        assert.equal(
            state.physicalLedger[0].amount,
            101
        );

        assert.equal(
            state.physicalLedger[0].direction,
            'IN'
        );

        assert.equal(
            allocationBalance(
                state.allocationBalances,
                f.operational._id
            ),
            61
        );

        assert.equal(
            allocationBalance(
                state.allocationBalances,
                f.reserve._id
            ),
            40
        );

        assert.equal(
            allocationAmount(
                state.allocationLedger,
                f.operational._id
            ),
            61
        );

        assert.equal(
            allocationAmount(
                state.allocationLedger,
                f.reserve._id
            ),
            40
        );

        assert.equal(
            (await reconcile(
                f,
                f.operational._id
            )).balance,
            61
        );

        assert.equal(
            (await reconcile(
                f,
                f.reserve._id
            )).balance,
            40
        );
    });
});

test('AUTO Cash In uses the same active policy', async () => {
    await withFixture(async (f) => {
        const result = await post(
            f,
            cashIn(f, {
                origin: 'AUTO'
            })
        );

        const state = await snapshot(f);

        assert.equal(result.origin, 'AUTO');
        assert.equal(result.policyVersion, 1);

        assert.equal(
            state.physicalBalances[0].balance,
            101
        );

        assert.equal(
            allocationAmount(
                state.allocationLedger,
                f.operational._id
            ),
            61
        );

        assert.equal(
            allocationAmount(
                state.allocationLedger,
                f.reserve._id
            ),
            40
        );
    });
});

test('Zero-share LEAF does not create a zero Rupiah ledger', async () => {
    await withFixture(async (f) => {
        const policy = await f.createPolicy({
            operationalBps: 10000,
            name: 'Full Operational Policy'
        });

        await f.service.policies.activateVersion({
            version: policy.version,
            actorId: ACTOR
        });

        const result = await post(
            f,
            cashIn(f)
        );

        const state = await snapshot(f);

        assert.equal(
            result.policyVersion,
            policy.version
        );

        assert.equal(state.physicalLedger.length, 1);
        assert.equal(state.allocationLedger.length, 1);
        assert.equal(state.allocationBalances.length, 1);

        assert.equal(
            state.allocationLedger[0].amount,
            101
        );

        assert.ok(
            state.allocationLedger[0].allocationId
                .equals(f.operational._id)
        );
    });
});

test('No active policy aborts every financial write', async () => {
    await withFixture(
        async (f) => {
            await assert.rejects(
                () => post(f, cashIn(f)),
                AllocationPolicyConflictError
            );

            await assertNoFinancialPosting(f);
        },
        { activate: false }
    );
});

test('Missing physical account rolls back Cash In', async () => {
    await withFixture(async (f) => {
        await assert.rejects(
            () => post(
                f,
                cashIn(f, {
                    accountId: new ObjectId()
                })
            ),
            BalanceAccountUnavailableError
        );

        await assertNoFinancialPosting(f);
    });
});

test('INACTIVE physical account cannot receive Cash In', async () => {
    await withFixture(async (f) => {
        await f.db.collection('physical_accounts')
            .updateOne(
                { _id: f.accountId },
                { $set: { status: 'INACTIVE' } }
            );

        await assert.rejects(
            () => post(f, cashIn(f)),
            BalanceAccountUnavailableError
        );

        await assertNoFinancialPosting(f);
    });
});

test('Stale hierarchy revision blocks Cash In', async () => {
    await withFixture(async (f) => {
        await f.allocations.create({
            input: {
                name: 'New Allocation',
                nodeKind: 'LEAF',
                parentId: f.root._id
            },
            actorId: ACTOR
        });

        await assert.rejects(
            () => post(f, cashIn(f)),
            AllocationPolicyConflictError
        );

        await assertNoFinancialPosting(f);
    });
});

test('Newly activated policy controls new Cash In distribution', async () => {
    await withFixture(async (f) => {
        const second = await f.createPolicy({
            operationalBps: 7000,
            name: 'Policy V2'
        });

        await f.service.policies.activateVersion({
            version: second.version,
            actorId: ACTOR
        });

        const result = await post(
            f,
            cashIn(f)
        );

        const state = await snapshot(f);

        assert.equal(
            result.policyVersion,
            second.version
        );

        assert.equal(
            allocationAmount(
                state.allocationLedger,
                f.operational._id
            ),
            71
        );

        assert.equal(
            allocationAmount(
                state.allocationLedger,
                f.reserve._id
            ),
            30
        );

        const historical =
            await f.service.policies.findByVersion(
                f.policy.version
            );

        assert.equal(historical.version, 1);
    });
});

test('Idempotent replay keeps original policy after policy switch', async () => {
    await withFixture(async (f) => {
        const input = cashIn(f);

        const first = await post(f, input);

        const secondPolicy =
            await f.createPolicy({
                operationalBps: 7000
            });

        await f.service.policies.activateVersion({
            version: secondPolicy.version,
            actorId: ACTOR
        });

        const replay = await post(f, input);
        const state = await snapshot(f);

        assert.ok(first._id.equals(replay._id));
        assert.equal(replay.policyVersion, 1);

        assert.equal(state.transactions.length, 1);
        assert.equal(state.physicalLedger.length, 1);
        assert.equal(state.allocationLedger.length, 2);
    });
});

test('Same actor and key with changed payload is rejected', async () => {
    await withFixture(async (f) => {
        const input = cashIn(f);

        await post(f, input);

        await assert.rejects(
            () => post(
                f,
                {
                    ...input,
                    amount: 102
                }
            ),
            CashInIdempotencyConflictError
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 1);
        assert.equal(
            state.physicalBalances[0].balance,
            101
        );
    });
});

test('Different actors may use the same idempotency key', async () => {
    await withFixture(async (f) => {
        const input = cashIn(f);

        const first = await post(
            f,
            input,
            ACTOR
        );

        const second = await post(
            f,
            input,
            SECOND_ACTOR
        );

        const state = await snapshot(f);

        assert.ok(!first._id.equals(second._id));
        assert.equal(state.transactions.length, 2);
        assert.equal(state.physicalLedger.length, 2);
        assert.equal(state.allocationLedger.length, 4);

        assert.equal(
            state.physicalBalances[0].balance,
            202
        );
    });
});

test('Book Transfer idempotency key cannot be reused for Cash In', async () => {
    await withFixture(async (f) => {
        const input = cashIn(f);

        const transactionNo =
            'BT-20261106-' +
            randomUUID().replaceAll('-', '').toUpperCase();

        await f.db.collection('financial_transactions')
            .insertOne({
                _id: new ObjectId(),
                transactionNo,
                type: 'BOOK_TRANSFER',
                status: 'POSTED',
                postedBy: ACTOR,
                idempotencyKey: input.idempotencyKey,
                requestHash: 'FOREIGN_TRANSACTION_HASH',
                postedAt: new Date()
            });

        await assert.rejects(
            () => post(f, input),
            CashInIdempotencyConflictError
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 1);
        assert.equal(state.physicalLedger.length, 0);
        assert.equal(state.allocationLedger.length, 0);
    });
});

test('Concurrent identical requests post exactly once', async () => {
    await withFixture(async (f) => {
        const input = cashIn(f, {
            amount: 1000
        });

        const results = await Promise.all(
            Array.from(
                { length: 8 },
                () => post(f, input)
            )
        );

        const firstId =
            results[0]._id.toHexString();

        assert.ok(
            results.every(
                (result) =>
                    result._id.toHexString() === firstId
            )
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 1);
        assert.equal(state.physicalLedger.length, 1);
        assert.equal(state.allocationLedger.length, 2);
        assert.equal(
            state.physicalBalances[0].balance,
            1000
        );
    });
});

test('Concurrent distinct credits preserve every Rupiah', async () => {
    await withFixture(async (f) => {
        const inputs = Array.from(
            { length: 6 },
            () => cashIn(f, {
                amount: 125
            })
        );

        await Promise.all(
            inputs.map((input) => post(f, input))
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 6);
        assert.equal(state.physicalLedger.length, 6);
        assert.equal(state.allocationLedger.length, 12);

        assert.equal(
            state.physicalBalances[0].balance,
            750
        );

        assert.equal(
            allocationBalance(
                state.allocationBalances,
                f.operational._id
            ),
            450
        );

        assert.equal(
            allocationBalance(
                state.allocationBalances,
                f.reserve._id
            ),
            300
        );

        assert.equal(
            (await reconcile(
                f,
                f.operational._id
            )).sequence,
            6
        );

        assert.equal(
            (await reconcile(
                f,
                f.reserve._id
            )).sequence,
            6
        );
    });
});

test('Physical ledger failure rolls back all five financial collections', async () => {
    await withFixture(async (f) => {
        f.service.ledger.append = async () => {
            throw new Error(
                'Injected Physical Ledger Failure'
            );
        };

        await assert.rejects(
            () => post(f, cashIn(f)),
            /Injected Physical Ledger Failure/
        );

        await assertNoFinancialPosting(f);
    });
});

test('Allocation ledger failure rolls back physical and allocation writes', async () => {
    await withFixture(async (f) => {
        const original =
            f.service.allocationLedger.append.bind(
                f.service.allocationLedger
            );

        let appendCount = 0;

        f.service.allocationLedger.append =
            async (args) => {
                appendCount++;

                if (appendCount === 2) {
                    throw new Error(
                        'Injected Allocation Ledger Failure'
                    );
                }

                return original(args);
            };

        await assert.rejects(
            () => post(f, cashIn(f)),
            /Injected Allocation Ledger Failure/
        );

        await assertNoFinancialPosting(f);
    });
});

test('Physical balance overflow aborts transaction and ledger', async () => {
    await withFixture(async (f) => {
        await f.db.collection('physical_account_balances')
            .insertOne({
                accountId: f.accountId,
                balance: Number.MAX_SAFE_INTEGER,
                version: 1,
                createdAt: new Date(),
                updatedAt: new Date()
            });

        await assert.rejects(
            () => post(
                f,
                cashIn(f, { amount: 1 })
            )
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 0);
        assert.equal(state.physicalLedger.length, 0);
        assert.equal(state.allocationLedger.length, 0);

        assert.equal(
            state.physicalBalances[0].balance,
            Number.MAX_SAFE_INTEGER
        );
    });
});

test('Tampered policy snapshot fails closed without financial writes', async () => {
    await withFixture(async (f) => {
        const modified =
            await f.service.policies.versions.updateOne(
                {
                    _id: f.policy._id,
                    'entries.allocationId':
                        f.operational._id
                },
                {
                    $set: {
                        'entries.$.basisPoints': 7000
                    }
                }
            );

        assert.equal(modified.matchedCount, 1);

        await assert.rejects(
            () => post(f, cashIn(f)),
            AllocationPolicyValidationError
        );

        await assertNoFinancialPosting(f);
    });
});

test('Policy activation racing Cash In preserves one valid policy snapshot', async () => {
    await withFixture(async (f) => {
        const second = await f.createPolicy({
            operationalBps: 7000,
            name: 'Racing Policy'
        });

        const input = cashIn(f);

        const [posted, activated] = await Promise.all([
            post(f, input),
            f.service.policies.activateVersion({
                version: second.version,
                actorId: ACTOR
            })
        ]);

        assert.equal(activated.version, second.version);

        assert.ok(
            [
                f.policy.version,
                second.version
            ].includes(posted.policyVersion)
        );

        const state = await snapshot(f);

        assert.equal(state.transactions.length, 1);
        assert.equal(state.physicalLedger.length, 1);
        assert.equal(state.allocationLedger.length, 2);

        const operationalAmount =
            allocationAmount(
                state.allocationLedger,
                f.operational._id
            );

        const reserveAmount =
            allocationAmount(
                state.allocationLedger,
                f.reserve._id
            );

        if (posted.policyVersion === f.policy.version) {
            assert.equal(operationalAmount, 61);
            assert.equal(reserveAmount, 40);
        } else {
            assert.equal(operationalAmount, 71);
            assert.equal(reserveAmount, 30);
        }
    });
});

test('Unknown commit with durable transaction resolves idempotently', async () => {
    await withFixture(async (f) => {
        const input = cashIn(f);

        f.service.client = interceptTransaction({
            throwAfterCommit: true
        });

        const record = await post(f, input);
        const state = await snapshot(f);

        assert.equal(record.type, 'CASH_IN');
        assert.equal(state.transactions.length, 1);
        assert.equal(state.physicalLedger.length, 1);
        assert.equal(state.allocationLedger.length, 2);
        assert.equal(
            state.physicalBalances[0].balance,
            101
        );
    });
});

test('Unknown commit without durable record fails closed', async () => {
    await withFixture(async (f) => {
        f.service.client = interceptTransaction({
            throwAfterCommit: false
        });

        await assert.rejects(
            () => post(f, cashIn(f)),
            /Simulated unknown transaction commit result/
        );

        await assertNoFinancialPosting(f);
    });
});
