// Explicit TR06 acceptance. Never npm test/start. Only a new pinned synthetic DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {performance} from 'node:perf_hooks';
import {MongoClient,ObjectId,BSON} from 'mongodb';
import {verifyDeployment,CLIENT_OPTIONS} from '../integration-support/allocation-admin-isolation.mjs';
import {createApp} from '../src/app.js';
import {CashInPostingService} from '../src/modules/transactions/cash-in-posting-service.js';
import {CashOutPostingService} from '../src/modules/transactions/cash-out-posting-service.js';
import {AllocationReallocationPostingService} from '../src/modules/transactions/allocation-reallocation-posting-service.js';
import {BookTransferPostingService} from '../src/modules/transactions/book-transfer-posting-service.js';
import {CashInRevisionService,revisionIntentHash,normalizeRevisionIntent} from '../src/modules/transactions/cash-in-revision-service.js';
import {provisionRevisionIndexes} from '../src/modules/transactions/cash-in-revision-indexes.js';
import {FinancialTransactionReadRepository} from '../src/modules/transactions/financial-transaction-read-repository.js';
import {CashFlowReadRepository} from '../src/modules/reports/cash-flow-read-repository.js';
import {AccountMovementReadRepository} from '../src/modules/reports/account-movement-read-repository.js';
import {AllocationMovementReadRepository} from '../src/modules/reports/allocation-movement-read-repository.js';
import {AccountBalanceReadRepository} from '../src/modules/reports/account-balance-read-repository.js';
import {AllocationReportReadRepository} from '../src/modules/reports/allocation-report-read-repository.js';
import {CashOutSummaryReadRepository} from '../src/modules/reports/cash-out-summary-read-repository.js';
import {DashboardReadRepository} from '../src/modules/dashboard/dashboard-read-repository.js';
import {ReportExportService} from '../src/modules/reports/report-export-service.js';
import {AccountRepository} from '../src/modules/accounts/account-repository.js';
import {UserRepository} from '../src/modules/auth/user-repository.js';
import {AuthSessionRepository} from '../src/modules/auth/auth-session-repository.js';
import {createRevisionRecovery} from '../../web/src/services/cash-in-revision-recovery.js';
const name=process.env.ZHR_TR06_TEST_DATABASE,local=path.resolve(import.meta.dirname,'../../../infra/m033b/.local');
if(process.env.NODE_ENV!=='test'||!/^zhr_tr06_test_[a-f0-9]{32}$/.test(name??'')||process.env.ZHR_TR06_WRITE_APPROVAL!==name||['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key=>process.env[key]))throw Error('Explicit fresh isolated TR06 namespace required');
const folder=path.join(local,name),hash=value=>createHash('sha256').update(BSON.EJSON.stringify(value,null,0,{relaxed:false})).digest('hex');
async function connect(){
 for(const file of ['existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json','test-password']){const stat=await fs.lstat(path.join(local,file));assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.uid===process.getuid()&&(stat.mode&0o777)===0o600);}
 const config=JSON.parse(await fs.readFile(path.join(local,'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json'),'utf8'));
 assert.equal(config.environment,'test');assert.equal(config.username,'zhr_m033b_test_runner');assert.equal(config.deployment.replicaSet,'zhr_m033b_test_rs');assert.deepEqual(config.deployment.hosts,['127.0.0.1:27019']);
 const password=(await fs.readFile(path.join(local,'test-password'),'utf8')).trim();
 const client=new MongoClient(`mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`,{...CLIENT_OPTIONS,directConnection:true,monitorCommands:true});
 try{await client.connect();const fingerprint=await verifyDeployment(client,config);assert.deepEqual((await client.db('admin').command({connectionStatus:1})).authInfo.authenticatedUsers,[{user:config.username,db:'admin'}]);return {client,config,fingerprint};}catch(error){await client.close();throw error;}
}
// A separate process reconstructs a previously committed receipt. No fixtures,
// index provisioning or new intent are permitted in this branch.
if(process.argv.includes('--cleanup-owned')||process.argv.includes('--inspect-owned')){
 const {client}=await connect();
 try{
  const file=path.join(folder,'ownership.json'),stat=await fs.lstat(file);assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&(stat.mode&0o777)===0o600&&stat.uid===process.getuid());
  const owned=JSON.parse(await fs.readFile(file,'utf8'));assert.equal(owned.name,name);
  const database=client.db(name),marker=await database.collection('_tr06_ownership').findOne({_id:'OWNED'});assert.equal(marker?.token,owned.ownership);assert.equal(marker.kind,'synthetic-acceptance-only');
  if(process.argv.includes('--inspect-owned')){
   const roots=await database.collection('financial_transactions').countDocuments({type:'CASH_IN_REVERSAL'}),original=await database.collection('financial_transactions').findOne({type:'CASH_IN',correctionTransactionId:{$exists:false}}),last=await database.collection('financial_transactions').find({type:'CASH_IN'}).sort({_id:-1}).limit(1).next();
   console.log(JSON.stringify({name,roots,original:String(original._id),last:String(last._id),lastAmount:last.amount}));
  }else {await database.dropDatabase();await fs.writeFile(path.join(folder,'cleanup.json'),JSON.stringify({name,ownedCleanup:true,productionAccess:false}),{mode:0o600});}
 }finally{await client.close();}
}else if(process.argv.includes('--receipt-replay')){
 const {client}=await connect();
 try{
  const file=path.join(folder,'restart-input.json'),stat=await fs.lstat(file);assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&(stat.mode&0o777)===0o600&&stat.uid===process.getuid());
  const request=JSON.parse(await fs.readFile(file,'utf8')),db=client.db(name);
  assert.equal((await db.collection('_tr06_ownership').findOne({_id:'OWNED'}))?.token,request.ownership);
  const principal={_id:new ObjectId(request.actor),role:'ADMIN',status:'ACTIVE'},sourceId=new ObjectId(request.sourceId),operation=request.operation,input=request.input;
  const intent=normalizeRevisionIntent({sourceId,operation,input}),expected=revisionIntentHash(sourceId,intent);
  const existing=await db.collection('financial_transactions').findOne({postedBy:principal._id,idempotencyKey:intent.idempotencyKey});
  assert.equal(String(existing?._id),request.root);assert.equal(existing.requestHash,expected);assert.equal(existing.status,'POSTED');
  const scoped={options:client.options,startSession:()=>client.startSession(),db:n=>{assert.equal(n,name);return db;}};
  const service=new CashInRevisionService({client:scoped,databaseName:name,enabled:true});await service.initialize();let writes=0;
  client.on('commandStarted',event=>{if(event.command.$db===name&&['insert','update','delete','createIndexes','findAndModify'].includes(event.commandName))writes++;});
  const receipt=await service.execute({principal,sourceId,operation,input});assert.equal(receipt.replayed,true);assert.equal(writes,0);
  await fs.writeFile(path.join(folder,'restart-output.json'),JSON.stringify({receipt,writes,pid:process.pid},null,2),{mode:0o600});
 }finally{await client.close();}
}else test('TR06 real HTTP/MongoDB financial and operational acceptance',async t=>{
 let client,app,config,db,ownership,success=false;const scenarios=[],checks=[],measurements=[],starts=[];let trace=null,parallel=false;const commandTotals={};
 try{
  const connected=await connect();({client,config}=connected);
  assert.ok(!(await client.db('admin').admin().listDatabases({nameOnly:true})).databases.some(row=>row.name===name));
  await fs.mkdir(folder,{mode:0o700});db=client.db(name);ownership=randomUUID();await fs.writeFile(path.join(folder,'ownership.json'),JSON.stringify({name,ownership,fingerprint:connected.fingerprint}),{mode:0o600});
  await db.collection('_tr06_ownership').insertOne({_id:'OWNED',token:ownership,kind:'synthetic-acceptance-only'});
  client.on('commandStarted',event=>{if(event.command.$db!==name)return;commandTotals[event.commandName]=(commandTotals[event.commandName]??0)+1;if(trace&&!parallel)trace.commands[event.commandName]=(trace.commands[event.commandName]??0)+1;if(event.command.startTransaction&&trace)starts.push(event.command.readConcern?.level);});
  const scoped={options:client.options,startSession:()=>client.startSession(),db:n=>{assert.equal(n,name);return db;}},args={client:scoped,databaseName:name};
  const cashIn=new CashInPostingService(args),cashOut=new CashOutPostingService(args),reallocation=new AllocationReallocationPostingService(args),transfer=new BookTransferPostingService(args);
  for(const service of [cashIn,cashOut,reallocation,transfer])await service.ensureIndexes();await provisionRevisionIndexes(db);
  // Only the first INSERT is assigned a synthetic posting clock. Never update a
  // historical row. Actual ordinary services still calculate and write all money.
  let ordinaryAt=new Date('2026-12-10T03:00:00Z'),operationAt=new Date('2027-01-10T03:00:00Z');
  for(const service of [cashIn,cashOut,reallocation,transfer]){const collection=service.transactions.transactions,insert=collection.insertOne;collection.insertOne=function(record,options){record.postedAt=new Date(ordinaryAt);return insert.call(this,record,options);};}
  const accounts=new AccountRepository(args),users=new UserRepository(args),sessions=new AuthSessionRepository(args);await accounts.ensureIndexes();await users.ensureIndexes();await sessions.ensureIndexes();
  const admin=await users.create({input:{email:'admin@tr06.example.invalid',password:'Synthetic-TR06-Only-123!',role:'ADMIN'},actorId:new ObjectId()});
  const viewer=await users.create({input:{email:'viewer@tr06.example.invalid',password:'Synthetic-TR06-Only-123!',role:'VIEWER'},actorId:admin._id});
  const finance=await users.create({input:{email:'finance@tr06.example.invalid',password:'Synthetic-TR06-Only-123!',role:'FINANCE'},actorId:admin._id});
  const now=()=>new Date('2027-02-01T03:00:00Z'),readArgs={...args,now};
  const financialReads=new FinancialTransactionReadRepository(args),cashFlow=new CashFlowReadRepository(readArgs),accountMovements=new AccountMovementReadRepository(readArgs),allocationMovements=new AllocationMovementReadRepository(readArgs),accountBalanceReport=new AccountBalanceReadRepository(readArgs),allocationReport=new AllocationReportReadRepository(readArgs),cashOutSummary=new CashOutSummaryReadRepository(readArgs),dashboard=new DashboardReadRepository(readArgs);
  const reportExports=new ReportExportService({cashFlow,accountMovements,allocationMovements,accountBalanceReport,allocationReport,cashOutSummary,now});
  let writer=new CashInRevisionService({...args,enabled:true,now:()=>operationAt});await writer.initialize();
  const delegate={get enabled(){return writer.enabled;},get ready(){return writer.ready;},authorize:user=>writer.authorize(user),preview:input=>writer.preview(input),execute:input=>writer.execute(input)};
  const origin='http://127.0.0.1:4180',cookieName='tr06_synthetic',authConfig={jwtSecret:randomUUID()+randomUUID(),cookieName,allowedOrigin:origin,secureCookie:false,sessionSeconds:3600};
  app=createApp({accounts,auth:{users,sessions,authConfig},cashInRevisions:delegate,financialReads,cashFlow,accountMovements,allocationMovements,accountBalanceReport,allocationReport,cashOutSummary,dashboard,reportExports});
  const disconnectKeys=new Set();let transportDrops=0;
  app.addHook('onSend',async(request,reply,payload)=>{if(disconnectKeys.delete(request.body?.idempotencyKey)&&request.method==='POST'&&reply.statusCode===200){transportDrops++;reply.raw.destroy();}return payload;});
  await app.listen({host:'127.0.0.1',port:4180});
  async function cookieFor(user){const jti=randomBytes(32).toString('hex');await sessions.create({jti,userId:user._id,expiresAt:new Date(Date.now()+3600000)});return `${cookieName}=${app.jwt.sign({sub:String(user._id),jti})}`;}
  const cookies={ADMIN:await cookieFor(admin),VIEWER:await cookieFor(viewer),FINANCE:await cookieFor(finance)};
  async function http(url,{method='GET',body,role='ADMIN',csv=false,expect=200}={}){
   const measurement={route:url,method,role:role??'anonymous',expectedStatus:expect,status:null,commands:{},attributed:!parallel,ms:0};trace=measurement;const started=performance.now();let response;
   try{response=await fetch(origin+url,{method,headers:{origin,...(role?{cookie:cookies[role]}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});measurement.status=response.status;const raw=await response.text();measurement.bytes=Buffer.byteLength(raw);assert.ok((Array.isArray(expect)?expect:[expect]).includes(response.status),url+' '+response.status+' '+raw.slice(0,200));assert.equal(response.headers.get('cache-control'),'no-store');if(url==='/api/v1/auth/login'&&response.status===200){const cookie=response.headers.get('set-cookie');assert.ok(cookie?.startsWith(cookieName+'='));cookies.ADMIN=cookie.split(';')[0];}return csv?{body:raw,headers:response.headers}:raw?JSON.parse(raw):null;}
   finally{measurement.ms=Number((performance.now()-started).toFixed(3));measurements.push(measurement);trace=null;}
  }
  let account,leaves,original;const immutable=new Map(),mutable=['physical_accounts','physical_account_audits','allocations','allocation_audits','allocation_hierarchy_control','allocation_policy_versions','allocation_policy_state','allocation_policy_audits','financial_transactions','physical_account_balances','physical_account_ledgers','allocation_balances','allocation_ledgers'];
  const own=async()=>assert.equal((await db.collection('_tr06_ownership').findOne({_id:'OWNED'}))?.token,ownership);
  const fingerprint=async()=>hash(await Promise.all(mutable.map(async collection=>[collection,await db.collection(collection).find().sort({_id:1}).toArray()])));
  async function capture(){const seen=new Set();for(const collection of ['financial_transactions','physical_account_ledgers','allocation_ledgers','allocation_policy_versions'])for(const record of await db.collection(collection).find().toArray()){const key=collection+':'+record._id,value=hash(record);seen.add(key);if(immutable.has(key))assert.equal(value,immutable.get(key),'Immutable '+key);else immutable.set(key,value);}assert.deepEqual([...seen].sort(),[...immutable.keys()].sort(),'Immutable records must not disappear');}
  async function reset(shares=[6000,4000]){
   await own();for(const collection of mutable)await db.collection(collection).deleteMany({});immutable.clear();ordinaryAt=new Date('2026-12-10T03:00:00Z');operationAt=new Date('2027-01-10T03:00:00Z');await cashIn.ensureIndexes();
   account=await accounts.create({input:{code:'TR06-CASH',name:'Synthetic Cash',type:'CASH'},actorId:admin._id});
   const group=await cashIn.policies.hierarchy.create({input:{name:'TR06 GROUP',nodeKind:'GROUP'},actorId:admin._id});leaves=[];
   for(const name of ['TR06 A','TR06 B'])leaves.push(await cashIn.policies.hierarchy.create({input:{name,nodeKind:'LEAF',parentId:group._id},actorId:admin._id}));
   await cashIn.policies.createVersion({input:{name:'TR06 Immutable Policy',shares:[{allocationId:group._id,basisPoints:10000},...leaves.map((leaf,i)=>({allocationId:leaf._id,basisPoints:shares[i]}))]},actorId:admin._id});await cashIn.policies.activateVersion({version:1,actorId:admin._id});
   original=await cashIn.postCashIn({actorId:admin._id,input:{accountId:account._id,amount:100000000,origin:'MANUAL',transactionAt:new Date('2026-11-01T03:00:00Z'),description:'TR06 synthetic original',idempotencyKey:randomUUID()}});await capture();
  }
  const command=(correctedAmount,sourceId=original._id,key=randomUUID())=>({url:`/api/v1/transactions/${sourceId}/${correctedAmount===null?'reversal':'correction'}`,body:{reason:'TR06 accepted synthetic intent',...(correctedAmount===null?{}:{correctedAmount}),idempotencyKey:key}});
  async function revise(amount,source=original._id){const request=command(amount,source),{idempotencyKey,...previewBody}=request.body;const before=await fingerprint();const preview=await http(request.url+'/preview',{method:'POST',body:previewBody});assert.equal(preview.data.canCommit,true);assert.equal(await fingerprint(),before,'Preview must be read-only');const result=await http(request.url,{method:'POST',body:request.body});await capture();return {receipt:result.data,request};}
  async function spend(){ordinaryAt=new Date('2026-12-11T03:00:00Z');await cashOut.postCashOut({actorId:admin._id,input:{accountId:account._id,allocationId:leaves[0]._id,amount:70000000,transactionAt:new Date('2026-11-02T03:00:00Z'),description:'TR06 synthetic Cash Out',idempotencyKey:randomUUID()}});await capture();}
  function csvRows(text){const rows=[];let row=[],cell='',quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(i===0&&c==='\ufeff')continue;if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(!quoted&&c===','){row.push(cell);cell='';}else if(!quoted&&c==='\n'){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell='';}else cell+=c;}assert.equal(quoted,false);return rows;}
  async function csv(report,query,key,expected){const {body,headers}=await http(`/api/v1/reports/${report}/export.csv${query?'?'+query:''}`,{csv:true});assert.match(headers.get('content-type'),/text\/csv/);assert.match(headers.get('content-disposition'),/^attachment;/);const rows=csvRows(body),summaries=new Map(rows.filter(row=>row[0]==='SUMMARY').map(row=>[row[1],row[2]]));assert.equal(summaries.get(key),String(expected),report+' '+key);return rows;}
  async function reconcile(label,expected){
   const before=await fingerprint();let cumulative=0n;const periods=[];const all=await db.collection('financial_transactions').find().toArray();
   const history=await http('/api/v1/transactions?limit=100');assert.equal(history.items.length,all.length);assert.equal(new Set(history.items.map(row=>row.id)).size,all.length);
   for(const record of all){const detail=await http('/api/v1/transactions/'+record._id);assert.equal(detail.transaction.status,'POSTED');const ledger=await http('/api/v1/transactions/'+record._id+'/ledger');assert.equal(ledger.ledger.physicalLedger.length,record.type==='ALLOCATION_REALLOCATION'?0:record.type==='BOOK_TRANSFER'?2:1);if(record.type==='CASH_IN_REVERSAL'){assert.equal(detail.transaction.reversesTransactionId,String(record.reversesTransactionId));assert.ok(ledger.ledger.physicalLedger.every(row=>row.direction==='OUT'));}}
   for(const month of ['2026-12','2027-01']){
    const flow=await http('/api/v1/reports/cash-flow?month='+month),metrics=flow.totals;
    const raw=all.filter(row=>row.postedAt.toISOString().slice(0,7)===month);
    const sum=predicate=>raw.filter(predicate).reduce((s,row)=>s+BigInt(row.amount),0n);
    const ordinary=sum(row=>row.type==='CASH_IN'&&!row.correctionTransactionId),replacement=sum(row=>row.type==='CASH_IN'&&!!row.correctionTransactionId),reversals=sum(row=>row.type==='CASH_IN_REVERSAL'),out=sum(row=>row.type==='CASH_OUT');
    assert.equal(BigInt(metrics.ordinaryCashIn.amount),ordinary);assert.equal(BigInt(metrics.replacementCredits.amount),replacement);assert.equal(BigInt(metrics.grossCashIn.amount),ordinary+replacement);assert.equal(BigInt(metrics.reversalDebits.amount),reversals);assert.equal(BigInt(metrics.netCashIn),ordinary+replacement-reversals);assert.equal(BigInt(metrics.cashOut.amount),out);
    assert.equal(flow.daily.reduce((s,row)=>s+BigInt(row.netCashIn),0n),BigInt(metrics.netCashIn));cumulative+=BigInt(metrics.netCashIn);
    const overview=await http('/api/v1/dashboard/overview?month='+month);assert.equal(overview.netCashIn,metrics.netCashIn);assert.equal(overview.physicalTotal,expected.balance);assert.equal(overview.allocationTotal,expected.balance);
    const movement=await http(`/api/v1/reports/account-movements?accountId=${account._id}&month=${month}`);assert.equal(movement.totals.netCashIn,metrics.netCashIn);assert.equal(BigInt(movement.totals.netExternalMovement),BigInt(metrics.netCashIn)-out);
    let leafNet=0n;for(const leaf of leaves){const result=await http(`/api/v1/reports/allocation-movements?allocationId=${leaf._id}&month=${month}`);leafNet+=BigInt(result.totals.netCashIn);await csv('allocation-movements',`allocationId=${leaf._id}&month=${month}`,'totals.netCashIn',result.totals.netCashIn);}assert.equal(leafNet,BigInt(metrics.netCashIn));
    const summary=await http('/api/v1/reports/cash-out-summary?month='+month);assert.equal(BigInt(summary.totals.totalCashOut),out);
    await csv('cash-flow','month='+month,'totals.netCashIn',metrics.netCashIn);await csv('account-movements',`accountId=${account._id}&month=${month}`,'totals.netCashIn',metrics.netCashIn);await csv('cash-out-summary','month='+month,'totals.totalCashOut',Number(out));
    periods.push({month,ordinary:Number(ordinary),replacement:Number(replacement),reversals:Number(reversals),net:metrics.netCashIn,cashOut:Number(out)});
   }
   assert.equal(cumulative,BigInt(expected.net));
   const physical=await http('/api/v1/reports/account-balances'),allocation=await http('/api/v1/reports/allocations');assert.equal(physical.totalBalance,expected.balance);assert.equal(allocation.totalLeafBalance,expected.balance);
   await csv('account-balances','','totalBalance',expected.balance);await csv('allocations','','totalLeafBalance',expected.balance);
   for(const [collection,owner,guardCollection,counter] of [['physical_account_ledgers','accountId','physical_account_balances','version'],['allocation_ledgers','allocationId','allocation_balances','sequence']]){
    const entries=await db.collection(collection).find().sort({[owner]:1,sequence:1}).toArray(),byOwner=new Map();
    for(const entry of entries){assert.ok(Number.isSafeInteger(entry.amount)&&entry.amount>0);const previous=byOwner.get(String(entry[owner]))??{sequence:0,balanceAfter:0};assert.equal(entry.sequence,previous.sequence+1);assert.equal(entry.balanceBefore,previous.balanceAfter);assert.equal(BigInt(entry.balanceAfter),BigInt(entry.balanceBefore)+(entry.direction==='IN'?1n:-1n)*BigInt(entry.amount));assert.ok(entry.balanceAfter>=0);byOwner.set(String(entry[owner]),entry);}
    for(const guard of await db.collection(guardCollection).find().toArray()){const last=byOwner.get(String(guard[owner]));assert.ok(last);assert.equal(guard.balance,last.balanceAfter);assert.equal(guard[counter],last.sequence);byOwner.delete(String(guard[owner]));}assert.equal(byOwner.size,0);
   }
   const duplicates=await db.collection('financial_transactions').aggregate([{$match:{reversesTransactionId:{$exists:true}}},{$group:{_id:'$reversesTransactionId',n:{$sum:1}}},{$match:{n:{$ne:1}}}]).toArray();assert.deepEqual(duplicates,[]);
   await capture();assert.equal(await fingerprint(),before,'Reporting and CSV must not write financial state');
   scenarios.push({label,...expected,periods,immutableRecords:immutable.size,readOnlyFingerprint:before});
  }
  let failed=false;async function check(label,run){await t.test(label,async()=>{try{await run();checks.push(label);}catch(error){failed=true;throw error;}});if(failed){await fs.writeFile(path.join(folder,'failure.json'),JSON.stringify({name,checks,scenarios,measurements,productionAccess:false},null,2),{mode:0o600});throw Error('Acceptance stopped; owned synthetic fixture retained');}}
  await check('S1 full reversal 100m -> cumulative zero',async()=>{await reset();await revise(null);await reconcile('S1',{net:0,balance:0});});
  await check('S2 downward correction 100m -> 90m',async()=>{await reset();await revise(90000000);await reconcile('S2',{net:90000000,balance:90000000});});
  await check('S3 upward correction 100m -> 120m',async()=>{await reset();await revise(120000000);await reconcile('S3',{net:120000000,balance:120000000});});
  await check('S4 repeated correction 100m -> 90m -> 95m',async()=>{await reset();const first=await revise(90000000);operationAt=new Date('2027-01-11T03:00:00Z');await revise(95000000,new ObjectId(first.receipt.replacementTransactionId));await reconcile('S4',{net:95000000,balance:95000000});});
  await check('S5 correction after Cash Out, credit-first leaves 20m',async()=>{await reset([10000,0]);await spend();await revise(90000000);await reconcile('S5',{net:90000000,balance:20000000});});
  await check('S6 physical insufficiency 30+50-100 rejects without effects',async()=>{await reset([10000,0]);await spend();const before=await fingerprint(),request=command(50000000);const response=await http(request.url,{method:'POST',body:request.body,expect:409});assert.equal(response.error.code,'INSUFFICIENT_BALANCE');assert.equal(await fingerprint(),before);await reconcile('S6',{net:100000000,balance:30000000});});
  await check('S7 individual LEAF insufficiency despite sufficient physical funds',async()=>{await reset();ordinaryAt=new Date('2026-12-12T03:00:00Z');await reallocation.postAllocationReallocation({actorId:admin._id,input:{sourceAllocationId:leaves[0]._id,destinationAllocationId:leaves[1]._id,amount:57000000,transactionAt:new Date('2026-11-02T03:00:00Z'),description:'TR06 synthetic reallocation',idempotencyKey:randomUUID()}});await capture();const before=await fingerprint(),request=command(90000000);const result=await http(request.url,{method:'POST',body:request.body,expect:409});assert.equal(result.error.code,'INSUFFICIENT_BALANCE');assert.equal(await fingerprint(),before);await reconcile('S7',{net:100000000,balance:100000000});});
  await check('S8 changed and stale current policy never selects replacement shares',async()=>{await reset();await cashIn.policies.createVersion({input:{name:'TR06 Current Different Policy',shares:[{allocationId:leaves[0].parentId,basisPoints:10000},{allocationId:leaves[0]._id,basisPoints:1000},{allocationId:leaves[1]._id,basisPoints:9000}]},actorId:admin._id});await cashIn.policies.activateVersion({version:2,actorId:admin._id});await cashIn.policies.hierarchy.create({input:{name:'TR06 unrelated GROUP makes current policy stale',nodeKind:'GROUP'},actorId:admin._id});const result=await revise(90000000);const credits=await db.collection('allocation_ledgers').find({transactionId:new ObjectId(result.receipt.replacementTransactionId)}).sort({entryNo:1}).toArray();assert.deepEqual(credits.map(row=>row.amount),[54000000,36000000]);await reconcile('S8',{net:90000000,balance:90000000});});
  await check('S9 December 100m / January -10m, no ordinary Cash Out',async()=>{await reset();await revise(90000000);await reconcile('S9',{net:90000000,balance:90000000});const periods=scenarios.at(-1).periods;assert.equal(periods[0].net,100000000);assert.equal(periods[1].net,-10000000);assert.equal(periods[1].cashOut,0);});
  await check('S10 fully reversed replacement brings cumulative Cash In to zero',async()=>{await reset();const result=await revise(90000000);operationAt=new Date('2027-01-12T03:00:00Z');await revise(null,new ObjectId(result.receipt.replacementTransactionId));await reconcile('S10',{net:0,balance:0});});
  await check('Cached positive capability cannot bypass a later missing-index readiness failure',async()=>{
   await reset();const path='/api/v1/transactions/'+original._id,before=await fingerprint();const first=await http(path);assert.equal(first.capabilities.cashInRevision.available,true);
   const probes=commandTotals.listIndexes??0,provisions=commandTotals.createIndexes??0;
   parallel=true;try{await Promise.all(Array.from({length:5},()=>http(path)));}finally{parallel=false;}assert.ok((commandTotals.listIndexes??0)-probes<=5);assert.equal(commandTotals.createIndexes??0,provisions);assert.equal(await fingerprint(),before);
   await db.collection('financial_transactions').dropIndex('uq_cash_in_revision_source');
   const request=command(90000000);const {idempotencyKey,...body}=request.body;
   assert.equal((await http(request.url+'/preview',{method:'POST',body,expect:503})).error.code,'INTERNAL_ERROR');assert.equal((await http(request.url,{method:'POST',body:request.body,expect:503})).error.code,'INTERNAL_ERROR');
   assert.equal(await fingerprint(),before);await provisionRevisionIndexes(db);
   for(const role of ['FINANCE','VIEWER']){assert.equal((await http(path,{role})).capabilities.cashInRevision.available,false);await http(request.url,{method:'POST',body:request.body,role,expect:403});}await http(path,{role:null,expect:401});
  });
  await check('Actual loopback HTTP response loss after commit, explicit same-key recovery and process restart',async()=>{
   await reset();const request=command(90000000);disconnectKeys.add(request.body.idempotencyKey);const data=new Map(),storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};
   const intent={sourceId:String(original._id),operation:'CORRECT_CASH_IN',reason:request.body.reason,correctedAmount:90000000,idempotencyKey:request.body.idempotencyKey};
   const recovery=createRevisionRecovery({userId:String(admin._id),storage,post:async()=>{const result=await http(request.url,{method:'POST',body:request.body});return result.data;}});assert.equal(recovery.prepare(intent),true);const lost=await recovery.send();assert.ok(lost.error);assert.equal(recovery.state.uncertain,true);assert.deepEqual(recovery.state.pending,intent);assert.equal(transportDrops,1);
   const root=await db.collection('financial_transactions').findOne({postedBy:admin._id,idempotencyKey:request.body.idempotencyKey});assert.ok(root);const before=await fingerprint();
   // Real logout revokes the old cookie. Reauthentication must not invent a new
   // financial intent or submit the pending operation automatically.
   await http('/api/v1/auth/logout',{method:'POST',expect:204});
   await http(request.url,{method:'POST',body:request.body,expect:401});
   assert.deepEqual(recovery.state.pending,intent);assert.equal(await fingerprint(),before);
   const login=await http('/api/v1/auth/login',{method:'POST',role:null,body:{email:'admin@tr06.example.invalid',password:'Synthetic-TR06-Only-123!'}});
   assert.equal(login.user.id,String(admin._id));
   const me=await http('/api/v1/auth/me');assert.equal(me.user.id,String(admin._id));
   assert.deepEqual(recovery.state.pending,intent);assert.equal(await fingerprint(),before);
   const resolved=await recovery.send();assert.equal(resolved.receipt.replayed,true);assert.equal(data.size,0);assert.equal(await fingerprint(),before);
   await fs.writeFile(path.join(folder,'restart-input.json'),JSON.stringify({ownership,actor:String(admin._id),sourceId:String(original._id),root:String(root._id),operation:intent.operation,input:request.body}),{mode:0o600});
   await promisify(execFile)(process.execPath,[new URL(import.meta.url).pathname,'--receipt-replay'],{env:process.env,timeout:15000});
   const restarted=JSON.parse(await fs.readFile(path.join(folder,'restart-output.json'),'utf8'));assert.notEqual(restarted.pid,process.pid);assert.equal(restarted.receipt.replayed,true);assert.equal(restarted.writes,0);assert.equal(await fingerprint(),before);
  });
  await check('Bounded four-edge relationship traversal stays within measured query budget',async()=>{
   // Existing TR02/TR03 unit limits cover 64-round/1,000-record/10,000-ledger caps.
   // Here prove actual persisted multi-edge loading remains bounded and reconciled.
   await reset();let source=original._id;for(const amount of [99000000,98000000,97000000,96000000]){const result=await revise(amount,source);source=new ObjectId(result.receipt.replacementTransactionId);}const start=measurements.length;await http('/api/v1/transactions/'+source);const measured=measurements[start];assert.ok((measured.commands.find??0)<30);await reconcile('bounded-4-edge-chain',{net:96000000,balance:96000000});
  });
  await check('Actual correction-chain read-budget boundary rejects atomically and preserves readable committed history',async()=>{
   await reset();let source=original._id,committed=0,blocked=false;
   for(let attempt=1;attempt<=70;attempt++){
    const before=await fingerprint(),request=command(100000000-attempt*1000000,source);
    const result=await http(request.url,{method:'POST',body:request.body,expect:[200,500]});
    if(result.error){assert.equal(result.error.code,'INTERNAL_ERROR');assert.equal(await fingerprint(),before);blocked=true;break;}
    committed++;source=new ObjectId(result.data.replacementTransactionId);await capture();
   }
   assert.ok(blocked,'Read-budget boundary must be reached within bounded fixture');assert.ok(committed>4&&committed<70);
   await http('/api/v1/transactions/'+source);await http('/api/v1/transactions/'+original._id);await capture();
   scenarios.push({label:'read-budget-boundary',committed,rejectedWithoutEffects:true,historyStillReadable:true,immutableRecords:immutable.size});
  });
  await own();await verifyDeployment(client,config);assert.ok(starts.length>0&&starts.every(level=>level==='snapshot'));await app.close();app=null;
  await db.dropDatabase();success=true;
  await fs.writeFile(path.join(folder,'result.json'),JSON.stringify({name,fingerprint:connected.fingerprint,passed:checks.length,checks,scenarios,measurements,snapshotStarts:starts.length,transportDrops,productionAccess:false,cleanup:true,browserVisual:false},null,2),{mode:0o600});
 }finally{await app?.close();await client?.close();if(!success)console.error('TR06 stopped; only its owned synthetic namespace is retained for inspection.');}
});
