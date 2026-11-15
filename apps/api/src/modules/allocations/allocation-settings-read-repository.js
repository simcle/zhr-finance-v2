import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { AllocationRepository, AllocationConflictError } from './allocation-repository.js';
import { AllocationPolicyRepository } from './allocation-policy-repository.js';
import { normalizeCreateAllocationNode } from './allocation-domain.js';
import { deriveAllocationBalanceHierarchy } from './allocation-balance-domain.js';
import { distributeAllocationAmount, normalizeAllocationPolicyDraft, AllocationPolicyValidationError } from './allocation-policy-domain.js';
import { activationRevision, expectedCounter } from './allocation-admin-domain.js';

export class AllocationSettingsQueryError extends Error {}
export class AllocationSettingsCatalogChangedError extends Error {}
export class AllocationSettingsDataError extends Error {}
export class AllocationSettingsNotFoundError extends Error {}
export class AllocationSettingsRevisionConflictError extends Error {}

const POLICY_PROJECTION = { _id: 1, version: 1, name: 1, entries: 1, createdAt: 1 };
const safeInteger = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const inconsistent = () => new AllocationSettingsDataError('Allocation configuration data is inconsistent.');

function integer(value, fallback, min, max = Number.MAX_SAFE_INTEGER) {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) throw new AllocationSettingsQueryError('Invalid integer parameter.');
    const number = Number(value);
    if (!safeInteger(number, min) || number > max) throw new AllocationSettingsQueryError('Integer parameter out of range.');
    return number;
}

export function parseSettingsQuery(query = {}, paginated = false) {
    const allowed = paginated ? ['limit', 'skip', 'catalogVersion'] : [];
    for (const key of Object.keys(query)) {
        if (!allowed.includes(key)) throw new AllocationSettingsQueryError('Unsupported query parameter.');
    }
    if (!paginated) return {};
    const limit = integer(query.limit, 50, 1, 100);
    const skip = integer(query.skip, 0, 0, Number.MAX_SAFE_INTEGER - 100);
    const catalogVersion = query.catalogVersion;
    if (catalogVersion !== undefined && (typeof catalogVersion !== 'string' || !/^[a-f0-9]{64}$/.test(catalogVersion))) {
        throw new AllocationSettingsQueryError('Invalid catalogVersion.');
    }
    if (skip > 0 && catalogVersion === undefined) throw new AllocationSettingsQueryError('catalogVersion is required after the first page.');
    return { limit, skip, catalogVersion };
}

export function parsePolicyVersion(value) {
    const version = integer(value, undefined, 1);
    if (version === undefined) throw new AllocationSettingsQueryError('Policy version is required.');
    return version;
}

function entryDto(entry) {
    return { allocationId: entry.allocationId.toHexString(), parentId: entry.parentId?.toHexString() ?? null,
        nodeKind: entry.nodeKind, name: entry.name, basisPoints: entry.basisPoints };
}

function policyDto(record) {
    try {
        if (!(record?._id instanceof ObjectId) || !safeInteger(record.version, 1) ||
            !(record.createdAt instanceof Date) || !Number.isFinite(record.createdAt.getTime())) throw inconsistent();
        // Existing domain validates the immutable snapshot, independently of today's hierarchy.
        // Zero preview is pure and does not touch balances, ledgers, or policy state.
        distributeAllocationAmount({ policy: record, amount: 0 });
        return { id: record._id.toHexString(), version: record.version, name: record.name,
            entries: record.entries.map(entryDto), createdAt: record.createdAt.toISOString() };
    } catch { throw inconsistent(); }
}

function hierarchyDto(hierarchy) {
    try {
        deriveAllocationBalanceHierarchy({ hierarchy, balances: [] });
        const result = [], index = new Map();
        const pending = hierarchy.map(node => ({ node, destination: result }));
        while (pending.length) {
            const { node, destination } = pending.pop();
            const normalized = normalizeCreateAllocationNode({ name: node.name, description: node.description,
                nodeKind: node.nodeKind, parentId: node.parentId });
            if (!safeInteger(node.version, 1) || normalized.name !== node.name || normalized.description !== node.description) throw inconsistent();
            const dto = { id: node._id.toHexString(), name: node.name, description: node.description,
                nodeKind: node.nodeKind, parentId: node.parentId?.toHexString() ?? null,
                status: node.status, version: node.version, children: [] };
            destination.push(dto); index.set(dto.id, dto);
            for (const child of node.children) pending.push({ node: child, destination: dto.children });
        }
        const compare = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        result.sort(compare);
        for (const node of index.values()) node.children.sort(compare);
        return { items: result, index };
    } catch { throw inconsistent(); }
}

