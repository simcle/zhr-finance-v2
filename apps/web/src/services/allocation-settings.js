import { apiRequest, ApiError } from './api.js';

const BASE = '/api/v1/allocations';
const invalid = () => new ApiError(502, 'INVALID_RESPONSE', 'Data Allocation Settings tidak valid atau tidak konsisten.');
const integer = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
const id = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const name = value => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120;
const kind = value => ['GROUP', 'LEAF'].includes(value);
function exact(value, keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) throw invalid();
}
function date(value) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) throw invalid();
}

export function parseHierarchy(data) {
    exact(data, ['hierarchyRevision', 'items']);
    if (!integer(data.hierarchyRevision) || !Array.isArray(data.items)) throw invalid();
    const rows = [], seen = new Set(), stack = [];
    for (let i = data.items.length - 1; i >= 0; i--) stack.push({ node: data.items[i], parent: null, depth: 0 });
    while (stack.length) {
        const { node, parent, depth } = stack.pop();
        exact(node, ['id', 'name', 'description', 'nodeKind', 'parentId', 'status', 'version', 'children']);
        if (!id(node.id) || seen.has(node.id) || !name(node.name) || typeof node.description !== 'string' ||
            node.description.length > 500 || node.description.trim() !== node.description || !kind(node.nodeKind) ||
            !['ACTIVE', 'INACTIVE', 'ARCHIVED'].includes(node.status) || !integer(node.version, 1) || !Array.isArray(node.children) ||
            node.parentId !== (parent?.id ?? null) || (parent ? parent.nodeKind !== 'GROUP' : node.nodeKind !== 'GROUP') ||
            (node.nodeKind === 'LEAF' && node.children.length)) throw invalid();
        seen.add(node.id);
        const { children, ...metadata } = node;
        rows.push({ ...metadata, depth });
        for (let i = children.length - 1; i >= 0; i--) stack.push({ node: children[i], parent: node, depth: depth + 1 });
    }
    return { hierarchyRevision: data.hierarchyRevision, rows };
}

export function parsePolicy(policy) {
    exact(policy, ['id', 'version', 'name', 'entries', 'createdAt']);
    if (!id(policy.id) || !integer(policy.version, 1) || !name(policy.name) || !Array.isArray(policy.entries) || !policy.entries.length) throw invalid();
    date(policy.createdAt);
    const byId = new Map(), children = new Map();
    for (const entry of policy.entries) {
        exact(entry, ['allocationId', 'parentId', 'nodeKind', 'name', 'basisPoints']);
        if (!id(entry.allocationId) || byId.has(entry.allocationId) || (entry.parentId !== null && !id(entry.parentId)) ||
            !kind(entry.nodeKind) || !name(entry.name) || !integer(entry.basisPoints) || entry.basisPoints > 10000) throw invalid();
        byId.set(entry.allocationId, entry);
        if (!children.has(entry.parentId)) children.set(entry.parentId, []);
        children.get(entry.parentId).push(entry);
    }
    for (const entry of byId.values()) {
        const parent = byId.get(entry.parentId);
        if ((entry.parentId === null ? entry.nodeKind !== 'GROUP' : !parent || parent.nodeKind !== 'GROUP') ||
            (entry.nodeKind === 'GROUP' ? !children.has(entry.allocationId) : children.has(entry.allocationId))) throw invalid();
    }
    for (const siblings of children.values()) {
        if (siblings.reduce((sum, entry) => sum + entry.basisPoints, 0) !== 10000) throw invalid();
        siblings.sort((a, b) => a.allocationId.localeCompare(b.allocationId));
    }
    const rows = [], stack = (children.get(null) ?? []).map(entry => ({ entry, depth: 0 })).reverse();
    while (stack.length) {
        const { entry, depth } = stack.pop();
        rows.push({ ...entry, depth });
        const nested = children.get(entry.allocationId) ?? [];
        for (let i = nested.length - 1; i >= 0; i--) stack.push({ entry: nested[i], depth: depth + 1 });
    }
    // Parent uniqueness plus root reachability excludes disconnected cycles.
    if (rows.length !== byId.size || !rows.some(entry => entry.nodeKind === 'LEAF')) throw invalid();
    return { id: policy.id, version: policy.version, name: policy.name, createdAt: policy.createdAt, rows };
}

