// Explicit, fingerprint-gated synthetic reproduction. Not a production fix or benchmark.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {MongoClient, BSON} from 'mongodb';
import {configuration, preflight, fingerprint} from '../benchmark/safety.mjs';
import {rewriteMetadata,correlatedMetadata} from '../benchmark/candidate-experiments.mjs';
import {IDS, oid, NOW, TRIAGE_CASES, scenario} from '../integration-support/allocation-counterpart-triage-fixtures.mjs';
import {AllocationMovementReadRepository,allocationMovementPipeline} from '../src/modules/reports/allocation-movement-read-repository.js';
import {AllocationReportReadRepository} from '../src/modules/reports/allocation-report-read-repository.js';
import {AccountBalanceReadRepository} from '../src/modules/reports/account-balance-read-repository.js';
import {AccountMovementReadRepository} from '../src/modules/reports/account-movement-read-repository.js';
import {CashFlowReadRepository} from '../src/modules/reports/cash-flow-read-repository.js';
import {ReportExportService} from '../src/modules/reports/report-export-service.js';
import {AllocationLedgerRepository} from '../src/modules/allocations/allocation-ledger-repository.js';
import {reportSnapshot} from '../src/modules/reports/report-export-budget.js';
import {createApp} from '../src/app.js';

assert.equal(process.env.ZHR_TRIAGE_OPT_IN, 'RUN_ISOLATED_COUNTERPART_TRIAGE', 'Explicit triage opt-in required');
const settings=configuration(), directory=path.resolve('infra/m033b/.local',settings.base);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const identities=events=>events.filter(e=>['find','aggregate','getMore'].includes(e.name));

