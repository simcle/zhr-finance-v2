
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    AllocationRepository
} from '../src/modules/allocations/allocation-repository.js';

import {
    AllocationPolicyRepository
} from '../src/modules/allocations/allocation-policy-repository.js';

import {
    AllocationPolicyValidationError
} from '../src/modules/allocations/allocation-policy-domain.js';

const PREFIX = 'zhr_finance_v2_policy_repo_test_';

let client;
let databaseName;
let allocations;
let policies;

const actorId = new ObjectId();
const ids = {};

function policyInput(name = 'Cash In Policy') {
    return {
        name,
        shares: [
            {
                allocationId: ids.root,
                basisPoints: 10000
            },
            {
                allocationId: ids.operational,
                basisPoints: 6000
            },
            {
                allocationId: ids.reserve,
                basisPoints: 4000
            }
        ]
    };
}

function create(name) {
    return policies.createVersion({
        input: policyInput(name),
        actorId
    });
}

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Policy tests require local MongoDB port 27018'
        );
    }

    databaseName = PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();

    allocations = new AllocationRepository({
        client,
        databaseName
    });

    policies = new AllocationPolicyRepository({
        client,
        databaseName,
        allocations
    });

    await allocations.ensureIndexes();
    await policies.ensureIndexes();

    const root = await allocations.create({
        input: {
            name: 'Penerimaan',
            nodeKind: 'GROUP',
            parentId: null
        },
        actorId
    });

    const operational = await allocations.create({
        input: {
            name: 'Operasional',
            nodeKind: 'LEAF',
            parentId: root._id
        },
        actorId
    });

    const reserve = await allocations.create({
        input: {
            name: 'Cadangan',
            nodeKind: 'LEAF',
            parentId: root._id
        },
        actorId
    });

    ids.root = root._id;
    ids.operational = operational._id;
    ids.reserve = reserve._id;
});

after(async () => {
    if (!client) return;

    try {
        if (databaseName?.startsWith(PREFIX)) {
            await client.db(databaseName)
                .dropDatabase();
        }
    } finally {
        await client.close();
    }
});

test('Creates version one with atomic audit and no activation', async () => {
    const policy = await create('Policy V1');

    assert.equal(policy.version, 1);
    assert.equal(policy.name, 'Policy V1');
    assert.equal(policy.entries.length, 3);
    assert.ok(policy.createdBy.equals(actorId));

    const stored =
        await policies.findByVersion(1);

    assert.ok(stored);
    assert.ok(stored._id.equals(policy._id));

    const audits =
        await policies.listAudits(policy._id);

    assert.equal(audits.length, 1);
    assert.equal(
        audits[0].action,
        'POLICY_VERSION_CREATED'
    );
    assert.equal(audits[0].version, 1);

    const state = await policies.getState();

    assert.equal(state.lastVersion, 1);
    assert.equal(state.activePolicyId, null);
    assert.equal(state.activeVersion, null);
});

test('Historical snapshot survives hierarchy metadata changes', async () => {
    const policy = await create(
        'Historical Snapshot'
    );

    const before = policy.entries.find(
        (entry) =>
            entry.allocationId.equals(
                ids.operational
            )
    );

    assert.equal(before.name, 'Operasional');

    await allocations.updateMetadata({
        allocationId: ids.operational,
        changes: {
            name: 'Operasional Baru'
        },
        actorId
    });

    const stored =
        await policies.findByVersion(
            policy.version
        );

    const historical = stored.entries.find(
        (entry) =>
            entry.allocationId.equals(
                ids.operational
            )
    );

    assert.equal(
        historical.name,
        'Operasional'
    );

    // Restore the test hierarchy metadata.
    await allocations.updateMetadata({
        allocationId: ids.operational,
        changes: {
            name: 'Operasional'
        },
        actorId
    });
});

test('Version numbers are sequential and unique', async () => {
    const before = await policies.getState();

    const first = await create(
        'Sequential First'
    );

    const second = await create(
        'Sequential Second'
    );

    const third = await create(
        'Sequential Third'
    );

    assert.deepEqual(
        [
            first.version,
            second.version,
            third.version
        ],
        [
            before.lastVersion + 1,
            before.lastVersion + 2,
            before.lastVersion + 3
        ]
    );

    const stored =
        await policies.findById(second._id);

    assert.equal(
        stored.version,
        second.version
    );
});

test('Concurrent version creation produces unique consecutive versions', async () => {
    const before = await policies.getState();

    const results = await Promise.all(
        Array.from(
            { length: 6 },
            (_, index) =>
                create(`Concurrent Policy ${index + 1}`)
        )
    );

    const versions = results
        .map((policy) => policy.version)
        .sort((a, b) => a - b);

    assert.deepEqual(
        versions,
        Array.from(
            { length: 6 },
            (_, index) =>
                before.lastVersion + index + 1
        )
    );

    for (const policy of results) {
        const audits =
            await policies.listAudits(policy._id);

        assert.equal(audits.length, 1);
    }
});

test('Invalid policy does not consume version numbers', async () => {
    const before = await policies.getState();

    const invalid = policyInput(
        'Invalid Shares'
    );

    invalid.shares[1].basisPoints = 6001;

    await assert.rejects(
        () => policies.createVersion({
            input: invalid,
            actorId
        }),
        AllocationPolicyValidationError
    );

    const after = await policies.getState();

    assert.equal(
        after.lastVersion,
        before.lastVersion
    );
});

test('Injected audit failure rolls back snapshot and counter', async () => {
    const before = await policies.getState();

    const countBefore =
        await policies.versions.countDocuments();

    const failing = new AllocationPolicyRepository({
        client,
        databaseName,
        allocations
    });

    failing.audits = {
        async insertOne() {
            throw new Error(
                'Injected policy audit failure'
            );
        }
    };

    await assert.rejects(
        () => failing.createVersion({
            input: policyInput(
                'Rollback Policy'
            ),
            actorId
        }),
        /Injected policy audit failure/
    );

    const after = await policies.getState();

    assert.equal(
        after.lastVersion,
        before.lastVersion
    );

    assert.equal(
        await policies.versions.countDocuments(),
        countBefore
    );
});

test('Lists policy history in descending version order', async () => {
    const records = await policies.listVersions({
        limit: 3,
        skip: 0
    });

    assert.equal(records.length, 3);

    assert.ok(
        records[0].version >
        records[1].version
    );

    assert.ok(
        records[1].version >
        records[2].version
    );

    assert.ok(
        await policies.findByVersion(
            records[0].version
        )
    );
});

test('Rejects invalid actor, versions and pagination', async () => {
    await assert.rejects(
        () => policies.createVersion({
            input: policyInput(),
            actorId: 'FORGED'
        }),
        AllocationPolicyValidationError
    );

    for (const version of [
        0,
        -1,
        1.5,
        '1'
    ]) {
        await assert.rejects(
            () => policies.findByVersion(version),
            AllocationPolicyValidationError
        );
    }

    await assert.rejects(
        () => policies.listVersions({
            limit: 101
        }),
        AllocationPolicyValidationError
    );

    await assert.rejects(
        () => policies.listVersions({
            skip: -1
        }),
        AllocationPolicyValidationError
    );
});
