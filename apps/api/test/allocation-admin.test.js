import { MongoClient } from 'mongodb';
import { AdminDeadline, ADMIN_BUDGETS, assertAdminTransport } from '../src/modules/allocations/allocation-admin-deadline.js';
import { applyAllocationBalanceMovement } from '../src/modules/allocations/allocation-balance-domain.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { adminFixture, command, clone, ROOT, LEAF } from '../test-support/allocation-admin-fixture.js';
import { normalizeAdminCommand, canonicalAdminHash } from '../src/modules/allocations/allocation-admin-domain.js';
import { CashInPostingService } from '../src/modules/transactions/cash-in-posting-service.js';
const hasCode=code=>error=>error.code===code;
const create=()=>command('CREATE_NODE',{input:{name:'New GROUP',nodeKind:'GROUP'}});
const update=(extras={})=>command('UPDATE_NODE_METADATA',{allocationId:LEAF,changes:{description:'Edited'},expectedNodeVersion:1,...extras});
const version=f=>command('CREATE_POLICY_VERSION',{input:f.shares,expectedLastVersion:0});
const activate=(version=1,extras={},serial=2)=>command('ACTIVATE_POLICY',{version,expectedActiveVersion:null,expectedActivationRevision:0,...extras},serial);
async function seeded(){const f=adminFixture();await f.run(version(f));return f;}

