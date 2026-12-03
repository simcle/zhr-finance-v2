import { runAllocationTransaction } from './allocation-transaction.js';
import { adminError, expectedCounter } from './allocation-admin-domain.js';

import { ObjectId } from 'mongodb';

import {
    ALLOCATION_STATUS
} from '@zhr-finance/contracts';

import {
    ALLOCATION_NODE_KIND,
    AllocationValidationError,
    normalizeCreateAllocationNode,
    normalizeUpdateAllocationNode,
    assertValidAllocationParent
} from './allocation-domain.js';

export class AllocationNotFoundError extends Error {
    constructor() {
        super('Allocation not found');
        this.name = 'AllocationNotFoundError';
        this.code = 'NOT_FOUND';
    }
}

export class AllocationConflictError extends Error {
    constructor(message = 'Allocation hierarchy conflict') {
        super(message);
        this.name = 'AllocationConflictError';
        this.code = 'CONFLICT';
    }
}

function requireId(value, field) {
    if (!(value instanceof ObjectId)) {
        throw new AllocationValidationError(
            `Invalid ${field}`
        );
    }

    return value;
}

function validateActor(actorId) {
    return requireId(actorId, 'allocation actor ID');
}

export class AllocationRepository {
    constructor({ client, databaseName }) {
        if (!client || !databaseName) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        this.client = client;

        const db = client.db(databaseName);

        this.allocations = db.collection('allocations');
        this.audits = db.collection('allocation_audits');
        this.hierarchyControl = db.collection(
            'allocation_hierarchy_control'
        );
    }

    async ensureIndexes() {
        await this.allocations.createIndex(
            { parentId: 1, name: 1, _id: 1 },
            { name: 'idx_allocations_parent_name' }
        );

        await this.allocations.createIndex(
            { status: 1, parentId: 1 },
            { name: 'idx_allocations_status_parent' }
        );

        await this.audits.createIndex(
            { allocationId: 1, at: -1 },
            { name: 'idx_allocation_audits_history' }
        );

        await this.hierarchyControl.updateOne(
            { _id: 'GLOBAL' },
            {
                $setOnInsert: {
                    revision: 0,
                    fenceVersion: 0
                }
            },
            { upsert: true }
        );
    }

    async acquireHierarchyFence(
        session,
        { mutation = false, expectedHierarchyRevision } = {}
    ) {
        if (!session) {
            throw new Error(
                'Hierarchy fence requires a MongoDB session'
            );
        }

        if (expectedHierarchyRevision !== undefined) expectedCounter(expectedHierarchyRevision);
        const increments = {
            fenceVersion: 1
        };

        if (mutation) {
            increments.revision = 1;
        }

        const fence =
            await this.hierarchyControl.findOneAndUpdate(
                {
                    _id: 'GLOBAL',
                    revision: expectedHierarchyRevision ?? {
                        $gte: 0,
                        $lt: Number.MAX_SAFE_INTEGER
                    },
                    fenceVersion: {
                        $gte: 0,
                        $lt: Number.MAX_SAFE_INTEGER
                    }
                },
                {
                    $inc: increments
                },
                {
                    session,
                    returnDocument: 'after'
                }
            );

        if (
            !fence ||
            !Number.isSafeInteger(fence.revision) ||
            !Number.isSafeInteger(fence.fenceVersion)
        ) {
            if (expectedHierarchyRevision !== undefined) {
                const current = await this.hierarchyControl.findOne({ _id: 'GLOBAL' }, { session });
                if (!current || !Number.isSafeInteger(current.revision) || !Number.isSafeInteger(current.fenceVersion) || current.revision < 0 || current.fenceVersion < 0 || current.revision >= Number.MAX_SAFE_INTEGER || current.fenceVersion >= Number.MAX_SAFE_INTEGER) throw adminError('ADMIN_DATA_INVALID');
                throw adminError('HIERARCHY_REVISION_CONFLICT');
            }
            throw new AllocationConflictError(
                'Allocation hierarchy fence is unavailable'
            );
        }

        return fence;
    }

    async create({ input, actorId, session, expectedHierarchyRevision, auditId }) {
        const normalized =
            normalizeCreateAllocationNode(input);

        validateActor(actorId);

        const now = new Date();

        const node = {
            _id: new ObjectId(),
            ...normalized,
            version: 1,
            hierarchyVersion: 0,
            createdBy: actorId,
            updatedBy: actorId,
            createdAt: now,
            updatedAt: now
        };

        return runAllocationTransaction(this.client, session, async session => {
            // Shared transactional fence with policy activation.
            await this.acquireHierarchyFence(
                session,
                { mutation: true, expectedHierarchyRevision }
            );

            if (node.parentId !== null) {
                const parent =
                    await this.allocations.findOne(
                        { _id: node.parentId },
                        { session }
                    );

                assertValidAllocationParent({
                    parentId: node.parentId,
                    parent
                });

                const parentWrite =
                    await this.allocations.updateOne(
                        {
                            _id: node.parentId,
                            nodeKind:
                                ALLOCATION_NODE_KIND.GROUP,
                            status:
                                ALLOCATION_STATUS.ACTIVE
                        },
                        {
                            $inc: {
                                hierarchyVersion: 1
                            }
                        },
                        { session }
                    );

                if (parentWrite.matchedCount !== 1) {
                    throw new AllocationConflictError(
                        'Allocation parent is no longer available'
                    );
                }
            }

            await this.allocations.insertOne(
                node,
                { session }
            );

            await this.audits.insertOne(
                {
                    ...(auditId ? { _id: auditId } : {}),
                    allocationId: node._id,
                    action: 'ALLOCATION_CREATED',
                    actorId,
                    version: node.version,
                    before: null,
                    after: {
                        name: node.name,
                        description: node.description,
                        nodeKind: node.nodeKind,
                        parentId: node.parentId,
                        status: node.status
                    },
                    at: now
                },
                { session }
            );
            return node;
        });
    }

