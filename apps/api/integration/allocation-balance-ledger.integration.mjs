
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    LEDGER_DIRECTION,
    ALLOCATION_STATUS
} from '@zhr-finance/contracts';

import {
    AllocationRepository
} from '../src/modules/allocations/allocation-repository.js';

import {
    AllocationBalanceGuardRepository
} from '../src/modules/allocations/allocation-balance-guard-repository.js';

import {
    AllocationLedgerRepository,
    AllocationLedgerConflictError
} from '../src/modules/allocations/allocation-ledger-repository.js';

import {
    AllocationBalanceConflictError,
    AllocationBalanceValidationError,
    AllocationInsufficientBalanceError,
    deriveAllocationBalanceHierarchy
} from '../src/modules/allocations/allocation-balance-domain.js';

const PREFIX = 'zhr_finance_v2_alloc_balance_test_';
const ACTOR = new ObjectId();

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
            'Tests require local MongoDB replica set on port 27018'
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

async function transaction(callback) {
    const session = client.startSession();

    try {
        return await session.withTransaction(
            () => callback(session),
            TX_OPTIONS
        );
    } finally {
        await session.endSession();
    }
}

async function withFixture(callback) {
    const databaseName =
        PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    try {
        const allocations = new AllocationRepository({
            client,
            databaseName
        });

        const guard = new AllocationBalanceGuardRepository({
            client,
            databaseName
        });

        const ledger = new AllocationLedgerRepository({
            client,
            databaseName
        });

        await allocations.ensureIndexes();
        await guard.ensureIndexes();
        await ledger.ensureIndexes();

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

        await callback({
            databaseName,
            allocations,
            guard,
            ledger,
            root,
            operational,
            reserve
        });
    } finally {
        if (client && databaseName.startsWith(PREFIX)) {
            await client.db(databaseName).dropDatabase();
        }
    }
}

function movement({
    allocationId,
    amount = 1000,
    transactionId = new ObjectId(),
    transactionType = TRANSACTION_TYPE.CASH_IN,
    direction = LEDGER_DIRECTION.IN,
    entryNo = 1
}) {
    return {
        allocationId,
        transactionId,
        transactionType,
        entryNo,
        direction,
        amount
    };
}

async function writeWithinSession(
    fixture,
    command,
    session,
    actorId = ACTOR
) {
    const applied = await fixture.guard.applyMovement({
        movement: command,
        session
    });

    const entry = await fixture.ledger.append({
        movement: applied,
        actorId,
        session
    });

    return { applied, entry };
}

async function post(fixture, command, actorId = ACTOR) {
    return transaction((session) =>
        writeWithinSession(
            fixture,
            command,
            session,
            actorId
        )
    );
}

async function reconcile(fixture, allocationId) {
    return transaction((session) =>
        fixture.ledger.reconcileAllocation({
            allocationId,
            session
        })
    );
}

test('First CASH_IN atomically creates LEAF balance and ledger', async () => {
    await withFixture(async (f) => {
        const command = movement({
            allocationId: f.operational._id,
            amount: 5000
        });

        const result = await post(f, command);

        assert.equal(result.applied.balanceBefore, 0);
        assert.equal(result.applied.balanceAfter, 5000);
        assert.equal(result.applied.sequence, 1);

        const stored = await f.guard.findByAllocationId(
            f.operational._id
        );

        assert.equal(stored.balance, 5000);
        assert.equal(stored.sequence, 1);

        const entries = await f.ledger.listByAllocation(
            f.operational._id
        );

        assert.equal(entries.length, 1);
        assert.equal(entries[0].balanceBefore, 0);
        assert.equal(entries[0].balanceAfter, 5000);
        assert.equal(entries[0].sequence, 1);
        assert.ok(entries[0].createdBy.equals(ACTOR));
        assert.ok(
            entries[0].transactionId.equals(
                command.transactionId
            )
        );
    });
});

