import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { normalizeCreateAllocationNode, assertValidAllocationParent } from '../src/modules/allocations/allocation-domain.js';
import { normalizeAllocationPolicyDraft } from '../src/modules/allocations/allocation-policy-domain.js';
import { runSetup, parseArguments, CONFIRMATION, LABELS } from '../scripts/cash-in-e2e-setup-core.mjs';
import { bindClient, createDependencies } from '../scripts/cash-in-e2e-setup.mjs';

function fixture() {
    const actorId = new ObjectId();
    const options = { mode: 'PLAN', database: 'zhr_finance_v2', actor: actorId.toHexString() };
    const config = { nodeEnv: 'development', mongodbDatabase: 'zhr_finance_v2' };
    const state = { nodes: [], versions: [], audits: [], policyAudits: [], fence: { revision: 0, fenceVersion: 0 }, pointer: { lastVersion: 0, activePolicyId: null, activeVersion: null } };
    const calls = [];
    let failAt = '';
    const record = name => { calls.push(name); if (failAt === name) throw new Error('Injected failure'); };
    const scope = {
        session: {},
        readActor: async id => { record('readActor'); return { _id: id, role: 'ADMIN', status: 'ACTIVE' }; },
        readFence: async () => state.fence,
        countSetupAudits: async () => state.audits.length + state.policyAudits.length,
        allocations: {
            acquireHierarchyFence: async session => { assert.equal(session, scope.session); record('fence'); state.fence.fenceVersion++; },
            listHierarchy: async () => state.nodes.filter(n => n.parentId === null).map(n => ({ ...n, children: state.nodes.filter(c => c.parentId?.equals(n._id)).map(c => ({ ...c, children: [] })) })),
            create: async ({ input, actorId: actor }) => {
                record(input.nodeKind);
                assert.ok(actor.equals(actorId));
                const normalized = normalizeCreateAllocationNode(input);
                assertValidAllocationParent({ parentId: normalized.parentId, parent: state.nodes.find(n => n._id.equals(normalized.parentId)) });
                const node = { _id: new ObjectId(), ...normalized };
                state.nodes.push(node); state.fence.revision++;
                state.audits.push({ allocationId: node._id, action: 'ALLOCATION_CREATED', actorId: actor });
                return node;
            },
            listAudits: async id => state.audits.filter(a => a.allocationId.equals(id))
        },
        policies: {
            getState: async () => state.pointer,
            listVersions: async () => state.versions,
            createVersion: async ({ input, actorId: actor }) => {
                record('createVersion');
                const normalized = normalizeAllocationPolicyDraft(input, await scope.allocations.listHierarchy());
                const version = { _id: new ObjectId(), version: ++state.pointer.lastVersion, ...normalized };
                state.versions.push(version);
                state.policyAudits.push({ policyId: version._id, action: 'POLICY_VERSION_CREATED', actorId: actor });
                return version;
            },
            activateVersion: async ({ version, actorId: actor }) => {
                record('activateVersion');
                const policy = state.versions.find(p => p.version === version);
                Object.assign(state.pointer, { activePolicyId: policy._id, activeVersion: version, activeHierarchyRevision: state.fence.revision });
                state.policyAudits.push({ policyId: policy._id, action: 'POLICY_ACTIVATED', actorId: actor });
            },
            getActiveVersion: async () => state.versions.find(p => p._id.equals(state.pointer.activePolicyId)),
            listAudits: async id => state.policyAudits.filter(a => a.policyId.equals(id))
        }
    };
    const dependencies = {
        checkReady: async () => record('ready'),
        withSnapshot: async (write, callback) => {
            record(write ? 'writeTransaction' : 'readTransaction');
            const before = JSON.stringify(state);
            try { return await callback(scope); }
            catch (error) {
                // Retain ObjectIds in the pre-transaction state used by these tests.
                const saved = JSON.parse(before);
                Object.assign(state, saved);
                throw error;
            }
        }
    };
    return { actorId, options, config, scope, state, calls, dependencies, fail: value => { failAt = value; }, apply: () => ({ ...options, mode: 'APPLY', confirm: CONFIRMATION }) };
}

