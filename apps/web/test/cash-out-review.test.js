import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCashOutReview } from '../src/utils/cash-out-review.js';
import { createCashOutRecovery } from '../src/services/cash-out-recovery.js';
const accounts=[{id:'507f1f77bcf86cd799439011',status:'ACTIVE'}];
const allocations=[{id:'507f1f77bcf86cd799439014'}];
const form=()=>({accountId:accounts[0].id,allocationId:allocations[0].id,amount:'100000',transactionLocal:'2026-11-13T10:30',description:' Expense '});

test('Review snapshots normalized debit sources and WIB time without posting or modifying form',()=>{
    const original=form(),before=structuredClone(original);
    const preview=buildCashOutReview(original,accounts,allocations);
    assert.equal(preview.amount,100000);assert.equal(preview.transactionAt,'2026-11-13T03:30:00.000Z');
    assert.equal(preview.description,'Expense');assert.equal(preview.accountId,original.accountId);assert.equal(preview.allocationId,original.allocationId);
    assert.deepEqual(original,before);assert.equal(Object.isFrozen(preview),true);
    assert.equal('origin' in preview,false);assert.equal('policyId' in preview,false);
});
test('Edit retains form fields and a new review reflects edited amount without mutating previous snapshot',()=>{
    const original=form();const first=buildCashOutReview(original,accounts,allocations);
    original.amount='200000';const second=buildCashOutReview(original,accounts,allocations);
    assert.equal(first.amount,100000);assert.equal(second.amount,200000);
    assert.equal(original.accountId,first.accountId);assert.equal(original.allocationId,first.allocationId);assert.equal(original.description,' Expense ');
});
for(const [field,value]of [['accountId',''],['allocationId',''],['amount','0'],['transactionLocal','2026-02-30T10:00'],['description','x'.repeat(501)]])test(`Review gives field error for ${field}`,()=>{
    assert.throws(()=>buildCashOutReview({...form(),[field]:value},accounts,allocations),e=>e.field===(field==='transactionLocal'?'transactionAt':field));
});
test('Review rejects unavailable selectors, inactive accounts and forged valid IDs',()=>{
    assert.throws(()=>buildCashOutReview(form(),[],allocations),e=>e.field==='accountId');
    assert.throws(()=>buildCashOutReview(form(),[{...accounts[0],status:'INACTIVE'}],allocations),e=>e.field==='accountId');
    assert.throws(()=>buildCashOutReview(form(),accounts,[]),e=>e.field==='allocationId');
    assert.throws(()=>buildCashOutReview({...form(),allocationId:'507f1f77bcf86cd799439099'},accounts,allocations),e=>e.field==='allocationId');
});
test('Reviewed payload becomes exactly one persisted attempt only after explicit confirmation',async()=>{
    let calls=0,sent;const data=new Map();
    const recovery=createCashOutRecovery({userId:'user',storage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},postCashOut:async value=>{calls++;sent=value;return{id:'posted'};},navigate:async()=>{}});
    const preview=buildCashOutReview(form(),accounts,allocations);
    assert.equal(calls,0);assert.equal(data.size,0);
    const key='123e4567-e89b-42d3-a456-426614174000';
    const payload={...preview,idempotencyKey:key};assert.equal(recovery.prepare(payload),true);
    assert.equal(calls,0);assert.deepEqual(JSON.parse([...data.values()][0]).payload,payload);
    await recovery.send();assert.equal(calls,1);assert.deepEqual(sent,payload);assert.equal(data.size,0);
});
