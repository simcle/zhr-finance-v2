import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { normalizeCreateAllocationNode, normalizeUpdateAllocationNode } from './allocation-domain.js';

export class AllocationAdminError extends Error {
    constructor(code, message = code) { super(message); this.name = 'AllocationAdminError'; this.code = code; }
}
export const adminError = code => new AllocationAdminError(code);
export const safeCounter = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
export function expectedCounter(value, min = 0) {
    if (!safeCounter(value, min) || value === Number.MAX_SAFE_INTEGER) throw adminError('VALIDATION_ERROR');
}
export function activationRevision(state) {
    // Explicit compatibility rule: missing means the pre-foundation baseline 0.
    // Reads and no-ops never backfill. First actual pointer change persists 1.
    // All activation writers use this rule; no startup migration is required.
    if (!Object.hasOwn(state, 'activationRevision')) return 0;
    if (!safeCounter(state.activationRevision)) throw adminError('ADMIN_DATA_INVALID');
    return state.activationRevision;
}
function exact(value, required, optional = []) {
    if (!value || Object.getPrototypeOf(value) !== Object.prototype || required.some(key => !Object.hasOwn(value, key)) ||
        Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) throw adminError('VALIDATION_ERROR');
}
function objectId(value) { if (!(value instanceof ObjectId)) throw adminError('VALIDATION_ERROR'); return value; }
export function authorizeAdmin(principal) {
    // principal is the existing guard's server-owned authUser, never a body field.
    if (!principal || !(principal._id instanceof ObjectId) || principal.status !== 'ACTIVE' || principal.role !== 'ADMIN') {
        throw adminError('FORBIDDEN');
    }
    return principal._id;
}
export function normalizeAdminCommand(command) {
    const fields = {
        CREATE_NODE: ['input', 'expectedHierarchyRevision'],
        UPDATE_NODE_METADATA: ['allocationId', 'changes', 'expectedHierarchyRevision', 'expectedNodeVersion'],
        CREATE_POLICY_VERSION: ['input', 'expectedHierarchyRevision', 'expectedLastVersion'],
        ACTIVATE_POLICY: ['version', 'expectedHierarchyRevision', 'expectedActiveVersion', 'expectedActivationRevision']
    };
    if (!Object.hasOwn(fields, command?.operation)) throw adminError('VALIDATION_ERROR');
    exact(command, ['operation', 'requestId', ...fields[command.operation]]);
    if (typeof command.requestId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(command.requestId)) throw adminError('VALIDATION_ERROR');
    const result = { ...command, requestId: command.requestId.toLowerCase() };
    expectedCounter(command.expectedHierarchyRevision);
    if (command.operation === 'CREATE_NODE') {
        const { status: _status, ...input } = normalizeCreateAllocationNode(command.input);
        result.input = input;
    }
    if (command.operation === 'UPDATE_NODE_METADATA') {
        result.allocationId = objectId(command.allocationId); expectedCounter(command.expectedNodeVersion, 1);
        result.changes = normalizeUpdateAllocationNode(command.changes);
    }
    if (command.operation === 'CREATE_POLICY_VERSION') {
        expectedCounter(command.expectedLastVersion);
        exact(command.input, ['name', 'shares']);
        if (typeof command.input.name !== 'string' || !command.input.name.trim() || command.input.name.trim().length > 120 ||
            !Array.isArray(command.input.shares) || !command.input.shares.length) throw adminError('VALIDATION_ERROR');
        const seen = new Set();
        const shares = command.input.shares.map(share => {
            exact(share, ['allocationId', 'basisPoints']); objectId(share.allocationId);
            const key = share.allocationId.toHexString();
            if (seen.has(key) || !Number.isInteger(share.basisPoints) || share.basisPoints < 0 || share.basisPoints > 10000) throw adminError('VALIDATION_ERROR');
            seen.add(key); return { allocationId: share.allocationId, basisPoints: share.basisPoints };
        }).sort((a, b) => a.allocationId.toHexString().localeCompare(b.allocationId.toHexString()));
        result.input = { name: command.input.name.trim(), shares };
    }
    if (command.operation === 'ACTIVATE_POLICY') {
        expectedCounter(command.version, 1); expectedCounter(command.expectedActivationRevision);
        if (command.expectedActiveVersion !== null) expectedCounter(command.expectedActiveVersion, 1);
    }
    // Detach mutable ObjectIds/arrays from caller-owned command objects before
    // any await or transaction retry can observe a changed command identity.
    function copy(value) {
        if (value instanceof ObjectId) return new ObjectId(value.toHexString());
        if (Array.isArray(value)) return value.map(copy);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)]));
        return value;
    }
    return copy(result);
}
export function canonicalAdminHash(command) {
    function canonical(value) {
        if (value instanceof ObjectId) return value.toHexString();
        if (Array.isArray(value)) return value.map(canonical);
        if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
        return value;
    }
    const { requestId: _requestId, ...intent } = command;
    return createHash('sha256').update(JSON.stringify(canonical(intent))).digest('hex');
}
