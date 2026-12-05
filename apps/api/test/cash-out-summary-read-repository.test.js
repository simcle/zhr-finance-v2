import { cashOutReporting } from '@zhr-finance/contracts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CASH_OUT_SUMMARY_LIMITS, CashOutSummaryDataError, CashOutSummaryLimitError,
    CashOutSummaryNotFoundError, CashOutSummaryQueryError
} from '../src/modules/reports/cash-out-summary-domain.js';
import { cashOutSummaryMonthlyPipeline, cashOutSummaryAllocationHistoryPipeline, cashOutSummaryReversePipeline } from '../src/modules/reports/cash-out-summary-read-repository.js';
import { cashOutSummaryFixture, summaryExpenseFixture, summaryMemoryRepository, summaryOid as oid, summaryCutoff, summaryQuery } from '../test-support/cash-out-summary-fixture.js';

test('One primary snapshot covers all reads; no policy/guard/financial mutation interfaces', async () => {
    const f = summaryMemoryRepository(), before = JSON.stringify(f.state.fixture), r = await f.repo.read(summaryQuery);
    assert.deepEqual(r.totals, { ...cashOutReporting({ordinaryCashOut:{amount:1000,count:4}}),reversalTransactionCount:0,activityTransactionCount:4,totalCashOut: 1000, uniqueTransactionCount: 4, allocationEntryCount: 4 });
    assert.equal(JSON.stringify(f.state.fixture), before); assert.equal(f.state.sessions, 0); assert.ok(f.cursors.every(c => c.closed));
    assert.deepEqual([...new Set(f.calls.map(c => c.name).filter(Boolean))].sort(), ['allocation_hierarchy_control', 'allocations', 'financial_transactions', 'allocation_ledgers', 'physical_account_ledgers'].sort());
    assert.equal(f.calls.filter(c => c.pipeline).length, 4); // Batched, independent of number of LEAFs.
});
for (const [query, amount] of [[{}, 1000], [{ rootAllocationId: String(oid(2)) }, 600],
    [{ rootAllocationId: String(oid(4)) }, 300], [{ accountId: String(oid(21)) }, 300],
    [{ rootAllocationId: String(oid(6)), accountId: String(oid(20)) }, 0]]) test('Repository filter and all-status metadata ' + JSON.stringify(query), async () => {
    const f = summaryMemoryRepository(), r = await f.repo.read({ ...summaryQuery, ...query });
    assert.equal(r.totals.totalCashOut, amount); if (query.accountId) assert.equal(r.paymentAccount.accountId, query.accountId);
    assert.equal(f.state.sessions, 0); assert.ok(f.cursors.every(c => c.closed));
});
test('WIB parent-first scan never pushes account/subtree filters or pagination ahead of validation', () => {
    const parsed = { ...summaryQuery, periodStart: new Date('2026-10-31T17:00Z'), periodEndExclusive: new Date('2026-11-30T17:00Z'), accountId: String(oid(20)), rootAllocationId: String(oid(4)) };
    const pipeline = cashOutSummaryMonthlyPipeline(parsed, summaryCutoff);
    assert.deepEqual(Object.keys(pipeline[0].$match).sort(), ['postedAt', 'status', 'type']);
    assert.deepEqual(pipeline[1], { $sort: { postedAt: -1, _id: -1 } });
    const joins = pipeline.filter(s => s.$lookup && s.$lookup.from.endsWith('ledgers'));
    assert.equal(joins.length, 2); assert.ok(joins.every(s => s.$lookup.pipeline[0].$limit === 2 && !s.$lookup.pipeline.some(p => p.$match)));
});
test('History pipelines retain outside-month records and global orphan witnesses', () => {
    const pipeline = cashOutSummaryAllocationHistoryPipeline([String(oid(3))]);
    assert.deepEqual(Object.keys(pipeline[0].$match), ['allocationId']);
    assert.ok(!JSON.stringify(pipeline).includes('2026-11'));
    assert.deepEqual(cashOutSummaryReversePipeline()[0], { $match: { transactionType: {$in:['CASH_OUT','CASH_OUT_REVERSAL']} } });
});
test('Callback retries reset all totals/budgets and retain the request cutoff', async () => {
    const f = summaryMemoryRepository({ retry: true }); let tick = summaryCutoff.getTime(); f.repo.now = () => new Date(tick++);
    const r = await f.repo.read(summaryQuery); assert.equal(r.totals.totalCashOut, 1000);
    assert.equal(r.cutoffExclusive, summaryCutoff.toISOString());
    const monthReads = f.calls.filter(c => c.name === 'financial_transactions' && c.pipeline); assert.equal(monthReads.length, 2);
    assert.equal(monthReads[0].pipeline[0].$match.postedAt.$lt.getTime(), monthReads[1].pipeline[0].$match.postedAt.$lt.getTime());
});
test('Intervening metadata/source change does not mix one response; later requests see it', async () => {
    let changed = false;
    const f = summaryMemoryRepository({ afterRead: (_name, fixture) => {
        if (changed) return; changed = true; fixture.control.revision = 9; fixture.allocations[0].name = 'Renamed';
    } });
    const a = await f.repo.read(summaryQuery), b = await f.repo.read(summaryQuery);
    assert.equal(a.hierarchyRevision, 8); assert.equal(a.nodes[0].name, 'Synthetic A');
    assert.equal(b.hierarchyRevision, 9); assert.equal(b.nodes.find(n => n.allocationId === String(oid(1))).name, 'Renamed');
});
test('Unknown valid targets are explicit not-found errors', async () => {
    for (const key of ['rootAllocationId', 'accountId']) {
        const f = summaryMemoryRepository(); await assert.rejects(f.repo.read({ ...summaryQuery, [key]: String(oid(999)) }), CashOutSummaryNotFoundError);
        assert.equal(f.state.sessions, 0); assert.ok(f.cursors.every(c => c.closed));
    }
});
test('Invalid query opens no session or cursor', async () => {
    const f = summaryMemoryRepository(); await assert.rejects(f.repo.read({ month: 'bad' }), CashOutSummaryQueryError);
    assert.equal(f.calls.length, 0); assert.equal(f.state.sessions, 0);
});
for (const key of ['nodes', 'monthlyTransactions', 'historyRows', 'inputBytes', 'outputBytes']) test('Explicit whole-response work limit: ' + key, async () => {
    const f = summaryMemoryRepository({ limits: { [key]: 1 } });
    await assert.rejects(f.repo.read(summaryQuery), CashOutSummaryLimitError);
    assert.equal(f.state.sessions, 0); assert.ok(f.cursors.every(c => c.closed));
});
test('Combined history budget is shared across probes, never multiplied per LEAF', async () => {
    const fixture = summaryExpenseFixture([1]), exact = summaryMemoryRepository({ fixture, limits: { historyRows: 5, monthlyTransactions: 1, nodes: 7 } });
    assert.equal((await exact.repo.read(summaryQuery)).totals.totalCashOut, 1); // reverse 1 + Allocation 2 + physical 2
    const excess = summaryMemoryRepository({ fixture, limits: { historyRows: 4 } });
    await assert.rejects(excess.repo.read(summaryQuery), CashOutSummaryLimitError);
});
test('Limits cannot be increased or set through HTTP query', async () => {
    for (const limits of [{ nodes: 1001 }, { inputBytes: Infinity }, { unknown: 1 }, { historyRows: 0 }]) assert.throws(() => summaryMemoryRepository({ limits }), TypeError);
    assert.equal(CASH_OUT_SUMMARY_LIMITS.nodes, 1000);
    await assert.rejects(summaryMemoryRepository().repo.read({ ...summaryQuery, nodes: '2000' }), CashOutSummaryQueryError);
});
for (const name of ['allocations', 'financial_transactions', 'allocation_ledgers', 'physical_account_ledgers']) test('Cursor/session cleanup on read failure in ' + name, async () => {
    const f = summaryMemoryRepository({ failCollection: name }); await assert.rejects(f.repo.read(summaryQuery), /Synthetic read failure/);
    assert.ok(f.cursors.every(c => c.closed)); assert.equal(f.state.sessions, 0);
});
const corruptions = [
    ['outside-month Allocation transition', f => { f.allocationEntries.find(e => e.transactionId.equals(oid(90))).balanceAfter++; }],
    ['outside-month duplicate Allocation debit', f => { const t = f.transactions.find(t => t._id.equals(oid(101))); t.postedAt = new Date('2025-01-01'); f.allocationEntries.push({ ...f.allocationEntries.find(e => e.transactionId.equals(t._id)), _id: oid(9999) }); }],
    ['global orphan Allocation Cash Out', f => f.allocationEntries.push({ ...f.allocationEntries.find(e => e.transactionType === 'CASH_OUT'), _id: oid(9999), transactionId: oid(9998) })],
    ['unknown owner in reverse Cash Out', f => { f.allocationEntries.find(e => e.transactionType === 'CASH_OUT').allocationId = oid(9999); }],
    ['outside-month physical orphan', f => f.physicalEntries.push({ ...f.physicalEntries[0], _id: oid(9999), transactionId: oid(9998) })],
    ['Reallocation counterpart wrong parent', f => { f.allocations.find(n => n._id.equals(oid(5))).parentId = oid(9999); }],
    ['duplicate optional payment metadata', f => f.accounts.push(f.accounts[0])],
    ['missing physical monthly entry', f => { f.physicalEntries = f.physicalEntries.filter(e => !e.transactionId.equals(oid(104))); }],
    ['extra wrong-owner monthly Allocation entry', f => f.allocationEntries.push({ ...f.allocationEntries.find(e => e.transactionId.equals(oid(104))), _id: oid(9999), allocationId: oid(3), entryNo: 2 })]
];
for (const [label, change] of corruptions) test('Fail closed and release resources: ' + label, async () => {
    const fixture = cashOutSummaryFixture(); change(fixture); const f = summaryMemoryRepository({ fixture });
    await assert.rejects(f.repo.read({ ...summaryQuery, accountId: String(oid(20)) }), CashOutSummaryDataError);
    assert.equal(f.state.sessions, 0); assert.ok(f.cursors.every(c => c.closed));
});
test('Overflow is rejected without a partial DTO, while exact safe maximum succeeds', async () => {
    const max = summaryMemoryRepository({ fixture: summaryExpenseFixture([Number.MAX_SAFE_INTEGER]) });
    assert.equal((await max.repo.read(summaryQuery)).totals.totalCashOut, Number.MAX_SAFE_INTEGER);
    const over = summaryMemoryRepository({ fixture: summaryExpenseFixture([Number.MAX_SAFE_INTEGER, 1]) });
    await assert.rejects(over.repo.read(summaryQuery), CashOutSummaryDataError); assert.equal(over.state.sessions, 0);
});
