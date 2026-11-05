
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    UserRepository,
    UserConflictError
} from '../src/modules/auth/user-repository.js';

import {
    UserValidationError
} from '../src/modules/auth/user-domain.js';

import {
    verifyPassword
} from '../src/modules/auth/password.js';

const PASSWORD = 'Secure ZHR Password 2026!';
const actorId = new ObjectId();

let client;
let databaseName;
let repository;

function createInput(email, role = 'VIEWER') {
    return {
        email,
        password: PASSWORD,
        role
    };
}

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (!uri) {
        throw new Error(
            'MONGODB_URI is required for integration tests'
        );
    }

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();

    databaseName = (
        'zhr_finance_v2_auth_test_' +
        randomUUID().replaceAll('-', '').slice(0, 16)
    );

    repository = new UserRepository({
        client,
        databaseName
    });

    await repository.ensureIndexes();
});

after(async () => {
    try {
        if (
            client &&
            databaseName?.startsWith(
                'zhr_finance_v2_auth_test_'
            )
        ) {
            await client.db(databaseName).dropDatabase();
        }
    } finally {
        if (client) {
            await client.close();
        }
    }
});

test('Creates user with hashed password and safe audit', async () => {
    const user = await repository.create({
        input: createInput(
            '  ADMIN@ZHR.TEST  ',
            'ADMIN'
        ),
        actorId
    });

    assert.equal(user.email, 'admin@zhr.test');
    assert.equal(user.role, 'ADMIN');
    assert.equal(user.status, 'ACTIVE');
    assert.equal(user.version, 1);

    assert.equal(
        Object.hasOwn(user, 'passwordHash'),
        false
    );

    assert.equal(
        Object.hasOwn(user, 'password'),
        false
    );

    const stored = await repository.users.findOne({
        _id: user._id
    });

    assert.ok(
        stored.passwordHash.startsWith('$argon2id$')
    );

    assert.notEqual(stored.passwordHash, PASSWORD);

    const audit = await repository.audits.findOne({
        userId: user._id
    });

    assert.equal(audit.action, 'USER_CREATED');
    assert.equal(audit.after.role, 'ADMIN');
    assert.equal(audit.before, null);

    const serializedAudit = JSON.stringify(audit);

    assert.equal(
        serializedAudit.includes(PASSWORD),
        false
    );

    assert.equal(
        serializedAudit.includes('passwordHash'),
        false
    );
});

test('Authentication lookup uses normalized email', async () => {
    const created = await repository.create({
        input: createInput('finance@zhr.test', 'FINANCE'),
        actorId
    });

    const authUser = await repository.findByEmailForAuth(
        ' FINANCE@ZHR.TEST '
    );

    assert.equal(
        String(authUser._id),
        String(created._id)
    );

    assert.equal(authUser.status, 'ACTIVE');

    assert.equal(
        await verifyPassword(
            authUser.passwordHash,
            PASSWORD
        ),
        true
    );

    const safeUser = await repository.findById(created._id);

    assert.equal(
        Object.hasOwn(safeUser, 'passwordHash'),
        false
    );
});

test('Duplicate normalized email is rejected', async () => {
    await repository.create({
        input: createInput('duplicate@zhr.test'),
        actorId
    });

    await assert.rejects(
        () => repository.create({
            input: createInput('DUPLICATE@ZHR.TEST'),
            actorId
        }),
        UserConflictError
    );

    const count = await repository.users.countDocuments({
        email: 'duplicate@zhr.test'
    });

    const auditCount = await repository.audits.countDocuments({
        'after.email': 'duplicate@zhr.test'
    });

    assert.equal(count, 1);
    assert.equal(auditCount, 1);
});

test('User listing excludes password hashes', async () => {
    await repository.create({
        input: createInput('viewer@zhr.test'),
        actorId
    });

    const users = await repository.list({
        role: 'VIEWER',
        status: 'ACTIVE'
    });

    assert.ok(users.length >= 1);

    for (const user of users) {
        assert.equal(user.role, 'VIEWER');
        assert.equal(user.status, 'ACTIVE');

        assert.equal(
            Object.hasOwn(user, 'passwordHash'),
            false
        );

        assert.equal(
            Object.hasOwn(user, 'password'),
            false
        );
    }
});

test('Invalid actor and unauthorized fields are rejected', async () => {
    const beforeCount = await repository.users.countDocuments();

    await assert.rejects(
        () => repository.create({
            input: createInput('invalidactor@zhr.test'),
            actorId: 'fake-user-id'
        }),
        UserValidationError
    );

    await assert.rejects(
        () => repository.create({
            input: {
                ...createInput('invalidstatus@zhr.test'),
                status: 'INACTIVE'
            },
            actorId
        }),
        UserValidationError
    );

    const afterCount = await repository.users.countDocuments();

    assert.equal(afterCount, beforeCount);
});
