
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia } from 'pinia';

import {
    useAuthStore
} from '../src/stores/auth.js';

function jsonResponse(data, status = 200) {
    return new Response(
        JSON.stringify(data),
        {
            status,
            headers: {
                'Content-Type': 'application/json'
            }
        }
    );
}

const TEST_USER = {
    id: '507f1f77bcf86cd799439011',
    email: 'admin@zhr.test',
    role: 'ADMIN',
    status: 'ACTIVE'
};

test('Session recovery restores authenticated user', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        return jsonResponse({
            user: TEST_USER
        });
    };

    try {
        const auth = useAuthStore(createPinia());

        const authenticated = await auth.restoreSession();

        assert.equal(authenticated, true);
        assert.equal(auth.isAuthenticated, true);
        assert.equal(auth.user.role, 'ADMIN');
        assert.equal(auth.canManageAccounts, true);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('Anonymous session is treated as guest', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        return jsonResponse({
            error: {
                code: 'UNAUTHORIZED'
            }
        }, 401);
    };

    try {
        const auth = useAuthStore(createPinia());

        assert.equal(
            await auth.restoreSession(),
            false
        );

        assert.equal(auth.isAuthenticated, false);
        assert.equal(auth.initialized, true);
        assert.equal(auth.user, null);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('Login and logout update in-memory state', async () => {
    const originalFetch = globalThis.fetch;
    const methods = [];

    globalThis.fetch = async (url, options) => {
        methods.push(options.method);

        if (url.endsWith('/login')) {
            return jsonResponse({
                user: TEST_USER
            });
        }

        if (url.endsWith('/logout')) {
            return new Response(null, {
                status: 204
            });
        }

        throw new Error('Unexpected request');
    };

    try {
        const auth = useAuthStore(createPinia());

        await auth.login({
            email: 'admin@zhr.test',
            password: 'Secure test password'
        });

        assert.equal(auth.isAuthenticated, true);

        await auth.logout();

        assert.equal(auth.isAuthenticated, false);
        assert.equal(auth.user, null);

        assert.deepEqual(methods, ['POST', 'POST']);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('Network failure does not grant access', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        throw new Error('Network unavailable');
    };

    try {
        const auth = useAuthStore(createPinia());

        assert.equal(
            await auth.restoreSession(),
            false
        );

        assert.equal(auth.isAuthenticated, false);
        assert.ok(auth.sessionError);
    } finally {
        globalThis.fetch = originalFetch;
    }
});


test('Session invalidation clears frontend identity', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        return jsonResponse({
            user: TEST_USER
        });
    };

    try {
        const auth = useAuthStore(createPinia());

        await auth.restoreSession();

        assert.equal(auth.isAuthenticated, true);

        auth.invalidateSession();

        assert.equal(auth.isAuthenticated, false);
        assert.equal(auth.user, null);
        assert.equal(auth.initialized, true);
    } finally {
        globalThis.fetch = originalFetch;
    }
});
