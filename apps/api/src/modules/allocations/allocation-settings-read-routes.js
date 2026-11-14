import { USER_ROLE } from '@zhr-finance/contracts';
import { AllocationSettingsQueryError, AllocationSettingsCatalogChangedError,
    AllocationSettingsDataError, AllocationSettingsNotFoundError } from './allocation-settings-read-repository.js';

// Defense-in-depth transport allowlists also apply to injected read adapters.
function publicNode(node) {
    return { id: node.id, name: node.name, description: node.description, nodeKind: node.nodeKind,
        parentId: node.parentId, status: node.status, version: node.version, children: node.children.map(publicNode) };
}
function publicPolicy(policy) {
    if (policy === null) return null;
    return { id: policy.id, version: policy.version, name: policy.name, createdAt: policy.createdAt,
        entries: policy.entries.map(entry => ({ allocationId: entry.allocationId, parentId: entry.parentId,
            nodeKind: entry.nodeKind, name: entry.name, basisPoints: entry.basisPoints })) };
}
function publicHierarchy(result) {
    return { hierarchyRevision: result.hierarchyRevision, items: result.items.map(publicNode) };
}
function publicVersions(result) {
    const p = result.pagination;
    return { items: result.items.map(publicPolicy), pagination: { limit: p.limit, skip: p.skip, total: p.total,
        hasNext: p.hasNext, nextSkip: p.nextSkip, catalogVersion: p.catalogVersion } };
}
function publicActive(result) {
    const state = result.policyState;
    return { policyState: { state: state.state, activePolicyId: state.activePolicyId, activeVersion: state.activeVersion,
        activeHierarchyRevision: state.activeHierarchyRevision, hierarchyRevision: state.hierarchyRevision }, policy: publicPolicy(result.policy) };
}

export async function registerAllocationSettingsReadRoutes(app, { settings, guards }) {
    if (['hierarchy', 'versions', 'version', 'active'].some(method => typeof settings?.[method] !== 'function') ||
        typeof guards?.requireAuth !== 'function' || typeof guards?.authorizeRoles !== 'function') {
        throw new TypeError('Allocation settings read repository and authentication guards are required.');
    }
    const options = {
        onRequest: async (_request, reply) => { reply.header('Cache-Control', 'no-store'); },
        preHandler: [guards.requireAuth, guards.authorizeRoles(USER_ROLE.ADMIN, USER_ROLE.FINANCE)]
    };
    async function execute(request, reply, read) {
        try { return await read(); }
        catch (error) {
            let status, code;
            if (error instanceof AllocationSettingsQueryError) { status = 400; code = 'VALIDATION_ERROR'; }
            else if (error instanceof AllocationSettingsCatalogChangedError) { status = 409; code = 'CATALOG_CHANGED'; }
            else if (error instanceof AllocationSettingsNotFoundError) { status = 404; code = 'NOT_FOUND'; }
            else if (error instanceof AllocationSettingsDataError) { status = 500; code = 'ALLOCATION_DATA_INVALID'; }
            else throw error;
            return reply.code(status).send({ error: { code, message: error.message, requestId: request.id } });
        }
    }
    app.get('/hierarchy', options, (request, reply) => execute(request, reply, async () => publicHierarchy(await settings.hierarchy(request.query))));
    app.get('/policies/versions', options, (request, reply) => execute(request, reply, async () => publicVersions(await settings.versions(request.query))));
    app.get('/policies/versions/:version', options, (request, reply) => execute(request, reply, async () => ({ policy: publicPolicy((await settings.version(request.params.version, request.query)).policy) })));
    app.get('/policies/active', options, (request, reply) => execute(request, reply, async () => publicActive(await settings.active(request.query))));
}
