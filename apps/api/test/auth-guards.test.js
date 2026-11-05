
import test, {
    before,
    after
} from 'node:test';

import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';

import { createApp } from '../src/app.js';

import {
    createAuthGuards
} from '../src/modules/auth/auth-guards.js';

import {
    hashPassword
} from '../src/modules/auth/password.js';

import {
    loadAuthConfig
} from '../src/modules/auth/auth-config.js';

const PASSWORD = 'Secure RBAC Testing Password 2026!';

const ORIGIN = 'http://127.0.0.1:5173';
const PREFIX = '/api/v1/_rbac_probe';

let app;
let guards;

const usersByEmail = new Map();
const sessionStore = new Map();
const cookies = {};

const identities = {
    ADMIN: 'admin@zhr.test',
    FINANCE: 'finance@zhr.test',
    VIEWER: 'viewer@zhr.test'
};

function requestAs(role, path, method = 'GET') {
    return app.inject({
        method,
        url: PREFIX + path,
        headers: {
            cookie: cookies[role],
            origin: ORIGIN
        }
    });
}

before(async () => {
    const passwordHash = await hashPassword(PASSWORD);

    for (const [role, email] of Object.entries(identities)) {
        usersByEmail.set(email, {
            _id: new ObjectId(),
            email,
            passwordHash,
            role,
            status: 'ACTIVE'
        });
    }

    const users = {
        async findByEmailForAuth(email) {
            return usersByEmail.get(email) || null;
        },

        async findById(userId) {
            const user = [...usersByEmail.values()].find(
                (item) => item._id.equals(userId)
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

    guards = createAuthGuards({
        users,
        sessions
    });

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
        }
    });

    // Test-only routes. These are never registered in
    // the actual production application.
    app.register(async function rbacProbeRoutes(scope) {
        scope.get('/read', {
            preHandler: [
                guards.requireAuth,
                guards.authorizeRoles(
                    'ADMIN',
                    'FINANCE',
                    'VIEWER'
                )
            ]
        }, async () => ({
            success: true
        }));

        scope.post('/write', {
            preHandler: [
                guards.requireAuth,
                guards.authorizeRoles(
                    'ADMIN',
                    'FINANCE'
                )
            ]
        }, async () => ({
            success: true
        }));

        scope.get('/admin-only', {
            preHandler: [
                guards.requireAuth,
                guards.authorizeRoles('ADMIN')
            ]
        }, async () => ({
            success: true
        }));
    }, {
        prefix: PREFIX
    });

    await app.ready();

    for (const [role, email] of Object.entries(identities)) {
        const login = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            headers: {
                origin: ORIGIN
            },
            payload: {
                email,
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

test('Anonymous users receive 401', async () => {
    const response = await app.inject({
        method: 'GET',
        url: PREFIX + '/read'
    });

    assert.equal(response.statusCode, 401);
    assert.equal(response.json().error.code, 'UNAUTHORIZED');
});

test('Bearer token without cookie is rejected', async () => {
    const token = cookies.ADMIN.split('=')[1];

    const response = await app.inject({
        method: 'GET',
        url: PREFIX + '/read',
        headers: {
            authorization: `Bearer ${token}`
        }
    });

    assert.equal(response.statusCode, 401);
});

test('ADMIN can read, write and access admin-only routes', async () => {
    assert.equal(
        (await requestAs('ADMIN', '/read')).statusCode,
        200
    );

    assert.equal(
        (await requestAs('ADMIN', '/write', 'POST')).statusCode,
        200
    );

    assert.equal(
        (await requestAs('ADMIN', '/admin-only')).statusCode,
        200
    );
});

test('FINANCE can read and write but not access admin-only routes', async () => {
    assert.equal(
        (await requestAs('FINANCE', '/read')).statusCode,
        200
    );

    assert.equal(
        (await requestAs('FINANCE', '/write', 'POST')).statusCode,
        200
    );

    const forbidden = await requestAs(
        'FINANCE',
        '/admin-only'
    );

    assert.equal(forbidden.statusCode, 403);
    assert.equal(forbidden.json().error.code, 'FORBIDDEN');
});

test('VIEWER can read but cannot write', async () => {
    assert.equal(
        (await requestAs('VIEWER', '/read')).statusCode,
        200
    );

    const forbidden = await requestAs(
        'VIEWER',
        '/write',
        'POST'
    );

    assert.equal(forbidden.statusCode, 403);
    assert.equal(forbidden.json().error.code, 'FORBIDDEN');
});

test('Role changes apply immediately without new JWT', async () => {
    const user = usersByEmail.get(identities.VIEWER);

    try {
        user.role = 'FINANCE';

        assert.equal(
            (await requestAs(
                'VIEWER',
                '/write',
                'POST'
            )).statusCode,
            200
        );

        user.role = 'VIEWER';

        assert.equal(
            (await requestAs(
                'VIEWER',
                '/write',
                'POST'
            )).statusCode,
            403
        );
    } finally {
        user.role = 'VIEWER';
    }
});

test('Unknown role fails closed with 403', async () => {
    const user = usersByEmail.get(identities.VIEWER);

    try {
        user.role = 'SUPERADMIN';

        const response = await requestAs(
            'VIEWER',
            '/read'
        );

        assert.equal(response.statusCode, 403);
    } finally {
        user.role = 'VIEWER';
    }
});

test('INACTIVE user receives 401 even with valid session', async () => {
    const user = usersByEmail.get(identities.FINANCE);

    try {
        user.status = 'INACTIVE';

        const response = await requestAs(
            'FINANCE',
            '/read'
        );

        assert.equal(response.statusCode, 401);
    } finally {
        user.status = 'ACTIVE';
    }
});

test('Revoked session cannot access protected routes', async () => {
    const adminId = usersByEmail.get(
        identities.ADMIN
    )._id;

    const session = [...sessionStore.values()].find(
        (item) => item.userId.equals(adminId)
    );

    assert.ok(session);

    session.revoked = true;

    const response = await requestAs(
        'ADMIN',
        '/read'
    );

    assert.equal(response.statusCode, 401);
});

test('RBAC rejects invalid role configurations', () => {
    assert.throws(
        () => guards.authorizeRoles(),
        /RBAC/
    );

    assert.throws(
        () => guards.authorizeRoles('SUPERADMIN'),
        /RBAC/
    );
});