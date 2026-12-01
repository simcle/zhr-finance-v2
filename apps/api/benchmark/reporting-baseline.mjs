// Explicit opt-in runner. No application .env, startup, posting endpoints or automatic cleanup.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {request as httpRequest} from 'node:http';
import {MongoClient,BSON} from 'mongodb';
import {createApp} from '../src/app.js';
import {CashFlowReadRepository} from '../src/modules/reports/cash-flow-read-repository.js';
import {AccountBalanceReadRepository} from '../src/modules/reports/account-balance-read-repository.js';
import {AccountMovementReadRepository} from '../src/modules/reports/account-movement-read-repository.js';
import {AllocationReportReadRepository} from '../src/modules/reports/allocation-report-read-repository.js';
import {AllocationMovementReadRepository} from '../src/modules/reports/allocation-movement-read-repository.js';
import {ReportExportService} from '../src/modules/reports/report-export-service.js';
import {parseCsv,summaryOf} from '../test-support/report-export-fixture.js';
import {fixture,verifyFixture,DATASETS,QUERIES,NOW,oid} from './fixtures.mjs';
import {declaredIndexes,CANDIDATES} from './indexes.mjs';
import {configuration,preflight,hostResources,guard,fingerprint} from './safety.mjs';
import {summarize,resourcesDuring,explainSummary} from './metrics.mjs';

