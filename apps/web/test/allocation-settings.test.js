import { createPinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/services/api.js';
import { createAllocationSettingsReader, parseHierarchy, parsePolicy, parseActive } from '../src/services/allocation-settings.js';
import { formatBasisPoints, formatSettingsWib } from '../src/utils/allocation-settings-format.js';
import { canReadAllocationSettings, allocationSettingsGuard } from '../src/services/allocation-settings-access.js';
import { createAllocationSettingsWorkspace, initialAllocationSettingsState } from '../src/services/allocation-settings-workspace.js';

const ROOT = '507f1f77bcf86cd799439011', LEAF = '507f1f77bcf86cd799439012';
const pid = version => version.toString(16).padStart(24, '0');
const node = (id = ROOT, nodeKind = 'GROUP', parentId = null) => ({ id, nodeKind, parentId, name: nodeKind,
    description: '', status: 'ACTIVE', version: 1, children: [] });
const hierarchy = () => { const root = node(); root.children.push(node(LEAF, 'LEAF', ROOT)); return { hierarchyRevision: 2, items: [root] }; };
const policy = (version = 1) => ({ id: pid(version), version, name: `Historical ${version}`, createdAt: '2026-11-13T18:30:12.000Z', entries: [
    { allocationId: ROOT, parentId: null, nodeKind: 'GROUP', name: 'Old group', basisPoints: 10000 },
    { allocationId: LEAF, parentId: ROOT, nodeKind: 'LEAF', name: 'Old leaf', basisPoints: 10000 }
] });
const active = (state = 'CURRENT') => ({ policyState: { state, activePolicyId: state === 'NONE' ? null : pid(1),
    activeVersion: state === 'NONE' ? null : 1, activeHierarchyRevision: state === 'NONE' ? null : 2,
    hierarchyRevision: state === 'STALE' ? 3 : 2 }, policy: state === 'NONE' ? null : policy() });
const token = 'a'.repeat(64);
function page(total, skip = 0, limit = 50, catalogVersion = token) {
    const count = Math.min(limit, Math.max(0, total - skip)), more = skip + count < total;
    return { items: Array.from({ length: count }, (_, index) => policy(total - skip - index)), pagination: {
        total, skip, limit, catalogVersion, hasNext: more, nextSkip: more ? skip + limit : null } };
}
const failure = fn => assert.throws(fn, error => error instanceof ApiError && error.code === 'INVALID_RESPONSE');

test('Hierarchy flattening preserves nested IDs, metadata, depth and parent relationships', () => {
    const data = hierarchy(); data.items[0].description = 'Group description'; data.items[0].children[0].status = 'ARCHIVED';
    const result = parseHierarchy(data); assert.equal(result.hierarchyRevision, 2);
    assert.deepEqual(result.rows.map(r => [r.id, r.parentId, r.depth]), [[ROOT, null, 0], [LEAF, ROOT, 1]]);
    assert.equal(result.rows[0].description, 'Group description'); assert.equal(result.rows[1].status, 'ARCHIVED');
    assert.equal(result.rows[1].version, 1); assert.ok(!Object.hasOwn(result.rows[0], 'children'));
});
test('Empty hierarchy is represented without fabricated nodes', () => assert.deepEqual(parseHierarchy({ hierarchyRevision: 0, items: [] }), { hierarchyRevision: 0, rows: [] }));
test('Iterative parsing preserves every node in a 6000-level hierarchy', () => {
    const root = node(); let parent = root;
    for (let i = 1; i <= 6000; i++) {
        const child = node(i.toString(16).padStart(24, '0'), i === 6000 ? 'LEAF' : 'GROUP', parent.id);
        parent.children = [child]; parent = child;
    }
    const result = parseHierarchy({ hierarchyRevision: 6001, items: [root] });
    assert.equal(result.rows.length, 6001); assert.equal(result.rows.at(-1).depth, 6000);
});
for (const defect of ['extra envelope', 'extra node', 'duplicate', 'bad id', 'bad parent', 'root leaf', 'leaf children', 'status', 'kind', 'version', 'revision', 'name', 'description', 'cycle']) test(`Reject malformed hierarchy: ${defect}`, () => {
    const data = hierarchy(), root = data.items[0], leaf = root.children[0];
    if (defect === 'extra envelope') data.balance = 1;
    if (defect === 'extra node') root.balance = 1;
    if (defect === 'duplicate') root.children.push({ ...leaf });
    if (defect === 'bad id') leaf.id = 'invalid';
    if (defect === 'bad parent') leaf.parentId = null;
    if (defect === 'root leaf') root.nodeKind = 'LEAF';
    if (defect === 'leaf children') leaf.children.push(node(pid(50), 'GROUP', LEAF));
    if (defect === 'status') leaf.status = 'DELETED';
    if (defect === 'kind') leaf.nodeKind = 'OTHER';
    if (defect === 'version') leaf.version = 0;
    if (defect === 'revision') data.hierarchyRevision = -1;
    if (defect === 'name') leaf.name = ' ';
    if (defect === 'description') leaf.description = null;
    if (defect === 'cycle') root.children.push(root);
    failure(() => parseHierarchy(data));
});
test('Policy snapshot preserves historical names, relations, bps and deterministic hierarchy order', () => {
    const input = policy(); input.entries.reverse(); const before = JSON.stringify(input);
    const parsed = parsePolicy(input);
    assert.deepEqual(parsed.rows.map(r => [r.name, r.depth, r.basisPoints]), [['Old group', 0, 10000], ['Old leaf', 1, 10000]]);
    assert.equal(JSON.stringify(input), before);
});
for (const defect of ['extra field', 'extra entry', 'duplicate', 'bad parent', 'root leaf', 'leaf parent', 'group empty', 'bps fraction', 'bps range', 'sibling sum', 'date', 'version', 'missing root', 'disconnected cycle']) test(`Reject malformed policy snapshot: ${defect}`, () => {
    const p = policy(), root = p.entries[0], leaf = p.entries[1];
    if (defect === 'extra field') p.createdBy = ROOT;
    if (defect === 'extra entry') root.balance = 100;
    if (defect === 'duplicate') p.entries.push({ ...leaf });
    if (defect === 'bad parent') leaf.parentId = pid(999);
    if (defect === 'root leaf') root.nodeKind = 'LEAF';
    if (defect === 'leaf parent') root.parentId = LEAF;
    if (defect === 'group empty') leaf.nodeKind = 'GROUP';
    if (defect === 'bps fraction') leaf.basisPoints = 1.5;
    if (defect === 'bps range') leaf.basisPoints = 10001;
    if (defect === 'sibling sum') leaf.basisPoints = 9999;
    if (defect === 'date') p.createdAt = '2026-02-30T00:00:00.000Z';
    if (defect === 'version') p.version = 0;
    if (defect === 'missing root') root.parentId = LEAF;
    if (defect === 'disconnected cycle') p.entries.push(
        { allocationId: pid(20), parentId: pid(21), nodeKind: 'GROUP', name: 'Cycle A', basisPoints: 10000 },
        { allocationId: pid(21), parentId: pid(20), nodeKind: 'GROUP', name: 'Cycle B', basisPoints: 10000 });
    failure(() => parsePolicy(p));
});
for (const mode of ['NONE', 'CURRENT', 'STALE']) test(`Active policy ${mode} is preserved explicitly`, () => {
    const result = parseActive(active(mode)); assert.equal(result.policyState.state, mode);
    assert.equal(result.policy === null, mode === 'NONE');
    if (mode === 'STALE') assert.equal(result.policy.rows[1].name, 'Old leaf');
});
for (const defect of ['unknown state', 'missing field', 'NONE with policy', 'CURRENT mismatch', 'STALE equal', 'pointer mismatch', 'missing policy', 'extra metadata']) test(`Corrupt active response cannot become NONE: ${defect}`, () => {
    const data = active();
    if (defect === 'unknown state') data.policyState.state = 'BROKEN';
    if (defect === 'missing field') delete data.policyState.activeHierarchyRevision;
    if (defect === 'NONE with policy') data.policyState.state = 'NONE';
    if (defect === 'CURRENT mismatch') data.policyState.hierarchyRevision++;
    if (defect === 'STALE equal') data.policyState.state = 'STALE';
    if (defect === 'pointer mismatch') data.policyState.activePolicyId = ROOT;
    if (defect === 'missing policy') data.policy = null;
    if (defect === 'extra metadata') data.policyState.activatedBy = ROOT;
    failure(() => parseActive(data));
});
test('Complete version pagination sends continuation token with GET defaults', async () => {
    const calls = []; const reader = createAllocationSettingsReader(async (path, options) => {
        calls.push(path); assert.equal(options, undefined);
        const params = new URL(path, 'http://local').searchParams;
        const skip = Number(params.get('skip')); assert.equal(params.get('limit'), '50');
        assert.equal(params.get('catalogVersion'), skip ? token : null);
        return page(121, skip);
    });
    const result = await reader.versions(); assert.equal(calls.length, 3);
    assert.deepEqual(result.map(p => p.version), Array.from({length:121}, (_, i) => 121 - i));
});
test('CATALOG_CHANGED restarts at zero and discards the entire partial result', async () => {
    const skips = []; let changed = false;
    const reader = createAllocationSettingsReader(async path => {
        const params = new URL(path, 'http://local').searchParams, skip = Number(params.get('skip')); skips.push(skip);
        if (!changed && skip > 0) { changed = true; throw new ApiError(409, 'CATALOG_CHANGED', 'changed'); }
        return page(changed ? 52 : 51, skip, 50, changed ? 'b'.repeat(64) : token);
    });
    const result = await reader.versions(); assert.deepEqual(skips, [0,50,0,50]); assert.equal(result.length, 52);
    assert.equal(result[0].version, 52); assert.equal(new Set(result.map(p => p.id)).size, 52);
});
test('Repeated catalog conflict is bounded and preserves API code', async () => {
    let calls = 0; const reader = createAllocationSettingsReader(async () => { calls++; throw new ApiError(409, 'CATALOG_CHANGED', 'changed'); });
    await assert.rejects(reader.versions(), e => e.code === 'CATALOG_CHANGED'); assert.equal(calls, 3);
});
for (const defect of ['token', 'total', 'duplicate', 'order', 'next skip', 'has next', 'length', 'extra field', 'too large']) test(`Pagination fails visibly: ${defect}`, async () => {
    const reader = createAllocationSettingsReader(async path => {
        const skip = Number(new URL(path, 'http://local').searchParams.get('skip')), data = page(51, skip);
        if (defect === 'token' && skip) data.pagination.catalogVersion = 'b'.repeat(64);
        if (defect === 'total' && skip) data.pagination.total++;
        if (defect === 'duplicate' && skip) data.items[0].id = pid(51);
        if (defect === 'order') data.items.reverse();
        if (defect === 'next skip') data.pagination.nextSkip = 99;
        if (defect === 'has next') data.pagination.hasNext = false;
        if (defect === 'length') data.items.pop();
        if (defect === 'extra field') data.pagination.balance = 1;
        if (defect === 'too large') data.pagination.total = 5001;
        return data;
    });
    await assert.rejects(reader.versions(), e => ['INVALID_RESPONSE', 'LIST_INCOMPLETE'].includes(e.code));
});
test('Page count limit never returns a truncated successful list', async () => {
    let calls = 0; const reader = createAllocationSettingsReader(async path => {
        calls++; const skip = Number(new URL(path, 'http://local').searchParams.get('skip')); return page(101, skip, 1);
    });
    await assert.rejects(reader.versions({limit:1}), e => e.code === 'LIST_INCOMPLETE'); assert.equal(calls, 100);
});
test('Empty policy history returns no synthesized versions', async () => assert.deepEqual(await createAllocationSettingsReader(async () => page(0)).versions(), []));
for (const limit of [0, 101, 1.5, '50']) test(`Invalid history limit ${limit}`, async () => {
    await assert.rejects(createAllocationSettingsReader(() => assert.fail('HTTP not allowed')).versions({limit}), TypeError);
});
test('Detail endpoint checks requested version and preserves historical snapshot names', async () => {
    const reader = createAllocationSettingsReader(async path => { assert.equal(path, '/api/v1/allocations/policies/versions/1'); return {policy:policy()}; });
    assert.equal((await reader.version(1)).rows[1].name, 'Old leaf');
    await assert.rejects(reader.version(0), TypeError);
    await assert.rejects(createAllocationSettingsReader(async () => ({policy:policy(2)})).version(1), e => e.code === 'INVALID_RESPONSE');
});
test('Read services only use four GET paths and preserve backend errors', async () => {
    const calls = []; const reader = createAllocationSettingsReader(async (path, options) => {
        calls.push(path); assert.equal(options, undefined);
        if (path.endsWith('/hierarchy')) return hierarchy();
        if (path.endsWith('/active')) return active();
        if (path.endsWith('/versions/1')) return { policy: policy() };
        return page(1);
    });
    await reader.hierarchy(); await reader.active(); await reader.version(1); await reader.versions(); assert.equal(calls.length, 4);
    const original = new ApiError(500, 'ALLOCATION_DATA_INVALID', 'Corrupt');
    await assert.rejects(createAllocationSettingsReader(async () => { throw original; }).active(), e => e === original);
});
for (const [bps, expected] of [[0,'0%'],[1,'0.01%'],[10,'0.10%'],[100,'1%'],[1234,'12.34%'],[10000,'100%']]) test(`Exact percentage ${bps}`, () => assert.equal(formatBasisPoints(bps), expected));
for (const bps of [-1, 10001, 1.5, '100']) test(`Invalid bps format ${bps}`, () => assert.throws(() => formatBasisPoints(bps), TypeError));
test('WIB creation date formatting crosses UTC day boundary', () => assert.equal(formatSettingsWib('2026-11-13T18:30:12.000Z'), '2026-11-14 01:30:12 WIB'));
for (const role of ['ADMIN','FINANCE','VIEWER']) test(`Dedicated route permission ${role}`, async () => {
    const auth = { isAuthenticated: true, user: { role }, restoreSession: async () => {} };
    assert.equal(canReadAllocationSettings(auth), role !== 'VIEWER');
    assert.deepEqual(await allocationSettingsGuard(auth, { fullPath: '/allocation-settings' }), role === 'VIEWER' ? { name: 'overview' } : true);
});
test('Anonymous route requires login and retains redirect', async () => {
    const auth = { isAuthenticated: false, restoreSession: async () => {} };
    assert.deepEqual(await allocationSettingsGuard(auth, { fullPath: '/allocation-settings' }), { name: 'login', query: { redirect: '/allocation-settings' } });
});

function workspace(options = {}) {
    const state = initialAllocationSettingsState(), calls = { invalidated: 0, navigated: 0, reads: 0 };
    const auth = { sessionEpoch: 1, isAuthenticated: true, user: {role: options.role ?? 'ADMIN'}, invalidateSession() { calls.invalidated++; this.sessionEpoch++; this.isAuthenticated = false; this.user = null; } };
    const reader = { hierarchy: async () => { calls.reads++; return parseHierarchy(hierarchy()); }, active: async () => parseActive(active()), versions: async () => [parsePolicy(policy())], version: async () => parsePolicy(policy()) , ...options.reader };
    const controller = createAllocationSettingsWorkspace({state, auth, reader, router: { replace: async () => { calls.navigated++; assert.equal(auth.isAuthenticated, false); if (options.navigationFails) throw new Error('Navigation failed'); } }});
    return { state, calls, auth, controller };
}
test('Loading begins synchronously and valid read data appears after completion', async () => {
    const f = workspace(); const pending = f.controller.refresh(); assert.equal(f.state.loading, true); assert.equal(f.state.active, null);
    await pending; assert.equal(f.state.loading, false); assert.equal(f.state.active.policyState.state, 'CURRENT');
});
test('Backend corruption error remains separate from NONE and other sections', async () => {
    const f = workspace({reader:{active:async()=>{throw new ApiError(500,'ALLOCATION_DATA_INVALID','Corrupt state');}}});
    await f.controller.refresh(); assert.equal(f.state.active,null); assert.match(f.state.errors.active,/ALLOCATION_DATA_INVALID/); assert.equal(f.state.hierarchy.rows.length,2);
});
for (const status of [401,403]) for (const navigationFails of [false,true]) test(`HTTP ${status}, navigation failure ${navigationFails}: clears data and blocks further reads`, async () => {
    const f = workspace({ navigationFails, reader:{active:async()=>{throw new ApiError(status,'DENIED','Denied');}} });
    await f.controller.refresh(); assert.equal(f.state.accessDenied,true); assert.equal(f.state.hierarchy,null); assert.equal(f.state.versions,null);
    assert.equal(f.calls.invalidated,status===401?1:0); assert.equal(f.calls.navigated,status===401?1:0);
    await f.controller.inspect(1); assert.equal(f.state.detail,null);
});
test('VIEWER cannot trigger workspace reads', async () => { const f=workspace({role:'VIEWER'}); await f.controller.refresh(); assert.equal(f.calls.reads,0); assert.equal(f.state.accessDenied,true); });
test('New refresh discards earlier delayed results', async () => {
    let resolve, count=0; const f=workspace({reader:{hierarchy:()=>++count===1?new Promise(r=>{resolve=r;}):Promise.resolve({hierarchyRevision:9,rows:[]})}});
    const old=f.controller.refresh(); await f.controller.refresh(); resolve({hierarchyRevision:2,rows:[]}); await old;
    assert.equal(f.state.hierarchy.hierarchyRevision,9);
});
test('Historical selection race and unmount do not publish obsolete results', async () => {
    let resolve; const f=workspace({reader:{versions:async()=>[parsePolicy(policy(2)),parsePolicy(policy())],version:v=>v===1?new Promise(r=>{resolve=r;}):Promise.resolve(parsePolicy(policy(2)))}});
    await f.controller.refresh(); const old=f.controller.inspect(1); await f.controller.inspect(2); resolve(parsePolicy(policy())); await old;
    assert.equal(f.state.detail.version,2); f.controller.dispose(); await f.controller.refresh(); assert.equal(f.state.active,null);
});
test('Detail errors remain visible without substituting current names', async () => {
    const f=workspace({reader:{version:async()=>{throw new ApiError(404,'NOT_FOUND','Missing snapshot');}}});
    await f.controller.refresh(); await f.controller.inspect(1); assert.equal(f.state.detail,null); assert.match(f.state.detailError,/NOT_FOUND/); assert.equal(f.state.detailLoading,false);
});
for (const status of [401,403]) test(`Detail HTTP ${status} removes previously loaded data`, async () => {
    const f = workspace({navigationFails:true,reader:{version:async()=>{throw new ApiError(status,'DENIED','Denied');}}});
    await f.controller.refresh(); assert.ok(f.state.active); await f.controller.inspect(1);
    assert.equal(f.state.accessDenied,true); assert.equal(f.state.active,null); assert.equal(f.state.detail,null); assert.equal(f.state.detailLoading,false);
    assert.equal(f.calls.invalidated,status===401?1:0);
});
test('Unmount during pending refresh discards responses',async()=>{
    let resolve;const f=workspace({reader:{hierarchy:()=>new Promise(r=>{resolve=r;})}});
    const pending=f.controller.refresh();f.controller.dispose();resolve({hierarchyRevision:10,rows:[]});await pending;
    assert.equal(f.state.hierarchy,null);
});

// Controlled I/O: assertions below count actual reader requests, including pages
// that would otherwise start after a stale first page has resolved.
function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}
async function settle() { for (let i = 0; i < 16; i++) await Promise.resolve(); }
function lifecycleHarness(request, overrides = {}) {
    const requests = [], state = initialAllocationSettingsState(), events = [];
    const auth = overrides.auth ?? { sessionEpoch: 1, isAuthenticated: true, user: { id: ROOT, role: 'ADMIN' },
        invalidateSession() { events.push('invalidate'); this.sessionEpoch++; this.isAuthenticated = false; this.user = null; } };
    const reader = createAllocationSettingsReader(async path => {
        requests.push(path);
        if (request) { const result = request(path); if (result !== undefined) return result; }
        if (path.endsWith('/hierarchy')) return hierarchy();
        if (path.endsWith('/active')) return active();
        if (/\/versions\/\d+$/.test(path)) return { policy: policy(Number(path.split('/').at(-1))) };
        const skip = Number(new URL(path, 'http://local').searchParams.get('skip'));
        return page(51, skip);
    });
    const controller = createAllocationSettingsWorkspace({ state, auth, reader, router: { async replace(target) {
        assert.equal(auth.isAuthenticated, false); events.push(target.name);
        if (overrides.navigationFails) throw new Error('navigation failed');
    } } });
    return { auth, requests, state, controller, events, pages: () => requests.filter(path => path.includes('/versions?')) };
}
for (const reason of ['logout', 'dispose', 'session invalidation']) test(`A/B page one pending then ${reason}: no page two or partial data`, async () => {
    const first = deferred();
    const f = lifecycleHarness(path => path.includes('/versions?') ? first.promise : undefined);
    const loading = f.controller.refresh(); await settle(); assert.equal(f.pages().length, 1);
    if (reason === 'dispose') f.controller.dispose();
    else { f.auth.sessionEpoch++; f.auth.isAuthenticated = false; f.controller.sessionChanged(); }
    first.resolve(page(51)); await loading;
    assert.equal(f.pages().length, 1); assert.equal(f.state.versions, null); assert.deepEqual(f.state.errors, {});
});
test('C refresh B cancels A pagination before it can request another page or overwrite B', async () => {
    const first = deferred(); let calls = 0;
    const f = lifecycleHarness(path => path.includes('/versions?') && ++calls === 1 ? first.promise : undefined);
    const a = f.controller.refresh(); await settle();
    await f.controller.refresh(); assert.deepEqual(f.state.versions.map(p => p.version), Array.from({length:51}, (_,i)=>51-i));
    assert.equal(f.pages().length, 3); first.resolve(page(51)); await a;
    assert.equal(f.pages().length, 3); assert.equal(f.state.versions.length, 51); assert.deepEqual(f.state.errors, {});
});
for (const cancel of ['dispose', 'logout', 'new refresh']) test(`D CATALOG_CHANGED then ${cancel} issues no restart for cancelled generation`, async () => {
    const conflict = deferred(); let pageCalls = 0;
    const f = lifecycleHarness(path => path.includes('/versions?') && ++pageCalls === 1 ? conflict.promise : undefined);
    const loading = f.controller.refresh(); await settle();
    if (cancel === 'dispose') f.controller.dispose();
    else if (cancel === 'logout') { f.auth.isAuthenticated = false; f.auth.sessionEpoch++; f.controller.sessionChanged(); }
    else await f.controller.refresh();
    const before = f.pages().length;
    conflict.reject(new ApiError(409, 'CATALOG_CHANGED', 'Changed')); await loading;
    assert.equal(f.pages().length, before); assert.deepEqual(f.state.errors, {});
    if (cancel !== 'new refresh') assert.equal(f.state.versions, null);
});
for (const order of [[403,401],[401,403]]) test(`E/F parallel ${order.join(' -> ')} invalidates exactly once and keeps login redirect`, async () => {
    const first = deferred(), second = deferred();
    const f = lifecycleHarness(path => path.endsWith('/hierarchy') ? first.promise : path.endsWith('/active') ? second.promise : undefined);
    const loading = f.controller.refresh(); await settle();
    first.reject(new ApiError(order[0], 'DENIED', 'Denied')); await settle();
    second.reject(new ApiError(order[1], 'DENIED', 'Denied')); await loading;
    assert.equal(f.auth.isAuthenticated, false); assert.deepEqual(f.events, ['invalidate','login']);
    assert.equal(f.state.accessDenied, true); assert.equal(f.state.versions, null); assert.deepEqual(f.state.errors, {});
});
for (const sameUser of [false,true]) test(`G/H old 401 after new login (same user ${sameUser}) cannot invalidate new session`, async () => {
    const old = deferred();
    const f = lifecycleHarness(path => path.endsWith('/active') ? old.promise : undefined);
    const loading = f.controller.refresh(); await settle();
    f.auth.isAuthenticated = false; f.auth.sessionEpoch++; f.controller.sessionChanged();
    f.auth.user = { id: sameUser ? ROOT : LEAF, role: 'ADMIN' }; f.auth.sessionEpoch++; f.auth.isAuthenticated = true; f.controller.sessionChanged();
    old.reject(new ApiError(401, 'UNAUTHORIZED', 'Old session expired')); await loading;
    assert.equal(f.auth.isAuthenticated, true); assert.equal(f.auth.user.id, sameUser ? ROOT : LEAF); assert.deepEqual(f.events, []);
});
test('I current-session stale UI 401 still invalidates when navigation fails', async () => {
    const old = deferred(); let activeCalls = 0;
    const f = lifecycleHarness(path => path.endsWith('/active') && ++activeCalls === 1 ? old.promise : undefined, {navigationFails:true});
    const a = f.controller.refresh(); await settle(); await f.controller.refresh(); assert.ok(f.state.active);
    old.reject(new ApiError(401,'UNAUTHORIZED','Expired')); await a;
    assert.equal(f.auth.isAuthenticated,false); assert.deepEqual(f.events,['invalidate','login']); assert.equal(f.state.active,null);
});
test('Late current-session 401 after dispose still invalidates session without publishing data', async () => {
    const old=deferred(); const f=lifecycleHarness(path=>path.endsWith('/active')?old.promise:undefined);
    const pending=f.controller.refresh();await settle();f.controller.dispose();old.reject(new ApiError(401,'UNAUTHORIZED','Expired'));await pending;
    assert.equal(f.auth.isAuthenticated,false);assert.deepEqual(f.events,['invalidate','login']);assert.equal(f.state.active,null);
});
test('J/K cooperative signal checks before initial request and normal pagination remains complete',async()=>{
    const abort=new AbortController();abort.abort();let count=0;
    const reader=createAllocationSettingsReader(async path=>{count++;const skip=Number(new URL(path,'http://local').searchParams.get('skip'));return page(101,skip);});
    await assert.rejects(reader.versions({}, {signal:abort.signal}),e=>e.name==='AbortError');assert.equal(count,0);
    await assert.rejects(reader.version(1,{signal:abort.signal}),e=>e.name==='AbortError');assert.equal(count,0);
    const result=await reader.versions();assert.equal(result.length,101);assert.equal(count,3);
});
test('Cancellation at the conflict checkpoint prevents any restart request',async()=>{
    const abort=new AbortController();let count=0;
    const reader=createAllocationSettingsReader(async()=>{count++;abort.abort();throw new ApiError(409,'CATALOG_CHANGED','Changed');});
    await assert.rejects(reader.versions({}, {signal:abort.signal}),e=>e.name==='AbortError');assert.equal(count,1);
});
test('Cancelled detail delivers no snapshot but preserves a delivered API 401',async()=>{
    const pending=deferred(),abort=new AbortController();let calls=0;
    const reader=createAllocationSettingsReader(async()=>{calls++;return pending.promise;});
    const detail=reader.version(1,{signal:abort.signal});abort.abort();pending.resolve({policy:policy()});
    await assert.rejects(detail,e=>e.name==='AbortError');assert.equal(calls,1);
    const error=new ApiError(401,'UNAUTHORIZED','Expired');
    await assert.rejects(createAllocationSettingsReader(async()=>{abort.abort();throw error;}).version(1,{signal:new AbortController().signal}),e=>e===error);
});
test('Old detail 401 cannot invalidate the same user after a new session epoch',async()=>{
    const pending=deferred();const f=lifecycleHarness(path=>path.endsWith('/versions/1')?pending.promise:undefined);
    await f.controller.refresh();const detail=f.controller.inspect(1);await settle();
    f.auth.sessionEpoch+=2;f.controller.sessionChanged();pending.reject(new ApiError(401,'UNAUTHORIZED','Old'));await detail;
    assert.equal(f.auth.isAuthenticated,true);assert.deepEqual(f.events,[]);assert.equal(f.state.detail,null);
});

