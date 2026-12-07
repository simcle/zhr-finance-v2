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
const name = process.env.ZHR_TN03C_TEST_DATABASE;
if (process.env.NODE_ENV !== 'test' || !/^zhr_tn03c_test_[a-f0-9]{32}$/.test(name ?? '') ||
    process.env.ZHR_TN03C_WRITE_APPROVAL !== name ||
    ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key => process.env[key])) throw Error('Explicit fresh TN03C isolation required');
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
        throw Error('TN03B isolated deployment verification failed');
    }
}

const financial = ['physical_accounts','physical_account_audits','allocations','allocation_audits','allocation_hierarchy_control',
    'allocation_policy_versions','allocation_policy_state','allocation_policy_audits','financial_transactions','physical_account_balances',
    'physical_account_ledgers','allocation_balances','allocation_ledgers','transaction_number_counters'];
const allowed = ['_tn03c_ownership',...financial,'auth_users','auth_user_audits','auth_sessions'];
const digest = value => createHash('sha256').update(BSON.EJSON.stringify(value,null,0,{relaxed:false})).digest('hex');
const configs = [
    {kind:'CI',type:'CASH_IN',Class:CashInPostingService,method:'postCashIn',create:'createPostedCashIn',route:'/api/v1/transactions/cash-in',status:201},
    {kind:'CO',type:'CASH_OUT',Class:CashOutPostingService,method:'postCashOut',create:'createPostedCashOut',route:'/api/v1/transactions/cash-out',status:201},
    {kind:'BT',type:'BOOK_TRANSFER',Class:BookTransferPostingService,method:'postBookTransfer',create:'createPostedBookTransfer',route:'/api/v1/transactions/book-transfers',status:200},
    {kind:'RA',type:'ALLOCATION_REALLOCATION',Class:AllocationReallocationPostingService,method:'postAllocationReallocation',create:'createPostedAllocationReallocation',route:'/api/v1/transactions/reallocation',status:201}
];
test('TN03C ordinary financial writers actual MongoDB and HTTP acceptance',async t=>{
    const {client,config}=await connect(),db=client.db(name),token=randomBytes(32).toString('hex');
    let owned=false,catalog,app,f,writers,at=new Date('2026-12-06T03:00:00Z');
    const evidence={kind:'TN03C_ACTUAL_ORDINARY_WRITERS',databaseName:name,deploymentFingerprint:config.deployment.fingerprint,
        tests:[],rollbacks:[],concurrency:[],timings:[],faults:[]};
    const inventory=async()=>(await client.db('admin').admin().listDatabases({nameOnly:true})).databases.map(d=>d.name).sort();
    const beforeInventory=await inventory();
    const own=async()=>{
        await verifyDeployment(client,config);
        assert.deepEqual(await db.collection('_tn03c_ownership').findOne({_id:'OWNED'}),{_id:'OWNED',token,databaseName:name,kind:'synthetic-ordinary-writers'});
        assert.deepEqual((await db.listCollections({},{nameOnly:false}).toArray()).map(c=>[c.name,c.info.uuid.toString('hex')]).sort(),catalog);
    };
    const refresh=async()=>{await verifyDeployment(client,config);assert.equal((await db.collection('_tn03c_ownership').findOne({_id:'OWNED'}))?.token,token);
        const rows=await db.listCollections({},{nameOnly:false}).toArray();assert.ok(rows.every(r=>allowed.includes(r.name)));catalog=rows.map(c=>[c.name,c.info.uuid.toString('hex')]).sort();};
    const fingerprint=async()=>digest(await Promise.all(financial.map(async n=>[n,await db.collection(n).find({}).sort({_id:1}).toArray()])));
    const run=async(label,action)=>{let passed=false;await t.test(label,async()=>{await action();passed=true;evidence.tests.push(label);});if(!passed)throw Error('TN03C financial acceptance failed');};
    const args={client,databaseName:name};
    const makeWriters=()=>Object.fromEntries(configs.map(c=>[c.kind,new c.Class({...args,now:()=>new Date(at)})]));
    let actor,second,users,sessions;
    const command=(kind,changes={})=>({
        ...(kind==='CI'?{accountId:f.accountId,amount:100,origin:'MANUAL',transactionAt:new Date('2026-01-01'),description:'TN03C'}:
            kind==='CO'?{accountId:f.accountId,allocationId:f.allocationId,amount:100,transactionAt:new Date('2026-01-01'),description:'TN03C'}:
            kind==='BT'?{sourceAccountId:f.accountId,destinationAccountId:co04id(401),amount:100}:
                {sourceAllocationId:f.allocationId,destinationAllocationId:co04id(801),amount:100,transactionAt:new Date('2026-01-01'),description:'TN03C'}),
        idempotencyKey:randomUUID(),...changes});
    const post=(c,input=command(c.kind),actorId=actor._id)=>writers[c.kind][c.method]({input,actorId});
    const reset=async()=>{await own();for(const n of financial)await db.collection(n).deleteMany({});
        f=co04Fixture({actorId:actor._id});for(const[n,rows]of Object.entries(f.data))if(rows.length)await db.collection(n).insertMany(rows);
        at=new Date('2026-12-06T03:00:00Z');writers=makeWriters();};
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
        await db.createCollection('_tn03c_ownership');await db.collection('_tn03c_ownership').insertOne({_id:'OWNED',token,databaseName:name,kind:'synthetic-ordinary-writers'});
        for(const n of allowed.filter(n=>n!=='_tn03c_ownership'))await db.createCollection(n);
        await refresh();owned=true;await own();
        for(const spec of REVISION_INDEXES){const{collection,key,name,...options}=spec;await db.collection(collection).createIndex(key,{name,unique:true,...options});}
        writers=makeWriters();for(const w of Object.values(writers))await w.ensureIndexes();
        users=new UserRepository(args);sessions=new AuthSessionRepository(args);await users.ensureIndexes();await sessions.ensureIndexes();
        const accounts=new AccountRepository(args);await accounts.ensureIndexes();
        const password='Synthetic-'+randomBytes(24).toString('hex')+'!';
        const admin=await users.create({input:{email:'admin@tn03c.example.invalid',password,role:'ADMIN'},actorId:new ObjectId()});
        const finance=await users.create({input:{email:'finance@tn03c.example.invalid',password,role:'FINANCE'},actorId:admin._id});
        const viewer=await users.create({input:{email:'viewer@tn03c.example.invalid',password,role:'VIEWER'},actorId:admin._id});
        actor={_id:admin._id,role:'ADMIN',status:'ACTIVE'};second=finance._id;await reset();
        const readArgs={...args,now:()=>new Date('2027-02-01')};
        const financialReads=new FinancialTransactionReadRepository(args),cashFlow=new CashFlowReadRepository(readArgs),accountMovements=new AccountMovementReadRepository(readArgs);
        const accountBalanceReport=new AccountBalanceReadRepository(readArgs),allocationReport=new AllocationReportReadRepository(readArgs),allocationMovements=new AllocationMovementReadRepository(readArgs);
        const reportExports=new ReportExportService({cashFlow,accountMovements,accountBalanceReport,allocationReport,allocationMovements,now:readArgs.now});
        const origin='https://tn03c.example.invalid',cookieName='tn03c_synthetic',authConfig={jwtSecret:randomUUID()+randomUUID(),cookieName,allowedOrigin:origin,secureCookie:false,sessionSeconds:3600};
        const services={cashIn:{postCashIn:q=>writers.CI.postCashIn(q)},cashOut:{postCashOut:q=>writers.CO.postCashOut(q)},reallocation:{postAllocationReallocation:q=>writers.RA.postAllocationReallocation(q)}};
        app=createApp({accounts,auth:{users,sessions,authConfig},financialPostings:services,bookTransfers:{postBookTransfer:q=>writers.BT.postBookTransfer(q)},
            financialReads,cashFlow,accountMovements,accountBalanceReport,allocationReport,allocationMovements,reportExports,checkDatabase:async()=>{await db.command({ping:1});}});
        await app.ready();const cookies={};for(const[role,user]of[['ADMIN',admin],['FINANCE',finance],['VIEWER',viewer]]){
            const jti=randomBytes(32).toString('hex');await sessions.create({jti,userId:user._id,expiresAt:new Date(Date.now()+3600000)});
            cookies[role]=cookieName+'='+app.jwt.sign({sub:String(user._id),jti});}
        const http=async(c,input,{role='ADMIN',expect=c.status}={})=>{const response=await app.inject({method:'POST',url:c.route,
            headers:{origin,...(role?{cookie:cookies[role]}:{})},payload:JSON.parse(JSON.stringify(input))});
            assert.equal(response.statusCode,expect,response.body);assert.equal(response.headers['cache-control'],'no-store');return response.json();};
        for(const c of configs){
            await run(c.kind+' HTTP first/second posting, financial effects and strict DTO',async()=>{
                await reset();const traceStart=trace.length,input=command(c.kind),response=await http(c,input),data=response.data??response.transaction;
                assert.equal(data.transactionNo,c.kind+'-20261206-000001');const stored=await db.collection('financial_transactions').findOne({_id:new ObjectId(data.id)});
                assert.equal(wibPostingDate(stored.postedAt),'2026-12-06');assert.equal(stored.postedAt.toISOString(),at.toISOString());
                assert.deepEqual(await balances(),expected[c.kind]);await assertChains();
                const transactional=trace.slice(traceStart).filter(row=>row.transactional&&financial.includes(row.collection));
                assert.ok(transactional.length>0);assert.equal(new Set(transactional.map(row=>row.lsid)).size,1);
                const firstRead=transactional.find(row=>row.name==='find');
                if(c.kind==='BT')assert.equal(firstRead.readConcern,undefined);else assert.equal(firstRead.readConcern.level,'snapshot');
                evidence.sessions??=[];evidence.sessions.push({kind:c.kind,sameSession:true,readConcern:firstRead.readConcern??null});
                assert.ok(!JSON.stringify(response).includes('requestHash'));assert.ok(!JSON.stringify(response).includes('lastIssued'));
                const next=await post(c);assert.equal(next.transactionNo,c.kind+'-20261206-000002');
                assert.equal((await db.collection('transaction_number_counters').findOne({_id:c.type+':2026-12-06'})).lastIssued,2);
                assert.equal((await db.collection('financial_transactions').findOne({_id:f.original._id})).transactionNo,f.original.transactionNo);
            });
            await run(c.kind+' source-of-truth replay inside transaction before fence/allocator',async()=>{
                await reset();const input=command(c.kind),first=await post(c,input);
                await own();await db.collection('transaction_number_counters').drop();await refresh();
                const before=await fingerprint(),w=writers[c.kind],lookup=w.transactions.findByActorAndKey.bind(w.transactions);let calls=0,allocations=0;
                w.transactions.findByActorAndKey=q=>++calls===1?null:lookup(q);
                const allocate=w.transactionNumbers.allocate.bind(w.transactionNumbers);w.transactionNumbers.allocate=async q=>{allocations++;return allocate(q);};
                const replay=await post(c,input);assert.equal(String(replay._id),String(first._id));assert.equal(allocations,0);assert.equal(await fingerprint(),before);
                assert.ok(calls>=2);
                await own();await initializeTransactionNumberCounters(db);await refresh();
            });
            for(const blocked of ['exhausted','missing-collection','corrupt','budget'])await run(c.kind+' replay survives '+blocked+' after reconstruction/later day',async()=>{
                await reset();const input=command(c.kind),first=await post(c,input);await own();
                if(blocked==='missing-collection'){await db.collection('transaction_number_counters').drop();await refresh();}
                if(blocked==='corrupt')await db.collection('transaction_number_counters').updateOne({_id:c.type+':2026-12-06'},{$set:{lastIssued:0}});
                if(blocked==='exhausted')await db.collection('transaction_number_counters').updateOne({_id:c.type+':2026-12-06'},{$set:{lastIssued:999999}});
                if(blocked==='budget'&&c.kind!=='RA')await db.collection('financial_transactions').insertMany(Array.from({length:129},(_,i)=>({...f.original,_id:new ObjectId(),type:c.type,
                    transactionNo:(c.kind==='RA'?'RA':c.kind)+'-20261206-F0000000000040008000'+i.toString(16).toUpperCase().padStart(12,'0'),idempotencyKey:randomUUID()})));
                at=new Date('2026-12-07T03:00:00Z');writers=makeWriters();
                if(blocked==='budget'&&c.kind==='RA')writers.RA.transactionNumbers.allocate=async()=>{throw new TransactionNumberRepositoryError('INTEGRITY_PROBE_BUDGET_EXCEEDED','Controlled RA budget classification');};
                const before=await fingerprint(),replay=await post(c,input);
                assert.equal(String(replay._id),String(first._id));assert.equal(replay.transactionNo,first.transactionNo);assert.equal(await fingerprint(),before);
                if(blocked==='missing-collection'){await own();await initializeTransactionNumberCounters(db);await refresh();}
            });
            await run(c.kind+' same actor/key concurrent replay and changed intent',async()=>{
                await reset();const input=command(c.kind),responses=await Promise.all([post(c,input),post(c,input)]);
                assert.equal(new Set(responses.map(r=>String(r._id))).size,1);assert.equal((await db.collection('transaction_number_counters').findOne({_id:c.type+':2026-12-06'})).lastIssued,1);
                await unchanged('changed-'+c.kind,()=>post(c,{...input,amount:101}),'IDEMPOTENCY_CONFLICT');await assertChains();
            });
            await run(c.kind+' concurrent first/existing namespace and different actors',async()=>{
                await reset();const key=randomUUID();const first=await Promise.all([post(c,command(c.kind,{idempotencyKey:key})),post(c,command(c.kind,{idempotencyKey:key}),second)]);
                const next=await Promise.all([post(c),post(c)]);assert.equal(new Set([...first,...next].map(r=>r.transactionNo)).size,4);
                assert.equal((await db.collection('transaction_number_counters').findOne({_id:c.type+':2026-12-06'})).lastIssued,4);await assertChains();
            });
            await run(c.kind+' operation timestamp stable across retry crossing WIB midnight',async()=>{
                await reset();at=new Date('2026-12-05T16:59:59.999Z');const w=writers[c.kind],allocate=w.transactionNumbers.allocate.bind(w.transactionNumbers);let calls=0;
                w.transactionNumbers.allocate=async q=>{if(++calls===1){at=new Date('2026-12-05T17:00:00Z');const e=new MongoServerError({code:112});e.addErrorLabel('TransientTransactionError');throw e;}return allocate(q);};
                const posted=await post(c);assert.equal(calls,2);assert.equal(posted.transactionNo,c.kind+'-20261205-000001');
                assert.equal(posted.postedAt.toISOString(),'2026-12-05T16:59:59.999Z');
                if(c.kind!=='BT')assert.equal(posted.transactionAt.toISOString(),'2026-01-01T00:00:00.000Z');
            });
            for(const point of ['allocation','record'])await run(c.kind+' rollback immediately after '+point,async()=>{
                await reset();const w=writers[c.kind],target=point==='allocation'?w.transactionNumbers:w.transactions,method=point==='allocation'?'allocate':c.create,original=target[method].bind(target);
                target[method]=async(...args)=>{await original(...args);throw Error('Injected definite rollback');};
                await unchanged(c.kind+'-'+point,()=>post(c));
            });
            await run(c.kind+' failure before commit dispatch rolls back all financial state',async()=>{
                await reset();const start=client.startSession.bind(client);
                client.startSession=(...args)=>{const session=start(...args);if(args[0]?.explicit!==false)session.commitTransaction=async()=>{throw Error('Injected before commit dispatch');};return session;};
                try{await unchanged('before-commit-'+c.kind,()=>post(c));}finally{client.startSession=start;}
            });
            const hooks=c.kind==='BT'?[['balances','applyMovement',2],['ledger','append',2]]:
                c.kind==='RA'?[['allocationBalances','applyMovement',2],['allocationLedger','append',2]]:
                    [['balances','applyMovement',1],['ledger','append',1],['allocationBalances','applyMovement',1],['allocationLedger','append',1]];
            for(const[dependency,method,count]of hooks)for(let n=1;n<=count;n++)for(const timing of ['before','after'])await run(c.kind+` rollback ${timing} ${dependency}.${method}#${n}`,async()=>{
                await reset();const object=writers[c.kind][dependency],original=object[method].bind(object);let calls=0;
                object[method]=async(...args)=>{const selected=++calls===n;if(selected&&timing==='before')throw Error('Injected boundary');const value=await original(...args);if(selected&&timing==='after')throw Error('Injected boundary');return value;};
                await unchanged(`${c.kind}-${dependency}-${n}-${timing}`,()=>post(c));
            });
            await run(c.kind+' namespace integrity and budget errors have sanitized HTTP and no effects',async()=>{
                await reset();await db.collection('transaction_number_counters').insertOne({_id:c.type+':2026-12-06',transactionType:c.type,postingDateWib:'2026-12-06',lastIssued:1});
                const before=await fingerprint();const response=await http(c,command(c.kind),{expect:500});assert.equal(response.error.code,c.kind==='BT'?'INTERNAL_SERVER_ERROR':'INTERNAL_ERROR');assert.equal(await fingerprint(),before);
                await reset();if(c.kind==='RA'){
                    // New RA cannot contain permitted legacy AR in this range. Exercise typed mapping, not a false legacy claim.
                    writers.RA.transactionNumbers.allocate=async()=>{throw new TransactionNumberRepositoryError('INTEGRITY_PROBE_BUDGET_EXCEEDED','Controlled RA budget classification');};
                    evidence.faults.push('RA budget mapping is controlled injection: valid legacy AR lies outside new RA namespace');
                }else await db.collection('financial_transactions').insertMany(Array.from({length:129},(_,i)=>({...f.original,_id:new ObjectId(),type:c.type,postedAt:new Date(at),
                    transactionNo:c.kind+'-20261206-F0000000000040008000'+i.toString(16).toUpperCase().padStart(12,'0'),idempotencyKey:randomUUID()})));
                const stable=await fingerprint(),blocked=await http(c,command(c.kind),{expect:503});assert.equal(blocked.error.code,'TRANSACTION_NUMBER_NOT_READY');assert.equal(await fingerprint(),stable);
                assert.ok(!JSON.stringify(blocked).includes(name));
            });
            await run(c.kind+' exhausted and BUSY HTTP contracts preserve exact financial state',async()=>{
                await reset();const first=await post(c);await db.collection('transaction_number_counters').updateOne({_id:c.type+':2026-12-06'},{$set:{lastIssued:999999}});
                await db.collection('financial_transactions').insertOne({...first,_id:new ObjectId(),transactionNo:c.kind+'-20261206-999999',idempotencyKey:randomUUID()});
                const before=await fingerprint(),response=await http(c,command(c.kind),{expect:409});assert.equal(response.error.code,'TRANSACTION_NUMBER_EXHAUSTED');assert.equal(await fingerprint(),before);
                await reset();const w=writers[c.kind],insert=w.transactionNumbers.counters.insertOne.bind(w.transactionNumbers.counters);let calls=0;
                w.transactionNumbers.counters.insertOne=async()=>{calls++;throw new MongoServerError({code:11000,keyPattern:{_id:1},keyValue:{_id:c.type+':2026-12-06'}});};
                const unchangedBefore=await fingerprint(),busy=await http(c,command(c.kind),{expect:503});assert.equal(busy.error.code,'TRANSACTION_NUMBER_BUSY');assert.equal(calls,3);assert.equal(await fingerprint(),unchangedBefore);
                w.transactionNumbers.counters.insertOne=insert;
            });
            await run(c.kind+' actual number unique collision fails integrity after same-key lookup',async()=>{
                await reset();await post(c);const w=writers[c.kind],allocate=w.transactionNumbers.allocate.bind(w.transactionNumbers);
                w.transactionNumbers.allocate=async q=>{await allocate(q);return c.kind+'-20261206-000001';};
                await unchanged('global-number-collision-'+c.kind,()=>post(c),'TRANSACTION_NUMBER_DATA_INVALID');
            });
            for(const committed of [true,false])await run(c.kind+' unknown outcome '+(committed?'recovers committed receipt':'stays uncertain without repost'),async()=>{
                await reset();const start=client.startSession.bind(client);let callbacks=0;
                client.startSession=(...args)=>{const session=start(...args);if(args[0]?.explicit===false)return session;const withTransaction=session.withTransaction.bind(session);
                    session.withTransaction=async(...params)=>{callbacks++;if(committed)await withTransaction(...params);const e=new MongoServerError({code:91});e.addErrorLabel('UnknownTransactionCommitResult');throw e;};return session;};
                try{const input=command(c.kind);if(committed){const posted=await post(c,input);assert.equal(posted.transactionNo,c.kind+'-20261206-000001');assert.equal(callbacks,1);await assertChains();}
                    else{const before=await fingerprint(),response=await http(c,input,{expect:503});
                        assert.equal(response.error.code,c.kind==='BT'?'POSTING_OUTCOME_UNKNOWN':'COMMIT_OUTCOME_UNKNOWN');
                        assert.equal(await fingerprint(),before);assert.equal(callbacks,1);}}
                finally{client.startSession=start;}
            });
            await run(c.kind+' HTTP permissions and untrusted time/number fields rejected',async()=>{
                await reset();const input=command(c.kind),before=await fingerprint();
                await http(c,input,{role:'VIEWER',expect:403});await http(c,input,{role:null,expect:401});
                await http(c,{...input,operationAt:at.toISOString()},{expect:400});await http(c,{...input,transactionNo:'FORGED'},{expect:400});assert.equal(await fingerprint(),before);
                const denied=await app.inject({method:'POST',url:c.route,headers:{origin:'https://other.invalid',cookie:cookies.ADMIN},payload:JSON.parse(JSON.stringify(input))});
                assert.equal(denied.statusCode,403);assert.equal(await fingerprint(),before);
                await http(c,input,{role:'FINANCE'});await assertChains();
            });
        }
        await run('Cross-writer actor/key conflict, independent type namespaces and conserved totals',async()=>{
            await reset();const key=randomUUID();await post(configs[0],command('CI',{idempotencyKey:key}));
            for(const c of configs.slice(1))await unchanged('cross-'+c.kind,()=>post(c,command(c.kind,{idempotencyKey:key})),'IDEMPOTENCY_CONFLICT');
            await Promise.all(configs.slice(1).map(c=>post(c)));await assertChains();
            assert.equal(await db.collection('transaction_number_counters').countDocuments({}),4);
        });
        for(const c of configs.filter(c=>c.kind!=='CI'))await run(c.kind+' insufficient balance and lifecycle rejection roll back counters',async()=>{
            await reset();await unchanged('insufficient-'+c.kind,()=>post(c,command(c.kind,{amount:501})));
            if(c.kind==='RA')await db.collection('allocations').updateOne({_id:f.allocationId},{$set:{status:'INACTIVE'}});
            else await db.collection('physical_accounts').updateOne({_id:f.accountId},{$set:{status:'INACTIVE'}});
            await unchanged('inactive-'+c.kind,()=>post(c));
        });
        await run('Cash In stale policy and inactive account never consume a sequence',async()=>{
            await reset();await db.collection('allocation_policy_state').updateOne({_id:'GLOBAL'},{$set:{activeHierarchyRevision:0}});
            await unchanged('stale-policy',()=>post(configs[0]));await reset();await db.collection('physical_accounts').updateOne({_id:f.accountId},{$set:{status:'INACTIVE'}});
            await unchanged('inactive-CI',()=>post(configs[0]));
        });
        for(const kind of ['CI','BT'])await run(kind+' missing physical guard initialization remains transactional',async()=>{
            await reset();await db.collection('physical_account_balances').deleteOne({accountId:co04id(401)});
            await post(configs.find(c=>c.kind===kind),command(kind,kind==='CI'?{accountId:co04id(401)}:{}));await assertChains();
        });
        await run('Counter and existing guard-init collisions share exactly three outer attempts',async()=>{
            await reset();await db.collection('physical_account_balances').deleteOne({accountId:co04id(401)});
            const w=writers.CI,insert=w.transactionNumbers.counters.insertOne.bind(w.transactionNumbers.counters),init=w.balances.initializeZero.bind(w.balances);let inserts=0,inits=0;
            w.transactionNumbers.counters.insertOne=(...args)=>{if(++inserts===1)throw new MongoServerError({code:11000,keyPattern:{_id:1},keyValue:{_id:'CASH_IN:2026-12-06'}});return insert(...args);};
            w.balances.initializeZero=(...args)=>{if(++inits===1)throw new MongoServerError({code:11000,keyPattern:{accountId:1}});return init(...args);};
            const posted=await post(configs[0],command('CI',{accountId:co04id(401)}));assert.equal(posted.transactionNo,'CI-20261206-000001');assert.equal(inserts,3);assert.equal(inits,2);await assertChains();
        });
        await run('Month/year and independent WIB day namespaces',async()=>{
            await reset();at=new Date('2026-12-31T16:59:59.999Z');const a=await post(configs[2]);at=new Date('2026-12-31T17:00:00Z');const b=await post(configs[2]);
            assert.equal(a.transactionNo,'BT-20261231-000001');assert.equal(b.transactionNo,'BT-20270101-000001');
        });
        await run('Cold numbering prerequisites preserve app reads, replay and explicit recovery',async()=>{
            await reset();const first=await post(configs[2],command('BT'));await own();await db.collection('transaction_number_counters').drop();await refresh();
            writers=makeWriters();for(const w of Object.values(writers))await w.ensureIndexes();
            const cold=createApp({auth:{users,sessions,authConfig},financialPostings:services,bookTransfers:{postBookTransfer:q=>writers.BT.postBookTransfer(q)},
                financialReads,cashFlow,checkDatabase:async()=>{await db.command({ping:1});}});
            try{await cold.ready();for(const url of ['/health','/ready','/api/v1/transactions','/api/v1/transactions/'+first._id,'/api/v1/reports/cash-flow?month=2026-12']){
                const r=await cold.inject({url,headers:{cookie:cookies.ADMIN}});assert.equal(r.statusCode,200,r.body);}}
            finally{await cold.close();}
            const previewsBefore=await fingerprint();
            const ciPreview=new CashInRevisionService({...args,enabled:true,now:()=>new Date(at)}),coPreview=new CashOutRevisionService({...args,enabled:true,now:()=>new Date(at)});
            await ciPreview.initialize();await coPreview.initialize();
            await ciPreview.preview({principal:actor,sourceId:f.funding._id,operation:'CORRECT_CASH_IN',input:{reason:'Cold preview',correctedAmount:1400}});
            await coPreview.preview({principal:actor,sourceId:f.original._id,operation:'REVERSE_CASH_OUT',input:{reason:'Cold preview'}});
            assert.equal(await fingerprint(),previewsBefore);
            for(const c of configs){const before=await fingerprint();const response=await http(c,command(c.kind),{expect:503});assert.equal(response.error.code,'TRANSACTION_NUMBER_NOT_READY');assert.equal(await fingerprint(),before);}
            assert.equal((await db.listCollections({name:'transaction_number_counters'}).toArray()).length,0);
            await own();await initializeTransactionNumberCounters(db);await refresh();
            // Existing short BT counter was intentionally removed: do not reconstruct it automatically.
            await unchanged('missing-counter-existing-BT',()=>post(configs[2]),'TRANSACTION_NUMBER_DATA_INVALID');
            assert.equal((await post(configs[0])).transactionNo,'CI-20261206-000001');
        });
        for(const kind of ['CI','CO'])for(const sourceFormat of ['legacy','short'])for(const operation of ['reverse','correct'])await run(`${kind} unchanged revision ${operation} source=${sourceFormat}`,async()=>{
            await reset();const c=configs.find(c=>c.kind===kind);let source;
            if(sourceFormat==='short')source=await post(c);else source=kind==='CI'?f.funding:f.original;
            if(kind==='CI'&&sourceFormat==='legacy'&&operation==='reverse')await post(configs[0],command('CI',{amount:2000}));
            const before=await immutable(source._id),counterBefore=await db.collection('transaction_number_counters').find().sort({_id:1}).toArray();
            const revision=kind==='CI'?new CashInRevisionService({...args,enabled:true,now:()=>new Date(at)}):new CashOutRevisionService({...args,enabled:true,now:()=>new Date(at)});
            await revision.initialize();const op=operation==='correct'?`CORRECT_CASH_${kind==='CI'?'IN':'OUT'}`:`REVERSE_CASH_${kind==='CI'?'IN':'OUT'}`;
            const input={reason:'TN03C compatibility',...(operation==='correct'?{correctedAmount:sourceFormat==='short'?90:kind==='CI'?1400:900}:{})};
            const stable=await fingerprint();await revision.preview({principal:actor,sourceId:source._id,operation:op,input});assert.equal(await fingerprint(),stable);
            const receipt=await revision.execute({principal:actor,sourceId:source._id,operation:op,input:{...input,idempotencyKey:randomUUID()}});
            assert.equal(await immutable(source._id),before);await assertChains();
            // TN-03D: only the actual new revision/replacement namespaces advance.
            const counterAfter=await db.collection('transaction_number_counters').find().sort({_id:1}).toArray();
            const expectedCounters=new Map(counterBefore.map(row=>[row._id,{...row}]));
            for(const type of [kind==='CI'?'CASH_IN_REVERSAL':'CASH_OUT_REVERSAL',...(operation==='correct'?[c.type]:[])]){
                const key=type+':2026-12-06',previous=expectedCounters.get(key);
                expectedCounters.set(key,{_id:key,transactionType:type,postingDateWib:'2026-12-06',lastIssued:(previous?.lastIssued??0)+1});
            }
            assert.deepEqual(counterAfter,[...expectedCounters.values()].sort((a,b)=>a._id<b._id?-1:a._id>b._id?1:0));
            const reversal=await db.collection('financial_transactions').findOne({_id:new ObjectId(receipt.reversalTransactionId)});
            assert.equal(recognizeTransactionNumber(reversal.transactionNo,reversal.type).format,'short');
            if(receipt.replacementTransactionId){const replacement=await db.collection('financial_transactions').findOne({_id:new ObjectId(receipt.replacementTransactionId)});
                assert.equal(recognizeTransactionNumber(replacement.transactionNo,replacement.type).format,'short');
                const r=await db.collection('physical_account_ledgers').findOne({transactionId:reversal._id}),p=await db.collection('physical_account_ledgers').findOne({transactionId:replacement._id});
                assert.ok(kind==='CI'?p.sequence<r.sequence:r.sequence<p.sequence);}
            const readerBefore=await fingerprint();const detail=await app.inject({url:'/api/v1/transactions/'+source._id,headers:{cookie:cookies.ADMIN}});assert.equal(detail.statusCode,200,detail.body);
            const report=await app.inject({url:'/api/v1/reports/cash-flow?month=2026-12',headers:{cookie:cookies.ADMIN}});assert.equal(report.statusCode,200,report.body);
            const csv=await app.inject({url:`/api/v1/reports/account-movements/export.csv?month=2026-12&accountId=${f.accountId}`,headers:{cookie:cookies.ADMIN,origin}});
            assert.equal(csv.statusCode,200,csv.body);assert.ok(csv.body.includes(source.transactionNo));assert.equal(await fingerprint(),readerBefore);
        });
        for(const c of configs)await run(c.kind+' bounded actual financial posting/replay performance',async()=>{
            const posting=[],replay=[];for(let i=0;i<5;i++){await reset();const input=command(c.kind);let start=performance.now();await post(c,input);posting.push(performance.now()-start);
                start=performance.now();await post(c,input);replay.push(performance.now()-start);}
            const stats=values=>{values.sort((a,b)=>a-b);return{medianMs:values[2],observedUpperMs:values[4]};};evidence.timings.push({kind:c.kind,samples:5,concurrency:1,posting:stats(posting),replay:stats(replay)});
        });
        for(const scope of ['same','independent'])await run(scope+' namespace actual concurrent performance',async()=>{
            const values=[];for(let i=0;i<5;i++){await reset();const start=performance.now();await Promise.all(scope==='same'?Array.from({length:4},()=>post(configs[0])):configs.map(c=>post(c)));values.push(performance.now()-start);await assertChains();}
            values.sort((a,b)=>a-b);evidence.timings.push({scope,samples:5,concurrency:4,medianMs:values[2],observedUpperMs:values[4]});
        });
        evidence.testCount=evidence.tests.length;evidence.acceptance='READY_FOR_TN03D_REVIEW_ONLY';
    }finally{
        try{await app?.close();if(owned){await own();await db.dropDatabase();assert.deepEqual(await inventory(),beforeInventory);evidence.cleanup={ownedDatabaseRemoved:true,unrelatedInventoryUnchanged:true};
            await fs.writeFile(path.join(local,name,'completed.json'),JSON.stringify(evidence,null,2)+'\n',{mode:0o600,flag:'wx'});}}
        finally{await client.close();}
    }
    console.log('TN03C_EVIDENCE '+JSON.stringify(evidence));
});
