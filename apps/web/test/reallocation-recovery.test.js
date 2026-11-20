import test from 'node:test';
import assert from 'node:assert/strict';
import { createReallocationRecovery } from '../src/services/reallocation-recovery.js';
import { ApiError } from '../src/services/api.js';
const payload = { sourceAllocationId: '507f1f77bcf86cd799439011', destinationAllocationId: '507f1f77bcf86cd799439014', amount: 101, transactionAt: '2026-11-13T02:00:00.000Z', description: null, idempotencyKey: '123e4567-e89b-42d3-a456-426614174000' };
function fixture() {
    const data = new Map();
    const calls = [], navigation = [];
    const storage = {
        getItem: key => data.get(key) ?? null,
        setItem: (key, value) => data.set(key, value),
        removeItem: key => data.delete(key)
    };
    const deps = { userId: 'user', storage, postReallocation: async value => { calls.push(structuredClone(value)); return { id: 'posted' }; }, navigate: async target => { navigation.push(target); } };
    return { data, calls, navigation, storage, deps, create: () => createReallocationRecovery(deps) };
}
test('A successful posting cleans storage and navigates once', async () => {
    const f = fixture(), r = f.create();
    assert.equal(r.prepare(payload), true);
    await r.send();
    assert.deepEqual(f.calls, [payload]);
    assert.deepEqual(f.navigation, [{ name: 'financial-transaction-detail', params: { id: 'posted' } }]);
    assert.equal(f.data.size, 0);
    assert.equal(r.state.pending, null);
});
for (const mode of ['throws', 'returns failure']) test(`B/C/I confirmed posting navigation ${mode} is never ambiguous`, async () => {
    const f = fixture();
    f.deps.navigate = async () => { if (mode === 'throws') throw new Error(); return { type: 4 }; };
    const r = f.create(); r.prepare(payload); await r.send(); await r.send();
    assert.equal(f.calls.length, 1);
    assert.equal(r.state.reason, 'navigation');
    assert.match(r.state.message, /berhasil diposting/);
    assert.doesNotMatch(r.state.message, /belum dapat dipastikan/);
    assert.equal(r.state.pending, null);
});
test('D/I cleanup failure preserves confirmed guard across refresh and blocks retry', async () => {
    const f = fixture(), r = f.create(); r.prepare(payload);
    f.storage.removeItem = () => { throw new Error(); };
    await r.send();
    assert.match(r.state.message, /berhasil diposting/);
    const refreshed = f.create(); refreshed.restore(); await refreshed.send();
    assert.equal(refreshed.state.reason, 'confirmed');
    assert.equal(f.calls.length, 1);
});
test('E/F ambiguous response retains exact payload and key for explicit retry', async () => {
    const f = fixture();
    f.deps.postReallocation = async value => { f.calls.push(structuredClone(value)); throw new ApiError(502, 'INVALID_RESPONSE', 'Invalid response'); };
    const r = f.create(); r.prepare(payload); await r.send();
    assert.deepEqual(r.state.pending, payload);
    assert.equal(f.calls.length, 1);
    await r.send();
    assert.deepEqual(f.calls, [payload, payload]);
});
test('G refresh restores pending without posting', () => {
    const f = fixture(), r = f.create(); r.prepare(payload);
    const refreshed = f.create(); refreshed.restore();
    assert.deepEqual(refreshed.state.pending, payload);
    assert.equal(f.calls.length, 0);
});
test('H invalid saved payload blocks posting', async () => {
    const f = fixture(), r = f.create(); r.prepare(payload);
    const key = [...f.data.keys()][0];
    f.data.set(key, JSON.stringify({ userId: 'user', payload: { ...payload, amount: 0 } }));
    const refreshed = f.create(); refreshed.restore(); await refreshed.send();
    assert.equal(refreshed.state.reason, 'corrupt'); assert.equal(f.calls.length, 0);
});
test('Failed confirmed status write retains pre-dispatch guard and fails closed after refresh', async () => {
    const f = fixture(), r = f.create(); r.prepare(payload);
    const original = f.storage.setItem;
    f.storage.setItem = (key, value) => { if (value === 'confirmed') throw new Error(); original(key, value); };
    await r.send();
    assert.match(r.state.message, /berhasil diposting/);
    const refreshed = f.create(); refreshed.restore(); await refreshed.send();
    assert.equal(refreshed.state.reason, 'storage'); assert.equal(f.calls.length, 1);
});
test('Storage read or pre-dispatch write failure blocks without posting', async () => {
    for (const operation of ['getItem', 'setItem']) {
        const f = fixture(), r = f.create();
        r.prepare(payload);
        f.storage[operation] = () => { throw new Error(); };
        if (operation === 'getItem') r.restore(); else await r.send();
        assert.equal(r.state.reason, 'storage'); assert.equal(f.calls.length, 0);
    }
});

