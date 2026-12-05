import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal128 } from 'mongodb';
import { cashInReporting, TRANSACTION_TYPE, READ_TRANSACTION_TYPE } from '@zhr-finance/contracts';
import { cashInRevisionFixture, revisionId } from '../test-support/cash-in-revision-fixtures.js';
import { validateCashInRevisionGraph } from '../src/modules/transactions/cash-in-revision-read.js';
import { parseCashFlowQuery, buildCashFlow, CashFlowDataError } from '../src/modules/reports/cash-flow-read-repository.js';
import { buildAccountMovementReport, parseAccountMovementQuery } from '../src/modules/reports/account-movement-read-repository.js';
import { buildAllocationMovementReport, parseAllocationMovementQuery } from '../src/modules/reports/allocation-movement-read-repository.js';
import { buildDashboard } from '../src/modules/dashboard/dashboard-read-repository.js';
import { publicCashFlow } from '../src/modules/reports/cash-flow-read-routes.js';
import { publicAccountMovementReport } from '../src/modules/reports/account-movement-read-routes.js';
import { publicAllocationMovementReport } from '../src/modules/reports/allocation-movement-read-routes.js';
import { exportRecords } from '../src/modules/reports/report-export-service.js';
import { encodeReportCsv } from '../src/modules/reports/report-export-csv.js';
import { exportError } from '../src/modules/reports/report-export-routes.js';
import { CashInRevisionReadError } from '../src/modules/transactions/cash-in-revision-read.js';
import { parseCashInHttpCommand } from '../src/modules/transactions/financial-posting-http-contract.js';
const cutoff=new Date('2027-02-01T00:00:00.000Z');
const decimal=n=>Decimal128.fromString(String(n));
function enriched(f){const metadata=validateCashInRevisionGraph(f.records,f.policies,f.physical,f.allocations);
    return f.records.map(row=>({...row,...metadata.get(row._id.toHexString())}));}
