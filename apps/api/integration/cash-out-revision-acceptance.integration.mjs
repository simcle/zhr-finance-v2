// Explicitly gated synthetic writer fixtures. Not part of npm test or startup.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {MongoClient,BSON,ObjectId} from 'mongodb';
import {CLIENT_OPTIONS,verifyDeployment} from '../integration-support/allocation-admin-isolation.mjs';
import {cashOutReadFixture} from '../test-support/cash-out-revision-fixtures.js';
import {CashFlowReadRepository} from '../src/modules/reports/cash-flow-read-repository.js';
import {AccountMovementReadRepository} from '../src/modules/reports/account-movement-read-repository.js';
import {AllocationMovementReadRepository} from '../src/modules/reports/allocation-movement-read-repository.js';
import {CashOutSummaryReadRepository} from '../src/modules/reports/cash-out-summary-read-repository.js';
import {FinancialTransactionReadRepository} from '../src/modules/transactions/financial-transaction-read-repository.js';
import {ReportExportService} from '../src/modules/reports/report-export-service.js';
const name=process.env.ZHR_CO06_TEST_DATABASE;
if(process.env.NODE_ENV!=='test'||!/^zhr_co06_test_[a-f0-9]{32}$/.test(name??'')||process.env.ZHR_CO06_WRITE_APPROVAL!==name||
    ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key=>process.env[key]))throw Error('Explicit fresh isolated CO06 namespace required');
if(process.env.ZHR_CO06_MANUAL_REVIEW)throw Error('Persistent manual environment is not authorized for CO06');
const local=path.resolve(import.meta.dirname,'../../../infra/m033b/.local');
async function connect(){
    for(const file of ['existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json','test-password']){
        const stat=await fs.lstat(path.join(local,file));assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.uid===process.getuid()&&(stat.mode&0o777)===0o600);}
    const config=JSON.parse(await fs.readFile(path.join(local,'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json'),'utf8'));
    assert.equal(config.environment,'test');assert.equal(config.kind,'zhr-m033b-existing-v1');assert.equal(config.username,'zhr_m033b_test_runner');
    assert.equal(config.deployment.replicaSet,'zhr_m033b_test_rs');assert.deepEqual(config.deployment.hosts,['127.0.0.1:27019']);
    const password=(await fs.readFile(path.join(local,'test-password'),'utf8')).trim();
    const client=new MongoClient(`mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`,{...CLIENT_OPTIONS,directConnection:true,monitorCommands:true});
    try{await client.connect();await verifyDeployment(client,config);
        assert.deepEqual((await client.db('admin').command({connectionStatus:1})).authInfo.authenticatedUsers,[{user:config.username,db:'admin'}]);return client;
    }catch(error){await client.close();throw error;}
}

import {CashOutRevisionService} from '../src/modules/transactions/cash-out-revision-service.js';
import {CashInRevisionService} from '../src/modules/transactions/cash-in-revision-service.js';
import {REVISION_INDEXES} from '../src/modules/transactions/cash-in-revision-indexes.js';
import {CashOutPostingService} from '../src/modules/transactions/cash-out-posting-service.js';
import {CashInPostingService} from '../src/modules/transactions/cash-in-posting-service.js';
import {BookTransferPostingService} from '../src/modules/transactions/book-transfer-posting-service.js';
import {AllocationReallocationPostingService} from '../src/modules/transactions/allocation-reallocation-posting-service.js';
import {AccountBalanceReadRepository} from '../src/modules/reports/account-balance-read-repository.js';
import {AllocationReportReadRepository} from '../src/modules/reports/allocation-report-read-repository.js';
import {DashboardReadRepository} from '../src/modules/dashboard/dashboard-read-repository.js';
import {AllocationRepository} from '../src/modules/allocations/allocation-repository.js';
import {UserRepository} from '../src/modules/auth/user-repository.js';
import {AuthSessionRepository} from '../src/modules/auth/auth-session-repository.js';
import {AccountRepository} from '../src/modules/accounts/account-repository.js';
import {createApp} from '../src/app.js';
import {co04Fixture,co04id} from '../test-support/cash-out-revision-posting-fixtures.js';
import {randomUUID} from 'node:crypto';

