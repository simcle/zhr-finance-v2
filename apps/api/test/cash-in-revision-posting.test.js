import test from 'node:test';
import assert from 'node:assert/strict';
import {ObjectId} from 'mongodb';
import {randomUUID} from 'node:crypto';
import {CashInRevisionService,normalizeRevisionIntent,revisionIntentHash} from '../src/modules/transactions/cash-in-revision-service.js';
import {revisionWritesEnabled,assertRevisionIndexes,REVISION_INDEXES} from '../src/modules/transactions/cash-in-revision-indexes.js';
import {normalizeAllocationBalanceMovement,normalizeAllocationReversalMovement,applyAllocationReversalMovement} from '../src/modules/allocations/allocation-balance-domain.js';
import {createApp} from '../src/app.js';
const sourceId=new ObjectId(),actor=new ObjectId(),key=randomUUID(),origin='https://revision.example.invalid';
const principal={_id:actor,role:'ADMIN',status:'ACTIVE'};
const intent=(changes={})=>({sourceId,operation:'CORRECT_CASH_IN',input:{reason:' Correct amount ',correctedAmount:90,idempotencyKey:key},...changes});
test('New writer flag defaults false and rejects ambiguous configuration',()=>{assert.equal(revisionWritesEnabled({}),false);assert.equal(revisionWritesEnabled({CASH_IN_REVISION_WRITES_ENABLED:'true'}),true);for(const value of ['1','yes','TRUE','',true])assert.throws(()=>revisionWritesEnabled({CASH_IN_REVISION_WRITES_ENABLED:value}));});
test('Command normalization isolates key from planner semantics and hashes stable exact intent',()=>{const a=normalizeRevisionIntent(intent()),b=normalizeRevisionIntent({...intent(),input:{...intent().input,reason:'Correct amount',idempotencyKey:key.toUpperCase()}});assert.deepEqual(a,b);assert.equal(a.reason,'Correct amount');assert.equal(revisionIntentHash(sourceId,a),revisionIntentHash(sourceId,b));});
for(const field of ['reason','correctedAmount','sourceId','operation'])test('Operation hash separates '+field,()=>{const a=normalizeRevisionIntent(intent()),b={...a};let source=sourceId;if(field==='sourceId')source=new ObjectId();else if(field==='operation')b.operation='REVERSE_CASH_IN';else b[field]=field==='reason'?'Other':80;assert.notEqual(revisionIntentHash(sourceId,a),revisionIntentHash(source,b));});
for(const change of [q=>q.input.reason=' ',q=>q.input.reason='x'.repeat(501),q=>q.input.correctedAmount=0,q=>q.input.correctedAmount=1.5,q=>q.input.correctedAmount='90',q=>q.input.correctedAmount=Number.MAX_SAFE_INTEGER+1,q=>q.input.idempotencyKey='bad',q=>q.input.policyId='forged',q=>q.input.actorId=actor,q=>q.input.balance=10,q=>q.sourceId=String(sourceId)])test('Strict revision request rejects '+change,()=>{const q=intent();q.input={...q.input};change(q);assert.throws(()=>normalizeRevisionIntent(q),error=>error.code==='VALIDATION_ERROR');});
const catalog=()=>({collection:name=>({listIndexes:()=>({toArray:async()=>REVISION_INDEXES.filter(spec=>spec.collection===name).map(spec=>({...spec,unique:true}))})})});
test('Required exact unique/partial indexes are verified without provisioning',async()=>{await assertRevisionIndexes(catalog());});
for(const property of ['missing','unique','key','partialFilterExpression','sparse','hidden','collation'])test('Writer readiness rejects incorrect index '+property,async()=>{const database=catalog(),original=database.collection;database.collection=name=>{const c=original(name);return {listIndexes:()=>({toArray:async()=>{const rows=await c.listIndexes().toArray();if(name==='financial_transactions'){const index=rows.find(row=>row.name==='uq_cash_in_revision_source');if(property==='missing')return rows.filter(row=>row!==index);index[property]=property==='unique'?false:property==='key'?{different:1}:property==='partialFilterExpression'?{}:property==='collation'?{locale:'en'}:true;}return rows;}})};};await assert.rejects(assertRevisionIndexes(database),error=>error.code==='REVISION_NOT_READY');});
const disabled=new CashInRevisionService({client:{db:()=>({collection:()=>({})})},databaseName:'mock'});
test('Disabled writer never creates a session or reads/writes financial data',async()=>{await disabled.initialize();await assert.rejects(disabled.execute({principal,...intent()}),error=>error.code==='REVISION_NOT_READY');});
for(const role of ['FINANCE','VIEWER',null])test('Service denies non-ADMIN '+role,async()=>await assert.rejects(disabled.execute({principal:{...principal,role},...intent()}),error=>error.code==='FORBIDDEN'));
test('Dedicated reversal OUT validates all existing guard rules without enabling old workflow',()=>{const allocationId=new ObjectId(),movement={allocationId,transactionId:sourceId,transactionType:'CASH_IN_REVERSAL',entryNo:1,direction:'OUT',amount:10};assert.throws(()=>normalizeAllocationBalanceMovement(movement));assert.equal(normalizeAllocationReversalMovement(movement).transactionType,'CASH_IN_REVERSAL');assert.throws(()=>normalizeAllocationReversalMovement({...movement,direction:'IN'}));const input={movement,node:{_id:allocationId,nodeKind:'LEAF',status:'ACTIVE'},currentBalance:{allocationId,balance:10,sequence:1}};assert.equal(applyAllocationReversalMovement(input).balanceAfter,0);for(const changes of [{amount:11},{amount:0},{amount:-1},{amount:1.5}])assert.throws(()=>applyAllocationReversalMovement({...input,movement:{...movement,...changes}}));assert.throws(()=>applyAllocationReversalMovement({...input,node:{...input.node,status:'INACTIVE'}}));});
async function withApp(role,run,{enabled=true}={}){
 let calls=0;const receipt={operation:'REVERSE_CASH_IN',originalTransactionId:String(sourceId),reversalTransactionId:String(new ObjectId()),replacementTransactionId:null,
    originalAmount:100,correctedAmount:null,netChange:-100,reason:'Reason',postedBy:String(actor),postedAt:'2027-01-01T00:00:00.000Z',resolutionState:'REVERSED',replayed:false,requestHash:'PRIVATE'};
 const preview={...receipt,policyId:String(new ObjectId()),policyVersion:1,snapshotAt:receipt.postedAt,accountImpact:{accountId:String(new ObjectId()),balanceBefore:100,replacementCredit:0,reversalDebit:100,balanceAfter:0},allocationImpacts:[{allocationId:String(new ObjectId()),balanceBefore:100,replacementCredit:0,reversalDebit:100,balanceAfter:0}],canCommit:true};
 const service={execute:async()=>{calls++;return receipt;},preview:async()=>{calls++;return preview;}};
 const app=createApp({...(enabled?{cashInRevisions:service}:{}),auth:{users:{findById:async()=>({...principal,role})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'r'.repeat(64),cookieName:'tr04_test',allowedOrigin:origin}}});
 try{await app.ready();const token=app.jwt.sign({sub:String(actor),jti:'a'.repeat(64)});await run({app,headers:{cookie:'tr04_test='+token,origin},calls:()=>calls,service,receipt,preview});}finally{await app.close();}
}
for(const role of ['ADMIN','FINANCE','VIEWER'])test('New HTTP routes enforce ADMIN-only '+role,async()=>withApp(role,async({app,headers,calls})=>{const response=await app.inject({method:'POST',url:`/api/v1/transactions/${sourceId}/reversal`,headers,payload:{reason:'Reason',idempotencyKey:key}});assert.equal(response.statusCode,role==='ADMIN'?200:403);assert.equal(response.headers['cache-control'],'no-store');assert.equal(calls(),role==='ADMIN'?1:0);assert.ok(!response.body.includes('PRIVATE'));}));
test('Anonymous and wrong Origin cannot reach financial service',async()=>withApp('ADMIN',async({app,headers,calls})=>{for(const h of [{origin},{...headers,origin:'https://other.invalid'}]){const r=await app.inject({method:'POST',url:`/api/v1/transactions/${sourceId}/reversal`,headers:h,payload:{reason:'Reason',idempotencyKey:key}});assert.equal(r.statusCode,h.cookie?403:401);}assert.equal(calls(),0);}));
test('Disabled server wiring exposes no revision execution endpoint',async()=>withApp('ADMIN',async({app,headers,calls})=>{const r=await app.inject({method:'POST',url:`/api/v1/transactions/${sourceId}/reversal`,headers,payload:{reason:'Reason',idempotencyKey:key}});assert.equal(r.statusCode,404);assert.equal(calls(),0);},{enabled:false}));
test('Preview request cannot carry an operation key or forged fields',async()=>withApp('ADMIN',async({app,headers,calls})=>{const r=await app.inject({method:'POST',url:`/api/v1/transactions/${sourceId}/reversal/preview`,headers,payload:{reason:'Reason',idempotencyKey:key}});assert.equal(r.statusCode,400);assert.equal(calls(),0);const p=await app.inject({method:'POST',url:`/api/v1/transactions/${sourceId}/reversal/preview`,headers,payload:{reason:'Reason'}});assert.equal(p.statusCode,200);assert.equal(p.json().data.canCommit,true);assert.ok(!p.body.includes('PRIVATE'));}));

