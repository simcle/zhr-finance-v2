import test from 'node:test';
import assert from 'node:assert/strict';
import {recognizeTransactionNumber} from '@zhr-finance/contracts';
import {ApiError} from '../src/services/api.js';
import {postBookTransfer} from '../src/services/book-transfer.js';
import {transactionNumberErrorMessage} from '../src/services/transaction-number-errors.js';
import {createCashInRecovery} from '../src/services/cash-in-recovery.js';
import {createCashOutRecovery} from '../src/services/cash-out-recovery.js';
import {createBookTransferRecovery} from '../src/services/book-transfer-recovery.js';
import {createReallocationRecovery} from '../src/services/reallocation-recovery.js';
import {createRevisionRecovery} from '../src/services/cash-in-revision-recovery.js';
import {createCashOutRevisionRecovery} from '../src/services/cash-out-revision-recovery.js';
import * as ci from '../test-support/cash-in-revision-fixture.js';
import * as co from '../test-support/cash-out-revision-fixture.js';
const actor=ci.ids.actor,id='507f1f77bcf86cd799439011',other='507f1f77bcf86cd799439014',key=ci.key;
const codes=[[409,'TRANSACTION_NUMBER_EXHAUSTED'],[503,'TRANSACTION_NUMBER_NOT_READY'],[503,'TRANSACTION_NUMBER_BUSY']];
const base={amount:100,transactionAt:'2026-11-01T03:00:00.000Z',description:null,idempotencyKey:key};
const ordinary=[
 {name:'CI',factory:createCashInRecovery,postName:'postCashIn',payload:{accountId:id,...base}},
 {name:'CO',factory:createCashOutRecovery,postName:'postCashOut',payload:{accountId:id,allocationId:other,...base}},
 {name:'BT',factory:createBookTransferRecovery,postName:'postBookTransfer',payload:{sourceAccountId:id,destinationAccountId:other,amount:100,idempotencyKey:key}},
 {name:'RA',factory:createReallocationRecovery,postName:'postReallocation',payload:{sourceAllocationId:id,destinationAllocationId:other,...base}}
];
function make(config,{storage=ci.memoryStorage(),userId=actor,post=async()=>({id:other}),isCurrent=()=>true}={}){
 const calls=[],navigation=[];const deps={userId,storage,isCurrent,navigate:async q=>{navigation.push(q);}};
 const run=async payload=>{calls.push(structuredClone(payload));return post(payload);};
 if(config.postName)deps[config.postName]=run;else deps.post=run;
 const recovery=config.factory(deps);return{...recovery,calls,navigation,storage};
}
const revisions=[
 {name:'CIR',factory:createRevisionRecovery,payload:{...ci.intent,idempotencyKey:key},receipt:()=>({...ci.receipt,replayed:true})},
 {name:'COR',factory:createCashOutRevisionRecovery,payload:{...co.intent,idempotencyKey:key},receipt:()=>({...co.receipt,replayed:true})}
];
const btInput=ordinary[2].payload,btRecord=number=>({id:other,type:'BOOK_TRANSFER',status:'POSTED',transactionNo:number,postedAt:'2026-12-06T03:00:00.000Z',
 sourceAccountId:id,destinationAccountId:other,amount:100});
async function responseTest(record,run){const original=globalThis.fetch;let requests=0;globalThis.fetch=async(url,options)=>{requests++;assert.equal(options.credentials,'same-origin');assert.deepEqual(JSON.parse(options.body),btInput);return new Response(JSON.stringify({transaction:record}),{headers:{'content-type':'application/json'}});};
 try{await run();assert.equal(requests,1);}finally{globalThis.fetch=original;}}
