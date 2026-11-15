import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { fixture, ACTOR_ID, ROOT_ID, LEAF_ID } from '../test-support/allocation-settings-fixture.js';
import { parsePolicyCreation, parsePolicyActivation, serializePolicyMutation } from '../src/modules/allocations/allocation-policy-admin-http-contract.js';
import { adminError, canonicalAdminHash } from '../src/modules/allocations/allocation-admin-domain.js';
import { AllocationPolicyNotFoundError } from '../src/modules/allocations/allocation-policy-repository.js';
const UUID = 'd0b6b315-7922-4de8-a473-c71e0c3ea000';
const ORIGIN = 'http://localhost:5173';
const create = () => ({ requestId: UUID, expectedHierarchyRevision: 2, expectedLastVersion: 0,
    input: { name: ' Policy ', shares: [{ allocationId: ROOT_ID.toHexString(), basisPoints: 10000 }, { allocationId: LEAF_ID.toHexString(), basisPoints: 10000 }] } });
const activate = () => ({ requestId: UUID, expectedHierarchyRevision: 2, expectedActiveVersion: null, expectedActivationRevision: 0 });
const cases = [['create', '/versions', create, 201], ['activate', '/versions/1/activation', activate, 200]];
function result(command) { return { requestId: command.requestId, operation: command.operation, replayed: false, historical: true, changed: true,
    result: { targetId: LEAF_ID.toHexString(), version: 1, hierarchyRevision: 2, activationRevision: command.operation === 'ACTIVATE_POLICY' ? 1 : 0 }, auditReferences: ['PRIVATE'], commandHash: 'PRIVATE' }; }