for (const env of [undefined, 'test', 'production', '']) test(`Reject environment ${String(env)} before dependencies`, async () => {
    const f = fixture(); f.config.nodeEnv = env;
    await assert.rejects(runSetup(f.options, f.config, f.dependencies), /development/);
    assert.deepEqual(f.calls, []);
});
for (const side of ['configured', 'argument']) test(`Reject mismatched ${side} database before dependencies`, async () => {
    const f = fixture();
    if (side === 'configured') f.config.mongodbDatabase = 'other'; else f.options.database = 'other';
    await assert.rejects(runSetup(f.options, f.config, f.dependencies), /database/);
    assert.deepEqual(f.calls, []);
});
for (const actor of [undefined, '', 'not-an-id']) test(`Reject malformed actor ${String(actor)}`, async () => {
    const f = fixture(); f.options.actor = actor;
    await assert.rejects(runSetup(f.options, f.config, f.dependencies), /actor/);
    assert.deepEqual(f.calls, []);
});
for (const actor of [null, { role: 'FINANCE', status: 'ACTIVE' }, { role: 'ADMIN', status: 'INACTIVE' }]) test(`Reject missing or unauthorized ADMIN: ${JSON.stringify(actor)}`, async () => {
    const f = fixture(); f.scope.readActor = async () => actor && { _id: f.actorId, ...actor };
    await assert.rejects(runSetup(f.apply(), f.config, f.dependencies), /ACTIVE ADMIN/);
    assert.equal(f.state.nodes.length, 0);
});
test('PLAN is read-only and displays exact E2E proposal', async () => {
    const f = fixture(), before = JSON.stringify(f.state);
    const plan = await runSetup(f.options, f.config, f.dependencies);
    assert.equal(JSON.stringify(f.state), before);
    assert.equal(plan.writes, false);
    assert.equal(plan.proposal.group.basisPoints, 10000);
    assert.equal(plan.proposal.leaf.basisPoints, 10000);
    assert.match(plan.proposal.group.name, /E2E DEVELOPMENT TEST/);
    assert.deepEqual(f.calls, ['ready', 'readTransaction', 'readActor']);
});
for (const confirm of [undefined, '', 'yes']) test(`APPLY rejects confirmation ${String(confirm)} before access`, async () => {
    const f = fixture();
    await assert.rejects(runSetup({ ...f.apply(), confirm }, f.config, f.dependencies), /confirmation|confirm/);
    assert.deepEqual(f.calls, []);
});
for (const conflict of ['hierarchy', 'versions', 'pointer', 'counter', 'revision', 'audits', 'missingFence', 'missingState']) test(`Refuse existing or uninitialized configuration: ${conflict}`, async () => {
    const f = fixture();
    if (conflict === 'hierarchy') f.state.nodes.push({ _id: new ObjectId(), parentId: null });
    if (conflict === 'versions') f.state.versions.push({ version: 1 });
    if (conflict === 'pointer') f.state.pointer.activeVersion = 1;
    if (conflict === 'counter') f.state.pointer.lastVersion = 1;
    if (conflict === 'revision') f.state.fence.revision = 1;
    if (conflict === 'audits') f.state.audits.push({});
    if (conflict === 'missingFence') f.scope.readFence = async () => null;
    if (conflict === 'missingState') f.scope.policies.getState = async () => { throw new Error('State unavailable'); };
    const before = JSON.stringify(f.state);
    await assert.rejects(runSetup(f.apply(), f.config, f.dependencies));
    assert.equal(JSON.stringify(f.state), before);
    assert.ok(!f.calls.includes('GROUP'));
});
test('APPLY creates one GROUP/LEAF, exact policy, explicit activation, revision and actor audits', async () => {
    const f = fixture();
    const result = await runSetup(f.apply(), f.config, f.dependencies);
    assert.equal(result.verified, true);
    assert.equal(f.state.nodes.length, 2);
    assert.equal(f.state.nodes[1].parentId.toHexString(), result.groupId);
    assert.equal(f.state.nodes[0].parentId, null);
    assert.equal(f.state.versions[0].name, LABELS.policy);
    assert.deepEqual(f.state.versions[0].entries.map(e => e.basisPoints), [10000, 10000]);
    assert.equal(f.state.pointer.activeHierarchyRevision, 2);
    assert.equal(f.state.audits.length, 2);
    assert.equal(f.state.policyAudits.length, 2);
    assert.ok([...f.state.audits, ...f.state.policyAudits].every(a => a.actorId.equals(f.actorId)));
    assert.deepEqual(f.calls.filter(c => ['GROUP', 'LEAF', 'createVersion', 'activateVersion'].includes(c)), ['GROUP', 'LEAF', 'createVersion', 'activateVersion']);
});
test('Repeated APPLY and PLAN refuse to duplicate or overwrite setup', async () => {
    const f = fixture(); await runSetup(f.apply(), f.config, f.dependencies);
    const before = JSON.stringify(f.state);
    await assert.rejects(runSetup(f.apply(), f.config, f.dependencies));
    assert.equal(JSON.stringify(f.state), before);
    await assert.rejects(runSetup(f.options, f.config, f.dependencies));
});
for (const stage of ['LEAF', 'createVersion', 'activateVersion']) test(`Failure at ${stage} rolls back new setup and audits`, async () => {
    const f = fixture(); f.fail(stage); const before = JSON.stringify(f.state);
    await assert.rejects(runSetup(f.apply(), f.config, f.dependencies), /Injected failure/);
    assert.equal(JSON.stringify(f.state), before);
});
test('Failed audit verification aborts APPLY', async () => {
    const f = fixture(); f.scope.policies.listAudits = async () => [];
    await assert.rejects(runSetup(f.apply(), f.config, f.dependencies), /audit verification/);
    assert.equal(f.state.nodes.length, 0);
});
test('Readiness failure never starts a transaction', async () => {
    const f = fixture(); f.fail('ready');
    await assert.rejects(runSetup(f.apply(), f.config, f.dependencies));
    assert.deepEqual(f.calls, ['ready']);
});
test('CLI parser rejects unknown, duplicate, missing, and PLAN confirmation arguments', async () => {
    for (const args of [['PLAN', '--unknown', 'x'], ['PLAN', '--actor'], ['PLAN', '--actor', 'x', '--actor', 'y']]) assert.throws(() => parseArguments(args));
    const f = fixture();
    await assert.rejects(runSetup({ ...f.options, confirm: CONFIRMATION }, f.config, f.dependencies));
    await assert.rejects(runSetup({ ...f.options, mode: 'UNKNOWN' }, f.config, f.dependencies));
    assert.deepEqual(parseArguments(['PLAN', '--database', f.options.database, '--actor', f.options.actor]), f.options);
});
test('Repository adapter forces one session for reads and writes, nested wrappers never commit', async () => {
    const session = {}, calls = [];
    const collection = Object.fromEntries(['find', 'findOne', 'countDocuments', 'insertOne', 'updateOne', 'findOneAndUpdate'].map(method => [method, (...args) => { calls.push([method, args]); return 'result'; }]));
    const bound = bindClient({ db: () => ({ collection: () => collection }) }, session);
    const c = bound.db('db').collection('test');
    for (const method of ['find', 'findOne', 'countDocuments', 'insertOne']) c[method]({}, { projection: { _id: 1 } });
    for (const method of ['updateOne', 'findOneAndUpdate']) c[method]({}, {}, { session: 'wrong', upsert: false });
    for (const [method, args] of calls) assert.equal(args[['updateOne', 'findOneAndUpdate'].includes(method) ? 2 : 1].session, session);
    assert.equal(calls[0][1][1].projection._id, 1);
    assert.equal(await bound.startSession().withTransaction(async () => 42), 42);
    await bound.startSession().endSession();
    assert.throws(() => c.deleteMany, /Unsupported/);
});
test('Mongo dependency uses snapshot transaction, always closes session and sanitizes failures', async () => {
    let ended = 0, options;
    const client = { startSession: () => ({ withTransaction: async (callback, value) => { options = value; return callback(); }, endSession: async () => { ended++; } }), db: () => ({ collection: () => ({}) }) };
    const deps = createDependencies(client, 'zhr_finance_v2');
    await assert.rejects(deps.withSnapshot(true, async () => { throw new Error('secret URI'); }), error => !error.message.includes('secret URI') && /do not retry blindly/.test(error.message));
    assert.equal(ended, 1);
    assert.equal(options.readConcern.level, 'snapshot');
    assert.equal(options.writeConcern.w, 'majority');
});

