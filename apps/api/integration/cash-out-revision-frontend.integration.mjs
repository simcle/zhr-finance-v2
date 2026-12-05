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
const name=process.env.ZHR_CO05_TEST_DATABASE;
if(process.env.NODE_ENV!=='test'||!/^zhr_co05_test_[a-f0-9]{32}$/.test(name??'')||process.env.ZHR_CO05_WRITE_APPROVAL!==name||
    ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key=>process.env[key]))throw Error('Explicit fresh isolated CO05 namespace required');
if(![undefined,'false','true'].includes(process.env.ZHR_CO05_MANUAL_REVIEW))throw Error('Invalid manual review mode');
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
test('CO05 mounted Transaction Detail -> real HTTP -> fingerprint-verified isolated MongoDB',async t=>{
 const client=await connect(),db=client.db(name),token=randomUUID(),folder=path.join(local,name);let owned=false,app,web,mounted,auth,route,writer,ciWriter,fixture,originalHash,cookie;const nativeFetch=globalThis.fetch,traffic=[],passed=[];
 const scoped={options:client.options,startSession:()=>client.startSession(),db:n=>{assert.equal(n,name);return db;}},args={client:scoped,databaseName:name};
 const mutable=['physical_accounts','allocations','allocation_hierarchy_control','allocation_policy_versions','allocation_policy_state','financial_transactions','physical_account_balances','physical_account_ledgers','allocation_balances','allocation_ledgers'];
 const digest=value=>createHash('sha256').update(BSON.EJSON.stringify(value,null,0,{relaxed:false})).digest('hex');
 const fingerprint=async()=>digest(await Promise.all(mutable.map(async collection=>[collection,await db.collection(collection).find({}).sort({_id:1}).toArray()])));
 const own=async()=>{const marker=await db.collection('_co05_ownership').findOne({_id:'OWNED'});assert.equal(marker?.token,token);assert.equal(marker.kind,'synthetic-mounted-cash-out-only');};
 const immutable=async()=>digest([await db.collection('financial_transactions').findOne({_id:fixture.original._id}),await db.collection('physical_account_ledgers').find({transactionId:fixture.original._id}).toArray(),await db.collection('allocation_ledgers').find({transactionId:fixture.original._id}).toArray(),await db.collection('allocation_policy_versions').find().toArray()]);
 const origin='http://127.0.0.1:4193',base='http://127.0.0.1:4192',at=new Date('2027-01-10T04:00:00Z');
 const wait=async predicate=>{for(let n=0;n<200;n++){await settle();if(predicate())return;}throw Error('Mounted frontend state unavailable');};
 let principal;
 async function reset(options={}){
  await unmount();sessionStorage.clear();await own();for(const collection of mutable)await db.collection(collection).deleteMany({});
  fixture=co04Fixture({actorId:principal._id,...options});for(const [collection,rows] of Object.entries(fixture.data))if(rows.length)await db.collection(collection).insertMany(rows);
  writer=new CashOutRevisionService({...args,enabled:true,now:()=>at});await writer.initialize();ciWriter=new CashInRevisionService({...args,enabled:false,now:()=>at});await ciWriter.initialize();originalHash=await immutable();
 }
 async function login(role='ADMIN'){
  const response=await nativeFetch(base+'/api/v1/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:role.toLowerCase()+'@co05.example.invalid',password:'Synthetic-CO05-Only-123!'})});assert.equal(response.status,200);cookie=response.headers.get('set-cookie').split(';')[0];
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
  const host=document.createElement('div');host.id='co05-root';document.body.append(host);mounted=Vue.createApp(page);
  mounted.component('RouterLink',{props:['to'],setup:(p,{slots})=>()=>Vue.h('a',{href:'/transactions/'+(p.to.params?.id??''),onClick:event=>{if(p.to.params?.id){event.preventDefault();route.params.id=p.to.params.id;route.fullPath='/transactions/'+p.to.params.id;}}},slots.default?.())});mounted.mount(host);
 }
 async function unmount(){mounted?.unmount();mounted=null;document.getElementById('co05-root')?.remove();await settle();}
 async function preview(amount){
  await wait(()=>!!button(amount===null?'Reverse Transaction':'Correct Transaction'));button(amount===null?'Reverse Transaction':'Correct Transaction').click();await settle();
  if(amount!==null)await fill('#co-revision-amount',String(amount));await fill('#co-revision-reason','CO05 synthetic acceptance');button('Tinjau dampak').click();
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
  await db.collection('_co05_ownership').insertOne({_id:'OWNED',token,kind:'synthetic-mounted-cash-out-only'});owned=true;
  for(const spec of REVISION_INDEXES){const {collection,key,name,...opts}=spec;await db.collection(collection).createIndex(key,{name,unique:true,...opts});}
  const users=new UserRepository(args),sessions=new AuthSessionRepository(args),accounts=new AccountRepository(args);await users.ensureIndexes();await sessions.ensureIndexes();await accounts.ensureIndexes();
  for(const role of ['ADMIN','FINANCE','VIEWER']){const u=await users.create({input:{email:role.toLowerCase()+'@co05.example.invalid',password:'Synthetic-CO05-Only-123!',role},actorId:new ObjectId()});if(role==='ADMIN')principal=u;}
  await reset();
  const delegate={get enabled(){return writer.enabled;},get ready(){return writer.ready;},authorize:user=>writer.authorize(user),preview:q=>writer.preview(q),execute:q=>writer.execute(q)};
  const ciDelegate={get enabled(){return ciWriter.enabled;},get ready(){return ciWriter.ready;},authorize:user=>ciWriter.authorize(user),preview:q=>ciWriter.preview(q),execute:q=>ciWriter.execute(q)};
  const reads=new FinancialTransactionReadRepository(args),flow=new CashFlowReadRepository({...args,now:()=>new Date('2027-02-01')});
  app=createApp({accounts,financialReads:reads,cashOutRevisions:delegate,cashInRevisions:ciDelegate,cashFlow:flow,auth:{users,sessions,authConfig:{jwtSecret:randomUUID()+randomUUID(),cookieName:'co05_synthetic',allowedOrigin:origin,sessionSeconds:3600,secureCookie:false}}});
  const lost=new Set();app.addHook('onSend',async(req,reply,payload)=>{if(req.method==='POST'&&reply.statusCode===200&&lost.delete(req.body?.idempotencyKey))reply.raw.destroy();return payload;});
  await app.listen({host:'127.0.0.1',port:4192});await login();
  let loseNext=false;
  globalThis.fetch=async(url,options={})=>{assert.equal(typeof url,'string');assert.ok(url.startsWith('/api/v1/'));const row={path:url,method:options.method??'GET',...(options.body?{body:JSON.parse(options.body)}:{})};traffic.push(row);if(loseNext&&row.method==='POST'&&!url.endsWith('/preview')){loseNext=false;lost.add(row.body.idempotencyKey);}return nativeFetch(base+url,{...options,headers:{...options.headers,cookie,origin}});};
  await check('Full reversal: mounted preview/confirm/receipt, immutable source and independent balance reconciliation',async()=>{await reset();await success(null);});
  await check('Lower correction: actual credit-first preview and authoritative posted ledger receipt',async()=>{await reset();await success(900);});
  await check('Eligible linked replacement can be selected and revised without new source mutation',async()=>{const link=[...document.querySelectorAll('.co-revision-receipt a')].at(-1);link.click();await wait(()=>!!button('Reverse Transaction'));const count=financialPosts().length;await preview(null);await wait(()=>!!button('Konfirmasi full reversal'));button('Konfirmasi full reversal').click();await wait(()=>document.body.textContent.includes('REVERSED')&&!!document.querySelector('.co-revision-ledger-proof'));assert.equal(financialPosts().length,count+1);assert.equal((await db.collection('physical_account_balances').findOne({accountId:fixture.accountId})).balance,1500);});
  await check('Higher correction: signed negative balance effect and exact final owner balances',async()=>{await reset();await success(1100);});
  await check('Preview is read-only: no transaction/guard/ledger/fence mutation or implicit commit',async()=>{await reset();mount();await wait(()=>!!button('Correct Transaction'));const before=await fingerprint(),count=financialPosts().length;await preview(900);await wait(()=>!!button('Konfirmasi correction'));assert.equal(await fingerprint(),before);assert.equal(financialPosts().length,count);});
  await check('Stale preview commit rejection refreshes source without a second financial request',async()=>{await reset();mount();await preview(1300);await wait(()=>!!button('Konfirmasi correction'));await new CashOutPostingService(args).postCashOut({actorId:principal._id,input:{accountId:fixture.accountId,allocationId:fixture.allocationId,amount:300,transactionAt:new Date('2026-12-03'),description:'Synthetic intervening spend',idempotencyKey:randomUUID()}});const before=await fingerprint(),count=financialPosts().length;button('Konfirmasi correction').click();await wait(()=>document.body.textContent.includes('Saldo Physical Account tidak mencukupi'));assert.equal(financialPosts().length,count+1);assert.equal(await fingerprint(),before);assert.equal(button('Konfirmasi correction'),undefined);});
  await check('Actual lost HTTP success response: reload, frozen intent and explicit identical same-key replay',async()=>{await reset();mount();await preview(900);await wait(()=>!!button('Konfirmasi correction'));loseNext=true;button('Konfirmasi correction').click();await wait(()=>!!button('Retry percobaan yang sama'));const saved=Object.entries(sessionStorage),first=financialPosts().at(-1);await unmount();mount();await wait(()=>!!button('Retry percobaan yang sama')&&!button('Retry percobaan yang sama').disabled);assert.deepEqual(Object.entries(sessionStorage),saved);button('Retry percobaan yang sama').click();await wait(()=>document.body.textContent.includes('idempotent replay')&&!!document.querySelector('.co-revision-ledger-proof'));assert.deepEqual(financialPosts().at(-1),first);assert.equal(await db.collection('financial_transactions').countDocuments({reversesTransactionId:fixture.original._id}),1);assert.equal(await immutable(),originalHash);assert.equal(sessionStorage.length,0);});
  await check('Disabled writer capability preserves Detail and hides Cash Out actions',async()=>{await reset();writer=new CashOutRevisionService({...args,enabled:false});await writer.initialize();const before=await fingerprint();mount();await wait(()=>document.body.textContent.includes('Transaction Information'));assert.equal(button('Correct Transaction'),undefined);assert.equal(button('Reverse Transaction'),undefined);assert.equal(await fingerprint(),before);});
  await check('Both independent capability combinations preserve mounted CI and CO action eligibility',async()=>{
   for(const ci of [false,true])for(const co of [false,true]){
    await reset();writer=new CashOutRevisionService({...args,enabled:co,now:()=>at});ciWriter=new CashInRevisionService({...args,enabled:ci,now:()=>at});await writer.initialize();await ciWriter.initialize();
    const response=await nativeFetch(base+'/api/v1/transactions/'+fixture.original._id,{headers:{cookie}}),body=await response.json();assert.equal(body.capabilities.cashInRevision.available,ci);assert.equal(body.capabilities.cashOutRevision.available,co);
    mount();await wait(()=>document.body.textContent.includes('Transaction Information'));assert.equal(!!button('Correct Transaction'),co);await unmount();mount(String(fixture.funding._id));await wait(()=>document.body.textContent.includes('Transaction Information'));assert.equal(!!button('Correct Transaction'),ci);await unmount();
   }
  });
  await check('Actual FINANCE/VIEWER sessions read Detail without actions or ADMIN pending intent',async()=>{await reset();for(const role of ['FINANCE','VIEWER']){await unmount();await login(role);mount();await wait(()=>document.body.textContent.includes('Transaction Information'));assert.equal(button('Correct Transaction'),undefined);assert.equal(document.querySelector('.co-revision-warning'),null);}await unmount();await login();});
  await check('Valid 31-correction chain receives real HTTP limit conflict with no financial or fence changes',async()=>{
   await reset({amount:100,balance:999900});originalHash=null;const graph=cashOutReadFixture({corrections:31});await db.collection('financial_transactions').deleteOne({_id:fixture.original._id});await db.collection('physical_account_ledgers').deleteOne({transactionId:fixture.original._id});await db.collection('allocation_ledgers').deleteOne({transactionId:fixture.original._id});
   const records=graph.records.map(row=>({...row,postedBy:principal._id,idempotencyKey:randomUUID()})),byId=new Map(records.map(row=>[String(row._id),row]));
   await db.collection('financial_transactions').insertMany(records);for(const [collection,rows] of [['physical_account_ledgers',graph.physical],['allocation_ledgers',graph.allocations]])await db.collection(collection).insertMany(rows.map(row=>({...row,_id:new ObjectId(),createdAt:byId.get(String(row.transactionId)).postedAt,createdBy:principal._id})));
   await db.collection('physical_account_balances').updateOne({accountId:fixture.accountId},{$set:{balance:graph.physical.at(-1).balanceAfter,version:graph.physical.at(-1).sequence}});await db.collection('allocation_balances').updateOne({allocationId:fixture.allocationId},{$set:{balance:graph.allocations.at(-1).balanceAfter,sequence:graph.allocations.at(-1).sequence}});
   originalHash=await immutable();const before=await fingerprint(),count=financialPosts().length;mount(String(graph.latest._id));await preview(121);await wait(()=>document.body.textContent.includes('Batas riwayat revisi'));assert.equal(button('Konfirmasi correction'),undefined);assert.equal(financialPosts().length,count);assert.equal(await fingerprint(),before);
  });
  await fs.writeFile(path.join(folder,'functional.json'),JSON.stringify({name,passed,applicationRequests:traffic.length,realMountedVue:true,realHttp:true,realMongo:true,browserVisual:false,productionAccess:false},null,2),{mode:0o600});
  if(process.env.ZHR_CO05_MANUAL_REVIEW==='true'){
   await reset();const {createServer}=await import('vite');web=await createServer({root:path.resolve(import.meta.dirname,'../../web'),server:{host:'127.0.0.1',port:4193,strictPort:true,proxy:{'/api':{target:base,changeOrigin:false}}}});await web.listen();
   await fs.writeFile(path.join(folder,'manual.json'),JSON.stringify({name,pid:process.pid,origin,sourceId:String(fixture.original._id),productionAccess:false},null,2),{mode:0o600});console.log('Owned synthetic manual review ready on '+origin+'; STOP marker required for cleanup.');
   while(true){try{await fs.access(path.join(folder,'STOP'));break;}catch{await new Promise(resolve=>setTimeout(resolve,200));}}
  }
 }finally{
  globalThis.fetch=nativeFetch;
  try{await unmount();await web?.close();await app?.close();if(owned){await own();const originalsUnchanged=fixture&&originalHash?await immutable()===originalHash:null;await db.dropDatabase();assert.deepEqual((await client.db('admin').admin().listDatabases({nameOnly:true,filter:{name}})).databases,[]);await fs.writeFile(path.join(folder,'completed.json'),JSON.stringify({name,closed:true,originalsUnchanged,ownedDatabaseRemoved:true,productionAccess:false},null,2),{mode:0o600});assert.notEqual(originalsUnchanged,false);}}
  finally{await client.close();}
 }
});
