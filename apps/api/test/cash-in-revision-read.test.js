import test from 'node:test';
import assert from 'node:assert/strict';
import { cashInRevisionFixture, revisionMockDatabase, revisionId } from '../test-support/cash-in-revision-fixtures.js';
import {validateCashInRevisionGraph,loadCashInRevisionContext,revisionReadRows,REVISION_READ_LIMITS,CashInRevisionReadError} from '../src/modules/transactions/cash-in-revision-read.js';
const validate=f=>validateCashInRevisionGraph(f.records,f.policies,f.physical,f.allocations);
test('full reversal preserves POSTED original, links, historical policy and derived REVERSED state',()=>{
    const f=cashInRevisionFixture({correction:false}),metadata=validate(f);
    assert.equal(metadata.get(f.original._id.toHexString()).resolutionState,'REVERSED');
    assert.equal(metadata.get(f.original._id.toHexString()).historicalPolicy.name,'Original historical policy');
    assert.equal(f.original.status,'POSTED');
});
test('correction validates complete pair and independent source/replacement resolution states',()=>{
    const f=cashInRevisionFixture(),metadata=validate(f);
    assert.equal(metadata.get(f.original._id.toHexString()).resolutionState,'CORRECTED');
    assert.equal(metadata.get(f.replacement._id.toHexString()).resolutionState,'NONE');
});
test('legacy Cash In retains its existing read shape without requiring historical lookups',()=>{
    const f=cashInRevisionFixture();assert.equal(validateCashInRevisionGraph([f.original]).size,0);
});
for(const [name,change] of Object.entries({
    'missing original':f=>f.records.shift(),
    'missing replacement':f=>f.records.pop(),
    'wrong reciprocal':f=>f.replacement.correctionTransactionId=revisionId(99),
    'duplicate compensation':f=>f.records.push({...f.reversal,_id:revisionId(99)}),
    'duplicate child':f=>f.records.push({...f.replacement,_id:revisionId(99)}),
    'duplicate identity':f=>f.records.push(f.original),
    'cycle':f=>{f.original.correctionTransactionId=f.reversal._id;f.reversal.replacementTransactionId=f.original._id;},
    'wrong amount':f=>f.reversal.amount--,
    'wrong account':f=>f.reversal.accountId=revisionId(99),
    'wrong policy':f=>f.reversal.policyId=revisionId(99),
    'wrong policy version':f=>f.replacement.policyVersion=2,
    'wrong origin':f=>f.replacement.origin='AUTO',
    'changed description':f=>f.replacement.description='Other',
    'changed business date':f=>f.replacement.transactionAt=new Date('2027-01-01'),
    'changed actor':f=>f.replacement.postedBy=revisionId(99),
    'changed timestamp':f=>f.replacement.postedAt=new Date('2027-01-11'),
    'non POSTED original':f=>f.original.status='VOIDED',
    'invalid reason':f=>f.reversal.reason='  ',
    'untrimmed reason':f=>f.reversal.reason=' Wrong ',
    'invalid policy structure':f=>f.policies[0].entries[1].basisPoints--,
    'missing policy':f=>f.policies=[],
    'physical wrong direction':f=>f.physical.at(-1).direction='IN',
    'physical missing debit':f=>f.physical.pop(),
    'allocation missing debit':f=>f.allocations.pop(),
    'allocation wrong amount':f=>f.allocations.at(-1).amount--,
    'allocation duplicate':f=>f.allocations.push(f.allocations.at(-1)),
    'allocation unsafe':f=>f.allocations.at(-1).balanceBefore=Number.MAX_SAFE_INTEGER+1,
    'negative allocation balance':f=>f.allocations.at(-1).balanceAfter=-1,
    'credit-first sequence':f=>f.physical.at(-1).sequence=8,
    'malformed reference':f=>f.reversal.reversesTransactionId='bad'
}))test('fail closed: '+name,()=>{const f=cashInRevisionFixture();change(f);assert.throws(()=>validate(f),CashInRevisionReadError);});
test('batch loader reads one primary snapshot context, bounded collections, no writes',async()=>{
    const f=cashInRevisionFixture(),mock=revisionMockDatabase(f),session={snapshot:true};
    const metadata=await loadCashInRevisionContext({...mock,session,records:[f.original]});
    assert.equal(metadata.get(f.original._id.toHexString()).resolutionState,'CORRECTED');
    assert.ok(mock.calls.every(call=>call.options.session===session&&call.options.maxTimeMS===5000));
    assert.ok(mock.calls.length<=REVISION_READ_LIMITS.rounds+3);
    assert.ok(mock.calls.every(call=>['financial_transactions','allocation_policy_versions','physical_account_ledgers','allocation_ledgers'].includes(call.name)));
});
test('stream batching validates before emitting and retains all rows',async()=>{
    const f=cashInRevisionFixture(),mock=revisionMockDatabase(f),rows=[];
    for await(const row of revisionReadRows(f.records,{database:mock.database,session:{}}))rows.push(row);
    assert.equal(rows.length,3);assert.equal(rows[0].resolutionState,'CORRECTED');
});
test('missing referenced document is not silently fabricated by the loader',async()=>{
    const f=cashInRevisionFixture();f.records.pop();const mock=revisionMockDatabase(f);
    await assert.rejects(loadCashInRevisionContext({...mock,session:{},records:[f.original]}),CashInRevisionReadError);
});
test('oversized root batch is rejected without querying',async()=>{
    const f=cashInRevisionFixture(),mock=revisionMockDatabase(f);
    await assert.rejects(loadCashInRevisionContext({...mock,session:{},records:Array.from({length:1001},(_,i)=>({...f.original,_id:revisionId(1000+i)}))}),CashInRevisionReadError);
    assert.equal(mock.calls.length,0);
});

