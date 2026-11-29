// Explicit synthetic MongoDB integration. Never discovered by default source tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MongoClient, Double, Decimal128, ObjectId } from 'mongodb';
import { verifyDeployment } from '../integration-support/allocation-admin-isolation.mjs';
import { AllocationReportReadRepository, AllocationReportDataError, AllocationReportQueryError, AllocationReportNotFoundError, ALLOCATION_REPORT_MAX_NODES } from '../src/modules/reports/allocation-report-read-repository.js';
import { createApp } from '../src/app.js';
const root = path.resolve(import.meta.dirname, '../../../infra/m033b/.local');
const name = process.env.ZHR_REPORTING_TEST_DATABASE;
const approved = process.env.NODE_ENV === 'test' && process.env.ZHR_REPORTING_WRITE_APPROVAL === name && /^zhr_p6c4a_alloc_test_[a-f0-9]{32}$/.test(name ?? '');
if (!approved) throw new Error('Explicit isolated Reporting database approval required');
test('Real MongoDB synthetic Allocation Report integration', async t => {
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
  const allocations=await db.createCollection('allocations'),balances=await db.createCollection('allocation_balances'),control=await db.createCollection('allocation_hierarchy_control');
  const oid=i=>new ObjectId(i.toString(16).padStart(24,'0'));
  const node=(i,parent,kind,label,status='ACTIVE')=>({_id:oid(i),parentId:parent===null?null:oid(parent),nodeKind:kind,name:label,status,secret:'PRIVATE'});
  const nodes=[node(1,null,'GROUP','Alpha','ARCHIVED'),node(2,1,'GROUP','Nested','INACTIVE'),node(3,2,'LEAF','Leaf B'),node(4,2,'LEAF','Leaf A','INACTIVE'),node(5,null,'GROUP','Zeta'),node(6,5,'LEAF','Other','ARCHIVED')];
  const guards=[{allocationId:oid(3),balance:12000,sequence:1},{allocationId:oid(4),balance:28000,sequence:3}];
  const commands=[];client.on('commandStarted',e=>{if(e.databaseName===name)commands.push({name:e.commandName,command:e.command});});
  const scopedClient={startSession:()=>client.startSession(),db:n=>{assert.equal(n,name);return db;}};
  const repo=new AllocationReportReadRepository({client:scopedClient,databaseName:name,now:()=>new Date('2026-11-29T00:00:00Z')});
  async function reset(nn=nodes,gg=guards){await allocations.deleteMany({});await balances.deleteMany({});await control.deleteMany({});await control.insertOne({_id:'GLOBAL',revision:8,fenceVersion:10,private:'PRIVATE'});if(nn.length)await allocations.insertMany(nn);if(gg.length)await balances.insertMany(gg);}
  let failed=false;async function check(label,run){await t.test(label,async()=>{try{await run();}catch(e){failed=true;throw e;}});if(failed)throw new Error('Integration stopped; synthetic fixtures retained');}
  await reset();const full=await repo.read(),sub=i=>repo.read({rootAllocationId:oid(i).toHexString()});
  await check('Complete nested/multi-root hierarchy and unique LEAF total',async()=>{assert.equal(full.nodes.length,6);assert.equal(full.totalLeafBalance,40000);assert.equal(full.groupCount,3);assert.equal(full.leafCount,3);assert.deepEqual(full.scope,{kind:'ALL',rootAllocationId:null});});
  await check('GROUP rollups equal descendants, never added to total funds',async()=>{assert.equal(full.nodes.find(n=>n.allocationId===oid(1).toHexString()).balance,40000);assert.equal(full.nodes.find(n=>n.allocationId===oid(2).toHexString()).balance,40000);assert.equal(full.nodes.find(n=>n.allocationId===oid(5).toHexString()).balance,0);assert.equal(full.nodes.filter(n=>n.nodeKind==='LEAF').reduce((sum,n)=>sum+n.balance,0),full.totalLeafBalance);});
  await check('Deterministic preorder, sibling names and ID tie breaker',async()=>{assert.deepEqual(full.nodes.map(n=>n.allocationId),[1,2,4,3,5,6].map(i=>oid(i).toHexString()));await allocations.updateOne({_id:oid(3)},{$set:{name:'Leaf A'}});assert.deepEqual((await repo.read()).nodes.slice(2,4).map(n=>n.allocationId),[3,4].map(i=>oid(i).toHexString()));await reset([...nodes].reverse());assert.deepEqual(await repo.read(),full);await reset();});
  await check('INACTIVE and ARCHIVED metadata included',async()=>{assert.equal(full.nodes.find(n=>n.allocationId===oid(2).toHexString()).status,'INACTIVE');assert.equal(full.nodes.find(n=>n.allocationId===oid(1).toHexString()).status,'ARCHIVED');});
  await check('GROUP subtree scope-local rollups and counts',async()=>{const r=await sub(1);assert.equal(r.nodes.length,4);assert.equal(r.totalLeafBalance,40000);assert.equal(r.groupCount,2);assert.equal(r.leafCount,2);});
  await check('Nested GROUP subtree retains real parent reference',async()=>{const r=await sub(2);assert.equal(r.nodes.length,3);assert.equal(r.nodes[0].parentId,oid(1).toHexString());assert.equal(r.groupCount,1);assert.equal(r.totalLeafBalance,40000);});
  await check('LEAF subtree owns only its independent balance',async()=>{const r=await sub(4);assert.equal(r.nodes.length,1);assert.equal(r.totalLeafBalance,28000);assert.equal(r.groupCount,0);assert.equal(r.leafCount,1);assert.equal(r.nodes[0].parentId,oid(2).toHexString());});
  await check('Missing LEAF guard is zero, including selected subtree',async()=>{assert.equal((await sub(6)).totalLeafBalance,0);assert.equal(await balances.countDocuments({allocationId:oid(6)}),0);});
  await check('Explicit zero balance guard is valid',async()=>{await balances.insertOne({allocationId:oid(6),balance:0,sequence:0});assert.equal((await sub(6)).nodes[0].balance,0);await reset();});
  await check('Empty hierarchy with valid revision',async()=>{await reset([],[]);const r=await repo.read();assert.equal(r.totalLeafBalance,0);assert.equal(r.hierarchyRevision,8);assert.deepEqual(r.nodes,[]);assert.equal(r.groupCount,0);assert.equal(r.leafCount,0);await reset();});
  await check('Single GROUP with LEAF',async()=>{await reset([node(1,null,'GROUP','Root'),node(2,1,'LEAF','Child')],[{allocationId:oid(2),balance:123,sequence:1}]);const r=await repo.read();assert.equal(r.groupCount,1);assert.equal(r.leafCount,1);assert.deepEqual(r.nodes.map(n=>n.balance),[123,123]);await reset();});
  await check('Standalone ROOT LEAF rejected by established domain',async()=>{await reset([node(1,null,'LEAF','Invalid')],[]);await assert.rejects(repo.read(),AllocationReportDataError);await reset();});
  for(const [label,value] of [['negative',-1],['fractional',1.5],['unsafe',new Double(Number.MAX_SAFE_INTEGER+1)],['Decimal128',Decimal128.fromString('1000')]])await check(`Invalid ${label} guard fails before unrelated subtree`,async()=>{await balances.updateOne({allocationId:oid(3)},{$set:{balance:value}});await assert.rejects(sub(6),AllocationReportDataError);await reset();});
  await check('Duplicate balance guard rejected',async()=>{await balances.insertOne({...guards[0],_id:new ObjectId()});await assert.rejects(sub(6),AllocationReportDataError);await reset();});
  await check('Orphan/unknown LEAF guard rejected',async()=>{await balances.insertOne({allocationId:oid(99),balance:1,sequence:1});await assert.rejects(sub(6),AllocationReportDataError);await reset();});
  await check('Stored GROUP guard rejected even with zero',async()=>{await balances.insertOne({allocationId:oid(1),balance:0,sequence:0});await assert.rejects(sub(6),AllocationReportDataError);await reset();});
  await check('Nonzero guard with zero sequence rejected',async()=>{await balances.updateOne({allocationId:oid(3)},{$set:{sequence:0}});await assert.rejects(repo.read(),AllocationReportDataError);await reset();});
  await check('Invalid/missing parent rejected outside selected subtree',async()=>{await allocations.updateOne({_id:oid(3)},{$set:{parentId:oid(99)}});await assert.rejects(sub(6),AllocationReportDataError);await reset();});
  await check('LEAF cannot parent children',async()=>{await allocations.updateOne({_id:oid(3)},{$set:{parentId:oid(4)}});await assert.rejects(repo.read(),AllocationReportDataError);await reset();});
  await check('Disconnected cycle rejected globally',async()=>{await allocations.updateOne({_id:oid(1)},{$set:{parentId:oid(2)}});await assert.rejects(sub(6),AllocationReportDataError);await reset();});
  await check('Malformed node identity rejected; MongoDB itself rejects duplicate _id',async()=>{await assert.rejects(allocations.insertOne({...nodes[0]}),e=>e.code===11000);await allocations.insertOne({_id:'malformed',parentId:null,nodeKind:'GROUP',name:'Broken',status:'ACTIVE'});await assert.rejects(sub(6),AllocationReportDataError);await reset();});
  await check('Invalid node kind/status rejected',async()=>{for(const patch of [{nodeKind:'OTHER'},{status:'OTHER'}]){await allocations.updateOne({_id:oid(3)},{$set:patch});await assert.rejects(repo.read(),AllocationReportDataError);await reset();}});
  await check('Missing authoritative control rejected without provisioning',async()=>{await control.deleteOne({_id:'GLOBAL'});await assert.rejects(repo.read(),AllocationReportDataError);assert.equal(await control.countDocuments(),0);await reset();});
  await check('Malformed/unknown root filter',async()=>{await assert.rejects(repo.read({rootAllocationId:'bad'}),AllocationReportQueryError);await assert.rejects(sub(99),AllocationReportNotFoundError);});
  await check('Maximum safe integer retained exactly',async()=>{await reset(nodes,[{allocationId:oid(3),balance:new Double(Number.MAX_SAFE_INTEGER),sequence:1}]);assert.equal((await repo.read()).totalLeafBalance,Number.MAX_SAFE_INTEGER);await reset();});
  await check('GROUP aggregate overflow fails closed',async()=>{await reset(nodes,[{allocationId:oid(3),balance:new Double(Number.MAX_SAFE_INTEGER),sequence:1},{allocationId:oid(4),balance:1,sequence:1}]);await assert.rejects(sub(6),AllocationReportDataError);await reset();});
  await check('Overflow across independent root GROUPs fails before subtree',async()=>{await reset(nodes,[{allocationId:oid(3),balance:new Double(Number.MAX_SAFE_INTEGER),sequence:1},{allocationId:oid(6),balance:1,sequence:1}]);await assert.rejects(sub(6),AllocationReportDataError);await reset();});
  await check('Revision/metadata/relationships/guards share actual snapshot during intervening commit',async()=>{
   const scoped=new AllocationReportReadRepository({client:scopedClient,databaseName:name,now:()=>new Date('2026-11-29T00:00:00Z')}),original=scoped.control;
   scoped.control={findOne:async(...args)=>{const old=await original.findOne(...args),writer=client.startSession();try{await writer.withTransaction(async()=>{await control.updateOne({_id:'GLOBAL'},{$set:{revision:9,fenceVersion:11}},{session:writer});await allocations.updateOne({_id:oid(3)},{$set:{name:'Moved leaf',parentId:oid(5)}},{session:writer});await balances.updateOne({allocationId:oid(3)},{$set:{balance:15000,sequence:2}},{session:writer});});}finally{await writer.endSession();}return old;}};
   const before=await scoped.read();assert.deepEqual(before,full);const later=await repo.read();assert.equal(later.hierarchyRevision,9);assert.equal(later.totalLeafBalance,43000);const moved=later.nodes.find(n=>n.allocationId===oid(3).toHexString());assert.equal(moved.parentId,oid(5).toHexString());assert.equal(moved.name,'Moved leaf');assert.equal(moved.balance,15000);assert.equal(later.nodes.find(n=>n.allocationId===oid(1).toHexString()).balance,28000);await reset();
  });
  await check('Read-only execution preserves all documents, collection identities and indexes',async()=>{
   const inventory=async()=>({nodes:await allocations.find().sort({_id:1}).toArray(),balances:await balances.find().sort({_id:1}).toArray(),control:await control.find().toArray(),catalog:await db.listCollections().toArray(),indexes:await Promise.all([allocations,balances,control].map(c=>c.listIndexes().toArray()))});
   const before=await inventory();commands.length=0;await sub(4);const emitted=[...commands];assert.ok(emitted.some(e=>e.command.startTransaction===true&&e.command.readConcern?.level==='snapshot'));assert.ok(emitted.every(e=>['find','getMore','commitTransaction','abortTransaction','killCursors'].includes(e.name)));const scans=emitted.filter(e=>e.name==='find'&&['allocations','allocation_balances'].includes(e.command.find));assert.equal(scans.length,2);for(const scan of scans){assert.deepEqual(scan.command.filter,{});assert.equal(scan.command.limit,ALLOCATION_REPORT_MAX_NODES+1);}assert.deepEqual(await inventory(),before);
  });
  await check('HTTP real repository RBAC, strict DTO, query errors and sanitization',async()=>{
   const actor=new ObjectId(),state={role:'ADMIN'},app=createApp({allocationReport:repo,auth:{users:{findById:async()=>({_id:actor,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'synthetic-allocation-report-only',cookieName:'allocation_report_fixture',allowedOrigin:'http://127.0.0.1:5173'}}});
   try{await app.ready();const token=app.jwt.sign({sub:actor.toHexString(),jti:'a'.repeat(64)}),headers={cookie:`allocation_report_fixture=${token}`};for(const role of ['ADMIN','FINANCE','VIEWER','anonymous']){state.role=role;const r=await app.inject({method:'GET',url:'/api/v1/reports/allocations',headers:role==='anonymous'?{}:headers});assert.equal(r.statusCode,role==='anonymous'?401:role==='VIEWER'?403:200);assert.equal(r.headers['cache-control'],'no-store');assert.ok(!r.body.includes('PRIVATE'));if(r.statusCode===200){assert.deepEqual(r.json(),full);assert.deepEqual(Object.keys(r.json().nodes[0]).sort(),['allocationId','parentId','nodeKind','name','status','balance'].sort());}}state.role='ADMIN';for(const [query,expected] of [['?rootAllocationId=bad',400],['?rootAllocationId='+oid(99),404]])assert.equal((await app.inject({method:'GET',url:'/api/v1/reports/allocations'+query,headers})).statusCode,expected);await balances.insertOne({allocationId:oid(99),balance:1,sequence:1,secret:'PRIVATE'});const broken=await app.inject({method:'GET',url:'/api/v1/reports/allocations',headers});assert.equal(broken.statusCode,500);assert.equal(broken.json().error.code,'ALLOCATION_REPORT_DATA_INVALID');assert.ok(!broken.body.includes('PRIVATE'));await reset();}finally{await app.close();}
  });
  await check('Explain projected capped reads and control lookup; no index provisioning',async()=>{
   const plans={};for(const [label,c,filter,projection] of [['hierarchy',allocations,{},{_id:1,parentId:1,nodeKind:1,name:1,status:1}],['guards',balances,{},{allocationId:1,balance:1,sequence:1}],['control',control,{_id:'GLOBAL'},{revision:1,fenceVersion:1}]]){const p=await c.find(filter,{projection,maxTimeMS:5000}).limit(label==='control'?1:ALLOCATION_REPORT_MAX_NODES+1).explain('executionStats');plans[label]=p;console.log('EXPLAIN',label,JSON.stringify({plan:p.queryPlanner.winningPlan,docs:p.executionStats.totalDocsExamined,keys:p.executionStats.totalKeysExamined}));}assert.ok(JSON.stringify(plans.hierarchy).includes('COLLSCAN'));assert.ok(JSON.stringify(plans.guards).includes('COLLSCAN'));assert.equal(plans.control.executionStats.totalKeysExamined,1);for(const c of [allocations,balances,control])assert.deepEqual((await c.listIndexes().toArray()).map(i=>i.name),['_id_']);await fs.writeFile(path.join(root,name,'explain.json'),JSON.stringify(plans,null,2),{mode:0o600});
  });
  console.log('ISOLATED_DATABASE',name);
 }finally{await client?.close();}
});
