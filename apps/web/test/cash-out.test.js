import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/services/api.js';
import { CashOutValidationError, normalizeCashOutInput, postCashOut } from '../src/services/cash-out.js';

const input = () => ({ accountId: '507f1f77bcf86cd799439011', allocationId: '507f1f77bcf86cd799439014', amount: 101, transactionAt: '2026-11-13T02:00:00.000Z', description: 'Expense', idempotencyKey: '123e4567-e89b-42d3-a456-426614174000' });
const posted = () => ({ id:'507f1f77bcf86cd799439012', transactionNo:'CO-20261113-EXAMPLE', type:'CASH_OUT', status:'POSTED', amount:101, transactionAt:input().transactionAt, postedAt:'2026-11-13T02:00:01.000Z', description:'Expense', accountId:input().accountId, allocationId:input().allocationId });
async function mockFetch(fetch, run) { const original=globalThis.fetch;globalThis.fetch=fetch;try{return await run();}finally{globalThis.fetch=original;} }
const response=(data,status=201)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});

test('Normalizes six public fields without mutating input; no origin/policy',()=>{
    const source={...input(),accountId:input().accountId.toUpperCase(),allocationId:input().allocationId.toUpperCase(),idempotencyKey:input().idempotencyKey.toUpperCase(),amount:'101',description:'  Expense  '};
    const before=structuredClone(source);assert.deepEqual(normalizeCashOutInput(source),input());assert.deepEqual(source,before);
    assert.equal(normalizeCashOutInput({...input(),description:' '}).description,null);
    const missing=input();delete missing.description;assert.equal(normalizeCashOutInput(missing).description,null);
});
for(const [field,value] of [
    ['accountId','bad'],['allocationId','bad'],['amount',0],['amount',-1],['amount',1.5],['amount',Number.MAX_SAFE_INTEGER+1],
    ['amount','1.000'],['amount','01'],['amount','1e2'],['amount',' 101 '],['amount',true],
    ['transactionAt','2026-02-30T02:00:00.000Z'],['transactionAt','2026-11-13'],['transactionAt','2026-11-13T09:00'],
    ['idempotencyKey','bad'],['description',123],['description','x'.repeat(501)],['origin','MANUAL'],['policyId','forged'],['postedBy','forged'],['balance',1]
])test(`Reject invalid or forged ${field}: ${String(value).slice(0,30)}`,async()=>{
    let calls=0;await mockFetch(async()=>{calls++;},async()=>{await assert.rejects(postCashOut({...input(),[field]:value}),CashOutValidationError);});assert.equal(calls,0);
});
test('Rejects nonplain payloads, nonenumerable fields, symbol fields and getters without evaluating them',()=>{
    for(const payload of [null,[],Object.create(null),new Date()])assert.throws(()=>normalizeCashOutInput(payload),CashOutValidationError);
    let invoked=false;const getter=input();Object.defineProperty(getter,'amount',{enumerable:true,get(){invoked=true;throw new Error();}});
    assert.throws(()=>normalizeCashOutInput(getter),CashOutValidationError);assert.equal(invoked,false);
    const hidden=input();Object.defineProperty(hidden,'amount',{value:101,enumerable:false});assert.throws(()=>normalizeCashOutInput(hidden),CashOutValidationError);
    const symbol=input();symbol[Symbol('forged')]=1;assert.throws(()=>normalizeCashOutInput(symbol),CashOutValidationError);
});
test('POST exact contract uses same-origin API and response allowlist',async()=>{
    let captured;const record=posted();
    await mockFetch(async(url,options)=>{captured={url,options};return response({data:{...record,postedBy:'PRIVATE',requestHash:'PRIVATE',idempotencyKey:'PRIVATE',policyId:'PRIVATE',origin:'PRIVATE'}});},async()=>{
        assert.deepEqual(await postCashOut(input()),record);
    });
    assert.equal(captured.url,'/api/v1/transactions/cash-out');assert.equal(captured.options.method,'POST');assert.equal(captured.options.credentials,'same-origin');assert.equal(captured.options.cache,'no-store');assert.deepEqual(JSON.parse(captured.options.body),input());
});
for(const overrides of [
    {type:'CASH_IN'},{status:'DRAFT'},{id:'bad'},{accountId:'507f1f77bcf86cd799439099'},
    {allocationId:'507f1f77bcf86cd799439099'},{amount:102},{transactionAt:'2026-11-13T02:01:00.000Z'},
    {postedAt:'invalid'},{description:'Different'},{allocationId:undefined},{transactionNo:''}
])test(`Reject malformed/mismatched posted response ${Object.keys(overrides)}`,async()=>{
    await mockFetch(async()=>response({data:{...posted(),...overrides}}),async()=>{
        await assert.rejects(postCashOut(input()),e=>e instanceof ApiError&&e.code==='INVALID_RESPONSE');
    });
});
for(const [status,code]of [[401,'UNAUTHORIZED'],[403,'FORBIDDEN'],[409,'INSUFFICIENT_BALANCE'],[409,'CONFLICT'],[409,'IDEMPOTENCY_CONFLICT'],[503,'COMMIT_OUTCOME_UNKNOWN']])test(`Preserves backend ${status}/${code} without retry`,async()=>{
    let calls=0;await mockFetch(async()=>{calls++;return response({error:{code,message:'Rejected'}},status);},async()=>{
        await assert.rejects(postCashOut(input()),e=>e instanceof ApiError&&e.status===status&&e.code===code);
    });assert.equal(calls,1);
});
test('Network and malformed JSON are propagated as ambiguous candidates without retry',async()=>{
    let calls=0;await mockFetch(async()=>{calls++;throw new TypeError('network');},async()=>{await assert.rejects(postCashOut(input()),TypeError);});assert.equal(calls,1);
    await mockFetch(async()=>new Response('{',{status:201,headers:{'Content-Type':'application/json'}}),async()=>{await assert.rejects(postCashOut(input()),e=>e.code==='INVALID_RESPONSE');});
});
