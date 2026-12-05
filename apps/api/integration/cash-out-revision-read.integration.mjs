// Explicitly gated synthetic read fixtures. Not part of npm test or startup.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {MongoClient,BSON} from 'mongodb';
import {CLIENT_OPTIONS,verifyDeployment} from '../integration-support/allocation-admin-isolation.mjs';
import {cashOutReadFixture,cashOutReadId as id} from '../test-support/cash-out-revision-fixtures.js';
import {loadCashOutRevisionContext} from '../src/modules/transactions/cash-out-revision-read.js';
import {CashFlowReadRepository} from '../src/modules/reports/cash-flow-read-repository.js';
import {AccountMovementReadRepository} from '../src/modules/reports/account-movement-read-repository.js';
import {AllocationMovementReadRepository} from '../src/modules/reports/allocation-movement-read-repository.js';
import {CashOutSummaryReadRepository} from '../src/modules/reports/cash-out-summary-read-repository.js';
import {FinancialTransactionReadRepository} from '../src/modules/transactions/financial-transaction-read-repository.js';
import {ReportExportService} from '../src/modules/reports/report-export-service.js';
import {createExportContext} from '../src/modules/reports/report-export-budget.js';
import {publicCashFlow} from '../src/modules/reports/cash-flow-read-routes.js';
import {publicAccountMovementReport} from '../src/modules/reports/account-movement-read-routes.js';
import {publicAllocationMovementReport} from '../src/modules/reports/allocation-movement-read-routes.js';
import {publicCashOutSummary} from '../src/modules/reports/cash-out-summary-read-routes.js';
import {publicCashOutTransactions} from '../src/modules/reports/cash-out-summary-transactions-domain.js';
const name=process.env.ZHR_CO03_TEST_DATABASE;
if(process.env.NODE_ENV!=='test'||!/^zhr_co03_test_[a-f0-9]{32}$/.test(name??'')||process.env.ZHR_CO03_WRITE_APPROVAL!==name||
    ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key=>process.env[key]))throw Error('Explicit fresh isolated CO03 namespace required');
