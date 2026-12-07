// Explicit TN-03B prerequisite experiment, not runtime wiring or allocator acceptance.
// No connection/writes occur without an exact fresh namespace and live identity checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { BSON, MongoClient, ObjectId } from 'mongodb';
import { CLIENT_OPTIONS, verifyDeployment } from '../integration-support/allocation-admin-isolation.mjs';
import { transactionNumberPrefix, wibPostingDate, formatTransactionNumber, recognizeTransactionNumber,
    validatePostingTimestamp, validateTransactionNumberCounter, nextTransactionNumberSequence }
    from '../../../packages/contracts/src/transaction-number.js';
import { TransactionNumberRepository, transactionNumberProbeSpec,
    initializeTransactionNumberCounters, assertTransactionNumberPrerequisites,
    createTransactionNumberRetryBudget, canRetryTransactionNumberConflict }
    from '../src/modules/transactions/transaction-number-repository.js';
import { MongoServerError } from 'mongodb';
import { runCounterTool } from '../scripts/transaction-number-counters.mjs';

const name = process.env.ZHR_TN03B_TEST_DATABASE;
if (process.env.NODE_ENV !== 'test' || !/^zhr_tn03b_test_[a-f0-9]{32}$/.test(name ?? '') ||
    process.env.ZHR_TN03B_WRITE_APPROVAL !== name ||
    ['MONGODB_URI', 'MONGODB_DATABASE', 'MONGODB_DB', 'NODE_OPTIONS'].some(key => process.env[key])) {
    throw Error('Explicit fresh isolated TN03B namespace required');
}
const local = path.resolve(import.meta.dirname, '../../../infra/m033b/.local');
const directory = path.join(local, name);
const allowed = ['_tn03b_ownership', 'financial_transactions', 'transaction_number_counters'];
const operationAt = new Date('2026-12-06T03:00:00.000Z');
const type = 'CASH_OUT';
const digest = value => createHash('sha256')
    .update(BSON.EJSON.stringify(value, null, 0, { relaxed: false })).digest('hex');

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

function probe(collection, session) {
    const prefix = transactionNumberPrefix(type);
    const day = wibPostingDate(operationAt).replaceAll('-', '');
    return collection.find({ transactionNo: {
        $gte: formatTransactionNumber(type, wibPostingDate(operationAt), 1),
        $lte: formatTransactionNumber(type, wibPostingDate(operationAt), 999999),
        $regex: `^${prefix}-${day}-[0-9]{6}$`
    } }, {
        ...(session ? { session } : {}),
        projection: { _id: 1, transactionNo: 1, type: 1, postedAt: 1 }, maxTimeMS: 5000
    }).hint('uq_financial_transaction_number').sort({ transactionNo: -1 }).limit(1);
}

function summarize(explain) {
    const stages = [];
    function visit(plan) {
        if (!plan || typeof plan !== 'object') return;
        if (typeof plan.stage === 'string') stages.push(plan.stage);
        for (const value of Object.values(plan)) if (value && typeof value === 'object') visit(value);
    }
    const winningPlan = explain.queryPlanner.winningPlan;
    visit(winningPlan);
    const stats = explain.executionStats;
    return { winningPlan, stages, COLLSCAN: stages.includes('COLLSCAN'), SORT: stages.includes('SORT'),
        nReturned: stats.nReturned, totalKeysExamined: stats.totalKeysExamined,
        totalDocsExamined: stats.totalDocsExamined, executionTimeMillis: stats.executionTimeMillis };
}

