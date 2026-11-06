
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    ALLOCATION_STATUS
} from '@zhr-finance/contracts';

import {
    AllocationValidationError
} from '../src/modules/allocations/allocation-domain.js';

import {
    AllocationRepository,
    AllocationNotFoundError,
    AllocationConflictError
} from '../src/modules/allocations/allocation-repository.js';

const PREFIX = 'zhr_finance_v2_allocation_repo_test_';

let client;
let databaseName;
let database;
let allocations;

const actorId = new ObjectId();

function group(name, parentId = null) {
    return {
        name,
        nodeKind: 'GROUP',
        parentId
    };
}

function leaf(name, parentId) {
    return {
        name,
        nodeKind: 'LEAF',
        parentId
    };
}

function create(input) {
    return allocations.create({
        input,
        actorId
    });
}

function update(allocationId, changes) {
    return allocations.updateMetadata({
        allocationId,
        changes,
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
            'Allocation integration tests require local MongoDB port 27018'
        );
    }

    databaseName = PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();

    database = client.db(databaseName);

    allocations = new AllocationRepository({
        client,
        databaseName
    });

    await allocations.ensureIndexes();
});

after(async () => {
    if (!client) {
        return;
    }

    try {
        if (databaseName?.startsWith(PREFIX)) {
            await client.db(databaseName)
                .dropDatabase();
        }
    } finally {
        await client.close();
    }
});

test('Creates an ACTIVE root with one atomic audit', async () => {
    const node = await create(group('Operasional'));

    assert.equal(node.nodeKind, 'GROUP');
    assert.equal(node.parentId, null);
    assert.equal(node.status, ALLOCATION_STATUS.ACTIVE);
    assert.equal(node.version, 1);
    assert.equal(node.hierarchyVersion, 0);

    const stored = await allocations.findById(
        node._id
    );

    assert.ok(stored);
    assert.equal(stored.name, 'Operasional');
    assert.ok(stored.createdBy.equals(actorId));

    const audits = await allocations.listAudits(
        node._id
    );

    assert.equal(audits.length, 1);
    assert.equal(
        audits[0].action,
        'ALLOCATION_CREATED'
    );
    assert.equal(audits[0].version, 1);
    assert.ok(audits[0].actorId.equals(actorId));
});

test('Persists nested GROUP and LEAF hierarchy', async () => {
    const root = await create(
        group('Hierarchy Root')
    );

    const child = await create(
        group('Hierarchy Branch', root._id)
    );

    const position = await create(
        leaf('Hierarchy Listrik', child._id)
    );

    const hierarchy =
        await allocations.listHierarchy();

    const foundRoot = hierarchy.find(
        (item) => item._id.equals(root._id)
    );

    assert.ok(foundRoot);
    assert.equal(foundRoot.children.length, 1);

    const foundChild = foundRoot.children[0];

    assert.ok(foundChild._id.equals(child._id));
    assert.equal(foundChild.children.length, 1);

    assert.ok(
        foundChild.children[0]._id.equals(
            position._id
        )
    );

    assert.equal(
        (await allocations.findById(root._id))
            .hierarchyVersion,
        1
    );

    assert.equal(
        (await allocations.findById(child._id))
            .hierarchyVersion,
        1
    );
});

test('Rejects missing and LEAF parents', async () => {
    const root = await create(
        group('Parent Validation Root')
    );

    const position = await create(
        leaf('Parent Validation Leaf', root._id)
    );

    const before =
        await allocations.allocations.countDocuments();

    await assert.rejects(
        () => create(
            group('Missing Parent', new ObjectId())
        ),
        AllocationValidationError
    );

    await assert.rejects(
        () => create(
            group('Child Under Leaf', position._id)
        ),
        AllocationValidationError
    );

    assert.equal(
        await allocations.allocations.countDocuments(),
        before
    );
});

test('Rejects INACTIVE and ARCHIVED parents', async () => {
    const parent = await create(
        group('Parent Lifecycle Test')
    );

    for (const status of [
        ALLOCATION_STATUS.INACTIVE,
        ALLOCATION_STATUS.ARCHIVED
    ]) {
        // Test database fixture only.
        // No public status mutation exists yet.
        await allocations.allocations.updateOne(
            { _id: parent._id },
            { $set: { status } }
        );

        await assert.rejects(
            () => create(
                leaf(`Rejected ${status}`, parent._id)
            ),
            AllocationValidationError
        );
    }

    assert.equal(
        (await allocations.findById(parent._id))
            .hierarchyVersion,
        0
    );
});

test('Rejects forged creation and update fields', async () => {
    const node = await create(
        group('Protected Allocation')
    );

    for (const field of [
        'balance',
        'percentage',
        'status',
        'actorId',
        'createdBy',
        'version'
    ]) {
        await assert.rejects(
            () => create({
                ...group('Forged Node'),
                [field]: 'FORGED'
            }),
            AllocationValidationError
        );
    }

    for (const field of [
        'nodeKind',
        'parentId',
        'status',
        'balance',
        'percentage'
    ]) {
        await assert.rejects(
            () => update(
                node._id,
                { [field]: 'FORGED' }
            ),
            AllocationValidationError
        );
    }

    assert.equal(
        (await allocations.findById(node._id))
            .version,
        1
    );

    assert.equal(
        (await allocations.listAudits(node._id))
            .length,
        1
    );
});