for (const sameUser of [false,true]) test(`Real auth store epoch protects new login from old settings 401 (same user ${sameUser})`,async()=>{
    const original=globalThis.fetch;
    const user={id:ROOT,email:'admin@example.test',role:'ADMIN',status:'ACTIVE'};
    globalThis.fetch=async path=>path.endsWith('/logout')?new Response(null,{status:204}):new Response(JSON.stringify({user}),{status:200,headers:{'content-type':'application/json'}});
    try {
        const auth=useAuthStore(createPinia());const start=auth.sessionEpoch;
        await auth.restoreSession();const restored=auth.sessionEpoch;assert.ok(restored>start);
        await auth.restoreSession();assert.equal(auth.sessionEpoch,restored);
        const old=deferred();const f=lifecycleHarness(path=>path.endsWith('/active')?old.promise:undefined,{auth});
        const pending=f.controller.refresh();await settle();
        await auth.logout();assert.ok(auth.sessionEpoch>restored);const loggedOut=auth.sessionEpoch;
        if(!sameUser)user.id=LEAF;
        await auth.login({email:user.email,password:'test-only'});assert.ok(auth.sessionEpoch>loggedOut);
        const loggedIn=auth.sessionEpoch;old.reject(new ApiError(401,'UNAUTHORIZED','Old cookie'));await pending;
        assert.equal(auth.isAuthenticated,true);assert.equal(auth.sessionEpoch,loggedIn);assert.equal(auth.user.id,user.id);assert.deepEqual(f.events,[]);
        auth.invalidateSession();assert.ok(auth.sessionEpoch>loggedIn);assert.equal(auth.isAuthenticated,false);
    } finally {globalThis.fetch=original;}
});
test('Auth epoch changes at logout start, preventing pages while logout HTTP is pending',async()=>{
    const original=globalThis.fetch,logout=deferred(),first=deferred();
    globalThis.fetch=async path=>path.endsWith('/logout')?logout.promise:new Response(JSON.stringify({user:{id:ROOT,email:'admin@example.test',role:'ADMIN',status:'ACTIVE'}}),{status:200,headers:{'content-type':'application/json'}});
    try {
        const auth=useAuthStore(createPinia());await auth.restoreSession();const before=auth.sessionEpoch;
        const f=lifecycleHarness(path=>path.includes('/versions?')?first.promise:undefined,{auth});const loading=f.controller.refresh();await settle();
        const loggingOut=auth.logout();assert.ok(auth.sessionEpoch>before);assert.equal(auth.isAuthenticated,true);
        first.resolve(page(51));await loading;assert.equal(f.pages().length,1);assert.equal(f.state.versions,null);
        logout.resolve(new Response(null,{status:204}));await loggingOut;assert.equal(auth.isAuthenticated,false);
    }finally{globalThis.fetch=original;}
});
