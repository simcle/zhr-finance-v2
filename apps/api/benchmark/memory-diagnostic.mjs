// Explicitly opted-in, bounded, process-separated memory diagnostic. No .env/startup.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fork,execFileSync} from 'node:child_process';
import {MongoClient} from 'mongodb';
import {configuration,preflight,hostResources} from './safety.mjs';
import {MemoryProbe,MEMORY_LIMITS,validateDiagnosticSize,verifyJson,verifyCsv,QUERIES} from './memory-support.mjs';
import {percentile} from './metrics.mjs';
import {createHash} from 'node:crypto';

const settings=configuration();assert.equal(process.env.ZHR_MEMORY_OPT_IN,'RUN_ISOLATED_MEMORY_DIAGNOSTIC');
const size=Number(process.env.ZHR_MEMORY_SIZE);validateDiagnosticSize(size);
const samples=Number(process.env.ZHR_MEMORY_SAMPLES??100);assert.ok(Number.isInteger(samples)&&samples>=5&&samples<=100);
assert.ok(settings.limits.rssBytes<=MEMORY_LIMITS.hardRSS,'Cannot enlarge the existing RSS ceiling');
const directory=path.resolve('infra/m033b/.local',settings.base),parentProbe=new MemoryProbe(),children=new Set();
const evidence={kind:'process-separated-memory-diagnostic-v1',size,samples,limits:MEMORY_LIMITS,host:hostResources(),jobs:[],status:'incomplete',sourceHashes:{}};
for(const file of ['memory-diagnostic.mjs','memory-worker.mjs','memory-support.mjs','fixtures.mjs','indexes.mjs'])evidence.sourceHashes[file]=createHash('sha256').update(await fs.readFile(path.join(import.meta.dirname,file))).digest('hex');
let client,manifest;
let watchdogStop;
const watchdog=setInterval(()=>{try{headroom();}catch(error){watchdogStop={code:error.code??'DIAGNOSTIC_BUDGET_STOP',memory:process.memoryUsage()};for(const child of children)if(child.connected)child.send({kind:'finish'});}},1000);
const env={...process.env,ZHR_MEMORY_SIZE:String(size)};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});promise.catch(()=>{});return{promise,resolve,reject};};
function spawnWorker(mode,{profile,job}={}){
 const child=fork(path.join(import.meta.dirname,'memory-worker.mjs'),[],{env:{...env,ZHR_MEMORY_MODE:mode,ZHR_MEMORY_INDEX:profile??'',ZHR_MEMORY_JOB:job??mode},execArgv:['--expose-gc'],stdio:['ignore','ignore','pipe','ipc']});children.add(child);
 const done=deferred(),ready=deferred(),stats=new Map(),waiting=new Map(),controls=new Map();let controlID=0,stop=null,externalPeakRSS=0;
 const rejectAll=error=>{ready.reject(error);for(const d of [...waiting.values(),...controls.values()])d.reject(error);};
 child.stderr.on('data',()=>{/* Never echo raw driver/URI/response diagnostics. */});
 child.on('message',message=>{
  if(message.type==='ready')ready.resolve(message);
  else if(message.type==='manifest'){manifest=message.manifest;ready.resolve(message);}
  else if(message.type==='request'){const d=waiting.get(message.id);if(d){waiting.delete(message.id);d.resolve(message.metrics);}else stats.set(message.id,message.metrics);}
  else if(message.type==='ack'){controls.get(message.id)?.resolve(message);controls.delete(message.id);}
  else if(message.type==='stop'){stop=message;rejectAll(Object.assign(new Error('Worker safety stop'),{diagnostic:message}));}
  else if(message.type==='done'){done.resolve({...message,externalSampledPeakRSS:externalPeakRSS,stop});}
 });
 const monitor=setInterval(()=>{
  try{const text=execFileSync('/bin/ps',['-p',String(child.pid),'-o','rss='],{encoding:'utf8',timeout:1000}).trim();const rss=Number(text)*1024;if(Number.isFinite(rss))externalPeakRSS=Math.max(externalPeakRSS,rss);
   if(rss>=MEMORY_LIMITS.hardRSS){stop={type:'stop',code:'PARENT_OS_RSS_HARD_STOP',memory:{rss},pid:child.pid};child.kill('SIGTERM');}
  }catch{/* A child may exit between PID sampling and ps. Worker counters remain authoritative. */}
 },200);
 const timeout=setTimeout(()=>{stop={code:'PARENT_DURATION_STOP',pid:child.pid};child.kill('SIGTERM');},125000);
 child.on('exit',(code,signal)=>{clearInterval(monitor);clearTimeout(timeout);children.delete(child);const error=Object.assign(new Error('Worker exited'),{code,signal,diagnostic:stop});rejectAll(error);if(code!==0)done.reject(error);else done.resolve({status:'passed',externalSampledPeakRSS:externalPeakRSS});});
 return{child,ready:ready.promise,done:done.promise,
  metric(id){if(stats.has(id)){const value=stats.get(id);stats.delete(id);return Promise.resolve(value);}const d=deferred();waiting.set(id,d);return d.promise;},
  control(kind,extra={}){const id='control-'+(++controlID),d=deferred();controls.set(id,d);child.send({kind,id,...extra});return d.promise;},
  finish(){child.send({kind:'finish'});return done.promise;}
 };
}
async function mongoMemory(){const s=await client.db('admin').command({serverStatus:1});return{pid:s.pid,residentMiB:s.mem?.resident??null,virtualMiB:s.mem?.virtual??null,wiredTigerCacheBytes:s.wiredTiger?.cache?.['bytes currently in the cache']??null,wiredTigerCacheMaxBytes:s.wiredTiger?.cache?.['maximum bytes configured']??null,openTransactions:s.transactions?.currentOpen??null};}
function headroom(){if(watchdogStop)throw Object.assign(new Error('Diagnostic stopped'),watchdogStop);assert.ok(performance.now()-parentProbe.started<settings.limits.durationMS,'Diagnostic duration ceiling');const host=hostResources();assert.ok(host.availablePercent>=settings.limits.minAvailablePercent&&host.loadAverage[0]<=host.availableCPU*settings.limits.maxLoadPerCPU,'Host headroom unsafe');if(parentProbe.failure)throw parentProbe.failure;return host;}
const KEYS=['rss','heapUsed','heapTotal','external','arrayBuffers'];
function aggregateMetrics(rows){const points={},max=k=>Math.max(0,...rows.map(r=>r[k]??0));for(const r of rows)for(const p of r.points){const v=points[p.label]??={memory:{},maxRows:0,maxBytes:0};for(const k of KEYS)v.memory[k]=Math.max(v.memory[k]??0,p.memory[k]);v.maxRows=Math.max(v.maxRows,p.detail?.rows??0);v.maxBytes=Math.max(v.maxBytes,p.detail?.bytes??0);}
 return{transactionMaxMS:Math.max(0,...rows.flatMap(r=>r.transactionMS)),cursorMaxMS:max('cursorMaxMS'),maxGetMore:max('getMore'),maxBatchRows:max('maxBatchRows'),maxBatchBytes:max('maxBatchBytes'),maxBatchCount:max('batchCount'),queryTimeouts:rows.reduce((n,r)=>n+r.queryTimeouts,0),projectedInputBytes:max('projectedInputBytes'),csvBytes:max('csvBytes'),prepareP50:percentile(rows.map(r=>r.prepareMS??0),.5),points};}
