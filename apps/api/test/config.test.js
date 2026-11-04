import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

test('Configuration uses development defaults', () => {
    const config = loadConfig({});

    assert.equal(config.nodeEnv, 'development');
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.port, 3000);
    assert.equal(config.mongodbDatabase, 'zhr_finance_v2');
});

test('Configuration accepts valid environment', () => {
    const config = loadConfig({
        NODE_ENV: 'production',
        API_HOST: '0.0.0.0',
        API_PORT: '4000',
        MONGODB_URI: 'mongodb://localhost:27017',
        MONGODB_DATABASE: 'finance_test'
    });

    assert.equal(config.nodeEnv, 'production');
    assert.equal(config.port, 4000);
});

test('Configuration rejects invalid port', () => {
    assert.throws(
        () => loadConfig({ API_PORT: '99999' }),
        /Invalid API_PORT/
    );
});

test('Configuration rejects invalid NODE_ENV', () => {
    assert.throws(
        () => loadConfig({ NODE_ENV: 'invalid' }),
        /Invalid NODE_ENV/
    );
});