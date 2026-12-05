import test from 'node:test';
import assert from 'node:assert/strict';
import {exportFixture,queries,accountId,allocationId,oid,parseCsv,summaryOf} from '../test-support/report-export-fixture.js';
import {parseExportQuery,ReportExportService} from '../src/modules/reports/report-export-service.js';
import {EXPORT_MAX_ROWS} from '../src/modules/reports/report-export-budget.js';
const headers={
 'cash-flow':['date','cashIn.amount','cashIn.count','cashOut.amount','cashOut.count','netExternalMovement'],
 'account-balances':['accountId','code','name','type','status','balance'],
 'account-movements':['postedAt','postedAtWib','transactionId','transactionNo','type','direction','amount','sequence','balanceBefore','balanceAfter','counterpartyAccountId'],
 allocations:['allocationId','parentId','depth','nodeKind','name','status','leafBalanceRupiah','groupRollupRupiah'],
 'allocation-movements':['postedAt','postedAtWib','transactionId','transactionNo','type','direction','amount','sequence','balanceBefore','balanceAfter','counterpartyAllocationId']
};
headers['cash-flow'].push(...['ordinaryCashIn','replacementCredits','grossCashIn','reversalDebits'].flatMap(key=>[key+'.amount',key+'.count']),'netCashIn',...['ordinaryCashOut','replacementDebits','grossCashOut','reversalCredits'].flatMap(key=>[key+'.amount',key+'.count']),'netCashOut');
for(const report of ['account-movements','allocation-movements'])headers[report].push('category','resolutionState','reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId','operation','reason');
for(const report of Object.keys(queries))test(`${report}: exact versioned rectangular schema, metadata, summaries and complete details`,async()=>{
 const f=exportFixture(),{body,filename}=await f.service.prepare(report,queries[report]),rows=parseCsv(body);
 assert.deepEqual(rows[0],['record_type','key','value',...headers[report]]);assert.ok(rows.every(row=>row.length===rows[0].length));assert.ok(rows.some(row=>row[0]==='SUMMARY'));assert.equal(rows.find(row=>row[1]==='schemaVersion')[2],['cash-flow','account-movements','allocation-movements'].includes(report)?'3':'1');assert.equal(rows.find(row=>row[1]==='currency')[2],'IDR');assert.equal(rows.find(row=>row[1]==='exportGeneratedAt')[2],'2026-12-01T00:00:00.000Z');assert.match(filename,new RegExp('^zhr-finance-'+report));assert.match(filename,/20261201T000000000Z\.csv$/);assert.ok(!body.includes('PRIVATE'));
 const details=rows.filter(row=>row[0]==='DETAIL');assert.equal(details.length,report==='cash-flow'?30:report==='account-balances'?2:report==='allocations'?3:152);
 assert.equal(f.seen.filter(e=>e.kind==='start').length,1);assert.equal(f.seen.filter(e=>e.kind==='commit').length,1);assert.equal(f.seen.filter(e=>e.kind==='end').length,1);
 const session=f.seen.find(e=>e.kind==='start').session;for(const e of f.seen.filter(e=>e.options)){assert.equal(e.options.session,session);assert.equal(e.options.maxTimeMS,5000);assert.ok(e.options.signal instanceof AbortSignal);if(e.kind==='aggregate')assert.equal(e.options.allowDiskUse,false);}
});
test('Financial classifications and per-LEAF Cash In credit use existing authoritative builders',async()=>{
 const f=exportFixture();const totals={};for(const report of ['cash-flow','account-movements','allocation-movements'])totals[report]=summaryOf(parseCsv((await f.service.prepare(report,queries[report])).body));
 assert.equal(totals['cash-flow']['totals.cashIn.amount'],'15000');assert.equal(totals['cash-flow']['totals.bookTransfer.amount'],'10');assert.equal(totals['cash-flow']['totals.allocationReallocation.amount'],'5');assert.equal(totals['cash-flow']['totals.netExternalMovement'],'14990');
 assert.equal(totals['account-movements']['totals.transferOut.amount'],'10');assert.equal(totals['account-movements']['totals.netAccountMovement'],'14980');assert.equal(totals['account-movements']['totals.transactionCount'],'152');
 assert.equal(totals['allocation-movements']['totals.cashIn.amount'],'3000');assert.equal(totals['allocation-movements']['totals.cashOut.amount'],'10');assert.equal(totals['allocation-movements']['totals.reallocationOut.amount'],'5');assert.equal(totals['allocation-movements']['totals.netExternalAllocation'],'2990');assert.equal(totals['allocation-movements']['totals.netAllocationMovement'],'2985');
});
test('Negative monthly net values remain numeric when the funding Cash In predates the month',async()=>{
 const f=exportFixture(1);f.db.financial_transactions[0].postedAt=new Date('2026-10-30T00:00:00Z');
 for(const [report,key,expected] of [['cash-flow','netExternalMovement','-10'],['account-movements','netAccountMovement','-20'],['allocation-movements','netAllocationMovement','-15']]){
  const {body}=await f.service.prepare(report,queries[report]),totals=summaryOf(parseCsv(body));
  assert.equal(totals['totals.'+key],expected);assert.ok(!body.toString().includes('\t'+expected));
 }
});
test('Full-data export exceeds 100 rows while JSON pagination remains bounded and unchanged',async()=>{
 const f=exportFixture();for(const [report,repo] of [['account-movements',f.repositories.accountMovements],['allocation-movements',f.repositories.allocationMovements]]){
  const json=await repo.read({...queries[report],limit:'100'});assert.equal(json.rows.length,100);assert.equal(json.pagination.hasMore,true);
  const csv=await f.service.prepare(report,queries[report]);assert.equal(parseCsv(csv.body).filter(r=>r[0]==='DETAIL').length,152);
 }
 f.db.physical_accounts=Array.from({length:150},(_,i)=>({_id:oid(30000+i),code:'BANK-'+i,name:'Synthetic',type:'BANK',status:i%2?'ACTIVE':'INACTIVE'}));f.db.physical_account_balances=[];
 const json=await f.repositories.accountBalanceReport.read({limit:'100'});assert.equal(json.rows.length,100);assert.equal(json.accountCount,150);
 const csv=await f.service.prepare('account-balances',{});assert.equal(parseCsv(csv.body).filter(row=>row[0]==='DETAIL').length,150);
});
test('Account filters, all statuses, zero missing guard and complete totals preserve scope',async()=>{
 const f=exportFixture();let rows=parseCsv((await f.service.prepare('account-balances',{type:'CASH',status:'INACTIVE'})).body);assert.equal(rows.filter(r=>r[0]==='DETAIL').length,1);assert.equal(summaryOf(rows).totalBalance,'10');assert.equal(rows.find(r=>r[1]==='appliedFilters.status')[2],'INACTIVE');
 f.db.physical_account_balances=[];rows=parseCsv((await f.service.prepare('account-balances',{accountId})).body);assert.equal(summaryOf(rows).totalBalance,'0');assert.equal(rows.filter(r=>r[0]==='DETAIL')[0].at(-1),'0');
});
test('Allocation GROUP/LEAF separate money columns and subtree depth has no invented ancestors',async()=>{
 const f=exportFixture(),rows=parseCsv((await f.service.prepare('allocations',{})).body),header=rows[0],detail=rows.filter(r=>r[0]==='DETAIL'),leaf=header.indexOf('leafBalanceRupiah'),group=header.indexOf('groupRollupRupiah');
 assert.equal(detail[0][leaf],'');assert.equal(detail[0][group],'14990');assert.equal(detail[1][leaf],'2985');assert.equal(detail[1][group],'');assert.equal(detail[2][header.indexOf('status')],'ARCHIVED');assert.equal(summaryOf(rows).totalLeafBalance,'14990');
 const scoped=parseCsv((await f.service.prepare('allocations',{rootAllocationId:allocationId})).body),row=scoped.find(r=>r[0]==='DETAIL');assert.equal(row[scoped[0].indexOf('depth')],'0');assert.equal(row[scoped[0].indexOf('parentId')],oid(100).toHexString());
});
test('Empty periods keep complete zero daily data; movement exports have no invented rows',async()=>{
 const f=exportFixture();for(const report of ['cash-flow','account-movements','allocation-movements']){const rows=parseCsv((await f.service.prepare(report,{...queries[report],month:'2025-02'})).body);assert.equal(rows.filter(r=>r[0]==='DETAIL').length,report==='cash-flow'?28:0);assert.equal(summaryOf(rows)['totals.transactionCount'],'0');}
 f.db.physical_accounts=[];f.db.physical_account_balances=[];assert.equal(parseCsv((await f.service.prepare('account-balances',{})).body).filter(r=>r[0]==='DETAIL').length,0);
 f.db.allocations=[];f.db.allocation_balances=[];assert.equal(parseCsv((await f.service.prepare('allocations',{})).body).filter(r=>r[0]==='DETAIL').length,0);
});
test('Cash Flow does not invent source snapshotAt or daily internal details',async()=>{const rows=parseCsv((await exportFixture().service.prepare('cash-flow',queries['cash-flow'])).body);assert.ok(!rows.some(r=>r[1]==='snapshotAt'));assert.ok(rows.some(r=>r[1]==='cutoffExclusive'));assert.ok(!rows[0].some(key=>/reallocation|bookTransfer/.test(key)));});
test('All period exports preserve cutoff-exclusive and WIB period semantics in the reused readers',async()=>{
 const f=exportFixture(1),cutoff=new Date('2026-11-02T00:00:00.000Z');
 for(const repo of Object.values(f.repositories))repo.now=()=>cutoff;
 for(const report of ['cash-flow','account-movements','allocation-movements']){
  const rows=parseCsv((await f.service.prepare(report,queries[report])).body),metadata=Object.fromEntries(rows.filter(r=>r[0]==='METADATA').map(r=>[r[1],r[2]]));
  assert.equal(metadata.cutoffExclusive,cutoff.toISOString());assert.equal(metadata.periodStart,'2026-10-31T17:00:00.000Z');assert.equal(metadata.periodEndExclusive,'2026-11-30T17:00:00.000Z');
  assert.equal(summaryOf(rows)['totals.transactionCount'],'0');
 }
 // A later independent request may see the same parent; no snapshot token is reused.
 cutoff.setTime(cutoff.getTime()+1);
 for(const [report,key,amount] of [['cash-flow','cashIn','100'],['account-movements','externalCashIn','100'],['allocation-movements','cashIn','20']]){
  const totals=summaryOf(parseCsv((await f.service.prepare(report,queries[report])).body));assert.equal(totals['totals.transactionCount'],'1');assert.equal(totals[`totals.${key}.amount`],amount);
 }
});
test('Current metadata and exact UTC/WIB timestamps keep millis and direction ordering',async()=>{const rows=parseCsv((await exportFixture().service.prepare('allocation-movements',queries['allocation-movements'])).body);assert.equal(rows.find(r=>r[1]==='metadataBasis')[2],'current');assert.equal(rows.find(r=>r[1]==='allocation.allocationId')[2],allocationId);const first=rows.find(r=>r[0]==='DETAIL');assert.equal(first[3],'2026-11-04T00:00:00.000Z');assert.equal(first[4],'2026-11-04 07:00:00.000 +07:00');assert.equal(first[8],'OUT');});
for(const report of Object.keys(queries))for(const key of ['cursor','limit','secret'])test(`${report} rejects ${key} before any database read`,async()=>{const f=exportFixture();await assert.rejects(f.service.prepare(report,{...queries[report],[key]:'1'}),e=>e.code==='VALIDATION_ERROR');assert.equal(f.seen.length,0);});
test('Malformed required IDs/months and unsupported type/status fail query validation',()=>{for(const [report,query] of [['cash-flow',{}],['cash-flow',{month:'0999-01'}],['account-balances',{type:'UNSUPPORTED'}],['account-balances',{status:'ARCHIVED'}],['account-movements',{accountId:'bad',month:'2026-11'}],['allocation-movements',{allocationId,month:['2026-11']}],['allocations',{rootAllocationId:'bad'}]])assert.throws(()=>parseExportQuery(report,query));});
test('Safe filename uses normalized filters, never free-text entity names',async()=>{const f=exportFixture();f.db.physical_accounts[0].name='=PRIVATE,"\r\n../../file';const r=await f.service.prepare('account-balances',{accountId:accountId.toUpperCase(),type:'BANK'});assert.match(r.filename,/^[A-Za-z0-9_.-]+$/);assert.ok(!r.filename.includes('PRIVATE'));assert.ok(r.body.toString().includes('\t=PRIVATE'));});
for(const report of ['account-balances','allocations'])test(`${report} global record cap rejects before financial output or filtered scope`,async()=>{const f=exportFixture(0);const name=report==='account-balances'?'physical_accounts':'allocations';const base=f.db[name][0];f.db[name]=Array.from({length:EXPORT_MAX_ROWS+1},(_,i)=>({...base,_id:oid(40000+i)}));await assert.rejects(f.service.prepare(report,report==='account-balances'?{type:'MARKETPLACE'}:{rootAllocationId:allocationId}),e=>e.code==='EXPORT_TOO_LARGE');assert.ok(f.seen.some(e=>e.kind==='limit'&&e.n===10001));assert.ok(f.seen.some(e=>e.kind==='abort'));assert.ok(f.seen.some(e=>e.kind==='end'));});
for(const report of ['account-balances','allocations'])test(`${report} global guard cap cannot be bypassed by filters`,async()=>{const f=exportFixture(0),name=report==='account-balances'?'physical_account_balances':'allocation_balances';f.db[name]=Array.from({length:10001},(_,i)=>({...f.db[name][0],_id:oid(50000+i)}));await assert.rejects(f.service.prepare(report,queries[report]),e=>e.code==='EXPORT_TOO_LARGE');});
for(const report of ['account-movements','allocation-movements'])test(`${report} selected history cap rejects even empty reporting month`,async()=>{const f=exportFixture(0),name=report==='account-movements'?'physical_account_ledgers':'allocation_ledgers',key=report==='account-movements'?'accountId':'allocationId',value=report==='account-movements'?oid(1):oid(101);f.db[name]=Array.from({length:10001},(_,i)=>({_id:oid(60000+i),[key]:value}));await assert.rejects(f.service.prepare(report,{...queries[report],month:'2025-01'}),e=>e.code==='EXPORT_TOO_LARGE');assert.ok(!f.seen.some(e=>e.kind==='aggregate'));});
test('Exactly 10,000 valid filtered accounts are exported completely',async()=>{const f=exportFixture(0);f.db.physical_accounts=Array.from({length:10000},(_,i)=>({_id:oid(100000+i),code:'B-'+String(i).padStart(5,'0'),name:'Akun',type:'BANK',status:'ACTIVE'}));f.db.physical_account_balances=[];const rows=parseCsv((await f.service.prepare('account-balances',{})).body);assert.equal(rows.filter(r=>r[0]==='DETAIL').length,10000);assert.equal(summaryOf(rows).accountCount,'10000');});
test('Late ledger corruption aborts and closes resources instead of returning partial CSV',async()=>{const f=exportFixture();f.db.allocation_ledgers[0].balanceAfter=21;await assert.rejects(f.service.prepare('allocation-movements',queries['allocation-movements']));assert.ok(f.seen.some(e=>e.kind==='abort'));assert.ok(f.seen.some(e=>e.kind==='close'&&e.label==='allocation_ledgers:aggregate'));assert.ok(f.seen.some(e=>e.kind==='end'));});
test('Account guard orphan outside filter still fails closed',async()=>{const f=exportFixture();f.db.physical_account_balances.push({accountId:oid(999),balance:1,version:1});await assert.rejects(f.service.prepare('account-balances',{type:'MARKETPLACE'}));});
test('Reallocation opposite-side corruption remains an export error',async()=>{const f=exportFixture();const entry=f.db.allocation_ledgers.find(r=>r.transactionType==='ALLOCATION_REALLOCATION'&&r.direction==='IN');entry.amount=4;entry.balanceAfter--;await assert.rejects(f.service.prepare('allocation-movements',queries['allocation-movements']));});
test('Report readers and export encoding leave fixture financial data untouched',async()=>{const f=exportFixture();const before=JSON.stringify(f.db);for(const report of Object.keys(queries))await f.service.prepare(report,queries[report]);assert.equal(JSON.stringify(f.db),before);assert.ok(f.seen.every(e=>['start','commit','end','find','findOne','aggregate','limit','close'].includes(e.kind)));});
test('Execution timeout and cancellation close cursor/transaction/session',async()=>{for(const cancel of [false,true]){const f=exportFixture();f.state.hang='physical_accounts';const service=new ReportExportService({...f.repositories,timeoutMS:15});const abort=new AbortController(),run=service.prepare('account-balances',{}, {signal:abort.signal});if(cancel)setTimeout(()=>abort.abort(),5);await assert.rejects(run,e=>e.code===(cancel?'EXPORT_CANCELLED':'EXPORT_TIMEOUT'));assert.ok(f.seen.some(e=>e.kind==='close'));assert.ok(f.seen.some(e=>e.kind==='abort'));assert.ok(f.seen.some(e=>e.kind==='end'));}});
