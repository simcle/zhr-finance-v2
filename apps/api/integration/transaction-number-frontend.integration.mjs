import {TransactionNumberDomainError} from '../../../packages/contracts/src/transaction-number.js';
import {createServer} from 'node:net';
import {postCashIn} from '../../web/src/services/cash-in.js';
import {postCashOut} from '../../web/src/services/cash-out.js';
import {postBookTransfer} from '../../web/src/services/book-transfer.js';
import {postReallocation} from '../../web/src/services/reallocation.js';
import * as frontCI from '../../web/src/services/cash-in-revision.js';
import * as frontCO from '../../web/src/services/cash-out-revision.js';
import {createCashInRecovery} from '../../web/src/services/cash-in-recovery.js';
import {createCashOutRecovery} from '../../web/src/services/cash-out-recovery.js';
import {createBookTransferRecovery} from '../../web/src/services/book-transfer-recovery.js';
import {createReallocationRecovery} from '../../web/src/services/reallocation-recovery.js';
import {createRevisionRecovery} from '../../web/src/services/cash-in-revision-recovery.js';
import {createCashOutRevisionRecovery} from '../../web/src/services/cash-out-revision-recovery.js';
import * as frontReads from '../../web/src/services/financial-transactions.js';
import {readDashboard} from '../../web/src/services/dashboard.js';
import {requestReportCsv} from '../../web/src/services/report-export.js';
import {ApiError} from '../../web/src/services/api.js';
import {CashOutSummaryReadRepository} from '../src/modules/reports/cash-out-summary-read-repository.js';
import {DashboardReadRepository} from '../src/modules/dashboard/dashboard-read-repository.js';
import {fingerprintCashInCommand} from '../src/modules/transactions/financial-transaction-repository.js';
import {fingerprintCashOutCommand} from '../src/modules/transactions/cash-out-posting-domain.js';
// TN-03C: actual ordinary financial services and authenticated HTTP, isolated synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { BSON, MongoClient, MongoServerError, ObjectId } from 'mongodb';
import { CLIENT_OPTIONS, verifyDeployment } from '../integration-support/allocation-admin-isolation.mjs';
import { CashInPostingService } from '../src/modules/transactions/cash-in-posting-service.js';
import { CashOutPostingService } from '../src/modules/transactions/cash-out-posting-service.js';
import { BookTransferPostingService } from '../src/modules/transactions/book-transfer-posting-service.js';
import { AllocationReallocationPostingService } from '../src/modules/transactions/allocation-reallocation-posting-service.js';
import { CashInRevisionService } from '../src/modules/transactions/cash-in-revision-service.js';
import { CashOutRevisionService } from '../src/modules/transactions/cash-out-revision-service.js';
import { FinancialTransactionReadRepository } from '../src/modules/transactions/financial-transaction-read-repository.js';
import { initializeTransactionNumberCounters, TransactionNumberRepositoryError } from '../src/modules/transactions/transaction-number-repository.js';
import { REVISION_INDEXES } from '../src/modules/transactions/cash-in-revision-indexes.js';
import { co04Fixture, co04id } from '../test-support/cash-out-revision-posting-fixtures.js';
import { UserRepository } from '../src/modules/auth/user-repository.js';
import { AuthSessionRepository } from '../src/modules/auth/auth-session-repository.js';
import { AccountRepository } from '../src/modules/accounts/account-repository.js';
import { CashFlowReadRepository } from '../src/modules/reports/cash-flow-read-repository.js';
import { AccountMovementReadRepository } from '../src/modules/reports/account-movement-read-repository.js';
import { AccountBalanceReadRepository } from '../src/modules/reports/account-balance-read-repository.js';
import { AllocationReportReadRepository } from '../src/modules/reports/allocation-report-read-repository.js';
import { AllocationMovementReadRepository } from '../src/modules/reports/allocation-movement-read-repository.js';
import { ReportExportService } from '../src/modules/reports/report-export-service.js';
import { createApp } from '../src/app.js';
import { recognizeTransactionNumber, wibPostingDate } from '../../../packages/contracts/src/transaction-number.js';
const name = process.env.ZHR_TN04_TEST_DATABASE;
if (process.env.NODE_ENV !== 'test' || !/^zhr_tn04_test_[a-f0-9]{32}$/.test(name ?? '') ||
    process.env.ZHR_TN04_WRITE_APPROVAL !== name ||
    ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key => process.env[key])) throw Error('Explicit fresh TN04 isolation required');