test('Create node records actor, preconditions, result and audit reference in one simulated transaction',async()=>{
    const f=adminFixture(),result=await f.run(create());
    assert.equal(result.historical,true);assert.equal(result.replayed,false);assert.equal(result.result.version,1);assert.equal(result.result.hierarchyRevision,3);
    assert.equal(f.state.allocation_audits.length,1);assert.equal(f.state.allocation_admin_requests.length,1);
    const record=f.state.allocation_admin_requests[0];assert.equal(record.state,'SUCCEEDED');assert.ok(record.actorId.equals(f.principal._id));
    assert.equal(record.command.expectedHierarchyRevision,2);assert.equal(record.commandHash,canonicalAdminHash(normalizeAdminCommand(create())));
    assert.equal(result.auditReferences[0].id,f.state.allocation_audits[0]._id.toHexString());
});
test('Child creation preserves parent hierarchyVersion without changing parent metadata version',async()=>{
    const f=adminFixture();await f.run(command('CREATE_NODE',{input:{name:'Another leaf',nodeKind:'LEAF',parentId:ROOT}}));
    assert.equal(f.state.allocations[0].hierarchyVersion,1);assert.equal(f.state.allocations[0].version,1);assert.equal(f.state.allocations.at(-1).parentId.toHexString(),ROOT.toHexString());
});
test('Description-only update changes node version/audit but not hierarchy revision',async()=>{
    const f=adminFixture();const result=await f.run(update());assert.equal(result.result.version,2);assert.equal(result.result.hierarchyRevision,2);
    assert.equal(f.state.allocations[1].description,'Edited');assert.equal(f.state.allocation_audits.length,1);
});
test('Normalized no-op rename rejects and rolls back every persisted effect',async()=>{
    const f=adminFixture(),before=clone(f.state);await assert.rejects(f.run(update({changes:{name:' Leaf '}})),hasCode('VALIDATION_ERROR'));assert.deepEqual(f.state,before);
});
test('Policy version creation uses original counter and transaction-bound hierarchy snapshot',async()=>{
    const f=adminFixture();const result=await f.run(version(f));assert.equal(result.result.version,1);assert.equal(f.state.allocation_policy_state[0].lastVersion,1);
    assert.equal(f.state.allocation_policy_state[0].activeVersion,null);assert.equal(f.state.allocation_hierarchy_control[0].revision,2);
    assert.ok(f.calls.filter(([name,op])=>name==='allocations'&&op==='read').every(call=>call[2]));assert.equal(f.state.allocation_policy_audits.length,1);
});
test('Initial activation bootstraps missing counter to 1 only on actual pointer change',async()=>{
    const f=await seeded();assert.ok(!Object.hasOwn(f.state.allocation_policy_state[0],'activationRevision'));
    const result=await f.run(activate());assert.equal(result.changed,true);assert.equal(result.result.activationRevision,1);assert.equal(f.state.allocation_policy_state[0].activeVersion,1);
});
test('Legacy activation writer shares monotonic counter and no-op does not increment or duplicate audit',async()=>{
    const f=await seeded();await f.policies.activateVersion({version:1,actorId:f.principal._id});
    assert.equal(f.state.allocation_policy_state[0].activationRevision,1);const count=f.state.allocation_policy_audits.length;
    const result=await f.run(activate(1,{expectedActiveVersion:1,expectedActivationRevision:1}));
    assert.equal(result.changed,false);assert.deepEqual(result.auditReferences,[]);assert.equal(f.state.allocation_policy_audits.length,count);assert.equal(f.state.allocation_policy_state[0].activationRevision,1);
});
test('Legacy missing-counter active no-op does not backfill or create an activation audit',async()=>{
    const f=await seeded();await f.policies.activateVersion({version:1,actorId:f.principal._id});delete f.state.allocation_policy_state[0].activationRevision;
    const count=f.state.allocation_policy_audits.length;
    const result=await f.run(activate(1,{expectedActiveVersion:1}));assert.equal(result.result.activationRevision,0);assert.equal(result.changed,false);
    assert.ok(!Object.hasOwn(f.state.allocation_policy_state[0],'activationRevision'));assert.equal(f.state.allocation_policy_audits.length,count);
});
for(const operation of ['CREATE_NODE','UPDATE_NODE_METADATA','CREATE_POLICY_VERSION','ACTIVATE_POLICY'])test(`Missing hierarchy precondition rejected: ${operation}`,async()=>{
    const f=adminFixture(),cmd=operation==='CREATE_NODE'?create():operation==='UPDATE_NODE_METADATA'?update():operation==='CREATE_POLICY_VERSION'?version(f):activate();delete cmd.expectedHierarchyRevision;
    await assert.rejects(f.run(cmd),hasCode('VALIDATION_ERROR'));assert.equal(f.calls.length,0);
});
for(const value of [undefined,null,-1,1.5,Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER+1,'2'])test(`Invalid expected revision ${value}`,async()=>{
    const f=adminFixture();await assert.rejects(f.run({...create(),expectedHierarchyRevision:value}),hasCode('VALIDATION_ERROR'));assert.equal(f.state.allocations.length,2);
});
for(const defect of ['missing active','missing activation','missing node','missing last','forged actor','extra input','bad UUID','bad ObjectId','duplicate shares','bad bps','bad operation'])test(`Strict command rejects ${defect}`,async()=>{
    const f=adminFixture();let cmd=activate();
    if(defect==='missing active')delete cmd.expectedActiveVersion;
    if(defect==='missing activation')delete cmd.expectedActivationRevision;
    if(defect==='missing node'){cmd=update();delete cmd.expectedNodeVersion;}
    if(defect==='missing last'){cmd=version(f);delete cmd.expectedLastVersion;}
    if(defect==='forged actor')cmd.actorId=new ObjectId();
    if(defect==='extra input'){cmd=create();cmd.input.balance=1;}
    if(defect==='bad UUID')cmd.requestId='bad';
    if(defect==='bad ObjectId'){cmd=update();cmd.allocationId=ROOT.toHexString();}
    if(defect==='duplicate shares'){cmd=version(f);cmd.input.shares.push({...cmd.input.shares[0]});}
    if(defect==='bad bps'){cmd=version(f);cmd.input.shares[0].basisPoints=1.5;}
    if(defect==='bad operation')cmd.operation='POST_CASH_IN';
    await assert.rejects(f.run(cmd),hasCode('VALIDATION_ERROR'));assert.equal(f.state.allocation_admin_requests.length,0);
});
for(const role of ['FINANCE','VIEWER',undefined])test(`ADMIN boundary rejects ${role}`,async()=>{
    const f=adminFixture();f.principal.role=role;await assert.rejects(f.run(create()),hasCode('FORBIDDEN'));assert.equal(f.calls.length,0);
});
test('Inactive ADMIN is denied even for a committed replay',async()=>{const f=adminFixture();await f.run(create());f.principal.status='INACTIVE';await assert.rejects(f.run(create()),hasCode('FORBIDDEN'));});
for(const kind of ['hierarchy','node','counter','pointer','activation'])test(`Stale ${kind} conflicts roll back every write`,async()=>{
    const f=kind==='pointer'||kind==='activation'?await seeded():adminFixture();let cmd;
    if(kind==='hierarchy')cmd={...create(),expectedHierarchyRevision:1};
    if(kind==='node')cmd=update({expectedNodeVersion:2});
    if(kind==='counter')cmd={...version(f),expectedLastVersion:1};
    if(kind==='pointer')cmd=activate(1,{expectedActiveVersion:1});
    if(kind==='activation')cmd=activate(1,{expectedActivationRevision:1});
    const before=JSON.stringify(f.state);const code={hierarchy:'HIERARCHY_REVISION_CONFLICT',node:'NODE_VERSION_CONFLICT',counter:'POLICY_VERSION_CONFLICT',pointer:'ACTIVE_POLICY_CONFLICT',activation:'ACTIVE_POLICY_CONFLICT'}[kind];
    await assert.rejects(f.run(cmd),hasCode(code));assert.equal(JSON.stringify(f.state),before);
});
test('Activation ABA is detected across legacy and admin writers',async()=>{
    const f=await seeded();await f.policies.activateVersion({version:1,actorId:f.principal._id});
    await f.run(command('CREATE_POLICY_VERSION',{input:{...f.shares,name:'Policy 2'},expectedLastVersion:1},3));
    await f.policies.activateVersion({version:2,actorId:f.principal._id});await f.policies.activateVersion({version:1,actorId:f.principal._id});
    assert.equal(f.state.allocation_policy_state[0].activationRevision,3);
    await assert.rejects(f.run(activate(2,{expectedActiveVersion:1,expectedActivationRevision:1},4)),hasCode('ACTIVE_POLICY_CONFLICT'));
});
test('Canonical replay precedes stale preconditions and preserves original historical result',async()=>{
    const f=adminFixture(),cmd=create(),first=await f.run(cmd);
    const replay=await f.run({...cmd,input:{name:' New GROUP ',nodeKind:'GROUP'}});
    assert.equal(replay.replayed,true);assert.equal(replay.historical,true);assert.deepEqual({...replay,replayed:false},first);
    assert.equal(f.state.allocations.length,3);assert.equal(f.state.allocation_audits.length,1);
});
test('Same request ID with changed command or preconditions conflicts',async()=>{
    const f=adminFixture();await f.run(create());
    await assert.rejects(f.run({...create(),expectedHierarchyRevision:3}),hasCode('ADMIN_REQUEST_CONFLICT'));
    await assert.rejects(f.run({...create(),input:{name:'Other',nodeKind:'GROUP'}}),hasCode('ADMIN_REQUEST_CONFLICT'));
});
for(const collection of ['allocation_audits','allocation_policy_audits','allocation_admin_requests'])test(`Injected ${collection} failure rolls back mutation and counters`,async()=>{
    const f=adminFixture();let seen=0;f.faults.write=name=>name===collection&&(collection!=='allocation_admin_requests'||++seen===2);
    const before=JSON.stringify(f.state);await assert.rejects(f.run(collection==='allocation_policy_audits'?version(f):create()),/Injected write failure/);assert.equal(JSON.stringify(f.state),before);
});
for(const outcome of ['committed','absent'])test(`Unknown commit ${outcome} reconciles by original key/hash`,async()=>{
    const f=adminFixture();f.faults.unknown=outcome;
    if(outcome==='committed'){const result=await f.run(create());assert.equal(result.replayed,true);assert.equal(f.state.allocations.length,3);}
    else{await assert.rejects(f.run(create()),hasCode('ADMIN_OUTCOME_UNKNOWN'));assert.equal(f.state.allocations.length,2);}
});
test('Unavailable reconciliation remains unknown despite a committed mutation',async()=>{
    const f=adminFixture();f.faults.unknown='committed';f.faults.lookup=true;
    await assert.rejects(f.run(create()),hasCode('ADMIN_OUTCOME_UNKNOWN'));assert.equal(f.state.allocations.length,3);
    f.faults.lookup=false;const replay=await f.run(create());assert.equal(replay.replayed,true);assert.equal(f.state.allocations.length,3);
});
test('Callback retry retains expected values and does not duplicate committed effects',async()=>{
    const f=adminFixture();f.faults.retry=true;await f.run(create());assert.equal(f.state.allocations.length,3);assert.equal(f.state.allocation_audits.length,1);assert.equal(f.state.allocation_admin_requests.length,1);
    assert.equal(f.calls.filter(c=>c[0]==='startSession').length,1);assert.equal(f.calls.filter(c=>c[0]==='endSession').length,1);
});
for(const sameKey of [true,false])test(`Serialized in-memory concurrent create intents (same key ${sameKey})`,async()=>{
    const f=adminFixture(),a=create(),b={...create(),requestId:sameKey?a.requestId:command('CREATE_NODE',{},2).requestId};
    const results=await Promise.allSettled([f.run(a),f.run(b)]);assert.equal(f.state.allocations.length,3);assert.equal(f.state.allocation_audits.length,1);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,sameKey?2:1);
    if(!sameKey)assert.equal(results.find(r=>r.status==='rejected').reason.code,'HIERARCHY_REVISION_CONFLICT');
});
test('No nested transactions and no finance/balance/ledger writes',async()=>{
    const f=adminFixture();const before=clone({physical:f.state.physical_balances,allocation:f.state.allocation_balances,pl:f.state.physical_ledgers,al:f.state.allocation_ledgers});
    await f.run(update());await f.run(command('CREATE_POLICY_VERSION',{input:f.shares,expectedLastVersion:0},2));await f.run(activate(1,{},3));
    const session=f.client.startSession();await session.withTransaction(async()=>{
        const policy=await CashInPostingService.prototype.readLockedActivePolicy.call({policies:f.policies},session);assert.equal(policy.version,1);
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});await session.endSession();
    assert.deepEqual({physical:f.state.physical_balances,allocation:f.state.allocation_balances,pl:f.state.physical_ledgers,al:f.state.allocation_ledgers},before);
    assert.ok(f.calls.filter(c=>c[1]==='write').every(c=>c[2]&&!/balance|ledger/.test(c[0])));
});
test('Hierarchy rename preserves the active Cash In policy',async()=>{
    const f=await seeded();await f.run(activate());await f.run(command('UPDATE_NODE_METADATA',{allocationId:LEAF,changes:{name:'Renamed'},expectedNodeVersion:1},3));
    assert.equal((await f.policies.getActiveVersion()).version,1);assert.equal(f.state.allocation_hierarchy_control[0].revision,2);
});
test('Ledger missing unique index fails closed without mutations',async()=>{
    const f=adminFixture();f.faults.indexes=false;await assert.rejects(f.run(create()),hasCode('ADMIN_DATA_INVALID'));assert.equal(f.state.allocations.length,2);
});