for (const [label, hello, indexes, accepted] of [
    ['replica primary', { setName: 'rs0', isWritablePrimary: true, logicalSessionTimeoutMinutes: 30 }, [{ key: { version: 1 }, unique: true }], true],
    ['standalone', { isWritablePrimary: true, logicalSessionTimeoutMinutes: 30 }, [], false],
    ['secondary', { setName: 'rs0', isWritablePrimary: false, logicalSessionTimeoutMinutes: 30 }, [], false],
    ['missing sessions', { setName: 'rs0', isWritablePrimary: true }, [], false],
    ['missing unique index', { setName: 'rs0', isWritablePrimary: true, logicalSessionTimeoutMinutes: 30 }, [{ key: { version: 1 } }], false]
]) test(`Readiness validates ${label} without initialization writes`, async () => {
    const commands = [];
    const client = { db: () => ({
        command: async value => { commands.push(value); return value.hello ? hello : { ok: 1 }; },
        collection: () => ({ listIndexes: () => ({ toArray: async () => indexes }) })
    }) };
    const deps = createDependencies(client, 'zhr_finance_v2');
    if (accepted) await deps.checkReady(); else await assert.rejects(deps.checkReady());
    assert.deepEqual(commands, [{ ping: 1 }, { hello: 1 }]);
});

