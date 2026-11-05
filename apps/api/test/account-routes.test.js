
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';

import { createApp } from '../src/app.js';

import {
    normalizeAccountCreate,
    normalizeAccountMetadataUpdate
} from '../src/modules/accounts/account-domain.js';

import {
    AccountConflictError,
    AccountNotFoundError
} from '../src/modules/accounts/account-repository.js';

import {
    hashPassword
} from '../src/modules/auth/password.js';

import {
    loadAuthConfig
} from '../src/modules/auth/auth-config.js';

const BASE = '/api/v1/accounts';
const ORIGIN = 'http://127.0.0.1:5173';
const PASSWORD = 'Secure Account API Test 2026!';

const identities = {};
const cookies = {};
const sessionStore = new Map();
const accountStore = new Map();

let app;
let seedId;
let lastActorId;

function sendAs(role, method, url, payload, origin = ORIGIN) {
    const headers = {};

    if (role) {
        headers.cookie = cookies[role];
    }

    if (origin !== undefined) {
        headers.origin = origin;
    }

    return app.inject({
        method,
        url,
        headers,
        ...(payload === undefined ? {} : { payload })
    });
}

before(async () => {
    const passwordHash = await hashPassword(PASSWORD);

    for (const role of ['ADMIN', 'FINANCE', 'VIEWER']) {
        identities[role] = {
            _id: new ObjectId(),
            email: `${role.toLowerCase()}@zhr.test`,
            passwordHash,
            role,
            status: 'ACTIVE'
        };
    }

    const users = {
        async findByEmailForAuth(email) {
            return Object.values(identities).find(
                (user) => user.email === email
            ) || null;
        },

        async findById(id) {
            const user = Object.values(identities).find(
                (item) => item._id.equals(id)
            );

            if (!user) {
                return null;
            }

            const { passwordHash, ...safeUser } = user;

            return safeUser;
        }
    };

    const sessions = {
        async create({ jti, userId, expiresAt }) {
            sessionStore.set(jti, {
                userId,
                expiresAt,
                revoked: false
            });
        },

        async isActive({ jti, userId }) {
            const session = sessionStore.get(jti);

            return !!session &&
                session.userId.equals(userId) &&
                session.expiresAt > new Date() &&
                !session.revoked;
        },

        async revoke({ jti, userId }) {
            const session = sessionStore.get(jti);

            if (
                !session ||
                !session.userId.equals(userId) ||
                session.revoked
            ) {
                return false;
            }

            session.revoked = true;
            return true;
        }
    };

    const accounts = {
        async list({ type, status, limit, skip }) {
            return [...accountStore.values()]
                .filter(
                    (account) =>
                        (!type || account.type === type) &&
                        (!status || account.status === status)
                )
                .sort(
                    (a, b) =>
                        b.createdAt - a.createdAt ||
                        String(b._id).localeCompare(String(a._id))
                )
                .slice(skip, skip + limit);
        },

        async findById(id) {
            return accountStore.get(String(id)) || null;
        },

        async create({ input, actorId }) {
            const normalized = normalizeAccountCreate(input);

            const exists = [...accountStore.values()].some(
                (account) => account.code === normalized.code
            );

            if (exists) {
                throw new AccountConflictError(
                    'Account code already exists'
                );
            }

            const now = new Date();

            const account = {
                _id: new ObjectId(),
                ...normalized,
                version: 1,
                createdAt: now,
                updatedAt: now,
                createdBy: actorId,
                updatedBy: actorId
            };

            accountStore.set(String(account._id), account);
            lastActorId = actorId;

            return account;
        },

        async updateMetadata({
            accountId,
            changes,
            actorId
        }) {
            const patch = normalizeAccountMetadataUpdate(
                changes
            );

            const account = accountStore.get(
                String(accountId)
            );

            if (!account) {
                throw new AccountNotFoundError();
            }

            const actualChanges = Object.fromEntries(
                Object.entries(patch).filter(
                    ([key, value]) => account[key] !== value
                )
            );

            if (Object.keys(actualChanges).length === 0) {
                return account;
            }

            const updated = {
                ...account,
                ...actualChanges,
                version: account.version + 1,
                updatedAt: new Date(),
                updatedBy: actorId
            };

            accountStore.set(String(accountId), updated);
            lastActorId = actorId;

            return updated;
        }
    };

    const seed = await accounts.create({
        input: {
            code: 'BANK-001',
            name: 'Bank BCA',
            type: 'BANK'
        },
        actorId: identities.ADMIN._id
    });

    seedId = String(seed._id);

    app = createApp({
        checkDatabase: async () => {},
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
        const login = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            headers: {
                origin: ORIGIN
            },
            payload: {
                email: identities[role].email,
                password: PASSWORD
            }
        });

        assert.equal(login.statusCode, 200);

        cookies[role] = String(
            login.headers['set-cookie']
        ).split(';')[0];
    }
});

after(async () => {
    if (app) {
        await app.close();
    }
});

test('Anonymous account read returns 401', async () => {
    const response = await sendAs(null, 'GET', BASE);

    assert.equal(response.statusCode, 401);
});

test('Anonymous account creation returns 401', async () => {
    const response = await sendAs(
        null,
        'POST',
        BASE,
        {
            code: 'CASH-099',
            name: 'Anonymous Cash',
            type: 'CASH'
        }
    );

    assert.equal(response.statusCode, 401);
});