async function withApp(run, readyError) {
    const f = fixture(); const user = { role: 'ADMIN', active: true, sessionActive: true }; const invocations = []; let readyCalls = 0;
    const receipts = new Map();
    const mutations = { requests: { assertReady: async () => {} }, ready: async () => { readyCalls++; if (readyError) throw readyError; },
        execute: async ({ principal, command }) => {
            invocations.push({ principal, command }); const key = principal._id.toHexString() + command.requestId; const hash = canonicalAdminHash(command);
            if (receipts.has(key)) { const previous = receipts.get(key); if (previous.hash !== hash) throw adminError('ADMIN_REQUEST_CONFLICT'); return { ...previous.value, replayed: true }; }
            const value = result(command); receipts.set(key, { hash, value }); return value;
        } };
    const auth = { users: { findById: async () => user.active ? { _id: ACTOR_ID, role: user.role, status: 'ACTIVE' } : null },
        sessions: { isActive: async () => user.sessionActive }, authConfig: { jwtSecret: 'test-only-policy-mutation-secret', cookieName: 'mutation_session', allowedOrigin: ORIGIN } };
    const app = createApp({ auth, allocationSettings: f.repo, allocationPolicyAdministration: f.repo, allocationPolicyMutations: mutations });
    try {
        await app.ready(); const token = app.jwt.sign({ sub: ACTOR_ID.toHexString(), jti: 'a'.repeat(64) });
        const request = (path, payload, headers = {}) => app.inject({ method: 'POST', url: '/api/v1/allocations/policies' + path, payload,
            headers: Object.fromEntries(Object.entries({ cookie: `mutation_session=${token}`, origin: ORIGIN, ...headers }).filter(([,v]) => v !== undefined)) });
        await run({ ...f, app, mutations, invocations, user, request, readyCalls, get: path => app.inject({ method: 'GET', url: '/api/v1/allocations/policies' + path, headers: { cookie: `mutation_session=${token}` } }) });
    } finally { await app.close(); }
}
for (const [label, path, body, status] of cases) {
    test(`${label} invokes trusted service once and serializes exact historical result`, async () => withApp(async f => {
        const r = await f.request(path, body()); assert.equal(r.statusCode, status); assert.equal(f.invocations.length, 1); assert.equal(f.readyCalls, 1);
        assert.ok(f.invocations[0].principal._id.equals(ACTOR_ID)); assert.equal(f.invocations[0].principal.role, 'ADMIN');
        const command = f.invocations[0].command; assert.equal(command.operation, label === 'create' ? 'CREATE_POLICY_VERSION' : 'ACTIVATE_POLICY');
        assert.deepEqual(r.json(), { data: serializePolicyMutation(result(command), command) });
        assert.equal(r.headers['cache-control'], 'no-store'); assert.ok(!r.body.includes('PRIVATE')); assert.deepEqual(f.calls, []);
    }));
    for (const denied of ['anonymous','FINANCE','VIEWER','inactive','revoked','missing-origin','wrong-origin']) test(`${label} rejects ${denied} before service`, async () => withApp(async f => {
        if (['FINANCE','VIEWER'].includes(denied)) f.user.role = denied;
        if (denied === 'inactive') f.user.active = false; if (denied === 'revoked') f.user.sessionActive = false;
        const headers = denied === 'anonymous' ? { cookie: '' } : denied === 'missing-origin' ? { origin: undefined } : denied === 'wrong-origin' ? { origin: 'http://evil.test' } : {};
        const r = await f.request(path, body(), headers); assert.equal(r.statusCode, ['anonymous','inactive','revoked'].includes(denied) ? 401 : 403);
        assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(f.invocations.length, 0); assert.deepEqual(f.calls, []);
    }));
    for (const code of ['HIERARCHY_REVISION_CONFLICT','POLICY_VERSION_CONFLICT','ACTIVE_POLICY_CONFLICT','POLICY_HIERARCHY_CONFLICT','ADMIN_REQUEST_CONFLICT','ADMIN_OUTCOME_UNKNOWN','ADMIN_DATA_INVALID']) test(`${label} maps ${code} without retry`, async () => withApp(async f => {
        let calls = 0; f.mutations.execute = async () => { calls++; throw Object.assign(adminError(code), { message: 'PRIVATE mongodb://credential query stack' }); };
        const r = await f.request(path, body()); assert.equal(r.statusCode, code === 'ADMIN_OUTCOME_UNKNOWN' ? 503 : code === 'ADMIN_DATA_INVALID' ? 500 : 409);
        assert.equal(r.json().error.code, code); assert.ok(r.json().error.requestId); assert.notEqual(r.json().error.requestId, UUID);
        assert.ok(!r.body.includes('PRIVATE')); assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(calls, 1); assert.deepEqual(f.calls, []);
    }));
    test(`${label} replay preserves historical result and status without readback`, async () => withApp(async f => {
        const first = await f.request(path, body()); f.state.allocation_policy_state[0].activeVersion = 999;
        const replay = await f.request(path, body()); assert.equal(first.statusCode, status); assert.equal(replay.statusCode, status);
        assert.deepEqual(replay.json(), { data: { ...first.json().data, replayed: true } }); assert.deepEqual(f.calls, []);
        const changed = body(); changed.expectedHierarchyRevision++;
        const conflict = await f.request(path, changed); assert.equal(conflict.statusCode, 409); assert.equal(conflict.json().error.code, 'ADMIN_REQUEST_CONFLICT');
    }));
    for (const change of [b => { delete b.requestId; }, b => { b.requestId = 'invalid'; }, b => { b.actorId = ACTOR_ID.toHexString(); },
        b => { b.operation = 'CREATE_NODE'; }, b => { b.expectedHierarchyRevision = Number.MAX_SAFE_INTEGER; }, b => { b.expectedHierarchyRevision = -1; }, b => { b.expectedHierarchyRevision = '2'; }]) test(`${label} strict HTTP input ${change}`, async () => withApp(async f => {
        const b = body(); change(b); const r = await f.request(path, b); assert.equal(r.statusCode, 400); assert.equal(r.json().error.code, 'VALIDATION_ERROR'); assert.equal(f.invocations.length, 0);
    }));
    test(`${label} query injection rejected`, async () => withApp(async f => { assert.equal((await f.request(path + '?actorId=forged', body())).statusCode, 400); assert.equal(f.invocations.length, 0); }));
    test(`${label} unexpected errors sanitized`, async () => withApp(async f => {
        f.mutations.execute = async () => { throw new Error('PRIVATE credentials stack'); }; const r = await f.request(path, body());
        assert.equal(r.statusCode, 500); assert.equal(r.json().error.code, 'INTERNAL_SERVER_ERROR'); assert.ok(!r.body.includes('PRIVATE'));
    }));
    test(`${label} malformed result cannot become success`, async () => withApp(async f => {
        f.mutations.execute = async () => ({}); const r = await f.request(path, body()); assert.equal(r.statusCode, 500); assert.equal(r.json().error.code, 'ADMIN_DATA_INVALID');
    }));
}
for (const change of [b => { b.expectedLastVersion = Number.MAX_SAFE_INTEGER; }, b => { b.expectedLastVersion = null; }, b => { b.input.name = ' '; },
    b => { b.input.shares[0].allocationId = 'BAD'; }, b => { b.input.shares[0].allocationId = 'ABCDEFABCDEFABCDEFABCDEF'; },
    b => { b.input.shares[0].basisPoints = 0.5; }, b => { b.input.shares.push(b.input.shares[0]); }, b => { b.input.status = 'ACTIVE'; }, b => { b.input.shares[0].ledger = {}; }]) test(`Creation parser rejects ${change}`, () => {
    const b = create(); change(b); assert.throws(() => parsePolicyCreation(b));
});
for (const version of ['0','01','-1','1.5','1e1','9007199254740991','9007199254740992']) test(`Activation rejects URL version ${version}`, async () => withApp(async f => {
    const r = await f.request(`/versions/${version}/activation`, activate()); assert.equal(r.statusCode, 400); assert.equal(f.invocations.length, 0);
}));
for (const change of [b => { b.version = 2; }, b => { delete b.expectedActiveVersion; }, b => { b.expectedActiveVersion = 0; }, b => { b.expectedActiveVersion = '1'; }, b => { b.expectedActivationRevision = null; }, b => { b.expectedActivationRevision = Number.MAX_SAFE_INTEGER; }]) test(`Activation strict intent ${change}`, () => {
    const b = activate(); change(b); assert.throws(() => parsePolicyActivation(b, '1'));
});
test('Activation NOT_FOUND remains 404', async () => withApp(async f => {
    f.mutations.execute = async () => { throw new AllocationPolicyNotFoundError(); }; const r = await f.request('/versions/1/activation', activate()); assert.equal(r.statusCode, 404); assert.equal(r.json().error.code, 'NOT_FOUND');
}));
test('Activation no-op preserves changed=false and historical=true', async () => withApp(async f => {
    f.mutations.execute = async ({ command }) => ({ ...result(command), changed: false });
    const r = await f.request('/versions/1/activation', activate()); assert.equal(r.statusCode, 200); assert.equal(r.json().data.changed, false); assert.equal(r.json().data.historical, true);
}));
test('Creation normalization uses the existing domain and detaches IDs', () => {
    const b = create(); const command = parsePolicyCreation(b); assert.equal(command.input.name, 'Policy'); assert.ok(command.input.shares[0].allocationId.equals(ROOT_ID));
    b.input.shares[0].basisPoints = 0; assert.equal(command.input.shares[0].basisPoints, 10000);
});
test('Startup index failure prevents application readiness', async () => assert.rejects(withApp(() => assert.fail('must not serve'), adminError('ADMIN_DATA_INVALID')), { code: 'ADMIN_DATA_INVALID' }));
test('Mutation routes cannot register without administration dependencies', () => assert.throws(() => createApp({ allocationPolicyMutations: {} }), /administration/));
test('Preview and existing FINANCE reads do not invoke mutation service', async () => withApp(async f => {
    const b = create(); const preview = await f.request('/preview', { expectedHierarchyRevision: 2, amount: 0, input: b.input });
    assert.equal(preview.statusCode, 200); assert.equal(f.invocations.length, 0);
    f.user.role = 'FINANCE';
    for (const path of ['/versions','/versions/1','/active']) {
        const r = await f.get(path);
        assert.equal(r.statusCode, 200); assert.equal(r.headers['cache-control'], 'no-store');
        assert.ok(!r.body.includes('activationRevision'));
    }
    assert.equal(f.invocations.length, 0);
}));