for (const route of ['reversal', 'reversal/preview', 'correction', 'correction/preview']) {
    for (const role of ['ADMIN', 'FINANCE', 'VIEWER']) test(`${route} enforces role ${role}`, async () => withApp(role, async ({app, headers, calls, service, receipt, preview}) => {
        const correct = route.startsWith('correction'), isPreview = route.endsWith('/preview');
        if (correct) for (const value of [receipt, preview]) {
            Object.assign(value, {operation: 'CORRECT_CASH_IN', correctedAmount: 90, netChange: -10, replacementTransactionId: String(new ObjectId()), resolutionState: 'CORRECTED'});
            if (value.accountImpact) {
                for (const impact of [value.accountImpact, ...value.allocationImpacts]) Object.assign(impact, {replacementCredit: 90, balanceAfter: 90});
            }
        }
        const response = await app.inject({method: 'POST', url: `/api/v1/transactions/${sourceId}/${route}`, headers, payload: {reason: 'Reason', ...(correct ? {correctedAmount: 90} : {}), ...(isPreview ? {} : {idempotencyKey: key})}});
        assert.equal(response.statusCode, role === 'ADMIN' ? 200 : 403);
        assert.equal(response.headers['cache-control'], 'no-store');
        assert.equal(calls(), role === 'ADMIN' ? 1 : 0);
        assert.ok(!response.body.includes('PRIVATE'));
    }));
}
for (const [code, expected, publicCode] of [
    ['VALIDATION_ERROR', 400, 'VALIDATION_ERROR'], ['NOT_FOUND', 404, 'NOT_FOUND'],
    ['NOT_ELIGIBLE', 409, 'CONFLICT'], ['ALREADY_COMPENSATED', 409, 'CONFLICT'],
    ['BALANCE_OVERFLOW', 409, 'CONFLICT'], ['INSUFFICIENT_BALANCE', 409, 'INSUFFICIENT_BALANCE'],
    ['IDEMPOTENCY_CONFLICT', 409, 'IDEMPOTENCY_CONFLICT'], ['DATA_INVALID', 500, 'INTERNAL_ERROR'],
    ['REVISION_NOT_READY', 503, 'INTERNAL_ERROR'], ['COMMIT_OUTCOME_UNKNOWN', 503, 'COMMIT_OUTCOME_UNKNOWN']
]) test(`Sanitized HTTP mapping ${code}`, async () => withApp('ADMIN', async ({app, headers, service}) => {
    service.execute = async () => {throw Object.assign(Error('PRIVATE database details'), {code});};
    const response = await app.inject({method: 'POST', url: `/api/v1/transactions/${sourceId}/reversal`, headers, payload: {reason: 'Reason', idempotencyKey: key}});
    assert.equal(response.statusCode, expected);
    assert.equal(response.json().error.code, publicCode);
    assert.ok(!response.body.includes('PRIVATE'));
    assert.equal(response.headers['cache-control'], 'no-store');
}));
test('Malformed output fails closed instead of exposing an unvalidated receipt', async () => withApp('ADMIN', async ({app, headers, receipt}) => {
    receipt.netChange = 42;
    const response = await app.inject({method: 'POST', url: `/api/v1/transactions/${sourceId}/reversal`, headers, payload: {reason: 'Reason', idempotencyKey: key}});
    assert.equal(response.statusCode, 500);
    assert.equal(response.json().error.code, 'INTERNAL_ERROR');
}));
test('Expired or invalid cookie is rejected without reaching the financial service', async () => withApp('ADMIN', async ({app, headers, calls}) => {
    const response = await app.inject({method: 'POST', url: `/api/v1/transactions/${sourceId}/reversal`, headers: {...headers, cookie: 'tr04_test=invalid'}, payload: {reason: 'Reason', idempotencyKey: key}});
    assert.equal(response.statusCode, 401);
    assert.equal(calls(), 0);
}));