for(const operation of ['update','version','activation'])test(`In-memory concurrent ${operation}: stale intent loses without overwrite`,async()=>{
    const f=operation==='activation'?await seeded():adminFixture();let a,b,code;
    if(operation==='update'){a=update();b={...update({changes:{description:'Other'}}),requestId:command('',{},2).requestId};code='NODE_VERSION_CONFLICT';}
    if(operation==='version'){a=version(f);b={...version(f),requestId:command('',{},2).requestId};code='POLICY_VERSION_CONFLICT';}
    if(operation==='activation'){a=activate();b=activate(1,{},3);code='ACTIVE_POLICY_CONFLICT';}
    const results=await Promise.allSettled([f.run(a),f.run(b)]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.code,code);
});
for(const action of ['version','activation','child'])test(`Audit failure rolls back ${action} and its related controls`,async()=>{
    const f=action==='activation'?await seeded():adminFixture();
    const before=JSON.stringify(f.state);f.faults.write=name=>name===(action==='child'?'allocation_audits':'allocation_policy_audits');
    const cmd=action==='version'?version(f):action==='activation'?activate():command('CREATE_NODE',{input:{name:'Child',nodeKind:'LEAF',parentId:ROOT}});
    await assert.rejects(f.run(cmd),/Injected/);assert.equal(JSON.stringify(f.state),before);
});
for(const corrupt of ['counter','activation counter','active pointer','missing state','missing hierarchy','missing snapshot'])test(`Corrupt ${corrupt} fails explicitly`,async()=>{
    const f=adminFixture();
    if(corrupt==='counter')f.state.allocation_policy_state[0].lastVersion=-1;
    if(corrupt==='activation counter')f.state.allocation_policy_state[0].activationRevision=null;
    if(corrupt==='active pointer')f.state.allocation_policy_state[0].activePolicyId=new ObjectId();
    if(corrupt==='missing state')f.state.allocation_policy_state=[];
    if(corrupt==='missing hierarchy')f.state.allocation_hierarchy_control=[];
    if(corrupt==='missing snapshot')Object.assign(f.state.allocation_policy_state[0],{lastVersion:1,activeVersion:1,activePolicyId:new ObjectId()});
    const before=JSON.stringify(f.state);await assert.rejects(f.run(create()),hasCode('ADMIN_DATA_INVALID'));assert.equal(JSON.stringify(f.state),before);
});
for(const corruption of ['result','hash','command'])test(`Corrupt replay ${corruption} is not reported as success`,async()=>{
    const f=adminFixture();await f.run(create());const record=f.state.allocation_admin_requests[0];
    if(corruption==='result')record.result.result.targetId='invalid';
    if(corruption==='hash')record.commandHash='bad';
    if(corruption==='command')record.command.input.name='Modified';
    await assert.rejects(f.run(create()),hasCode('ADMIN_DATA_INVALID'));
});
test('Historical activation replay cannot be mistaken for the current active pointer',async()=>{
    const f=await seeded(),first=await f.run(activate());
    await f.run(command('CREATE_POLICY_VERSION',{input:{...f.shares,name:'Second'},expectedLastVersion:1},3));
    await f.run(activate(2,{expectedActiveVersion:1,expectedActivationRevision:1},4));
    const replay=await f.run(activate());assert.deepEqual({...replay,replayed:false},first);assert.equal(replay.historical,true);
    assert.equal(f.state.allocation_policy_state[0].activeVersion,2);
});
test('Callback retry sees a concurrent hierarchy change and rejects original preconditions',async()=>{
    const f=adminFixture();f.faults.retry=true;
    // Simulate a committed external writer between callback attempts. The fixture
    // rolls back the first attempt before presenting this newer committed state.
    const original=f.allocations.create.bind(f.allocations);let calls=0;
    f.allocations.create=async args=>{calls++;const result=await original(args);if(calls===1)f.state.allocation_hierarchy_control[0].revision=3;return result;};
    await assert.rejects(f.run(create()),hasCode('HIERARCHY_REVISION_CONFLICT'));
    assert.equal(calls,2);assert.equal(f.state.allocations.length,2);assert.equal(f.state.allocation_admin_requests.length,0);
});
test('Canonical policy share order and trimmed names replay as the same command',async()=>{
    const f=adminFixture();const first=await f.run(version(f));const retry=version(f);retry.input={name:' Policy ',shares:[...retry.input.shares].reverse()};
    const result=await f.run(retry);assert.deepEqual({...result,replayed:false},first);
});
test('Command identity is detached from caller-owned mutable identifiers',()=>{
    const cmd=update(),normalized=normalizeAdminCommand(cmd),before=canonicalAdminHash(normalized);
    cmd.allocationId.id[0]^=1;
    try{assert.equal(canonicalAdminHash(normalized),before);}finally{cmd.allocationId.id[0]^=1;}
});
test('Extended direct repository call checks hierarchy and counter in its owned transaction',async()=>{
    const f=adminFixture();await assert.rejects(f.policies.createVersion({input:f.shares,actorId:f.principal._id,expectedHierarchyRevision:1,expectedLastVersion:0}),hasCode('HIERARCHY_REVISION_CONFLICT'));
    assert.equal(f.state.allocation_policy_versions.length,0);assert.equal(f.state.allocation_hierarchy_control[0].revision,2);
});
test('Caller-provided inactive session cannot bypass transaction requirements',async()=>{
    const f=adminFixture(),session=f.client.startSession();await assert.rejects(f.allocations.create({input:{name:'Group',nodeKind:'GROUP'},actorId:f.principal._id,session}),/active transaction/);
    await session.endSession();assert.equal(f.state.allocations.length,2);
});
test('Cleanup errors cannot turn a confirmed administration result into posting failure',async()=>{
    const f=adminFixture(),start=f.client.startSession.bind(f.client);f.client.startSession=()=>({...start(),endSession:async()=>{throw new Error('cleanup');}});
    const result=await f.run(create());assert.equal(result.historical,true);assert.equal(f.state.allocations.length,3);
});

