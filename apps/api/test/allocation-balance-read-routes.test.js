import { AllocationBalanceTargetError } from '../src/modules/allocations/allocation-balance-read-repository.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { createApp } from '../src/app.js';


const BASE='/api/v1/allocations/balances';
async function withApp(run) {
    const userId=new ObjectId(),rootId=new ObjectId(),leafId=new ObjectId(),jti='a'.repeat(64);
    const state={role:'ADMIN',active:true,sessionActive:true,reads:0,revision:1,error:false};
    const repo={read:async query=>{state.reads++;if(state.error)throw new Error('PRIVATE INTERNAL DATA');return {items:query.allocationIds.split(',').map(id=>({allocationId:id,balance:100,sequence:999,secret:'PRIVATE'})),snapshotAt:'2026-11-20T01:00:00.000Z',secret:'PRIVATE'};}};
    const auth={users:{findById:async()=>state.active?{_id:userId,role:state.role,status:'ACTIVE'}:null},sessions:{isActive:async()=>state.sessionActive},authConfig:{jwtSecret:'test-only-allocation-catalog-secret',cookieName:'catalog_session',allowedOrigin:'http://localhost:5173'}};
    const app=createApp({auth,allocationBalances:repo});
    try{
        await app.ready();const token=app.jwt.sign({sub:userId.toHexString(),jti});
        const get=(suffix='',authenticated=true)=>app.inject({method:'GET',url:BASE+(suffix || `?allocationIds=${leafId.toHexString()},${rootId.toHexString()}`),headers:authenticated?{cookie:`catalog_session=${token}`}:{}});
        await run({app,get,state,repo,leafId,rootId});
    }finally{await app.close();}
}
for(const role of ['ADMIN','FINANCE']) test(`${role} can read balances; public allowlist and no-store`,async()=>withApp(async({get,state,leafId,rootId})=>{
 state.role=role;const r=await get();assert.equal(r.statusCode,200);assert.equal(r.headers['cache-control'],'no-store');
 assert.deepEqual(r.json(),{items:[{allocationId:leafId.toHexString(),balance:100},{allocationId:rootId.toHexString(),balance:100}],snapshotAt:'2026-11-20T01:00:00.000Z'});assert.ok(!r.body.includes('PRIVATE'));assert.ok(!r.body.includes('sequence'));
}));
for(const denial of ['anonymous','VIEWER','inactive user','revoked session']) test(`${denial} denied before balance reads`,async()=>withApp(async({get,state})=>{
 if(denial==='VIEWER')state.role='VIEWER';if(denial==='inactive user')state.active=false;if(denial==='revoked session')state.sessionActive=false;
 const r=await get('',denial!=='anonymous');assert.equal(r.statusCode,denial==='VIEWER'?403:401);assert.equal(state.reads,0);assert.equal(r.headers['cache-control'],'no-store');
}));
for(const query of ['?unknown=x','?allocationIds=bad','?allocationIds=a&allocationIds=b','?limit=2','?__proto__=x'])test(`Invalid query ${query}`,async()=>withApp(async({get,state})=>{const r=await get(query);assert.equal(r.statusCode,400);assert.equal(state.reads,0);assert.equal(r.headers['cache-control'],'no-store');}));
test('Internal failure sanitized and no-store',async()=>withApp(async({get,state})=>{state.error=true;const r=await get();assert.equal(r.statusCode,500);assert.ok(!r.body.includes('PRIVATE'));assert.equal(r.headers['cache-control'],'no-store');}));
test('Endpoint has no write methods',async()=>withApp(async({app,state})=>{for(const method of ['POST','PATCH','PUT','DELETE'])assert.equal((await app.inject({method,url:BASE})).statusCode,404);assert.equal(state.reads,0);}));
test('Read endpoint cannot be registered without authentication',()=>assert.throws(()=>createApp({allocationBalances:{read:async()=>({})}}),/authentication/));

test('Ineligible target returns specific sanitized 409 with no-store',async()=>withApp(async({get,repo})=>{
 repo.read=async()=>{throw new AllocationBalanceTargetError('Allocation is missing or no longer an eligible ACTIVE LEAF.');};const r=await get();assert.equal(r.statusCode,409);assert.equal(r.json().error.code,'ALLOCATION_NOT_ELIGIBLE');assert.equal(r.headers['cache-control'],'no-store');
}));
