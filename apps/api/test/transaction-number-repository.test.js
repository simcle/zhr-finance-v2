import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient, ObjectId, MongoServerError } from 'mongodb';
import { TransactionNumberRepository, TransactionNumberRepositoryError, transactionNumberProbeSpec,
    initializeTransactionNumberCounters, assertTransactionNumberPrerequisites,
    createTransactionNumberRetryBudget, canRetryTransactionNumberConflict }
    from '../src/modules/transactions/transaction-number-repository.js';
import { runCounterTool } from '../scripts/transaction-number-counters.mjs';

const at = new Date('2026-12-06T03:00:00Z'), type = 'CASH_OUT', key = 'CASH_OUT:2026-12-06';
const counter = n => ({ _id: key, transactionType: type, postingDateWib: '2026-12-06', lastIssued: n });
const row = (n, extra = {}) => ({ _id: new ObjectId(), transactionNo: `CO-20261206-${String(n).padStart(6, '0')}`,
    type, postedAt: new Date(at), ...extra });
function fixture(t) {
    const client = new MongoClient('mongodb://127.0.0.1:1'), calls = [];
    const state = { counter: null, rows: [], counterExists: true,
        counterIndexes: [{ name: '_id_', key: { _id: 1 } }],
        indexes: [{ name: 'uq_financial_transaction_number', key: { transactionNo: 1 }, unique: true }],
        counterOptions: {}, multi: false };
    const counters = {
        listIndexes: () => ({ toArray: async () => state.counterIndexes }),
        findOne: async (...args) => { calls.push(['read', ...args]); return state.counter; },
        insertOne: async (...args) => { calls.push(['insert', ...args]); if (state.insertError) throw state.insertError;
            state.counter = args[0]; return state.insertResult ?? { acknowledged: true, insertedId: key }; },
        findOneAndUpdate: async (...args) => { calls.push(['cas', ...args]); return state.casResult === undefined ? counter(state.counter.lastIssued + 1) : state.casResult; }
    };
    const transactions = {
        listIndexes: () => ({ toArray: async () => state.indexes }),
        find: (filter, options) => {
            const call = { filter, options }; calls.push(['probe', call]);
            const cursor = {
                collation(v) { call.collation = v; return this; }, hint(v) { call.hint = v; return this; },
                sort(v) { call.sort = v; return this; }, limit(v) { call.limit = v; return this; },
                async explain() { return { queryPlanner: { winningPlan: { stage: 'IXSCAN', indexName: 'uq_financial_transaction_number',
                    isMultiKey: state.multi, multiKeyPaths: { transactionNo: state.multi ? ['transactionNo'] : [] } } } }; },
                async toArray() { if (state.queryError) throw state.queryError; return state.rows; }
            };
            return cursor;
        }
    };
    const db = {
        command: async () => ({ isWritablePrimary: true, setName: 'test', logicalSessionTimeoutMinutes: 30 }),
        listCollections: () => ({ toArray: async () => [
            { name: 'financial_transactions', type: 'collection', options: {} },
            ...(state.counterExists ? [{ name: 'transaction_number_counters', type: 'collection', options: state.counterOptions }] : [])
        ] }),
        collection: name => name === 'financial_transactions' ? transactions : counters,
        createCollection: async name => { assert.equal(name, 'transaction_number_counters'); calls.push(['create']); state.counterExists = true; }
    };
    client.db = () => db;
    const session = client.startSession(); session.startTransaction();
    t.after(async () => { if (session.inTransaction()) await session.abortTransaction(); await session.endSession(); await client.close(); });
    return { client, db, session, state, calls, repo: new TransactionNumberRepository({ client, databaseName: 'unit' }),
        allocate: async () => new TransactionNumberRepository({ client, databaseName: 'unit' }).allocate({ transactionType: type, operationAt: at, session }) };
}