for (const failingAnchor of ['original', 'replacement']) test('Pre-commit readability rejects a budget failure at '+failingAnchor, async()=>{
    const {cashInRevisionFixture}=await import('../test-support/cash-in-revision-fixtures.js');
    const fixture=cashInRevisionFixture(), root=fixture.reversal;
    const hash=revisionIntentHash(fixture.original._id,{operation:root.operation,reason:root.reason,correctedAmount:fixture.replacement.amount});root.requestHash=hash;
    const failure=Object.assign(Error('Bounded endpoint read rejected'),{code:'REVISION_DATA_INVALID'}),seen=[];
    const service=new CashInRevisionService({client:{db:()=>({collection:()=>({})})},databaseName:'unit-only',repository:{component:async record=>{seen.push(String(record._id));if(record===fixture[failingAnchor])throw failure;return {records:fixture.records};}}});
    await assert.rejects(service.receipt(root,hash,{},false,{verifyPublicReads:true}),error=>error===failure);
    assert.equal(seen[0],String(root._id));assert.ok(seen.includes(String(fixture[failingAnchor]._id)));
});
test('Pre-commit checks both public endpoints while preserving the exact receipt DTO',async()=>{
    const {cashInRevisionFixture}=await import('../test-support/cash-in-revision-fixtures.js');const fixture=cashInRevisionFixture(),root=fixture.reversal,seen=[];
    const hash=revisionIntentHash(fixture.original._id,{operation:root.operation,reason:root.reason,correctedAmount:fixture.replacement.amount});root.requestHash=hash;
    const service=new CashInRevisionService({client:{db:()=>({collection:()=>({})})},databaseName:'unit-only',repository:{component:async record=>{seen.push(String(record._id));return {records:fixture.records};}}});
    const result=await service.receipt(root,hash,{},false,{verifyPublicReads:true});assert.deepEqual(seen,[root,fixture.original,fixture.replacement].map(row=>String(row._id)));assert.equal(result.netChange,-10000000);assert.equal(result.replayed,false);assert.equal(result.replacementTransactionId,String(fixture.replacement._id));
});
test('Replay remains immutable and performs no new pre-commit endpoint validation',async()=>{
    const {cashInRevisionFixture}=await import('../test-support/cash-in-revision-fixtures.js');const fixture=cashInRevisionFixture(),root=fixture.reversal,seen=[];
    const hash=revisionIntentHash(fixture.original._id,{operation:root.operation,reason:root.reason,correctedAmount:fixture.replacement.amount});root.requestHash=hash;
    const service=new CashInRevisionService({client:{db:()=>({collection:()=>({})})},databaseName:'unit-only',repository:{component:async record=>{seen.push(String(record._id));return {records:fixture.records};}}});
    const result=await service.receipt(root,hash,{},true);assert.deepEqual(seen,[String(root._id)]);assert.equal(result.replayed,true);
});
test('Full reversal pre-commit validates original readability without inventing a replacement',async()=>{
    const {cashInRevisionFixture}=await import('../test-support/cash-in-revision-fixtures.js');const fixture=cashInRevisionFixture({correction:false}),root=fixture.reversal,seen=[];
    const hash=revisionIntentHash(fixture.original._id,{operation:root.operation,reason:root.reason});root.requestHash=hash;
    const service=new CashInRevisionService({client:{db:()=>({collection:()=>({})})},databaseName:'unit-only',repository:{component:async record=>{seen.push(String(record._id));return {records:fixture.records};}}});
    const result=await service.receipt(root,hash,{},false,{verifyPublicReads:true});assert.deepEqual(seen,[String(root._id),String(fixture.original._id)]);assert.equal(result.replacementTransactionId,null);assert.equal(result.netChange,-100000000);
});
