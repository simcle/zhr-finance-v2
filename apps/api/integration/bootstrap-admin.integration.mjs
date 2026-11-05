
import test from 'node:test';
import assert from 'node:assert/strict';

import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    bootstrapInitialAdmin,
    AdminBootstrapBlockedError
} from '../src/modules/auth/bootstrap-admin.js';

import {
    verifyPassword
} from '../src/modules/auth/password.js';

const PREFIX = 'zhr_finance_v2_bootstrap_test_';
const PASSWORD = 'Secure Bootstrap Test 2026!';

function testDatabaseName() {
    return PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);
}

test('Creates one ADMIN with atomic audit and bootstrap marker', async () => {
    if (!process.env.MONGODB_URI) {
        throw new Error('MONGODB_URI is required');
    }

    const client = new MongoClient(
        process.env.MONGODB_URI
    );

    const databaseName = testDatabaseName();

    try {
        await client.connect();

        const first = await bootstrapInitialAdmin({
            client,
            databaseName,
            email: '  ADMIN@ZHR.TEST  ',
            password: PASSWORD
        });

        assert.equal(first.email, 'admin@zhr.test');
        assert.equal(first.role, 'ADMIN');
        assert.equal(first.status, 'ACTIVE');

        const database = client.db(databaseName);

        const user = await database
            .collection('auth_users')
            .findOne({
                email: 'admin@zhr.test'
            });

        assert.ok(user);
        assert.ok(user.passwordHash.startsWith('$argon2id$'));
        assert.equal(
            await verifyPassword(user.passwordHash, PASSWORD),
            true
        );

        const audit = await database
            .collection('auth_user_audits')
            .findOne({
                userId: user._id
            });

        assert.equal(
            audit.action,
            'INITIAL_ADMIN_BOOTSTRAPPED'
        );
        assert.equal(
            audit.actorType,
            'SYSTEM_BOOTSTRAP'
        );
        assert.equal(
            Object.hasOwn(audit, 'passwordHash'),
            false
        );
        assert.equal(
            JSON.stringify(audit).includes(PASSWORD),
            false
        );

        const marker = await database
            .collection('auth_bootstrap')
            .findOne({
                _id: 'INITIAL_ADMIN'
            });

        assert.ok(marker);
        assert.equal(
            String(marker.userId),
            String(user._id)
        );

        await assert.rejects(
            () => bootstrapInitialAdmin({
                client,
                databaseName,
                email: 'second@zhr.test',
                password: PASSWORD
            }),
            AdminBootstrapBlockedError
        );

        assert.equal(
            await database.collection('auth_users')
                .countDocuments(),
            1
        );

        assert.equal(
            await database.collection('auth_user_audits')
                .countDocuments(),
            1
        );
    } finally {
        if (databaseName.startsWith(PREFIX)) {
            await client.db(databaseName).dropDatabase();
        }

        await client.close();
    }
});

test('Rejects bootstrap when users already exist', async () => {
    if (!process.env.MONGODB_URI) {
        throw new Error('MONGODB_URI is required');
    }

    const client = new MongoClient(
        process.env.MONGODB_URI
    );

    const databaseName = testDatabaseName();

    try {
        await client.connect();

        const database = client.db(databaseName);

        await database.collection('auth_users').insertOne({
            _id: new ObjectId(),
            email: 'existing@zhr.test',
            role: 'VIEWER',
            status: 'ACTIVE'
        });

        await assert.rejects(
            () => bootstrapInitialAdmin({
                client,
                databaseName,
                email: 'admin@zhr.test',
                password: PASSWORD
            }),
            AdminBootstrapBlockedError
        );

        assert.equal(
            await database.collection('auth_users')
                .countDocuments(),
            1
        );

        assert.equal(
            await database.collection('auth_bootstrap')
                .countDocuments(),
            0
        );
    } finally {
        if (databaseName.startsWith(PREFIX)) {
            await client.db(databaseName).dropDatabase();
        }

        await client.close();
    }
});