test('repeated correction chain preserves each source resolution without cycles',async()=>{
    const {extendRevisionFixture}=await import('../test-support/cash-in-revision-fixtures.js');
    const f=cashInRevisionFixture(),next=extendRevisionFixture(f),metadata=validate(f);
    assert.equal(metadata.get(String(f.original._id)).resolutionState,'CORRECTED');
    assert.equal(metadata.get(String(f.replacement._id)).resolutionState,'CORRECTED');
    assert.equal(metadata.get(String(next.replacement._id)).resolutionState,'NONE');
    const mock=revisionMockDatabase(f),loaded=await loadCashInRevisionContext({...mock,session:{},records:[next.replacement]});
    assert.equal(loaded.get(String(f.original._id)).resolutionState,'CORRECTED');
});
test('replacement can subsequently be fully reversed with its own persisted amount',async()=>{
    const {extendRevisionFixture}=await import('../test-support/cash-in-revision-fixtures.js');
    const f=cashInRevisionFixture();extendRevisionFixture(f,{correction:false});const metadata=validate(f);
    assert.equal(metadata.get(String(f.original._id)).resolutionState,'CORRECTED');
    assert.equal(metadata.get(String(f.replacement._id)).resolutionState,'REVERSED');
});
test('500 legacy sources use 5 batch queries, not one query per row',async()=>{
    const f=cashInRevisionFixture();f.records=Array.from({length:500},(_,i)=>({...f.original,_id:revisionId(1000+i)}));
    const mock=revisionMockDatabase(f);let count=0;
    for await(const row of revisionReadRows(f.records,{database:mock.database,session:{}})){assert.equal(row.type,'CASH_IN');count++;}
    assert.equal(count,500);assert.equal(mock.calls.length,5);
});
test('traversal budget rejects an overlong chain instead of returning partial metadata',async()=>{
    const f=cashInRevisionFixture();f.records=[f.original];
    let source=f.original;
    for(let i=0;i<150;i++){
        const reversal={...f.reversal,_id:revisionId(1000+i*2),reversesTransactionId:source._id,replacementTransactionId:revisionId(1001+i*2)};
        const replacement={...f.original,_id:reversal.replacementTransactionId,correctionTransactionId:reversal._id};
        f.records.push(reversal,replacement);source=replacement;
    }
    const mock=revisionMockDatabase(f);
    await assert.rejects(loadCashInRevisionContext({...mock,session:{},records:[f.original]}),CashInRevisionReadError);
    assert.ok(mock.calls.length<=REVISION_READ_LIMITS.rounds);
});