const als=new AsyncLocalStorage(),settings=configuration();
assert.ok(Object.hasOwn(DATASETS,settings.profile),'Unknown explicit dataset profile');
const start=performance.now(),host=hostResources(),f=fixture(DATASETS[settings.profile]);
verifyFixture(f);guard({start,limits:settings.limits,resources:host,records:f.records,storage:f.bytes});
const client=new MongoClient(settings.uri,{directConnection:true,serverSelectionTimeoutMS:3000,socketTimeoutMS:6000,waitQueueTimeoutMS:3000,maxPoolSize:settings.limits.clients+2,retryReads:false,retryWrites:false,maxAdaptiveRetries:0,monitorCommands:true});
let app,outputDirectory;
const evidence={schema:1,baseline:'3a7809b08735fb31bf42f4174d49d0a39cf523b8',createdAt:new Date().toISOString(),dataset:f.spec,fixtureRecords:f.records,fixtureBsonBytes:f.bytes,fixtureVerified:true,host,limits:settings.limits,samplesPerRound:settings.samples,rounds:settings.rounds,indexesB:await declaredIndexes(),candidatesDeferred:CANDIDATES,profiles:{},status:'incomplete'};
evidence.harnessHashes={};for(const file of (await fs.readdir(import.meta.dirname)).filter(f=>f.endsWith('.mjs')).sort())evidence.harnessHashes[file]=createHash('sha256').update(await fs.readFile(path.join(import.meta.dirname,file))).digest('hex');
const names=Object.keys(f.data),ctxs=new Map();let serial=0;
const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
const sessions=new Set(),cursors=new Set(),capacities=new Set();
const transactionStarts=new Map();
let watchdogFailure;
const watchdog=setInterval(()=>{
 try{guard({start,limits:settings.limits,resources:hostResources()});}
 catch(error){watchdogFailure=error;client.close().catch(()=>{});}
},1000);
function transactionKey(c){return BSON.EJSON.stringify({lsid:c.lsid,txnNumber:c.txnNumber});}
client.on('commandStarted',event=>{
 const ctx=als.getStore();if(!ctx)return;
 assert.ok(['find','aggregate','getMore','killCursors','commitTransaction','abortTransaction','endSessions'].includes(event.commandName),'Write detected during reporting');
 if(['find','aggregate'].includes(event.commandName))ctx.commands.push({name:event.commandName,command:event.command});
 if(event.command.startTransaction)transactionStarts.set(transactionKey(event.command),{at:performance.now(),ctx});
 if(['commitTransaction','abortTransaction'].includes(event.commandName))ctx.terminals??=new Map(),ctx.terminals.set(event.requestId,transactionKey(event.command));
});
client.on('commandSucceeded',event=>{
 const ctx=als.getStore(),key=ctx?.terminals?.get(event.requestId),tx=key&&transactionStarts.get(key);
 if(tx){tx.ctx.transactionMS.push(performance.now()-tx.at);transactionStarts.delete(key);}
});
client.on('commandFailed',event=>{const ctx=als.getStore();if(ctx&&[50,262].includes(event.failure?.code))ctx.queryTimeouts=(ctx.queryTimeouts??0)+1;});
function scopedClient(dbName){return{
 startSession(){const session=client.startSession();sessions.add(session);const end=session.endSession.bind(session);session.endSession=async(...args)=>{try{return await end(...args);}finally{sessions.delete(session);}};return session;},
 db(name){assert.equal(name,dbName);return{collection(name){assert.ok(names.includes(name));const collection=client.db(dbName).collection(name);return new Proxy(collection,{get(target,key){
  if(['find','aggregate'].includes(key))return(...args)=>{const cursor=target[key](...args);cursors.add(cursor);cursor.once('close',()=>cursors.delete(cursor));
   const next=cursor.next.bind(cursor);cursor.next=async()=>{const row=await next();const ctx=als.getStore();if(row&&ctx?.pause&&!ctx.pause.started){ctx.pause.started=true;ctx.pause.read.resolve();await ctx.pause.release.promise;}return row;};return cursor;};
  if(key==='findOne')return collection.findOne.bind(collection);
  throw new Error('Reporting collection operation not allowlisted');
 }});}};}
};}
function assertClean(service){assert.equal(sessions.size,0,'Leaked sessions');assert.equal(cursors.size,0,'Leaked cursors');assert.equal(service.capacity.users.size,0,'Leaked export capacity');}
function assertJson(report,data){const e=f.expected;
 if(report==='cash-flow'){assert.deepEqual(data.totals,e.cashFlow);for(const key of ['cashIn','cashOut'])for(const field of ['amount','count'])assert.equal(data.daily.reduce((n,r)=>n+BigInt(r[key][field]),0n),BigInt(e.cashFlow[key][field]));assert.equal(data.daily.reduce((n,r)=>n+BigInt(r.netExternalMovement),0n),BigInt(e.cashFlow.netExternalMovement));}
 if(report==='account-balances'){assert.equal(data.accountCount,e.accountCount);assert.equal(data.totalBalance,e.totalBalance);assert.equal(data.activeAccountCount,Math.ceil(e.accountCount/2));assert.equal(data.inactiveAccountCount,Math.floor(e.accountCount/2));for(const row of data.rows)assert.equal(row.balance,f.data.physical_account_balances.find(g=>String(g.accountId)===row.accountId)?.balance??0);}
 if(report==='account-movements')assert.deepEqual(data.totals,e.account);
 if(report==='allocation-movements')assert.deepEqual(data.totals,e.allocation);
 if(report==='allocations'){assert.equal(data.totalLeafBalance,e.totalBalance);assert.equal(data.groupCount,e.groupCount);assert.equal(data.leafCount,e.leafCount);assert.equal(data.nodes.filter(n=>n.nodeKind==='LEAF').reduce((n,r)=>n+BigInt(r.balance),0n),BigInt(e.totalBalance));for(const node of data.nodes){const expected=node.nodeKind==='LEAF'?(f.data.allocation_balances.find(g=>String(g.allocationId)===node.allocationId)?.balance??0):node.allocationId===String(oid(100))?e.totalBalance:f.data.allocation_balances.find(g=>g.allocationId.equals(oid(102))).balance;assert.equal(node.balance,expected);}}
}
function assertCsv(report,buffer){
 assert.ok(buffer.length<=10*1024*1024);const rows=parseCsv(buffer),summary=summaryOf(rows),details=rows.filter(r=>r[0]==='DETAIL'),columns=rows[0];
 assert.ok(rows.every(row=>row.length===columns.length));const e=f.expected;
 const match=(key,value)=>assert.equal(summary[key],String(value));
 if(report==='cash-flow'){for(const [key,value] of Object.entries(e.cashFlow))typeof value==='object'?Object.entries(value).forEach(([k,v])=>match('totals.'+key+'.'+k,v)):match('totals.'+key,value);assert.equal(details.length,30);for(const key of ['cashIn.amount','cashOut.amount','netExternalMovement'])assert.equal(details.reduce((n,r)=>n+BigInt(r[columns.indexOf(key)]),0n),BigInt(key==='netExternalMovement'?e.cashFlow[key]:e.cashFlow[key.split('.')[0]].amount));}
 if(report==='account-balances'){match('totalBalance',e.totalBalance);match('accountCount',e.accountCount);assert.equal(details.length,e.accountCount);assert.equal(details.reduce((n,r)=>n+BigInt(r[columns.indexOf('balance')]),0n),BigInt(e.totalBalance));}
 if(report==='allocations'){match('totalLeafBalance',e.totalBalance);match('groupCount',e.groupCount);match('leafCount',e.leafCount);assert.equal(details.length,f.spec.nodes);assert.equal(details.filter(r=>r[columns.indexOf('nodeKind')]==='LEAF').reduce((n,r)=>n+BigInt(r[columns.indexOf('leafBalanceRupiah')]),0n),BigInt(e.totalBalance));}
 if(report.endsWith('movements')){
  const expected=report==='account-movements'?e.account:e.allocation;
  for(const [key,value] of Object.entries(expected))typeof value==='object'?Object.entries(value).forEach(([k,v])=>match('totals.'+key+'.'+k,v)):match('totals.'+key,value);
  assert.equal(details.length,report==='account-movements'?e.monthlyAccountRows:e.monthlyAllocationRows);
  const idColumn=columns.indexOf('transactionId');assert.equal(new Set(details.map(r=>r[idColumn])).size,details.length);
  const ledger=f.data[report==='account-movements'?'physical_account_ledgers':'allocation_ledgers'].filter(l=>String(l[report==='account-movements'?'accountId':'allocationId'])===QUERIES[report][report==='account-movements'?'accountId':'allocationId']);
  const byTx=new Map(ledger.map(l=>[String(l.transactionId),l]));
  for(const row of details)for(const key of ['amount','balanceBefore','balanceAfter','sequence'])assert.equal(row[columns.indexOf(key)],String(byTx.get(row[idColumn])[key]));
 }
 return details.length;
}
async function run(){
 const config=await preflight(client,settings);
 outputDirectory=path.resolve('infra/m033b/.local',settings.base);await fs.mkdir(outputDirectory,{mode:0o700});
 await fs.writeFile(path.join(outputDirectory,'scope.json'),JSON.stringify({base:settings.base,fingerprint:config.deployment.fingerprint,collections:names,cleanup:'Retain by default. No database deletion path in runner.'}),{flag:'wx',mode:0o600});
 evidence.isolation={fingerprint:config.deployment.fingerprint,replicaSet:config.deployment.replicaSet,namespaces:['a','b'].map(p=>settings.base+'_'+p),verifiedNew:true};
 const disk=await fs.statfs(outputDirectory);evidence.disk={availableBytes:disk.bavail*disk.bsize};assert.ok(evidence.disk.availableBytes>=settings.limits.storageBytes*3,'Insufficient fixture/evidence disk headroom');
 const build=await client.db('admin').command({buildInfo:1}),server=await client.db('admin').command({serverStatus:1}),parameters=await client.db('admin').command({getParameter:1,transactionLifetimeLimitSeconds:1});
 evidence.mongo={version:build.version,engine:server.storageEngine?.name,transactionLifetimeLimitSeconds:parameters.transactionLifetimeLimitSeconds,wiredTigerCacheMaxBytes:server.wiredTiger?.cache?.['maximum bytes configured'],topology:'single-member pinned test replica set'};
 const stores={};
 for(const profile of ['A','B']){
  guard({start,limits:settings.limits,resources:hostResources(),records:f.records,storage:f.bytes});
  const dbName=settings.base+'_'+profile.toLowerCase(),db=client.db(dbName);
  for(const name of names){await db.createCollection(name);for(let i=0;i<f.data[name].length;i+=500)await db.collection(name).insertMany(f.data[name].slice(i,i+500),{ordered:true});}
  if(profile==='B')for(const i of evidence.indexesB)await db.collection(i.collection).createIndex(i.key,i.options);
  const indexes={};for(const name of names)indexes[name]=await db.collection(name).listIndexes().toArray();
  if(profile==='A')for(const rows of Object.values(indexes))assert.deepEqual(rows.map(i=>i.name),['_id_']);
  const stats=await db.command({dbStats:1});guard({start,limits:settings.limits,resources:hostResources(),records:f.records,storage:stats.storageSize+stats.indexSize});
  const args={client:scopedClient(dbName),databaseName:dbName,now:()=>new Date(NOW)};
  const repos={cashFlow:new CashFlowReadRepository(args),accountBalanceReport:new AccountBalanceReadRepository(args),accountMovements:new AccountMovementReadRepository(args),allocationReport:new AllocationReportReadRepository(args),allocationMovements:new AllocationMovementReadRepository(args)};
  for(const repo of Object.values(repos)){const original=repo.readForExport.bind(repo);repo.readForExport=async(query,context)=>{const input=context.input.bind(context);context.input=row=>{const ctx=als.getStore();if(ctx)ctx.inputBytes+=BSON.calculateObjectSize(row);return input(row);};return original(query,context);};}
  const service=new ReportExportService({...repos,now:args.now}),prepare=service.prepare.bind(service);
  capacities.add(service.capacity);
  service.prepare=async(...args)=>{const at=performance.now();try{return await prepare(...args);}finally{const ctx=als.getStore();if(ctx)ctx.preparationMS=performance.now()-at;}};
  stores[profile]={db,dbName,repos,service,before:await fingerprint(db,names)};
  evidence.profiles[profile]={indexes,storage:{dataSize:stats.dataSize,storageSize:stats.storageSize,indexSize:stats.indexSize},samples:{},batches:[],explain:{},correctness:{rbac:0,successfulResponses:0}};
 }
 let state={role:'ADMIN',service:stores.A.service};
 const forward={};for(const key of Object.keys(stores.A.repos))forward[key]={read:(...args)=>stores[state.profile].repos[key].read(...args)};
 // Capacity getter follows the selected isolated profile; profile changes happen only after all requests finish.
 const facade={get capacity(){return state.service.capacity;},prepare:(...args)=>state.service.prepare(...args)};
 app=createApp({...forward,reportExports:facade,auth:{users:{findById:async id=>({_id:id,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'synthetic-benchmark-only-not-a-secret',cookieName:'benchmark',allowedOrigin:'http://127.0.0.1:5173'}}});
 app.addHook('onRequest',(request,_reply,done)=>{const ctx=ctxs.get(request.headers['x-benchmark-id']);return ctx?als.run(ctx,done):done();});
 await app.ready();
 const cookie=user=>'benchmark='+app.jwt.sign({sub:oid(900000+user).toHexString(),jti:'b'.repeat(64)});
 function context(){return{commands:[],transactionMS:[],inputBytes:0,queryTimeouts:0};}
 async function get(report,csv=false,user=1,{role='ADMIN',pause,query=QUERIES[report]}={}){
  state.role=role;const ctx=context(),id=String(++serial);if(pause)ctx.pause=pause;ctxs.set(id,ctx);
  const at=performance.now();let response;
  try{response=await app.inject({method:'GET',url:'/api/v1/reports/'+report+(csv?'/export.csv':'')+'?'+new URLSearchParams(query),headers:{'x-benchmark-id':id,...(role==='anonymous'?{}:{cookie:cookie(user)})}});}
  finally{ctx.ms=performance.now()-at;ctxs.delete(id);}
  ctx.status=response.statusCode;ctx.bytes=response.rawPayload.length;ctx.timeout=ctx.queryTimeouts>0||response.statusCode!==200&&/TIMEOUT|MaxTimeMSExpired/.test(response.body);
  if(role!=='ADMIN'&&role!=='FINANCE'){assert.equal(ctx.status,role==='anonymous'?401:403);return ctx;}
  assert.equal(response.statusCode,200,'Reporting request failed (body intentionally omitted)');assert.equal(response.headers['cache-control'],'no-store');
  if(csv)ctx.detailRows=assertCsv(report,response.rawPayload);else assertJson(report,response.json());
  evidence.profiles[state.profile].correctness.successfulResponses++;
  guard({start,limits:settings.limits,resources:host,transactionMS:Math.max(0,...ctx.transactionMS)});
  return ctx;
 }
 for(let round=0;round<settings.rounds;round++)for(const profile of round%2?['B','A']:['A','B']){
  state.profile=profile;state.service=stores[profile].service;const result=evidence.profiles[profile];
  for(const csv of [false,true])for(const report of Object.keys(QUERIES)){
   guard({start,limits:settings.limits,resources:hostResources(),records:f.records});
   if(watchdogFailure)throw watchdogFailure;
   const key=report+(csv?'.csv':'.json'),series=result.samples[key]??={firstObserved:[],warm:[],walls:[]};
   // First observed request is not claimed to be OS/disk cold; fixture creation already warms cache.
   series.firstObserved.push(await get(report,csv));
   const at=performance.now(),measured=await resourcesDuring(async()=>{const samples=[];for(let i=0;i<settings.samples;i++){if(watchdogFailure)throw watchdogFailure;samples.push(await get(report,csv));}return samples;},()=>state.service.capacity.users.size);
   series.warm.push(...measured.result);series.walls.push(performance.now()-at);
   result.batches.push({round,key,...measured.resources});assertClean(state.service);
   guard({start,limits:settings.limits,resources:hostResources(),transactionMS:Math.max(...measured.result.flatMap(s=>s.transactionMS),0)});
   // Explain exact production commands captured from the first real request, without session fields.
   if(round===0){let n=0;for(const read of series.firstObserved[0].commands){
    const command={...read.command};for(const k of ['lsid','txnNumber','autocommit','startTransaction','readConcern','$db','$clusterTime'])delete command[k];command.maxTimeMS=5000;
    const raw=await stores[profile].db.command({explain:command,verbosity:'executionStats'},{maxTimeMS:6000});
    const label=key+':'+(++n);result.explain[label]=explainSummary(raw);
    await fs.writeFile(path.join(outputDirectory,profile+'-'+key+'-'+n+'-explain.json'),BSON.EJSON.stringify(raw,null,2),{mode:0o600});
   }}
   await fs.writeFile(path.join(outputDirectory,'progress.json'),JSON.stringify({profile,round,key,elapsedMS:performance.now()-start}),{mode:0o600});
   console.log(JSON.stringify({profile,round,key,samples:measured.result.length,p50:percentile50(measured.result),errors:0}));
  }
 }
 // Compare indexed/global work for filtered/subtree reads, outside latency distributions.
 for(const profile of ['A','B']){
  state.profile=profile;state.service=stores[profile].service;const result=evidence.profiles[profile];
  for(const [report,query] of [['account-balances',{type:'BANK'}],['allocations',{rootAllocationId:oid(103).toHexString()}]]){
   // Inspect real repository reads, independent of the all-scope expected-response assertions.
   const ctx=context();await als.run(ctx,()=>stores[profile].repos[report==='allocations'?'allocationReport':'accountBalanceReport'].read(query));
   for(const [n,read] of ctx.commands.entries()){const command={...read.command};for(const k of ['lsid','txnNumber','autocommit','startTransaction','readConcern','$db','$clusterTime'])delete command[k];command.maxTimeMS=5000;const raw=await stores[profile].db.command({explain:command,verbosity:'executionStats'},{maxTimeMS:6000});result.explain[report+'-scoped:'+n]=explainSummary(raw);}
  }
  for(const csv of [false,true])for(const report of Object.keys(QUERIES))for(const role of ['ADMIN','FINANCE','VIEWER','anonymous']){await get(report,csv,1,{role});result.correctness.rbac++;}
  state.role='ADMIN';
  result.concurrency=[];
  const workloads=[['one-json',[[false,'allocation-movements']]],['three-json',[[false,'allocation-movements'],[false,'account-movements'],[false,'cash-flow']]],['mixed',[[true,'allocation-movements'],[false,'account-movements'],[false,'cash-flow']]],...Object.keys(QUERIES).flatMap(report=>[['one-csv-'+report,[[true,report]]],['two-csv-'+report,[[true,report],[true,report]]]])];
  for(const [label,work] of workloads){
   assert.ok(work.length<=settings.limits.clients);guard({start,limits:settings.limits,resources:hostResources()});
   const batch=await resourcesDuring(async()=>{const samples=[];for(let i=0;i<5;i++)samples.push(...await Promise.all(work.map(([csv,report],j)=>get(report,csv,j+1))));return samples;},()=>state.service.capacity.users.size);
   result.concurrency.push({label,...summarize(batch.result,batch.resources.wallMS),resources:batch.resources});assertClean(state.service);
  }
  // Cancellation after a real cursor row has arrived. No artificial production deadline changes.
  const cancelled=context();cancelled.pause={read:defer(),release:defer()};const controller=new AbortController();
  const pending=als.run(cancelled,()=>state.service.prepare('allocation-movements',QUERIES['allocation-movements'],{signal:controller.signal}));
  pending.catch(()=>{});await cancelled.pause.read.promise;const cancelAt=performance.now();controller.abort();cancelled.pause.release.resolve();
  await assert.rejects(pending,e=>e.code==='EXPORT_CANCELLED');assertClean(state.service);
  result.cancellation={abortCleanupMS:performance.now()-cancelAt,noAttachment:true,cursors:0,sessions:0,slots:0};
  const timed=context();timed.pause={read:defer(),release:defer()};const timeoutService=new ReportExportService({...stores[profile].repos,now:()=>new Date(NOW),timeoutMS:50});
  const timeoutPending=als.run(timed,()=>timeoutService.prepare('allocation-movements',QUERIES['allocation-movements']));timeoutPending.catch(()=>{});
  await Promise.race([timed.pause.read.promise,timeoutPending]);const timeoutAt=performance.now();
  await assert.rejects(timeoutPending,error=>error.code==='EXPORT_TIMEOUT');timed.pause.release.resolve();assertClean(state.service);
  result.cancellation.controlledTimeoutMS=50;result.cancellation.timeoutCleanupAfterFirstReadMS=performance.now()-timeoutAt;
  // Actual TCP disconnect at a deterministic post-read gate. Uses a live loopback ephemeral port.
  if(!app.server.listening)await app.listen({host:'127.0.0.1',port:0});
  const tcp=context();tcp.pause={read:defer(),release:defer()};const id='tcp-'+profile;ctxs.set(id,tcp);
  const request=httpRequest({host:'127.0.0.1',port:app.server.address().port,path:'/api/v1/reports/allocation-movements/export.csv?'+new URLSearchParams(QUERIES['allocation-movements']),headers:{cookie:cookie(2),'x-benchmark-id':id}});
  let responseSeen=false;request.on('response',()=>{responseSeen=true;});request.on('error',()=>{});request.end();
  await tcp.pause.read.promise;const disconnectAt=performance.now();request.destroy();
  await new Promise(resolve=>setTimeout(resolve,10));tcp.pause.release.resolve();
  while((sessions.size||cursors.size||state.service.capacity.users.size)&&performance.now()-disconnectAt<2000)await new Promise(resolve=>setTimeout(resolve,5));
  result.cancellation.tcpCleanupMS=performance.now()-disconnectAt;result.cancellation.noPartialResponse=!responseSeen;assert.equal(responseSeen,false);assertClean(state.service);ctxs.delete(id);
  result.afterFingerprint=await fingerprint(stores[profile].db,names);assert.equal(result.afterFingerprint,stores[profile].before);result.readOnlyVerified=true;
  for(const [key,series] of Object.entries(result.samples)){
   result.samples[key]={...summarize(series.warm,series.walls.reduce((a,b)=>a+b,0)),firstObservedMS:series.firstObserved.map(s=>s.ms),preparationP95:summarize(series.warm,1).p95===null?null:[...series.warm].map(s=>s.preparationMS??s.ms).sort((a,b)=>a-b)[Math.ceil(series.warm.length*.95)-1],peakRSS:Math.max(...result.batches.filter(b=>b.key===key).map(b=>b.peakRSS)),peakHeap:Math.max(...result.batches.filter(b=>b.key===key).map(b=>b.peakHeap)),cpuMicroseconds:result.batches.filter(b=>b.key===key).reduce((a,b)=>a+b.cpu.user+b.cpu.system,0)};
  }
 }
 if(watchdogFailure)throw watchdogFailure;
 evidence.status='passed';evidence.elapsedMS=performance.now()-start;evidence.finalHost=hostResources();
 console.log(JSON.stringify({status:evidence.status,output:outputDirectory,elapsedMS:evidence.elapsedMS}));
}
function percentile50(samples){return [...samples].map(s=>s.ms).sort((a,b)=>a-b)[Math.ceil(samples.length/2)-1];}
try{await run();}catch(caught){const error=watchdogFailure??caught;evidence.status='failed';evidence.failure={code:error.code??error.name,observedRSS:error.observedRSS,limitRSS:error.limitRSS,memory:process.memoryUsage(),elapsedMS:performance.now()-start,location:error.stack?.split('\n').filter(line=>/^\s+at /.test(line)).slice(0,4)};console.error(JSON.stringify({status:'failed',...evidence.failure}));process.exitCode=1;}
finally{
 clearInterval(watchdog);await client.close();if(app)await app.close();
 evidence.teardown={activeSessions:sessions.size,activeCursors:cursors.size,activeExportSlots:[...capacities].reduce((n,c)=>n+c.users.size,0)};
 if(Object.values(evidence.teardown).some(n=>n!==0)){evidence.status='failed';process.exitCode=1;}
 if(outputDirectory)await fs.writeFile(path.join(outputDirectory,'results.json'),JSON.stringify(evidence,null,2),{mode:0o600});
}
