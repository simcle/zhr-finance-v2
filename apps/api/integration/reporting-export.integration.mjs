// Explicit real-MongoDB acceptance. Default node --test does not discover .integration.mjs.
// Never loads .env, provisions indexes, adopts existing databases or performs cleanup.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {MongoClient, ObjectId, Double, Decimal128, BSON} from 'mongodb';
import {verifyDeployment} from '../integration-support/allocation-admin-isolation.mjs';
import {createApp} from '../src/app.js';
import {CashFlowReadRepository, cashFlowPipeline, parseCashFlowQuery} from '../src/modules/reports/cash-flow-read-repository.js';
import {AccountBalanceReadRepository} from '../src/modules/reports/account-balance-read-repository.js';
import {AccountMovementReadRepository, accountMovementPipeline, accountMovementIntegrityPipeline, parseAccountMovementQuery} from '../src/modules/reports/account-movement-read-repository.js';
import {AllocationReportReadRepository} from '../src/modules/reports/allocation-report-read-repository.js';
import {AllocationMovementReadRepository, allocationMovementPipeline, allocationMovementMissingPipeline, parseAllocationMovementQuery} from '../src/modules/reports/allocation-movement-read-repository.js';
import {ReportExportService} from '../src/modules/reports/report-export-service.js';
import {createExportContext, exportRows, EXPORT_MAX_ROWS, EXPORT_MAX_BYTES} from '../src/modules/reports/report-export-budget.js';
import {exportFixture, oid, accountId, allocationId, queries, parseCsv, summaryOf} from '../test-support/report-export-fixture.js';

const name = process.env.ZHR_REPORTING_TEST_DATABASE;
if (process.env.NODE_ENV !== 'test' || process.env.ZHR_REPORTING_WRITE_APPROVAL !== name ||
    !/^zhr_p6d1c_export_test_[a-f0-9]{32}$/.test(name ?? '') ||
    ['NODE_OPTIONS','MONGODB_URI','MONGODB_DATABASE','MONGODB_DB'].some(key => process.env[key])) {
    throw new Error('Explicit isolated CSV export database approval required; application connection overrides forbidden.');
}
const root = path.resolve(import.meta.dirname, '../../../infra/m033b/.local');
const collectionNames = ['physical_accounts','physical_account_balances','allocations','allocation_balances',
    'allocation_hierarchy_control','financial_transactions','physical_account_ledgers','allocation_ledgers',
    'allocation_policy_versions','allocation_policy_state','export_budget_probe'];
const headers = {
    'cash-flow':['date','cashIn.amount','cashIn.count','cashOut.amount','cashOut.count','netExternalMovement'],
    'account-balances':['accountId','code','name','type','status','balance'],
    'account-movements':['postedAt','postedAtWib','transactionId','transactionNo','type','direction','amount','sequence','balanceBefore','balanceAfter','counterpartyAccountId'],
    allocations:['allocationId','parentId','depth','nodeKind','name','status','leafBalanceRupiah','groupRollupRupiah'],
    'allocation-movements':['postedAt','postedAtWib','transactionId','transactionNo','type','direction','amount','sequence','balanceBefore','balanceAfter','counterpartyAllocationId']
};
const identity = command => BSON.EJSON.stringify({lsid:command.lsid, txnNumber:command.txnNumber});
const mapRecords = (rows, kind) => Object.fromEntries(rows.filter(row => row[0] === kind).map(row => [row[1],row[2]]));
const detailsOf = rows => rows.filter(row => row[0] === 'DETAIL').map(row => Object.fromEntries(rows[0].map((key,i) => [key,row[i]])));

