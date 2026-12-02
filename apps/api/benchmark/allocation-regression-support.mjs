// Explicit ownership/backup boundaries for reusing existing test indexes WITHOUT
// provisioning indexes or destroying historical benchmark evidence.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {BSON} from 'mongodb';
import {configuration,fingerprint} from './safety.mjs';
import {regressionFixture} from './allocation-regression-fixtures.mjs';

export const BASELINE='084610bacaceef67cf09929ea44275527d687cfd';
export const READER='apps/api/src/modules/reports/allocation-movement-read-repository.js';
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function privateJson(file){const s=await fs.lstat(file);assert.ok(s.isFile()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o777)===0o600);return JSON.parse(await fs.readFile(file,'utf8'));}
export async function regressionSettings(){
 assert.equal(process.env.ZHR_REGRESSION_OPT_IN,'RUN_OWNED_ALLOCATION_REGRESSION');
 const load=process.env.ZHR_LOAD_OPT_IN;assert.ok(load===undefined||load==='RUN_ISOLATED_REPORTING_LOAD');const baseline=load?(await import('./reporting-load-policy.mjs')).LOAD_BASELINE:BASELINE;
 const settings=configuration(),reference='docs/performance/allocation-metadata-optimization-results.json';
 assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),baseline);
 assert.equal(hash(await fs.readFile(READER)),hash(execFileSync('git',['show',baseline+':'+READER])),'Production reader must remain committed and unchanged');
 assert.equal(hash(await fs.readFile(reference)),hash(execFileSync('git',['show',baseline+':'+reference])));
 const data=JSON.parse(await fs.readFile(reference,'utf8')),banks=[];
 for(const workload of ['core','scale']){
  const source=data.finalComparisons.find(c=>c.workload===workload);assert.match(source.evidenceFile,/^infra\/m033b\/\.local\/zhr_p6d2b1_bench_[a-f0-9]{32}\/candidate-results\.json$/);
  const original=await privateJson(source.evidenceFile);assert.equal(hash(await fs.readFile(source.evidenceFile)),source.evidenceSHA256);assert.equal(original.status,'passed');assert.ok(original.readOnlyVerified);
  const reservation=path.dirname(source.evidenceFile),s=await fs.lstat(reservation);assert.ok(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700);
  const manifest=await privateJson(path.join(reservation,'memory-scope.json'));assert.equal(manifest.base,original.isolation.base);assert.equal(manifest.profiles.C.fingerprint,original.fixture.profiles.C.fingerprint);
  const database=manifest.base+'_b';assert.match(database,/^zhr_p6d2b1_bench_[a-f0-9]{32}_b$/);
  banks.push({workload,database,reservation,names:manifest.names,originalFingerprint:manifest.profiles.C.fingerprint,indexes:manifest.profiles.C.indexes,sourceEvidence:source.evidenceFile,sourceSHA256:source.evidenceSHA256});
 }
 assert.equal(process.env.ZHR_REGRESSION_BANK_APPROVAL,banks.map(b=>b.database).join(','),'Explicit exact owned-bank write approval required');
 return{...settings,banks,directory:path.resolve('infra/m033b/.local',settings.base)};
}
export async function indexIdentity(db,names){const out={};for(const name of names)out[name]=await db.collection(name).listIndexes().toArray();return out;}
async function checkCatalog(db,bank){assert.deepEqual((await db.listCollections().toArray()).map(c=>c.name).sort(),[...bank.names].sort());assert.deepEqual(await indexIdentity(db,bank.names),bank.indexes,'Indexes must not change');}
export async function prepareBanks(client,settings){
 await fs.mkdir(settings.directory,{mode:0o700});
 const acquired=[];
 try{
  for(const bank of settings.banks){const db=client.db(bank.database);await checkCatalog(db,bank);assert.equal(await fingerprint(db,bank.names),bank.originalFingerprint,'Never adopt an unverified or modified test database');}
  for(const bank of settings.banks){const lock=path.join(bank.reservation,'.b33-regression-lock');await fs.writeFile(lock,settings.base,{flag:'wx',mode:0o600});acquired.push(lock);}
  const backups=[];
  for(const bank of settings.banks){
   const directory=path.join(settings.directory,bank.workload);await fs.mkdir(directory,{mode:0o700});const documents={};
   for(const name of bank.names){
    // Preserve BSON numeric/date/ID types, not a JSON reconstruction.
    const rows=await client.db(bank.database).collection(name).find({},{promoteValues:false}).sort({_id:1}).maxTimeMS(5000).toArray();
    const bytes=BSON.serialize({rows});assert.ok(bytes.length<=16*1024*1024);const file=path.join(directory,name+'.bson');await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});documents[name]={file,sha256:hash(bytes),rows:rows.length};
   }
   backups.push({...bank,documents});
  }
  await fs.writeFile(path.join(settings.directory,'backup-scope.json'),JSON.stringify({kind:'owned-allocation-regression-backup-v1',base:settings.base,banks:backups}),{flag:'wx',mode:0o600});
  return backups.map(b=>({database:b.database,fingerprint:b.originalFingerprint,collections:b.names.length,backupVerified:true}));
 }catch(error){for(const lock of acquired)await fs.unlink(lock).catch(()=>{});throw error;}
}
async function ownedBackup(settings,database){
 const scope=await privateJson(path.join(settings.directory,'backup-scope.json'));assert.equal(scope.base,settings.base);const bank=scope.banks.find(b=>b.database===database);
 assert.ok(bank&&settings.banks.some(b=>b.database===database&&b.originalFingerprint===bank.originalFingerprint));
 assert.equal(await fs.readFile(path.join(bank.reservation,'.b33-regression-lock'),'utf8'),settings.base);
 return bank;
}
export async function seedProfile(client,settings,name,checkpoint=()=>{},factory=regressionFixture){
 const {f,manifest}=factory(name);checkpoint();const bankSpec=settings.banks[f.spec.nodes>=3000?1:0],bank=await ownedBackup(settings,bankSpec.database),db=client.db(bank.database);
 await checkCatalog(db,bank);assert.equal(await fingerprint(db,bank.names),bank.originalFingerprint,'Restore is required before the next profile');
 for(const [name,rows]of Object.entries(f.data)){checkpoint();assert.ok(bank.names.includes(name));await db.collection(name).deleteMany({});for(let i=0;i<rows.length;i+=500)await db.collection(name).insertMany(rows.slice(i,i+500));}
 const fingerprintValue=await fingerprint(db,bank.names);await checkCatalog(db,bank);
 const scope={...manifest,base:settings.base,database:bank.database,collections:bank.names,fingerprint:fingerprintValue,profile:name,records:f.records,bytes:f.bytes};
 await fs.writeFile(path.join(settings.directory,'profile-'+name+'.json'),JSON.stringify(scope),{flag:'wx',mode:0o600});
 return{profile:name,records:f.records,bytes:f.bytes,database:bank.database,dimensions:scope.dimensions,fingerprint:fingerprintValue,scopeFile:path.join(settings.directory,'profile-'+name+'.json')};
}
export async function restoreBank(client,settings,database){
 const bank=await ownedBackup(settings,database),db=client.db(database);await checkCatalog(db,bank);
 const before=await fingerprint(db,bank.names);
 if(before!==bank.originalFingerprint){
  // Validate every private backup before the first delete. Never drop a collection/index.
  for(const entry of Object.values(bank.documents))assert.equal(hash(await fs.readFile(entry.file)),entry.sha256);
  for(const name of bank.names){if(name==='_candidate_write_probe')continue;const bytes=await fs.readFile(bank.documents[name].file),{rows}=BSON.deserialize(bytes,{promoteValues:false});await db.collection(name).deleteMany({});for(let i=0;i<rows.length;i+=500)await db.collection(name).insertMany(rows.slice(i,i+500));}
 }
 const after=await fingerprint(db,bank.names);assert.equal(after,bank.originalFingerprint,'Historical evidence restoration failed');return{database,restored:before!==after,fingerprint:after,originalFingerprintRestored:true};
}
export async function releaseBanks(settings){for(const bank of settings.banks){const lock=path.join(bank.reservation,'.b33-regression-lock');if(await fs.readFile(lock,'utf8').catch(()=>null)===settings.base)await fs.unlink(lock);}}

