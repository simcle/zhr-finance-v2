
import test, {
    before,
    after
} from 'node:test';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    AccountRepository,
    AccountConflictError
} from '../src/modules/accounts/account-repository.js';

let client;
let databaseName;
let repository;

const actorId = new ObjectId();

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
        'zhr_finance_v2_m01_test_' +
        randomUUID().replaceAll('-', '').slice(0, 16)
    );

    repository = new AccountRepository({
        client,
        databaseName
    });

    await repository.ensureIndexes();
});

after(async () => {
    try {
        if (client && databaseName) {
            await client.db(databaseName).dropDatabase();
        }
    } finally {
        if (client) {
            await client.close();
        }
    }
});

test('Create account and audit commit together', async () => {
    const account = await repository.create({
        input: {
            code: 'BANK-001',
            name: 'Bank BCA',
            type: 'BANK'
        },
        actorId
    });

    assert.equal(account.status, 'ACTIVE');
    assert.equal(account.version, 1);

    const saved = await repository.findById(account._id);

    assert.equal(saved.code, 'BANK-001');
    assert.equal(
        Object.hasOwn(saved, 'balance'),
        false
    );

    const audit = await repository.audits.findOne({
        accountId: account._id
    });

    assert.equal(audit.action, 'ACCOUNT_CREATED');
    assert.equal(audit.before, null);
    assert.equal(audit.after.code, 'BANK-001');
});

test('Unique index rejects duplicate account code', async () => {
    await assert.rejects(
        () => repository.create({
            input: {
                code: 'bank-001',
                name: 'Duplicate BCA',
                type: 'BANK'
            },
            actorId
        }),
        AccountConflictError
    );

    const count = await repository.accounts.countDocuments({
        code: 'BANK-001'
    });

    assert.equal(count, 1);
});

test('Metadata update increments version and creates audit', async () => {
    const account = await repository.accounts.findOne({
        code: 'BANK-001'
    });

    const updated = await repository.updateMetadata({
        accountId: account._id,
        changes: {
            name: 'Bank BCA Utama',
            description: 'Rekening operasional'
        },
        actorId
    });

    assert.equal(updated.version, 2);
    assert.equal(updated.name, 'Bank BCA Utama');

    const saved = await repository.findById(account._id);

    assert.equal(saved.version, 2);
    assert.equal(saved.type, 'BANK');
    assert.equal(saved.code, 'BANK-001');

    const audits = await repository.audits.find({
        accountId: account._id
    }).toArray();

    assert.equal(audits.length, 2);

    const updateAudit = audits.find(
        (item) => item.action === 'ACCOUNT_METADATA_UPDATED'
    );

    assert.equal(updateAudit.before.version, 1);
    assert.equal(updateAudit.after.version, 2);
});

test('Listing filters account types', async () => {
    await repository.create({
        input: {
            code: 'CASH-001',
            name: 'Kas Toko',
            type: 'CASH'
        },
        actorId
    });

    const banks = await repository.list({
        type: 'BANK'
    });

    assert.equal(banks.length, 1);
    assert.equal(banks[0].type, 'BANK');
});

test('No-op metadata update does not create audit', async () => {
    const account = await repository.accounts.findOne({
        code: 'BANK-001'
    });

    const before = await repository.audits.countDocuments({
        accountId: account._id
    });

    const updated = await repository.updateMetadata({
        accountId: account._id,
        changes: {
            name: account.name
        },
        actorId
    });

    const after = await repository.audits.countDocuments({
        accountId: account._id
    });

    assert.equal(updated.version, account.version);
    assert.equal(before, after);
});
