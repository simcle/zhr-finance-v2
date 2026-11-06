
import { ObjectId } from 'mongodb';

import {
    AllocationRepository
} from './allocation-repository.js';

import {
    normalizeAllocationPolicyDraft,
    AllocationPolicyValidationError
} from './allocation-policy-domain.js';

const STATE_ID = 'GLOBAL';

const TRANSACTION_OPTIONS = {
    readPreference: 'primary',
    readConcern: { level: 'snapshot' },
    writeConcern: { w: 'majority' }
};

export class AllocationPolicyConflictError extends Error {
    constructor(message = 'Allocation policy conflict') {
        super(message);
        this.name = 'AllocationPolicyConflictError';
        this.code = 'CONFLICT';
    }
}

export class AllocationPolicyNotFoundError extends Error {
    constructor() {
        super('Allocation policy version not found');
        this.name = 'AllocationPolicyNotFoundError';
        this.code = 'NOT_FOUND';
    }
}

function requireActorId(actorId) {
    if (!(actorId instanceof ObjectId)) {
        throw new AllocationPolicyValidationError(
            'Invalid allocation policy actor ID'
        );
    }
}

function requireVersion(version) {
    if (
        !Number.isSafeInteger(version) ||
        version < 1
    ) {
        throw new AllocationPolicyValidationError(
            'Invalid allocation policy version'
        );
    }
}

function requirePagination(limit, skip) {
    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 100 ||
        !Number.isSafeInteger(skip) ||
        skip < 0
    ) {
        throw new AllocationPolicyValidationError(
            'Invalid policy pagination'
        );
    }
}

function samePolicySnapshot(stored, current) {
    if (
        !Array.isArray(stored?.entries) ||
        stored.name !== current.name ||
        stored.entries.length !== current.entries.length
    ) {
        return false;
    }

    return stored.entries.every((entry, index) => {
        const expected = current.entries[index];

        if (
            !(entry.allocationId instanceof ObjectId) ||
            entry.nodeKind !== expected.nodeKind ||
            entry.name !== expected.name ||
            entry.basisPoints !== expected.basisPoints ||
            !entry.allocationId.equals(
                expected.allocationId
            )
        ) {
            return false;
        }

        if (expected.parentId === null) {
            return entry.parentId === null;
        }

        return (
            entry.parentId instanceof ObjectId &&
            entry.parentId.equals(expected.parentId)
        );
    });
}

export class AllocationPolicyRepository {
    constructor({
        client,
        databaseName,
        allocations
    }) {
        if (!client || !databaseName) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        this.client = client;

        this.hierarchy = allocations ??
            new AllocationRepository({
                client,
                databaseName
            });

        if (
            typeof this.hierarchy.listHierarchy !==
                'function' ||
            typeof this.hierarchy.acquireHierarchyFence !==
                'function'
        ) {
            throw new Error(
                'Allocation hierarchy repository with transactional fence is required'
            );
        }

        const db = client.db(databaseName);

        this.versions = db.collection(
            'allocation_policy_versions'
        );

        this.state = db.collection(
            'allocation_policy_state'
        );

        this.audits = db.collection(
            'allocation_policy_audits'
        );
    }

    async ensureIndexes() {
        await this.versions.createIndex(
            { version: 1 },
            {
                unique: true,
                name: 'uq_allocation_policy_version'
            }
        );

        await this.versions.createIndex(
            { createdAt: -1 },
            {
                name: 'idx_allocation_policy_created'
            }
        );

        await this.audits.createIndex(
            {
                policyId: 1,
                at: 1
            },
            {
                name: 'idx_allocation_policy_audits'
            }
        );

        await this.state.updateOne(
            { _id: STATE_ID },
            {
                $setOnInsert: {
                    lastVersion: 0,
                    activePolicyId: null,
                    activeVersion: null
                }
            },
            { upsert: true }
        );
    }

