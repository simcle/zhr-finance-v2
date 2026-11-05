
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    ACCOUNT_STATUS,
    LEDGER_DIRECTION,
    TRANSACTION_STATUS
} from '@zhr-finance/contracts';

import {
    BookTransferPostingService,
    IdempotencyConflictError
} from '../src/modules/transactions/book-transfer-posting-service.js';

import {
    InsufficientBalanceError
} from '../src/modules/balances/balance-domain.js';

const PREFIX = 'zhr_finance_v2_hardening_test_';

let client;
let databaseName;
let database;
let posting;

const actorId = new ObjectId();

function transferInput(
    source,
    destination,
    amount,
    key = randomUUID()
) {
    return {
        sourceAccountId: source.id,
        destinationAccountId: destination.id,
        amount,
        idempotencyKey: key
    };
}

async function createAccount({
    balance = 0,
    initialize = true
} = {}) {
    const id = new ObjectId();
    const now = new Date();
    const startVersion = balance > 0 ? 1 : 0;

    await database.collection('physical_accounts')
        .insertOne({
            _id: id,
            code: `HARDEN-${id.toHexString()}`,
            name: 'Posting Hardening Account',
            type: 'BANK',
            status: ACCOUNT_STATUS.ACTIVE
        });

    // Isolated test fixture only.
    // Never use direct balance inserts in production.
    if (initialize) {
        await database.collection(
            'physical_account_balances'
        ).insertOne({
            accountId: id,
            balance,
            version: startVersion,
            createdAt: now,
            updatedAt: now
        });
    }

    return {
        id,
        startBalance: balance,
        startVersion
    };
}

async function post(
    source,
    destination,
    amount,
    key = randomUUID()
) {
    return posting.postBookTransfer({
        input: transferInput(
            source,
            destination,
            amount,
            key
        ),
        actorId
    });
}

async function storedBalance(account) {
    return posting.balances.findByAccountId(
        account.id
    );
}

async function assertLedgerChain(account) {
    const guard = await storedBalance(account);

    assert.ok(
        guard,
        'Balance guard must exist'
    );

    const entries =
        await posting.ledger.listByAccount({
            accountId: account.id,
            limit: 100
        });

    let expectedBalance = account.startBalance;
    let expectedVersion = account.startVersion;

    for (const entry of entries) {
        expectedVersion += 1;

        assert.equal(
            entry.sequence,
            expectedVersion,
            'Ledger sequence must be continuous'
        );

        assert.equal(
            entry.balanceBefore,
            expectedBalance,
            'Ledger balanceBefore must match prior balance'
        );

        assert.ok(
            Number.isSafeInteger(entry.amount) &&
            entry.amount > 0
        );

        expectedBalance +=
            entry.direction === LEDGER_DIRECTION.IN
                ? entry.amount
                : -entry.amount;

        assert.ok(
            Number.isSafeInteger(expectedBalance) &&
            expectedBalance >= 0
        );

        assert.equal(
            entry.balanceAfter,
            expectedBalance,
            'Ledger balanceAfter must match movement'
        );
    }

    assert.equal(
        guard.balance,
        expectedBalance,
        'Guard balance must match ledger history'
    );

    assert.equal(
        guard.version,
        expectedVersion,
        'Guard version must match ledger sequence'
    );

    return {
        balance: guard.balance,
        version: guard.version,
        entryCount: entries.length
    };
}

async function assertPostedRecord(record) {
    assert.equal(
        record.status,
        TRANSACTION_STATUS.POSTED
    );

    const entries =
        await posting.ledger.listByTransaction(
            record._id
        );

    assert.equal(entries.length, 2);
    assert.equal(entries[0].entryNo, 1);
    assert.equal(entries[1].entryNo, 2);
    assert.equal(
        entries[0].direction,
        LEDGER_DIRECTION.OUT
    );
    assert.equal(
        entries[1].direction,
        LEDGER_DIRECTION.IN
    );
    assert.equal(entries[0].amount, record.amount);
    assert.equal(entries[1].amount, record.amount);
}

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Hardening tests require local MongoDB port 27018'
        );
    }

    databaseName = PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();

    database = client.db(databaseName);

    posting = new BookTransferPostingService({
        client,
        databaseName
    });

    await posting.ensureIndexes();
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

test('Reconciliation preserves both accounts after bidirectional transfers', async () => {
    const a = await createAccount({ balance: 1000 });
    const b = await createAccount({ balance: 500 });

    const first = await post(a, b, 200);
    const second = await post(b, a, 50);

    await assertPostedRecord(first);
    await assertPostedRecord(second);

    const resultA = await assertLedgerChain(a);
    const resultB = await assertLedgerChain(b);

    assert.equal(resultA.balance, 850);
    assert.equal(resultB.balance, 650);

    assert.equal(resultA.entryCount, 2);
    assert.equal(resultB.entryCount, 2);

    assert.equal(
        resultA.balance + resultB.balance,
        1500
    );
});

