import { BalanceAccountUnavailableError } from '../src/modules/balances/balance-guard-repository.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { createApp } from '../src/app.js';


const BASE='/api/v1/accounts/balances';
async function withApp(run, accountRoutes = true) {
    const userId=new ObjectId(),rootId=new ObjectId(),leafId=new ObjectId(),jti='a'.repeat(64);
    const state={role:'ADMIN',active:true,sessionActive:true,reads:0,revision:1,error:false};
    const repo={read:async query=>{state.reads++;if(state.error)throw new Error('PRIVATE INTERNAL DATA');return {items:query.accountIds.split(',').map(id=>({accountId:id,balance:100,sequence:999,secret:'PRIVATE'})),snapshotAt:'2026-11-20T01:00:00.000Z',secret:'PRIVATE'};}};
    const auth={users:{findById:async()=>state.active?{_id:userId,role:state.role,status:'ACTIVE'}:null},sessions:{isActive:async()=>state.sessionActive},authConfig:{jwtSecret:'test-only-allocation-catalog-secret',cookieName:'catalog_session',allowedOrigin:'http://localhost:5173'}};
    const accounts={list:async()=>[],findById:async id=>({_id:id,code:'BANK',name:'Bank',type:'BANK',status:'ACTIVE',version:1,createdAt:new Date(),updatedAt:new Date()}),create:async()=>{},updateMetadata:async()=>{}};
    const app=createApp({auth,accounts: accountRoutes ? accounts : undefined,physicalBalances:repo});
    try{
        await app.ready();const token=app.jwt.sign({sub:userId.toHexString(),jti});
        const get=(suffix='',authenticated=true)=>app.inject({method:'GET',url:BASE+(suffix || `?accountIds=${leafId.toHexString()},${rootId.toHexString()}`),headers:authenticated?{cookie:`catalog_session=${token}`}:{}});
        await run({app,get,state,repo,leafId,rootId,cookie:`catalog_session=${token}`});
    }finally{await app.close();}
}
for(const role of ['ADMIN','FINANCE']) test(`${role} can read balances; public allowlist and no-store`,async()=>withApp(async({get,state,leafId,rootId})=>{
 state.role=role;const r=await get();assert.equal(r.statusCode,200);assert.equal(r.headers['cache-control'],'no-store');
 assert.deepEqual(r.json(),{items:[{accountId:leafId.toHexString(),balance:100},{accountId:rootId.toHexString(),balance:100}],snapshotAt:'2026-11-20T01:00:00.000Z'});assert.ok(!r.body.includes('PRIVATE'));assert.ok(!r.body.includes('sequence'));
}));
for(const denial of ['anonymous','VIEWER','inactive user','revoked session']) test(`${denial} denied before balance reads`,async()=>withApp(async({get,state})=>{
 if(denial==='VIEWER')state.role='VIEWER';if(denial==='inactive user')state.active=false;if(denial==='revoked session')state.sessionActive=false;
 const r=await get('',denial!=='anonymous');assert.equal(r.statusCode,denial==='VIEWER'?403:401);assert.equal(state.reads,0);assert.equal(r.headers['cache-control'],'no-store');
}));
for(const query of ['?unknown=x','?accountIds=bad','?accountIds=a&accountIds=b','?limit=2','?__proto__=x'])test(`Invalid query ${query}`,async()=>withApp(async({get,state})=>{const r=await get(query);assert.equal(r.statusCode,400);assert.equal(state.reads,0);assert.equal(r.headers['cache-control'],'no-store');}));
test('Internal failure sanitized and no-store',async()=>withApp(async({get,state})=>{state.error=true;const r=await get();assert.equal(r.statusCode,500);assert.ok(!r.body.includes('PRIVATE'));assert.equal(r.headers['cache-control'],'no-store');}));
test('Balance plugin registers no write methods',async()=>withApp(async({app,state})=>{for(const method of ['POST','PATCH','PUT','DELETE'])assert.equal((await app.inject({method,url:BASE})).statusCode,404);assert.equal(state.reads,0);},false));
test('Read endpoint cannot be registered without authentication',()=>assert.throws(()=>createApp({physicalBalances:{read:async()=>({})}}),/authentication/));

test('Ineligible target returns specific sanitized 409 with no-store',async()=>withApp(async({get,repo})=>{
 repo.read=async()=>{throw new BalanceAccountUnavailableError();};const r=await get();assert.equal(r.statusCode,409);assert.equal(r.json().error.code,'ACCOUNT_NOT_ELIGIBLE');assert.equal(r.headers['cache-control'],'no-store');
}));

test('Existing VIEWER account metadata read remains permitted; static balances route stays protected',async()=>withApp(async({get,state,app,leafId,cookie})=>{
 state.role='VIEWER';const balance=await get();assert.equal(balance.statusCode,403);
 // The same authenticated cookie belongs to the existing metadata endpoint too.
 const response=await app.inject({method:'GET',url:'/api/v1/accounts/'+leafId.toHexString(),headers:{cookie}});assert.equal(response.statusCode,200);
}));
