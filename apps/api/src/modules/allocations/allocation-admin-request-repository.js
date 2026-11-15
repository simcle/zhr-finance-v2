import { ObjectId } from 'mongodb';
import { canonicalAdminHash, normalizeAdminCommand, safeCounter, adminError } from './allocation-admin-domain.js';

export class AllocationAdminRequestRepository {
    constructor({ client, databaseName }) {
        this.requests = client.db(databaseName).collection('allocation_admin_requests');
    }
    // Explicit provisioning only. Not imported/called by startup or read APIs.
    async ensureIndexes() {
        await this.requests.createIndex({ actorId: 1, requestId: 1 }, { unique: true, name: 'uq_allocation_admin_actor_request' });
    }
    async assertReady() {
        let indexes;
        try { indexes = await this.requests.listIndexes().toArray(); }
        catch (error) { if (error.code === 26) throw adminError('ADMIN_DATA_INVALID'); throw error; }
        const identity = indexes.find(index => index.unique === true && !index.partialFilterExpression && !index.sparse &&
            JSON.stringify(index.key) === JSON.stringify({ actorId: 1, requestId: 1 }));
        if (!identity || indexes.some(index => index.expireAfterSeconds !== undefined)) throw adminError('ADMIN_DATA_INVALID');
    }
    find(actorId, requestId, session) {
        return this.requests.findOne({ actorId, requestId }, session ? { session } : { readConcern: { level: 'majority' }, readPreference: 'primary' });
    }
    async claim(record, session) { await this.requests.insertOne(record, { session }); }
    async complete(record, result, session) {
        const updated = await this.requests.updateOne({ _id: record._id, commandHash: record.commandHash, state: 'IN_PROGRESS' },
            { $set: { state: 'SUCCEEDED', target: result.result.targetId, result, completedAt: new Date() } }, { session });
        if (updated.matchedCount !== 1) throw adminError('ADMIN_DATA_INVALID');
    }
    replay(record, hash) {
        try {
            if (record.commandHash !== canonicalAdminHash(normalizeAdminCommand(record.command))) throw adminError('ADMIN_DATA_INVALID');
        } catch { throw adminError('ADMIN_DATA_INVALID'); }
        if (record.commandHash !== hash) throw adminError('ADMIN_REQUEST_CONFLICT');
        const result = record.result;
        const isId = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
        if (!(record._id instanceof ObjectId) || !(record.actorId instanceof ObjectId) || record.state !== 'SUCCEEDED' || !result ||
            record.operation !== record.command.operation || record.requestId !== record.command.requestId ||
            result.requestId !== record.requestId || result.operation !== record.operation || result.historical !== true || result.replayed !== false ||
            typeof result.changed !== 'boolean' || !isId(result.result?.targetId) || record.target !== result.result.targetId ||
            !safeCounter(result.result.version, 1) || !safeCounter(result.result.hierarchyRevision) || !safeCounter(result.result.activationRevision) ||
            !Array.isArray(result.auditReferences) || result.auditReferences.length !== (result.changed ? 1 : 0) ||
            result.auditReferences.some(ref => !isId(ref.id) || ref.collection !== (record.operation.includes('POLICY') ? 'allocation_policy_audits' : 'allocation_audits'))) throw adminError('ADMIN_DATA_INVALID');
        return { ...record.result, replayed: true };
    }
}