const local = path.resolve(import.meta.dirname, '../../../infra/m033b/.local');
async function connect() {
    const root = await fs.lstat(local);
    assert.ok(root.isDirectory() && !root.isSymbolicLink() && root.uid === process.getuid() &&
        (root.mode & 0o777) === 0o700, 'Private local evidence directory required');
    for (const file of ['existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json', 'test-password']) {
        const stat = await fs.lstat(path.join(local, file));
        assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.uid === process.getuid() &&
            (stat.mode & 0o777) === 0o600, 'Private test-only configuration required');
    }
    const config = JSON.parse(await fs.readFile(path.join(local,
        'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json'), 'utf8'));
    assert.equal(config.environment, 'test');
    assert.equal(config.kind, 'zhr-m033b-existing-v1');
    assert.equal(config.username, 'zhr_m033b_test_runner');
    assert.equal(config.deployment.replicaSet, 'zhr_m033b_test_rs');
    assert.deepEqual(config.deployment.hosts, ['127.0.0.1:27019']);
    const password = (await fs.readFile(path.join(local, 'test-password'), 'utf8')).trim();
    const client = new MongoClient(
        `mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}` +
        '@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin',
        { ...CLIENT_OPTIONS, socketTimeoutMS: 10000, directConnection: true, monitorCommands: true }
    );
    try {
        await client.connect();
        await verifyDeployment(client, config);
        assert.deepEqual((await client.db('admin').command({ connectionStatus: 1 }))
            .authInfo.authenticatedUsers, [{ user: config.username, db: 'admin' }]);
        return { client, config };
    } catch {
        await client.close();
        throw Error('TN04 isolated deployment verification failed');
    }
}

const financial = ['physical_accounts','physical_account_audits','allocations','allocation_audits','allocation_hierarchy_control',
    'allocation_policy_versions','allocation_policy_state','allocation_policy_audits','financial_transactions','physical_account_balances',
    'physical_account_ledgers','allocation_balances','allocation_ledgers','transaction_number_counters'];
