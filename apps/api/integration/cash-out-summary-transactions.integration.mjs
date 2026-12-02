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
import { publicCashOutTransactions, cashOutTransactionsCursor, parseCashOutTransactionsQuery } from '../src/modules/reports/cash-out-summary-transactions-domain.js';
import { cashOutTransactionsFixture } from '../test-support/cash-out-summary-transactions-fixture.js';
import { createApp } from '../src/app.js';
import { cashOutSummaryFixture, summaryExpenseFixture, summaryOid as oid, summaryQuery, summaryCutoff } from '../test-support/cash-out-summary-fixture.js';

const root = path.resolve(import.meta.dirname, '../../../infra/m033b/.local');
const name = process.env.ZHR_REPORTING_TEST_DATABASE, configPath = process.env.ZHR_REPORTING_TEST_CONFIG;
assert.equal(process.env.NODE_ENV, 'test');
assert.match(name ?? '', /^zhr_p6e3_cash_out_detail_test_[a-f0-9]{32}$/);
assert.equal(process.env.ZHR_REPORTING_WRITE_APPROVAL, name);
assert.ok(path.isAbsolute(configPath ?? ''));
for (const key of ['MONGODB_URI', 'MONGODB_DATABASE', 'MONGODB_DB', 'NODE_OPTIONS']) assert.ok(!process.env[key]);

