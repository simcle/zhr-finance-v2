// Explicit synthetic replica-set test. Never discovered by default npm test.
import test from 'node:test';
import {createApp} from '../src/app.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {MongoClient,ObjectId,BSON,MongoServerError} from 'mongodb';
import {verifyDeployment,CLIENT_OPTIONS} from '../integration-support/allocation-admin-isolation.mjs';
import {CashInRevisionService} from '../src/modules/transactions/cash-in-revision-service.js';
import {provisionRevisionIndexes,assertRevisionIndexes} from '../src/modules/transactions/cash-in-revision-indexes.js';
import {CashInPostingService} from '../src/modules/transactions/cash-in-posting-service.js';
import {CashOutPostingService} from '../src/modules/transactions/cash-out-posting-service.js';
import {AllocationReallocationPostingService} from '../src/modules/transactions/allocation-reallocation-posting-service.js';
import {BookTransferPostingService} from '../src/modules/transactions/book-transfer-posting-service.js';
import {FinancialTransactionReadRepository} from '../src/modules/transactions/financial-transaction-read-repository.js';
import {CashFlowReadRepository} from '../src/modules/reports/cash-flow-read-repository.js';
import {AccountMovementReadRepository} from '../src/modules/reports/account-movement-read-repository.js';
import {AllocationMovementReadRepository} from '../src/modules/reports/allocation-movement-read-repository.js';
import {AccountBalanceReadRepository} from '../src/modules/reports/account-balance-read-repository.js';
import {AllocationReportReadRepository} from '../src/modules/reports/allocation-report-read-repository.js';
import {CashOutSummaryReadRepository} from '../src/modules/reports/cash-out-summary-read-repository.js';
import {DashboardReadRepository} from '../src/modules/dashboard/dashboard-read-repository.js';
import {ReportExportService} from '../src/modules/reports/report-export-service.js';
const databaseName=process.env.ZHR_TR04_TEST_DATABASE,root=path.resolve(import.meta.dirname,'../../../infra/m033b/.local');
if(process.env.NODE_ENV!=='test'||!/^zhr_tr04_test_[a-f0-9]{32}$/.test(databaseName??'')||process.env.ZHR_TR04_WRITE_APPROVAL!==databaseName||
    ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key=>process.env[key]))throw Error('Explicit new isolated TR04 namespace approval required');

