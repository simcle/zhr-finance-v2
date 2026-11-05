
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import {
    createHash,
    randomUUID
} from 'node:crypto';

import {
    MongoClient,
    ObjectId
} from 'mongodb';

import { createApp } from '../src/app.js';

import {
    UserRepository
} from '../src/modules/auth/user-repository.js';

import {
    AuthSessionRepository,
    generateSessionId
} from '../src/modules/auth/auth-session-repository.js';

import {
    loadAuthConfig
} from '../src/modules/auth/auth-config.js';

const PASSWORD = 'Secure ZHR Integration 2026!';
const TEST_PREFIX = 'zhr_finance_v2_auth_session_test_';

let client;
let databaseName;
let users;
let sessions;
let app;
let testUser;

function sessionHash(jti) {
    return createHash('sha256')
        .update(jti)
        .digest('hex');
}

before(async () => {
    if (!process.env.MONGODB_URI) {
        throw new Error(
            'MONGODB_URI is required for integration tests'
        );
    }

    client = new MongoClient(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();

    databaseName = TEST_PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    users = new UserRepository({
        client,
        databaseName
    });

    sessions = new AuthSessionRepository({
        client,
        databaseName
    });

    await users.ensureIndexes();
    await sessions.ensureIndexes();

    testUser = await users.create({
        input: {
            email: 'admin@zhr.test',
            password: PASSWORD,
            role: 'ADMIN'
        },
        actorId: new ObjectId()
    });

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
                    AUTH_ALLOWED_ORIGIN:
                        'http://127.0.0.1:5173'
                }
            )
        }
    });

    await app.ready();
});

after(async () => {
    try {
        if (app) {
            await app.close();
        }

        if (
            client &&
            databaseName?.startsWith(TEST_PREFIX)
        ) {
            await client.db(databaseName).dropDatabase();
        }
    } finally {
        if (client) {
            await client.close();
        }
    }
});

test('MongoDB session TTL index is configured', async () => {
    const indexes = await sessions.sessions
        .listIndexes()
        .toArray();

    const ttlIndex = indexes.find(
        (index) =>
            index.name === 'idx_auth_sessions_expiry'
    );

    assert.ok(ttlIndex);
    assert.deepEqual(ttlIndex.key, { expiresAt: 1 });
    assert.equal(ttlIndex.expireAfterSeconds, 0);
});

test('Session is stored hashed and recognized as active', async () => {
    const jti = generateSessionId();

    await sessions.create({
        jti,
        userId: testUser._id,
        expiresAt: new Date(Date.now() + 3600000)
    });

    const stored = await sessions.sessions.findOne({
        _id: sessionHash(jti)
    });

    assert.ok(stored);
    assert.notEqual(stored._id, jti);
    assert.equal(stored.revokedAt, null);

    assert.equal(
        await sessions.isActive({
            jti,
            userId: testUser._id
        }),
        true
    );

    assert.equal(
        await sessions.isActive({
            jti: generateSessionId(),
            userId: testUser._id
        }),
        false
    );
});

test('Revoked session cannot be reused', async () => {
    const jti = generateSessionId();

    await sessions.create({
        jti,
        userId: testUser._id,
        expiresAt: new Date(Date.now() + 3600000)
    });

    assert.equal(
        await sessions.revoke({
            jti,
            userId: testUser._id
        }),
        true
    );

    assert.equal(
        await sessions.isActive({
            jti,
            userId: testUser._id
        }),
        false
    );

    assert.equal(
        await sessions.revoke({
            jti,
            userId: testUser._id
        }),
        false
    );
});

test('Expired MongoDB session is rejected', async () => {
    const jti = generateSessionId();

    await sessions.create({
        jti,
        userId: testUser._id,
        expiresAt: new Date(Date.now() + 3600000)
    });

    await sessions.sessions.updateOne(
        {
            _id: sessionHash(jti)
        },
        {
            $set: {
                expiresAt: new Date(
                    Date.now() - 60000
                )
            }
        }
    );

    assert.equal(
        await sessions.isActive({
            jti,
            userId: testUser._id
        }),
        false
    );
});

test('Real MongoDB login, me, logout and inactive user', async () => {
    const login = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: {
            origin: 'http://127.0.0.1:5173'
        },
        payload: {
            email: 'admin@zhr.test',
            password: PASSWORD
        }
    });

    assert.equal(login.statusCode, 200);
    assert.equal(login.json().user.role, 'ADMIN');

    const cookie = String(
        login.headers['set-cookie']
    ).split(';')[0];

    const me = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: {
            cookie
        }
    });

    assert.equal(me.statusCode, 200);
    assert.equal(
        me.json().user.email,
        'admin@zhr.test'
    );

    const logout = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: {
            cookie,
            origin: 'http://127.0.0.1:5173'
        }
    });

    assert.equal(logout.statusCode, 204);

    const afterLogout = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: {
            cookie
        }
    });

    assert.equal(afterLogout.statusCode, 401);

    const secondLogin = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {
            email: 'admin@zhr.test',
            password: PASSWORD
        }
    });

    assert.equal(secondLogin.statusCode, 200);

    const secondCookie = String(
        secondLogin.headers['set-cookie']
    ).split(';')[0];

    await users.users.updateOne(
        {
            _id: testUser._id
        },
        {
            $set: {
                status: 'INACTIVE'
            }
        }
    );

    const inactiveResponse = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: {
            cookie: secondCookie
        }
    });

    assert.equal(inactiveResponse.statusCode, 401);
});
