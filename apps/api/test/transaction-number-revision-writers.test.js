import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ObjectId} from 'mongodb';
import {CashInRevisionService,revisionIntentHash} from '../src/modules/transactions/cash-in-revision-service.js';
import {CashOutRevisionService} from '../src/modules/transactions/cash-out-revision-service.js';
import {CashInRevisionRepository} from '../src/modules/transactions/cash-in-revision-repository.js';
import {CashOutRevisionRepository} from '../src/modules/transactions/cash-out-revision-repository.js';
import {TransactionNumberRepositoryError} from '../src/modules/transactions/transaction-number-repository.js';
import {TransactionNumberDomainError,formatTransactionNumber} from '../../../packages/contracts/src/transaction-number.js';
import {revisionHttpError} from '../src/modules/transactions/cash-in-revision-routes.js';
import {cashOutRevisionHttpError} from '../src/modules/transactions/cash-out-revision-routes.js';
const at=new Date('2026-12-06T16:59:59.999Z'),principal={_id:new ObjectId(),role:'ADMIN',status:'ACTIVE'};
const flowKinds=['REVERSE_CASH_IN','CORRECT_CASH_IN','REVERSE_CASH_OUT','CORRECT_CASH_OUT'];
function setup(operation){
    const ci=operation.endsWith('CASH_IN'),correct=operation.startsWith('CORRECT'),calls=[],inserted=[],failure=Error('Stop before financial effects');
    const original={_id:new ObjectId(),accountId:new ObjectId(),allocationId:new ObjectId(),amount:100,origin:'MANUAL',description:'Original',
        policyId:new ObjectId(),policyVersion:1,transactionAt:new Date('2025-01-01'),postedAt:new Date('2026-01-01')};
    const impact={balanceBefore:100,balanceAfter:90,netChange:-10,steps:[{stage:'REVERSAL',direction:ci?'OUT':'IN',amount:100,balanceAfter:200},
        ...(correct?[{stage:'REPLACEMENT',direction:ci?'IN':'OUT',amount:90,balanceAfter:90}]:[])]};
    const plan={reversal:{amount:100},replacement:correct?{amount:90}:null,movementOrder:correct?['REVERSAL','REPLACEMENT']:['REVERSAL'],
        impact:{physical:{accountId:original.accountId,...impact},allocations:[{allocationId:original.allocationId,...impact}]}};
    const session={withTransaction:async cb=>cb(),endSession:async()=>{},inTransaction:()=>true};
    const client={db:()=>({databaseName:'unit',collection:()=>({})}),startSession:()=>session};
    const writer=new(ci?CashInRevisionService:CashOutRevisionService)({client,databaseName:'unit',enabled:true,now:()=>at,
        repository:{findByKey:async()=>null,insertOperation:async value=>{inserted.push(value);throw failure;},prospective:async()=>{}},
        hierarchy:{acquireHierarchyFence:async()=>calls.push('fence')},
        transactionNumbers:{allocate:async q=>{assert.equal(q.session,session);assert.equal(q.operationAt.toISOString(),at.toISOString());calls.push(q.transactionType);return formatTransactionNumber(q.transactionType,'2026-12-06',1);}}});
    writer.authorize=async()=>{};writer.planning=async()=>({plan,input:{original,account:{_id:original.accountId},allocationNodes:[{_id:original.allocationId,parentId:new ObjectId()}]},component:{records:[original]}});
    const q={principal,sourceId:original._id,operation,input:{reason:'Reason',...(correct?{correctedAmount:90}:{}),idempotencyKey:randomUUID()}};
    return{writer,q,calls,inserted,failure,ci,correct,original};
}
for(const operation of flowKinds){
    test(operation+' allocates exactly required namespaces in canonical order',async()=>{
        const f=setup(operation);await assert.rejects(f.writer.execute(f.q),e=>e===f.failure);
        const type=f.ci?'CASH_IN':'CASH_OUT';assert.deepEqual(f.calls,['fence',...(f.correct?[type]:[]),type+'_REVERSAL']);
        const {reversal,replacement}=f.inserted[0];assert.equal(reversal.postedAt.toISOString(),at.toISOString());assert.equal(reversal.transactionAt.toISOString(),at.toISOString());
        if(f.correct){assert.equal(replacement.postedAt.toISOString(),at.toISOString());assert.equal(replacement.transactionAt.toISOString(),f.original.transactionAt.toISOString());assert.ok(reversal.replacementTransactionId.equals(replacement._id));assert.ok(replacement.correctionTransactionId.equals(reversal._id));}
        else assert.equal(replacement,null);
    });
    test(operation+' authoritative replay precedes numbering and fence',async()=>{
        const f=setup(operation),root={_id:new ObjectId()},receipt={replayed:true};f.writer.repository.findByKey=async()=>root;f.writer.receipt=async r=>{assert.equal(r,root);return receipt;};
        f.writer.transactionNumbers.allocate=async()=>{throw Error('Replay allocated');};assert.equal(await f.writer.execute(f.q),receipt);assert.deepEqual(f.calls,[]);
    });
    test(operation+' preview never allocates or writes a descriptor',async()=>{
        const f=setup(operation);let prospective=0;f.writer.repository.prospective=async value=>{prospective++;assert.equal(value.reversal.transactionNo,'PREVIEW_ONLY_REVERSAL');if(f.correct)assert.equal(value.replacement.transactionNo,'PREVIEW_ONLY_REPLACEMENT');};
        f.writer.transactionNumbers.allocate=async()=>{throw Error('Preview allocated');};const {idempotencyKey,...input}=f.q.input;
        const preview=await f.writer.preview({...f.q,input});assert.equal(preview.canCommit,true);assert.equal(f.inserted.length,0);assert.equal(prospective,f.ci?0:1);assert.deepEqual(f.calls,[]);
        assert.ok(!JSON.stringify(preview).includes('transactionNo'));
    });
    test(operation+' failed first allocation never constructs financial records',async()=>{
        const f=setup(operation),error=new TransactionNumberRepositoryError('TRANSACTION_NUMBER_NOT_READY','Private');f.writer.transactionNumbers.allocate=async()=>{throw error;};
        await assert.rejects(f.writer.execute(f.q),e=>e===error);assert.equal(f.inserted.length,0);
    });
}
for(const kind of ['IN','OUT']){
    const type='CASH_'+kind;
    function repo(){
        const inserted=[];return{inserted,r:new(kind==='IN'?CashInRevisionRepository:CashOutRevisionRepository)({client:{db:()=>({collection:()=>({insertOne:async row=>inserted.push(row)})})},databaseName:'unit'})};
    }
    function descriptors(){const sourceId=new ObjectId(),reversal={_id:new ObjectId(),transactionNo:formatTransactionNumber(type+'_REVERSAL','2026-12-06',1),type:type+'_REVERSAL',status:'POSTED',
        postedBy:principal._id,reversesTransactionId:sourceId,operation:'CORRECT_'+type,reason:'Reason',postedAt:new Date(at)};
        return{reversal,replacement:{_id:new ObjectId(),type,transactionNo:formatTransactionNumber(type,'2026-12-06',1),postedAt:new Date(at)},session:{inTransaction:()=>true}};}
    test(type+' insertion validates both final short descriptors',async()=>{const f=repo();await f.r.insertOperation(descriptors());assert.equal(f.inserted.length,2);});
    for(const [label,mutate]of [
        ['legacy',d=>d.reversal.transactionNo=(kind==='IN'?'CIR':'COR')+'-20261206-'+randomUUID().replaceAll('-','').toUpperCase()],
        ['preview',d=>d.reversal.transactionNo='PREVIEW_ONLY_REVERSAL'],
        ['wrong type',d=>d.replacement.type='CASH_IN_REVERSAL'],
        ['wrong prefix',d=>d.replacement.transactionNo='BT-20261206-000001'],
        ['wrong day',d=>d.replacement.transactionNo=(kind==='IN'?'CI':'CO')+'-20261207-000001'],
        ['zero',d=>d.replacement.transactionNo=(kind==='IN'?'CI':'CO')+'-20261206-000000'],
        ['invalid calendar',d=>d.replacement.transactionNo=(kind==='IN'?'CI':'CO')+'-20260230-000001'],
        ['nonascii',d=>d.replacement.transactionNo=(kind==='IN'?'CI':'CO')+'-20261206-０００００１'],
        ['unsafe date',d=>d.replacement.postedAt=new Date(NaN)],
    ])test(type+' insertion rejects '+label+' before any record',async()=>{const f=repo(),d=descriptors();mutate(d);await assert.rejects(f.r.insertOperation(d),{code:'DATA_INVALID'});assert.equal(f.inserted.length,0);});
}
for(const [kind,map]of [['CI',revisionHttpError],['CO',cashOutRevisionHttpError]]){
    for(const [code,status,expected]of [['TRANSACTION_NUMBER_NOT_READY',503,'TRANSACTION_NUMBER_NOT_READY'],['INTEGRITY_PROBE_BUDGET_EXCEEDED',503,'TRANSACTION_NUMBER_NOT_READY'],
        ['TRANSACTION_NUMBER_BUSY',503,'TRANSACTION_NUMBER_BUSY'],['TRANSACTION_NUMBER_DATA_INVALID',500,kind==='CI'?'INTERNAL_ERROR':'CASH_OUT_REVISION_DATA_INVALID']]){
        test(kind+' typed sanitized mapping '+code,()=>{const result=map(new TransactionNumberRepositoryError(code,'PRIVATE DATABASE CONFIG'));assert.equal(result.status,status);assert.equal(result.code,expected);assert.ok(!JSON.stringify(result).includes('PRIVATE'));});
    }
    test(kind+' exhaustion and unknown outcomes preserve precedence',()=>{const error=new TransactionNumberDomainError('Private','TRANSACTION_NUMBER_EXHAUSTED');
        assert.equal(map(error).status,409);assert.equal(map(error).code,'TRANSACTION_NUMBER_EXHAUSTED');error.hasErrorLabel=()=>true;assert.equal(map(error).code,'COMMIT_OUTCOME_UNKNOWN');});
}