export class AllocationSettingsReadRepository {
    constructor({ client, databaseName, allocations, policies }) {
        if (!client || !databaseName) throw new TypeError('MongoDB client and databaseName are required.');
        this.client = client;
        this.allocations = allocations ?? new AllocationRepository({ client, databaseName });
        this.policies = policies ?? new AllocationPolicyRepository({ client, databaseName, allocations: this.allocations });
    }

    async snapshot(read) {
        const session = this.client.startSession();
        try {
            return await session.withTransaction(() => read(session), {
                readPreference: 'primary', readConcern: { level: 'snapshot' }
            });
        } finally { await session.endSession(); }
    }

    async control(session) {
        const control = await this.allocations.hierarchyControl.findOne({ _id: 'GLOBAL' }, { session });
        if (!safeInteger(control?.revision) || !safeInteger(control.fenceVersion)) throw inconsistent();
        return control;
    }

    // Existing policy read methods do not accept caller sessions. Use their collection
    // handles for snapshot-consistent reads, retaining the existing domain validation.
    async policyState(session) {
        const state = await this.policies.state.findOne({ _id: 'GLOBAL' }, { session });
        if (!state || !safeInteger(state.lastVersion)) throw inconsistent();
        return state;
    }

    async catalogSize(state, session) {
        const count = await this.policies.versions.countDocuments({}, { session });
        const latest = await this.policies.versions.find({}, { session, projection: { version: 1 } })
            .sort({ version: -1 }).limit(1).toArray();
        if (count !== state.lastVersion || (count > 0 && latest[0]?.version !== state.lastVersion)) throw inconsistent();
        return count;
    }

    async readHierarchy(session) {
        let hierarchy;
        try { hierarchy = await this.allocations.listHierarchy({ session }); }
        catch (error) {
            if (error instanceof AllocationConflictError) throw inconsistent();
            throw error;
        }
        return { hierarchy, ...hierarchyDto(hierarchy) };
    }

    async hierarchy(query = {}) {
        parseSettingsQuery(query);
        return this.snapshot(async session => {
            const control = await this.control(session);
            const tree = await this.readHierarchy(session);
            return { hierarchyRevision: control.revision, items: tree.items };
        });
    }

    async versions(query = {}) {
        const filters = parseSettingsQuery(query, true);
        return this.snapshot(async session => {
            const state = await this.policyState(session);
            const total = await this.catalogSize(state, session);
            // Policy versions are immutable and the transactional counter changes on
            // every append. Activation or hierarchy edits do not reorder this catalog.
            const catalogVersion = createHash('sha256').update(`allocation-policy-versions:v1:${state.lastVersion}`).digest('hex');
            if (filters.catalogVersion !== undefined && filters.catalogVersion !== catalogVersion) {
                throw new AllocationSettingsCatalogChangedError('Policy version catalog changed; restart from the first page.');
            }
            const records = await this.policies.versions.find({}, { session, projection: POLICY_PROJECTION })
                .sort({ version: -1 }).skip(filters.skip).limit(filters.limit).toArray();
            const expectedLength = Math.min(filters.limit, Math.max(0, total - filters.skip));
            if (records.length !== expectedLength || records.some((record, index) => record.version !== total - filters.skip - index)) throw inconsistent();
            const items = records.map(policyDto);
            const hasNext = filters.skip + items.length < total;
            return { items, pagination: { limit: filters.limit, skip: filters.skip, total, hasNext,
                nextSkip: hasNext ? filters.skip + filters.limit : null, catalogVersion } };
        });
    }

    async version(value, query = {}) {
        const version = parsePolicyVersion(value); parseSettingsQuery(query);
        return this.snapshot(async session => {
            const record = await this.policies.versions.findOne({ version }, { session, projection: POLICY_PROJECTION });
            if (!record) throw new AllocationSettingsNotFoundError('Policy version not found.');
            const policy = policyDto(record);
            if (policy.version !== version) throw inconsistent();
            return { policy };
        });
    }

