import test from 'node:test';
import assert from 'node:assert/strict';
import {Decimal128} from 'mongodb';
import {cashOutReporting,validateCashOutReporting,TRANSACTION_TYPE,READ_TRANSACTION_TYPE} from '@zhr-finance/contracts';
import {cashOutReadFixture,cashOutReadId as id} from '../test-support/cash-out-revision-fixtures.js';
import {revisionMockDatabase} from '../test-support/cash-in-revision-fixtures.js';
import {validateCashOutRevisionGraph,CashOutRevisionReadError} from '../src/modules/transactions/cash-out-revision-read.js';
import {parseCashFlowQuery,buildCashFlow,cashFlowPipeline,CashFlowReadRepository} from '../src/modules/reports/cash-flow-read-repository.js';
import {buildAccountMovementReport,parseAccountMovementQuery,accountMovementIntegrityPipeline} from '../src/modules/reports/account-movement-read-repository.js';
import {buildAllocationMovementReport,parseAllocationMovementQuery,allocationMovementMissingPipeline} from '../src/modules/reports/allocation-movement-read-repository.js';
import {buildDashboard} from '../src/modules/dashboard/dashboard-read-repository.js';
import {publicDashboard} from '../src/modules/dashboard/dashboard-read-routes.js';
import {publicCashFlow} from '../src/modules/reports/cash-flow-read-routes.js';
import {publicAccountMovementReport} from '../src/modules/reports/account-movement-read-routes.js';
import {publicAllocationMovementReport} from '../src/modules/reports/allocation-movement-read-routes.js';
import {publicFinancialTransaction} from '../src/modules/transactions/financial-transaction-read-routes.js';
import {FinancialTransactionReadRepository} from '../src/modules/transactions/financial-transaction-read-repository.js';
import {summaryMemoryRepository} from '../test-support/cash-out-summary-fixture.js';
import {publicCashOutSummary} from '../src/modules/reports/cash-out-summary-read-routes.js';
import {publicCashOutTransactions} from '../src/modules/reports/cash-out-summary-transactions-domain.js';
import {exportRecords} from '../src/modules/reports/report-export-service.js';
import {encodeReportCsv} from '../src/modules/reports/report-export-csv.js';
import {exportError} from '../src/modules/reports/report-export-routes.js';
const cutoff=new Date('2027-02-01T00:00:00Z');
export function enrichedCashOut(f){const metadata=validateCashOutRevisionGraph(f.records,f.physical,f.allocations);return f.records.map(row=>({...row,...metadata.get(String(row._id))}));}
export function cashOutFlow(f,month,asOf=cutoff){const period=parseCashFlowQuery({month}),grouped=new Map();
    for(const row of f.records.filter(row=>row.status==='POSTED'&&row.postedAt>=period.periodStart&&row.postedAt<period.periodEndExclusive&&row.postedAt<asOf)){
        const type=row.correctionTransactionId?'CASH_OUT_REPLACEMENT':row.type,date=new Date(row.postedAt.getTime()+7*3600000).toISOString().slice(0,10),key=date+type;
        const metric=grouped.get(key)??{_id:{type,date},amount:0n,count:0n,invalid:0};metric.amount+=BigInt(row.amount);metric.count++;grouped.set(key,metric);}
    return buildCashFlow([...grouped.values()].map(row=>({...row,amount:Decimal128.fromString(String(row.amount)),count:Decimal128.fromString(String(row.count))})),period,asOf);
}
async function movements(f,month,{allocation=false,limit='50',cursor}={}){
    const owner=allocation?f.original.allocationId:f.original.accountId;
    const parsed=(allocation?parseAllocationMovementQuery:parseAccountMovementQuery)({[allocation?'allocationId':'accountId']:String(owner),month,limit,...(cursor?{cursor}:{})});
    const transactions=enrichedCashOut(f).filter(row=>allocation||row.postedAt>=parsed.periodStart&&row.postedAt<parsed.periodEndExclusive&&row.postedAt<cutoff)
        .map(row=>({...row,ledgers:(allocation?f.allocations:f.physical).filter(entry=>entry.transactionId.equals(row._id))}))
        .sort((a,b)=>b.postedAt-a.postedAt||String(b._id).localeCompare(String(a._id)));
    return allocation?buildAllocationMovementReport({allocation:{_id:owner,parentId:id(700),name:'Current leaf',nodeKind:'LEAF',status:'ARCHIVED'},transactions,parsed,cutoff,snapshotAt:cutoff.toISOString()}):
        buildAccountMovementReport({account:{_id:owner,code:'CASH',name:'Synthetic cash',type:'CASH',status:'INACTIVE'},transactions,parsed,cutoff,snapshotAt:cutoff.toISOString()});
}
function summaryFixture(f){return {control:{_id:'GLOBAL',revision:1,fenceVersion:1},allocations:[{_id:id(700),name:'Current group',parentId:null,nodeKind:'GROUP',status:'INACTIVE'},
    {_id:id(750),name:'Nested',parentId:id(700),nodeKind:'GROUP',status:'ARCHIVED'},{_id:f.original.allocationId,name:'Current leaf',parentId:id(750),nodeKind:'LEAF',status:'ARCHIVED'}],
    accounts:[{_id:f.original.accountId,code:'CASH',name:'Synthetic cash',type:'CASH',status:'INACTIVE'}],transactions:f.records,physicalEntries:f.physical,allocationEntries:f.allocations,policies:[]};}
