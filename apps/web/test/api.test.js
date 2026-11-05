
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    apiRequest,
    ApiError
} from '../src/services/api.js';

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

test('GET requests use same-origin credentials', async () => {
    const originalFetch = globalThis.fetch;
    let captured;

    globalThis.fetch = async (url, options) => {
        captured = { url, options };

        return jsonResponse({
            user: { email: 'admin@zhr.test' }
        });
    };

    try {
        await apiRequest('/api/v1/auth/me');

        assert.equal(
            captured.url,
            '/api/v1/auth/me'
        );

        assert.equal(
            captured.options.credentials,
            'same-origin'
        );

        assert.equal(
            captured.options.cache,
            'no-store'
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('POST requests serialize JSON payload', async () => {
    const originalFetch = globalThis.fetch;
    let captured;

    globalThis.fetch = async (url, options) => {
        captured = options;

        return jsonResponse({ success: true });
    };

    try {
        await apiRequest('/api/v1/auth/login', {
            method: 'POST',
            body: {
                email: 'admin@zhr.test',
                password: 'test-password'
            }
        });

        assert.equal(captured.method, 'POST');

        assert.equal(
            captured.headers['Content-Type'],
            'application/json'
        );

        assert.equal(
            JSON.parse(captured.body).email,
            'admin@zhr.test'
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('API client preserves HTTP error status', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        return jsonResponse(
            {
                error: {
                    code: 'UNAUTHORIZED',
                    message: 'Authentication required.'
                }
            },
            401
        );
    };

    try {
        await assert.rejects(
            () => apiRequest('/api/v1/auth/me'),
            (error) => {
                assert.ok(error instanceof ApiError);
                assert.equal(error.status, 401);
                assert.equal(error.code, 'UNAUTHORIZED');

                return true;
            }
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('API client handles 204 No Content', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        return new Response(null, {
            status: 204
        });
    };

    try {
        const result = await apiRequest(
            '/api/v1/auth/logout',
            {
                method: 'POST'
            }
        );

        assert.equal(result, null);
    } finally {
        globalThis.fetch = originalFetch;
    }
});