test('TN03B prerequisite: exact approved probe explain and bounded-work decision', async t => {
    const { client, config } = await connect();
    const db = client.db(name), transactions = db.collection('financial_transactions');
    const token = randomBytes(32).toString('hex');
    let owned = false, catalog;
    const evidence = { kind: 'TN03B_PROBE_PREREQUISITE_ONLY', databaseName: name,
        deploymentFingerprint: config.deployment.fingerprint, profiles: [], readOnlyChecks: [] };
    const databaseNames = async () => (await client.db('admin').admin()
        .listDatabases({ nameOnly: true })).databases.map(row => row.name).sort();
    const inventory = await databaseNames();
    const own = async () => {
        await verifyDeployment(client, config);
        assert.deepEqual((await db.listCollections({}, { nameOnly: false }).toArray())
            .map(row => [row.name, row.info.uuid.toString('hex')]).sort(), catalog);
        assert.deepEqual(await db.collection('_tn03b_ownership').findOne({ _id: 'OWNED' }),
            { _id: 'OWNED', token, kind: 'synthetic-number-probe-only', databaseName: name });
    };
    const fingerprint = async () => digest(await Promise.all(allowed.map(async collection =>
        [collection, await db.collection(collection).find({}).sort({ _id: 1 }).toArray()])));
    const record = number => ({ _id: new ObjectId(), transactionNo: number, type,
        postedAt: new Date(operationAt), status: 'POSTED', amount: 1 });
    try {
        assert.ok(!inventory.includes(name), 'Never adopt an existing database');
        // Exclusive reservation among cooperating TN03B runs; administrators remain trusted.
        await fs.mkdir(directory, { mode: 0o700 });
        assert.ok(!(await databaseNames()).includes(name), 'Recheck absence before first mutation');
        await db.createCollection('_tn03b_ownership');
        await db.collection('_tn03b_ownership').insertOne({ _id: 'OWNED', token,
            kind: 'synthetic-number-probe-only', databaseName: name });
        // Setup only: no production collection, index, writer, ledger or balance is touched.
        await db.createCollection('financial_transactions');
        await db.createCollection('transaction_number_counters');
        catalog = (await db.listCollections({}, { nameOnly: false }).toArray())
            .map(row => [row.name, row.info.uuid.toString('hex')]).sort();
        assert.deepEqual(catalog.map(([collection]) => collection), [...allowed].sort());
        owned = true;
        await own();
        await transactions.createIndex({ transactionNo: 1 },
            { name: 'uq_financial_transaction_number', unique: true });
        evidence.serverVersion = (await client.db('admin').command({ buildInfo: 1 })).version;
        const scenarios = [
            { name: 'empty', legacy: 0, short: false },
            { name: 'short-only', legacy: 0, short: true },
            { name: 'legacy-only-100', legacy: 100, short: false },
            { name: 'legacy-only-1000', legacy: 1000, short: false },
            { name: 'legacy-only-5000', legacy: 5000, short: false },
            { name: 'mixed-100', legacy: 100, short: true },
            { name: 'mixed-1000', legacy: 1000, short: true },
            { name: 'mixed-5000', legacy: 5000, short: true },
            { name: 'unrelated-5000', legacy: 0, short: true, unrelated: 5000 },
            { name: 'adversarial-1000', legacy: 0, short: true, malformed: 1000 }
        ];
        for (const scenario of scenarios) await t.test(scenario.name, async () => {
            await own();
            await transactions.deleteMany({});
            const fixtures = [];
            if (scenario.short) fixtures.push(record('CO-20261206-000001'));
            for (let n = 0; n < scenario.legacy; n++) {
                // Valid 32-uppercase-HEX suffix, including UUIDv4 version/variant positions.
                fixtures.push(record(`CO-20261206-50000000000040008000${n.toString(16).toUpperCase().padStart(12, '0')}`));
            }
            for (let n = 1; n <= (scenario.unrelated ?? 0); n++) {
                fixtures.push({ ...record(formatTransactionNumber('CASH_IN', '2026-12-05', n)), type: 'CASH_IN' });
            }
            for (let n = 0; n < (scenario.malformed ?? 0); n++) {
                fixtures.push(record(`CO-20261206-600000${String(n).padStart(4, '0')}`));
            }
            if (fixtures.length) await transactions.insertMany(fixtures);
            const before = await fingerprint();
            const result = summarize(await probe(transactions).explain('executionStats'));
            assert.equal(result.COLLSCAN, false);
            assert.equal(result.SORT, false);
            assert.equal(result.nReturned, scenario.short ? 1 : 0);
            const latencies = [];
            for (let sample = 0; sample < 3; sample++) {
                const start = performance.now();
                const rows = await probe(transactions).toArray();
                latencies.push(performance.now() - start);
                assert.equal(rows[0]?.transactionNo ?? null, scenario.short ? 'CO-20261206-000001' : null);
            }
            const after = await fingerprint();
            assert.equal(after, before, 'Probe/explain must not change counters or transaction fixtures');
            latencies.sort((a, b) => a - b);
            evidence.profiles.push({ ...scenario, fixtureCount: fixtures.length, ...result,
                latencySamples: 3, medianMs: latencies[1], observedUpperMs: latencies[2] });
            evidence.readOnlyChecks.push({ scenario: scenario.name, before, after });
        });
        await t.test('Query behaves the same in snapshot and unchanged BT transaction options', async () => {
            const before = await fingerprint();
            for (const options of [
                { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
                { readPreference: 'primary', writeConcern: { w: 'majority' } }
            ]) {
                const session = client.startSession();
                try {
                    await session.withTransaction(async () => {
                        const rows = await probe(transactions, session).toArray();
                        assert.equal(rows[0]?.transactionNo, 'CO-20261206-000001');
                    }, options);
                } finally { await session.endSession(); }
            }
            assert.equal(await fingerprint(), before);
            evidence.transactionalProbeOnly = true;
        });
        await t.test('Supported legacy data disproves constant bounded index work', () => {
            const small = evidence.profiles.find(row => row.name === 'legacy-only-100');
            const large = evidence.profiles.find(row => row.name === 'legacy-only-5000');
            assert.ok(large.totalKeysExamined >= 5000);
            assert.ok(large.totalKeysExamined > small.totalKeysExamined * 40);
            evidence.acceptance = 'BLOCKED_UNBOUNDED_NAMESPACE_INDEX_SCAN';
        });
        // Preserve all original scenarios/evidence above; remediation is a separate decision.
        await boundedRemediation({ t, client, db, transactions, evidence, own, fingerprint, record });
        const refreshCatalog = async () => {
            await verifyDeployment(client, config);
            assert.equal((await db.collection('_tn03b_ownership').findOne({ _id: 'OWNED' }))?.token, token);
            const rows = await db.listCollections({}, { nameOnly: false }).toArray();
            assert.ok(rows.every(row => allowed.includes(row.name)));
            catalog = rows.map(row => [row.name, row.info.uuid.toString('hex')]).sort();
        };
        await atomicRepositoryAcceptance({ t, client, db, transactions, evidence, own, fingerprint, refreshCatalog });
    } finally {
        try {
            if (owned) {
                await own();
                await db.dropDatabase(); // Only this exact fresh, marked, UUID-verified database.
                const after = await databaseNames();
                assert.ok(!after.includes(name));
                assert.deepEqual(after, inventory, 'Unrelated database inventory must be unchanged');
                evidence.cleanup = { ownedDatabaseRemoved: true, unrelatedInventoryUnchanged: true };
            } else evidence.cleanup = { ownedDatabaseRemoved: false, reason: 'Ownership not established; no destructive cleanup' };
            if (owned) await fs.writeFile(path.join(directory, 'completed.json'),
                JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        } finally { await client.close(); }
    }
    console.log('TN03B_PREREQUISITE_EVIDENCE ' + JSON.stringify(evidence));
});

// TN-03B-R1 experiment only. No runtime allocator, persistence or public HTTP mapping.
const MAX_INTEGRITY_CANDIDATES = 128;
class ProbeFailure extends Error {
    constructor(code, details = {}) { super(code); this.code = code; Object.assign(this, details); }
}
const probeFail = (code, details) => { throw new ProbeFailure(code, details); };
function boundedScope(transactionType = type, at = operationAt) {
    const postingDateWib = wibPostingDate(at);
    const prefix = transactionNumberPrefix(transactionType);
    const head = `${prefix}-${postingDateWib.replaceAll('-', '')}`;
    return { transactionType, postingDateWib, lower: head + '-', upper: head + '.' };
}
function boundedCursor(collection, scope, { session, signal, comment = 'tn03br1-probe', batchSize } = {}) {
    return collection.find({ transactionNo: { $gte: scope.lower, $lt: scope.upper } }, {
        projection: { _id: 1, transactionNo: 1, type: 1, postedAt: 1 }, maxTimeMS: 5000,
        ...(session ? { session } : {}), ...(signal ? { signal } : {}),
        ...(batchSize ? { batchSize } : {}), comment
    }).collation({ locale: 'simple' }).hint('uq_financial_transaction_number')
        .sort({ transactionNo: -1 }).limit(MAX_INTEGRITY_CANDIDATES + 1);
}
function indexStage(value) {
    if (!value || typeof value !== 'object') return null;
    if (value.stage === 'IXSCAN') return value;
    for (const child of Object.values(value)) {
        const found = indexStage(child);
        if (found) return found;
    }
    return null;
}
async function compatibleProbeIndex(db, collection, scope) {
    // Metadata reads/planner-only explain deliberately outside the financial session.
    const [metadata] = await db.listCollections({ name: 'financial_transactions' }, { nameOnly: false }).toArray();
    if (!metadata || metadata.type !== 'collection' || metadata.options?.capped ||
        metadata.options?.timeseries || metadata.options?.clusteredIndex ||
        metadata.options?.collation && metadata.options.collation.locale !== 'simple') {
        probeFail('INTEGRITY_PROBE_NOT_READY');
    }
    const spec = (await collection.listIndexes().toArray())
        .find(index => index.name === 'uq_financial_transaction_number');
    if (!spec || JSON.stringify(spec.key) !== '{"transactionNo":1}' || spec.unique !== true ||
        spec.sparse === true || spec.partialFilterExpression !== undefined || spec.hidden === true ||
        spec.expireAfterSeconds !== undefined || spec.collation && spec.collation.locale !== 'simple') {
        probeFail('INTEGRITY_PROBE_NOT_READY');
    }
    // listIndexes does not certify scalar/non-multikey data. Inspect actual planner metadata.
    const plan = await boundedCursor(collection, scope, { comment: 'tn03br1-metadata-only' }).explain('queryPlanner');
    const ix = indexStage(plan.queryPlanner.winningPlan);
    if (!ix || ix.indexName !== spec.name || ix.isMultiKey !== false ||
        !Array.isArray(ix.multiKeyPaths?.transactionNo) || ix.multiKeyPaths.transactionNo.length !== 0) {
        probeFail('INTEGRITY_PROBE_NOT_READY');
    }
}
function classifyCandidates(rows, scope) {
    if (!Array.isArray(rows) || rows.length > MAX_INTEGRITY_CANDIDATES + 1) {
        probeFail('INTEGRITY_PROBE_DATA_INVALID');
    }
    let previous = null, inspected = 0, skippedLegacy = 0;
    for (const row of rows.slice(0, MAX_INTEGRITY_CANDIDATES)) {
        inspected++;
        if (!row || Object.getPrototypeOf(row) !== Object.prototype ||
            JSON.stringify(Object.keys(row).sort()) !== '["_id","postedAt","transactionNo","type"]' ||
            !(row._id instanceof ObjectId) || typeof row.transactionNo !== 'string' ||
            row.type !== scope.transactionType || !row.transactionNo.startsWith(scope.lower) ||
            row.transactionNo >= scope.upper || previous !== null && previous <= row.transactionNo) {
            probeFail('INTEGRITY_PROBE_DATA_INVALID');
        }
        let recognized;
        try {
            recognized = recognizeTransactionNumber(row.transactionNo, scope.transactionType);
            validatePostingTimestamp(row.postedAt);
        } catch { probeFail('INTEGRITY_PROBE_DATA_INVALID'); }
        if (recognized.postingDateWib !== scope.postingDateWib) probeFail('INTEGRITY_PROBE_DATA_INVALID');
        previous = row.transactionNo;
        if (recognized.format === 'legacy') {
            // Historical generator/postedAt used separate clocks: date equality is not imposed.
            skippedLegacy++;
            continue;
        }
        if (wibPostingDate(row.postedAt) !== scope.postingDateWib) probeFail('INTEGRITY_PROBE_DATA_INVALID');
        return { status: 'HIGHEST_SHORT', sequence: recognized.sequence, inspected, skippedLegacy,
            rawCount: rows.length, sentinel: rows.length === MAX_INTEGRITY_CANDIDATES + 1 };
    }
    if (rows.length > MAX_INTEGRITY_CANDIDATES) {
        // Never classify, validate or promote the 129th candidate into the inspection budget.
        probeFail('INTEGRITY_PROBE_BUDGET_EXCEEDED', { inspected, rawCount: rows.length, skippedLegacy });
    }
    return { status: 'ABSENT', sequence: null, inspected, skippedLegacy,
        rawCount: rows.length, sentinel: false };
}
async function boundedProbe(db, collection, scope, options = {}) {
    await compatibleProbeIndex(db, collection, scope);
    const cursor = boundedCursor(collection, scope, options), rows = [];
    try {
        // The DB query itself is capped at129; this is not an unbounded fetch + application slice.
        for await (const row of cursor) {
            rows.push(row);
            if (rows.length === 1) await options.afterFirstCandidate?.(); // Explicit interruption fixture only.
        }
    } catch (error) {
        // No fallback or retry query. Financial unknown/transient handling remains out of scope.
        if (error.hasErrorLabel?.('UnknownTransactionCommitResult') ||
            error.hasErrorLabel?.('TransientTransactionError')) throw error;
        probeFail('INTEGRITY_PROBE_NOT_READY');
    } finally { await cursor.close(); }
    return classifyCandidates(rows, scope);
}
function compareCounter(counter, result, scope) {
    // Pure comparison demonstration, not allocation, write or reconstruction.
    if (result.status === 'INTEGRITY_PROBE_BUDGET_EXCEEDED') {
        probeFail('INTEGRITY_PROBE_BUDGET_EXCEEDED');
    }
    if (counter === null) {
        if (result.status !== 'ABSENT') probeFail('INTEGRITY_PROBE_DATA_INVALID');
        return 'FIRST_ELIGIBLE';
    }
    const validated = validateTransactionNumberCounter(counter, {
        transactionType: scope.transactionType, postingDateWib: scope.postingDateWib
    });
    if (result.status !== 'HIGHEST_SHORT' || validated.lastIssued !== result.sequence) {
        probeFail('INTEGRITY_PROBE_DATA_INVALID');
    }
    nextTransactionNumberSequence(validated.lastIssued); // Valid999999 produces the approved domain exhaustion.
    return 'INCREMENT_ELIGIBLE';
}

async function boundedRemediation({ t, client, db, transactions, evidence, own, fingerprint, record }) {
    const run = async (label, action) => {
        let passed = false;
        await t.test(label, async () => { await action(); passed = true; });
        if (!passed) throw Error('TN03B-R1 prerequisite failed; remediation acceptance withheld');
    };
    const remediation = evidence.remediation = { amendment: 'TN-02-A03', maxCandidates: 128, rawLimit: 129,
        profiles: [], readOnlyChecks: [], indexRejections: [], sessionChecks: [] };
    const scope = boundedScope();
    const short = (n, s = scope) => ({ ...record(formatTransactionNumber(s.transactionType, s.postingDateWib, n)),
        type: s.transactionType, postedAt: new Date(`${s.postingDateWib}T03:00:00.000Z`) });
    const legacy = (n, s = scope, six = '500000') => ({ ...record(
        `${transactionNumberPrefix(s.transactionType)}-${s.postingDateWib.replaceAll('-', '')}-` +
        `${six}00000040008000${n.toString(16).toUpperCase().padStart(12, '0')}`), type: s.transactionType });
    const legacies = (n, s = scope, six) => Array.from({ length: n }, (_, i) => legacy(i, s, six));
    const scenarios = [
        { name: 'r1-empty', rows: [], expected: 'ABSENT' },
        { name: 'r1-one-short', rows: [short(1)], expected: 'HIGHEST_SHORT', sequence: 1 },
        { name: 'r1-multiple-short', rows: [short(1), short(77), short(999999)], expected: 'HIGHEST_SHORT', sequence: 999999 },
        ...[3, 127, 128, 129, 130, 1000, 5000].map(n => ({ name: `r1-legacy-${n}`, rows: legacies(n),
            expected: n <= 128 ? 'ABSENT' : 'INTEGRITY_PROBE_BUDGET_EXCEEDED' })),
        { name: 'r1-mixed-5000', rows: [...legacies(5000), short(1)], expected: 'INTEGRITY_PROBE_BUDGET_EXCEEDED' },
        { name: 'r1-unrelated-5000', rows: [short(1), ...Array.from({ length: 5000 }, (_, i) =>
            short(i + 1, boundedScope('CASH_IN', new Date('2026-12-05T03:00:00Z'))))], expected: 'HIGHEST_SHORT', sequence: 1 },
        { name: 'r1-short-only-5000', rows: Array.from({ length: 5000 }, (_, i) => short(i + 1)),
            expected: 'HIGHEST_SHORT', sequence: 5000 },
        { name: 'r1-short-first-mixed-5000', rows: [...legacies(5000), short(900000)], expected: 'HIGHEST_SHORT', sequence: 900000 },
        { name: 'r1-short-at-128-with-sentinel', rows: [...legacies(127), short(1), legacy(0, scope, '000000')],
            expected: 'HIGHEST_SHORT', sequence: 1, inspected: 128 },
        { name: 'r1-short-at-129', rows: [...legacies(128), short(1)], expected: 'INTEGRITY_PROBE_BUDGET_EXCEEDED' },
        { name: 'r1-shared-six-characters', rows: [legacy(1, scope, '123456'), short(123456)],
            expected: 'HIGHEST_SHORT', sequence: 123456, inspected: 2 },
        { name: 'r1-numeric-hex', rows: [legacy(1, scope, '000000'), legacy(2, scope, '900000'), short(1)],
            expected: 'HIGHEST_SHORT', sequence: 1, inspected: 2 },
        { name: 'r1-alphabetic-hex', rows: [legacy(1, scope, 'ABCDEF'), legacy(2, scope, 'FFFFFF'), short(1)],
            expected: 'HIGHEST_SHORT', sequence: 1, inspected: 3 },
        { name: 'r1-AR-legacy-RA-short', scope: boundedScope('ALLOCATION_REALLOCATION'), rows: [
            short(1, boundedScope('ALLOCATION_REALLOCATION')),
            ...legacies(5000).map(row => ({ ...row, type: 'ALLOCATION_REALLOCATION', transactionNo: row.transactionNo.replace(/^CO-/, 'AR-') }))
        ], expected: 'HIGHEST_SHORT', sequence: 1 },
        ...['CASH_IN_REVERSAL', 'CASH_OUT_REVERSAL'].map(type => {
            const s = boundedScope(type);
            return { name: `r1-${transactionNumberPrefix(type)}`, scope: s, rows: [legacy(1, s), short(1, s)],
                expected: 'HIGHEST_SHORT', sequence: 1 };
        }),
        { name: 'r1-adjacent-days', rows: [short(1), short(2, boundedScope(type, new Date('2026-12-05T03:00:00Z'))),
            short(3, boundedScope(type, new Date('2026-12-07T03:00:00Z')))], expected: 'HIGHEST_SHORT', sequence: 1 },
        { name: 'r1-adjacent-prefixes', scope: boundedScope('CASH_IN'), rows: [short(1, boundedScope('CASH_IN')),
            short(2, boundedScope('CASH_IN_REVERSAL')), short(3, boundedScope('CASH_OUT'))], expected: 'HIGHEST_SHORT', sequence: 1 },
        { name: 'r1-malformed-in-range', rows: [{ ...short(1), transactionNo: scope.lower + 'Z' }], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-zero-short', rows: [{ ...short(1), transactionNo: scope.lower + '000000' }], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-seven-digit-short', rows: [{ ...short(1), transactionNo: scope.lower + '1000000' }], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-trailing-newline', rows: [{ ...short(1), transactionNo: scope.lower + '999999\n' }], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-lowercase-legacy', rows: [{ ...legacy(1), transactionNo: scope.lower + 'abcdef'.repeat(5) + 'ab' }], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-wrong-type', rows: [{ ...short(1), type: 'CASH_IN' }], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-missing-type', rows: [(({ type, ...rest }) => rest)(short(1))], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-invalid-id', rows: [{ ...short(1), _id: 'not-an-objectid' }], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-invalid-postedAt', rows: [{ ...short(1), postedAt: '2026-12-06' }], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-mismatched-short-postedAt', rows: [{ ...short(1), postedAt: new Date('2026-12-07T03:00:00Z') }], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-legacy-postedAt-different-day-permitted', rows: [{ ...legacy(1), postedAt: new Date('2026-12-07T03:00:00Z') }], expected: 'ABSENT' },
        { name: 'r1-legacy-wrong-type', rows: [{ ...legacy(1), type: 'CASH_IN' }], expected: 'INTEGRITY_PROBE_DATA_INVALID' },
        { name: 'r1-lower-corruption-unexamined', rows: [short(999999), { ...short(1), type: 'CASH_IN' }],
            expected: 'HIGHEST_SHORT', sequence: 999999, inspected: 1 },
        { name: 'r1-malformed-sentinel-not-inspected', rows: [...legacies(128), { ...short(1), type: 'CASH_IN' }],
            expected: 'INTEGRITY_PROBE_BUDGET_EXCEEDED' }
    ];
    const commandLog = [];
    const onCommand = event => {
        if (event.databaseName !== name) return;
        commandLog.push({ name: event.commandName, comment: event.command.comment,
            session: event.command.lsid ? digest(event.command.lsid) : null,
            limit: event.command.limit, filter: event.command.filter,
            readConcern: event.command.readConcern, startTransaction: event.command.startTransaction });
    };
    client.on('commandStarted', onCommand);
    const reset = async rows => { await own(); await transactions.deleteMany({}); if (rows.length) await transactions.insertMany(rows); };
    const outcome = async s => {
        try { return await boundedProbe(db, transactions, s); }
        catch (error) {
            if (!(error instanceof ProbeFailure)) throw error;
            return { status: error.code, inspected: error.inspected, rawCount: error.rawCount };
        }
    };
    try {
        for (const scenario of scenarios) await run(scenario.name, async () => {
            const s = scenario.scope ?? scope;
            await reset(scenario.rows);
            const before = await fingerprint();
            await compatibleProbeIndex(db, transactions, s);
            const stats = summarize(await boundedCursor(transactions, s).explain('executionStats'));
            assert.equal(stats.COLLSCAN, false); assert.equal(stats.SORT, false);
            assert.ok(stats.totalKeysExamined <= 130, 'At most129 raw keys plus one boundary key');
            assert.ok(stats.totalDocsExamined <= 129);
            assert.ok(stats.nReturned <= 129);
            const result = await outcome(s);
            assert.equal(result.status, scenario.expected);
            if (scenario.sequence !== undefined) assert.equal(result.sequence, scenario.sequence);
            if (scenario.inspected !== undefined) assert.equal(result.inspected, scenario.inspected);
            if (result.inspected !== undefined) assert.ok(result.inspected <= 128);
            const after = await fingerprint(); assert.equal(after, before);
            remediation.profiles.push({ name: scenario.name, fixtureCount: scenario.rows.length,
                scope: s, ...stats, result });
            remediation.readOnlyChecks.push({ name: scenario.name, before, after });
        });
        await run('r1-complete counter comparison rules without persistence', async () => {
            const absent = { status: 'ABSENT', sequence: null };
            const highest = n => ({ status: 'HIGHEST_SHORT', sequence: n });
            const counter = n => ({ _id: `${type}:${scope.postingDateWib}`, transactionType: type,
                postingDateWib: scope.postingDateWib, lastIssued: n });
            assert.equal(compareCounter(null, absent, scope), 'FIRST_ELIGIBLE');
            assert.equal(compareCounter(counter(15), highest(15), scope), 'INCREMENT_ELIGIBLE');
            for (const [c, result] of [[null, highest(15)], [counter(14), highest(15)],
                [counter(16), highest(15)], [counter(15), absent]]) {
                assert.throws(() => compareCounter(c, result, scope), { code: 'INTEGRITY_PROBE_DATA_INVALID' });
            }
            assert.throws(() => compareCounter(counter(999999), highest(999999), scope),
                { code: 'TRANSACTION_NUMBER_EXHAUSTED' });
            assert.throws(() => compareCounter(counter(0), highest(1), scope), { code: 'TRANSACTION_NUMBER_INVALID' });
            assert.throws(() => compareCounter(null, { status: 'INTEGRITY_PROBE_BUDGET_EXCEEDED' }, scope),
                { code: 'INTEGRITY_PROBE_BUDGET_EXCEEDED' });
        });
        await run('r1-sentinel cannot be promoted or inspected', () => {
            const prefix = legacies(128).map(({ status, amount, ...row }) => row);
            // The129th getter must not run even when its shape is corrupt.
            const sentinel = Object.defineProperty({}, 'transactionNo', { get() { throw Error('sentinel inspected'); } });
            assert.throws(() => classifyCandidates([...prefix.reverse(), sentinel], scope),
                { code: 'INTEGRITY_PROBE_BUDGET_EXCEEDED', inspected: 128, rawCount: 129 });
        });
        for (const [label, options, key] of [
            ['missing', null, { transactionNo: 1 }], ['nonunique', {}, { transactionNo: 1 }],
            ['wrong-key', { unique: true }, { transactionNo: -1 }],
            ['sparse', { unique: true, sparse: true }, { transactionNo: 1 }],
            ['partial', { unique: true, partialFilterExpression: { type: 'CASH_OUT' } }, { transactionNo: 1 }],
            ['hidden', { unique: true, hidden: true }, { transactionNo: 1 }],
            ['collation', { unique: true, collation: { locale: 'en', strength: 2 } }, { transactionNo: 1 }]
        ]) await run(`r1-index-${label}-rejected`, async () => {
            await reset([]); await own(); await transactions.dropIndex('uq_financial_transaction_number');
            try {
                if (options) await transactions.createIndex(key, { name: 'uq_financial_transaction_number', ...options });
                const before = await fingerprint(), start = commandLog.length;
                await assert.rejects(() => boundedProbe(db, transactions, scope), { code: 'INTEGRITY_PROBE_NOT_READY' });
                assert.equal(commandLog.slice(start).filter(c => c.name === 'find').length, 0);
                assert.equal(await fingerprint(), before);
                remediation.indexRejections.push(label);
            } finally {
                await own();
                if (options) await transactions.dropIndex('uq_financial_transaction_number');
                await transactions.createIndex({ transactionNo: 1 }, { name: 'uq_financial_transaction_number', unique: true });
            }
        });
        await run('r1-unexpected-array-and-sticky-multikey-rejected', async () => {
            await reset([{ ...short(1), transactionNo: [scope.lower + '900001', scope.lower + '900002'] }]);
            const plan = await boundedCursor(transactions, scope).explain('queryPlanner');
            assert.equal(indexStage(plan.queryPlanner.winningPlan).isMultiKey, true);
            const start = commandLog.length, before = await fingerprint();
            await assert.rejects(() => boundedProbe(db, transactions, scope), { code: 'INTEGRITY_PROBE_NOT_READY' });
            assert.equal(commandLog.slice(start).filter(c => c.name === 'find' && c.comment === 'tn03br1-probe').length, 0);
            assert.equal(await fingerprint(), before);
            // Metadata can remain multikey after the bad array is removed. Never silently accept it.
            await reset([short(1)]);
            await assert.rejects(() => boundedProbe(db, transactions, scope), { code: 'INTEGRITY_PROBE_NOT_READY' });
            await own(); await transactions.dropIndex('uq_financial_transaction_number');
            await transactions.createIndex({ transactionNo: 1 }, { name: 'uq_financial_transaction_number', unique: true });
            remediation.indexRejections.push('multikey-including-after-array-removal');
        });
        await run('r1-client interruption after actual first batch is not absence', async () => {
            await reset(legacies(130));
            const before = await fingerprint(), controller = new AbortController(), start = commandLog.length;
            await assert.rejects(() => boundedProbe(db, transactions, scope, { signal: controller.signal,
                batchSize: 1, comment: 'tn03br1-interrupt',
                afterFirstCandidate: () => controller.abort(new Error('OWNED_TEST_INTERRUPT'))
            }), { code: 'INTEGRITY_PROBE_NOT_READY' });
            assert.equal(commandLog.slice(start).filter(c => c.name === 'find' && c.comment === 'tn03br1-interrupt').length, 1);
            assert.equal(await fingerprint(), before);
            remediation.interruption = 'Controlled client AbortSignal after actual first batch; not natural server timeout/failover';
        });
        for (const [label, options] of [
            ['snapshot', { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }],
            ['BT-unchanged', { readPreference: 'primary', writeConcern: { w: 'majority' } }]
        ]) for (const [suffix, fixtures, expected] of [
            ['highest', [short(3), short(15)], 'HIGHEST_SHORT'],
            ['budget', [...legacies(5000), short(1)], 'INTEGRITY_PROBE_BUDGET_EXCEEDED']
        ]) await run(`r1-session-${label}-${suffix}`, async () => {
            await reset(fixtures);
            const before = await fingerprint(), session = client.startSession(), start = commandLog.length;
            const comment = `tn03br1-session-${label}-${suffix}`;
            try {
                await session.withTransaction(async () => {
                    if (expected === 'HIGHEST_SHORT') {
                        assert.equal((await boundedProbe(db, transactions, scope, { session, comment })).sequence, 15);
                    } else await assert.rejects(() => boundedProbe(db, transactions, scope, { session, comment }), { code: expected });
                }, options);
                const find = commandLog.slice(start).filter(c => c.name === 'find' && c.comment === comment);
                assert.equal(find.length, 1, 'One capped actual query; no fallback or retry scan');
                assert.equal(find[0].session, digest(session.id));
                assert.equal(find[0].limit, 129);
                assert.deepEqual(find[0].filter, { transactionNo: { $gte: scope.lower, $lt: scope.upper } });
                if (label === 'snapshot') assert.equal(find[0].readConcern.level, 'snapshot');
                else assert.equal(find[0].readConcern, undefined);
                assert.ok(!commandLog.slice(start).some(c => ['insert', 'update', 'delete', 'create', 'createIndexes', 'findAndModify'].includes(c.name)));
                assert.equal(await fingerprint(), before);
                remediation.sessionChecks.push({ label, suffix, expected, sessionMatched: true,
                    actualReadConcern: find[0].readConcern ?? null, findCount: find.length, limit: 129, readOnly: true });
            } finally { await session.endSession(); }
        });
        for (const scenarioName of ['r1-one-short', 'r1-legacy-128', 'r1-mixed-5000', 'r1-short-first-mixed-5000', 'r1-short-only-5000']) {
            await run(`r1-latency-compare-${scenarioName}`, async () => {
                const s = scenarios.find(row => row.name === scenarioName);
                await reset(s.rows);
                const before = await fingerprint();
                const durations = { original: [], bounded: [] };
                for (let round = 0; round < 5; round++) {
                    // Alternate query order; repetitions are explicit measurements, not runtime retry.
                    for (const variant of round % 2 ? ['bounded', 'original'] : ['original', 'bounded']) {
                        const start = performance.now();
                        if (variant === 'original') await probe(transactions).toArray();
                        else assert.equal((await outcome(scope)).status, s.expected);
                        durations[variant].push(performance.now() - start);
                    }
                }
                assert.equal(await fingerprint(), before);
                remediation.timings ??= [];
                remediation.timings.push({ name: scenarioName, fixtureCount: s.rows.length, samplesPerVariant: 5,
                    includesBoundedMetadataPreflight: true, ...Object.fromEntries(Object.entries(durations).map(([key, values]) => {
                        values.sort((a, b) => a - b);
                        return [key, { medianMs: values[2], observedUpperMs: values[4] }];
                    })) });
            });
        }
        remediation.maximumKeysExamined = Math.max(...remediation.profiles.map(p => p.totalKeysExamined));
        remediation.maximumDocsExamined = Math.max(...remediation.profiles.map(p => p.totalDocsExamined));
        remediation.acceptance = 'READY_FOR_TN03B_ALLOCATOR_REVIEW_ONLY';
    } finally { client.off('commandStarted', onCommand); }
}

// TN-03B-R2 actual repository acceptance. Synthetic records only, never runtime financial writers.
async function atomicRepositoryAcceptance({ t, client, db, transactions, evidence, own, fingerprint, refreshCatalog }) {
    const result = evidence.repository = { tests: [], bson: [], plans: [], timings: [], faultInjections: [], readOnlyChecks: [] };
    const counters = db.collection('transaction_number_counters');
    const repo = new TransactionNumberRepository({ client, databaseName: name });
    const snapshot = { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } };
    const bt = { readPreference: 'primary', writeConcern: { w: 'majority' } };
    const commands = [], failures = [];
    const started = event => {
        if (event.databaseName !== name && event.commandName !== 'commitTransaction') return;
        const c = event.command;
        commands.push({ name: event.commandName, collection: c.find ?? c.insert ?? c.findAndModify,
            comment: c.comment, session: c.lsid ? digest(c.lsid) : null, transactional: c.autocommit === false,
            filter: c.filter, limit: c.limit, sort: c.sort instanceof Map ? Object.fromEntries(c.sort) : c.sort,
            hint: c.hint, collation: c.collation,
            maxTimeMS: c.maxTimeMS, readConcern: c.readConcern });
    };
    const failed = event => { if (event.databaseName === name) failures.push({ name: event.commandName,
        code: event.failure.code, labels: event.failure.errorLabels ?? [] }); };
    client.on('commandStarted', started); client.on('commandFailed', failed);
    const run = async (label, action) => {
        let passed = false;
        await t.test(label, async () => { await action(); passed = true; result.tests.push(label); });
        if (!passed) throw Error('TN03B-R2 actual repository acceptance failed');
    };
    const reset = async () => { await own(); await counters.deleteMany({}); await transactions.deleteMany({}); };
    const day = wibPostingDate(operationAt);
    const doc = (type, n, at = operationAt) => ({ _id: new ObjectId(), transactionNo: formatTransactionNumber(type, wibPostingDate(at), n),
        type, postedAt: new Date(at), status: 'POSTED', amount: 1 });
    const counter = (type, n, at = operationAt) => ({ _id: transactionNumberProbeSpec({ transactionType: type, operationAt: at }).scope.namespace,
        transactionType: type, postingDateWib: wibPostingDate(at), lastIssued: n });
    const seed = async (type, n, at = operationAt) => {
        await own(); await counters.insertOne(counter(type, n, at)); await transactions.insertOne(doc(type, n, at));
    };
    const legacy = (i, type = 'CASH_OUT', six = '500000') => ({ _id: new ObjectId(),
        transactionNo: `${transactionNumberPrefix(type)}-20261206-${six}00000040008000${i.toString(16).toUpperCase().padStart(12, '0')}`,
        type, postedAt: new Date(operationAt), status: 'POSTED', amount: 1 });
    const post = async (types = ['CASH_OUT'], { at = operationAt, options = snapshot, afterAllocate, afterInsert,
        beforeCommit, customSession, budget = createTransactionNumberRetryBudget() } = {}) => {
        const ordered = [...types].sort(), ids = ordered.map(() => new ObjectId());
        const session = customSession ?? client.startSession(); let callbacks = 0, attempts = 0;
        try {
            for (;;) {
                attempts = budget.beginAttempt();
                try {
                    const numbers = await session.withTransaction(async () => {
                        budget.assertAdmission(); callbacks++;
                        const candidates = [];
                        for (let i = 0; i < ordered.length; i++) {
                            budget.assertAdmission();
                            const number = await repo.allocate({ transactionType: ordered[i], operationAt: at, session });
                            candidates.push(number);
                            await afterAllocate?.({ i, number, session, candidates });
                            await transactions.insertOne({ ...doc(ordered[i], 1, at), _id: ids[i], transactionNo: number }, { session });
                            await afterInsert?.({ i, number, session, candidates });
                        }
                        await beforeCommit?.({ session, candidates });
                        return candidates;
                    }, options);
                    return { numbers, callbacks, attempts };
                } catch (error) { if (!canRetryTransactionNumberConflict(error, session)) throw error; }
            }
        } finally { if (!customSession) await session.endSession(); }
    };
    const unchanged = async (label, action, code) => {
        const before = await fingerprint(); await assert.rejects(action, error => code === undefined || error.code === code);
        const after = await fingerprint(); assert.equal(after, before); result.readOnlyChecks.push({ label, before, after });
    };
    try {
        await run('r2-readiness and repeated initialization preserve counters and transactions', async () => {
            await reset(); const before = await fingerprint();
            await assertTransactionNumberPrerequisites(db); await initializeTransactionNumberCounters(db);
            await initializeTransactionNumberCounters(db); assert.equal(await fingerprint(), before);
            assert.equal(await counters.countDocuments({}), 0);
            assert.equal((await counters.listIndexes().toArray()).length, 1);
            await assert.rejects(() => counters.insertMany([counter('CASH_OUT', 1), counter('CASH_OUT', 1)]), e => e.code === 11000);
            await reset();
        });
        await run('r2-missing collection rejects allocation without implicit creation; explicit init enables posting', async () => {
            await reset(); await own(); await counters.drop(); await refreshCatalog();
            await unchanged('missing-collection', () => post(), 'TRANSACTION_NUMBER_NOT_READY');
            assert.equal((await db.listCollections({ name: 'transaction_number_counters' }).toArray()).length, 0);
            await own(); await initializeTransactionNumberCounters(db); await refreshCatalog();
            assert.equal(await counters.countDocuments({}), 0);
            assert.deepEqual((await post()).numbers, ['CO-20261206-000001']);
        });
        await run('r2-unsupported counter collection options fail closed without repair', async () => {
            await reset(); await own(); await counters.drop();
            await db.createCollection('transaction_number_counters', { capped: true, size: 65536 }); await refreshCatalog();
            await unchanged('capped', () => post(), 'TRANSACTION_NUMBER_NOT_READY');
            await assert.rejects(() => initializeTransactionNumberCounters(db), { code: 'TRANSACTION_NUMBER_NOT_READY' });
            await own(); await counters.drop(); await db.createCollection('transaction_number_counters'); await refreshCatalog();
        });
        for (const transactionType of ['CASH_IN', 'CASH_OUT', 'BOOK_TRANSFER', 'ALLOCATION_REALLOCATION', 'CASH_IN_REVERSAL', 'CASH_OUT_REVERSAL']) {
            await run(`r2-first and next ${transactionType}; actual repository commands and explain`, async () => {
                await reset(); const start = commands.length;
                const first = await post([transactionType]); const second = await post([transactionType]);
                assert.equal(recognizeTransactionNumber(first.numbers[0], transactionType).sequence, 1);
                assert.equal(recognizeTransactionNumber(second.numbers[0], transactionType).sequence, 2);
                assert.equal((await counters.findOne(counter(transactionType, 2))).lastIssued, 2);
                const spec = transactionNumberProbeSpec({ transactionType, operationAt });
                const actual = commands.slice(start).filter(c => c.name === 'find' && c.comment === 'transaction-number-integrity');
                assert.equal(actual.length, 2);
                for (const c of actual) {
                    assert.equal(c.transactional, true); assert.deepEqual(c.filter, spec.filter);
                    assert.equal(c.limit, 129); assert.deepEqual(c.sort, spec.sort); assert.equal(c.hint, spec.hint);
                    assert.deepEqual(c.collation, spec.collation); assert.equal(c.maxTimeMS, 5000);
                }
                const stats = summarize(await transactions.find(spec.filter, { projection: spec.projection, maxTimeMS: spec.maxTimeMS })
                    .collation(spec.collation).hint(spec.hint).sort(spec.sort).limit(spec.limit).explain('executionStats'));
                assert.equal(stats.COLLSCAN, false); assert.equal(stats.SORT, false);
                assert.ok(stats.totalKeysExamined <= 130); assert.ok(stats.totalDocsExamined <= 129);
                result.plans.push({ transactionType, ...stats });
            });
        }
        await run('r2-WIB boundary, effective-date independence and stable supplied timestamp', async () => {
            await reset();
            const before = new Date('2026-12-05T16:59:59.999Z'), after = new Date('2026-12-05T17:00:00Z');
            assert.deepEqual((await post(['CASH_OUT'], { at: before })).numbers, ['CO-20261205-000001']);
            assert.deepEqual((await post(['CASH_OUT'], { at: after })).numbers, ['CO-20261206-000001']);
            const latest = await transactions.findOne({ transactionNo: 'CO-20261206-000001' });
            assert.equal(latest.postedAt.toISOString(), after.toISOString());
            assert.equal(await counters.countDocuments({}), 2);
        });
        const bsonCases = [
            ['Number', 1, true], ['Int32', new BSON.Int32(1), true], ['Long-safe', BSON.Long.fromNumber(1), true],
            ['Double-integer', new BSON.Double(1), true], ['digits-string', '1', false], ['fraction', new BSON.Double(1.5), false],
            ['Long-unsafe', BSON.Long.fromString('9007199254740992'), false], ['Double-unsafe', new BSON.Double(9007199254740992), false],
            ['Decimal128-integer-wrapper', BSON.Decimal128.fromString('1'), false], ['null', null, false], ['zero', 0, false],
            ['negative', -1, false], ['NaN', new BSON.Double(NaN), false], ['Infinity', new BSON.Double(Infinity), false]
        ];
        for (const [label, value, valid] of bsonCases) await run(`r2-BSON-${label}`, async () => {
            await reset(); await own(); await counters.insertOne({ ...counter('CASH_OUT', 1), lastIssued: value });
            await transactions.insertOne(doc('CASH_OUT', 1));
            const actual = (await counters.findOne({ _id: 'CASH_OUT:' + day })).lastIssued;
            result.bson.push({ label, deserializedType: typeof actual, bsonType: actual?._bsontype ?? null, accepted: valid });
            if (valid) assert.deepEqual((await post()).numbers, ['CO-20261206-000002']);
            else await unchanged(label, () => post(), 'TRANSACTION_NUMBER_DATA_INVALID');
        });
        for (const [label, mutate] of [
            ['missing-field', c => { delete c.lastIssued; }], ['additional-field', c => { c.extra = true; }],
            ['wrong-type', c => { c.transactionType = 'CASH_IN'; }], ['wrong-date', c => { c.postingDateWib = '2026-12-05'; }],
            ['malformed-date', c => { c.postingDateWib = '2026-02-30'; }], ['nonstring-id', c => { c._id = new ObjectId(); }],
            ['other-string-id', c => { c._id = 'wrong'; }]
        ]) await run(`r2-counter-${label}`, async () => {
            await reset(); const c = counter('CASH_OUT', 1); mutate(c);
            await counters.insertOne(c); await transactions.insertOne(doc('CASH_OUT', 1));
            await unchanged(label, () => post(), 'TRANSACTION_NUMBER_DATA_INVALID');
        });
        for (const [label, c, tip] of [['missing', null, 1], ['behind', 1, 2], ['ahead', 2, 1], ['no-tip', 1, null]]) {
            await run(`r2-consistency-${label}`, async () => {
                await reset(); if (c !== null) await counters.insertOne(counter('CASH_OUT', c));
                if (tip !== null) await transactions.insertOne(doc('CASH_OUT', tip));
                await unchanged(label, () => post(), 'TRANSACTION_NUMBER_DATA_INVALID');
            });
        }
        await run('r2-999998 to999999 then exhaustion rejects without sequence consumption', async () => {
            await reset(); await seed('CASH_OUT', 999998); // Deliberate sparse tip fixture, not reconstructed history.
            assert.deepEqual((await post()).numbers, ['CO-20261206-999999']);
            await unchanged('exhaustion', () => post(), 'TRANSACTION_NUMBER_EXHAUSTED');
        });
        for (const n of [128, 129, 5000]) await run(`r2-legacy-only-${n} actual allocator budget`, async () => {
            await reset(); await transactions.insertMany(Array.from({ length: n }, (_, i) => legacy(i)));
            if (n === 128) assert.deepEqual((await post()).numbers, ['CO-20261206-000001']);
            else await unchanged('legacy-budget-' + n, () => post(), 'INTEGRITY_PROBE_BUDGET_EXCEEDED');
        });
        for (const n of [127, 128]) await run(`r2-short at position${n + 1} actual allocator`, async () => {
            await reset(); await seed('CASH_OUT', 1);
            await transactions.insertMany(Array.from({ length: n }, (_, i) => legacy(i)));
            if (n === 127) assert.deepEqual((await post()).numbers, ['CO-20261206-000002']);
            else await unchanged('short129', () => post(), 'INTEGRITY_PROBE_BUDGET_EXCEEDED');
        });
        await run('r2-large short-only namespace remains bounded and allocates highest+1 from counter', async () => {
            await reset(); await counters.insertOne(counter('CASH_OUT', 5000));
            await transactions.insertMany(Array.from({ length: 5000 }, (_, i) => doc('CASH_OUT', i + 1)));
            assert.deepEqual((await post()).numbers, ['CO-20261206-005001']);
        });
        for (const [label, extra] of [['wrong-type', { type: 'CASH_IN' }], ['wrong-postedAt', { postedAt: new Date('2026-12-07') }],
            ['malformed-number', { transactionNo: 'CO-20261206-Z' }]]) await run(`r2-inspected-candidate-${label}`, async () => {
            await reset(); await transactions.insertOne({ ...doc('CASH_OUT', 1), ...extra });
            await unchanged(label, () => post(), 'TRANSACTION_NUMBER_DATA_INVALID');
        });
        for (const label of ['missing-index', 'nonunique-index', 'extra-counter-index', 'sticky-multikey']) await run(`r2-readiness-${label}`, async () => {
            await reset(); await own();
            try {
                if (label.includes('index') && label !== 'extra-counter-index') {
                    await transactions.dropIndex('uq_financial_transaction_number');
                    if (label === 'nonunique-index') await transactions.createIndex({ transactionNo: 1 }, { name: 'uq_financial_transaction_number' });
                } else if (label === 'extra-counter-index') {
                    await counters.createIndex({ lastIssued: 1 }, { name: 'fixture-extra' });
                } else {
                    await transactions.insertOne({ ...doc('CASH_OUT', 1), transactionNo: ['CO-20261206-000001', 'CO-20261206-000002'] });
                    await transactions.deleteMany({});
                }
                await unchanged(label, () => post(), 'TRANSACTION_NUMBER_NOT_READY');
            } finally {
                await own();
                if (label === 'extra-counter-index') await counters.dropIndex('fixture-extra');
                else {
                    if (label !== 'missing-index') await transactions.dropIndex('uq_financial_transaction_number');
                    await transactions.createIndex({ transactionNo: 1 }, { name: 'uq_financial_transaction_number', unique: true });
                }
            }
        });
        for (const [label, options] of [['snapshot', snapshot], ['BT-unchanged', bt]]) {
            for (const existing of [false, true]) await run(`r2-real concurrent ${existing ? 'existing' : 'first'} namespace ${label}`, async () => {
                await reset(); if (existing) await seed('CASH_OUT', 1);
                const read = repo.counters.findOne.bind(repo.counters); let arrivals = 0, release;
                const gate = new Promise(resolve => { release = resolve; });
                repo.counters.findOne = async (...args) => { const found = await read(...args);
                    if (arrivals < 4) { if (++arrivals === 4) release(); await gate; } return found; };
                const beforeFailures = failures.length;
                try {
                    const posts = await Promise.all(Array.from({ length: 4 }, () => post(['CASH_OUT'], { options })));
                    const numbers = posts.flatMap(r => r.numbers);
                    assert.equal(new Set(numbers).size, 4);
                    assert.equal(await counters.countDocuments({}), 1);
                    assert.equal((await counters.findOne({ _id: 'CASH_OUT:' + day })).lastIssued, existing ? 5 : 4);
                    assert.equal(await transactions.countDocuments({}), existing ? 5 : 4);
                    result.concurrency ??= []; result.concurrency.push({ label, existing, concurrency: 4,
                        callbacks: posts.map(p => p.callbacks), attempts: posts.map(p => p.attempts),
                        actualMongoFailures: failures.slice(beforeFailures) });
                } finally { repo.counters.findOne = read; }
            });
        }
        await run('r2-concurrent independent types and dates', async () => {
            await reset(); const outputs = await Promise.all([
                post(['CASH_IN']), post(['CASH_OUT']), post(['CASH_OUT'], { at: new Date('2026-12-07T03:00:00Z') }), post(['BOOK_TRANSFER'])
            ]);
            assert.equal(new Set(outputs.flatMap(p => p.numbers)).size, 4); assert.equal(await counters.countDocuments({}), 4);
        });
        for (const [label, hook] of [['after-allocation', 'afterAllocate'], ['after-insert', 'afterInsert'], ['before-commit', 'beforeCommit']]) {
            for (const existing of [false, true]) await run(`r2-rollback-${label}-${existing ? 'existing' : 'first'}`, async () => {
                await reset(); if (existing) await seed('CASH_OUT', 1);
                await unchanged(label, () => post(['CASH_OUT'], { [hook]: async () => { throw Error('Injected definite failure'); } }));
            });
        }
        await run('r2-real global number duplicate rolls counter and record back; no broad retry', async () => {
            await reset(); await seed('CASH_OUT', 1); let callbacks = 0;
            await unchanged('duplicate-global-number', () => post(['CASH_OUT'], { afterAllocate: async ({ session }) => {
                callbacks++; await transactions.insertOne(doc('CASH_OUT', 1), { session });
            } }), 11000);
            assert.equal(callbacks, 1);
        });
        await run('r2-identified initialization conflict gets bounded whole-transaction retry only after abort', async () => {
            await reset(); const insert = repo.counters.insertOne.bind(repo.counters); let calls = 0;
            repo.counters.insertOne = async (...args) => { if (++calls === 1) throw new MongoServerError({ code: 11000,
                keyPattern: { _id: 1 }, keyValue: { _id: 'CASH_OUT:' + day } }); return insert(...args); };
            try { const posted = await post(); assert.equal(posted.attempts, 2); assert.equal(await counters.countDocuments({}), 1); }
            finally { repo.counters.insertOne = insert; }
            result.faultInjections.push('Typed initial _id duplicate injected once; actual transaction abort and fresh successful transaction');
        });
        await run('r2-bounded counter conflict attempts stop at3 without writes', async () => {
            await reset(); const insert = repo.counters.insertOne.bind(repo.counters); let calls = 0;
            repo.counters.insertOne = async () => { calls++; throw new MongoServerError({ code: 11000,
                keyPattern: { _id: 1 }, keyValue: { _id: 'CASH_OUT:' + day } }); };
            try { await unchanged('three-conflicts', () => post(), 'TRANSACTION_NUMBER_BUSY'); assert.equal(calls, 3); }
            finally { repo.counters.insertOne = insert; }
            result.faultInjections.push('Three typed first-insert duplicate faults; fourth attempt admission rejected');
        });
        await run('r2-real CAS-null result classified; definitely aborted transaction retried once', async () => {
            await reset(); await seed('CASH_OUT', 1); const cas = repo.counters.findOneAndUpdate.bind(repo.counters); let calls = 0;
            repo.counters.findOneAndUpdate = (filter, update, options) => cas(++calls === 1 ? { ...filter, lastIssued: 12345 } : filter, update, options);
            try { assert.equal((await post()).attempts, 2); assert.equal((await counters.findOne({ _id: 'CASH_OUT:' + day })).lastIssued, 2); }
            finally { repo.counters.findOneAndUpdate = cas; }
            result.faultInjections.push('First exact CAS filter deliberately made nonmatching; real null result and abort');
        });
        await run('r2-unknown commit label triggers driver commit reconciliation, not callback repost', async () => {
            await reset(); const session = client.startSession(), commit = session.commitTransaction.bind(session); let commits = 0;
            session.commitTransaction = async (...args) => {
                await commit(...args);
                if (++commits === 1) { const error = new MongoServerError({ code: 91 }); error.addErrorLabel('UnknownTransactionCommitResult'); throw error; }
            };
            try { const posted = await post(['CASH_OUT'], { customSession: session });
                assert.equal(posted.callbacks, 1); assert.equal(commits, 2);
                assert.equal(await transactions.countDocuments({}), 1); assert.equal((await counters.findOne({ _id: 'CASH_OUT:' + day })).lastIssued, 1);
            } finally { session.commitTransaction = commit; await session.endSession(); }
            result.faultInjections.push('Unknown commit response injected after real commit; driver retried commit only, not financial callback');
        });
        await run('r2-controlled repository query interruption is NOT_READY with no mutation', async () => {
            await reset(); await transactions.insertMany(Array.from({ length: 130 }, (_, i) => legacy(i)));
            const find = repo.transactions.find.bind(repo.transactions), controller = new AbortController();
            repo.transactions.find = (filter, options) => {
                if (!options.session) return find(filter, options);
                const cursor = find(filter, { ...options, batchSize: 1, signal: controller.signal });
                const toArray = cursor.toArray.bind(cursor);
                cursor.toArray = async () => { await cursor.next(); controller.abort(new Error('OWNED_R2_INTERRUPT')); return toArray(); };
                return cursor;
            };
            try { await unchanged('query-interruption', () => post(), 'TRANSACTION_NUMBER_NOT_READY'); }
            finally { repo.transactions.find = find; }
            result.faultInjections.push('Client AbortSignal after actual first batch; no natural server timeout or failover claim');
        });
        for (const pair of [['CASH_IN_REVERSAL', 'CASH_IN'], ['CASH_OUT_REVERSAL', 'CASH_OUT']]) {
            for (const setup of ['new', 'existing', 'mixed']) await run(`r2-two-counter-${pair[0]}-${setup}-commit`, async () => {
                await reset(); const sorted = [...pair].sort();
                if (setup !== 'new') await seed(sorted[0], 1);
                if (setup === 'existing') await seed(sorted[1], 1);
                const posted = await post(pair); assert.equal(posted.numbers.length, 2);
                assert.equal(await counters.countDocuments({}), 2);
                for (let i = 0; i < sorted.length; i++) assert.equal((await counters.findOne({ _id: sorted[i] + ':' + day })).lastIssued,
                    setup === 'existing' || setup === 'mixed' && i === 0 ? 2 : 1);
            });
            for (const reason of ['second-exhaustion', 'second-integrity', 'second-budget', 'after-first', 'after-both', 'duplicate']) {
                await run(`r2-two-counter-${pair[0]}-${reason}-rollback`, async () => {
                    await reset(); const sorted = [...pair].sort(), options = {};
                    if (reason === 'second-exhaustion') await seed(sorted[1], 999999);
                    if (reason === 'second-integrity') await transactions.insertOne(doc(sorted[1], 1));
                    if (reason === 'second-budget') await transactions.insertMany(Array.from({ length: 129 }, (_, i) => legacy(i, sorted[1])));
                    if (reason === 'after-first') options.afterAllocate = async ({ i }) => { if (i === 0) throw Error('Injected after first'); };
                    if (reason === 'after-both') options.beforeCommit = async () => { throw Error('Injected after both'); };
                    if (reason === 'duplicate') options.beforeCommit = async ({ session, candidates }) => {
                        await transactions.insertOne({ ...doc(sorted[0], 1), transactionNo: candidates[0] }, { session });
                    };
                    const code = { 'second-exhaustion': 'TRANSACTION_NUMBER_EXHAUSTED', 'second-integrity': 'TRANSACTION_NUMBER_DATA_INVALID',
                        'second-budget': 'INTEGRITY_PROBE_BUDGET_EXCEEDED', duplicate: 11000 }[reason];
                    await unchanged(pair[0] + '-' + reason, () => post(pair, options), code);
                });
            }
        }
        for (const scenario of ['legacy128', 'legacy5000', 'mixed-first', 'mixed-budget', 'short5000']) {
            await run('r2-actual repository large explain-' + scenario, async () => {
                await reset();
                if (scenario.startsWith('legacy')) {
                    const n = scenario === 'legacy128' ? 128 : 5000;
                    await transactions.insertMany(Array.from({ length: n }, (_, i) => legacy(i)));
                } else if (scenario === 'short5000') {
                    await counters.insertOne(counter('CASH_OUT', 5000));
                    await transactions.insertMany(Array.from({ length: 5000 }, (_, i) => doc('CASH_OUT', i + 1)));
                } else {
                    await seed('CASH_OUT', scenario === 'mixed-first' ? 900000 : 1);
                    await transactions.insertMany(Array.from({ length: 5000 }, (_, i) => legacy(i)));
                }
                const spec = transactionNumberProbeSpec({ transactionType: type, operationAt });
                const stats = summarize(await transactions.find(spec.filter, { projection: spec.projection, maxTimeMS: spec.maxTimeMS })
                    .collation(spec.collation).hint(spec.hint).sort(spec.sort).limit(spec.limit).explain('executionStats'));
                assert.equal(stats.COLLSCAN, false); assert.equal(stats.SORT, false);
                assert.ok(stats.totalKeysExamined <= 130); assert.ok(stats.totalDocsExamined <= 129);
                const start = commands.length;
                if (scenario === 'legacy5000' || scenario === 'mixed-budget') {
                    await unchanged(scenario, () => post(), 'INTEGRITY_PROBE_BUDGET_EXCEEDED');
                } else await post();
                const finds = commands.slice(start).filter(c => c.name === 'find' && c.comment === 'transaction-number-integrity');
                assert.equal(finds.length, 1); assert.deepEqual(finds[0].filter, spec.filter); assert.equal(finds[0].limit, 129);
                result.plans.push({ scenario, ...stats });
            });
        }
        for (const [label, options] of [['snapshot', snapshot], ['BT-unchanged', bt]]) await run(`r2-actual allocation session ownership and options ${label}`, async () => {
            await reset(); const session = client.startSession(), start = commands.length;
            try { await post(['CASH_OUT'], { options, customSession: session });
                const data = commands.slice(start).filter(c => c.transactional && ['find', 'insert', 'findAndModify'].includes(c.name));
                assert.ok(data.length >= 3); assert.ok(data.every(c => c.session === digest(session.id)));
                const first = data.find(c => c.name === 'find' && c.collection === 'transaction_number_counters');
                if (label === 'snapshot') assert.equal(first.readConcern.level, 'snapshot'); else assert.equal(first.readConcern, undefined);
                result.sessionOptions ??= []; result.sessionOptions.push({ label, sameSession: true, actualFirstReadConcern: first.readConcern ?? null });
            } finally { await session.endSession(); }
        });
        await run('r2-invalid actual sessions reject before data access', async () => {
            await reset(); const inactive = client.startSession(), other = new MongoClient('mongodb://127.0.0.1:1'), foreign = other.startSession();
            foreign.startTransaction();
            try {
                for (const session of [undefined, {}, inactive, foreign]) await unchanged('session', () => repo.allocate({ transactionType: type, operationAt, session }), 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED');
                await inactive.endSession(); await unchanged('ended-session', () => repo.allocate({ transactionType: type, operationAt, session: inactive }), 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED');
            } finally { await inactive.endSession(); await foreign.abortTransaction(); await foreign.endSession(); await other.close(); }
        });
        await run('r2-session ended during actual metadata preflight cannot create standalone counter writes', async () => {
            await reset();
            const session = client.startSession(), command = repo.database.command.bind(repo.database);
            session.startTransaction(snapshot);
            repo.database.command = async (...args) => { const response = await command(...args); await session.endSession(); return response; };
            // The caller explicitly owns this manual transaction; do not end a session owned by withTransaction.
            try { await unchanged('session-ended-during-preflight', () => repo.allocate({ transactionType: type, operationAt, session }), 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED'); }
            finally { repo.database.command = command; await session.endSession(); }
        });
        await run('r2-operator tool core confirms exact target and preserves prepared data', async () => {
            await reset(); const before = await fingerprint(); let closed = 0;
            for (const mode of ['--check', '--init']) await runCounterTool({ argv: [mode, name],
                env: { MONGODB_URI: 'verified-test-client-adapter', MONGODB_DATABASE: name },
                confirm: async target => target, log: () => {}, createClient: () => ({
                    connect: async () => { await own(); }, db: target => { assert.equal(target, name); return db; }, close: async () => { closed++; }
                }) });
            assert.equal(closed, 2); assert.equal(await fingerprint(), before);
        });
        for (const scenario of ['first', 'existing', 'mixed-probe', 'same-namespace', 'different-namespaces', 'two-counter', 'budget-rejection']) {
            await run('r2-performance-' + scenario, async () => {
                const durations = [], samples = 5, concurrency = scenario.endsWith('namespace') || scenario === 'different-namespaces' ? 4 : 1;
                for (let i = 0; i < samples; i++) {
                    await reset();
                    if (scenario === 'existing') await seed('CASH_OUT', 1);
                    if (scenario === 'mixed-probe' || scenario === 'budget-rejection') {
                        const n = scenario === 'mixed-probe' ? 32 : 5000;
                        await transactions.insertMany(Array.from({ length: n }, (_, j) => legacy(j)));
                    }
                    const start = performance.now();
                    if (scenario === 'budget-rejection') await assert.rejects(() => post(), { code: 'INTEGRITY_PROBE_BUDGET_EXCEEDED' });
                    else if (scenario === 'same-namespace') await Promise.all(Array.from({ length: 4 }, () => post()));
                    else if (scenario === 'different-namespaces') await Promise.all(['CASH_IN', 'CASH_OUT', 'BOOK_TRANSFER', 'ALLOCATION_REALLOCATION'].map(t => post([t])));
                    else await post(scenario === 'two-counter' ? ['CASH_IN_REVERSAL', 'CASH_IN'] : ['CASH_OUT']);
                    durations.push(performance.now() - start);
                }
                durations.sort((a, b) => a - b);
                result.timings.push({ scenario, samples, concurrency, fixtureCount: scenario === 'budget-rejection' ? 5000 : scenario === 'mixed-probe' ? 32 : scenario === 'existing' ? 1 : 0,
                    medianMs: durations[2], observedUpperMs: durations[4] });
            });
        }
        result.testCount = result.tests.length;
        result.acceptance = 'READY_FOR_TN03C_REVIEW_ONLY';
        result.actualMongoFailureCounts = Object.fromEntries([...new Set(failures.map(f => String(f.code)))].map(code => [code, failures.filter(f => String(f.code) === code).length]));
    } finally { client.off('commandStarted', started); client.off('commandFailed', failed); }
}
