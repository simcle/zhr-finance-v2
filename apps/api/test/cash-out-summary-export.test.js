import test from 'node:test';
import assert from 'node:assert/strict';
import { summaryExportFixture } from '../test-support/cash-out-summary-export-fixture.js';
import { cashOutSummaryFixture, summaryExpenseFixture, summaryOid as oid, summaryQuery as query } from '../test-support/cash-out-summary-fixture.js';
import { parseCsv, summaryOf } from '../test-support/report-export-fixture.js';
import { CASH_OUT_SUMMARY_EXPORT_COLUMNS } from '../src/modules/reports/cash-out-summary-export.js';
import { encodeReportCsv } from '../src/modules/reports/report-export-csv.js';
import { createExportContext, EXPORT_MAX_BYTES } from '../src/modules/reports/report-export-budget.js';
import { CashOutSummaryDataError, CashOutSummaryLimitError } from '../src/modules/reports/cash-out-summary-domain.js';
import { createApp } from '../src/app.js';
const report = 'cash-out-summary';
const csv = async (f, q = query) => parseCsv((await f.service.prepare(report, q)).body);
const metadata = rows => Object.fromEntries(rows.filter(r => r[0] === 'METADATA').map(r => [r[1], r[2]]));
const details = rows => rows.filter(r => r[0] === 'DETAIL').map(r => Object.fromEntries(rows[0].slice(3).map((key, i) => [key, r[i + 3]])));