const allowed = ['_tn04_ownership',...financial,'auth_users','auth_user_audits','auth_sessions'];
const digest = value => createHash('sha256').update(BSON.EJSON.stringify(value,null,0,{relaxed:false})).digest('hex');
const configs = [
    {kind:'CI',type:'CASH_IN',Class:CashInPostingService,method:'postCashIn',create:'createPostedCashIn',route:'/api/v1/transactions/cash-in',status:201},
    {kind:'CO',type:'CASH_OUT',Class:CashOutPostingService,method:'postCashOut',create:'createPostedCashOut',route:'/api/v1/transactions/cash-out',status:201},
    {kind:'BT',type:'BOOK_TRANSFER',Class:BookTransferPostingService,method:'postBookTransfer',create:'createPostedBookTransfer',route:'/api/v1/transactions/book-transfers',status:200},
    {kind:'RA',type:'ALLOCATION_REALLOCATION',Class:AllocationReallocationPostingService,method:'postAllocationReallocation',create:'createPostedAllocationReallocation',route:'/api/v1/transactions/reallocation',status:201}
];
test('TN04 frontend services to actual HTTP and MongoDB acceptance',async t=>{
    const {client,config}=await connect(),db=client.db(name),token=randomBytes(32).toString('hex');
    const nativeFetch=globalThis.fetch;let transportFault=null,role='ADMIN';const traffic=[];
    let owned=false,catalog,app,f,writers,revisions,at=new Date('2026-12-06T03:00:00Z');
    const evidence={kind:'TN04_ACTUAL_FRONTEND_HTTP_MONGODB',databaseName:name,deploymentFingerprint:config.deployment.fingerprint,
        tests:[],rollbacks:[],concurrency:[],timings:[],faults:[]};
    const inventory=async()=>(await client.db('admin').admin().listDatabases({nameOnly:true})).databases.map(d=>d.name).sort();
    const beforeInventory=await inventory();
    const own=async()=>{
        await verifyDeployment(client,config);
        assert.deepEqual(await db.collection('_tn04_ownership').findOne({_id:'OWNED'}),{_id:'OWNED',token,databaseName:name,kind:'synthetic-ordinary-writers'});
        assert.deepEqual((await db.listCollections({},{nameOnly:false}).toArray()).map(c=>[c.name,c.info.uuid.toString('hex')]).sort(),catalog);
    };
    const refresh=async()=>{await verifyDeployment(client,config);assert.equal((await db.collection('_tn04_ownership').findOne({_id:'OWNED'}))?.token,token);
        const rows=await db.listCollections({},{nameOnly:false}).toArray();assert.ok(rows.every(r=>allowed.includes(r.name)));catalog=rows.map(c=>[c.name,c.info.uuid.toString('hex')]).sort();};
    const fingerprint=async()=>digest(await Promise.all(financial.map(async n=>[n,await db.collection(n).find({}).sort({_id:1}).toArray()])));
    const run=async(label,action)=>{let passed=false;await t.test(label,async()=>{await action();passed=true;evidence.tests.push(label);});if(!passed)throw Error('TN04 financial acceptance failed');};
    const args={client,databaseName:name};
    const makeWriters=()=>Object.fromEntries(configs.map(c=>[c.kind,new c.Class({...args,now:()=>new Date(at)})]));
    let actor,second,users,sessions;
    const command=(kind,changes={})=>({
        ...(kind==='CI'?{accountId:f.accountId,amount:100,origin:'MANUAL',transactionAt:new Date('2026-01-01'),description:'TN04'}:
            kind==='CO'?{accountId:f.accountId,allocationId:f.allocationId,amount:100,transactionAt:new Date('2026-01-01'),description:'TN04'}:
            kind==='BT'?{sourceAccountId:f.accountId,destinationAccountId:co04id(401),amount:100}:
                {sourceAllocationId:f.allocationId,destinationAllocationId:co04id(801),amount:100,transactionAt:new Date('2026-01-01'),description:'TN04'}),
        idempotencyKey:randomUUID(),...changes});
    const post=(c,input=command(c.kind),actorId=actor._id)=>writers[c.kind][c.method]({input,actorId});
    const reset=async()=>{await own();for(const n of financial)await db.collection(n).deleteMany({});
        f=co04Fixture({actorId:actor._id});for(const[n,rows]of Object.entries(f.data))if(rows.length)await db.collection(n).insertMany(rows);
        at=new Date('2026-12-06T03:00:00Z');writers=makeWriters();revisions={CI:new CashInRevisionService({...args,enabled:true,now:()=>new Date(at)}),CO:new CashOutRevisionService({...args,enabled:true,now:()=>new Date(at)})};for(const r of Object.values(revisions))await r.initialize();};
    const unchanged=async(label,action,code)=>{const before=await fingerprint();await assert.rejects(action,e=>code===undefined||e.code===code);
        const after=await fingerprint();assert.equal(after,before);evidence.rollbacks.push({label,before,after});};
    const balances=async()=>({physical:(await db.collection('physical_account_balances').findOne({accountId:f.accountId})).balance,
        destination:(await db.collection('physical_account_balances').findOne({accountId:co04id(401)})).balance,
        leaf:(await db.collection('allocation_balances').findOne({allocationId:f.allocationId})).balance,
        otherLeaf:(await db.collection('allocation_balances').findOne({allocationId:co04id(801)})).balance});
    const expected={CI:{physical:600,destination:0,leaf:600,otherLeaf:0},CO:{physical:400,destination:0,leaf:400,otherLeaf:0},
        BT:{physical:400,destination:100,leaf:500,otherLeaf:0},RA:{physical:500,destination:0,leaf:400,otherLeaf:100}};
    const assertChains=async()=>{
        for(const[collection,owner,guard,counter]of[['physical_account_ledgers','accountId','physical_account_balances','version'],['allocation_ledgers','allocationId','allocation_balances','sequence']]){
            for(const g of await db.collection(guard).find({}).toArray()){
                const rows=await db.collection(collection).find({[owner]:g[owner]}).sort({sequence:1}).toArray();let value=0n,sequence=0;
                for(const row of rows){assert.equal(row.sequence,++sequence);assert.equal(BigInt(row.balanceBefore),value);
                    value+=(row.direction==='IN'?1n:-1n)*BigInt(row.amount);assert.equal(BigInt(row.balanceAfter),value);assert.ok(value>=0n);}
                assert.equal(g[counter],sequence);assert.equal(BigInt(g.balance),value);
            }
        }
    };
    const immutable=async sourceId=>digest([await db.collection('financial_transactions').findOne({_id:sourceId}),
        await db.collection('physical_account_ledgers').find({transactionId:sourceId}).sort({entryNo:1}).toArray(),
        await db.collection('allocation_ledgers').find({transactionId:sourceId}).sort({entryNo:1}).toArray(),
        await db.collection('allocation_policy_versions').find().sort({_id:1}).toArray()]);
    const trace=[];client.on('commandStarted',e=>{if(e.databaseName===name)trace.push({name:e.commandName,collection:e.command.find??e.command.insert??e.command.findAndModify,
        filter:e.command.filter,lsid:e.command.lsid?digest(e.command.lsid):null,transactional:e.command.autocommit===false,readConcern:e.command.readConcern});});
    try{
        assert.ok(!beforeInventory.includes(name));await fs.mkdir(path.join(local,name),{mode:0o700});assert.ok(!(await inventory()).includes(name));
        await db.createCollection('_tn04_ownership');await db.collection('_tn04_ownership').insertOne({_id:'OWNED',token,databaseName:name,kind:'synthetic-ordinary-writers'});
        for(const n of allowed.filter(n=>n!=='_tn04_ownership'))await db.createCollection(n);
        await refresh();owned=true;await own();
        for(const spec of REVISION_INDEXES){const{collection,key,name,...options}=spec;await db.collection(collection).createIndex(key,{name,unique:true,...options});}
        writers=makeWriters();for(const w of Object.values(writers))await w.ensureIndexes();
        users=new UserRepository(args);sessions=new AuthSessionRepository(args);await users.ensureIndexes();await sessions.ensureIndexes();
        const accounts=new AccountRepository(args);await accounts.ensureIndexes();
        const password='Synthetic-'+randomBytes(24).toString('hex')+'!';
        const admin=await users.create({input:{email:'admin@tn04.example.invalid',password,role:'ADMIN'},actorId:new ObjectId()});
        const finance=await users.create({input:{email:'finance@tn04.example.invalid',password,role:'FINANCE'},actorId:admin._id});
        const viewer=await users.create({input:{email:'viewer@tn04.example.invalid',password,role:'VIEWER'},actorId:admin._id});
        actor={_id:admin._id,role:'ADMIN',status:'ACTIVE'};second=finance._id;await reset();
        const readArgs={...args,now:()=>new Date('2027-02-01')};
        const financialReads=new FinancialTransactionReadRepository(args),cashFlow=new CashFlowReadRepository(readArgs),accountMovements=new AccountMovementReadRepository(readArgs);
        const accountBalanceReport=new AccountBalanceReadRepository(readArgs),allocationReport=new AllocationReportReadRepository(readArgs),allocationMovements=new AllocationMovementReadRepository(readArgs);
        const cashOutSummary=new CashOutSummaryReadRepository(readArgs),dashboard=new DashboardReadRepository(readArgs);
        const reportExports=new ReportExportService({cashFlow,accountMovements,accountBalanceReport,allocationReport,allocationMovements,cashOutSummary,now:readArgs.now});
        const reservation=createServer();await new Promise((resolve,reject)=>{reservation.once('error',reject);reservation.listen(0,'127.0.0.1',resolve);});const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
        const origin='http://127.0.0.1:'+port,cookieName='tn04_synthetic',authConfig={jwtSecret:randomUUID()+randomUUID(),cookieName,allowedOrigin:origin,secureCookie:false,sessionSeconds:3600};
        const services={cashIn:{postCashIn:q=>writers.CI.postCashIn(q)},cashOut:{postCashOut:q=>writers.CO.postCashOut(q)},reallocation:{postAllocationReallocation:q=>writers.RA.postAllocationReallocation(q)}};
        const revisionProxy=kind=>({get enabled(){return revisions[kind].enabled;},get ready(){return revisions[kind].ready;},authorize:q=>revisions[kind].authorize(q),preview:q=>revisions[kind].preview(q),execute:q=>revisions[kind].execute(q)});
        app=createApp({cashInRevisions:revisionProxy('CI'),cashOutRevisions:revisionProxy('CO'),dashboard,cashOutSummary,accounts,auth:{users,sessions,authConfig},financialPostings:services,bookTransfers:{postBookTransfer:q=>writers.BT.postBookTransfer(q)},
            financialReads,cashFlow,accountMovements,accountBalanceReport,allocationReport,allocationMovements,reportExports,checkDatabase:async()=>{await db.command({ping:1});}});
        await app.listen({host:'127.0.0.1',port});const cookies={};for(const[role,user]of[['ADMIN',admin],['FINANCE',finance],['VIEWER',viewer]]){
            const jti=randomBytes(32).toString('hex');await sessions.create({jti,userId:user._id,expiresAt:new Date(Date.now()+3600000)});
            cookies[role]=cookieName+'='+app.jwt.sign({sub:String(user._id),jti});}
        const http=async(c,input,{role='ADMIN',expect=c.status}={})=>{const response=await app.inject({method:'POST',url:c.route,
            headers:{origin,...(role?{cookie:cookies[role]}:{})},payload:JSON.parse(JSON.stringify(input))});
            assert.equal(response.statusCode,expect,response.body);assert.equal(response.headers['cache-control'],'no-store');return response.json();};

        globalThis.fetch=async(url,options={})=>{
            assert.ok(typeof url==='string'&&url.startsWith('/api/v1/'));assert.equal(options.credentials,'same-origin');
            const response=await nativeFetch(origin+url,{...options,headers:{...options.headers,cookie:cookies[role],origin}});
            traffic.push({path:url,method:options.method??'GET',status:response.status,...(options.body?{intentHash:digest(JSON.parse(options.body))}:{})});
            if(transportFault&&options.method==='POST'&&!url.endsWith('/preview')&&response.ok){const fault=transportFault;transportFault=null;
                if(fault==='lost')throw TypeError('Controlled loss after actual successful HTTP commit');
                if(fault==='malformed')return new Response(JSON.stringify({data:{}}),{status:200,headers:{'content-type':'application/json'}});
            }return response;
        };

        const frontConfigs=[
            {kind:'CI',post:postCashIn,factory:createCashInRecovery,postName:'postCashIn'},
            {kind:'CO',post:postCashOut,factory:createCashOutRecovery,postName:'postCashOut'},
            {kind:'BT',post:postBookTransfer,factory:createBookTransferRecovery,postName:'postBookTransfer'},
            {kind:'RA',post:postReallocation,factory:createReallocationRecovery,postName:'postReallocation'}
        ];
        const payload=c=>{const value=JSON.parse(JSON.stringify(command(c.kind)));delete value.origin;return value;};
        const storage=()=>{const data=new Map();return{data,getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};};
        const ordinaryRecovery=(c,input,extra={})=>{const store=extra.storage??storage(),navigation=[],r=c.factory({userId:String(actor._id),storage:store,navigate:async q=>{navigation.push(q);},[c.postName]:c.post});assert.equal(r.prepare(input),true);return{...r,store,navigation};};
        const assertCounters=async()=>{
            const records=await db.collection('financial_transactions').find().toArray(),expected=new Map();
            for(const r of records){const n=recognizeTransactionNumber(r.transactionNo,r.type);if(n.format!=='short')continue;assert.equal(n.postingDateWib,wibPostingDate(r.postedAt));
                const key=r.type+':'+n.postingDateWib;if(!expected.has(key))expected.set(key,[]);expected.get(key).push(n.sequence);}
            const counters=await db.collection('transaction_number_counters').find().toArray();assert.equal(counters.length,expected.size);
            for(const row of counters){const values=expected.get(row._id).sort((a,b)=>a-b);assert.deepEqual(values,Array.from({length:values.length},(_,i)=>i+1));assert.equal(row.lastIssued,values.at(-1));}
            assert.equal(new Set(records.map(r=>r.transactionNo)).size,records.length);
        };
        // Fixture-only historical entries; not frontend-generated references or runtime fallback.
        const legacy=async(kind,amount=10)=>{
            await own();const original=kind==='CI'?f.funding:f.original,record={...original,_id:new ObjectId(),amount,
                transactionNo:kind+'-20261202-'+randomUUID().replaceAll('-','').toUpperCase(),idempotencyKey:randomUUID(),postedAt:new Date('2026-12-02T03:00:00Z')};
            const keys=kind==='CI'?['accountId','amount','origin','transactionAt','description','idempotencyKey']:['accountId','allocationId','amount','transactionAt','description','idempotencyKey'];
            record.requestHash=(kind==='CI'?fingerprintCashInCommand:fingerprintCashOutCommand)(Object.fromEntries(keys.map(k=>[k,record[k]])));await db.collection('financial_transactions').insertOne(record);
            for(const [collection,guards,owner,counter]of [['physical_account_ledgers','physical_account_balances','accountId','version'],['allocation_ledgers','allocation_balances','allocationId','sequence']]){
                const id=owner==='accountId'?f.accountId:f.allocationId,g=await db.collection(guards).findOne({[owner]:id}),direction=kind==='CI'?'IN':'OUT';
                const after=Number(BigInt(g.balance)+(kind==='CI'?1n:-1n)*BigInt(amount));assert.ok(Number.isSafeInteger(after)&&after>=0);
                await db.collection(guards).updateOne({_id:g._id},{$set:{balance:after,[counter]:g[counter]+1}});
                await db.collection(collection).insertOne({_id:new ObjectId(),transactionId:record._id,[owner]:id,...(owner==='allocationId'?{transactionType:record.type}:{}),
                    entryNo:1,direction,amount,sequence:g[counter]+1,balanceBefore:g.balance,balanceAfter:after,createdBy:actor._id,createdAt:record.postedAt});
            }return record;
        };
        const pairs=async receipt=>Promise.all([receipt.reversalTransactionId,receipt.replacementTransactionId].filter(Boolean).map(id=>db.collection('financial_transactions').findOne({_id:new ObjectId(id)})));
        const flows=[{kind:'CI',op:'REVERSE_CASH_IN'},{kind:'CI',op:'CORRECT_CASH_IN'},{kind:'CO',op:'REVERSE_CASH_OUT'},{kind:'CO',op:'CORRECT_CASH_OUT'}];
        const correct=flow=>flow.op.startsWith('CORRECT');
        const revisionClient=flow=>flow.kind==='CI'?frontCI:frontCO;
        const revisionPost=(flow,input)=>flow.kind==='CI'?frontCI.postCashInRevision(input):frontCO.postCashOutRevision(input);
        const revisionPreview=(flow,input)=>flow.kind==='CI'?frontCI.previewCashInRevision(input):frontCO.previewCashOutRevision(input);
        const revisionInput=(flow,sourceId,amount=90)=>({sourceId:String(sourceId),operation:flow.op,reason:'TN04 synthetic',...(correct(flow)?{correctedAmount:amount}:{}),idempotencyKey:randomUUID()});
        const revisionRecovery=(flow,input)=>{const store=storage(),factory=flow.kind==='CI'?createRevisionRecovery:createCashOutRevisionRecovery;
            const r=factory({userId:String(actor._id),storage:store,post:q=>revisionPost(flow,q)});assert.equal(r.prepare(input),true);return{...r,store};};
        for(const c of frontConfigs){
            await run(c.kind+' frontend actual HTTP short posting and explicit receipt navigation',async()=>{
                await reset();const input=payload(c),r=ordinaryRecovery(c,input),start=traffic.length;await r.send();assert.equal(r.state.pending,null);assert.equal(r.store.data.size,0);assert.equal(r.navigation.length,1);
                const record=await db.collection('financial_transactions').findOne({_id:new ObjectId(r.navigation[0].params.id)});
                assert.equal(record.transactionNo,c.kind+'-20261206-000001');assert.deepEqual(await balances(),expected[c.kind]);assert.equal(traffic.slice(start).filter(r=>r.method==='POST').length,1);
                assert.equal((await frontReads.getFinancialTransaction(String(record._id))).transactionNo,record.transactionNo);await assertChains();await assertCounters();
            });
            for(const fault of ['lost','malformed'])await run(c.kind+' actual committed '+fault+' response, numbering rejection and same-key replay',async()=>{
                await reset();const input=payload(c),r=ordinaryRecovery(c,input);transportFault=fault;await r.send();assert.deepEqual(r.state.pending,input);assert.equal(r.navigation.length,0);
                const record=await db.collection('financial_transactions').findOne({postedBy:actor._id,idempotencyKey:input.idempotencyKey});assert.ok(record);
                const before=await fingerprint(),w=writers[c.kind],lookup=w.transactions.findByActorAndKey.bind(w.transactions);
                // Controlled HTTP failures before recovery; actual committed state remains untouched.
                for(const code of ['TRANSACTION_NUMBER_EXHAUSTED','TRANSACTION_NUMBER_NOT_READY','TRANSACTION_NUMBER_BUSY']){
                    w.transactions.findByActorAndKey=async()=>{if(code==='TRANSACTION_NUMBER_EXHAUSTED')throw new TransactionNumberDomainError('Controlled recovery exhaustion',code);throw new TransactionNumberRepositoryError(code,'Controlled recovery numbering');};
                    await r.send();assert.deepEqual(r.state.pending,input);assert.equal(await fingerprint(),before);
                }
                w.transactions.findByActorAndKey=lookup;await r.send();assert.equal(r.state.pending,null);assert.equal(await fingerprint(),before);
                assert.equal(r.navigation[0].params.id,String(record._id));assert.equal((await frontReads.getFinancialTransaction(String(record._id))).transactionNo,record.transactionNo);
                const requests=traffic.filter(row=>row.path===configs.find(v=>v.kind===c.kind).route&&row.method==='POST').slice(-5);assert.equal(new Set(requests.map(r=>r.intentHash)).size,1);await assertChains();await assertCounters();
            });
            await run(c.kind+' missing numbering collection fails closed then explicit initialization and same-key recovery',async()=>{
                await reset();await own();await db.collection('transaction_number_counters').drop();await refresh();const input=payload(c),r=ordinaryRecovery(c,input),before=await fingerprint();
                await r.send();assert.deepEqual(r.state.pending,input);assert.match(r.state.message,/penomoran/i);assert.equal(await fingerprint(),before);assert.equal((await db.listCollections({name:'transaction_number_counters'}).toArray()).length,0);
                await own();await initializeTransactionNumberCounters(db);await refresh();await r.send();assert.equal(r.state.pending,null);assert.equal(r.navigation.length,1);await assertChains();await assertCounters();
            });
            for(const issue of ['exhausted','budget','busy'])await run(c.kind+' frontend actual HTTP numbering '+issue+' preserves intent and all state',async()=>{
                await reset();const cBackend=configs.find(v=>v.kind===c.kind),type=cBackend.type,w=writers[c.kind];
                if(issue==='exhausted'){const first=await c.post(payload(c)),record=await db.collection('financial_transactions').findOne({_id:new ObjectId(first.id)});
                    await db.collection('transaction_number_counters').updateOne({_id:type+':2026-12-06'},{$set:{lastIssued:999999}});
                    await db.collection('financial_transactions').insertOne({...record,_id:new ObjectId(),transactionNo:c.kind+'-20261206-999999',idempotencyKey:randomUUID()});}
                else if(issue==='budget'&&c.kind!=='RA')await db.collection('financial_transactions').insertMany(Array.from({length:129},(_,i)=>({...f.original,_id:new ObjectId(),type,postedAt:new Date(at),
                    transactionNo:c.kind+'-20261206-F0000000000040008000'+i.toString(16).toUpperCase().padStart(12,'0'),idempotencyKey:randomUUID()})));
                else if(issue==='budget'){w.transactionNumbers.allocate=async()=>{throw new TransactionNumberRepositoryError('INTEGRITY_PROBE_BUDGET_EXCEEDED','Controlled RA budget');};evidence.faults.push('RA budget is typed controlled injection, legacy AR is outside new RA namespace');}
                else w.transactionNumbers.counters.insertOne=async document=>{throw new MongoServerError({code:11000,keyPattern:{_id:1},keyValue:{_id:document._id}});};
                const input=payload(c),r=ordinaryRecovery(c,input),before=await fingerprint();await r.send();assert.deepEqual(r.state.pending,input);assert.equal(r.navigation.length,0);assert.equal(await fingerprint(),before);
                assert.match(r.state.message,/penomoran|Nomor transaksi/i);assert.ok(!r.state.message.includes(name));assert.equal(r.prepare({...input,amount:101}),false);
            });
        }
        for(const flow of flows){
            await run(flow.op+' frontend preview and actual short revision receipt',async()=>{
                await reset();const c=frontConfigs.find(c=>c.kind===flow.kind),source=await c.post(payload(c)),input=revisionInput(flow,source.id),{idempotencyKey,...previewInput}=input;
                const before=await fingerprint(),preview=await revisionPreview(flow,previewInput);assert.equal(preview.canCommit,true);assert.equal(await fingerprint(),before);
                const immutableBefore=await immutable(new ObjectId(source.id)),r=revisionRecovery(flow,input);await r.send();const receipt=r.state.receipt;assert.ok(receipt);assert.equal(r.state.pending,null);assert.equal(r.store.data.size,0);
                for(const record of await pairs(receipt)){assert.equal(recognizeTransactionNumber(record.transactionNo,record.type).format,'short');assert.equal(wibPostingDate(record.postedAt),'2026-12-06');}
                assert.equal(await immutable(new ObjectId(source.id)),immutableBefore);assert.equal((await frontReads.getFinancialTransaction(source.id)).resolutionState,correct(flow)?'CORRECTED':'REVERSED');
                if(flow.kind==='CO'){const ledger=await frontCO.cashOutRevisionLedgerEvidence(receipt);assert.equal(ledger.transactionId,receipt.replacementTransactionId??receipt.reversalTransactionId);assert.ok(ledger.physical.balanceAfter>=0);assert.ok(ledger.allocation.balanceAfter>=0);}
                await assertChains();await assertCounters();
            });
            for(const fault of ['lost','malformed'])await run(flow.op+' frontend actual commit '+fault+' response and explicit replay',async()=>{
                await reset();const c=frontConfigs.find(c=>c.kind===flow.kind),source=await c.post(payload(c)),input=revisionInput(flow,source.id),r=revisionRecovery(flow,input);
                transportFault=fault;await r.send();assert.deepEqual(r.state.pending,input);assert.equal(r.state.uncertain,true);
                const root=await db.collection('financial_transactions').findOne({reversesTransactionId:new ObjectId(source.id)});assert.ok(root);const before=await fingerprint(),w=revisions[flow.kind],lookup=w.repository.findByKey.bind(w.repository);
                for(const code of ['TRANSACTION_NUMBER_EXHAUSTED','TRANSACTION_NUMBER_NOT_READY','TRANSACTION_NUMBER_BUSY']){
                    w.repository.findByKey=async()=>{if(code==='TRANSACTION_NUMBER_EXHAUSTED')throw new TransactionNumberDomainError('Controlled recovery exhaustion',code);throw new TransactionNumberRepositoryError(code,'Controlled recovery numbering');};
                    await r.send();assert.deepEqual(r.state.pending,input);assert.equal(r.state.uncertain,true);assert.equal(await fingerprint(),before);
                }
                w.repository.findByKey=lookup;await r.send();assert.equal(r.state.pending,null);assert.equal(r.state.receipt.replayed,true);assert.equal(r.state.receipt.reversalTransactionId,String(root._id));assert.equal(await fingerprint(),before);
                await assertChains();await assertCounters();
            });
            await run(flow.op+' preview available with numbering missing; same-key recovery after explicit preparation',async()=>{
                await reset();if(flow.kind==='CI'&&!correct(flow))await legacy('CI',2000);
                const source=flow.kind==='CI'?f.funding:f.original,input=revisionInput(flow,source._id,flow.kind==='CI'?1400:900),{idempotencyKey,...previewInput}=input;
                await own();await db.collection('transaction_number_counters').drop();await refresh();const before=await fingerprint();
                assert.equal((await revisionPreview(flow,previewInput)).canCommit,true);assert.equal(await fingerprint(),before);
                const r=revisionRecovery(flow,input);await r.send();assert.deepEqual(r.state.pending,input);assert.match(r.state.message,/penomoran/i);assert.equal(await fingerprint(),before);
                await own();await initializeTransactionNumberCounters(db);await refresh();await r.send();assert.equal(r.state.pending,null);assert.ok(r.state.receipt);await assertChains();await assertCounters();
            });
        }
        for(const kind of ['CI','CO'])for(const issue of ['exhausted','budget','busy'])await run(kind+' revision frontend controlled '+issue+' exact rejection/uncertainty distinction',async()=>{
            await reset();const flow=flows.find(f=>f.kind===kind&&correct(f)),source=kind==='CI'?f.funding:f.original,input=revisionInput(flow,source._id,kind==='CI'?1400:900);
            const {TransactionNumberDomainError}=await import('../../../packages/contracts/src/transaction-number.js');
            revisions[kind].transactionNumbers={allocate:async()=>{if(issue==='exhausted')throw new TransactionNumberDomainError('Controlled exhaustion','TRANSACTION_NUMBER_EXHAUSTED');
                throw new TransactionNumberRepositoryError(issue==='budget'?'INTEGRITY_PROBE_BUDGET_EXCEEDED':'TRANSACTION_NUMBER_BUSY','Controlled revision numbering');}};
            const r=revisionRecovery(flow,input),before=await fingerprint();const result=await r.send();assert.equal(result.rejected,issue==='exhausted');assert.equal(r.state.pending===null,issue==='exhausted');assert.equal(await fingerprint(),before);assert.match(r.state.message,/penomoran|Nomor transaksi/i);
            evidence.faults.push(kind+' revision '+issue+' typed fault injection through actual HTTP');
        });
        await run('Historical BT replay is accepted by actual frontend without new allocation',async()=>{
            await reset();const c=frontConfigs.find(c=>c.kind==='BT'),input=payload(c),first=await c.post(input),legacyNumber='BT-20261206-'+randomUUID().replaceAll('-','').toUpperCase();
            // Fixture-only conversion establishes a historical legacy receipt before acceptance.
            await db.collection('financial_transactions').updateOne({_id:new ObjectId(first.id)},{$set:{transactionNo:legacyNumber}});await db.collection('transaction_number_counters').deleteMany({});
            const before=await fingerprint(),r=ordinaryRecovery(c,input);await r.send();assert.equal(r.navigation[0].params.id,first.id);assert.equal((await frontReads.getFinancialTransaction(first.id)).transactionNo,legacyNumber);
            assert.equal(await fingerprint(),before);await assertChains();await assertCounters();
        });
        await run('Actual frontend History Detail Dashboard and CSV preserve legacy AR/BT plus all short types',async()=>{
            await reset();
            const oldRa=await postReallocation(payload(frontConfigs[3]));const ar='AR-20261206-'+randomUUID().replaceAll('-','').toUpperCase();
            await db.collection('financial_transactions').updateOne({_id:new ObjectId(oldRa.id)},{$set:{transactionNo:ar}});await db.collection('transaction_number_counters').deleteMany({});
            const oldBt=await postBookTransfer(payload(frontConfigs[2])),legacyBt='BT-20261206-'+randomUUID().replaceAll('-','').toUpperCase();
            await db.collection('financial_transactions').updateOne({_id:new ObjectId(oldBt.id)},{$set:{transactionNo:legacyBt}});await db.collection('transaction_number_counters').deleteOne({_id:'BOOK_TRANSFER:2026-12-06'});
            const cashIn=await postCashIn(payload(frontConfigs[0])),cashOut=await postCashOut(payload(frontConfigs[1]));
            await postBookTransfer(payload(frontConfigs[2]));await postReallocation(payload(frontConfigs[3]));
            await frontCI.postCashInRevision(revisionInput(flows[1],cashIn.id));await frontCO.postCashOutRevision(revisionInput(flows[3],cashOut.id));
            const before=await fingerprint(),all=await db.collection('financial_transactions').find().sort({postedAt:-1,_id:-1}).toArray(),list=await frontReads.listFinancialTransactions();
            assert.deepEqual(list.items.map(r=>r.transactionNo),all.map(r=>r.transactionNo));
            for(const r of all)assert.equal((await frontReads.getFinancialTransaction(String(r._id))).transactionNo,r.transactionNo);
            const overview=await readDashboard('2026-12');assert.ok(overview.recentTransactions.some(r=>r.transactionNo===ar));
            for(const [report,filters]of [['cash-flow',{month:'2026-12'}],['account-balances',{}],['allocations',{}],['cash-out-summary',{month:'2026-12'}],
                ['account-movements',{month:'2026-12',accountId:String(f.accountId)}],['allocation-movements',{month:'2026-12',allocationId:String(f.allocationId)}]]){
                const result=await requestReportCsv(report,filters),text=await result.blob.text();assert.ok(text.length>0);
                if(report==='allocation-movements')assert.ok(text.includes(ar));if(report==='account-movements')assert.ok(text.includes('BT-20261206-000001'));
                const query=new URLSearchParams(filters),server=await nativeFetch(origin+'/api/v1/reports/'+report+'/export.csv'+(query.size?'?'+query:''),{headers:{cookie:cookies.ADMIN,origin}});
                assert.equal(server.status,200);assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()),Buffer.from(await server.arrayBuffer()));
            }assert.equal(await fingerprint(),before);await assertChains();await assertCounters();
        });
        for(const ciEnabled of [false,true])for(const coEnabled of [false,true])await run('Frontend capability flags '+ciEnabled+'/'+coEnabled+' remain independent',async()=>{
            await reset();revisions.CI.enabled=ciEnabled;revisions.CO.enabled=coEnabled;
            const detail=await frontReads.getFinancialTransaction(String(f.original._id),{includeCapabilities:true});assert.equal(detail.revisionAvailable,ciEnabled);assert.equal(detail.cashOutRevisionAvailable,coEnabled);
        });
        evidence.requests=traffic.length;evidence.testCount=evidence.tests.length;evidence.acceptance='READY_FOR_TN05_REVIEW_ONLY';evidence.browserVisual=false;evidence.realHttp=true;
    }finally{
        globalThis.fetch=nativeFetch;
        try{await app?.close();if(owned){await own();await db.dropDatabase();assert.deepEqual(await inventory(),beforeInventory);
            evidence.cleanup={ownedDatabaseRemoved:true,unrelatedInventoryUnchanged:true,httpServerClosed:true};
            await fs.writeFile(path.join(local,name,'completed.json'),JSON.stringify(evidence,null,2)+'\n',{mode:0o600,flag:'wx'});}}
        finally{await client.close();}
    }
    console.log('TN04_EVIDENCE '+JSON.stringify(evidence));
});