test('Admin metadata changes preserve Cash Out ACTIVE LEAF debit eligibility and GROUP exclusion',async()=>{
    const f=adminFixture();await f.run(update());
    const movement={allocationId:LEAF,transactionId:new ObjectId(),transactionType:'CASH_OUT',entryNo:1,direction:'OUT',amount:25000};
    const currentBalance={allocationId:LEAF,balance:75000,sequence:2};
    const result=applyAllocationBalanceMovement({movement,currentBalance,node:f.state.allocations[1]});
    assert.equal(result.balanceBefore,75000);assert.equal(result.balanceAfter,50000);
    assert.equal(f.state.allocation_balances[0].balance,75000);
    assert.throws(()=>applyAllocationBalanceMovement({movement:{...movement,allocationId:ROOT},currentBalance:null,node:f.state.allocations[0]}),/Only LEAF/);
});
test('Request identity is scoped to actor; another ADMIN cannot replay someone else\'s mutation',async()=>{
    const f=adminFixture();await f.run(create());f.principal._id=new ObjectId();
    await assert.rejects(f.run(create()),hasCode('HIERARCHY_REVISION_CONFLICT'));assert.equal(f.state.allocation_admin_requests.length,1);
});
test('New admin workflows do not add public routes or startup wiring',async()=>{
    const {readFile}=await import('node:fs/promises');
    for(const path of ['../src/app.js','../src/server.js'])assert.ok(!(await readFile(new URL(path,import.meta.url),'utf8')).includes('allocation-admin'));
});

