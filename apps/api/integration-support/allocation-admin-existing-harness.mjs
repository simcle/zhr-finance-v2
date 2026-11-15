// Existing 27019 deployment only. No import-time I/O, Docker, deletion or cleanup.
import fs from 'node:fs/promises';
import {isAbsolute,normalize,join} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {MongoClient} from 'mongodb';
import {names,runnerRole} from '../../../infra/m033b-per-run/contracts.mjs';
import {APPROVAL as LEGACY_APPROVAL,CLIENT_OPTIONS,COLLECTIONS,IsolationError,validateConfiguration,verifyDeployment} from './allocation-admin-isolation.mjs';
import {AllocationRepository} from '../src/modules/allocations/allocation-repository.js';
import {AllocationPolicyRepository} from '../src/modules/allocations/allocation-policy-repository.js';
import {AllocationAdminRequestRepository} from '../src/modules/allocations/allocation-admin-request-repository.js';
import {AllocationAdminService} from '../src/modules/allocations/allocation-admin-service.js';
import {assertAdminTransport} from '../src/modules/allocations/allocation-admin-deadline.js';
export const APPROVAL='RUN_EXISTING_M033B_22_SCENARIOS';
export const EXISTING_ACCOUNT_POLICY='EXISTING_27019_GLOBAL_TEST_ACCOUNT';
const fail=code=>{throw new IsolationError(code);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function data(value,depth=0,budget={nodes:0}){
    if(depth>30||++budget.nodes>20000)fail('INVALID_EXISTING_CONFIGURATION');
    if(value===null||['string','number','boolean'].includes(typeof value))return;
    if(!value||typeof value!=='object'||![Object.prototype,Array.prototype].includes(Object.getPrototypeOf(value)))fail('INVALID_EXISTING_CONFIGURATION');
    const descriptors=Object.getOwnPropertyDescriptors(value);
    for(const k of Reflect.ownKeys(descriptors)){const d=descriptors[k];if(Array.isArray(value)&&k==='length')continue;if(typeof k!=='string'||!d.enumerable||!Object.hasOwn(d,'value'))fail('INVALID_EXISTING_CONFIGURATION');data(d.value,depth+1,budget);}
}
function exact(v,keys){if(!v||Object.getPrototypeOf(v)!==Object.prototype||!same(Object.keys(v).sort(),[...keys].sort()))fail('INVALID_EXISTING_CONFIGURATION');}
function freeze(v){if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;}
function legacy(c){return{kind:'zhr-m033b-isolated-v1',environment:c.environment,username:c.username,deployment:c.deployment};}
// One explicitly approved retained run; never part of the write allowlist.
const RETAINED_RUN='8e9dc42d-cb20-4006-b6de-624e95495781';
const RETAINED_SCOPE='5c0e34a25ffbe249af887304027aaedf10db42d1744fa79f57c7423157c5e17e';
const NEXT_RUN='c8bae372-0a3f-42bc-b24d-3a814d99f7a1';
const NEXT_SCOPE='c8cf3c677c720b51eea7fe0364eff09114155a77c540aa1585fce7ce5b0de4b2';
const RETAINED_DATABASES=Object.freeze(names(RETAINED_RUN).databases);
function retainedFor(c){
    if(c.runId!==NEXT_RUN)return [];
    if(writeScopeDigest(c)!==NEXT_SCOPE)fail('RETAINED_SCOPE_BINDING_REQUIRED');
    return RETAINED_DATABASES;
}
// Scope digest is an explicit confirmation value, not evidence of operator approval.
export function writeScopeDigest(c){return createHash('sha256').update(JSON.stringify({runId:c.runId,username:c.username,deployment:c.deployment,databases:c.databases,reservationRoot:c.reservationRoot,exclusiveWriter:c.exclusiveWriter,privilegePolicy:c.privilegePolicy??'RESTRICTED'})).digest('hex');}
export function validateExistingConfiguration(config,env){
    data(config);exact(config,['kind','environment','runId','username','deployment','databases','reservationRoot','exclusiveWriter',...(Object.hasOwn(config,'privilegePolicy')?['privilegePolicy']:[])]);
    if(config.privilegePolicy!==undefined&&config.privilegePolicy!=='RESTRICTED'&&config.privilegePolicy!==EXISTING_ACCOUNT_POLICY)fail('INVALID_TEST_ACCOUNT_POLICY');
    if(config.privilegePolicy===EXISTING_ACCOUNT_POLICY&&config.username!=='zhr_m033b_test_runner')fail('APPROVED_EXISTING_TEST_ACCOUNT_REQUIRED');
    if(config.kind!=='zhr-m033b-existing-v1'||config.environment!=='test'||config.exclusiveWriter!=='REVIEWED_SINGLE_RUNNER'||
        !same(config.databases,names(config.runId).databases)||JSON.stringify(config.deployment?.hosts)!=='["127.0.0.1:27019"]'||
        config.deployment.replicaSet!=='zhr_m033b_test_rs'||typeof config.reservationRoot!=='string'||!isAbsolute(config.reservationRoot)||
        normalize(config.reservationRoot)!==config.reservationRoot||config.reservationRoot.includes('\0')||
        env.ZHR_M033B_EXECUTION_APPROVAL!==APPROVAL||env.ZHR_M033B_DATABASE_APPROVAL!==writeScopeDigest(config))fail('EXPLICIT_EXISTING_WRITE_SCOPE_REQUIRED');
    validateConfiguration(legacy(config),{...env,ZHR_M033B_EXECUTION_APPROVAL:LEGACY_APPROVAL});
    retainedFor(config);
    return freeze(structuredClone(config));
}
export async function loadExistingConfiguration(env){
    try{
        if(!isAbsolute(env.ZHR_M033B_TEST_CONFIG??'')||!env.ZHR_M033B_TEST_CONFIG.endsWith('.json'))fail('PRIVATE_EXISTING_CONFIGURATION_REQUIRED');
        const st=await fs.lstat(env.ZHR_M033B_TEST_CONFIG);
        if(st.isSymbolicLink()||!st.isFile()||st.uid!==process.getuid()||(st.mode&0o777)!==0o600)fail('PRIVATE_EXISTING_CONFIGURATION_REQUIRED');
        return validateExistingConfiguration(JSON.parse(await fs.readFile(env.ZHR_M033B_TEST_CONFIG,'utf8')),env);
    }catch{fail('EXISTING_CONFIGURATION_UNVERIFIED');}
}
export function createExistingTestClient(config,env){
    validateExistingConfiguration(config,env);
    try{return new MongoClient(env.ZHR_M033B_TEST_URI,{...CLIENT_OPTIONS,directConnection:true});}
    catch{fail('EXISTING_TEST_CLIENT_REJECTED');}
}
export async function verifyExistingPrivileges(client,c){
    try{
        const existing=c.privilegePolicy===EXISTING_ACCOUNT_POLICY;
        const result=await client.db('admin').command({connectionStatus:1,showPrivileges:!existing},{maxTimeMS:1000});
        const a=result.authInfo,users=a?.authenticatedUsers,privileges=a?.authenticatedUserPrivileges;
        if(!Array.isArray(users)||users.length!==1||users[0].user!==c.username||users[0].db!=='admin')fail('RESTRICTED_TEST_PRINCIPAL_REQUIRED');
        // Explicit exception for the approved dedicated 27019 account only.
        // Authentication, deployment pinning and exact write-scope gates still apply.
        if(existing){
            if(c.kind!=='zhr-m033b-existing-v1'||c.environment!=='test'||c.username!=='zhr_m033b_test_runner'||
                c.deployment.replicaSet!=='zhr_m033b_test_rs'||!same(c.deployment.hosts,['127.0.0.1:27019']))fail('APPROVED_EXISTING_TEST_ACCOUNT_REQUIRED');
            return true;
        }
        if(!Array.isArray(privileges)||!privileges.length)fail('RESTRICTED_TEST_PRINCIPAL_REQUIRED');
        const expected=runnerRole(c.runId).privileges,grants=new Map(expected.map(p=>[JSON.stringify(p.resource),new Set()]));
        for(const p of privileges){
            exact(p,['resource','actions']);const key=JSON.stringify(p.resource),allowed=expected.find(e=>same(e.resource,p.resource));
            if(!allowed||!Array.isArray(p.actions)||p.actions.some(a=>!allowed.actions.includes(a)))fail('RESTRICTED_TEST_PRINCIPAL_REQUIRED');
            for(const action of p.actions)grants.get(key).add(action);
        }
        if(expected.some(p=>p.actions.some(a=>!grants.get(JSON.stringify(p.resource)).has(a))))fail('RESTRICTED_TEST_PRINCIPAL_REQUIRED');
        return true;
    }catch{fail('RESTRICTED_TEST_PRINCIPAL_REQUIRED');}
}
// Read-only inventory verification shared by runtime and final preflight.
export async function verifyExistingInventory(client,c){
    await verifyDeployment(client,legacy(c));await verifyExistingPrivileges(client,c);
    const retained=retainedFor(c),result=await client.db('admin').admin().listDatabases({nameOnly:true,authorizedDatabases:false});
    if(!Array.isArray(result.databases))fail('UNEXPECTED_DEPLOYMENT_DATABASE');
    const found=result.databases.map(d=>d.name),allowed=new Set(['admin','local','config',...c.databases,...retained]);
    if(found.some(n=>typeof n!=='string'||!allowed.has(n))||new Set(found).size!==found.length)fail('UNEXPECTED_DEPLOYMENT_DATABASE');
    const evidence=[];
    if(retained.length){
        if(retained.some(n=>!found.includes(n))||c.databases.some(n=>retained.includes(n)))fail('RETAINED_INVENTORY_INCOMPLETE');
        for(const databaseName of retained){
            // Only catalog/marker reads are permitted on this fixed historical scope.
            const db=client.db(databaseName),rows=await db.listCollections({}, {nameOnly:false}).toArray();
            if(!Array.isArray(rows)||rows.length!==COLLECTIONS.length||new Set(rows.map(r=>r.name)).size!==rows.length||rows.some(r=>
                r.type!=='collection'||!COLLECTIONS.includes(r.name)||Object.keys(r.options??{}).length||r.info?.uuid?._bsontype!=='Binary'||
                r.info.uuid.sub_type!==4||!/^[a-f0-9]{32}$/.test(r.info.uuid.toString('hex'))))fail('RETAINED_OWNERSHIP_UNVERIFIED');
            if(new Set(rows.map(r=>r.info.uuid.toString('hex'))).size!==rows.length)fail('RETAINED_OWNERSHIP_UNVERIFIED');
            const markerCollection=db.collection('_m033b_ownership'),marker=await markerCollection.findOne({_id:'RUN'});
            exact(marker,['_id','runId','databaseName','scenario','scope','token']);
            if(marker._id!=='RUN'||marker.runId!==RETAINED_RUN||marker.databaseName!==databaseName||marker.scenario!=='s'+databaseName.slice(-2)||
                marker.scope!==RETAINED_SCOPE||typeof marker.token!=='string'||!/^[a-f0-9]{64}$/.test(marker.token)||await markerCollection.countDocuments({})!==1)fail('RETAINED_OWNERSHIP_UNVERIFIED');
            evidence.push({databaseName,marker,collections:rows.map(r=>[r.name,r.info.uuid.toString('hex')]).sort((a,b)=>a[0].localeCompare(b[0]))});
        }
    }
    return {databases:found,retainedClassification:retained.length?'RETAINED_READ_ONLY':null,retainedDatabases:retained.length,
        retainedFingerprint:retained.length?createHash('sha256').update(JSON.stringify(evidence)).digest('hex'):null};
}
// Exclusive access is a separately reviewed host/principal assumption. The retained
// run reservation serializes cooperating runners; it does not defeat administrators.
export function createExistingDeploymentHarness({client,config,env,io=fs}={}){
    const c=validateExistingConfiguration(config,env),handles=new WeakMap();
    function clientTarget(){
        assertAdminTransport(client);const o=client.options;
        if(o.directConnection!==true||o.replicaSet!==c.deployment.replicaSet||o.dbName!=='admin'||o.credentials?.username!==c.username||o.credentials?.source!=='admin'||
            !Array.isArray(o.hosts)||o.hosts.length!==1||o.hosts[0].host!=='127.0.0.1'||o.hosts[0].port!==27019)fail('APPROVED_DIRECT_CLIENT_REQUIRED');
    }
    clientTarget();
    let prepared=false,poisoned=false,busy=false,next=0,active,rootIdentity,reservationIdentity,retainedFingerprint;
    const reservation=join(c.reservationRoot,c.runId),uid=process.getuid();
    const identity=s=>[s.dev,s.ino,s.uid,s.mode&0o777];
    async function directory(path,expected){
        const s=await io.lstat(path);
        if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==uid||(s.mode&0o777)!==0o700||await io.realpath(path)!==path||
            !Number.isSafeInteger(s.dev)||!Number.isSafeInteger(s.ino)||s.ino<=0||(expected&&!same(identity(s),expected)))fail('RUN_RESERVATION_UNVERIFIED');
        return identity(s);
    }
    async function environment(){
        if(poisoned)fail('HARNESS_UNRESOLVED_NO_RETRY');
        clientTarget();await verifyDeployment(client,legacy(c));await verifyExistingPrivileges(client,c);
        if(rootIdentity)await directory(c.reservationRoot,rootIdentity);
        if(reservationIdentity)await directory(reservation,reservationIdentity);
    }
    async function inventory(){
        const result=await verifyExistingInventory(client,c);
        if(retainedFingerprint!==undefined&&result.retainedFingerprint!==retainedFingerprint)fail('RETAINED_INVENTORY_CHANGED');
        retainedFingerprint=result.retainedFingerprint;
        return result.databases;
    }
    function uuid(row){const id=row?.info?.uuid;if(!id||id._bsontype!=='Binary'||id.sub_type!==4||typeof id.toString!=='function'||!/^[a-f0-9]{32}$/.test(id.toString('hex')))fail('COLLECTION_UUID_REQUIRED');return id.toString('hex');}
    async function catalog(r){
        const rows=await r.db.listCollections({}, {nameOnly:false}).toArray(),seen=new Set();
        if(!Array.isArray(rows))fail('OWNERSHIP_UNVERIFIED');
        for(const row of rows){if(row.type!=='collection'||!COLLECTIONS.includes(row.name)||seen.has(row.name)||Object.keys(row.options??{}).length)fail('OWNERSHIP_UNVERIFIED');seen.add(row.name);uuid(row);}
        return new Map(rows.map(row=>[row.name,uuid(row)]));
    }
    async function ownership(r){
        await environment();const actual=await catalog(r);
        if(actual.size!==r.uuids.size||[...actual].some(([k,v])=>r.uuids.get(k)!==v))fail('OWNERSHIP_UNVERIFIED');
        const collection=r.db.collection('_m033b_ownership'),marker=await collection.findOne({_id:'RUN'});
        if(!same(marker,r.marker)||await collection.countDocuments({})!==1)fail('OWNERSHIP_UNVERIFIED');
    }
    async function create(r,name){
        await ownership(r);if(r.uuids.has(name))fail('EXISTING_NAMESPACE_FORBIDDEN');
        await r.db.createCollection(name,{writeConcern:{w:'majority'},maxTimeMS:1000});
        const actual=await catalog(r);
        if(actual.size!==r.uuids.size+1||!actual.has(name)||[...r.uuids].some(([k,v])=>actual.get(k)!==v))fail('OWNERSHIP_UNVERIFIED');
        r.uuids=actual;await ownership(r);
    }
    function record(handle){const r=handles.get(handle);if(!r||r!==active||!prepared||poisoned)fail('OWNED_HANDLE_REQUIRED');return r;}
    async function guarded(fn){try{return await fn();}catch{poisoned=true;fail('EXISTING_HARNESS_UNRESOLVED_RESOURCES_RETAINED');}}
    return Object.freeze({
        async prepare(){
            if(prepared||busy||poisoned)fail('HARNESS_ONE_SHOT_REQUIRED');busy=true;
            return guarded(async()=>{
                await environment();const found=await inventory();if(c.databases.some(n=>found.includes(n)))fail('EXISTING_DATABASE_FORBIDDEN');
                rootIdentity=await directory(c.reservationRoot);
                // Atomic mkdir is a retained exclusive run reservation, never adopted/released.
                await io.mkdir(reservation,{mode:0o700});reservationIdentity=await directory(reservation);
                await environment();const checked=await inventory();if(c.databases.some(n=>checked.includes(n)))fail('EXISTING_DATABASE_FORBIDDEN');
                prepared=true;busy=false;
            });
        },
        async open(){
            if(!prepared||poisoned||busy||active||next>=22)fail('HARNESS_NOT_READY');busy=true;
            return guarded(async()=>{
                await environment();const databaseName=c.databases[next],found=await inventory();if(found.includes(databaseName))fail('EXISTING_DATABASE_FORBIDDEN');
                const r={db:client.db(databaseName),uuids:new Map(),state:'OPEN',marker:{_id:'RUN',runId:c.runId,databaseName,scenario:`s${String(next+1).padStart(2,'0')}`,scope:writeScopeDigest(c),token:randomBytes(32).toString('hex')}};
                if((await catalog(r)).size)fail('EXISTING_DATABASE_FORBIDDEN');
                await environment();await r.db.createCollection('_m033b_ownership',{writeConcern:{w:'majority'},maxTimeMS:1000});
                r.uuids=await catalog(r);if(r.uuids.size!==1||!r.uuids.has('_m033b_ownership')||await r.db.collection('_m033b_ownership').countDocuments({})!==0)fail('OWNERSHIP_UNVERIFIED');
                await environment();await r.db.collection('_m033b_ownership').insertOne(structuredClone(r.marker),{writeConcern:{w:'majority'}});
                await ownership(r);const handle=Object.freeze({databaseName,scenario:r.marker.scenario});handles.set(handle,r);active=r;next++;busy=false;return handle;
            });
        },
        async provision(handle){
            const r=record(handle);if(r.state!=='OPEN'||busy)fail('PROVISION_ONCE_REQUIRED');r.state='PROVISIONING';busy=true;
            return guarded(async()=>{
                for(const name of COLLECTIONS.filter(n=>n!=='_m033b_ownership'))await create(r,name);
                const databaseName=handle.databaseName,allocations=new AllocationRepository({client,databaseName}),policies=new AllocationPolicyRepository({client,databaseName,allocations}),requests=new AllocationAdminRequestRepository({client,databaseName});
                for(const repository of [allocations,policies,requests]){await ownership(r);await repository.ensureIndexes();await ownership(r);}
                await requests.assertReady();r.state='READY';busy=false;
                return{allocations,policies,requests,service:new AllocationAdminService({client,databaseName,allocations,policies,requests})};
            });
        },
        async verify(handle){
            const r=record(handle);if(r.state!=='READY'||busy)fail('READY_HANDLE_REQUIRED');busy=true;
            return guarded(async()=>{await ownership(r);r.state='DONE';active=null;busy=false;return{verified:true,scenario:handle.scenario,resourcesRetained:true};});
        }
    });
}
