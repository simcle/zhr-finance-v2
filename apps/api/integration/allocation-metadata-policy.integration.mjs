// Explicit synthetic integration only; default npm tests never discover this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {MongoClient,ObjectId,BSON} from 'mongodb';
import {verifyDeployment,CLIENT_OPTIONS} from '../integration-support/allocation-admin-isolation.mjs';
import {AllocationAdminService} from '../src/modules/allocations/allocation-admin-service.js';
import {AllocationSettingsReadRepository} from '../src/modules/allocations/allocation-settings-read-repository.js';
import {distributeAllocationAmount} from '../src/modules/allocations/allocation-policy-domain.js';
import {CashInPostingService} from '../src/modules/transactions/cash-in-posting-service.js';
import {createApp} from '../src/app.js';

const privateRoot=path.resolve(import.meta.dirname,'../../../infra/m033b/.local');
const databaseName=process.env.ZHR_BUG001_TEST_DATABASE;
if(process.env.NODE_ENV!=='test'||process.env.ZHR_BUG001_WRITE_APPROVAL!==databaseName||!/^zhr_bug001_test_[a-f0-9]{32}$/.test(databaseName??'')||
    ['MONGODB_URI','MONGODB_DATABASE','NODE_OPTIONS'].some(key=>process.env[key]))throw Error('Explicit isolated BUG001 test approval required; application DB overrides forbidden');