test('Repeated credits advance balance and ledger sequence', async () => {
    await withFixture(async (f) => {
        for (const amount of [100, 200, 300]) {
            await post(f, movement({
                allocationId: f.operational._id,
                amount
            }));
        }

        const stored = await f.guard.findByAllocationId(
            f.operational._id
        );

        assert.equal(stored.balance, 600);
        assert.equal(stored.sequence, 3);

        const entries = await f.ledger.listByAllocation(
            f.operational._id
        );

        assert.deepEqual(
            entries.map((entry) => entry.sequence),
            [1, 2, 3]
        );

        const result = await reconcile(
            f,
            f.operational._id
        );

        assert.equal(result.balance, 600);
        assert.equal(result.ledgerCount, 3);
        assert.equal(result.reconciled, true);
    });
});

test('CASH_OUT may debit a LEAF exactly to zero', async () => {
    await withFixture(async (f) => {
        await post(f, movement({
            allocationId: f.operational._id,
            amount: 800
        }));

        await post(f, movement({
            allocationId: f.operational._id,
            amount: 800,
            transactionType: TRANSACTION_TYPE.CASH_OUT,
            direction: LEDGER_DIRECTION.OUT
        }));

        const result = await reconcile(
            f,
            f.operational._id
        );

        assert.equal(result.balance, 0);
        assert.equal(result.sequence, 2);
    });
});

test('Reallocation can debit and credit separate LEAFs in one transaction', async () => {
    await withFixture(async (f) => {
        await post(f, movement({
            allocationId: f.operational._id,
            amount: 1000
        }));

        const transactionId = new ObjectId();

        await transaction(async (session) => {
            await writeWithinSession(
                f,
                movement({
                    allocationId: f.operational._id,
                    amount: 300,
                    transactionId,
                    transactionType:
                        TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
                    direction: LEDGER_DIRECTION.OUT,
                    entryNo: 1
                }),
                session
            );

            await writeWithinSession(
                f,
                movement({
                    allocationId: f.reserve._id,
                    amount: 300,
                    transactionId,
                    transactionType:
                        TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
                    direction: LEDGER_DIRECTION.IN,
                    entryNo: 2
                }),
                session
            );
        });

        const operational = await reconcile(
            f,
            f.operational._id
        );

        const reserve = await reconcile(
            f,
            f.reserve._id
        );

        assert.equal(operational.balance, 700);
        assert.equal(reserve.balance, 300);
        assert.equal(
            operational.balance + reserve.balance,
            1000
        );

        const entries = await f.ledger.listByTransaction(
            transactionId
        );

        assert.equal(entries.length, 2);
        assert.deepEqual(
            entries.map((entry) => entry.entryNo),
            [1, 2]
        );
    });
});

test('Insufficient balance aborts debit without ledger mutation', async () => {
    await withFixture(async (f) => {
        await post(f, movement({
            allocationId: f.operational._id,
            amount: 100
        }));

        await assert.rejects(
            () => post(f, movement({
                allocationId: f.operational._id,
                amount: 101,
                transactionType: TRANSACTION_TYPE.CASH_OUT,
                direction: LEDGER_DIRECTION.OUT
            })),
            AllocationInsufficientBalanceError
        );

        const result = await reconcile(
            f,
            f.operational._id
        );

        assert.equal(result.balance, 100);
        assert.equal(result.sequence, 1);
        assert.equal(result.ledgerCount, 1);
    });
});

test('GROUP, INACTIVE and ARCHIVED nodes cannot receive movements', async () => {
    await withFixture(async (f) => {
        await assert.rejects(
            () => post(f, movement({
                allocationId: f.root._id
            })),
            AllocationBalanceConflictError
        );

        for (const status of [
            ALLOCATION_STATUS.INACTIVE,
            ALLOCATION_STATUS.ARCHIVED
        ]) {
            // Test fixture only; lifecycle APIs
            // are not implemented in this milestone.
            await f.allocations.allocations.updateOne(
                { _id: f.reserve._id },
                { $set: { status } }
            );

            await assert.rejects(
                () => post(f, movement({
                    allocationId: f.reserve._id
                })),
                AllocationBalanceConflictError
            );
        }

        assert.equal(
            await f.guard.findByAllocationId(
                f.reserve._id
            ),
            null
        );
    });
});

