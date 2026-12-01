import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {BSON} from 'mongodb';
import {validateConfiguration,verifyDeployment} from '../integration-support/allocation-admin-isolation.mjs';
export const DEFAULT_LIMITS=Object.freeze({durationMS:240000,records:30000,rssBytes:512*1024*1024,clients:4,storageBytes:64*1024*1024,errorRate:0.01,transactionMS:4000,minAvailablePercent:10,maxLoadPerCPU:2});
export function configuration(env=process.env){
 assert.equal(env.NODE_ENV,'test','NODE_ENV=test required');
 assert.match(env.ZHR_BENCH_DATABASE??'',/^zhr_p6d2b1_bench_[a-f0-9]{32}$/);
 assert.equal(env.ZHR_BENCH_WRITE_APPROVAL,env.ZHR_BENCH_DATABASE,'Explicit new database write approval required');
 assert.ok(path.isAbsolute(env.ZHR_BENCH_CONFIG??''),'Pinned configuration path required');
 assert.ok(env.ZHR_BENCH_URI,'Explicit test-only URI required; no .env fallback');
 for(const key of ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'])assert.ok(!env[key],`Forbidden application override: ${key}`);
 const limits={...DEFAULT_LIMITS,...JSON.parse(env.ZHR_BENCH_LIMITS??'{}')};
 assert.deepEqual(Object.keys(limits).sort(),Object.keys(DEFAULT_LIMITS).sort());
 for(const [key,value] of Object.entries(limits))assert.ok(Number.isFinite(value)&&value>0,`Invalid safety limit ${key}`);
 assert.ok(limits.clients<=8&&limits.errorRate<=0.1&&limits.minAvailablePercent>=5);
 const samples=Number(env.ZHR_BENCH_SAMPLES??50),rounds=Number(env.ZHR_BENCH_ROUNDS??2);
 assert.ok(Number.isInteger(samples)&&samples>=5&&samples<=500&&Number.isInteger(rounds)&&rounds>=1&&rounds<=4);
 return {base:env.ZHR_BENCH_DATABASE,configPath:env.ZHR_BENCH_CONFIG,uri:env.ZHR_BENCH_URI,profile:env.ZHR_BENCH_PROFILE??'small',limits,samples,rounds};
}
export async function preflight(client,settings){
 const s=await fs.lstat(settings.configPath);assert.ok(s.isFile()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o777)===0o600);
 const config=JSON.parse(await fs.readFile(settings.configPath,'utf8'));
 assert.ok(['zhr-m033b-existing-v1','zhr-m033b-isolated-v1'].includes(config.kind));assert.equal(config.environment,'test');
 // Reuse only the pinned deployment identity and test credential allowlist. Legacy
 // database grants/reservations are not adopted: both benchmark namespaces must be new.
 validateConfiguration({kind:'zhr-m033b-isolated-v1',environment:config.environment,username:config.username,deployment:config.deployment},{NODE_ENV:'test',ZHR_M033B_EXECUTION_APPROVAL:'RUN_OWNED_M033B_INTEGRATION',ZHR_M033B_TEST_CONFIG:settings.configPath,ZHR_M033B_TEST_URI:settings.uri});
 // All validation, including host/port/credentials allowlist, precedes connect.
 await client.connect();await verifyDeployment(client,config);
 const {authInfo}=await client.db('admin').command({connectionStatus:1});
 assert.ok(authInfo.authenticatedUsers.some(u=>u.user===config.username&&u.db==='admin'));
 const inventory=await client.db('admin').admin().listDatabases({nameOnly:true});
 const legacy=['zhr_m034_test_policy_http_20261115_01','zhr_m035_test_hierarchy_http_20261115_01'];
 assert.ok(inventory.databases.every(d=>['admin','local','config',...legacy].includes(d.name)||/^zhr_(?:m033b_|p6|reporting_)/.test(d.name)),'Unexpected database on test deployment');
 for(const p of ['a','b'])assert.ok(!inventory.databases.some(d=>d.name===settings.base+'_'+p),'Never adopt/reuse a database');
 return config;
}
export function hostResources(){
 let availablePercent,method;
 if(process.platform==='darwin'){
  const output=execFileSync('/usr/bin/memory_pressure',['-Q'],{encoding:'utf8',timeout:2000});
  const match=output.match(/System-wide memory free percentage:\s*(\d+)%/);assert.ok(match,'Cannot verify host memory availability');
  availablePercent=+match[1];method='macOS memory_pressure -Q';
 }else{
  availablePercent=os.freemem()/os.totalmem()*100;method='os.freemem/totalmem (conservative)';
 }
 return {platform:process.platform,arch:process.arch,node:process.version,cpuModel:os.cpus()[0]?.model,availableCPU:os.availableParallelism(),totalMemory:os.totalmem(),freeMemory:os.freemem(),availablePercent,availabilityMethod:method,loadAverage:os.loadavg()};
}
export function guard({start,limits,resources,records=0,storage=0,transactionMS=0,errors=0,requests=0}){
 assert.ok(performance.now()-start<limits.durationMS,'Benchmark duration ceiling');
 const rss=process.memoryUsage().rss;
 if(rss>=limits.rssBytes){const error=new Error('RSS ceiling');Object.assign(error,{code:'BENCHMARK_RSS_LIMIT',observedRSS:rss,limitRSS:limits.rssBytes});throw error;}
 assert.ok(resources.availablePercent>=limits.minAvailablePercent,'Unsafe available host memory');
 if(resources.loadAverage)assert.ok(resources.loadAverage[0]<=resources.availableCPU*limits.maxLoadPerCPU,'Host CPU load ceiling');
 assert.ok(records<=limits.records&&storage<=limits.storageBytes,'Fixture size ceiling');
 assert.ok(transactionMS<=limits.transactionMS,'Transaction lifetime ceiling');
 assert.ok(!requests||errors/requests<=limits.errorRate,'Error-rate ceiling; no workload escalation');
}
export async function fingerprint(db,names){
 const catalog=await db.listCollections().toArray();assert.deepEqual(catalog.map(c=>c.name).sort(),[...names].sort());
 const hash=createHash('sha256');
 for(const name of [...names].sort()){
  hash.update(BSON.EJSON.stringify(catalog.find(c=>c.name===name),null,0,{relaxed:false}));
  hash.update(BSON.EJSON.stringify(await db.collection(name).listIndexes().toArray(),null,0,{relaxed:false}));
  for await(const doc of db.collection(name).find({}).sort({_id:1}).maxTimeMS(5000))hash.update(BSON.EJSON.stringify(doc,null,0,{relaxed:false}));
 }
 return hash.digest('hex');
}
