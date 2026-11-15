import { ObjectId } from 'mongodb';
import { normalizeAdminCommand, expectedCounter } from './allocation-admin-domain.js';

export class PolicyPreviewHttpValidationError extends Error {}
export class PolicyAdministrationResponseError extends Error {}
const invalid = () => { throw new PolicyPreviewHttpValidationError('Invalid policy preview request.'); };
const corrupt = () => { throw new PolicyAdministrationResponseError('Invalid administration response.'); };
const id = v => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);
const integer = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
function exact(value, keys, optional = []) {
    if (!value || Object.getPrototypeOf(value) !== Object.prototype) invalid();
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Reflect.ownKeys(descriptors).some(k => !keys.includes(k) && !optional.includes(k)) || Reflect.ownKeys(descriptors).some(k => !descriptors[k].enumerable || !Object.hasOwn(descriptors[k], 'value')) || keys.some(k => !descriptors[k]?.enumerable || !Object.hasOwn(descriptors[k], 'value'))) invalid();
}
export function parsePolicyPreview(body) {
    exact(body, ['expectedHierarchyRevision', 'amount', 'input']);
    expectedCounter(body.expectedHierarchyRevision);
    if (!integer(body.amount)) invalid();
    exact(body.input, ['name', 'shares']);
    if (typeof body.input.name !== 'string' || !Array.isArray(body.input.shares) || !body.input.shares.length) invalid();
    const shares = body.input.shares.map(share => {
        exact(share, ['allocationId', 'basisPoints']);
        if (typeof share.allocationId !== 'string' || !/^[a-fA-F0-9]{24}$/.test(share.allocationId) || typeof share.basisPoints !== 'number') invalid();
        return { allocationId: new ObjectId(share.allocationId), basisPoints: share.basisPoints };
    });
    return { expectedHierarchyRevision: body.expectedHierarchyRevision, amount: body.amount, input: { name: body.input.name, shares } };
}
export function serializeAdministrationContext(value) {
    if (!value || !['hierarchyRevision', 'lastVersion', 'activationRevision'].every(k => integer(value[k]))) corrupt();
    if (value.activePolicyId === null) {
        if (value.activeVersion !== null || value.activeHierarchyRevision !== null) corrupt();
    } else if (!id(value.activePolicyId) || !integer(value.activeVersion, 1) || value.activeVersion > value.lastVersion ||
        !integer(value.activeHierarchyRevision) || value.activeHierarchyRevision > value.hierarchyRevision) corrupt();
    return { hierarchyRevision: value.hierarchyRevision, lastVersion: value.lastVersion, activePolicyId: value.activePolicyId,
        activeVersion: value.activeVersion, activeHierarchyRevision: value.activeHierarchyRevision, activationRevision: value.activationRevision };
}
export function serializePolicyPreview(value) {
    if (!value || !integer(value.hierarchyRevision) || !integer(value.amount) || value.totalAllocated !== value.amount ||
        typeof value.policy?.name !== 'string' || !Array.isArray(value.policy.entries) || !value.policy.entries.length || !Array.isArray(value.distribution)) corrupt();
    const entries = value.policy.entries.map(entry => {
        if (!id(entry.allocationId) || !(entry.parentId === null || id(entry.parentId)) || !['GROUP', 'LEAF'].includes(entry.nodeKind) ||
            typeof entry.name !== 'string' || !Number.isInteger(entry.basisPoints) || entry.basisPoints < 0 || entry.basisPoints > 10000) corrupt();
        return { allocationId: entry.allocationId, parentId: entry.parentId, nodeKind: entry.nodeKind, name: entry.name, basisPoints: entry.basisPoints };
    });
    const seen = new Set(); let total = 0;
    const distribution = value.distribution.map(row => {
        if (!id(row.allocationId) || !integer(row.amount) || seen.has(row.allocationId) || !entries.some(e => e.allocationId === row.allocationId && e.nodeKind === 'LEAF')) corrupt();
        seen.add(row.allocationId); total += row.amount;
        return { allocationId: row.allocationId, amount: row.amount };
    });
    if (total !== value.amount || seen.size !== entries.filter(e => e.nodeKind === 'LEAF').length) corrupt();
    return { hierarchyRevision: value.hierarchyRevision, amount: value.amount, policy: { name: value.policy.name, entries }, distribution, totalAllocated: value.totalAllocated };
}

