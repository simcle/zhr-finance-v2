import test from 'node:test';import assert from 'node:assert/strict';import {ObjectId} from 'mongodb';
import {createApp} from '../src/app.js';
import {buildAllocationMovementReport,parseAllocationMovementQuery,AllocationMovementDataError,AllocationMovementNotFoundError,AllocationMovementTargetError} from '../src/modules/reports/allocation-movement-read-repository.js';
const query={allocationId:'000000000000000000000001',month:'2026-11'};
const dto=()=>buildAllocationMovementReport({allocation:{_id:new ObjectId(query.allocationId),parentId:new ObjectId('000000000000000000000003'),name:'Fixture',nodeKind:'LEAF',status:'INACTIVE'},transactions:[],parsed:parseAllocationMovementQuery(query),cutoff:new Date('2026-12-01T00:00:00.000Z'),snapshotAt:'2026-12-01T00:00:00.000Z'});
async function withApp(run){
 const id=new ObjectId(),state={role:'ADMIN',reads:0,error:null};
 const allocationMovements={read:async query=>{state.reads++;assert.deepEqual({...query},{allocationId:'000000000000000000000001',month:'2026-11'});if(state.error)throw state.error;return dto();}};
 const auth={users:{findById:async()=>({_id:id,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'test-only-cash-flow-secret',cookieName:'report_session',allowedOrigin:'http://127.0.0.1:5173'}};
 const app=createApp({auth,allocationMovements});try{await app.ready();const token=app.jwt.sign({sub:id.toHexString(),jti:'a'.repeat(64)});
 const get=(query='?allocationId=000000000000000000000001&month=2026-11',logged=true)=>app.inject({method:'GET',url:'/api/v1/reports/allocation-movements'+query,headers:logged?{cookie:`report_session=${token}`}:{}});
 await run({app,get,state,allocationMovements});}finally{await app.close();}
}
for(const role of ['ADMIN','FINANCE','VIEWER','anonymous'])test(`Allocation movement RBAC ${role}`,()=>withApp(async({get,state})=>{
 state.role=role;const response=await get(undefined,role!=='anonymous');assert.equal(response.statusCode,role==='anonymous'?401:role==='VIEWER'?403:200);assert.equal(response.headers['cache-control'],'no-store');assert.equal(state.reads,['ADMIN','FINANCE'].includes(role)?1:0);
}));
for(const query of ['?type=bad','?type=BANK&type=CASH','?limit=101','?cursor=bad'])test(`Invalid report query ${query}`,()=>withApp(async({get,state})=>{const response=await get(query);assert.equal(response.statusCode,400);assert.equal(state.reads,0);assert.equal(response.json().error.code,'VALIDATION_ERROR');}));
test('Response uses a nested public allowlist without database metadata',()=>withApp(async({get,allocationMovements})=>{
 allocationMovements.read=async()=>{const result=await dto();result.secret='PRIVATE';result.allocation.secret='PRIVATE';result.totals.cashIn.secret='PRIVATE';result.pagination.secret='PRIVATE';return result;};const response=await get();assert.equal(response.statusCode,200);assert.deepEqual(response.json(),await dto());assert.ok(!response.body.includes('PRIVATE'));
}));
for(const error of [new AllocationMovementDataError('PRIVATE'),new Error('PRIVATE')])test(`Report errors are sanitized ${error.constructor.name}`,()=>withApp(async({get,state})=>{
 state.error=error;const response=await get();assert.equal(response.statusCode,500);assert.ok(!response.body.includes('PRIVATE'));assert.ok(response.json().error.requestId);
}));
test('Report injection cannot omit authentication',()=>assert.throws(()=>createApp({allocationMovements:{read:async()=>dto()}}),/authentication/));

test('Missing account returns sanitized 404',()=>withApp(async({get,state})=>{state.error=new AllocationMovementNotFoundError('PRIVATE');const r=await get();assert.equal(r.statusCode,404);assert.equal(r.json().error.code,'NOT_FOUND');assert.ok(!r.body.includes('PRIVATE'));}));
for(const change of [r=>r.month='bad',r=>r.totals.reallocationIn.amount=1.5,r=>r.allocation.name={secret:'PRIVATE'},r=>r.snapshotAt='bad'])test(`Malformed DTO rejected ${change}`,()=>withApp(async({get,allocationMovements})=>{allocationMovements.read=async()=>{const r=await dto();change(r);return r;};const r=await get();assert.equal(r.statusCode,500);assert.ok(!r.body.includes('PRIVATE'));}));
test('Populated detail allowlist retains exact movement values and excludes private fields',()=>withApp(async({get,allocationMovements})=>{allocationMovements.read=async()=>{const r=await dto();r.rows=[{transactionId:'000000000000000000000002',transactionNo:'SYNTHETIC-2',type:'ALLOCATION_REALLOCATION',postedAt:'2026-11-01T00:00:00.000Z',direction:'OUT',amount:5000,sequence:2,balanceBefore:10000,balanceAfter:5000,counterpartyAllocationId:'000000000000000000000003',secret:'PRIVATE',postedBy:'PRIVATE'}];r.totals.reallocationOut={amount:5000,count:1};r.totals.netAllocationMovement=-5000;r.totals.transactionCount=1;r.totals.movementCount=1;return r;};const r=await get();assert.equal(r.statusCode,200);assert.ok(!r.body.includes('PRIVATE'));assert.deepEqual(Object.keys(r.json().rows[0]).sort(),['transactionId','transactionNo','type','postedAt','direction','amount','sequence','balanceBefore','balanceAfter','counterpartyAllocationId'].sort());assert.equal(r.json().totals.netAllocationMovement,-5000);}));

test('GROUP selection returns clear sanitized 400',()=>withApp(async({get,state})=>{state.error=new AllocationMovementTargetError('Select one Allocation LEAF; GROUP movement reports are not supported.');const r=await get();assert.equal(r.statusCode,400);assert.match(r.json().error.message,/LEAF/);}));
