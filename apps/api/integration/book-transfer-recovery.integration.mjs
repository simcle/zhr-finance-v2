
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import {
    MongoClient,
    MongoServerError,
    ObjectId
} from 'mongodb';

import {
    ACCOUNT_STATUS,
    LEDGER_DIRECTION,
    TRANSACTION_STATUS
} from '@zhr-finance/contracts';

import {
    BookTransferPostingService,
    IdempotencyConflictError
} from '../src/modules/transactions/book-transfer-posting-service.js';

const PREFIX = 'zhr_finance_v2_recovery_test_';

let client;
let databaseName;
let database;
let posting;

function makeError(label, message) {
    return new MongoServerError({
        ok: 0,
        code: label === 'TransientTransactionError'
            ? 112
            : 64,
        errmsg: message,
        errorLabels: [label]
    });
}

async function createAccount(balance = 0) {
    const accountId = new ObjectId();
    const now = new Date();

    await database.collection('physical_accounts')
        .insertOne({
            _id: accountId,
            code: `REC-${accountId.toHexString()}`,
            name: 'Recovery Test Account',
            type: 'BANK',
            status: ACCOUNT_STATUS.ACTIVE
        });

    // Test fixture only, not production initialization.
    await database.collection('physical_account_balances')
        .insertOne({
            accountId,
            balance,
            version: balance > 0 ? 1 : 0,
            createdAt: now,
            updatedAt: now
        });

    return accountId;
}

function command(source, destination, amount, key = randomUUID()) {
    return {
        sourceAccountId: source,
        destinationAccountId: destination,
        amount,
        idempotencyKey: key
    };
}

function createInjectedService({
    injectedClient = client,
    injectedLedger = posting.ledger,
    injectedTransactions = posting.transactions
} = {}) {
    return new BookTransferPostingService({
        client: injectedClient,
        databaseName,
        transactions: injectedTransactions,
        balances: posting.balances,
        ledger: injectedLedger
    });
}

function wrapSession(transform) {
    return {
        startSession() {
            const session = client.startSession();
            transform(session);
            return session;
        }
    };
}

async function assertPostedOnce({
    actorId,
    input,
    record,
    sourceBalance,
    destinationBalance
}) {
    const saved = await posting.transactions
        .findByActorAndKey({
            actorId,
            idempotencyKey: input.idempotencyKey
        });

    assert.ok(saved);
    assert.ok(saved._id.equals(record._id));
    assert.equal(saved.status, TRANSACTION_STATUS.POSTED);

    const recordCount =
        await posting.transactions.transactions
            .countDocuments({
                postedBy: actorId,
                idempotencyKey: input.idempotencyKey
            });

    assert.equal(recordCount, 1);

    const source = await posting.balances.findByAccountId(
        input.sourceAccountId
    );

    const destination =
        await posting.balances.findByAccountId(
            input.destinationAccountId
        );

    assert.equal(source.balance, sourceBalance);
    assert.equal(destination.balance, destinationBalance);

    const entries = await posting.ledger.listByTransaction(
        record._id
    );

    assert.equal(entries.length, 2);
    assert.equal(entries[0].direction, LEDGER_DIRECTION.OUT);
    assert.equal(entries[1].direction, LEDGER_DIRECTION.IN);
    assert.equal(entries[0].amount, input.amount);
    assert.equal(entries[1].amount, input.amount);

    assert.equal(entries[0].balanceAfter, sourceBalance);
    assert.equal(entries[1].balanceAfter, destinationBalance);

    assert.equal(entries[0].sequence, source.version);
    assert.equal(entries[1].sequence, destination.version);
}

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Recovery tests require local MongoDB port 27018'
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
    if (!client) return;

    try {
        if (databaseName?.startsWith(PREFIX)) {
            await client.db(databaseName).dropDatabase();
        }
    } finally {
        await client.close();
    }
});

test('Transient error retries transaction without double posting', async () => {
    const source = await createAccount(1000);
    const destination = await createAccount(0);
    const actorId = new ObjectId();
    const input = command(source, destination, 300);

    let injectedErrors = 0;

    const injectedLedger = {
        async append(args) {
            if (
                args.input.entryNo === 2 &&
                injectedErrors === 0
            ) {
                injectedErrors++;

                throw makeError(
                    'TransientTransactionError',
                    'Injected transient failure'
                );
            }

            return posting.ledger.append(args);
        }
    };

    const service = createInjectedService({
        injectedLedger
    });

    const record = await service.postBookTransfer({
        input,
        actorId
    });

    assert.equal(injectedErrors, 1);

    await assertPostedOnce({
        actorId,
        input,
        record,
        sourceBalance: 700,
        destinationBalance: 300
    });
});

