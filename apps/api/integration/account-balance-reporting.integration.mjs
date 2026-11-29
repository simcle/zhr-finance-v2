// Explicit synthetic MongoDB integration. Never discovered by default source tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MongoClient, Double, Decimal128, ObjectId } from 'mongodb';
import { verifyDeployment } from '../integration-support/allocation-admin-isolation.mjs';
import { AccountBalanceReadRepository, AccountBalanceDataError, AccountBalanceQueryError } from '../src/modules/reports/account-balance-read-repository.js';
import { createApp } from '../src/app.js';
const root = path.resolve(import.meta.dirname, '../../../infra/m033b/.local');
const name = process.env.ZHR_REPORTING_TEST_DATABASE;
const approved = process.env.NODE_ENV === 'test' && process.env.ZHR_REPORTING_WRITE_APPROVAL === name && /^zhr_p6c1_account_balance_test_[a-f0-9]{32}$/.test(name ?? '');
if (!approved) throw new Error('Explicit isolated Reporting database approval required');
test('Real MongoDB synthetic Account Balance integration', async t => {
 let client;
 try {
  const config = JSON.parse(await fs.readFile(path.join(root, 'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json'), 'utf8'));
  for (const filename of ['test-password', 'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json']) {
   const stat = await fs.lstat(path.join(root, filename));
   assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o600);
  }
  assert.deepEqual(config.deployment.hosts, ['127.0.0.1:27019']); assert.equal(config.username, 'zhr_m033b_test_runner');
  const password = (await fs.readFile(path.join(root, 'test-password'), 'utf8')).trim();
  client = new MongoClient(`mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`, { directConnection: true, serverSelectionTimeoutMS: 3000, monitorCommands: true });
  await client.connect(); await verifyDeployment(client, config);
  const auth = await client.db('admin').command({ connectionStatus: 1 });
  assert.ok(auth.authInfo.authenticatedUsers.some(user => user.user === config.username && user.db === 'admin'));
  const inventory = await client.db('admin').admin().listDatabases({ nameOnly: true });
  assert.ok(!inventory.databases.some(db => db.name === name));
  const db = client.db(name);
  await fs.mkdir(path.join(root, name), { mode: 0o700 });
  const accounts = await db.createCollection('physical_accounts');
  const balances = await db.createCollection('physical_account_balances');
  const commands = [];
  client.on('commandStarted', event => { if(event.databaseName === name) commands.push({name:event.commandName, command:event.command}); });
  const scopedClient = { startSession: () => client.startSession(), db: n => { assert.equal(n,name);return db; } };
  const repo = new AccountBalanceReadRepository({client:scopedClient,databaseName:name});
  const a = ['BANK','CASH','MARKETPLACE','BANK'].map((type,i)=>({_id:new ObjectId((i+1).toString(16).padStart(24,'0')),code:i<2?'SAME':`TYPE-${i}`,name:`Synthetic ${i}`,type,status:i%2?'INACTIVE':'ACTIVE',secret:'PRIVATE'}));
  const g = a.slice(0,3).map((r,i)=>({accountId:r._id,balance:(i+1)*1000,version:i}));
  const reset = async (aa=a,gg=g) => { await accounts.deleteMany({});await balances.deleteMany({});if(aa.length)await accounts.insertMany(aa);if(gg.length)await balances.insertMany(gg); };
  await reset();
  const check = async (label,run) => { await t.test(label,run); };
  await check('Complete all-status listing and counts',async()=>{const r=await repo.read();assert.equal(r.accountCount,4);assert.equal(r.totalBalance,6000);assert.equal(r.activeAccountCount,2);assert.equal(r.inactiveAccountCount,2);});
  for(const status of ['ACTIVE','INACTIVE'])await check(`${status} balances`,async()=>{const r=await repo.read({status});assert.equal(r.accountCount,2);assert.equal(r.totalBalance,status==='ACTIVE'?4000:2000);});
  for(const type of ['BANK','CASH','MARKETPLACE'])await check(`${type} filtering`,async()=>{const r=await repo.read({type});assert.ok(r.rows.every(r=>r.type===type));assert.equal(r.accountCount,type==='BANK'?2:1);});
  await check('Combined filters',async()=>{assert.equal((await repo.read({type:'BANK',status:'INACTIVE'})).totalBalance,0);});
  await check('Specific ID and missing guard zero',async()=>{const r=await repo.read({accountId:a[3]._id.toHexString()});assert.equal(r.accountCount,1);assert.equal(r.rows[0].balance,0);});
  await check('Equal code tie-break and full totals across cursor pages',async()=>{let cursor;const ids=[];do{const r=await repo.read({limit:'1',...(cursor?{cursor}:{})});assert.equal(r.accountCount,4);assert.equal(r.totalBalance,6000);assert.equal(r.activeAccountCount,2);assert.equal(r.inactiveAccountCount,2);assert.equal(r.rows.length,1);ids.push(r.rows[0].accountId);cursor=r.pagination.nextCursor;assert.equal(r.pagination.hasMore,cursor!==null);}while(cursor);assert.deepEqual(ids,a.map(r=>r._id.toHexString()));assert.equal(new Set(ids).size,4);});
  await check('Exact page boundary',async()=>{const r=await repo.read({limit:'4'});assert.equal(r.pagination.hasMore,false);assert.equal(r.pagination.nextCursor,null);});
  await check('Invalid cursor and unbounded limit rejected',async()=>{for(const q of [{cursor:'bad'},{limit:'101'},{cursor:Buffer.from('{}').toString('base64url')}])await assert.rejects(repo.read(q),AccountBalanceQueryError);});
  await check('Duplicate guard fails outside filter',async()=>{await balances.insertOne({...g[2],_id:new ObjectId()});await assert.rejects(repo.read({type:'BANK'}),AccountBalanceDataError);await reset();});
  await check('Orphan guard fails',async()=>{await balances.insertOne({accountId:new ObjectId(),balance:1,version:0});await assert.rejects(repo.read(),AccountBalanceDataError);await reset();});
  for(const [label,value] of [['negative',-1],['fractional',1.5],['unsafe',new Double(Number.MAX_SAFE_INTEGER+1)],['Decimal128',Decimal128.fromString('1000')],['string','1000']])await check(`Invalid ${label} stored balance`,async()=>{await balances.updateOne({accountId:a[0]._id},{$set:{balance:value}});await assert.rejects(repo.read(),AccountBalanceDataError);await reset();});
  await check('Invalid version fails',async()=>{await balances.updateOne({accountId:a[0]._id},{$set:{version:-1}});await assert.rejects(repo.read(),AccountBalanceDataError);await reset();});
  await check('Maximum safe integer exact arithmetic',async()=>{await reset(a,[{accountId:a[0]._id,balance:new Double(Number.MAX_SAFE_INTEGER),version:0}]);assert.equal((await repo.read()).totalBalance,Number.MAX_SAFE_INTEGER);await reset();});
  await check('Sum overflow fails closed',async()=>{await reset(a,[{accountId:a[0]._id,balance:new Double(Number.MAX_SAFE_INTEGER),version:0},{accountId:a[1]._id,balance:1,version:0}]);await assert.rejects(repo.read(),AccountBalanceDataError);await reset();});
  await check('Empty collection',async()=>{await reset([],[]);const r=await repo.read();assert.equal(r.accountCount,0);assert.equal(r.totalBalance,0);assert.deepEqual(r.rows,[]);await reset();});
  await check('Snapshot remains consistent during intervening synthetic commit',async()=>{
   const snapshotRepo=new AccountBalanceReadRepository({client:scopedClient,databaseName:name});
   const original=snapshotRepo.accounts;
   snapshotRepo.accounts={find:(...args)=>({toArray:async()=>{const rows=await original.find(...args).toArray();const writer=client.startSession();try{await writer.withTransaction(async()=>{await accounts.updateOne({_id:a[0]._id},{$set:{status:'INACTIVE',name:'Changed'}},{session:writer});await balances.updateOne({accountId:a[0]._id},{$set:{balance:9000}},{session:writer});});}finally{await writer.endSession();}return rows;}})};
   const r=await snapshotRepo.read();assert.equal(r.totalBalance,6000);assert.equal(r.activeAccountCount,2);assert.equal(r.rows[0].name,'Synthetic 0');assert.equal(r.rows[0].balance,1000);
   const later=await repo.read();assert.equal(later.totalBalance,14000);assert.equal(later.activeAccountCount,1);assert.equal(later.rows[0].name,'Changed');await reset();
  });
  await check('Read-only commands, unchanged documents/catalog/indexes and snapshot read concern',async()=>{
   const inventory=async()=>({accounts:await accounts.find().sort({_id:1}).toArray(),balances:await balances.find().sort({_id:1}).toArray(),catalog:(await db.listCollections().toArray()).map(r=>({name:r.name,uuid:r.info.uuid})),indexes:[await accounts.listIndexes().toArray(),await balances.listIndexes().toArray()]});
   const before=await inventory();commands.length=0;await repo.read({limit:'1'});const readCommands=[...commands];assert.ok(readCommands.some(e=>e.command.readConcern?.level==='snapshot'&&e.command.startTransaction===true));assert.ok(readCommands.every(e=>['find','getMore','commitTransaction','abortTransaction'].includes(e.name)));assert.deepEqual(await inventory(),before);
  });
  await check('Real HTTP RBAC, public DTO and no-store',async()=>{
   const id=new ObjectId(),state={role:'ADMIN'};const app=createApp({accountBalanceReport:repo,auth:{users:{findById:async()=>({_id:id,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'synthetic-account-balance-integration',cookieName:'report_fixture',allowedOrigin:'http://127.0.0.1:5173'}}});
   try{await app.ready();const token=app.jwt.sign({sub:id.toHexString(),jti:'a'.repeat(64)});for(const role of ['ADMIN','FINANCE','VIEWER','anonymous']){state.role=role;const r=await app.inject({method:'GET',url:'/api/v1/reports/account-balances',headers:role==='anonymous'?{}:{cookie:`report_fixture=${token}`}});assert.equal(r.statusCode,role==='anonymous'?401:role==='VIEWER'?403:200);assert.equal(r.headers['cache-control'],'no-store');assert.ok(!r.body.includes('PRIVATE'));if(r.statusCode===200)assert.deepEqual(Object.keys(r.json().rows[0]).sort(),['accountId','balance','code','name','status','type']);}}finally{await app.close();}
  });
  await check('Explain both full collection reads without index provisioning',async()=>{
   const plans=[];for(const c of [accounts,balances]){const p=await c.find({},{projection:c===accounts?{_id:1,code:1,name:1,type:1,status:1}:{accountId:1,balance:1,version:1},maxTimeMS:5000}).explain('executionStats');assert.ok(JSON.stringify(p.queryPlanner.winningPlan).includes('COLLSCAN'));assert.equal(p.executionStats.totalKeysExamined,0);assert.deepEqual((await c.listIndexes().toArray()).map(r=>r.name),['_id_']);plans.push({collection:c.collectionName,documentsExamined:p.executionStats.totalDocsExamined,keysExamined:p.executionStats.totalKeysExamined,winningPlan:p.queryPlanner.winningPlan});}
   await fs.writeFile(path.join(root,name,'explain.json'),JSON.stringify(plans,null,2),{mode:0o600});console.log('EXPLAIN',JSON.stringify(plans));
  });
  console.log('ISOLATED_DATABASE',name);
 } finally { await client?.close(); }
});
