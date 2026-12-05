import test from 'node:test';
import assert from 'node:assert/strict';
import {cashOutReadFixture,cashOutReadId} from '../test-support/cash-out-revision-fixtures.js';
import {cashInRevisionFixture,revisionMockDatabase} from '../test-support/cash-in-revision-fixtures.js';
import {validateCashOutRevisionGraph,loadCashOutRevisionContext,CASH_OUT_READ_LIMITS} from '../src/modules/transactions/cash-out-revision-read.js';
import {loadTransactionRevisionContext,revisionReadRows,revisionReportFields} from '../src/modules/transactions/transaction-revision-read.js';
const validate=f=>validateCashOutRevisionGraph(f.records,f.physical,f.allocations);
for(const [corrections,terminalReversal] of [[0,false],[0,true],[1,false],[3,false],[3,true]])test(`typed CO graph ${corrections} corrections terminal=${terminalReversal}`,async()=>{
    const f=cashOutReadFixture({corrections,terminalReversal}),metadata=validate(f),mock=revisionMockDatabase(f);
    for(const row of f.records){const loaded=await loadCashOutRevisionContext({...mock,records:[row],session:{}});
        assert.equal(loaded.size,metadata.size);}
    assert.equal(f.original.status,'POSTED');
    if(corrections||terminalReversal)assert.equal(metadata.get(String(f.original._id)).resolutionState,corrections?'CORRECTED':'REVERSED');
});
for(const [name,change] of Object.entries({
    'missing source':f=>f.records.shift(),'missing replacement':f=>f.records.pop(),
    'duplicate identity':f=>f.records.push(f.original),'duplicate compensation':f=>f.records.push({...f.reversal,_id:cashOutReadId(99)}),
    'cycle':f=>f.original.correctionTransactionId=f.reversal._id,
    'foreign source':f=>f.original.type='CASH_IN','foreign reversal':f=>f.reversal.type='CASH_IN_REVERSAL',
    'wrong owner':f=>f.reversal.accountId=cashOutReadId(99),'wrong leaf':f=>f.replacement.allocationId=cashOutReadId(99),
    'amount':f=>f.reversal.amount--,'replacement unchanged':f=>f.replacement.amount=f.original.amount,
    'description':f=>f.replacement.description='Changed','business date':f=>f.replacement.transactionAt=f.replacement.postedAt,
    'actor':f=>f.replacement.postedBy=cashOutReadId(99),'status':f=>f.original.status='VOIDED',
    'reason':f=>f.reversal.reason=' bad ','operation':f=>f.reversal.operation='CORRECT_CASH_IN',
    'reciprocal':f=>f.replacement.correctionTransactionId=cashOutReadId(99),
    'direction':f=>f.physical[1].direction='OUT','amount ledger':f=>f.allocations[1].amount--,
    'missing ledger':f=>f.physical.pop(),'duplicate ledger':f=>f.allocations.push(f.allocations[0]),
    'unsafe ledger':f=>f.physical[1].balanceAfter=Number.MAX_SAFE_INTEGER+1,
    'negative guard context':f=>f.allocations[1].balanceBefore=-1,
    'wrong order':f=>f.physical[2].sequence=f.physical[1].sequence-1,
    'policy contamination':f=>f.reversal.policyVersion=1
}))test('CO fail closed: '+name,()=>{const f=cashOutReadFixture();change(f);assert.throws(()=>validate(f));});
test('64 records readable from every anchor; next correction rejected with explicit resource error',async()=>{
    const f=cashOutReadFixture({corrections:31,terminalReversal:true});assert.equal(f.records.length,CASH_OUT_READ_LIMITS.records);
    const mock=revisionMockDatabase(f);
    for(const row of f.records){const start=mock.calls.length;const metadata=await loadCashOutRevisionContext({...mock,records:[row],session:{}});
        assert.equal(metadata.size,64);assert.ok(mock.calls.length-start<=CASH_OUT_READ_LIMITS.rounds+2);}
    const excess=cashOutReadFixture({corrections:32});
    await assert.rejects(loadCashOutRevisionContext({...revisionMockDatabase(excess),records:[excess.original],session:{}}),{code:'REVISION_LIMIT_EXCEEDED'});
});
test('mixed CI/CO adapter preserves both typed contracts and never treats CO credit as CI',async()=>{
    const ci=cashInRevisionFixture(),co=cashOutReadFixture(),f={records:[...ci.records,...co.records],physical:[...ci.physical,...co.physical],allocations:[...ci.allocations,...co.allocations],policies:ci.policies};
    const rows=[];for await(const row of revisionReadRows(f.records,{...revisionMockDatabase(f),session:{}}))rows.push(row);
    assert.equal(rows.length,6);assert.equal(revisionReportFields(rows.find(r=>r.type==='CASH_OUT_REVERSAL')).category,'cashOutReversal');
    assert.equal(revisionReportFields(rows.find(r=>r.type==='CASH_IN_REVERSAL')).category,'cashInReversal');
    co.reversal.reversesTransactionId=ci.original._id;
    await assert.rejects(loadTransactionRevisionContext({...revisionMockDatabase(f),records:[ci.original],session:{}}));
});
test('100 unrelated Cash Out sources do not consume the per-component chain cap',async()=>{
    const f=cashOutReadFixture({corrections:0});f.records=Array.from({length:100},(_,i)=>({...f.original,_id:cashOutReadId(50000+i)}));
    assert.equal((await loadCashOutRevisionContext({...revisionMockDatabase(f),records:f.records,session:{}})).size,0);
});
test('an excessive component aborts mixed batch without emitting any partial rows',async()=>{
    const f=cashOutReadFixture({corrections:32}),ordinary={...f.original,_id:cashOutReadId(99999)};f.records.unshift(ordinary);let emitted=0;
    await assert.rejects(async()=>{for await(const _ of revisionReadRows([ordinary,f.original],{...revisionMockDatabase(f),session:{}}))emitted++;},{code:'REVISION_LIMIT_EXCEEDED'});
    assert.equal(emitted,0);
});

test('mixed component adapter retains unrelated Book Transfer and never invents revision metadata',async()=>{
    const f=cashOutReadFixture(),transfer={_id:cashOutReadId(999),type:'BOOK_TRANSFER'};
    const result=await loadTransactionRevisionContext({...revisionMockDatabase(f),records:[transfer,f.original],session:{},includeComponent:true});
    assert.equal(result.records.length,4);assert.equal(result.metadata.has(String(transfer._id)),false);
});
test('unvalidated derived Cash Out resolution cannot be used as authoritative report metadata',()=>{
    const f=cashOutReadFixture();assert.throws(()=>revisionReportFields({...f.original,resolutionState:'CORRECTED',compensationTransactionId:f.reversal._id}),{code:'REVISION_DATA_INVALID'});
});

test('reversal keeps existing optional description DTO semantics without imposing an extra CO-02 business restriction',()=>{
    for(const description of [null,'','Audit note']){const f=cashOutReadFixture();f.reversal.description=description;assert.equal(validate(f).size,3);}
    for(const invalidField of ['compensationTransactionId','resolutionState']){const f=cashOutReadFixture();f.reversal[invalidField]=cashOutReadId(99);assert.throws(()=>validate(f),{code:'REVISION_DATA_INVALID'});}
    const f=cashOutReadFixture();f.reversal.description=42;assert.throws(()=>validate(f),{code:'REVISION_DATA_INVALID'});
});
