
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
            'function'
        ) {
            throw new Error(
                'Allocation hierarchy repository is required'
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

        // Read authoritative allocation hierarchy.
        // The caller cannot supply its own hierarchy.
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
                    // A single counter document serializes
                    // policy version assignment.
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

                    // Published version snapshots are
                    // append-only in this repository.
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
            .sort({
                version: -1
            })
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
}
