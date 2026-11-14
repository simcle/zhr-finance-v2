import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { AllocationSettingsReadRepository } from '../src/modules/allocations/allocation-settings-read-repository.js';

export const ROOT_ID = new ObjectId('507f1f77bcf86cd799439011');
export const LEAF_ID = new ObjectId('507f1f77bcf86cd799439012');
export const ACTOR_ID = new ObjectId('507f1f77bcf86cd799439013');
const at = new Date('2026-11-13T03:00:00.000Z');
export function clone(value) {
    if (value instanceof ObjectId) return new ObjectId(value.toHexString());
    if (value instanceof Date) return new Date(value.getTime());
    if (Array.isArray(value)) return value.map(clone);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
    return value;
}
export function allocation(id, name, nodeKind, parentId = null, status = 'ACTIVE') {
    return { _id: id, name, description: '', nodeKind, parentId, status, version: 1, hierarchyVersion: 0,
        createdBy: ACTOR_ID, updatedBy: ACTOR_ID, createdAt: at, updatedAt: at, privateMetadata: 'PRIVATE' };
}
export function policy(version = 1) {
    return { _id: new ObjectId(version.toString(16).padStart(24, '0')), version, name: `Policy ${version}`,
        createdAt: at, createdBy: ACTOR_ID, privateMetadata: 'PRIVATE', entries: [
            { allocationId: ROOT_ID, parentId: null, nodeKind: 'GROUP', name: 'Root', basisPoints: 10000 },
            { allocationId: LEAF_ID, parentId: ROOT_ID, nodeKind: 'LEAF', name: 'Leaf', basisPoints: 10000 }
        ] };
}
function matches(record, query) {
    return Object.entries(query).every(([key, value]) => record[key] instanceof ObjectId ? record[key].equals(value) : record[key] === value);
}

export function fixture() {
    const state = {
        allocations: [allocation(ROOT_ID, 'Root', 'GROUP'), allocation(LEAF_ID, 'Leaf', 'LEAF', ROOT_ID)],
        allocation_hierarchy_control: [{ _id: 'GLOBAL', revision: 2, fenceVersion: 6 }],
        allocation_policy_versions: [policy()],
        allocation_policy_state: [{ _id: 'GLOBAL', lastVersion: 1, activePolicyId: policy()._id, activeVersion: 1,
            activeHierarchyRevision: 2, activatedBy: ACTOR_ID, activatedAt: at }]
    };
    const calls = [];
    const hooks = { onRead: null };
    const checkOptions = (options, name, method) => {
        assert.ok(options?.session?.snapshot, `${name}.${method} must use a snapshot session`);
        calls.push({ name, method }); hooks.onRead?.(name, method);
        return options.session.snapshot[name] ?? [];
    };
    const client = {
        startSession() {
            return {
                snapshot: null,
                async withTransaction(callback, options) {
                    assert.deepEqual(options, { readPreference: 'primary', readConcern: { level: 'snapshot' } });
                    this.snapshot = clone(state); calls.push({ method: 'snapshot' }); return callback();
                },
                async endSession() { calls.push({ method: 'endSession' }); }
            };
        },
        db(name) {
            assert.equal(name, 'mock');
            return { collection(collectionName) {
                assert.ok(['allocations', 'allocation_audits', 'allocation_hierarchy_control',
                    'allocation_policy_versions', 'allocation_policy_state', 'allocation_policy_audits'].includes(collectionName));
                const methods = {
                    async findOne(query, options) { return clone(checkOptions(options, collectionName, 'findOne').find(record => matches(record, query)) ?? null); },
                    async countDocuments(query, options) { return checkOptions(options, collectionName, 'countDocuments').filter(record => matches(record, query)).length; },
                    find(query, options) {
                        let records = clone(checkOptions(options, collectionName, 'find').filter(record => matches(record, query)));
                        let skip = 0, limit = Infinity;
                        const cursor = {
                            sort(fields) {
                                records.sort((a, b) => {
                                    for (const [field, direction] of Object.entries(fields)) {
                                        const x = a[field] instanceof ObjectId ? a[field].toHexString() : a[field];
                                        const y = b[field] instanceof ObjectId ? b[field].toHexString() : b[field];
                                        if (x < y) return -direction; if (x > y) return direction;
                                    }
                                    return 0;
                                }); return cursor;
                            },
                            skip(value) { skip = value; return cursor; },
                            limit(value) { limit = value; return cursor; },
                            async toArray() { return records.slice(skip, skip + limit); }
                        };
                        return cursor;
                    }
                };
                return new Proxy(methods, { get(target, property) {
                    if (property in target) return target[property];
                    throw new Error(`Unexpected collection operation: ${collectionName}.${String(property)}`);
                } });
            } };
        }
    };
    const repo = new AllocationSettingsReadRepository({ client, databaseName: 'mock' });
    function empty() {
        state.allocations = []; state.allocation_policy_versions = [];
        state.allocation_hierarchy_control = [{ _id: 'GLOBAL', revision: 0, fenceVersion: 0 }];
        state.allocation_policy_state = [{ _id: 'GLOBAL', lastVersion: 0, activePolicyId: null, activeVersion: null }];
    }
    return { state, calls, hooks, client, repo, empty };
}
