import { finalizeScenario } from '../integration-support/allocation-admin-finalization.mjs';
// EXPLICIT WRITING SUITE: not a *.test.js file and never imported by unit tests.
// No .env loading. All connection/provisioning is behind the execution gate.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { ObjectId, MongoServerError } from 'mongodb';
import { IsolationError } from '../integration-support/allocation-admin-isolation.mjs';
import { loadExistingConfiguration as loadExplicitConfiguration, createExistingTestClient as createTestClient, createExistingDeploymentHarness as createIsolationHarness } from '../integration-support/allocation-admin-existing-harness.mjs';
import { CashInPostingService } from '../src/modules/transactions/cash-in-posting-service.js';
import { applyAllocationBalanceMovement } from '../src/modules/allocations/allocation-balance-domain.js';

let client, harness;
before(async () => {
    const config = await loadExplicitConfiguration(process.env);
    // Both approvals and exact scope validate before construction/connection.
    client = createTestClient(config, process.env);
    harness = createIsolationHarness({ client, config, env: process.env });
    try { await client.connect(); await harness.prepare(); }
    catch { throw new IsolationError('ENVIRONMENT_NOT_READY'); }
});
after(async () => { try { await client?.close(); } catch { throw new IsolationError('TEST_CLIENT_CLOSE_FAILED'); } });
const code = expected => error => error.code === expected;
const command = (operation, extras = {}) => ({ operation, requestId: randomUUID(), expectedHierarchyRevision: 2, ...extras });
async function owned(run, { seed = true } = {}) {
    const handle = await harness.open();
    let outcome = { failed: false };
    try {
        const repos = await harness.provision(handle), principal = { _id: new ObjectId(), role: 'ADMIN', status: 'ACTIVE' };
        const execute = cmd => repos.service.execute({ principal, command: cmd });
        let root, leaf;
        if (seed) {
            root = new ObjectId((await execute(command('CREATE_NODE', { expectedHierarchyRevision: 0, input: { name: 'Integration GROUP', nodeKind: 'GROUP' } }))).result.targetId);
            leaf = new ObjectId((await execute(command('CREATE_NODE', { expectedHierarchyRevision: 1, input: { name: 'Integration LEAF', nodeKind: 'LEAF', parentId: root } }))).result.targetId);
        }
        const f = { ...repos, handle, principal, root, leaf, execute, db: client.db(handle.databaseName),
            policy: () => ({ name: 'Integration policy', shares: [{ allocationId: root, basisPoints: 10000 }, { allocationId: leaf, basisPoints: 10000 }] }),
            version: (last = 0) => command('CREATE_POLICY_VERSION', { expectedLastVersion: last, input: f.policy() }),
            activate: (version = 1, active = null, revision = 0) => command('ACTIVATE_POLICY', { version, expectedActiveVersion: active, expectedActivationRevision: revision }) };
        await run(f);
    } catch (error) {
        outcome = { failed: true, error };
    }
    await finalizeScenario(outcome, () => harness.verify(handle), {scenario:handle.scenario});
}
function overlapRequests(f) {
    const original = f.requests.find; let joined = 0, release;
    const gate = new Promise(resolve => { release = resolve; });
    const seen = new WeakSet();
    const timer = setTimeout(release, 2000); timer.unref();
    f.requests.find = async function(actor, requestId, session) {
        const result = await original.call(this, actor, requestId, session);
        if (session && !seen.has(session) && joined < 2) { seen.add(session); if (++joined === 2) { clearTimeout(timer); release(); } await gate; }
        return result;
    };
    return () => { clearTimeout(timer); release(); f.requests.find = original; };
}
async function oneWinner(f, a, b, conflict) {
    const finish = overlapRequests(f);
    try {
        const results = await Promise.allSettled([f.execute(a), f.execute(b)]);
        assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
        const rejected = results.find(result => result.status === 'rejected');
        assert.ok([conflict, 'ADMIN_OUTCOME_UNKNOWN'].includes(rejected.reason.code));
        await assert.rejects(f.execute(rejected === results[0] ? a : b), code(conflict));
    } finally { finish(); }
}
async function counts(f) {
    const names = ['allocations','allocation_audits','allocation_policy_versions','allocation_policy_audits','allocation_admin_requests'];
    return { rows: await Promise.all(names.map(name => f.db.collection(name).countDocuments({}))),
        control: await f.allocations.hierarchyControl.findOne({ _id: 'GLOBAL' }), state: await f.policies.getState() };
}

