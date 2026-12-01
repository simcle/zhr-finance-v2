// One bounded profile per process. Explicit prepare/restore ownership is required.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fork,execFileSync} from 'node:child_process';
import {MongoClient} from 'mongodb';
import {regressionSettings,privateJson,hash,restoreBank,BASELINE,READER} from './allocation-regression-support.mjs';
import {REGRESSION_PROFILES,verifyPage} from './allocation-regression-fixtures.mjs';
import {preflight,fingerprint,hostResources} from './safety.mjs';
import {MemoryProbe,MEMORY_LIMITS,verifyCsv,QUERIES} from './memory-support.mjs';
import {percentile} from './metrics.mjs';
const name=process.argv[2];assert.ok(Object.hasOwn(REGRESSION_PROFILES,name));const profile=REGRESSION_PROFILES[name],settings=await regressionSettings(),probe=new MemoryProbe();
const scopeFile=path.join(settings.directory,'profile-'+name+'.json'),manifest=await privateJson(scopeFile);assert.equal(manifest.base,settings.base);assert.equal(manifest.profile,name);
const evidence={kind:'committed-allocation-regression-v1',baseline:BASELINE,profile:name,fixture:{dimensions:manifest.dimensions,spec:manifest.spec,records:manifest.records,bytes:manifest.bytes,fingerprint:manifest.fingerprint},sourceHashes:{},limits:MEMORY_LIMITS,host:hostResources(),status:'incomplete',series:[]};
for(const file of [READER,...['allocation-regression.mjs','allocation-regression-support.mjs','allocation-regression-fixtures.mjs','memory-worker.mjs','memory-support.mjs','candidate-workloads.mjs'].map(p=>'apps/api/benchmark/'+p)])evidence.sourceHashes[file]=hash(await fs.readFile(file));
let client,serial=0,child,worker,mongoTimer,mongoBusy=false;
if(profile.optional){const previous=await privateJson(path.join(settings.directory,'result-base-3k.json'));assert.equal(previous.status,'passed');assert.ok(previous.series.some(s=>s.job==='concurrency'));assert.ok(previous.series.every(s=>Math.max(s.memory.peak.rss,s.osPeak)<MEMORY_LIMITS.warningRSS-64*1048576));}
async function sampleMongo(){if(mongoBusy)return;mongoBusy=true;try{const s=await client.db('admin').command({serverStatus:1});evidence.mongoProcess??={pidNamespace:'deployment-local; not a host PID',cpu:'NOT MEASURED',samples:0,peakResidentMiB:0,peakCacheBytes:0};const m=evidence.mongoProcess;m.samples++;m.peakResidentMiB=Math.max(m.peakResidentMiB,s.mem.resident);m.peakCacheBytes=Math.max(m.peakCacheBytes,s.wiredTiger?.cache?.['bytes currently in the cache']??0);}finally{mongoBusy=false;}}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});promise.catch(()=>{});return{resolve,reject,promise};};
function spawn(job){
 const child=fork(path.join(import.meta.dirname,'memory-worker.mjs'),[],{env:{...process.env,ZHR_MEMORY_OPT_IN:'RUN_ISOLATED_MEMORY_DIAGNOSTIC',ZHR_MEMORY_MODE:'api',ZHR_MEMORY_SIZE:String(manifest.spec.nodes),ZHR_MEMORY_INDEX:'C',ZHR_REGRESSION_SCOPE:scopeFile,ZHR_MEMORY_JOB:name+'-'+job},execArgv:['--expose-gc'],stdio:['ignore','ignore','pipe','ipc']});
 const ready=deferred(),done=deferred(),controls=new Map(),waiting=new Map(),buffered=new Map();let n=0,osPeak=0,stop;
 const rejectAll=e=>{ready.reject(e);for(const d of [...controls.values(),...waiting.values()])d.reject(e);};
 child.stderr.on('data',()=>{});child.on('error',e=>{rejectAll(e);done.reject(e);});
 child.on('message',m=>{if(m.type==='ready')ready.resolve(m);else if(m.type==='ack'){controls.get(m.id)?.resolve(m);controls.delete(m.id);}else if(m.type==='request'){const d=waiting.get(m.id);if(d){d.resolve(m.metrics);waiting.delete(m.id);}else buffered.set(m.id,m.metrics);}else if(m.type==='stop'){stop=m;rejectAll(Object.assign(Error('Worker safety stop'),{diagnostic:m}));}else if(m.type==='done')done.resolve({...m,osPeak,stop});});
 const monitor=setInterval(()=>{try{const rss=Number(execFileSync('/bin/ps',['-p',String(child.pid),'-o','rss='],{encoding:'utf8',timeout:1000}).trim())*1024;osPeak=Math.max(osPeak,rss);if(rss>=MEMORY_LIMITS.stopRSS)child.kill('SIGTERM');}catch{}},200);
 const timer=setTimeout(()=>child.kill('SIGTERM'),125000);child.on('exit',(code,signal)=>{clearInterval(monitor);clearTimeout(timer);const e=Object.assign(Error('Worker exit'),{code,signal,diagnostic:stop});rejectAll(e);if(code!==0)done.reject(e);else done.resolve({status:'passed',osPeak});});
 return{child,ready:ready.promise,done:done.promise,control(kind,extra={}){const id='c'+(++n),d=deferred();controls.set(id,d);child.send({kind,id,...extra});return d.promise;},metric(id){if(buffered.has(id)){const m=buffered.get(id);buffered.delete(id);return Promise.resolve(m);}const d=deferred();waiting.set(id,d);return d.promise;},finish(){if(child.connected)child.send({kind:'finish'});return done.promise;}};
}
function safe(){const h=hostResources();assert.ok(h.availablePercent>=settings.limits.minAvailablePercent&&h.loadAverage[0]<=h.availableCPU*settings.limits.maxLoadPerCPU);assert.ok(performance.now()-probe.started<settings.limits.durationMS);if(probe.failure)throw probe.failure;}
async function mongo(){const s=await client.db('admin').command({serverStatus:1});return{residentMiB:s.mem?.resident,virtualMiB:s.mem?.virtual,cacheBytes:s.wiredTiger?.cache?.['bytes currently in the cache'],openTransactions:s.transactions?.currentOpen};}
function summarize(rows){const ms=rows.map(r=>r.ms);return{samples:ms.length,p50:percentile(ms,.5),p95:percentile(ms,.95),max:Math.max(...ms),queryTimeouts:rows.reduce((n,r)=>n+(r.metrics?.queryTimeouts??0),0),maxTransactionMS:Math.max(0,...rows.flatMap(r=>r.metrics?.transactionMS??[])),maxCursorMS:Math.max(0,...rows.map(r=>r.metrics?.cursorMaxMS??0))};}
async function series(job){
 safe();worker=spawn(job);child=worker.child;const ready=await worker.ready,out={job,mongoBefore:await mongo(),samples:[]};
 async function request(csv=false,{user=900001,query={},expectedStatus=200,timeoutFault=false}={}){
  const id='r'+(++serial),at=performance.now();const response=await fetch(`http://127.0.0.1:${ready.port}/api/v1/reports/allocation-movements${csv?'/export.csv':''}?${new URLSearchParams({...QUERIES['allocation-movements'],...query})}`,{headers:{'x-memory-sample':id,...(user===null?{}:{cookie:ready.cookies[user]})},signal:AbortSignal.timeout(12000)}),body=Buffer.from(await response.arrayBuffer()),ms=performance.now()-at,metrics=await worker.metric(id);assert.equal(response.status,expectedStatus,'Unexpected HTTP response; private body omitted');assert.equal(response.headers.get('cache-control'),'no-store');
  if(expectedStatus===200){assert.equal(metrics.queryTimeouts,0);if(csv)verifyCsv('allocation-movements',body,manifest);else{const data=JSON.parse(body),after=query.cursor?JSON.parse(Buffer.from(query.cursor,'base64url')):null;verifyPage(data,manifest,after,Number(query.limit??50));assert.equal(data.cutoffExclusive,'2026-12-01T00:00:00.000Z');return{ms,metrics:{transactionMS:metrics.transactionMS,cursorMaxMS:metrics.cursorMaxMS,queryTimeouts:metrics.queryTimeouts},page:data.pagination,ids:data.rows.map(r=>r.transactionId)};}}
  else{assert.equal(response.headers.get('content-disposition'),null);if(timeoutFault)assert.ok(metrics.queryTimeouts>0,'Actual Mongo query timeout required');return{ms,status:response.status,code:JSON.parse(body).error.code,queryTimeouts:metrics.queryTimeouts,commandFailures:metrics.commandFailures,resources:metrics.resources};}
  return{ms,metrics:{transactionMS:metrics.transactionMS,cursorMaxMS:metrics.cursorMaxMS,queryTimeouts:metrics.queryTimeouts}};
 }
 try{
  if(job==='query'){
   await worker.control('phase',{name:'direct-query-warmup'});for(let i=0;i<2;i++)await worker.control('query');await worker.control('phase',{name:'direct-query-measurement'});
   for(let i=0;i<profile.samples;i++){const r=await worker.control('query',{explain:i===profile.samples-1});assert.equal(r.rows,manifest.dimensions.selectedLeafHistory);assert.equal(r.metrics.queryTimeouts,0);out.samples.push({ms:r.ms,hash:r.hash,metrics:{transactionMS:r.metrics.transactionMS,cursorMaxMS:r.metrics.cursorMaxMS,queryTimeouts:r.metrics.queryTimeouts}});if(r.explain)out.historyExplain=r.explain;}
   assert.equal(new Set(out.samples.map(r=>r.hash)).size,1);
  }else if(job==='json'||job==='csv'){
   const csv=job==='csv';await worker.control('phase',{name:job+'-warmup'});for(let i=0;i<2;i++)await request(csv);await worker.control('phase',{name:job+'-sequential'});
   for(let i=0;i<profile.samples;i++){const r=await request(csv);delete r.ids;delete r.page;out.samples.push(r);}
   const explain=await worker.control('explain');out.explain=explain.explain;out.snapshot=explain.snapshot;
   if(!csv&&profile.pagination){out.pagination=[];await worker.control('phase',{name:'cursor-traversal'});for(const limit of [1,7,50,100]){let cursor,ids=[],pages=0;do{const r=await request(false,{query:{limit,...(cursor?{cursor}:{})}});ids.push(...r.ids);pages++;cursor=r.page.nextCursor;}while(cursor);assert.deepEqual(ids,manifest.allocationRows.map(r=>r.transactionId));out.pagination.push({limit,pages,rows:ids.length,noMissingOrDuplicateRows:true});}}
   if(!csv){out.rbac=[];for(const [user,status]of [[900003,200],[900004,403],[null,401]]){const r=await request(false,{user,expectedStatus:status});out.rbac.push({userRole:user===900003?'FINANCE':user?'VIEWER':'anonymous',status});}}
   if(csv&&name==='history-large'){await worker.control('phase',{name:'actual-query-timeout-fault'});await worker.control('fault',{fault:'query-timeout',enabled:true});const at=performance.now();try{out.queryTimeout=await request(true,{expectedStatus:500,timeoutFault:true});out.queryTimeout.initialResources=out.queryTimeout.resources;const responseAt=performance.now(),deadline=responseAt+3000;let state;do{state=await worker.control('resources');if(Object.values(state.resources).every(n=>n===0))break;await new Promise(r=>setTimeout(r,5));}while(performance.now()<deadline);out.queryTimeout.resources=state.resources;out.queryTimeout.responseToResourceProofMS=performance.now()-responseAt;out.queryTimeout.resourceProofMS=performance.now()-at;assert.deepEqual(out.queryTimeout.resources,{sessions:0,cursors:0,slots:0});}finally{await worker.control('fault',{fault:'query-timeout',enabled:false});}await request(true);}
  }else if(job==='concurrency'){
   out.groups=[];for(const [label,formats,batches]of [['2-json',[false,false],10],['5-json',[false,false,false,false,false],5],['json-csv',[false,true],10],['2-csv',[true,true],10]]){
    await worker.control('phase',{name:label});const rows=[],at=performance.now();for(let b=0;b<batches;b++){const r=await Promise.all(formats.map((csv,i)=>request(csv,{user:900001+(i%2)})));rows.push(...r.map((v,i)=>({ms:v.ms,csv:formats[i],metrics:v.metrics})));}const wallMS=performance.now()-at;out.groups.push({label,clients:formats.length,batches,...summarize(rows),wallMS,requestsPerSecond:rows.length/(wallMS/1000),errors:0,rows});const resources=await worker.control('resources');assert.deepEqual(resources.resources,{sessions:0,cursors:0,slots:0});safe();
   }
  }
  out.summary=out.samples.length?summarize(out.samples):null;await worker.control('phase',{name:'idle-natural'});await new Promise(r=>setTimeout(r,100));const done=await worker.finish();worker=null;assert.equal(done.status,'passed');assert.deepEqual(done.resources,{sessions:0,cursors:0,slots:0});assert.ok(Math.max(done.memory.peak.rss,done.osPeak)<MEMORY_LIMITS.warningRSS,'Stop progression at memory warning');Object.assign(out,{memory:done.memory,osPeak:done.osPeak,resources:done.resources,peakResources:done.peakResources,mongoAfter:await mongo()});return out;
 }catch(error){evidence.failedSeries=out;throw error;}finally{if(worker){await worker.finish().catch(()=>{});worker=null;}}
}
try{
 client=new MongoClient(settings.uri,{directConnection:true,serverSelectionTimeoutMS:3000,socketTimeoutMS:6000});const config=await preflight(client,settings);evidence.isolation={fingerprint:config.deployment.fingerprint,ownedBanks:true,existingIndexesOnly:true};evidence.mongoVersion=(await client.db('admin').command({buildInfo:1})).version;
 assert.equal(await fingerprint(client.db(manifest.database),manifest.collections),manifest.fingerprint);probe.begin('request-driving');await sampleMongo();mongoTimer=setInterval(()=>{sampleMongo().catch(()=>{});},500);
 for(const job of ['query','json','csv',...(profile.concurrency?['concurrency']:[])]){const result=await series(job);evidence.series.push(result);console.log(JSON.stringify({profile:name,job,status:'passed',summary:result.summary,peakAPIMiB:result.memory.peak.rss/1048576}));await fs.writeFile(path.join(settings.directory,'result-'+name+'.json'),JSON.stringify(evidence),{mode:0o600});}
 assert.equal(await fingerprint(client.db(manifest.database),manifest.collections),manifest.fingerprint);evidence.readOnlyVerified=true;evidence.status='passed';
}catch(error){process.exitCode=1;evidence.status='stopped';evidence.failure={code:error.code??error.name,location:error.stack?.split('\n').filter(l=>/^\s+at /.test(l)).slice(0,4)};console.error(JSON.stringify(evidence.failure));}
finally{
 clearInterval(mongoTimer);while(mongoBusy)await new Promise(r=>setTimeout(r,5));if(client)await sampleMongo().catch(()=>{});
 if(child?.connected)child.send({kind:'finish'});if(client){try{evidence.restoration=await restoreBank(client,settings,manifest.database);}catch{evidence.restoration={failed:true};process.exitCode=1;}}await client?.close();probe.close();evidence.driver=probe.report();evidence.hostAfter=hostResources();await fs.writeFile(path.join(settings.directory,'result-'+name+'.json'),JSON.stringify(evidence,null,2),{mode:0o600});
}