test('CO-03 33 columns, version 2 framing, BOM/CRLF, totals once and kind-specific money', async () => {
    const f = summaryExportFixture(), file = await f.service.prepare(report, query), rows = parseCsv(file.body), summary = summaryOf(rows), ds = details(rows);
    assert.deepEqual(rows[0].slice(3), ['allocationId','parentId','depth','nodeKind','name','status','leafCashOutRupiah','groupRollupCashOutRupiah','uniqueTransactionCount','allocationEntryCount','shareOfFilteredTotalBps',...['leaf','groupRollup'].flatMap(kind=>[...['ordinaryCashOut','replacementDebits','grossCashOut','reversalCredits'].flatMap(key=>[key+'.amount',key+'.count']),'netCashOut','reversalTransactionCount','activityTransactionCount'].map(key=>kind+'.'+key))]);
    assert.deepEqual([...file.body.subarray(0, 3)], [239,187,191]); assert.ok(file.body.toString().includes('\r\n'));
    assert.ok(rows.every(r => r.length === 36)); assert.deepEqual(summary, { 'totals.totalCashOut':'1000', 'totals.uniqueTransactionCount':'4', 'totals.allocationEntryCount':'4', 'totals.ordinaryCashOut.amount':'1000','totals.ordinaryCashOut.count':'4','totals.replacementDebits.amount':'0','totals.replacementDebits.count':'0','totals.grossCashOut.amount':'1000','totals.grossCashOut.count':'4','totals.reversalCredits.amount':'0','totals.reversalCredits.count':'0','totals.netCashOut':'1000','totals.reversalTransactionCount':'0','totals.activityTransactionCount':'4' });
    assert.equal(ds.length, 7);assert.equal(ds.reduce((sum,node)=>sum+BigInt(node['leaf.netCashOut']||'0'),0n),1000n);assert.ok(ds.every(node=>node.nodeKind==='GROUP'?node['leaf.netCashOut']==='':node['groupRollup.netCashOut']==='')); assert.equal(ds.reduce((sum, n) => sum + BigInt(n.leafCashOutRupiah || '0'), 0n), 1000n);
    for (const n of ds) assert.equal(n.nodeKind === 'GROUP' ? n.leafCashOutRupiah : n.groupRollupCashOutRupiah, '');
    assert.equal(ds[0].groupRollupCashOutRupiah, '600'); assert.equal(ds.find(n=>n.allocationId===String(oid(2))).groupRollupCashOutRupiah, '600');
    assert.deepEqual(ds.map(n => n.allocationId), [1,5,2,3,4,6,7].map(n => String(oid(n))));
    assert.match(file.filename, /^zhr-finance-cash-out-summary_all_all-accounts_2026-11_[A-Za-z0-9]+\.csv$/);
    assert.ok(!file.body.toString().includes('PRIVATE'));
});
for (const [label, filters, total, count, nodes] of [
    ['all', {},1000,4,7], ['GROUP',{rootAllocationId:String(oid(2))},600,3,3], ['LEAF',{rootAllocationId:String(oid(3))},300,2,1],
    ['inactive account',{accountId:String(oid(21))},300,1,7], ['combined',{rootAllocationId:String(oid(2)),accountId:String(oid(21))},300,1,3],
    ['archived zero LEAF',{rootAllocationId:String(oid(5))},0,0,1], ['empty month',{month:'2025-02'},0,0,7]
]) test('CSV agrees with Summary: '+label, async () => {
    const f = summaryExportFixture(), q = {...query,...filters}, data = await f.repo.read(q), rows = await csv(f,q), ds = details(rows), meta=metadata(rows);
    assert.equal(summaryOf(rows)['totals.totalCashOut'],String(total)); assert.equal(summaryOf(rows)['totals.uniqueTransactionCount'],String(count));
    assert.deepEqual(ds.map(n=>n.allocationId),data.nodes.map(n=>n.allocationId));assert.equal(ds.length,nodes);
    assert.equal(meta['appliedFilters.accountId'], filters.accountId ?? ''); assert.equal(meta.metadataBasis,'current'); assert.equal(meta.hierarchyBasis,'current');assert.equal(meta.hierarchyRevision,'8');
    if(filters.rootAllocationId)assert.equal(ds[0].depth,'0');
    for(const n of ds)assert.equal(n.shareOfFilteredTotalBps,total===0?'':String(data.nodes.find(d=>d.allocationId===n.allocationId).shareOfFilteredTotalBps));
});
for(const [label,dates,total] of [
    ['WIB start/end',['2026-10-31T16:59:59.999Z','2026-10-31T17:00:00.000Z','2026-11-30T16:59:59.999Z','2026-11-30T17:00:00.000Z'],5],
    ['cutoff exclusive',['2026-11-02T00:00:00.000Z','2026-11-02T00:00:00.001Z'],1]
])test(label,async()=>{
    const f=summaryExportFixture({fixture:summaryExpenseFixture(dates.map((_,i)=>i+1),dates)});
    if(label==='cutoff exclusive')f.repo.now=()=>new Date('2026-11-02T00:00:00.001Z');
    const rows=await csv(f);assert.equal(summaryOf(rows)['totals.totalCashOut'],String(total));
    assert.equal(metadata(rows).periodStart,'2026-10-31T17:00:00.000Z');assert.equal(metadata(rows).periodEndExclusive,'2026-11-30T17:00:00.000Z');assert.equal(metadata(rows).dateBasis,'postedAt');assert.equal(metadata(rows).status,'POSTED');
});
for(const amount of [0,1,1000000000001,Number.MAX_SAFE_INTEGER])test('Exact integer amount '+amount,async()=>{
    const f=summaryExportFixture({fixture:summaryExpenseFixture(amount===0?[]:[amount])});const rows=await csv(f);assert.equal(summaryOf(rows)['totals.totalCashOut'],String(amount));
});
for(const [label,change] of [
    ['missing physical',f=>f.physicalEntries=f.physicalEntries.filter(e=>!e.transactionId.equals(oid(101)))],
    ['missing allocation',f=>f.allocationEntries=f.allocationEntries.filter(e=>!e.transactionId.equals(oid(101)))],
    ['duplicate physical',f=>f.physicalEntries.push({...f.physicalEntries.find(e=>e.transactionId.equals(oid(101))),_id:oid(88888)})],
    ['duplicate allocation',f=>f.allocationEntries.push({...f.allocationEntries.find(e=>e.transactionId.equals(oid(101))),_id:oid(88888)})],
    ['wrong account',f=>f.physicalEntries.find(e=>e.transactionId.equals(oid(101))).accountId=oid(21)],
    ['wrong allocation',f=>f.allocationEntries.find(e=>e.transactionId.equals(oid(101))).allocationId=oid(7)],
    ['amount mismatch',f=>f.allocationEntries.find(e=>e.transactionId.equals(oid(101))).amount++],
    ['balance mismatch',f=>f.allocationEntries.find(e=>e.transactionId.equals(oid(101))).balanceAfter++],
    ['invalid hierarchy outside filter',f=>f.allocations.at(-1).parentId=oid(99999)],
    ['global orphan ledger',f=>f.allocationEntries.push({...f.allocationEntries.at(-1),_id:oid(88888),transactionType:'CASH_OUT',transactionId:oid(99999)})],
    ['unsafe amount',f=>f.transactions.find(t=>t.type==='CASH_OUT').amount=Number.MAX_SAFE_INTEGER+1]
])test('Fail closed and release resources: '+label,async()=>{
    const fixture=cashOutSummaryFixture();change(fixture);const f=summaryExportFixture({fixture});
    await assert.rejects(csv(f,{...query,rootAllocationId:String(oid(2))}),CashOutSummaryDataError);
    assert.equal(f.state.sessions,0);assert.ok(f.calls.some(c=>c.operation==='abort'));assert.ok(f.cursors.every(c=>c.closed));
});
test('Aggregate overflow rejected without rounding',async()=>{await assert.rejects(csv(summaryExportFixture({fixture:summaryExpenseFixture([Number.MAX_SAFE_INTEGER,1])})));});
for(const limits of [{nodes:2},{monthlyTransactions:1},{historyRows:1},{inputBytes:50},{outputBytes:50}])test('Existing stricter cap retained '+JSON.stringify(limits),async()=>{
    await assert.rejects(csv(summaryExportFixture({limits})),CashOutSummaryLimitError);
});
for(const key of ['cursor','limit','collapsed','type','status'])test('Unsupported query '+key+' rejected before reads',async()=>{const f=summaryExportFixture();await assert.rejects(csv(f,{...query,[key]:'bad'}));assert.equal(f.calls.length,0);});
for(const name of ['=SUM(1,2)','+cmd','@evil','＝1+1','Name,"quoted"\r\nsecond line'])test('CSV escaping and formula defense '+JSON.stringify(name),async()=>{
    const f=summaryExportFixture();f.state.fixture.allocations[0].name=name;const n=details(await csv(f)).find(n=>n.allocationId===String(oid(1))).name;
    assert.equal(n,/^[\s]*[=+@＝]/u.test(name)?'\t'+name:name);
});
test('Encoded output ceiling applies before any successful attachment',()=>{
    const context=createExportContext();try{assert.throws(()=>encodeReportCsv({columns:CASH_OUT_SUMMARY_EXPORT_COLUMNS,metadata:[{key:'test',value:'a'.repeat(EXPORT_MAX_BYTES),type:'text'}],summary:[],details:[]},context),e=>e.code==='EXPORT_TOO_LARGE');}finally{context.dispose();}
});
test('Single snapshot, bounded options and read-only fixture fingerprints',async()=>{
    const f=summaryExportFixture(),before=JSON.stringify(f.state.fixture);await csv(f);
    assert.equal(JSON.stringify(f.state.fixture),before);assert.equal(f.calls.filter(c=>c.operation==='start').length,1);assert.equal(f.calls.filter(c=>c.operation==='commit').length,1);assert.equal(f.state.sessions,0);
    for(const c of f.calls.filter(c=>c.options)){assert.equal(c.options.session,f.session);assert.equal(c.options.maxTimeMS,5000);assert.ok(c.options.signal instanceof AbortSignal);}assert.ok(f.cursors.every(c=>c.closed));
});
for(const cancel of [false,true])test(cancel?'Client cancellation aborts snapshot':'Preparation deadline aborts snapshot',async()=>{
    const f=summaryExportFixture({timeoutMS:20}),abort=new AbortController();let closed=false;
    f.repo.allocations.find=()=>({limit(){return this;},[Symbol.asyncIterator](){return{next:()=>new Promise(()=>{})};},async close(){closed=true;}});
    const run=f.service.prepare(report,query,{signal:abort.signal});if(cancel)setTimeout(()=>abort.abort(),5);
    await assert.rejects(run,e=>e.code===(cancel?'EXPORT_CANCELLED':'EXPORT_TIMEOUT'));assert.ok(closed);assert.equal(f.state.sessions,0);assert.ok(f.calls.some(c=>c.operation==='abort'));
});
async function withApp(run){const f=summaryExportFixture(),state={role:'ADMIN'};const app=createApp({reportExports:f.service,auth:{users:{findById:async _id=>({_id,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'synthetic-export-test-session-only',cookieName:'csv_fixture',allowedOrigin:'http://127.0.0.1:5173'}}});
    try{await app.ready();const get=(q=query,{user=900,logged=true,headers={}}={})=>app.inject({url:'/api/v1/reports/cash-out-summary/export.csv?'+new URLSearchParams(q),headers:{...(logged?{cookie:'csv_fixture='+app.jwt.sign({sub:String(oid(user)),jti:'a'.repeat(64)})}:{}),...headers}});await run({...f,authState:state,get});}finally{await app.close();}}
for(const role of ['ADMIN','FINANCE','VIEWER','anonymous'])test('Route RBAC '+role,()=>withApp(async f=>{f.authState.role=role;const r=await f.get(query,{logged:role!=='anonymous'});assert.equal(r.statusCode,role==='anonymous'?401:role==='VIEWER'?403:200);assert.equal(r.headers['cache-control'],'no-store');assert.equal(r.headers['x-content-type-options'],'nosniff');if(r.statusCode===200)assert.match(r.headers['content-disposition'],/^attachment/);else{assert.equal(r.headers['content-disposition'],undefined);assert.equal(f.calls.length,0);}assert.equal(f.service.capacity.users.size,0);}));
test('Sanitized corruption, unsupported query, missing target and foreign origin never return CSV',()=>withApp(async f=>{
    for(const [q,o,status,code] of [[{...query,limit:'1'},{},400,'VALIDATION_ERROR'],[{...query,rootAllocationId:String(oid(999))},{},404,'NOT_FOUND'],[query,{headers:{origin:'https://foreign.example'}},403,'FORBIDDEN']]){const r=await f.get(q,o);assert.equal(r.statusCode,status);assert.equal(r.json().error.code,code);assert.equal(r.headers['content-disposition'],undefined);}
    f.repo.transactions.aggregate=()=>{throw Error('PRIVATE database credential');};const r=await f.get();assert.equal(r.statusCode,500);assert.ok(!r.body.includes('PRIVATE'));assert.equal(r.headers['content-disposition'],undefined);
}));
test('Financial error is EXPORT_DATA_INVALID with no partial success',()=>withApp(async f=>{f.state.fixture.allocationEntries.find(e=>e.transactionId.equals(oid(101))).amount++;const r=await f.get();assert.equal(r.statusCode,500);assert.equal(r.json().error.code,'EXPORT_DATA_INVALID');assert.equal(r.headers['content-disposition'],undefined);assert.match(r.headers['content-type'],/application\/json/);assert.ok(!r.body.includes('record_type'));assert.equal(f.service.capacity.users.size,0);}));
test('Shared one-user/two-process capacity remains enforced',()=>withApp(async f=>{
    let release;const gate=new Promise(r=>release=r),prepare=f.service.prepare.bind(f.service);f.service.prepare=async(...args)=>{await gate;return summaryExportFixture().service.prepare(...args);};
    const a=f.get();await new Promise(setImmediate);const dup=await f.get();assert.equal(dup.statusCode,429);const b=f.get(query,{user:901});await new Promise(setImmediate);const full=await f.get(query,{user:902});assert.equal(full.statusCode,503);assert.equal(full.json().error.code,'EXPORT_CAPACITY_BUSY');release();assert.equal((await a).statusCode,200);assert.equal((await b).statusCode,200);assert.equal(f.service.capacity.users.size,0);
}));
