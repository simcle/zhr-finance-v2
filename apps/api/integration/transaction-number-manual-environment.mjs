// TN-05A opt-in manual fixture host. Never imported by application startup.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes, randomUUID, createHash} from 'node:crypto';
import {createServer as reserveServer} from 'node:net';
import {MongoClient, ObjectId, BSON} from 'mongodb';
import {createServer as createVite} from 'vite';
import {CLIENT_OPTIONS, verifyDeployment} from '../integration-support/allocation-admin-isolation.mjs';
import {createApp} from '../src/app.js';
import {UserRepository} from '../src/modules/auth/user-repository.js';
import {AuthSessionRepository} from '../src/modules/auth/auth-session-repository.js';
import {AccountRepository} from '../src/modules/accounts/account-repository.js';
import {CashInPostingService} from '../src/modules/transactions/cash-in-posting-service.js';
import {CashOutPostingService} from '../src/modules/transactions/cash-out-posting-service.js';
import {BookTransferPostingService} from '../src/modules/transactions/book-transfer-posting-service.js';
import {AllocationReallocationPostingService} from '../src/modules/transactions/allocation-reallocation-posting-service.js';
import {CashInRevisionService} from '../src/modules/transactions/cash-in-revision-service.js';
import {CashOutRevisionService} from '../src/modules/transactions/cash-out-revision-service.js';
import {provisionRevisionIndexes} from '../src/modules/transactions/cash-in-revision-indexes.js';
import {initializeTransactionNumberCounters, assertTransactionNumberPrerequisites} from '../src/modules/transactions/transaction-number-repository.js';
import {recognizeTransactionNumber, transactionNumberPrefix, wibPostingDate} from '../../../packages/contracts/src/transaction-number.js';
import {co04Fixture, co04id} from '../test-support/cash-out-revision-posting-fixtures.js';

const root = path.resolve(import.meta.dirname, '../../..');
const local = path.join(root, 'infra/m033b/.local');
const name = process.env.ZHR_TN05A_TEST_DATABASE;
const allowed = ['_tn05a_ownership', 'physical_accounts', 'physical_account_audits', 'allocations', 'allocation_audits',
    'allocation_hierarchy_control', 'allocation_policy_versions', 'allocation_policy_state', 'allocation_policy_audits',
    'financial_transactions', 'physical_account_balances', 'physical_account_ledgers', 'allocation_balances',
    'allocation_ledgers', 'transaction_number_counters', 'auth_users', 'auth_user_audits', 'auth_sessions'];
