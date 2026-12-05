import { cashOutReporting } from '@zhr-finance/contracts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal128 } from 'mongodb';
import {
    parseCashOutSummaryQuery, summaryHierarchy, summaryAccount, summarySelection, createCashOutSummary,
    summaryShare, CashOutSummaryDataError, CashOutSummaryQueryError, CashOutSummaryNotFoundError
} from '../src/modules/reports/cash-out-summary-domain.js';
import { publicCashOutSummary } from '../src/modules/reports/cash-out-summary-read-routes.js';
import { cashOutSummaryFixture, summaryExpenseFixture, summaryMonthlyEnvelopes, summaryOid as oid, summaryCutoff } from '../test-support/cash-out-summary-fixture.js';

function build(f = cashOutSummaryFixture(), query = { month: '2026-11' }, cutoff = summaryCutoff) {
    const parsed = parseCashOutSummaryQuery(query), tree = summaryHierarchy(f.allocations, f.control);
    const s = createCashOutSummary({ tree, parsed, cutoff, paymentAccount: parsed.accountId ? summaryAccount(f.accounts.find(a => String(a._id) === parsed.accountId)) : null });
    for (const t of summaryMonthlyEnvelopes(f, parsed, cutoff)) s.add(t);
    return s.finish(summaryCutoff.toISOString());
}