test('Isolated corrected counterpart-parent integrity and lookup equivalence', async t => {
    const client=new MongoClient(settings.uri,{directConnection:true,serverSelectionTimeoutMS:3000,socketTimeoutMS:6000,monitorCommands:true});
    const evidence={baseline:'7ce30ff9df922be7f746b67d360a8a1a51b1ae6d',kind:'counterpart-parent-triage',status:'incomplete',cases:[],sourceHashes:{}};
    let capturing=false, events=[], currentDatabase, passed=0;
    client.on('commandStarted',e=>{if(capturing&&e.databaseName===currentDatabase)events.push({name:e.commandName,command:e.command});});
    const names=TRIAGE_CASES.map((_,i)=>settings.base+'_triage_'+String(i).padStart(2,'0'));
    names.push(settings.base+'_triage_s');
    assert.ok(names.every(name=>Buffer.byteLength(name)<=63),'MongoDB namespace length must be checked before writes');
    for(const file of ['apps/api/integration/allocation-counterpart-integrity-triage.integration.mjs','apps/api/integration-support/allocation-counterpart-triage-fixtures.mjs','apps/api/src/modules/reports/allocation-movement-read-repository.js'])evidence.sourceHashes[file]=digest(await fs.readFile(file));
    try {
        const config=await preflight(client,settings); // All connection/fingerprint/new-namespace checks precede writes.
        const inventory=await client.db('admin').admin().listDatabases({nameOnly:true});
        assert.ok(names.every(n=>!inventory.databases.some(d=>d.name===n)));
        await fs.mkdir(directory,{mode:0o700}); // Exclusive ownership reservation; no adoption, reset or drop.
        evidence.isolation={fingerprint:config.deployment.fingerprint,base:settings.base,newNamespaces:true};
        evidence.mongoVersion=(await client.db('admin').command({buildInfo:1})).version;

        async function setup(databaseName,data) {
            assert.ok(names.includes(databaseName));
            const count=Object.values(data).reduce((n,rows)=>n+rows.length,0);
            assert.ok(count<=25,'Minimal fixture budget');
            const db=client.db(databaseName);
            for(const [name,rows] of Object.entries(data)){
                await db.createCollection(name);
                if(rows.length)await db.collection(name).insertMany(rows);
            }
            // No ensureIndexes/createIndex call. MongoDB's implicit _id_ index only.
            for(const name of Object.keys(data))assert.deepEqual((await db.collection(name).listIndexes().toArray()).map(i=>i.name),['_id_']);
            return {db,count};
        }
        function readClient(db,rewrite=false) {
            const sessions=new Set(),cursors=new Set();
            return {sessions,cursors,startSession(){const s=client.startSession();sessions.add(s);const end=s.endSession.bind(s);s.endSession=async()=>{try{await end();}finally{sessions.delete(s);}};return s;},db(name){assert.equal(name,db.databaseName);return{collection(name){const collection=db.collection(name);return new Proxy(collection,{get(target,key){if(['find','aggregate'].includes(key))return (...args)=>{if(key==='aggregate')args[0]=rewrite?args[0]:correlatedMetadata(args[0]);const cursor=target[key](...args);cursors.add(cursor);cursor.once('close',()=>cursors.delete(cursor));return cursor;};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});}};}};
        }
        function assertSnapshot(commands) {
            assert.ok(commands.length>0);
            assert.ok(commands.every(e=>['find','aggregate','getMore','commitTransaction','abortTransaction','killCursors'].includes(e.name)),'Read-side emitted a mutation');
            const reads=identities(commands),first=reads[0].command;
            assert.equal(first.startTransaction,true);assert.equal(first.readConcern.level,'snapshot');
            const identity=c=>BSON.EJSON.stringify({lsid:c.lsid,txnNumber:c.txnNumber});
            assert.ok(reads.every(e=>e.command.autocommit===false&&identity(e.command)===identity(first)));
        }
        async function exercise(db,definition,rewrite) {
            const scoped=readClient(db,rewrite),args={client:scoped,databaseName:db.databaseName,now:()=>new Date(NOW)};
            const repos={allocationMovements:new AllocationMovementReadRepository(args),allocationReport:new AllocationReportReadRepository(args),
                accountBalanceReport:new AccountBalanceReadRepository(args),accountMovements:new AccountMovementReadRepository(args),cashFlow:new CashFlowReadRepository(args)};
            const service=new ReportExportService({...repos,now:args.now}),actor=oid(IDS.actor),state={role:'ADMIN'};
            const app=createApp({...repos,reportExports:service,auth:{users:{findById:async()=>({_id:actor,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},
                authConfig:{jwtSecret:'synthetic-counterpart-triage-only',cookieName:'triage_session',allowedOrigin:'http://127.0.0.1:5173'}}});
            const q={allocationId:oid(IDS.source).toHexString(),month:'2026-11'},responses=[];
            try {
                await app.ready();const token=app.jwt.sign({sub:actor.toHexString(),jti:'a'.repeat(64)}),headers={cookie:'triage_session='+token};
                async function get(report,query,csv=false,authenticated=true){events=[];currentDatabase=db.databaseName;capturing=true;try{const response=await app.inject({method:'GET',url:'/api/v1/reports/'+report+(csv?'/export.csv':'')+'?'+new URLSearchParams(query),headers:authenticated?headers:{}});return {response,commands:[...events]};}finally{capturing=false;}}
                for(const csv of [false,true]){
                    const {response,commands}=await get('allocation-movements',{...q,...(!csv&&definition.name.includes('outside-page')?{limit:'1'}:{})},csv);
                    assert.equal(response.statusCode,definition.current,definition.name);
                    assert.equal(response.headers['cache-control'],'no-store');assertSnapshot(commands);
                    if(definition.current===500){assert.equal(response.json().error.code,csv?'EXPORT_DATA_INVALID':'ALLOCATION_MOVEMENT_DATA_INVALID');assert.equal(response.headers['content-disposition'],undefined);}
                    else if(!csv){const report=response.json();if(definition.name==='valid-outside-page'){assert.equal(report.rows.length,1);assert.equal(report.rows[0].type,'CASH_IN');assert.equal(report.pagination.hasMore,true);}if(definition.name.includes('outside-month'))assert.equal(report.rows.length,0);}
                    responses.push({format:csv?'csv':'json',status:response.statusCode,...(response.statusCode===200?{sha256:digest(response.rawPayload),...(csv?{}:{totals:response.json().totals,rowCount:response.json().rows.length})}:{code:response.json().error.code}),snapshotVerified:true});
                }
                // Reversing the report target resolves the previously unchecked parent.
                if(definition.name==='unknown-counterpart-parent'){
                    const {response}=await get('allocation-movements',{...q,allocationId:oid(IDS.destination).toHexString()});
                    assert.equal(response.statusCode,500);assert.equal(response.json().error.code,'ALLOCATION_MOVEMENT_DATA_INVALID');
                    for(const csv of [false,true]){const {response}=await get('allocations',{},csv);assert.equal(response.statusCode,500);assert.equal(response.json().error.code,csv?'EXPORT_DATA_INVALID':'ALLOCATION_REPORT_DATA_INVALID');}
                    for(const [report,query,metric,amount]of [['cash-flow',{month:'2026-11'},'cashIn',100],['account-balances',{},null,100],['account-movements',{accountId:oid(IDS.account).toHexString(),month:'2026-11'},'externalCashIn',100]]){
                        const {response}=await get(report,query);assert.equal(response.statusCode,200);assert.equal(metric?response.json().totals[metric].amount:response.json().totalBalance,amount);
                    }
                }
                if(['valid','unknown-counterpart-parent','sequence-gap-is-not-parent-gap'].includes(definition.name)){
                    const ledger=new AllocationLedgerRepository(args);
                    const reconcile=()=>reportSnapshot(scoped,null,session=>ledger.reconcileAllocation({allocationId:oid(IDS.destination),session}));
                    if(definition.name==='sequence-gap-is-not-parent-gap')await assert.rejects(reconcile(),/sequence or balance gap/);
                    else assert.equal((await reconcile()).reconciled,true);
                }
                for(const csv of [false,true])for(const role of ['FINANCE','VIEWER','anonymous']){
                    state.role=role;const {response}=await get('allocation-movements',q,csv,role!=='anonymous');
                    assert.equal(response.statusCode,role==='anonymous'?401:role==='VIEWER'?403:definition.current);
                }
                assert.equal(service.capacity.users.size,0);assert.equal(scoped.sessions.size,0);assert.equal(scoped.cursors.size,0);
                return responses;
            } finally {capturing=false;await app.close();}
        }

        for(const [i,definition]of TRIAGE_CASES.entries()){
            let failure;
            await t.test('Corrected behavior: '+definition.name,async()=>{
                try{
                    const {data}=scenario(definition.name),{db,count}=await setup(names[i],data),collections=Object.keys(data);
                    const before=await fingerprint(db,collections),original=await exercise(db,definition,false),rewritten=await exercise(db,definition,true);
                    assert.deepEqual(original,rewritten,'Test-only equality lookup changed public behavior');
                    let lookupCardinality;
                    if(['valid','unknown-counterpart-parent','malformed-source-array'].includes(definition.name)){
                        const pipeline=allocationMovementPipeline(oid(IDS.source).toHexString()),counts=[];
                        for(const stages of [correlatedMetadata(pipeline),pipeline]){
                            const rows=await db.collection('allocation_ledgers').aggregate(stages,{maxTimeMS:5000,allowDiskUse:false}).toArray();
                            const reallocation=rows.find(r=>r.parent[0]?.type==='ALLOCATION_REALLOCATION');
                            counts.push(reallocation.allocations.length);
                        }
                        assert.deepEqual(counts,definition.name==='malformed-source-array'?[1,2]:[2,2]);
                        lookupCardinality={original:counts[0],rewritten:counts[1],scope:'Reallocation owner metadata array; not public report row count'};
                    }
                    assert.equal(await fingerprint(db,collections),before,'Read phase changed records, catalog or indexes');
                    evidence.cases.push({name:definition.name,database:db.databaseName,records:count,original,rewritten,expectedAfterFix:definition.expectedAfterFix??definition.current,
                        fingerprint:before,readOnly:true,metadataRewriteEquivalent:true,implicitIdIndexesOnly:true,...(lookupCardinality?{lookupCardinality}:{})});passed++;
                }catch(error){failure=error;throw error;}
            });
            if(failure)throw new Error('Stopped after failed triage case; owned synthetic fixtures retained',{cause:failure});
        }
        await t.test('Snapshot survives an intervening nonfinancial synthetic marker commit',async()=>{
            const {data}=scenario('valid');data.triage_snapshot_markers=[];
            const {db}=await setup(names.at(-1),data),scoped=readClient(db),repo=new AllocationMovementReadRepository({client:scoped,databaseName:db.databaseName,now:()=>new Date(NOW)});
            const original=repo.allocations.findOne.bind(repo.allocations);let committed=false;
            repo.allocations.findOne=async(...args)=>{
                const row=await original(...args);
                if(!committed){committed=true;const writer=client.startSession();try{await writer.withTransaction(()=>db.collection('triage_snapshot_markers').insertOne({_id:'later',synthetic:true},{session:writer}),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await writer.endSession();}
                    assert.equal(await db.collection('triage_snapshot_markers').findOne({_id:'later'},{session:args[1].session}),null);}
                return row;
            };
            const report=await repo.read({allocationId:oid(IDS.source).toHexString(),month:'2026-11'});assert.equal(report.totals.netAllocationMovement,60);
            assert.equal((await db.collection('triage_snapshot_markers').findOne({_id:'later'})).synthetic,true);
            assert.equal(scoped.sessions.size,0);assert.equal(scoped.cursors.size,0);
            evidence.snapshotMarker={committed:true,visibleInsideEarlierSnapshot:false,visibleAfterRequest:true,financialRecordsModified:false};passed++;
        });
        evidence.status='passed';evidence.checks=passed;
        console.log('TRIAGE_CHECKS_PASSED',passed);console.log('TRIAGE_EVIDENCE',path.relative(process.cwd(),path.join(directory,'triage-results.json')));
    } finally {
        capturing=false;await client.close();
        // No DB dumps, secrets, JWTs, response bodies or credentials in evidence.
        if(evidence.isolation)await fs.writeFile(path.join(directory,'triage-results.json'),JSON.stringify(evidence,null,2),{mode:0o600});
    }
});
