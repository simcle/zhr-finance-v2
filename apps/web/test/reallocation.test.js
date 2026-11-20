import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/services/api.js';
import { ReallocationValidationError, normalizeReallocationInput, postReallocation } from '../src/services/reallocation.js';

const input = () => ({ sourceAllocationId: '507f1f77bcf86cd799439011', destinationAllocationId: '507f1f77bcf86cd799439014', amount: 101, transactionAt: '2026-11-13T02:00:00.000Z', description: 'Expense', idempotencyKey: '123e4567-e89b-42d3-a456-426614174000' });
const posted = () => ({ id:'507f1f77bcf86cd799439012', transactionNo:'CO-20261113-EXAMPLE', type:'ALLOCATION_REALLOCATION', status:'POSTED', amount:101, transactionAt:input().transactionAt, postedAt:'2026-11-13T02:00:01.000Z', description:'Expense', sourceAllocationId:input().sourceAllocationId, destinationAllocationId:input().destinationAllocationId });
async function mockFetch(fetch, run) { const original=globalThis.fetch;globalThis.fetch=fetch;try{return await run();}finally{globalThis.fetch=original;} }
const response=(data,status=201)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});

test('Normalizes six public fields without mutating input; no origin/policy',()=>{
    const source={...input(),sourceAllocationId:input().sourceAllocationId.toUpperCase(),destinationAllocationId:input().destinationAllocationId.toUpperCase(),idempotencyKey:input().idempotencyKey.toUpperCase(),amount:'101',description:'  Expense  '};
    const before=structuredClone(source);assert.deepEqual(normalizeReallocationInput(source),input());assert.deepEqual(source,before);
    assert.equal(normalizeReallocationInput({...input(),description:' '}).description,null);
    const missing=input();delete missing.description;assert.equal(normalizeReallocationInput(missing).description,null);
});
for(const [field,value] of [
    ['sourceAllocationId','bad'],['destinationAllocationId','bad'],['amount',0],['amount',-1],['amount',1.5],['amount',Number.MAX_SAFE_INTEGER+1],
    ['amount','1.000'],['amount','01'],['amount','1e2'],['amount',' 101 '],['amount',true],
    ['transactionAt','2026-02-30T02:00:00.000Z'],['transactionAt','2026-11-13'],['transactionAt','2026-11-13T09:00'],
    ['idempotencyKey','bad'],['description',123],['description','x'.repeat(501)],['origin','MANUAL'],['policyId','forged'],['postedBy','forged'],['balance',1]
])test(`Reject invalid or forged ${field}: ${String(value).slice(0,30)}`,async()=>{
    let calls=0;await mockFetch(async()=>{calls++;},async()=>{await assert.rejects(postReallocation({...input(),[field]:value}),ReallocationValidationError);});assert.equal(calls,0);
});
test('Rejects nonplain payloads, nonenumerable fields, symbol fields and getters without evaluating them',()=>{
    for(const payload of [null,[],Object.create(null),new Date()])assert.throws(()=>normalizeReallocationInput(payload),ReallocationValidationError);
    let invoked=false;const getter=input();Object.defineProperty(getter,'amount',{enumerable:true,get(){invoked=true;throw new Error();}});
    assert.throws(()=>normalizeReallocationInput(getter),ReallocationValidationError);assert.equal(invoked,false);
    const hidden=input();Object.defineProperty(hidden,'amount',{value:101,enumerable:false});assert.throws(()=>normalizeReallocationInput(hidden),ReallocationValidationError);
    const symbol=input();symbol[Symbol('forged')]=1;assert.throws(()=>normalizeReallocationInput(symbol),ReallocationValidationError);
});
test('POST exact contract uses same-origin API and response allowlist',async()=>{
    let captured;const record=posted();
    await mockFetch(async(url,options)=>{captured={url,options};return response({data:{...record,postedBy:'PRIVATE',requestHash:'PRIVATE',idempotencyKey:'PRIVATE',policyId:'PRIVATE',origin:'PRIVATE'}});},async()=>{
        assert.deepEqual(await postReallocation(input()),record);
    });
    assert.equal(captured.url,'/api/v1/transactions/reallocation');assert.equal(captured.options.method,'POST');assert.equal(captured.options.credentials,'same-origin');assert.equal(captured.options.cache,'no-store');assert.deepEqual(JSON.parse(captured.options.body),input());
});
for(const overrides of [
    {type:'CASH_IN'},{status:'DRAFT'},{id:'bad'},{sourceAllocationId:'507f1f77bcf86cd799439099'},
    {destinationAllocationId:'507f1f77bcf86cd799439099'},{amount:102},{transactionAt:'2026-11-13T02:01:00.000Z'},
    {postedAt:'invalid'},{description:'Different'},{destinationAllocationId:undefined},{transactionNo:''}
])test(`Reject malformed/mismatched posted response ${Object.keys(overrides)}`,async()=>{
    await mockFetch(async()=>response({data:{...posted(),...overrides}}),async()=>{
        await assert.rejects(postReallocation(input()),e=>e instanceof ApiError&&e.code==='INVALID_RESPONSE');
    });
});
for(const [status,code]of [[401,'UNAUTHORIZED'],[403,'FORBIDDEN'],[409,'INSUFFICIENT_BALANCE'],[409,'CONFLICT'],[409,'IDEMPOTENCY_CONFLICT'],[503,'COMMIT_OUTCOME_UNKNOWN']])test(`Preserves backend ${status}/${code} without retry`,async()=>{
    let calls=0;await mockFetch(async()=>{calls++;return response({error:{code,message:'Rejected'}},status);},async()=>{
        await assert.rejects(postReallocation(input()),e=>e instanceof ApiError&&e.status===status&&e.code===code);
    });assert.equal(calls,1);
});
test('Network and malformed JSON are propagated as ambiguous candidates without retry',async()=>{
    let calls=0;await mockFetch(async()=>{calls++;throw new TypeError('network');},async()=>{await assert.rejects(postReallocation(input()),TypeError);});assert.equal(calls,1);
    await mockFetch(async()=>new Response('{',{status:201,headers:{'Content-Type':'application/json'}}),async()=>{await assert.rejects(postReallocation(input()),e=>e.code==='INVALID_RESPONSE');});
});
for (const field of ['accountId','allocationId','expectedSequence','hierarchyRevision','ledger']) test(`Reject unsupported posting field ${field} before dispatch`, async () => {
    let calls=0;
    await mockFetch(async()=>{calls++;},async()=>{await assert.rejects(postReallocation({...input(),[field]:'forged'}),ReallocationValidationError);});
    assert.equal(calls,0);
});
test('Equal source/destination including case variants is rejected before HTTP', async () => {
    let calls=0;
    await mockFetch(async()=>{calls++;},async()=>{await assert.rejects(postReallocation({...input(),destinationAllocationId:input().sourceAllocationId.toUpperCase()}),e=>e.field==='destinationAllocationId');});
    assert.equal(calls,0);
});
test('HTTP 500 preserves backend code without resubmission', async () => {
    let calls=0;
    await mockFetch(async()=>{calls++;return response({error:{code:'INTERNAL_ERROR',message:'Internal error'}},500);},async()=>{
        await assert.rejects(postReallocation(input()),e=>e.status===500&&e.code==='INTERNAL_ERROR');
    });assert.equal(calls,1);
});
