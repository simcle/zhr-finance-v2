import test from 'node:test';
import assert from 'node:assert/strict';
import {ObjectId,UUID} from 'mongodb';
import {readFileSync} from 'node:fs';
import {APPROVAL,writeScopeDigest,validateExistingConfiguration,verifyExistingPrivileges,createExistingTestClient,createExistingDeploymentHarness,verifyExistingInventory} from '../integration-support/allocation-admin-existing-harness.mjs';
import {deploymentFingerprint,CLIENT_OPTIONS,COLLECTIONS} from '../integration-support/allocation-admin-isolation.mjs';
import {names,runnerRole} from '../../../infra/m033b-per-run/contracts.mjs';
const RUN='123e4567-e89b-42d3-a456-426614174000';
function fixture(){
    const deployment={replicaSet:'zhr_m033b_test_rs',hosts:['127.0.0.1:27019'],processId:'507f1f77bcf86cd799439011'};deployment.fingerprint=deploymentFingerprint(deployment);
    const c={kind:'zhr-m033b-existing-v1',environment:'test',runId:RUN,username:'zhr_m033b_test_runner',deployment,databases:names(RUN).databases,reservationRoot:'/private/mock-m033b',exclusiveWriter:'REVIEWED_SINGLE_RUNNER'};
    const env={NODE_ENV:'test',ZHR_M033B_EXECUTION_APPROVAL:APPROVAL,ZHR_M033B_DATABASE_APPROVAL:writeScopeDigest(c),ZHR_M033B_TEST_CONFIG:'/private/mock-config.json',ZHR_M033B_TEST_URI:'mongodb://zhr_m033b_test_runner:unit-only@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin'};
    const stores=new Map(),writes=[],calls=[],directories=new Map([[c.reservationRoot,1]]),fault={};
    let grants=structuredClone(runnerRole(RUN).privileges);
    function write(kind,name,n){assert.ok(c.databases.includes(name),'Retained database cannot receive writes');writes.push([kind,name,n]);}
    function db(name){
        if(name==='admin')return{async command(cmd){calls.push(Object.keys(cmd)[0]);if(cmd.hello)return{isWritablePrimary:true,setName:deployment.replicaSet,hosts:deployment.hosts,me:deployment.hosts[0],topologyVersion:{processId:new ObjectId(fault.processId??deployment.processId)},logicalSessionTimeoutMinutes:30,maxWireVersion:25};
            if(cmd.connectionStatus)return{authInfo:{authenticatedUsers:[{user:c.username,db:'admin'}],authenticatedUserPrivileges:grants}};throw Error('UNEXPECTED_COMMAND');},admin(){return{async listDatabases(){calls.push('listDatabases');return{databases:['admin','local','config',...(fault.extraDatabase?[fault.extraDatabase]:[]),...[...stores].filter(([_n,m])=>m.size).map(([n])=>n)].map(name=>({name}))};}};}};
        assert.ok(c.databases.includes(name)||(fault.retainedReads&&names('8e9dc42d-cb20-4006-b6de-624e95495781').databases.includes(name)),'No database outside exact read/write scopes');if(!stores.has(name))stores.set(name,new Map());const store=stores.get(name);
        const col=n=>{const entry=()=>{if(!store.has(n))throw Error('MISSING_COLLECTION');return store.get(n);};return{
            async findOne(query){return structuredClone(entry().docs.find(d=>d._id===query._id)??null);},async countDocuments(){return entry().docs.length;},
            async insertOne(doc){write('insert',name,n);if(entry().docs.some(d=>d._id===doc._id))throw Error('DUPLICATE');entry().docs.push(structuredClone(doc));},
            async updateOne(query,update){write('update',name,n);if(!entry().docs.some(d=>d._id===query._id))entry().docs.push({_id:query._id,...update.$setOnInsert});return{matchedCount:1};},
            async createIndex(key,opts){write('index',name,n);if(fault.index)throw Error('UNIT_SECRET_CANARY');entry().indexes.push({key,...opts});},listIndexes(){return{async toArray(){return entry().indexes;}};}
        };};
        return{collection:col,listCollections(){return{async toArray(){return[...store].map(([name,e])=>({name,type:'collection',options:{},info:{uuid:e.uuid}}));}};},async createCollection(n){write('create',name,n);if(!store.has(n))store.set(n,{uuid:new UUID(),docs:[],indexes:[]});if(fault.create===n)throw Error('UNIT_SECRET_CANARY');return col(n);}};
    }
    const client={options:{...CLIENT_OPTIONS,directConnection:true,replicaSet:deployment.replicaSet,dbName:'admin',hosts:[{host:'127.0.0.1',port:27019}],credentials:{username:c.username,source:'admin'}},db,startSession(){throw Error('Unit test must not execute scenario transactions');}};
    const io={async lstat(p){if(!directories.has(p))throw Error('ENOENT');return{dev:1,ino:directories.get(p),uid:process.getuid(),mode:0o40700,isDirectory:()=>true,isSymbolicLink:()=>false};},async realpath(p){return p;},async mkdir(p){if(directories.has(p))throw Error('EEXIST');directories.set(p,directories.size+1);}};
    const f={c,env,client,io,stores,writes,calls,directories,fault,setGrants:p=>{grants=p;},harness:()=>createExistingDeploymentHarness({client,config:c,env,io})};return f;
}
test('Harness constructors perform zero I/O and all 22 names are exact',()=>{const f=fixture(),h=f.harness();assert.deepEqual(f.calls,[]);assert.deepEqual(f.writes,[]);assert.equal(f.directories.size,1);assert.equal(f.c.databases.length,22);assert.deepEqual(Object.keys(h),['prepare','open','provision','verify']);});
for(const field of ['NODE_ENV','ZHR_M033B_EXECUTION_APPROVAL','ZHR_M033B_DATABASE_APPROVAL','ZHR_M033B_TEST_CONFIG','ZHR_M033B_TEST_URI'])test(`Missing ${field} fails before I/O`,()=>{const f=fixture();delete f.env[field];assert.throws(()=>f.harness());assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);});
for(const field of ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'])test(`Inherited ${field} is forbidden`,()=>{const f=fixture();f.env[field]='inherited';assert.throws(()=>f.harness());});
for(const defect of ['port','database','extra-database','duplicate','replica','scope','exclusive','uri-option','username'])test(`Exact target and scope reject ${defect}`,()=>{
    const f=fixture();if(defect==='port')f.c.deployment.hosts=['127.0.0.1:27018'];if(defect==='database')f.c.databases[0]='zhr_finance_v2';if(defect==='extra-database')f.c.databases.push('extra');if(defect==='duplicate')f.c.databases[1]=f.c.databases[0];if(defect==='replica')f.c.deployment.replicaSet='development';if(defect==='scope')f.env.ZHR_M033B_DATABASE_APPROVAL='wrong';if(defect==='exclusive')f.c.exclusiveWriter='UNKNOWN';if(defect==='uri-option')f.env.ZHR_M033B_TEST_URI+='&directConnection=false';if(defect==='username')f.env.ZHR_M033B_TEST_URI=f.env.ZHR_M033B_TEST_URI.replace('zhr_m033b_test_runner','root');assert.throws(()=>f.harness());assert.equal(f.writes.length,0);
});
for(const defect of ['broad','drop','remove','missing','foreign','wildcard','admin'])test(`Runtime privilege guard rejects ${defect} before reservation or writes`,async()=>{
    const f=fixture(),p=structuredClone(runnerRole(RUN).privileges);
    if(defect==='broad')p.push({resource:{db:'',collection:''},actions:['insert','update']});if(defect==='drop')p[0].actions.push('dropDatabase');if(defect==='remove')p[0].actions.push('remove');if(defect==='missing')p[0].actions=[];if(defect==='foreign')p[0].resource.db='zhr_finance_v2';if(defect==='wildcard')p[0].resource={anyResource:true};if(defect==='admin')p.push({resource:{db:'admin',collection:''},actions:['createUser']});f.setGrants(p);await assert.rejects(f.harness().prepare());assert.equal(f.writes.length,0);assert.equal(f.directories.size,1);
});
test('Exact required restricted privileges pass read-only validation',async()=>{const f=fixture();assert.equal(await verifyExistingPrivileges(f.client,f.c),true);assert.equal(f.writes.length,0);});
test('Actual driver construction is direct-only to 27019, with no connection',async()=>{const f=fixture(),client=createExistingTestClient(f.c,f.env);assert.equal(client.options.directConnection,true);for(const[k,v]of Object.entries(CLIENT_OPTIONS))assert.equal(client.options[k],v);await client.close();});
test('Replica process mismatch blocks before writes',async()=>{const f=fixture();f.fault.processId='507f1f77bcf86cd799439012';await assert.rejects(f.harness().prepare());assert.equal(f.writes.length,0);});
test('Development database presence blocks deployment before writes',async()=>{const f=fixture();f.fault.extraDatabase='zhr_finance_v2';await assert.rejects(f.harness().prepare());assert.equal(f.writes.length,0);});
test('Fresh run provisions existing repository indexes for all 22 isolated scenarios, retains every record',async()=>{
    const f=fixture(),h=f.harness();await h.prepare();assert.equal(f.writes.length,0);
    for(let i=0;i<22;i++){const handle=await h.open();assert.equal(handle.databaseName,f.c.databases[i]);const repos=await h.provision(handle);assert.ok(repos.service&&repos.allocations&&repos.policies&&repos.requests);assert.equal((await h.verify(handle)).resourcesRetained,true);}
    const count=f.writes.length;await assert.rejects(h.open());assert.equal(f.writes.length,count);assert.equal(f.stores.size,22);assert.equal(f.directories.size,2);
    for(const store of f.stores.values())assert.deepEqual([...store.keys()].sort(),[...COLLECTIONS].sort());
});
for(const defect of ['marker','uuid','extra-collection','reservation','privilege-change'])test(`Ownership rejects ${defect}, preserves resources and prevents next scenario`,async()=>{
    const f=fixture(),h=f.harness();await h.prepare();const handle=await h.open();await h.provision(handle);const store=f.stores.get(handle.databaseName);
    if(defect==='marker')store.get('_m033b_ownership').docs[0].token='foreign';if(defect==='uuid')store.get('allocations').uuid=new UUID();if(defect==='extra-collection')store.set('financial_transactions',{uuid:new UUID(),docs:[],indexes:[]});if(defect==='reservation')f.directories.set(f.c.reservationRoot+'/'+RUN,987);if(defect==='privilege-change')f.setGrants([{resource:{anyResource:true},actions:['anyAction']}]);
    const count=f.writes.length;await assert.rejects(h.verify(handle));await assert.rejects(h.open());assert.equal(f.writes.length,count);assert.ok(f.stores.has(handle.databaseName));assert.equal(f.directories.size,2);
});
test('A retained run reservation refuses another harness without database writes',async()=>{const f=fixture();await f.harness().prepare();await assert.rejects(f.harness().prepare());assert.equal(f.writes.length,0);});
test('Existing empty collection is not adopted or overwritten',async()=>{const f=fixture();f.stores.set(f.c.databases[0],new Map([['allocations',{uuid:new UUID(),docs:[],indexes:[]}]]));await assert.rejects(f.harness().prepare());assert.equal(f.writes.length,0);});
test('Owned handles are private, single-use and reject clones or foreign harnesses',async()=>{const f=fixture(),h=f.harness();await h.prepare();const handle=await h.open();const count=f.writes.length;await assert.rejects(h.provision({...handle}));assert.equal(f.writes.length,count);await h.provision(handle);await assert.rejects(h.provision(handle));await h.verify(handle);await assert.rejects(h.verify(handle));});
test('Concurrent open claims at most one scenario',async()=>{const f=fixture(),h=f.harness();await h.prepare();const results=await Promise.allSettled([h.open(),h.open()]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.stores.size,1);});
test('Integration source preserves all 22 scenario bodies and has no destructive cleanup',()=>{
    const runner=readFileSync(new URL('../integration/allocation-admin-isolated.integration.mjs',import.meta.url),'utf8');assert.equal((runner.match(/^test\(/gm)||[]).length,14);assert.ok(runner.includes("['hierarchy','node','counter']"));assert.ok(runner.includes("['mutation','audit','receipt']"));assert.ok(runner.includes('[true,false]'));
    const source=readFileSync(new URL('../integration-support/allocation-admin-existing-harness.mjs',import.meta.url),'utf8');for(const forbidden of ['.dropDatabase(','.drop(','.deleteMany(','.remove(','.unlink(','.rmdir(','child_process','docker'])assert.ok(!source.includes(forbidden));
});
for(const defect of ['host','port','direct','replica','principal','transport'])test(`Injected wrong client ${defect} rejects before any I/O`,()=>{
    const f=fixture(),o=f.client.options;if(defect==='host')o.hosts[0].host='other';if(defect==='port')o.hosts[0].port=27018;if(defect==='direct')o.directConnection=false;if(defect==='replica')o.replicaSet='development';if(defect==='principal')o.credentials.username='root';if(defect==='transport')o.socketTimeoutMS=0;assert.throws(()=>f.harness());assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);
});
for(const phase of ['create','index'])test(`Partial ${phase} failure is sanitized, retained and never automatically retried`,async()=>{
    const f=fixture(),h=f.harness();await h.prepare();
    if(phase==='create'){f.fault.create='_m033b_ownership';await assert.rejects(h.open(),e=>e.message==='EXISTING_HARNESS_UNRESOLVED_RESOURCES_RETAINED'&&!e.cause);}
    else{const handle=await h.open();f.fault.index=true;await assert.rejects(h.provision(handle),e=>!e.message.includes('UNIT_SECRET_CANARY')&&!e.cause);}
    const count=f.writes.length;await assert.rejects(h.open());assert.equal(f.writes.length,count);assert.ok(f.stores.get(f.c.databases[0]).size>0);assert.equal(f.directories.size,2);
});

test('Explicit existing-account policy accepts global privileges only with all test scope gates',async()=>{
    const f=fixture();f.c.privilegePolicy='EXISTING_27019_GLOBAL_TEST_ACCOUNT';f.env.ZHR_M033B_DATABASE_APPROVAL=writeScopeDigest(f.c);
    f.setGrants([{resource:{anyResource:true},actions:['anyAction']}]);const h=f.harness();await h.prepare();assert.equal(f.writes.length,0);const handle=await h.open();await h.provision(handle);assert.equal((await h.verify(handle)).resourcesRetained,true);
});
test('Privilege policy is part of the exact scope confirmation digest',()=>{
    const f=fixture(),before=writeScopeDigest(f.c);f.c.privilegePolicy='EXISTING_27019_GLOBAL_TEST_ACCOUNT';assert.notEqual(writeScopeDigest(f.c),before);assert.throws(()=>f.harness());assert.equal(f.calls.length,0);
});
for(const defect of ['username','port','replica','environment','unknown-policy','missing-approval'])test(`Existing global account exception rejects ${defect} before I/O`,()=>{
    const f=fixture();f.c.privilegePolicy='EXISTING_27019_GLOBAL_TEST_ACCOUNT';
    if(defect==='username')f.c.username='zhr_m033b_test_another';if(defect==='port')f.c.deployment.hosts=['127.0.0.1:27018'];if(defect==='replica')f.c.deployment.replicaSet='development';if(defect==='environment')f.env.NODE_ENV='development';if(defect==='unknown-policy')f.c.privilegePolicy='ALLOW_ALL';
    f.env.ZHR_M033B_DATABASE_APPROVAL=writeScopeDigest(f.c);if(defect==='missing-approval')delete f.env.ZHR_M033B_EXECUTION_APPROVAL;
    assert.throws(()=>f.harness());assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);
});
test('Existing-account exception still checks actual authenticated principal',async()=>{
    const f=fixture();f.c.privilegePolicy='EXISTING_27019_GLOBAL_TEST_ACCOUNT';f.env.ZHR_M033B_DATABASE_APPROVAL=writeScopeDigest(f.c);
    const db=f.client.db;f.client.db=name=>{const result=db(name);if(name==='admin'){const command=result.command;result.command=async cmd=>cmd.connectionStatus?{authInfo:{authenticatedUsers:[{user:'root',db:'admin'}]}}:command(cmd);}return result;};
    await assert.rejects(f.harness().prepare());assert.equal(f.writes.length,0);
});
for(const defect of ['process','unrelated-data','existing-scenario'])test(`Existing-account policy preserves ${defect} stop condition`,async()=>{
    const f=fixture();f.c.privilegePolicy='EXISTING_27019_GLOBAL_TEST_ACCOUNT';f.env.ZHR_M033B_DATABASE_APPROVAL=writeScopeDigest(f.c);f.setGrants([{resource:{anyResource:true},actions:['anyAction']}]);
    if(defect==='process')f.fault.processId='507f1f77bcf86cd799439012';if(defect==='unrelated-data')f.fault.extraDatabase='zhr_finance_v2';if(defect==='existing-scenario')f.stores.set(f.c.databases[0],new Map([['allocations',{uuid:new UUID(),docs:[],indexes:[]}]]));
    await assert.rejects(f.harness().prepare());assert.equal(f.writes.length,0);
});