for (const [status, code, rejected] of [
    [400, 'VALIDATION_ERROR', true], [403, 'FORBIDDEN', true],
    [409, 'CONFLICT', true], [409, 'IDEMPOTENCY_CONFLICT', false],
    [503, 'COMMIT_OUTCOME_UNKNOWN', false]
]) test(`API classification preserved: ${status} ${code}`, async () => {
    const f = fixture();
    f.deps.postReallocation = async () => { throw new ApiError(status, code, 'Rejected'); };
    const r = f.create(); r.prepare(payload); const result = await r.send();
    assert.equal(result.rejected, rejected);
    assert.equal(r.state.pending === null, rejected);
    assert.equal(r.state.blocked, false);
    assert.equal(f.navigation.length, 0);
});
test('Unauthorized response preserves pending and delegates session invalidation to view', async () => {
    const f = fixture();
    f.deps.postReallocation = async () => { throw new ApiError(401, 'UNAUTHORIZED', 'Unauthorized'); };
    const r = f.create(); r.prepare(payload);
    assert.deepEqual(await r.send(), { unauthorized: true });
    assert.deepEqual(r.state.pending, payload);
});

for (const [label, userId] of [
    ['undefined', undefined], ['null', null], ['empty', ''],
    ['spaces', '   '], ['whitespace', '\t\r\n'],
    ['number', 123], ['object', { toString() { throw new Error('Must not coerce identity'); } }]
]) test(`Invalid user identity (${label}) blocks all operations without storage access`, async () => {
    const f = fixture();
    f.deps.userId = userId;
    let storageAccesses = 0;
    f.deps.storage = new Proxy({}, {
        get() { storageAccesses += 1; throw new Error('Must not access storage'); }
    });
    const r = f.create();
    assert.equal(r.state.blocked, true);
    assert.equal(r.state.reason, 'identity');
    r.restore();
    assert.equal(r.prepare(payload), false);
    await r.send();
    r.restore();
    await r.send();
    assert.equal(r.state.pending, null);
    assert.equal(storageAccesses, 0);
    assert.equal(f.calls.length, 0);
    assert.equal(f.navigation.length, 0);
});

test('Noncanonical saved payload fails closed even when normalization succeeds', async () => {
    const f = fixture(), r = f.create(); r.prepare(payload);
    const key = [...f.data.keys()][0];
    f.data.set(key, JSON.stringify({ userId: 'user', payload: { ...payload, amount: '101' } }));
    const refreshed = f.create(); refreshed.restore(); await refreshed.send();
    assert.equal(refreshed.state.reason, 'corrupt');
    assert.equal(f.calls.length, 0);
});

test('Stale dispatch guard blocks prepare and retry after refresh', async () => {
    const f = fixture(), r = f.create(); r.prepare(payload);
    const key = [...f.data.keys()][0];
    f.data.set(`${key}:guard`, 'dispatching');
    const refreshed = f.create(); refreshed.restore();
    assert.equal(refreshed.state.reason, 'storage');
    assert.equal(refreshed.prepare(payload), false);
    await refreshed.send();
    assert.equal(f.calls.length, 0);
    assert.equal(f.data.get(`${key}:guard`), 'dispatching');
});

test('Network failure retains pending across refresh without automatic retry', async () => {
    const f = fixture();
    f.deps.postReallocation = async value => { f.calls.push(structuredClone(value)); throw new TypeError('Failed to fetch'); };
    const r = f.create(); r.prepare(payload); await r.send();
    const refreshed = f.create(); refreshed.restore();
    assert.deepEqual(refreshed.state.pending, payload);
    assert.equal(f.calls.length, 1);
    await refreshed.send();
    assert.deepEqual(f.calls, [payload, payload]);
});

test('HTTP 401 still requests session invalidation when guard cleanup fails', async () => {
    const f = fixture();
    f.deps.postReallocation = async () => { throw new ApiError(401, 'UNAUTHORIZED', 'Unauthorized'); };
    const r = f.create(); r.prepare(payload);
    f.storage.removeItem = () => { throw new Error('Storage failure'); };
    assert.deepEqual(await r.send(), { unauthorized: true });
    assert.equal(r.state.reason, 'storage');
    assert.equal(r.state.pending, null);
    const refreshed = f.create(); refreshed.restore();
    assert.equal(refreshed.state.blocked, true);
});

