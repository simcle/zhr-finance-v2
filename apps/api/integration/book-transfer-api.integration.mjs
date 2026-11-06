
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import { createApp } from '../src/app.js';

import {
    AccountRepository
} from '../src/modules/accounts/account-repository.js';

import {
    UserRepository
} from '../src/modules/auth/user-repository.js';

import {
    AuthSessionRepository
} from '../src/modules/auth/auth-session-repository.js';

import {
    loadAuthConfig
} from '../src/modules/auth/auth-config.js';

import {
    BookTransferPostingService
} from '../src/modules/transactions/book-transfer-posting-service.js';

const PREFIX = 'zhr_finance_v2_book_transfer_api_test_';
const ORIGIN = 'http://127.0.0.1:5173';
const PASSWORD = 'Secure Book Transfer Integration 2026!';
const TRANSFER_URL =
    '/api/v1/transactions/book-transfers';

let client;
let databaseName;
let database;
let accounts;
let users;
let sessions;
let bookTransfers;
let app;

const userIds = {};
const cookies = {};

function request(
    role,
    method,
    url,
    payload,
    origin = ORIGIN,
    extraHeaders = {}
) {
    const headers = { ...extraHeaders };

    if (role) {
        headers.cookie = cookies[role];
    }

    if (origin !== null) {
        headers.origin = origin;
    }

    return app.inject({
        method,
        url,
        headers,
        ...(payload === undefined ? {} : { payload })
    });
}

function transferInput(
    source,
    destination,
    amount,
    idempotencyKey = randomUUID()
) {
    return {
        sourceAccountId: source.id.toHexString(),
        destinationAccountId: destination.id.toHexString(),
        amount,
        idempotencyKey
    };
}

function post(role, input, origin = ORIGIN) {
    return request(
        role,
        'POST',
        TRANSFER_URL,
        input,
        origin
    );
}

async function createAccount({
    balance = 0,
    initializeGuard = true
} = {}) {
    const code = 'E2E-' +
        randomUUID()
            .replaceAll('-', '')
            .slice(0, 12)
            .toUpperCase();

    const response = await request(
        'ADMIN',
        'POST',
        '/api/v1/accounts',
        {
            code,
            name: `E2E Account ${code}`,
            type: 'BANK'
        }
    );

    assert.equal(
        response.statusCode,
        201,
        response.body
    );

    const id = new ObjectId(
        response.json().account.id
    );

    const version = balance > 0 ? 1 : 0;

    if (initializeGuard) {
        const now = new Date();

        // TEST DATABASE ONLY.
        // Cash In is not yet available for funding.
        // Production must never initialize balances
        // using direct database writes.
        await database.collection(
            'physical_account_balances'
        ).insertOne({
            accountId: id,
            balance,
            version,
            createdAt: now,
            updatedAt: now
        });
    }

    return {
        id,
        initialBalance: balance,
        initialVersion: initializeGuard ? version : 0
    };
}

async function balanceOf(account) {
    return bookTransfers.balances.findByAccountId(
        account.id
    );
}

async function entriesOf(account) {
    return bookTransfers.ledger.listByAccount({
        accountId: account.id,
        limit: 100
    });
}

async function countForKey(role, key) {
    return bookTransfers.transactions.transactions
        .countDocuments({
            postedBy: userIds[role],
            idempotencyKey: key
        });
}