test('BOOK_TRANSFER cannot write Allocation Balance', async () => {
    await withFixture(async (f) => {
        await assert.rejects(
            () => post(f, movement({
                allocationId: f.operational._id,
                transactionType:
                    TRANSACTION_TYPE.BOOK_TRANSFER
            })),
            AllocationBalanceValidationError
        );

        assert.equal(
            await f.guard.findByAllocationId(
                f.operational._id
            ),
            null
        );
    });
});

test('Ledger append fails without matching balance guard', async () => {
    await withFixture(async (f) => {
        const command = movement({
            allocationId: f.operational._id
        });

        await assert.rejects(
            () => transaction((session) =>
                f.ledger.append({
                    movement: {
                        ...command,
                        balanceBefore: 0,
                        balanceAfter: 1000,
                        sequence: 1
                    },
                    actorId: ACTOR,
                    session
                })
            ),
            AllocationLedgerConflictError
        );

        assert.deepEqual(
            await f.ledger.listByAllocation(
                f.operational._id
            ),
            []
        );
    });
});

test('Injected ledger failure rolls back balance guard', async () => {
    await withFixture(async (f) => {
        const failingLedger = new AllocationLedgerRepository({
            client,
            databaseName: f.databaseName
        });

        failingLedger.ledgers = {
            async insertOne() {
                throw new Error(
                    'Injected allocation ledger failure'
                );
            }
        };

        await assert.rejects(
            () => transaction(async (session) => {
                const applied = await f.guard.applyMovement({
                    movement: movement({
                        allocationId: f.operational._id,
                        amount: 400
                    }),
                    session
                });

                await failingLedger.append({
                    movement: applied,
                    actorId: ACTOR,
                    session
                });
            }),
            /Injected allocation ledger failure/
        );

        assert.equal(
            await f.guard.findByAllocationId(
                f.operational._id
            ),
            null
        );
    });
});

test('Invalid ledger actor rolls back balance movement', async () => {
    await withFixture(async (f) => {
        await assert.rejects(
            () => post(
                f,
                movement({
                    allocationId: f.operational._id
                }),
                'FORGED'
            ),
            AllocationBalanceValidationError
        );

        assert.equal(
            await f.guard.findByAllocationId(
                f.operational._id
            ),
            null
        );
    });
});

test('Duplicate transaction entry cannot double-post balance', async () => {
    await withFixture(async (f) => {
        const transactionId = new ObjectId();

        await post(f, movement({
            allocationId: f.operational._id,
            transactionId,
            entryNo: 1,
            amount: 500
        }));

        await assert.rejects(
            () => post(f, movement({
                allocationId: f.reserve._id,
                transactionId,
                entryNo: 1,
                amount: 300
            })),
            (error) => error?.code === 11000
        );

        assert.equal(
            await f.guard.findByAllocationId(
                f.reserve._id
            ),
            null
        );

        assert.equal(
            (await reconcile(
                f,
                f.operational._id
            )).balance,
            500
        );

        assert.equal(
            (await f.ledger.listByTransaction(
                transactionId
            )).length,
            1
        );
    });
});

test('Concurrent credits preserve every movement', async () => {
    await withFixture(async (f) => {
        const results = await Promise.all(
            Array.from(
                { length: 6 },
                () => post(f, movement({
                    allocationId: f.operational._id,
                    amount: 125
                }))
            )
        );

        assert.equal(results.length, 6);

        const reconciled = await reconcile(
            f,
            f.operational._id
        );

        assert.equal(reconciled.balance, 750);
        assert.equal(reconciled.sequence, 6);
        assert.equal(reconciled.ledgerCount, 6);
    });
});

