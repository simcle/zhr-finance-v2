import { cashOutReporting } from '@zhr-finance/contracts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal128 } from 'mongodb';
import { parseCashOutTransactionsQuery, cashOutTransactionsCursor, publicCashOutTransactions } from '../src/modules/reports/cash-out-summary-transactions-domain.js';
import { CashOutSummaryQueryError, CashOutSummaryDataError, CashOutSummaryLimitError, CashOutSummaryNotFoundError } from '../src/modules/reports/cash-out-summary-domain.js';
import { cashOutSummaryFixture, summaryExpenseFixture, summaryMemoryRepository, summaryOid as oid, summaryQuery, summaryCutoff } from '../test-support/cash-out-summary-fixture.js';
import { cashOutTransactionsFixture } from '../test-support/cash-out-summary-transactions-fixture.js';

const token = fields => Buffer.from(JSON.stringify(fields)).toString('base64url');
const validCursor = { v: 1, month: '2026-11', rootAllocationId: null, accountId: null, postedAt: '2026-11-03T00:00:00.000Z', id: String(oid(102)) };
const exactRowFields = ['transactionId', 'transactionNo', 'type', 'status', 'postedAt', 'transactionAt', 'amount', 'accountId', 'allocationId','direction'].sort();

test('Approved detail DTO exactly, persisted amounts and no description/labels/private fields', async () => {
    const f = summaryMemoryRepository(), result = await f.repo.readTransactions(summaryQuery);
    assert.deepEqual(result.totals, { ...cashOutReporting({ordinaryCashOut:{amount:1000,count:4}}),reversalTransactionCount:0,activityTransactionCount:4,totalCashOut: 1000, uniqueTransactionCount: 4, allocationEntryCount: 4 });
    assert.deepEqual(result.rows.map(r => r.transactionId), [104, 103, 102, 101].map(n => String(oid(n))));
    assert.ok(result.rows.every(r => JSON.stringify(Object.keys(r).sort()) === JSON.stringify(exactRowFields)));
    assert.deepEqual(publicCashOutTransactions(result, summaryQuery), result);
    assert.deepEqual(Object.keys(result).sort(), ['month', 'timezone', 'dateBasis', 'status', 'periodStart', 'periodEndExclusive', 'cutoffExclusive', 'snapshotAt',
        'metadataBasis', 'hierarchyBasis', 'hierarchyRevision', 'appliedFilters', 'totals', 'rows', 'pagination'].sort());
});
for (const [filters, ids] of [
    [{}, [104, 103, 102, 101]], [{ rootAllocationId: String(oid(1)) }, [103, 102, 101]],
    [{ rootAllocationId: String(oid(2)) }, [103, 102, 101]], [{ rootAllocationId: String(oid(3)) }, [102, 101]],
    [{ rootAllocationId: String(oid(4)) }, [103]], [{ rootAllocationId: String(oid(5)) }, []],
    [{ accountId: String(oid(21)) }, [103]], [{ accountId: String(oid(22)) }, [104]],
    [{ rootAllocationId: String(oid(2)), accountId: String(oid(20)) }, [102, 101]],
    [{ rootAllocationId: String(oid(7)), accountId: String(oid(20)) }, []]
]) test('All-status conjunctive attribution ' + JSON.stringify(filters), async () => {
    const f = summaryMemoryRepository(), query = { ...summaryQuery, ...filters };
    const detail = await f.repo.readTransactions(query), summary = await f.repo.read(query);
    assert.deepEqual(detail.rows.map(r => r.transactionId), ids.map(n => String(oid(n))));
    assert.deepEqual(detail.totals, summary.totals);
    assert.equal(detail.rows.reduce((n, r) => n + BigInt(r.amount), 0n), BigInt(summary.totals.totalCashOut));
    assert.deepEqual(publicCashOutTransactions(detail, query), detail);
});
for (const limit of [1, 2, 3, 50, 100]) test('Equal timestamps: exhaustive cursor traversal, limit ' + limit, async () => {
    const f = summaryMemoryRepository({ fixture: cashOutTransactionsFixture(105, true) }), ids = [], amounts = [];
    let cursor, pages = 0;
    do {
        const query = { ...summaryQuery, limit: String(limit), ...(cursor ? { cursor } : {}) };
        const result = await f.repo.readTransactions(query); publicCashOutTransactions(result, query);
        assert.equal(result.totals.totalCashOut, 105); assert.equal(result.totals.uniqueTransactionCount, 105);
        assert.ok(result.rows.length <= limit); ids.push(...result.rows.map(r => r.transactionId)); amounts.push(...result.rows.map(r => r.amount));
        cursor = result.pagination.nextCursor; pages++; assert.ok(pages <= 105);
    } while (cursor);
    assert.equal(new Set(ids).size, 105); assert.deepEqual(ids, Array.from({ length: 105 }, (_, i) => String(oid(20104 - i))));
    const summary = await f.repo.read(summaryQuery); assert.equal(amounts.reduce((s, n) => s + BigInt(n), 0n), BigInt(summary.totals.totalCashOut));
    assert.equal(f.state.sessions, 0); assert.ok(f.cursors.every(c => c.closed));
});
test('Default is 50; changing limit preserves cursor scope; cursor exhaustion keeps full monthly totals', async () => {
    const f = summaryMemoryRepository({ fixture: cashOutTransactionsFixture(105) }), first = await f.repo.readTransactions(summaryQuery);
    assert.equal(first.rows.length, 50); assert.equal(first.pagination.limit, 50);
    const query = { ...summaryQuery, limit: '100', cursor: first.pagination.nextCursor }, last = await f.repo.readTransactions(query);
    assert.equal(last.rows.length, 55); assert.equal(last.pagination.nextCursor, null); publicCashOutTransactions(last, query);
    const exhaustedQuery = { ...summaryQuery, cursor: cashOutTransactionsCursor(parseCashOutTransactionsQuery(summaryQuery), last.rows.at(-1)) };
    const exhausted = await f.repo.readTransactions(exhaustedQuery); assert.deepEqual(exhausted.rows, []); assert.equal(exhausted.totals.totalCashOut, 105);
    assert.deepEqual(exhausted.pagination, { limit: 50, hasMore: false, nextCursor: null }); publicCashOutTransactions(exhausted, exhaustedQuery);
});
test('Empty/future period and empty valid hierarchy are successful zero detail responses', async () => {
    for (const month of ['2020-01', '9998-12']) {
        const query = { month }, r = await summaryMemoryRepository().repo.readTransactions(query);
        assert.equal(r.totals.totalCashOut, 0); assert.deepEqual(r.rows, []); publicCashOutTransactions(r, query);
    }
    const fixture = cashOutSummaryFixture(); fixture.allocations = []; fixture.transactions = []; fixture.allocationEntries = []; fixture.physicalEntries = [];
    assert.equal((await summaryMemoryRepository({ fixture }).repo.readTransactions(summaryQuery)).totals.uniqueTransactionCount, 0);
});
for (const [month, dates, expected] of [
    ['2026-11', ['2026-10-31T16:59:59.999Z', '2026-10-31T17:00:00.000Z', '2026-11-30T16:59:59.999Z', '2026-11-30T17:00:00.000Z'], [2002, 2001]],
    ['2024-02', ['2024-02-29T16:59:59.999Z', '2024-02-29T17:00:00.000Z'], [2000]],
    ['2025-12', ['2025-12-31T16:59:59.999Z', '2025-12-31T17:00:00.000Z'], [2000]]
]) test('postedAt/WIB, leap/year boundaries ' + month, async () => {
    const fixture = summaryExpenseFixture(dates.map(() => 1), dates), f = summaryMemoryRepository({ fixture }), query = { month };
    f.repo.now = () => new Date('2028-01-01');
    const r = await f.repo.readTransactions(query); assert.deepEqual(r.rows.map(r => r.transactionId), expected.map(n => String(oid(n))));
    assert.ok(r.rows.every(r => r.transactionAt.startsWith('2000-01-01'))); publicCashOutTransactions(r, query);
});
test('Exclusive cutoff and excluded types/status do not become detail rows', async () => {
    const f = summaryMemoryRepository(); f.repo.now = () => new Date('2026-11-04T00:00:00Z');
    const r = await f.repo.readTransactions(summaryQuery); assert.deepEqual(r.rows.map(r => r.transactionId), [102, 101].map(n => String(oid(n))));
    assert.ok(r.rows.every(r => r.type === 'CASH_OUT' && r.status === 'POSTED')); assert.equal(r.totals.totalCashOut, 300);
});
for (const query of [null, [], {}, { month: 'bad' }, { ...summaryQuery, limit: 1 }, { ...summaryQuery, limit: '' },
    ...['0', '-1', '01', '101', '1.5', 'Infinity', ['2']].map(limit => ({ ...summaryQuery, limit })),
    { ...summaryQuery, rootAllocationId: '' }, { ...summaryQuery, accountId: 'bad' }, { ...summaryQuery, skip: '1' },
    { ...summaryQuery, cursor: '' }, { ...summaryQuery, cursor: [] }, { ...summaryQuery, cursor: 'a'.repeat(1025) },
    { ...summaryQuery, cursor: '%%%bad' }, { ...summaryQuery, cursor: token(null) }, { ...summaryQuery, cursor: token([]) },
    { ...summaryQuery, cursor: token({ ...validCursor, v: 2 }) }, { ...summaryQuery, cursor: token({ ...validCursor, month: '2026-10' }) },
    { ...summaryQuery, cursor: token({ ...validCursor, rootAllocationId: String(oid(1)) }) },
    { ...summaryQuery, cursor: token({ ...validCursor, accountId: String(oid(20)) }) },
    { ...summaryQuery, cursor: token({ ...validCursor, id: 'bad' }) }, { ...summaryQuery, cursor: token({ ...validCursor, postedAt: '2026-11-03' }) },
    { ...summaryQuery, cursor: token({ ...validCursor, postedAt: '2026-10-31T16:59:59.999Z' }) },
    { ...summaryQuery, cursor: token({ ...validCursor, postedAt: '2026-11-30T17:00:00.000Z' }) },
    { ...summaryQuery, cursor: token({ ...validCursor, extra: true }) }, { ...summaryQuery, cursor: token(validCursor) + '=' }
]) test('Invalid/tampered query fails before opening snapshot: ' + JSON.stringify(query), async () => {
    const f = summaryMemoryRepository(); await assert.rejects(f.repo.readTransactions(query), CashOutSummaryQueryError); assert.equal(f.calls.length, 0);
});
test('Query has no accessor execution or inherited scope; cursor binds normalized filters', () => {
    const query = { ...summaryQuery }; Object.defineProperty(query, 'limit', { get() { throw Error('Unexpected accessor'); } });
    assert.throws(() => parseCashOutTransactionsQuery(query), CashOutSummaryQueryError);
    assert.throws(() => parseCashOutTransactionsQuery(Object.create(summaryQuery)), CashOutSummaryQueryError);
    const q = { ...summaryQuery, accountId: 'A'.repeat(24) }, parsed = parseCashOutTransactionsQuery(q);
    const cursor = cashOutTransactionsCursor(parsed, { postedAt: validCursor.postedAt, transactionId: validCursor.id });
    assert.equal(parseCashOutTransactionsQuery({ ...q, cursor }).after.accountId, 'a'.repeat(24));
});
const corruptions = [
    ...['physicalEntries', 'allocationEntries'].flatMap(key => [
        ['missing ' + key, f => { f[key] = f[key].filter(e => !e.transactionId.equals(oid(101))); }],
        ['duplicate ' + key, f => { f[key].push({ ...f[key].find(e => e.transactionId.equals(oid(101))), _id: oid(8000) }); }],
        ['wrong owner ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101)))[key === 'physicalEntries' ? 'accountId' : 'allocationId'] = oid(7); }],
        ['wrong direction ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101))).direction = 'IN'; }],
        ['wrong amount ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101))).amount++; }],
        ['wrong balance transition ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101))).balanceAfter++; }]
    ]),
    ['unrelated invalid GROUP parent', f => { f.allocations.find(n => n._id.equals(oid(5))).parentId = oid(999); }],
    ['orphan global Cash Out', f => { f.allocationEntries.find(e => e.transactionId.equals(oid(101))).transactionId = oid(999); }],
    ['outside-month selected LEAF corruption', f => { f.allocationEntries.find(e => e.transactionId.equals(oid(91))).balanceAfter++; }],
    ['Reallocation counterpart parent', f => { f.allocations.find(n => n._id.equals(oid(5))).parentId = oid(3); }],
    ['duplicate canonical parent', f => { f.transactions.push({ ...f.transactions.find(t => t._id.equals(oid(101))), postedAt: new Date('2026-11-01') }); }]
];
for (const [label, corrupt] of corruptions) test('Corruption outside first page/filter fails closed: ' + label, async () => {
    const fixture = cashOutSummaryFixture(); corrupt(fixture); const f = summaryMemoryRepository({ fixture });
    await assert.rejects(f.repo.readTransactions({ ...summaryQuery, limit: '1', rootAllocationId: String(oid(7)) }), CashOutSummaryDataError);
    assert.ok(f.cursors.every(c => c.closed)); assert.equal(f.state.sessions, 0);
});
test('Exact maximum succeeds; full-period overflow is not hidden by a one-row page', async () => {
    const query = { ...summaryQuery, limit: '1' }, f = summaryMemoryRepository({ fixture: summaryExpenseFixture([Number.MAX_SAFE_INTEGER]) });
    const r = await f.repo.readTransactions(query); assert.equal(r.rows[0].amount, Number.MAX_SAFE_INTEGER); publicCashOutTransactions(r, query);
    await assert.rejects(summaryMemoryRepository({ fixture: summaryExpenseFixture([Number.MAX_SAFE_INTEGER, 1]) }).repo.readTransactions(query), CashOutSummaryDataError);
});
for (const amount of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '100', Decimal128.fromString('100')]) test('Unsafe/corrupt amount ' + String(amount), async () => {
    const fixture = cashOutSummaryFixture(); fixture.transactions.find(t => t._id.equals(oid(101))).amount = amount;
    await assert.rejects(summaryMemoryRepository({ fixture }).repo.readTransactions({ ...summaryQuery, limit: '1' }), CashOutSummaryDataError);
});
test('One primary snapshot, one monthly stream, no pagination/filter pushdown or UI-only joins', async () => {
    const f = summaryMemoryRepository(), before = JSON.stringify(f.state.fixture);
    await f.repo.readTransactions({ ...summaryQuery, limit: '1', accountId: String(oid(21)) });
    assert.equal(JSON.stringify(f.state.fixture), before); assert.equal(f.calls.filter(c => c.pipeline).length, 4);
    const monthly = f.calls.find(c => c.name === 'financial_transactions');
    assert.equal(monthly.pipeline[2].$limit, 10001); assert.equal(monthly.pipeline[3].$project.description,1); assert.ok((await f.repo.readTransactions(summaryQuery)).rows.every(row=>!Object.hasOwn(row,'description')));
    assert.deepEqual(Object.keys(monthly.pipeline[0].$match).sort(), ['postedAt', 'status', 'type']);
    assert.equal(f.state.sessions, 0); assert.ok(f.cursors.every(c => c.closed));
});
test('Retry resets page and totals and pins cutoff; independent reads can see newer current metadata', async () => {
    const f = summaryMemoryRepository({ retry: true }); let now = summaryCutoff.getTime(); f.repo.now = () => new Date(now++);
    const r = await f.repo.readTransactions({ ...summaryQuery, limit: '1' }); assert.equal(r.rows.length, 1); assert.equal(r.totals.totalCashOut, 1000);
    assert.equal(r.cutoffExclusive, summaryCutoff.toISOString()); assert.equal(f.calls.filter(c => c.name === 'financial_transactions' && c.pipeline).length, 2);
    let changed = false;
    const snapshot = summaryMemoryRepository({ afterRead: (_n, fixture) => { if (!changed) { changed = true; fixture.control.revision = 9; } } });
    assert.equal((await snapshot.repo.readTransactions(summaryQuery)).hierarchyRevision, 8);
    assert.equal((await snapshot.repo.readTransactions(summaryQuery)).hierarchyRevision, 9);
});
for (const key of ['nodes', 'monthlyTransactions', 'historyRows', 'inputBytes', 'outputBytes']) test('Page cannot bypass complete read budget: ' + key, async () => {
    const f = summaryMemoryRepository({ limits: { [key]: 1 } });
    await assert.rejects(f.repo.readTransactions({ ...summaryQuery, limit: '1' }), CashOutSummaryLimitError);
    assert.equal(f.state.sessions, 0); assert.ok(f.cursors.every(c => c.closed));
});
for (const name of ['allocations', 'financial_transactions', 'allocation_ledgers', 'physical_account_ledgers']) test('Read errors close detail resources: ' + name, async () => {
    const f = summaryMemoryRepository({ failCollection: name }); await assert.rejects(f.repo.readTransactions(summaryQuery), /Synthetic read failure/);
    assert.equal(f.state.sessions, 0); assert.ok(f.cursors.every(c => c.closed));
});
test('Unknown well-formed filter IDs remain 404-class, not empty financial data', async () => {
    for (const key of ['accountId', 'rootAllocationId']) await assert.rejects(summaryMemoryRepository().repo.readTransactions({ ...summaryQuery, [key]: String(oid(999)) }), CashOutSummaryNotFoundError);
});
