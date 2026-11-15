import { ObjectId } from 'mongodb';
import { AllocationRepository, AllocationConflictError } from './allocation-repository.js';
import { AllocationPolicyRepository, AllocationPolicyConflictError } from './allocation-policy-repository.js';
import { AllocationAdminRequestRepository } from './allocation-admin-request-repository.js';
import { authorizeAdmin, normalizeAdminCommand, canonicalAdminHash, adminError, activationRevision, safeCounter } from './allocation-admin-domain.js';

import { AdminDeadline, AdminDeadlineError, assertAdminTransport, deadlineCollection, runAdminTransaction } from './allocation-admin-deadline.js';

const outcome = (code, cause) => Object.assign(adminError(code), { cause });
const pattern = (value, expected) => value && JSON.stringify(value) === JSON.stringify(expected);

// INTERNAL ONLY. principal must be the server-owned authUser established by
// requireAuth/authorizeRoles, not an object copied from a request body.
export class AllocationAdminService {
    constructor({ client, databaseName, allocations, policies, requests, clock, diagnostic = () => {} }) {
        this.client = client;
        this.clock = clock;
        this.diagnostic = diagnostic;
        this.allocations = allocations ?? new AllocationRepository({ client, databaseName });
        this.policies = policies ?? new AllocationPolicyRepository({ client, databaseName, allocations: this.allocations });
        this.requests = requests ?? new AllocationAdminRequestRepository({ client, databaseName });
    }
    report(event, phase) {
        // Never pass raw errors, URIs, credentials, principals or command payloads.
        try { Promise.resolve(this.diagnostic({ event, phase })).catch(() => {}); }
        catch { /* Diagnostics cannot replace the operation outcome. */ }
    }
    scoped(budget, evidence) {
        const wrap = (collection, name) => deadlineCollection(collection, budget, name,
            (error, collection, operation) => evidence.set(error, { collection, operation }));
        const scoped = Object.create(this);
        scoped.allocations = Object.create(this.allocations);
        for (const [key, name] of [['allocations', 'allocations'], ['audits', 'allocation_audits'], ['hierarchyControl', 'allocation_hierarchy_control']]) {
            scoped.allocations[key] = wrap(this.allocations[key], name);
        }
        scoped.policies = Object.create(this.policies);
        scoped.policies.hierarchy = scoped.allocations;
        for (const [key, name] of [['versions', 'allocation_policy_versions'], ['state', 'allocation_policy_state'], ['audits', 'allocation_policy_audits']]) {
            scoped.policies[key] = wrap(this.policies[key], name);
        }
        scoped.requests = Object.create(this.requests);
        scoped.requests.requests = wrap(this.requests.requests, 'allocation_admin_requests');
        return scoped;
    }
    async cleanup(session, phase) {
        try { await session.endSession(); }
        catch { this.report('ADMIN_SESSION_CLEANUP_FAILED', phase); }
    }
    async policyCounterInconsistent(budget, version) {
        const session = this.client.startSession();
        try {
            budget.check();
            session.startTransaction({ readPreference: 'primary', readConcern: { level: 'snapshot' },
                writeConcern: { w: 'majority' }, maxCommitTimeMS: Math.max(1, Math.floor(budget.remaining())) });
            const state = await this.policies.state.findOne({ _id: 'GLOBAL' }, { session });
            const snapshot = await this.policies.versions.findOne({ version }, { session });
            budget.check();
            await session.commitTransaction();
            return state && safeCounter(state.lastVersion) && snapshot?._id instanceof ObjectId &&
                snapshot.version === version && state.lastVersion < version;
        } finally { await this.cleanup(session, 'reconciliation'); }
    }
    async execute({ principal, command }) {
        const actorId = new ObjectId(authorizeAdmin(principal).toHexString());
        const normalized = normalizeAdminCommand(command);
        const commandHash = canonicalAdminHash(normalized);
        assertAdminTransport(this.client);
        const budget = new AdminDeadline(this.clock), evidence = new WeakMap();
        const scoped = this.scoped(budget, evidence);
        let session, attempted = false;
        try {
            await scoped.requests.assertReady();
            const existing = await scoped.requests.find(actorId, normalized.requestId);
            if (existing) return scoped.requests.replay(existing, commandHash);
            budget.check();
            const auditId = new ObjectId();
            const record = { _id: new ObjectId(), actorId, requestId: normalized.requestId, commandHash,
                operation: normalized.operation, target: normalized.allocationId ?? normalized.version ?? null,
                command: normalized, state: 'IN_PROGRESS', createdAt: new Date() };
            session = this.client.startSession();
            return await runAdminTransaction(session, budget, async () => {
                const replay = await scoped.requests.find(actorId, normalized.requestId, session);
                if (replay) return scoped.requests.replay(replay, commandHash);
                attempted = true;
                await scoped.requests.claim(record, session);
                const result = await scoped.apply(normalized, actorId, auditId, session);
                await scoped.requests.complete(record, result, session);
                return result;
            }, event => this.report(event, budget.phase));
        } catch (error) {
            const unknownCommit = error?.hasErrorLabel?.('UnknownTransactionCommitResult') === true;
            const duplicate = evidence.get(error);
            const requestCollision = duplicate?.collection === 'allocation_admin_requests' && duplicate.operation === 'insertOne' &&
                pattern(error.keyPattern, { actorId: 1, requestId: 1 }) && (!error.keyValue ||
                    (error.keyValue.actorId?.equals?.(actorId) && error.keyValue.requestId === normalized.requestId));
            const policyCollision = duplicate?.collection === 'allocation_policy_versions' && duplicate.operation === 'insertOne' &&
                pattern(error.keyPattern, { version: 1 }) && safeCounter(error.keyValue?.version, 1) &&
                normalized.operation === 'CREATE_POLICY_VERSION' && error.keyValue.version === normalized.expectedLastVersion + 1;
            if (!unknownCommit && policyCollision) {
                try {
                    budget.enter('reconciliation'); budget.check();
                    if (await scoped.policyCounterInconsistent(budget, error.keyValue.version)) throw outcome('ADMIN_DATA_INVALID', error);
                } catch (proofError) {
                    if (proofError.code === 'ADMIN_DATA_INVALID') throw proofError;
                }
                throw outcome('ADMIN_OUTCOME_UNKNOWN', error);
            }
            if (attempted && (unknownCommit || requestCollision || error instanceof AdminDeadlineError ||
                error?.hasErrorLabel?.('TransientTransactionError') || /Mongo(Network|OperationTimeout|ServerSelection)/.test(error?.name ?? '') || error?.name === 'AbortError')) {
                try {
                    budget.enter('reconciliation'); budget.check();
                    const committed = await scoped.requests.find(actorId, normalized.requestId);
                    if (committed) return scoped.requests.replay(committed, commandHash);
                } catch (lookupError) {
                    if (['ADMIN_REQUEST_CONFLICT', 'ADMIN_DATA_INVALID'].includes(lookupError.code)) throw lookupError;
                }
                throw outcome('ADMIN_OUTCOME_UNKNOWN', error);
            }
            // Other duplicate indexes are not evidence of request idempotency.
            if (error?.code === 11000 || error instanceof AdminDeadlineError || error?.name === 'AbortError') throw outcome('ADMIN_OUTCOME_UNKNOWN', error);
            if (error instanceof AllocationPolicyConflictError) throw outcome('POLICY_HIERARCHY_CONFLICT', error);
            if (error instanceof AllocationConflictError) throw outcome('ADMIN_DATA_INVALID', error);
            throw error;
        } finally {
            if (session) await this.cleanup(session, budget.phase);
            budget.close();
        }
    }
    async apply(command, actorId, auditId, session) {
        const { operation, requestId, expectedHierarchyRevision } = command;
        const common = { actorId, session, expectedHierarchyRevision, auditId };
        const beforeState = await this.policies.state.findOne({ _id: 'GLOBAL' }, { session });
        if (!beforeState || !safeCounter(beforeState.lastVersion)) throw adminError('ADMIN_DATA_INVALID');
        activationRevision(beforeState);
        if (beforeState.activeVersion === null ? beforeState.activePolicyId !== null :
            !safeCounter(beforeState.activeVersion, 1) || beforeState.activeVersion > beforeState.lastVersion || !(beforeState.activePolicyId instanceof ObjectId)) throw adminError('ADMIN_DATA_INVALID');
        if (beforeState.activePolicyId !== null && !await this.policies.versions.findOne({ _id: beforeState.activePolicyId, version: beforeState.activeVersion }, { session })) throw adminError('ADMIN_DATA_INVALID');
        let value, collection = 'allocation_audits', changed = true;
        switch (operation) {
            case 'CREATE_NODE': value = await this.allocations.create({ ...common, input: command.input }); break;
            case 'UPDATE_NODE_METADATA': value = await this.allocations.updateMetadata({ ...common,
                allocationId: command.allocationId, changes: command.changes, expectedNodeVersion: command.expectedNodeVersion }); break;
            case 'CREATE_POLICY_VERSION':
                collection = 'allocation_policy_audits';
                value = await this.policies.createVersion({ ...common, input: command.input, expectedLastVersion: command.expectedLastVersion }); break;
            case 'ACTIVATE_POLICY':
                collection = 'allocation_policy_audits';
                value = await this.policies.activateVersion({ ...common, version: command.version,
                    expectedActiveVersion: command.expectedActiveVersion, expectedActivationRevision: command.expectedActivationRevision });
                changed = value.changed; break;
            default: throw adminError('VALIDATION_ERROR');
        }
        const control = await this.allocations.hierarchyControl.findOne({ _id: 'GLOBAL' }, { session });
        const policyState = await this.policies.getState({ session });
        if (!control || !Number.isSafeInteger(control.revision) || control.revision < 0) throw adminError('ADMIN_DATA_INVALID');
        return { requestId, operation, replayed: false, historical: true, changed,
            result: { targetId: (value._id ?? value.policyId).toHexString(),
                version: value.version, hierarchyRevision: control.revision,
                activationRevision: activationRevision(policyState) },
            auditReferences: changed ? [{ collection, id: auditId.toHexString() }] : [] };
    }
}