async function assertPosted({
    role,
    input,
    response,
    source,
    destination,
    sourceBalance,
    destinationBalance
}) {
    assert.equal(
        response.statusCode,
        200,
        response.body
    );

    assert.equal(
        response.headers['cache-control'],
        'no-store'
    );

    const output = response.json().transaction;

    assert.ok(output);
    assert.match(output.id, /^[a-f0-9]{24}$/);

    assert.equal(output.type, 'BOOK_TRANSFER');
    assert.equal(output.status, 'POSTED');
    assert.equal(output.amount, input.amount);

    assert.equal(
        output.sourceAccountId,
        input.sourceAccountId
    );

    assert.equal(
        output.destinationAccountId,
        input.destinationAccountId
    );

    assert.equal(
        Object.hasOwn(output, 'postedBy'),
        false
    );

    assert.equal(
        Object.hasOwn(output, 'requestHash'),
        false
    );

    assert.equal(
        Object.hasOwn(output, 'idempotencyKey'),
        false
    );

    const stored = await bookTransfers.transactions
        .findByActorAndKey({
            actorId: userIds[role],
            idempotencyKey: input.idempotencyKey
        });

    assert.ok(stored);
    assert.equal(String(stored._id), output.id);
    assert.ok(stored.postedBy.equals(userIds[role]));

    assert.equal(
        await countForKey(role, input.idempotencyKey),
        1
    );

    const entries = await bookTransfers.ledger
        .listByTransaction(stored._id);

    assert.equal(entries.length, 2);

    assert.equal(entries[0].entryNo, 1);
    assert.equal(entries[1].entryNo, 2);

    assert.equal(entries[0].direction, 'OUT');
    assert.equal(entries[1].direction, 'IN');

    assert.equal(entries[0].amount, input.amount);
    assert.equal(entries[1].amount, input.amount);

    assert.ok(
        entries[0].accountId.equals(source.id)
    );

    assert.ok(
        entries[1].accountId.equals(destination.id)
    );

    const sourceGuard = await balanceOf(source);
    const destinationGuard = await balanceOf(destination);

    assert.equal(
        sourceGuard.balance,
        sourceBalance
    );

    assert.equal(
        destinationGuard.balance,
        destinationBalance
    );

    assert.equal(
        entries[0].balanceAfter,
        sourceBalance
    );

    assert.equal(
        entries[1].balanceAfter,
        destinationBalance
    );

    assert.equal(
        entries[0].sequence,
        sourceGuard.version
    );

    assert.equal(
        entries[1].sequence,
        destinationGuard.version
    );

    assert.equal(
        sourceGuard.balance + destinationGuard.balance,
        source.initialBalance + destination.initialBalance
    );

    return output;
}

async function assertNoPosting({
    role,
    key,
    source,
    destination
}) {
    assert.equal(
        await countForKey(role, key),
        0
    );

    const sourceGuard = await balanceOf(source);
    const destinationGuard = await balanceOf(destination);

    assert.equal(
        sourceGuard.balance,
        source.initialBalance
    );

    assert.equal(
        destinationGuard.balance,
        destination.initialBalance
    );

    assert.equal(
        (await entriesOf(source)).length,
        0
    );

    assert.equal(
        (await entriesOf(destination)).length,
        0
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
            'Book Transfer API E2E requires local MongoDB port 27018'
        );
    }

    databaseName = PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();

    database = client.db(databaseName);

    accounts = new AccountRepository({
        client,
        databaseName
    });

    users = new UserRepository({
        client,
        databaseName
    });

    sessions = new AuthSessionRepository({
        client,
        databaseName
    });

    bookTransfers = new BookTransferPostingService({
        client,
        databaseName
    });

    await accounts.ensureIndexes();
    await users.ensureIndexes();
    await sessions.ensureIndexes();
    await bookTransfers.ensureIndexes();

    for (const role of [
        'ADMIN',
        'FINANCE',
        'VIEWER'
    ]) {
        const user = await users.create({
            input: {
                email: `${role.toLowerCase()}@zhr.test`,
                password: PASSWORD,
                role
            },
            actorId: new ObjectId()
        });

        userIds[role] = user._id;
    }

    app = createApp({
        checkDatabase: async () => {
            await database.command({ ping: 1 });
        },
        auth: {
            users,
            sessions,
            authConfig: loadAuthConfig(
                'development',
                {
                    AUTH_JWT_SECRET: 'a'.repeat(64),
                    AUTH_ALLOWED_ORIGIN: ORIGIN
                }
            )
        },
        accounts,
        bookTransfers
    });

    await app.ready();

    for (const role of [
        'ADMIN',
        'FINANCE',
        'VIEWER'
    ]) {
        const response = await request(
            null,
            'POST',
            '/api/v1/auth/login',
            {
                email: `${role.toLowerCase()}@zhr.test`,
                password: PASSWORD
            }
        );

        assert.equal(
            response.statusCode,
            200,
            response.body
        );

        const setCookie = response.headers['set-cookie'];

        assert.ok(setCookie);

        cookies[role] = String(setCookie)
            .split(';')[0];
    }
});

after(async () => {
    try {
        if (app) {
            await app.close();
        }
    } finally {
        if (client) {
            try {
                if (databaseName?.startsWith(PREFIX)) {
                    await client.db(databaseName)
                        .dropDatabase();
                }
            } finally {
                await client.close();
            }
        }
    }
});

test('ADMIN HTTP posting persists transaction, guards and ledgers', async () => {
    const source = await createAccount({
        balance: 1000
    });

    const destination = await createAccount();

    const input = transferInput(
        source,
        destination,
        300
    );

    const response = await post('ADMIN', input);

    await assertPosted({
        role: 'ADMIN',
        input,
        response,
        source,
        destination,
        sourceBalance: 700,
        destinationBalance: 300
    });
});