function cashFlow(f,month,asOf=cutoff){const period=parseCashFlowQuery({month});
    return buildCashFlow(f.records.filter(row=>row.postedAt>=period.periodStart&&row.postedAt<period.periodEndExclusive).map(row=>({
        _id:{type:row.correctionTransactionId?'CASH_IN_REPLACEMENT':row.type,date:new Date(row.postedAt.getTime()+7*3600000).toISOString().slice(0,10)},
        amount:decimal(row.amount),count:decimal(1),invalid:0})),period,asOf);
}
async function accountMovement(f,month,query={}){
    const parsed=parseAccountMovementQuery({accountId:f.original.accountId.toHexString(),month,...query});
    const transactions=enriched(f).filter(row=>row.postedAt>=parsed.periodStart&&row.postedAt<parsed.periodEndExclusive)
        .map(row=>({...row,ledgers:f.physical.filter(entry=>entry.transactionId.equals(row._id))}))
        .sort((a,b)=>b.postedAt-a.postedAt||String(b._id).localeCompare(String(a._id)));
    return buildAccountMovementReport({account:{_id:f.original.accountId,code:'CASH',name:'Synthetic cash',type:'CASH',status:'INACTIVE'},
        transactions,parsed,cutoff,snapshotAt:cutoff.toISOString()});
}
async function allocationMovement(f,month){
    const allocationId=revisionId(8),parsed=parseAllocationMovementQuery({allocationId:String(allocationId),month});
    const transactions=enriched(f).map(row=>({...row,ledgers:f.allocations.filter(entry=>entry.transactionId.equals(row._id)&&entry.allocationId.equals(allocationId))}))
        .sort((a,b)=>b.postedAt-a.postedAt||String(b._id).localeCompare(String(a._id)));
    return buildAllocationMovementReport({allocation:{_id:allocationId,parentId:revisionId(7),name:'Current renamed leaf',nodeKind:'LEAF',status:'ARCHIVED'},
        transactions,parsed,cutoff,snapshotAt:cutoff.toISOString()});
}
for(const correction of [false,true])test(`${correction?'correction':'full reversal'}: gross/ordinary/replacement/reversal/net reconcile across WIB periods`,async()=>{
    const f=cashInRevisionFixture({correction}),dec=cashFlow(f,'2026-12'),jan=cashFlow(f,'2027-01');
    assert.equal(dec.totals.ordinaryCashIn.amount,100000000);assert.equal(dec.totals.netCashIn,100000000);
    assert.equal(jan.totals.ordinaryCashIn.amount,0);assert.equal(jan.totals.grossCashIn.amount,correction?90000000:0);
    assert.equal(jan.totals.replacementCredits.amount,correction?90000000:0);assert.equal(jan.totals.reversalDebits.amount,100000000);
    assert.equal(jan.totals.netCashIn,correction?-10000000:-100000000);assert.equal(jan.totals.cashOut.amount,0);
    assert.equal(dec.totals.netCashIn+jan.totals.netCashIn,correction?90000000:0);
    assert.equal(jan.daily.reduce((sum,row)=>sum+BigInt(row.netCashIn),0n),BigInt(jan.totals.netCashIn));
    assert.equal(jan.totals.transactionCount,correction?2:1);assert.equal(publicCashFlow(jan).totals.netCashIn,jan.totals.netCashIn);
});
test('same-period correction retains original plus adjustment rows and one net original amount',()=>{
    const f=cashInRevisionFixture();f.original.postedAt=new Date('2027-01-01');
    const report=cashFlow(f,'2027-01');assert.equal(report.totals.grossCashIn.amount,190000000);
    assert.equal(report.totals.reversalDebits.amount,100000000);assert.equal(report.totals.netCashIn,90000000);assert.equal(report.totals.transactionCount,3);
});
test('Account Movement preserves OUT reversal, replacement classification, links and complete totals across pages',async()=>{
    const f=cashInRevisionFixture(),first=await accountMovement(f,'2027-01',{limit:'1'});
    assert.equal(first.totals.netCashIn,-10000000);assert.equal(first.totals.netExternalMovement,-10000000);
    assert.equal(first.totals.externalCashOut.amount,0);assert.equal(first.rows[0].category,'replacementCredit');
    assert.equal(first.rows[0].correctionTransactionId,String(f.reversal._id));
    const second=await accountMovement(f,'2027-01',{limit:'1',cursor:first.pagination.nextCursor});
    assert.equal(second.rows[0].direction,'OUT');assert.equal(second.rows[0].category,'cashInReversal');
    assert.equal(second.rows[0].reversesTransactionId,String(f.original._id));assert.equal(second.totals.netCashIn,-10000000);
    assert.equal(publicAccountMovementReport(second).rows[0].reason,'Amount corrected');
});
test('Allocation Movement uses persisted LEAF share, supports archived metadata, never current policy distribution',async()=>{
    const f=cashInRevisionFixture(),report=await allocationMovement(f,'2027-01');
    assert.equal(report.totals.grossCashIn.amount,54000000);assert.equal(report.totals.reversalDebits.amount,60000000);
    assert.equal(report.totals.netCashIn,-6000000);assert.equal(report.totals.cashOut.amount,0);
    assert.equal(report.totals.netAllocationMovement,-6000000);assert.equal(report.allocation.status,'ARCHIVED');
    assert.equal(publicAllocationMovementReport(report).rows[1].direction,'OUT');
});
test('Dashboard primary Net Cash In is signed; guard-based current balances remain positive',()=>{
    const f=cashInRevisionFixture(),root=f.policies[0].entries[0];
    const leaf=row=>({_id:row.allocationId,parentId:row.parentId,nodeKind:'LEAF',name:'Current '+row.name,status:'ACTIVE',children:[]});
    const input={accounts:[{_id:f.original.accountId,code:'CASH',name:'Synthetic',type:'CASH',status:'ACTIVE'}],
        physicalGuards:[{accountId:f.original.accountId,balance:90000000,version:4}],
        hierarchy:[{_id:root.allocationId,parentId:null,nodeKind:'GROUP',name:'Current group',status:'ACTIVE',children:f.policies[0].entries.slice(1).map(leaf)}],
        allocationGuards:f.allocations.filter(row=>row.transactionId.equals(f.reversal._id)).map(row=>({allocationId:row.allocationId,balance:row.balanceAfter,sequence:row.sequence})),
        transactions:enriched(f),period:parseCashFlowQuery({month:'2027-01'}),snapshotAt:cutoff.toISOString()};
    const report=buildDashboard(input);assert.equal(report.netCashIn,-10000000);assert.equal(report.netExternalMovement,-10000000);
    assert.equal(report.physicalTotal,90000000);assert.equal(report.allocationTotal,90000000);
    assert.equal(report.activity.find(row=>row.type==='CASH_OUT').amount,0);
});
for(const reportName of ['cash-flow','account-movements','allocation-movements'])test(`${reportName} CSV v3 retains exact signed net, separate reversal and immutable references`,async()=>{
    const f=cashInRevisionFixture(),data=reportName==='cash-flow'?cashFlow(f,'2027-01'):reportName==='account-movements'?await accountMovement(f,'2027-01'):await allocationMovement(f,'2027-01');
    const context={check(){}};const records=exportRecords(reportName,data,cutoff.toISOString(),context);
    assert.equal(records.metadata.find(row=>row.key==='schemaVersion').value,'3');
    const csv=encodeReportCsv(records,context).toString('utf8');assert.match(csv,/"totals.netCashIn","-\d+"/);
    assert.match(csv,/reversalDebits/);
    if(reportName!=='cash-flow'){assert.match(csv,/CASH_IN_REVERSAL/);assert.match(csv,/cashInReversal/);assert.match(csv,new RegExp(String(f.original._id)));assert.match(csv,new RegExp(String(f.replacement._id)));}
});
test('relationship corruption maps to all-or-error export, never a successful partial file',()=>{
    assert.deepEqual(exportError(new CashInRevisionReadError()),{status:500,code:'EXPORT_DATA_INVALID'});
});
test('gross and signed net overflow reject rather than round or clamp',()=>{
    const max=Number.MAX_SAFE_INTEGER;
    assert.throws(()=>cashInReporting({ordinaryCashIn:{amount:max,count:1},replacementCredits:{amount:1,count:1}}));
    assert.throws(()=>buildCashFlow([{_id:{type:'CASH_IN_REVERSAL',date:'2027-01-01'},amount:decimal(max),count:decimal(1),invalid:0},
        {_id:{type:'CASH_OUT',date:'2027-01-01'},amount:decimal(1),count:decimal(1),invalid:0}],parseCashFlowQuery({month:'2027-01'}),cutoff),CashFlowDataError);
});
test('posting enum and strict existing Cash In parser still reject reversal intents',()=>{
    assert.equal(READ_TRANSACTION_TYPE.CASH_IN_REVERSAL,'CASH_IN_REVERSAL');assert.equal(TRANSACTION_TYPE.CASH_IN_REVERSAL,undefined);
    assert.throws(()=>parseCashInHttpCommand({type:'CASH_IN_REVERSAL',reversesTransactionId:String(revisionId(1)),amount:100}));
});

