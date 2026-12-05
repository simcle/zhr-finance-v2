import test from 'node:test';
import assert from 'node:assert/strict';
import {cashOutRevisionLedgerEvidence} from '../src/services/cash-out-revision.js';
import {ids,transaction,receipt} from '../test-support/cash-out-revision-fixture.js';
const dto=(tx,type,direction,amount,before,after,sequence)=>({transactionId:tx,physicalLedger:[{id:ids.group,transactionId:tx,entryNo:1,sequence,direction,amount,balanceBefore:before,balanceAfter:after,createdAt:receipt.postedAt,accountId:ids.account}],allocationLedger:[{id:ids.group,transactionId:tx,transactionType:type,entryNo:1,sequence,direction,amount,balanceBefore:before,balanceAfter:after,createdAt:receipt.postedAt,allocationId:ids.leaf}]});
async function responseFixture(mutate,run){
 const originalFetch=globalThis.fetch;
 const payloads={source:{transaction:{...transaction,resolutionState:'CORRECTED',compensationTransactionId:ids.reversal}},reversal:{ledger:dto(ids.reversal,'CASH_OUT_REVERSAL','IN',100,100,200,3)},replacement:{ledger:dto(ids.replacement,'CASH_OUT','OUT',90,200,110,4)}};
 mutate?.(payloads);
 const calls=[];
 globalThis.fetch=async(path,options)=>{calls.push({path,options});return Response.json(path.endsWith('/ledger')?path.includes(ids.reversal)?payloads.reversal:payloads.replacement:payloads.source);};
 try{await run(calls);}finally{globalThis.fetch=originalFetch;}
}
test('CO06 valid receipt uses exact R/P ledger balances, not current balances',()=>responseFixture(null,async calls=>{const proof=await cashOutRevisionLedgerEvidence(receipt);assert.equal(proof.physical.balanceAfter,110);assert.equal(proof.allocation.balanceAfter,110);assert.ok(calls.every(c=>c.options.method==='GET'));}));
for(const [label,mutate] of [
 ['missing physical',p=>p.reversal.ledger.physicalLedger=[]],
 ['duplicate allocation',p=>p.replacement.ledger.allocationLedger.push(p.replacement.ledger.allocationLedger[0])],
 ['wrong owner',p=>p.reversal.ledger.allocationLedger[0].allocationId=ids.group],
 ['wrong direction',p=>p.reversal.ledger.physicalLedger[0].direction='OUT'],
 ['wrong transaction',p=>p.replacement.ledger.transactionId=ids.reversal],
 ['wrong row transaction',p=>p.reversal.ledger.physicalLedger[0].transactionId=ids.replacement],
 ['wrong transition',p=>p.replacement.ledger.allocationLedger[0].balanceAfter=109],
 ['wrong typed reversal',p=>p.reversal.ledger.allocationLedger[0].transactionType='CASH_IN'],
 ['wrong typed replacement',p=>p.replacement.ledger.allocationLedger[0].transactionType='ALLOCATION_REALLOCATION'],
 ['wrong typed physical',p=>p.reversal.ledger.physicalLedger[0].transactionType='CASH_IN'],
 ['wrong source compensation',p=>p.source.transaction.compensationTransactionId=ids.group],
 ['wrong source resolution',p=>p.source.transaction.resolutionState='REVERSED']
])test('CO06 receipt enrichment fails closed: '+label,()=>responseFixture(mutate,async calls=>{await assert.rejects(cashOutRevisionLedgerEvidence(receipt));assert.ok(calls.every(c=>c.options.method==='GET'));}));

// Shared adapter remains backward compatible unless the caller explicitly opts in.
const {apiRequest,ApiError}=await import('../src/services/api.js');
const {cashOutRevisionError}=await import('../src/services/cash-out-revision.js');
for(const [status,code,outcome] of [[409,'INSUFFICIENT_BALANCE','INSUFFICIENT_PHYSICAL_BALANCE'],[409,'INSUFFICIENT_BALANCE','INSUFFICIENT_ALLOCATION_BALANCE'],[409,'CONFLICT','BALANCE_OVERFLOW'],[409,'CONFLICT','COUNTER_OVERFLOW'],[409,'REVISION_LIMIT_EXCEEDED',undefined],[503,'COMMIT_OUTCOME_UNKNOWN',undefined],[503,'REVISION_NOT_READY',undefined]])test('CO06 shared API legacy shape and safe opt-in '+code+'/'+outcome,async()=>{
 const fetch=globalThis.fetch;globalThis.fetch=async()=>Response.json({error:{code,message:'PRIVATE_DB_TRACE',details:{outcome,secret:'PRIVATE_CREDENTIAL',index:'PRIVATE_INDEX'}}},{status});
 try{
  await assert.rejects(apiRequest('/api/v1/ordinary-consumer'),e=>e instanceof ApiError&&e.status===status&&e.code===code&&e.details===undefined&&e.message==='PRIVATE_DB_TRACE');
  await assert.rejects(apiRequest('/api/v1/cash-out-revision',{includeErrorDetails:true}),e=>{assert.deepEqual(e.details,outcome?{outcome}:undefined);const message=cashOutRevisionError(e,true);assert.ok(!message.includes('PRIVATE'));if(code==='REVISION_LIMIT_EXCEEDED')assert.ok(message.includes('Jangan retry otomatis'));return true;});
 }finally{globalThis.fetch=fetch;}
});
for(const outcome of [null,{},['INSUFFICIENT_PHYSICAL_BALANCE'],'PRIVATE_INDEX'])test('CO06 unknown outcome details are discarded: '+JSON.stringify(outcome),async()=>{
 const fetch=globalThis.fetch;globalThis.fetch=async()=>Response.json({error:{code:'INTERNAL_ERROR',message:'private',details:{outcome,password:'private'}}},{status:500});
 try{await assert.rejects(apiRequest('/api/v1/revision',{includeErrorDetails:true}),e=>e.details===undefined);}finally{globalThis.fetch=fetch;}
});