for(const indexes of [
    [{key:{actorId:1,requestId:1},unique:false}],
    [{key:{actorId:1,requestId:1},unique:true,partialFilterExpression:{state:'SUCCEEDED'}}],
    [{key:{actorId:1,requestId:1},unique:true,sparse:true}],
    [{key:{actorId:1,requestId:1},unique:true},{key:{createdAt:1},expireAfterSeconds:100}],
    [{key:{requestId:1},unique:true}]
])test(`Unsafe administrative ledger indexes rejected: ${JSON.stringify(indexes)}`,async()=>{
    const f=adminFixture();f.faults.indexes=indexes;await assert.rejects(f.run(create()),hasCode('ADMIN_DATA_INVALID'));
    assert.equal(f.state.allocation_admin_requests.length,0);assert.equal(f.calls.filter(c=>c[0]==='startSession').length,0);
});
for(const type of ['duplicate key','transient exhaustion','network timeout'])test(`${type} is not falsely classified as committed or a business conflict`,async()=>{
    const f=adminFixture();f.allocations.create=async()=>{
        if(type==='duplicate key')throw Object.assign(new Error('duplicate'),{code:11000});
        if(type==='network timeout')throw Object.assign(new Error('timeout'),{name:'MongoOperationTimeoutError'});
        throw Object.assign(new Error('conflict'),{code:112,hasErrorLabel:label=>label==='TransientTransactionError'});
    };
    await assert.rejects(f.run(create()),hasCode('ADMIN_OUTCOME_UNKNOWN'));assert.equal(f.state.allocations.length,2);assert.equal(f.state.allocation_admin_requests.length,0);
    assert.equal(f.calls.filter(c=>c[0]==='endSession').length,1);
});
test('Administration uses explicit transactions and supported majority/snapshot/commit options',async()=>{
    const f=adminFixture();await f.run(create());const opts=f.calls.find(c=>c[0]==='transactionOptions')[1];
    assert.equal(opts.timeoutMS,undefined);assert.ok(opts.maxCommitTimeMS>0&&opts.maxCommitTimeMS<=4000);assert.equal(opts.readConcern.level,'snapshot');assert.equal(opts.writeConcern.w,'majority');
});

test('Corrupt hierarchy is a data error rather than a stale revision conflict',async()=>{
    const f=adminFixture();f.state.allocations[1].parentId=new ObjectId();const before=JSON.stringify(f.state);
    await assert.rejects(f.run(version(f)),hasCode('ADMIN_DATA_INVALID'));assert.equal(JSON.stringify(f.state),before);
});