    async administrationContext(query = {}) {
        parseSettingsQuery(query);
        return this.snapshot(async session => {
            // Reuse the complete active-state validator within this SAME snapshot.
            const active = await this.activeSnapshot(session);
            const state = await this.policyState(session);
            let revision;
            try { revision = activationRevision(state); } catch { throw inconsistent(); }
            return { hierarchyRevision: active.policyState.hierarchyRevision, lastVersion: state.lastVersion,
                activePolicyId: active.policyState.activePolicyId, activeVersion: active.policyState.activeVersion,
                activeHierarchyRevision: active.policyState.activeHierarchyRevision, activationRevision: revision };
        });
    }

    async preview({ expectedHierarchyRevision, amount, input }, query = {}) {
        parseSettingsQuery(query); expectedCounter(expectedHierarchyRevision);
        if (!Number.isSafeInteger(amount) || amount < 0) throw new AllocationPolicyValidationError('Invalid preview amount.');
        // Detach caller-owned draft identifiers/arrays before the first await.
        const draft = { ...input, shares: Array.isArray(input?.shares) ? input.shares.map(share => ({ ...share,
            allocationId: share?.allocationId instanceof ObjectId ? new ObjectId(share.allocationId.toHexString()) : share?.allocationId })) : input?.shares };
        return this.snapshot(async session => {
            const control = await this.control(session);
            if (control.revision !== expectedHierarchyRevision) throw new AllocationSettingsRevisionConflictError('Hierarchy revision changed.');
            const { hierarchy } = await this.readHierarchy(session);
            const policy = normalizeAllocationPolicyDraft(draft, hierarchy);
            const distribution = distributeAllocationAmount({ policy, amount });
            return { hierarchyRevision: control.revision, amount, policy: { name: policy.name, entries: policy.entries.map(entryDto) },
                distribution: distribution.map(entry => ({ allocationId: entry.allocationId.toHexString(), amount: entry.amount })),
                totalAllocated: distribution.reduce((sum, entry) => sum + entry.amount, 0) };
        });
    }

    async active(query = {}) {
        parseSettingsQuery(query);
        return this.snapshot(session => this.activeSnapshot(session));
    }

    async activeSnapshot(session) {
            const control = await this.control(session);
            const state = await this.policyState(session);
            await this.catalogSize(state, session);
            const tree = await this.readHierarchy(session);
            const hierarchy = tree.hierarchy;
            const none = state.activePolicyId === null && state.activeVersion === null;
            if (none) {
                if (state.activeHierarchyRevision != null || state.activatedAt != null || state.activatedBy != null) throw inconsistent();
                return { policyState: { state: 'NONE', activePolicyId: null, activeVersion: null,
                    activeHierarchyRevision: null, hierarchyRevision: control.revision }, policy: null };
            }
            if (!(state.activePolicyId instanceof ObjectId) || !safeInteger(state.activeVersion, 1) || state.activeVersion > state.lastVersion ||
                !safeInteger(state.activeHierarchyRevision) || state.activeHierarchyRevision > control.revision ||
                !(state.activatedAt instanceof Date) || !Number.isFinite(state.activatedAt.getTime()) || !(state.activatedBy instanceof ObjectId)) throw inconsistent();
            const record = await this.policies.versions.findOne({ _id: state.activePolicyId, version: state.activeVersion },
                { session, projection: POLICY_PROJECTION });
            if (!record) throw inconsistent();
            const policy = policyDto(record);
            if (policy.id !== state.activePolicyId.toHexString() || policy.version !== state.activeVersion) throw inconsistent();
            // Parent/type/ID references cannot change under existing hierarchy contracts.
            for (const entry of policy.entries) {
                const node = tree.index.get(entry.allocationId);
                if (!node || node.parentId !== entry.parentId || node.nodeKind !== entry.nodeKind) throw inconsistent();
            }
            const current = state.activeHierarchyRevision === control.revision;
            if (current) {
                try {
                    const regenerated = normalizeAllocationPolicyDraft({ name: record.name,
                        shares: record.entries.map(entry => ({ allocationId: entry.allocationId, basisPoints: entry.basisPoints })) }, hierarchy);
                    if (regenerated.name !== record.name || JSON.stringify(regenerated.entries.map(entryDto)) !== JSON.stringify(policy.entries)) throw inconsistent();
                } catch { throw inconsistent(); }
            }
            return { policyState: { state: current ? 'CURRENT' : 'STALE', activePolicyId: policy.id,
                activeVersion: policy.version, activeHierarchyRevision: state.activeHierarchyRevision,
                hierarchyRevision: control.revision }, policy };
    }
}
