import test from 'node:test';
import assert from 'node:assert/strict';
import {Decimal128} from 'mongodb';
import {cashOutReadFixture,cashOutReadId as id} from '../../api/test-support/cash-out-revision-fixtures.js';
import {validateCashOutRevisionGraph} from '../../api/src/modules/transactions/cash-out-revision-read.js';
import {publicFinancialTransaction} from '../../api/src/modules/transactions/financial-transaction-read-routes.js';
import {buildCashFlow,parseCashFlowQuery} from '../../api/src/modules/reports/cash-flow-read-repository.js';
import {buildAccountMovementReport,parseAccountMovementQuery} from '../../api/src/modules/reports/account-movement-read-repository.js';
import {buildAllocationMovementReport,parseAllocationMovementQuery} from '../../api/src/modules/reports/allocation-movement-read-repository.js';
import {publicAccountMovementReport} from '../../api/src/modules/reports/account-movement-read-routes.js';
import {publicAllocationMovementReport} from '../../api/src/modules/reports/allocation-movement-read-routes.js';
import {summaryMemoryRepository} from '../../api/test-support/cash-out-summary-fixture.js';
import {getFinancialTransaction} from '../src/services/financial-transactions.js';
import {readRevisionFields} from '../src/services/transaction-read-contract.js';
import {readCashOutReporting} from '../src/services/cash-out-read-contract.js';
import {parseCashFlowReport} from '../src/services/cash-flow-report.js';
import {parseAccountMovementReport} from '../src/services/account-movement-report.js';
import {parseAllocationMovementReport} from '../src/services/allocation-movement-report.js';
import {parseCashOutSummary,parseCashOutTransactions} from '../src/services/cash-out-summary-report.js';
import {transactionTypeLabel} from '../src/utils/transaction-history.js';
import {transactionReferenceFields} from '../src/utils/transaction-detail.js';
import {revisionEligible} from '../src/services/cash-in-revision.js';
import {ApiError} from '../src/services/api.js';
const cutoff=new Date('2027-02-01');
const wire=()=>{const f=cashOutReadFixture(),m=validateCashOutRevisionGraph(f.records,f.physical,f.allocations);return f.records.map(row=>publicFinancialTransaction({...row,...m.get(String(row._id)),requestHash:'SECRET',idempotencyKey:'SECRET'}));};
for(const index of [0,1,2])test(`CO backend transaction DTO ${index}: immutable, linked, read-only, no CI actions`,async()=>{
    const record=wire()[index],previous=globalThis.fetch,calls=[];
    globalThis.fetch=async(path,options)=>{calls.push({path,options});return new Response(JSON.stringify({transaction:record,capabilities:{cashInRevision:{available:true}}}),{headers:{'Content-Type':'application/json'}});};
    try{const result=await getFinancialTransaction(record.id);assert.equal(result.type,record.type);assert.equal(result.status,'POSTED');
        assert.deepEqual(readRevisionFields(result),readRevisionFields(record));assert.ok(!JSON.stringify(result).includes('SECRET'));
        assert.equal(revisionEligible({role:'ADMIN',status:'ACTIVE'},result,true),false);assert.equal(calls[0].options.method,'GET');
        assert.deepEqual(transactionReferenceFields(result).map(row=>row.value),[record.accountId,record.allocationId]);
    }finally{globalThis.fetch=previous;}
});
for(const [name,mutate] of Object.entries({
    'missing source':r=>delete r.reversesTransactionId,'missing reason':r=>delete r.reason,'untrimmed reason':r=>r.reason=' bad ',
    'wrong operation':r=>r.operation='REVERSE_CASH_IN','missing replacement':r=>delete r.replacementTransactionId,
    'bad actor':r=>r.postedBy='bad','missing actor':r=>delete r.postedBy,'wrong date':r=>r.transactionAt='2026-12-01T00:00:00.000Z',
    'policy contamination':r=>r.historicalPolicy={id:r.id,name:'Fake',version:1},'wrong type':r=>r.type='CASH_IN_REVERSAL'
}))test('CO frontend fails closed: '+name,()=>{const row=wire()[1];mutate(row);assert.throws(()=>readRevisionFields(row),ApiError);});
test('credit direction required; friendly labels remain type-specific',()=>{
    const row={...wire()[1],category:'cashOutReversal',direction:'IN'};assert.equal(readRevisionFields(row).category,'cashOutReversal');row.direction='OUT';assert.throws(()=>readRevisionFields(row));
    assert.equal(transactionTypeLabel('CASH_OUT_REVERSAL'),'Cash Out Reversal');assert.equal(transactionTypeLabel('CASH_IN_REVERSAL'),'Cash In Reversal');
});
function flow(){return buildCashFlow([{_id:{type:'CASH_OUT_REPLACEMENT',date:'2027-01-10'},amount:Decimal128.fromString('90'),count:Decimal128.fromString('1'),invalid:0},
    {_id:{type:'CASH_OUT_REVERSAL',date:'2027-01-10'},amount:Decimal128.fromString('100'),count:Decimal128.fromString('1'),invalid:0}],parseCashFlowQuery({month:'2027-01'}),cutoff);}
