import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal128 } from 'mongodb';
import { cashInRevisionFixture } from '../../api/test-support/cash-in-revision-fixtures.js';
import { validateCashInRevisionGraph } from '../../api/src/modules/transactions/cash-in-revision-read.js';
import { publicFinancialTransaction } from '../../api/src/modules/transactions/financial-transaction-read-routes.js';
import { buildCashFlow, parseCashFlowQuery } from '../../api/src/modules/reports/cash-flow-read-repository.js';
import { getFinancialTransaction } from '../src/services/financial-transactions.js';
import { parseCashFlowReport } from '../src/services/cash-flow-report.js';
import { parseDashboard } from '../src/services/dashboard.js';
import { readCashInReporting, readRevisionFields } from '../src/services/cash-in-read-contract.js';
import { transactionTypeLabel } from '../src/utils/transaction-history.js';
import { ApiError } from '../src/services/api.js';
import { dashboardFixture } from '../../api/test-support/dashboard-fixture.js';
import { buildDashboard } from '../../api/src/modules/dashboard/dashboard-read-repository.js';
const wireFixture=()=>{const f=cashInRevisionFixture(),metadata=validateCashInRevisionGraph(f.records,f.policies,f.physical,f.allocations);
    return f.records.map(row=>publicFinancialTransaction({...row,...metadata.get(String(row._id)),requestHash:'SECRET',idempotencyKey:'SECRET'}));};
for(const index of [0,1,2])test(`real backend transaction DTO ${index} remains read-only, linked, immutable and parseable`,async()=>{
    const row=wireFixture()[index],previous=globalThis.fetch,calls=[];
    globalThis.fetch=async(path,options)=>{calls.push({path,options});return new Response(JSON.stringify({transaction:row}),{status:200,headers:{'Content-Type':'application/json'}});};
    try{
        const result=await getFinancialTransaction(row.id);assert.equal(result.status,'POSTED');assert.equal(result.type,row.type);
        assert.equal(result.resolutionState,row.resolutionState);assert.equal(result.reversesTransactionId,row.reversesTransactionId);
        assert.equal(result.correctionTransactionId,row.correctionTransactionId);assert.ok(!JSON.stringify(result).includes('SECRET'));
        assert.equal(calls.length,1);assert.equal(calls[0].options.method,'GET');
    }finally{globalThis.fetch=previous;}
});
for(const [name,change] of Object.entries({
    'missing source':r=>delete r.reversesTransactionId,
    'invalid ID':r=>r.reversesTransactionId='bad',
    'missing reason':r=>delete r.reason,
    'invalid reason':r=>r.reason=' ',
    'missing replacement':r=>delete r.replacementTransactionId,
    'reversal cannot be replacement':r=>r.correctionTransactionId=r.reversesTransactionId,
    'non POSTED reversal':r=>r.status='VOIDED',
    'wrong operation time':r=>r.transactionAt='2026-12-01T00:00:00.000Z',
    'wrong actor':r=>r.postedBy='bad',
    'missing actor':r=>delete r.postedBy,
    'wrong historical version':r=>r.historicalPolicy.version++
}))test('frontend rejects reversal DTO: '+name,()=>{const row=wireFixture()[1];change(row);assert.throws(()=>readRevisionFields(row),ApiError);});
test('friendly type label does not call a reversal Cash Out',()=>{
    assert.equal(transactionTypeLabel('CASH_IN_REVERSAL'),'Cash In Reversal');assert.equal(transactionTypeLabel('UNKNOWN'),'—');
});
function flow(){return buildCashFlow([
    {_id:{type:'CASH_IN_REPLACEMENT',date:'2027-01-10'},amount:Decimal128.fromString('90000000'),count:Decimal128.fromString('1'),invalid:0},
    {_id:{type:'CASH_IN_REVERSAL',date:'2027-01-10'},amount:Decimal128.fromString('100000000'),count:Decimal128.fromString('1'),invalid:0}
],parseCashFlowQuery({month:'2027-01'}),new Date('2027-02-01'));}
test('Cash Flow frontend accepts signed January net and exact backend metric partitions',()=>{
    const result=parseCashFlowReport(flow(),'2027-01');assert.equal(result.totals.netCashIn,-10000000);assert.equal(result.totals.cashOut.amount,0);
    assert.equal(result.totals.grossCashIn.amount,90000000);assert.equal(result.totals.ordinaryCashIn.amount,0);
});
for(const [name,change] of Object.entries({
    'gross double count':r=>r.totals.grossCashIn.amount+=90000000,
    'net ignores reversal':r=>r.totals.netCashIn=90000000,
    'negative reversal amount':r=>r.totals.reversalDebits.amount=-100000000,
    'missing metric':r=>delete r.totals.replacementCredits,
    'misclassified expense':r=>r.totals.cashOut.amount=100000000,
    'daily mismatch':r=>r.daily[9].netCashIn++,
    'unsafe signed net':r=>r.totals.netCashIn=-Number.MAX_SAFE_INTEGER-1
}))test('rejects inconsistent reporting DTO: '+name,()=>{const r=flow();change(r);assert.throws(()=>parseCashFlowReport(r,'2027-01'),ApiError);});
test('legacy metrics remain compatible and new gross definition does not double count replacement',()=>{
    assert.equal(readCashInReporting({}, {amount:10,count:1}).netCashIn,10);
    const metrics={ordinaryCashIn:{amount:100,count:1},replacementCredits:{amount:90,count:1},grossCashIn:{amount:190,count:2},reversalDebits:{amount:100,count:1},netCashIn:90};
    assert.equal(readCashInReporting(metrics,metrics.grossCashIn).netCashIn,90);
});
test('Dashboard frontend validates signed Net Cash In and guard totals independently',()=>{
    const fixture=dashboardFixture(),report=buildDashboard(fixture);
    report.activity.find(row=>row.type==='CASH_IN_REVERSAL').amount=120;report.activity.find(row=>row.type==='CASH_IN_REVERSAL').count=1;
    report.reversalDebits={amount:120,count:1};report.netCashIn=-20;report.netExternalMovement=-50;
    assert.equal(parseDashboard(report,fixture.period.month).netCashIn,-20);assert.equal(report.physicalTotal,100);
    report.reversalDebits.count=2;assert.throws(()=>parseDashboard(report,fixture.period.month),ApiError);
});