test('FINANCE posts with its own authenticated actor ID', async () => {
    const source = await createAccount({
        balance: 750
    });

    const destination = await createAccount();

    const input = transferInput(
        source,
        destination,
        250
    );

    const response = await post('FINANCE', input);

    await assertPosted({
        role: 'FINANCE',
        input,
        response,
        source,
        destination,
        sourceBalance: 500,
        destinationBalance: 250
    });
});

test('HTTP posting initializes a missing destination balance guard', async () => {
    const source = await createAccount({
        balance: 500
    });

    const destination = await createAccount({
        initializeGuard: false
    });

    assert.equal(
        await balanceOf(destination),
        null
    );

    const input = transferInput(
        source,
        destination,
        200
    );

    const response = await post('ADMIN', input);

    await assertPosted({
        role: 'ADMIN',
        input,
        response,
        source,
        destination,
        sourceBalance: 300,
        destinationBalance: 200
    });

    assert.equal(
        (await balanceOf(destination)).version,
        1
    );
});

test('Identical HTTP retries replay one committed transaction', async () => {
    const source = await createAccount({
        balance: 1000
    });

    const destination = await createAccount();

    const input = transferInput(
        source,
        destination,
        400
    );

    const first = await post('ADMIN', input);
    const second = await post('ADMIN', input);

    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 200);

    assert.equal(
        first.json().transaction.id,
        second.json().transaction.id
    );

    await assertPosted({
        role: 'ADMIN',
        input,
        response: second,
        source,
        destination,
        sourceBalance: 600,
        destinationBalance: 400
    });

    assert.equal(
        (await entriesOf(source)).length,
        1
    );

    assert.equal(
        (await entriesOf(destination)).length,
        1
    );
});

test('Changed payload with the same key returns HTTP 409', async () => {
    const source = await createAccount({
        balance: 1000
    });

    const destination = await createAccount();

    const input = transferInput(
        source,
        destination,
        300
    );

    const original = await post('ADMIN', input);

    assert.equal(original.statusCode, 200);

    const conflict = await post('ADMIN', {
        ...input,
        amount: 301
    });

    assert.equal(conflict.statusCode, 409);

    assert.equal(
        conflict.json().error.code,
        'IDEMPOTENCY_CONFLICT'
    );

    await assertPosted({
        role: 'ADMIN',
        input,
        response: original,
        source,
        destination,
        sourceBalance: 700,
        destinationBalance: 300
    });
});

test('Insufficient balance rolls back all financial writes', async () => {
    const source = await createAccount({
        balance: 100
    });

    const destination = await createAccount();

    const input = transferInput(
        source,
        destination,
        300
    );

    const response = await post('ADMIN', input);

    assert.equal(response.statusCode, 409);

    assert.equal(
        response.json().error.code,
        'INSUFFICIENT_BALANCE'
    );

    await assertNoPosting({
        role: 'ADMIN',
        key: input.idempotencyKey,
        source,
        destination
    });
});

test('Inactive destination rolls back source debit', async () => {
    const source = await createAccount({
        balance: 1000
    });

    const destination = await createAccount();

    // Test fixture only: status has no public
    // mutation endpoint in the current baseline.
    await database.collection('physical_accounts')
        .updateOne(
            { _id: destination.id },
            { $set: { status: 'INACTIVE' } }
        );

    const input = transferInput(
        source,
        destination,
        300
    );

    const response = await post('ADMIN', input);

    assert.equal(response.statusCode, 409);

    await assertNoPosting({
        role: 'ADMIN',
        key: input.idempotencyKey,
        source,
        destination
    });
});

test('HTTP auth, RBAC and Origin guards prevent posting', async () => {
    const source = await createAccount({
        balance: 1000
    });

    const destination = await createAccount();

    const input = transferInput(
        source,
        destination,
        100
    );

    const anonymous = await post(null, input);

    assert.equal(anonymous.statusCode, 401);

    const viewer = await post('VIEWER', input);

    assert.equal(viewer.statusCode, 403);

    const missingOrigin = await post(
        'ADMIN',
        input,
        null
    );

    assert.equal(missingOrigin.statusCode, 403);

    const foreignOrigin = await post(
        'ADMIN',
        input,
        'https://example.invalid'
    );

    assert.equal(foreignOrigin.statusCode, 403);

    const bearerOnly = await request(
        null,
        'POST',
        TRANSFER_URL,
        input,
        ORIGIN,
        {
            authorization:
                `Bearer ${cookies.ADMIN.split('=')[1]}`
        }
    );

    assert.equal(bearerOnly.statusCode, 401);

    await assertNoPosting({
        role: 'ADMIN',
        key: input.idempotencyKey,
        source,
        destination
    });
});