    async createVersion({ input, actorId }) {
        requireActorId(actorId);

        // Create a candidate immutable snapshot.
        // Revalidation occurs during activation.
        const hierarchy =
            await this.hierarchy.listHierarchy();

        const snapshot =
            normalizeAllocationPolicyDraft(
                input,
                hierarchy
            );

        const policyId = new ObjectId();
        const now = new Date();

        const session = this.client.startSession();

        try {
            return await session.withTransaction(
                async () => {
                    const state =
                        await this.state.findOneAndUpdate(
                            {
                                _id: STATE_ID,
                                lastVersion: {
                                    $lt:
                                        Number.MAX_SAFE_INTEGER
                                }
                            },
                            {
                                $inc: {
                                    lastVersion: 1
                                }
                            },
                            {
                                session,
                                returnDocument: 'after'
                            }
                        );

                    if (
                        !state ||
                        !Number.isSafeInteger(
                            state.lastVersion
                        ) ||
                        state.lastVersion < 1
                    ) {
                        throw new AllocationPolicyConflictError(
                            'Policy version counter is unavailable'
                        );
                    }

                    const policy = {
                        _id: policyId,
                        version: state.lastVersion,
                        name: snapshot.name,
                        entries: snapshot.entries,
                        createdBy: actorId,
                        createdAt: now
                    };

                    await this.versions.insertOne(
                        policy,
                        { session }
                    );

                    await this.audits.insertOne(
                        {
                            policyId,
                            version: policy.version,
                            action:
                                'POLICY_VERSION_CREATED',
                            actorId,
                            at: now
                        },
                        { session }
                    );

                    return policy;
                },
                TRANSACTION_OPTIONS
            );
        } finally {
            await session.endSession();
        }
    }

    async findByVersion(version) {
        requireVersion(version);

        return this.versions.findOne({
            version
        });
    }

    async findById(policyId) {
        if (!(policyId instanceof ObjectId)) {
            throw new AllocationPolicyValidationError(
                'Invalid policy ID'
            );
        }

        return this.versions.findOne({
            _id: policyId
        });
    }

    async listVersions({
        limit = 50,
        skip = 0
    } = {}) {
        requirePagination(limit, skip);

        return this.versions
            .find({})
            .sort({ version: -1 })
            .skip(skip)
            .limit(limit)
            .toArray();
    }

    async getState() {
        const state = await this.state.findOne({
            _id: STATE_ID
        });

        if (!state) {
            throw new AllocationPolicyConflictError(
                'Allocation policy state is unavailable'
            );
        }

        return state;
    }

    async listAudits(policyId) {
        if (!(policyId instanceof ObjectId)) {
            throw new AllocationPolicyValidationError(
                'Invalid policy ID'
            );
        }

        return this.audits
            .find({ policyId })
            .sort({ at: 1, _id: 1 })
            .toArray();
    }

