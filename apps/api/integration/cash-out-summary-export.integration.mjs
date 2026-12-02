// Explicit opt-in synthetic integration. Never part of default unit discovery.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { MongoClient, BSON } from 'mongodb';
import { validateConfiguration, verifyDeployment } from '../integration-support/allocation-admin-isolation.mjs';
import { CashOutSummaryReadRepository, cashOutSummaryMonthlyPipeline } from '../src/modules/reports/cash-out-summary-read-repository.js';
import { CashOutSummaryDataError, CashOutSummaryLimitError, CashOutSummaryNotFoundError, CashOutSummaryQueryError, parseCashOutSummaryQuery } from '../src/modules/reports/cash-out-summary-domain.js';
import { ReportExportService } from '../src/modules/reports/report-export-service.js';
import { parseCsv, summaryOf } from '../test-support/report-export-fixture.js';
import { createApp } from '../src/app.js';
import { cashOutSummaryFixture, summaryExpenseFixture, summaryOid as oid, summaryQuery, summaryCutoff } from '../test-support/cash-out-summary-fixture.js';

const root = path.resolve(import.meta.dirname, '../../../infra/m033b/.local');
const name = process.env.ZHR_REPORTING_TEST_DATABASE, configPath = process.env.ZHR_REPORTING_TEST_CONFIG;
assert.equal(process.env.NODE_ENV, 'test');
assert.match(name ?? '', /^zhr_p6e5_cash_out_csv_test_[a-f0-9]{32}$/);
assert.equal(process.env.ZHR_REPORTING_WRITE_APPROVAL, name);
assert.ok(path.isAbsolute(configPath ?? ''));
for (const key of ['MONGODB_URI', 'MONGODB_DATABASE', 'MONGODB_DB', 'NODE_OPTIONS']) assert.ok(!process.env[key]);

