
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createRouter,
    createMemoryHistory
} from 'vue-router';

import { createPinia } from 'pinia';

import {
    installAuthGuard
} from '../src/router/auth-guard.js';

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

function createTestRouter() {
    const placeholder = {
        render() {
            return null;
        }
    };

    return createRouter({
        history: createMemoryHistory(),
        routes: [
            {
                path: '/',
                name: 'overview',
                component: placeholder,
                meta: {
                    requiresAuth: true
                }
            },
            {
                path: '/login',
                name: 'login',
                component: placeholder
            },
            {
                path: '/accounts',
                name: 'physical-accounts',
                component: placeholder,
                meta: {
                    requiresAuth: true
                }
            },
        ]
    });
}

test('Guest is redirected to login', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        return jsonResponse({
            error: {
                code: 'UNAUTHORIZED'
            }
        }, 401);
    };

    try {
        const router = createTestRouter();
        const pinia = createPinia();

        installAuthGuard(router, pinia);

        await router.push('/');

        assert.equal(
            router.currentRoute.value.name,
            'login'
        );

        assert.equal(
            router.currentRoute.value.query.redirect,
            '/'
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('Authenticated user bypasses login page', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        return jsonResponse({
            user: {
                id: '507f1f77bcf86cd799439011',
                email: 'viewer@zhr.test',
                role: 'VIEWER',
                status: 'ACTIVE'
            }
        });
    };

    try {
        const router = createTestRouter();
        const pinia = createPinia();

        installAuthGuard(router, pinia);

        await router.push('/login');

        assert.equal(
            router.currentRoute.value.name,
            'overview'
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});


test('Guest cannot access Physical Accounts route', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        return jsonResponse({
            error: {
                code: 'UNAUTHORIZED'
            }
        }, 401);
    };

    try {
        const router = createTestRouter();
        const pinia = createPinia();

        installAuthGuard(router, pinia);

        await router.push('/accounts');

        assert.equal(
            router.currentRoute.value.name,
            'login'
        );

        assert.equal(
            router.currentRoute.value.query.redirect,
            '/accounts'
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});
