import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildBookTransferReview } from '../src/utils/book-transfer-review.js';
import { bookTransferGuard } from '../src/services/book-transfer-access.js';
import { listActiveCashOutAccounts } from '../src/services/cash-out-accounts.js';
const source='507f1f77bcf86cd799439011',destination='507f1f77bcf86cd799439014';
const accounts=[{id:source,status:'ACTIVE'},{id:destination,status:'ACTIVE'}];
const form=()=>({sourceAccountId:source,destinationAccountId:destination,amount:'5000'});
test('Review is immutable, preserves all inputs, and has exactly four posting fields',()=>{
 const input=form(),before=structuredClone(input),review=buildBookTransferReview(input,accounts);
 assert.equal(review.amount,5000);assert.equal(Object.isFrozen(review),true);assert.deepEqual(input,before);
 assert.deepEqual(Object.keys(review).sort(),['sourceAccountId','destinationAccountId','amount','idempotencyKey'].sort());
 input.amount='6000';assert.equal(review.amount,5000);
});
for(const [field,value]of [['sourceAccountId',''],['sourceAccountId','a'.repeat(24)],['destinationAccountId',source],['amount','0'],['amount','1.5']])test(`Review rejects ${field}/${value}`,()=>assert.throws(()=>buildBookTransferReview({...form(),[field]:value},accounts),e=>e.field===field));
test('Unavailable or inactive account catalog blocks review',()=>{
 assert.throws(()=>buildBookTransferReview(form(),[]));
 assert.throws(()=>buildBookTransferReview(form(),[{id:source,status:'INACTIVE'},accounts[1]]));
 assert.throws(()=>buildBookTransferReview(form(),[accounts[0],{id:destination,status:'ARCHIVED'}]));
});
for(const role of ['ADMIN','FINANCE','VIEWER'])test(`Route guard ${role}`,async()=>{
 let restores=0;const result=await bookTransferGuard({isAuthenticated:true,user:{role},restoreSession:async()=>{restores++;}},{fullPath:'/book-transfer'});
 assert.equal(restores,1);assert.deepEqual(result,role==='VIEWER'?{name:'overview'}:true);
});
test('Anonymous route guard preserves login redirect',async()=>assert.deepEqual(await bookTransferGuard({isAuthenticated:false,restoreSession:async()=>{}},{fullPath:'/book-transfer'}),{name:'login',query:{redirect:'/book-transfer'}}));
test('Route and sidebar activate Book Transfer without changing other posting links',()=>{
 const router=readFileSync(new URL('../src/router/index.js',import.meta.url),'utf8'),app=readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');
 assert.match(router,/path: '\/book-transfer'.*name: 'book-transfer'.*component: BookTransferView/);assert.match(router,/beforeEnter: to => bookTransferGuard/);
 assert.match(app,/v-if="auth.canManageAccounts"\s+to="\/book-transfer"/);assert.match(app,/const upcomingMenus = \[\];/);
 for(const route of ['cash-in','cash-out','reallocation'])assert.ok(app.includes(`to="/${route}"`));
});
const account=index=>({id:index.toString(16).padStart(24,'0'),name:`Bank ${index}`,code:`B${index}`,type:'BANK',status:'ACTIVE',version:1,updatedAt:'2026-11-20T01:00:00.000Z'});
async function catalogFetch(fn,run){const original=globalThis.fetch;globalThis.fetch=fn;try{await run();}finally{globalThis.fetch=original;}}
const json=items=>new Response(JSON.stringify({items}),{headers:{'Content-Type':'application/json'}});
test('Reused ACTIVE account loader follows pagination, reads complete catalog and never selects defaults',async()=>{
 const calls=[];
 await catalogFetch(async(url,options)=>{const parsed=new URL(url,'http://localhost');calls.push(parsed.searchParams.get('skip'));assert.equal(parsed.searchParams.get('status'),'ACTIVE');assert.equal(options.method,'GET');assert.equal(options.credentials,'same-origin');return json(calls.length===1?Array.from({length:21},(_,i)=>account(i+1)):[account(21),account(22)]);},async()=>{
  const result=await listActiveCashOutAccounts();assert.equal(result.length,22);assert.equal(new Set(result.map(x=>x.id)).size,22);
  const untouched={sourceAccountId:'',destinationAccountId:'',amount:''};assert.throws(()=>buildBookTransferReview(untouched,result));assert.equal(untouched.sourceAccountId,'');
 });assert.deepEqual(calls,['0','20']);
});
for(const mode of ['duplicate','inactive','malformed'])test(`Reused catalog fails closed for ${mode}`,async()=>{
 const rows=[account(1),account(2)];if(mode==='duplicate')rows[1]=rows[0];if(mode==='inactive')rows[1].status='INACTIVE';if(mode==='malformed')rows[1].id='bad';
 await catalogFetch(async()=>json(rows),async()=>assert.rejects(listActiveCashOutAccounts(),e=>e.code==='INVALID_RESPONSE'));
});