test('Incorrect active policy pointer fails verification and rolls back', async () => {
    const f = fixture();
    const activate = f.scope.policies.activateVersion;
    f.scope.policies.activateVersion = async input => { await activate(input); f.state.pointer.activeHierarchyRevision = 999; };
    await assert.rejects(runSetup(f.apply(), f.config, f.dependencies), /verification failed/);
    assert.equal(f.state.nodes.length, 0);
    assert.equal(f.state.policyAudits.length, 0);
});

test('Actor is revalidated before policy activation', async () => {
    const f = fixture(); let reads = 0;
    f.scope.readActor = async id => ({ _id: id, role: 'ADMIN', status: ++reads === 1 ? 'ACTIVE' : 'INACTIVE' });
    await assert.rejects(runSetup(f.apply(), f.config, f.dependencies), /ACTIVE ADMIN/);
    assert.ok(!f.calls.includes('activateVersion'));
    assert.equal(f.state.nodes.length, 0);
});

test('Wrong audit actor fails verification and rolls back', async () => {
    const f = fixture();
    f.scope.policies.listAudits = async () => [
        { action: 'POLICY_VERSION_CREATED', actorId: new ObjectId() },
        { action: 'POLICY_ACTIVATED', actorId: new ObjectId() }
    ];
    await assert.rejects(runSetup(f.apply(), f.config, f.dependencies), /audit verification/);
    assert.equal(f.state.audits.length, 0);
});
