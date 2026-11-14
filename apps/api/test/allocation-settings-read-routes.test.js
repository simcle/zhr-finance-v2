import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { CashOutTargetReadRepository } from '../src/modules/allocations/cash-out-target-read-repository.js';
import { fixture, policy, ACTOR_ID, LEAF_ID, ROOT_ID } from '../test-support/allocation-settings-fixture.js';

const BASE = '/api/v1/allocations';
const endpoints = ['/hierarchy','/policies/versions','/policies/versions/1','/policies/active'];
async function withApp(run) {
    const f = fixture(); const user = { role: 'ADMIN', active: true, sessionActive: true };
    const auth = { users: { findById: async () => user.active ? { _id: ACTOR_ID, role: user.role, status: 'ACTIVE' } : null },
        sessions: { isActive: async () => user.sessionActive },
        authConfig: { jwtSecret: 'test-only-settings-read-secret', cookieName: 'settings_session', allowedOrigin: 'http://localhost:5173' } };
    const targets = new CashOutTargetReadRepository({ client: f.client, databaseName: 'mock' });
    const app = createApp({ auth, allocationSettings: f.repo, cashOutTargets: targets });
    try {
        await app.ready(); const token = app.jwt.sign({ sub: ACTOR_ID.toHexString(), jti: 'a'.repeat(64) });
        const get = (path, authenticated = true) => app.inject({ method: 'GET', url: BASE + path,
            headers: authenticated ? { cookie: `settings_session=${token}` } : {} });
        await run({ ...f, user, app, get });
    } finally { await app.close(); }
}
for (const role of ['ADMIN','FINANCE']) for (const endpoint of endpoints) test(`${role} can GET ${endpoint}`, async () => withApp(async f => {
    f.user.role = role; const response = await f.get(endpoint); assert.equal(response.statusCode, 200); assert.equal(response.headers['cache-control'], 'no-store');
}));
for (const denied of ['anonymous','VIEWER','inactive user','revoked session']) for (const endpoint of endpoints) test(`${denied} denied ${endpoint} before reads`, async () => withApp(async f => {
    if (denied === 'VIEWER') f.user.role = 'VIEWER';
    if (denied === 'inactive user') f.user.active = false;
    if (denied === 'revoked session') f.user.sessionActive = false;
    const response = await f.get(endpoint, denied !== 'anonymous');
    assert.equal(response.statusCode, denied === 'VIEWER' ? 403 : 401); assert.equal(response.headers['cache-control'], 'no-store'); assert.deepEqual(f.calls, []);
}));
for (const endpoint of endpoints) test(`Rejects unsupported query on ${endpoint}`, async () => withApp(async f => {
    const response = await f.get(`${endpoint}?actorId=forged`); assert.equal(response.statusCode, 400);
    assert.equal(response.json().error.code, 'VALIDATION_ERROR'); assert.equal(response.headers['cache-control'], 'no-store'); assert.deepEqual(f.calls, []);
}));
for (const query of ['?limit=0','?limit=101','?limit=01','?limit=1&limit=2','?skip=1','?skip=-1','?catalogVersion=bad','?__proto__=x']) test(`HTTP invalid pagination ${query}`, async () => withApp(async f => {
    const response = await f.get('/policies/versions' + query); assert.equal(response.statusCode, 400); assert.equal(response.json().error.code, 'VALIDATION_ERROR');
}));
for (const version of ['0','-1','01','1.5','abc','9007199254740992']) test(`HTTP invalid policy version ${version}`, async () => withApp(async f => {
    const response = await f.get('/policies/versions/' + version); assert.equal(response.statusCode, 400); assert.equal(response.headers['cache-control'], 'no-store');
}));
test('HTTP unknown version returns 404 without disclosing internals', async () => withApp(async f => {
    const response = await f.get('/policies/versions/999'); assert.equal(response.statusCode, 404); assert.equal(response.json().error.code, 'NOT_FOUND'); assert.equal(response.headers['cache-control'], 'no-store');
}));
test('HTTP pagination token conflict is explicit; current catalog stays readable', async () => withApp(async f => {
    const first = (await f.get('/policies/versions?limit=1')).json();
    f.state.allocation_policy_versions.push(policy(2)); f.state.allocation_policy_state[0].lastVersion = 2;
    const response = await f.get(`/policies/versions?limit=1&skip=1&catalogVersion=${first.pagination.catalogVersion}`);
    assert.equal(response.statusCode, 409); assert.equal(response.json().error.code, 'CATALOG_CHANGED'); assert.equal(response.headers['cache-control'], 'no-store');
    const restarted = (await f.get('/policies/versions?limit=1')).json(); assert.equal(restarted.items[0].version, 2);
    assert.equal(restarted.pagination.nextSkip, 1);
}));
for (const mode of ['NONE','CURRENT','STALE']) test(`HTTP active state ${mode} has required response shape`, async () => withApp(async f => {
    if (mode === 'NONE') f.empty();
    if (mode === 'STALE') { f.state.allocation_hierarchy_control[0].revision = 3; f.state.allocations[1].name = 'Renamed'; }
    const response = await f.get('/policies/active'); assert.equal(response.statusCode, 200);
    assert.equal(response.json().policyState.state, mode); assert.equal(response.json().policy === null, mode === 'NONE');
    assert.deepEqual(Object.keys(response.json().policyState).sort(), ['activeHierarchyRevision','activePolicyId','activeVersion','hierarchyRevision','state']);
}));
test('HTTP corruption is explicit 500 rather than STALE/NONE; no private error data', async () => withApp(async f => {
    f.state.allocation_hierarchy_control[0].revision = 3;
    f.state.allocation_policy_state[0].activePolicyId = ROOT_ID;
    const response = await f.get('/policies/active'); assert.equal(response.statusCode, 500); assert.equal(response.json().error.code, 'ALLOCATION_DATA_INVALID');
    assert.equal(response.headers['cache-control'], 'no-store'); assert.ok(!response.body.includes('PRIVATE'));
}));
test('Corrupt hierarchy returns explicit read-data error', async () => withApp(async f => {
    f.state.allocations[1].parentId = LEAF_ID;
    const response = await f.get('/hierarchy'); assert.equal(response.statusCode, 500); assert.equal(response.json().error.code, 'ALLOCATION_DATA_INVALID');
}));
test('Public hierarchy and policy DTOs never expose balances, actor or fence metadata', async () => withApp(async f => {
    for (const endpoint of endpoints) {
        const response = await f.get(endpoint); assert.equal(response.statusCode, 200);
        for (const privateKey of ['privateMetadata','createdBy','updatedBy','activatedBy','fenceVersion','hierarchyVersion','balance','sequence']) assert.ok(!response.body.includes(`"${privateKey}"`));
    }
    const hierarchy = (await f.get('/hierarchy')).json();
    assert.deepEqual(Object.keys(hierarchy).sort(), ['hierarchyRevision','items']);
    assert.deepEqual(Object.keys(hierarchy.items[0]).sort(), ['children','description','id','name','nodeKind','parentId','status','version']);
}));
test('Transport allowlists strip injected metadata at every nested level', async () => withApp(async f => {
    const before = f.repo.active.bind(f.repo);
    f.repo.active = async query => { const result = await before(query); result.secret = 'PRIVATE'; result.policyState.fenceVersion = 999;
        result.policy.createdBy = 'PRIVATE'; result.policy.entries[0].balance = 1; return result; };
    const response = await f.get('/policies/active'); assert.equal(response.statusCode, 200); assert.ok(!response.body.includes('PRIVATE')); assert.ok(!response.body.includes('fenceVersion')); assert.ok(!response.body.includes('balance'));
}));
test('Existing cash-out-targets contract works alongside all four settings routes', async () => withApp(async f => {
    const before = await f.get('/cash-out-targets'); assert.equal(before.statusCode, 200);
    for (const endpoint of endpoints) assert.equal((await f.get(endpoint)).statusCode, 200);
    const after = await f.get('/cash-out-targets'); assert.deepEqual(after.json(), before.json());
    assert.deepEqual(after.json().items[0], { id: LEAF_ID.toHexString(), name: 'Leaf', path: [{ id: ROOT_ID.toHexString(), name: 'Root' }, { id: LEAF_ID.toHexString(), name: 'Leaf' }] });
}));
test('All GETs preserve in-memory documents and perform only read operations', async () => withApp(async f => {
    const before = JSON.stringify(f.state); for (const endpoint of endpoints) await f.get(endpoint);
    assert.equal(JSON.stringify(f.state), before); assert.ok(f.calls.every(c => ['find','findOne','countDocuments','snapshot','endSession'].includes(c.method)));
}));
test('No configuration mutation endpoints are installed', async () => withApp(async f => {
    for (const path of endpoints) for (const method of ['POST','PATCH','DELETE','PUT']) {
        const response = await f.app.inject({ method, url: BASE + path }); assert.equal(response.statusCode, 404);
    }
    assert.deepEqual(f.calls, []);
}));
test('Settings cannot be configured without authentication', () => {
    assert.throws(() => createApp({ allocationSettings: {} }), /authentication/);
});

test('Infrastructure errors remain generic no-store 500 and end the snapshot session', async () => withApp(async f => {
    f.repo.allocations.listHierarchy = async () => { throw new Error('PRIVATE infrastructure detail'); };
    const response = await f.get('/hierarchy'); assert.equal(response.statusCode, 500);
    assert.equal(response.headers['cache-control'], 'no-store'); assert.ok(!response.body.includes('PRIVATE'));
    assert.equal(f.calls.at(-1).method, 'endSession');
}));
