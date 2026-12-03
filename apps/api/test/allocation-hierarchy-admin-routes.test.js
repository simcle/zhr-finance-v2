import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { adminFixture, ROOT, LEAF, ACTOR } from '../test-support/allocation-admin-fixture.js';
import { fixture } from '../test-support/allocation-settings-fixture.js';
import { parseHierarchyCreation, parseHierarchyMetadata } from '../src/modules/allocations/allocation-policy-admin-http-contract.js';
const ORIGIN='http://localhost:5173';
const create=()=>({requestId:randomUUID(),expectedHierarchyRevision:2,input:{name:'Test GROUP',nodeKind:'GROUP'}});
const update=()=>({requestId:randomUUID(),expectedHierarchyRevision:2,expectedNodeVersion:1,changes:{description:' Updated '}});
const endpoints=[['POST','/nodes',create,201],['PATCH',`/nodes/${LEAF.toHexString()}/metadata`,update,200]];
async function withApp(run){
 const f=adminFixture(),reads=fixture(),identity={role:'ADMIN',active:true,session:true};let invocations=0;let afterService=0;
 const original=f.service.execute.bind(f.service);
 f.service.execute=async args=>{invocations++;assert.ok(args.principal._id.equals(ACTOR));const result=await original(args);afterService=f.calls.length;return result;};
 f.service.ready=()=>f.service.requests.assertReady();
 const app=createApp({auth:{users:{findById:async()=>identity.active?{...f.principal,role:identity.role}:null},sessions:{isActive:async()=>identity.session},authConfig:{jwtSecret:'test-only-hierarchy-http-secret',cookieName:'hierarchy_session',allowedOrigin:ORIGIN}},allocationSettings:reads.repo,allocationPolicyAdministration:reads.repo,allocationPolicyMutations:f.service});
 try{await app.ready();const token=app.jwt.sign({sub:ACTOR.toHexString(),jti:'a'.repeat(64)});
 const send=(method,path,payload,headers={})=>app.inject({method,url:'/api/v1/allocations'+path,payload,headers:Object.fromEntries(Object.entries({cookie:`hierarchy_session=${token}`,origin:ORIGIN,...headers}).filter(([,v])=>v!==undefined))});
 await run({...f,reads,identity,app,send,get invocations(){return invocations;},get afterService(){return afterService;}});
 }finally{await app.close();}
}
for(const [method,path,body,status]of endpoints){
 test(`${method} hierarchy success serializes actual M03.3 result without readback`,()=>withApp(async f=>{
  const b=body(),r=await f.send(method,path,b);assert.equal(r.statusCode,status);assert.equal(f.invocations,1);assert.equal(f.calls.length,f.afterService);assert.equal(r.headers['cache-control'],'no-store');
  const data=r.json().data;assert.equal(data.requestId,b.requestId);assert.equal(data.historical,true);assert.equal(data.replayed,false);assert.equal(data.changed,true);
  assert.deepEqual(Object.keys(data).sort(),['requestId','operation','replayed','historical','changed','result'].sort());assert.deepEqual(Object.keys(data.result).sort(),['targetId','version','hierarchyRevision','activationRevision'].sort());
  assert.equal(f.state.allocation_admin_requests.length,1);assert.equal(f.state.allocation_audits.length,1);assert.ok(f.state.allocation_audits[0].actorId.equals(ACTOR));assert.equal(f.state.allocation_policy_versions.length,0);assert.equal(f.state.allocation_policy_state[0].activePolicyId,null);
 }));
 test(`${method} replay has no duplicate effects and changed intent conflicts`,()=>withApp(async f=>{
  const b=body(),first=await f.send(method,path,b);assert.equal(first.statusCode,status);const snapshot=JSON.stringify(f.state);
  const replay=await f.send(method,path,b);assert.equal(replay.statusCode,status);assert.deepEqual(replay.json(),{data:{...first.json().data,replayed:true}});assert.equal(JSON.stringify(f.state),snapshot);
  const changed={...b,expectedHierarchyRevision:3};const r=await f.send(method,path,changed);assert.equal(r.statusCode,409);assert.equal(r.json().error.code,'ADMIN_REQUEST_CONFLICT');assert.equal(JSON.stringify(f.state),snapshot);
 }));
 for(const denied of ['anonymous','FINANCE','VIEWER','inactive','revoked','missing-origin','bad-origin'])test(`${method} denies ${denied} without service dispatch`,()=>withApp(async f=>{
  if(['FINANCE','VIEWER'].includes(denied))f.identity.role=denied;if(denied==='inactive')f.identity.active=false;if(denied==='revoked')f.identity.session=false;
  const headers=denied==='anonymous'?{cookie:''}:denied==='missing-origin'?{origin:undefined}:denied==='bad-origin'?{origin:'http://evil.test'}:{};
  const r=await f.send(method,path,body(),headers);assert.equal(r.statusCode,['anonymous','inactive','revoked'].includes(denied)?401:403);assert.equal(r.headers['cache-control'],'no-store');assert.equal(f.invocations,0);assert.equal(f.calls.length,0);
 }));
 for(const change of [b=>{b.actorId=ACTOR.toHexString();},b=>{b.operation='ACTIVATE_POLICY';},b=>{delete b.requestId;},b=>{b.requestId='bad';},b=>{b.expectedHierarchyRevision=Number.MAX_SAFE_INTEGER;},b=>{b.expectedHierarchyRevision=-1;}])test(`${method} rejects strict DTO ${change}`,()=>withApp(async f=>{
  const b=body();change(b);const r=await f.send(method,path,b);assert.equal(r.statusCode,400);assert.equal(r.json().error.code,'VALIDATION_ERROR');assert.equal(f.invocations,0);
 }));
 test(`${method} hierarchy CAS conflict 409 rolls back`,()=>withApp(async f=>{
  const b=body();b.expectedHierarchyRevision=1;const before=JSON.stringify(f.state);const r=await f.send(method,path,b);assert.equal(r.statusCode,409);assert.equal(r.json().error.code,'HIERARCHY_REVISION_CONFLICT');assert.equal(JSON.stringify(f.state),before);
 }));
 test(`${method} unknown commit remains 503 without HTTP retry`,()=>withApp(async f=>{
  f.faults.unknown='absent';const r=await f.send(method,path,body());assert.equal(r.statusCode,503);assert.equal(r.json().error.code,'ADMIN_OUTCOME_UNKNOWN');assert.equal(f.invocations,1);assert.equal(f.state.allocation_admin_requests.length,0);
 }));
 test(`${method} sanitized internal errors`,()=>withApp(async f=>{
  f.service.execute=async()=>{throw new Error('PRIVATE mongodb://credential stack query');};const r=await f.send(method,path,body());assert.equal(r.statusCode,500);assert.equal(r.json().error.code,'INTERNAL_SERVER_ERROR');assert.ok(r.json().error.requestId);assert.ok(!r.body.includes('PRIVATE'));
 }));
 test(`${method} queries are rejected`,()=>withApp(async f=>{const r=await f.send(method,path+'?actorId=forged',body());assert.equal(r.statusCode,400);assert.equal(f.invocations,0);}));
}
test('Create LEAF binds parent and preserves policy state',()=>withApp(async f=>{
 const b=create();b.input={name:'New LEAF',nodeKind:'LEAF',parentId:ROOT.toHexString(),description:' Leaf '};const r=await f.send('POST','/nodes',b);assert.equal(r.statusCode,201);
 const node=f.state.allocations.find(n=>n._id.toHexString()===r.json().data.result.targetId);assert.ok(node.parentId.equals(ROOT));assert.equal(node.nodeKind,'LEAF');assert.equal(node.description,'Leaf');assert.equal(node.status,'ACTIVE');assert.equal(f.state.allocation_hierarchy_control[0].revision,3);assert.equal(f.state.allocation_policy_versions.length,0);
}));
for(const parent of ['missing','leaf','inactive'])test(`Invalid ${parent} parent rejected without mutation`,()=>withApp(async f=>{
 const b=create();b.input={name:'New',nodeKind:'LEAF',parentId:parent==='missing'?'507f1f77bcf86cd799439099':parent==='leaf'?LEAF.toHexString():ROOT.toHexString()};if(parent==='inactive')f.state.allocations[0].status='INACTIVE';const before=JSON.stringify(f.state);
 const r=await f.send('POST','/nodes',b);assert.equal(r.statusCode,400);assert.equal(r.json().error.code,'VALIDATION_ERROR');assert.equal(JSON.stringify(f.state),before);
}));
test('Metadata description and rename preserve hierarchy revision',()=>withApp(async f=>{
 let r=await f.send('PATCH',`/nodes/${LEAF}/metadata`,update());assert.equal(r.statusCode,200);assert.equal(r.json().data.result.hierarchyRevision,2);assert.equal(r.json().data.result.version,2);assert.equal(f.state.allocations[1].description,'Updated');
 const b=update();b.expectedNodeVersion=2;b.changes={name:'Renamed'};r=await f.send('PATCH',`/nodes/${LEAF}/metadata`,b);assert.equal(r.statusCode,200);assert.equal(r.json().data.result.hierarchyRevision,2);assert.equal(r.json().data.result.version,3);
}));
test('Node CAS conflict preserves state',()=>withApp(async f=>{const b=update();b.expectedNodeVersion=2;const before=JSON.stringify(f.state);const r=await f.send('PATCH',`/nodes/${LEAF}/metadata`,b);assert.equal(r.statusCode,409);assert.equal(r.json().error.code,'NODE_VERSION_CONFLICT');assert.equal(JSON.stringify(f.state),before);}));
test('Unknown target returns sanitized 404',()=>withApp(async f=>{const r=await f.send('PATCH','/nodes/507f1f77bcf86cd799439099/metadata',update());assert.equal(r.statusCode,404);assert.equal(r.json().error.code,'NOT_FOUND');}));
for(const key of ['status','parentId','nodeKind','balance','ledger','actorId'])test(`Metadata forbids ${key}`,()=>{const b=update();b.changes[key]='forged';assert.throws(()=>parseHierarchyMetadata(b,LEAF.toHexString()));});
for(const change of [b=>{b.input.status='ACTIVE';},b=>{b.input.parentId='bad';},b=>{b.input.nodeKind='INVALID';},b=>{b.input.name=' ';},b=>{b.input.description='x'.repeat(501);},b=>{b.input.nodeKind='LEAF';}])test(`Creation domain validation ${change}`,()=>{const b=create();change(b);assert.throws(()=>parseHierarchyCreation(b));});
for(const change of [b=>{b.changes={};},b=>{b.expectedNodeVersion=0;},b=>{b.expectedNodeVersion=Number.MAX_SAFE_INTEGER;},b=>{b.changes.name=' ';}])test(`Metadata validation ${change}`,()=>{const b=update();change(b);assert.throws(()=>parseHierarchyMetadata(b,LEAF.toHexString()));});
for(const id of ['bad','ABCDEFABCDEFABCDEFABCDEF','0'.repeat(23)])test(`Invalid target ID ${id}`,()=>assert.throws(()=>parseHierarchyMetadata(update(),id)));
test('Optional metadata transport rejects accessors without evaluating them',()=>{let invoked=false;const b=create();Object.defineProperty(b.input,'description',{enumerable:true,get(){invoked=true;return 'forged';}});assert.throws(()=>parseHierarchyCreation(b));assert.equal(invoked,false);});
test('Existing ADMIN/FINANCE hierarchy and policy reads remain compatible',()=>withApp(async f=>{
 for(const role of ['ADMIN','FINANCE']){f.identity.role=role;for(const path of ['/hierarchy','/policies/active','/policies/versions','/policies/versions/1']){const r=await f.send('GET',path);assert.equal(r.statusCode,200);assert.ok(!r.body.includes('activationRevision'));}}
 assert.equal(f.invocations,0);assert.equal(f.calls.length,0);
}));
for(const [method,path,body]of endpoints)test(`${method} rejects malformed service result`,()=>withApp(async f=>{
 f.service.execute=async({command})=>({requestId:command.requestId,operation:command.operation,historical:true,replayed:false,changed:true,result:{targetId:ROOT.toHexString(),version:99,hierarchyRevision:2,activationRevision:0}});
 const r=await f.send(method,path,body());assert.equal(r.statusCode,500);assert.equal(r.json().error.code,'ADMIN_DATA_INVALID');assert.equal(r.headers['cache-control'],'no-store');
}));
test('Historical update replay does not report a newer node version as its result',()=>withApp(async f=>{
 const b=update(),path=`/nodes/${LEAF}/metadata`;const first=await f.send('PATCH',path,b);assert.equal(first.statusCode,200);
 const next=update();next.expectedNodeVersion=2;next.changes={description:'Newer'};assert.equal((await f.send('PATCH',path,next)).statusCode,200);
 const r=await f.send('PATCH',path,b);assert.equal(r.statusCode,200);assert.deepEqual(r.json(),{data:{...first.json().data,replayed:true}});assert.equal(r.json().data.result.version,2);assert.equal(f.state.allocations[1].version,3);
}));

for(const changes of [{name:' Leaf '},{description:' '},{name:'Leaf',description:''}])test(`HTTP metadata no-op rejects without persisted effects ${JSON.stringify(changes)}`,()=>withApp(async f=>{
 const before=JSON.stringify(f.state),b={...update(),changes},r=await f.send('PATCH',`/nodes/${LEAF}/metadata`,b);assert.equal(r.statusCode,400);assert.equal(r.json().error.code,'VALIDATION_ERROR');assert.equal(r.headers['cache-control'],'no-store');assert.equal(JSON.stringify(f.state),before);
}));
