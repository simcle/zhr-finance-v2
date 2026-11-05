
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    LedgerRepository,
    LedgerConflictError,
    LedgerTransactionRequiredError
} from '../src/modules/ledger/ledger-repository.js';

import {
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

const PREFIX = 'zhr_finance_v2_ledger_test_';

let client;
let databaseName;
let ledger;
let firstEntry;

const actorId = new ObjectId();

function validEntry(overrides = {}) {
    return {
        transactionId: new ObjectId(),
        accountId: new ObjectId(),
        entryNo: 1,
        direction: LEDGER_DIRECTION.IN,
        amount: 100000,
        sequence: 1,
        balanceBefore: 0,
        balanceAfter: 100000,
        ...overrides
    };
}

async function runInTransaction(operation) {
    const session = client.startSession();

    try {
        return await session.withTransaction(
            async () => operation(session),
            {
                writeConcern: {
                    w: 'majority'
                }
            }
        );
    } finally {
        await session.endSession();
    }
}

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Ledger integration requires local MongoDB on port 27018'
        );
    }

    databaseName = PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();

    ledger = new LedgerRepository({
        client,
        databaseName
    });

    await ledger.ensureIndexes();
});

after(async () => {
    if (!client) {
        return;
    }

    try {
        if (
            databaseName &&
            databaseName.startsWith(PREFIX)
        ) {
            await client.db(databaseName).dropDatabase();
        }
    } finally {
        await client.close();
    }
});

test('Ledger append requires an active transaction', async () => {
    const session = client.startSession();

    try {
        await assert.rejects(
            () => ledger.append({
                input: validEntry(),
                actorId,
                session
            }),
            LedgerTransactionRequiredError
        );
    } finally {
        await session.endSession();
    }

    assert.equal(
        await ledger.entries.countDocuments(),
        0
    );
});

test('Committed ledger entry is persisted with actor and timestamp', async () => {
    firstEntry = await runInTransaction(
        async (session) => ledger.append({
            input: validEntry(),
            actorId,
            session
        })
    );

    const saved = await ledger.findById(
        firstEntry._id
    );

    assert.ok(saved);
    assert.equal(saved.amount, 100000);
    assert.equal(saved.balanceBefore, 0);
    assert.equal(saved.balanceAfter, 100000);
    assert.equal(saved.sequence, 1);
    assert.ok(saved.createdBy.equals(actorId));
    assert.ok(saved.createdAt instanceof Date);
});

test('Duplicate account sequence is rejected', async () => {
    const transactionId = new ObjectId();

    await assert.rejects(
        () => runInTransaction(
            async (session) => ledger.append({
                input: validEntry({
                    accountId: firstEntry.accountId,
                    transactionId,
                    sequence: 1
                }),
                actorId,
                session
            })
        ),
        LedgerConflictError
    );

    assert.equal(
        await ledger.entries.countDocuments({
            transactionId
        }),
        0
    );
});

test('Duplicate transaction entry number is rejected', async () => {
    const newAccountId = new ObjectId();

    await assert.rejects(
        () => runInTransaction(
            async (session) => ledger.append({
                input: validEntry({
                    accountId: newAccountId,
                    transactionId:
                        firstEntry.transactionId,
                    entryNo: 1
                }),
                actorId,
                session
            })
        ),
        LedgerConflictError
    );

    assert.equal(
        await ledger.entries.countDocuments({
            accountId: newAccountId
        }),
        0
    );
});

test('Transaction rollback removes all uncommitted ledger entries', async () => {
    const accountId = new ObjectId();
    const transactionId = new ObjectId();

    await assert.rejects(
        () => runInTransaction(async (session) => {
            await ledger.append({
                input: validEntry({
                    accountId,
                    transactionId,
                    entryNo: 1,
                    sequence: 1
                }),
                actorId,
                session
            });

            await ledger.append({
                input: validEntry({
                    accountId,
                    transactionId,
                    entryNo: 2,
                    sequence: 2,
                    direction: LEDGER_DIRECTION.OUT,
                    amount: 25000,
                    balanceBefore: 100000,
                    balanceAfter: 75000
                }),
                actorId,
                session
            });

            throw new Error('Forced transaction rollback');
        }),
        /Forced transaction rollback/
    );

    assert.equal(
        await ledger.entries.countDocuments({
            transactionId
        }),
        0
    );
});

test('Ledger readers preserve sequence and transaction ordering', async () => {
    const accountId = new ObjectId();
    const transactionA = new ObjectId();
    const transactionB = new ObjectId();

    await runInTransaction(async (session) => {
        await ledger.append({
            input: validEntry({
                accountId,
                transactionId: transactionA,
                entryNo: 1,
                sequence: 1
            }),
            actorId,
            session
        });

        await ledger.append({
            input: validEntry({
                accountId,
                transactionId: transactionB,
                entryNo: 1,
                sequence: 2,
                direction: LEDGER_DIRECTION.OUT,
                amount: 30000,
                balanceBefore: 100000,
                balanceAfter: 70000
            }),
            actorId,
            session
        });
    });

    const all = await ledger.listByAccount({
        accountId
    });

    assert.equal(all.length, 2);
    assert.deepEqual(
        all.map((entry) => entry.sequence),
        [1, 2]
    );

    const next = await ledger.listByAccount({
        accountId,
        afterSequence: 1
    });

    assert.equal(next.length, 1);
    assert.equal(next[0].sequence, 2);

    const byTransaction =
        await ledger.listByTransaction(transactionB);

    assert.equal(byTransaction.length, 1);
    assert.ok(
        byTransaction[0].accountId.equals(accountId)
    );
});