for(const [corrections,terminalReversal] of [[0,true],[1,false],[3,false],[3,true]])test(`CO financial reporting ${corrections} corrections terminal=${terminalReversal}`,async()=>{
    const f=cashOutReadFixture({corrections,terminalReversal}),before=JSON.stringify(f),dec=cashOutFlow(f,'2026-12'),jan=cashOutFlow(f,'2027-01');
    const expected=terminalReversal?0:90+corrections-1;
    assert.equal(dec.totals.netCashOut,100);assert.equal(dec.totals.netCashOut+jan.totals.netCashOut,expected);
    assert.equal(jan.totals.netCashIn,0);assert.equal(jan.totals.cashIn.amount,0);assert.equal(jan.totals.netExternalMovement,-jan.totals.netCashOut);
    assert.equal(jan.daily.reduce((n,row)=>n+BigInt(row.netCashOut),0n),BigInt(jan.totals.netCashOut));
    assert.equal(jan.totals.cashOut.amount,jan.totals.grossCashOut.amount);assert.equal(publicCashFlow(jan).totals.netCashOut,jan.totals.netCashOut);
    for(const allocation of [false,true]){
        const report=await movements(f,'2027-01',{allocation}),serialized=(allocation?publicAllocationMovementReport:publicAccountMovementReport)(report);
        assert.equal(serialized.totals.netCashOut,jan.totals.netCashOut);assert.equal(serialized.totals.reversalCredits.count,corrections+(terminalReversal?1:0));
        for(const row of serialized.rows)assert.equal(row.direction,row.type==='CASH_OUT_REVERSAL'?'IN':'OUT');
    }
    const fixture=summaryFixture(f),repo=summaryMemoryRepository({fixture}).repo;repo.now=()=>cutoff;
    for(const filters of [{},{rootAllocationId:String(id(700))},{rootAllocationId:String(id(750))},{rootAllocationId:String(f.original.allocationId)},{accountId:String(f.original.accountId)}]){
        const query={month:'2027-01',...filters},summary=await repo.read(query),detail=await repo.readTransactions(query);
        assert.equal(summary.totals.totalCashOut,jan.totals.grossCashOut.amount);assert.equal(summary.totals.netCashOut,jan.totals.netCashOut);
        assert.equal(summary.totals.uniqueTransactionCount,corrections);assert.equal(summary.totals.activityTransactionCount,2*corrections+(terminalReversal?1:0));
        assert.equal(detail.rows.reduce((n,row)=>n+(row.direction==='IN'?-1n:1n)*BigInt(row.amount),0n),BigInt(summary.totals.netCashOut));
        assert.deepEqual(publicCashOutSummary(summary,query),summary);assert.deepEqual(publicCashOutTransactions(detail,query),detail);
        assert.ok(summary.nodes.every(node=>node.shareOfFilteredTotalBps===(corrections?10000:null)));
        assert.ok(summary.nodes.every(node=>node.netCashOut===summary.totals.netCashOut));
    }
    assert.equal(JSON.stringify(f),before);
});
test('December 100, January reversal 100 and replacement 90 produce January -10, cumulative 90',()=>{
    const f=cashOutReadFixture();assert.equal(cashOutFlow(f,'2027-01').totals.netCashOut,-10);assert.equal(cashOutFlow(f,'2026-12').totals.netCashOut,100);
});
test('zero net with nonzero activity preserves counts and gross denominator',async()=>{
    const f=cashOutReadFixture({corrections:0,terminalReversal:true});f.original.postedAt=new Date('2027-01-01');
    const r=cashOutFlow(f,'2027-01');assert.equal(r.totals.netCashOut,0);assert.equal(r.totals.transactionCount,2);assert.equal(r.totals.grossCashOut.amount,100);
    const repo=summaryMemoryRepository({fixture:summaryFixture(f)}).repo;repo.now=()=>cutoff;const summary=await repo.read({month:'2027-01'});
    assert.equal(summary.totals.netCashOut,0);assert.equal(summary.totals.activityTransactionCount,2);assert.deepEqual(summary.chartNodeIds,[String(id(700))]);
});
test('physical and LEAF ledger window opening + credits - debits = closing, without claiming monthly balances',async()=>{
    const f=cashOutReadFixture({corrections:3,terminalReversal:true});
    for(const rows of [f.physical,f.allocations]){const ordered=rows.toSorted((a,b)=>a.sequence-b.sequence);
        let balance=BigInt(ordered[0].balanceBefore),credits=0n,debits=0n;
        for(const row of ordered){assert.equal(BigInt(row.balanceBefore),balance);if(row.direction==='IN')credits+=BigInt(row.amount);else debits+=BigInt(row.amount);balance+=(row.direction==='IN'?1n:-1n)*BigInt(row.amount);assert.equal(BigInt(row.balanceAfter),balance);}
        assert.equal(BigInt(ordered[0].balanceBefore)+credits-debits,BigInt(ordered.at(-1).balanceAfter));assert.ok(ordered.every(row=>row.balanceAfter>=0));}
});
test('movement pagination includes credit/debit once; totals independent of page',async()=>{
    const f=cashOutReadFixture({corrections:3}),seen=[];let cursor;
    do{const r=await movements(f,'2027-01',{limit:'1',cursor});assert.equal(r.totals.netCashOut,-8);seen.push(r.rows[0].transactionId);cursor=r.pagination.nextCursor;}while(cursor);
    assert.equal(seen.length,6);assert.equal(new Set(seen).size,6);
});
test('Dashboard primary net Cash Out is signed; authoritative guards stay nonnegative',()=>{
    const f=cashOutReadFixture(),last=f.physical.at(-1),leaf={_id:f.original.allocationId,parentId:id(700),name:'Current leaf',nodeKind:'LEAF',status:'ARCHIVED',children:[]};
    const r=publicDashboard(buildDashboard({accounts:summaryFixture(f).accounts,physicalGuards:[{accountId:f.original.accountId,balance:last.balanceAfter,version:last.sequence}],hierarchy:[{_id:id(700),parentId:null,name:'Current group',nodeKind:'GROUP',status:'ACTIVE',children:[leaf]}],allocationGuards:[{allocationId:leaf._id,balance:last.balanceAfter,sequence:last.sequence}],transactions:enrichedCashOut(f),period:parseCashFlowQuery({month:'2027-01'}),snapshotAt:cutoff.toISOString()}));
    assert.equal(r.recentTransactions.find(row=>row.id===String(f.replacement._id)).correctionTransactionId,String(f.reversal._id));assert.equal(r.netCashOut,-10);assert.equal(r.netCashIn,0);assert.equal(r.netExternalMovement,10);assert.equal(r.physicalTotal,last.balanceAfter);assert.equal(r.allocationTotal,last.balanceAfter);
});
test('legacy fallback is exact; partial metrics, unsafe values, overflow and forged net fail closed',()=>{
    assert.equal(validateCashOutReporting({}, {amount:100,count:1}).netCashOut,100);
    for(const row of [{reversalCredits:{amount:1,count:1}},{...cashOutReporting({ordinaryCashOut:{amount:100,count:1}}),netCashOut:99}])assert.throws(()=>validateCashOutReporting(row,{amount:100,count:1}));
    assert.throws(()=>cashOutReporting({ordinaryCashOut:{amount:Number.MAX_SAFE_INTEGER,count:1},replacementDebits:{amount:1,count:1}}));
    assert.throws(()=>cashOutReporting({ordinaryCashOut:{amount:1.1,count:1}}));
    assert.equal(cashOutReporting({ordinaryCashOut:{amount:0,count:0},reversalCredits:{amount:Number.MAX_SAFE_INTEGER,count:1}}).netCashOut,-Number.MAX_SAFE_INTEGER);
});
for(const report of ['cash-flow','account-movements','allocation-movements','cash-out-summary'])test(report+' CSV explicit schema and signed values with injection-safe reason',async()=>{
    const f=cashOutReadFixture();f.reversal.reason='=SUM(A1)\n"Synthetic",reason';
    let data,query={month:'2027-01'};
    if(report==='cash-flow')data=cashOutFlow(f,query.month);
    else if(report==='cash-out-summary'){const repo=summaryMemoryRepository({fixture:summaryFixture(f)}).repo;repo.now=()=>cutoff;data=await repo.read(query);}
    else data=await movements(f,query.month,{allocation:report==='allocation-movements'});
    const context={check(){}},records=exportRecords(report,data,cutoff.toISOString(),context,query),csv=encodeReportCsv(records,context).toString();
    assert.equal(records.metadata.find(row=>row.key==='schemaVersion').value,report==='cash-out-summary'?'2':'3');
    assert.match(csv,/"totals.netCashOut","-10"/);assert.match(csv,/reversalCredits/);
    if(report.includes('movements')){assert.match(csv,/cashOutReversal/);assert.ok(csv.includes('\t=SUM(A1)'));assert.match(csv,/CASH_OUT_REVERSAL/);}
});
test('public history/detail handles COR filter, immutable POSTED, exact links, no secrets and no CO capability',async()=>{
    const f=cashOutReadFixture(),mock=revisionMockDatabase(f);let ended=0;
    const repo=new FinancialTransactionReadRepository({client:{db:()=>mock.database,startSession:()=>({withTransaction:async fn=>fn(),endSession:async()=>ended++})},databaseName:'synthetic'});
    const page=await repo.list({type:READ_TRANSACTION_TYPE.CASH_OUT_REVERSAL});assert.equal(page.items.length,1);
    for(const record of f.records){record.requestHash='SECRET';record.idempotencyKey='SECRET';const dto=publicFinancialTransaction(await repo.findById(record._id));
        assert.equal(dto.status,'POSTED');assert.ok(!JSON.stringify(dto).includes('SECRET'));if(record.type==='CASH_OUT_REVERSAL')assert.equal(dto.reversesTransactionId,String(f.original._id));}
    assert.equal(ended,4);assert.equal(TRANSACTION_TYPE.CASH_OUT_REVERSAL,undefined);
});
test('monthly repository validates outside-month source in same snapshot before aggregation',async()=>{
    const f=cashOutReadFixture(),mock=revisionMockDatabase(f),session={withTransaction:async(fn,options)=>{assert.equal(options.readConcern.level,'snapshot');return fn();},endSession:async()=>{}};
    // Fixture aggregation adapter is deliberately not used: inspect integrity first.
    f.reversal.accountId=id(999);
    const repo=new CashFlowReadRepository({client:{db:()=>mock.database,startSession:()=>session},databaseName:'synthetic',now:()=>cutoff});
    await assert.rejects(repo.read({month:'2027-01'}),{code:'REVISION_DATA_INVALID'});assert.equal(mock.calls.filter(call=>call.pipeline).length,0);
    assert.ok(mock.calls.every(call=>call.options.session===session));
});
test('pipeline read contracts retain POSTED/WIB/cutoff, recognize COR and exclude reallocation from physical',()=>{
    const p=parseCashFlowQuery({month:'2027-01'}),pipeline=cashFlowPipeline(p,new Date('2027-01-01T00:00:00Z'));
    assert.equal(pipeline[0].$match.postedAt.$gte.toISOString(),'2026-12-31T17:00:00.000Z');assert.equal(pipeline[0].$match.postedAt.$lt.toISOString(),'2027-01-01T00:00:00.000Z');
    assert.ok(JSON.stringify(pipeline).includes('CASH_OUT_REPLACEMENT'));assert.ok(JSON.stringify(pipeline).includes('CASH_OUT_REVERSAL'));
    assert.ok(JSON.stringify(accountMovementIntegrityPipeline(String(id(400)))).includes('CASH_OUT_REVERSAL'));
    assert.ok(JSON.stringify(allocationMovementMissingPipeline({...p,allocationId:String(id(800))},cutoff)).includes('CASH_OUT_REVERSAL'));
});
test('corrupt or excessive graph never becomes a successful CSV attachment',()=>{
    assert.deepEqual(exportError(new CashOutRevisionReadError()),{status:500,code:'EXPORT_DATA_INVALID'});
    assert.deepEqual(exportError(new CashOutRevisionReadError('REVISION_LIMIT_EXCEEDED')),{status:409,code:'REVISION_LIMIT_EXCEEDED'});
});

