// Opt-in B/C comparison. Fresh owned test databases; no .env or production query changes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fork,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {MongoClient} from 'mongodb';
import {configuration,preflight,hostResources} from './safety.mjs';
import {MemoryProbe,MEMORY_LIMITS,QUERIES,verifyJson,verifyCsv} from './memory-support.mjs';
import {experiment} from './candidate-experiments.mjs';
import {WORKLOADS} from './candidate-workloads.mjs';
import {percentile} from './metrics.mjs';
const settings=configuration();assert.equal(process.env.ZHR_CANDIDATE_OPT_IN,'RUN_ISOLATED_INDEX_COMPARISON');const candidateID=process.env.ZHR_CANDIDATE_ID,e=experiment(candidateID),workload=process.env.ZHR_CANDIDATE_WORKLOAD;assert.ok(Object.hasOwn(WORKLOADS,workload));
assert.ok(settings.limits.rssBytes<=MEMORY_LIMITS.hardRSS);const samples=Number(process.env.ZHR_CANDIDATE_SAMPLES??100);assert.ok(Number.isInteger(samples)&&samples>=10&&samples<=100&&samples%2===0);
const negative=process.env.ZHR_CANDIDATE_NEGATIVE,rounds=negative?1:2,perRound=negative?0:samples/rounds,apiSamples=Number(process.env.ZHR_CANDIDATE_HTTP_SAMPLES??samples);assert.ok(Number.isInteger(apiSamples)&&apiSamples>=0&&apiSamples<=samples&&apiSamples%2===0);
const env={...process.env,NODE_ENV:'test',ZHR_MEMORY_OPT_IN:'RUN_ISOLATED_MEMORY_DIAGNOSTIC',ZHR_MEMORY_SIZE:String(WORKLOADS[workload].entities)},directory=path.resolve('infra/m033b/.local',settings.base),probe=new MemoryProbe(),children=new Set();
let client,manifest,serial=0,stopped;
if(process.env.ZHR_METADATA_CORRECTED_COMPARE)assert.equal(process.env.ZHR_METADATA_CORRECTED_COMPARE,'COMPARE_CORRECTED_METADATA');const correctedMetadata=process.env.ZHR_METADATA_CORRECTED_COMPARE==='COMPARE_CORRECTED_METADATA';if(correctedMetadata)assert.equal(candidateID,'metadata');
const evidence={correctedMetadataComparison:correctedMetadata,kind:'candidate-index-comparison-v1',baseline:correctedMetadata?'7ce30ff9df922be7f746b67d360a8a1a51b1ae6d':'bf2247f8707eaaee09c3ddd0a7768963f396f233',candidateID,candidate:e,workload,negative:negative??null,cutoff:process.env.ZHR_CANDIDATE_CUTOFF??null,settings:{samples,apiSamples,rounds},limits:MEMORY_LIMITS,host:hostResources(),series:[],status:'incomplete',sourceHashes:{}};
for(const file of ['candidate-comparison.mjs','candidate-experiments.mjs','candidate-workloads.mjs','memory-worker.mjs','memory-support.mjs'])evidence.sourceHashes[file]=createHash('sha256').update(await fs.readFile(path.join(import.meta.dirname,file))).digest('hex');
evidence.sourceHashes['apps/api/src/modules/reports/allocation-movement-read-repository.js']=createHash('sha256').update(await fs.readFile('apps/api/src/modules/reports/allocation-movement-read-repository.js')).digest('hex');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});promise.catch(()=>{});return{resolve,reject,promise};};
function spawn(mode,profile,round=0){
 const child=fork(path.join(import.meta.dirname,'memory-worker.mjs'),[],{env:{...env,ZHR_MEMORY_MODE:mode,ZHR_MEMORY_INDEX:profile??'',ZHR_MEMORY_JOB:[candidateID,workload,profile,round].filter(x=>x!==undefined).join('-')},execArgv:['--expose-gc'],stdio:['ignore','ignore','pipe','ipc']});children.add(child);const ready=deferred(),done=deferred(),controls=new Map(),waiting=new Map(),buffered=new Map();let n=0,osPeak=0,stop;
 const rejectAll=error=>{ready.reject(error);for(const d of [...controls.values(),...waiting.values()])d.reject(error);};
 child.stderr.on('data',()=>{});child.on('error',error=>{rejectAll(error);done.reject(error);});
 child.on('message',m=>{if(m.type==='manifest'){manifest=m.manifest;ready.resolve(m);}else if(m.type==='ready')ready.resolve(m);else if(m.type==='ack'){controls.get(m.id)?.resolve(m);controls.delete(m.id);}else if(m.type==='request'){const d=waiting.get(m.id);if(d){d.resolve(m.metrics);waiting.delete(m.id);}else buffered.set(m.id,m.metrics);}else if(m.type==='stop'){stop=m;rejectAll(Object.assign(new Error('Worker stopped'),{diagnostic:m}));}else if(m.type==='done')done.resolve({...m,osPeak,stop});});
 const monitor=setInterval(()=>{try{const rss=Number(execFileSync('/bin/ps',['-p',String(child.pid),'-o','rss='],{encoding:'utf8',timeout:1000}).trim())*1024;osPeak=Math.max(osPeak,rss);if(rss>=MEMORY_LIMITS.hardRSS)child.kill('SIGTERM');}catch{}},200);
 const timer=setTimeout(()=>child.kill('SIGTERM'),125000);child.on('exit',(code,signal)=>{clearInterval(monitor);clearTimeout(timer);children.delete(child);const error=Object.assign(new Error('Worker exited'),{code,signal,diagnostic:stop});rejectAll(error);if(code!==0)done.reject(error);else done.resolve({status:'passed',osPeak});});
 return{child,ready:ready.promise,done:done.promise,control(kind,extra={}){const id='c'+(++n),d=deferred();controls.set(id,d);child.send({kind,id,...extra});return d.promise;},metric(id){if(buffered.has(id)){const m=buffered.get(id);buffered.delete(id);return Promise.resolve(m);}const d=deferred();waiting.set(id,d);return d.promise;},finish(){if(child.connected)child.send({kind:'finish'});return done.promise;}};
}
function safety(){const h=hostResources();assert.ok(h.availablePercent>=settings.limits.minAvailablePercent&&h.loadAverage[0]<=h.availableCPU*settings.limits.maxLoadPerCPU);assert.ok(performance.now()-probe.started<settings.limits.durationMS);if(probe.failure)throw probe.failure;if(stopped)throw new Error('Comparison stopped');return h;}
const watch=setInterval(()=>{try{safety();}catch(error){stopped={code:error.code??error.name,memory:process.memoryUsage()};for(const c of children)if(c.connected)c.send({kind:'finish'});}},1000);
async function mongo(){const s=await client.db('admin').command({serverStatus:1});return{residentMiB:s.mem?.resident,cacheBytes:s.wiredTiger?.cache?.['bytes currently in the cache'],openTransactions:s.transactions?.currentOpen};}
function expectedManifest(month){if(!month||month==='2026-11')return manifest;return{...manifest,expected:manifest.periodExpected[month],periodDays:new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).getUTCDate()};}
async function series(profile,round){
 safety();const worker=spawn('api',profile,round),ready=await worker.ready,queryRows=[],httpRows=[],hashes={},mongoBefore=await mongo();let rbac=0;
 async function request(report,csv=false,user=900001,month='2026-11',expectedStatus){
  const id='req-'+(++serial),query={...QUERIES[report],...(Object.hasOwn(QUERIES[report],'month')?{month}:{})},at=performance.now();const response=await fetch(`http://127.0.0.1:${ready.port}/api/v1/reports/${report}${csv?'/export.csv':''}?${new URLSearchParams(query)}`,{headers:{'x-memory-sample':id,...(user?{cookie:ready.cookies[user]}:{})},signal:AbortSignal.timeout(12000)});const body=Buffer.from(await response.arrayBuffer()),ms=performance.now()-at,metrics=await worker.metric(id);const expected=expectedStatus??(user===900004?403:user===null?401:200);assert.equal(response.status,expected,'Unexpected HTTP status (response omitted)');assert.equal(metrics.queryTimeouts,0);
  if(response.status===200){assert.equal(response.headers.get('cache-control'),'no-store');if(csv)verifyCsv(report,body,expectedManifest(month));else{const data=JSON.parse(body);verifyJson(report,data,expectedManifest(month));if(data.cutoffExclusive)assert.equal(data.cutoffExclusive,manifest.cutoff??'2026-12-01T00:00:00.000Z');}return{ms,metrics,hash:createHash('sha256').update(body).digest('hex')};}
  assert.equal(response.headers.get('content-disposition'),null);return{ms,metrics,status:response.status,code:JSON.parse(body).error.code};
 }
 try{
  await worker.control('phase',{name:'warm-up'});const months=e.query==='cash-flow'?['2026-11','2026-10','2026-08']:['2026-11'];for(const month of months)for(let i=0;i<2;i++)await worker.control('query',{month});
  if(!negative){
   await worker.control('phase',{name:'query-measurement'});for(const month of months){for(let i=0;i<perRound;i++){const q=await worker.control('query',{month,explain:i===perRound-1});queryRows.push({month,ms:q.ms,rows:q.rows,hash:q.hash,timeout:q.metrics.queryTimeouts,...(q.explain?{explain:q.explain}:{})});}}
   await worker.control('phase',{name:'http-measurement'});for(const csv of [false,true]){for(let i=0;i<apiSamples/rounds;i++){const r=await request(e.target,csv);httpRows.push({csv,ms:r.ms,hash:r.hash,metrics:r.metrics});}}
   await worker.control('phase',{name:'financial-controls'});for(const report of Object.keys(QUERIES))for(const csv of [false,true]){const r=await request(report,csv);hashes[report+(csv?'.csv':'.json')]=r.hash;}
   if(e.query==='cash-flow')for(const month of ['2026-10','2026-08'])for(const csv of [false,true]){const r=await request(e.target,csv,900001,month);hashes[month+(csv?'.csv':'.json')]=r.hash;}
  }else{
   await worker.control('phase',{name:'negative-equivalence'});const report=negative==='duplicate-physical-entry'?'account-movements':'allocation-movements';
   for(const csv of [false,true]){const r=await request(report,csv,900001,'2026-11',500);hashes['negative'+(csv?'.csv':'.json')]=r.code;}
   const q=await worker.control('query',{explain:true});queryRows.push({month:'2026-11',ms:q.ms,rows:q.rows,hash:q.hash,timeout:q.metrics.queryTimeouts,explain:q.explain});
  }
  await worker.control('phase',{name:'rbac'});for(const csv of [false,true])for(const user of [900003,900004,null]){const report=negative==='duplicate-physical-entry'?'account-movements':e.target,status=user===900003&&negative?500:undefined;await request(report,csv,user,'2026-11',status);rbac++;}
  await worker.control('phase',{name:'idle-natural'});await new Promise(r=>setTimeout(r,200));const done=await worker.finish();assert.equal(done.status,'passed');assert.deepEqual(done.resources,{sessions:0,cursors:0,slots:0});return{profile,round,queryRows,httpRows,hashes,rbac,memory:done.memory,osPeak:done.osPeak,cleanup:done.resources,mongoBefore,mongoAfter:await mongo()};
 }catch(error){await worker.finish().catch(()=>{});throw error;}
}
try{
 client=new MongoClient(settings.uri,{directConnection:true,serverSelectionTimeoutMS:3000,socketTimeoutMS:6000});const config=await preflight(client,settings);evidence.isolation={base:settings.base,fingerprint:config.deployment.fingerprint,verifiedNew:true};const build=await client.db('admin').command({buildInfo:1});evidence.mongoVersion=build.version;evidence.mongoBefore=await mongo();
 probe.begin('fixture-process');const seed=spawn('seed');await seed.ready;const seeded=await seed.done;assert.equal(seeded.status,'passed');evidence.fixture={spec:manifest.spec,dimensions:manifest.dimensions,records:manifest.records,bytes:manifest.bytes,sha256:manifest.fixtureSHA256,groupBalances:manifest.groupBalances,profiles:manifest.profiles,memory:seeded.memory,osPeak:seeded.osPeak};
 probe.begin('comparison-driving');for(let round=0;round<rounds;round++)for(const profile of round%2?['C','B']:['B','C']){const r=await series(profile,round);evidence.series.push(r);console.log(JSON.stringify({candidateID,workload,negative:negative??null,profile,round,querySamples:r.queryRows.length,httpSamples:r.httpRows.length,peakMiB:r.memory.peak.rss/1048576,status:'passed'}));await fs.writeFile(path.join(directory,'candidate-progress.json'),JSON.stringify(evidence),{mode:0o600});}
 // Equality is independent of latency: no successful candidate may return different authoritative data.
 const [first,...rest]=evidence.series;for(const r of rest){assert.deepEqual(r.hashes,first.hashes);for(const month of new Set(first.queryRows.map(q=>q.month)))assert.deepEqual(new Set(r.queryRows.filter(q=>q.month===month).map(q=>q.hash)),new Set(first.queryRows.filter(q=>q.month===month).map(q=>q.hash)));}
 probe.begin('readonly-verification');const verify=spawn('verify');const checked=await verify.done;assert.equal(checked.status,'passed');evidence.readOnlyVerified=true;evidence.mongoAfter=await mongo();evidence.hostAfter=safety();evidence.status='passed';
}catch(error){evidence.status='stopped';evidence.failure={code:error.code??error.name,diagnostic:error.diagnostic??stopped??null,memory:process.memoryUsage(),location:error.stack?.split('\n').filter(l=>/^\s+at /.test(l)).slice(0,4)};console.error(JSON.stringify({status:'stopped',...evidence.failure}));process.exitCode=1;}
finally{clearInterval(watch);for(const c of children)if(c.connected)c.send({kind:'finish'});await client?.close();probe.close();evidence.driver=probe.report();try{await fs.writeFile(path.join(directory,'candidate-results.json'),JSON.stringify(evidence,null,2),{mode:0o600});}catch{process.exitCode=1;}console.log(JSON.stringify({status:evidence.status,candidateID,workload,negative:negative??null,output:directory}));}
