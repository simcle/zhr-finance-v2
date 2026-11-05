
import test from 'node:test';
import assert from 'node:assert/strict';

import { ObjectId } from 'mongodb';

import {
    createApp
} from '../src/app.js';

import {
    hashPassword
} from '../src/modules/auth/password.js';

import {
    loadAuthConfig
} from '../src/modules/auth/auth-config.js';

test('JWT authentication lifecycle and security', async () => {
    const userId = new ObjectId();
    const password = 'Secure ZHR Password 2026!';
    const passwordHash = await hashPassword(password);

    let userStatus = 'ACTIVE';

    const sessionsStore = new Map();

    const users = {
        async findByEmailForAuth(email) {
            if (email !== 'admin@zhr.test') {
                return null;
            }

            return {
                _id: userId,
                email: 'admin@zhr.test',
                passwordHash,
                role: 'ADMIN',
                status: userStatus
            };
        },

        async findById(id) {
            if (!id.equals(userId)) {
                return null;
            }

            return {
                _id: userId,
                email: 'admin@zhr.test',
                role: 'ADMIN',
                status: userStatus
            };
        }
    };

    const sessions = {
        async create({ jti, userId, expiresAt }) {
            sessionsStore.set(jti, {
                userId,
                expiresAt,
                revoked: false
            });
        },

        async isActive({ jti, userId }) {
            const session = sessionsStore.get(jti);

            return !!session &&
                session.userId.equals(userId) &&
                !session.revoked &&
                session.expiresAt > new Date();
        },

        async revoke({ jti }) {
            const session = sessionsStore.get(jti);

            if (!session || session.revoked) {
                return false;
            }

            session.revoked = true;
            return true;
        }
    };

    const authConfig = loadAuthConfig('development', {
        AUTH_JWT_SECRET: 'a'.repeat(64),
        AUTH_ALLOWED_ORIGIN: 'http://127.0.0.1:5173'
    });

    const app = createApp({
        checkDatabase: async () => {},
        auth: {
            users,
            sessions,
            authConfig
        }
    });

    await app.ready();

    try {
        const anonymous = await app.inject({
            method: 'GET',
            url: '/api/v1/auth/me'
        });

        assert.equal(anonymous.statusCode, 401);

        const wrongPassword = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: {
                email: 'admin@zhr.test',
                password: 'Incorrect Password'
            }
        });

        assert.equal(wrongPassword.statusCode, 401);

        const wrongOrigin = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            headers: {
                origin: 'https://untrusted.example'
            },
            payload: {
                email: 'admin@zhr.test',
                password
            }
        });

        assert.equal(wrongOrigin.statusCode, 403);

        const login = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            headers: {
                origin: 'http://127.0.0.1:5173'
            },
            payload: {
                email: 'ADMIN@ZHR.TEST',
                password
            }
        });

        assert.equal(login.statusCode, 200);

        const loginBody = login.json();

        assert.equal(loginBody.user.role, 'ADMIN');
        assert.equal(loginBody.user.status, 'ACTIVE');
        assert.equal(
            Object.hasOwn(loginBody.user, 'passwordHash'),
            false
        );

        const setCookie = String(
            login.headers['set-cookie']
        );

        assert.match(setCookie, /HttpOnly/i);
        assert.match(setCookie, /SameSite=Strict/i);

        const sessionCookie = setCookie.split(';')[0];
        const token = sessionCookie.split('=')[1];

        const bearerOnly = await app.inject({
            method: 'GET',
            url: '/api/v1/auth/me',
            headers: {
                authorization: `Bearer ${token}`
            }
        });

        assert.equal(bearerOnly.statusCode, 401);

        const me = await app.inject({
            method: 'GET',
            url: '/api/v1/auth/me',
            headers: {
                cookie: sessionCookie
            }
        });

        assert.equal(me.statusCode, 200);
        assert.equal(me.json().user.email, 'admin@zhr.test');

        const logout = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/logout',
            headers: {
                cookie: sessionCookie,
                origin: 'http://127.0.0.1:5173'
            }
        });

        assert.equal(logout.statusCode, 204);

        const afterLogout = await app.inject({
            method: 'GET',
            url: '/api/v1/auth/me',
            headers: {
                cookie: sessionCookie
            }
        });

        assert.equal(afterLogout.statusCode, 401);

        const secondLogin = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: {
                email: 'admin@zhr.test',
                password
            }
        });

        assert.equal(secondLogin.statusCode, 200);

        const secondCookie = String(
            secondLogin.headers['set-cookie']
        ).split(';')[0];

        userStatus = 'INACTIVE';

        const inactiveUser = await app.inject({
            method: 'GET',
            url: '/api/v1/auth/me',
            headers: {
                cookie: secondCookie
            }
        });

        assert.equal(inactiveUser.statusCode, 401);
    } finally {
        await app.close();
    }
});