// This entry point is deliberately separate from read-only API workers. Every
// write is a fixture operation under the independently verified ownership gate.
if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(import.meta.filename)){
 const {MongoClient}=await import('mongodb'),{preflight}=await import('./safety.mjs'),{MemoryProbe}=await import('./memory-support.mjs');
 const probe=new MemoryProbe();let client;
 try{const settings=await regressionSettings();client=new MongoClient(settings.uri,{directConnection:true,serverSelectionTimeoutMS:3000,socketTimeoutMS:6000,retryWrites:false});await preflight(client,settings);const mode=process.argv[2];let result;
  if(mode==='prepare'){probe.begin('private-bson-backup');result=await prepareBanks(client,settings);}
  else if(mode==='seed'){probe.begin('fixture-generation-validation-insertion');result=await seedProfile(client,settings,process.argv[3],()=>probe.sample());}
  else if(mode==='restore'){probe.begin('restore-original-fixtures');result=[];for(const bank of settings.banks)result.push(await restoreBank(client,settings,bank.database));}
  else if(mode==='release'){for(const bank of settings.banks)assert.equal(await fingerprint(client.db(bank.database),bank.names),bank.originalFingerprint);await releaseBanks(settings);result={originalFingerprintsVerified:true,locksReleased:true};}
  else throw Error('Explicit prepare/seed/restore/release operation required');
  probe.close();console.log(JSON.stringify({status:'passed',mode,result,memory:probe.report()}));
 }catch(error){process.exitCode=1;console.error(JSON.stringify({status:'stopped',code:error.code??error.name,location:error.stack?.split('\n').filter(l=>/^\s+at /.test(l)).slice(0,4)}));}
 finally{probe.close();await client?.close();}
}
