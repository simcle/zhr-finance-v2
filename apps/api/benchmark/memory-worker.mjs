// Test-only subprocess. IPC lifecycle commands; never application startup or .env.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {pathToFileURL} from 'node:url';
import {MongoClient,BSON} from 'mongodb';
import {MemoryProbe,compactManifest,validateDiagnosticSize,QUERIES} from './memory-support.mjs';
import {configuration,preflight,fingerprint} from './safety.mjs';
import {declaredIndexes} from './indexes.mjs';
import {validateConfiguration,verifyDeployment} from '../integration-support/allocation-admin-isolation.mjs';
import {explainSummary} from './metrics.mjs';
export function createIpcSender(channel){
 const pending=new Set();let firstError;
 return{send(message){if(!channel.connected||typeof channel.send!=='function')return Promise.resolve(false);const promise=new Promise((resolve,reject)=>{try{channel.send(message,error=>error?reject(error):resolve(true));}catch(error){reject(error);}});pending.add(promise);promise.then(()=>pending.delete(promise),error=>{pending.delete(promise);firstError??=error;});return promise;},async flush(){while(pending.size)await Promise.all([...pending]);if(firstError)throw firstError;}};
}
const ipc=createIpcSender(process),send=message=>ipc.send(message);
async function ownedJson(file){const s=await fs.lstat(file);assert.ok(s.isFile()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o777)===0o600);return JSON.parse(await fs.readFile(file,'utf8'));}
export async function runWorker(){
 const settings=configuration(),regression=process.env.ZHR_REGRESSION_SCOPE;assert.equal(process.env.ZHR_MEMORY_OPT_IN,'RUN_ISOLATED_MEMORY_DIAGNOSTIC');const size=Number(process.env.ZHR_MEMORY_SIZE),mode=process.env.ZHR_MEMORY_MODE;assert.ok(['seed','api','verify'].includes(mode));
 const candidateID=process.env.ZHR_CANDIDATE_ID;let candidate,experimentTools,workloadTools;
 if(regression){
   const {regressionSettings}=await import('./allocation-regression-support.mjs');await regressionSettings();
   experimentTools=await import('./candidate-experiments.mjs');candidate={rewrite:false};assert.equal(mode,'api');
  }else if(candidateID){assert.equal(process.env.ZHR_CANDIDATE_OPT_IN,'RUN_ISOLATED_INDEX_COMPARISON');experimentTools=await import('./candidate-experiments.mjs');workloadTools=await import('./candidate-workloads.mjs');candidate=experimentTools.experiment(candidateID);assert.equal(size,workloadTools.WORKLOADS[process.env.ZHR_CANDIDATE_WORKLOAD]?.entities);}
 const spec=regression?(await ownedJson(regression)).spec:candidate?{accounts:size,nodes:size,monthly:workloadTools.WORKLOADS[process.env.ZHR_CANDIDATE_WORKLOAD].monthly,history:workloadTools.WORKLOADS[process.env.ZHR_CANDIDATE_WORKLOAD].history}:validateDiagnosticSize(size);
 const profiles=candidate?['B','C']:['A','B'],suffix=p=>candidate?(p==='B'?'a':'b'):p.toLowerCase();
 const directory=path.resolve('infra/m033b/.local',settings.base),probe=new MemoryProbe(),als=new AsyncLocalStorage();
 let client,app,stopping=false,service,watchdog;const sessions=new Set(),cursors=new Set(),peakResources={sessions:0,cursors:0,slots:0};
 const finishStats=()=>({sessions:sessions.size,cursors:cursors.size,slots:service?.capacity.users.size??0});
 const fail=error=>{if(stopping)return;stopping=true;send({type:'stop',code:error.code??'DIAGNOSTIC_FAILURE',memory:error.memory??process.memoryUsage(),phase:probe.current?.name});client?.close().catch(()=>{});};
 try{
  watchdog=setInterval(()=>{if(probe.failure)fail(probe.failure);},10);
  const deadline=setTimeout(()=>fail(Object.assign(new Error('Worker duration'),{code:'WORKER_DURATION'})),120000);deadline.unref();
  client=new MongoClient(settings.uri,{directConnection:true,serverSelectionTimeoutMS:3000,socketTimeoutMS:6000,waitQueueTimeoutMS:3000,maxPoolSize:4,retryReads:false,retryWrites:false,maxAdaptiveRetries:0,monitorCommands:true});
  probe.begin('deployment-verification');
  let config;
  if(mode==='seed')config=await preflight(client,settings);
  else{
   config=await ownedJson(settings.configPath);
   validateConfiguration({kind:'zhr-m033b-isolated-v1',environment:config.environment,username:config.username,deployment:config.deployment},{NODE_ENV:'test',ZHR_M033B_EXECUTION_APPROVAL:'RUN_OWNED_M033B_INTEGRATION',ZHR_M033B_TEST_CONFIG:settings.configPath,ZHR_M033B_TEST_URI:settings.uri});
   await client.connect();await verifyDeployment(client,config);
  }
  if(mode==='seed'){
   await fs.mkdir(directory,{mode:0o700});const disk=await fs.statfs(directory);assert.ok(disk.bavail*disk.bsize>=3*settings.limits.storageBytes);
   probe.begin('fixture-generation');const {fixture,verifyFixture}=await import('./fixtures.mjs');let f=candidate?workloadTools.candidateFixture(process.env.ZHR_CANDIDATE_WORKLOAD):fixture(spec);
   assert.ok(f.records<=settings.limits.records&&f.bytes<=settings.limits.storageBytes);probe.checkpoint('fixture-live',{records:f.records,bsonBytes:f.bytes});
   probe.begin('fixture-validation');if(candidate)workloadTools.verifyCandidateFixture(f);else verifyFixture(f);
   if(candidate)f.data._candidate_write_probe=[];
   const manifest=compactManifest(f);manifest.fixtureSHA256=createHash('sha256').update(BSON.EJSON.stringify(f.data)).digest('hex');manifest.base=settings.base;manifest.deploymentFingerprint=config.deployment.fingerprint;manifest.profiles={};
   if(candidate&&process.env.ZHR_CANDIDATE_CUTOFF){const cutoff=new Date(process.env.ZHR_CANDIDATE_CUTOFF);assert.equal(cutoff.toISOString(),process.env.ZHR_CANDIDATE_CUTOFF);manifest.expected=f.expectedFor('2026-11',cutoff);manifest.accountRows=manifest.accountRows.filter(r=>new Date(r.postedAt)<cutoff);manifest.allocationRows=manifest.allocationRows.filter(r=>new Date(r.postedAt)<cutoff);manifest.cutoff=cutoff.toISOString();}
   if(candidate){manifest.candidateID=candidateID;manifest.groupBalances=f.groupBalances;manifest.periodExpected=f.periodExpected;manifest.dimensions=f.dimensions;manifest.candidate=candidate;assert.ok(f.records+3000<=settings.limits.records);if(process.env.ZHR_CANDIDATE_NEGATIVE){manifest.negative=process.env.ZHR_CANDIDATE_NEGATIVE;experimentTools.corruptFixture(f,manifest.negative);}}
   for(const profile of profiles){
    const db=client.db(settings.base+'_'+suffix(profile));probe.begin('fixture-insertion-'+profile);
    for(const name of manifest.names){await db.createCollection(name);for(let i=0;i<f.data[name].length;i+=500)await db.collection(name).insertMany(f.data[name].slice(i,i+500),{ordered:true});}
    probe.begin('index-setup-'+profile);const declared=await declaredIndexes();if(candidate||profile==='B')for(const index of declared)await db.collection(index.collection).createIndex(index.key,index.options);
    const candidateBuild=[];if(candidate&&profile==='C')for(const index of candidate.indexes){const at=performance.now();await db.collection(index.collection).createIndex(index.key,index.options);candidateBuild.push({index:index.options.name,ms:performance.now()-at});}
    const writes=candidate&&!manifest.negative?await experimentTools.writeProbe(db,profile,candidate,declared):null;
    const indexes={};for(const name of manifest.names)indexes[name]=await db.collection(name).listIndexes().toArray();
    if(!candidate&&profile==='A')for(const rows of Object.values(indexes))assert.deepEqual(rows.map(i=>i.name),['_id_']);
    const storage=await db.command({dbStats:1});assert.ok(storage.storageSize+storage.indexSize<=settings.limits.storageBytes);
    const targetStats=candidate?await db.command({collStats:candidate.indexes[0]?.collection??'allocation_ledgers'}):null;
    manifest.profiles[profile]={fingerprint:await fingerprint(db,manifest.names),indexes,storage:{data:storage.dataSize,storage:storage.storageSize,index:storage.indexSize},...(candidate?{candidateBuild,writes,targetIndexSizes:targetStats.indexSizes}:{})};
   }
   await fs.writeFile(path.join(directory,'memory-scope.json'),JSON.stringify(manifest,null,2),{flag:'wx',mode:0o600});
   probe.begin('fixture-release');f=null;probe.checkpoint('fixture-reference-released');if(global.gc){global.gc();await new Promise(r=>setTimeout(r,100));probe.checkpoint('fixture-after-diagnostic-gc');}
   send({type:'manifest',manifest});
  }else{
   const manifest=await ownedJson(regression??path.join(directory,'memory-scope.json'));assert.equal(manifest.base,settings.base);if(!regression)assert.equal(manifest.deploymentFingerprint,config.deployment.fingerprint);assert.deepEqual(manifest.spec,spec);
   if(regression){const {regressionSettings}=await import('./allocation-regression-support.mjs');const rs=await regressionSettings();assert.ok(rs.banks.some(b=>b.database===manifest.database));assert.equal(await fingerprint(client.db(manifest.database),manifest.collections),manifest.fingerprint);}
   if(mode==='verify'){
    probe.begin('read-only-recheck');for(const p of profiles)assert.equal(await fingerprint(client.db(settings.base+'_'+suffix(p)),manifest.names),manifest.profiles[p].fingerprint);send({type:'verified',readOnly:true});
   }else{
    const profile=process.env.ZHR_MEMORY_INDEX;assert.ok(profiles.includes(profile));const dbName=regression?manifest.database:settings.base+'_'+suffix(profile),db=client.db(dbName);
    const {createApp}=await import('../src/app.js');const {CashFlowReadRepository}=await import('../src/modules/reports/cash-flow-read-repository.js');const {AccountBalanceReadRepository}=await import('../src/modules/reports/account-balance-read-repository.js');const {AccountMovementReadRepository}=await import('../src/modules/reports/account-movement-read-repository.js');const {AllocationReportReadRepository}=await import('../src/modules/reports/allocation-report-read-repository.js');const {AllocationMovementReadRepository}=await import('../src/modules/reports/allocation-movement-read-repository.js');const {ReportExportService}=await import('../src/modules/reports/report-export-service.js');
    let firstCommands=null,firstAddresses=null,forceTimeout=false;const pendingCommands=new Map(),transactions=new Map();
    function point(label,detail){let memory;try{memory=probe.sample();}catch(error){fail(error);throw error;}const live=finishStats();for(const key of Object.keys(peakResources))peakResources[key]=Math.max(peakResources[key],live[key]);const ctx=als.getStore();if(ctx){const prior=ctx.points.find(p=>p.label===label);if(prior){for(const[k,v]of Object.entries(memory))prior.memory[k]=Math.max(prior.memory[k],v);if(detail)prior.detail=detail;}else if(ctx.points.length<64)ctx.points.push({label,memory,detail});}return memory;}
    const scoped={startSession(){const s=client.startSession();sessions.add(s);const end=s.endSession.bind(s);s.endSession=async(...args)=>{try{return await end(...args);}finally{sessions.delete(s);}};return s;},db(name){assert.equal(name,dbName);return{collection(name){assert.ok(manifest.names.includes(name));const c=db.collection(name);return new Proxy(c,{get(target,key){
     if(key==='findOne')return async(...args)=>{point(name+':findOne-before');const row=await c.findOne(...args);point(name+':findOne-after');return row;};
     if(['find','aggregate'].includes(key))return(...args)=>{
      if(key==='aggregate'&&regression&&forceTimeout)args[1]={...args[1],maxTimeMS:1};
      if(key==='aggregate'&&candidate?.rewrite)args[0]=process.env.ZHR_METADATA_CORRECTED_COMPARE==='COMPARE_CORRECTED_METADATA'?experimentTools.correctedMetadataComparison(args[0],profile):profile==='C'?experimentTools.rewriteMetadata(args[0]):args[0];
      const cursor=c[key](...args),ctx=als.getStore(),at=performance.now();cursors.add(cursor);cursor.once('close',()=>{cursors.delete(cursor);if(ctx)ctx.cursorMaxMS=Math.max(ctx.cursorMaxMS,performance.now()-at);});
      const next=cursor.next.bind(cursor);let count=0;cursor.next=async()=>{const row=await next();if(row&&++count%32===0)point(name+':'+key+'-stream',{rows:count});return row;};
      const array=cursor.toArray.bind(cursor);cursor.toArray=async()=>{point(name+':'+key+'-array-before');const rows=await array();point(name+':'+key+'-array-after',{rows:rows.length});return rows;};return cursor;
     };
     throw new Error('Read operation not allowlisted');
    }});}};}};
    client.on('commandStarted',event=>{const ctx=als.getStore();if(!ctx)return;assert.ok(['find','aggregate','getMore','killCursors','commitTransaction','abortTransaction'].includes(event.commandName));pendingCommands.set(event.requestId,{ctx,command:event.command,name:event.commandName});if(['find','aggregate'].includes(event.commandName)&&ctx.capture){ctx.commands.push(event.command);(ctx.addresses??=new Set()).add(event.address);}if(event.command.startTransaction){assert.equal(event.command.readConcern?.level,'snapshot');transactions.set(BSON.EJSON.stringify({lsid:event.command.lsid,n:event.command.txnNumber}),performance.now());}});
    client.on('commandSucceeded',event=>{const item=pendingCommands.get(event.requestId);if(!item)return;pendingCommands.delete(event.requestId);const {ctx,command,name}=item;
     if(name==='getMore')ctx.getMore++;const batch=event.reply?.cursor?.firstBatch??event.reply?.cursor?.nextBatch;if(batch){ctx.batchCount++;ctx.batchRows+=batch.length;ctx.maxBatchRows=Math.max(ctx.maxBatchRows,batch.length);ctx.maxBatchBytes=Math.max(ctx.maxBatchBytes,BSON.calculateObjectSize({batch}));}
     if(['commitTransaction','abortTransaction'].includes(name)){const k=BSON.EJSON.stringify({lsid:command.lsid,n:command.txnNumber}),at=transactions.get(k);if(at!==undefined){ctx.transactionMS.push(performance.now()-at);transactions.delete(k);}}
    });
    client.on('commandFailed',event=>{const item=pendingCommands.get(event.requestId);pendingCommands.delete(event.requestId);if(item&&[50,262].includes(event.failure?.code)){item.ctx.queryTimeouts++;(item.ctx.commandFailures??=[]).push({code:event.failure.code,collection:item.command.aggregate??item.command.find,maxTimeMS:item.command.maxTimeMS});}});
    probe.begin('api-initialization');
    const args={client:scoped,databaseName:dbName,now:()=>new Date(candidate&&manifest.cutoff?manifest.cutoff:'2026-12-01T00:00:00Z')},repos={cashFlow:new CashFlowReadRepository(args),accountBalanceReport:new AccountBalanceReadRepository(args),accountMovements:new AccountMovementReadRepository(args),allocationReport:new AllocationReportReadRepository(args),allocationMovements:new AllocationMovementReadRepository(args)};
    for(const repo of Object.values(repos)){
     const read=repo.read.bind(repo);repo.read=async(...args)=>{point('repository-read-before');const data=await read(...args);point('repository-read-after',{rows:data.rows?.length??data.nodes?.length??data.daily?.length});return data;};
     const original=repo.readForExport.bind(repo);repo.readForExport=async(query,context)=>{const input=context.input.bind(context);context.input=row=>{const ctx=als.getStore();if(ctx)ctx.projectedInputBytes+=BSON.calculateObjectSize(row);return input(row);};point('csv-source-before');const data=await original(query,context);point('csv-source-live',{rows:data.rows?.length??data.nodes?.length??data.daily?.length});return data;};
    }
    service=new ReportExportService({...repos,now:args.now});const prepare=service.prepare.bind(service);service.prepare=async(...args)=>{const at=performance.now();point('csv-prepare-before');const result=await prepare(...args);const ctx=als.getStore();if(ctx){ctx.prepareMS=performance.now()-at;ctx.csvBytes=result.body.length;}point('csv-buffer-live',{bytes:result.body.length});return result;};
    const roles=new Map([[String(900001),'ADMIN'],[String(900002),'ADMIN'],[String(900003),'FINANCE'],[String(900004),'VIEWER']]);
    app=createApp({...repos,reportExports:service,auth:{users:{findById:async id=>({_id:id,status:'ACTIVE',role:roles.get(String(parseInt(id,16)))??'VIEWER'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'synthetic-memory-diagnostic-only',cookieName:'memory_test',allowedOrigin:'http://127.0.0.1:5173'}}});
    let capture=true;
    app.addHook('onRequest',(request,_reply,done)=>{const ctx={id:request.headers['x-memory-sample'],points:[],commands:[],capture,transactionMS:[],cursorMaxMS:0,getMore:0,batchCount:0,batchRows:0,maxBatchRows:0,maxBatchBytes:0,queryTimeouts:0,projectedInputBytes:0};if(capture)capture=false;als.run(ctx,done);});
    app.addHook('onResponse',async(_request,reply)=>{const ctx=als.getStore();if(!ctx)return;if(ctx.capture&&ctx.commands.length){firstCommands=ctx.commands;firstAddresses=[...ctx.addresses];}delete ctx.commands;delete ctx.addresses;delete ctx.capture;send({type:'request',id:ctx.id,metrics:{...ctx,status:reply.statusCode,resources:finishStats()}});});
    await app.listen({host:'127.0.0.1',port:0});probe.checkpoint('api-ready');const cookies={};for(const id of [900001,900002,900003,900004])cookies[id]='memory_test='+app.jwt.sign({sub:oidForUser(id),jti:'c'.repeat(64)});
    send({type:'ready',port:app.server.address().port,cookies,pid:process.pid});
    await new Promise((resolve,reject)=>{
     process.on('message',async message=>{try{
      if(stopping)throw new Error('Stopped');
      if(message.kind==='phase'){probe.begin(message.name);send({type:'ack',id:message.id,memory:process.memoryUsage()});}
      else if(message.kind==='checkpoint'){probe.checkpoint(message.label);send({type:'ack',id:message.id,memory:process.memoryUsage()});}
      else if(message.kind==='gc'){if(global.gc)global.gc();send({type:'ack',id:message.id,memory:probe.checkpoint('post-idle-diagnostic-gc')});}
      else if(message.kind==='resources'){send({type:'ack',id:message.id,resources:finishStats(),memory:process.memoryUsage()});}
      else if(message.kind==='fault'&&regression){assert.equal(message.fault,'query-timeout');forceTimeout=Boolean(message.enabled);send({type:'ack',id:message.id});}
      else if(message.kind==='query'&&candidate){
       const q=experimentTools.targetQuery(regression?'metadata':candidateID,message.month,args.now()),ctx={points:[],commands:[],capture:false,transactionMS:[],cursorMaxMS:0,getMore:0,batchCount:0,batchRows:0,maxBatchRows:0,maxBatchBytes:0,queryTimeouts:0,projectedInputBytes:0};
       const {reportSnapshot}=await import('../src/modules/reports/report-export-budget.js');const at=performance.now();
       const rows=await als.run(ctx,()=>reportSnapshot(scoped,null,session=>scoped.db(dbName).collection(q.collection).aggregate(q.pipeline,{session,maxTimeMS:5000,allowDiskUse:false,batchSize:100}).toArray()));const ms=performance.now()-at;
       const hash=createHash('sha256').update(JSON.stringify(experimentTools.canonicalQueryRows(rows))).digest('hex');
       let explanation;
       if(message.explain){const pipeline=candidate.rewrite&&process.env.ZHR_METADATA_CORRECTED_COMPARE==='COMPARE_CORRECTED_METADATA'?experimentTools.correctedMetadataComparison(q.pipeline,profile):profile==='C'&&candidate.rewrite?experimentTools.rewriteMetadata(q.pipeline):q.pipeline;const raw=await db.collection(q.collection).aggregate(pipeline,{maxTimeMS:5000,allowDiskUse:false}).explain('executionStats');explanation=experimentTools.explainEvidence(raw);await fs.writeFile(path.join(directory,process.env.ZHR_MEMORY_JOB+'-target-explain.json'),BSON.EJSON.stringify(raw,null,2),{mode:0o600});}
       send({type:'ack',id:message.id,ms,rows:rows.length,hash,metrics:ctx,...(explanation?{explain:explanation}:{})});
      }
      else if(message.kind==='explain'){
       probe.begin('explain-separate');const explain=[];let snapshot;
       if(regression){const reads=firstCommands??[];assert.ok(reads.length>=4);assert.deepEqual(firstAddresses,config.deployment.hosts);const identity=c=>BSON.EJSON.stringify({lsid:c.lsid,txn:c.txnNumber});assert.equal(new Set(reads.map(identity)).size,1);assert.equal(reads[0].readConcern?.level,'snapshot');assert.ok(reads.every(c=>c.autocommit===false));snapshot={readConcern:reads[0].readConcern.level,sameTransaction:true,primaryAddresses:firstAddresses,reads:reads.map(c=>({collection:c.find??c.aggregate,maxTimeMS:c.maxTimeMS,startTransaction:!!c.startTransaction}))};}
       for(const [i,read]of(firstCommands??[]).entries()){const command={...read};for(const key of ['lsid','txnNumber','autocommit','startTransaction','readConcern','$db','$clusterTime'])delete command[key];command.maxTimeMS=5000;const raw=await db.command({explain:command,verbosity:'executionStats'},{maxTimeMS:6000});explain.push(regression?experimentTools.explainEvidence(raw):explainSummary(raw));await fs.writeFile(path.join(directory,process.env.ZHR_MEMORY_JOB+'-explain-'+i+'.json'),BSON.EJSON.stringify(raw,null,2),{mode:0o600});}
       firstCommands=null;send({type:'ack',id:message.id,explain,...(snapshot?{snapshot}:{})});
      }else if(message.kind==='finish'){resolve();}
      else throw new Error('Unknown IPC command');
     }catch(error){reject(error);}});
     process.once('disconnect',()=>reject(new Error('Parent disconnected')));
     const tick=setInterval(()=>{if(stopping){clearInterval(tick);reject(probe.failure??new Error('Safety stop'));}},20);tick.unref();
    });
   }
  }
 }catch(error){fail(error);process.exitCode=1;}
 finally{
  clearInterval(watchdog);try{probe.begin('cleanup');}catch{probe.end();}await client?.close();if(app)await app.close();probe.close();const resources=finishStats();if(Object.values(resources).some(v=>v!==0))process.exitCode=1;
  send({type:'done',status:process.exitCode?'stopped':'passed',memory:probe.report(),resources,peakResources});try{await ipc.flush();}catch{process.exitCode=1;}if(process.connected)process.disconnect();
 }
}
function oidForUser(n){return n.toString(16).padStart(24,'0');}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await runWorker();