test('History, Detail and Ledger repository calls each own one primary snapshot and close it',async()=>{
    const {FinancialTransactionReadRepository}=await import('../src/modules/transactions/financial-transaction-read-repository.js');
    const f=cashInRevisionFixture(),mock=revisionMockDatabase(f);let sessions=0,ends=0;
    const client={db:()=>mock.database,startSession(){const session={withTransaction:async(fn,options)=>{
        assert.deepEqual(options,{readPreference:'primary',readConcern:{level:'snapshot'}});return fn();},endSession:async()=>{ends++;}};
        sessions++;return session;}};
    const repository=new FinancialTransactionReadRepository({client,databaseName:'synthetic'});
    const page=await repository.list({limit:1,skip:0});assert.equal(page.items.length,1);assert.equal(page.pagination.hasMore,true);
    assert.equal(page.items[0].resolutionState,'NONE');
    const detail=await repository.findById(f.original._id);assert.equal(detail.resolutionState,'CORRECTED');
    const ledger=await repository.listLedgersByTransaction(f.reversal._id);assert.equal(ledger.physicalLedger[0].direction,'OUT');
    assert.equal(ledger.allocationLedger.length,2);assert.equal(sessions,3);assert.equal(ends,3);
    assert.ok(mock.calls.every(call=>call.options.session));
});

test('allocation ledger read reconciliation supports reversal without enabling append',async()=>{
    const {AllocationLedgerRepository}=await import('../src/modules/allocations/allocation-ledger-repository.js');
    const f=cashInRevisionFixture({correction:false}),owner=revisionId(8),entries=f.allocations.filter(row=>row.allocationId.equals(owner))
        .map(row=>({...row,createdBy:f.original.postedBy,createdAt:f.original.postedAt}));
    let guardReads=0;
    const client={db:()=>({collection:name=>name==='allocation_ledgers'?{find:()=>({sort(){return this;},async toArray(){return entries;}})}:
        {async findOne(){guardReads++;return {allocationId:owner,balance:0,sequence:2};}}})};
    const repository=new AllocationLedgerRepository({client,databaseName:'synthetic'}),session={inTransaction:()=>true};
    assert.equal((await repository.reconcileAllocation({allocationId:owner,session})).reconciled,true);
    const before=guardReads;
    await assert.rejects(repository.append({movement:entries[1],actorId:f.original.postedBy,session}),/Invalid allocation ledger balance transition/);
    assert.equal(guardReads,before);
    entries[1].direction='IN';await assert.rejects(repository.reconcileAllocation({allocationId:owner,session}),/Invalid reversal/);
});

for(const kind of ['records','policies','physical','allocations'])test(`pure graph rejects oversized ${kind} before traversal`,()=>{
    const f=cashInRevisionFixture(),arrays={records:f.records,policies:f.policies,physical:f.physical,allocations:f.allocations};
    arrays[kind]=Array.from({length:(['records','policies'].includes(kind)?REVISION_READ_LIMITS.records:REVISION_READ_LIMITS.ledgers)+1},()=>null);
    assert.throws(()=>validateCashInRevisionGraph(arrays.records,arrays.policies,arrays.physical,arrays.allocations),CashInRevisionReadError);
});

test('dangling operation/reason metadata on an ordinary Cash In is not silently treated as legacy',()=>{
    const f=cashInRevisionFixture();f.records=[{...f.original,operation:'REVERSE_CASH_IN',reason:'Incomplete relationship'}];
    assert.throws(()=>validate(f),CashInRevisionReadError);
});
