
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    loadAuthConfig
} from '../src/modules/auth/auth-config.js';

const SECRET = 'a'.repeat(64);

test('Rejects missing JWT secret', () => {
    assert.throws(
        () => loadAuthConfig('development', {}),
        /AUTH_JWT_SECRET/
    );
});

test('Development uses local cookie configuration', () => {
    const config = loadAuthConfig('development', {
        AUTH_JWT_SECRET: SECRET
    });

    assert.equal(config.cookieName, 'zhr_session');
    assert.equal(config.secureCookie, false);
    assert.equal(config.sessionSeconds, 28800);
});

test('Production requires HTTPS origin', () => {
    assert.throws(
        () => loadAuthConfig('production', {
            AUTH_JWT_SECRET: SECRET,
            AUTH_ALLOWED_ORIGIN: 'http://example.com'
        }),
        /HTTPS/
    );
});