test('VIEWER can list accounts', async () => {
    const response = await sendAs(
        'VIEWER',
        'GET',
        BASE
    );

    assert.equal(response.statusCode, 200);
    assert.ok(Array.isArray(response.json().items));
});

test('VIEWER cannot create or update accounts', async () => {
    const create = await sendAs(
        'VIEWER',
        'POST',
        BASE,
        {
            code: 'CASH-098',
            name: 'Kas',
            type: 'CASH'
        }
    );

    const update = await sendAs(
        'VIEWER',
        'PATCH',
        `${BASE}/${seedId}`,
        {
            name: 'Unauthorized Update'
        }
    );

    assert.equal(create.statusCode, 403);
    assert.equal(update.statusCode, 403);
});

test('ADMIN creates account using session actorId', async () => {
    const response = await sendAs(
        'ADMIN',
        'POST',
        BASE,
        {
            code: 'CASH-002',
            name: 'Kas Cabang',
            type: 'CASH'
        }
    );

    assert.equal(response.statusCode, 201);
    assert.equal(response.json().account.status, 'ACTIVE');

    assert.equal(
        Object.hasOwn(
            response.json().account,
            'balance'
        ),
        false
    );

    assert.ok(
        lastActorId.equals(identities.ADMIN._id)
    );
});

test('FINANCE can create physical accounts', async () => {
    const response = await sendAs(
        'FINANCE',
        'POST',
        BASE,
        {
            code: 'MARKET-002',
            name: 'Shopee',
            type: 'MARKETPLACE'
        }
    );

    assert.equal(response.statusCode, 201);

    assert.ok(
        lastActorId.equals(identities.FINANCE._id)
    );
});

test('GET detail and account filtering work', async () => {
    const detail = await sendAs(
        'VIEWER',
        'GET',
        `${BASE}/${seedId}`
    );

    assert.equal(detail.statusCode, 200);
    assert.equal(detail.json().account.code, 'BANK-001');

    const list = await sendAs(
        'VIEWER',
        'GET',
        `${BASE}?type=BANK&status=ACTIVE&limit=10&skip=0`
    );

    assert.equal(list.statusCode, 200);

    assert.ok(
        list.json().items.every(
            (item) => item.type === 'BANK'
        )
    );
});

test('Duplicate account code returns 409', async () => {
    const response = await sendAs(
        'ADMIN',
        'POST',
        BASE,
        {
            code: 'bank-001',
            name: 'Duplicate BCA',
            type: 'BANK'
        }
    );

    assert.equal(response.statusCode, 409);
    assert.equal(response.json().error.code, 'CONFLICT');
});

test('CREATE rejects balance and forged actorId', async () => {
    for (const forbidden of [
        { balance: 1000000 },
        { actorId: String(identities.ADMIN._id) },
        { status: 'INACTIVE' }
    ]) {
        const response = await sendAs(
            'ADMIN',
            'POST',
            BASE,
            {
                code: 'CASH-088',
                name: 'Unauthorized Payload',
                type: 'CASH',
                ...forbidden
            }
        );

        assert.equal(response.statusCode, 400);
    }
});

test('PATCH updates metadata using session actor', async () => {
    const response = await sendAs(
        'FINANCE',
        'PATCH',
        `${BASE}/${seedId}`,
        {
            name: 'Bank BCA Utama',
            description: 'Rekening utama'
        }
    );

    assert.equal(response.statusCode, 200);
    assert.equal(
        response.json().account.name,
        'Bank BCA Utama'
    );

    assert.ok(
        lastActorId.equals(identities.FINANCE._id)
    );
});

test('PATCH rejects immutable fields and balance', async () => {
    for (const changes of [
        { code: 'BANK-999' },
        { type: 'CASH' },
        { status: 'INACTIVE' },
        { balance: 1000000 }
    ]) {
        const response = await sendAs(
            'ADMIN',
            'PATCH',
            `${BASE}/${seedId}`,
            changes
        );

        assert.equal(response.statusCode, 400);
    }
});

test('Invalid and missing account IDs are handled', async () => {
    const invalid = await sendAs(
        'VIEWER',
        'GET',
        `${BASE}/invalid-id`
    );

    assert.equal(invalid.statusCode, 400);

    const missing = await sendAs(
        'VIEWER',
        'GET',
        `${BASE}/${'f'.repeat(24)}`
    );

    assert.equal(missing.statusCode, 404);
});

test('Invalid query parameters return 400', async () => {
    for (const query of [
        '?limit=0',
        '?limit=101',
        '?type=CRYPTO',
        '?unknown=value'
    ]) {
        const response = await sendAs(
            'VIEWER',
            'GET',
            BASE + query
        );

        assert.equal(response.statusCode, 400);
    }
});

test('Write operations require matching Origin', async () => {
    const payload = {
        code: 'CASH-077',
        name: 'Kas Origin Test',
        type: 'CASH'
    };

    const noOrigin = await sendAs(
        'ADMIN',
        'POST',
        BASE,
        payload,
        undefined
    );

    const invalidOrigin = await sendAs(
        'ADMIN',
        'POST',
        BASE,
        payload,
        'https://untrusted.example'
    );

    // sendAs defaults to ORIGIN; explicitly test without
    // the header using a direct request.
    const missingOrigin = await app.inject({
        method: 'POST',
        url: BASE,
        headers: {
            cookie: cookies.ADMIN
        },
        payload
    });

    assert.equal(noOrigin.statusCode, 201);
    assert.equal(invalidOrigin.statusCode, 403);
    assert.equal(missingOrigin.statusCode, 403);
});