test('Isolated real MongoDB Cash Out Summary CSV', { timeout: 120000 }, async t => {
    let client, reading = false, passed = 0, failed = false, stopped = false, peakRSS = process.memoryUsage().rss, onControlRead;
    const commands = [], sessions = new Set(), cursors = new Set(), proofs = [];
    const monitor = setInterval(() => { peakRSS = Math.max(peakRSS, process.memoryUsage().rss); if (peakRSS >= 384 * 1048576) stopped = true; }, 25);
    const safe = () => { assert.ok(!stopped && process.memoryUsage().rss < 384 * 1048576, 'Functional integration safety stop; no workload escalation'); };
    try {
        const stat = await fs.lstat(configPath); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o600);
        const pinned = JSON.parse(await fs.readFile(configPath, 'utf8'));
        const config = { kind: 'zhr-m033b-isolated-v1', environment: pinned.environment, username: pinned.username, deployment: pinned.deployment };
        assert.deepEqual(config.deployment.hosts, ['127.0.0.1:27019']); assert.equal(config.deployment.replicaSet, 'zhr_m033b_test_rs');
        assert.equal(config.username, 'zhr_m033b_test_runner');
        validateConfiguration(config, { NODE_ENV: 'test', ZHR_M033B_EXECUTION_APPROVAL: 'RUN_OWNED_M033B_INTEGRATION',
            ZHR_M033B_TEST_CONFIG: configPath, ZHR_M033B_TEST_URI: process.env.ZHR_REPORTING_TEST_URI });
        client = new MongoClient(process.env.ZHR_REPORTING_TEST_URI, { directConnection: true, maxPoolSize: 4,
            serverSelectionTimeoutMS: 3000, socketTimeoutMS: 6000, waitQueueTimeoutMS: 3000, retryReads: false, retryWrites: false, monitorCommands: true });
        await client.connect(); await verifyDeployment(client, config);
        const mongoBefore = await client.db('admin').command({ serverStatus: 1 });
        assert.ok(mongoBefore.mem.resident < 1024, 'Isolated Mongo memory warning; do not start fixtures');
        const { authInfo } = await client.db('admin').command({ connectionStatus: 1 });
        assert.deepEqual(authInfo.authenticatedUsers, [{ user: config.username, db: 'admin' }]);
        const inventory = await client.db('admin').admin().listDatabases({ nameOnly: true });
        assert.ok(!inventory.databases.some(d => d.name === name), 'Never adopt or reset a pre-existing database');
        const rootStat = await fs.lstat(root); assert.ok(rootStat.isDirectory() && !rootStat.isSymbolicLink() && rootStat.uid === process.getuid() && (rootStat.mode & 0o777) === 0o700);
        const reservation = path.join(root, name); await fs.mkdir(reservation, { mode: 0o700 }); safe();
        const db = client.db(name), collections = {};
        for (const n of ['_report_owner', 'allocation_hierarchy_control', 'allocations', 'physical_accounts', 'financial_transactions', 'allocation_ledgers', 'physical_account_ledgers']) {
            collections[n] = await db.createCollection(n); // Only implicit _id indexes. No ensureIndexes/createIndex.
        }
        const owner = randomBytes(32).toString('hex'); await collections._report_owner.insertOne({ _id: 'OWNER', owner, database: name });
        const catalog = await db.listCollections().toArray();
        const identity = rows => rows.map(c => ({ name: c.name, uuid: c.info.uuid })).sort((a, b) => a.name.localeCompare(b.name));
        async function ownership() {
            safe(); await verifyDeployment(client, config);
            assert.deepEqual(identity(await db.listCollections().toArray()), identity(catalog));
            assert.deepEqual(await collections._report_owner.findOne({ _id: 'OWNER' }), { _id: 'OWNER', owner, database: name });
            assert.ok((await fs.lstat(reservation)).isDirectory());
        }
        const fixtureCollections = { allocations: 'allocations', accounts: 'physical_accounts', transactions: 'financial_transactions',
            physicalEntries: 'physical_account_ledgers', allocationEntries: 'allocation_ledgers' };
        async function seed(f = cashOutSummaryFixture()) {
            await ownership();
            const rows = Object.keys(fixtureCollections).flatMap(k => f[k]);
            assert.ok(rows.length < 200 && rows.reduce((n, r) => n + BSON.calculateObjectSize(r), 0) < 256 * 1024);
            for (const [key, collection] of Object.entries(fixtureCollections)) {
                await collections[collection].deleteMany({}); if (f[key].length) await collections[collection].insertMany(f[key]);
            }
            await collections.allocation_hierarchy_control.deleteMany({});
            if (f.control) await collections.allocation_hierarchy_control.insertOne(f.control);
        }
        async function fingerprint() {
            const records = [];
            for (const n of Object.keys(collections).sort()) records.push({ name: n, documents: await collections[n].find({}).sort({ _id: 1 }).toArray(), indexes: await collections[n].listIndexes().toArray() });
            return createHash('sha256').update(BSON.EJSON.stringify({ catalog: identity(await db.listCollections().toArray()), records }, null, 0, { relaxed: false })).digest('hex');
        }
        client.on('commandStarted', e => {
            if (reading && (e.databaseName === name || ['commitTransaction','abortTransaction'].includes(e.commandName))) commands.push({ name: e.commandName, command: e.command });
        });
        const scoped = {
            startSession() {
                const s = client.startSession(); sessions.add(s); const end = s.endSession.bind(s);
                s.endSession = async () => { try { await end(); } finally { sessions.delete(s); } }; return s;
            },
            db(databaseName) {
                assert.equal(databaseName, name);
                return { collection(n) {
                    assert.ok(Object.hasOwn(collections, n) && n !== '_report_owner'); const c = collections[n];
                    return {
                        async findOne(...args) { const r = await c.findOne(...args); if (n === 'allocation_hierarchy_control' && onControlRead) { const hook = onControlRead; onControlRead = null; await hook(); } return r; },
                        find(...args) { const cursor = c.find(...args); cursors.add(cursor); cursor.once('close', () => cursors.delete(cursor)); return cursor; },
                        aggregate(...args) { const cursor = c.aggregate(...args); cursors.add(cursor); cursor.once('close', () => cursors.delete(cursor)); return cursor; }
                    };
                } };
            }
        };
        const repository = limits => new CashOutSummaryReadRepository({ client: scoped, databaseName: name, now: () => summaryCutoff, limits });
        const repo = repository();
        const unused = { readForExport() { throw Error('Unexpected report reader'); } };
        const serviceFor = (source = repo, timeoutMS) => new ReportExportService({ cashFlow: unused, accountBalanceReport: unused,
            accountMovements: unused, allocationReport: unused, allocationMovements: unused, cashOutSummary: source, now: () => summaryCutoff, timeoutMS });
        const service = serviceFor();
        const meta = rows => Object.fromEntries(rows.filter(r => r[0] === 'METADATA').map(r => [r[1],r[2]]));
        const amount = rows => summaryOf(rows)['totals.totalCashOut'];
        const details = rows => rows.filter(r=>r[0]==='DETAIL').map(r=>Object.fromEntries(rows[0].slice(3).map((key,i)=>[key,r[i+3]])));

        async function read(query = summaryQuery, source = repo, transfer = {}) {
            safe(); const before = await fingerprint(), at = performance.now(); commands.length = 0; reading = true;
            try { return parseCsv((await serviceFor(source, transfer.timeoutMS).prepare('cash-out-summary', query, transfer)).body); }
            finally {
                reading = false; assert.equal(await fingerprint(), before, 'Report must be read-only');
                assert.equal(sessions.size, 0); assert.equal(cursors.size, 0);
                assert.ok(commands.every(c => ['find', 'aggregate', 'getMore', 'killCursors', 'commitTransaction', 'abortTransaction'].includes(c.name)));
                proofs.push({ milliseconds: performance.now() - at, fingerprint: before, commands: commands.map(c => c.name) }); safe();
            }
        }
        async function check(label, run) {
            await t.test(label, async () => { try { safe(); await run(); passed++; } catch (error) { failed = true; throw error; } });
            if (failed) throw Error('Integration stopped; owned synthetic fixtures retained');
        }
        await seed();
        await check('Approved columns, authoritative total/counts and separated non-additive GROUP values', async()=>{
            const rows=await read(),ds=details(rows);assert.equal(rows[0].length,14);assert.equal(ds.length,7);
            assert.deepEqual(summaryOf(rows),{'totals.totalCashOut':'1000','totals.uniqueTransactionCount':'4','totals.allocationEntryCount':'4'});
            assert.equal(ds.reduce((n,r)=>n+BigInt(r.leafCashOutRupiah||'0'),0n),1000n);
            for(const r of ds)assert.equal(r.nodeKind==='GROUP'?r.leafCashOutRupiah:r.groupRollupCashOutRupiah,'');
            assert.equal(ds.find(n=>n.allocationId===String(oid(2))).groupRollupCashOutRupiah,'600');assert.ok(!JSON.stringify(rows).includes('PRIVATE'));
        });
        await check('Actual primary snapshot read concern and one transaction for all read stages',async()=>{
            await read();const reads=commands.filter(c=>['find','aggregate'].includes(c.name));assert.equal(reads.filter(c=>c.command.startTransaction).length,1);
            assert.equal(reads[0].command.readConcern.level,'snapshot');assert.equal(new Set(reads.map(c=>BSON.EJSON.stringify({lsid:c.command.lsid,txnNumber:c.command.txnNumber}))).size,1);
            assert.ok(reads.every(c=>c.command.maxTimeMS===5000));assert.equal(commands.filter(c=>c.name==='commitTransaction').length,1);
        });
        for(const [label,filter,expected,count] of [
            ['GROUP',{rootAllocationId:String(oid(2))},600,3],['LEAF',{rootAllocationId:String(oid(3))},300,2],
            ['inactive account',{accountId:String(oid(21))},300,1],['combined',{rootAllocationId:String(oid(2)),accountId:String(oid(21))},300,1],
            ['archived LEAF',{rootAllocationId:String(oid(5))},0,0]
        ])await check('CSV agrees with Summary for '+label,async()=>{
            const q={...summaryQuery,...filter},json=await repo.read(q),rows=await read(q);
            assert.equal(amount(rows),String(expected));assert.equal(amount(rows),String(json.totals.totalCashOut));assert.equal(summaryOf(rows)['totals.uniqueTransactionCount'],String(count));
            assert.deepEqual(details(rows).map(n=>n.allocationId),json.nodes.map(n=>n.allocationId));assert.equal(meta(rows)['appliedFilters.accountId'],filter.accountId??'');
        });
        await check('Month selection, WIB boundaries, postedAt basis and POSTED-only exclusion',async()=>{
            await seed(summaryExpenseFixture([1,2,3,4],['2026-10-31T16:59:59.999Z','2026-10-31T17:00:00.000Z','2026-11-30T16:59:59.999Z','2026-11-30T17:00:00.000Z']));
            const rows=await read();assert.equal(amount(rows),'5');assert.equal(meta(rows).periodStart,'2026-10-31T17:00:00.000Z');assert.equal(meta(rows).periodEndExclusive,'2026-11-30T17:00:00.000Z');assert.equal(meta(rows).dateBasis,'postedAt');assert.equal(meta(rows).status,'POSTED');
            assert.equal(amount(await read({month:'2025-02'})),'0');await seed();
        });
        await check('Exact safe-integer ceiling; no Number rounding in export',async()=>{await seed(summaryExpenseFixture([Number.MAX_SAFE_INTEGER]));assert.equal(amount(await read()),String(Number.MAX_SAFE_INTEGER));await seed();});
        await check('Aggregate overflow fails closed',async()=>{await seed(summaryExpenseFixture([Number.MAX_SAFE_INTEGER,1]));await assert.rejects(read(),CashOutSummaryDataError);await seed();});
        for(const [label,change] of [
            ['missing physical OUT',f=>f.physicalEntries=f.physicalEntries.filter(e=>!e.transactionId.equals(oid(101)))],
            ['missing Allocation OUT',f=>f.allocationEntries=f.allocationEntries.filter(e=>!e.transactionId.equals(oid(101)))],
            ['duplicate physical',f=>f.physicalEntries.push({...f.physicalEntries.find(e=>e.transactionId.equals(oid(101))),_id:oid(88001)})],
            ['duplicate Allocation',f=>f.allocationEntries.push({...f.allocationEntries.find(e=>e.transactionId.equals(oid(101))),_id:oid(88001)})],
            ['wrong physical ownership',f=>f.physicalEntries.find(e=>e.transactionId.equals(oid(101))).accountId=oid(21)],
            ['wrong Allocation ownership',f=>f.allocationEntries.find(e=>e.transactionId.equals(oid(101))).allocationId=oid(7)],
            ['amount mismatch',f=>f.allocationEntries.find(e=>e.transactionId.equals(oid(101))).amount++],
            ['balance mismatch',f=>f.allocationEntries.find(e=>e.transactionId.equals(oid(101))).balanceAfter++],
            ['invalid hierarchy outside filtered subtree',f=>f.allocations.at(-1).parentId=oid(99999)],
            ['unsafe value',f=>f.transactions.find(t=>t.type==='CASH_OUT').amount=Number.MAX_SAFE_INTEGER+1]
        ])await check('Fail closed '+label,async()=>{const f=cashOutSummaryFixture();change(f);await seed(f);await assert.rejects(read({...summaryQuery,rootAllocationId:String(oid(2))}),CashOutSummaryDataError);await seed();});
        await check('Current hierarchy, deterministic ordering and all node statuses remain represented',async()=>{const rows=await read(),ds=details(rows);assert.deepEqual(ds.map(n=>n.allocationId),[1,5,2,3,4,6,7].map(n=>String(oid(n))));for(const status of ['ACTIVE','INACTIVE','ARCHIVED'])assert.ok(ds.some(n=>n.status===status));assert.equal(meta(rows).hierarchyRevision,'8');assert.equal(meta(rows).hierarchyBasis,'current');});
        await check('CSV escaping, quoted multiline Unicode names and formula defense',async()=>{
            const f=cashOutSummaryFixture();f.allocations[0].name='=SUM(1,2)';f.allocations[1].name='Nama,"quoted"\r\nIndonesia';await seed(f);const ds=details(await read());
            assert.equal(ds.find(n=>n.allocationId===String(oid(1))).name,'\t=SUM(1,2)');assert.equal(ds.find(n=>n.allocationId===String(oid(2))).name,'Nama,"quoted"\r\nIndonesia');await seed();
        });
        for(const limits of [{nodes:2},{monthlyTransactions:1},{historyRows:1},{inputBytes:50},{outputBytes:50}])await check('Existing bounded read safety '+JSON.stringify(limits),async()=>{await assert.rejects(read(summaryQuery,repository(limits)),CashOutSummaryLimitError);});
        await check('Exclusive cutoff and later request with unchanged persisted data',async()=>{
            const f=summaryExpenseFixture([1,2],['2026-11-03T00:00:00.000Z','2026-11-03T00:00:00.001Z']);await seed(f);
            const at=new Date('2026-11-03T00:00:00.001Z'),source=repository();source.now=()=>at;assert.equal(amount(await read(summaryQuery,source)),'1');at.setTime(at.getTime()+1);assert.equal(amount(await read(summaryQuery,source)),'3');await seed();
        });
        await check('One snapshot survives intervening synthetic commit; later request sees late commit at same cutoff',async()=>{
            const additions=summaryExpenseFixture([10]),tx={...additions.transactions.find(t=>t.type==='CASH_OUT'),_id:oid(105),accountId:oid(20),allocationId:oid(3),postedAt:new Date('2026-11-12T00:00:00Z')};
            const p={...additions.physicalEntries.find(e=>e.direction==='OUT'),_id:oid(9997),transactionId:tx._id,accountId:oid(20),sequence:6,balanceBefore:5675,balanceAfter:5665};
            const a={...additions.allocationEntries.find(e=>e.direction==='OUT'),_id:oid(9996),transactionId:tx._id,allocationId:oid(3),sequence:5,balanceBefore:2725,balanceAfter:2715};
            onControlRead=async()=>{await ownership();const s=client.startSession();try{await s.withTransaction(async()=>{
                await collections.allocation_hierarchy_control.updateOne({_id:'GLOBAL'},{$set:{revision:9}},{session:s});
                await collections.financial_transactions.insertOne(tx,{session:s});await collections.physical_account_ledgers.insertOne(p,{session:s});await collections.allocation_ledgers.insertOne(a,{session:s});
            },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await s.endSession();}};
            // The only deliberate financial-document writes are this owned synthetic
            // fixture transaction. Ordinary reads prove unchanged fingerprints below.
            const old=parseCsv((await service.prepare('cash-out-summary',summaryQuery)).body);assert.equal(amount(old),'1000');assert.equal(meta(old).hierarchyRevision,'8');
            const current=await read();assert.equal(amount(current),'1010');assert.equal(meta(current).hierarchyRevision,'9');assert.equal(meta(old).cutoffExclusive,meta(current).cutoffExclusive);await seed();
        });
        await check('Real CSV route RBAC, same-origin controls, no-store and no partial file on corruption',async()=>{
            const role={value:'ADMIN'},actor=oid(800),app=createApp({reportExports:service,auth:{users:{findById:async()=>({_id:actor,role:role.value,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'synthetic-summary-export-only',cookieName:'csv_fixture',allowedOrigin:'http://127.0.0.1:5173'}}});
            try{await app.ready();const cookie='csv_fixture='+app.jwt.sign({sub:String(actor),jti:'a'.repeat(64)}),url='/api/v1/reports/cash-out-summary/export.csv?month=2026-11';let before=await fingerprint();
                for(const who of ['ADMIN','FINANCE','VIEWER','anonymous']){role.value=who;const r=await app.inject({url,headers:who==='anonymous'?{}:{cookie}});assert.equal(r.statusCode,who==='anonymous'?401:who==='VIEWER'?403:200);assert.equal(r.headers['cache-control'],'no-store');assert.equal(r.headers['x-content-type-options'],'nosniff');if(r.statusCode===200){assert.match(r.headers['content-disposition'],/^attachment/);assert.equal(amount(parseCsv(r.rawPayload)),'1000');}else assert.equal(r.headers['content-disposition'],undefined);}
                assert.equal(await fingerprint(),before);role.value='ADMIN';const f=cashOutSummaryFixture();f.physicalEntries=f.physicalEntries.filter(e=>!e.transactionId.equals(oid(104)));await seed(f);before=await fingerprint();
                const bad=await app.inject({url,headers:{cookie}});assert.equal(bad.statusCode,500);assert.equal(bad.json().error.code,'EXPORT_DATA_INVALID');assert.equal(bad.headers['content-disposition'],undefined);assert.ok(!bad.body.includes('PRIVATE'));assert.equal(await fingerprint(),before);assert.equal(service.capacity.users.size,0);
            }finally{await app.close();}await seed();
        });
        await check('Real snapshot abort/end after preparation deadline and client cancellation',async()=>{
            for(const cancel of [false,true]){onControlRead=()=>new Promise(resolve=>setTimeout(resolve,35));const abort=new AbortController(),run=read(summaryQuery,repo,{timeoutMS:cancel?1000:15,signal:abort.signal});if(cancel)setTimeout(()=>abort.abort(),10);await assert.rejects(run,e=>e.code===(cancel?'EXPORT_CANCELLED':'EXPORT_TIMEOUT'));await new Promise(resolve=>setTimeout(resolve,40));assert.equal(sessions.size,0);assert.equal(cursors.size,0);}
        });
        await check('Explain remains unindexed fixture COLLSCAN/SORT; no index provisioning',async()=>{
            const plan=await collections.financial_transactions.aggregate(cashOutSummaryMonthlyPipeline(parseCashOutSummaryQuery(summaryQuery),summaryCutoff),{maxTimeMS:5000,allowDiskUse:false}).explain('executionStats');const encoded=BSON.EJSON.stringify(plan,null,2,{relaxed:false});assert.ok(encoded.includes('COLLSCAN'));assert.ok(encoded.includes('SORT')||encoded.includes('$sort'));for(const c of Object.values(collections))assert.deepEqual((await c.listIndexes().toArray()).map(i=>i.name),['_id_']);await fs.writeFile(path.join(reservation,'explain.json'),encoded,{mode:0o600});
        });
        const mongoAfter=await client.db('admin').command({serverStatus:1});
        const result={casesPassed:passed,nodePeakRSS:peakRSS,mongoResidentBeforeMiB:mongoBefore.mem.resident,mongoResidentAfterMiB:mongoAfter.mem.resident,snapshotReadConcern:'snapshot',readOnlyProofs:proofs,finalFingerprint:await fingerprint(),indexProvisioning:false,productionAcceptance:'BLOCKED SEPARATELY',retainedSyntheticDatabase:name};
        await fs.writeFile(path.join(reservation,'results.json'),JSON.stringify(result,null,2),{mode:0o600});console.log('CASH_OUT_CSV_INTEGRATION',JSON.stringify({casesPassed:passed,readOnlyProofs:proofs.length,nodePeakRSS:peakRSS,database:name}));
    } finally { clearInterval(monitor); await client?.close(); }
});