test('Actual MongoDB CSV export acceptance', {timeout:300000}, async t => {
    let client, app;
    try {
        const configFile = 'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json';
        for (const file of ['test-password',configFile]) {
            const s = await fs.lstat(path.join(root,file));
            assert.ok(s.isFile() && !s.isSymbolicLink() && s.uid === process.getuid() && (s.mode & 0o777) === 0o600);
        }
        const config = JSON.parse(await fs.readFile(path.join(root,configFile),'utf8'));
        assert.deepEqual(config.deployment.hosts,['127.0.0.1:27019']);
        assert.equal(config.username,'zhr_m033b_test_runner');
        const password = (await fs.readFile(path.join(root,'test-password'),'utf8')).trim();
        client = new MongoClient(`mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`, {
            directConnection:true, serverSelectionTimeoutMS:3000, socketTimeoutMS:5000,
            maxAdaptiveRetries:0, retryReads:false, retryWrites:false, monitorCommands:true
        });
        await client.connect();
        await verifyDeployment(client,config);
        const {authInfo} = await client.db('admin').command({connectionStatus:1});
        assert.ok(authInfo.authenticatedUsers.some(user => user.user === config.username && user.db === 'admin'));
        const inventory = await client.db('admin').admin().listDatabases({nameOnly:true});
        const knownLegacy = new Set(['zhr_m034_test_policy_http_20261115_01','zhr_m035_test_hierarchy_http_20261115_01']);
        assert.ok(inventory.databases.every(d => ['admin','local','config'].includes(d.name) || knownLegacy.has(d.name) || /^zhr_(?:m033b_|p6|reporting_)/.test(d.name)));
        assert.ok(!inventory.databases.some(d => d.name === name));
        // The only writable namespace is new, random, reserved locally, and absent on the pinned deployment.
        // All fixtures/evidence are retained. This harness has no drop/reuse/cleanup path.
        await fs.mkdir(path.join(root,name),{mode:0o700});
        await fs.writeFile(path.join(root,name,'scope.json'),JSON.stringify({database:name,deploymentFingerprint:config.deployment.fingerprint,collections:collectionNames,cleanup:'retained; no automatic cleanup'}),{flag:'wx',mode:0o600});
        const db = client.db(name), collections = {};
        for (const collection of collectionNames) collections[collection] = await db.createCollection(collection);
        const base = exportFixture(150).db;
        // More than one public page, all types/statuses and missing-guard zeros.
        base.physical_accounts.push(...Array.from({length:150},(_,i) => ({_id:oid(30000+i),code:'CAT-'+String(i).padStart(3,'0'),name:'Akun uji '+i,type:['BANK','CASH','MARKETPLACE'][i%3],status:i%2?'ACTIVE':'INACTIVE'})));
        // Nested GROUP and extra root, with no additional funds.
        base.allocations.push({_id:oid(103),parentId:oid(100),nodeKind:'GROUP',name:'Sub Produksi',status:'INACTIVE'},
            {_id:oid(104),parentId:oid(103),nodeKind:'LEAF',name:'Persediaan',status:'INACTIVE'},
            {_id:oid(105),parentId:null,nodeKind:'GROUP',name:'Z Cadangan',status:'ARCHIVED'});
        const reset = async () => {
            for (const collection of collectionNames) {
                await collections[collection].deleteMany({});
                if (base[collection]?.length) await collections[collection].insertMany(base[collection]);
            }
        };
        await reset();
        const commands = [], sessions = [], cursors = [], closedCursors = new WeakSet();
        client.on('commandStarted', event => {
            if (event.databaseName === name || ['commitTransaction','abortTransaction','killCursors'].includes(event.commandName)) {
                commands.push({name:event.commandName,command:event.command,address:event.address});
            }
        });
        const tracked = new Map();
        const scopedClient = {
            startSession() { const session = client.startSession(); sessions.push(session); return session; },
            db(databaseName) {
                assert.equal(databaseName,name);
                return {collection(collection) {
                    assert.ok(collectionNames.includes(collection));
                    if (!tracked.has(collection)) tracked.set(collection,new Proxy(collections[collection],{get(target,key) {
                        const value = target[key];
                        if (typeof value !== 'function') return value;
                        if (['find','aggregate'].includes(key)) return (...args) => {
                            const cursor = value.apply(target,args);
                            cursor.once('close',() => closedCursors.add(cursor));
                            cursors.push(cursor); return cursor;
                        };
                        return value.bind(target);
                    }}));
                    return tracked.get(collection);
                }};
            }
        };
        let now = new Date('2026-12-01T00:00:00Z');
        const args = {client:scopedClient,databaseName:name,now:() => now};
        const repositories = {cashFlow:new CashFlowReadRepository(args),accountBalanceReport:new AccountBalanceReadRepository(args),
            accountMovements:new AccountMovementReadRepository(args),allocationReport:new AllocationReportReadRepository(args),allocationMovements:new AllocationMovementReadRepository(args)};
        // Test-only timing: abort trigger -> verified zero cursors/sessions/leases.
        const cleanupEvidence=[],abortEvents=[];let activeCheck='';
        for(const repository of Object.values(repositories)){const original=repository.readForExport.bind(repository);repository.readForExport=async(query,context)=>{const record=()=>abortEvents.push({at:performance.now(),code:context.signal.reason?.code});context.signal.addEventListener('abort',record,{once:true});try{return await original(query,context);}finally{context.signal.removeEventListener('abort',record);}};}
        const service = new ReportExportService({...repositories,now:() => now});
        const state = {role:'ADMIN',session:true,userStatus:'ACTIVE',abort:false,onRead:null};
        app = createApp({reportExports:service,auth:{
            users:{findById:async id => ({_id:id,role:state.role,status:state.userStatus})},
            sessions:{isActive:async () => state.session},
            authConfig:{jwtSecret:'synthetic-csv-export-integration-only',cookieName:'csv_export_fixture',allowedOrigin:'http://127.0.0.1:5173'}
        }});
        app.addHook('preHandler',async request => {
            if (state.abort) state.onRead?.then(() => request.raw.emit('aborted'));
        });
        await app.ready();
        const cookie = user => 'csv_export_fixture='+app.jwt.sign({sub:oid(user).toHexString(),jti:'a'.repeat(64)});
        const get = (report,query=queries[report],{authenticated=true,user=900,headers:extra={}}={}) => app.inject({method:'GET',
            url:`/api/v1/reports/${report}/export.csv?${new URLSearchParams(query)}`,headers:{...(authenticated?{cookie:cookie(user)}:{}),...extra}});
        const csv = response => {
            assert.equal(response.statusCode,200); assert.equal(response.headers['content-type'],'text/csv; charset=utf-8');
            assert.equal(response.headers['cache-control'],'no-store'); assert.equal(response.headers['x-content-type-options'],'nosniff');
            assert.match(response.headers['content-disposition'],/^attachment; filename="[A-Za-z0-9_.-]+\.csv"$/);
            assert.deepEqual([...response.rawPayload.subarray(0,3)],[239,187,191]);
            const text = response.rawPayload.toString('utf8'); assert.equal(text.split('\uFEFF').length,2);
            assert.ok(text.endsWith('\r\n')); assert.ok(!text.includes('PRIVATE'));
            const rows = parseCsv(response.rawPayload); assert.ok(rows.every(row => row.length === rows[0].length));
            assert.equal(mapRecords(rows,'METADATA').schemaVersion,'1');
            return rows;
        };
        const errorResponse = (response,status,code) => {
            assert.equal(response.statusCode,status); assert.equal(response.json().error.code,code);
            assert.equal(response.headers['content-disposition'],undefined); assert.match(response.headers['content-type'],/application\/json/);
            assert.ok(!response.body.includes('record_type') && !response.body.includes('PRIVATE'));
            assert.equal(response.headers['cache-control'],'no-store'); assert.equal(response.headers['x-content-type-options'],'nosniff');
        };
        const fingerprint = async () => {
            const catalog = (await db.listCollections().toArray()).sort((a,b) => a.name.localeCompare(b.name));
            assert.deepEqual(catalog.map(c => c.name),[...collectionNames].sort());
            const hash = createHash('sha256');
            for (const c of catalog) {
                hash.update(BSON.EJSON.stringify(c,null,0,{relaxed:false}));
                hash.update(BSON.EJSON.stringify(await collections[c.name].listIndexes().toArray(),null,0,{relaxed:false}));
                for await (const document of collections[c.name].find({}).sort({_id:1})) hash.update(BSON.EJSON.stringify(document,null,0,{relaxed:false}));
            }
            return hash.digest('hex');
        };
        const readOnly = async run => {
            const before = await fingerprint(),sessionStart=sessions.length,cursorStart=cursors.length,abortStart=abortEvents.length,started=performance.now();
            commands.length=0; const result=await run(); const emitted=[...commands];
            assert.ok(emitted.every(e => ['find','aggregate','getMore','killCursors','commitTransaction','abortTransaction'].includes(e.name)));
            assert.ok(sessions.slice(sessionStart).every(session => session.hasEnded));
            // Driver .closed additionally requires draining local buffered documents.
            // Early fail-closed paths instead prove actual close plus no open server cursor.
            assert.ok(cursors.slice(cursorStart).every(cursor => closedCursors.has(cursor) && (!cursor.id || cursor.id.isZero())));
            assert.equal(service.capacity.users.size,0);
            if(/cancell|timeout|disconnect|admission|budget|output cap|corrupt|invalid/i.test(activeCheck)){const clean=performance.now(),events=abortEvents.slice(abortStart);cleanupEvidence.push({label:activeCheck,operationThroughResourceProofMS:clean-started,abortToResourceProofMS:events.length?clean-events[0].at:null,abortCodes:events.map(e=>e.code),sessions:0,cursors:0,exportSlots:0});}
            assert.equal(await fingerprint(),before);
            return result;
        };
        let passed=0;
        const check = async (label,run) => {
            let failure;activeCheck=label;
            await t.test(label,async () => { try { await run(); passed++; } catch (error) {
                failure=error;
                // Do not print CSV, financial data, cookies, connection strings or driver messages.
                console.error('FAILURE_LOCATION',error.stack?.split('\n').filter(line => /^\s+at /.test(line)).slice(0,3).join(' | '));
                throw new Error(`Integration scenario failed: ${label} (${error.code??error.name})`);
            }});
            if (failure) throw new Error('Acceptance stopped at failed scenario; owned fixtures retained.');
        };

        for (const report of Object.keys(queries)) {
            for (const role of ['ADMIN','FINANCE','VIEWER','anonymous']) await check(`${report}: ${role} HTTP authorization and immutable reads`,async () => {
                state.role=role;
                await readOnly(async () => {
                    const response=await get(report,queries[report],{authenticated:role!=='anonymous'});
                    if (['ADMIN','FINANCE'].includes(role)) {
                        const rows=csv(response); assert.deepEqual(rows[0],['record_type','key','value',...headers[report]]);
                    } else errorResponse(response,role==='anonymous'?401:403,role==='anonymous'?'UNAUTHORIZED':'FORBIDDEN');
                });
                state.role='ADMIN';
            });
            await check(`${report}: pagination and unknown query parameters rejected before reads`,async () => readOnly(async () => {
                for (const key of ['limit','cursor','unexpected','token']) {
                    commands.length=0;
                    errorResponse(await get(report,{...queries[report],[key]:'PRIVATE'}),400,'VALIDATION_ERROR');
                    assert.equal(commands.length,0);
                }
            }));
            await check(`${report}: primary snapshot identity, strict columns and source timeouts`,async () => readOnly(async () => {
                const rows=csv(await get(report)),metadata=mapRecords(rows,'METADATA');
                assert.deepEqual(rows[0],['record_type','key','value',...headers[report]]);
                assert.equal(metadata.timezone,'Asia/Jakarta'); assert.equal(metadata.currency,'IDR');
                const reads=commands.filter(e => ['find','aggregate','getMore'].includes(e.name));
                assert.ok(reads.length>0); assert.equal(reads[0].command.startTransaction,true);
                assert.equal(reads[0].command.readConcern.level,'snapshot');
                assert.ok(reads.every(e => identity(e.command)===identity(reads[0].command) && e.command.autocommit===false));
                assert.ok(reads.every(e => e.address==='127.0.0.1:27019'));
                for (const e of reads.filter(e => e.name!=='getMore')) assert.equal(e.command.maxTimeMS,5000);
                for (const e of reads.filter(e => e.name==='aggregate')) assert.equal(e.command.allowDiskUse,false);
                assert.ok(commands.some(e => e.name==='commitTransaction' && identity(e.command)===identity(reads[0].command)));
                assert.equal(commands.find(e => e.name==='commitTransaction').command.maxTimeMS,5000);
            }));
        }
        for (const [label,change] of [['revoked session',()=>state.session=false],['inactive user',()=>state.userStatus='INACTIVE']]) {
            await check(`Session protection: ${label}`,async () => {
                change();await readOnly(async () => errorResponse(await get('cash-flow'),401,'UNAUTHORIZED'));
                state.session=true;state.userStatus='ACTIVE';
            });
        }
        for (const headers of [{origin:'https://foreign.example'},{origin:'null'},{'sec-fetch-site':'cross-site'}]) {
            await check(`Cross-site protection: ${Object.keys(headers)[0]} ${headers.origin==='null'?'opaque':'foreign'}`,async () => readOnly(async () => {
                for (const report of Object.keys(queries)) errorResponse(await get(report,queries[report],{headers}),403,'FORBIDDEN');
            }));
        }
        await check('Allowed origin works without permissive CORS',async () => readOnly(async () => {
            const response=await get('cash-flow',queries['cash-flow'],{headers:{origin:'http://127.0.0.1:5173','sec-fetch-site':'same-origin'}});
            csv(response);assert.equal(response.headers['access-control-allow-origin'],undefined);
        }));
        await check('Five authoritative summaries reconcile to persisted synthetic data',async () => readOnly(async () => {
            const values={};for (const report of Object.keys(queries)) values[report]=summaryOf(csv(await get(report)));
            assert.equal(values['cash-flow']['totals.cashIn.amount'],'15000');
            assert.equal(values['cash-flow']['totals.cashOut.amount'],'10');
            assert.equal(values['cash-flow']['totals.bookTransfer.amount'],'10');
            assert.equal(values['cash-flow']['totals.allocationReallocation.amount'],'5');
            assert.equal(values['cash-flow']['totals.netExternalMovement'],'14990');
            assert.equal(values['cash-flow']['totals.transactionCount'],'153');
            assert.equal(values['account-balances'].totalBalance,'14990');
            assert.equal(values['account-balances'].accountCount,'152');
            assert.equal(values['account-balances'].activeAccountCount,'76');
            assert.equal(values['account-balances'].inactiveAccountCount,'76');
            assert.equal(values['account-movements']['totals.externalCashIn.amount'],'15000');
            assert.equal(values['account-movements']['totals.externalCashOut.amount'],'10');
            assert.equal(values['account-movements']['totals.transferOut.amount'],'10');
            assert.equal(values['account-movements']['totals.transferIn.amount'],'0');
            assert.equal(values['account-movements']['totals.netExternalMovement'],'14990');
            assert.equal(values['account-movements']['totals.netAccountMovement'],'14980');
            assert.equal(values['account-movements']['totals.transactionCount'],'152');
            assert.equal(values.allocations.totalLeafBalance,'14990');
            assert.equal(values.allocations.groupCount,'3');assert.equal(values.allocations.leafCount,'3');
            assert.equal(values['allocation-movements']['totals.cashIn.amount'],'3000');
            assert.equal(values['allocation-movements']['totals.cashOut.amount'],'10');
            assert.equal(values['allocation-movements']['totals.reallocationOut.amount'],'5');
            assert.equal(values['allocation-movements']['totals.reallocationIn.amount'],'0');
            assert.equal(values['allocation-movements']['totals.netExternalAllocation'],'2990');
            assert.equal(values['allocation-movements']['totals.netAllocationMovement'],'2985');
            assert.equal(values['allocation-movements']['totals.movementCount'],'152');
            assert.equal(values['allocation-movements']['totals.transactionCount'],'152');
        }));
        for (const report of ['account-balances','account-movements','allocation-movements']) await check(`${report}: more than 100 complete identities and correct order`,async () => readOnly(async () => {
            const rows=detailsOf(csv(await get(report)));assert.equal(rows.length,152);
            const key=report==='account-balances'?'accountId':'transactionId';assert.equal(new Set(rows.map(r => r[key])).size,152);
            if (report==='account-balances') {
                const expected=[...base.physical_accounts].sort((a,b) => a.code<b.code?-1:a.code>b.code?1:a._id.toHexString().localeCompare(b._id.toHexString()));
                assert.deepEqual(rows.map(r => r.accountId),expected.map(r => r._id.toHexString()));
            } else {
                const allowed=report==='account-movements'?['CASH_IN','CASH_OUT','BOOK_TRANSFER']:['CASH_IN','CASH_OUT','ALLOCATION_REALLOCATION'];
                const expected=base.financial_transactions.filter(r => allowed.includes(r.type)).sort((a,b) => b.postedAt-a.postedAt || b._id.toHexString().localeCompare(a._id.toHexString()));
                assert.deepEqual(rows.map(r => r.transactionId),expected.map(r => r._id.toHexString()));
                const ledger=report==='account-movements'?base.physical_account_ledgers:base.allocation_ledgers;
                for (const row of rows) {
                    const source=ledger.find(r => r.transactionId.toHexString()===row.transactionId && (r.accountId?.toHexString()===accountId || r.allocationId?.toHexString()===allocationId));
                    for (const field of ['amount','sequence','balanceBefore','balanceAfter']) assert.equal(row[field],String(source[field]));
                }
            }
        }));
        for (const type of ['BANK','CASH','MARKETPLACE']) await check(`Account Balance ${type} filter and missing guard zeros`,async () => readOnly(async () => {
            const rows=csv(await get('account-balances',{type})),detail=detailsOf(rows),expected=base.physical_accounts.filter(a => a.type===type);
            assert.equal(detail.length,expected.length);assert.ok(detail.every(r => r.type===type));
            assert.equal(mapRecords(rows,'METADATA')['appliedFilters.type'],type);
            assert.equal(summaryOf(rows).accountCount,String(expected.length));
            assert.equal(detail.find(r => r.accountId===base.physical_accounts.find(a => a.type===type && !base.physical_account_balances.some(g => g.accountId.equals(a._id)))._id.toHexString()).balance,'0');
        }));
        await check('Account Balance combined ID/type/status filters and INACTIVE balance',async () => readOnly(async () => {
            const rows=csv(await get('account-balances',{accountId:oid(2).toHexString(),type:'CASH',status:'INACTIVE'}));
            assert.equal(detailsOf(rows).length,1);assert.equal(summaryOf(rows).totalBalance,'10');
            assert.equal(mapRecords(rows,'METADATA')['appliedFilters.accountId'],oid(2).toHexString());
        }));
        await check('Book Transfer IN and archived LEAF reallocation IN are separated',async () => readOnly(async () => {
            const physical=csv(await get('account-movements',{accountId:oid(2).toHexString(),month:'2026-11'}));
            assert.equal(summaryOf(physical)['totals.transferIn.amount'],'10');assert.equal(detailsOf(physical)[0].direction,'IN');
            const allocation=csv(await get('allocation-movements',{allocationId:oid(102).toHexString(),month:'2026-11'}));
            assert.equal(summaryOf(allocation)['totals.cashIn.amount'],'12000');assert.equal(summaryOf(allocation)['totals.reallocationIn.amount'],'5');
            assert.equal(summaryOf(allocation)['totals.netAllocationMovement'],'12005');
        }));
        for (const status of ['ACTIVE','INACTIVE','ARCHIVED']) await check(`Allocation Movement ${status} LEAF eligibility`,async () => {
            await collections.allocations.updateOne({_id:oid(101)},{$set:{status}});
            await readOnly(async () => assert.equal(mapRecords(csv(await get('allocation-movements')),'METADATA')['allocation.status'],status));
            await reset();
        });
        await check('GROUP target, nonexistent target and invalid IDs return sanitized errors',async () => readOnly(async () => {
            errorResponse(await get('allocation-movements',{allocationId:oid(100).toHexString(),month:'2026-11'}),400,'VALIDATION_ERROR');
            errorResponse(await get('account-movements',{accountId:oid(999).toHexString(),month:'2026-11'}),404,'NOT_FOUND');
            errorResponse(await get('allocation-movements',{allocationId:'not-an-id',month:'2026-11'}),400,'VALIDATION_ERROR');
        }));
        await check('Allocation entire tree, full descendants and non-ACTIVE GROUP/LEAF columns',async () => readOnly(async () => {
            const rows=csv(await get('allocations')),detail=detailsOf(rows);
            assert.deepEqual(detail.map(r => r.allocationId),[100,101,103,104,102,105].map(i => oid(i).toHexString()));
            assert.deepEqual(detail.map(r => r.depth),['0','1','1','2','1','0']);
            assert.equal(mapRecords(rows,'METADATA').hierarchyRevision,'8');
            assert.ok(detail.some(r => r.status==='INACTIVE') && detail.some(r => r.status==='ARCHIVED'));
            for (const row of detail) assert.equal(row.nodeKind==='LEAF'?row.groupRollupRupiah:row.leafBalanceRupiah,'');
            assert.equal(detail[0].groupRollupRupiah,'14990');assert.equal(summaryOf(rows).totalLeafBalance,'14990');
            assert.equal(detail.find(r => r.allocationId===oid(104).toHexString()).leafBalanceRupiah,'0');
        }));
        for (const [id,count,balance] of [[100,5,'14990'],[103,2,'0'],[101,1,'2985']]) await check(`Allocation subtree ${id}: complete descendants and relative depth`,async () => readOnly(async () => {
            const rows=csv(await get('allocations',{rootAllocationId:oid(id).toHexString()})),detail=detailsOf(rows);
            assert.equal(detail.length,count);assert.equal(detail[0].allocationId,oid(id).toHexString());assert.equal(detail[0].depth,'0');
            assert.equal(summaryOf(rows).totalLeafBalance,balance);
        }));
        await check('Cash Flow daily completeness, zero days and daily/month reconciliation',async () => readOnly(async () => {
            const rows=csv(await get('cash-flow')),detail=detailsOf(rows),summary=summaryOf(rows),metadata=mapRecords(rows,'METADATA');
            assert.equal(detail.length,30);assert.equal(detail[0].date,'2026-11-01');assert.equal(detail.at(-1).date,'2026-11-30');
            for (const key of ['cashIn','cashOut']) assert.equal(detail.reduce((sum,r) => sum+BigInt(r[key+'.amount']),0n).toString(),summary['totals.'+key+'.amount']);
            assert.equal(detail[0]['cashIn.amount'],'0');assert.equal(metadata.snapshotAt,undefined);
            assert.ok(!rows[0].some(key => /bookTransfer|reallocation/i.test(key)));
        }));
        for (const [month,epochs,days] of [
            ['2026-11',['2026-10-31T16:59:59.999Z','2026-10-31T17:00:00Z','2026-11-30T16:59:59.999Z','2026-11-30T17:00:00Z'],30],
            ['2026-12',['2026-11-30T16:59:59.999Z','2026-11-30T17:00:00Z','2026-12-31T16:59:59.999Z','2026-12-31T17:00:00Z'],31],
            ['2024-02',['2024-01-31T16:59:59.999Z','2024-01-31T17:00:00Z','2024-02-29T16:59:59.999Z','2024-02-29T17:00:00Z'],29]
        ]) await check(`POSTED-only and exact WIB calendar boundaries ${month}`,async () => {
            now=new Date('2027-03-01T00:00:00Z');
            await collections.financial_transactions.updateMany({},{$set:{status:'VOIDED'}});
            for (let i=0;i<epochs.length;i++) await collections.financial_transactions.updateOne({_id:base.financial_transactions[i]._id},{$set:{status:'POSTED',postedAt:new Date(epochs[i]),transactionAt:new Date('2001-01-01')}});
            await readOnly(async () => {
                for (const report of ['cash-flow','account-movements','allocation-movements']) {
                    const rows=csv(await get(report,{...queries[report],month}));
                    assert.equal(summaryOf(rows)['totals.transactionCount'],'2');
                    const key=report==='account-movements'?'externalCashIn':'cashIn';
                    assert.equal(summaryOf(rows)[`totals.${key}.amount`],report==='allocation-movements'?'40':'200');
                    if (report==='cash-flow') assert.equal(detailsOf(rows).length,days);
                }
                if (month==='2026-12') assert.equal(summaryOf(csv(await get('cash-flow',{month:'2027-01'})))['totals.cashIn.amount'],'100');
            });
            now=new Date('2026-12-01T00:00:00Z');await reset();
        });
        await check('Empty period retains zero summaries and complete daily rows',async () => readOnly(async () => {
            for (const report of ['cash-flow','account-movements','allocation-movements']) {
                const rows=csv(await get(report,{...queries[report],month:'2025-02'}));
                assert.equal(summaryOf(rows)['totals.transactionCount'],'0');assert.equal(detailsOf(rows).length,report==='cash-flow'?28:0);
            }
        }));
        await check('Cutoff equality excludes transactions; one millisecond later includes them',async () => {
            now=new Date('2026-11-02T00:00:00Z');
            for (const [delta,count] of [[0,'0'],[1,'150']]) {
                now=new Date('2026-11-02T00:00:00.000Z');now.setTime(now.getTime()+delta);
                await readOnly(async () => {
                    for (const report of ['cash-flow','account-movements','allocation-movements']) {
                        const rows=csv(await get(report));assert.equal(mapRecords(rows,'METADATA').cutoffExclusive,now.toISOString());
                        assert.equal(summaryOf(rows)['totals.transactionCount'],count);
                    }
                });
            }
            now=new Date('2026-12-01T00:00:00Z');
        });
        await check('Negative external/account/allocation nets remain plain integers',async () => {
            await collections.financial_transactions.updateMany({type:'CASH_IN'},{$set:{postedAt:new Date('2026-10-01')}});
            await readOnly(async () => {
                for (const [report,key,value] of [['cash-flow','netExternalMovement','-10'],['account-movements','netAccountMovement','-20'],['allocation-movements','netAllocationMovement','-15']]) {
                    const response=await get(report),rows=csv(response);assert.equal(summaryOf(rows)['totals.'+key],value);
                    assert.ok(!response.rawPayload.toString().includes('\t'+value));
                }
            });await reset();
        });
        await check('Maximum safe integer is exact in all five downloaded CSVs',async () => {
            const amount=new Double(Number.MAX_SAFE_INTEGER),tx={...base.financial_transactions[0],amount};
            for (const c of ['financial_transactions','physical_account_ledgers','allocation_ledgers']) await collections[c].deleteMany({});
            await collections.financial_transactions.insertOne(tx);
            await collections.physical_account_ledgers.insertOne({...base.physical_account_ledgers[0],amount,balanceBefore:0,balanceAfter:amount});
            await collections.allocation_ledgers.insertOne({...base.allocation_ledgers[0],amount,balanceBefore:0,balanceAfter:amount});
            await collections.physical_account_balances.updateMany({},{$set:{balance:0}});
            await collections.physical_account_balances.updateOne({accountId:oid(1)},{$set:{balance:amount}});
            await collections.allocation_balances.updateMany({},{$set:{balance:0}});
            await collections.allocation_balances.updateOne({allocationId:oid(101)},{$set:{balance:amount}});
            await readOnly(async () => {
                for (const [report,key] of [['cash-flow','totals.cashIn.amount'],['account-balances','totalBalance'],['account-movements','totals.externalCashIn.amount'],['allocations','totalLeafBalance'],['allocation-movements','totals.cashIn.amount']]) {
                    const rows=csv(await get(report));assert.equal(summaryOf(rows)[key],'9007199254740991');
                    assert.ok(detailsOf(rows).some(r => Object.values(r).includes('9007199254740991')));
                }
            });await reset();
        });
        await check('Cash Flow Decimal128 aggregation remains exact without lossy conversion',async () => {
            await collections.financial_transactions.updateMany({},{$set:{status:'VOIDED'}});
            await collections.financial_transactions.updateOne({_id:base.financial_transactions[0]._id},{$set:{status:'POSTED',amount:Decimal128.fromString('9007199254740991')}});
            await readOnly(async () => assert.equal(summaryOf(csv(await get('cash-flow')))['totals.cashIn.amount'],'9007199254740991'));
            await reset();
        });
        await check('Unicode, embedded quotes/commas/newlines and null references preserve exact cells',async () => {
            const text='Kas Indonesia, "Operasional"\r\nJakarta – café';
            await collections.physical_accounts.updateOne({_id:oid(1)},{$set:{name:text}});
            await readOnly(async () => {
                const response=await get('account-balances',{accountId}),rows=csv(response);
                assert.equal(detailsOf(rows)[0].name,text);assert.ok(response.rawPayload.toString().includes('""Operasional""'));
                const movement=detailsOf(csv(await get('account-movements')));
                assert.equal(movement.find(r => r.type==='CASH_IN').counterpartyAccountId,'');
                assert.equal(detailsOf(csv(await get('allocations')))[0].parentId,'');
            });await reset();
        });
        for (const [index,payload] of ['=1','+1','-1','@SUM(A1)','  =1','\t\r\n +1','\u00a0=1','＝1','＋1','－1','＠A1'].entries()) {
            await check(`Formula text mitigation case ${index+1} across names, codes and transaction numbers`,async () => {
                await collections.physical_accounts.updateOne({_id:oid(1)},{$set:{name:payload,code:payload}});
                // Allocation names are normalized by the domain; leading whitespace is tested on account/transaction text only.
                if (payload.trim()===payload) await collections.allocations.updateOne({_id:oid(101)},{$set:{name:payload}});
                await collections.financial_transactions.updateOne({_id:base.financial_transactions[0]._id},{$set:{transactionNo:payload}});
                await readOnly(async () => {
                    const account=detailsOf(csv(await get('account-balances',{accountId})))[0];
                    assert.equal(account.name,'\t'+payload);assert.equal(account.code,'\t'+payload);
                    for (const report of ['account-movements','allocation-movements']) {
                        const response=await get(report),row=detailsOf(csv(response)).find(r => r.transactionId===base.financial_transactions[0]._id.toHexString());
                        assert.equal(row.transactionNo,'\t'+payload);
                    }
                    if (payload.trim()===payload) assert.equal(detailsOf(csv(await get('allocations',{rootAllocationId:allocationId})))[0].name,'\t'+payload);
                });await reset();
            });
        }
        for (const [label,value] of [['C0 control','\u0001=1'],['DEL control','\u007f=1'],['embedded BOM','\uFEFF=1']]) await check(`Unsupported text fails closed: ${label}`,async () => {
            await collections.physical_accounts.updateOne({_id:oid(1)},{$set:{name:value}});
            await readOnly(async () => errorResponse(await get('account-balances'),500,'EXPORT_DATA_INVALID'));await reset();
        });
        await check('Malformed Unicode is BSON-normalized before export; unsupported encoder input covered separately',async () => {
            await collections.physical_accounts.updateOne({_id:oid(1)},{$set:{name:'bad\ud800name'}});
            const stored=await collections.physical_accounts.findOne({_id:oid(1)});assert.equal(stored.name,'bad\ufffdname');
            await readOnly(async () => assert.equal(detailsOf(csv(await get('account-balances',{accountId})))[0].name,stored.name));await reset();
        });
        for (const [label,change,report,q] of [
            ['orphan account guard outside filter',()=>collections.physical_account_balances.insertOne({accountId:oid(999),balance:1,version:0}),'account-balances',{type:'MARKETPLACE'}],
            ['duplicate account guard',()=>collections.physical_account_balances.insertOne({accountId:oid(1),balance:1,version:0}),'account-balances',{}],
            ['negative account balance',()=>collections.physical_account_balances.updateOne({accountId:oid(1)},{$set:{balance:-1}}),'account-balances',{}],
            ['unsafe account balance',()=>collections.physical_account_balances.updateOne({accountId:oid(1)},{$set:{balance:new Double(Number.MAX_SAFE_INTEGER+1)}}),'account-balances',{}],
            ['balance sum overflow',()=>collections.physical_account_balances.updateOne({accountId:oid(1)},{$set:{balance:new Double(Number.MAX_SAFE_INTEGER)}}),'account-balances',{}],
            ['corrupt global hierarchy outside subtree',()=>collections.allocations.updateOne({_id:oid(104)},{$set:{parentId:oid(999)}}),'allocations',{rootAllocationId:allocationId}],
            ['stored GROUP guard',()=>collections.allocation_balances.insertOne({allocationId:oid(105),balance:1,sequence:1}),'allocations',{rootAllocationId:allocationId}],
            ['late account ledger transition corruption',()=>collections.physical_account_ledgers.updateOne({_id:base.physical_account_ledgers[0]._id},{$inc:{balanceAfter:1}}),'account-movements',queries['account-movements']],
            ['late allocation ledger transition corruption',()=>collections.allocation_ledgers.updateOne({_id:base.allocation_ledgers[0]._id},{$inc:{balanceAfter:1}}),'allocation-movements',queries['allocation-movements']],
            ['opposite Reallocation amount mismatch',()=>collections.allocation_ledgers.updateOne({transactionType:'ALLOCATION_REALLOCATION',direction:'IN'},{$inc:{amount:1,balanceAfter:1}}),'allocation-movements',queries['allocation-movements']],
            ['opposite Reallocation missing',()=>collections.allocation_ledgers.deleteOne({transactionType:'ALLOCATION_REALLOCATION',direction:'IN'}),'allocation-movements',queries['allocation-movements']]
        ]) await check(`Fail closed without partial file: ${label}`,async () => {
            await change();await readOnly(async () => errorResponse(await get(report,q),500,'EXPORT_DATA_INVALID'));
            await reset();await readOnly(async () => csv(await get(report,q)));
        });
        for (const report of ['account-movements','allocation-movements']) await check(`${report}: corrupt selected history outside the reporting month still fails closed`,async () => {
            await collections.financial_transactions.updateOne({_id:base.financial_transactions[0]._id},{$set:{postedAt:new Date('2025-01-01')}});
            if (report==='account-movements') await collections.physical_account_ledgers.updateOne({_id:base.physical_account_ledgers[0]._id},{$set:{transactionId:oid(999999)}});
            else await collections.allocation_ledgers.updateOne({_id:base.allocation_ledgers[0]._id},{$inc:{balanceAfter:1}});
            await readOnly(async () => errorResponse(await get(report),500,'EXPORT_DATA_INVALID'));await reset();
        });
        for (const [label,patch] of [['invalid type',{type:'UNKNOWN'}],['aggregate overflow',{amount:new Double(Number.MAX_SAFE_INTEGER)}]]) await check(`Cash Flow ${label} never produces an attachment`,async () => {
            await collections.financial_transactions.updateOne({_id:base.financial_transactions[0]._id},{$set:patch});
            await readOnly(async () => errorResponse(await get('cash-flow'),500,'EXPORT_DATA_INVALID'));await reset();
        });
        await check('Account global cap: exactly 10000 rows, excess rejected even outside filter',async () => {
            assert.equal(EXPORT_MAX_ROWS,10000);
            await collections.physical_accounts.deleteMany({});await collections.physical_account_balances.deleteMany({});
            const accounts=Array.from({length:10000},(_,i) => ({_id:oid(40000+i),code:'B-'+String(i).padStart(5,'0'),name:'Akun batas',type:'BANK',status:i%2?'ACTIVE':'INACTIVE'}));
            await collections.physical_accounts.insertMany(accounts);
            await readOnly(async () => {
                const rows=csv(await get('account-balances'));assert.equal(detailsOf(rows).length,10000);
                assert.equal(summaryOf(rows).accountCount,'10000');assert.equal(summaryOf(rows).totalBalance,'0');
            });
            await collections.physical_accounts.insertOne({_id:oid(60000),code:'EXCESS',name:'Akun batas',type:'BANK',status:'ACTIVE'});
            await readOnly(async () => errorResponse(await get('account-balances',{type:'MARKETPLACE'}),503,'EXPORT_TOO_LARGE'));await reset();
        });
        await check('Allocation global cap: exactly 10000 nodes, subtree cannot bypass excess',async () => {
            await collections.allocations.deleteMany({});await collections.allocation_balances.deleteMany({});
            await collections.allocations.insertMany([base.allocations[0],...Array.from({length:9999},(_,i) => ({_id:oid(50000+i),name:'N '+String(i).padStart(5,'0'),nodeKind:'LEAF',parentId:oid(100),status:'ACTIVE'}))]);
            await readOnly(async () => {const rows=csv(await get('allocations'));assert.equal(detailsOf(rows).length,10000);assert.equal(summaryOf(rows).leafCount,'9999');});
            await collections.allocations.insertOne({_id:oid(65000),name:'Excess',nodeKind:'LEAF',parentId:oid(100),status:'ACTIVE'});
            await readOnly(async () => errorResponse(await get('allocations',{rootAllocationId:oid(50000).toHexString()}),503,'EXPORT_TOO_LARGE'));await reset();
        });
        for (const [report,collection,key,id] of [['account-balances','physical_account_balances','accountId',oid(1)],['allocations','allocation_balances','allocationId',oid(101)]]) {
            await check(`${report}: global guard cap detects excess before corrupt duplicates can be hidden`,async () => {
                await collections[collection].deleteMany({});
                await collections[collection].insertMany(Array.from({length:10001},(_,i) => ({_id:oid(70000+i),[key]:id,balance:0,...(key==='accountId'?{version:0}:{sequence:0})})));
                await readOnly(async () => errorResponse(await get(report),503,'EXPORT_TOO_LARGE'));await reset();
            });
        }
        for (const [report,collection,key,id] of [['account-movements','physical_account_ledgers','accountId',oid(1)],['allocation-movements','allocation_ledgers','allocationId',oid(101)]]) {
            await check(`${report}: history cap rejects independently of an empty requested month`,async () => {
                await collections[collection].deleteMany({});
                await collections[collection].insertMany(Array.from({length:10001},(_,i) => ({_id:oid(90000+i),[key]:id,transactionId:oid(1000)})));
                await readOnly(async () => {
                    errorResponse(await get(report,{...queries[report],month:'2025-01'}),503,'EXPORT_TOO_LARGE');
                    assert.ok(!commands.some(e => e.name==='aggregate'));
                });await reset();
            });
        }
        await check('Actual Mongo cursor monthly collector permits 10000 records and rejects the next',async () => {
            await collections.export_budget_probe.insertMany(Array.from({length:10001},(_,i) => ({_id:oid(120000+i),n:i})));
            await readOnly(async () => {
                for (const [limit,expected] of [[10000,false],[10001,true]]) {
                    const context=createExportContext(),cursor=scopedClient.db(name).collection('export_budget_probe').find({},{signal:context.signal,maxTimeMS:5000}).limit(limit);
                    let count=0,failed=false;
                    try {for await (const _row of exportRows(cursor,context)) count++;}
                    catch (error) {assert.equal(error.code,'EXPORT_TOO_LARGE');failed=true;}
                    finally {await cursor.close();context.dispose();}
                    assert.equal(count,10000);assert.equal(failed,expected);assert.ok(closedCursors.has(cursor) && (!cursor.id || cursor.id.isZero()));
                }
            });await reset();
        });
        await check('Projected BSON input budget fails closed before attachment; retry succeeds',async () => {
            assert.equal(EXPORT_MAX_BYTES,10*1024*1024);
            await collections.physical_accounts.updateOne({_id:oid(1)},{$set:{name:'a'.repeat(EXPORT_MAX_BYTES)}});
            await readOnly(async () => errorResponse(await get('account-balances'),503,'EXPORT_TOO_LARGE'));
            await reset();await readOnly(async () => csv(await get('account-balances')));
        });
        await check('Encoded 10 MiB output cap counts quote escaping after bounded valid Mongo input',async () => {
            await collections.physical_accounts.updateOne({_id:oid(1)},{$set:{name:'"'.repeat(5*1024*1024)}});
            await readOnly(async () => {
                errorResponse(await get('account-balances'),503,'EXPORT_TOO_LARGE');
                assert.ok(commands.some(e => e.name==='commitTransaction')); // Full financial read passed; encoding rejected.
            });await reset();await readOnly(async () => csv(await get('account-balances')));
        });
        await check('One-user and two-process admission controls recover after in-flight HTTP exports',async () => readOnly(async () => {
            const original=service.prepare.bind(service);let release,opened=0,ready;
            const gate=new Promise(resolve => release=resolve),started=new Promise(resolve => ready=resolve);
            service.prepare=async (...args) => {const value=await original(...args);if (++opened===2) ready();await gate;return value;};
            let first,second;
            try {
                first=get('cash-flow',queries['cash-flow'],{user:900});
                // inject() is a lazy thenable; explicitly begin it before issuing the duplicate.
                first=Promise.resolve(first);while (service.capacity.users.size<1) await new Promise(setImmediate);
                errorResponse(await get('cash-flow',queries['cash-flow'],{user:900}),429,'EXPORT_USER_BUSY');
                second=Promise.resolve(get('cash-flow',queries['cash-flow'],{user:901}));await started;
                errorResponse(await get('cash-flow',queries['cash-flow'],{user:902}),503,'EXPORT_CAPACITY_BUSY');
                release();csv(await first);csv(await second);
            } finally {release();service.prepare=original;await Promise.allSettled([first,second].filter(Boolean));}
            csv(await get('cash-flow'));
        }));
        // Delay only after a genuine Mongo cursor read has established the snapshot.
        // No failpoints, sleeps inside MongoDB, artificial financial results or posting calls.
        const pauseCursor = (repository,key,operation='find') => {
            const collection=repository[key];let entered,release,didEnter=false;
            const started=new Promise(resolve => entered=resolve),gate=new Promise(resolve => release=resolve);
            repository[key]=new Proxy(collection,{get(target,method) {
                if (method!==operation) return Reflect.get(target,method);
                return (...args) => {
                    const cursor=collection[operation](...args),iterator=cursor[Symbol.asyncIterator].bind(cursor);
                    cursor[Symbol.asyncIterator]=async function* () {
                        let first=true;
                        for await (const row of iterator()) {if (first) {first=false;didEnter=true;entered();await gate;}yield row;}
                    };
                    return cursor;
                };
            }});
            return {started,didEnter:()=>didEnter,release:() => release(),restore:() => {repository[key]=collection;}};
        };
        const cancellationTargets=[['account-balances',repositories.accountBalanceReport,'accounts','find'],['allocation-movements',repositories.allocationMovements,'ledgers','aggregate']];
        for(const [report,repository,key,operation]of cancellationTargets)for (const cancel of [false,true]) await check(`${report}: ${cancel?'Request cancellation':'Preparation timeout'} closes actual cursor/session and releases admission`,async () => {
            const pause=pauseCursor(repository,key,operation);state.onRead=pause.started;state.abort=cancel;service.timeoutMS=cancel?1000:report==='allocation-movements'?300:50;
            try {
                await readOnly(async () => errorResponse(await get(report),cancel?499:503,cancel?'EXPORT_CANCELLED':'EXPORT_TIMEOUT'));assert.equal(pause.didEnter(),true);
            } finally {pause.release();pause.restore();state.abort=false;state.onRead=null;service.timeoutMS=undefined;}
            await readOnly(async () => csv(await get(report)));
        });
        for(const [report,repository,key,operation]of cancellationTargets)await check(`${report}: Actual TCP client disconnect cancels a pending export with no response bytes`,async () => {
            const address=app.server.listening?`http://127.0.0.1:${app.server.address().port}`:await app.listen({port:0,host:'127.0.0.1'});
            const pause=pauseCursor(repository,key,operation);
            let request;
            try {
                await readOnly(async () => {
                    let responded=false;
                    const closed=new Promise(resolve => {
                        request=httpRequest(address+`/api/v1/reports/${report}/export.csv?${new URLSearchParams(queries[report])}`,{headers:{cookie:cookie(900)}},response => {responded=true;response.resume();});
                        request.on('error',() => {});request.once('close',resolve);request.end();
                    });
                    await pause.started;assert.equal(service.capacity.users.size,1);request.destroy();await closed;
                    const deadline=performance.now()+3000;
                    while (service.capacity.users.size && performance.now()<deadline) await new Promise(resolve => setTimeout(resolve,5));
                    assert.equal(service.capacity.users.size,0);assert.equal(responded,false);
                });
            } finally {request?.destroy();pause.release();pause.restore();}
            await readOnly(async () => csv(await get(report)));
        });
        const insertLate = async session => {
            const tx={_id:oid(200000),transactionNo:'CI-LATE-SYNTHETIC',type:'CASH_IN',status:'POSTED',postedAt:new Date('2026-11-20T00:00:00Z'),accountId:oid(1),amount:77};
            await collections.financial_transactions.insertOne(tx,{session});
            await collections.physical_account_ledgers.insertOne({_id:oid(200001),transactionId:tx._id,accountId:oid(1),entryNo:1,direction:'IN',amount:77,sequence:153,balanceBefore:14980,balanceAfter:15057},{session});
            await collections.allocation_ledgers.insertMany([
                {_id:oid(200002),transactionId:tx._id,transactionType:'CASH_IN',allocationId:oid(101),entryNo:1,direction:'IN',amount:7,sequence:153,balanceBefore:2985,balanceAfter:2992},
                {_id:oid(200003),transactionId:tx._id,transactionType:'CASH_IN',allocationId:oid(102),entryNo:2,direction:'IN',amount:70,sequence:152,balanceBefore:12005,balanceAfter:12075}
            ],{session});
            await collections.physical_account_balances.updateOne({accountId:oid(1)},{$inc:{balance:77,version:1}},{session});
            await collections.allocation_balances.updateOne({allocationId:oid(101)},{$inc:{balance:7,sequence:1}},{session});
            await collections.allocation_balances.updateOne({allocationId:oid(102)},{$inc:{balance:70,sequence:1}},{session});
            await collections.physical_accounts.updateOne({_id:oid(1)},{$set:{name:'Later account metadata'}},{session});
            await collections.allocations.updateOne({_id:oid(101)},{$set:{name:'Later Material'}},{session});
            await collections.allocation_hierarchy_control.updateOne({_id:'GLOBAL'},{$inc:{revision:1,fenceVersion:1}},{session});
        };
        const afterFirstRead = (repository,key,method,onRead) => {
            const collection=repository[key];let called=false;
            repository[key]=new Proxy(collection,{get(target,property) {
                if (property!==method) return Reflect.get(target,property);
                if (method==='findOne') return async (...args) => {
                    const value=await collection.findOne(...args);if (!called) {called=true;await onRead();}return value;
                };
                return (...args) => {
                    const cursor=collection[method](...args),iterator=cursor[Symbol.asyncIterator].bind(cursor);
                    cursor[Symbol.asyncIterator]=async function* () {
                        for await (const row of iterator()) {if (!called) {called=true;await onRead();}yield row;}
                    };
                    return cursor;
                };
            }});
            return () => {repository[key]=collection;};
        };
        for (const [report,repo,key,method,summaryKey,before,after] of [
            ['cash-flow',repositories.cashFlow,'transactions','aggregate','totals.cashIn.amount','15000','15077'],
            ['account-balances',repositories.accountBalanceReport,'accounts','find','totalBalance','14990','15067'],
            ['account-movements',repositories.accountMovements,'accounts','findOne','totals.netAccountMovement','14980','15057'],
            ['allocations',repositories.allocationReport,'control','findOne','totalLeafBalance','14990','15067'],
            ['allocation-movements',repositories.allocationMovements,'allocations','findOne','totals.netAllocationMovement','2985','2992']
        ]) await check(`${report}: intervening synthetic commit preserves this snapshot, visible on next export`,async () => {
            let afterWriter;
            const restore=afterFirstRead(repo,key,method,async () => {
                const writer=client.startSession();
                try {await writer.withTransaction(() => insertLate(writer),{readPreference:'primary',readConcern:{level:'snapshot'}});}
                finally {await writer.endSession();}
                afterWriter=await fingerprint();
            });
            let first;
            try {first=csv(await get(report));assert.equal(summaryOf(first)[summaryKey],before);}
            finally {restore();}
            assert.equal(await fingerprint(),afterWriter); // Export introduced no mutation beyond the intentional writer.
            await readOnly(async () => {
                const later=csv(await get(report));assert.equal(summaryOf(later)[summaryKey],after);
                if (report==='account-balances') {
                    assert.equal(detailsOf(first).find(r => r.accountId===accountId).name,'Bank Jakarta');
                    assert.equal(detailsOf(later).find(r => r.accountId===accountId).name,'Later account metadata');
                }
                if (report==='allocations') {assert.equal(mapRecords(first,'METADATA').hierarchyRevision,'8');assert.equal(mapRecords(later,'METADATA').hierarchyRevision,'9');}
                if (['cash-flow','account-movements','allocation-movements'].includes(report)) assert.equal(mapRecords(first,'METADATA').cutoffExclusive,mapRecords(later,'METADATA').cutoffExclusive);
            });await reset();
        });
        await check('Uncommitted synthetic transaction is invisible; late commit visible with unchanged cutoff',async () => {
            const writer=client.startSession();
            try {
                writer.startTransaction();await insertLate(writer);
                const first=csv(await get('allocation-movements'));assert.equal(summaryOf(first)['totals.cashIn.amount'],'3000');
                await writer.commitTransaction();
                await readOnly(async () => {
                    const later=csv(await get('allocation-movements'));assert.equal(summaryOf(later)['totals.cashIn.amount'],'3007');
                    assert.equal(mapRecords(first,'METADATA').cutoffExclusive,mapRecords(later,'METADATA').cutoffExclusive);
                });
            } finally {if (writer.inTransaction()) await writer.abortTransaction();await writer.endSession();}
            await reset();
        });
        await check('Five export explain diagnostics, unmodified indexes and no spill claims',async () => {
            const plans={};
            const find = async (label,collection,filter,projection,limit) => {
                let cursor=collections[collection].find(filter,{projection,maxTimeMS:5000});if (limit) cursor=cursor.limit(limit);
                plans[label]=await cursor.explain('executionStats');await cursor.close();
            };
            const aggregate = async (label,collection,pipeline) => {
                const cursor=collections[collection].aggregate(pipeline,{maxTimeMS:5000,allowDiskUse:false});
                plans[label]=await cursor.explain('executionStats');await cursor.close();
            };
            const before=await fingerprint();
            await aggregate('cash-flow','financial_transactions',cashFlowPipeline(parseCashFlowQuery(queries['cash-flow']),now));
            await find('account-balances.accounts','physical_accounts',{}, {_id:1,code:1,name:1,type:1,status:1},10001);
            await find('account-balances.guards','physical_account_balances',{}, {accountId:1,balance:1,version:1},10001);
            await find('account-movements.history-cap','physical_account_ledgers',{accountId:oid(1)},{_id:1},10001);
            await aggregate('account-movements.integrity','physical_account_ledgers',accountMovementIntegrityPipeline(accountId));
            await aggregate('account-movements.month','financial_transactions',accountMovementPipeline(parseAccountMovementQuery(queries['account-movements']),now));
            await find('allocations.nodes','allocations',{}, {_id:1,parentId:1,nodeKind:1,name:1,status:1},10001);
            await find('allocations.guards','allocation_balances',{}, {allocationId:1,balance:1,sequence:1},10001);
            await find('allocation-movements.history-cap','allocation_ledgers',{allocationId:oid(101)},{_id:1},10001);
            await aggregate('allocation-movements.history','allocation_ledgers',allocationMovementPipeline(allocationId));
            await aggregate('allocation-movements.missing','financial_transactions',allocationMovementMissingPipeline(parseAllocationMovementQuery(queries['allocation-movements']),now));
            const summary={};
            for (const [label,plan] of Object.entries(plans)) {
                const main=plan.executionStats??plan.stages?.find(stage => stage.$cursor)?.$cursor.executionStats;
                const serialized=JSON.stringify(plan);
                const spills=[];
                const inspect = value => {
                    if (!value || typeof value!=='object') return;
                    if (Object.hasOwn(value,'usedDisk')) spills.push({usedDisk:value.usedDisk,spills:value.spills??null});
                    for (const child of Object.values(value)) inspect(child);
                };inspect(plan);
                summary[label]={documentsExamined:main?.totalDocsExamined,keysExamined:main?.totalKeysExamined,
                    collectionScan:serialized.includes('COLLSCAN'),blockingSort:/"(?:stage":"SORT|\$sort")/.test(serialized),
                    lookups:plan.stages?.filter(stage => stage.$lookup).map(stage => ({collection:stage.$lookup.from,documentsExamined:stage.totalDocsExamined,keysExamined:stage.totalKeysExamined,collectionScans:stage.collectionScans,indexesUsed:stage.indexesUsed})),spills};
                assert.ok(summary[label].collectionScan);assert.equal(main?.totalKeysExamined,0);
                assert.ok(spills.every(spill => spill.usedDisk===false && (!spill.spills || spill.spills===0)));
            }
            assert.equal(summary['account-movements.month'].blockingSort,true);
            assert.equal(summary['allocation-movements.history'].blockingSort,true);
            for (const collection of Object.values(collections)) assert.deepEqual((await collection.listIndexes().toArray()).map(index => index.name),['_id_']);
            assert.equal(await fingerprint(),before);
            await fs.writeFile(path.join(root,name,'explain.json'),BSON.EJSON.stringify(plans,null,2,{relaxed:false}),{flag:'wx',mode:0o600});
            await fs.writeFile(path.join(root,name,'explain-summary.json'),JSON.stringify(summary,null,2),{flag:'wx',mode:0o600});
            console.log('EXPLAIN_DIAGNOSTICS',JSON.stringify(summary));
        });
        await check('Final export read-only fingerprint, no guards/indexes/policies created',async () => {
            const baseline=await fingerprint();await readOnly(async () => {for (const report of Object.keys(queries)) csv(await get(report));});
            assert.equal(await collections.allocation_policy_versions.countDocuments(),0);
            assert.equal(await collections.allocation_policy_state.countDocuments(),0);
            assert.equal(await collections.physical_account_balances.countDocuments(),2);
            assert.equal(await collections.allocation_balances.countDocuments(),2);
            await fs.writeFile(path.join(root,name,'acceptance.json'),JSON.stringify({database:name,scenarioPasses:passed+1,failures:0,readOnlySha256:baseline,retained:true}),{flag:'wx',mode:0o600});
            console.log('READ_ONLY_SHA256',baseline);
        });

        await fs.writeFile(path.join(root,name,'cleanup-timings.json'),JSON.stringify(cleanupEvidence,null,2),{flag:'wx',mode:0o600});
        console.log('CLEANUP_TIMINGS',JSON.stringify(cleanupEvidence));
        console.log('EXPORT_INTEGRATION_SCENARIOS_PASSED',passed);
        console.log('ISOLATED_DATABASE_RETAINED',name);
    } catch (error) {
        // Top-level infrastructure errors can otherwise include connection credentials.
        throw new Error(`CSV integration stopped (${error.code??error.name}); no automatic cleanup.`);
    } finally { await app?.close(); await client?.close(); }
});
