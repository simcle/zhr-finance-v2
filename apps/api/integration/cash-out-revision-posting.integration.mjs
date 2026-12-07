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
const name=process.env.ZHR_CO04_TEST_DATABASE;
if(process.env.NODE_ENV!=='test'||!/^zhr_co04_test_[a-f0-9]{32}$/.test(name??'')||process.env.ZHR_CO04_WRITE_APPROVAL!==name||
    ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key=>process.env[key]))throw Error('Explicit fresh isolated CO04 namespace required');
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
test('CO04 actual isolated MongoDB financial writer and reader acceptance',async t=>{
    const client=await connect(),db=client.db(name),token=randomBytes(32).toString('hex');let owned=false,app;
    const id=co04id,scoped={options:client.options,startSession:()=>client.startSession(),db:n=>{assert.equal(n,name);return db;}},args={client:scoped,databaseName:name};
    const commands=[];client.on('commandStarted',event=>{if(event.databaseName===name||event.commandName==='commitTransaction')commands.push({name:event.commandName,command:event.command});});
    const mutable=['physical_accounts','physical_account_audits','allocations','allocation_audits','allocation_hierarchy_control','allocation_policy_versions','allocation_policy_state','allocation_policy_audits','financial_transactions','physical_account_balances','physical_account_ledgers','allocation_balances','allocation_ledgers'];
    const digest=value=>createHash('sha256').update(BSON.EJSON.stringify(value,null,0,{relaxed:false})).digest('hex');
    const fingerprint=async()=>digest(await Promise.all(mutable.map(async collection=>[collection,await db.collection(collection).find({}).sort({_id:1}).toArray()])));
    const own=async()=>{const marker=await db.collection('_co04_ownership').findOne({_id:'OWNED'});assert.equal(marker?.token,token);assert.equal(marker.kind,'synthetic-cash-out-writer-only');};
    let f,writer,at=new Date('2027-01-10T03:00:00Z');
    const principal={_id:id(500),role:'ADMIN',status:'ACTIVE'},second={_id:id(501),role:'ADMIN',status:'ACTIVE'};
    const newWriter=extra=>new CashOutRevisionService({...args,enabled:true,now:()=>new Date(at),...extra});
    async function reset(options={}){
        await own();for(const collection of mutable)await db.collection(collection).deleteMany({});
        f=co04Fixture({actorId:principal._id,...options});for(const [collection,rows] of Object.entries(f.data))if(rows.length)await db.collection(collection).insertMany(rows);
        at=new Date('2027-01-10T03:00:00Z');writer=newWriter();await writer.initialize();
    }
    const request=(amount=null,sourceId=f.original._id,key=randomUUID(),actor=principal)=>({principal:actor,sourceId,operation:amount===null?'REVERSE_CASH_OUT':'CORRECT_CASH_OUT',input:{reason:'Synthetic CO04 adjustment',...(amount===null?{}:{correctedAmount:amount}),idempotencyKey:key}});
    const execute=(amount=null,sourceId=f.original._id)=>writer.execute(request(amount,sourceId));
    const together=async operations=>{const results=await Promise.allSettled(operations);for(const result of results)if(result.status==='rejected')throw result.reason;return results.map(result=>result.value);};
    const guards=async()=>[await db.collection('physical_account_balances').findOne({accountId:f.accountId}),await db.collection('allocation_balances').findOne({allocationId:f.allocationId})];
    const immutable=async()=>digest([await db.collection('financial_transactions').findOne({_id:f.original._id}),await db.collection('physical_account_ledgers').find({transactionId:f.original._id}).toArray(),await db.collection('allocation_ledgers').find({transactionId:f.original._id}).toArray(),await db.collection('allocation_policy_versions').find().toArray()]);
    const assertBalances=async expected=>{for(const guard of await guards())assert.equal(guard.balance,expected);};
    const clockService=service=>{const collection=service.transactions.transactions,insert=collection.insertOne;collection.insertOne=function(record,opts){record.postedAt=new Date(at);return insert.call(this,record,opts);};return service;};
    const cashIn=clockService(new CashInPostingService(args)),cashOut=clockService(new CashOutPostingService(args)),transfer=clockService(new BookTransferPostingService(args)),reallocation=clockService(new AllocationReallocationPostingService(args));
    const ordinaryInput=amount=>({accountId:f.accountId,allocationId:f.allocationId,amount,transactionAt:new Date('2026-12-03'),description:'Synthetic ordinary expense',idempotencyKey:randomUUID()});
    const fund=amount=>cashIn.postCashIn({actorId:principal._id,input:{accountId:f.accountId,amount,origin:'MANUAL',transactionAt:new Date('2026-12-03'),description:null,idempotencyKey:randomUUID()}});
    const movePhysical=amount=>transfer.postBookTransfer({actorId:principal._id,input:{sourceAccountId:f.accountId,destinationAccountId:id(401),amount,idempotencyKey:randomUUID()}});
    const moveAllocation=amount=>reallocation.postAllocationReallocation({actorId:principal._id,input:{sourceAllocationId:f.allocationId,destinationAllocationId:id(801),amount,transactionAt:new Date('2026-12-03'),description:null,idempotencyKey:randomUUID()}});
    try{
        assert.deepEqual((await client.db('admin').admin().listDatabases({nameOnly:true,filter:{name}})).databases,[]);
        await db.collection('_co04_ownership').insertOne({_id:'OWNED',token,kind:'synthetic-cash-out-writer-only'});owned=true;
        // Exact existing specs, on this fresh owned test database only.
        for(const spec of REVISION_INDEXES){const {collection,key,name,...options}=spec;await db.collection(collection).createIndex(key,{name,unique:true,...options});}
        const users=new UserRepository(args),sessions=new AuthSessionRepository(args),accounts=new AccountRepository(args);
        await users.ensureIndexes();await sessions.ensureIndexes();await accounts.ensureIndexes();
        const password='Synthetic-'+randomBytes(24).toString('hex')+'!';
        const admin=await users.create({input:{email:'admin@co04.example.invalid',password,role:'ADMIN'},actorId:new ObjectId()});principal._id=admin._id;
        const admin2=await users.create({input:{email:'admin2@co04.example.invalid',password,role:'ADMIN'},actorId:admin._id});second._id=admin2._id;
        const finance=await users.create({input:{email:'finance@co04.example.invalid',password,role:'FINANCE'},actorId:admin._id}),viewer=await users.create({input:{email:'viewer@co04.example.invalid',password,role:'VIEWER'},actorId:admin._id});
        await reset();
        const readArgs={...args,now:()=>new Date('2027-02-01')},financialReads=new FinancialTransactionReadRepository(args),cashFlow=new CashFlowReadRepository(readArgs),accountMovements=new AccountMovementReadRepository(readArgs),allocationMovements=new AllocationMovementReadRepository(readArgs),cashOutSummary=new CashOutSummaryReadRepository(readArgs),accountBalanceReport=new AccountBalanceReadRepository(readArgs),allocationReport=new AllocationReportReadRepository(readArgs),dashboard=new DashboardReadRepository(readArgs);
        const reportExports=new ReportExportService({cashFlow,accountMovements,allocationMovements,cashOutSummary,accountBalanceReport,allocationReport,now:readArgs.now});
        const ciWriter=new CashInRevisionService({...args,enabled:true,now:()=>at});await ciWriter.initialize();
        const delegate={get enabled(){return writer.enabled;},get ready(){return writer.ready;},authorize:input=>writer.authorize(input),preview:input=>writer.preview(input),execute:input=>writer.execute(input)};
        const origin='https://co04.example.invalid',cookieName='co04_synthetic',authConfig={jwtSecret:randomUUID()+randomUUID(),cookieName,allowedOrigin:origin,secureCookie:false,sessionSeconds:3600};
        app=createApp({accounts,auth:{users,sessions,authConfig},cashOutRevisions:delegate,cashInRevisions:ciWriter,financialReads,cashFlow,accountMovements,allocationMovements,cashOutSummary,accountBalanceReport,allocationReport,dashboard,reportExports});
        const lostKeys=new Set();app.addHook('onSend',async(req,reply,payload)=>{if(req.method==='POST'&&reply.statusCode===200&&lostKeys.delete(req.body?.idempotencyKey))reply.raw.destroy();return payload;});
        await app.listen({host:'127.0.0.1',port:0});const address=app.server.address(),base=`http://127.0.0.1:${address.port}`;
        const cookies={};for(const [role,user] of [['ADMIN',admin],['ADMIN2',admin2],['FINANCE',finance],['VIEWER',viewer]]){const jti=randomBytes(32).toString('hex');await sessions.create({jti,userId:user._id,expiresAt:new Date(Date.now()+3600000)});cookies[role]=cookieName+'='+app.jwt.sign({sub:String(user._id),jti});}
        const route=q=>`/api/v1/transactions/${q.sourceId}/cash-out/${q.operation==='CORRECT_CASH_OUT'?'correction':'reversal'}`;
        const http=async(url,{method='GET',body,role='ADMIN',expect=200,headers={}}={})=>{
            const response=await app.inject({method,url,headers:{origin,...(role?{cookie:cookies[role]}:{}),...headers},...(body?{payload:body}:{})});
            assert.equal(response.statusCode,expect,response.body);assert.equal(response.headers['cache-control'],'no-store');return (response.headers['content-type']??'').includes('text/csv')?response.body:response.body?response.json():null;
        };
        async function reconcile(expected){
            const before=await fingerprint(),month='2027-01',flow=await http('/api/v1/reports/cash-flow?month='+month);assert.equal(flow.totals.netCashOut,expected);
            assert.equal(flow.totals.cashIn.amount,0);assert.equal(flow.totals.netCashIn,0);assert.equal(flow.totals.netExternalMovement,Number(-BigInt(expected)));
            assert.equal(flow.daily.reduce((sum,row)=>sum+BigInt(row.netCashOut),0n),BigInt(expected));
            const physical=await http('/api/v1/reports/account-balances'),allocation=await http('/api/v1/reports/allocations');assert.equal(physical.totalBalance,allocation.totalLeafBalance);
            const overview=await http('/api/v1/dashboard/overview?month='+month);assert.equal(overview.netCashOut,expected);assert.equal(overview.physicalTotal,physical.totalBalance);
            const account=await http(`/api/v1/reports/account-movements?accountId=${f.accountId}&month=${month}`),leaf=await http(`/api/v1/reports/allocation-movements?allocationId=${f.allocationId}&month=${month}`);
            assert.equal(account.totals.netCashOut,expected);assert.equal(leaf.totals.netCashOut,expected);
            const summary=await http('/api/v1/reports/cash-out-summary?month='+month),detail=await http('/api/v1/reports/cash-out-summary/transactions?month='+month);assert.equal(summary.totals.netCashOut,expected);assert.equal(detail.totals.netCashOut,expected);
            assert.equal(detail.rows.reduce((sum,row)=>sum+(row.direction==='IN'?-1n:1n)*BigInt(row.amount),0n),BigInt(expected));
            for(const [report,q] of [['cash-flow','month='+month],['account-balances',''],['account-movements',`accountId=${f.accountId}&month=${month}`],['allocations',''],['allocation-movements',`allocationId=${f.allocationId}&month=${month}`],['cash-out-summary','month='+month]])assert.ok((await http(`/api/v1/reports/${report}/export.csv?${q}`)).startsWith('\uFEFF'));
            const history=await http('/api/v1/transactions?type=CASH_OUT_REVERSAL');assert.ok(history.items.length>0);
            for(const record of await db.collection('financial_transactions').find({type:{$in:['CASH_OUT','CASH_OUT_REVERSAL']}}).toArray()){const dto=await http('/api/v1/transactions/'+record._id);assert.equal(dto.transaction.status,'POSTED');assert.ok(!JSON.stringify(dto).includes(record.requestHash));}
            for(const [collection,owner,guardName,counter] of [['physical_account_ledgers','accountId','physical_account_balances','version'],['allocation_ledgers','allocationId','allocation_balances','sequence']]){
                for(const guard of await db.collection(guardName).find({}).toArray()){
                    const rows=await db.collection(collection).find({[owner]:guard[owner]}).sort({sequence:1}).toArray();let balance=0n,sequence=0;
                    for(const row of rows){assert.equal(row.sequence,++sequence);assert.equal(BigInt(row.balanceBefore),balance);balance+=(row.direction==='IN'?1n:-1n)*BigInt(row.amount);assert.equal(BigInt(row.balanceAfter),balance);assert.ok(balance>=0n);}
                    assert.equal(guard[counter],sequence);assert.equal(BigInt(guard.balance),balance);
                }
            }
            assert.equal(await fingerprint(),before,'All readers/exports must remain read-only');
        }
        for(const [amount,balance,expected] of [[null,500,1500],[900,500,600],[1100,500,400],[null,0,1000],[1500,500,0]])await t.test(`financial scenario C=${amount} balance=${balance}`,async()=>{
            await reset({balance});const before=await immutable(),q=request(amount),{idempotencyKey,...input}=q.input,unchanged=await fingerprint();
            const preview=await http(route(q)+'/preview',{method:'POST',body:input});assert.equal(preview.data.accountImpact.intermediateBalance,balance+1000);assert.equal(preview.data.accountImpact.balanceAfter,expected);assert.equal(await fingerprint(),unchanged);
            const r=(await http(route(q),{method:'POST',body:q.input})).data;assert.equal(r.netChange,1000-(amount??0));assert.equal(r.replayed,false);await assertBalances(expected);assert.equal(await immutable(),before);const control=await db.collection('allocation_hierarchy_control').findOne({_id:'GLOBAL'});assert.equal(control.revision,1);assert.equal(control.fenceVersion,2);
            await reconcile((amount??0)-1000);
        });
        await t.test('same-month full reversal has zero net with nonzero gross/activity',async()=>{
            await reset({sourceAt:new Date('2027-01-01T03:00:00Z')});await execute();await assertBalances(1500);await reconcile(0);
            const report=await cashOutSummary.read({month:'2027-01'});assert.equal(report.totals.totalCashOut,1000);assert.equal(report.totals.reversalCredits.amount,1000);assert.equal(report.totals.activityTransactionCount,2);
        });
        await t.test('maximum safe integer reversal survives actual MongoDB guards and all reports',async()=>{
            await reset({balance:0,amount:Number.MAX_SAFE_INTEGER});await execute();await assertBalances(Number.MAX_SAFE_INTEGER);await reconcile(-Number.MAX_SAFE_INTEGER);
        });
        for(const [collection,filter] of [['physical_account_balances',()=>({accountId:f.accountId})],['allocation_balances',()=>({allocationId:f.allocationId})]])await t.test('missing original guard '+collection+' never initializes funds',async()=>{
            await reset();await db.collection(collection).deleteOne(filter());const before=await fingerprint();await assert.rejects(writer.execute(request()),{code:'DATA_INVALID'});assert.equal(await fingerprint(),before);
        });
        await t.test('physical insufficiency independent of Allocation funds',async()=>{await reset();await movePhysical(300);const before=await fingerprint();await assert.rejects(writer.execute(request(1300)),{code:'INSUFFICIENT_PHYSICAL_BALANCE'});assert.equal(await fingerprint(),before);});
        await t.test('Allocation insufficiency independent of physical funds',async()=>{await reset();await moveAllocation(300);const before=await fingerprint();await assert.rejects(writer.execute(request(1300)),{code:'INSUFFICIENT_ALLOCATION_BALANCE'});assert.equal(await fingerprint(),before);});
        await t.test('intermediate credit overflow rejects even when net would fit',async()=>{await reset({balance:1000});await fund(Number.MAX_SAFE_INTEGER-1500);const before=await fingerprint();await assert.rejects(writer.execute(request(900)),{code:'BALANCE_OVERFLOW'});assert.equal(await fingerprint(),before);});
        for(const [collection,filter,counter] of [['physical_account_balances',()=>({accountId:f.accountId}),'version'],['allocation_balances',()=>({allocationId:f.allocationId}),'sequence']])await t.test('exhausted counter '+collection,async()=>{await reset();await db.collection(collection).updateOne(filter(),{$set:{[counter]:Number.MAX_SAFE_INTEGER}});const before=await fingerprint();await assert.rejects(writer.execute(request()),{code:'COUNTER_OVERFLOW'});assert.equal(await fingerprint(),before);});
        for(const [collection,filter,counter] of [['physical_account_balances',()=>({accountId:f.accountId}),'version'],['allocation_balances',()=>({allocationId:f.allocationId}),'sequence']])await t.test('second correction step exhausted counter '+collection,async()=>{
            await reset();await db.collection(collection).updateOne(filter(),{$set:{[counter]:Number.MAX_SAFE_INTEGER-1}});const before=await fingerprint();await assert.rejects(writer.execute(request(900)),error=>error.code==='COUNTER_OVERFLOW'&&error.stage==='REPLACEMENT');assert.equal(await fingerprint(),before);
        });
        for(const [collection,target,status] of [['physical_accounts',()=>f.accountId,'INACTIVE'],['allocations',()=>f.allocationId,'INACTIVE'],['allocations',()=>f.allocationId,'ARCHIVED'],['allocations',()=>f.group,'INACTIVE'],['allocations',()=>f.group,'ARCHIVED']])await t.test('owner lifecycle '+collection+'/'+status+'/'+String(target),async()=>{await reset();await db.collection(collection).updateOne({_id:target()},{$set:{status}});const before=await fingerprint();await assert.rejects(writer.execute(request()),{code:'NOT_ELIGIBLE'});assert.equal(await fingerprint(),before);});
        for(const mode of ['missing physical','wrong physical amount','missing allocation','wrong allocation owner','missing ancestor','cycle'])await t.test('corrupt source '+mode+' rejects without side effects',async()=>{
            await reset();if(mode==='missing physical')await db.collection('physical_account_ledgers').deleteOne({transactionId:f.original._id});
            if(mode==='wrong physical amount')await db.collection('physical_account_ledgers').updateOne({transactionId:f.original._id},{$set:{amount:999}});
            if(mode==='missing allocation')await db.collection('allocation_ledgers').deleteOne({transactionId:f.original._id});
            if(mode==='wrong allocation owner')await db.collection('allocation_ledgers').updateOne({transactionId:f.original._id},{$set:{allocationId:id(801)}});
            if(mode==='missing ancestor')await db.collection('allocations').deleteOne({_id:f.group});if(mode==='cycle')await db.collection('allocations').updateOne({_id:f.group},{$set:{parentId:f.group}});
            const before=await fingerprint();await assert.rejects(writer.execute(request()),{code:'DATA_INVALID'});assert.equal(await fingerprint(),before);
        });
        await t.test('repeated correction then replacement reversal preserves immutable lineage',async()=>{
            await reset();const before=await immutable(),one=await execute(900),two=await execute(950,new ObjectId(one.replacementTransactionId));await execute(null,new ObjectId(two.replacementTransactionId));
            await assertBalances(1500);assert.equal(await immutable(),before);await reconcile(-1000);
        });
        await t.test('already compensated rejects new intent, but same-key replay succeeds even after owner lifecycle changes',async()=>{
            await reset();const q=request(900),first=await writer.execute(q);const before=await fingerprint();await assert.rejects(execute(),{code:'ALREADY_COMPENSATED'});assert.equal(await fingerprint(),before);
            await db.collection('allocations').updateOne({_id:f.allocationId},{$set:{status:'ARCHIVED'}});const stable=await fingerprint();writer=newWriter();await writer.initialize();const replay=await writer.execute(q);assert.equal(replay.replayed,true);assert.equal(replay.reversalTransactionId,first.reversalTransactionId);assert.equal(await fingerprint(),stable);
        });
        for(const type of ['CASH_IN','CASH_IN_REVERSAL','CASH_OUT_REVERSAL','BOOK_TRANSFER','ALLOCATION_REALLOCATION','VOIDED'])await t.test('ineligible source '+type,async()=>{await reset();const source={...f.original,_id:new ObjectId(),transactionNo:'SYNTHETIC-'+randomUUID(),idempotencyKey:randomUUID(),...(type==='VOIDED'?{status:'VOIDED'}:{type})};await db.collection('financial_transactions').insertOne(source);const before=await fingerprint();await assert.rejects(writer.execute(request(null,source._id)),{code:'NOT_ELIGIBLE'});assert.equal(await fingerprint(),before);});
        await t.test('same-amount correction is validation failure with no committed fence or financial changes',async()=>{
            await reset();const before=await fingerprint(),q=request(1000);const response=await http(route(q),{method:'POST',body:q.input,expect:400});assert.equal(response.error.code,'VALIDATION_ERROR');assert.equal(await fingerprint(),before);
        });
        await t.test('same key/intent concurrent replay is exactly one authoritative operation',async()=>{await reset();const q=request(900),receipts=await together([writer.execute(q),writer.execute(q)]);assert.equal(new Set(receipts.map(r=>r.reversalTransactionId)).size,1);await assertBalances(600);assert.equal(await db.collection('financial_transactions').countDocuments({reversesTransactionId:f.original._id}),1);});
        await t.test('changed intent and cross-operation keys never replay another operation',async()=>{await reset();const q=request(900);await writer.execute(q);const before=await fingerprint();for(const next of [{...q,input:{...q.input,reason:'Different'}},{...q,input:{...q.input,correctedAmount:950}},request(null,f.original._id,q.input.idempotencyKey)])await assert.rejects(writer.execute(next),{code:'IDEMPOTENCY_CONFLICT'});assert.equal(await fingerprint(),before);});
        await t.test('cross-writer actor/key reuse fails closed',async()=>{await reset();const before=await fingerprint();for(const key of [f.original.idempotencyKey,f.funding.idempotencyKey])await assert.rejects(writer.execute(request(null,f.original._id,key)),{code:'IDEMPOTENCY_CONFLICT'});assert.equal(await fingerprint(),before);});
        await t.test('cross-actor competing compensation yields exactly one global claim',async()=>{await reset();const q=request(900),results=await Promise.allSettled([writer.execute(q),writer.execute(request(950,f.original._id,randomUUID(),second))]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(await db.collection('financial_transactions').countDocuments({reversesTransactionId:f.original._id}),1);assert.ok([550,600].includes((await guards())[0].balance));});
        for(const concurrent of ['Cash Out','Cash In','Cash In correction','Book Transfer','Reallocation'])await t.test('concurrent '+concurrent+' preserves transaction/guard integrity',async()=>{
            await reset();const other=()=>concurrent==='Cash Out'?cashOut.postCashOut({actorId:principal._id,input:ordinaryInput(10)}):concurrent==='Cash In'?fund(10):concurrent==='Cash In correction'?ciWriter.execute({principal,sourceId:f.funding._id,operation:'CORRECT_CASH_IN',input:{reason:'Synthetic CI coexistence',correctedAmount:1400,idempotencyKey:randomUUID()}}):concurrent==='Book Transfer'?movePhysical(10):moveAllocation(10);
            const results=await together([writer.execute(request(900)),other()]);assert.equal(results.length,2);const [p,l]=await guards();assert.equal(p.balance,concurrent==='Cash In'?610:concurrent==='Cash In correction'?500:concurrent==='Reallocation'?600:590);assert.equal(l.balance,concurrent==='Cash In'?610:concurrent==='Cash In correction'?500:concurrent==='Book Transfer'?600:590);
            await financialReads.findById(new ObjectId(results[0].reversalTransactionId));
        });
        await t.test('concurrent full Cash In reversal and Cash Out correction preserve both owner dimensions',async()=>{
            await reset();await fund(1000);
            const before=await immutable();
            const results=await together([writer.execute(request(900)),ciWriter.execute({principal,sourceId:f.funding._id,operation:'REVERSE_CASH_IN',input:{reason:'Synthetic concurrent CI full reversal',idempotencyKey:randomUUID()}})]);
            await assertBalances(100);assert.equal(await immutable(),before);
            for(const receipt of results)await financialReads.findById(new ObjectId(receipt.reversalTransactionId));
            assert.equal(await db.collection('financial_transactions').countDocuments({type:'CASH_IN_REVERSAL'}),1);
            assert.equal(await db.collection('financial_transactions').countDocuments({type:'CASH_OUT_REVERSAL'}),1);
        });
        await t.test('concurrent hierarchy structural write serializes under the same fence',async()=>{await reset();const hierarchy=new AllocationRepository(args);await together([writer.execute(request(900)),hierarchy.create({input:{name:'Synthetic concurrent GROUP',nodeKind:'GROUP'},actorId:principal._id})]);await assertBalances(600);assert.equal((await db.collection('allocation_hierarchy_control').findOne({_id:'GLOBAL'})).revision,2);const latest=await db.collection('financial_transactions').findOne({type:'CASH_OUT',correctionTransactionId:{$exists:true}});await execute(null,latest._id);await assertBalances(1500);});
        await t.test('concurrent metadata rename preserves hierarchy revision and posting',async()=>{await reset();const hierarchy=new AllocationRepository(args),node=await db.collection('allocations').findOne({_id:f.allocationId});const update={changes:{name:'Renamed synthetic leaf'},expectedHierarchyRevision:1,expectedNodeVersion:node.version,actorId:principal._id};const rename=hierarchy.updateMetadata?()=>hierarchy.updateMetadata({allocationId:f.allocationId,...update}):null;assert.ok(rename,'Existing metadata update method required');await together([writer.execute(request(900)),rename()]);await assertBalances(600);assert.equal((await db.collection('allocation_hierarchy_control').findOne({_id:'GLOBAL'})).revision,1);});
        await t.test('concurrent owner lifecycle change has snapshot eligibility and no inactive-owner bypass',async()=>{
            await reset();const results=await Promise.allSettled([writer.execute(request(900)),(async()=>{const session=client.startSession();try{return await session.withTransaction(()=>db.collection('physical_accounts').updateOne({_id:f.accountId},{$set:{status:'INACTIVE'}},{session}),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}})()]);
            assert.equal(results[1].status,'fulfilled');assert.ok(results[0].status==='fulfilled'||['NOT_ELIGIBLE','ACCOUNT_UNAVAILABLE'].includes(results[0].reason?.code));
            assert.equal((await guards())[0].balance,results[0].status==='fulfilled'?600:500);
            const before=await fingerprint();await assert.rejects(writer.execute(request(null,results[0].status==='fulfilled'?new ObjectId(results[0].value.replacementTransactionId):f.original._id)),{code:'NOT_ELIGIBLE'});assert.equal(await fingerprint(),before);
        });
        for(const point of ['insert reversal','insert replacement','physical guard R','physical ledger R','allocation guard R','allocation ledger R','physical guard P','physical ledger P','allocation guard P','allocation ledger P','validated receipt'])await t.test('atomic rollback after '+point,async()=>{
            await reset();const before=await fingerprint(),boom=()=>{throw Error('Synthetic rollback injection');};
            const after=(owner,method,atCall=1)=>{const original=owner[method].bind(owner);let calls=0;owner[method]=async(...args)=>{const result=await original(...args);if(++calls===atCall)boom();return result;};};
            if(point.startsWith('insert')){const collection=writer.repository.transactions,insert=collection.insertOne.bind(collection);collection.insertOne=async(record,options)=>{const result=await insert(record,options);if(record.type===(point==='insert reversal'?'CASH_OUT_REVERSAL':'CASH_OUT'))boom();return result;};}
            if(point.startsWith('physical guard'))after(writer.balances,'applyMovement',point.endsWith('R')?1:2);
            if(point.startsWith('physical ledger'))after(writer.ledger,'append',point.endsWith('R')?1:2);
            if(point.startsWith('allocation guard'))after(writer.allocationBalances,point.endsWith('R')?'applyCashOutReversalMovement':'applyMovement');
            if(point.startsWith('allocation ledger'))after(writer.allocationLedger,point.endsWith('R')?'appendCashOutReversal':'append');
            if(point==='validated receipt')after(writer,'receipt');
            await assert.rejects(writer.execute(request(900)),/Synthetic rollback injection/);assert.equal(await fingerprint(),before);
        });
        await t.test('transient callback retry keeps stable transaction IDs, internal key and timestamp',async()=>{
            await reset();const {MongoServerError}=await import('mongodb'),apply=writer.balances.applyMovement.bind(writer.balances),insert=writer.repository.insertOperation.bind(writer.repository),attempts=[];let first=true;
            writer.repository.insertOperation=async value=>{
                const {recognizeTransactionNumber,wibPostingDate}=await import('../../../packages/contracts/src/transaction-number.js');
                for(const row of [value.reversal,value.replacement]){const candidate=recognizeTransactionNumber(row.transactionNo,row.type);assert.equal(candidate.format,'short');assert.equal(candidate.postingDateWib,wibPostingDate(row.postedAt));}
                attempts.push({r:String(value.reversal._id),p:String(value.replacement._id),key:value.replacement.idempotencyKey,at:value.reversal.postedAt.toISOString()});return insert(value);};
            writer.balances.applyMovement=async input=>{const result=await apply(input);if(first){first=false;const error=new MongoServerError({errmsg:'Synthetic transient',code:112});error.addErrorLabel('TransientTransactionError');throw error;}return result;};
            await writer.execute(request(900));assert.ok(attempts.length>=2);assert.ok(attempts.every(row=>JSON.stringify(row)===JSON.stringify(attempts[0])));await assertBalances(600);
        });
        await t.test('unknown outcome after actual commit recovers the authoritative receipt',async()=>{
            await reset();let first=true;const uncertainClient={...scoped,startSession(){const session=client.startSession(),run=session.withTransaction.bind(session);session.withTransaction=async(...args)=>{const result=await run(...args);if(first){first=false;throw {hasErrorLabel:label=>label==='UnknownTransactionCommitResult'};}return result;};return session;}};
            writer=newWriter({client:uncertainClient});await writer.initialize();const q=request(900),receipt=await writer.execute(q);assert.equal(receipt.replayed,true);await assertBalances(600);assert.equal(await db.collection('financial_transactions').countDocuments({reversesTransactionId:f.original._id}),1);
        });
        await t.test('absent receipt after uncertain outcome is not treated as rollback or automatically reposted',async()=>{
            await reset();let first=true;const uncertainClient={...scoped,startSession(){const session=client.startSession(),run=session.withTransaction.bind(session);session.withTransaction=async(callback,opts)=>{if(!first)return run(callback,opts);first=false;try{await run(async()=>{await callback();throw Error('Synthetic abort before outcome uncertainty');},opts);}catch{}throw {hasErrorLabel:label=>label==='UnknownTransactionCommitResult'};};return session;}};
            writer=newWriter({client:uncertainClient});await writer.initialize();const before=await fingerprint(),q=request(900);await assert.rejects(writer.execute(q),{code:'COMMIT_OUTCOME_UNKNOWN'});assert.equal(await fingerprint(),before);
            writer=newWriter();await writer.initialize();const result=await writer.execute(q);assert.equal(result.replayed,false);await assertBalances(600);
        });
        await t.test('actual HTTP response loss after commit supports explicit same-key replay without duplicate money',async()=>{
            await reset();const q=request(900);lostKeys.add(q.input.idempotencyKey);
            await assert.rejects(fetch(base+route(q),{method:'POST',headers:{origin,cookie:cookies.ADMIN,'content-type':'application/json'},body:JSON.stringify(q.input)}));
            const before=await fingerprint(),root=await db.collection('financial_transactions').findOne({postedBy:principal._id,idempotencyKey:q.input.idempotencyKey});assert.ok(root);
            const replay=await http(route(q),{method:'POST',body:q.input});assert.equal(replay.data.replayed,true);assert.equal(replay.data.reversalTransactionId,String(root._id));assert.equal(await fingerprint(),before);await assertBalances(600);
        });
        await t.test('chain boundary: 31 corrections, explicit 32nd conflict and terminal reversal readable at every anchor',async()=>{
            await reset();let source=f.original._id;
            for(let i=0;i<31;i++){at=new Date(Date.UTC(2027,0,10,3,i));const receipt=await execute(900+i,source);source=new ObjectId(receipt.replacementTransactionId);}
            assert.equal(await db.collection('financial_transactions').countDocuments({type:{$in:['CASH_OUT','CASH_OUT_REVERSAL']}}),63);
            const before=await fingerprint(),q=request(931,source);await assert.rejects(writer.execute(q),{code:'REVISION_LIMIT_EXCEEDED'});assert.equal(await fingerprint(),before);
            const rejected=await http(route(q),{method:'POST',body:q.input,expect:409});assert.equal(rejected.error.code,'REVISION_LIMIT_EXCEEDED');assert.equal(await fingerprint(),before);
            const {idempotencyKey,...preview}=q.input;await http(route(q)+'/preview',{method:'POST',body:preview,expect:409});assert.equal(await fingerprint(),before);
            at=new Date('2027-01-10T04:00:00Z');await execute(null,source);await assertBalances(1500);
            const rows=await db.collection('financial_transactions').find({type:{$in:['CASH_OUT','CASH_OUT_REVERSAL']}}).toArray();assert.equal(rows.length,64);
            for(const record of rows){const row=await financialReads.findById(record._id);assert.equal(row.status,'POSTED');}
        });
        await t.test('already excessive persisted graph is data corruption, not a proposed-growth conflict',async()=>{
            await reset();const corrupt=cashOutReadFixture({corrections:32});await db.collection('financial_transactions').deleteMany({type:'CASH_OUT'});await db.collection('physical_account_ledgers').deleteMany({transactionId:f.original._id});await db.collection('allocation_ledgers').deleteMany({transactionId:f.original._id});
            await db.collection('financial_transactions').insertMany(corrupt.records.map(row=>({...row,idempotencyKey:randomUUID()})));await db.collection('physical_account_ledgers').insertMany(corrupt.physical.map(row=>({...row,_id:new ObjectId()})));await db.collection('allocation_ledgers').insertMany(corrupt.allocations.map(row=>({...row,_id:new ObjectId()})));
            const before=await fingerprint();await assert.rejects(writer.execute(request(200,corrupt.latest._id)),{code:'DATA_INVALID'});assert.equal(await fingerprint(),before);
        });
        await t.test('disabled CO writer preserves readers, ordinary posting and independent CI capability',async()=>{
            await reset();writer=new CashOutRevisionService({...args,enabled:false});await writer.initialize();const before=await fingerprint(),q=request();
            const detail=await http('/api/v1/transactions/'+f.original._id);assert.equal(detail.capabilities.cashOutRevision.available,false);assert.equal(detail.capabilities.cashInRevision.available,true);
            await http(route(q),{method:'POST',body:q.input,expect:503});await http(route(q)+'/preview',{method:'POST',body:{reason:'Reason'},expect:503});assert.equal(await fingerprint(),before);
            await cashOut.postCashOut({actorId:principal._id,input:ordinaryInput(1)});await fund(1);assert.equal((await guards())[0].balance,500);
        });
        await t.test('readiness fails closed after detail capability; no startup provisioning and independent caches',async()=>{
            await reset();const path='/api/v1/transactions/'+f.original._id;
            assert.equal((await http(path)).capabilities.cashOutRevision.available,true);const start=commands.length;
            await Promise.all(Array.from({length:10},()=>http(path)));assert.ok(commands.slice(start).filter(row=>row.name==='listIndexes').length<=5);assert.ok(!commands.slice(start).some(row=>row.name==='createIndexes'));
            await db.collection('financial_transactions').dropIndex('uq_cash_in_revision_source');const before=await fingerprint(),q=request();await http(route(q),{method:'POST',body:q.input,expect:503});assert.equal((await http(path)).capabilities.cashOutRevision.available,false);assert.equal(await fingerprint(),before);
            await assert.rejects(newWriter().initialize(),{code:'REVISION_NOT_READY'});
            const spec=REVISION_INDEXES.find(row=>row.name==='uq_cash_in_revision_source');await db.collection(spec.collection).createIndex(spec.key,{name:spec.name,unique:true,partialFilterExpression:spec.partialFilterExpression});writer=newWriter();await writer.initialize();
        });
        await t.test('ACTIVE ADMIN auth/session/Origin and capability are independent of transaction eligibility',async()=>{
            await reset();for(const role of ['FINANCE','VIEWER',null]){const q=request();await http(route(q),{method:'POST',body:q.input,role,expect:role?403:401});if(role)assert.equal((await http('/api/v1/transactions/'+f.original._id,{role})).capabilities.cashOutRevision.available,false);}
            const invalid=request(null,f.funding._id);assert.equal((await http('/api/v1/transactions/'+f.funding._id)).capabilities.cashOutRevision.available,true);await http(route(invalid),{method:'POST',body:invalid.input,expect:409});
            const q=request();await http(route(q),{method:'POST',body:q.input,headers:{origin:'https://other.invalid'},expect:403});await http(route(q),{method:'POST',body:{...q.input,accountId:String(f.accountId)},expect:400});
            await db.collection('auth_users').updateOne({_id:admin._id},{$set:{status:'INACTIVE'}});try{await http(route(q),{method:'POST',body:q.input,expect:401});}finally{await db.collection('auth_users').updateOne({_id:admin._id},{$set:{status:'ACTIVE'}});}
        });
        await t.test('preview is read-only and stale preview never reserves replacement funds',async()=>{
            await reset();const q=request(1300),{idempotencyKey,...input}=q.input,before=await fingerprint();await http(route(q)+'/preview',{method:'POST',body:input});assert.equal(await fingerprint(),before);
            await cashOut.postCashOut({actorId:principal._id,input:ordinaryInput(300)});const after=await fingerprint(),response=await http(route(q),{method:'POST',body:q.input,expect:409});assert.equal(response.error.details.outcome,'INSUFFICIENT_PHYSICAL_BALANCE');assert.equal(await fingerprint(),after);
        });
        await t.test('actual transaction settings use primary snapshot and majority; preview has no financial commands',async()=>{
            await reset();const start=commands.length,q=request(900),{idempotencyKey,...input}=q.input;await http(route(q)+'/preview',{method:'POST',body:input});
            assert.ok(!commands.slice(start).some(row=>['insert','update','delete','findAndModify','createIndexes'].includes(row.name)));
            await writer.execute(q);assert.ok(commands.some(row=>row.command.startTransaction&&row.command.readConcern?.level==='snapshot'));
            assert.ok(commands.some(row=>row.name==='commitTransaction'&&row.command.writeConcern?.w==='majority'));
        });
        await t.test('current readiness detects exhausted hierarchy fence without provisioning or disabling reads',async()=>{
            await reset();const start=commands.length;await writer.initialize();assert.ok(!commands.slice(start).some(row=>row.name==='createIndexes'));
            await db.collection('allocation_hierarchy_control').updateOne({_id:'GLOBAL'},{$set:{fenceVersion:Number.MAX_SAFE_INTEGER}});const before=await fingerprint(),q=request();
            await http(route(q)+'/preview',{method:'POST',body:{reason:'Reason'},expect:503});assert.equal(writer.ready,false);assert.equal((await http('/api/v1/transactions/'+f.original._id)).capabilities.cashOutRevision.available,false);assert.equal(await fingerprint(),before);
        });
    }finally{
        try{if(app)await app.close();if(owned){await own();await db.dropDatabase();assert.deepEqual((await client.db('admin').admin().listDatabases({nameOnly:true,filter:{name}})).databases,[]);}}
        finally{await client.close();}
    }
});