for(const number of ['BT-20261206-000001','BT-20261206-999999','BT-20240229-000001','BT-20261206-123E4567E89B42D3A456426614174000'])test('BT exact accepted number '+number,()=>responseTest(btRecord(number),async()=>assert.equal((await postBookTransfer(btInput)).transactionNo,number)));
for(const number of ['CI-20261206-000001','BT-20260229-000001','BT-20260230-000001','BT-09991231-000001','BT-20261301-000001','BT-20261206-000000','BT-20261206-1000000','BT-20261206-00001','BT-20261206-00000A','BT-20261206-０００００１','BT-20261206-000001\n','',null,undefined])test('BT malformed short reference '+String(number),()=>responseTest(btRecord(number),async()=>assert.rejects(postBookTransfer(btInput),{code:'INVALID_RESPONSE'})));
for(const [field,value]of [['type','CASH_OUT'],['amount',101],['sourceAccountId',other],['status','DRAFT'],['postedAt','2026-02-30T00:00:00.000Z']])test('BT other validation remains strict '+field,()=>responseTest({...btRecord('BT-20261206-000001'),[field]:value},async()=>assert.rejects(postBookTransfer(btInput),{code:'INVALID_RESPONSE'})));
test('BT retains prior legacy boundary without imposing new historical calendar constraints',()=>responseTest(btRecord('BT-00000000-123E4567E89B42D3A456426614174000'),async()=>assert.equal((await postBookTransfer(btInput)).transactionNo,'BT-00000000-123E4567E89B42D3A456426614174000')));
for(const [type,prefix,legacy]of [['CASH_IN','CI','CI'],['CASH_OUT','CO','CO'],['BOOK_TRANSFER','BT','BT'],['ALLOCATION_REALLOCATION','RA','AR'],['CASH_IN_REVERSAL','CIR','CIR'],['CASH_OUT_REVERSAL','COR','COR']])test('Browser entrypoint recognizes mixed '+type,()=>{
 assert.equal(recognizeTransactionNumber(prefix+'-20261206-000001',type).format,'short');
 assert.equal(recognizeTransactionNumber(legacy+'-20261206-123E4567E89B42D3A456426614174000',type).format,'legacy');
});
for(const config of ordinary){
 for(const[status,code]of codes)test(config.name+' initial numbering '+code+' retains frozen exact intent',async()=>{
  const r=make(config,{post:async()=>{throw new ApiError(status,code,'PRIVATE DB STACK');}});assert.equal(r.prepare(config.payload),true);const before=[...r.storage.data].filter(([k])=>!k.endsWith(':guard'));
  const result=await r.send();assert.equal(result.rejected,false);assert.deepEqual(r.state.pending,config.payload);assert.ok(Object.isFrozen(r.state.pending));assert.deepEqual([...r.storage.data].filter(([k])=>!k.endsWith(':guard')),before);
  assert.equal(r.prepare({...config.payload,amount:101}),false);assert.equal(r.calls.length,1);assert.match(r.state.message,/penomoran|Nomor transaksi/i);assert.ok(!r.state.message.includes('PRIVATE'));
 });
 for(const[status,code]of [...codes,[0,'NETWORK'],[502,'INVALID_RESPONSE']])test(config.name+' uncertain/remount -> '+code+' -> explicit replay uses same key',async()=>{
  const storage=ci.memoryStorage();let phase=0;const post=async()=>{if(phase===0)throw Error('lost response');if(phase===1)throw status?new ApiError(status,code,'PRIVATE'):Error('network');return{id:other,transactionNo:config.name+'-20261206-000001'};};
  const old=make(config,{storage,post});old.prepare(config.payload);await old.send();phase=1;const restored=make(config,{storage,post});restored.restore();assert.equal(restored.calls.length,0);await restored.send();assert.deepEqual(restored.state.pending,config.payload);
  phase=2;await restored.send();assert.deepEqual(restored.calls,[config.payload,config.payload]);assert.equal(restored.state.pending,null);assert.equal(storage.data.size,0);assert.equal(restored.navigation.length,1);
 });
 test(config.name+' unrelated definitive conflict retains existing rejection behavior',async()=>{const r=make(config,{post:async()=>{throw new ApiError(409,'CONFLICT','Private');}});r.prepare(config.payload);assert.equal((await r.send()).rejected,true);assert.equal(r.state.pending,null);});
 test(config.name+' numbering error does not delete newer stored pending intent',async()=>{let reject;const r=make(config,{post:()=>new Promise((_resolve,no)=>reject=no)});r.prepare(config.payload);const sending=r.send();const storageKey=[...r.storage.data.keys()].find(k=>!k.endsWith(':guard')),newer={...config.payload,amount:101};
  r.storage.setItem(storageKey,JSON.stringify({userId:actor,payload:newer}));const before=[...r.storage.data];reject(new ApiError(409,'TRANSACTION_NUMBER_EXHAUSTED','Private'));await sending;assert.deepEqual(JSON.parse(r.storage.getItem(storageKey)).payload,newer);assert.deepEqual([...r.storage.data],before);
 });
}
for(const config of revisions){
 for(const[status,code]of codes)test(config.name+' initial '+code+' preserves existing definitive/uncertain distinction',async()=>{
  const r=make(config,{post:async()=>{throw new ApiError(status,code,'PRIVATE');}});r.prepare(config.payload);const result=await r.send();assert.equal(result.rejected,status===409);assert.equal(r.state.pending===null,status===409);assert.ok(!r.state.message.includes('PRIVATE'));assert.match(r.state.message,/penomoran|Nomor transaksi/i);
 });
 for(const[status,code]of [...codes,[0,'NETWORK'],[502,'INVALID_RESPONSE']])test(config.name+' uncertain -> '+code+' never clears key; remount explicit replay',async()=>{
  const storage=ci.memoryStorage();let phase=0;const post=async()=>{if(phase===0)throw Error('lost');if(phase===1)throw status?new ApiError(status,code,'PRIVATE'):Error('network');return config.receipt();};
  const first=make(config,{storage,post});first.prepare(config.payload);await first.send();phase=1;const r=make(config,{storage,post});r.restore();assert.equal(r.state.uncertain,true);await r.send();assert.deepEqual(r.state.pending,config.payload);assert.equal(r.state.uncertain,true);assert.equal(r.prepare({...config.payload,reason:'Changed'}),false);
  phase=2;await r.send();assert.equal(r.state.pending,null);assert.equal(storage.data.size,0);assert.deepEqual(r.calls,[config.payload,config.payload]);assert.equal(r.state.receipt.replayed,true);
 });
 test(config.name+' obsolete numbering response preserves newer operation ownership',async()=>{let reject;const storage=ci.memoryStorage(),r=make(config,{storage,post:()=>new Promise((_ok,no)=>reject=no)});r.prepare(config.payload);const pending=r.send();
  const keyName=[...storage.data.keys()].find(k=>!k.endsWith(':guard')),saved=JSON.parse(storage.getItem(keyName));saved.intent={...config.payload,reason:'Newer'};storage.setItem(keyName,JSON.stringify(saved));const before=[...storage.data];
  reject(new ApiError(409,'TRANSACTION_NUMBER_EXHAUSTED','Private'));await pending;assert.deepEqual([...storage.data],before);
 });
}
test('Different actors and CI/CO recovery namespaces never restore or clear each other',async()=>{
 const storage=ci.memoryStorage();for(const config of [...ordinary,...revisions]){const r=make(config,{storage});r.prepare(config.payload);const otherUser=make(config,{storage,userId:'507f1f77bcf86cd799439099'});otherUser.restore();assert.equal(otherUser.state.pending,null);}
 const before=[...storage.data];const r=make(revisions[0],{storage,post:async()=>{throw new ApiError(503,'TRANSACTION_NUMBER_NOT_READY','private');}});r.restore();await r.send();
 for(const[k,v]of before.filter(([k])=>k.includes('cash-out')))assert.equal(storage.getItem(k),v);
});
for(const[status,code]of [[409,'CONFLICT'],[503,'REVISION_NOT_READY'],[400,'TRANSACTION_NUMBER_EXHAUSTED'],[409,'TRANSACTION_NUMBER_BUSY'],[500,'TRANSACTION_NUMBER_NOT_READY']])test('Unrelated status/code is not broadly reclassified '+status+'/'+code,()=>assert.equal(transactionNumberErrorMessage(new ApiError(status,code,'PRIVATE')),null));
test('Untrusted lookalike error cannot expose a numbering message',()=>assert.equal(transactionNumberErrorMessage({status:409,code:'TRANSACTION_NUMBER_EXHAUSTED'}),null));