export function parseActive(data) {
    exact(data, ['policyState', 'policy']);
    const s = data.policyState;
    exact(s, ['state', 'activePolicyId', 'activeVersion', 'activeHierarchyRevision', 'hierarchyRevision']);
    if (!integer(s.hierarchyRevision) || !['NONE', 'CURRENT', 'STALE'].includes(s.state)) throw invalid();
    if (s.state === 'NONE') {
        if (s.activePolicyId !== null || s.activeVersion !== null || s.activeHierarchyRevision !== null || data.policy !== null) throw invalid();
        return { policyState: { ...s }, policy: null };
    }
    if (!id(s.activePolicyId) || !integer(s.activeVersion, 1) || !integer(s.activeHierarchyRevision) ||
        (s.state === 'CURRENT' ? s.activeHierarchyRevision !== s.hierarchyRevision : s.activeHierarchyRevision >= s.hierarchyRevision)) throw invalid();
    const policy = parsePolicy(data.policy);
    if (policy.id !== s.activePolicyId || policy.version !== s.activeVersion) throw invalid();
    return { policyState: { ...s }, policy };
}

export function allocationSettingsCheckpoint(context) {
    if (context?.signal?.aborted || (context?.isCurrent && !context.isCurrent())) {
        const error = new Error('Allocation Settings request cancelled.');
        error.name = 'AbortError';
        throw error;
    }
}

export function createAllocationSettingsReader(request = apiRequest) {
    async function read(path, context) {
        allocationSettingsCheckpoint(context);
        // The existing shared API client has no AbortSignal parameter. Cooperate
        // between awaits without changing its contract or hiding a delivered 401.
        const data = await request(path);
        allocationSettingsCheckpoint(context);
        return data;
    }
    return {
        async hierarchy(context) { return parseHierarchy(await read(`${BASE}/hierarchy`, context)); },
        async active(context) { return parseActive(await read(`${BASE}/policies/active`, context)); },
        async version(version, context) {
            if (!integer(version, 1)) throw new TypeError('Policy version tidak valid.');
            const data = await read(`${BASE}/policies/versions/${version}`, context);
            exact(data, ['policy']);
            const policy = parsePolicy(data.policy);
            if (policy.version !== version) throw invalid();
            return policy;
        },
        async versions({ limit = 50 } = {}, context) {
            if (!integer(limit, 1) || limit > 100) throw new TypeError('Limit tidak valid.');
            const MAX_ITEMS = 5000, MAX_PAGES = 100, MAX_RESTARTS = 2;
            for (let restart = 0; restart <= MAX_RESTARTS; restart++) {
                allocationSettingsCheckpoint(context);
                const result = [], ids = new Set();
                let token, total;
                try {
                    for (let page = 0; page < MAX_PAGES; page++) {
                        const skip = result.length;
                        const params = new URLSearchParams({ limit: String(limit), skip: String(skip) });
                        if (token) params.set('catalogVersion', token);
                        const data = await read(`${BASE}/policies/versions?${params}`, context);
                        exact(data, ['items', 'pagination']);
                        const p = data.pagination;
                        exact(p, ['limit', 'skip', 'total', 'hasNext', 'nextSkip', 'catalogVersion']);
                        if (!Array.isArray(data.items) || p.limit !== limit || p.skip !== skip || !integer(p.total) ||
                            typeof p.catalogVersion !== 'string' || !/^[a-f0-9]{64}$/.test(p.catalogVersion) ||
                            (token !== undefined && (p.catalogVersion !== token || p.total !== total))) throw invalid();
                        if (p.total > MAX_ITEMS) throw new ApiError(502, 'LIST_INCOMPLETE', 'Riwayat policy melebihi batas pemuatan.');
                        total = p.total; token = p.catalogVersion;
                        const count = Math.min(limit, Math.max(0, total - skip)), more = skip + count < total;
                        if (data.items.length !== count || p.hasNext !== more || p.nextSkip !== (more ? skip + limit : null)) throw invalid();
                        for (const item of data.items) {
                            const policy = parsePolicy(item);
                            if (ids.has(policy.id) || policy.version !== total - result.length) throw invalid();
                            ids.add(policy.id); result.push(policy);
                        }
                        if (!more) return result;
                    }
                    throw new ApiError(502, 'LIST_INCOMPLETE', 'Riwayat policy tidak dapat dimuat seluruhnya.');
                } catch (error) {
                    if (!(error instanceof ApiError && error.status === 409 && error.code === 'CATALOG_CHANGED')) throw error;
                    allocationSettingsCheckpoint(context);
                    if (restart === MAX_RESTARTS) throw error;
                }
            }
        }
    };
}
export const allocationSettingsReader = createAllocationSettingsReader();
