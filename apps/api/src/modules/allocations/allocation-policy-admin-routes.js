import { USER_ROLE } from '@zhr-finance/contracts';
import { AllocationValidationError } from './allocation-domain.js';
import { AllocationNotFoundError } from './allocation-repository.js';
import { AllocationAdminError } from './allocation-admin-domain.js';
import { AllocationPolicyNotFoundError } from './allocation-policy-repository.js';
import { AllocationPolicyValidationError } from './allocation-policy-domain.js';
import { AllocationSettingsQueryError, AllocationSettingsDataError, AllocationSettingsRevisionConflictError } from './allocation-settings-read-repository.js';
import { parseHierarchyCreation, parseHierarchyMetadata, serializeAdministrationMutation, parsePolicyCreation, parsePolicyActivation, parsePolicyPreview, serializeAdministrationContext, serializePolicyPreview, PolicyPreviewHttpValidationError, PolicyAdministrationResponseError } from './allocation-policy-admin-http-contract.js';

export function validPolicyAdministrationOrigin(value) {
    try { const url = new URL(value); return typeof value === 'string' && ['http:', 'https:'].includes(url.protocol) && url.origin === value; }
    catch { return false; }
}
export async function registerPolicyAdministrationRoutes(app, { settings, mutations, guards, allowedOrigin }) {
    if (typeof settings?.administrationContext !== 'function' || typeof settings?.preview !== 'function' || typeof guards?.requireAuth !== 'function' ||
        typeof guards?.authorizeRoles !== 'function' || !validPolicyAdministrationOrigin(allowedOrigin)) throw new TypeError('Policy administration requires read services, authentication and an exact allowed Origin.');
    if (mutations && (typeof mutations.execute !== 'function' || typeof mutations.requests?.assertReady !== 'function' || typeof mutations.ready !== 'function')) throw new TypeError('Policy mutation service and readiness are required.');
    if (mutations) app.addHook('onReady', async () => { await mutations.ready(); });
    const send = (request, reply, status, code, message) => reply.code(status).header('Cache-Control', 'no-store').send({ error: { code, message, requestId: request.id } });
    app.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); });
    app.setErrorHandler((error, request, reply) => {
        if (error instanceof AllocationValidationError || error instanceof PolicyPreviewHttpValidationError || error instanceof AllocationPolicyValidationError || error instanceof AllocationSettingsQueryError ||
            (error instanceof AllocationAdminError && error.code === 'VALIDATION_ERROR') || error.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || error.code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
            return send(request, reply, 400, 'VALIDATION_ERROR', 'Invalid policy administration request.');
        }
        if (error instanceof AllocationNotFoundError) return send(request, reply, 404, 'NOT_FOUND', 'Allocation node not found.');
        if (error instanceof AllocationPolicyNotFoundError) return send(request, reply, 404, 'NOT_FOUND', 'Policy version not found.');
        if (error instanceof AllocationAdminError) {
            const statuses = { FORBIDDEN: 403, NODE_VERSION_CONFLICT: 409, HIERARCHY_REVISION_CONFLICT: 409, POLICY_VERSION_CONFLICT: 409, ACTIVE_POLICY_CONFLICT: 409, POLICY_HIERARCHY_CONFLICT: 409, ADMIN_REQUEST_CONFLICT: 409, ADMIN_OUTCOME_UNKNOWN: 503, ADMIN_DATA_INVALID: 500 };
            if (statuses[error.code]) return send(request, reply, statuses[error.code], error.code, error.code === 'ADMIN_OUTCOME_UNKNOWN' ? 'Administrative outcome is unknown. Reconcile using the original request identity.' : 'Policy administration request could not be completed.');
        }
        if (error instanceof AllocationSettingsRevisionConflictError) return send(request, reply, 409, 'HIERARCHY_REVISION_CONFLICT', 'Allocation hierarchy changed. Refresh before previewing.');
        if (error instanceof AllocationSettingsDataError || error instanceof PolicyAdministrationResponseError) return send(request, reply, 500, 'ADMIN_DATA_INVALID', 'Allocation administration data is inconsistent.');
        return send(request, reply, 500, 'INTERNAL_SERVER_ERROR', 'Internal server error.');
    });
    const auth = [guards.requireAuth, guards.authorizeRoles(USER_ROLE.ADMIN)];
    const origin = async (request, reply) => {
        if (request.headers.origin !== allowedOrigin) return send(request, reply, 403, 'FORBIDDEN', 'Request origin is not allowed.');
    };
    if (mutations) {
        const mutate = (parse, status) => async (request, reply) => {
            if (Object.keys(request.query).length) throw new PolicyPreviewHttpValidationError();
            const command = parse(request.body, request.params.version ?? request.params.allocationId);
            const result = await mutations.execute({ principal: request.authUser, command });
            return reply.code(status).send({ data: serializeAdministrationMutation(result, command) });
        };
        app.post('/nodes', { preHandler: [...auth, origin] }, mutate(parseHierarchyCreation, 201));
        app.patch('/nodes/:allocationId/metadata', { preHandler: [...auth, origin] }, mutate(parseHierarchyMetadata, 200));
        app.post('/policies/versions', { preHandler: [...auth, origin] }, mutate(parsePolicyCreation, 201));
        app.post('/policies/versions/:version/activation', { preHandler: [...auth, origin] }, mutate(parsePolicyActivation, 200));
    }
    app.get('/policies/administration-context', { preHandler: auth }, async request => ({ data: serializeAdministrationContext(await settings.administrationContext(request.query)) }));
    app.post('/policies/preview', { preHandler: [...auth, origin] }, async request => {
        const command = parsePolicyPreview(request.body);
        return { data: serializePolicyPreview(await settings.preview(command, request.query)) };
    });
}
