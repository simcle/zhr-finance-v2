
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { MongoClient, ObjectId } from 'mongodb';

import {
    ACCOUNT_STATUS,
    TRANSACTION_STATUS,
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

import {
    BookTransferPostingService,
    createBookTransferTransactionNo,
    IdempotencyConflictError
} from '../src/modules/transactions/book-transfer-posting-service.js';

import {
    InsufficientBalanceError,
    BalanceOverflowError
} from '../src/modules/balances/balance-domain.js';

import {
    BalanceAccountUnavailableError
} from '../src/modules/balances/balance-guard-repository.js';

const PREFIX = 'zhr_finance_v2_posting_test_';

let client;
let databaseName;
let database;
let posting;

function command(sourceAccountId, destinationAccountId, amount, key = randomUUID()) {
    return {
        sourceAccountId,
        destinationAccountId,
        amount,
        idempotencyKey: key
    };
}

async function createAccount({
    balance = 0,
    status = ACCOUNT_STATUS.ACTIVE,
    initialize = true
} = {}) {
    const accountId = new ObjectId();
    const now = new Date();

    await database.collection('physical_accounts').insertOne({
        _id: accountId,
        code: `TEST-${accountId.toHexString()}`,
        name: 'Posting Integration Account',
        type: 'BANK',
        status
    });

    if (initialize) {
        await database.collection('physical_account_balances')
            .insertOne({
                accountId,
                balance,
                version: balance > 0 ? 1 : 0,
                createdAt: now,
                updatedAt: now
            });
    }

    return accountId;
}

async function getBalance(accountId) {
    return posting.balances.findByAccountId(accountId);
}

async function getTransactionsForActor(actorId) {
    return posting.transactions.transactions
        .find({ postedBy: actorId })
        .toArray();
}

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Posting integration requires local MongoDB on port 27018'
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

test('Transaction number uses WIB date', () => {
    const uuid = '11111111-1111-4111-8111-111111111111';

    const beforeMidnight =
        createBookTransferTransactionNo({
            at: new Date('2026-11-05T16:59:59Z'),
            uuid
        });

    const afterMidnight =
        createBookTransferTransactionNo({
            at: new Date('2026-11-05T17:00:00Z'),
            uuid
        });

    assert.match(
        beforeMidnight,
        /^BT-20261105-[0-9A-F]{32}$/
    );

    assert.match(
        afterMidnight,
        /^BT-20261106-[0-9A-F]{32}$/
    );
});

test('Successful Book Transfer commits both guards and both ledgers', async () => {
    const source = await createAccount({ balance: 1000 });
    const destination = await createAccount({ balance: 200 });
    const actorId = new ObjectId();

    const result = await posting.postBookTransfer({
        input: command(source, destination, 300),
        actorId
    });

    assert.equal(result.status, TRANSACTION_STATUS.POSTED);
    assert.equal(result.amount, 300);
    assert.ok(result.postedBy.equals(actorId));
    assert.match(
        result.transactionNo,
        /^BT-[0-9]{8}-[0-9A-F]{32}$/
    );

    const sourceGuard = await getBalance(source);
    const destinationGuard = await getBalance(destination);

    assert.equal(sourceGuard.balance, 700);
    assert.equal(destinationGuard.balance, 500);
    assert.equal(
        sourceGuard.balance + destinationGuard.balance,
        1200
    );

    const entries = await posting.ledger.listByTransaction(
        result._id
    );

    assert.equal(entries.length, 2);
    assert.equal(entries[0].entryNo, 1);
    assert.equal(entries[0].direction, LEDGER_DIRECTION.OUT);
    assert.equal(entries[0].balanceBefore, 1000);
    assert.equal(entries[0].balanceAfter, 700);
    assert.equal(entries[0].sequence, sourceGuard.version);

    assert.equal(entries[1].entryNo, 2);
    assert.equal(entries[1].direction, LEDGER_DIRECTION.IN);
    assert.equal(entries[1].balanceBefore, 200);
    assert.equal(entries[1].balanceAfter, 500);
    assert.equal(entries[1].sequence, destinationGuard.version);
});

test('Same key and same payload replay without posting twice', async () => {
    const source = await createAccount({ balance: 1000 });
    const destination = await createAccount();
    const actorId = new ObjectId();
    const input = command(source, destination, 250);

    const first = await posting.postBookTransfer({
        input,
        actorId
    });

    const replay = await posting.postBookTransfer({
        input: {
            ...input,
            sourceAccountId: new ObjectId(source.toHexString()),
            destinationAccountId: new ObjectId(
                destination.toHexString()
            )
        },
        actorId
    });

    assert.ok(first._id.equals(replay._id));
    assert.equal(first.transactionNo, replay.transactionNo);

    assert.equal((await getBalance(source)).balance, 750);
    assert.equal((await getBalance(destination)).balance, 250);

    assert.equal(
        (await getTransactionsForActor(actorId)).length,
        1
    );

    assert.equal(
        (
            await posting.ledger.listByTransaction(first._id)
        ).length,
        2
    );
});

test('Same idempotency key with changed payload is rejected', async () => {
    const source = await createAccount({ balance: 1000 });
    const destination = await createAccount();
    const actorId = new ObjectId();
    const input = command(source, destination, 200);

    await posting.postBookTransfer({
        input,
        actorId
    });

    await assert.rejects(
        () => posting.postBookTransfer({
            input: { ...input, amount: 201 },
            actorId
        }),
        IdempotencyConflictError
    );

    assert.equal((await getBalance(source)).balance, 800);
    assert.equal((await getBalance(destination)).balance, 200);
    assert.equal(
        (await getTransactionsForActor(actorId)).length,
        1
    );
});

test('Insufficient funds roll back transaction and ledger', async () => {
    const source = await createAccount({ balance: 100 });
    const destination = await createAccount();
    const actorId = new ObjectId();

    await assert.rejects(
        () => posting.postBookTransfer({
            input: command(source, destination, 500),
            actorId
        }),
        InsufficientBalanceError
    );

    assert.equal((await getBalance(source)).balance, 100);
    assert.equal((await getBalance(destination)).balance, 0);
    assert.equal(
        (await getTransactionsForActor(actorId)).length,
        0
    );
});

test('Missing and inactive destinations roll back source debit', async () => {
    for (const destination of [
        new ObjectId(),
        await createAccount({
            status: ACCOUNT_STATUS.INACTIVE,
            initialize: false
        })
    ]) {
        const source = await createAccount({ balance: 500 });
        const actorId = new ObjectId();

        await assert.rejects(
            () => posting.postBookTransfer({
                input: command(source, destination, 100),
                actorId
            }),
            BalanceAccountUnavailableError
        );

        assert.equal((await getBalance(source)).balance, 500);
        assert.equal(
            (await getTransactionsForActor(actorId)).length,
            0
        );
    }
});

test('Destination overflow rolls back both sides', async () => {
    const source = await createAccount({ balance: 100 });
    const destination = await createAccount({
        balance: Number.MAX_SAFE_INTEGER - 1
    });
    const actorId = new ObjectId();

    await assert.rejects(
        () => posting.postBookTransfer({
            input: command(source, destination, 2),
            actorId
        }),
        BalanceOverflowError
    );

    assert.equal((await getBalance(source)).balance, 100);

    assert.equal(
        (await getBalance(destination)).balance,
        Number.MAX_SAFE_INTEGER - 1
    );

    assert.equal(
        (await getTransactionsForActor(actorId)).length,
        0
    );
});

test('Injected ledger failure rolls back all writes', async () => {
    const source = await createAccount({ balance: 1000 });
    const destination = await createAccount();
    const actorId = new ObjectId();
    const input = command(source, destination, 300);

    const failingPosting = new BookTransferPostingService({
        client,
        databaseName,
        transactions: posting.transactions,
        balances: posting.balances,
        ledger: {
            append: async (args) => {
                if (args.input.entryNo === 2) {
                    throw new Error(
                        'Injected second ledger failure'
                    );
                }

                return posting.ledger.append(args);
            }
        }
    });

    await assert.rejects(
        () => failingPosting.postBookTransfer({
            input,
            actorId
        }),
        /Injected second ledger failure/
    );

    assert.equal((await getBalance(source)).balance, 1000);
    assert.equal((await getBalance(destination)).balance, 0);
    assert.equal(
        (await getTransactionsForActor(actorId)).length,
        0
    );

    const sourceEntries = await posting.ledger.listByAccount({
        accountId: source
    });

    assert.equal(sourceEntries.length, 0);

    // Failed request may be retried with the same key.
    const successful = await posting.postBookTransfer({
        input,
        actorId
    });

    assert.equal(successful.status, TRANSACTION_STATUS.POSTED);
    assert.equal((await getBalance(source)).balance, 700);
    assert.equal((await getBalance(destination)).balance, 300);
});

test('Concurrent identical requests post exactly once', async () => {
    const source = await createAccount({ balance: 1000 });
    const destination = await createAccount();
    const actorId = new ObjectId();
    const input = command(source, destination, 400);

    const results = await Promise.all([
        posting.postBookTransfer({ input, actorId }),
        posting.postBookTransfer({ input, actorId })
    ]);

    assert.ok(results[0]._id.equals(results[1]._id));
    assert.equal((await getBalance(source)).balance, 600);
    assert.equal((await getBalance(destination)).balance, 400);

    assert.equal(
        (await getTransactionsForActor(actorId)).length,
        1
    );
});

test('Concurrent same key with different payload has one winner', async () => {
    const source = await createAccount({ balance: 1000 });
    const destination = await createAccount();
    const actorId = new ObjectId();
    const key = randomUUID();

    const results = await Promise.allSettled([
        posting.postBookTransfer({
            input: command(source, destination, 200, key),
            actorId
        }),
        posting.postBookTransfer({
            input: command(source, destination, 300, key),
            actorId
        })
    ]);

    const fulfilled = results.filter(
        (result) => result.status === 'fulfilled'
    );

    const rejected = results.filter(
        (result) => result.status === 'rejected'
    );

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    assert.ok(
        rejected[0].reason instanceof IdempotencyConflictError
    );

    const postedAmount = fulfilled[0].value.amount;

    assert.equal(
        (await getBalance(source)).balance,
        1000 - postedAmount
    );

    assert.equal(
        (await getBalance(destination)).balance,
        postedAmount
    );

    assert.equal(
        (await getTransactionsForActor(actorId)).length,
        1
    );
});

test('Concurrent different keys cannot double-spend source', async () => {
    const source = await createAccount({ balance: 1000 });
    const destinationA = await createAccount();
    const destinationB = await createAccount();
    const actorId = new ObjectId();

    const results = await Promise.allSettled([
        posting.postBookTransfer({
            input: command(source, destinationA, 700),
            actorId
        }),
        posting.postBookTransfer({
            input: command(source, destinationB, 700),
            actorId
        })
    ]);

    const fulfilled = results.filter(
        (result) => result.status === 'fulfilled'
    );

    const rejected = results.filter(
        (result) => result.status === 'rejected'
    );

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    assert.ok(
        rejected[0].reason instanceof InsufficientBalanceError
    );

    const sourceBalance = (await getBalance(source)).balance;
    const balanceA = (await getBalance(destinationA)).balance;
    const balanceB = (await getBalance(destinationB)).balance;

    assert.equal(sourceBalance, 300);
    assert.equal(balanceA + balanceB, 700);
    assert.equal(sourceBalance + balanceA + balanceB, 1000);

    assert.equal(
        (await getTransactionsForActor(actorId)).length,
        1
    );
});


test('Concurrent transfers can initialize the same destination safely', async () => {
    const sourceA = await createAccount({ balance: 500 });
    const sourceB = await createAccount({ balance: 500 });

    const destination = await createAccount({
        initialize: false
    });

    const actorId = new ObjectId();

    const results = await Promise.all([
        posting.postBookTransfer({
            input: command(sourceA, destination, 200),
            actorId
        }),
        posting.postBookTransfer({
            input: command(sourceB, destination, 300),
            actorId
        })
    ]);

    assert.equal(results.length, 2);
    assert.ok(!results[0]._id.equals(results[1]._id));

    assert.equal((await getBalance(sourceA)).balance, 300);
    assert.equal((await getBalance(sourceB)).balance, 200);

    const destinationGuard = await getBalance(destination);

    assert.equal(destinationGuard.balance, 500);
    assert.equal(destinationGuard.version, 2);

    assert.equal(
        await posting.balances.balances.countDocuments({
            accountId: destination
        }),
        1
    );

    for (const result of results) {
        const entries =
            await posting.ledger.listByTransaction(result._id);

        assert.equal(entries.length, 2);
    }
});

test('Different actors may use the same idempotency key independently', async () => {
    const source = await createAccount({ balance: 1000 });
    const destination = await createAccount();

    const key = randomUUID();
    const input = command(source, destination, 100, key);

    const actorA = new ObjectId();
    const actorB = new ObjectId();

    const first = await posting.postBookTransfer({
        input,
        actorId: actorA
    });

    const second = await posting.postBookTransfer({
        input,
        actorId: actorB
    });

    assert.ok(!first._id.equals(second._id));

    assert.equal((await getBalance(source)).balance, 800);
    assert.equal((await getBalance(destination)).balance, 200);

    assert.equal(
        (await getTransactionsForActor(actorA)).length,
        1
    );

    assert.equal(
        (await getTransactionsForActor(actorB)).length,
        1
    );
});
