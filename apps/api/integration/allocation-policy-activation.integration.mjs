
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    AllocationRepository
} from '../src/modules/allocations/allocation-repository.js';

import {
    AllocationPolicyRepository,
    AllocationPolicyConflictError,
    AllocationPolicyNotFoundError
} from '../src/modules/allocations/allocation-policy-repository.js';

import {
    AllocationPolicyValidationError
} from '../src/modules/allocations/allocation-policy-domain.js';

const PREFIX = 'zhr_finance_v2_activation_test_';

let client;
const actorId = new ObjectId();

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Activation tests require local MongoDB port 27018'
        );
    }

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();
});

after(async () => {
    await client?.close();
});

async function withFixture(run) {
    const databaseName = PREFIX +
        randomUUID().replaceAll('-', '').slice(0, 16);

    try {
        const allocations = new AllocationRepository({
            client,
            databaseName
        });

        const policies = new AllocationPolicyRepository({
            client,
            databaseName,
            allocations
        });

        await allocations.ensureIndexes();
        await policies.ensureIndexes();

        const root = await allocations.create({
            input: {
                name: 'Penerimaan',
                nodeKind: 'GROUP'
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

        const createVersion = (
            name = 'Policy',
            operationalBps = 6000
        ) => policies.createVersion({
            input: {
                name,
                shares: [
                    {
                        allocationId: root._id,
                        basisPoints: 10000
                    },
                    {
                        allocationId: operational._id,
                        basisPoints: operationalBps
                    },
                    {
                        allocationId: reserve._id,
                        basisPoints:
                            10000 - operationalBps
                    }
                ]
            },
            actorId
        });

        const activate = (version) =>
            policies.activateVersion({
                version,
                actorId
            });

        await run({
            databaseName,
            allocations,
            policies,
            root,
            operational,
            reserve,
            createVersion,
            activate
        });
    } finally {
        await client.db(databaseName).dropDatabase();
    }
}

test('Creating policy does not activate it', async () => {
    await withFixture(async (f) => {
        const policy = await f.createVersion();

        const state = await f.policies.getState();

        assert.equal(state.activeVersion, null);
        assert.equal(state.activePolicyId, null);

        assert.equal(
            await f.policies.getActiveVersion(),
            null
        );

        assert.equal(policy.version, 1);
    });
});

test('Activates policy atomically with audit', async () => {
    await withFixture(async (f) => {
        const policy = await f.createVersion();

        const result = await f.activate(
            policy.version
        );

        assert.equal(result.changed, true);
        assert.equal(result.version, policy.version);
        assert.equal(result.previousVersion, null);

        const state = await f.policies.getState();

        assert.equal(
            state.activeVersion,
            policy.version
        );

        assert.ok(
            state.activePolicyId.equals(policy._id)
        );

        const active =
            await f.policies.getActiveVersion();

        assert.ok(active._id.equals(policy._id));

        const audits =
            await f.policies.listAudits(policy._id);

        assert.equal(audits.length, 2);
        assert.equal(
            audits[1].action,
            'POLICY_ACTIVATED'
        );
        assert.equal(
            audits[1].previousVersion,
            null
        );
        assert.ok(
            audits[1].actorId.equals(actorId)
        );
    });
});

test('Switches active policy without mutating old snapshots', async () => {
    await withFixture(async (f) => {
        const first = await f.createVersion(
            'Policy First',
            6000
        );

        const second = await f.createVersion(
            'Policy Second',
            7000
        );

        await f.activate(first.version);

        const result = await f.activate(
            second.version
        );

        assert.equal(
            result.previousVersion,
            first.version
        );

        const active =
            await f.policies.getActiveVersion();

        assert.equal(
            active.version,
            second.version
        );

        const history = await f.policies.findByVersion(
            first.version
        );

        assert.equal(history.name, 'Policy First');

        assert.equal(
            history.entries.find((entry) =>
                entry.allocationId.equals(
                    f.operational._id
                )
            ).basisPoints,
            6000
        );

        const audits =
            await f.policies.listAudits(second._id);

        assert.equal(
            audits[1].previousVersion,
            first.version
        );
    });
});

test('Repeating activation is idempotent', async () => {
    await withFixture(async (f) => {
        const policy = await f.createVersion();

        const first = await f.activate(
            policy.version
        );

        const second = await f.activate(
            policy.version
        );

        assert.equal(first.changed, true);
        assert.equal(second.changed, false);

        const audits =
            await f.policies.listAudits(policy._id);

        assert.equal(audits.length, 2);

        const fence =
            await f.allocations.hierarchyControl.findOne({
                _id: 'GLOBAL'
            });

        assert.equal(
            fence.revision,
            second.hierarchyRevision
        );
    });
});

test('Can reactivate an older compatible version', async () => {
    await withFixture(async (f) => {
        const first = await f.createVersion(
            'Old Policy'
        );

        const second = await f.createVersion(
            'New Policy',
            7000
        );

        await f.activate(first.version);
        await f.activate(second.version);

        const restored = await f.activate(
            first.version
        );

        assert.equal(restored.changed, true);

        const active =
            await f.policies.getActiveVersion();

        assert.equal(
            active.version,
            first.version
        );
    });
});

test('Rejects missing versions and forged actors', async () => {
    await withFixture(async (f) => {
        await assert.rejects(
            () => f.activate(999),
            AllocationPolicyNotFoundError
        );

        await assert.rejects(
            () => f.policies.activateVersion({
                version: 1,
                actorId: 'FORGED'
            }),
            AllocationPolicyValidationError
        );

        const state = await f.policies.getState();

        assert.equal(state.activeVersion, null);
    });
});

test('Rejects activation after hierarchy structure changes', async () => {
    await withFixture(async (f) => {
        const policy = await f.createVersion();

        await f.allocations.create({
            input: {
                name: 'New Allocation',
                nodeKind: 'LEAF',
                parentId: f.root._id
            },
            actorId
        });

        await assert.rejects(
            () => f.activate(policy.version),
            AllocationPolicyConflictError
        );

        const state = await f.policies.getState();

        assert.equal(state.activeVersion, null);
    });
});

test('Name changes invalidate policy but description changes do not', async () => {
    await withFixture(async (f) => {
        const policy = await f.createVersion();

        await f.activate(policy.version);

        await f.allocations.updateMetadata({
            allocationId: f.operational._id,
            changes: {
                description: 'Kebutuhan Operasional'
            },
            actorId
        });

        assert.ok(
            await f.policies.getActiveVersion()
        );

        await f.allocations.updateMetadata({
            allocationId: f.operational._id,
            changes: {
                name: 'Operasional Baru'
            },
            actorId
        });

        await assert.rejects(
            () => f.policies.getActiveVersion(),
            AllocationPolicyConflictError
        );

        await assert.rejects(
            () => f.activate(policy.version),
            AllocationPolicyConflictError
        );
    });
});

test('Concurrent identical activations write only one activation audit', async () => {
    await withFixture(async (f) => {
        const policy = await f.createVersion();

        const results = await Promise.all(
            Array.from(
                { length: 8 },
                () => f.activate(policy.version)
            )
        );

        assert.equal(
            results.filter((result) =>
                result.changed
            ).length,
            1
        );

        const audits =
            await f.policies.listAudits(policy._id);

        assert.equal(
            audits.filter((audit) =>
                audit.action === 'POLICY_ACTIVATED'
            ).length,
            1
        );

        const active =
            await f.policies.getActiveVersion();

        assert.equal(
            active.version,
            policy.version
        );
    });
});

test('Concurrent competing activations leave one active version', async () => {
    await withFixture(async (f) => {
        const first = await f.createVersion(
            'Concurrent First'
        );

        const second = await f.createVersion(
            'Concurrent Second',
            7000
        );

        await Promise.all(
            Array.from(
                { length: 8 },
                (_, index) =>
                    f.activate(
                        index % 2 === 0
                            ? first.version
                            : second.version
                    )
            )
        );

        const state = await f.policies.getState();

        assert.ok(
            [
                first.version,
                second.version
            ].includes(state.activeVersion)
        );

        const active =
            await f.policies.getActiveVersion();

        assert.equal(
            active.version,
            state.activeVersion
        );

        assert.ok(
            active._id.equals(
                state.activePolicyId
            )
        );
    });
});

test('Activation audit failure rolls back active pointer', async () => {
    await withFixture(async (f) => {
        const first = await f.createVersion(
            'Before Failure'
        );

        const second = await f.createVersion(
            'After Failure'
        );

        await f.activate(first.version);

        const failing = new AllocationPolicyRepository({
            client,
            databaseName: f.databaseName,
            allocations: f.allocations
        });

        failing.audits = {
            async insertOne() {
                throw new Error(
                    'Injected activation audit failure'
                );
            }
        };

        await assert.rejects(
            () => failing.activateVersion({
                version: second.version,
                actorId
            }),
            /Injected activation audit failure/
        );

        const state = await f.policies.getState();

        assert.equal(
            state.activeVersion,
            first.version
        );

        assert.equal(
            (await f.policies.getActiveVersion())
                .version,
            first.version
        );

        const audits =
            await f.policies.listAudits(second._id);

        assert.equal(
            audits.filter((audit) =>
                audit.action === 'POLICY_ACTIVATED'
            ).length,
            0
        );
    });
});

test('Hierarchy creation racing activation cannot leave usable stale policy', async () => {
    await withFixture(async (f) => {
        const policy = await f.createVersion();

        const outcomes = await Promise.allSettled([
            f.activate(policy.version),
            f.allocations.create({
                input: {
                    name: 'Concurrent New Leaf',
                    nodeKind: 'LEAF',
                    parentId: f.root._id
                },
                actorId
            })
        ]);

        assert.equal(
            outcomes[1].status,
            'fulfilled'
        );

        if (outcomes[0].status === 'fulfilled') {
            await assert.rejects(
                () => f.policies.getActiveVersion(),
                AllocationPolicyConflictError
            );
        } else {
            assert.ok(
                outcomes[0].reason
                    instanceof AllocationPolicyConflictError
            );
        }
    });
});
