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
const name = process.env.ZHR_TN03D_TEST_DATABASE;
if (process.env.NODE_ENV !== 'test' || !/^zhr_tn03d_test_[a-f0-9]{32}$/.test(name ?? '') ||
    process.env.ZHR_TN03D_WRITE_APPROVAL !== name ||
    ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key => process.env[key])) throw Error('Explicit fresh TN03D isolation required');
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
        throw Error('TN03D isolated deployment verification failed');
    }
}

const financial = ['physical_accounts','physical_account_audits','allocations','allocation_audits','allocation_hierarchy_control',
    'allocation_policy_versions','allocation_policy_state','allocation_policy_audits','financial_transactions','physical_account_balances',
    'physical_account_ledgers','allocation_balances','allocation_ledgers','transaction_number_counters'];
const allowed = ['_tn03d_ownership',...financial,'auth_users','auth_user_audits','auth_sessions'];
const digest = value => createHash('sha256').update(BSON.EJSON.stringify(value,null,0,{relaxed:false})).digest('hex');
const configs = [
    {kind:'CI',type:'CASH_IN',Class:CashInPostingService,method:'postCashIn',create:'createPostedCashIn',route:'/api/v1/transactions/cash-in',status:201},
    {kind:'CO',type:'CASH_OUT',Class:CashOutPostingService,method:'postCashOut',create:'createPostedCashOut',route:'/api/v1/transactions/cash-out',status:201},
    {kind:'BT',type:'BOOK_TRANSFER',Class:BookTransferPostingService,method:'postBookTransfer',create:'createPostedBookTransfer',route:'/api/v1/transactions/book-transfers',status:200},
    {kind:'RA',type:'ALLOCATION_REALLOCATION',Class:AllocationReallocationPostingService,method:'postAllocationReallocation',create:'createPostedAllocationReallocation',route:'/api/v1/transactions/reallocation',status:201}
];
test('TN03D revision financial writers actual MongoDB and HTTP acceptance',async t=>{
    const {client,config}=await connect(),db=client.db(name),token=randomBytes(32).toString('hex');
    let owned=false,catalog,app,f,writers,revisions,at=new Date('2026-12-06T03:00:00Z');
    const evidence={kind:'TN03D_ACTUAL_REVISION_WRITERS',databaseName:name,deploymentFingerprint:config.deployment.fingerprint,
        tests:[],rollbacks:[],concurrency:[],timings:[],faults:[]};
    const inventory=async()=>(await client.db('admin').admin().listDatabases({nameOnly:true})).databases.map(d=>d.name).sort();
    const beforeInventory=await inventory();
    const own=async()=>{
        await verifyDeployment(client,config);
        assert.deepEqual(await db.collection('_tn03d_ownership').findOne({_id:'OWNED'}),{_id:'OWNED',token,databaseName:name,kind:'synthetic-ordinary-writers'});
        assert.deepEqual((await db.listCollections({},{nameOnly:false}).toArray()).map(c=>[c.name,c.info.uuid.toString('hex')]).sort(),catalog);
    };
    const refresh=async()=>{await verifyDeployment(client,config);assert.equal((await db.collection('_tn03d_ownership').findOne({_id:'OWNED'}))?.token,token);
        const rows=await db.listCollections({},{nameOnly:false}).toArray();assert.ok(rows.every(r=>allowed.includes(r.name)));catalog=rows.map(c=>[c.name,c.info.uuid.toString('hex')]).sort();};
    const fingerprint=async()=>digest(await Promise.all(financial.map(async n=>[n,await db.collection(n).find({}).sort({_id:1}).toArray()])));
    const run=async(label,action)=>{let passed=false;await t.test(label,async()=>{await action();passed=true;evidence.tests.push(label);});if(!passed)throw Error('TN03D financial acceptance failed');};
    const args={client,databaseName:name};
    const makeWriters=()=>Object.fromEntries(configs.map(c=>[c.kind,new c.Class({...args,now:()=>new Date(at)})]));
    let actor,second,users,sessions;
    const command=(kind,changes={})=>({
        ...(kind==='CI'?{accountId:f.accountId,amount:100,origin:'MANUAL',transactionAt:new Date('2026-01-01'),description:'TN03D'}:
            kind==='CO'?{accountId:f.accountId,allocationId:f.allocationId,amount:100,transactionAt:new Date('2026-01-01'),description:'TN03D'}:
            kind==='BT'?{sourceAccountId:f.accountId,destinationAccountId:co04id(401),amount:100}:
                {sourceAllocationId:f.allocationId,destinationAllocationId:co04id(801),amount:100,transactionAt:new Date('2026-01-01'),description:'TN03D'}),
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
        await db.createCollection('_tn03d_ownership');await db.collection('_tn03d_ownership').insertOne({_id:'OWNED',token,databaseName:name,kind:'synthetic-ordinary-writers'});
        for(const n of allowed.filter(n=>n!=='_tn03d_ownership'))await db.createCollection(n);
        await refresh();owned=true;await own();
        for(const spec of REVISION_INDEXES){const{collection,key,name,...options}=spec;await db.collection(collection).createIndex(key,{name,unique:true,...options});}
        writers=makeWriters();for(const w of Object.values(writers))await w.ensureIndexes();
        users=new UserRepository(args);sessions=new AuthSessionRepository(args);await users.ensureIndexes();await sessions.ensureIndexes();
        const accounts=new AccountRepository(args);await accounts.ensureIndexes();
        const password='Synthetic-'+randomBytes(24).toString('hex')+'!';
        const admin=await users.create({input:{email:'admin@tn03d.example.invalid',password,role:'ADMIN'},actorId:new ObjectId()});
        const finance=await users.create({input:{email:'finance@tn03d.example.invalid',password,role:'FINANCE'},actorId:admin._id});
        const viewer=await users.create({input:{email:'viewer@tn03d.example.invalid',password,role:'VIEWER'},actorId:admin._id});
        actor={_id:admin._id,role:'ADMIN',status:'ACTIVE'};second=finance._id;await reset();
        const readArgs={...args,now:()=>new Date('2027-02-01')};
        const financialReads=new FinancialTransactionReadRepository(args),cashFlow=new CashFlowReadRepository(readArgs),accountMovements=new AccountMovementReadRepository(readArgs);
        const accountBalanceReport=new AccountBalanceReadRepository(readArgs),allocationReport=new AllocationReportReadRepository(readArgs),allocationMovements=new AllocationMovementReadRepository(readArgs);
        const cashOutSummary=new CashOutSummaryReadRepository(readArgs),dashboard=new DashboardReadRepository(readArgs);
        const reportExports=new ReportExportService({cashFlow,accountMovements,accountBalanceReport,allocationReport,allocationMovements,cashOutSummary,now:readArgs.now});
        const origin='https://tn03d.example.invalid',cookieName='tn03d_synthetic',authConfig={jwtSecret:randomUUID()+randomUUID(),cookieName,allowedOrigin:origin,secureCookie:false,sessionSeconds:3600};
        const services={cashIn:{postCashIn:q=>writers.CI.postCashIn(q)},cashOut:{postCashOut:q=>writers.CO.postCashOut(q)},reallocation:{postAllocationReallocation:q=>writers.RA.postAllocationReallocation(q)}};
        const revisionProxy=kind=>({enabled:true,get ready(){return revisions[kind].ready;},authorize:q=>revisions[kind].authorize(q),preview:q=>revisions[kind].preview(q),execute:q=>revisions[kind].execute(q)});
        app=createApp({cashInRevisions:revisionProxy('CI'),cashOutRevisions:revisionProxy('CO'),dashboard,cashOutSummary,accounts,auth:{users,sessions,authConfig},financialPostings:services,bookTransfers:{postBookTransfer:q=>writers.BT.postBookTransfer(q)},
            financialReads,cashFlow,accountMovements,accountBalanceReport,allocationReport,allocationMovements,reportExports,checkDatabase:async()=>{await db.command({ping:1});}});
        await app.ready();const cookies={};for(const[role,user]of[['ADMIN',admin],['FINANCE',finance],['VIEWER',viewer]]){
            const jti=randomBytes(32).toString('hex');await sessions.create({jti,userId:user._id,expiresAt:new Date(Date.now()+3600000)});
            cookies[role]=cookieName+'='+app.jwt.sign({sub:String(user._id),jti});}
        const http=async(c,input,{role='ADMIN',expect=c.status}={})=>{const response=await app.inject({method:'POST',url:c.route,
            headers:{origin,...(role?{cookie:cookies[role]}:{})},payload:JSON.parse(JSON.stringify(input))});
            assert.equal(response.statusCode,expect,response.body);assert.equal(response.headers['cache-control'],'no-store');return response.json();};

        const flows=[{kind:'CI',op:'REVERSE_CASH_IN'},{kind:'CI',op:'CORRECT_CASH_IN'},{kind:'CO',op:'REVERSE_CASH_OUT'},{kind:'CO',op:'CORRECT_CASH_OUT'}];
        const correction=flow=>flow.op.startsWith('CORRECT');
        const request=(flow,{sourceId=(flow.kind==='CI'?f.funding:f.original)._id,key=randomUUID(),amount=flow.kind==='CI'?1400:900}={})=>
            ({principal:actor,sourceId,operation:flow.op,input:{reason:'TN03D synthetic revision',...(correction(flow)?{correctedAmount:amount}:{}),idempotencyKey:key}});
        const execute=(flow,q=request(flow))=>revisions[flow.kind].execute(q);
        const endpoint=q=>'/api/v1/transactions/'+q.sourceId+(q.operation.endsWith('CASH_OUT')?'/cash-out':'')+'/'+(q.operation.startsWith('CORRECT')?'correction':'reversal');
        const revisionHttp=async(q,{preview=false,role='ADMIN',expect=200}={})=>{
            const input={...q.input};if(preview)delete input.idempotencyKey;
            const response=await app.inject({method:'POST',url:endpoint(q)+(preview?'/preview':''),headers:{origin,...(role?{cookie:cookies[role]}:{})},payload:JSON.parse(JSON.stringify(input))});
            assert.equal(response.statusCode,expect,response.body);assert.equal(response.headers['cache-control'],'no-store');return response.json();
        };
        const pair=async receipt=>Promise.all([receipt.reversalTransactionId,receipt.replacementTransactionId].filter(Boolean).map(id=>db.collection('financial_transactions').findOne({_id:new ObjectId(id)})));
        const counterRows=()=>db.collection('transaction_number_counters').find().sort({_id:1}).toArray();
        const assertCounters=async()=>{const rows=await counterRows();for(const row of rows){
            const tx=await db.collection('financial_transactions').find({type:row.transactionType}).toArray();
            const short=tx.map(r=>recognizeTransactionNumber(r.transactionNo,r.type)).filter(r=>r.format==='short'&&r.postingDateWib===row.postingDateWib);
            assert.ok(short.length>0);assert.equal(row.lastIssued,Math.max(...short.map(r=>r.sequence)));
        }};
        // Valid historical fixture insertion only, never a runtime posting fallback.
        const legacy=async(kind,amount=10)=>{
            await own();const original=kind==='CI'?f.funding:f.original,record={...original,_id:new ObjectId(),amount,
                transactionNo:kind+'-20261202-'+randomUUID().replaceAll('-','').toUpperCase(),idempotencyKey:randomUUID(),postedAt:new Date('2026-12-02T03:00:00Z')};
            const keys=kind==='CI'?['accountId','amount','origin','transactionAt','description','idempotencyKey']:['accountId','allocationId','amount','transactionAt','description','idempotencyKey'];
            record.requestHash=(kind==='CI'?fingerprintCashInCommand:fingerprintCashOutCommand)(Object.fromEntries(keys.map(k=>[k,record[k]])));
            await db.collection('financial_transactions').insertOne(record);
            for(const [collection,guards,owner,counter]of [['physical_account_ledgers','physical_account_balances','accountId','version'],['allocation_ledgers','allocation_balances','allocationId','sequence']]){
                const id=owner==='accountId'?f.accountId:f.allocationId,g=await db.collection(guards).findOne({[owner]:id}),direction=kind==='CI'?'IN':'OUT';
                const balanceAfter=Number(BigInt(g.balance)+(kind==='CI'?1n:-1n)*BigInt(amount));assert.ok(Number.isSafeInteger(balanceAfter)&&balanceAfter>=0);
                await db.collection(guards).updateOne({_id:g._id},{$set:{balance:balanceAfter,[counter]:g[counter]+1}});
                await db.collection(collection).insertOne({_id:new ObjectId(),transactionId:record._id,[owner]:id,...(owner==='allocationId'?{transactionType:record.type}:{}),
                    entryNo:1,direction,amount,sequence:g[counter]+1,balanceBefore:g.balance,balanceAfter,createdBy:actor._id,createdAt:record.postedAt});
            }return record;
        };
        const prepare=async flow=>{if(flow.kind==='CI'&&!correction(flow))await legacy('CI',2000);};
        for(const flow of flows){
            const label=flow.op;
            await run(label+' actual HTTP, snapshot, numbers, exact compensation, immutable source and DTO',async()=>{
                await reset();await prepare(flow);const q=request(flow),before=await immutable(q.sourceId),start=trace.length;
                const beforeBalances=await balances(),receipt=(await revisionHttp(q)).data,records=await pair(receipt);
                assert.equal(receipt.operation,flow.op);assert.equal(receipt.replayed,false);
                assert.deepEqual(Object.keys(receipt).sort(),['operation','originalTransactionId','reversalTransactionId','replacementTransactionId','originalAmount','correctedAmount','netChange','reason','postedBy','postedAt','resolutionState','replayed'].sort());
                const reversal=records[0];assert.equal(reversal.type,flow.kind==='CI'?'CASH_IN_REVERSAL':'CASH_OUT_REVERSAL');
                assert.equal(reversal.transactionNo,(flow.kind==='CI'?'CIR':'COR')+'-20261206-000001');
                for(const record of records){const n=recognizeTransactionNumber(record.transactionNo,record.type);assert.equal(n.format,'short');assert.equal(n.postingDateWib,wibPostingDate(record.postedAt));assert.equal(record.postedAt.toISOString(),at.toISOString());}
                assert.equal(records.length,correction(flow)?2:1);assert.equal((await counterRows()).length,records.length);
                assert.equal(await immutable(q.sourceId),before);await assertChains();await assertCounters();
                const expectedChange=flow.kind==='CI'?-receipt.originalAmount+(receipt.correctedAmount??0):receipt.originalAmount-(receipt.correctedAmount??0);
                const after=await balances();assert.equal(after.physical,beforeBalances.physical+expectedChange);assert.equal(after.leaf,beforeBalances.leaf+expectedChange);
                for(const collection of ['physical_account_ledgers','allocation_ledgers']){
                    const original=await db.collection(collection).find({transactionId:q.sourceId}).sort({entryNo:1}).toArray(),inverse=await db.collection(collection).find({transactionId:reversal._id}).sort({entryNo:1}).toArray();
                    assert.equal(inverse.length,original.length);for(let i=0;i<original.length;i++){assert.equal(inverse[i].amount,original[i].amount);assert.notEqual(inverse[i].direction,original[i].direction);}
                    if(records[1]){const r=inverse[0],p=await db.collection(collection).findOne({transactionId:records[1]._id});assert.ok(flow.kind==='CI'?p.sequence<r.sequence:r.sequence<p.sequence);
                        assert.equal(records[1].transactionAt.toISOString(),(flow.kind==='CI'?f.funding:f.original).transactionAt.toISOString());}
                }
                const data=trace.slice(start).filter(r=>r.transactional&&financial.includes(r.collection));assert.equal(new Set(data.map(r=>r.lsid)).size,1);
                assert.equal(data.find(r=>r.name==='find').readConcern.level,'snapshot');
                const keys=data.filter(r=>r.name==='find'&&r.collection==='transaction_number_counters').map(r=>r.filter._id);
                assert.deepEqual(keys,[...(correction(flow)?[flow.kind==='CI'?'CASH_IN:2026-12-06':'CASH_OUT:2026-12-06']:[]),flow.kind==='CI'?'CASH_IN_REVERSAL:2026-12-06':'CASH_OUT_REVERSAL:2026-12-06']);
            });
            for(const unavailable of ['missing','invalid-options','corrupt','exhausted','budget'])await run(label+' preview/replay with '+unavailable+' numbering',async()=>{
                await reset();await prepare(flow);const q=request(flow),receipt=await execute(flow,q);await own();
                const type=flow.kind==='CI'?'CASH_IN_REVERSAL':'CASH_OUT_REVERSAL';
                if(unavailable==='missing'||unavailable==='invalid-options'){await db.collection('transaction_number_counters').drop();
                    if(unavailable==='invalid-options')await db.createCollection('transaction_number_counters',{validator:{lastIssued:{$type:'int'}}});await refresh();}
                else if(unavailable==='corrupt')await db.collection('transaction_number_counters').updateOne({_id:type+':2026-12-06'},{$set:{lastIssued:0}});
                else if(unavailable==='exhausted')await db.collection('transaction_number_counters').updateOne({_id:type+':2026-12-06'},{$set:{lastIssued:999999}});
                else await db.collection('financial_transactions').insertMany(Array.from({length:129},(_,i)=>({...((flow.kind==='CI'?f.funding:f.original)),_id:new ObjectId(),type,
                    transactionNo:(flow.kind==='CI'?'CIR':'COR')+'-20261206-F0000000000040008000'+i.toString(16).toUpperCase().padStart(12,'0'),idempotencyKey:randomUUID()})));
                const before=await fingerprint();at=new Date('2026-12-07T03:00:00Z');
                revisions[flow.kind]=new(flow.kind==='CI'?CashInRevisionService:CashOutRevisionService)({...args,enabled:true,now:()=>new Date(at)});await revisions[flow.kind].initialize();
                let allocations=0;revisions[flow.kind].transactionNumbers={allocate:async()=>{allocations++;throw Error('Replay must precede numbering');}};
                const replay=(await revisionHttp(q)).data;assert.equal(replay.replayed,true);assert.equal(replay.reversalTransactionId,receipt.reversalTransactionId);assert.equal(allocations,0);assert.equal(await fingerprint(),before);
                if(unavailable==='missing'||unavailable==='invalid-options'){await own();if(unavailable==='invalid-options')await db.collection('transaction_number_counters').drop();await initializeTransactionNumberCounters(db);await refresh();}
            });
            for(const point of ['first-allocation','all-allocations','record','before-commit'])await run(label+' rollback '+point,async()=>{
                await reset();await prepare(flow);const w=revisions[flow.kind];
                if(point.includes('allocation')){const {TransactionNumberRepository}=await import('../src/modules/transactions/transaction-number-repository.js');
                    w.transactionNumbers=new TransactionNumberRepository(args);const allocate=w.transactionNumbers.allocate.bind(w.transactionNumbers);let calls=0;
                    w.transactionNumbers.allocate=async value=>{const result=await allocate(value);if(++calls===(point==='first-allocation'?1:correction(flow)?2:1))throw Error('Injected definite rollback');return result;};
                }else if(point==='record'){const insert=w.repository.insertOperation.bind(w.repository);w.repository.insertOperation=async value=>{await insert(value);throw Error('Injected record rollback');};}
                if(point==='before-commit'){const start=client.startSession.bind(client);client.startSession=(...a)=>{const session=start(...a);if(a[0]?.explicit!==false)session.commitTransaction=async()=>{throw Error('Injected before commit');};return session;};
                    try{await unchanged(label+'-'+point,()=>execute(flow));}finally{client.startSession=start;}
                }else await unchanged(label+'-'+point,()=>execute(flow));
            });
            const writes=[['balances','applyMovement',correction(flow)?2:1],['ledger','append',correction(flow)?2:1],
                ['allocationBalances',flow.kind==='CI'?'applyReversalMovement':'applyCashOutReversalMovement',1],['allocationLedger',flow.kind==='CI'?'appendReversal':'appendCashOutReversal',1],
                ...(correction(flow)?[['allocationBalances','applyMovement',1],['allocationLedger','append',1]]:[])];
            for(const[dependency,method,count]of writes)for(let n=1;n<=count;n++)for(const timing of ['before','after'])await run(label+' '+timing+' '+dependency+'.'+method+'#'+n,async()=>{
                await reset();await prepare(flow);const object=revisions[flow.kind][dependency],original=object[method].bind(object);let calls=0;
                object[method]=async(...params)=>{const selected=++calls===n;if(selected&&timing==='before')throw Error('Injected financial boundary');const result=await original(...params);if(selected&&timing==='after')throw Error('Injected financial boundary');return result;};
                await unchanged(label+'-'+dependency+'-'+method+'-'+n+'-'+timing,()=>execute(flow));
            });
            for(const state of ['missing','invalid-options','corrupt','exhausted','budget'])await run(label+' new commit fails closed '+state,async()=>{
                await reset();await prepare(flow);const type=flow.kind==='CI'?'CASH_IN_REVERSAL':'CASH_OUT_REVERSAL',prefix=flow.kind==='CI'?'CIR':'COR';
                if(state==='missing'||state==='invalid-options'){await own();await db.collection('transaction_number_counters').drop();if(state==='invalid-options')await db.createCollection('transaction_number_counters',{validator:{lastIssued:{$type:'int'}}});await refresh();}
                else if(state==='corrupt')await db.collection('transaction_number_counters').insertOne({_id:type+':2026-12-06',transactionType:type,postingDateWib:'2026-12-06',lastIssued:0});
                else if(state==='budget')await db.collection('financial_transactions').insertMany(Array.from({length:129},(_,i)=>({...f.original,_id:new ObjectId(),type,
                    transactionNo:prefix+'-20261206-F0000000000040008000'+i.toString(16).toUpperCase().padStart(12,'0'),idempotencyKey:randomUUID()})));
                else {const receipt=await execute(flow);const record=(await pair(receipt))[0];await db.collection('transaction_number_counters').updateOne({_id:type+':2026-12-06'},{$set:{lastIssued:999999}});
                    await db.collection('financial_transactions').insertOne({...record,_id:new ObjectId(),reversesTransactionId:new ObjectId(),transactionNo:prefix+'-20261206-999999',idempotencyKey:randomUUID()});}
                // Use another valid legacy source if the exhaustion setup already resolved the first.
                const source=state==='exhausted'?await legacy(flow.kind,10):null;
                const q=request(flow,source?{sourceId:source._id,amount:9}:{}),before=await fingerprint();
                // Preview revalidates financial readiness but never numbering readiness.
                await revisionHttp(q,{preview:true});assert.equal(await fingerprint(),before);
                const status=state==='corrupt'?500:state==='exhausted'?409:503,result=await revisionHttp(q,{expect:status});
                assert.equal(result.error.code,state==='corrupt'?(flow.kind==='CI'?'INTERNAL_ERROR':'CASH_OUT_REVISION_DATA_INVALID'):state==='exhausted'?'TRANSACTION_NUMBER_EXHAUSTED':'TRANSACTION_NUMBER_NOT_READY');
                assert.ok(!JSON.stringify(result).includes(name));assert.equal(await fingerprint(),before);
                if(state==='missing'||state==='invalid-options'){await own();if(state==='invalid-options')await db.collection('transaction_number_counters').drop();await initializeTransactionNumberCounters(db);await refresh();}
            });
            await run(label+' actual same-key race, changed intent and source uniqueness',async()=>{
                await reset();await prepare(flow);const q=request(flow),both=await Promise.all([execute(flow,q),execute(flow,q)]);assert.equal(both[0].reversalTransactionId,both[1].reversalTransactionId);
                const before=await fingerprint();await assert.rejects(execute(flow,{...q,input:{...q.input,reason:'Changed'}}),{code:'IDEMPOTENCY_CONFLICT'});assert.equal(await fingerprint(),before);await assertChains();await assertCounters();
                await reset();await prepare(flow);const settled=await Promise.allSettled([execute(flow),execute(flow)]);
                assert.equal(settled.filter(r=>r.status==='fulfilled').length,1);assert.equal(await db.collection('financial_transactions').countDocuments({reversesTransactionId:(flow.kind==='CI'?f.funding:f.original)._id}),1);await assertChains();await assertCounters();
            });
            for(const committed of [true,false])await run(label+' controlled unknown outcome '+committed,async()=>{
                await reset();await prepare(flow);const start=client.startSession.bind(client);let injected=false,callbacks=0;
                client.startSession=(...a)=>{const s=start(...a);if(a[0]?.explicit===false||injected)return s;injected=true;const transaction=s.withTransaction.bind(s);
                    s.withTransaction=async(...params)=>{callbacks++;if(committed)await transaction(...params);const error=new MongoServerError({code:91});error.addErrorLabel('UnknownTransactionCommitResult');throw error;};return s;};
                try{const q=request(flow);if(committed){const receipt=await execute(flow,q);assert.equal(receipt.replayed,true);const numbers=(await pair(receipt)).map(r=>r.transactionNo);
                        await post(configs.find(c=>c.kind===flow.kind));const before=await fingerprint(),replay=await execute(flow,q);assert.deepEqual((await pair(replay)).map(r=>r.transactionNo),numbers);assert.equal(await fingerprint(),before);await assertChains();}
                    else{const before=await fingerprint();const response=await revisionHttp(q,{expect:503});assert.equal(response.error.code,'COMMIT_OUTCOME_UNKNOWN');assert.equal(await fingerprint(),before);}
                    assert.equal(callbacks,1);
                }finally{client.startSession=start;}
            });
            await run(label+' role, flag, forged time and preview isolation',async()=>{
                await reset();await prepare(flow);const q=request(flow),before=await fingerprint();
                for(const role of ['FINANCE','VIEWER',null])await revisionHttp(q,{role,expect:role?403:401});
                await revisionHttp({...q,input:{...q.input,operationAt:at.toISOString()}},{expect:400});
                const writer=revisions[flow.kind],allocate=writer.transactionNumbers;writer.transactionNumbers={allocate:()=>{throw Error('Preview allocated');}};
                const preview=await revisionHttp(q,{preview:true});assert.ok(!JSON.stringify(preview).includes('transactionNo'));assert.equal(await fingerprint(),before);writer.transactionNumbers=allocate;
                writer.enabled=false;await revisionHttp(q,{expect:503});assert.equal(await fingerprint(),before);
            });

            await run(label+' BUSY bounded explicit attempts and number collision never renumbers',async()=>{
                await reset();await prepare(flow);const {TransactionNumberRepository}=await import('../src/modules/transactions/transaction-number-repository.js');
                let repo=new TransactionNumberRepository(args),calls=0;revisions[flow.kind].transactionNumbers=repo;
                repo.counters.insertOne=async document=>{calls++;throw new MongoServerError({code:11000,keyPattern:{_id:1},keyValue:{_id:document._id}});};
                let before=await fingerprint(),response=await revisionHttp(request(flow),{expect:503});assert.equal(response.error.code,'TRANSACTION_NUMBER_BUSY');assert.equal(calls,3);assert.equal(await fingerprint(),before);
                await reset();await prepare(flow);const independent=await legacy(flow.kind,10),first=await execute(flow,request(flow,{sourceId:independent._id,amount:9})),stored=(await pair(first))[0];
                repo=new TransactionNumberRepository(args);const allocate=repo.allocate.bind(repo);calls=0;revisions[flow.kind].transactionNumbers=repo;
                repo.allocate=async q=>{calls++;const result=await allocate(q);return q.transactionType.endsWith('_REVERSAL')?stored.transactionNo:result;};
                before=await fingerprint();response=await revisionHttp(request(flow),{expect:500});assert.equal(response.error.code,flow.kind==='CI'?'INTERNAL_ERROR':'CASH_OUT_REVISION_DATA_INVALID');
                assert.equal(calls,correction(flow)?2:1);assert.equal(await fingerprint(),before);
            });

        }
        for(const kind of ['CI','CO']){
            const flow={kind,op:kind==='CI'?'CORRECT_CASH_IN':'CORRECT_CASH_OUT'},reversalFlow={kind,op:kind==='CI'?'REVERSE_CASH_IN':'REVERSE_CASH_OUT'},type=kind==='CI'?'CASH_IN':'CASH_OUT',rType=type+'_REVERSAL';
            for(const first of [false,true])for(const second of [false,true])await run(kind+' two counter states '+first+'/'+second,async()=>{
                await reset();if(first)await post(configs.find(c=>c.kind===kind));
                if(second){const old=await legacy(kind);await execute(reversalFlow,request(reversalFlow,{sourceId:old._id}));}
                const before=await counterRows(),receipt=await execute(flow);const after=await counterRows();
                for(const t of [type,rType])assert.equal(after.find(r=>r.transactionType===t).lastIssued,(before.find(r=>r.transactionType===t)?.lastIssued??0)+1);
                assert.equal((await pair(receipt)).length,2);await assertChains();await assertCounters();
            });
            for(const condition of ['exhausted','corrupt','readiness','budget'])await run(kind+' second namespace '+condition+' rolls back first',async()=>{
                await reset();if(condition==='exhausted'){const old=await legacy(kind);const rec=(await pair(await execute(reversalFlow,request(reversalFlow,{sourceId:old._id}))))[0];
                    await db.collection('transaction_number_counters').updateOne({_id:rType+':2026-12-06'},{$set:{lastIssued:999999}});
                    await db.collection('financial_transactions').insertOne({...rec,_id:new ObjectId(),reversesTransactionId:new ObjectId(),idempotencyKey:randomUUID(),transactionNo:(kind==='CI'?'CIR':'COR')+'-20261206-999999'});
                }else if(condition==='corrupt')await db.collection('transaction_number_counters').insertOne({_id:rType+':2026-12-06',transactionType:rType,postingDateWib:'2026-12-06',lastIssued:0});
                else if(condition==='budget')await db.collection('financial_transactions').insertMany(Array.from({length:129},(_,i)=>({...f.original,_id:new ObjectId(),type:rType,
                    transactionNo:(kind==='CI'?'CIR':'COR')+'-20261206-F0000000000040008000'+i.toString(16).toUpperCase().padStart(12,'0'),idempotencyKey:randomUUID()})));
                else {const {TransactionNumberRepository}=await import('../src/modules/transactions/transaction-number-repository.js');const repo=new TransactionNumberRepository(args),allocate=repo.allocate.bind(repo);let calls=0;
                    repo.allocate=async q=>{if(++calls===2)throw new TransactionNumberRepositoryError('TRANSACTION_NUMBER_NOT_READY','Controlled second preflight unavailability');return allocate(q);};revisions[kind].transactionNumbers=repo;}
                await unchanged(kind+'-second-'+condition,()=>execute(flow));assert.ok(!(await counterRows()).some(r=>r.transactionType===type));
            });
            await run(kind+' A01 actual aborted candidate interleaving retains IDs key hash time',async()=>{
                await reset();const w=revisions[kind],insert=w.repository.insertOperation.bind(w.repository),attempts=[];let first=true;
                const marker=new TransactionNumberRepositoryError('TRANSACTION_NUMBER_COUNTER_CONFLICT','Controlled CAS abort','CAS');
                w.repository.insertOperation=async value=>{attempts.push({r:String(value.reversal._id),p:String(value.replacement._id),key:value.replacement.idempotencyKey,
                    at:value.reversal.postedAt.toISOString(),hash:value.reversal.requestHash,rn:value.reversal.transactionNo,pn:value.replacement.transactionNo});await insert(value);if(first){first=false;throw marker;}};
                const start=client.startSession.bind(client);let interleaved=false;
                client.startSession=(...a)=>{const s=start(...a);if(a[0]?.explicit===false)return s;const tx=s.withTransaction.bind(s);
                    s.withTransaction=async(...params)=>{try{return await tx(...params);}catch(error){if(error===marker&&!interleaved){assert.equal(s.transaction.state,'TRANSACTION_ABORTED');interleaved=true;await post(configs.find(c=>c.kind===kind),command(kind,{amount:10}));}throw error;}};return s;};
                try{const q=request(flow),receipt=await execute(flow,q);assert.equal(attempts.length,2);const stable=row=>Object.fromEntries(Object.entries(row).filter(([k])=>!['rn','pn'].includes(k)));
                    assert.deepEqual(stable(attempts[0]),stable(attempts[1]));assert.notEqual(attempts[0].pn,attempts[1].pn);assert.equal((await pair(receipt))[1].transactionNo,attempts[1].pn);
                    const before=await fingerprint(),replay=await execute(flow,q);assert.equal(replay.reversalTransactionId,receipt.reversalTransactionId);assert.equal(await fingerprint(),before);await assertChains();await assertCounters();
                }finally{client.startSession=start;}
            });
            await run(kind+' stable operation time across driver retry at WIB midnight',async()=>{
                await reset();at=new Date('2026-12-31T16:59:59.999Z');const w=revisions[kind],insert=w.repository.insertOperation.bind(w.repository);let first=true;const attempts=[];
                w.repository.insertOperation=async value=>{attempts.push({r:String(value.reversal._id),p:String(value.replacement._id),key:value.replacement.idempotencyKey,at:value.reversal.postedAt.toISOString()});await insert(value);
                    if(first){first=false;at=new Date('2026-12-31T17:00:00Z');const e=new MongoServerError({code:112});e.addErrorLabel('TransientTransactionError');throw e;}};
                const receipt=await execute(flow);assert.equal(attempts.length,2);assert.deepEqual(attempts[0],attempts[1]);
                for(const r of await pair(receipt)){assert.equal(r.postedAt.toISOString(),'2026-12-31T16:59:59.999Z');assert.equal(recognizeTransactionNumber(r.transactionNo,r.type).postingDateWib,'2026-12-31');}
                w.repository.insertOperation=insert;const source=await legacy(kind),next=await execute(reversalFlow,request(reversalFlow,{sourceId:source._id}));assert.ok((await pair(next))[0].transactionNo.includes('-20270101-'));await assertCounters();
            });
            await run(kind+' shared ordinary replacement namespace and full reversal',async()=>{
                await reset();const c=configs.find(c=>c.kind===kind),source=await post(c),receipt=await execute(flow,request(flow,{sourceId:source._id,amount:90}));
                assert.equal(source.transactionNo,kind+'-20261206-000001');assert.equal((await pair(receipt))[1].transactionNo,kind+'-20261206-000002');
                const last=await post(c,command(kind,{amount:50}));assert.equal(last.transactionNo,kind+'-20261206-000003');
                const before=(await counterRows()).find(r=>r.transactionType===type).lastIssued;
                await execute(reversalFlow,request(reversalFlow,{sourceId:last._id}));assert.equal((await counterRows()).find(r=>r.transactionType===type).lastIssued,before);
                assert.equal((await counterRows()).find(r=>r.transactionType===rType).lastIssued,2);await assertChains();await assertCounters();
            });
            for(const scope of ['same-reversals','same-corrections','ordinary-correction'])for(const existing of [false,true])await run(kind+' actual concurrency '+scope+' existing='+existing,async()=>{
                await reset();if(existing){const seed=await legacy(kind,10);await execute(flow,request(flow,{sourceId:seed._id,amount:9}));}const a=await legacy(kind,30),b=await legacy(kind,40),start=performance.now(),f1=scope==='same-reversals'?reversalFlow:flow;
                const calls=[execute(f1,request(f1,{sourceId:a._id,amount:20})),scope==='ordinary-correction'?post(configs.find(c=>c.kind===kind),command(kind,{amount:10})):execute(f1,request(f1,{sourceId:b._id,amount:25}))];
                await Promise.all(calls);const elapsedMs=performance.now()-start;evidence.timings.push({flow:kind+'-'+scope,existing,samples:1,concurrency:2,medianMs:elapsedMs,observedUpperMs:elapsedMs});await assertChains();await assertCounters();
            });
            await run(kind+' mixed historical/short chain and resolved source rejects',async()=>{
                await reset();const original=await legacy(kind,100),first=await execute(flow,request(flow,{sourceId:original._id,amount:90}));
                // Model a legitimate historical legacy replacement without rewriting any original/source.
                // This fixture transition occurs only after reset and is not a runtime writer path.
                const child=(await pair(first))[1];await db.collection('financial_transactions').updateOne({_id:child._id},{$set:{transactionNo:kind+'-20261206-'+randomUUID().replaceAll('-','').toUpperCase()}});
                // Remove only the no-longer-valid synthetic replacement namespace counter fixture.
                await db.collection('transaction_number_counters').deleteOne({_id:type+':2026-12-06'});
                const historical=await immutable(child._id),second=await execute(flow,request(flow,{sourceId:child._id,amount:95}));
                const last=(await pair(second))[1];await execute(reversalFlow,request(reversalFlow,{sourceId:last._id}));
                assert.equal(await immutable(child._id),historical);await unchanged('resolved-'+kind,()=>execute(flow,request(flow,{sourceId:original._id,amount:80})));await assertChains();await assertCounters();
            });
        }
        await run('Independent CI/CO correction concurrency and cross-writer actor key',async()=>{
            await reset();await Promise.all([execute(flows[1]),execute(flows[3])]);await assertChains();await assertCounters();
            await reset();const key=randomUUID();await post(configs[0],command('CI',{idempotencyKey:key}));for(const flow of [flows[1],flows[3]])await unchanged('cross-writer-'+flow.kind,()=>execute(flow,request(flow,{key})),'IDEMPOTENCY_CONFLICT');
        });
        for(const kind of ['CI','CO'])await run(kind+' receipt corrupt or unavailable does not reallocate',async()=>{
            await reset();const flow=flows.find(f=>f.kind===kind&&correction(f)),q=request(flow),receipt=await execute(flow,q),w=revisions[kind];
            const root=await db.collection('financial_transactions').findOne({_id:new ObjectId(receipt.reversalTransactionId)});
            await db.collection('financial_transactions').updateOne({_id:root._id},{$unset:{requestHash:''}});
            await unchanged('malformed-receipt-'+kind,()=>execute(flow,q));const before=await fingerprint(),lookup=w.repository.findByKey.bind(w.repository);
            w.repository.findByKey=async()=>{throw Error('Controlled unreadable receipt');};await assert.rejects(execute(flow,q));assert.equal(await fingerprint(),before);w.repository.findByKey=lookup;
        });

        for(const kind of ['CI','CO'])for(const recovery of ['missing','unavailable','malformed'])await run(kind+' committed unknown response with '+recovery+' receipt stays uncertain',async()=>{
            await reset();const flow=flows.find(f=>f.kind===kind&&correction(f)),q=request(flow),w=revisions[kind],lookup=w.lookupReceipt.bind(w),start=client.startSession.bind(client);let injected=false,callbacks=0;
            w.lookupReceipt=async()=>{if(recovery==='missing')return null;throw Object.assign(Error('Controlled receipt failure'),{code:recovery==='malformed'?'DATA_INVALID':'UNAVAILABLE'});};
            client.startSession=(...args)=>{const session=start(...args);if(args[0]?.explicit===false||injected)return session;injected=true;const tx=session.withTransaction.bind(session);
                session.withTransaction=async(...params)=>{callbacks++;await tx(...params);const error=new MongoServerError({code:91});error.addErrorLabel('UnknownTransactionCommitResult');throw error;};return session;};
            try{const response=await revisionHttp(q,{expect:503});assert.equal(response.error.code,'COMMIT_OUTCOME_UNKNOWN');assert.equal(callbacks,1);
                assert.equal(await db.collection('financial_transactions').countDocuments({reversesTransactionId:q.sourceId}),1);await assertChains();await assertCounters();}
            finally{client.startSession=start;w.lookupReceipt=lookup;}
            const before=await fingerprint(),receipt=await execute(flow,q);assert.equal(receipt.replayed,true);assert.equal(await fingerprint(),before);
        });

        await run('Actual mixed readers Dashboard History Detail reporting and six CSV schemas read only',async()=>{
            await reset();const source=await post(configs[0]);await execute(flows[1],request(flows[1],{sourceId:source._id,amount:90}));await execute(flows[3]);
            const before=await fingerprint(),flowReport=await cashFlow.read({month:'2026-12'});assert.equal(flowReport.totals.netCashIn,1590);assert.equal(flowReport.totals.netCashOut,900);assert.equal(flowReport.totals.netExternalMovement,690);
            const dashboardReport=await dashboard.overview({month:'2026-12'});assert.equal(dashboardReport.netCashIn,1590);assert.equal(dashboardReport.netCashOut,900);assert.equal(dashboardReport.physicalTotal,690);assert.equal(dashboardReport.allocationTotal,690);
            const history=await app.inject({url:'/api/v1/transactions',headers:{cookie:cookies.ADMIN}});assert.equal(history.statusCode,200,history.body);
            const records=await db.collection('financial_transactions').find().sort({postedAt:-1,_id:-1}).toArray();
            assert.deepEqual(history.json().items.map(r=>r.id),records.map(r=>String(r._id)));
            for(const record of records){const response=await app.inject({url:'/api/v1/transactions/'+record._id,headers:{cookie:cookies.ADMIN}});assert.equal(response.statusCode,200,response.body);assert.ok(response.body.includes(record.transactionNo));}
            for(const url of ['/api/v1/dashboard/overview?month=2026-12','/api/v1/reports/cash-flow?month=2026-12','/api/v1/reports/account-balances','/api/v1/reports/allocations',
                '/api/v1/reports/cash-out-summary?month=2026-12','/api/v1/reports/account-movements?month=2026-12&accountId='+f.accountId,'/api/v1/reports/allocation-movements?month=2026-12&allocationId='+f.allocationId]){
                const response=await app.inject({url,headers:{cookie:cookies.ADMIN}});assert.equal(response.statusCode,200,response.body);
            }
            for(const [route,query]of [['cash-flow','month=2026-12'],['account-balances',''],['allocations',''],['cash-out-summary','month=2026-12'],
                ['account-movements','month=2026-12&accountId='+f.accountId],['allocation-movements','month=2026-12&allocationId='+f.allocationId]]){
                const response=await app.inject({url:'/api/v1/reports/'+route+'/export.csv?'+query,headers:{cookie:cookies.ADMIN,origin}});assert.equal(response.statusCode,200,response.body);
                if(route==='account-movements'||route==='allocation-movements')for(const r of records)assert.ok(response.body.includes(r.transactionNo));
            }assert.equal(await fingerprint(),before);await assertChains();await assertCounters();
        });
        for(const flow of flows)await run(flow.op+' bounded actual timing',async()=>{
            const values=[],replays=[];for(let i=0;i<5;i++){await reset();await prepare(flow);const q=request(flow);let start=performance.now();await execute(flow,q);values.push(performance.now()-start);
                start=performance.now();await execute(flow,q);replays.push(performance.now()-start);}
            const stats=v=>{v.sort((a,b)=>a-b);return{medianMs:v[2],observedUpperMs:v[4]};};evidence.timings.push({flow:flow.op,samples:5,concurrency:1,posting:stats(values),replay:stats(replays)});
        });
        for(const kind of ['CI','CO'])await run(kind+' near-bound chain preserves current limit and atomic rejection',async()=>{
            await reset();const flow=flows.find(f=>f.kind===kind&&correction(f));let source=await legacy(kind,100),count=0,stopped=false,last;
            const start=performance.now();
            for(let i=0;i<(kind==='CI'?70:32);i++){const q=request(flow,{sourceId:source._id,amount:source.amount===100?90:100}),before=await fingerprint();
                try{last=await execute(flow,q);count++;source=(await pair(last))[1];}catch(error){assert.equal(await fingerprint(),before);if(kind==='CO')assert.equal(error.code,'REVISION_LIMIT_EXCEEDED');else assert.ok(['REVISION_DATA_INVALID','DATA_INVALID'].includes(error.code));stopped=true;break;}}
            assert.ok(stopped);if(kind==='CO'){assert.equal(count,31);const final=await execute({kind,op:'REVERSE_CASH_OUT'},request({kind,op:'REVERSE_CASH_OUT'},{sourceId:source._id}));assert.ok(final.reversalTransactionId);}
            await assertChains();await assertCounters();evidence.timings.push({flow:kind+'-chain-boundary',committedCorrections:count,elapsedMs:performance.now()-start,concurrency:1,samples:1});
        });
        evidence.testCount=evidence.tests.length;evidence.acceptance='READY_FOR_TN04_REVIEW_ONLY';
    }finally{
        try{await app?.close();if(owned){await own();await db.dropDatabase();assert.deepEqual(await inventory(),beforeInventory);
            evidence.cleanup={ownedDatabaseRemoved:true,unrelatedInventoryUnchanged:true};
            await fs.writeFile(path.join(local,name,'completed.json'),JSON.stringify(evidence,null,2)+'\n',{mode:0o600,flag:'wx'});}}
        finally{await client.close();}
    }
    console.log('TN03D_EVIDENCE '+JSON.stringify(evidence));
});