test('Retry after lost application response does not repost', async () => {
    const source = await createAccount({
        balance: 1000
    });

    const destination = await createAccount({
        initialize: false
    });

    const input = transferInput(
        source,
        destination,
        300
    );

    // First posting is committed. Its application
    // response is intentionally not reused by the client.
    const committed = await posting.postBookTransfer({
        input,
        actorId
    });

    // Simulate a fresh service instance after restart.
    const restarted = new BookTransferPostingService({
        client,
        databaseName
    });

    const replay = await restarted.postBookTransfer({
        input,
        actorId
    });

    assert.ok(committed._id.equals(replay._id));
    assert.equal(
        committed.transactionNo,
        replay.transactionNo
    );

    const records = await posting.transactions.transactions
        .find({
            postedBy: actorId,
            idempotencyKey: input.idempotencyKey
        })
        .toArray();

    assert.equal(records.length, 1);

    assert.equal(
        (await assertLedgerChain(source)).balance,
        700
    );

    assert.equal(
        (await assertLedgerChain(destination)).balance,
        300
    );

    await assertPostedRecord(replay);
});

test('Eight identical parallel requests produce one transfer', async () => {
    const source = await createAccount({
        balance: 1000
    });
    const destination = await createAccount();

    const input = transferInput(
        source,
        destination,
        350
    );

    const results = await Promise.all(
        Array.from(
            { length: 8 },
            () => posting.postBookTransfer({
                input,
                actorId
            })
        )
    );

    const first = results[0];

    for (const result of results) {
        assert.ok(result._id.equals(first._id));
    }

    const count = await posting.transactions.transactions
        .countDocuments({
            postedBy: actorId,
            idempotencyKey: input.idempotencyKey
        });

    assert.equal(count, 1);

    assert.equal(
        (await assertLedgerChain(source)).balance,
        650
    );

    assert.equal(
        (await assertLedgerChain(destination)).balance,
        350
    );

    await assertPostedRecord(first);
});

test('Five different payloads sharing a key have one winner', async () => {
    const source = await createAccount({
        balance: 1000
    });
    const destination = await createAccount();

    const key = randomUUID();

    const results = await Promise.allSettled(
        [100, 150, 200, 250, 300].map(
            (amount) => post(
                source,
                destination,
                amount,
                key
            )
        )
    );

    const success = results.filter(
        (result) => result.status === 'fulfilled'
    );

    const failed = results.filter(
        (result) => result.status === 'rejected'
    );

    assert.equal(success.length, 1);
    assert.equal(failed.length, 4);

    for (const result of failed) {
        assert.ok(
            result.reason instanceof
                IdempotencyConflictError
        );
    }

    const amount = success[0].value.amount;

    assert.equal(
        (await assertLedgerChain(source)).balance,
        1000 - amount
    );

    assert.equal(
        (await assertLedgerChain(destination)).balance,
        amount
    );

    await assertPostedRecord(success[0].value);
});

test('Eight competing debits cannot overspend one source', async () => {
    const source = await createAccount({
        balance: 1000
    });

    const destinations = await Promise.all(
        Array.from(
            { length: 8 },
            () => createAccount()
        )
    );

    const results = await Promise.allSettled(
        destinations.map(
            (destination) =>
                post(source, destination, 300)
        )
    );

    const success = results.filter(
        (result) => result.status === 'fulfilled'
    );

    const failed = results.filter(
        (result) => result.status === 'rejected'
    );

    assert.equal(success.length, 3);
    assert.equal(failed.length, 5);

    for (const result of failed) {
        assert.ok(
            result.reason instanceof
                InsufficientBalanceError
        );
    }

    const sourceResult = await assertLedgerChain(
        source
    );

    assert.equal(sourceResult.balance, 100);
    assert.equal(sourceResult.entryCount, 3);

    let destinationTotal = 0;

    for (const destination of destinations) {
        const result = await assertLedgerChain(
            destination
        );

        destinationTotal += result.balance;
    }

    assert.equal(destinationTotal, 900);
    assert.equal(
        sourceResult.balance + destinationTotal,
        1000
    );

    for (const result of success) {
        await assertPostedRecord(result.value);
    }
});

test('Six concurrent credits initialize one destination guard', async () => {
    const sources = await Promise.all(
        Array.from(
            { length: 6 },
            () => createAccount({
                balance: 500
            })
        )
    );

    const destination = await createAccount({
        initialize: false
    });

    const records = await Promise.all(
        sources.map(
            (source) =>
                post(source, destination, 100)
        )
    );

    assert.equal(records.length, 6);

    const destinationResult =
        await assertLedgerChain(destination);

    assert.equal(destinationResult.balance, 600);
    assert.equal(destinationResult.version, 6);
    assert.equal(destinationResult.entryCount, 6);

    const guardCount =
        await posting.balances.balances.countDocuments({
            accountId: destination.id
        });

    assert.equal(guardCount, 1);

    for (const source of sources) {
        assert.equal(
            (await assertLedgerChain(source)).balance,
            400
        );
    }

    for (const record of records) {
        await assertPostedRecord(record);
    }
});

test('Opposite-direction concurrent transfers reconcile over four rounds', async () => {
    for (let round = 0; round < 4; round++) {
        const a = await createAccount({
            balance: 1000
        });

        const b = await createAccount({
            balance: 1000
        });

        const records = await Promise.all([
            post(a, b, 300),
            post(b, a, 400)
        ]);

        const resultA = await assertLedgerChain(a);
        const resultB = await assertLedgerChain(b);

        assert.equal(resultA.balance, 1100);
        assert.equal(resultB.balance, 900);

        assert.equal(resultA.entryCount, 2);
        assert.equal(resultB.entryCount, 2);

        assert.equal(
            resultA.balance + resultB.balance,
            2000
        );

        for (const record of records) {
            await assertPostedRecord(record);
        }
    }
});