test('Concurrent hierarchy create intents commit only one node/audit/request', async () => owned(async f => {
    const before = await counts(f);
    await oneWinner(f, command('CREATE_NODE',{input:{name:'A',nodeKind:'GROUP'}}), command('CREATE_NODE',{input:{name:'B',nodeKind:'GROUP'}}), 'HIERARCHY_REVISION_CONFLICT');
    const after = await counts(f); assert.equal(after.rows[0],before.rows[0]+1); assert.equal(after.rows[1],before.rows[1]+1); assert.equal(after.rows[4],before.rows[4]+1);
}));
test('Concurrent metadata updates preserve node version CAS and description revision semantics', async () => owned(async f => {
    const a = command('UPDATE_NODE_METADATA',{allocationId:f.leaf,changes:{description:'A'},expectedNodeVersion:1});
    await oneWinner(f,a,{...a,requestId:randomUUID(),changes:{description:'B'}},'NODE_VERSION_CONFLICT');
    assert.equal((await f.allocations.findById(f.leaf)).version,2); assert.equal((await counts(f)).control.revision,2);
}));
test('Concurrent policy creations preserve original expectedLastVersion', async () => owned(async f => {
    await oneWinner(f,f.version(),f.version(),'POLICY_VERSION_CONFLICT');
    assert.equal((await f.policies.getState()).lastVersion,1);assert.equal(await f.policies.versions.countDocuments({}),1);
}));
test('Concurrent activations preserve expected active pointer and activationRevision', async () => owned(async f => {
    await f.execute(f.version());await f.execute(f.version(1));
    await oneWinner(f,f.activate(1),f.activate(2),'ACTIVE_POLICY_CONFLICT');
    assert.equal((await f.policies.getState()).activationRevision,1);
}));
for (const scenario of ['hierarchy','node','counter']) test(`Explicit stale ${scenario} rejects without partial writes`, async () => owned(async f => {
    const cmd = scenario==='hierarchy'?command('CREATE_NODE',{expectedHierarchyRevision:0,input:{name:'Stale',nodeKind:'GROUP'}}):
        scenario==='node'?command('UPDATE_NODE_METADATA',{allocationId:f.leaf,changes:{description:'Stale'},expectedNodeVersion:99}):f.version(99);
    const before=await counts(f);await assert.rejects(f.execute(cmd),code({hierarchy:'HIERARCHY_REVISION_CONFLICT',node:'NODE_VERSION_CONFLICT',counter:'POLICY_VERSION_CONFLICT'}[scenario]));
    assert.deepEqual(await counts(f),before);
}));
test('Legacy missing activation revision bootstraps once; no-op does not increment or audit', async () => owned(async f => {
    await f.execute(f.version());assert.ok(!Object.hasOwn(await f.policies.getState(),'activationRevision'));
    await f.policies.activateVersion({version:1,actorId:f.principal._id});assert.equal((await f.policies.getState()).activationRevision,1);
    const count=await f.policies.audits.countDocuments({});const result=await f.execute(f.activate(1,1,1));
    assert.equal(result.changed,false);assert.equal((await f.policies.getState()).activationRevision,1);assert.equal(await f.policies.audits.countDocuments({}),count);
}));
test('Legacy already-active missing revision no-op stays missing; next pointer change starts at 1', async () => owned(async f => {
    await f.execute(f.version());await f.policies.activateVersion({version:1,actorId:f.principal._id});
    // Test-owned legacy fixture only: no development-state backfill/reset.
    await f.policies.state.updateOne({_id:'GLOBAL'},{$unset:{activationRevision:''}});
    assert.equal((await f.execute(f.activate(1,1,0))).changed,false);assert.ok(!Object.hasOwn(await f.policies.getState(),'activationRevision'));
    await f.execute(f.version(1));await f.execute(f.activate(2,1,0));assert.equal((await f.policies.getState()).activationRevision,1);
}));
test('A -> B -> A rejects stale activation intent across legacy/admin writers', async () => owned(async f => {
    await f.execute(f.version());await f.execute(f.version(1));await f.execute(f.activate());
    const stale=f.activate(2,1,1);await f.policies.activateVersion({version:2,actorId:f.principal._id});await f.policies.activateVersion({version:1,actorId:f.principal._id});
    await assert.rejects(f.execute(stale),code('ACTIVE_POLICY_CONFLICT'));assert.equal((await f.policies.getState()).activationRevision,3);
}));
test('Same-key contention recovers one immutable result and one unique receipt', async () => owned(async f => {
    const cmd=command('CREATE_NODE',{input:{name:'Once',nodeKind:'GROUP'}}),finish=overlapRequests(f);
    try { await Promise.allSettled([f.execute(cmd),f.execute(cmd)]); } finally { finish(); }
    const first=await f.execute(cmd),replay=await f.execute(cmd);assert.equal(replay.replayed,true);assert.deepEqual(replay.result,first.result);
    assert.equal(await f.requests.requests.countDocuments({actorId:f.principal._id,requestId:cmd.requestId}),1);
    assert.equal(await f.allocations.allocations.countDocuments({name:'Once'}),1);
    await assert.rejects(f.execute({...cmd,input:{name:'Different',nodeKind:'GROUP'}}),code('ADMIN_REQUEST_CONFLICT'));
}));
test('Request ledger unique index rejects duplicate actor/request identity', async () => owned(async f => {
    const cmd=command('CREATE_NODE',{input:{name:'Once',nodeKind:'GROUP'}});await f.execute(cmd);
    const receipt=await f.requests.find(f.principal._id,cmd.requestId);delete receipt._id;
    await assert.rejects(f.requests.requests.insertOne(receipt),error=>error.code===11000);
    await f.requests.assertReady();assert.equal(await f.requests.requests.countDocuments({requestId:cmd.requestId}),1);
}));
for(const failure of ['mutation','audit','receipt'])test(`Real transaction rollback on injected ${failure} failure`,async()=>owned(async f=>{
    const before=await counts(f);let restore;
    if(failure==='receipt'){const original=f.requests.complete;f.requests.complete=async()=>{throw new Error('Injected receipt failure');};restore=()=>{f.requests.complete=original;};}
    else{const collection=failure==='audit'?f.allocations.audits:f.allocations.allocations,original=collection.insertOne;
        collection.insertOne=async()=>{throw new Error('Injected failure');};restore=()=>{collection.insertOne=original;};}
    try{await assert.rejects(f.execute(command('CREATE_NODE',{input:{name:'Rollback child',nodeKind:'LEAF',parentId:f.root}})));}finally{restore();}
    assert.deepEqual(await counts(f),before);assert.equal((await f.allocations.findById(f.root)).hierarchyVersion,1);
}));
test('Transient callback injection retries original intent while real aborted writes disappear',async()=>owned(async f=>{
    const original=f.allocations.audits.insertOne;let attempts=0;
    f.allocations.audits.insertOne=async function(...args){if(++attempts===1)throw new MongoServerError({code:112,errorLabels:['TransientTransactionError'],errmsg:'Injected transient conflict'});return original.apply(this,args);};
    const cmd=command('CREATE_NODE',{input:{name:'Retried once',nodeKind:'GROUP'}});
    try{await f.execute(cmd);}finally{f.allocations.audits.insertOne=original;}
    assert.equal(attempts,2);assert.equal(await f.allocations.allocations.countDocuments({name:'Retried once'}),1);assert.equal(await f.requests.requests.countDocuments({requestId:cmd.requestId}),1);
}));
for(const committed of [true,false])test(`Commit acknowledgement wrapper injection, durable receipt ${committed}`,async()=>owned(async f=>{
    const start=client.startSession.bind(client);
    client.startSession=(...args)=>{const session=start(...args),commit=session.commitTransaction.bind(session);
        session.commitTransaction=async()=>{if(committed)await commit();else if(session.inTransaction())await session.abortTransaction();
            throw new MongoServerError({code:91,errorLabels:['UnknownTransactionCommitResult'],errmsg:'Injected acknowledgement loss'});};return session;};
    const cmd=command('CREATE_NODE',{input:{name:'Acknowledgement test',nodeKind:'GROUP'}});
    try{if(committed)assert.equal((await f.execute(cmd)).replayed,true);else await assert.rejects(f.execute(cmd),code('ADMIN_OUTCOME_UNKNOWN'));}
    finally{client.startSession=start;}
    assert.equal(await f.allocations.allocations.countDocuments({name:'Acknowledgement test'}),committed?1:0);
    const recovered=await f.execute(cmd);assert.equal(recovered.requestId,cmd.requestId);assert.equal(await f.allocations.allocations.countDocuments({name:'Acknowledgement test'}),1);
}));
test('Real held fence triggers finite transport timeout without a new request identity', {timeout:30000},async()=>owned(async f=>{
    const blocker=client.startSession();blocker.startTransaction();
    await f.allocations.hierarchyControl.updateOne({_id:'GLOBAL'},{$inc:{fenceVersion:1}},{session:blocker});
    const cmd=command('CREATE_NODE',{input:{name:'Blocked intent',nodeKind:'GROUP'}}),started=performance.now();
    try{await assert.rejects(f.execute(cmd),code('ADMIN_OUTCOME_UNKNOWN'));assert.ok(performance.now()-started<25000);}
    finally{await blocker.abortTransaction();await blocker.endSession();}
    const result=await f.execute(cmd);assert.equal(result.requestId,cmd.requestId);assert.equal(await f.allocations.allocations.countDocuments({name:'Blocked intent'}),1);
}));
test('Controlled-clock deadline with real transaction writes never reports rollback as proven',async()=>owned(async f=>{
    let time=0;f.service.clock={now:()=>time};const original=f.allocations.create;
    f.allocations.create=async function(args){const result=await original.call(this,args);time=16000;return result;};
    const cmd=command('CREATE_NODE',{input:{name:'Deadline intent',nodeKind:'GROUP'}});
    try{await assert.rejects(f.execute(cmd),code('ADMIN_OUTCOME_UNKNOWN'));}finally{f.allocations.create=original;f.service.clock=undefined;}
    assert.equal(await f.allocations.allocations.countDocuments({name:'Deadline intent'}),0);
    assert.equal((await f.execute(cmd)).requestId,cmd.requestId);
}));
test('Persistent policy counter corruption is identified from actual duplicate-index metadata',async()=>owned(async f=>{
    await f.execute(f.version());await f.policies.state.updateOne({_id:'GLOBAL'},{$set:{lastVersion:0}});
    await assert.rejects(f.execute(f.version()),code('ADMIN_DATA_INVALID'));assert.equal(await f.policies.versions.countDocuments({}),1);
}));
test('Immutable snapshots, Cash In stale guard and Cash Out eligibility stay compatible without posting',async()=>owned(async f=>{
    await f.execute(f.version());await f.execute(f.activate());const snapshot=await f.policies.findByVersion(1);
    const session=client.startSession();session.startTransaction();
    try{assert.equal((await CashInPostingService.prototype.readLockedActivePolicy.call({policies:f.policies},session)).version,1);await session.abortTransaction();}finally{await session.endSession();}
    await f.execute(command('UPDATE_NODE_METADATA',{allocationId:f.leaf,expectedNodeVersion:1,changes:{name:'Renamed leaf'}}));
    assert.deepEqual(await f.policies.findByVersion(1),snapshot);assert.equal((await f.policies.getActiveVersion()).version,1);
    // Keep the stale-policy safety assertion on a real structural mutation.
    await f.execute(command('CREATE_NODE',{input:{name:'Structural child',nodeKind:'LEAF',parentId:f.root}}));
    await assert.rejects(f.policies.getActiveVersion(),/stale/);
    const node=await f.allocations.findById(f.leaf),movement={allocationId:f.leaf,transactionId:new ObjectId(),transactionType:'CASH_OUT',entryNo:1,direction:'OUT',amount:1};
    assert.equal(applyAllocationBalanceMovement({node,movement,currentBalance:{allocationId:f.leaf,balance:10,sequence:1}}).balanceAfter,9);
    const names=(await f.db.listCollections({}, {nameOnly:true}).toArray()).map(row=>row.name);assert.ok(!names.some(name=>/balance|ledger|financial_transaction/.test(name)));
}));