test('real Account and Allocation Movement DTOs preserve signed net, classification and persisted ledger direction',async()=>{
    const {buildAccountMovementReport,parseAccountMovementQuery}=await import('../../api/src/modules/reports/account-movement-read-repository.js');
    const {buildAllocationMovementReport,parseAllocationMovementQuery}=await import('../../api/src/modules/reports/allocation-movement-read-repository.js');
    const {publicAccountMovementReport}=await import('../../api/src/modules/reports/account-movement-read-routes.js');
    const {publicAllocationMovementReport}=await import('../../api/src/modules/reports/allocation-movement-read-routes.js');
    const {parseAccountMovementReport}=await import('../src/services/account-movement-report.js');
    const {parseAllocationMovementReport}=await import('../src/services/allocation-movement-report.js');
    const f=cashInRevisionFixture(),metadata=validateCashInRevisionGraph(f.records,f.policies,f.physical,f.allocations),cutoff=new Date('2027-02-01');
    for(const allocation of [false,true]){
        const owner=allocation?f.policies[0].entries[1].allocationId:f.original.accountId,query={month:'2027-01',[allocation?'allocationId':'accountId']:String(owner)};
        const parsed=allocation?parseAllocationMovementQuery(query):parseAccountMovementQuery(query);
        const transactions=f.records.filter(row=>allocation||row.postedAt>=parsed.periodStart).map(row=>({...row,...metadata.get(String(row._id)),
            ledgers:(allocation?f.allocations:f.physical).filter(entry=>entry.transactionId.equals(row._id)&&(allocation?entry.allocationId.equals(owner):true))}))
            .sort((a,b)=>b.postedAt-a.postedAt||String(b._id).localeCompare(String(a._id)));
        const data=allocation?await buildAllocationMovementReport({allocation:{_id:owner,parentId:f.policies[0].entries[0].allocationId,name:'Current renamed',nodeKind:'LEAF',status:'ARCHIVED'},transactions,parsed,cutoff,snapshotAt:cutoff.toISOString()}):
            await buildAccountMovementReport({account:{_id:owner,code:'CASH',name:'Synthetic',type:'CASH',status:'INACTIVE'},transactions,parsed,cutoff,snapshotAt:cutoff.toISOString()});
        const wire=allocation?publicAllocationMovementReport(data):publicAccountMovementReport(data);
        const result=allocation?parseAllocationMovementReport(wire,query):parseAccountMovementReport(wire,query);
        assert.equal(result.totals.netCashIn,allocation?-6000000:-10000000);assert.equal(result.rows[1].direction,'OUT');
        assert.equal(result.rows[1].category,'cashInReversal');assert.equal(result.rows[0].category,'replacementCredit');
        assert.equal(result.rows[1].reversesTransactionId,String(f.original._id));
    }
});
