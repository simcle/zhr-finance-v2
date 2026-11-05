
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import {
    MongoClient,
    ObjectId
} from 'mongodb';

import {
    ACCOUNT_STATUS,
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

import {
    MAX_BALANCE,
    InsufficientBalanceError,
    BalanceOverflowError
} from '../src/modules/balances/balance-domain.js';

import {
    BalanceGuardRepository,
    BalanceTransactionRequiredError,
    BalanceAccountUnavailableError
} from '../src/modules/balances/balance-guard-repository.js';

import {
    LedgerRepository
} from '../src/modules/ledger/ledger-repository.js';

const PREFIX = 'zhr_finance_v2_balance_guard_test_';

let client;
let databaseName;
let database;
let balances;
let ledger;

const actorId = new ObjectId();

async function createTestAccount(
    status = ACCOUNT_STATUS.ACTIVE
) {
    const accountId = new ObjectId();

    await database.collection('physical_accounts')
        .insertOne({
            _id: accountId,
            code: `TEST-${accountId.toHexString().slice(0, 8)}`,
            name: 'Integration Test Account',
            type: 'BANK',
            status
        });

    return accountId;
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

async function initialize(accountId) {
    return runInTransaction(
        async (session) => balances.initializeZero({
            accountId,
            session
        })
    );
}

async function movement(
    accountId,
    direction,
    amount
) {
    return runInTransaction(
        async (session) => balances.applyMovement({
            accountId,
            actorId,
            direction,
            amount,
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
            'Balance integration requires local MongoDB on port 27018'
        );
    }

    databaseName = PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();

    database = client.db(databaseName);

    balances = new BalanceGuardRepository({
        client,
        databaseName
    });

    ledger = new LedgerRepository({
        client,
        databaseName
    });

    await balances.ensureIndexes();
    await ledger.ensureIndexes();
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

test('Guard mutation requires active MongoDB transaction', async () => {
    const accountId = await createTestAccount();
    const session = client.startSession();

    try {
        await assert.rejects(
            () => balances.initializeZero({
                accountId,
                session
            }),
            BalanceTransactionRequiredError
        );

        await assert.rejects(
            () => balances.applyMovement({
                accountId,
                actorId,
                direction: LEDGER_DIRECTION.IN,
                amount: 100,
                session
            }),
            BalanceTransactionRequiredError
        );
    } finally {
        await session.endSession();
    }

    assert.equal(
        await balances.balances.countDocuments({
            accountId
        }),
        0
    );
});

test('Guard initialization is zero and idempotent', async () => {
    const accountId = await createTestAccount();

    const first = await initialize(accountId);
    const second = await initialize(accountId);

    assert.equal(first.balance, 0);
    assert.equal(first.version, 0);
    assert.equal(second.balance, 0);
    assert.equal(second.version, 0);

    assert.equal(
        await balances.balances.countDocuments({
            accountId
        }),
        1
    );
});

test('Credit and debit change balance with correct sequence', async () => {
    const accountId = await createTestAccount();

    await initialize(accountId);

    const credit = await movement(
        accountId,
        LEDGER_DIRECTION.IN,
        100000
    );

    assert.equal(credit.balanceBefore, 0);
    assert.equal(credit.balanceAfter, 100000);
    assert.equal(credit.sequence, 1);

    const debit = await movement(
        accountId,
        LEDGER_DIRECTION.OUT,
        25000
    );

    assert.equal(debit.balanceBefore, 100000);
    assert.equal(debit.balanceAfter, 75000);
    assert.equal(debit.sequence, 2);

    const stored = await balances.findByAccountId(
        accountId
    );

    assert.equal(stored.balance, 75000);
    assert.equal(stored.version, 2);
    assert.ok(stored.updatedBy.equals(actorId));
});

test('Insufficient debit preserves previous balance', async () => {
    const accountId = await createTestAccount();

    await initialize(accountId);

    await movement(
        accountId,
        LEDGER_DIRECTION.IN,
        500
    );

    await assert.rejects(
        () => movement(
            accountId,
            LEDGER_DIRECTION.OUT,
            700
        ),
        InsufficientBalanceError
    );

    const stored = await balances.findByAccountId(
        accountId
    );

    assert.equal(stored.balance, 500);
    assert.equal(stored.version, 1);
});

test('Credit overflow is rejected without modifying guard', async () => {
    const accountId = await createTestAccount();

    await initialize(accountId);

    await movement(
        accountId,
        LEDGER_DIRECTION.IN,
        MAX_BALANCE
    );

    await assert.rejects(
        () => movement(
            accountId,
            LEDGER_DIRECTION.IN,
            1
        ),
        BalanceOverflowError
    );

    const stored = await balances.findByAccountId(
        accountId
    );

    assert.equal(stored.balance, MAX_BALANCE);
    assert.equal(stored.version, 1);
});

test('Forced transaction rollback restores guard', async () => {
    const accountId = await createTestAccount();

    await initialize(accountId);

    await assert.rejects(
        () => runInTransaction(async (session) => {
            await balances.applyMovement({
                accountId,
                actorId,
                direction: LEDGER_DIRECTION.IN,
                amount: 100000,
                session
            });

            throw new Error('Forced balance rollback');
        }),
        /Forced balance rollback/
    );

    const stored = await balances.findByAccountId(
        accountId
    );

    assert.equal(stored.balance, 0);
    assert.equal(stored.version, 0);
});

test('Missing or INACTIVE accounts cannot initialize guards', async () => {
    const missingId = new ObjectId();
    const inactiveId = await createTestAccount(
        ACCOUNT_STATUS.INACTIVE
    );

    for (const accountId of [
        missingId,
        inactiveId
    ]) {
        await assert.rejects(
            () => initialize(accountId),
            BalanceAccountUnavailableError
        );
    }

    for (const accountId of [missingId, inactiveId]) {
        assert.equal(
            await balances.balances.countDocuments({
                accountId
            }),
            0
        );
    }
});


test('Reinitialization never resets a nonzero balance', async () => {
    const accountId = await createTestAccount();

    await initialize(accountId);

    await movement(
        accountId,
        LEDGER_DIRECTION.IN,
        120000
    );

    const initializedAgain = await initialize(accountId);

    assert.equal(initializedAgain.balance, 120000);
    assert.equal(initializedAgain.version, 1);
});

test('Concurrent debits cannot spend the same funds twice', async () => {
    const accountId = await createTestAccount();

    await initialize(accountId);

    await movement(
        accountId,
        LEDGER_DIRECTION.IN,
        1000
    );

    const results = await Promise.allSettled([
        movement(
            accountId,
            LEDGER_DIRECTION.OUT,
            700
        ),
        movement(
            accountId,
            LEDGER_DIRECTION.OUT,
            700
        )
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

    const stored = await balances.findByAccountId(
        accountId
    );

    assert.equal(stored.balance, 300);
    assert.equal(stored.version, 2);
});

test('Guard and Ledger share atomic commit and rollback', async () => {
    const accountId = await createTestAccount();
    const committedTransactionId = new ObjectId();

    await initialize(accountId);

    await runInTransaction(async (session) => {
        const transition = await balances.applyMovement({
            accountId,
            actorId,
            direction: LEDGER_DIRECTION.IN,
            amount: 333,
            session
        });

        await ledger.append({
            input: {
                transactionId: committedTransactionId,
                accountId,
                entryNo: 1,
                direction: transition.direction,
                amount: transition.amount,
                sequence: transition.sequence,
                balanceBefore: transition.balanceBefore,
                balanceAfter: transition.balanceAfter
            },
            actorId,
            session
        });
    });

    const saved = await balances.findByAccountId(
        accountId
    );

    const committedEntries =
        await ledger.listByTransaction(
            committedTransactionId
        );

    assert.equal(saved.balance, 333);
    assert.equal(saved.version, 1);
    assert.equal(committedEntries.length, 1);
    assert.equal(committedEntries[0].sequence, 1);

    const rolledBackTransactionId = new ObjectId();

    await assert.rejects(
        () => runInTransaction(async (session) => {
            const transition =
                await balances.applyMovement({
                    accountId,
                    actorId,
                    direction: LEDGER_DIRECTION.OUT,
                    amount: 100,
                    session
                });

            await ledger.append({
                input: {
                    transactionId: rolledBackTransactionId,
                    accountId,
                    entryNo: 1,
                    direction: transition.direction,
                    amount: transition.amount,
                    sequence: transition.sequence,
                    balanceBefore: transition.balanceBefore,
                    balanceAfter: transition.balanceAfter
                },
                actorId,
                session
            });

            throw new Error('Forced ledger and guard rollback');
        }),
        /Forced ledger and guard rollback/
    );

    const finalGuard = await balances.findByAccountId(
        accountId
    );

    assert.equal(finalGuard.balance, 333);
    assert.equal(finalGuard.version, 1);

    assert.equal(
        (
            await ledger.listByTransaction(
                rolledBackTransactionId
            )
        ).length,
        0
    );
});