test('Cash Out read routes preserve role boundaries, no-store and unavailable CO writer; no mutation routes',async()=>{
    const {default:Fastify}=await import('fastify'),{registerFinancialReadRoutes}=await import('../src/modules/transactions/financial-transaction-read-routes.js');
    const f=cashOutReadFixture(),mock=revisionMockDatabase(f),repo=new FinancialTransactionReadRepository({client:{db:()=>mock.database,startSession:()=>({withTransaction:async fn=>fn(),endSession:async()=>{}})},databaseName:'synthetic'});
    for(const role of ['ADMIN','FINANCE','VIEWER','anonymous']){
        const app=Fastify(),guards={requireAuth:async(request,reply)=>{if(role==='anonymous')return reply.code(401).send({error:{code:'UNAUTHORIZED'}});request.authUser={_id:id(500),role,status:'ACTIVE'};},authorizeRoles:(...roles)=>async(_request,reply)=>{if(!roles.includes(role))return reply.code(403).send({error:{code:'FORBIDDEN'}});}};
        await app.register(registerFinancialReadRoutes,{prefix:'/transactions',transactions:repo,guards});
        const {registerCashFlowReadRoutes}=await import('../src/modules/reports/cash-flow-read-routes.js');
        await app.register(registerCashFlowReadRoutes,{prefix:'/reports',cashFlow:{read:async()=>cashOutFlow(f,'2027-01')},guards});
        try{
            const detail=await app.inject({url:'/transactions/'+String(f.reversal._id)});assert.equal(detail.statusCode,role==='anonymous'?401:200);assert.equal(detail.headers['cache-control'],'no-store');
            if(role!=='anonymous'){assert.equal(detail.json().transaction.type,'CASH_OUT_REVERSAL');assert.equal(detail.json().capabilities.cashOutRevision?.available??false,false);}
            const report=await app.inject({url:'/reports/cash-flow?month=2027-01'});assert.equal(report.statusCode,role==='anonymous'?401:role==='VIEWER'?403:200);
            if(report.statusCode===200)assert.equal(report.json().totals.netCashOut,-10);
            const write=await app.inject({method:'POST',url:'/transactions/'+String(f.original._id)+'/cash-out/reversal',payload:{reason:'Not implemented'}});assert.equal(write.statusCode,404);
        }finally{await app.close();}
    }
});
