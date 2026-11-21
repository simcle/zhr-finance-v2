import test from 'node:test';
import assert from 'node:assert/strict';
import { BookTransferValidationError, normalizeBookTransferInput, postBookTransfer } from '../src/services/book-transfer.js';
import { ApiError } from '../src/services/api.js';
const input=()=>({sourceAccountId:'507f1f77bcf86cd799439011',destinationAccountId:'507f1f77bcf86cd799439014',amount:5000,idempotencyKey:'123e4567-e89b-42d3-a456-426614174000'});
const posted=()=>({id:'507f1f77bcf86cd799439020',transactionNo:'BT-20261120-123E4567E89B42D3A456426614174000',type:'BOOK_TRANSFER',status:'POSTED',sourceAccountId:input().sourceAccountId,destinationAccountId:input().destinationAccountId,amount:5000,postedAt:'2026-11-20T01:00:00.000Z'});
async function withFetch(fn,run){const original=globalThis.fetch;globalThis.fetch=fn;try{await run();}finally{globalThis.fetch=original;}}
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
test('Normalizes exactly four fields without modifying the caller',()=>{const original={...input(),sourceAccountId:input().sourceAccountId.toUpperCase(),amount:'5000',idempotencyKey:input().idempotencyKey.toUpperCase()},before=structuredClone(original);assert.deepEqual(normalizeBookTransferInput(original),input());assert.deepEqual(original,before);});
for(const [field,value]of [['sourceAccountId','bad'],['destinationAccountId','bad'],['destinationAccountId',input().sourceAccountId],['amount',0],['amount',-1],['amount',1.5],['amount',true],['amount',Number.MAX_SAFE_INTEGER+1],['amount','1e3'],['amount','5,000'],['amount','05000'],['amount',' 5000'],['idempotencyKey','bad'],['transactionAt','2026-11-20T01:00:00.000Z'],['description','forged'],['allocationId','forged'],['policyId','forged'],['postedBy','forged'],['balance',100],['expectedVersion',999]])test(`Reject invalid/forged ${field} ${value}`,async()=>{
 let calls=0;await withFetch(async()=>{calls++;},async()=>assert.rejects(postBookTransfer({...input(),[field]:value}),BookTransferValidationError));assert.equal(calls,0);
});
test('Rejects nonplain input, getters, symbols and hidden fields before access',()=>{
 for(const v of [null,[],new Date(),Object.create(null)])assert.throws(()=>normalizeBookTransferInput(v));
 let accessed=false;const getter=input();Object.defineProperty(getter,'amount',{enumerable:true,get(){accessed=true;return 5000;}});assert.throws(()=>normalizeBookTransferInput(getter));assert.equal(accessed,false);
 const symbol=input();symbol[Symbol('injection')]=true;assert.throws(()=>normalizeBookTransferInput(symbol));
 const hidden=input();Object.defineProperty(hidden,'amount',{enumerable:false});assert.throws(()=>normalizeBookTransferInput(hidden));
});
test('HTTP 200 initial and replay parse the actual transaction envelope with a public allowlist',async()=>{
 let calls=0;await withFetch(async(url,options)=>{calls++;assert.equal(url,'/api/v1/transactions/book-transfers');assert.equal(options.method,'POST');assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.deepEqual(JSON.parse(options.body),input());return response({transaction:{...posted(),postedBy:'PRIVATE',idempotencyKey:'PRIVATE',requestHash:'PRIVATE'}});},async()=>{assert.deepEqual(await postBookTransfer(input()),posted());assert.deepEqual(await postBookTransfer(input()),posted());});assert.equal(calls,2);
});
for(const changes of [{type:'CASH_OUT'},{status:'DRAFT'},{id:'bad'},{transactionNo:'bad'},{postedAt:'2026-02-30T00:00:00.000Z'},{amount:5001},{sourceAccountId:input().destinationAccountId},{destinationAccountId:input().sourceAccountId}])test(`Malformed HTTP success stays ambiguous: ${Object.keys(changes)}`,async()=>{
 await withFetch(async()=>response({transaction:{...posted(),...changes}}),async()=>assert.rejects(postBookTransfer(input()),e=>e instanceof ApiError&&e.code==='INVALID_RESPONSE'));
});
test('Cash Out-style data envelope is rejected',async()=>{await withFetch(async()=>response({data:posted()}),async()=>assert.rejects(postBookTransfer(input()),e=>e.code==='INVALID_RESPONSE'));});
for(const [status,code]of [[400,'VALIDATION_ERROR'],[401,'UNAUTHORIZED'],[403,'FORBIDDEN'],[409,'INSUFFICIENT_BALANCE'],[409,'IDEMPOTENCY_CONFLICT'],[409,'CONFLICT'],[503,'POSTING_OUTCOME_UNKNOWN'],[500,'INTERNAL_ERROR']])test(`Preserve ${status}/${code} without automatic retry`,async()=>{
 let calls=0;await withFetch(async()=>{calls++;return response({error:{code,message:'Rejected'}},status);},async()=>assert.rejects(postBookTransfer(input()),e=>e.status===status&&e.code===code));assert.equal(calls,1);
});
test('Network and invalid JSON failures do not cause automatic replay',async()=>{
 let calls=0;await withFetch(async()=>{calls++;throw new TypeError('network');},async()=>assert.rejects(postBookTransfer(input()),TypeError));assert.equal(calls,1);
 await withFetch(async()=>new Response('{',{headers:{'Content-Type':'application/json'}}),async()=>assert.rejects(postBookTransfer(input()),e=>e.code==='INVALID_RESPONSE'));
});