test('Posted Cash Out is counted once, with distinct transaction/Allocation-entry concepts', () => {
    const r = build(); assert.deepEqual(r.totals, { ...cashOutReporting({ordinaryCashOut:{amount:1000,count:4}}),reversalTransactionCount:0,activityTransactionCount:4,totalCashOut: 1000, uniqueTransactionCount: 4, allocationEntryCount: 4 });
    assert.equal(r.nodes.filter(n => n.nodeKind === 'LEAF').reduce((s, n) => s + n.totalCashOut, 0), 1000);
    assert.equal(r.nodes.filter(n => n.nodeKind === 'GROUP').reduce((s, n) => s + n.totalCashOut, 0), 1600);
    assert.deepEqual(r.chartNodeIds, [oid(1), oid(6)].map(String));
    assert.deepEqual(r.nodes.map(n => [n.allocationId, n.totalCashOut]), [[1, 600], [5, 0], [2, 600], [3, 300], [4, 300], [6, 400], [7, 400]].map(([id, n]) => [String(oid(id)), n]));
    assert.equal(r.hierarchyRevision, 8); assert.equal(r.hierarchyBasis, 'current'); assert.equal(r.metadataBasis, 'current');
    assert.deepEqual(publicCashOutSummary(r, { month: '2026-11' }), r);
});
for (const [query, total, count, nodes, chart] of [
    [{ rootAllocationId: String(oid(2)) }, 600, 3, [2, 3, 4], [3, 4]],
    [{ rootAllocationId: String(oid(4)) }, 300, 1, [4], [4]],
    [{ accountId: String(oid(20)) }, 300, 2, [1, 5, 2, 3, 4, 6, 7], [1]],
    [{ accountId: String(oid(21)), rootAllocationId: String(oid(2)) }, 300, 1, [2, 3, 4], [4]],
    [{ accountId: String(oid(20)), rootAllocationId: String(oid(6)) }, 0, 0, [6, 7], []]
]) test('Authoritative conjunctive scope ' + JSON.stringify(query), () => {
    const q = { month: '2026-11', ...query }, r = build(undefined, q);
    assert.equal(r.totals.totalCashOut, total); assert.equal(r.totals.uniqueTransactionCount, count);
    assert.deepEqual(r.nodes.map(n => n.allocationId), nodes.map(n => String(oid(n))));
    assert.deepEqual(r.chartNodeIds, chart.map(n => String(oid(n))));
    assert.equal(r.nodes[0].depth, 0); assert.deepEqual(publicCashOutSummary(r, q), r);
    if (query.accountId) assert.equal(r.paymentAccount.accountId, query.accountId);
});
test('LEAF scope preserves its real parent and complete current ancestor breadcrumb', () => {
    const r = build(undefined, { month: '2026-11', rootAllocationId: String(oid(4)) });
    assert.deepEqual(r.scope.ancestorPath.map(n => n.allocationId), [1, 2].map(n => String(oid(n))));
    assert.equal(r.nodes[0].parentId, String(oid(2))); assert.equal(r.nodes[0].shareOfFilteredTotalBps, 10000);
});
test('Historical grouping includes non-ACTIVE GROUP/LEAF metadata and does not choose policy shares', () => {
    const f = cashOutSummaryFixture(); f.policy = { basisPoints: 0 };
    const r = build(f); assert.equal(r.nodes[0].status, 'ARCHIVED'); assert.equal(r.nodes[2].status, 'INACTIVE');
    f.allocations.find(n => n._id.equals(oid(2))).name = 'Renamed current group';
    const renamed = build(f); assert.deepEqual(renamed.totals, r.totals); assert.ok(renamed.nodes.some(n => n.name === 'Renamed current group'));
});
test('Cash In, Book Transfer, Reallocation, VOIDED and draft parents contribute no expense', () => {
    const f = cashOutSummaryFixture(); assert.ok(f.transactions.some(t => t.status === 'DRAFT'));
    assert.equal(build(f).totals.totalCashOut, 1000);
});
test('Empty valid period/hierarchy uses zero counts and null percentages, not invented data', () => {
    const f = cashOutSummaryFixture(); const r = build(f, { month: '2025-01' });
    assert.deepEqual(r.totals, { ...cashOutReporting({ordinaryCashOut:{amount:0,count:0}}),reversalTransactionCount:0,activityTransactionCount:0,totalCashOut: 0, uniqueTransactionCount: 0, allocationEntryCount: 0 });
    assert.ok(r.nodes.every(n => n.totalCashOut === 0 && n.shareOfFilteredTotalBps === null));
    f.allocations = []; f.transactions = []; const empty = build(f);
    assert.deepEqual(empty.nodes, []); assert.deepEqual(empty.chartNodeIds, []); assert.deepEqual(publicCashOutSummary(empty, { month: '2026-11' }), empty);
});
test('Selected existing empty GROUP is a valid zero scope', () => {
    const f = cashOutSummaryFixture(); f.allocations.push({ _id: oid(9), parentId: null, nodeKind: 'GROUP', name: 'Empty', status: 'INACTIVE' });
    const q = { month: '2026-11', rootAllocationId: String(oid(9)) }, r = build(f, q);
    assert.equal(r.nodes.length, 1); assert.equal(r.totals.totalCashOut, 0); assert.deepEqual(publicCashOutSummary(r, q), r);
});
for (const [month, dates, expected] of [
    ['2026-11', ['2026-10-31T16:59:59.999Z', '2026-10-31T17:00:00.000Z', '2026-11-30T16:59:59.999Z', '2026-11-30T17:00:00.000Z'], 6],
    ['2024-02', ['2024-02-29T16:59:59.999Z', '2024-02-29T17:00:00.000Z'], 1],
    ['2026-12', ['2026-11-30T17:00:00.000Z', '2026-12-31T16:59:59.999Z', '2026-12-31T17:00:00.000Z'], 3]
]) test('WIB inclusive/exclusive boundaries ' + month, () => {
    const amounts = dates.map((_, i) => 1 << i), r = build(summaryExpenseFixture(amounts, dates), { month }, new Date('2028-01-01'));
    assert.equal(r.totals.totalCashOut, expected);
});
test('cutoff is exclusive and ledger/effective dates do not select the reporting month', () => {
    const f = summaryExpenseFixture([10, 20], ['2026-11-03T00:00:00Z', '2026-11-04T00:00:00Z']);
    for (const e of [...f.physicalEntries, ...f.allocationEntries]) e.createdAt = new Date('1990-01-01');
    const r = build(f, { month: '2026-11' }, new Date('2026-11-04T00:00:00Z'));
    assert.equal(r.totals.totalCashOut, 10);
});
test('Maximum safe integer remains exact; independent safe rows overflow closed', () => {
    const r = build(summaryExpenseFixture([Number.MAX_SAFE_INTEGER]));
    assert.equal(r.totals.totalCashOut, Number.MAX_SAFE_INTEGER); assert.equal(r.nodes.find(n => n.nodeKind === 'LEAF' && n.totalCashOut > 0).shareOfFilteredTotalBps, 10000);
    assert.throws(() => build(summaryExpenseFixture([Number.MAX_SAFE_INTEGER, 1])), CashOutSummaryDataError);
});
test('Exact half-up percentages use filtered total; rounded shares are never redistributed', () => {
    const r = build(summaryExpenseFixture([1, 1, 1]));
    assert.deepEqual(r.nodes.filter(n => n.nodeKind === 'LEAF' && n.totalCashOut).map(n => n.shareOfFilteredTotalBps), [3333, 3333, 3333]);
    assert.equal(summaryShare(1n, 32n), 313); assert.equal(summaryShare(0n, 0n), null);
});
const corruptions = [
    ['missing physical', f => f.physicalEntries.splice(f.physicalEntries.findIndex(e => e.transactionId.equals(oid(101))), 1)],
    ['missing allocation', f => f.allocationEntries.splice(f.allocationEntries.findIndex(e => e.transactionId.equals(oid(101))), 1)],
    ...['physicalEntries', 'allocationEntries'].flatMap(key => [
        ['extra ' + key, f => f[key].push({ ...f[key].find(e => e.transactionId.equals(oid(101))), _id: oid(8000), entryNo: 2 })],
        ['wrong owner ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101)))[key === 'physicalEntries' ? 'accountId' : 'allocationId'] = oid(99); }],
        ['wrong direction ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101))).direction = 'IN'; }],
        ['wrong amount ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101))).amount++; }],
        ['wrong transition ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101))).balanceAfter++; }],
        ['malformed entry identity ' + key, f => { f[key].find(e => e.transactionId.equals(oid(101)))._id = 'bad'; }]
    ]),
    ['wrong Allocation type', f => { f.allocationEntries.find(e => e.transactionId.equals(oid(101))).transactionType = 'CASH_IN'; }],
    ['unknown account metadata', f => { f.accounts = f.accounts.filter(a => !a._id.equals(oid(20))); }],
    ['GROUP owner', f => { f.transactions.find(t => t._id.equals(oid(101))).allocationId = oid(1); }]
];
for (const [label, change] of corruptions) test('Ledger agreement fails closed: ' + label, () => {
    const f = cashOutSummaryFixture(); change(f);
    assert.throws(() => build(f), CashOutSummaryDataError);
    assert.throws(() => build(f, { month: '2026-11', rootAllocationId: String(oid(7)) }), CashOutSummaryDataError);
});
for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '100', Decimal128.fromString('100')]) test('Invalid financial amount ' + String(value), () => {
    const f = cashOutSummaryFixture(); f.transactions.find(t => t._id.equals(oid(101))).amount = value;
    assert.throws(() => build(f), CashOutSummaryDataError);
});
for (const [label, change] of [
    ['missing parent', f => { f.allocations[2].parentId = oid(99); }],
    ['cycle', f => { f.allocations[0].parentId = oid(2); }],
    ['duplicate node', f => f.allocations.push(f.allocations[0])],
    ['ROOT LEAF', f => { f.allocations[2].parentId = null; }],
    ['LEAF parent', f => { f.allocations[2].parentId = oid(4); }],
    ['bad name', f => { f.allocations[0].name = ' '; }],
    ['unknown status', f => { f.allocations[0].status = 'DRAFT'; }],
    ['bad revision', f => { f.control.revision = -1; }]
]) test('Global hierarchy rejects unrelated corruption: ' + label, () => {
    const f = cashOutSummaryFixture(); change(f);
    assert.throws(() => build(f, { month: '2026-11', rootAllocationId: String(oid(7)) }), CashOutSummaryDataError);
});
test('Deep hierarchy is iterative, deterministically ordered and covers every ancestor', () => {
    const f = summaryExpenseFixture([1]); f.allocations = Array.from({ length: 1000 }, (_, i) => ({
        _id: oid(10000 + i), parentId: i === 0 ? null : oid(9999 + i), name: 'Deep', nodeKind: i === 999 ? 'LEAF' : 'GROUP', status: 'ARCHIVED'
    }));
    for (const t of f.transactions) if (t.type === 'CASH_OUT') t.allocationId = oid(10999);
    for (const e of f.allocationEntries) e.allocationId = oid(10999);
    const r = build(f); assert.equal(r.nodes.length, 1000); assert.ok(r.nodes.every(n => n.totalCashOut === 1));
    assert.deepEqual(publicCashOutSummary(r, { month: '2026-11' }), r);
});
test('Unknown subtree is 404-class, never a zero invented category', () => {
    assert.throws(() => summarySelection(summaryHierarchy([], { revision: 0, fenceVersion: 0 }), String(oid(9))), CashOutSummaryNotFoundError);
});
for (const query of [{}, null, [], { month: '2026-13' }, { month: '0999-12' }, { month: ['2026-11'] },
    { month: '2026-11', limit: '1' }, { month: '2026-11', rootAllocationId: '' }, { month: '2026-11', accountId: ['a'.repeat(24)] },
    { month: '2026-11', rootAllocationId: 'bad' }, { month: '2026-11', cursor: 'x' }]) test('Strict query ' + JSON.stringify(query), () => assert.throws(() => parseCashOutSummaryQuery(query), CashOutSummaryQueryError));
test('Canonical IDs and explicit WIB month parser are reused', () => {
    const q = parseCashOutSummaryQuery({ month: '2026-11', rootAllocationId: 'A'.repeat(24) });
    assert.equal(q.rootAllocationId, 'a'.repeat(24)); assert.equal(q.accountId, null);
    assert.equal(q.periodStart.toISOString(), '2026-10-31T17:00:00.000Z');
});
test('Query accessors/inherited months are never executed as filters', () => {
    const q = {}; Object.defineProperty(q, 'month', { enumerable: true, get() { throw Error('Accessor executed'); } });
    assert.throws(() => parseCashOutSummaryQuery(q), CashOutSummaryQueryError);
    assert.throws(() => parseCashOutSummaryQuery(Object.create({ month: '2026-11' })), CashOutSummaryQueryError);
});
test('Finishing a summary does not mutate LEAF accumulators or double-roll up ancestors', () => {
    const f = cashOutSummaryFixture(), parsed = parseCashOutSummaryQuery({ month: '2026-11' }), tree = summaryHierarchy(f.allocations, f.control);
    const s = createCashOutSummary({ tree, parsed, cutoff: summaryCutoff });
    for (const t of summaryMonthlyEnvelopes(f, parsed)) s.add(t);
    assert.deepEqual(s.finish(summaryCutoff.toISOString()), s.finish(summaryCutoff.toISOString()));
});
test('Repeated parent identity fails closed even with a different timestamp and outside the selected subtree', () => {
    const f = cashOutSummaryFixture(), original = f.transactions.find(t => t._id.equals(oid(101)));
    f.transactions.push({ ...original, postedAt: new Date('2026-11-01T00:00:00Z') });
    assert.throws(() => build(f), CashOutSummaryDataError);
    assert.throws(() => build(f, { month: '2026-11', rootAllocationId: String(oid(7)) }), CashOutSummaryDataError);
});