    async findById(allocationId) {
        requireId(allocationId, 'allocation ID');

        return this.allocations.findOne({
            _id: allocationId
        });
    }

    async listChildren({ parentId = null } = {}) {
        if (
            parentId !== null &&
            !(parentId instanceof ObjectId)
        ) {
            throw new AllocationValidationError(
                'Invalid allocation parent ID'
            );
        }

        return this.allocations
            .find({ parentId })
            .sort({ name: 1, _id: 1 })
            .toArray();
    }

    async listHierarchy({ session } = {}) {
        const nodes = await this.allocations
            .find(
                {},
                session ? { session } : {}
            )
            .sort({ name: 1, _id: 1 })
            .toArray();

        const nodeMap = new Map();

        for (const node of nodes) {
            nodeMap.set(
                node._id.toHexString(),
                {
                    ...node,
                    children: []
                }
            );
        }

        const roots = [];

        for (const node of nodeMap.values()) {
            if (node.parentId === null) {
                if (
                    node.nodeKind !==
                    ALLOCATION_NODE_KIND.GROUP
                ) {
                    throw new AllocationConflictError(
                        'Invalid allocation root node'
                    );
                }

                roots.push(node);
                continue;
            }

            if (!(node.parentId instanceof ObjectId)) {
                throw new AllocationConflictError(
                    'Invalid allocation parent reference'
                );
            }

            const parent = nodeMap.get(
                node.parentId.toHexString()
            );

            if (
                !parent ||
                parent.nodeKind !==
                    ALLOCATION_NODE_KIND.GROUP
            ) {
                throw new AllocationConflictError(
                    'Allocation hierarchy contains an invalid parent'
                );
            }

            parent.children.push(node);
        }

        // Detect corrupted or disconnected hierarchies.
        const visited = new Set();
        const stack = [...roots];

        while (stack.length > 0) {
            const node = stack.pop();
            const id = node._id.toHexString();

            if (visited.has(id)) {
                throw new AllocationConflictError(
                    'Allocation hierarchy contains a cycle'
                );
            }

            visited.add(id);

            for (const child of node.children) {
                stack.push(child);
            }
        }

        if (visited.size !== nodes.length) {
            throw new AllocationConflictError(
                'Allocation hierarchy is disconnected'
            );
        }

        return roots;
    }

    async updateMetadata({
        allocationId,
        changes,
        actorId, session, expectedHierarchyRevision, expectedNodeVersion, auditId
    }) {
        requireId(allocationId, 'allocation ID');
        validateActor(actorId);

        const normalized =
            normalizeUpdateAllocationNode(changes);

        return runAllocationTransaction(this.client, session, async session => {
            // Metadata is serialized with structural/financial operations, but
            // does not change the policy's structural compatibility revision.
            await this.acquireHierarchyFence(session, {
                expectedHierarchyRevision,
                mutation: false
            });

            const before =
                await this.allocations.findOne(
                    { _id: allocationId },
                    { session }
                );

            if (!before) {
                throw new AllocationNotFoundError();
            }

            if (expectedNodeVersion !== undefined) {
                expectedCounter(expectedNodeVersion, 1);
                if (!Number.isSafeInteger(before.version) || before.version < 1 || before.version >= Number.MAX_SAFE_INTEGER) throw adminError('ADMIN_DATA_INVALID');
                if (before.version !== expectedNodeVersion) throw adminError('NODE_VERSION_CONFLICT');
            }
            // Check CAS before no-op detection so stale intents still conflict.
            // Throwing aborts the caller transaction, including fence/request claims.
            if (Object.entries(normalized).every(([key, value]) => before[key] === value)) {
                throw new AllocationValidationError('Allocation metadata is unchanged');
            }
            const now = new Date();

            const result =
                await this.allocations.updateOne(
                    {
                        _id: allocationId,
                        version: expectedNodeVersion ?? before.version
                    },
                    {
                        $set: {
                            ...normalized,
                            updatedBy: actorId,
                            updatedAt: now
                        },
                        $inc: {
                            version: 1
                        }
                    },
                    { session }
                );

            if (result.matchedCount !== 1) {
                if (expectedNodeVersion !== undefined) throw adminError('NODE_VERSION_CONFLICT');
                throw new AllocationConflictError(
                    'Allocation was modified concurrently'
                );
            }

            const updated = {
                ...before,
                ...normalized,
                version: before.version + 1,
                updatedBy: actorId,
                updatedAt: now
            };

            await this.audits.insertOne(
                {
                    ...(auditId ? { _id: auditId } : {}),
                    allocationId,
                    action:
                        'ALLOCATION_METADATA_UPDATED',
                    actorId,
                    version: updated.version,
                    before: {
                        name: before.name,
                        description:
                            before.description
                    },
                    after: {
                        name: updated.name,
                        description:
                            updated.description
                    },
                    at: now
                },
                { session }
            );

            return updated;
        });
    }

    async listAudits(allocationId) {
        requireId(allocationId, 'allocation ID');

        return this.audits
            .find({ allocationId })
            .sort({ version: 1 })
            .toArray();
    }
}