export function parsePolicyCreation(body) {
    exact(body, ['requestId', 'expectedHierarchyRevision', 'expectedLastVersion', 'input']);
    const preview = parsePolicyPreview({ expectedHierarchyRevision: body.expectedHierarchyRevision, amount: 0, input: body.input });
    // Mutation identifiers are canonical, unlike the legacy preview transport.
    if (body.input.shares.some(share => !id(share.allocationId))) invalid();
    return normalizeAdminCommand({ operation: 'CREATE_POLICY_VERSION', requestId: body.requestId,
        expectedHierarchyRevision: preview.expectedHierarchyRevision, expectedLastVersion: body.expectedLastVersion, input: preview.input });
}
export function parsePolicyActivation(body, version) {
    exact(body, ['requestId', 'expectedHierarchyRevision', 'expectedActiveVersion', 'expectedActivationRevision']);
    if (typeof version !== 'string' || !/^[1-9][0-9]*$/.test(version)) invalid();
    return normalizeAdminCommand({ operation: 'ACTIVATE_POLICY', version: Number(version), requestId: body.requestId,
        expectedHierarchyRevision: body.expectedHierarchyRevision, expectedActiveVersion: body.expectedActiveVersion,
        expectedActivationRevision: body.expectedActivationRevision });
}
export function serializePolicyMutation(value, command) {
    if (!value || value.requestId !== command.requestId || value.operation !== command.operation ||
        typeof value.replayed !== 'boolean' || value.historical !== true || typeof value.changed !== 'boolean' ||
        !id(value.result?.targetId) || !integer(value.result.version, 1) || !integer(value.result.hierarchyRevision) ||
        !integer(value.result.activationRevision) || (command.operation === 'ACTIVATE_POLICY' && value.result.version !== command.version) ||
        (command.operation === 'CREATE_POLICY_VERSION' && (!value.changed || value.result.version !== command.expectedLastVersion + 1))) corrupt();
    if (command.operation === 'CREATE_NODE' && (!value.changed || value.result.version !== 1)) corrupt();
    if (command.operation === 'UPDATE_NODE_METADATA' && (!value.changed || value.result.targetId !== command.allocationId.toHexString() || value.result.version !== command.expectedNodeVersion + 1)) corrupt();
    return { requestId: value.requestId, operation: value.operation, replayed: value.replayed, historical: value.historical,
        changed: value.changed, result: { targetId: value.result.targetId, version: value.result.version,
            hierarchyRevision: value.result.hierarchyRevision, activationRevision: value.result.activationRevision } };
}

export function parseHierarchyCreation(body) {
    exact(body, ['requestId', 'expectedHierarchyRevision', 'input']);
    exact(body.input, ['name', 'nodeKind'], ['description', 'parentId']);
    const input = { ...body.input };
    if (Object.hasOwn(input, 'parentId') && input.parentId !== null) {
        if (!id(input.parentId)) invalid();
        input.parentId = new ObjectId(input.parentId);
    }
    return normalizeAdminCommand({ operation: 'CREATE_NODE', requestId: body.requestId,
        expectedHierarchyRevision: body.expectedHierarchyRevision, input });
}
export function parseHierarchyMetadata(body, allocationId) {
    exact(body, ['requestId', 'expectedHierarchyRevision', 'expectedNodeVersion', 'changes']);
    exact(body.changes, [], ['name', 'description']);
    if (!id(allocationId)) invalid();
    return normalizeAdminCommand({ operation: 'UPDATE_NODE_METADATA', requestId: body.requestId,
        expectedHierarchyRevision: body.expectedHierarchyRevision, expectedNodeVersion: body.expectedNodeVersion,
        allocationId: new ObjectId(allocationId), changes: { ...body.changes } });
}
// All four M03.3 operations return the same historical receipt envelope.
export const serializeAdministrationMutation = serializePolicyMutation;
