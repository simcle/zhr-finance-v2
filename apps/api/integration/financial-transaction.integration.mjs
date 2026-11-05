
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    TRANSACTION_STATUS
} from '@zhr-finance/contracts';

import {
    FinancialTransactionRepository,
    FinancialTransactionConflictError,
    FinancialTransactionRequiredError
} from '../src/modules/transactions/financial-transaction-repository.js';

const PREFIX = 'zhr_finance_v2_financial_tx_test_';

let client;
let databaseName;
let repository;

function validInput(overrides = {}) {
    return {
        sourceAccountId: new ObjectId(),
        destinationAccountId: new ObjectId(),
        amount: 250000,
        idempotencyKey: randomUUID(),
        ...overrides
    };
}

function newTransactionNo() {
    return `BT-20261105-${randomUUID()
        .replaceAll('-', '')
        .toUpperCase()}`;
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

async function createTransaction({
    input = validInput(),
    actorId = new ObjectId(),
    transactionNo = newTransactionNo()
} = {}) {
    return runInTransaction(
        async (session) =>
            repository.createPostedBookTransfer({
                input,
                actorId,
                transactionNo,
                session
            })
    );
}

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Financial transaction integration requires local MongoDB on port 27018'
        );
    }

    databaseName = PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();

    repository = new FinancialTransactionRepository({
        client,
        databaseName
    });

    await repository.ensureIndexes();
});

after(async () => {
    if (!client) {
        return;
    }

    try {
        if (databaseName?.startsWith(PREFIX)) {
            await client.db(databaseName).dropDatabase();
        }
    } finally {
        await client.close();
    }
});

test('Financial transaction insert requires an active session transaction', async () => {
    const input = validInput();
    const actorId = new ObjectId();

    await assert.rejects(
        () => repository.createPostedBookTransfer({
            input,
            actorId,
            transactionNo: newTransactionNo()
        }),
        FinancialTransactionRequiredError
    );

    const session = client.startSession();

    try {
        await assert.rejects(
            () => repository.createPostedBookTransfer({
                input,
                actorId,
                transactionNo: newTransactionNo(),
                session
            }),
            FinancialTransactionRequiredError
        );
    } finally {
        await session.endSession();
    }
});

test('Committed Book Transfer is persisted with immutable identity fields', async () => {
    const input = validInput();
    const actorId = new ObjectId();

    const created = await createTransaction({
        input,
        actorId
    });

    const stored = await repository.findById(
        created._id
    );

    assert.ok(stored);
    assert.equal(
        stored.type,
        TRANSACTION_TYPE.BOOK_TRANSFER
    );
    assert.equal(
        stored.status,
        TRANSACTION_STATUS.POSTED
    );
    assert.equal(stored.amount, input.amount);
    assert.match(stored.requestHash, /^[0-9a-f]{64}$/);
    assert.ok(stored.postedBy.equals(actorId));
    assert.ok(stored.postedAt instanceof Date);

    const byKey = await repository.findByActorAndKey({
        actorId,
        idempotencyKey: input.idempotencyKey
    });

    assert.ok(byKey._id.equals(stored._id));
});

test('Same actor and idempotency key cannot create two records', async () => {
    const input = validInput();
    const actorId = new ObjectId();

    await createTransaction({
        input,
        actorId
    });

    await assert.rejects(
        () => createTransaction({
            input,
            actorId
        }),
        FinancialTransactionConflictError
    );

    assert.equal(
        await repository.transactions.countDocuments({
            postedBy: actorId,
            idempotencyKey: input.idempotencyKey
        }),
        1
    );
});

test('Same key with different payload cannot create another record', async () => {
    const input = validInput();
    const actorId = new ObjectId();

    const first = await createTransaction({
        input,
        actorId
    });

    await assert.rejects(
        () => createTransaction({
            input: {
                ...input,
                amount: input.amount + 1
            },
            actorId
        }),
        FinancialTransactionConflictError
    );

    const stored = await repository.findByActorAndKey({
        actorId,
        idempotencyKey: input.idempotencyKey
    });

    assert.ok(stored._id.equals(first._id));
    assert.equal(stored.amount, input.amount);
    assert.equal(stored.requestHash, first.requestHash);
});

test('Same idempotency key can be used by different actors', async () => {
    const input = validInput();
    const firstActor = new ObjectId();
    const secondActor = new ObjectId();

    const first = await createTransaction({
        input,
        actorId: firstActor
    });

    const second = await createTransaction({
        input,
        actorId: secondActor
    });

    assert.ok(!first._id.equals(second._id));

    assert.equal(
        await repository.transactions.countDocuments({
            idempotencyKey: input.idempotencyKey
        }),
        2
    );
});

test('Duplicate transaction number is rejected', async () => {
    const transactionNo = newTransactionNo();

    await createTransaction({
        transactionNo
    });

    await assert.rejects(
        () => createTransaction({
            transactionNo
        }),
        FinancialTransactionConflictError
    );

    assert.equal(
        await repository.transactions.countDocuments({
            transactionNo
        }),
        1
    );
});

test('Transaction rollback removes uncommitted financial record', async () => {
    const input = validInput();
    const actorId = new ObjectId();

    await assert.rejects(
        () => runInTransaction(async (session) => {
            await repository.createPostedBookTransfer({
                input,
                actorId,
                transactionNo: newTransactionNo(),
                session
            });

            throw new Error(
                'Forced financial transaction rollback'
            );
        }),
        /Forced financial transaction rollback/
    );

    const stored = await repository.findByActorAndKey({
        actorId,
        idempotencyKey: input.idempotencyKey
    });

    assert.equal(stored, null);
});