test('Cash Flow repository validates monthly revision relationships and aggregates in the same snapshot',async()=>{
    const {revisionMockDatabase}=await import('../test-support/cash-in-revision-fixtures.js');
    const {CashFlowReadRepository}=await import('../src/modules/reports/cash-flow-read-repository.js');
    const f=cashInRevisionFixture(),mock=revisionMockDatabase(f);let end=0;
    const session={withTransaction:async(fn,options)=>{assert.equal(options.readConcern.level,'snapshot');return fn();},endSession:async()=>{end++;}};
    const repository=new CashFlowReadRepository({client:{db:()=>mock.database,startSession:()=>session},databaseName:'synthetic',now:()=>cutoff});
    const report=await repository.read({month:'2027-01'});
    assert.equal(report.totals.netCashIn,-10000000);assert.equal(report.totals.cashOut.amount,0);assert.equal(end,1);
    assert.ok(mock.calls.every(call=>call.options.session===session));assert.equal(mock.calls.filter(call=>call.pipeline).length,1);
    f.reversal.reversesTransactionId=revisionId(999);
    const previous=mock.calls.filter(call=>call.pipeline).length;
    await assert.rejects(repository.read({month:'2027-01'}),CashInRevisionReadError);
    assert.equal(mock.calls.filter(call=>call.pipeline).length,previous);assert.equal(end,2);
});

