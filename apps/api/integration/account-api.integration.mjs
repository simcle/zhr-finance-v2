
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

const PREFIX = 'zhr_finance_v2_account_api_test_';
const BASE = '/api/v1/accounts';
const ORIGIN = 'http://127.0.0.1:5173';
const PASSWORD = 'Secure Account Integration 2026!';

let client;
let databaseName;
let accounts;
let users;
let sessions;
let app;
let accountId;

const userIds = {};
const cookies = {};

async function request(
    role,
    method,
    path = '',
    payload,
    origin = ORIGIN
) {
    const headers = {};

    if (role) {
        headers.cookie = cookies[role];
    }

    if (origin !== null) {
        headers.origin = origin;
    }

    return app.inject({
        method,
        url: BASE + path,
        headers,
        ...(payload === undefined ? {} : { payload })
    });
}

before(async () => {
    if (
        !process.env.MONGODB_URI ||
        process.env.NODE_ENV === 'production'
    ) {
        throw new Error(
            'Development MongoDB URI is required'
        );
    }

    databaseName = PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    client = new MongoClient(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();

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

    await accounts.ensureIndexes();
    await users.ensureIndexes();
    await sessions.ensureIndexes();

    for (const role of ['ADMIN', 'FINANCE', 'VIEWER']) {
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
            await client.db(databaseName).command({
                ping: 1
            });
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
        accounts
    });

    await app.ready();

    for (const role of ['ADMIN', 'FINANCE', 'VIEWER']) {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            headers: {
                origin: ORIGIN
            },
            payload: {
                email: `${role.toLowerCase()}@zhr.test`,
                password: PASSWORD
            }
        });

        assert.equal(response.statusCode, 200);

        cookies[role] = String(
            response.headers['set-cookie']
        ).split(';')[0];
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

test('Anonymous access is denied and VIEWER is read-only', async () => {
    const anonymous = await request(
        null,
        'GET'
    );

    assert.equal(anonymous.statusCode, 401);

    const viewerRead = await request(
        'VIEWER',
        'GET'
    );

    assert.equal(viewerRead.statusCode, 200);

    const viewerWrite = await request(
        'VIEWER',
        'POST',
        '',
        {
            code: 'CASH-001',
            name: 'Kas Toko',
            type: 'CASH'
        }
    );

    assert.equal(viewerWrite.statusCode, 403);

    assert.equal(
        await accounts.accounts.countDocuments(),
        0
    );
});

test('ADMIN creates account with atomic MongoDB audit', async () => {
    const response = await request(
        'ADMIN',
        'POST',
        '',
        {
            code: 'bank-001',
            name: 'Bank BCA',
            type: 'BANK'
        }
    );

    assert.equal(response.statusCode, 201);

    const result = response.json().account;
    accountId = result.id;

    assert.equal(result.code, 'BANK-001');
    assert.equal(result.status, 'ACTIVE');
    assert.equal(result.version, 1);
    assert.equal(
        Object.hasOwn(result, 'balance'),
        false
    );

    const saved = await accounts.accounts.findOne({
        _id: new ObjectId(accountId)
    });

    assert.ok(saved);
    assert.equal(saved.code, 'BANK-001');
    assert.ok(saved.createdBy.equals(userIds.ADMIN));
    assert.equal(
        Object.hasOwn(saved, 'balance'),
        false
    );

    const audits = await accounts.audits.find({
        accountId: saved._id
    }).toArray();

    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, 'ACCOUNT_CREATED');
    assert.ok(audits[0].actorId.equals(userIds.ADMIN));
});

test('Duplicate codes and forbidden CREATE fields are rejected', async () => {
    const duplicate = await request(
        'ADMIN',
        'POST',
        '',
        {
            code: 'BANK-001',
            name: 'Duplicate Bank',
            type: 'BANK'
        }
    );

    assert.equal(duplicate.statusCode, 409);

    for (const forbidden of [
        { balance: 1000000 },
        { actorId: String(userIds.ADMIN) },
        { status: 'INACTIVE' }
    ]) {
        const response = await request(
            'ADMIN',
            'POST',
            '',
            {
                code: 'CASH-099',
                name: 'Invalid Account',
                type: 'CASH',
                ...forbidden
            }
        );

        assert.equal(response.statusCode, 400);
    }

    assert.equal(
        await accounts.accounts.countDocuments(),
        1
    );

    assert.equal(
        await accounts.audits.countDocuments(),
        1
    );
});