test('cash flow parser accepts authoritative negative net Cash Out and leaves Cash In unchanged',()=>{const r=parseCashFlowReport(flow(),'2027-01');assert.equal(r.totals.netCashOut,-10);assert.equal(r.totals.netExternalMovement,10);assert.equal(r.totals.netCashIn,0);});
for(const [name,mutate] of Object.entries({
    'forged gross':r=>r.totals.grossCashOut.amount++,'forged net':r=>r.totals.netCashOut=90,
    'negative credit':r=>r.totals.reversalCredits.amount=-100,'missing metric':r=>delete r.totals.ordinaryCashOut,
    'ordinary CI contamination':r=>r.totals.cashIn.amount=100,'unsafe net':r=>r.totals.netCashOut=Number.MAX_SAFE_INTEGER+1,
    'daily mismatch':r=>r.daily[9].reversalCredits.count=2
}))test('CO reporting rejects '+name,()=>{const r=flow();mutate(r);assert.throws(()=>parseCashFlowReport(r,'2027-01'),ApiError);});
test('legacy gross fallback and partial amendment rejection',()=>{assert.equal(readCashOutReporting({},{amount:10,count:1}).netCashOut,10);assert.throws(()=>readCashOutReporting({netCashOut:10},{amount:10,count:1}));});
for(const allocation of [false,true])test(`real ${allocation?'Allocation':'Physical'} movement DTO parses with IN credit, signed net and linked rows`,async()=>{
    const f=cashOutReadFixture(),metadata=validateCashOutRevisionGraph(f.records,f.physical,f.allocations),owner=allocation?f.original.allocationId:f.original.accountId,q={month:'2027-01',[allocation?'allocationId':'accountId']:String(owner)};
    const parsed=(allocation?parseAllocationMovementQuery:parseAccountMovementQuery)(q);
    const transactions=f.records.filter(row=>allocation||row.postedAt>=parsed.periodStart).map(row=>({...row,...metadata.get(String(row._id)),ledgers:(allocation?f.allocations:f.physical).filter(entry=>entry.transactionId.equals(row._id))})).sort((a,b)=>b.postedAt-a.postedAt||String(b._id).localeCompare(String(a._id)));
    const report=allocation?publicAllocationMovementReport(await buildAllocationMovementReport({allocation:{_id:owner,parentId:id(700),name:'Current leaf',nodeKind:'LEAF',status:'ARCHIVED'},transactions,parsed,cutoff,snapshotAt:cutoff.toISOString()})):
        publicAccountMovementReport(await buildAccountMovementReport({account:{_id:owner,code:'CASH',name:'Synthetic',type:'CASH',status:'INACTIVE'},transactions,parsed,cutoff,snapshotAt:cutoff.toISOString()}));
    const result=(allocation?parseAllocationMovementReport:parseAccountMovementReport)(report,q);assert.equal(result.totals.netCashOut,-10);assert.equal(result.rows.find(row=>row.type==='CASH_OUT_REVERSAL').direction,'IN');
});
test('real GROUP/LEAF summary and activity drilldown parse without double counting or losing negative net',async()=>{
    const f=cashOutReadFixture(),fixture={control:{_id:'GLOBAL',revision:1,fenceVersion:1},allocations:[{_id:id(700),parentId:null,name:'Current group',nodeKind:'GROUP',status:'ACTIVE'},{_id:f.original.allocationId,parentId:id(700),name:'Leaf',nodeKind:'LEAF',status:'ARCHIVED'}],accounts:[{_id:f.original.accountId,code:'CASH',name:'Synthetic',type:'CASH',status:'INACTIVE'}],transactions:f.records,physicalEntries:f.physical,allocationEntries:f.allocations};
    const repo=summaryMemoryRepository({fixture}).repo;repo.now=()=>cutoff;const query={month:'2027-01'},s=await repo.read(query),d=await repo.readTransactions(query);
    assert.equal(parseCashOutSummary(s,query).totals.netCashOut,-10);assert.equal(parseCashOutTransactions(d,query).rows.length,2);
    assert.equal(s.totals.uniqueTransactionCount,1);assert.equal(s.totals.reversalTransactionCount,1);assert.equal(s.nodes[0].shareOfFilteredTotalBps,10000);
});

test('Cash Out reversal physical and allocation ledger DTOs accept IN only, without enabling append',async()=>{
    const {getFinancialTransactionLedger}=await import('../src/services/financial-transactions.js'),f=cashOutReadFixture(),transactionId=String(f.reversal._id),previous=globalThis.fetch;
    const publicRow=row=>({...row,id:String(row._id),transactionId:String(row.transactionId),...(row.accountId?{accountId:String(row.accountId)}:{allocationId:String(row.allocationId)}),createdAt:f.reversal.postedAt.toISOString()});
    const ledger={transactionId,physicalLedger:[publicRow(f.physical[1])],allocationLedger:[publicRow(f.allocations[1])]};
    globalThis.fetch=async()=>new Response(JSON.stringify({ledger}),{headers:{'Content-Type':'application/json'}});
    try{const result=await getFinancialTransactionLedger(transactionId);assert.equal(result.allocationLedger[0].direction,'IN');ledger.allocationLedger[0].direction='OUT';await assert.rejects(getFinancialTransactionLedger(transactionId),ApiError);}finally{globalThis.fetch=previous;}
});