const readerSpecs = [
    ['financialReads', 'transactions/financial-transaction-read-repository.js', 'FinancialTransactionReadRepository'],
    ['cashOutTargets', 'allocations/cash-out-target-read-repository.js', 'CashOutTargetReadRepository'],
    ['allocationBalances', 'allocations/allocation-balance-read-repository.js', 'AllocationBalanceReadRepository'],
    ['physicalBalances', 'accounts/physical-balance-read-repository.js', 'PhysicalBalanceReadRepository'],
    ['dashboard', 'dashboard/dashboard-read-repository.js', 'DashboardReadRepository'],
    ['cashFlow', 'reports/cash-flow-read-repository.js', 'CashFlowReadRepository'],
    ['cashOutSummary', 'reports/cash-out-summary-read-repository.js', 'CashOutSummaryReadRepository'],
    ['accountBalanceReport', 'reports/account-balance-read-repository.js', 'AccountBalanceReadRepository'],
    ['accountMovements', 'reports/account-movement-read-repository.js', 'AccountMovementReadRepository'],
    ['allocationMovements', 'reports/allocation-movement-read-repository.js', 'AllocationMovementReadRepository'],
    ['allocationReport', 'reports/allocation-report-read-repository.js', 'AllocationReportReadRepository'],
    ['allocationSettings', 'allocations/allocation-settings-read-repository.js', 'AllocationSettingsReadRepository']
];
const digest = value => createHash('sha256').update(BSON.EJSON.stringify(value, null, 0, {relaxed:false})).digest('hex');
function gate(env) {
    assert.equal(env.NODE_ENV, 'test');
    assert.match(env.ZHR_TN05A_TEST_DATABASE ?? '', /^zhr_tn05a_test_[a-f0-9]{32}$/);
    assert.equal(env.ZHR_TN05A_WRITE_APPROVAL, env.ZHR_TN05A_TEST_DATABASE);
    for (const key of ['MONGODB_URI', 'MONGODB_DATABASE', 'MONGODB_DB', 'NODE_OPTIONS']) assert.ok(!env[key]);
}
async function privatePath(file, directory = false) {
    const s = await fs.lstat(file);
    assert.ok(!s.isSymbolicLink() && s.uid === process.getuid() &&
        (directory ? s.isDirectory() : s.isFile()) && (s.mode & 0o777) === (directory ? 0o700 : 0o600));
}
async function freePort(port) {
    const server = reserveServer();
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    await new Promise(resolve => server.close(resolve)); // Actual listen still fails on a later race; never adopt/kill.
}
if (process.argv[2] === '--self-check') {
    const good = {NODE_ENV:'test', ZHR_TN05A_TEST_DATABASE:'zhr_tn05a_test_'+'a'.repeat(32), ZHR_TN05A_WRITE_APPROVAL:'zhr_tn05a_test_'+'a'.repeat(32)};
    gate(good);
    for (const change of [{NODE_ENV:'production'}, {ZHR_TN05A_TEST_DATABASE:'zhr_finance_v2'}, {ZHR_TN05A_WRITE_APPROVAL:'other'},
        ...['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].map(k => ({[k]:'forbidden'}))]) assert.throws(() => gate({...good, ...change}));
    console.log('Manual environment gate self-check: 8 PASS; no database connection or filesystem mutation');
} else {
    gate(process.env);
    assert.equal(process.argv.length, 2);
    const folder = path.join(local, name), token = randomBytes(32).toString('hex');
    let client, config, db, app, web, owned = false, reserved = false, catalog, beforeInventory, interval, closing = false, checking = false;
    let immutableIds = [], immutableHash;
    const inventory = async () => (await client.db('admin').admin().listDatabases({nameOnly:true})).databases.map(r => r.name).sort();
    const currentCatalog = async () => (await db.listCollections({}, {nameOnly:false}).toArray()).map(r => [r.name, r.info.uuid.toString('hex')]).sort();
    const write = (file, value) => fs.writeFile(path.join(folder, file), JSON.stringify(value, null, 2)+'\n', {mode:0o600, flag:'wx'});
    async function ownership() {
        await privatePath(folder, true);
        await verifyDeployment(client, config);
        assert.deepEqual(await db.collection('_tn05a_ownership').findOne({_id:'OWNED'}), {_id:'OWNED', token, databaseName:name, kind:'synthetic-tn05a-manual'});
        const actual = await currentCatalog();
        assert.ok(actual.every(([collection]) => allowed.includes(collection)));
        if (catalog) assert.deepEqual(actual, catalog);
    }
    async function immutable() {
        return digest(await Promise.all([
            ['financial_transactions', {_id:{$in:immutableIds}}],
            ['physical_account_ledgers', {transactionId:{$in:immutableIds}}],
            ['allocation_ledgers', {transactionId:{$in:immutableIds}}],
            ['allocation_policy_versions', {}]
        ].map(async ([collection, filter]) => [collection, await db.collection(collection).find(filter).sort({_id:1}).toArray()])));
    }
    async function reconcile() {
        for (const [ledger, guards, key, version] of [['physical_account_ledgers','physical_account_balances','accountId','version'],
            ['allocation_ledgers','allocation_balances','allocationId','sequence']]) {
            for (const guard of await db.collection(guards).find().toArray()) {
                let balance = 0n, sequence = 0;
                for (const row of await db.collection(ledger).find({[key]:guard[key]}).sort({sequence:1}).toArray()) {
                    assert.equal(row.sequence, ++sequence); assert.equal(BigInt(row.balanceBefore), balance);
                    balance += (row.direction === 'IN' ? 1n : -1n)*BigInt(row.amount);
                    assert.equal(BigInt(row.balanceAfter), balance); assert.ok(balance >= 0n);
                }
                assert.equal(BigInt(guard.balance), balance); assert.equal(guard[version], sequence);
            }
        }
        const transactions = await db.collection('financial_transactions').find().toArray(), expected = new Map();
        assert.equal(new Set(transactions.map(r => r.transactionNo)).size, transactions.length);
        for (const row of transactions) {
            const n = recognizeTransactionNumber(row.transactionNo, row.type);
            if (n.format === 'legacy') continue;
            assert.equal(n.postingDateWib, wibPostingDate(row.postedAt));
            const key = row.type+':'+n.postingDateWib;
            if (!expected.has(key)) expected.set(key, []);
            expected.get(key).push(n.sequence);
        }
        const counters = await db.collection('transaction_number_counters').find().sort({_id:1}).toArray();
        assert.equal(counters.length, expected.size);
        for (const c of counters) {
            const values = expected.get(c._id).sort((a,b) => a-b);
            assert.deepEqual(values, Array.from({length:values.length}, (_,i) => i+1));
            assert.equal(c.lastIssued, values.at(-1));
        }
        return {transactionCount:transactions.length, counters, ledgerChains:true, uniqueNumbers:true,
            knownCompleteSyntheticContinuity:true, universalHistoricalGapAudit:false};
    }
    async function close() {
        if (closing) return;
        closing = true; clearInterval(interval);
        await web?.close(); await app?.close();
        if (owned) {
            await ownership();
            if (immutableHash) assert.equal(await immutable(), immutableHash, 'Immutable source/policy changed; retain DB for investigation');
            const reconciliation = immutableHash ? await reconcile() : null;
            const others = (await inventory()).filter(n => n !== name);
            assert.deepEqual(others, beforeInventory, 'Unrelated inventory changed; do not delete automatically');
            await db.dropDatabase();
            assert.deepEqual(await inventory(), beforeInventory);
            await write('completed.json', {name, closed:true, ownedDatabaseRemoved:true, unrelatedInventoryUnchanged:true,
                immutableOriginalsUnchanged:!!immutableHash, reconciliation, productionAccess:false, closedAt:new Date().toISOString()});
        }
        await client?.close();
    }
    try {
        await privatePath(local, true);
        const configPath = path.join(local, 'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json');
        const passwordPath = path.join(local, 'test-password');
        await privatePath(configPath); await privatePath(passwordPath);
        config = JSON.parse(await fs.readFile(configPath, 'utf8'));
        assert.equal(config.kind, 'zhr-m033b-existing-v1'); assert.equal(config.environment, 'test');
        assert.equal(config.username, 'zhr_m033b_test_runner');
        assert.equal(config.deployment.replicaSet, 'zhr_m033b_test_rs'); assert.deepEqual(config.deployment.hosts, ['127.0.0.1:27019']);
        const password = (await fs.readFile(passwordPath, 'utf8')).trim();
        client = new MongoClient(`mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`,
            {...CLIENT_OPTIONS, socketTimeoutMS:10000, directConnection:true});
        await client.connect(); await verifyDeployment(client, config);
        assert.deepEqual((await client.db('admin').command({connectionStatus:1})).authInfo.authenticatedUsers, [{user:config.username, db:'admin'}]);
        await freePort(4178); await freePort(3188);
        beforeInventory = await inventory(); assert.ok(!beforeInventory.includes(name));
        await fs.mkdir(folder, {mode:0o700}); reserved = true;
        assert.ok(!(await inventory()).includes(name)); db = client.db(name);
        await db.createCollection('_tn05a_ownership');
        await db.collection('_tn05a_ownership').insertOne({_id:'OWNED', token, databaseName:name, kind:'synthetic-tn05a-manual'}); owned = true;
        for (const collection of allowed.filter(c => c !== '_tn05a_ownership' && c !== 'transaction_number_counters')) await db.createCollection(collection);
        catalog = await currentCatalog(); await ownership();
        const args = {client, databaseName:name};
        const users = new UserRepository(args), sessions = new AuthSessionRepository(args), accounts = new AccountRepository(args);
        await users.ensureIndexes(); await sessions.ensureIndexes(); await accounts.ensureIndexes();
        // Only this fresh owned synthetic database. Production operator CLI/TTY rules stay unchanged.
        const writers = at => ({cashIn:new CashInPostingService({...args, ...(at ? {now:() => new Date(at)} : {})}),
            cashOut:new CashOutPostingService({...args, ...(at ? {now:() => new Date(at)} : {})}),
            bookTransfers:new BookTransferPostingService({...args, ...(at ? {now:() => new Date(at)} : {})}),
            reallocation:new AllocationReallocationPostingService({...args, ...(at ? {now:() => new Date(at)} : {})})});
        const current = writers();
        for (const writer of Object.values(current)) await writer.ensureIndexes();
        await provisionRevisionIndexes(db); await initializeTransactionNumberCounters(db);
        catalog = await currentCatalog(); await ownership();
        const login = {email:'admin@tn05a.example.invalid', password:'Synthetic-TN05A-'+randomBytes(12).toString('hex')+'!'};
        const admin = await users.create({input:{...login, role:'ADMIN'}, actorId:new ObjectId()});
        const fixture = co04Fixture({actorId:admin._id});
        // ensureIndexes installs empty GLOBAL control/state documents; replace only this owned fixture setup.
        for (const [collection, rows] of Object.entries(fixture.data)) {
            await db.collection(collection).deleteMany({});
            if (rows.length) await db.collection(collection).insertMany(rows);
        }
        const a = fixture.accountId, b = co04id(401), leaf = fixture.allocationId, other = co04id(801);
        const legacyAt = new Date('2026-12-03T03:00:00Z'), historical = writers(legacyAt);
        const ci = (writer, amount, description) => writer.cashIn.postCashIn({actorId:admin._id, input:{accountId:a, amount, origin:'MANUAL', transactionAt:new Date('2026-12-01T03:00:00Z'), description, idempotencyKey:randomUUID()}});
        const co = (writer, amount, description) => writer.cashOut.postCashOut({actorId:admin._id, input:{accountId:a, allocationId:leaf, amount, transactionAt:new Date('2026-12-01T03:00:00Z'), description, idempotencyKey:randomUUID()}});
        await ci(historical, 1000000, 'TN05A synthetic legacy funding');
        await historical.bookTransfers.postBookTransfer({actorId:admin._id, input:{sourceAccountId:a, destinationAccountId:b, amount:10000, idempotencyKey:randomUUID()}});
        await historical.reallocation.postAllocationReallocation({actorId:admin._id, input:{sourceAllocationId:leaf, destinationAllocationId:other, amount:5000, transactionAt:legacyAt, description:'TN05A historical allocation movement', idempotencyKey:randomUUID()}});
        for (const kind of ['CI','CO']) {
            const source = kind === 'CI' ? await ci(historical,10000,'TN05A historical corrected CI') : await co(historical,1000,'TN05A historical corrected CO');
            const Service = kind === 'CI' ? CashInRevisionService : CashOutRevisionService;
            const service = new Service({...args, enabled:true, now:() => new Date(legacyAt)}); await service.initialize();
            await service.execute({principal:admin, sourceId:source._id, operation:kind === 'CI' ? 'CORRECT_CASH_IN' : 'CORRECT_CASH_OUT',
                input:{reason:'TN05A historical fixture only', correctedAmount:kind === 'CI' ? 9000 : 900, idempotencyKey:randomUUID()}});
        }
        // Explicit owned historical-fixture construction, before the immutability boundary.
        // Convert the complete setup day's references, then remove only its now-unneeded fixture counters.
        // Runtime writers have no legacy fallback; no existing environment/history is rewritten.
        await ownership();
        for (const row of await db.collection('financial_transactions').find({postedAt:legacyAt}).toArray()) {
            const prefix = row.type === 'ALLOCATION_REALLOCATION' ? 'AR' : transactionNumberPrefix(row.type);
            await db.collection('financial_transactions').updateOne({_id:row._id}, {$set:{transactionNo:prefix+'-20261203-'+randomUUID().replaceAll('-','').toUpperCase()}});
        }
        for (const row of await db.collection('financial_transactions').find().toArray()) assert.equal(recognizeTransactionNumber(row.transactionNo,row.type).format, 'legacy');
        await db.collection('transaction_number_counters').deleteMany({postingDateWib:'2026-12-03'});
        assert.equal(await db.collection('transaction_number_counters').countDocuments(), 0);
        const sources = {};
        for (const [key, kind, amount, correctedAmount] of [['CI_REVERSE','CI',10000,null],['CI_CORRECT','CI',20000,15000],['CO_REVERSE','CO',3000,null],['CO_CORRECT','CO',4000,2500]]) {
            const row = kind === 'CI' ? await ci(current,amount,'TN05A '+key) : await co(current,amount,'TN05A '+key);
            sources[key] = {id:String(row._id), transactionNo:row.transactionNo, amount, correctedAmount,
                physicalDelta:kind === 'CI' ? (correctedAmount ?? 0)-amount : amount-(correctedAmount ?? 0),
                allocationDelta:kind === 'CI' ? (correctedAmount ?? 0)-amount : amount-(correctedAmount ?? 0),
                prefix:kind === 'CI' ? 'CIR' : 'COR', replacementPrefix:correctedAmount ? kind : null};
        }
        const cashInRevisions = new CashInRevisionService({...args, enabled:true}), cashOutRevisions = new CashOutRevisionService({...args, enabled:true});
        await cashInRevisions.initialize(); await cashOutRevisions.initialize(); await assertTransactionNumberPrerequisites(db);
        const reads = Object.fromEntries(await Promise.all(readerSpecs.map(async ([key,file,Class]) => [key,new (await import('../src/modules/'+file))[Class](args)])));
        const {ReportExportService} = await import('../src/modules/reports/report-export-service.js');
        const reportExports = new ReportExportService(reads), origin = 'http://127.0.0.1:4178';
        app = createApp({checkDatabase:() => db.command({ping:1}), auth:{users,sessions,authConfig:{jwtSecret:randomBytes(32).toString('hex'),
            cookieName:'zhr_tn05a_session', allowedOrigin:origin, secureCookie:false, sessionSeconds:8*3600}}, accounts,
            financialPostings:{cashIn:current.cashIn,cashOut:current.cashOut,reallocation:current.reallocation}, bookTransfers:current.bookTransfers,
            cashInRevisions,cashOutRevisions,...reads,allocationPolicyAdministration:reads.allocationSettings,reportExports});
        await app.listen({host:'127.0.0.1', port:3188});
        web = await createVite({root:path.join(root,'apps/web'),server:{host:'127.0.0.1',port:4178,strictPort:true,
            fs:{strict:true,deny:['.env','.env.*','*.{crt,pem}','**/.git/**','**/infra/m033b/.local/**','**/.aws/**','**/.codex/**']},
            proxy:Object.fromEntries(['/api','/health','/ready'].map(p => [p,{target:'http://127.0.0.1:3188',changeOrigin:false}]))}});
        await web.listen();
        const checks = [];
        for (const p of ['/health','/ready']) { const r = await fetch(origin+p); assert.equal(r.status,200); checks.push({path:p,status:r.status,body:await r.json()}); }
        const response = await fetch(origin+'/api/v1/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(login)});
        assert.equal(response.status,200); const cookie = response.headers.get('set-cookie').split(';')[0];
        const rows = await db.collection('financial_transactions').find().sort({postedAt:-1,_id:-1}).toArray();
        for (const row of rows) {
            const r = await fetch(origin+'/api/v1/transactions/'+row._id,{headers:{cookie}}); assert.equal(r.status,200);
            const d = await r.json(); assert.equal(d.transaction.transactionNo,row.transactionNo);
            assert.equal(d.capabilities.cashInRevision.available,true); assert.equal(d.capabilities.cashOutRevision.available,true);
            const source = Object.values(sources).find(s => s.id === String(row._id));
            if (source) { source.initialResolution = d.transaction.resolutionState; source.url = origin+'/transactions/'+row._id; }
        }
        await fetch(origin+'/api/v1/auth/logout',{method:'POST',headers:{origin,cookie}});
        immutableIds = rows.map(r => r._id); immutableHash = await immutable();
        const reconciliation = await reconcile();
        const balances = {physical:await db.collection('physical_account_balances').find().toArray(), allocation:await db.collection('allocation_balances').find().toArray()};
        assert.deepEqual(balances.physical.map(r => [String(r.accountId),r.balance]).sort(), [[String(a),1021600],[String(b),10000]].sort());
        assert.deepEqual(balances.allocation.map(r => [String(r.allocationId),r.balance]).sort(), [[String(leaf),1026600],[String(other),5000]].sort());
        const manifest = {kind:'TN05A_MANUAL_ONLY',name,frontendUrl:origin,apiUrl:'http://127.0.0.1:3188',pid:process.pid,
            processModel:'One dedicated harness process owns both actual Fastify API and Vite servers', login,
            databaseIdentity:{host:'127.0.0.1:27019',replicaSet:config.deployment.replicaSet,fingerprint:config.deployment.fingerprint},
            flags:{CASH_IN_REVISION_WRITES_ENABLED:true,CASH_OUT_REVISION_WRITES_ENABLED:true},
            counterPrerequisites:'PASS',checks,accounts:[{id:String(a),name:'Synthetic cash A',code:'CO04-CASH-A'},{id:String(b),name:'Synthetic cash B',code:'CO04-CASH-B'}],
            leaves:[{id:String(leaf),name:'Synthetic source leaf'},{id:String(other),name:'Synthetic other leaf'}],
            sources,openingBalances:balances,reconciliation,immutableHash,
            transactions:rows.map(r => ({id:String(r._id),type:r.type,transactionNo:r.transactionNo,amount:r.amount,url:origin+'/transactions/'+r._id})),
            setup:'Historical Dec03 entries constructed using real writers, then converted only in this fresh owned fixture before freezing; counters for that fully converted setup day removed. All live writers remain strict short-only.',
            productionAccess:false,manualAcceptance:'PENDING',cleanup:'Create STOP in this exact private folder; wait for completed.json. No rm, kill, or direct Mongo commands.',createdAt:new Date().toISOString()};
        await write('manual.json',manifest);
        console.log(JSON.stringify({ready:true,name,pid:process.pid,frontendUrl:origin,apiUrl:manifest.apiUrl,manifest:path.relative(root,path.join(folder,'manual.json')),productionAccess:false}));
        interval = setInterval(async () => {
            if (checking || closing) return;
            checking = true;
            try { await fs.access(path.join(folder,'STOP')); }
            catch { checking = false; return; }
            try { await close(); process.exit(0); }
            catch { await write('cleanup-blocked.json',{name,closed:false,reason:'Ownership, inventory or reconciliation requires inspection; owned data retained',productionAccess:false}); process.exitCode=1; }
        },500);
        for (const signal of ['SIGINT','SIGTERM']) process.on(signal,() => void close().then(() => process.exit(0),() => process.exit(1)));
    } catch (error) {
        console.error('TN05A manual environment failed', error.name, error.code ?? 'setup');
        try { await close(); } catch { if (reserved) await write('cleanup-blocked.json',{name,closed:false,productionAccess:false}); }
        process.exitCode = 1;
    }
}
