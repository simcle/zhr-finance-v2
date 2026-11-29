import test from 'node:test';import assert from 'node:assert/strict';import {ObjectId} from 'mongodb';
import {createApp} from '../src/app.js';
import {buildAllocationReport,parseAllocationReportQuery,AllocationReportDataError,AllocationReportNotFoundError,AllocationReportLimitError} from '../src/modules/reports/allocation-report-read-repository.js';
const dto=()=>buildAllocationReport({nodes:[],balances:[],control:{revision:8,fenceVersion:10},scope:parseAllocationReportQuery({}),snapshotAt:'2026-11-29T00:00:00.000Z'});
async function withApp(run){
 const id=new ObjectId(),state={role:'ADMIN',reads:0,error:null};
 const allocationReport={read:async query=>{state.reads++;assert.deepEqual({...query},{});if(state.error)throw state.error;return dto();}};
 const auth={users:{findById:async()=>({_id:id,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'test-only-cash-flow-secret',cookieName:'report_session',allowedOrigin:'http://127.0.0.1:5173'}};
 const app=createApp({auth,allocationReport});try{await app.ready();const token=app.jwt.sign({sub:id.toHexString(),jti:'a'.repeat(64)});
 const get=(query='',logged=true)=>app.inject({method:'GET',url:'/api/v1/reports/allocations'+query,headers:logged?{cookie:`report_session=${token}`}:{}});
 await run({app,get,state,allocationReport});}finally{await app.close();}
}
for(const role of ['ADMIN','FINANCE','VIEWER','anonymous'])test(`Allocation report RBAC ${role}`,()=>withApp(async({get,state})=>{
 state.role=role;const response=await get(undefined,role!=='anonymous');assert.equal(response.statusCode,role==='anonymous'?401:role==='VIEWER'?403:200);assert.equal(response.headers['cache-control'],'no-store');assert.equal(state.reads,['ADMIN','FINANCE'].includes(role)?1:0);
}));
for(const query of ['?rootAllocationId=bad','?rootAllocationId=000000000000000000000001&rootAllocationId=000000000000000000000002','?limit=1','?status=ACTIVE'])test(`Invalid report query ${query}`,()=>withApp(async({get,state})=>{const response=await get(query);assert.equal(response.statusCode,400);assert.equal(state.reads,0);assert.equal(response.json().error.code,'VALIDATION_ERROR');}));
test('Response uses a nested public allowlist without database metadata',()=>withApp(async({get,allocationReport})=>{
 allocationReport.read=async()=>{const result=await dto();result.secret='PRIVATE';result.scope.secret='PRIVATE';return result;};const response=await get();assert.equal(response.statusCode,200);assert.deepEqual(response.json(),await dto());assert.ok(!response.body.includes('PRIVATE'));
}));
for(const error of [new AllocationReportDataError('PRIVATE'),new Error('PRIVATE')])test(`Report errors are sanitized ${error.constructor.name}`,()=>withApp(async({get,state})=>{
 state.error=error;const response=await get();assert.equal(response.statusCode,500);assert.ok(!response.body.includes('PRIVATE'));assert.ok(response.json().error.requestId);
}));
test('Report injection cannot omit authentication',()=>assert.throws(()=>createApp({allocationReport:{read:async()=>dto()}}),/authentication/));

for(const [error,status,code] of [[new AllocationReportNotFoundError('PRIVATE'),404,'NOT_FOUND'],[new AllocationReportLimitError('PRIVATE'),503,'ALLOCATION_REPORT_TOO_LARGE']])test(`Explicit ${code} response sanitized`,()=>withApp(async({get,state})=>{state.error=error;const r=await get();assert.equal(r.statusCode,status);assert.equal(r.json().error.code,code);assert.ok(!r.body.includes('PRIVATE'));}));
test('Public populated node allowlist strips guard/private fields',()=>withApp(async({get,allocationReport})=>{allocationReport.read=async()=>{const r=await dto();r.nodes=[{allocationId:'000000000000000000000001',parentId:null,nodeKind:'GROUP',name:'Root',status:'ARCHIVED',balance:0,sequence:99,secret:'PRIVATE'}];r.groupCount=1;return r;};const r=await get();assert.equal(r.statusCode,200);assert.deepEqual(Object.keys(r.json().nodes[0]).sort(),['allocationId','parentId','nodeKind','name','status','balance'].sort());assert.ok(!r.body.includes('PRIVATE'));assert.ok(!r.body.includes('sequence'));}));
for(const change of [r=>r.totalLeafBalance=-1,r=>r.hierarchyRevision=1.5,r=>r.scope.kind='OTHER',r=>r.leafCount=1,r=>r.snapshotAt='bad'])test(`Malformed public result fails closed ${change}`,()=>withApp(async({get,allocationReport})=>{allocationReport.read=async()=>{const r=await dto();change(r);return r;};const r=await get();assert.equal(r.statusCode,500);assert.ok(r.json().error.requestId);}));
test('Canonical subtree query is forwarded and scope preserved',()=>withApp(async({get,allocationReport})=>{allocationReport.read=async query=>{assert.deepEqual({...query},{rootAllocationId:'A'.repeat(24)});const r=await dto();r.scope={kind:'SUBTREE',rootAllocationId:'a'.repeat(24)};r.nodes=[{allocationId:'a'.repeat(24),parentId:'b'.repeat(24),nodeKind:'LEAF',name:'Selected',status:'INACTIVE',balance:0}];r.leafCount=1;return r;};const r=await get('?rootAllocationId='+'A'.repeat(24));assert.equal(r.statusCode,200);assert.equal(r.json().scope.rootAllocationId,'a'.repeat(24));}));
test('Mismatched repository scope is rejected',()=>withApp(async({get,allocationReport})=>{allocationReport.read=async()=>dto();const r=await get('?rootAllocationId='+'a'.repeat(24));assert.equal(r.statusCode,500);}));