test('BUG001 positively verified isolated MongoDB integration',async t=>{
 let client,app;
 try{
    // Existing independently pinned TEST deployment. No endpoint/URI override.
    const configName='existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json';
    for(const file of [configName,'test-password']){
        const s=await fs.lstat(path.join(privateRoot,file));assert.ok(s.isFile()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o777)===0o600,'Private test configuration required');
    }
    const config=JSON.parse(await fs.readFile(path.join(privateRoot,configName),'utf8'));
    assert.equal(config.environment,'test');assert.equal(config.username,'zhr_m033b_test_runner');assert.equal(config.deployment.replicaSet,'zhr_m033b_test_rs');assert.deepEqual(config.deployment.hosts,['127.0.0.1:27019']);
    const password=(await fs.readFile(path.join(privateRoot,'test-password'),'utf8')).trim();
    client=new MongoClient(`mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`,{...CLIENT_OPTIONS,directConnection:true,monitorCommands:true});
    await client.connect();await verifyDeployment(client,config);
    const auth=await client.db('admin').command({connectionStatus:1});assert.deepEqual(auth.authInfo.authenticatedUsers,[{user:config.username,db:'admin'}]);
    const inventory=await client.db('admin').admin().listDatabases({nameOnly:true});assert.ok(!inventory.databases.some(d=>d.name===databaseName),'Never adopt an existing database');
    await fs.mkdir(path.join(privateRoot,databaseName),{mode:0o700});
    const db=client.db(databaseName),commands=[];
    client.on('commandStarted',e=>commands.push({db:e.databaseName,name:e.commandName,readConcern:e.command.readConcern}));
    const scoped={options:client.options,startSession:()=>client.startSession(),db:name=>{assert.equal(name,databaseName);return db;}};
    const cashIn=new CashInPostingService({client:scoped,databaseName}),admin=new AllocationAdminService({client:scoped,databaseName});
    const settings=new AllocationSettingsReadRepository({client:scoped,databaseName});
    await cashIn.ensureIndexes();await admin.requests.ensureIndexes();admin.ready=()=>admin.requests.assertReady();
    const actor=new ObjectId(),principal={_id:actor,role:'ADMIN',status:'ACTIVE'},accountId=new ObjectId();
    await db.collection('physical_accounts').insertOne({_id:accountId,code:'BUG001-SYNTHETIC',name:'Synthetic cash',type:'CASH',status:'ACTIVE',createdAt:new Date(),updatedAt:new Date()});
    const root=await admin.allocations.create({input:{name:'Root',nodeKind:'GROUP'},actorId:actor});
    const leaves=[];for(const name of ['Leaf A','Leaf B','Leaf C'])leaves.push(await admin.allocations.create({input:{name,nodeKind:'LEAF',parentId:root._id},actorId:actor}));
    const control=()=>db.collection('allocation_hierarchy_control').findOne({_id:'GLOBAL'}),state=()=>admin.policies.getState();
    const revision=(await control()).revision;
    const input={name:'Synthetic policy',shares:[{allocationId:root._id,basisPoints:10000},...leaves.map((n,i)=>({allocationId:n._id,basisPoints:i===2?3334:3333}))]};
    const execute=command=>admin.execute({principal,command:{requestId:randomUUID(),expectedHierarchyRevision:revision,...command}});
    await execute({operation:'CREATE_POLICY_VERSION',input,expectedLastVersion:0});
    await execute({operation:'ACTIVATE_POLICY',version:1,expectedActiveVersion:null,expectedActivationRevision:0});
    const snapshots=()=>db.collection('allocation_policy_versions').find().sort({version:1}).toArray();
    const original=await snapshots(),expected=distributeAllocationAmount({policy:original[0],amount:101});
    const node=id=>admin.allocations.findById(id);
    const metadata=async(id,changes,extra={})=>execute({operation:'UPDATE_NODE_METADATA',allocationId:id,changes,expectedNodeVersion:(await node(id)).version,...extra});
    const collections=['allocations','allocation_audits','allocation_hierarchy_control','allocation_policy_versions','allocation_policy_state','allocation_policy_audits','allocation_admin_requests','financial_transactions','physical_account_balances','physical_account_ledgers','allocation_balances','allocation_ledgers'];
    const fingerprint=async()=>BSON.EJSON.stringify(await Promise.all(collections.map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));
    const finance=async()=>BSON.EJSON.stringify(await Promise.all(collections.filter(n=>/financial_transactions|balances|ledgers/.test(n)).map(n=>db.collection(n).find().sort({_id:1}).toArray())));
    const postInput=()=>({accountId,amount:101,origin:'MANUAL',transactionAt:new Date('2026-11-06T03:00:00Z'),description:'Synthetic BUG001',idempotencyKey:randomUUID()});
    const post=input=>cashIn.postCashIn({input,actorId:actor});
    const ledgerAmounts=async transactionId=>(await db.collection('allocation_ledgers').find({transactionId:new ObjectId(transactionId)}).sort({allocationId:1}).toArray()).map(r=>({allocationId:r.allocationId,amount:r.amount}));
    let failed=false;async function check(label,run){await t.test(label,async()=>{try{await run();}catch(e){failed=true;throw e;}});if(failed)throw Error('Integration stopped; synthetic fixtures retained');}
    await check('Baseline Cash In before metadata establishes exact rounding oracle',async()=>{
        assert.deepEqual(expected,leaves.map((n,i)=>({allocationId:n._id,amount:i===1?33:34})));
        const r=await post(postInput());assert.deepEqual(await ledgerAmounts(r._id),expected);
    });
    for(const [label,id,changes] of [['LEAF rename',leaves[0]._id,{name:'Renamed A'}],['GROUP rename',root._id,{name:'Renamed root'}],['description',leaves[1]._id,{description:'Updated'}],['combined',leaves[2]._id,{name:'Renamed C',description:'Updated'}],['same name plus changed description',leaves[0]._id,{name:'Renamed A',description:'Updated'}]])await check(label,async()=>{
        const before=await node(id),fence=await control(),pointer=await state(),audits=await db.collection('allocation_audits').countDocuments(),money=await finance();
        const r=await metadata(id,changes);assert.equal(r.result.version,before.version+1);assert.equal(r.result.hierarchyRevision,revision);assert.equal((await control()).fenceVersion,fence.fenceVersion+1);assert.deepEqual(await state(),pointer);assert.deepEqual(await snapshots(),original);assert.equal(await finance(),money);assert.equal(await db.collection('allocation_audits').countDocuments(),audits+1);
    });
    await check('Active CURRENT read preserves all historical names and performs no writes',async()=>{const before=await fingerprint(),r=await settings.active();assert.equal(r.policyState.state,'CURRENT');assert.deepEqual(r.policy.entries.map(e=>e.name),original[0].entries.map(e=>e.name));assert.equal(await fingerprint(),before);});
    const origin='https://bug001.example.invalid';
    app=createApp({allocationSettings:settings,allocationPolicyAdministration:settings,allocationPolicyMutations:admin,auth:{users:{findById:async()=>principal},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'a'.repeat(64),cookieName:'bug001_fixture',allowedOrigin:origin}}});await app.ready();
    const token=app.jwt.sign({sub:actor.toHexString(),jti:'a'.repeat(64)}),headers={cookie:`bug001_fixture=${token}`,origin};
    for(const changes of [{name:' Renamed A '},{description:' Updated '},{name:' Renamed A ',description:' Updated '}])await check('HTTP normalized no-op '+JSON.stringify(changes),async()=>{
        const before=await fingerprint(),r=await app.inject({method:'PATCH',url:`/api/v1/allocations/nodes/${leaves[0]._id}/metadata`,headers,payload:{requestId:randomUUID(),expectedHierarchyRevision:revision,expectedNodeVersion:(await node(leaves[0]._id)).version,changes}});assert.equal(r.statusCode,400);assert.equal(r.json().error.code,'VALIDATION_ERROR');assert.equal(await fingerprint(),before);
    });
    for(const [extra,code] of [[{expectedNodeVersion:1},'NODE_VERSION_CONFLICT'],[{expectedHierarchyRevision:revision-1},'HIERARCHY_REVISION_CONFLICT']])await check('Stale no-op '+code,async()=>{const before=await fingerprint();await assert.rejects(metadata(leaves[0]._id,{name:'Renamed A'},extra),e=>e.code===code);assert.equal(await fingerprint(),before);});
    await check('Cash In after rename preserves exact distribution and idempotent replay',async()=>{
        const input=postInput(),r=await post(input);assert.deepEqual(await ledgerAmounts(r._id),expected);const before=await finance();await post(input);assert.equal(await finance(),before);assert.deepEqual(await snapshots(),original);
    });
    await check('Metadata replay remains historical after later edits and conflicting intent fails',async()=>{
        const id=leaves[0]._id,version=(await node(id)).version,cmd={operation:'UPDATE_NODE_METADATA',requestId:randomUUID(),allocationId:id,changes:{description:'Replay'},expectedNodeVersion:version};
        const first=await execute(cmd);await metadata(id,{description:'Later'});const before=await fingerprint(),replay=await execute(cmd);assert.deepEqual({...replay,replayed:false},first);assert.equal(await fingerprint(),before);await assert.rejects(execute({...cmd,changes:{description:'Other intent'}}),e=>e.code==='ADMIN_REQUEST_CONFLICT');
    });
    await check('Successful pre-fix historical metadata receipt still replays unchanged',async()=>{
        const record=await db.collection('allocation_admin_requests').findOne({operation:'UPDATE_NODE_METADATA'});const historic={...record.result,result:{...record.result.result,hierarchyRevision:revision+1}};
        await db.collection('allocation_admin_requests').updateOne({_id:record._id},{$set:{result:historic}});const before=await fingerprint();const replay=await admin.execute({principal,command:record.command});assert.deepEqual({...replay,replayed:false},historic);assert.equal(await fingerprint(),before);
    });
    await check('Compatible historical snapshot activates after another rename',async()=>{
        await execute({operation:'CREATE_POLICY_VERSION',input,expectedLastVersion:1});await metadata(root._id,{name:'Another root name'});await execute({operation:'ACTIVATE_POLICY',version:2,expectedActiveVersion:1,expectedActivationRevision:1});assert.equal((await settings.active()).policyState.state,'CURRENT');assert.deepEqual((await snapshots())[0],original[0]);
    });
    await check('Audit failure rolls back metadata, fence and request claim',async()=>{
        const before=await fingerprint(),originalAudits=admin.allocations.audits;admin.allocations.audits=new Proxy(originalAudits,{get(target,key){if(key==='insertOne')return async()=>{throw Error('Synthetic audit failure');};const value=target[key];return typeof value==='function'?value.bind(target):value;}});
        try{await assert.rejects(metadata(root._id,{name:'Must rollback'}),/Synthetic audit failure/);}finally{admin.allocations.audits=originalAudits;}assert.equal(await fingerprint(),before);
    });
    await check('Concurrent same-node metadata CAS admits only one writer',async()=>{
        const id=leaves[1]._id,v=(await node(id)).version;const results=await Promise.allSettled([metadata(id,{description:'Writer A'},{expectedNodeVersion:v}),metadata(id,{description:'Writer B'},{expectedNodeVersion:v})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.code,'NODE_VERSION_CONFLICT');assert.equal((await node(id)).version,v+1);
    });
    await check('Concurrent rename, policy activation and actual synthetic Cash In remain atomic',async()=>{
        await execute({operation:'CREATE_POLICY_VERSION',input,expectedLastVersion:2});const saved=await snapshots(),command=postInput();
        const rename={operation:'UPDATE_NODE_METADATA',requestId:randomUUID(),allocationId:root._id,changes:{description:'Concurrent'},expectedNodeVersion:(await node(root._id)).version};
        const activate={operation:'ACTIVATE_POLICY',requestId:randomUUID(),version:3,expectedActiveVersion:2,expectedActivationRevision:2};
        const results=await Promise.allSettled([execute(rename),execute(activate),post(command)]);
        // Existing bounded admin retries may exhaust under contention. Explicitly
        // reconcile/retry the SAME intent after all contenders settle, never a new key.
        for(const [i,intent] of [rename,activate].entries())if(results[i].status==='rejected'){
            assert.equal(results[i].reason.code,'ADMIN_OUTCOME_UNKNOWN');await execute(intent);
        }
        assert.equal(results[2].status,'fulfilled');assert.deepEqual(await ledgerAmounts(results[2].value._id),expected);assert.equal((await control()).revision,revision);assert.equal((await state()).activeHierarchyRevision,revision);assert.deepEqual(await snapshots(),saved);
        assert.equal(await db.collection('financial_transactions').countDocuments(),3);
        assert.equal((await db.collection('physical_account_balances').findOne({accountId})).balance,303);
        const guards=await db.collection('allocation_balances').find().sort({allocationId:1}).toArray();assert.deepEqual(guards.map(g=>g.balance),[102,99,102]);
        assert.equal((await node(root._id)).version,rename.expectedNodeVersion+1);assert.equal(await db.collection('allocation_admin_requests').countDocuments({requestId:rename.requestId}),1);assert.equal(await db.collection('allocation_admin_requests').countDocuments({requestId:activate.requestId}),1);
    });
    for(const [label,initialPatch] of [['shares',{$set:{'entries.1.basisPoints':1}}],['name',{$set:{'entries.1.name':''}}],['parent',{$set:{'entries.1.parentId':new ObjectId()}}],['kind',{$set:{'entries.1.nodeKind':'OTHER'}}],['coverage',{$pop:{entries:1}}],['duplicate',null],['cycle',null]])await check('Malformed '+label+' remains fail closed',async()=>{
        let patch=initialPatch;const current=(await snapshots()).at(-1);
        if(label==='duplicate')patch={$push:{entries:current.entries[1]}};
        if(label==='cycle')patch={$set:{'entries.0.parentId':current.entries[1].allocationId}};
        await db.collection('allocation_policy_versions').updateOne({_id:current._id},patch);
        try{await assert.rejects(settings.active());await assert.rejects(execute({operation:'ACTIVATE_POLICY',version:current.version,expectedActiveVersion:current.version,expectedActivationRevision:3}),e=>e.code==='POLICY_HIERARCHY_CONFLICT');}finally{await db.collection('allocation_policy_versions').replaceOne({_id:current._id},current);}
    });
    await check('Changed current eligibility fails compatibility without revision manipulation',async()=>{
        const before=await node(leaves[0]._id);await db.collection('allocations').updateOne({_id:before._id},{$set:{status:'INACTIVE'}});
        try{await assert.rejects(settings.active());await assert.rejects(execute({operation:'ACTIVATE_POLICY',version:3,expectedActiveVersion:3,expectedActivationRevision:3}),e=>e.code==='POLICY_HIERARCHY_CONFLICT');}finally{await db.collection('allocations').replaceOne({_id:before._id},before);}
    });
    await check('Structural creation still invalidates policy and Cash In without financial writes',async()=>{
        await execute({operation:'CREATE_NODE',input:{name:'New structural child',nodeKind:'LEAF',parentId:root._id}});assert.equal((await control()).revision,revision+1);assert.equal((await settings.active()).policyState.state,'STALE');const before=await fingerprint();await assert.rejects(post(postInput()),/active, current/);assert.equal(await fingerprint(),before);
    });
    await check('Same active version never silently repairs an already stale policy',async()=>{const before=await fingerprint();await assert.rejects(execute({operation:'ACTIVATE_POLICY',version:3,expectedHierarchyRevision:revision+1,expectedActiveVersion:3,expectedActivationRevision:3}),e=>e.code==='POLICY_HIERARCHY_CONFLICT');assert.equal(await fingerprint(),before);});
    await check('Real transactions use snapshot concern and all observed commands remain isolated',async()=>{
        assert.ok(commands.some(c=>c.readConcern?.level==='snapshot'));assert.ok(commands.every(c=>c.db===databaseName||c.db==='admin'&&['commitTransaction','abortTransaction','endSessions'].includes(c.name)));
    });
    console.log('Verified synthetic BUG001 database retained:',databaseName);
 }finally{await app?.close();await client?.close();}
});
