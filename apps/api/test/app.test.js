import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

test('GET /health returns healthy status', async (t) => {
    const app = createApp();

    t.after(() => app.close());

    const response = await app.inject({
        method: 'GET',
        url: '/health'
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().status, 'ok');
    assert.equal(response.json().service, 'zhr-finance-v2-api');
});

test('GET /ready returns 200 when database is ready', async (t) => {
    const app = createApp({
        checkDatabase: async () => true
    });

    t.after(() => app.close());

    const response = await app.inject({
        method: 'GET',
        url: '/ready'
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().database, 'ready');
});

test('GET /ready returns 503 when database is unavailable', async (t) => {
    const app = createApp({
        checkDatabase: async () => {
            throw new Error('MongoDB unavailable');
        }
    });

    t.after(() => app.close());

    const response = await app.inject({
        method: 'GET',
        url: '/ready'
    });

    assert.equal(response.statusCode, 503);
    assert.equal(response.json().database, 'unavailable');
});

test('Unknown route returns standardized 404', async (t) => {
    const app = createApp();

    t.after(() => app.close());

    const response = await app.inject({
        method: 'GET',
        url: '/unknown'
    });

    assert.equal(response.statusCode, 404);
    assert.equal(response.json().error.code, 'NOT_FOUND');
    assert.ok(response.json().error.requestId);
});