    async activateVersion({ version, actorId }) {
        requireVersion(version);
        requireActorId(actorId);

        const session = this.client.startSession();

        try {
            return await session.withTransaction(
                async () => {
                    // Shared fence with every Allocation mutation.
                    const fence =
                        await this.hierarchy
                            .acquireHierarchyFence(session);

                    const policy =
                        await this.versions.findOne(
                            { version },
                            { session }
                        );

                    if (!policy) {
                        throw new AllocationPolicyNotFoundError();
                    }

                    const currentState =
                        await this.state.findOne(
                            { _id: STATE_ID },
                            { session }
                        );

                    if (!currentState) {
                        throw new AllocationPolicyConflictError(
                            'Policy state is unavailable'
                        );
                    }

                    if (!Array.isArray(policy.entries)) {
                        throw new AllocationPolicyConflictError(
                            'Stored policy snapshot is invalid'
                        );
                    }

                    const hierarchy =
                        await this.hierarchy.listHierarchy({
                            session
                        });

                    let regenerated;

                    try {
                        regenerated =
                            normalizeAllocationPolicyDraft(
                                {
                                    name: policy.name,
                                    shares: policy.entries.map(
                                        (entry) => ({
                                            allocationId:
                                                entry.allocationId,
                                            basisPoints:
                                                entry.basisPoints
                                        })
                                    )
                                },
                                hierarchy
                            );
                    } catch (error) {
                        if (
                            error instanceof
                            AllocationPolicyValidationError
                        ) {
                            throw new AllocationPolicyConflictError(
                                'Policy no longer matches the current allocation hierarchy'
                            );
                        }

                        throw error;
                    }

                    if (
                        !samePolicySnapshot(
                            policy,
                            regenerated
                        )
                    ) {
                        throw new AllocationPolicyConflictError(
                            'Policy snapshot is outdated'
                        );
                    }

                    // Same version + unchanged hierarchy:
                    // return without another activation audit.
                    if (
                        currentState.activeVersion ===
                            version &&
                        currentState.activePolicyId
                            instanceof ObjectId &&
                        currentState.activePolicyId.equals(
                            policy._id
                        )
                    ) {
                        if (
                            currentState
                                .activeHierarchyRevision !==
                            fence.revision
                        ) {
                            throw new AllocationPolicyConflictError(
                                'Publish a new policy version after a hierarchy change'
                            );
                        }

                        return {
                            policyId: policy._id,
                            version,
                            hierarchyRevision:
                                fence.revision,
                            changed: false
                        };
                    }

                    const previousVersion =
                        currentState.activeVersion ?? null;

                    const previousPolicyId =
                        currentState.activePolicyId ?? null;

                    const now = new Date();

                    const updated =
                        await this.state.updateOne(
                            {
                                _id: STATE_ID,
                                activeVersion:
                                    currentState.activeVersion,
                                activePolicyId:
                                    currentState.activePolicyId
                            },
                            {
                                $set: {
                                    activePolicyId:
                                        policy._id,
                                    activeVersion: version,
                                    activeHierarchyRevision:
                                        fence.revision,
                                    activatedAt: now,
                                    activatedBy: actorId
                                }
                            },
                            { session }
                        );

                    if (updated.matchedCount !== 1) {
                        throw new AllocationPolicyConflictError(
                            'Policy activation state changed concurrently'
                        );
                    }

                    await this.audits.insertOne(
                        {
                            policyId: policy._id,
                            version,
                            action: 'POLICY_ACTIVATED',
                            actorId,
                            previousPolicyId,
                            previousVersion,
                            newVersion: version,
                            hierarchyRevision:
                                fence.revision,
                            at: now
                        },
                        { session }
                    );

                    return {
                        policyId: policy._id,
                        version,
                        previousVersion,
                        hierarchyRevision:
                            fence.revision,
                        changed: true
                    };
                },
                TRANSACTION_OPTIONS
            );
        } finally {
            await session.endSession();
        }
    }

    async getActiveVersion() {
        const session = this.client.startSession();

        try {
            return await session.withTransaction(
                async () => {
                    const state =
                        await this.state.findOne(
                            { _id: STATE_ID },
                            { session }
                        );

                    if (!state) {
                        throw new AllocationPolicyConflictError(
                            'Policy state is unavailable'
                        );
                    }

                    if (
                        state.activeVersion === null &&
                        state.activePolicyId === null
                    ) {
                        return null;
                    }

                    if (
                        !(
                            state.activePolicyId
                            instanceof ObjectId
                        ) ||
                        !Number.isSafeInteger(
                            state.activeVersion
                        ) ||
                        state.activeVersion < 1
                    ) {
                        throw new AllocationPolicyConflictError(
                            'Invalid active policy reference'
                        );
                    }

                    const fence =
                        await this.hierarchy
                            .hierarchyControl.findOne(
                                { _id: 'GLOBAL' },
                                { session }
                            );

                    if (
                        !fence ||
                        !Number.isSafeInteger(
                            fence.revision
                        ) ||
                        state.activeHierarchyRevision !==
                            fence.revision
                    ) {
                        throw new AllocationPolicyConflictError(
                            'Active policy is stale after a hierarchy change'
                        );
                    }

                    const policy =
                        await this.versions.findOne(
                            {
                                _id:
                                    state.activePolicyId,
                                version:
                                    state.activeVersion
                            },
                            { session }
                        );

                    if (!policy) {
                        throw new AllocationPolicyConflictError(
                            'Active policy snapshot is missing'
                        );
                    }

                    return policy;
                },
                TRANSACTION_OPTIONS
            );
        } finally {
            await session.endSession();
        }
    }
}