function controlledClock() {
    let time = 0, next = 0; const timers = new Map();
    const clock = { now: () => time, schedule(fn, delay) { const key=++next;timers.set(key,{at:time+delay,fn});return key; },cancel(key){timers.delete(key);} };
    return { clock, advance(ms) { time+=ms;for(const [key,timer]of [...timers])if(timer.at<=time){timers.delete(key);timer.fn();} },pending:()=>timers.size };
}
test('Deadline expires during callback: no commit, no post-deadline mutation or partial ledger',async()=>{
    const timer=controlledClock(),f=adminFixture({clock:timer.clock});
    f.faults.onIO=(name,write)=>{if(name==='allocations'&&write)timer.advance(8001);};
    await assert.rejects(f.run(create()),hasCode('ADMIN_OUTCOME_UNKNOWN'));
    assert.equal(f.calls.filter(c=>c[0]==='commit').length,0);assert.equal(f.state.allocations.length,2);assert.equal(f.state.allocation_admin_requests.length,0);assert.equal(timer.pending(),0);
});
test('Transaction retries consume original budget rather than resetting it',async()=>{
    const timer=controlledClock(),f=adminFixture({clock:timer.clock});let callbacks=0;
    f.allocations.create=async()=>{callbacks++;timer.advance(3000);throw Object.assign(new Error('retry'),{hasErrorLabel:label=>label==='TransientTransactionError'});};
    await assert.rejects(f.run(create()),hasCode('ADMIN_OUTCOME_UNKNOWN'));assert.equal(callbacks,3);
    assert.equal(f.calls.filter(c=>c[0]==='commit').length,0);assert.equal(f.state.allocation_admin_requests.length,0);
});
test('Attempt count also bounds fast transient failures',async()=>{
    const f=adminFixture();let callbacks=0;f.allocations.create=async()=>{callbacks++;throw Object.assign(new Error('retry'),{hasErrorLabel:label=>label==='TransientTransactionError'});};
    await assert.rejects(f.run(create()),hasCode('ADMIN_OUTCOME_UNKNOWN'));assert.equal(callbacks,ADMIN_BUDGETS.attempts);
});
test('Commit deadline never implies rollback and blocks extra commit attempts',async()=>{
    const timer=controlledClock(),f=adminFixture({clock:timer.clock});f.faults.unknown='absent';f.faults.onCommit=()=>timer.advance(4001);
    await assert.rejects(f.run(create()),hasCode('ADMIN_OUTCOME_UNKNOWN'));assert.equal(f.calls.filter(c=>c[0]==='commit').length,1);
    assert.equal(f.state.allocation_admin_requests.length,0);
});
test('Confirmed commit acknowledgement arriving after overall deadline remains confirmed',async()=>{
    const timer=controlledClock(),f=adminFixture({clock:timer.clock});f.faults.onCommit=()=>timer.advance(16000);
    const result=await f.run(create());assert.equal(result.replayed,false);assert.equal(result.changed,true);assert.equal(f.state.allocations.length,3);assert.equal(timer.pending(),0);
});
test('Reconciliation budget exhaustion remains unknown until original identity is retried',async()=>{
    const timer=controlledClock(),f=adminFixture({clock:timer.clock});f.faults.unknown='committed';let expired=false;
    f.faults.onIO=(name,write,options)=>{if(!expired&&name==='allocation_admin_requests'&&!write&&!options.session&&f.state.allocation_admin_requests.length){expired=true;timer.advance(3001);}};
    const cmd=create();await assert.rejects(f.run(cmd),hasCode('ADMIN_OUTCOME_UNKNOWN'));assert.equal(f.state.allocations.length,3);
    f.faults.onIO=null;const replay=await f.run(cmd);assert.equal(replay.replayed,true);assert.equal(replay.requestId,cmd.requestId);assert.equal(f.state.allocations.length,3);
});
test('Overall deadline prevents reconciliation from starting after late ambiguous acknowledgement',async()=>{
    const timer=controlledClock(),f=adminFixture({clock:timer.clock});f.faults.unknown='committed';f.faults.onCommit=()=>timer.advance(16000);
    const cmd=create();await assert.rejects(f.run(cmd),hasCode('ADMIN_OUTCOME_UNKNOWN'));
    assert.equal(f.calls.filter(c=>c[0]==='commit').length,1);assert.equal(f.state.allocation_admin_requests[0].requestId,cmd.requestId);
    const lookups=f.calls.filter(c=>c[0]==='allocation_admin_requests'&&c[1]==='read'&&!c[2]);assert.equal(lookups.length,1);
});
test('Signals abort deferred collection I/O without pretending that this proves rollback',async()=>{
    const timer=controlledClock(),f=adminFixture({clock:timer.clock});let started;
    const ready=new Promise(resolve=>{started=resolve;});
    const collection=f.service.requests.requests;
    collection.findOne=async(_filter,options)=>new Promise((_resolve,reject)=>{
        options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});started();
    });
    const pending=f.run(create());await ready;timer.advance(8001);await assert.rejects(pending,hasCode('ADMIN_OUTCOME_UNKNOWN'));
    assert.equal(f.calls.filter(c=>c[0]==='startSession').length,0);assert.equal(timer.pending(),0);
});
test('Phase changes/retries cannot renew the overall deadline',()=>{
    const timer=controlledClock(),budget=new AdminDeadline(timer.clock);timer.advance(7000);budget.enter('commit');timer.advance(3000);
    budget.enter('transaction');assert.throws(()=>budget.check(),hasCode('ADMIN_OUTCOME_UNKNOWN'));
    budget.enter('reconciliation');timer.advance(3001);assert.throws(()=>budget.check(),hasCode('ADMIN_OUTCOME_UNKNOWN'));budget.close();assert.equal(timer.pending(),0);
});
for(const key of ['socketTimeoutMS','serverSelectionTimeoutMS','waitQueueTimeoutMS','connectTimeoutMS','maxAdaptiveRetries','retryReads','retryWrites'])test(`Unsupported/unbounded admin transport fails closed: ${key}`,async()=>{
    const f=adminFixture();f.client.options[key]=key==='maxAdaptiveRetries'?1:key.startsWith('retry')?true:0;
    await assert.rejects(f.run(create()),hasCode('ADMIN_DATA_INVALID'));assert.equal(f.calls.length,0);
});
test('Installed driver accepts actual AbortSignal cursor and commit maxTimeMS without any database connection',async()=>{
    const options={socketTimeoutMS:1000,serverSelectionTimeoutMS:1000,waitQueueTimeoutMS:1000,connectTimeoutMS:1000,maxAdaptiveRetries:0,retryReads:false,retryWrites:false};
    const client=new MongoClient('mongodb://127.0.0.1:1',options);client.connect=async()=>assert.fail('No database access permitted');
    assertAdminTransport(client);const controller=new AbortController();
    const cursor=client.db('not_accessed').collection('not_accessed').find({}, {signal:controller.signal,maxTimeMS:123});
    assert.equal(cursor.signal,controller.signal);assert.equal(cursor.findOptions.maxTimeMS,123);
    const session=client.startSession();session.startTransaction({readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:456});
    assert.equal(session.transaction.options.maxTimeMS,456);assert.equal(session.inTransaction(),true);
    // No operation was sent, so abort/end only change local session state.
    await session.abortTransaction();await session.endSession();await cursor.close();await client.close();
});
for(const different of [false,true])test(`Confirmed request-index collision reconciles correctly (different hash ${different})`,async()=>{
    const f=adminFixture(),cmd=create(),first=await f.run(cmd);
    const find=f.service.requests.find.bind(f.service.requests);let hidden=0;
    f.service.requests.find=async(...args)=>++hidden<=2?null:find(...args);
    const retry=different?{...cmd,input:{name:'Other GROUP',nodeKind:'GROUP'}}:cmd;
    if(different)await assert.rejects(f.run(retry),hasCode('ADMIN_REQUEST_CONFLICT'));
    else{const result=await f.run(retry);assert.deepEqual({...result,replayed:false},first);}
    assert.equal(f.state.allocations.length,3);assert.equal(f.state.allocation_admin_requests.length,1);
});
test('Persistently corrupted counter=0 plus immutable version=1 is ADMIN_DATA_INVALID',async()=>{
    const f=await seeded();f.state.allocation_policy_state[0].lastVersion=0;const before=JSON.stringify(f.state);
    await assert.rejects(f.run(command('CREATE_POLICY_VERSION',{input:f.shares,expectedLastVersion:0},2)),hasCode('ADMIN_DATA_INVALID'));
    assert.equal(JSON.stringify(f.state),before);assert.equal(f.calls.filter(c=>c[0]==='startSession').length,3);
});
test('A valid newer counter/snapshot observed after collision is not called persistent corruption',async()=>{
    const f=adminFixture();f.policies.versions.insertOne=async record=>{
        f.state.allocation_policy_state[0].lastVersion=1;f.state.allocation_policy_versions=[clone(record)];
        throw Object.assign(new Error('version collision'),{code:11000,keyPattern:{version:1},keyValue:{version:1}});
    };
    await assert.rejects(f.run(version(f)),hasCode('ADMIN_OUTCOME_UNKNOWN'));assert.equal(f.state.allocation_policy_versions.length,1);
});
test('Other index collisions do not return an unrelated committed request replay',async()=>{
    const f=adminFixture(),cmd=create();await f.run(cmd);const find=f.service.requests.find.bind(f.service.requests);let count=0;
    f.service.requests.find=async(...args)=>{count++;return count<=2?null:find(...args);};
    const raw=Object.assign(new Error('internal unique constraint'),{code:11000,keyPattern:{other:1},keyValue:{other:'private'}});
    f.service.requests.requests.insertOne=async()=>{throw raw;};
    await assert.rejects(f.run(cmd),error=>error.code==='ADMIN_OUTCOME_UNKNOWN'&&error.cause===raw);assert.equal(count,2);
});
test('Unavailable policy-corruption proof is unresolved, never a false data-invalid or success',async()=>{
    const f=await seeded();f.state.allocation_policy_state[0].lastVersion=0;let reads=0;const find=f.policies.state.findOne.bind(f.policies.state);
    f.policies.state.findOne=async(...args)=>{if(++reads>1)throw new Error('proof unavailable');return find(...args);};
    await assert.rejects(f.run(command('CREATE_POLICY_VERSION',{input:f.shares,expectedLastVersion:0},2)),hasCode('ADMIN_OUTCOME_UNKNOWN'));
});
test('Commit ambiguity label dominates duplicate classification',async()=>{
    const f=adminFixture(),start=f.client.startSession.bind(f.client);
    f.client.startSession=()=>{const session=start();session.commitTransaction=async()=>{throw Object.assign(new Error('unknown commit'),{code:11000,hasErrorLabel:label=>label==='UnknownTransactionCommitResult'});};return session;};
    await assert.rejects(f.run(create()),hasCode('ADMIN_OUTCOME_UNKNOWN'));assert.equal(f.state.allocation_admin_requests.length,0);
});
for(const rejected of [false,true])test(`Cleanup diagnostic preserves ${rejected?'rejection':'success'} and contains no sensitive errors`,async()=>{
    const diagnostics=[],f=adminFixture({diagnostic:event=>diagnostics.push(event)}),start=f.client.startSession.bind(f.client);
    f.client.startSession=()=>{const session=start();session.endSession=async()=>{throw new Error('mongodb://user:SECRET@host cookies=SECRET token=SECRET');};return session;};
    if(rejected)await assert.rejects(f.run({...create(),expectedHierarchyRevision:1}),hasCode('HIERARCHY_REVISION_CONFLICT'));
    else assert.equal((await f.run(create())).changed,true);
    assert.equal(diagnostics.length,1);assert.equal(diagnostics[0].event,'ADMIN_SESSION_CLEANUP_FAILED');assert.deepEqual(Object.keys(diagnostics[0]).sort(),['event','phase']);
    assert.ok(!JSON.stringify(diagnostics).includes('SECRET'));
});
test('Throwing or rejected diagnostic hooks cannot replace confirmed outcome',async()=>{
    for(const diagnostic of [()=>{throw new Error('logger');},async()=>{throw new Error('logger');}]){
        const f=adminFixture({diagnostic}),start=f.client.startSession.bind(f.client);
        f.client.startSession=()=>{const session=start();session.endSession=async()=>{throw new Error('cleanup');};return session;};
        assert.equal((await f.run(create())).changed,true);
    }
});