test('FINANCE updates metadata with versioned audit', async () => {
    const response = await request(
        'FINANCE',
        'PATCH',
        `/${accountId}`,
        {
            name: 'Bank BCA Utama',
            description: 'Rekening utama'
        }
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().account.version, 2);

    const saved = await accounts.findById(
        new ObjectId(accountId)
    );

    assert.equal(saved.name, 'Bank BCA Utama');
    assert.equal(saved.type, 'BANK');
    assert.equal(saved.code, 'BANK-001');
    assert.ok(saved.updatedBy.equals(userIds.FINANCE));

    const audits = await accounts.audits.find({
        accountId: saved._id
    }).toArray();

    assert.equal(audits.length, 2);

    const updateAudit = audits.find(
        (item) =>
            item.action === 'ACCOUNT_METADATA_UPDATED'
    );

    assert.ok(updateAudit);
    assert.equal(updateAudit.before.version, 1);
    assert.equal(updateAudit.after.version, 2);
    assert.ok(
        updateAudit.actorId.equals(userIds.FINANCE)
    );
});

test('No-op and immutable PATCH do not change records', async () => {
    const noOp = await request(
        'FINANCE',
        'PATCH',
        `/${accountId}`,
        {
            name: 'Bank BCA Utama'
        }
    );

    assert.equal(noOp.statusCode, 200);
    assert.equal(noOp.json().account.version, 2);

    for (const changes of [
        { code: 'BANK-999' },
        { type: 'CASH' },
        { balance: 999999 },
        { status: 'INACTIVE' }
    ]) {
        const response = await request(
            'ADMIN',
            'PATCH',
            `/${accountId}`,
            changes
        );

        assert.equal(response.statusCode, 400);
    }

    assert.equal(
        await accounts.audits.countDocuments({
            accountId: new ObjectId(accountId)
        }),
        2
    );
});

test('GET detail, filtering and error responses work', async () => {
    const detail = await request(
        'VIEWER',
        'GET',
        `/${accountId}`
    );

    assert.equal(detail.statusCode, 200);
    assert.equal(
        detail.json().account.code,
        'BANK-001'
    );

    const list = await request(
        'VIEWER',
        'GET',
        '?type=BANK&status=ACTIVE&limit=10&skip=0'
    );

    assert.equal(list.statusCode, 200);
    assert.equal(list.json().items.length, 1);

    const invalidId = await request(
        'VIEWER',
        'GET',
        '/invalid-id'
    );

    assert.equal(invalidId.statusCode, 400);

    const missing = await request(
        'VIEWER',
        'GET',
        `/${'f'.repeat(24)}`
    );

    assert.equal(missing.statusCode, 404);

    const invalidQuery = await request(
        'VIEWER',
        'GET',
        '?limit=101'
    );

    assert.equal(invalidQuery.statusCode, 400);
});

test('Account mutations reject missing or untrusted Origin', async () => {
    const payload = {
        code: 'CASH-077',
        name: 'Kas Origin Test',
        type: 'CASH'
    };

    const missingOrigin = await request(
        'ADMIN',
        'POST',
        '',
        payload,
        null
    );

    const untrustedOrigin = await request(
        'ADMIN',
        'POST',
        '',
        payload,
        'https://untrusted.example'
    );

    assert.equal(missingOrigin.statusCode, 403);
    assert.equal(untrustedOrigin.statusCode, 403);

    assert.equal(
        await accounts.accounts.countDocuments(),
        1
    );
});

test('Role and ACTIVE status changes apply immediately', async () => {
    const financeId = userIds.FINANCE;

    try {
        await users.users.updateOne(
            { _id: financeId },
            {
                $set: {
                    role: 'VIEWER'
                }
            }
        );

        const forbidden = await request(
            'FINANCE',
            'PATCH',
            `/${accountId}`,
            { name: 'Unauthorized Change' }
        );

        assert.equal(forbidden.statusCode, 403);

        await users.users.updateOne(
            { _id: financeId },
            {
                $set: {
                    role: 'FINANCE',
                    status: 'INACTIVE'
                }
            }
        );

        const inactive = await request(
            'FINANCE',
            'GET'
        );

        assert.equal(inactive.statusCode, 401);
    } finally {
        await users.users.updateOne(
            { _id: financeId },
            {
                $set: {
                    role: 'FINANCE',
                    status: 'ACTIVE'
                }
            }
        );
    }
});

test('Logout revokes MongoDB session for Account API', async () => {
    const logout = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: {
            cookie: cookies.ADMIN,
            origin: ORIGIN
        }
    });

    assert.equal(logout.statusCode, 204);

    const afterLogout = await request(
        'ADMIN',
        'GET'
    );

    assert.equal(afterLogout.statusCode, 401);

    const revoked = await sessions.sessions.countDocuments({
        userId: userIds.ADMIN,
        revokedAt: { $ne: null }
    });

    assert.equal(revoked, 1);
});