test('Concurrent debits cannot overspend a LEAF', async () => {
    await withFixture(async (f) => {
        await post(f, movement({
            allocationId: f.operational._id,
            amount: 300
        }));

        const outcomes = await Promise.allSettled(
            Array.from(
                { length: 6 },
                () => post(f, movement({
                    allocationId: f.operational._id,
                    amount: 100,
                    transactionType:
                        TRANSACTION_TYPE.CASH_OUT,
                    direction: LEDGER_DIRECTION.OUT
                }))
            )
        );

        const fulfilled = outcomes.filter(
            (result) => result.status === 'fulfilled'
        );

        const rejected = outcomes.filter(
            (result) => result.status === 'rejected'
        );

        assert.equal(fulfilled.length, 3);
        assert.equal(rejected.length, 3);

        assert.ok(
            rejected.every(
                (result) =>
                    result.reason instanceof
                    AllocationInsufficientBalanceError
            )
        );

        const reconciled = await reconcile(
            f,
            f.operational._id
        );

        assert.equal(reconciled.balance, 0);
        assert.equal(reconciled.sequence, 4);
        assert.equal(reconciled.ledgerCount, 4);
    });
});

test('Reconciliation detects a corrupted persisted balance', async () => {
    await withFixture(async (f) => {
        await post(f, movement({
            allocationId: f.operational._id,
            amount: 500
        }));

        // Deliberately corrupt the temporary test database.
        await f.guard.balances.updateOne(
            { allocationId: f.operational._id },
            { $set: { balance: 999 } }
        );

        await assert.rejects(
            () => reconcile(
                f,
                f.operational._id
            ),
            AllocationLedgerConflictError
        );
    });
});

test('Reconciliation detects a corrupted ledger entry', async () => {
    await withFixture(async (f) => {
        const result = await post(f, movement({
            allocationId: f.operational._id,
            amount: 500
        }));

        // Deliberately corrupt the temporary test database.
        await f.ledger.ledgers.updateOne(
            { _id: result.entry._id },
            { $set: { balanceAfter: 499 } }
        );

        await assert.rejects(
            () => reconcile(
                f,
                f.operational._id
            ),
            AllocationLedgerConflictError
        );
    });
});

test('GROUP balance is derived from persisted LEAF balances', async () => {
    await withFixture(async (f) => {
        await post(f, movement({
            allocationId: f.operational._id,
            amount: 1000
        }));

        await post(f, movement({
            allocationId: f.reserve._id,
            amount: 750
        }));

        const hierarchy =
            await f.allocations.listHierarchy();

        const balances =
            await f.guard.listByAllocationIds([
                f.operational._id,
                f.reserve._id
            ]);

        const result = deriveAllocationBalanceHierarchy({
            hierarchy,
            balances
        });

        assert.equal(result.length, 1);
        assert.equal(result[0].balance, 1750);
        assert.equal(result[0].children.length, 2);

        assert.equal(
            (await f.guard.findByAllocationId(
                f.root._id
            )),
            null
        );
    });
});

test('Financial writes require an active transaction session', async () => {
    await withFixture(async (f) => {
        const command = movement({
            allocationId: f.operational._id
        });

        await assert.rejects(
            () => f.guard.applyMovement({
                movement: command,
                session: null
            }),
            /active MongoDB transaction/
        );

        await assert.rejects(
            () => f.ledger.append({
                movement: command,
                actorId: ACTOR,
                session: null
            }),
            /active MongoDB transaction/
        );
    });
});

test('Multiple entries for one transaction preserve sequence', async () => {
    await withFixture(async (f) => {
        const transactionId = new ObjectId();

        await transaction(async (session) => {
            await writeWithinSession(
                f,
                movement({
                    allocationId: f.operational._id,
                    amount: 100,
                    transactionId,
                    entryNo: 1
                }),
                session
            );

            await writeWithinSession(
                f,
                movement({
                    allocationId: f.operational._id,
                    amount: 200,
                    transactionId,
                    entryNo: 2
                }),
                session
            );
        });

        const result = await reconcile(
            f,
            f.operational._id
        );

        assert.equal(result.balance, 300);
        assert.equal(result.sequence, 2);

        const entries =
            await f.ledger.listByTransaction(
                transactionId
            );

        assert.deepEqual(
            entries.map((entry) => entry.entryNo),
            [1, 2]
        );

        assert.deepEqual(
            entries.map((entry) => entry.sequence),
            [1, 2]
        );
    });
});