for (const [label,id,changes] of [['LEAF rename',LEAF,{name:'Renamed'}],['GROUP rename',ROOT,{name:'Renamed'}],['description',LEAF,{description:'Updated'}],['combined',LEAF,{name:'Renamed',description:'Updated'}],['unchanged name with changed description',LEAF,{name:'Leaf',description:'Updated'}]]) test(`Metadata ${label} retains active policy, fence and immutable snapshot`,async()=>{
    const f=await seeded();await f.run(activate());const snapshot=clone(f.state.allocation_policy_versions),pointer=clone(f.state.allocation_policy_state),fence=f.state.allocation_hierarchy_control[0].fenceVersion;
    const cmd=command('UPDATE_NODE_METADATA',{allocationId:id,changes,expectedNodeVersion:1},3),result=await f.run(cmd);
    assert.equal(result.result.version,2);assert.equal(result.result.hierarchyRevision,2);assert.equal(result.result.activationRevision,1);
    assert.equal(f.state.allocation_hierarchy_control[0].fenceVersion,fence+1);assert.deepEqual(f.state.allocation_policy_state,pointer);assert.deepEqual(f.state.allocation_policy_versions,snapshot);
    assert.equal(f.state.allocation_audits.length,1);assert.equal(f.state.allocation_audits[0].action,'ALLOCATION_METADATA_UPDATED');
    const session=f.client.startSession();try{await session.withTransaction(async()=>assert.equal((await CashInPostingService.prototype.readLockedActivePolicy.call({policies:f.policies},session)).version,1),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}
    const before=clone(f.state);assert.equal((await f.run(cmd)).replayed,true);assert.deepEqual(f.state,before);
    await assert.rejects(f.run({...cmd,changes:{description:'Different intent'}}),hasCode('ADMIN_REQUEST_CONFLICT'));
});
for (const changes of [{description:'  '},{name:' Leaf ',description:' ' }]) test(`No-op metadata ${JSON.stringify(changes)} has no committed fence, audit or claim`,async()=>{
    const f=adminFixture(),before=clone(f.state);await assert.rejects(f.run(update({changes})),hasCode('VALIDATION_ERROR'));assert.deepEqual(f.state,before);
});
for (const [extras,code] of [[{expectedNodeVersion:2},'NODE_VERSION_CONFLICT'],[{expectedHierarchyRevision:1},'HIERARCHY_REVISION_CONFLICT']]) test(`Stale no-op preserves ${code}`,async()=>{
    const f=adminFixture(),before=clone(f.state);await assert.rejects(f.run(update({changes:{name:'Leaf'},...extras})),hasCode(code));assert.deepEqual(f.state,before);
});
test('Metadata audit failure rolls back node, fence and idempotency claim',async()=>{
    const f=adminFixture(),before=clone(f.state);f.faults.write=n=>n==='allocation_audits';await assert.rejects(f.run(update({changes:{name:'Renamed'}})),/Injected/);assert.deepEqual(f.state,before);
});
test('Structurally compatible historical version activates after rename without rewriting snapshots',async()=>{
    const f=await seeded();await f.run(activate());await f.run(command('CREATE_POLICY_VERSION',{input:f.shares,expectedLastVersion:1},3));
    const snapshots=clone(f.state.allocation_policy_versions);await f.run(command('UPDATE_NODE_METADATA',{allocationId:LEAF,changes:{name:'New name'},expectedNodeVersion:1},4));
    const result=await f.run(activate(2,{expectedActiveVersion:1,expectedActivationRevision:1},5));assert.equal(result.changed,true);assert.equal(result.result.activationRevision,2);assert.deepEqual(f.state.allocation_policy_versions,snapshots);
});
test('Structural create still invalidates policy and rejects Cash In gate',async()=>{
    const f=await seeded();await f.run(activate());await f.run(command('CREATE_NODE',{input:{name:'New leaf',nodeKind:'LEAF',parentId:ROOT}},3));
    assert.equal(f.state.allocation_hierarchy_control[0].revision,3);await assert.rejects(f.policies.getActiveVersion(),/stale/);
    const session=f.client.startSession();try{await assert.rejects(session.withTransaction(()=>CashInPostingService.prototype.readLockedActivePolicy.call({policies:f.policies},session),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}}),/active, current/);}finally{await session.endSession();}
});
test('Concurrent metadata, activation and Cash In gate preserve fence and active snapshot',async()=>{
    const f=await seeded();await f.run(activate());await f.run(command('CREATE_POLICY_VERSION',{input:f.shares,expectedLastVersion:1},3));const snapshots=clone(f.state.allocation_policy_versions);
    const read=async()=>{const session=f.client.startSession();try{return await session.withTransaction(()=>CashInPostingService.prototype.readLockedActivePolicy.call({policies:f.policies},session),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}};
    const results=await Promise.allSettled([f.run(command('UPDATE_NODE_METADATA',{allocationId:LEAF,changes:{name:'Concurrent'},expectedNodeVersion:1},4)),f.run(activate(2,{expectedActiveVersion:1,expectedActivationRevision:1},5)),read()]);
    assert.ok(results.every(r=>r.status==='fulfilled'),JSON.stringify(results));assert.equal(f.state.allocation_hierarchy_control[0].revision,2);assert.equal(f.state.allocation_policy_state[0].activeHierarchyRevision,2);assert.equal(f.state.allocations[1].version,2);assert.deepEqual(f.state.allocation_policy_versions,snapshots);
});