test('Cash Out Summary JSON/detail/CSV exclude adjustment money while validating the same history',async()=>{
    const {summaryMemoryRepository}=await import('../test-support/cash-out-summary-fixture.js');
    const f=cashInRevisionFixture(),accountId=f.original.accountId,allocationId=revisionId(8);
    const out={_id:revisionId(50),transactionNo:'CO-SYNTHETIC',type:'CASH_OUT',status:'POSTED',amount:10,accountId,allocationId,
        postedAt:new Date('2027-01-11T00:00:00Z'),transactionAt:new Date('2027-01-11T00:00:00Z')};
    const fixture={control:{_id:'GLOBAL',revision:1,fenceVersion:1},policies:f.policies,
        allocations:f.policies[0].entries.map(row=>({_id:row.allocationId,parentId:row.parentId,nodeKind:row.nodeKind,name:row.name,status:'ACTIVE'})),
        accounts:[{_id:accountId,code:'CASH',name:'Synthetic cash',type:'CASH',status:'ACTIVE'}],transactions:[...f.records,out],
        physicalEntries:[...f.physical,{_id:revisionId(51),transactionId:out._id,accountId,entryNo:1,direction:'OUT',amount:10,sequence:5,balanceBefore:90000000,balanceAfter:89999990}],
        allocationEntries:[...f.allocations,{_id:revisionId(52),transactionId:out._id,allocationId,transactionType:'CASH_OUT',entryNo:1,direction:'OUT',amount:10,sequence:5,balanceBefore:54000000,balanceAfter:53999990}]};
    const repo=summaryMemoryRepository({fixture}).repo;repo.now=()=>cutoff;
    const before=JSON.stringify(fixture),summary=await repo.read({month:'2027-01'}),detail=await repo.readTransactions({month:'2027-01'});
    assert.equal(summary.totals.totalCashOut,10);assert.equal(summary.totals.uniqueTransactionCount,1);assert.equal(detail.rows.length,1);assert.equal(detail.rows[0].type,'CASH_OUT');
    const context={check(){}};const csv=encodeReportCsv(exportRecords('cash-out-summary',summary,cutoff.toISOString(),context,{month:'2027-01'}),context).toString();
    assert.ok(!csv.includes('CASH_IN_REVERSAL'));assert.equal(JSON.stringify(fixture),before);
    fixture.transactions.find(row=>row.type==='CASH_IN_REVERSAL').reversesTransactionId=revisionId(999);
    await assert.rejects(repo.read({month:'2027-01'}),CashInRevisionReadError);
});

test('missing replacement marker cannot hide a malformed incoming relationship outside the month',async()=>{
    const {revisionMockDatabase}=await import('../test-support/cash-in-revision-fixtures.js');
    const {CashFlowReadRepository}=await import('../src/modules/reports/cash-flow-read-repository.js');
    const f=cashInRevisionFixture();delete f.replacement.correctionTransactionId;
    f.reversal.postedAt=new Date('2027-02-10');f.reversal.transactionAt=f.reversal.postedAt;
    const mock=revisionMockDatabase(f),session={withTransaction:async fn=>fn(),endSession:async()=>{}};
    const repository=new CashFlowReadRepository({client:{db:()=>mock.database,startSession:()=>session},databaseName:'synthetic',now:()=>cutoff});
    await assert.rejects(repository.read({month:'2027-01'}),CashInRevisionReadError);
    assert.equal(mock.calls.filter(call=>call.pipeline).length,0);
});

for(const correction of [true,false])test(`subsequent ${correction?'correction':'full reversal'} of a replacement reconciles across three periods`,async()=>{
    const {extendRevisionFixture}=await import('../test-support/cash-in-revision-fixtures.js');
    const f=cashInRevisionFixture();extendRevisionFixture(f,{correction});
    const reports=['2026-12','2027-01','2027-02'].map(month=>cashFlow(f,month,new Date('2027-03-01')));
    assert.deepEqual(reports.map(report=>report.totals.netCashIn),[100000000,-10000000,correction?-10000000:-90000000]);
    assert.equal(reports.reduce((sum,report)=>sum+BigInt(report.totals.netCashIn),0n),correction?80000000n:0n);
    assert.ok(reports.every(report=>report.totals.cashOut.amount===0));
});
