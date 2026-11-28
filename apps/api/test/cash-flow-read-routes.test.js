import test from 'node:test';import assert from 'node:assert/strict';import {ObjectId} from 'mongodb';
import {createApp} from '../src/app.js';
import {buildCashFlow,parseCashFlowQuery,CashFlowDataError} from '../src/modules/reports/cash-flow-read-repository.js';
const dto=()=>buildCashFlow([],parseCashFlowQuery({month:'2026-11'}),new Date('2026-12-01T00:00:00Z'));
async function withApp(run){
 const id=new ObjectId(),state={role:'ADMIN',reads:0,error:null};
 const cashFlow={read:async query=>{state.reads++;assert.deepEqual({...query},{month:'2026-11'});if(state.error)throw state.error;return dto();}};
 const auth={users:{findById:async()=>({_id:id,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'test-only-cash-flow-secret',cookieName:'report_session',allowedOrigin:'http://127.0.0.1:5173'}};
 const app=createApp({auth,cashFlow});try{await app.ready();const token=app.jwt.sign({sub:id.toHexString(),jti:'a'.repeat(64)});
 const get=(query='?month=2026-11',logged=true)=>app.inject({method:'GET',url:'/api/v1/reports/cash-flow'+query,headers:logged?{cookie:`report_session=${token}`}:{}});
 await run({app,get,state,cashFlow});}finally{await app.close();}
}
for(const role of ['ADMIN','FINANCE','VIEWER','anonymous'])test(`Cash flow RBAC ${role}`,()=>withApp(async({get,state})=>{
 state.role=role;const response=await get(undefined,role!=='anonymous');assert.equal(response.statusCode,role==='anonymous'?401:role==='VIEWER'?403:200);assert.equal(response.headers['cache-control'],'no-store');assert.equal(state.reads,['ADMIN','FINANCE'].includes(role)?1:0);
}));
for(const query of ['', '?month=bad','?month=2026-11&month=2026-12','?month=2026-11&limit=1'])test(`Invalid report query ${query}`,()=>withApp(async({get,state})=>{const response=await get(query);assert.equal(response.statusCode,400);assert.equal(state.reads,0);assert.equal(response.json().error.code,'VALIDATION_ERROR');}));
test('Response uses a nested public allowlist without database metadata',()=>withApp(async({get,cashFlow})=>{
 cashFlow.read=async()=>{const result=dto();result.secret='PRIVATE';result.totals.cashIn.requestHash='PRIVATE';result.daily[0].cashOut.actor='PRIVATE';return result;};const response=await get();assert.equal(response.statusCode,200);assert.deepEqual(response.json(),dto());assert.ok(!response.body.includes('PRIVATE'));
}));
for(const error of [new CashFlowDataError('PRIVATE'),new Error('PRIVATE')])test(`Report errors are sanitized ${error.constructor.name}`,()=>withApp(async({get,state})=>{
 state.error=error;const response=await get();assert.equal(response.statusCode,500);assert.ok(!response.body.includes('PRIVATE'));assert.ok(response.json().error.requestId);
}));
test('Report injection cannot omit authentication',()=>assert.throws(()=>createApp({cashFlow:{read:async()=>dto()}}),/authentication/));
for(const change of [r=>r.totals.cashIn.amount={secret:'PRIVATE'},r=>r.totals.cashOut.count=1.5,r=>r.daily[0].netExternalMovement=Infinity,r=>r.month='2026-12'])test(`Malformed report DTO rejected ${change}`,()=>withApp(async({get,cashFlow})=>{
 cashFlow.read=async()=>{const r=dto();change(r);return r;};const response=await get();assert.equal(response.statusCode,500);assert.ok(!response.body.includes('PRIVATE'));
}));
