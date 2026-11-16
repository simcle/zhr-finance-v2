import { apiRequest, ApiError } from './api.js';
const id = v => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);
const counter = (v, min = 0) => Number.isSafeInteger(v) && v >= min && v < Number.MAX_SAFE_INTEGER;
const uuid = v => typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
function exact(v, keys) { if (!v || Object.getPrototypeOf(v) !== Object.prototype || Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v, k))) throw new TypeError('Invalid hierarchy command'); }
export const canAdministerHierarchy = auth => auth.isAuthenticated === true && auth.user?.role === 'ADMIN' && id(auth.user?.id);
export function eligibleHierarchyParents(hierarchy) {
    const eligible = new Set();
    return (hierarchy?.rows ?? []).filter(n => {
        if (n.status !== 'ACTIVE' || (n.parentId !== null && !eligible.has(n.parentId))) return false;
        if (n.nodeKind === 'GROUP') { eligible.add(n.id); return true; }
        return false;
    });
}
export function validateHierarchyAttempt(attempt) {
    exact(attempt, ['operation', 'allocationId', 'body']);
    const { operation, allocationId, body } = attempt;
    if (!uuid(body?.requestId) || !counter(body.expectedHierarchyRevision)) throw new TypeError('Invalid operation identity or revision');
    const metadata = value => {
        if (typeof value !== 'string' || !value.trim() || value.trim().length > 120) throw new TypeError('Nama harus berisi 1–120 karakter.');
    };
    const description = value => { if (typeof value !== 'string' || value.trim().length > 500) throw new TypeError('Deskripsi maksimal 500 karakter.'); };
    if (operation === 'CREATE_NODE') {
        exact(body, ['requestId', 'expectedHierarchyRevision', 'input']); exact(body.input, ['name', 'description', 'nodeKind', 'parentId']);
        if (allocationId !== null || !['GROUP', 'LEAF'].includes(body.input.nodeKind) || !(body.input.parentId === null || id(body.input.parentId)) || (body.input.nodeKind === 'LEAF' && body.input.parentId === null)) throw new TypeError('Pilih parent GROUP untuk LEAF.');
        metadata(body.input.name); description(body.input.description);
    } else if (operation === 'UPDATE_NODE_METADATA') {
        exact(body, ['requestId', 'expectedHierarchyRevision', 'expectedNodeVersion', 'changes']);
        if (!id(allocationId) || !counter(body.expectedNodeVersion, 1)) throw new TypeError('Invalid node identity or version');
        const keys = Object.keys(body.changes ?? {});
        if (!keys.length || keys.some(k => !['name', 'description'].includes(k))) throw new TypeError('Invalid metadata changes');
        if (Object.hasOwn(body.changes, 'name')) metadata(body.changes.name);
        if (Object.hasOwn(body.changes, 'description')) description(body.changes.description);
    } else throw new TypeError('Invalid hierarchy operation');
    return JSON.parse(JSON.stringify(attempt));
}
export function createHierarchyAdminClient(request = apiRequest) {
    return async attempt => {
        const command = validateHierarchyAttempt(attempt);
        const create = command.operation === 'CREATE_NODE';
        const response = await request(create ? '/api/v1/allocations/nodes' : `/api/v1/allocations/nodes/${command.allocationId}/metadata`, { method: create ? 'POST' : 'PATCH', body: command.body });
        const data = response?.data, result = data?.result;
        if (!data || data.requestId !== command.body.requestId || data.operation !== command.operation || typeof data.replayed !== 'boolean' || data.historical !== true || data.changed !== true || !id(result?.targetId) || !Number.isSafeInteger(result.hierarchyRevision) || result.hierarchyRevision < 0 || !Number.isSafeInteger(result.activationRevision) || result.activationRevision < 0 || result.version !== (create ? 1 : command.body.expectedNodeVersion + 1) || (!create && result.targetId !== command.allocationId)) throw new ApiError(502, 'INVALID_RESPONSE', 'Hasil operasi belum dapat dikonfirmasi.');
        return { requestId: data.requestId, operation: data.operation, replayed: data.replayed, historical: true, changed: true,
            result: { targetId: result.targetId, version: result.version, hierarchyRevision: result.hierarchyRevision, activationRevision: result.activationRevision } };
    };
}
export const postHierarchyAttempt = createHierarchyAdminClient();