import {Vue,Headless,compile,settle,button,fill} from '../../web/test-support/cash-in-revision-dom.mjs';
import * as coClient from '../../web/src/services/cash-out-revision.js';
import * as ciClient from '../../web/src/services/cash-in-revision.js';
import * as coRecovery from '../../web/src/services/cash-out-revision-recovery.js';
import * as ciRecovery from '../../web/src/services/cash-in-revision-recovery.js';
import * as edits from '../../web/src/utils/rupiah-input.js';
import * as apiClient from '../../web/src/services/api.js';
import * as financialClient from '../../web/src/services/financial-transactions.js';
import * as money from '../../web/src/utils/money.js';
import * as historyText from '../../web/src/utils/transaction-history.js';
import * as detailText from '../../web/src/utils/transaction-detail.js';
import * as Icons from 'lucide-vue-next';
import {parseCsv} from '../test-support/report-export-fixture.js';
test('CO06 mounted Transaction Detail -> real HTTP -> fingerprint-verified isolated MongoDB',async t=>{
 const client=await connect(),db=client.db(name),token=randomUUID(),folder=path.join(local,name);let owned=false,app,web,mounted,auth,route,writer,ciWriter,fixture,originalHash,cookie;const nativeFetch=globalThis.fetch,traffic=[],passed=[];
 const scoped={options:client.options,startSession:()=>client.startSession(),db:n=>{assert.equal(n,name);return db;}},args={client:scoped,databaseName:name};
 const mutable=['physical_accounts','allocations','allocation_hierarchy_control','allocation_policy_versions','allocation_policy_state','financial_transactions','physical_account_balances','physical_account_ledgers','allocation_balances','allocation_ledgers','physical_account_audits','allocation_audits','allocation_policy_audits','allocation_admin_requests'];
 const digest=value=>createHash('sha256').update(BSON.EJSON.stringify(value,null,0,{relaxed:false})).digest('hex');
 const fingerprint=async()=>digest(await Promise.all(mutable.map(async collection=>[collection,await db.collection(collection).find({}).sort({_id:1}).toArray()])));
 const own=async()=>{const marker=await db.collection('_co06_ownership').findOne({_id:'OWNED'});assert.equal(marker?.token,token);assert.equal(marker.kind,'synthetic-mounted-cash-out-only');};
 const immutable=async()=>digest([await db.collection('financial_transactions').findOne({_id:fixture.original._id}),await db.collection('physical_account_ledgers').find({transactionId:fixture.original._id}).toArray(),await db.collection('allocation_ledgers').find({transactionId:fixture.original._id}).toArray(),await db.collection('allocation_policy_versions').find().toArray()]);
 const origin='http://127.0.0.1:4195',base='http://127.0.0.1:4194';let at=new Date('2027-01-10T04:00:00Z'),cutoff=new Date('2027-02-01');const timings=[];let afterCommit=null,ledgerFault=null,lastReceipt=null,malformNext=false,sourceReadFailure=false;
 const wait=async predicate=>{for(let n=0;n<200;n++){await settle();if(predicate())return;}throw Error('Mounted frontend state unavailable');};
 let principal;
 async function reset(options={}){
  await unmount();sessionStorage.clear();afterCommit=null;ledgerFault=null;lastReceipt=null;malformNext=false;sourceReadFailure=false;at=new Date('2027-01-10T04:00:00Z');cutoff=new Date('2027-02-01');await own();for(const collection of mutable)await db.collection(collection).deleteMany({});
  fixture=co04Fixture({actorId:principal._id,...options});for(const [collection,rows] of Object.entries(fixture.data))if(rows.length)await db.collection(collection).insertMany(rows);
  writer=new CashOutRevisionService({...args,enabled:true,now:()=>at});await writer.initialize();ciWriter=new CashInRevisionService({...args,enabled:false,now:()=>at});await ciWriter.initialize();originalHash=await immutable();
 }
 async function login(role='ADMIN'){
  const response=await nativeFetch(base+'/api/v1/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:role.toLowerCase()+'@co06.example.invalid',password:'Synthetic-CO06-Only-123!'})});assert.equal(response.status,200);cookie=response.headers.get('set-cookie').split(';')[0];
  const me=await nativeFetch(base+'/api/v1/auth/me',{headers:{cookie}});assert.equal(me.status,200);const data=await me.json();auth=Vue.reactive({isAuthenticated:true,user:data.user,sessionEpoch:1,invalidateSession(){this.sessionEpoch++;this.isAuthenticated=false;this.user=null;}});
 }
 const router={replace:async()=>{}};
 const input=compile('../src/components/ui/AppRupiahInput.vue',{vue:Vue,'../../utils/rupiah-input.js':edits});
 function mount(id=String(fixture.original._id)){
  route=Vue.reactive({params:{id},fullPath:'/transactions/'+id});
  const shared={vue:Vue,'@headlessui/vue':Headless,'vue-router':{useRoute:()=>route,useRouter:()=>router},'../../stores/auth.js':{useAuthStore:()=>auth},'../ui/AppRupiahInput.vue':{default:input},'../../services/api.js':apiClient,'../../utils/money.js':money,'../../utils/transaction-history.js':historyText};
  const co=compile('../src/components/transactions/CashOutRevisionActions.vue',{...shared,'../../services/cash-out-revision.js':coClient,'../../services/cash-out-revision-recovery.js':coRecovery});
  const ci=compile('../src/components/transactions/CashInRevisionActions.vue',{...shared,'../../services/cash-in-revision.js':ciClient,'../../services/cash-in-revision-recovery.js':ciRecovery});
  const page=compile('../src/views/FinancialTransactionDetailView.vue',{vue:Vue,'lucide-vue-next':Icons,'vue-router':{useRoute:()=>route,useRouter:()=>router},'../stores/auth.js':{useAuthStore:()=>auth},'../services/api.js':apiClient,'../services/financial-transactions.js':financialClient,'../components/transactions/CashInRevisionActions.vue':{default:ci},'../components/transactions/CashOutRevisionActions.vue':{default:co},'../utils/money.js':money,'../utils/transaction-history.js':historyText,'../utils/transaction-detail.js':detailText});
  const host=document.createElement('div');host.id='co06-root';document.body.append(host);mounted=Vue.createApp(page);
  mounted.component('RouterLink',{props:['to'],setup:(p,{slots})=>()=>Vue.h('a',{href:'/transactions/'+(p.to.params?.id??''),onClick:event=>{if(p.to.params?.id){event.preventDefault();route.params.id=p.to.params.id;route.fullPath='/transactions/'+p.to.params.id;}}},slots.default?.())});mounted.mount(host);
 }
 async function unmount(){mounted?.unmount();mounted=null;document.getElementById('co06-root')?.remove();await settle();}
 async function preview(amount){
  await wait(()=>!!button(amount===null?'Reverse Transaction':'Correct Transaction'));button(amount===null?'Reverse Transaction':'Correct Transaction').click();await settle();
  if(amount!==null)await fill('#co-revision-amount',String(amount));await fill('#co-revision-reason','CO06 synthetic acceptance');button('Tinjau dampak').click();
 }
 const financialPosts=()=>traffic.filter(x=>x.method==='POST'&&!x.path.endsWith('/preview'));
 async function success(amount){
  const before=await immutable();mount();await preview(amount);await wait(()=>!!button(amount===null?'Konfirmasi full reversal':'Konfirmasi correction'));
  assert.ok(document.body.textContent.includes('1. Reversal IN'));if(amount!==null)assert.ok(document.body.textContent.includes('2. Replacement OUT'));
  const count=financialPosts().length;button(amount===null?'Konfirmasi full reversal':'Konfirmasi correction').click();await wait(()=>!!document.querySelector('.co-revision-ledger-proof')&&document.body.textContent.includes(amount===null?'REVERSED':'CORRECTED'));
  assert.equal(financialPosts().length,count+1);assert.equal(await immutable(),before);
  const expected=1500-(amount??0),p=await db.collection('physical_account_balances').findOne({accountId:fixture.accountId}),a=await db.collection('allocation_balances').findOne({allocationId:fixture.allocationId});assert.equal(p.balance,expected);assert.equal(a.balance,expected);
  for(const [collection,owner] of [['physical_account_ledgers','accountId'],['allocation_ledgers','allocationId']]){const rows=await db.collection(collection).find({[owner]:fixture[owner]}).sort({sequence:1}).toArray();let balance=0n;for(const [index,row] of rows.entries()){assert.equal(row.sequence,index+1);assert.equal(BigInt(row.balanceBefore),balance);balance+=(row.direction==='IN'?1n:-1n)*BigInt(row.amount);assert.equal(BigInt(row.balanceAfter),balance);}assert.equal(balance,BigInt(expected));}
  const flow=await nativeFetch(base+'/api/v1/reports/cash-flow?month=2027-01',{headers:{cookie}});assert.equal(flow.status,200);const dto=await flow.json();assert.equal(dto.totals.netCashOut,(amount??0)-1000);assert.equal(dto.totals.netCashIn,0);
 }
 async function check(label,run){let failed=false;await t.test(label,async()=>{try{await run();passed.push(label);}catch(error){failed=true;throw error;}});if(failed)throw Error('Stopped after mounted integration failure');}
 try{
  assert.deepEqual((await client.db('admin').admin().listDatabases({nameOnly:true,filter:{name}})).databases,[]);await fs.mkdir(folder,{mode:0o700});
  await db.collection('_co06_ownership').insertOne({_id:'OWNED',token,kind:'synthetic-mounted-cash-out-only'});owned=true;
  for(const spec of REVISION_INDEXES){const {collection,key,name,...opts}=spec;await db.collection(collection).createIndex(key,{name,unique:true,...opts});}
  const users=new UserRepository(args),sessions=new AuthSessionRepository(args),accounts=new AccountRepository(args);await users.ensureIndexes();await sessions.ensureIndexes();await accounts.ensureIndexes();
  for(const role of ['ADMIN','ADMIN2','FINANCE','VIEWER']){const u=await users.create({input:{email:role.toLowerCase()+'@co06.example.invalid',password:'Synthetic-CO06-Only-123!',role:role==='ADMIN2'?'ADMIN':role},actorId:new ObjectId()});if(role==='ADMIN')principal=u;}
  await reset();
  const delegate={get enabled(){return writer.enabled;},get ready(){return writer.ready;},authorize:user=>writer.authorize(user),preview:q=>writer.preview(q),execute:q=>writer.execute(q)};
  const ciDelegate={get enabled(){return ciWriter.enabled;},get ready(){return ciWriter.ready;},authorize:user=>ciWriter.authorize(user),preview:q=>ciWriter.preview(q),execute:q=>ciWriter.execute(q)};
  const readArgs={...args,now:()=>cutoff},reads=new FinancialTransactionReadRepository(args),flow=new CashFlowReadRepository(readArgs),accountMovements=new AccountMovementReadRepository(readArgs),allocationMovements=new AllocationMovementReadRepository(readArgs),cashOutSummary=new CashOutSummaryReadRepository(readArgs),accountBalanceReport=new AccountBalanceReadRepository(readArgs),allocationReport=new AllocationReportReadRepository(readArgs),dashboard=new DashboardReadRepository(readArgs);
  const reportExports=new ReportExportService({cashFlow:flow,accountMovements,allocationMovements,cashOutSummary,accountBalanceReport,allocationReport,now:()=>cutoff});
  const clock=service=>{const col=service.transactions.transactions,insert=col.insertOne;col.insertOne=function(record,options){record.postedAt=new Date(at);return insert.call(this,record,options);};return service;};
  const cashIn=clock(new CashInPostingService(args)),cashOut=clock(new CashOutPostingService(args)),reallocation=clock(new AllocationReallocationPostingService(args)),bookTransfers=clock(new BookTransferPostingService(args));
  app=createApp({accounts,financialReads:reads,cashOutRevisions:delegate,cashInRevisions:ciDelegate,cashFlow:flow,accountMovements,allocationMovements,cashOutSummary,accountBalanceReport,allocationReport,dashboard,reportExports,financialPostings:{cashIn,cashOut,reallocation},bookTransfers,auth:{users,sessions,authConfig:{jwtSecret:randomUUID()+randomUUID(),cookieName:'co06_synthetic',allowedOrigin:origin,sessionSeconds:3600,secureCookie:false}}});
  const lost=new Set();app.addHook('onSend',async(req,reply,payload)=>{
   if(req.method==='POST'&&reply.statusCode===200&&req.url.includes('/cash-out/')&&!req.url.endsWith('/preview')&&afterCommit){const callback=afterCommit;afterCommit=null;await callback(JSON.parse(payload).data);}
   if(req.method==='POST'&&reply.statusCode===200&&lost.delete(req.body?.idempotencyKey))reply.raw.destroy();return payload;
  });
  await app.listen({host:'127.0.0.1',port:4194});await login();
  let loseNext=false;
  globalThis.fetch=async(url,options={})=>{
   assert.equal(typeof url,'string');assert.ok(url.startsWith('/api/v1/'));const row={path:url,method:options.method??'GET',...(options.body?{body:JSON.parse(options.body)}:{})};traffic.push(row);
   if(loseNext&&row.method==='POST'&&!url.endsWith('/preview')){loseNext=false;lost.add(row.body.idempotencyKey);}
   const begin=performance.now();let response=await nativeFetch(base+url,{...options,headers:{...options.headers,cookie,origin}});timings.push({path:url,method:row.method,status:response.status,ms:performance.now()-begin});
   if(row.method==='POST'&&response.ok&&url.includes('/cash-out/')&&!url.endsWith('/preview')){lastReceipt=(await response.clone().json()).data;if(malformNext){malformNext=false;return Response.json({data:{...lastReceipt,netChange:123456}});}}
   if(sourceReadFailure&&lastReceipt&&url==='/api/v1/transactions/'+lastReceipt.originalTransactionId)return Response.json({error:{code:'INTERNAL_ERROR',message:'Synthetic source read failure'}},{status:500});
   if(ledgerFault&&lastReceipt&&url.endsWith('/ledger')&&[lastReceipt.reversalTransactionId,lastReceipt.replacementTransactionId].some(id=>id&&url.includes(id))){
    if(ledgerFault==='unavailable')return Response.json({error:{code:'INTERNAL_ERROR',message:'Synthetic ledger read failure'}},{status:500});
    const dto=await response.json(),r=dto.ledger.physicalLedger[0],a=dto.ledger.allocationLedger[0];
    if(ledgerFault==='missing')dto.ledger.physicalLedger=[];
    if(ledgerFault==='duplicate')dto.ledger.allocationLedger.push({...a});
    if(ledgerFault==='owner')a.allocationId=String(co04id(801));
    if(ledgerFault==='direction')r.direction=r.direction==='IN'?'OUT':'IN';
    if(ledgerFault==='identity')dto.ledger.transactionId=String(fixture.original._id);
    if(ledgerFault==='transition')r.balanceAfter--;
    if(ledgerFault==='type')a.transactionType='ALLOCATION_REALLOCATION';
    return Response.json(dto);
   }
   return response;
  };
  const json=async(url,body,expected)=>{const begin=performance.now(),response=await nativeFetch(base+url,{method:body===undefined?'GET':'POST',headers:{cookie,origin,...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=response.status===204?null:await response.json();assert.ok(expected?response.status===expected:[200,201,204].includes(response.status),JSON.stringify(data));timings.push({path:url,method:body===undefined?'GET':'POST',status:response.status,ms:performance.now()-begin});return data;};
  const expense=(amount,accountId=fixture.accountId,allocationId=fixture.allocationId)=>json('/api/v1/transactions/cash-out',{accountId:String(accountId),allocationId:String(allocationId),amount,transactionAt:'2026-11-01T03:00:00.000Z',description:'CO06 ordinary expense',idempotencyKey:randomUUID()});
  const income=(amount,accountId=fixture.accountId)=>json('/api/v1/transactions/cash-in',{accountId:String(accountId),amount,origin:'MANUAL',transactionAt:'2026-11-01T03:00:00.000Z',description:'CO06 ordinary funding',idempotencyKey:randomUUID()});
  const txId=value=>value.data?.transactionId??value.data?.id??value.transaction?.id;
  const revision=(amount=null,sourceId=String(fixture.original._id),idempotencyKey=randomUUID())=>({sourceId,operation:amount===null?'REVERSE_CASH_OUT':'CORRECT_CASH_OUT',reason:'CO06 financial acceptance',...(amount===null?{}:{correctedAmount:amount}),idempotencyKey});
  const coKey=`zhr-finance:pending-cash-out-revision:v1:`;
  async function reconcile(){
   for(const [collection,guardName,owner,counter] of [['physical_account_ledgers','physical_account_balances','accountId','version'],['allocation_ledgers','allocation_balances','allocationId','sequence']]){
    for(const guard of await db.collection(guardName).find().toArray()){
     let balance=0n;const rows=await db.collection(collection).find({[owner]:guard[owner]}).sort({sequence:1}).toArray();
     for(const [index,row] of rows.entries()){assert.equal(row.sequence,index+1);assert.equal(BigInt(row.balanceBefore),balance);balance+=(row.direction==='IN'?1n:-1n)*BigInt(row.amount);assert.equal(BigInt(row.balanceAfter),balance);assert.ok(balance>=0n);}
     assert.equal(BigInt(guard.balance),balance);assert.equal(guard[counter],rows.length);
    }
   }
  }
  async function expectImmutable(){assert.equal(await immutable(),originalHash);assert.equal((await db.collection('financial_transactions').findOne({_id:fixture.original._id})).status,'POSTED');assert.equal((await db.collection('allocation_hierarchy_control').findOne({_id:'GLOBAL'})).revision,1);}
  async function assertCsv(month,net,filter=''){
   for(const [report,query,version] of [['cash-flow','month='+month,'3'],['account-balances','','1'],['account-movements',`month=${month}&accountId=${fixture.accountId}`,'3'],['allocations','','1'],['allocation-movements',`month=${month}&allocationId=${fixture.allocationId}`,'3'],['cash-out-summary','month='+month+filter,'2']]){
    const response=await nativeFetch(base+`/api/v1/reports/${report}/export.csv?${query}`,{headers:{cookie,origin}});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.ok(response.headers.get('content-disposition').includes('attachment'));
    const bytes=Buffer.from(await response.arrayBuffer());assert.deepEqual([...bytes.subarray(0,3)],[239,187,191]);const body=bytes.toString('utf8');assert.ok(body.includes('"schemaVersion","'+version+'"'),report+' schema');
    const rows=parseCsv(bytes),header=rows[0],data=await json(`/api/v1/reports/${report}?${query}`);assert.ok(rows.every(row=>row.length===header.length));
    for(const row of rows.filter(row=>row[0]==='SUMMARY')){const value=row[1].split('.').reduce((current,key)=>current?.[key],data);assert.equal(row[2],String(value),report+' '+row[1]);}
    const details=rows.filter(row=>row[0]==='DETAIL'),sum=column=>details.reduce((total,row)=>total+(row[header.indexOf(column)]?BigInt(row[header.indexOf(column)]):0n),0n);
    if(report==='cash-flow')assert.equal(sum('netCashOut'),BigInt(data.totals.netCashOut));
    if(report==='cash-out-summary')assert.equal(sum('leafCashOutRupiah'),BigInt(data.totals.totalCashOut));
    if(report==='account-balances')assert.equal(sum('balance'),BigInt(data.totalBalance));
    if(report==='allocations')assert.equal(sum('leafBalanceRupiah'),BigInt(data.totalLeafBalance));
    if(['account-movements','allocation-movements'].includes(report)){const movement=details.reduce((total,row)=>total+(row[header.indexOf('direction')]==='IN'?1n:-1n)*BigInt(row[header.indexOf('amount')]),0n);assert.equal(movement,BigInt(data.totals[report==='account-movements'?'netAccountMovement':'netAllocationMovement']));}
    if(['cash-flow','cash-out-summary'].includes(report))assert.ok(body.includes('"totals.netCashOut","'+net+'"'),report+' net');
   }
  }
  for(const amount of [null,900])await check(`Receipt ledger is the committed operation, after intervening expense: C=${amount}`,async()=>{
   await reset();const immutableBefore=await immutable();mount();await preview(amount);await wait(()=>!!button(amount===null?'Konfirmasi full reversal':'Konfirmasi correction'));
   const expected=1500-(amount??0);afterCommit=async value=>{assert.equal(value.originalAmount,1000);await expense(7);};const count=financialPosts().length;
   button(amount===null?'Konfirmasi full reversal':'Konfirmasi correction').click();await wait(()=>!!document.querySelector('.co-revision-ledger-proof'));
   const actual=await db.collection('physical_account_balances').findOne({accountId:fixture.accountId});assert.equal(actual.balance,expected-7);
   assert.ok(document.querySelector('.co-revision-ledger-proof').textContent.includes(money.formatRupiah(expected)));assert.ok(!document.querySelector('.co-revision-ledger-proof').textContent.includes(money.formatRupiah(expected-7)));
   assert.equal(financialPosts().length,count+1);assert.equal(await immutable(),immutableBefore);await reconcile();await expectImmutable();
  });
  await check('Replay after further activity and service recreation retains operation ledger context',async()=>{
   await reset();const q=revision(900),before=await immutable();await coClient.postCashOutRevision(q);await expense(9);
   writer=new CashOutRevisionService({...args,enabled:true,now:()=>at});await writer.initialize();
   const r=coRecovery.createCashOutRevisionRecovery({userId:String(principal._id),storage:sessionStorage,post:coClient.postCashOutRevision});assert.equal(r.prepare(q),true);mount();await wait(()=>!!document.querySelector('.co-revision-warning button')&&!document.querySelector('.co-revision-warning button').disabled);
   document.querySelector('.co-revision-warning button').click();await wait(()=>document.body.textContent.includes('idempotent replay')&&!!document.querySelector('.co-revision-ledger-proof'));
   assert.ok(document.querySelector('.co-revision-ledger-proof').textContent.includes('Rp600'));assert.equal((await db.collection('physical_account_balances').findOne({accountId:fixture.accountId})).balance,591);
   assert.equal(await db.collection('financial_transactions').countDocuments({reversesTransactionId:fixture.original._id}),1);assert.equal(await immutable(),before);await reconcile();
  });
  for(const mode of ['missing','duplicate','owner','direction','identity','transition','type','unavailable'])await check('Committed receipt survives rejected ledger enrichment: '+mode,async()=>{
   await reset();ledgerFault=mode;mount();await preview(900);await wait(()=>!!button('Konfirmasi correction'));const count=financialPosts().length;
   button('Konfirmasi correction').click();await wait(()=>!!button('Muat ulang bukti ledger'));assert.ok(document.querySelector('.co-revision-receipt'));assert.equal(document.querySelector('.co-revision-ledger-proof'),null);assert.ok(document.body.textContent.includes('Operasi sudah terkonfirmasi'));
   ledgerFault=null;button('Muat ulang bukti ledger').click();await wait(()=>!!document.querySelector('.co-revision-ledger-proof'));assert.equal(financialPosts().length,count+1);assert.equal(await db.collection('financial_transactions').countDocuments({reversesTransactionId:fixture.original._id}),1);await reconcile();await expectImmutable();
  });
  await check('Malformed successful POST after actual commit stays unresolved until explicit identical-key recovery',async()=>{
   await reset();mount();await preview(900);await wait(()=>!!button('Konfirmasi correction'));malformNext=true;button('Konfirmasi correction').click();await wait(()=>!!button('Retry percobaan yang sama'));
   const saved=Object.entries(sessionStorage),first=financialPosts().at(-1);assert.equal(await db.collection('financial_transactions').countDocuments({reversesTransactionId:fixture.original._id}),1);
   await unmount();mount();await wait(()=>!!button('Retry percobaan yang sama')&&!button('Retry percobaan yang sama').disabled);assert.deepEqual(Object.entries(sessionStorage),saved);button('Retry percobaan yang sama').click();await wait(()=>document.body.textContent.includes('idempotent replay'));
   assert.deepEqual(financialPosts().at(-1),first);assert.equal(sessionStorage.length,0);await reconcile();await expectImmutable();
  });
  await check('Actual logout/login and different ACTIVE ADMIN isolate a committed unknown attempt',async()=>{
   await reset();mount();await preview(900);await wait(()=>!!button('Konfirmasi correction'));loseNext=true;button('Konfirmasi correction').click();await wait(()=>!!button('Retry percobaan yang sama'));const saved=Object.entries(sessionStorage),count=financialPosts().length;
   await unmount();await json('/api/v1/auth/logout',{},204);await login('ADMIN2');mount();await wait(()=>document.body.textContent.includes('Transaction Information'));assert.equal(document.querySelector('.co-revision-warning'),null);assert.deepEqual(Object.entries(sessionStorage),saved);assert.equal(financialPosts().length,count);
   await unmount();await json('/api/v1/auth/logout',{},204);await login();mount();await wait(()=>!!button('Retry percobaan yang sama')&&!button('Retry percobaan yang sama').disabled);assert.equal(financialPosts().length,count);button('Retry percobaan yang sama').click();await wait(()=>document.body.textContent.includes('idempotent replay'));await reconcile();await expectImmutable();
  });
  await check('Simultaneous CI and CO pending intents recover independently with real committed roots',async()=>{
   await reset();ciWriter=new CashInRevisionService({...args,enabled:true,now:()=>at});await ciWriter.initialize();
   const ciIntent={sourceId:String(fixture.funding._id),operation:'CORRECT_CASH_IN',reason:'CO06 CI coexistence',correctedAmount:1400,idempotencyKey:randomUUID()},coIntent=revision(900);
   const ci=ciRecovery.createRevisionRecovery({userId:String(principal._id),storage:sessionStorage,post:ciClient.postCashInRevision}),co=coRecovery.createCashOutRevisionRecovery({userId:String(principal._id),storage:sessionStorage,post:coClient.postCashOutRevision});
   assert.equal(ci.prepare(ciIntent),true);loseNext=true;await ci.send();assert.equal(ci.state.uncertain,true);assert.equal(co.prepare(coIntent),true);loseNext=true;await co.send();assert.equal(co.state.uncertain,true);
   const ciName='zhr-finance:pending-cash-in-revision:v1:'+principal._id,ciStored=sessionStorage.getItem(ciName);assert.ok(ciStored&&sessionStorage.getItem(coKey+principal._id));const count=financialPosts().length;
   mount();await wait(()=>!!document.querySelector('.co-revision-warning button')&&!document.querySelector('.co-revision-warning button').disabled);assert.ok(document.querySelector('.revision-warning'));assert.equal(financialPosts().length,count);
   document.querySelector('.co-revision-warning button').click();await wait(()=>!!document.querySelector('.co-revision-receipt'));assert.equal(sessionStorage.getItem(ciName),ciStored);assert.equal(sessionStorage.getItem(coKey+principal._id),null);
   route.params.id=String(fixture.funding._id);route.fullPath='/transactions/'+fixture.funding._id;await wait(()=>!!document.querySelector('.revision-warning button')&&!document.querySelector('.revision-warning button').disabled);document.querySelector('.revision-warning button').click();await wait(()=>!!document.querySelector('.revision-receipt'));
   assert.equal(sessionStorage.length,0);assert.equal(await db.collection('financial_transactions').countDocuments({type:'CASH_IN_REVERSAL'}),1);assert.equal(await db.collection('financial_transactions').countDocuments({type:'CASH_OUT_REVERSAL'}),1);await reconcile();await expectImmutable();
  });
  await check('Unready writer fails closed after previously available mounted Detail; existing reads stay available',async()=>{
   await reset();mount();await wait(()=>!!button('Correct Transaction'));await db.collection('financial_transactions').dropIndex('uq_cash_in_revision_source');const before=await fingerprint();await preview(900);await wait(()=>document.body.textContent.includes('belum siap'));assert.equal(button('Konfirmasi correction'),undefined);assert.equal(await fingerprint(),before);
   const d=await json('/api/v1/transactions/'+fixture.original._id);assert.equal(d.capabilities.cashOutRevision.available,false);
   const spec=REVISION_INDEXES.find(s=>s.name==='uq_cash_in_revision_source');await db.collection(spec.collection).createIndex(spec.key,{name:spec.name,unique:true,partialFilterExpression:spec.partialFilterExpression});await writer.initialize();
  });
  await check('HTTP invalid/same/unsafe correction amounts reject without committed state changes',async()=>{
   await reset();for(const amount of [0,-1,1.5,Number.MAX_SAFE_INTEGER+1,1000]){const before=await fingerprint(),response=await json(`/api/v1/transactions/${fixture.original._id}/cash-out/correction`,{reason:'CO06 rejection',correctedAmount:amount,idempotencyKey:randomUUID()},400);assert.equal(response.error.code,'VALIDATION_ERROR');assert.equal(await fingerprint(),before);}
  });
  await check('Mixed real HTTP posting, CI revisions, transfer, reallocation, policy activation and rename reconcile per owner',async()=>{
   await reset();ciWriter=new CashInRevisionService({...args,enabled:true,now:()=>at});await ciWriter.initialize();
   const ci=await income(200),ciId=txId(ci);assert.match(ciId,/^[a-f0-9]{24}$/);
   const correction=await ciClient.postCashInRevision({sourceId:ciId,operation:'CORRECT_CASH_IN',reason:'CO06 mixed CI correction',correctedAmount:180,idempotencyKey:randomUUID()});
   await ciClient.postCashInRevision({sourceId:correction.replacementTransactionId,operation:'REVERSE_CASH_IN',reason:'CO06 mixed CI reversal',idempotencyKey:randomUUID()});await expense(50);
   await json('/api/v1/transactions/book-transfers',{sourceAccountId:String(fixture.accountId),destinationAccountId:String(co04id(401)),amount:40,idempotencyKey:randomUUID()});
   await json('/api/v1/transactions/reallocation',{sourceAllocationId:String(fixture.allocationId),destinationAllocationId:String(co04id(801)),amount:30,transactionAt:'2026-11-01T03:00:00.000Z',description:'CO06 internal allocation movement',idempotencyKey:randomUUID()});
   const oldPolicy=await db.collection('allocation_policy_versions').findOne({_id:fixture.policyId}),oldHash=digest(oldPolicy),hierarchy=new AllocationRepository(args);
   await cashIn.policies.createVersion({input:{name:'CO06 policy v2',shares:[{allocationId:fixture.group,basisPoints:10000},{allocationId:fixture.allocationId,basisPoints:5000},{allocationId:co04id(801),basisPoints:5000}]},actorId:principal._id});await cashIn.policies.activateVersion({version:2,actorId:principal._id});
   const node=await db.collection('allocations').findOne({_id:fixture.allocationId});await hierarchy.updateMetadata({allocationId:fixture.allocationId,changes:{name:'CO06 renamed LEAF'},expectedHierarchyRevision:1,expectedNodeVersion:node.version,actorId:principal._id});assert.equal(digest(await db.collection('allocation_policy_versions').findOne({_id:fixture.policyId})),oldHash);
   originalHash=await immutable();await coClient.postCashOutRevision(revision(900));await income(100,co04id(401));await expense(20,co04id(401),co04id(801));await expectImmutable();await reconcile();
   const expected=[['physical_account_balances','accountId',fixture.accountId,510],['physical_account_balances','accountId',co04id(401),120],['allocation_balances','allocationId',fixture.allocationId,570],['allocation_balances','allocationId',co04id(801),60]];
   for(const [collection,key,id,amount] of expected)assert.equal((await db.collection(collection).findOne({[key]:id})).balance,amount);
   const flow=await json('/api/v1/reports/cash-flow?month=2027-01');assert.equal(flow.totals.ordinaryCashIn.amount,300);assert.equal(flow.totals.netCashIn,100);assert.equal(flow.totals.cashOut.amount,970);assert.equal(flow.totals.ordinaryCashOut.amount,70);assert.equal(flow.totals.replacementDebits.amount,900);assert.equal(flow.totals.reversalCredits.amount,1000);assert.equal(flow.totals.netCashOut,-30);assert.equal(flow.totals.netExternalMovement,130);assert.equal(flow.totals.bookTransfer.amount,40);assert.equal(flow.totals.allocationReallocation.amount,30);assert.equal(flow.daily.reduce((s,d)=>s+BigInt(d.netCashOut),0n),-30n);
   const dash=await json('/api/v1/dashboard/overview?month=2027-01');assert.equal(dash.netCashOut,-30);assert.equal(dash.grossCashOut.amount,970);assert.equal(dash.activity.find(row=>row.type==='CASH_OUT').amount,970);
   const summary=await json('/api/v1/reports/cash-out-summary?month=2027-01');assert.equal(summary.totals.totalCashOut,970);assert.equal(summary.totals.netCashOut,-30);assert.equal(summary.totals.uniqueTransactionCount,3);assert.equal(summary.totals.reversalTransactionCount,1);assert.equal(summary.totals.activityTransactionCount,4);
   const leaves=summary.nodes.filter(n=>n.nodeKind==='LEAF');assert.equal(leaves.reduce((s,n)=>s+BigInt(n.totalCashOut),0n),970n);assert.equal(summary.nodes.find(n=>n.nodeKind==='GROUP').totalCashOut,970);for(const n of leaves)assert.equal(n.shareOfFilteredTotalBps,Number((BigInt(n.totalCashOut)*10000n+485n)/970n));
   assert.equal(summary.chartNodeIds.length,1);assert.equal(summary.chartNodeIds[0],String(fixture.group));
   const filtered=await json(`/api/v1/reports/cash-out-summary?month=2027-01&accountId=${co04id(401)}`);assert.equal(filtered.totals.totalCashOut,20);assert.equal(filtered.totals.netCashOut,20);
   let cursor,rows=[];do{const page=await json(`/api/v1/reports/cash-out-summary/transactions?month=2027-01&limit=1${cursor?'&cursor='+cursor:''}`);assert.equal(page.totals.totalCashOut,970);rows.push(...page.rows);cursor=page.pagination.nextCursor;}while(cursor);assert.equal(rows.length,4);assert.equal(new Set(rows.map(r=>r.transactionId)).size,4);assert.equal(rows.reduce((s,r)=>s+(r.direction==='IN'?-1n:1n)*BigInt(r.amount),0n),-30n);
   const pa=await json(`/api/v1/reports/account-movements?month=2027-01&accountId=${fixture.accountId}`),la=await json(`/api/v1/reports/allocation-movements?month=2027-01&allocationId=${fixture.allocationId}`);assert.equal(pa.totals.netCashOut,-50);assert.equal(la.totals.netCashOut,-50);
   await json('/api/v1/transactions?type=CASH_OUT_REVERSAL');await json('/api/v1/transactions/'+fixture.original._id);await assertCsv('2027-01',-30);await expectImmutable();
  });
  for(const sameMonth of [false,true])await check('WIB boundary, cutoff, gross percentages, zero/negative net and six CSV schemas: sameMonth='+sameMonth,async()=>{
   await reset({sourceAt:new Date(sameMonth?'2026-12-31T17:00:00.000Z':'2026-12-31T16:59:59.999Z')});at=new Date('2026-12-31T17:00:00.000Z');
   const before=await json('/api/v1/reports/cash-flow?month=2026-12');await coClient.postCashOutRevision(revision());const after=await json('/api/v1/reports/cash-flow?month=2026-12');assert.deepEqual(after.totals,before.totals);
   const expected=sameMonth?0:-1000,flow=await json('/api/v1/reports/cash-flow?month=2027-01'),summary=await json('/api/v1/reports/cash-out-summary?month=2027-01');assert.equal(flow.totals.netCashOut,expected);assert.equal(flow.totals.netCashIn,0);assert.equal(summary.totals.netCashOut,expected);assert.equal(summary.totals.totalCashOut,sameMonth?1000:0);assert.equal(summary.totals.activityTransactionCount,sameMonth?2:1);
   for(const n of summary.nodes)assert.equal(n.shareOfFilteredTotalBps,sameMonth?n.totalCashOut?10000:0:null);assert.equal(flow.daily.find(d=>d.date==='2027-01-01').netCashOut,expected);
   await assertCsv('2027-01',expected);cutoff=new Date(at);const excluded=await json('/api/v1/reports/cash-flow?month=2027-01');assert.equal(excluded.totals.transactionCount,0);cutoff=new Date(at.getTime()+1);assert.equal((await json('/api/v1/reports/cash-flow?month=2027-01')).totals.netCashOut,expected);await reconcile();await expectImmutable();
  });
  await check('Persisted revisions remain JSON/CSV readable with both writers disabled and non-ACTIVE metadata',async()=>{
   await reset();await coClient.postCashOutRevision(revision());writer=new CashOutRevisionService({...args,enabled:false});ciWriter=new CashInRevisionService({...args,enabled:false});await writer.initialize();await ciWriter.initialize();
   await db.collection('physical_accounts').updateOne({_id:fixture.accountId},{$set:{status:'INACTIVE'}});await db.collection('allocations').updateOne({_id:fixture.allocationId},{$set:{status:'ARCHIVED'}});const before=await fingerprint();
   const detail=await json('/api/v1/transactions/'+fixture.original._id);assert.equal(detail.capabilities.cashOutRevision.available,false);assert.equal(detail.capabilities.cashInRevision.available,false);await assertCsv('2027-01',-1000);
   const q=revision();await json(`/api/v1/transactions/${q.sourceId}/cash-out/reversal`,{reason:q.reason,idempotencyKey:q.idempotencyKey},503);assert.equal(await fingerprint(),before);
  });
  await check('A failed source refresh and receipt enrichment never repeat the confirmed POST',async()=>{
   await reset();mount();await preview(900);await wait(()=>!!button('Konfirmasi correction'));afterCommit=async()=>{sourceReadFailure=true;};const count=financialPosts().length;
   button('Konfirmasi correction').click();await wait(()=>!!button('Muat ulang bukti ledger'));assert.ok(document.querySelector('.co-revision-receipt'));assert.ok(document.body.textContent.includes('Detail transaksi tidak tersedia'));assert.equal(financialPosts().length,count+1);
   sourceReadFailure=false;button('Muat ulang bukti ledger').click();await wait(()=>!!document.querySelector('.co-revision-ledger-proof'));assert.equal(financialPosts().length,count+1);await reconcile();await expectImmutable();
  });
  await check('Unavailable sessionStorage blocks mounted financial actions before dispatch',async()=>{
   await reset();const descriptor=Object.getOwnPropertyDescriptor(window,'sessionStorage'),before=await fingerprint(),count=financialPosts().length;
   Object.defineProperty(window,'sessionStorage',{configurable:true,get(){throw Error('Synthetic storage failure');}});
   try{mount();await wait(()=>document.body.textContent.includes('Recovery lokal tidak dapat divalidasi'));assert.equal(button('Correct Transaction'),undefined);assert.equal(button('Reverse Transaction'),undefined);assert.equal(financialPosts().length,count);assert.equal(await fingerprint(),before);}finally{await unmount();Object.defineProperty(window,'sessionStorage',descriptor);}
  });
  await check('Bounded 63/64-record diagnostic: limit conflict, terminal reversal, readable public anchors',async()=>{
   await reset({amount:100,balance:999900});originalHash=null;const graph=cashOutReadFixture({corrections:31});await db.collection('financial_transactions').deleteOne({_id:fixture.original._id});await db.collection('physical_account_ledgers').deleteOne({transactionId:fixture.original._id});await db.collection('allocation_ledgers').deleteOne({transactionId:fixture.original._id});
   const records=graph.records.map(row=>({...row,postedBy:principal._id,idempotencyKey:randomUUID()})),byId=new Map(records.map(row=>[String(row._id),row]));await db.collection('financial_transactions').insertMany(records);
   for(const [collection,rows] of [['physical_account_ledgers',graph.physical],['allocation_ledgers',graph.allocations]])await db.collection(collection).insertMany(rows.map(row=>({...row,_id:new ObjectId(),createdAt:byId.get(String(row.transactionId)).postedAt,createdBy:principal._id})));
   await db.collection('physical_account_balances').updateOne({accountId:fixture.accountId},{$set:{balance:graph.physical.at(-1).balanceAfter,version:graph.physical.at(-1).sequence}});await db.collection('allocation_balances').updateOne({allocationId:fixture.allocationId},{$set:{balance:graph.allocations.at(-1).balanceAfter,sequence:graph.allocations.at(-1).sequence}});originalHash=await immutable();const before=await fingerprint();
   const oversized=revision(121,String(graph.latest._id));await json(`/api/v1/transactions/${oversized.sourceId}/cash-out/correction`,{reason:oversized.reason,correctedAmount:121,idempotencyKey:oversized.idempotencyKey},409);assert.equal(await fingerprint(),before);assert.equal((await db.collection('financial_transactions').countDocuments({type:{$in:['CASH_OUT','CASH_OUT_REVERSAL']}})),63);
   const q=revision(null,String(graph.latest._id)),begin=performance.now();await coClient.previewCashOutRevision({sourceId:q.sourceId,operation:q.operation,reason:q.reason});timings.push({diagnostic:'63-record terminal preview',ms:performance.now()-begin});
   const start=performance.now(),receipt=await coClient.postCashOutRevision(q);timings.push({diagnostic:'63-to-64 terminal commit',ms:performance.now()-start});assert.equal((await db.collection('financial_transactions').countDocuments({type:{$in:['CASH_OUT','CASH_OUT_REVERSAL']}})),64);
   for(const id of [String(graph.original._id),String(graph.latest._id),receipt.reversalTransactionId]){const begin=performance.now();await json('/api/v1/transactions/'+id);timings.push({diagnostic:'64-record Detail anchor',ms:performance.now()-begin});}await reconcile();await expectImmutable();
  });
  await fs.writeFile(path.join(folder,'acceptance.json'),JSON.stringify({name,passed,frontendRequests:traffic.length,timings,realMountedVue:true,realHttp:true,realMongo:true,browserVisual:false,productionAccess:false},null,2),{mode:0o600});
 }finally{
  globalThis.fetch=nativeFetch;
  try{await unmount();await app?.close();if(owned){await own();const originalsUnchanged=fixture&&originalHash?await immutable()===originalHash:null;await db.dropDatabase();assert.deepEqual((await client.db('admin').admin().listDatabases({nameOnly:true,filter:{name}})).databases,[]);await fs.writeFile(path.join(folder,'completed.json'),JSON.stringify({name,closed:true,originalsUnchanged,ownedDatabaseRemoved:true,productionAccess:false},null,2),{mode:0o600});assert.notEqual(originalsUnchanged,false);}}
  finally{await client.close();}
 }
});