test('Unknown commit result retries commit, not the transfer', async () => {
    const source = await createAccount(1000);
    const destination = await createAccount(0);
    const actorId = new ObjectId();
    const input = command(source, destination, 250);

    let injectedErrors = 0;
    let commitCalls = 0;

    const injectedClient = wrapSession((session) => {
        const originalCommit =
            session.commitTransaction.bind(session);

        session.commitTransaction = async (...args) => {
            commitCalls++;

            const result = await originalCommit(...args);

            if (injectedErrors === 0) {
                injectedErrors++;

                // The real commit succeeded, but we
                // simulate its acknowledgement being lost.
                throw makeError(
                    'UnknownTransactionCommitResult',
                    'Injected ambiguous commit acknowledgement'
                );
            }

            return result;
        };
    });

    const service = createInjectedService({
        injectedClient
    });

    const record = await service.postBookTransfer({
        input,
        actorId
    });

    assert.equal(injectedErrors, 1);
    assert.ok(commitCalls >= 2);

    await assertPostedOnce({
        actorId,
        input,
        record,
        sourceBalance: 750,
        destinationBalance: 250
    });
});

test('Escaped commit ambiguity reconciles from committed record', async () => {
    const source = await createAccount(1000);
    const destination = await createAccount(0);
    const actorId = new ObjectId();
    const input = command(source, destination, 200);

    const injectedClient = wrapSession((session) => {
        const originalWithTransaction =
            session.withTransaction.bind(session);

        session.withTransaction = async (...args) => {
            await originalWithTransaction(...args);

            // Simulate an ambiguous result that escapes
            // the driver's transaction helper.
            throw makeError(
                'UnknownTransactionCommitResult',
                'Injected lost result after successful commit'
            );
        };
    });

    const service = createInjectedService({
        injectedClient
    });

    const recovered = await service.postBookTransfer({
        input,
        actorId
    });

    await assertPostedOnce({
        actorId,
        input,
        record: recovered,
        sourceBalance: 800,
        destinationBalance: 200
    });

    const replay = await posting.postBookTransfer({
        input,
        actorId
    });

    assert.ok(recovered._id.equals(replay._id));

    await assert.rejects(
        () => posting.postBookTransfer({
            input: {
                ...input,
                amount: 201
            },
            actorId
        }),
        IdempotencyConflictError
    );

    await assertPostedOnce({
        actorId,
        input,
        record: recovered,
        sourceBalance: 800,
        destinationBalance: 200
    });
});

test('Unknown commit without durable record is not blindly reposted', async () => {
    const source = await createAccount(1000);
    const destination = await createAccount(0);
    const actorId = new ObjectId();
    const input = command(source, destination, 400);

    const injectedClient = wrapSession((session) => {
        session.withTransaction = async () => {
            // No database writes occur in this
            // deliberately injected failure.
            throw makeError(
                'UnknownTransactionCommitResult',
                'Injected unresolved commit outcome'
            );
        };
    });

    const service = createInjectedService({
        injectedClient
    });

    await assert.rejects(
        () => service.postBookTransfer({
            input,
            actorId
        }),
        (error) =>
            error.hasErrorLabel?.(
                'UnknownTransactionCommitResult'
            ) === true
    );

    assert.equal(
        await posting.transactions.transactions.countDocuments({
            postedBy: actorId,
            idempotencyKey: input.idempotencyKey
        }),
        0
    );

    assert.equal(
        (await posting.balances.findByAccountId(source))
            .balance,
        1000
    );

    assert.equal(
        (await posting.balances.findByAccountId(destination))
            .balance,
        0
    );

    // A new application request may use the SAME
    // idempotency key once connectivity is restored.
    const recovered = await posting.postBookTransfer({
        input,
        actorId
    });

    await assertPostedOnce({
        actorId,
        input,
        record: recovered,
        sourceBalance: 600,
        destinationBalance: 400
    });
});