const local=path.resolve(import.meta.dirname,'../../../infra/m033b/.local'),collections=['financial_transactions','physical_account_ledgers','allocation_ledgers','physical_accounts','allocations','allocation_hierarchy_control'];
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
test('CO03 actual MongoDB synthetic reader/report/export acceptance',async t=>{
    const client=await connect(),db=client.db(name),token=randomBytes(32).toString('hex');let owned=false;
    const commands=[];client.on('commandStarted',event=>{if(event.databaseName===name)commands.push(event.command);});
    const cutoff=new Date('2027-02-01'),args={client,databaseName:name,now:()=>cutoff};
    const flow=new CashFlowReadRepository(args),accounts=new AccountMovementReadRepository(args),allocations=new AllocationMovementReadRepository(args),summary=new CashOutSummaryReadRepository(args),history=new FinancialTransactionReadRepository(args);
    const unused={readForExport(){throw Error('Unexpected export');}},exports=new ReportExportService({cashFlow:flow,accountMovements:accounts,allocationMovements:allocations,cashOutSummary:summary,accountBalanceReport:unused,allocationReport:unused,now:()=>cutoff});
    const snapshot=async()=>{const values=[];for(const name of collections)values.push([name,await db.collection(name).find({}).sort({_id:1}).toArray()]);return createHash('sha256').update(BSON.EJSON.stringify(values,null,0,{relaxed:false})).digest('hex');};
    async function fixtures(f){
        for(const name of collections)await db.collection(name).deleteMany({});
        const data={financial_transactions:f.records,physical_account_ledgers:f.physical,allocation_ledgers:f.allocations,
            physical_accounts:[{_id:f.original.accountId,code:'SYNTHETIC',name:'CO03 test-only cash',type:'CASH',status:'INACTIVE'}],
            allocations:[{_id:id(700),name:'Test group',parentId:null,nodeKind:'GROUP',status:'INACTIVE'},{_id:f.original.allocationId,name:'Test leaf',parentId:id(700),nodeKind:'LEAF',status:'ARCHIVED'}],
            allocation_hierarchy_control:[{_id:'GLOBAL',revision:1,fenceVersion:1}]};
        for(const [name,rows] of Object.entries(data))if(rows.length)await db.collection(name).insertMany(rows);
    }
    try{
        assert.deepEqual((await client.db('admin').admin().listDatabases({nameOnly:true,filter:{name}})).databases,[]);
        await db.collection('_co03_ownership').insertOne({_id:'OWNED',token,kind:'synthetic-read-compatibility-only'});owned=true;
        for(const [corrections,terminalReversal] of [[0,true],[1,false],[3,false],[3,true]]){
            const f=cashOutReadFixture({corrections,terminalReversal});await fixtures(f);const before=await snapshot();
            await t.test(`real pipeline ${corrections} corrections terminal=${terminalReversal}`,async()=>{
                const dec=publicCashFlow(await flow.read({month:'2026-12'})),jan=publicCashFlow(await flow.read({month:'2027-01'}));
                assert.equal(dec.totals.netCashOut,100);assert.equal(dec.totals.netCashOut+jan.totals.netCashOut,terminalReversal?0:90+corrections-1);
                assert.equal(jan.totals.netCashIn,0);assert.equal(jan.daily.reduce((n,row)=>n+BigInt(row.netCashOut),0n),BigInt(jan.totals.netCashOut));
                const a=publicAccountMovementReport(await accounts.read({accountId:String(f.original.accountId),month:'2027-01'}));
                const l=publicAllocationMovementReport(await allocations.read({allocationId:String(f.original.allocationId),month:'2027-01'}));
                const s=publicCashOutSummary(await summary.read({month:'2027-01'}),{month:'2027-01'}),d=publicCashOutTransactions(await summary.readTransactions({month:'2027-01'}),{month:'2027-01'});
                for(const r of [a,l,s,d])assert.equal(r.totals.netCashOut,jan.totals.netCashOut);
                assert.equal(d.rows.length,2*corrections+(terminalReversal?1:0));assert.equal(s.totals.totalCashOut,jan.totals.grossCashOut.amount);
                for(const [report,query] of [['cash-flow',{month:'2027-01'}],['account-movements',{accountId:String(f.original.accountId),month:'2027-01'}],['allocation-movements',{allocationId:String(f.original.allocationId),month:'2027-01'}],['cash-out-summary',{month:'2027-01'}]]){
                    const csv=await exports.prepare(report,query);assert.ok(csv.body.length>0);assert.match(csv.body.toString(),new RegExp('"totals.netCashOut","'+jan.totals.netCashOut+'"'));}
                assert.equal((await history.list({type:'CASH_OUT_REVERSAL'})).items.length,corrections+(terminalReversal?1:0));
                assert.equal(await snapshot(),before);
            });
        }
        await t.test('actual WIB boundary and exclusive cutoff are not restated',async()=>{
            const f=cashOutReadFixture();f.original.postedAt=new Date('2026-12-31T16:59:59.999Z');f.reversal.postedAt=f.reversal.transactionAt=f.replacement.postedAt=new Date('2026-12-31T17:00:00Z');await fixtures(f);
            assert.equal((await flow.read({month:'2026-12'})).totals.netCashOut,100);
            const at=new CashFlowReadRepository({...args,now:()=>new Date('2026-12-31T17:00:00Z')});assert.equal((await at.read({month:'2027-01'})).totals.transactionCount,0);
            assert.equal((await flow.read({month:'2027-01'})).totals.netCashOut,-10);
        });
        await t.test('deterministic cursor traversal contains every credit/debit once',async()=>{
            const f=cashOutReadFixture({corrections:3});await fixtures(f);const ids=[];let cursor;
            do{const page=await summary.readTransactions({month:'2027-01',limit:'1',...(cursor?{cursor}:{})});assert.equal(page.totals.netCashOut,-8);ids.push(page.rows[0].transactionId);cursor=page.pagination.nextCursor;}while(cursor);
            assert.equal(ids.length,6);assert.equal(new Set(ids).size,6);
        });
        await t.test('supported boundary readable from root/reversal/latest; next graph fails explicitly',async()=>{
            const f=cashOutReadFixture({corrections:31,terminalReversal:true});await fixtures(f);
            for(const seed of [f.original,f.reversal,f.latest,f.records.at(-1)]){
                const session=client.startSession();try{await session.withTransaction(async()=>assert.equal((await loadCashOutRevisionContext({database:db,session,records:[seed]})).size,64),{readPreference:'primary',readConcern:{level:'snapshot'}});}finally{await session.endSession();}}
            await fixtures(cashOutReadFixture({corrections:32}));await assert.rejects(history.findById(f.original._id),{code:'REVISION_LIMIT_EXCEEDED'});
        });
        for(const corruption of ['cross-type','orphan','amount','reciprocal','ledger direction','duplicate claim'])await t.test('real corrupt '+corruption+' fails JSON and export with no writes',async()=>{
            const f=cashOutReadFixture();
            switch(corruption){case 'cross-type':f.original.type='CASH_IN';break;case 'orphan':f.reversal.reversesTransactionId=id(999);break;case 'amount':f.reversal.amount--;break;case 'reciprocal':delete f.replacement.correctionTransactionId;break;case 'ledger direction':f.allocations[1].direction='OUT';break;case 'duplicate claim':f.records.push({...f.reversal,_id:id(900)});}
            await fixtures(f);const before=await snapshot();await assert.rejects(flow.read({month:'2027-01'}));await assert.rejects(exports.prepare('cash-flow',{month:'2027-01'}));assert.equal(await snapshot(),before);
        });
        await t.test('MongoDB snapshot read concern and no financial writes during reader commands',async()=>{
            assert.ok(commands.some(command=>command.readConcern?.level==='snapshot'));
            const f=cashOutReadFixture();await fixtures(f);const begin=commands.length,before=await snapshot();await flow.read({month:'2027-01'});assert.equal(await snapshot(),before);
            assert.ok(commands.slice(begin).every(command=>!['insert','update','delete','findAndModify','createIndexes'].some(key=>Object.hasOwn(command,key))));
        });
    }finally{
        if(owned){const marker=await db.collection('_co03_ownership').findOne({_id:'OWNED'});assert.equal(marker?.token,token);assert.equal(marker.kind,'synthetic-read-compatibility-only');await db.dropDatabase();
            assert.deepEqual((await client.db('admin').admin().listDatabases({nameOnly:true,filter:{name}})).databases,[]);}
        await client.close();
    }
});
