
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    normalizeUserEmail,
    normalizeUserCreate,
    assertUserPassword,
    UserValidationError
} from '../src/modules/auth/user-domain.js';

import {
    hashPassword,
    verifyPassword
} from '../src/modules/auth/password.js';

const VALID_PASSWORD = 'ZHR Finance Secure 2026!';

test('Normalizes email to lowercase', () => {
    assert.equal(
        normalizeUserEmail('  ADMIN@ZHR.COM  '),
        'admin@zhr.com'
    );
});

test('Rejects invalid email', () => {
    assert.throws(
        () => normalizeUserEmail('invalid-email'),
        UserValidationError
    );
});

test('Creates normalized user input', () => {
    const result = normalizeUserCreate({
        email: 'FINANCE@ZHR.COM',
        password: VALID_PASSWORD,
        role: 'FINANCE'
    });

    assert.deepEqual(result, {
        email: 'finance@zhr.com',
        password: VALID_PASSWORD,
        role: 'FINANCE',
        status: 'ACTIVE'
    });
});

test('Rejects invalid user role', () => {
    assert.throws(
        () => normalizeUserCreate({
            email: 'user@zhr.com',
            password: VALID_PASSWORD,
            role: 'SUPERADMIN'
        }),
        UserValidationError
    );
});

test('Rejects manual user status', () => {
    assert.throws(
        () => normalizeUserCreate({
            email: 'user@zhr.com',
            password: VALID_PASSWORD,
            role: 'VIEWER',
            status: 'INACTIVE'
        }),
        UserValidationError
    );
});

test('Rejects passwordHash injection', () => {
    assert.throws(
        () => normalizeUserCreate({
            email: 'user@zhr.com',
            password: VALID_PASSWORD,
            role: 'VIEWER',
            passwordHash: 'fake-hash'
        }),
        UserValidationError
    );
});

test('Rejects short passwords', () => {
    assert.throws(
        () => assertUserPassword('123456'),
        UserValidationError
    );
});

test('Rejects whitespace-only passwords', () => {
    assert.throws(
        () => assertUserPassword('                '),
        UserValidationError
    );
});

test('Preserves password content exactly', () => {
    const password = '  Strong Password 2026  ';

    assert.equal(
        assertUserPassword(password),
        password
    );
});

test('Argon2id hashes and verifies passwords', async () => {
    const hash = await hashPassword(VALID_PASSWORD);

    assert.ok(hash.startsWith('$argon2id$'));
    assert.notEqual(hash, VALID_PASSWORD);

    assert.equal(
        await verifyPassword(hash, VALID_PASSWORD),
        true
    );

    assert.equal(
        await verifyPassword(hash, 'Incorrect Password'),
        false
    );
});

test('Rejects invalid password hashes', async () => {
    assert.equal(
        await verifyPassword('invalid-hash', VALID_PASSWORD),
        false
    );

    assert.equal(
        await verifyPassword(null, VALID_PASSWORD),
        false
    );
});