const OLD_RUN='8e9dc42d-cb20-4006-b6de-624e95495781',FRESH_RUN='c8bae372-0a3f-42bc-b24d-3a814d99f7a1';
const OLD_SCOPE='5c0e34a25ffbe249af887304027aaedf10db42d1744fa79f57c7423157c5e17e',FRESH_SCOPE='c8cf3c677c720b51eea7fe0364eff09114155a77c540aa1585fce7ce5b0de4b2';
function retainedFixture(){
    const f=fixture();f.c.runId=FRESH_RUN;f.c.databases=names(FRESH_RUN).databases;
    f.c.deployment.processId='6af806feafcea6456b10687a';f.c.deployment.fingerprint=deploymentFingerprint(f.c.deployment);
    // Approved path is a scope-digest input only; io is entirely in memory.
    f.c.reservationRoot='/Users/nendisofiandy/project/ZHR/erp/zhr-finance-v2/infra/m033b/.local';f.directories.clear();f.directories.set(f.c.reservationRoot,1);
    f.c.privilegePolicy='EXISTING_27019_GLOBAL_TEST_ACCOUNT';f.env.ZHR_M033B_DATABASE_APPROVAL=writeScopeDigest(f.c);assert.equal(f.env.ZHR_M033B_DATABASE_APPROVAL,FRESH_SCOPE);
    f.setGrants([{resource:{anyResource:true},actions:['anyAction']}]);f.fault.retainedReads=true;
    for(const databaseName of names(OLD_RUN).databases){
        const store=new Map(COLLECTIONS.map(n=>[n,{uuid:new UUID(),docs:[],indexes:[]}]));
        store.get('_m033b_ownership').docs.push({_id:'RUN',runId:OLD_RUN,databaseName,scenario:'s'+databaseName.slice(-2),scope:OLD_SCOPE,token:'a'.repeat(64)});f.stores.set(databaseName,store);
    }
    return f;
}
const oldState=f=>JSON.stringify(names(OLD_RUN).databases.map(n=>[n,[...(f.stores.get(n)??[])]]));
test('Exact complete retained inventory permits fresh run and never writes to retained databases',async()=>{
    const f=retainedFixture(),before=oldState(f),result=await verifyExistingInventory(f.client,f.c);
    assert.equal(result.retainedClassification,'RETAINED_READ_ONLY');assert.equal(result.retainedDatabases,22);assert.equal(f.writes.length,0);
    const h=f.harness();await h.prepare();assert.equal(f.writes.length,0);
    const handle=await h.open();assert.equal(handle.databaseName,names(FRESH_RUN).databases[0]);await h.provision(handle);await h.verify(handle);
    assert.ok(f.writes.every(([_op,db])=>names(FRESH_RUN).databases.includes(db)));assert.equal(oldState(f),before);
});
for(const defect of ['unrelated','arbitrary-history','partial','all-missing','wrong-run-marker','wrong-database-marker','wrong-scenario-marker','wrong-scope-marker','invalid-token','extra-marker','missing-marker','missing-collection','extra-collection','duplicate-inventory','ambiguous-uuid'])test(`Retained guard rejects ${defect} without provisioning or reservation`,async()=>{
    const f=retainedFixture(),first=names(OLD_RUN).databases[0],store=f.stores.get(first),marker=store.get('_m033b_ownership').docs[0];
    if(defect==='unrelated')f.fault.extraDatabase='zhr_finance_v2';if(defect==='arbitrary-history')f.fault.extraDatabase='zhr_m033b_test_123e4567e89b42d3a456426614174000_s01';
    if(defect==='partial')f.stores.delete(first);if(defect==='all-missing')f.stores.clear();if(defect==='wrong-run-marker')marker.runId=FRESH_RUN;if(defect==='wrong-database-marker')marker.databaseName=f.c.databases[0];if(defect==='wrong-scenario-marker')marker.scenario='s22';if(defect==='wrong-scope-marker')marker.scope='b'.repeat(64);if(defect==='invalid-token')marker.token='SECRET_CANARY';if(defect==='extra-marker')store.get('_m033b_ownership').docs.push({_id:'FOREIGN'});if(defect==='missing-marker')store.get('_m033b_ownership').docs=[];if(defect==='missing-collection')store.delete('allocations');if(defect==='extra-collection')store.set('foreign',{uuid:new UUID(),docs:[],indexes:[]});if(defect==='duplicate-inventory')f.fault.extraDatabase=first;
    if(defect==='ambiguous-uuid')store.get('allocations').uuid=store.get('_m033b_ownership').uuid;
    const directories=f.directories.size;await assert.rejects(f.harness().prepare(),e=>e.message==='EXISTING_HARNESS_UNRESOLVED_RESOURCES_RETAINED'&&!e.cause);assert.equal(f.writes.length,0);assert.equal(f.directories.size,directories);
});
test('Fresh database reuse still rejects with a valid complete retained inventory',async()=>{
    const f=retainedFixture();f.stores.set(f.c.databases[0],new Map([['allocations',{uuid:new UUID(),docs:[],indexes:[]}]]));await assert.rejects(f.harness().prepare());assert.equal(f.writes.length,0);assert.equal(f.directories.size,1);
});
test('Old database cannot enter the write allowlist or be used as an owned handle',async()=>{
    const f=retainedFixture(),before=oldState(f),h=f.harness();await h.prepare();await assert.rejects(h.provision({databaseName:names(OLD_RUN).databases[0],scenario:'s01'}));assert.equal(f.writes.length,0);
    const invalid=structuredClone(f.c);invalid.databases[0]=names(OLD_RUN).databases[0];assert.throws(()=>validateExistingConfiguration(invalid,{...f.env,ZHR_M033B_DATABASE_APPROVAL:writeScopeDigest(invalid)}));assert.equal(oldState(f),before);
});
for(const defect of ['run','scope','binding'])test(`Retained allowance rejects mismatched ${defect}`,async()=>{
    const f=retainedFixture();if(defect==='run'){f.c.runId=RUN;f.c.databases=names(RUN).databases;f.env.ZHR_M033B_DATABASE_APPROVAL=writeScopeDigest(f.c);await assert.rejects(f.harness().prepare());}
    else{if(defect==='scope')f.env.ZHR_M033B_DATABASE_APPROVAL='b'.repeat(64);if(defect==='binding'){f.c.reservationRoot='/private/other';f.env.ZHR_M033B_DATABASE_APPROVAL=writeScopeDigest(f.c);}assert.throws(()=>f.harness());}
    assert.equal(f.writes.length,0);
});
test('Changed retained marker after preparation blocks fresh writes',async()=>{
    const f=retainedFixture(),h=f.harness();await h.prepare();f.stores.get(names(OLD_RUN).databases[0]).get('_m033b_ownership').docs[0].token='b'.repeat(64);
    await assert.rejects(h.open());assert.equal(f.writes.length,0);
});
test('Changed retained collection UUID after preparation is rejected without writes',async()=>{
    const f=retainedFixture(),h=f.harness();await h.prepare();f.stores.get(names(OLD_RUN).databases[0]).get('allocations').uuid=new UUID();await assert.rejects(h.open());assert.equal(f.writes.length,0);
});