test('TR04 positively verified isolated MongoDB posting and reporting',async t=>{
 let client;const results=[];let verifiedFingerprint;const snapshotCommands=[];
 try{
    const configName='existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json';
    for(const name of [configName,'test-password']){const stat=await fs.lstat(path.join(root,name));assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.uid===process.getuid()&&(stat.mode&0o777)===0o600);}
    const config=JSON.parse(await fs.readFile(path.join(root,configName),'utf8'));
    assert.equal(config.environment,'test');assert.equal(config.username,'zhr_m033b_test_runner');assert.equal(config.deployment.replicaSet,'zhr_m033b_test_rs');assert.deepEqual(config.deployment.hosts,['127.0.0.1:27019']);
    const password=(await fs.readFile(path.join(root,'test-password'),'utf8')).trim();
    client=new MongoClient(`mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`,{...CLIENT_OPTIONS,directConnection:true,monitorCommands:true});
    client.on('commandStarted', event => {if(event.command.startTransaction) snapshotCommands.push({name:event.commandName, readConcern:event.command.readConcern});});
    await client.connect();verifiedFingerprint=await verifyDeployment(client,config);
    const auth=await client.db('admin').command({connectionStatus:1});assert.deepEqual(auth.authInfo.authenticatedUsers,[{user:config.username,db:'admin'}]);
    assert.ok(!(await client.db('admin').admin().listDatabases({nameOnly:true})).databases.some(row=>row.name===databaseName));
    await fs.mkdir(path.join(root,databaseName),{mode:0o700});
    const db=client.db(databaseName),ownership=randomUUID();await db.collection('_tr04_ownership').insertOne({_id:'OWNED',token:ownership,kind:'synthetic-test-only'});
    const scoped={options:client.options,startSession:()=>client.startSession(),db:name=>{assert.equal(name,databaseName);return db;}};
    const args={client:scoped,databaseName};
    const cashIn=new CashInPostingService(args),cashOut=new CashOutPostingService(args),reallocation=new AllocationReallocationPostingService(args),transfer=new BookTransferPostingService(args);
    await cashIn.ensureIndexes();await cashOut.ensureIndexes();await reallocation.ensureIndexes();await transfer.ensureIndexes();
    await assert.rejects(assertRevisionIndexes(db));await provisionRevisionIndexes(db);await assertRevisionIndexes(db);
    const at=new Date('2027-01-10T03:00:00Z'),actor=new ObjectId(),principal={_id:actor,role:'ADMIN',status:'ACTIVE'};
    const writer=async(extra={})=>{const service=new CashInRevisionService({...args,enabled:true,now:()=>at,...extra});await service.initialize();return service;};
    let service=await writer(),accountId,otherAccount,leaves,original;
    const mutable=['physical_accounts','allocations','allocation_audits','allocation_hierarchy_control','allocation_policy_versions','allocation_policy_state','allocation_policy_audits','financial_transactions','physical_account_balances','physical_account_ledgers','allocation_balances','allocation_ledgers'];
    const fingerprint=async()=>createHash('sha256').update(BSON.EJSON.stringify(await Promise.all(mutable.map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])),null,0,{relaxed:false})).digest('hex');
    const originalFingerprint=async()=>createHash('sha256').update(BSON.EJSON.stringify([await db.collection('financial_transactions').findOne({_id:original._id}),await db.collection('physical_account_ledgers').find({transactionId:original._id}).toArray(),await db.collection('allocation_ledgers').find({transactionId:original._id}).sort({entryNo:1}).toArray(),await db.collection('allocation_policy_versions').find().sort({_id:1}).toArray()],null,0,{relaxed:false})).digest('hex');
    const own=async()=>assert.equal((await db.collection('_tr04_ownership').findOne({_id:'OWNED'}))?.token,ownership);
    async function reset(amount=100,shares=[6000,4000]){
        await own();for(const name of mutable)await db.collection(name).deleteMany({});
        await cashIn.ensureIndexes();accountId=new ObjectId();otherAccount=new ObjectId();
        await db.collection('physical_accounts').insertMany([accountId,otherAccount].map((_id,i)=>({_id,code:'TR04-'+i,name:'Synthetic account '+i,type:'CASH',status:'ACTIVE'})));
        const group=await cashIn.policies.hierarchy.create({input:{name:'Synthetic group',nodeKind:'GROUP'},actorId:actor});
        leaves=[];for(const name of ['Synthetic A','Synthetic B'])leaves.push(await cashIn.policies.hierarchy.create({input:{name,nodeKind:'LEAF',parentId:group._id},actorId:actor}));
        await cashIn.policies.createVersion({input:{name:'Synthetic immutable policy',shares:[{allocationId:group._id,basisPoints:10000},...leaves.map((leaf,i)=>({allocationId:leaf._id,basisPoints:shares[i]}))]},actorId:actor});
        await cashIn.policies.activateVersion({version:1,actorId:actor});
        original=await cashIn.postCashIn({actorId:actor,input:{accountId,amount,origin:'MANUAL',transactionAt:new Date('2026-11-01T03:00:00Z'),description:'Synthetic original',idempotencyKey:randomUUID()}});
    }
    const request=(operation='REVERSE_CASH_IN',amount,key=randomUUID(),sourceId=original._id)=>({principal,sourceId,operation,input:{reason:'Synthetic correction',...(operation==='CORRECT_CASH_IN'?{correctedAmount:amount}:{}),idempotencyKey:key}});
    const balances=async()=>({physical:(await db.collection('physical_account_balances').findOne({accountId})).balance,allocations:(await db.collection('allocation_balances').find().sort({allocationId:1}).toArray()).map(row=>row.balance)});
    const spend=amount=>cashOut.postCashOut({actorId:actor,input:{accountId,allocationId:leaves[0]._id,amount,transactionAt:new Date('2026-11-02'),description:null,idempotencyKey:randomUUID()}});
    let failed=false;async function check(name,run){await t.test(name,async()=>{try{await run();results.push(name);}catch(error){failed=true;throw error;}});if(failed)throw Error('Integration stopped; owned synthetic fixture retained');}
    await check('Full reversal exact inverse, non-negative guards and original/snapshot byte preservation',async()=>{
        await reset();const before=await originalFingerprint(),receipt=await service.execute(request());
        assert.equal(receipt.netChange,-100);assert.deepEqual(await balances(),{physical:0,allocations:[0,0]});assert.equal(await originalFingerprint(),before);
        const rows=await db.collection('allocation_ledgers').find({transactionId:new ObjectId(receipt.reversalTransactionId)}).sort({entryNo:1}).toArray();assert.deepEqual(rows.map(row=>[row.direction,row.amount]),[['OUT',60],['OUT',40]]);
    });
    for(const amount of [90,110])await check('Atomic correction amount '+amount,async()=>{await reset();const before=await originalFingerprint(),r=await service.execute(request('CORRECT_CASH_IN',amount));assert.equal((await balances()).physical,amount);assert.equal(r.correctedAmount,amount);assert.equal(await originalFingerprint(),before);assert.equal(await db.collection('financial_transactions').countDocuments(),3);});
    await check('Credit-first succeeds with only 30 remaining against original 100',async()=>{await reset(100,[10000,0]);await spend(70);const r=await service.execute(request('CORRECT_CASH_IN',90));assert.equal(r.netChange,-10);assert.equal((await balances()).physical,20);});
    await check('Preview is fully read-only and reserves no fence/funds',async()=>{await reset();const before=await fingerprint();const {idempotencyKey,...input}=request('CORRECT_CASH_IN',90).input;const p=await service.preview({principal,sourceId:original._id,operation:'CORRECT_CASH_IN',input});assert.equal(p.accountImpact.balanceAfter,90);assert.equal(await fingerprint(),before);});
    await check('Historical zero share omits zero-value ledger rows',async()=>{await reset(2,[10000,0]);const r=await service.execute(request('CORRECT_CASH_IN',5));assert.equal(await db.collection('allocation_ledgers').countDocuments({transactionId:new ObjectId(r.reversalTransactionId)}),1);assert.equal(await db.collection('allocation_ledgers').countDocuments({transactionId:new ObjectId(r.replacementTransactionId)}),1);});
    await check('Historical rounding uses original policy and exact small integer amounts',async()=>{await reset(3,[5000,5000]);const r=await service.execute(request('CORRECT_CASH_IN',5));const rows=await db.collection('allocation_ledgers').find({transactionId:new ObjectId(r.replacementTransactionId)}).sort({entryNo:1}).toArray();assert.deepEqual(rows.map(row=>row.amount),[3,2]);});
    await check('Stale current policy does not block a historical-policy correction',async()=>{await reset();await cashIn.policies.hierarchy.create({input:{name:'Unrelated new group',nodeKind:'GROUP'},actorId:actor});const r=await service.execute(request('CORRECT_CASH_IN',90));assert.equal(r.netChange,-10);});
    for(const kind of ['physical','leaf'])await check('Insufficient '+kind+' rejects atomically',async()=>{await reset();if(kind==='physical')await transfer.postBookTransfer({actorId:actor,input:{sourceAccountId:accountId,destinationAccountId:otherAccount,amount:100,idempotencyKey:randomUUID()}});else await reallocation.postAllocationReallocation({actorId:actor,input:{sourceAllocationId:leaves[0]._id,destinationAllocationId:leaves[1]._id,amount:60,transactionAt:new Date('2026-11-02'),description:null,idempotencyKey:randomUUID()}});const before=await fingerprint();await assert.rejects(service.execute(request()),error=>error.code==='INSUFFICIENT_BALANCE');assert.equal(await fingerprint(),before);});
    await check('Intermediate credit overflow rejects with no committed fence/claim effects',async()=>{await reset();await db.collection('physical_account_balances').updateOne({accountId},{$set:{balance:Number.MAX_SAFE_INTEGER,version:2}});const before=await fingerprint();await assert.rejects(service.execute(request('CORRECT_CASH_IN',90)),error=>error.code==='BALANCE_OVERFLOW');assert.equal(await fingerprint(),before);});
    await check('Same amount and invalid reason have zero committed effects',async()=>{await reset();const before=await fingerprint();await assert.rejects(service.execute(request('CORRECT_CASH_IN',100)),error=>error.code==='VALIDATION_ERROR');const q=request();q.input.reason=' ';await assert.rejects(service.execute(q),error=>error.code==='VALIDATION_ERROR');assert.equal(await fingerprint(),before);});
    await check('Repeated corrections then replacement full reversal preserve immutable replay receipt',async()=>{await reset();const first=request('CORRECT_CASH_IN',90),r1=await service.execute(first);const r2=await service.execute(request('CORRECT_CASH_IN',80,randomUUID(),new ObjectId(r1.replacementTransactionId)));await service.execute(request('REVERSE_CASH_IN',null,randomUUID(),new ObjectId(r2.replacementTransactionId)));assert.equal((await balances()).physical,0);const before=await fingerprint();assert.deepEqual(await service.execute(first),{...r1,replayed:true});assert.equal(await fingerprint(),before);});
    await check('Idempotent replay survives service restart',async()=>{await reset();const q=request('CORRECT_CASH_IN',90),first=await service.execute(q),before=await fingerprint();const restarted=await writer();assert.deepEqual(await restarted.execute(q),{...first,replayed:true});assert.equal(await fingerprint(),before);});
    for(const change of ['reason','amount','source'])await check('Same key changed '+change+' conflicts without side effects',async()=>{await reset();const q=request('CORRECT_CASH_IN',90);await service.execute(q);const before=await fingerprint(),next={...q,input:{...q.input}};if(change==='reason')next.input.reason='Different';if(change==='amount')next.input.correctedAmount=80;if(change==='source')next.sourceId=new ObjectId();await assert.rejects(service.execute(next),error=>error.code==='IDEMPOTENCY_CONFLICT');assert.equal(await fingerprint(),before);});
    for(const pair of [['REVERSE_CASH_IN','REVERSE_CASH_IN'],['CORRECT_CASH_IN','CORRECT_CASH_IN'],['REVERSE_CASH_IN','CORRECT_CASH_IN']])await check('Concurrent one compensation winner '+pair.join('/'),async()=>{await reset();const operations=pair.map((operation,i)=>{const q=request(operation,90);q.principal={...principal,_id:i?new ObjectId():actor};return service.execute(q);});const r=await Promise.allSettled(operations);assert.equal(r.filter(row=>row.status==='fulfilled').length,1);assert.equal(await db.collection('financial_transactions').countDocuments({reversesTransactionId:original._id}),1);});
    for(const [target,method] of [['repository','insertOperation'],['balances','applyMovement'],['ledger','append'],['allocationBalances','applyMovement'],['allocationBalances','applyReversalMovement'],['allocationLedger','append'],['allocationLedger','appendReversal']])await check('Actual MongoDB rollback at '+target+'.'+method,async()=>{await reset();const value=service[target][method],before=await fingerprint();let count=0;service[target][method]=async function(...args){const result=await value.apply(this,args);if(++count===1)throw Error('Synthetic boundary failure');return result;};try{await assert.rejects(service.execute(request('CORRECT_CASH_IN',90)),/Synthetic boundary/);}finally{service[target][method]=value;}assert.equal(await fingerprint(),before);});
    await check('Lost commit response is recovered from committed records without duplicate writes',async()=>{await reset();const originalStart=scoped.startSession;let injected=false;scoped.startSession=()=>{const session=originalStart();const run=session.withTransaction.bind(session);session.withTransaction=async(...args)=>{const result=await run(...args);if(!injected){injected=true;const error=Error('Synthetic lost commit reply');error.hasErrorLabel=label=>label==='UnknownTransactionCommitResult';throw error;}return result;};return session;};try{const r=await service.execute(request('CORRECT_CASH_IN',90));assert.equal(r.replayed,true);assert.equal(await db.collection('financial_transactions').countDocuments(),3);}finally{scoped.startSession=originalStart;}});
    await check('Unknown outcome without a receipt does not issue a second posting attempt',async()=>{await reset();const originalStart=scoped.startSession,before=await fingerprint();let injected=false;scoped.startSession=()=>{const session=originalStart();if(!injected){injected=true;session.withTransaction=async()=>{const error=Error('Synthetic unresolved commit');error.hasErrorLabel=label=>label==='UnknownTransactionCommitResult';throw error;};}return session;};try{await assert.rejects(service.execute(request()),error=>error.code==='COMMIT_OUTCOME_UNKNOWN');}finally{scoped.startSession=originalStart;}assert.equal(await fingerprint(),before);});
    await check('Actual persisted History/Detail/Dashboard/monthly reports/CSV and current balances reconcile',async()=>{
        await reset(100000000);await service.execute(request('CORRECT_CASH_IN',90000000));
        const now=()=>new Date('2027-02-01'),readArgs={...args,now},history=new FinancialTransactionReadRepository(args);
        assert.equal((await history.findById(original._id)).resolutionState,'CORRECTED');assert.equal((await history.list({type:'CASH_IN_REVERSAL'})).items.length,1);
        const flow=new CashFlowReadRepository(readArgs),jan=await flow.read({month:'2027-01'});assert.equal(jan.totals.netCashIn,-10000000);assert.equal(jan.totals.cashOut.amount,0);
        const originalMonth=new Date(original.postedAt.getTime()+7*3600000).toISOString().slice(0,7),prior=await flow.read({month:originalMonth});assert.equal(prior.totals.netCashIn,100000000);
        const dashboard=await new DashboardReadRepository(readArgs).overview({month:'2027-01'});assert.equal(dashboard.netCashIn,-10000000);assert.equal(dashboard.physicalTotal,90000000);
        const accountMovements=new AccountMovementReadRepository(readArgs),allocationMovements=new AllocationMovementReadRepository(readArgs),accountBalanceReport=new AccountBalanceReadRepository(readArgs),allocationReport=new AllocationReportReadRepository(readArgs),summary=new CashOutSummaryReadRepository(readArgs);
        assert.equal((await accountMovements.read({accountId:String(accountId),month:'2027-01'})).totals.netCashIn,-10000000);
        assert.equal((await allocationMovements.read({allocationId:String(leaves[0]._id),month:'2027-01'})).totals.netCashIn,-6000000);
        assert.equal((await summary.read({month:'2027-01'})).totals.totalCashOut,0);
        assert.equal((await accountBalanceReport.read({})).totalBalance,90000000);assert.equal((await allocationReport.read({})).totalLeafBalance,90000000);
        const exports=new ReportExportService({cashFlow:flow,accountBalanceReport,accountMovements,allocationReport,allocationMovements,cashOutSummary:summary,now});
        for (const [name, query, key, expected] of [
            ['cash-flow', {month: '2027-01'}, 'totals.netCashIn', -10000000],
            ['account-movements', {accountId: String(accountId), month: '2027-01'}, 'totals.netCashIn', -10000000],
            ['allocation-movements', {allocationId: String(leaves[0]._id), month: '2027-01'}, 'totals.netCashIn', -6000000],
            ['cash-out-summary', {month: '2027-01'}, 'totals.totalCashOut', 0],
            ['account-balances', {}, 'totalBalance', 90000000],
            ['allocations', {}, 'totalLeafBalance', 90000000]
        ]) {
            const result = await exports.prepare(name, query);
            assert.ok(Buffer.isBuffer(result.body));
            assert.ok(result.body.toString('utf8').includes('"SUMMARY","' + key + '","' + expected + '"'), name + ' exact signed/current total');
        }
        const session=client.startSession();try{await session.withTransaction(async()=>{for(const leaf of leaves)assert.equal((await service.allocationLedger.reconcileAllocation({allocationId:leaf._id,session})).reconciled,true);});}finally{await session.endSession();}
    });
    for (const kind of ['physical', 'leaf']) await check('Correction rejects insufficient ' + kind + ' without effects', async () => {
        await reset();
        if (kind === 'physical') await transfer.postBookTransfer({actorId: actor, input: {sourceAccountId: accountId, destinationAccountId: otherAccount, amount: 100, idempotencyKey: randomUUID()}});
        else await reallocation.postAllocationReallocation({actorId: actor, input: {sourceAllocationId: leaves[0]._id, destinationAllocationId: leaves[1]._id, amount: 60, transactionAt: new Date('2026-11-02'), description: null, idempotencyKey: randomUUID()}});
        const before = await fingerprint();
        await assert.rejects(service.execute(request('CORRECT_CASH_IN', 10)), error => error.code === 'INSUFFICIENT_BALANCE');
        assert.equal(await fingerprint(), before);
    });
    await check('Individual LEAF intermediate overflow rejects before all writes', async () => {
        await reset();
        await db.collection('allocation_balances').updateOne({allocationId: leaves[0]._id}, {$set: {balance: Number.MAX_SAFE_INTEGER, sequence: 2}});
        const before = await fingerprint();
        await assert.rejects(service.execute(request('CORRECT_CASH_IN', 90)), error => error.code === 'BALANCE_OVERFLOW');
        assert.equal(await fingerprint(), before);
    });
    for (const [owner, status] of [['account', 'INACTIVE'], ['leaf', 'INACTIVE'], ['leaf', 'ARCHIVED'], ['parent', 'INACTIVE']]) await check('Ineligible ' + owner + ' ' + status + ' fails closed', async () => {
        await reset();
        const name = owner === 'account' ? 'physical_accounts' : 'allocations';
        const _id = owner === 'account' ? accountId : owner === 'leaf' ? leaves[0]._id : leaves[0].parentId;
        await db.collection(name).updateOne({_id}, {$set: {status}});
        const before = await fingerprint();
        await assert.rejects(service.execute(request('CORRECT_CASH_IN', 90)));
        assert.equal(await fingerprint(), before);
    });
    for (const corruption of ['physical ledger', 'allocation ledger', 'policy', 'physical guard', 'allocation guard', 'counterpart parent']) await check('Missing/corrupt original ' + corruption + ' has no compensation effects', async () => {
        await reset();
        if (corruption === 'physical ledger') await db.collection('physical_account_ledgers').deleteMany({transactionId: original._id});
        if (corruption === 'allocation ledger') await db.collection('allocation_ledgers').deleteOne({transactionId: original._id});
        if (corruption === 'policy') await db.collection('allocation_policy_versions').deleteMany({});
        if (corruption === 'physical guard') await db.collection('physical_account_balances').deleteMany({});
        if (corruption === 'allocation guard') await db.collection('allocation_balances').deleteOne({allocationId: leaves[0]._id});
        if (corruption === 'counterpart parent') await db.collection('allocations').updateOne({_id: leaves[0].parentId}, {$set: {nodeKind: 'LEAF'}});
        const before = await fingerprint();
        await assert.rejects(service.execute(request('CORRECT_CASH_IN', 90)));
        assert.equal(await fingerprint(), before);
    });
    await check('A reversal cannot itself become a compensation source', async () => {
        await reset();
        const r = await service.execute(request()), before = await fingerprint();
        await assert.rejects(service.execute(request('REVERSE_CASH_IN', null, randomUUID(), new ObjectId(r.reversalTransactionId))), error => error.code === 'NOT_ELIGIBLE');
        assert.equal(await fingerprint(), before);
    });
    await check('Concurrent identical keys return one immutable operation and one replay', async () => {
        await reset();
        const q = request('CORRECT_CASH_IN', 90);
        const receipts = await Promise.all([service.execute(q), service.execute(q)]);
        assert.equal(new Set(receipts.map(row => row.reversalTransactionId)).size, 1);
        assert.deepEqual(receipts.map(row => row.replayed).sort(), [false, true]);
        assert.equal(await db.collection('financial_transactions').countDocuments(), 3);
    });
    await check('Cash Out versus full reversal has only one valid winner', async () => {
        await reset(100, [10000, 0]);
        const results = await Promise.allSettled([spend(10), service.execute(request())]);
        assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
        assert.ok([0, 90].includes((await balances()).physical));
    });
    for (const other of ['Cash Out', 'Reallocation', 'Book Transfer', 'Metadata rename', 'Structural hierarchy', 'Policy activation']) await check(other + ' concurrent with correction remains serializable', async () => {
        await reset();
        let version;
        if (other === 'Policy activation') version = await cashIn.policies.createVersion({input: {name: 'Different current policy', shares: [{allocationId: leaves[0].parentId, basisPoints: 10000}, {allocationId: leaves[0]._id, basisPoints: 5000}, {allocationId: leaves[1]._id, basisPoints: 5000}]}, actorId: actor});
        const mutate = () => {
            if (other === 'Cash Out') return spend(10);
            if (other === 'Reallocation') return reallocation.postAllocationReallocation({actorId: actor, input: {sourceAllocationId: leaves[0]._id, destinationAllocationId: leaves[1]._id, amount: 10, transactionAt: new Date('2026-11-02'), description: null, idempotencyKey: randomUUID()}});
            if (other === 'Book Transfer') return transfer.postBookTransfer({actorId: actor, input: {sourceAccountId: accountId, destinationAccountId: otherAccount, amount: 10, idempotencyKey: randomUUID()}});
            if (other === 'Metadata rename') return cashIn.policies.hierarchy.updateMetadata({allocationId: leaves[0]._id, changes: {name: 'Renamed during correction'}, actorId: actor});
            if (other === 'Structural hierarchy') return cashIn.policies.hierarchy.create({input: {name: 'Concurrent new GROUP', nodeKind: 'GROUP'}, actorId: actor});
            return cashIn.policies.activateVersion({version: version.version, actorId: actor});
        };
        const [receipt] = await Promise.all([service.execute(request('CORRECT_CASH_IN', 90)), mutate()]);
        assert.equal((await balances()).physical, ['Cash Out', 'Book Transfer'].includes(other) ? 80 : 90);
        const credits = await db.collection('allocation_ledgers').find({transactionId: new ObjectId(receipt.replacementTransactionId)}).sort({entryNo: 1}).toArray();
        assert.deepEqual(credits.map(row => row.amount), [54, 36]);
        assert.equal((await db.collection('allocation_balances').findOne({allocationId: leaves[0]._id})).balance, ['Cash Out', 'Reallocation'].includes(other) ? 44 : 54);
        assert.equal((await db.collection('allocation_balances').findOne({allocationId: leaves[1]._id})).balance, other === 'Reallocation' ? 46 : 36);
    });
    for (const phase of ['root audit insertion', 'replacement reciprocal insertion']) await check('Real rollback after ' + phase, async () => {
        await reset();
        const collection = service.repository.transactions, insert = collection.insertOne, before = await fingerprint();
        let calls = 0;
        collection.insertOne = async function (...args) {
            const result = await insert.apply(this, args);
            if (++calls === (phase === 'root audit insertion' ? 1 : 2)) throw Error('Synthetic insert boundary failure');
            return result;
        };
        try { await assert.rejects(service.execute(request('CORRECT_CASH_IN', 90)), /Synthetic insert boundary/); }
        finally { collection.insertOne = insert; }
        assert.equal(await fingerprint(), before);
    });
    for (const [target, method] of [['balances', 'applyMovement'], ['ledger', 'append']]) await check('Rollback after reversal physical ' + target, async () => {
        await reset();
        const apply = service[target][method], before = await fingerprint();
        let calls = 0;
        service[target][method] = async function (...args) {
            const result = await apply.apply(this, args);
            if (++calls === 2) throw Error('Synthetic reversal boundary failure');
            return result;
        };
        try { await assert.rejects(service.execute(request('CORRECT_CASH_IN', 90)), /Synthetic reversal boundary/); }
        finally { service[target][method] = apply; }
        assert.equal(await fingerprint(), before);
    });
    await check('Transient transaction callback retry retains generated pair identity and operation time', async () => {
        await reset();
        const insert = service.repository.insertOperation, attempts = [];
        service.repository.insertOperation = async function (input) {
            attempts.push([String(input.reversal._id), String(input.replacement._id), input.replacement.idempotencyKey, input.reversal.transactionNo, input.replacement.transactionNo, input.reversal.postedAt.toISOString()]);
            await insert.call(this, input);
            if (attempts.length === 1) {
                const error = new MongoServerError({message: 'Synthetic transient transaction', code: 112, errorLabels: ['TransientTransactionError']});
                throw error;
            }
        };
        try { await service.execute(request('CORRECT_CASH_IN', 90)); }
        finally { service.repository.insertOperation = insert; }
        assert.equal(attempts.length, 2);
        // TN-02-A01: only uncommitted candidate numbers may change after abort.
        assert.deepEqual(attempts[0].filter((_,i)=>i!==3&&i!==4), attempts[1].filter((_,i)=>i!==3&&i!==4));
        const {recognizeTransactionNumber,wibPostingDate}=await import('../../../packages/contracts/src/transaction-number.js');
        for(const row of attempts)for(const [i,type] of [[3,'CASH_IN_REVERSAL'],[4,'CASH_IN']]){
            const candidate=recognizeTransactionNumber(row[i],type);assert.equal(candidate.format,'short');
            assert.equal(candidate.postingDateWib,wibPostingDate(new Date(row[5])));
        }
        for(const [i,id] of [[3,attempts[1][0]],[4,attempts[1][1]]])assert.equal(
            (await db.collection('financial_transactions').findOne({_id:new ObjectId(id)})).transactionNo,attempts[1][i]);
        assert.equal(await db.collection('financial_transactions').countDocuments(), 3);
    });
    await check('Unknown commit after actual writes and abort never issues another posting callback', async () => {
        await reset();
        const start = scoped.startSession, before = await fingerprint();
        let injected = false, callbacks = 0;
        scoped.startSession = () => {
            const session = start();
            if (!injected) {
                injected = true;
                session.withTransaction = async callback => {
                    session.startTransaction({readConcern: {level: 'snapshot'}, writeConcern: {w: 'majority'}});
                    try { callbacks++; await callback(session); } finally { await session.abortTransaction(); }
                    const error = Error('Synthetic lost commit status after real aborted writes');
                    error.hasErrorLabel = label => label === 'UnknownTransactionCommitResult';
                    throw error;
                };
            }
            return session;
        };
        try { await assert.rejects(service.execute(request('CORRECT_CASH_IN', 90)), error => error.code === 'COMMIT_OUTCOME_UNKNOWN'); }
        finally { scoped.startSession = start; }
        assert.equal(callbacks, 1);
        assert.equal(await fingerprint(), before);
    });
    await check('Same-period report separates ordinary, replacement and reversal with exact net', async () => {
        await reset(100000000);
        const sameMonth = new Date(original.postedAt.getTime() + 7 * 3600000).toISOString().slice(0, 7);
        const samePeriod = await writer({now: () => new Date(original.postedAt.getTime() + 1000)});
        await samePeriod.execute(request('CORRECT_CASH_IN', 90000000));
        const flow = await new CashFlowReadRepository({...args, now: () => new Date('2027-02-01')}).read({month: sameMonth});
        assert.equal(flow.totals.ordinaryCashIn.amount, 100000000);
        assert.equal(flow.totals.replacementCredits.amount, 90000000);
        assert.equal(flow.totals.grossCashIn.amount, 190000000);
        assert.equal(flow.totals.reversalDebits.amount, 100000000);
        assert.equal(flow.totals.netCashIn, 90000000);
        assert.equal(flow.totals.cashOut.amount, 0);
    });
    await check('Dropping a required index prevents any new financial writes',async()=>{await reset();await db.collection('financial_transactions').dropIndex('uq_cash_in_revision_source');const before=await fingerprint();await assert.rejects(service.execute(request()),error=>error.code==='REVISION_NOT_READY');assert.equal(await fingerprint(),before);await provisionRevisionIndexes(db);});
    await check('Historical zero recipient can receive a first replacement credit', async () => {
        await reset(1, [5000, 5000]);
        assert.equal(await db.collection('allocation_balances').countDocuments(), 1);
        await service.execute(request('CORRECT_CASH_IN', 3));
        assert.equal(await db.collection('allocation_balances').countDocuments(), 2);
        assert.equal((await balances()).physical, 3);
    });
    await check('Stale active policy does not independently block a full reversal', async () => {
        await reset();
        const before = await originalFingerprint();
        await cashIn.policies.hierarchy.create({input: {name: 'Unrelated GROUP makes active policy stale', nodeKind: 'GROUP'}, actorId: actor});
        await service.execute(request());
        assert.equal((await balances()).physical, 0);
        assert.equal(await originalFingerprint(), before);
    });
    for (const bad of ['string', 'array']) await check('Explicit index provisioning rejects malformed relationship ' + bad, async () => {
        await reset();
        await db.collection('financial_transactions').insertOne({_id: new ObjectId(), reversesTransactionId: bad === 'string' ? 'invalid' : [new ObjectId()]});
        const before = await fingerprint();
        await assert.rejects(provisionRevisionIndexes(db), error => error.code === 'REVISION_NOT_READY');
        assert.equal(await fingerprint(), before);
    });
    await check('All four authenticated HTTP routes execute preview, correction and reversal against actual MongoDB', async () => {
        await reset();
        const allowedOrigin = 'https://tr04.example.invalid';
        const app = createApp({cashInRevisions: service, auth: {users: {findById: async () => principal}, sessions: {isActive: async () => true}, authConfig: {jwtSecret: 's'.repeat(64), cookieName: 'tr04', allowedOrigin}}});
        try {
            await app.ready();
            const token = app.jwt.sign({sub: String(actor), jti: 'a'.repeat(64)});
            const headers = {cookie: 'tr04=' + token, origin: allowedOrigin};
            const send = (source, route, payload) => app.inject({method: 'POST', url: '/api/v1/transactions/' + source + '/' + route, headers, payload});
            const before = await fingerprint();
            const preview = await send(original._id, 'correction/preview', {reason: 'HTTP correction', correctedAmount: 90});
            assert.equal(preview.statusCode, 200);
            assert.equal(preview.json().data.accountImpact.balanceAfter, 90);
            assert.equal(await fingerprint(), before);
            const corrected = await send(original._id, 'correction', {reason: 'HTTP correction', correctedAmount: 90, idempotencyKey: randomUUID()});
            assert.equal(corrected.statusCode, 200);
            const child = corrected.json().data.replacementTransactionId;
            assert.equal((await send(child, 'reversal/preview', {reason: 'HTTP reversal'})).statusCode, 200);
            const reversal = await send(child, 'reversal', {reason: 'HTTP reversal', idempotencyKey: randomUUID()});
            assert.equal(reversal.statusCode, 200);
            assert.equal(reversal.headers['cache-control'], 'no-store');
            assert.equal((await balances()).physical, 0);
            assert.equal(await db.collection('financial_transactions').countDocuments(), 4);
        } finally { await app.close(); }
    });
    await check('Actual MongoDB commands establish snapshot read concern', async () => {
        await reset();
        const start = snapshotCommands.length;
        await service.execute(request('CORRECT_CASH_IN', 90));
        const writerCommands = snapshotCommands.slice(start);
        assert.ok(writerCommands.length >= 1);
        assert.ok(writerCommands.every(command => command.readConcern?.level === 'snapshot'));
    });
    await own();await verifyDeployment(client,config);
    await fs.writeFile(path.join(root,databaseName,'result.json'),JSON.stringify({databaseName,verifiedFingerprint,passed:results.length,tests:results,snapshotCommands:snapshotCommands.length,snapshotReadConcernVerified:true,productionAccess:false},null,2),{mode:0o600});
    await db.dropDatabase(); // Only this freshly reserved, fingerprint-verified owned namespace.
 }finally{await client?.close();}
});
