import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { fixture, ACTOR_ID, ROOT_ID, LEAF_ID } from '../test-support/allocation-settings-fixture.js';
const BASE = '/api/v1/allocations/policies';
const ORIGIN = 'http://localhost:5173';
const body = () => ({ expectedHierarchyRevision: 2, amount: 3, input: { name: 'Preview', shares: [
    { allocationId: ROOT_ID.toHexString(), basisPoints: 10000 }, { allocationId: LEAF_ID.toHexString(), basisPoints: 10000 }
] } });
async function withApp(run) {
    const f = fixture(); const user = { role: 'ADMIN', active: true, sessionActive: true };
    const auth = { users: { findById: async () => user.active ? { _id: ACTOR_ID, role: user.role, status: 'ACTIVE' } : null },
        sessions: { isActive: async () => user.sessionActive }, authConfig: { jwtSecret: 'test-only-policy-admin-secret', cookieName: 'admin_session', allowedOrigin: ORIGIN } };
    const app = createApp({ auth, allocationSettings: f.repo, allocationPolicyAdministration: f.repo });
    try {
        await app.ready(); const token = app.jwt.sign({ sub: ACTOR_ID.toHexString(), jti: 'a'.repeat(64) });
        const request = (method, path, options = {}) => app.inject({ method, url: BASE + path, ...options,
            headers: Object.fromEntries(Object.entries({ cookie: `admin_session=${token}`, origin: ORIGIN, ...options.headers }).filter(([, value]) => value !== undefined)) });
        await run({ ...f, user, app, request });
    } finally { await app.close(); }
}
const routes = [['GET', '/administration-context'], ['POST', '/preview']];
for (const [method, path] of routes) test(`ADMIN allowed ${method} ${path} with no writes`, async () => withApp(async f => {
    const before = JSON.stringify(f.state); const r = await f.request(method, path, method === 'POST' ? { payload: body() } : {});
    assert.equal(r.statusCode, 200); assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(JSON.stringify(f.state), before); assert.ok(f.calls.every(c => ['find','findOne','countDocuments','snapshot','endSession'].includes(c.method)));
    assert.equal(f.calls.filter(c => c.method === 'snapshot').length, 1); assert.equal(f.calls.at(-1).method, 'endSession');
}));
for (const denied of ['FINANCE','VIEWER','anonymous','inactive','revoked']) for (const [method, path] of routes) test(`${denied} denied ${method} ${path} before reads`, async () => withApp(async f => {
    if (['FINANCE','VIEWER'].includes(denied)) f.user.role = denied;
    if (denied === 'inactive') f.user.active = false;
    if (denied === 'revoked') f.user.sessionActive = false;
    const r = await f.request(method, path, { ...(method === 'POST' ? { payload: body() } : {}), headers: denied === 'anonymous' ? { cookie: '' } : {} });
    assert.equal(r.statusCode, ['FINANCE','VIEWER'].includes(denied) ? 403 : 401);
    assert.equal(r.json().error.code, r.statusCode === 403 ? 'FORBIDDEN' : 'UNAUTHORIZED'); assert.equal(r.headers['cache-control'], 'no-store'); assert.deepEqual(f.calls, []);
}));
for (const origin of ['', 'http://evil.test', ORIGIN + '/', 'null']) test(`Reject preview Origin ${origin}`, async () => withApp(async f => {
    const r = await f.request('POST', '/preview', { payload: body(), headers: { origin } });
    assert.equal(r.statusCode, 403); assert.deepEqual(f.calls, []); assert.equal(r.headers['cache-control'], 'no-store');
}));
for (const [method, path] of routes) test(`Unexpected query rejected on ${path}`, async () => withApp(async f => {
    const r = await f.request(method, path + '?actorId=forged', method === 'POST' ? { payload: body() } : {});
    assert.equal(r.statusCode, 400); assert.equal(r.json().error.code, 'VALIDATION_ERROR'); assert.deepEqual(f.calls, []);
}));
for (const change of [b => { b.actorId = 'forged'; }, b => { b.input.status = 'ACTIVE'; }, b => { b.input.shares[0].balance = 1; },
    b => { b.amount = '0'; }, b => { b.input.shares[0].basisPoints = 9999; }, b => { b.input.shares.pop(); }]) test(`HTTP strict draft validation ${change}`, async () => withApp(async f => {
    const b = body(); change(b); const before = JSON.stringify(f.state); const r = await f.request('POST', '/preview', { payload: b });
    assert.equal(r.statusCode, 400); assert.equal(r.json().error.code, 'VALIDATION_ERROR'); assert.equal(JSON.stringify(f.state), before);
}));
test('HTTP revision conflict is fixed and sanitized', async () => withApp(async f => {
    const b = body(); b.expectedHierarchyRevision = 1; const r = await f.request('POST', '/preview', { payload: b });
    assert.equal(r.statusCode, 409); assert.equal(r.json().error.code, 'HIERARCHY_REVISION_CONFLICT'); assert.equal(f.calls.at(-1).method, 'endSession');
}));
test('HTTP zero amount retains the zero LEAF row and legacy context revision is zero', async () => withApp(async f => {
    const b = body(); b.amount = 0; const r = await f.request('POST', '/preview', { payload: b }); assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json().data.distribution, [{ allocationId: LEAF_ID.toHexString(), amount: 0 }]); assert.equal(r.json().data.totalAllocated, 0);
    const c = (await f.request('GET', '/administration-context')).json().data;
    assert.equal(c.activationRevision, 0); assert.deepEqual(Object.keys(c).sort(), ['hierarchyRevision','lastVersion','activePolicyId','activeVersion','activeHierarchyRevision','activationRevision'].sort());
}));
for (const [method, path] of routes) test(`Corrupt stored data mapped safely on ${path}`, async () => withApp(async f => {
    f.state.allocation_hierarchy_control = []; const r = await f.request(method, path, method === 'POST' ? { payload: body() } : {});
    assert.equal(r.statusCode, 500); assert.equal(r.json().error.code, 'ADMIN_DATA_INVALID'); assert.equal(r.headers['cache-control'], 'no-store'); assert.ok(!r.body.includes('PRIVATE'));
}));
for (const [method, path, service] of [['GET','/administration-context','administrationContext'], ['POST','/preview','preview']]) {
    test(`Unexpected ${service} errors never expose sensitive diagnostics`, async () => withApp(async f => {
        f.repo[service] = async () => { throw new Error('PRIVATE mongodb://secret stack query'); };
        const r = await f.request(method, path, method === 'POST' ? { payload: body() } : {});
        assert.equal(r.statusCode, 500); assert.equal(r.json().error.code, 'INTERNAL_SERVER_ERROR'); assert.ok(r.json().error.requestId);
        assert.equal(r.headers['cache-control'], 'no-store'); assert.ok(!r.body.includes('PRIVATE')); assert.ok(!r.body.includes('mongodb'));
    }));
    test(`Invalid ${service} response fails closed`, async () => withApp(async f => {
        f.repo[service] = async () => ({}); const r = await f.request(method, path, method === 'POST' ? { payload: body() } : {});
        assert.equal(r.statusCode, 500); assert.equal(r.json().error.code, 'ADMIN_DATA_INVALID');
    }));
}
test('Malformed JSON maps to sanitized validation error', async () => withApp(async f => {
    const r = await f.request('POST', '/preview', { headers: { 'content-type': 'application/json' }, payload: '{"PRIVATE":' });
    assert.equal(r.statusCode, 400); assert.equal(r.json().error.code, 'VALIDATION_ERROR'); assert.ok(!r.body.includes('PRIVATE')); assert.deepEqual(f.calls, []);
}));
test('FINANCE retains existing read DTOs with administration routes enabled', async () => withApp(async f => {
    f.user.role = 'FINANCE';
    for (const path of ['/versions','/versions/1','/active']) {
        const r = await f.request('GET', path); assert.equal(r.statusCode, 200); assert.equal(r.headers['cache-control'], 'no-store'); assert.ok(!r.body.includes('activationRevision'));
    }
    const active = (await f.request('GET', '/active')).json(); assert.deepEqual(Object.keys(active).sort(), ['policy','policyState']);
    assert.deepEqual(Object.keys(active.policyState).sort(), ['activeHierarchyRevision','activePolicyId','activeVersion','hierarchyRevision','state']);
}));
test('Policy creation and activation routes remain unimplemented', async () => withApp(async f => {
    for (const path of ['/versions','/activate','/versions/1/activate']) assert.equal((await f.request('POST', path, { payload: {} })).statusCode, 404);
    assert.deepEqual(f.calls, []);
}));
test('Registration without authentication fails closed', () => assert.throws(() => createApp({ allocationPolicyAdministration: {} }), /authentication/));
for (const allowedOrigin of [undefined, '', '*', 'null', ORIGIN + '/', 'ftp://localhost']) test(`Invalid configured Origin ${allowedOrigin} fails closed`, () => {
    assert.throws(() => createApp({ auth: { authConfig: { allowedOrigin } }, allocationPolicyAdministration: {} }), /Origin/);
});
test('Missing Origin header is forbidden before preview reads', async () => withApp(async f => {
    const r = await f.request('POST', '/preview', { payload: body(), headers: { origin: undefined } });
    assert.equal(r.statusCode, 403); assert.deepEqual(f.calls, []);
}));
for (const [method, path, service] of [['GET','/administration-context','administrationContext'], ['POST','/preview','preview']]) test(`HTTP ${service} strips injected metadata`, async () => withApp(async f => {
    const original = f.repo[service].bind(f.repo);
    f.repo[service] = async (...args) => {
        const result = await original(...args); result.privateMetadata = 'PRIVATE';
        if (result.policy) { result.policy.createdBy = 'PRIVATE'; result.policy.entries[0].balance = 10; result.distribution[0].ledger = 'PRIVATE'; }
        return result;
    };
    const r = await f.request(method, path, method === 'POST' ? { payload: body() } : {});
    assert.equal(r.statusCode, 200); for (const value of ['PRIVATE','privateMetadata','createdBy','balance','ledger']) assert.ok(!r.body.includes(value));
}));