test('Invalid and forged request fields cause no posting', async () => {
    const source = await createAccount({
        balance: 1000
    });

    const destination = await createAccount();

    const input = transferInput(
        source,
        destination,
        100
    );

    const payloads = [
        {
            ...input,
            amount: -100
        },
        {
            ...input,
            amount: '100'
        },
        {
            ...input,
            destinationAccountId:
                input.sourceAccountId
        },
        {
            ...input,
            idempotencyKey: 'invalid'
        },
        {
            ...input,
            actorId: userIds.ADMIN.toHexString()
        },
        {
            ...input,
            postedBy: userIds.VIEWER.toHexString()
        },
        {
            ...input,
            requestHash: 'forged'
        }
    ];

    for (const payload of payloads) {
        const response = await post('ADMIN', payload);

        assert.equal(
            response.statusCode,
            400,
            response.body
        );
    }

    await assertNoPosting({
        role: 'ADMIN',
        key: input.idempotencyKey,
        source,
        destination
    });
});

test('Eight simultaneous identical HTTP requests post once', async () => {
    const source = await createAccount({
        balance: 1000
    });

    const destination = await createAccount();

    const input = transferInput(
        source,
        destination,
        350
    );

    const responses = await Promise.all(
        Array.from(
            { length: 8 },
            () => post('ADMIN', input)
        )
    );

    const transactionIds = new Set();

    for (const response of responses) {
        assert.equal(
            response.statusCode,
            200,
            response.body
        );

        transactionIds.add(
            response.json().transaction.id
        );
    }

    assert.equal(transactionIds.size, 1);

    await assertPosted({
        role: 'ADMIN',
        input,
        response: responses[0],
        source,
        destination,
        sourceBalance: 650,
        destinationBalance: 350
    });

    assert.equal(
        (await entriesOf(source)).length,
        1
    );

    assert.equal(
        (await entriesOf(destination)).length,
        1
    );
});

test('Concurrent HTTP debits cannot spend beyond source balance', async () => {
    const source = await createAccount({
        balance: 700
    });

    const destinations = await Promise.all(
        Array.from(
            { length: 4 },
            () => createAccount()
        )
    );

    const inputs = destinations.map(
        (destination) =>
            transferInput(source, destination, 300)
    );

    const responses = await Promise.all(
        inputs.map((input) => post('ADMIN', input))
    );

    const successes = responses.filter(
        (response) => response.statusCode === 200
    );

    const conflicts = responses.filter(
        (response) => response.statusCode === 409
    );

    assert.equal(successes.length, 2);
    assert.equal(conflicts.length, 2);

    for (const conflict of conflicts) {
        assert.equal(
            conflict.json().error.code,
            'INSUFFICIENT_BALANCE'
        );
    }

    const sourceGuard = await balanceOf(source);

    assert.equal(sourceGuard.balance, 100);
    assert.equal(sourceGuard.version, 3);

    assert.equal(
        (await entriesOf(source)).length,
        2
    );

    let destinationTotal = 0;

    for (const destination of destinations) {
        const guard = await balanceOf(destination);

        destinationTotal += guard.balance;

        const entries = await entriesOf(destination);

        assert.equal(
            entries.length,
            guard.balance === 300 ? 1 : 0
        );
    }

    assert.equal(destinationTotal, 600);

    assert.equal(
        sourceGuard.balance + destinationTotal,
        700
    );

    assert.equal(
        await bookTransfers.transactions.transactions
            .countDocuments({
                postedBy: userIds.ADMIN,
                idempotencyKey: {
                    $in: inputs.map(
                        (input) => input.idempotencyKey
                    )
                }
            }),
        2
    );
});

test('Same idempotency key is scoped independently per actor', async () => {
    const key = randomUUID();

    const sourceA = await createAccount({
        balance: 500
    });

    const destinationA = await createAccount();

    const sourceB = await createAccount({
        balance: 500
    });

    const destinationB = await createAccount();

    const inputA = transferInput(
        sourceA,
        destinationA,
        100,
        key
    );

    const inputB = transferInput(
        sourceB,
        destinationB,
        200,
        key
    );

    const admin = await post('ADMIN', inputA);
    const finance = await post('FINANCE', inputB);

    assert.equal(admin.statusCode, 200);
    assert.equal(finance.statusCode, 200);

    assert.notEqual(
        admin.json().transaction.id,
        finance.json().transaction.id
    );

    await assertPosted({
        role: 'ADMIN',
        input: inputA,
        response: admin,
        source: sourceA,
        destination: destinationA,
        sourceBalance: 400,
        destinationBalance: 100
    });

    await assertPosted({
        role: 'FINANCE',
        input: inputB,
        response: finance,
        source: sourceB,
        destination: destinationB,
        sourceBalance: 300,
        destinationBalance: 200
    });
});
