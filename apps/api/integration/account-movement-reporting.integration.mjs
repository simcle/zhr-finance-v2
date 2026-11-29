// Explicit synthetic MongoDB integration. Never discovered by default source tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MongoClient, Double, Decimal128, ObjectId } from 'mongodb';
import { verifyDeployment } from '../integration-support/allocation-admin-isolation.mjs';
import { AccountMovementReadRepository, AccountMovementDataError, AccountMovementQueryError, accountMovementPipeline, accountMovementIntegrityPipeline, parseAccountMovementQuery } from '../src/modules/reports/account-movement-read-repository.js';
import { createApp } from '../src/app.js';
const root = path.resolve(import.meta.dirname, '../../../infra/m033b/.local');
const name = process.env.ZHR_REPORTING_TEST_DATABASE;
const approved = process.env.NODE_ENV === 'test' && process.env.ZHR_REPORTING_WRITE_APPROVAL === name && /^zhr_p6c3a_movement_test_[a-f0-9]{32}$/.test(name ?? '');
if (!approved) throw new Error('Explicit isolated Reporting database approval required');
test('Real MongoDB synthetic Account Movement integration', async t => {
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
  const accounts=await db.createCollection('physical_accounts'),transactions=await db.createCollection('financial_transactions'),ledgers=await db.createCollection('physical_account_ledgers');
  const aid=new ObjectId('000000000000000000000001'),bid=new ObjectId('000000000000000000000002');
  const a={_id:aid,code:'BANK-A',name:'Synthetic A',type:'BANK',status:'INACTIVE'},b={_id:bid,code:'BANK-B',name:'Synthetic B',type:'BANK',status:'ACTIVE'};
  const q={accountId:aid.toHexString(),month:'2026-11'},cutoff=new Date('2027-03-01T00:00:00Z');
  const commands=[];client.on('commandStarted',e=>{if(e.databaseName===name)commands.push({name:e.commandName,command:e.command});});
  const scopedClient={startSession:()=>client.startSession(),db:n=>{assert.equal(n,name);return db;}};
  const repo=new AccountMovementReadRepository({client:scopedClient,databaseName:name,now:()=>cutoff});
  function fixture(type,amount,index,date='2026-11-02T00:00:00Z',incoming=false,status='POSTED'){
   const _id=new ObjectId(index.toString(16).padStart(24,'0')),source=incoming?bid:aid,destination=incoming?aid:bid;
   const tx={_id,transactionNo:`SYNTHETIC-${index}`,type,status,postedAt:new Date(date),transactionAt:new Date('2000-01-01'),amount,secret:'PRIVATE',...(type==='BOOK_TRANSFER'?{sourceAccountId:source,destinationAccountId:destination}:type==='ALLOCATION_REALLOCATION'?{}:{accountId:aid})};
   const entries=type==='ALLOCATION_REALLOCATION'?[]:type==='BOOK_TRANSFER'?[[source,'OUT',1],[destination,'IN',2]]:[[aid,type==='CASH_IN'?'IN':'OUT',1]];
   return {tx,rows:entries.map(([accountId,direction,entryNo])=>({_id:new ObjectId(),transactionId:_id,accountId,direction,entryNo,amount,sequence:index,balanceBefore:direction==='OUT'?amount:0,balanceAfter:direction==='IN'?amount:0,createdAt:new Date('2001-01-01'),secret:'PRIVATE'}))};
  }
  const base=[fixture('CASH_IN',1000,1),fixture('CASH_OUT',300,2),fixture('BOOK_TRANSFER',200,3,undefined,true),fixture('BOOK_TRANSFER',100,4),fixture('ALLOCATION_REALLOCATION',50,5),fixture('CASH_IN',999,6,undefined,false,'VOIDED')];
  async function reset(fixtures=base){await accounts.deleteMany({});await transactions.deleteMany({});await ledgers.deleteMany({});await accounts.insertMany([a,b]);if(fixtures.length)await transactions.insertMany(fixtures.map(f=>f.tx));const rows=fixtures.flatMap(f=>f.rows);if(rows.length)await ledgers.insertMany(rows);}
  await reset();
  let failed=false;async function check(label,run){await t.test(label,async()=>{try{await run();}catch(error){failed=true;throw error;}});if(failed)throw new Error('Integration stopped; synthetic fixtures retained');}
  const report=await repo.read(q);
  for(const [key,amount] of [['externalCashIn',1000],['externalCashOut',300],['transferIn',200],['transferOut',100]])await check(`Classification ${key}`,async()=>assert.deepEqual(report.totals[key],{amount,count:1}));
  await check('External and physical net separate internal transfers',async()=>{assert.equal(report.totals.netExternalMovement,700);assert.equal(report.totals.netAccountMovement,800);});
  await check('POSTED-only and Reallocation exclusion with parent postedAt basis',async()=>{assert.equal(report.totals.transactionCount,4);assert.equal(report.rows.length,4);assert.ok(report.rows.every(r=>r.postedAt==='2026-11-02T00:00:00.000Z'));});
  await check('Transfer conservation across account reports',async()=>{const other=await repo.read({...q,accountId:bid.toHexString()});assert.equal(report.totals.transferIn.amount,other.totals.transferOut.amount);assert.equal(report.totals.transferOut.amount,other.totals.transferIn.amount);assert.equal(other.totals.netExternalMovement,0);});
  await check('INACTIVE metadata is reported',async()=>assert.equal(report.account.status,'INACTIVE'));
  await check('Empty period',async()=>{const r=await repo.read({...q,month:'2025-01'});assert.equal(r.totals.transactionCount,0);assert.equal(r.totals.netAccountMovement,0);assert.deepEqual(r.rows,[]);});
  await check('Equal timestamp ordering and first/middle/last cursor pages',async()=>{let cursor;const ids=[];do{const r=await repo.read({...q,limit:'1',...(cursor?{cursor}:{})});assert.equal(r.totals.netAccountMovement,800);assert.equal(r.totals.transactionCount,4);assert.equal(r.rows.length,1);ids.push(r.rows[0].transactionId);cursor=r.pagination.nextCursor;assert.equal(r.pagination.hasMore,cursor!==null);}while(cursor);assert.deepEqual(ids,[4,3,2,1].map(i=>i.toString(16).padStart(24,'0')));assert.equal(new Set(ids).size,4);assert.equal((await repo.read({...q,limit:'4'})).pagination.hasMore,false);});
  await check('Cursor account/month mismatch, invalid cursor, bounded page limit',async()=>{const r=await repo.read({...q,limit:'1'});for(const query of [{...q,cursor:'bad'},{...q,limit:'101'},{...q,month:'2026-12',cursor:r.pagination.nextCursor},{...q,accountId:bid.toHexString(),cursor:r.pagination.nextCursor}])await assert.rejects(repo.read(query),AccountMovementQueryError);});
  await check('WIB month inclusive/exclusive edges',async()=>{await reset([fixture('CASH_IN',1,1,'2026-10-31T16:59:59.999Z'),fixture('CASH_IN',2,2,'2026-10-31T17:00:00Z'),fixture('CASH_IN',4,3,'2026-11-30T16:59:59.999Z'),fixture('CASH_IN',8,4,'2026-11-30T17:00:00Z')]);assert.equal((await repo.read(q)).totals.externalCashIn.amount,6);await reset();});
  await check('December/January transition',async()=>{await reset([fixture('CASH_IN',3,1,'2026-12-31T16:59:59.999Z'),fixture('CASH_IN',7,2,'2026-12-31T17:00:00Z')]);assert.equal((await repo.read({...q,month:'2026-12'})).totals.externalCashIn.amount,3);assert.equal((await repo.read({...q,month:'2027-01'})).totals.externalCashIn.amount,7);await reset();});
  await check('Leap year February boundary',async()=>{await reset([fixture('CASH_IN',29,1,'2024-02-28T17:00:00Z'),fixture('CASH_IN',10,2,'2024-02-29T16:59:59.999Z'),fixture('CASH_IN',99,3,'2024-02-29T17:00:00Z')]);assert.equal((await repo.read({...q,month:'2024-02'})).totals.externalCashIn.amount,39);await reset();});
  await check('Missing parent transaction rejects orphan ledger',async()=>{await ledgers.insertOne({...base[0].rows[0],_id:new ObjectId(),transactionId:new ObjectId()});await assert.rejects(repo.read(q),AccountMovementDataError);await reset();});
  await check('Ledger parent account mismatch rejected',async()=>{await transactions.updateOne({_id:base[0].tx._id},{$set:{accountId:bid}});await assert.rejects(repo.read(q),AccountMovementDataError);await reset();});
  await check('Missing ledger for POSTED transaction rejected',async()=>{await ledgers.deleteOne({_id:base[0].rows[0]._id});await assert.rejects(repo.read(q),AccountMovementDataError);await reset();});
  await check('Duplicate selected-account ledger cannot become a second cursor row',async()=>{await ledgers.insertOne({...base[0].rows[0],_id:new ObjectId(),entryNo:9});await assert.rejects(repo.read(q),AccountMovementDataError);await reset();});
  await check('Incompatible direction rejected',async()=>{await ledgers.updateOne({_id:base[0].rows[0]._id},{$set:{direction:'OUT'}});await assert.rejects(repo.read(q),AccountMovementDataError);await reset();});
  await check('Physical ledger under Reallocation rejected',async()=>{await ledgers.insertOne({...base[0].rows[0],_id:new ObjectId(),transactionId:base[4].tx._id});await assert.rejects(repo.read(q),AccountMovementDataError);await reset();});
  await check('Broken transfer counterpart rejects selected account report',async()=>{await ledgers.deleteOne({_id:base[2].rows[0]._id});await assert.rejects(repo.read(q),AccountMovementDataError);await reset();});
  await check('Maximum safe monetary arithmetic remains exact',async()=>{await reset([fixture('CASH_IN',new Double(Number.MAX_SAFE_INTEGER),1)]);assert.equal((await repo.read(q)).totals.externalCashIn.amount,Number.MAX_SAFE_INTEGER);await reset();});
  for(const [label,amount] of [['unsafe',new Double(Number.MAX_SAFE_INTEGER+1)],['fractional',1.5],['negative',-1],['Decimal128',Decimal128.fromString('1000')]])await check(`Invalid ${label} stored amount fails closed`,async()=>{await reset([fixture('CASH_IN',amount,1)]);await assert.rejects(repo.read(q),AccountMovementDataError);await reset();});
  await check('Aggregate overflow fails closed',async()=>{await reset([fixture('CASH_IN',new Double(Number.MAX_SAFE_INTEGER),1),fixture('CASH_IN',1,2)]);await assert.rejects(repo.read(q),AccountMovementDataError);await reset();});
  await check('cutoffExclusive excludes equality and later postings',async()=>{await reset([fixture('CASH_IN',10,1,'2026-11-02T00:00:00Z'),fixture('CASH_IN',20,2,'2026-11-15T00:00:00Z'),fixture('CASH_IN',40,3,'2026-11-15T00:00:00.001Z')]);const limited=new AccountMovementReadRepository({client:scopedClient,databaseName:name,now:()=>new Date('2026-11-15T00:00:00Z')});assert.equal((await limited.read(q)).totals.externalCashIn.amount,10);await reset();});
  await check('Snapshot metadata, transactions and joined ledger survive intervening commit',async()=>{
   const snapshotRepo=new AccountMovementReadRepository({client:scopedClient,databaseName:name,now:()=>cutoff});const original=snapshotRepo.accounts;
   snapshotRepo.accounts={findOne:async(...args)=>{const value=await original.findOne(...args),session=client.startSession();try{await session.withTransaction(async()=>{await accounts.updateOne({_id:aid},{$set:{name:'Changed',status:'ACTIVE'}},{session});await transactions.updateOne({_id:base[0].tx._id},{$set:{amount:2000}},{session});await ledgers.updateOne({_id:base[0].rows[0]._id},{$set:{amount:2000,balanceAfter:2000}},{session});});}finally{await session.endSession();}return value;}};
   const r=await snapshotRepo.read(q);assert.equal(r.account.name,'Synthetic A');assert.equal(r.account.status,'INACTIVE');assert.equal(r.totals.externalCashIn.amount,1000);assert.equal(r.rows.find(r=>r.type==='CASH_IN').balanceAfter,1000);const later=await repo.read(q);assert.equal(later.account.name,'Changed');assert.equal(later.totals.externalCashIn.amount,2000);await reset();
  });
  await check('Late commit appears in a subsequent request with same cutoff',async()=>{const f=fixture('CASH_IN',33,20,'2026-11-03T00:00:00Z'),session=client.startSession();try{session.startTransaction();await transactions.insertOne(f.tx,{session});await ledgers.insertMany(f.rows,{session});assert.equal((await repo.read(q)).totals.externalCashIn.amount,1000);await session.commitTransaction();assert.equal((await repo.read(q)).totals.externalCashIn.amount,1033);}finally{if(session.inTransaction())await session.abortTransaction();await session.endSession();}await reset();});
  await check('Actual snapshot readConcern and report-only database immutability',async()=>{
   const inventory=async()=>({accounts:await accounts.find().sort({_id:1}).toArray(),transactions:await transactions.find().sort({_id:1}).toArray(),ledgers:await ledgers.find().sort({_id:1}).toArray(),catalog:await db.listCollections().toArray(),indexes:await Promise.all([accounts,transactions,ledgers].map(c=>c.listIndexes().toArray()))});
   const before=await inventory();commands.length=0;await repo.read(q);const emitted=[...commands];assert.ok(emitted.some(e=>e.command.startTransaction===true&&e.command.readConcern?.level==='snapshot'));assert.ok(emitted.every(e=>['find','aggregate','getMore','commitTransaction','abortTransaction','killCursors'].includes(e.name)));assert.deepEqual(await inventory(),before);
  });
  await check('HTTP integration RBAC and strict public DTO',async()=>{
   const actor=new ObjectId(),state={role:'ADMIN'},app=createApp({accountMovements:repo,auth:{users:{findById:async()=>({_id:actor,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'synthetic-movement-integration-only',cookieName:'movement_fixture',allowedOrigin:'http://127.0.0.1:5173'}}});
   try{await app.ready();const token=app.jwt.sign({sub:actor.toHexString(),jti:'a'.repeat(64)});for(const role of ['ADMIN','FINANCE','VIEWER','anonymous']){state.role=role;const r=await app.inject({method:'GET',url:`/api/v1/reports/account-movements?accountId=${q.accountId}&month=${q.month}`,headers:role==='anonymous'?{}:{cookie:`movement_fixture=${token}`}});assert.equal(r.statusCode,role==='anonymous'?401:role==='VIEWER'?403:200);assert.equal(r.headers['cache-control'],'no-store');assert.ok(!r.body.includes('PRIVATE'));if(r.statusCode===200){assert.deepEqual(r.json(),report);assert.deepEqual(Object.keys(r.json().rows[0]).sort(),['transactionId','transactionNo','type','postedAt','direction','amount','sequence','balanceBefore','balanceAfter','counterpartyAccountId'].sort());}}}finally{await app.close();}
  });
  await check('Explain monthly join and historical integrity probe without indexes',async()=>{
   const plans={};for(const [label,collection,pipeline] of [['monthly',transactions,accountMovementPipeline(parseAccountMovementQuery(q),cutoff)],['integrity',ledgers,accountMovementIntegrityPipeline(q.accountId)]]){const p=await collection.aggregate(pipeline,{maxTimeMS:5000,allowDiskUse:false}).explain('executionStats');plans[label]=p;assert.ok(JSON.stringify(p).includes('COLLSCAN'));}
   for(const c of [accounts,transactions,ledgers])assert.deepEqual((await c.listIndexes().toArray()).map(i=>i.name),['_id_']);
   await fs.writeFile(path.join(root,name,'explain.json'),JSON.stringify(plans,null,2),{mode:0o600});
   for(const [label,p] of Object.entries(plans)){console.log('EXPLAIN',label,JSON.stringify(p.stages?.map(stage=>{const cursor=stage.$cursor;return cursor?{stage:'$cursor',plan:cursor.queryPlanner.winningPlan,stats:cursor.executionStats}:{...stage};})));}
  });
  console.log('ISOLATED_DATABASE',name);
 }finally{await client?.close();}
});
