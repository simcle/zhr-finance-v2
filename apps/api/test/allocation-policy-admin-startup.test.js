import test from 'node:test';
import assert from 'node:assert/strict';
import { createPolicyAdministration } from '../src/modules/allocations/allocation-policy-admin-startup.js';
function fixture(indexes) {
    const calls = []; let instance;
    class Client {
        constructor(uri, options) { this.options = options; instance = this; calls.push('construct'); }
        db(name) { assert.equal(name, 'mock'); return { collection: collection => new Proxy({}, { get(_target, method) {
            if (method !== 'listIndexes') return () => assert.fail(`Unexpected startup operation ${collection}.${String(method)}`);
            return options => { calls.push({ collection, method, options }); return { toArray: async () => indexes }; };
        } }) }; }
        async close() { calls.push('close'); }
    }
    return { ...createPolicyAdministration({ uri: 'test-only-placeholder', databaseName: 'mock', Client }), calls, get client() { return instance; } };
}
const valid = { unique: true, key: { actorId: 1, requestId: 1 } };
test('Dedicated admin startup validates index with bounded transport and no provisioning', async () => {
    const f = fixture([valid]); assert.deepEqual(f.calls, ['construct']); await f.service.ready();
    assert.deepEqual(f.client.options, { socketTimeoutMS: 1000, serverSelectionTimeoutMS: 1000, waitQueueTimeoutMS: 1000, connectTimeoutMS: 1000,
        maxAdaptiveRetries: 0, retryReads: false, retryWrites: false });
    assert.equal(f.calls.length, 2); const call = f.calls[1]; assert.equal(call.collection, 'allocation_admin_requests'); assert.equal(call.method, 'listIndexes');
    assert.ok(call.options.signal instanceof AbortSignal); assert.ok(call.options.maxTimeMS > 0 && call.options.maxTimeMS <= 8000);
    await f.close(); assert.equal(f.calls.at(-1), 'close');
});
for (const indexes of [[], [{ ...valid, unique: false }], [{ ...valid, sparse: true }], [{ ...valid, partialFilterExpression: {} }], [valid, { key: { createdAt: 1 }, expireAfterSeconds: 0 }]]) test(`Startup fails closed for unsafe request indexes ${JSON.stringify(indexes)}`, async () => {
    const f = fixture(indexes); await assert.rejects(f.service.ready(), { code: 'ADMIN_DATA_INVALID' }); await f.close();
});
test('Unsafe transport fails before database access', async () => {
    const f = fixture([valid]); f.client.options.retryWrites = true; await assert.rejects(f.service.ready(), { code: 'ADMIN_DATA_INVALID' }); assert.deepEqual(f.calls, ['construct']);
});
