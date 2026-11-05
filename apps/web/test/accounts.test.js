
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    listPhysicalAccounts,
    ACCOUNT_PAGE_SIZE
} from '../src/services/accounts.js';

import {
    ApiError
} from '../src/services/api.js';

const sampleAccount = {
    id: '507f1f77bcf86cd799439011',
    code: 'BANK-001',
    name: 'Bank BCA',
    type: 'BANK',
    status: 'ACTIVE',
    description: null,
    version: 1,
    createdAt: '2026-11-05T03:00:00.000Z',
    updatedAt: '2026-11-05T03:00:00.000Z'
};

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json'
        }
    });
}

test('Account list requests 21 records for a 20-row page', async () => {
    const originalFetch = globalThis.fetch;
    let capturedUrl;
    let capturedOptions;

    globalThis.fetch = async (url, options) => {
        capturedUrl = url;
        capturedOptions = options;

        return jsonResponse({
            items: [sampleAccount]
        });
    };

    try {
        const result = await listPhysicalAccounts();
        const url = new URL(capturedUrl, 'http://localhost');

        assert.equal(
            url.pathname,
            '/api/v1/accounts'
        );

        assert.equal(
            Number(url.searchParams.get('limit')),
            ACCOUNT_PAGE_SIZE + 1
        );

        assert.equal(
            url.searchParams.get('skip'),
            '0'
        );

        assert.equal(
            capturedOptions.credentials,
            'same-origin'
        );

        assert.equal(result.items.length, 1);
        assert.equal(result.hasNext, false);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('Account filters and pagination are sent to API', async () => {
    const originalFetch = globalThis.fetch;
    let capturedUrl;

    globalThis.fetch = async (url) => {
        capturedUrl = url;

        return jsonResponse({
            items: [sampleAccount]
        });
    };

    try {
        await listPhysicalAccounts({
            type: 'BANK',
            status: 'ACTIVE',
            page: 2
        });

        const url = new URL(capturedUrl, 'http://localhost');

        assert.equal(
            url.searchParams.get('type'),
            'BANK'
        );

        assert.equal(
            url.searchParams.get('status'),
            'ACTIVE'
        );

        assert.equal(
            url.searchParams.get('skip'),
            '40'
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('Invalid account filters are rejected', async () => {
    await assert.rejects(
        () => listPhysicalAccounts({
            type: 'CRYPTO'
        }),
        TypeError
    );

    await assert.rejects(
        () => listPhysicalAccounts({
            status: 'ARCHIVED'
        }),
        TypeError
    );
});

test('Invalid pagination is rejected', async () => {
    for (const page of [
        -1,
        0.5,
        Number.MAX_SAFE_INTEGER
    ]) {
        await assert.rejects(
            () => listPhysicalAccounts({ page }),
            RangeError
        );
    }
});

test('Malformed account API responses are rejected', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        return jsonResponse({
            items: 'invalid'
        });
    };

    try {
        await assert.rejects(
            () => listPhysicalAccounts(),
            (error) => {
                assert.ok(error instanceof ApiError);
                assert.equal(error.status, 502);

                return true;
            }
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('Expired account session preserves HTTP 401', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async () => {
        return jsonResponse({
            error: {
                code: 'UNAUTHORIZED',
                message: 'Authentication required.'
            }
        }, 401);
    };

    try {
        await assert.rejects(
            () => listPhysicalAccounts(),
            (error) => {
                assert.ok(error instanceof ApiError);
                assert.equal(error.status, 401);

                return true;
            }
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});
