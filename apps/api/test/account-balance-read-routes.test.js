import test from 'node:test';import assert from 'node:assert/strict';import {ObjectId} from 'mongodb';
import {createApp} from '../src/app.js';
import {buildAccountBalanceReport,parseAccountBalanceQuery,AccountBalanceDataError} from '../src/modules/reports/account-balance-read-repository.js';
const dto=()=>buildAccountBalanceReport([],[],parseAccountBalanceQuery({}),'2026-11-29T00:00:00.000Z');
async function withApp(run){
 const id=new ObjectId(),state={role:'ADMIN',reads:0,error:null};
 const accountBalanceReport={read:async query=>{state.reads++;assert.deepEqual({...query},{});if(state.error)throw state.error;return dto();}};
 const auth={users:{findById:async()=>({_id:id,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'test-only-cash-flow-secret',cookieName:'report_session',allowedOrigin:'http://127.0.0.1:5173'}};
 const app=createApp({auth,accountBalanceReport});try{await app.ready();const token=app.jwt.sign({sub:id.toHexString(),jti:'a'.repeat(64)});
 const get=(query='',logged=true)=>app.inject({method:'GET',url:'/api/v1/reports/account-balances'+query,headers:logged?{cookie:`report_session=${token}`}:{}});
 await run({app,get,state,accountBalanceReport});}finally{await app.close();}
}
for(const role of ['ADMIN','FINANCE','VIEWER','anonymous'])test(`Account balance RBAC ${role}`,()=>withApp(async({get,state})=>{
 state.role=role;const response=await get(undefined,role!=='anonymous');assert.equal(response.statusCode,role==='anonymous'?401:role==='VIEWER'?403:200);assert.equal(response.headers['cache-control'],'no-store');assert.equal(state.reads,['ADMIN','FINANCE'].includes(role)?1:0);
}));
for(const query of ['?type=bad','?type=BANK&type=CASH','?limit=101','?cursor=bad'])test(`Invalid report query ${query}`,()=>withApp(async({get,state})=>{const response=await get(query);assert.equal(response.statusCode,400);assert.equal(state.reads,0);assert.equal(response.json().error.code,'VALIDATION_ERROR');}));
test('Response uses a nested public allowlist without database metadata',()=>withApp(async({get,accountBalanceReport})=>{
 accountBalanceReport.read=async()=>{const result=dto();result.secret='PRIVATE';result.appliedFilters.secret='PRIVATE';result.pagination.secret='PRIVATE';return result;};const response=await get();assert.equal(response.statusCode,200);assert.deepEqual(response.json(),dto());assert.ok(!response.body.includes('PRIVATE'));
}));
for(const error of [new AccountBalanceDataError('PRIVATE'),new Error('PRIVATE')])test(`Report errors are sanitized ${error.constructor.name}`,()=>withApp(async({get,state})=>{
 state.error=error;const response=await get();assert.equal(response.statusCode,500);assert.ok(!response.body.includes('PRIVATE'));assert.ok(response.json().error.requestId);
}));
test('Report injection cannot omit authentication',()=>assert.throws(()=>createApp({accountBalanceReport:{read:async()=>dto()}}),/authentication/));

test('Populated response strips private row fields',()=>withApp(async({get,accountBalanceReport})=>{
 accountBalanceReport.read=async()=>({...dto(),totalBalance:123,accountCount:1,activeAccountCount:1,rows:[{accountId:'000000000000000000000001',code:'BANK-001',name:'Example',type:'BANK',status:'ACTIVE',balance:123,version:9,secret:'PRIVATE'}]});
 const r=await get();assert.equal(r.statusCode,200);assert.deepEqual(Object.keys(r.json().rows[0]).sort(),['accountId','balance','code','name','status','type']);assert.ok(!r.body.includes('PRIVATE'));assert.ok(!r.body.includes('version'));
}));
for(const change of [r=>r.totalBalance=Number.MAX_SAFE_INTEGER+1,r=>r.accountCount=-1,r=>r.pagination.limit=101,r=>r.appliedFilters.type={private:'PRIVATE'},r=>r.snapshotAt='bad'])test(`Invalid DTO fails closed ${change}`,()=>withApp(async({get,accountBalanceReport})=>{
 accountBalanceReport.read=async()=>{const r=dto();change(r);return r;};const r=await get();assert.equal(r.statusCode,500);assert.ok(!r.body.includes('PRIVATE'));
}));