test('Isolated real MongoDB Cash Out transactions', { timeout: 120000 }, async t => {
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
            if (reading && e.databaseName === name) commands.push({ name: e.commandName, command: e.command });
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
        async function read(query = summaryQuery, source = repo, summary = false) {
            safe(); const before = await fingerprint(), at = performance.now(); commands.length = 0; reading = true;
            try { return await source[summary ? 'read' : 'readTransactions'](query); }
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
        await check('Exact monthly amount, approved ID-only detail rows and separate counts', async () => {
            const r = await read(); assert.deepEqual(r.totals, { totalCashOut: 1000, uniqueTransactionCount: 4, allocationEntryCount: 4 });
            assert.deepEqual(r.rows.map(row => row.transactionId), [104, 103, 102, 101].map(n => String(oid(n)))); assert.deepEqual(publicCashOutTransactions(r, summaryQuery), r);
            assert.ok(r.rows.every(row => Object.keys(row).length === 9 && !Object.hasOwn(row, 'description')));
            assert.ok(!JSON.stringify(r).includes('PRIVATE'));
        });
        await check('Actual snapshot read concern, one transaction, bounded joins, configured five-second commands', async () => {
            await read(); const reads = commands.filter(c => ['find', 'aggregate'].includes(c.name));
            assert.equal(reads.filter(c => c.command.startTransaction).length, 1); assert.equal(reads[0].command.readConcern.level, 'snapshot');
            assert.equal(new Set(reads.map(c => BSON.EJSON.stringify({ lsid: c.command.lsid, txnNumber: c.command.txnNumber }))).size, 1);
            assert.ok(reads.every(c => c.command.autocommit === false && c.command.maxTimeMS === 5000));
        });
        for (const [filters, expected] of [[{ rootAllocationId: String(oid(2)) }, 600], [{ rootAllocationId: String(oid(4)) }, 300],
            [{ accountId: String(oid(20)) }, 300], [{ accountId: String(oid(21)), rootAllocationId: String(oid(2)) }, 300],
            [{ accountId: String(oid(22)), rootAllocationId: String(oid(1)) }, 0]]) {
            await check('Current all-status filters ' + JSON.stringify(filters), async () => {
                const q = { ...summaryQuery, ...filters }, r = await read(q); assert.equal(r.totals.totalCashOut, expected); assert.deepEqual(publicCashOutTransactions(r, q), r);
            });
        }
        await check('WIB start/end and effective/ledger timestamps', async () => {
            await seed(summaryExpenseFixture([1, 2, 4, 8], ['2026-10-31T16:59:59.999Z', '2026-10-31T17:00:00.000Z', '2026-11-30T16:59:59.999Z', '2026-11-30T17:00:00.000Z']));
            assert.equal((await read()).totals.totalCashOut, 6);
        });
        await check('Leap day and December/January transition', async () => {
            await seed(summaryExpenseFixture([1, 2], ['2024-02-29T16:59:59.999Z', '2024-02-29T17:00:00.000Z'])); assert.equal((await read({ month: '2024-02' })).totals.totalCashOut, 1);
            await seed(summaryExpenseFixture([1, 2], ['2025-12-31T16:59:59.999Z', '2025-12-31T17:00:00.000Z'])); assert.equal((await read({ month: '2025-12' })).totals.totalCashOut, 1);
        });
        await check('Cutoff is exclusive, not a ledger-createdAt boundary', async () => {
            const f = summaryExpenseFixture([1, 2], ['2026-11-02T00:00:00Z', summaryCutoff.toISOString()]); await seed(f);
            const r = await read({ month: '2026-12' }); assert.equal(r.totals.totalCashOut, 0);
        });
        await check('Exact safe integer and aggregate overflow', async () => {
            await seed(summaryExpenseFixture([Number.MAX_SAFE_INTEGER])); assert.equal((await read()).totals.totalCashOut, Number.MAX_SAFE_INTEGER);
            await seed(summaryExpenseFixture([Number.MAX_SAFE_INTEGER, 1])); await assert.rejects(read({ ...summaryQuery, limit: '1' }), CashOutSummaryDataError);
        });
        await check('Small exact amounts, empty period, and valid empty hierarchy', async () => {
            await seed(summaryExpenseFixture([1, 1, 1])); assert.equal((await read()).totals.totalCashOut, 3);
            assert.equal((await read({ month: '2020-01' })).totals.totalCashOut, 0);
            const f = cashOutSummaryFixture(); f.allocations = []; f.transactions = []; f.physicalEntries = []; f.allocationEntries = []; await seed(f);
            assert.deepEqual((await read()).rows, []);
        });
        const mutations = [
            ['missing physical OUT', f => { f.physicalEntries = f.physicalEntries.filter(e => !e.transactionId.equals(oid(101))); }],
            ['missing Allocation OUT', f => { f.allocationEntries = f.allocationEntries.filter(e => !e.transactionId.equals(oid(101))); }],
            ...['physicalEntries', 'allocationEntries'].flatMap(key => [
                ['duplicate ' + key, f => f[key].push({ ...f[key].find(e => e.transactionId.equals(oid(101))), _id: oid(9999), entryNo: 2 })],
                ['malformed entry ID ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101)))._id = 'invalid'; }],
                ['wrong owner ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101)))[key === 'physicalEntries' ? 'accountId' : 'allocationId'] = oid(7); }],
                ['wrong direction ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101))).direction = 'IN'; }],
                ['mismatched amount ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101))).amount++; }],
                ['bad transition ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101))).balanceAfter++; }]
            ]),
            ['negative parent amount', f => { f.transactions.find(t => t._id.equals(oid(101))).amount = -1; }],
            ['unsafe parent amount', f => { f.transactions.find(t => t._id.equals(oid(101))).amount = Number.MAX_SAFE_INTEGER + 1; }],
            ['unknown Allocation metadata', f => { f.allocations = f.allocations.filter(n => !n._id.equals(oid(3))); }],
            ['missing payment account', f => { f.accounts = f.accounts.filter(a => !a._id.equals(oid(20))); }],
            ['invalid global parent outside selected subtree', f => { f.allocations[0].parentId = oid(9999); }],
            ['cycle', f => { f.allocations[0].parentId = oid(2); }],
            ['wrong-kind owner', f => { f.transactions.find(t => t._id.equals(oid(101))).allocationId = oid(1); }],
            ['array account identity', f => { f.transactions.find(t => t._id.equals(oid(101))).accountId = [oid(20), oid(21)]; }],
            ['global orphan Cash Out Allocation ledger', f => f.allocationEntries.push({ ...f.allocationEntries.find(e => e.transactionType === 'CASH_OUT'), _id: oid(9999), transactionId: oid(9998) })],
            ['outside-month history transition', f => { f.allocationEntries.find(e => e.transactionId.equals(oid(90))).balanceAfter++; }],
            ['Reallocation counterpart GROUP parent', f => { f.allocations.find(n => n._id.equals(oid(5))).parentId = oid(3); }],
            ['Reallocation paired amount mismatch', f => { f.allocationEntries.find(e => e.transactionType === 'ALLOCATION_REALLOCATION' && e.direction === 'OUT').amount++; }],
            ['physical orphan identity', f => f.physicalEntries.push({ ...f.physicalEntries[0], _id: oid(9999), transactionId: oid(9998) })]
        ];
        for (const [label, mutate] of mutations) await check('Real Mongo fail-closed: ' + label, async () => {
            const f = cashOutSummaryFixture(); mutate(f); await seed(f);
            await assert.rejects(read({ ...summaryQuery, limit: '1' }), CashOutSummaryDataError);
            if (label === 'invalid global parent outside selected subtree') await assert.rejects(read({ ...summaryQuery, rootAllocationId: String(oid(7)) }), CashOutSummaryDataError);
        });
        await seed();
        await check('Explicit work-limit rejection never produces partial totals', async () => {
            for (const key of ['nodes', 'monthlyTransactions', 'historyRows', 'inputBytes', 'outputBytes']) await assert.rejects(read(summaryQuery, repository({ [key]: 1 })), CashOutSummaryLimitError);
        });
        await check('Unknown target returns not found, inactive targets remain valid', async () => {
            for (const key of ['accountId', 'rootAllocationId']) await assert.rejects(read({ ...summaryQuery, [key]: String(oid(9999)) }), CashOutSummaryNotFoundError);
            assert.ok((await read({ ...summaryQuery, accountId: String(oid(21)) })).rows.every(row => row.accountId === String(oid(21))));
        });
        await check('One snapshot survives intervening synthetic commit; next response sees newer data and same-cutoff late commit', async () => {
            await seed(); const additions = summaryExpenseFixture([10]); const tx = { ...additions.transactions.find(t => t.type === 'CASH_OUT'), _id: oid(105),
                accountId: oid(20), allocationId: oid(3), postedAt: new Date('2026-11-12T00:00:00Z') };
            const p = { ...additions.physicalEntries.find(e => e.direction === 'OUT'), _id: oid(9997), transactionId: tx._id, accountId: oid(20), sequence: 6, balanceBefore: 5675, balanceAfter: 5665 };
            const a = { ...additions.allocationEntries.find(e => e.direction === 'OUT'), _id: oid(9996), transactionId: tx._id, allocationId: oid(3), sequence: 5, balanceBefore: 2725, balanceAfter: 2715 };
            onControlRead = async () => {
                reading = false; await ownership(); const s = client.startSession();
                try { await s.withTransaction(async () => {
                    await collections.allocation_hierarchy_control.updateOne({ _id: 'GLOBAL' }, { $set: { revision: 9 } }, { session: s });
                    await collections.allocations.updateOne({ _id: oid(1) }, { $set: { name: 'New synthetic name' } }, { session: s });
                    await collections.financial_transactions.insertOne(tx, { session: s });
                    await collections.physical_account_ledgers.insertOne(p, { session: s }); await collections.allocation_ledgers.insertOne(a, { session: s });
                }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }); }
                finally { await s.endSession(); reading = true; }
            };
            // This deliberate fixture commit changes fingerprints, so prove read-only
            // behavior separately and compare old/new snapshot values explicitly.
            const old = await repo.readTransactions(summaryQuery); assert.equal(old.hierarchyRevision, 8); assert.equal(old.totals.totalCashOut, 1000);
            assert.ok(!old.rows.some(row => row.transactionId === String(oid(105))));
            const current = await read(); assert.equal(current.hierarchyRevision, 9); assert.equal(current.totals.totalCashOut, 1010);
            assert.ok(current.rows.some(row => row.transactionId === String(oid(105)))); assert.equal(current.cutoffExclusive, old.cutoffExclusive); assert.equal(sessions.size, 0); assert.equal(cursors.size, 0);
        });
        await seed();
        await check('Real repository HTTP RBAC, allowlist, errors, no-store and read-only output', async () => {
            const role = { value: 'ADMIN' }, actor = oid(800);
            const app = createApp({ cashOutSummary: repo, auth: { users: { findById: async () => ({ _id: actor, role: role.value, status: 'ACTIVE' }) },
                sessions: { isActive: async () => true }, authConfig: { jwtSecret: 'synthetic-summary-integration-only', cookieName: 'summary_fixture', allowedOrigin: 'http://127.0.0.1:5173' } } });
            try {
                await app.ready(); const cookie = 'summary_fixture=' + app.jwt.sign({ sub: String(actor), jti: 'a'.repeat(64) });
                const before = await fingerprint();
                for (const value of ['ADMIN', 'FINANCE', 'VIEWER', 'anonymous']) {
                    role.value = value; const r = await app.inject({ url: '/api/v1/reports/cash-out-summary/transactions?month=2026-11', headers: value === 'anonymous' ? {} : { cookie } });
                    assert.equal(r.statusCode, value === 'anonymous' ? 401 : value === 'VIEWER' ? 403 : 200); assert.equal(r.headers['cache-control'], 'no-store');
                    assert.ok(!r.body.includes('PRIVATE')); if (r.statusCode === 200) assert.equal(r.json().totals.totalCashOut, 1000);
                }
                assert.equal(await fingerprint(), before);
                role.value = 'ADMIN';
                assert.equal((await app.inject({ url: '/api/v1/reports/cash-out-summary/transactions?month=bad', headers: { cookie } })).statusCode, 400);
                assert.equal((await app.inject({ url: '/api/v1/reports/cash-out-summary/transactions?month=2026-11&accountId=' + String(oid(9999)), headers: { cookie } })).statusCode, 404);
                const f = cashOutSummaryFixture(); f.physicalEntries = f.physicalEntries.filter(e => !e.transactionId.equals(oid(101))); await seed(f);
                const corrupt = await fingerprint(), rejected = await app.inject({ url: '/api/v1/reports/cash-out-summary/transactions?month=2026-11', headers: { cookie } });
                assert.equal(rejected.statusCode, 500); assert.equal(rejected.json().error.code, 'CASH_OUT_SUMMARY_DATA_INVALID');
                assert.equal(rejected.headers['content-disposition'], undefined); assert.ok(!rejected.body.includes('PRIVATE')); assert.equal(await fingerprint(), corrupt);
                await seed();
            } finally { await app.close(); }
        });
        await check('Full cursor traversal on equal postedAt, complete totals and Summary reconciliation', async () => {
            await seed(cashOutTransactionsFixture(7, true));
            for (const limit of [1, 2, 3, 50, 100]) {
                const ids = []; let cursor;
                do {
                    const query = { ...summaryQuery, limit: String(limit), ...(cursor ? { cursor } : {}) };
                    const r = await read(query); publicCashOutTransactions(r, query);
                    assert.equal(r.totals.totalCashOut, 7); ids.push(...r.rows.map(row => row.transactionId)); cursor = r.pagination.nextCursor;
                    assert.ok(ids.length <= 7);
                } while (cursor);
                assert.deepEqual(ids, Array.from({ length: 7 }, (_, i) => String(oid(20006 - i)))); assert.equal(new Set(ids).size, 7);
            }
            const summary = await read(summaryQuery, repo, true), detail = await read();
            assert.deepEqual(detail.totals, summary.totals);
            assert.equal(detail.rows.reduce((n, row) => n + BigInt(row.amount), 0n), BigInt(summary.totals.totalCashOut));
        });
        await check('Limit changes, final/empty page, cursor scope validation and current hierarchy filters', async () => {
            const first = await read({ ...summaryQuery, limit: '2' });
            const query = { ...summaryQuery, limit: '100', cursor: first.pagination.nextCursor }, last = await read(query);
            assert.equal(last.rows.length, 5); assert.equal(last.pagination.hasMore, false); publicCashOutTransactions(last, query);
            const cursor = cashOutTransactionsCursor(parseCashOutTransactionsQuery(summaryQuery), last.rows.at(-1));
            const exhaustedQuery = { ...summaryQuery, cursor }, exhausted = await read(exhaustedQuery);
            assert.deepEqual(exhausted.rows, []); assert.equal(exhausted.totals.totalCashOut, 7); publicCashOutTransactions(exhausted, exhaustedQuery);
            for (const change of [{ accountId: String(oid(20)) }, { rootAllocationId: String(oid(3)) }, { month: '2026-10' }, { cursor: 'bad' }]) {
                await assert.rejects(read({ ...summaryQuery, cursor: first.pagination.nextCursor, ...change }), CashOutSummaryQueryError);
            }
            await seed();
            for (const filters of [{}, { rootAllocationId: String(oid(1)) }, { rootAllocationId: String(oid(2)) }, { rootAllocationId: String(oid(3)) },
                { accountId: String(oid(21)) }, { accountId: String(oid(21)), rootAllocationId: String(oid(2)) }]) {
                const q = { ...summaryQuery, ...filters }, s = await read(q, repo, true), d = await read(q);
                assert.deepEqual(d.totals, s.totals); assert.equal(d.rows.reduce((n, row) => n + BigInt(row.amount), 0n), BigInt(s.totals.totalCashOut));
            }
        });
        await check('An exhausted cursor cannot hide corruption in the whole-month financial set', async () => {
            const all = await read(), cursor = cashOutTransactionsCursor(parseCashOutTransactionsQuery(summaryQuery), all.rows.at(-1));
            const fixture = cashOutSummaryFixture(); fixture.physicalEntries = fixture.physicalEntries.filter(e => !e.transactionId.equals(oid(104)));
            await seed(fixture); await assert.rejects(read({ ...summaryQuery, cursor, limit: '1' }), CashOutSummaryDataError); await seed();
        });
        await check('Explain records collection scans/sort without provisioning indexes', async () => {
            const plan = await collections.financial_transactions.aggregate(cashOutSummaryMonthlyPipeline(parseCashOutSummaryQuery(summaryQuery), summaryCutoff), { maxTimeMS: 5000, allowDiskUse: false }).explain('executionStats');
            const encoded = BSON.EJSON.stringify(plan, null, 2, { relaxed: false });
            assert.ok(encoded.includes('COLLSCAN')); assert.ok(encoded.includes('SORT') || encoded.includes('$sort'));
            for (const c of Object.values(collections)) assert.deepEqual((await c.listIndexes().toArray()).map(i => i.name), ['_id_']);
            await fs.writeFile(path.join(reservation, 'explain.json'), encoded, { mode: 0o600 });
        });
        const mongoAfter = await client.db('admin').command({ serverStatus: 1 });
        const result = { casesPassed: passed, nodePeakRSS: peakRSS, mongoResidentBeforeMiB: mongoBefore.mem.resident, mongoResidentAfterMiB: mongoAfter.mem.resident,
            snapshotReadConcern: 'snapshot', readOnlyProofs: proofs,
            finalFingerprint: await fingerprint(), indexProvisioning: false, productionAcceptance: 'NOT ESTABLISHED', retainedSyntheticDatabase: name };
        await fs.writeFile(path.join(reservation, 'results.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
        console.log('CASH_OUT_DETAIL_INTEGRATION', JSON.stringify({ casesPassed: passed, readOnlyProofs: proofs.length, nodePeakRSS: peakRSS, database: name }));
    } finally { clearInterval(monitor); await client?.close(); }
});
