import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { createApp } from '../src/app.js';
import { CashOutTargetReadRepository } from '../src/modules/allocations/cash-out-target-read-repository.js';

const BASE='/api/v1/allocations/cash-out-targets';
async function withApp(run) {
    const userId=new ObjectId(),rootId=new ObjectId(),leafId=new ObjectId(),jti='a'.repeat(64);
    const state={role:'ADMIN',active:true,sessionActive:true,reads:0,revision:1,error:false};
    const leaf={_id:leafId,name:'Leaf',nodeKind:'LEAF',parentId:rootId,status:'ACTIVE',children:[]};
    const root={_id:rootId,name:'Root',nodeKind:'GROUP',parentId:null,status:'ACTIVE',children:[leaf]};
    const session={withTransaction:async cb=>cb(),endSession:async()=>{}};
    const client={startSession:()=>session,db:()=>({collection:()=>({findOne:async()=>({revision:state.revision})})})};
    const repo=new CashOutTargetReadRepository({client,databaseName:'mock',allocations:{listHierarchy:async()=>{state.reads++;if(state.error)throw new Error('PRIVATE INTERNAL DATA');root.name=state.revision===1?'Root':'Changed Root';return [root];}}});
    const auth={users:{findById:async()=>state.active?{_id:userId,role:state.role,status:'ACTIVE'}:null},sessions:{isActive:async()=>state.sessionActive},authConfig:{jwtSecret:'test-only-allocation-catalog-secret',cookieName:'catalog_session',allowedOrigin:'http://localhost:5173'}};
    const app=createApp({auth,cashOutTargets:repo});
    try{
        await app.ready();const token=app.jwt.sign({sub:userId.toHexString(),jti});
        const get=(suffix='',authenticated=true)=>app.inject({method:'GET',url:BASE+suffix,headers:authenticated?{cookie:`catalog_session=${token}`}:{}});
        await run({app,get,state,repo,leafId,rootId});
    }finally{await app.close();}
}
for(const role of ['ADMIN','FINANCE']) test(`${role} may read actual catalog route`,async()=>withApp(async({get,state,leafId,rootId})=>{
    state.role=role;const r=await get();assert.equal(r.statusCode,200);assert.equal(r.headers['cache-control'],'no-store');
    assert.deepEqual(r.json().items,[{id:leafId.toHexString(),name:'Leaf',path:[{id:rootId.toHexString(),name:'Root'},{id:leafId.toHexString(),name:'Leaf'}]}]);
}));
for(const denial of ['anonymous','VIEWER','inactive user','revoked session']) test(`${denial} is denied before catalog reads`,async()=>withApp(async({get,state})=>{
    if(denial==='VIEWER')state.role='VIEWER';if(denial==='inactive user')state.active=false;if(denial==='revoked session')state.sessionActive=false;
    const r=await get('',denial!=='anonymous');assert.equal(r.statusCode,denial==='VIEWER'?403:401);assert.equal(state.reads,0);assert.equal(r.headers['cache-control'],'no-store');
}));
for(const query of ['?unknown=x','?limit=0','?limit=101','?limit=1&limit=2','?skip=1','?catalogVersion=x','?status=ACTIVE','?limit=1.2','?__proto__=x']) test(`HTTP query rejects ${query}`,async()=>withApp(async({get,state})=>{
    const r=await get(query);assert.equal(r.statusCode,400);assert.equal(r.json().error.code,'VALIDATION_ERROR');assert.equal(state.reads,0);
}));
test('Catalog pagination handles exact end and stale dataset explicitly',async()=>withApp(async({get,state})=>{
    let r=await get('?limit=1');assert.equal(r.json().pagination.nextSkip,null);
    const token=r.json().pagination.catalogVersion;
    r=await get(`?skip=1&catalogVersion=${token}`);assert.equal(r.statusCode,200);assert.deepEqual(r.json().items,[]);
    state.revision=2;r=await get(`?skip=1&catalogVersion=${token}`);assert.equal(r.statusCode,409);assert.equal(r.json().error.code,'CATALOG_CHANGED');
}));
test('HTTP allowlist removes all private item, path and pagination metadata',async()=>withApp(async({get,repo})=>{
    const original=repo.list.bind(repo);repo.list=async q=>{const r=await original(q);r.items[0].balance=999;r.items[0].createdBy='PRIVATE';r.items[0].path[0].secret='PRIVATE';r.pagination.fenceVersion=99;return r;};
    const r=await get();assert.equal(r.statusCode,200);
    assert.deepEqual(Object.keys(r.json().items[0]).sort(),['id','name','path']);assert.ok(!r.body.includes('PRIVATE'));assert.ok(!r.body.includes('balance'));assert.ok(!r.body.includes('fenceVersion'));
}));
test('Infrastructure failures use generic no-store 500 responses',async()=>withApp(async({get,state})=>{
    state.error=true;const r=await get();assert.equal(r.statusCode,500);assert.ok(!r.body.includes('PRIVATE'));assert.equal(r.headers['cache-control'],'no-store');
}));
test('No mutation endpoints are registered',async()=>withApp(async({app,state})=>{
    for(const method of ['POST','PATCH','DELETE','PUT']){const r=await app.inject({method,url:BASE});assert.equal(r.statusCode,404);}
    assert.equal(state.reads,0);
}));
test('Catalog cannot be wired without authentication',()=>{
    assert.throws(()=>createApp({cashOutTargets:{list:async()=>({})}}),/authentication/);
});