for(const failure of ['throw','returned failure'])test(`Confirmed navigation ${failure} keeps durable guard after refresh`,async()=>{
    const f=fixture();f.deps.navigate=async()=>{if(failure==='throw')throw new Error();return{type:4};};
    const r=f.create();r.prepare(payload);await r.send();
    assert.equal(r.state.reason,'navigation');const refreshed=f.create();refreshed.restore();
    assert.equal(refreshed.state.reason,'confirmed');assert.equal(refreshed.prepare(payload),false);await refreshed.send();assert.equal(f.calls.length,1);
});
test('INSUFFICIENT_BALANCE is definitive and identifies the allocation source',async()=>{
    const f=fixture();f.deps.postReallocation=async()=>{throw new ApiError(409,'INSUFFICIENT_BALANCE','Insufficient');};
    const r=f.create();r.prepare(payload);assert.deepEqual(await r.send(),{rejected:true,status:409,code:'INSUFFICIENT_BALANCE'});
    assert.equal(r.state.pending,null);assert.match(r.state.message,/Allocation LEAF sumber/);assert.equal(f.data.size,0);
});
test('A new instance cannot overwrite pending or stale guards even before explicit restore',async()=>{
    const f=fixture(),r=f.create();r.prepare(payload);const newPayload={...payload,amount:102};
    const before=JSON.stringify([...f.data]);const fresh=f.create();assert.equal(fresh.prepare(newPayload),false);
    assert.deepEqual(fresh.state.pending,payload);assert.equal(JSON.stringify([...f.data]),before);
    const key=[...f.data.keys()][0];f.data.set(`${key}:guard`,'dispatching');
    const guarded=f.create();assert.equal(guarded.prepare(newPayload),false);await guarded.send();assert.equal(f.calls.length,0);
});
test('Concurrent send is suppressed and dispatch guard exists before API invocation',async()=>{
    const f=fixture();let release;const wait=new Promise(resolve=>{release=resolve;});
    f.deps.postReallocation=async value=>{f.calls.push(value);assert.ok([...f.data.values()].includes('dispatching'));await wait;return{id:'posted'};};
    const r=f.create();r.prepare(payload);const first=r.send();await r.send();assert.equal(f.calls.length,1);release();await first;
});
test('Reallocation storage namespace leaves Cash In attempts untouched',async()=>{
    const f=fixture();const cashInKey='zhr-finance:pending-cash-in:v1:user';f.data.set(cashInKey,'LOCKED');
    const r=f.create();r.prepare(payload);await r.send();assert.equal(f.data.get(cashInKey),'LOCKED');assert.equal(f.data.size,1);
});
test('Guard cleanup failure after successful navigation remains confirmed and never ambiguous',async()=>{
    const f=fixture(),r=f.create();r.prepare(payload);const remove=f.storage.removeItem;
    f.storage.removeItem=key=>{if(key.endsWith(':guard'))throw new Error();remove(key);};
    await r.send();assert.equal(r.state.reason,'confirmed');assert.doesNotMatch(r.state.message,/belum dapat dipastikan/);
    const refreshed=f.create();refreshed.restore();assert.equal(refreshed.state.reason,'confirmed');
});
test('Corrupt JSON or wrong saved user blocks restoration and posting',async()=>{
    for(const raw of ['{',JSON.stringify({userId:'someone-else',payload})]){
        const f=fixture();f.data.set('zhr-finance:pending-reallocation:v1:user',raw);const r=f.create();r.restore();await r.send();assert.equal(r.state.reason,'corrupt');assert.equal(f.calls.length,0);
    }
});
test('HTTP 500 remains ambiguous and retains exact original intent', async () => {
    const f=fixture(); f.deps.postReallocation=async value=>{f.calls.push(structuredClone(value));throw new ApiError(500,'INTERNAL_ERROR','Internal');};
    const r=f.create(); assert.equal(r.prepare(payload),true); await r.send();
    assert.deepEqual(r.state.pending,payload); assert.match(r.state.message,/belum dapat dipastikan/);
    const restored=f.create(); restored.restore(); assert.deepEqual(restored.state.pending,payload); assert.equal(f.calls.length,1);
});