async function apiJob(profile,key,concurrency=false){
 headroom();const worker=spawnWorker('api',{profile,job:profile+'-'+key}),ready=await worker.ready,latencies=[],metrics=[];let requestID=0,errors=0,rbac=0;
 const beforeMongo=await mongoMemory();
 async function request(report,csv=false,user=900001){
  const id=profile+'-'+key+'-'+(++requestID),at=performance.now();const response=await fetch(`http://127.0.0.1:${ready.port}/api/v1/reports/${report}${csv?'/export.csv':''}?${new URLSearchParams(QUERIES[report])}`,{headers:{'x-memory-sample':id,...(user?{cookie:ready.cookies[user]}:{})},signal:AbortSignal.timeout(12000)});
  const buffer=Buffer.from(await response.arrayBuffer()),ms=performance.now()-at,metric=await worker.metric(id);
  const expectedStatus=user===900004?403:user===null?401:200;assert.equal(response.status,expectedStatus,'HTTP response mismatch (body omitted)');
  if(response.status===200){assert.equal(response.headers.get('cache-control'),'no-store');if(csv)verifyCsv(report,buffer,manifest);else verifyJson(report,JSON.parse(buffer),manifest);}
  assert.equal(metric.queryTimeouts,0);assert.ok(Math.max(0,...metric.transactionMS)<=settings.limits.transactionMS,'Transaction duration ceiling');
  return{ms,metric};
 }
 let result;
 try{
  if(!concurrency){
   const csv=key.endsWith('.csv'),report=key.replace(/\.(json|csv)$/,'');await worker.control('phase',{name:'warm-up'});for(let i=0;i<3;i++)await request(report,csv);
   await worker.control('phase',{name:'measurement'});const start=performance.now();for(let i=0;i<samples;i++){const r=await request(report,csv);latencies.push(r.ms);metrics.push(r.metric);if((i+1)%10===0)await worker.control('checkpoint',{label:'after-request-'+(i+1)});}
   const wallMS=performance.now()-start;await worker.control('phase',{name:'idle-natural'});await new Promise(r=>setTimeout(r,2000));const idle=await worker.control('checkpoint',{label:'idle-natural-end'});await worker.control('phase',{name:'idle-diagnostic-gc'});const gc=await worker.control('gc');await new Promise(r=>setTimeout(r,100));
   await worker.control('phase',{name:'rbac'});for(const user of [900001,900003,900004,null]){await request(report,csv,user);rbac++;}
   const explain=await worker.control('explain');result={profile,key,concurrency:false,samples:latencies.length,p50:percentile(latencies,.5),p95:percentile(latencies,.95),p99:null,wallMS,requestsPerSecond:latencies.length/(wallMS/1000),errors,rbac,metrics:aggregateMetrics(metrics),idleMemory:idle.memory,postGcMemory:gc.memory,explain:explain.explain};
  }else{
   const workloads=[['two-json',[['account-balances',false],['allocation-movements',false]]],['json-csv',[['allocation-movements',false],['account-balances',true]]],['two-csv',[['allocation-movements',true],['account-balances',true]]]];const batches=[];
   for(const[name,work]of workloads){await worker.control('phase',{name:'concurrency-'+name});const at=performance.now(),rows=[];for(let i=0;i<5;i++)rows.push(...await Promise.all(work.map(([report,csv],j)=>request(report,csv,900001+j))));batches.push({name,samples:rows.length,p50:percentile(rows.map(r=>r.ms),.5),p95:null,p99:null,wallMS:performance.now()-at,metrics:aggregateMetrics(rows.map(r=>r.metric))});}
   await worker.control('phase',{name:'idle-natural'});await new Promise(r=>setTimeout(r,2000));const idle=await worker.control('checkpoint',{label:'concurrent-idle-end'});result={profile,key,concurrency:true,batches,idleMemory:idle.memory,errors:0};
  }
  const done=await worker.finish();assert.equal(done.status,'passed');assert.deepEqual(done.resources,{sessions:0,cursors:0,slots:0});return{...result,api:done.memory,externalSampledApiRSS:done.externalSampledPeakRSS,cleanup:done.resources,mongoBefore:beforeMongo,mongoAfter:await mongoMemory()};
 }catch(error){worker.child.send?.({kind:'finish'});await worker.done.catch(()=>{});throw error;}
}
try{
 client=new MongoClient(settings.uri,{directConnection:true,serverSelectionTimeoutMS:3000,socketTimeoutMS:5000});parentProbe.begin('isolation-preflight');const config=await preflight(client,settings);evidence.isolation={fingerprint:config.deployment.fingerprint,base:settings.base,verifiedNew:true};evidence.mongoStartup=await mongoMemory();
 const seed=spawnWorker('seed');await seed.ready;const seeded=await seed.done;assert.equal(seeded.status,'passed');evidence.fixture={spec:manifest.spec,records:manifest.records,bytes:manifest.bytes,sha256:manifest.fixtureSHA256,process:seeded.memory,externalSampledPeakRSS:seeded.externalSampledPeakRSS,indexes:manifest.profiles};
 const order=['account-balances.json','account-balances.csv','allocation-movements.json','allocation-movements.csv','account-movements.json','account-movements.csv','allocations.json','allocations.csv','cash-flow.json','cash-flow.csv'];
 parentProbe.begin('request-driving');for(const key of order){for(const profile of key.endsWith('.json')?['A','B']:['B','A']){const job=await apiJob(profile,key);evidence.jobs.push(job);await fs.writeFile(path.join(directory,'memory-progress.json'),JSON.stringify(evidence),{mode:0o600});console.log(JSON.stringify({size,profile,key,p50:job.p50,p95:job.p95,peakApiRSS:job.api.peak.rss,heap:job.api.peak.heapUsed,status:'passed'}));}}
 for(const profile of ['B','A']){const job=await apiJob(profile,'concurrency',true);evidence.jobs.push(job);console.log(JSON.stringify({size,profile,key:'concurrency',peakApiRSS:job.api.peak.rss,status:'passed'}));}
 parentProbe.begin('read-only-verification');const check=spawnWorker('verify');const checked=await check.done;assert.equal(checked.status,'passed');evidence.readOnlyVerified=true;evidence.mongoFinal=await mongoMemory();evidence.hostFinal=headroom();evidence.status='passed';
}catch(error){evidence.status='stopped';evidence.stop={code:error.code??error.name,diagnostic:error.diagnostic??null,memory:process.memoryUsage(),location:error.stack?.split('\n').filter(l=>/^\s+at /.test(l)).slice(0,3)};console.error(JSON.stringify({status:'stopped',...evidence.stop}));process.exitCode=1;}
finally{
 clearInterval(watchdog);for(const child of children)if(child.connected)child.send({kind:'finish'});await client?.close();parentProbe.close();evidence.parent=parentProbe.report();
 try{await fs.writeFile(path.join(directory,'memory-results.json'),JSON.stringify(evidence,null,2),{mode:0o600});}catch{if(evidence.status==='passed')process.exitCode=1;}
 console.log(JSON.stringify({status:evidence.status,size,output:directory}));
}