for (const [transactionType, prefix] of [['CASH_IN', 'CI'], ['CASH_OUT', 'CO'], ['BOOK_TRANSFER', 'BT'],
    ['ALLOCATION_REALLOCATION', 'RA'], ['CASH_IN_REVERSAL', 'CIR'], ['CASH_OUT_REVERSAL', 'COR']]) {
    test(`Repository exact range and bounded spec ${transactionType}`, () => {
        const spec = transactionNumberProbeSpec({ transactionType, operationAt: at });
        assert.deepEqual(spec.filter, { transactionNo: { $gte: `${prefix}-20261206-`, $lt: `${prefix}-20261206.` } });
        assert.deepEqual(spec.sort, { transactionNo: -1 }); assert.deepEqual(spec.collation, { locale: 'simple' });
        assert.equal(spec.hint, 'uq_financial_transaction_number'); assert.equal(spec.limit, 129); assert.equal(spec.maxTimeMS, 5000);
    });
}
test('First allocation uses same session and does not create a collection', async t => {
    const f = fixture(t); assert.equal(await f.allocate(), 'CO-20261206-000001');
    assert.deepEqual(f.state.counter, counter(1));
    assert.equal(f.calls.some(c => c[0] === 'create'), false);
    assert.equal(f.calls.find(c => c[0] === 'read')[2].session, f.session);
    assert.equal(f.calls.find(c => c[0] === 'insert')[2].session, f.session);
    const scan = f.calls.filter(c => c[0] === 'probe').map(c => c[1]);
    assert.equal(scan.length, 2); assert.equal(scan[0].options.session, undefined);
    assert.equal(scan[1].options.session, f.session); assert.equal(scan[1].limit, 129);
});
test('Existing counter uses exact-state CAS and validates the returned document', async t => {
    const f = fixture(t); f.state.counter = counter(15); f.state.rows = [row(15)];
    assert.equal(await f.allocate(), 'CO-20261206-000016');
    const [, filter, update, options] = f.calls.find(c => c[0] === 'cas');
    assert.deepEqual(filter, counter(15)); assert.deepEqual(update, { $inc: { lastIssued: 1 } });
    assert.equal(options.session, f.session); assert.equal(options.includeResultMetadata, false);
    assert.equal(options.returnDocument, 'after'); assert.equal(options.maxTimeMS, 5000);
    assert.ok(f.calls.findIndex(c => c[0] === 'probe' && c[1].options.session) < f.calls.findIndex(c => c[0] === 'cas'));
});
for (const [label, stored, rows] of [
    ['missing', null, [row(1)]], ['behind', counter(1), [row(2)]], ['ahead', counter(2), [row(1)]],
    ['no-tip', counter(1), []], ['zero', counter(0), []], ['extra-field', { ...counter(1), extra: true }, [row(1)]],
    ['wrong-type', { ...counter(1), transactionType: 'CASH_IN' }, [row(1)]],
    ['wrong-date', { ...counter(1), postingDateWib: '2026-12-05' }, [row(1)]]
]) test(`Inconsistent counter ${label} fails before any write`, async t => {
    const f = fixture(t); f.state.counter = stored; f.state.rows = rows;
    await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_DATA_INVALID' });
    assert.equal(f.calls.some(c => ['cas', 'insert'].includes(c[0])), false);
});
for (const value of [null, '15', 0, -1, 1.5, NaN, Infinity, 1000000, Number.MAX_SAFE_INTEGER + 1, 15n]) {
    test(`Strict counter value ${String(value)}`, async t => {
        const f = fixture(t); f.state.counter = counter(value); f.state.rows = [row(15)];
        await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_DATA_INVALID' });
    });
}
test('Valid exhaustion is distinct from corruption and never wraps', async t => {
    const f = fixture(t); f.state.counter = counter(999999); f.state.rows = [row(999999)];
    await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_EXHAUSTED' });
    assert.equal(f.calls.some(c => ['cas', 'insert'].includes(c[0])), false);
});
for (const extra of [{ type: 'CASH_IN' }, { postedAt: new Date('2026-12-07') },
    { transactionNo: 'CO-20261206-000000' }, { _id: 'wrong-id' }, { postedAt: null }]) {
    test(`Inspected malformed row ${Object.keys(extra)[0]} fails`, async t => {
        const f = fixture(t); f.state.rows = [row(1, extra)];
        await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_DATA_INVALID' });
    });
}
function legacyRows(n) {
    return Array.from({ length: n }, (_, i) => row(1, {
        transactionNo: `CO-20261206-50000000000040008000${(n - i).toString(16).toUpperCase().padStart(12, '0')}`
    }));
}
for (const n of [127, 128, 129]) test(`Actual budget boundary ${n} in repository`, async t => {
    const f = fixture(t); f.state.rows = legacyRows(n);
    if (n <= 128) assert.equal(await f.allocate(), 'CO-20261206-000001');
    else { await assert.rejects(f.allocate, { code: 'INTEGRITY_PROBE_BUDGET_EXCEEDED' });
        assert.equal(f.calls.some(c => ['cas', 'insert'].includes(c[0])), false); }
});
test('Short at128 succeeds; a lower sentinel is not inspected', async t => {
    const f = fixture(t); f.state.counter = counter(1);
    f.state.rows = [...legacyRows(127), row(1), Object.defineProperty({}, 'transactionNo', { get() { throw Error('sentinel inspected'); } })];
    assert.equal(await f.allocate(), 'CO-20261206-000002');
});
test('Short at129 cannot prove highest', async t => {
    const f = fixture(t); f.state.counter = counter(1); f.state.rows = [...legacyRows(128), row(1)];
    await assert.rejects(f.allocate, { code: 'INTEGRITY_PROBE_BUDGET_EXCEEDED' });
});
for (const [label, mutate] of [
    ['missing collection', s => { s.counterExists = false; }], ['capped', s => { s.counterOptions = { capped: true }; }],
    ['unknown counter options', s => { s.counterOptions = { validator: {} }; }],
    ['missing _id_', s => { s.counterIndexes = []; }], ['extra counter index', s => { s.counterIndexes.push({ name: 'extra' }); }],
    ['wrong _id key', s => { s.counterIndexes[0].key = { _id: -1 }; }],
    ['missing number index', s => { s.indexes = []; }], ['nonunique', s => { s.indexes[0].unique = false; }],
    ['partial', s => { s.indexes[0].partialFilterExpression = {}; }], ['sparse', s => { s.indexes[0].sparse = true; }],
    ['hidden', s => { s.indexes[0].hidden = true; }], ['TTL', s => { s.indexes[0].expireAfterSeconds = 1; }],
    ['collation', s => { s.indexes[0].collation = { locale: 'en' }; }], ['multikey', s => { s.multi = true; }]
]) test(`Readiness rejects ${label} without provisioning`, async t => {
    const f = fixture(t); mutate(f.state);
    await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_NOT_READY' });
    assert.equal(f.calls.some(c => ['create', 'read', 'insert', 'cas'].includes(c[0])), false);
});
test('Explicit initialization is repeatable and creates no zero/counter documents', async t => {
    const f = fixture(t); f.state.counterExists = false;
    await initializeTransactionNumberCounters(f.db); await initializeTransactionNumberCounters(f.db);
    await assertTransactionNumberPrerequisites(f.db);
    assert.equal(f.calls.filter(c => c[0] === 'create').length, 1); assert.equal(f.state.counter, null);
});
for (const bad of [undefined, null, {}, { inTransaction: () => true }]) test(`Missing/fake session ${String(bad)} rejected`, async t => {
    const f = fixture(t);
    await assert.rejects(() => f.repo.allocate({ transactionType: type, operationAt: at, session: bad }), { code: 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED' });
    assert.equal(f.calls.length, 0);
});
test('Inactive, ended and incompatible-client genuine sessions fail closed', async t => {
    const f = fixture(t); await f.session.abortTransaction();
    await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED' });
    await f.session.endSession(); await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED' });
    const other = new MongoClient('mongodb://127.0.0.1:1'), session = other.startSession(); session.startTransaction();
    try { await assert.rejects(() => f.repo.allocate({ transactionType: type, operationAt: at, session }), { code: 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED' }); }
    finally { await session.abortTransaction(); await session.endSession(); await other.close(); }
});
test('Distinct ordered namespaces required; driver transaction retry gets fresh scope state', async t => {
    const f = fixture(t); await f.allocate();
    await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED' });
    await f.session.abortTransaction(); f.session.startTransaction(); f.state.counter = null;
    assert.equal(await f.allocate(), 'CO-20261206-000001');
});
test('Concurrent calls in one session are rejected rather than parallelized', async t => {
    const f = fixture(t); const pending = f.allocate();
    await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED' });
    await pending;
});
for (const [label, change, code] of [
    ['null CAS', f => { f.state.casResult = null; }, 'TRANSACTION_NUMBER_COUNTER_CONFLICT'],
    ['wrong CAS value', f => { f.state.casResult = counter(17); }, 'TRANSACTION_NUMBER_DATA_INVALID'],
    ['wrong CAS shape', f => { f.state.casResult = { ...counter(16), extra: 1 }; }, 'TRANSACTION_NUMBER_DATA_INVALID'],
    ['bad insert receipt', f => { f.state.counter = null; f.state.rows = []; f.state.insertResult = { acknowledged: true, insertedId: 'wrong' }; }, 'TRANSACTION_NUMBER_DATA_INVALID']
]) test(`Write result validation: ${label}`, async t => {
    const f = fixture(t); f.state.counter = counter(15); f.state.rows = [row(15)]; change(f);
    await assert.rejects(f.allocate, { code });
});
for (const [label, error, expected] of [
    ['identified _id collision', new MongoServerError({ code: 11000, keyPattern: { _id: 1 }, keyValue: { _id: key } }), 'TRANSACTION_NUMBER_COUNTER_CONFLICT'],
    ['wrong key value', new MongoServerError({ code: 11000, keyPattern: { _id: 1 }, keyValue: { _id: 'other' } }), 11000],
    ['unrelated constraint', new MongoServerError({ code: 11000, keyPattern: { other: 1 }, keyValue: { other: 1 } }), 11000],
    ['unidentified duplicate', new MongoServerError({ code: 11000 }), 11000]
]) test(`Initialization error classification ${label}`, async t => {
    const f = fixture(t); f.state.insertError = error;
    await assert.rejects(f.allocate, { code: expected });
});
for (const label of ['TransientTransactionError', 'UnknownTransactionCommitResult']) {
    test(`Allocator preserves ${label} rather than independently retrying`, async t => {
        const f = fixture(t); const error = new MongoServerError({ code: 112 }); error.addErrorLabel(label);
        f.state.queryError = error;
        await assert.rejects(f.allocate, e => e === error);
        assert.equal(f.calls.filter(c => c[0] === 'probe' && c[1].options.session).length, 1);
    });
}
test('Failed query is NOT_READY, never proven absence', async t => {
    const f = fixture(t); f.state.queryError = new Error('private fixture database details');
    await assert.rejects(f.allocate, e => e.code === 'TRANSACTION_NUMBER_NOT_READY' && !e.message.includes('private'));
    assert.equal(f.state.counter, null);
});
test('Additional retry allowed only for typed counter conflict after definite abort', async t => {
    const f = fixture(t), error = new TransactionNumberRepositoryError('TRANSACTION_NUMBER_COUNTER_CONFLICT', 'safe', 'CAS');
    assert.equal(canRetryTransactionNumberConflict(error, f.session), false);
    await f.session.abortTransaction(); assert.equal(canRetryTransactionNumberConflict(error, f.session), true);
    assert.equal(canRetryTransactionNumberConflict(new Error(), f.session), false);
    assert.equal(canRetryTransactionNumberConflict(new MongoServerError({ code: 11000 }), f.session), false);
    error.hasErrorLabel = label => label === 'UnknownTransactionCommitResult';
    assert.equal(canRetryTransactionNumberConflict(error, f.session), false);
});
test('Retry admission: three total explicit attempts,120s monotonic horizon, not a hard commit deadline', () => {
    let now = 0; const budget = createTransactionNumberRetryBudget({ now: () => now });
    assert.equal(budget.beginAttempt(), 1); now = 119999; budget.assertAdmission();
    assert.equal(budget.beginAttempt(), 2); assert.equal(budget.beginAttempt(), 3);
    assert.throws(() => budget.beginAttempt(), { code: 'TRANSACTION_NUMBER_BUSY' });
    now = 120000; assert.throws(() => budget.assertAdmission(), { code: 'TRANSACTION_NUMBER_BUSY' });
});
test('Monotonic retry helper rejects clock regression and invalid clock values', () => {
    assert.throws(() => createTransactionNumberRetryBudget({ now: () => NaN }), TypeError);
    let now = 1; const budget = createTransactionNumberRetryBudget({ now: () => now }); now = 0;
    assert.throws(() => budget.assertAdmission(), { code: 'TRANSACTION_NUMBER_BUSY' });
});
test('Operator tool rejects wrong target/mode/confirmation before connection', async () => {
    let created = 0; const env = { MONGODB_URI: 'test-only-placeholder', MONGODB_DATABASE: 'owned' };
    const createClient = () => { created++; throw Error('must not connect'); };
    for (const argv of [[], ['--wrong', 'owned'], ['--check', 'other'], ['--check', 'owned', 'extra']]) {
        await assert.rejects(() => runCounterTool({ argv, env, createClient }));
    }
    await assert.rejects(() => runCounterTool({ argv: ['--init', 'owned'], env, createClient, confirm: async () => 'other' }));
    await assert.rejects(() => runCounterTool({ argv: ['--init', 'owned'], env, createClient }));
    assert.equal(created, 0);
});
test('Operator tool check and confirmed init use exact database and always close client', async t => {
    const f = fixture(t); let closed = 0, connected = 0;
    const createClient = () => ({ connect: async () => { connected++; }, db: name => { assert.equal(name, 'owned'); return f.db; }, close: async () => { closed++; } });
    for (const mode of ['--check', '--init']) await runCounterTool({ argv: [mode, 'owned'],
        env: { MONGODB_URI: 'test-only-placeholder', MONGODB_DATABASE: 'owned' },
        confirm: async name => name, createClient, log: () => {} });
    assert.equal(connected, 2); assert.equal(closed, 2);
});

test('Public readiness cannot bypass the missing counter collection with counters:false', async t => {
    const f = fixture(t); f.state.counterExists = false;
    await assert.rejects(() => assertTransactionNumberPrerequisites(f.db, { counters: false }), { code: 'TRANSACTION_NUMBER_NOT_READY' });
});
test('Session aborted during metadata preflight cannot issue standalone counter writes', async t => {
    const f = fixture(t); f.db.command = async () => {
        await f.session.abortTransaction();
        return { isWritablePrimary: true, setName: 'test', logicalSessionTimeoutMinutes: 30 };
    };
    await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED' });
    assert.equal(f.calls.some(c => ['read', 'insert', 'cas'].includes(c[0])), false);
});
test('Transaction replacement during preflight is rejected', async t => {
    const f = fixture(t); f.db.command = async () => {
        await f.session.abortTransaction(); f.session.startTransaction();
        return { isWritablePrimary: true, setName: 'test', logicalSessionTimeoutMinutes: 30 };
    };
    await assert.rejects(f.allocate, { code: 'TRANSACTION_NUMBER_TRANSACTION_REQUIRED' });
    assert.equal(f.calls.some(c => ['insert', 'cas'].includes(c[0])), false);
});
test('Operation timestamp mutation during awaited metadata cannot change the captured namespace', async t => {
    const f = fixture(t), timestamp = new Date(at);
    f.db.command = async () => { timestamp.setTime(0); return { isWritablePrimary: true, setName: 'test', logicalSessionTimeoutMinutes: 30 }; };
    assert.equal(await f.repo.allocate({ transactionType: type, operationAt: timestamp, session: f.session }), 'CO-20261206-000001');
});