test('Metadata update is atomic with its audit', async () => {
    const node = await create(
        group('Metadata Before')
    );

    const updated = await update(
        node._id,
        {
            name: '  Metadata After  ',
            description: '  Revised  '
        }
    );

    assert.equal(updated.name, 'Metadata After');
    assert.equal(updated.description, 'Revised');
    assert.equal(updated.version, 2);
    assert.equal(updated.nodeKind, 'GROUP');
    assert.equal(updated.parentId, null);
    assert.equal(updated.status, 'ACTIVE');

    const stored = await allocations.findById(
        node._id
    );

    assert.equal(stored.version, 2);
    assert.equal(stored.name, 'Metadata After');

    const audits = await allocations.listAudits(
        node._id
    );

    assert.equal(audits.length, 2);

    assert.equal(
        audits[1].action,
        'ALLOCATION_METADATA_UPDATED'
    );

    assert.equal(audits[1].version, 2);
    assert.equal(
        audits[1].before.name,
        'Metadata Before'
    );
    assert.equal(
        audits[1].after.name,
        'Metadata After'
    );
});

test('Updating a missing allocation returns NOT_FOUND', async () => {
    await assert.rejects(
        () => update(
            new ObjectId(),
            { name: 'Unknown Allocation' }
        ),
        AllocationNotFoundError
    );
});

test('Lists root nodes and immediate children separately', async () => {
    const root = await create(
        group('List Children Root')
    );

    const childA = await create(
        leaf('List Child A', root._id)
    );

    const childB = await create(
        leaf('List Child B', root._id)
    );

    const children = await allocations.listChildren({
        parentId: root._id
    });

    assert.equal(children.length, 2);
    assert.ok(children[0]._id.equals(childA._id));
    assert.ok(children[1]._id.equals(childB._id));

    const roots = await allocations.listChildren({
        parentId: null
    });

    assert.ok(
        roots.some(
            (item) => item._id.equals(root._id)
        )
    );

    assert.ok(
        !roots.some(
            (item) => item._id.equals(childA._id)
        )
    );
});

test('Concurrent child creation preserves every child', async () => {
    const parent = await create(
        group('Concurrent Children Root')
    );

    const children = await Promise.all(
        Array.from(
            { length: 5 },
            (_, index) => create(
                leaf(
                    `Concurrent Leaf ${index + 1}`,
                    parent._id
                )
            )
        )
    );

    assert.equal(children.length, 5);

    const identifiers = new Set(
        children.map(
            (item) => item._id.toHexString()
        )
    );

    assert.equal(identifiers.size, 5);

    const storedChildren =
        await allocations.listChildren({
            parentId: parent._id
        });

    assert.equal(storedChildren.length, 5);

    const storedParent =
        await allocations.findById(parent._id);

    assert.equal(
        storedParent.hierarchyVersion,
        5
    );

    for (const child of children) {
        assert.equal(
            (await allocations.listAudits(child._id))
                .length,
            1
        );
    }
});

test('Concurrent metadata updates preserve version and audit history', async () => {
    const node = await create(
        group('Concurrent Metadata Root')
    );

    const updates = await Promise.all(
        Array.from(
            { length: 4 },
            (_, index) => update(
                node._id,
                {
                    name: `Concurrent Name ${index + 1}`
                }
            )
        )
    );

    assert.equal(updates.length, 4);

    const stored = await allocations.findById(
        node._id
    );

    assert.equal(stored.version, 5);

    const audits = await allocations.listAudits(
        node._id
    );

    assert.equal(audits.length, 5);

    assert.deepEqual(
        audits.map((item) => item.version),
        [1, 2, 3, 4, 5]
    );
});

test('Injected create audit failure rolls back child and parent mutation', async () => {
    const parent = await create(
        group('Create Rollback Parent')
    );

    const beforeParent =
        await allocations.findById(parent._id);

    const failing = new AllocationRepository({
        client,
        databaseName
    });

    failing.audits = {
        async insertOne() {
            throw new Error(
                'Injected allocation audit failure'
            );
        }
    };

    const childName = 'Create Rollback Child';

    await assert.rejects(
        () => failing.create({
            input: leaf(
                childName,
                parent._id
            ),
            actorId
        }),
        /Injected allocation audit failure/
    );

    assert.equal(
        await allocations.allocations.countDocuments({
            parentId: parent._id,
            name: childName
        }),
        0
    );

    const afterParent =
        await allocations.findById(parent._id);

    assert.equal(
        afterParent.hierarchyVersion,
        beforeParent.hierarchyVersion
    );

    assert.equal(
        (await allocations.listChildren({
            parentId: parent._id
        })).length,
        0
    );
});

test('Injected metadata audit failure rolls back the update', async () => {
    const node = await create(
        group('Update Rollback Before')
    );

    const failing = new AllocationRepository({
        client,
        databaseName
    });

    failing.audits = {
        async insertOne() {
            throw new Error(
                'Injected metadata audit failure'
            );
        }
    };

    await assert.rejects(
        () => failing.updateMetadata({
            allocationId: node._id,
            changes: {
                name: 'Update Rollback After'
            },
            actorId
        }),
        /Injected metadata audit failure/
    );

    const stored = await allocations.findById(
        node._id
    );

    assert.equal(
        stored.name,
        'Update Rollback Before'
    );

    assert.equal(stored.version, 1);

    const audits = await allocations.listAudits(
        node._id
    );

    assert.equal(audits.length, 1);
});

test('Hierarchy read detects an orphaned parent', async () => {
    const orphanId = new ObjectId();

    // Deliberately corrupted test fixture.
    await allocations.allocations.insertOne({
        _id: orphanId,
        name: 'Orphaned Test Node',
        description: '',
        nodeKind: 'LEAF',
        parentId: new ObjectId(),
        status: 'ACTIVE',
        version: 1,
        hierarchyVersion: 0,
        createdBy: actorId,
        updatedBy: actorId,
        createdAt: new Date(),
        updatedAt: new Date()
    });

    await assert.rejects(
        () => allocations.listHierarchy(),
        AllocationConflictError
    );

    await allocations.allocations.deleteOne({
        _id: orphanId
    });
});
