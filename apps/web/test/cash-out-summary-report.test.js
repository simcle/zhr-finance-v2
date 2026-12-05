import { readCashOutSummaryMetrics } from '../src/services/cash-out-read-contract.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/services/api.js';
import { currentWibMonth } from '../src/services/dashboard.js';
import { formatRupiah } from '../src/utils/money.js';
import { canReadCashOutSummary, cashOutSummaryGuard, cashOutSummaryQuery, parseCashOutSummary, parseCashOutTransactions,
    readCashOutSummary, readCashOutTransactions, formatCashOutShare, cashOutDonutSegments, initialCashOutSummaryState, createCashOutSummaryWorkspace } from '../src/services/cash-out-summary-report.js';
import { cashOutSummaryFixture, cashOutDetailFixture, cashOutCatalog, cashOutAccounts, manyCashOutRecords, cashOutId as id } from '../test-support/cash-out-summary-fixture.js';
const month = '2026-11';
const deferred = () => { let resolve, reject; const promise = new Promise((r, j) => { resolve = r; reject = j; }); return { promise, resolve, reject }; };
function setup(overrides = {}) {
    const auth = { isAuthenticated: true, sessionEpoch: 1, user: { id: 'fixture-user', role: 'ADMIN' }, invalidateSession() { this.isAuthenticated = false; this.sessionEpoch++; } };
    const state = initialCashOutSummaryState(month), calls = { summary: [], detail: [], hierarchy: 0, accounts: [], routes: [] };
    const workspace = createCashOutSummaryWorkspace({ auth, state, router: { replace: async route => { calls.routes.push(route); } },
        readSummary: async (q, t) => { calls.summary.push({ ...q }); return overrides.summary ? overrides.summary(q, t) : cashOutSummaryFixture(q); },
        readDetail: async (q, t) => { calls.detail.push({ ...q }); return overrides.detail ? overrides.detail(q, t) : cashOutDetailFixture(q); },
        hierarchy: async context => { calls.hierarchy++; return overrides.hierarchy ? overrides.hierarchy(context) : cashOutCatalog(); },
        listAccounts: async q => { calls.accounts.push(q); return overrides.accounts ? overrides.accounts(q) : { items: cashOutAccounts(), hasNext: false }; } });
    return { auth, state, calls, workspace };
}
for (const role of ['ADMIN', 'FINANCE', 'VIEWER', 'anonymous']) test('Guard/access follows Reporting roles ' + role, async () => {
    const auth = { isAuthenticated: role !== 'anonymous', user: { role }, restoreSession: async () => {} };
    assert.equal(!!canReadCashOutSummary(auth), ['ADMIN', 'FINANCE'].includes(role));
    assert.deepEqual(await cashOutSummaryGuard(auth, { fullPath: '/reports/cash-out-summary' }), role === 'anonymous' ? { name: 'login', query: { redirect: '/reports/cash-out-summary' } } : role === 'VIEWER' ? { name: 'overview' } : true);
});
test('Initial month uses WIB across the UTC day/month boundary', () => {
    assert.equal(currentWibMonth(new Date('2026-11-30T17:00:00Z')), '2026-12');
    assert.equal(initialCashOutSummaryState().filters.month, currentWibMonth());
});
for (const filters of [{}, { rootAllocationId: id(1) }, { rootAllocationId: id(2) }, { rootAllocationId: id(3) }, { rootAllocationId: id(5) },
    { accountId: id(21) }, { accountId: id(22) }, { rootAllocationId: id(2), accountId: id(20) }, { rootAllocationId: id(7), accountId: id(20) }]) test('Exact Summary/detail filters and GROUP/LEAF contract ' + JSON.stringify(filters), () => {
    const q = { month, ...filters }, s = cashOutSummaryFixture(q), d = cashOutDetailFixture(q);
    assert.equal(parseCashOutSummary(s, q), s); assert.equal(parseCashOutTransactions(d, q), d);
    assert.deepEqual(s.totals, d.totals);
});
test('Frontend fixtures and real committed backend responses satisfy both public contracts', async () => {
    const { publicCashOutSummary } = await import('../../api/src/modules/reports/cash-out-summary-read-routes.js');
    const { publicCashOutTransactions } = await import('../../api/src/modules/reports/cash-out-summary-transactions-domain.js');
    const { summaryMemoryRepository } = await import('../../api/test-support/cash-out-summary-fixture.js');
    for (const filters of [{}, { rootAllocationId: id(2) }, { rootAllocationId: id(3), accountId: id(20) }]) {
        const q = { month, ...filters };
        const legacySummary=cashOutSummaryFixture(q);
        assert.deepEqual(publicCashOutSummary(legacySummary,q),{...legacySummary,totals:{...legacySummary.totals,...readCashOutSummaryMetrics(legacySummary.totals)},nodes:legacySummary.nodes.map(node=>({...node,...readCashOutSummaryMetrics(node)}))});
        const legacyDetail=cashOutDetailFixture(q);
        assert.deepEqual(publicCashOutTransactions(legacyDetail,q),{...legacyDetail,totals:{...legacyDetail.totals,...readCashOutSummaryMetrics(legacyDetail.totals)}});
        const repo = summaryMemoryRepository().repo, s = await repo.read(q), d = await repo.readTransactions(q);
        assert.equal(parseCashOutSummary(s, q), s); assert.equal(parseCashOutTransactions(d, q), d);
    }
});
test('All hierarchy rollups and disjoint chart reconcile without double-counting KPI', () => {
    const s = parseCashOutSummary(cashOutSummaryFixture(), { month });
    assert.equal(s.totals.totalCashOut, 1000);
    assert.equal(s.nodes.reduce((sum, n) => sum + n.totalCashOut, 0), 2600);
    assert.deepEqual(s.chartNodeIds, [id(1), id(6)]);
    const segments = cashOutDonutSegments(s);
    assert.deepEqual(segments.map(n => [n.start, n.length]), [[0, 600000], [600000, 400000]]);
    assert.deepEqual(cashOutSummaryFixture({ month, rootAllocationId: id(2) }).chartNodeIds, [id(3), id(4)]);
});
test('Zero values remain zeros, percentages null, no invented chart category', () => {
    const q = { month }, s = cashOutSummaryFixture(q, { empty: true }), d = cashOutDetailFixture(q, { empty: true });
    parseCashOutSummary(s, q); parseCashOutTransactions(d, q);
    assert.equal(formatRupiah(s.totals.totalCashOut), 'Rp0'); assert.equal(formatCashOutShare(null), '—'); assert.deepEqual(cashOutDonutSegments(s), []);
});
test('BigInt-safe geometry preserves maximum Rupiah and tiny category values', () => {
    const q = { month }, s = cashOutSummaryFixture(q, { records: [{ id: 101, amount: Number.MAX_SAFE_INTEGER - 1, account: 20, leaf: 3 }, { id: 104, amount: 1, account: 22, leaf: 7 }] });
    parseCashOutSummary(s, q); const segments = cashOutDonutSegments(s);
    assert.equal(s.totals.totalCashOut, Number.MAX_SAFE_INTEGER); assert.equal(formatRupiah(s.totals.totalCashOut), 'Rp9.007.199.254.740.991');
    assert.equal(segments.length, 2); assert.equal(segments[1].node.totalCashOut, 1);
    assert.equal(segments.reduce((s, n) => s + n.length, 0), 1000000);
    assert.equal(formatCashOutShare(3333), '33,33%'); assert.equal(formatCashOutShare(10000), '100,00%');
});
for (const [label, mutate] of [
    ['private top', r => { r.secret = 'PRIVATE'; }], ['private node', r => { r.nodes[0].version = 1; }], ['wrong filtered total', r => { r.totals.totalCashOut++; }],
    ['unsafe amount', r => { r.totals.totalCashOut = Number.MAX_SAFE_INTEGER + 1; }], ['count mismatch', r => { r.totals.allocationEntryCount++; }],
    ['rollup mismatch', r => { r.nodes[0].totalCashOut++; }], ['overlapping chart', r => { r.chartNodeIds.push(id(3)); }], ['missing chart node', r => { r.chartNodeIds.pop(); }],
    ['duplicate node', r => { r.nodes.push(r.nodes[0]); }], ['wrong depth', r => { r.nodes[2].depth++; }], ['wrong parent', r => { r.nodes[2].parentId = id(7); }],
    ['wrong order', r => { r.nodes.reverse(); }], ['unknown status', r => { r.nodes[0].status = 'MISSING'; }], ['wrong percentage', r => { r.nodes[0].shareOfFilteredTotalBps++; }],
    ['posting-time metadata claim', r => { r.hierarchyBasis = 'historical'; }], ['bad snapshot', r => { r.snapshotAt = 'bad'; }], ['wrong period', r => { r.periodStart = '2026-11-01T00:00:00.000Z'; }],
    ['wrong scope', r => { r.scope.rootAllocationId = id(2); }]
]) test('Reject invalid Summary: ' + label, () => {
    const s = cashOutSummaryFixture(); mutate(s); assert.throws(() => parseCashOutSummary(s, { month }), ApiError);
});
for (const [label, mutate] of [
    ['description', r => { r.rows[0].description = 'unapproved'; }], ['account label', r => { r.rows[0].accountName = 'unapproved'; }],
    ['wrong amount', r => { r.rows[0].amount++; }], ['negative', r => { r.rows[0].amount = -1; }], ['fraction', r => { r.rows[0].amount = .5; }],
    ['duplicate', r => { r.rows[1].transactionId = r.rows[0].transactionId; }], ['bad order', r => { r.rows.reverse(); }], ['wrong type', r => { r.rows[0].type = 'CASH_IN'; }],
    ['wrong status', r => { r.rows[0].status = 'DRAFT'; }], ['outside month', r => { r.rows[0].postedAt = r.periodEndExclusive; }],
    ['cutoff boundary', r => { r.rows[0].postedAt = r.cutoffExclusive; }], ['bad ID', r => { r.rows[0].accountId = 'bad'; }], ['bad effective date', r => { r.rows[0].transactionAt = 'bad'; }],
    ['wrong page size', r => { r.pagination.limit = 100; }], ['unexpected cursor', r => { r.pagination.nextCursor = 'bad'; }], ['private pagination', r => { r.pagination.totalPages = 1; }]
]) test('Reject invalid detail: ' + label, () => {
    const d = cashOutDetailFixture(); mutate(d); assert.throws(() => parseCashOutTransactions(d, { month }), ApiError);
});
test('Next cursor binds scope/date/last row; malformed/cross-scope cursors fail closed', () => {
    const q = { month, limit: 2 }, d = cashOutDetailFixture(q); parseCashOutTransactions(d, q);
    for (const change of [{ month: '2026-10' }, { rootAllocationId: id(2) }, { id: id(999) }, { postedAt: 'bad' }, { v: 2 }]) {
        const r = structuredClone(d), c = JSON.parse(Buffer.from(r.pagination.nextCursor, 'base64url').toString());
        r.pagination.nextCursor = Buffer.from(JSON.stringify({ ...c, ...change })).toString('base64url');
        assert.throws(() => parseCashOutTransactions(r, q), ApiError);
    }
});
for (const q of [{}, { month: '2026-13' }, { month: '0999-01' }, { month, accountId: 'bad' }, { month, cursor: 'bad' }, { month, limit: 2 }, { month, skip: 0 }]) test('Invalid Summary query has no request ' + JSON.stringify(q), async () => {
    assert.throws(() => cashOutSummaryQuery(q), TypeError);
});
test('Transport GET uses exact allowlists, same-origin/no-store and AbortSignal without altering DTO bytes', async () => {
    const original = globalThis.fetch, calls = [], controller = new AbortController();
    globalThis.fetch = async (path, options) => { calls.push({ path, options }); const u = new URL(path, 'http://fixture.test'), q = Object.fromEntries(u.searchParams);
        if (q.limit) q.limit = +q.limit;
        return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => u.pathname.endsWith('/transactions') ? cashOutDetailFixture(q) : cashOutSummaryFixture(q) }; };
    try {
        await readCashOutSummary({ month, accountId: '', rootAllocationId: '' }, { signal: controller.signal });
        await readCashOutTransactions({ month, accountId: id(21), rootAllocationId: id(2), limit: 50 }, { signal: controller.signal });
        assert.equal(calls[0].path, '/api/v1/reports/cash-out-summary?month=2026-11');
        assert.equal(calls[1].path, '/api/v1/reports/cash-out-summary/transactions?month=2026-11&rootAllocationId=' + id(2) + '&accountId=' + id(21) + '&limit=50');
        for (const c of calls) { assert.equal(c.options.method, 'GET'); assert.equal(c.options.credentials, 'same-origin'); assert.equal(c.options.cache, 'no-store'); assert.equal(c.options.signal, controller.signal); assert.equal(c.options.body, undefined); }
    } finally { globalThis.fetch = original; }
});
test('Transport sanitizes server error messages and rejects non-JSON/malformed successes', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async () => ({ ok: false, status: 500, headers: { get: () => 'application/json' }, json: async () => ({ error: { code: 'CASH_OUT_SUMMARY_DATA_INVALID', message: 'PRIVATE DATABASE DETAILS' } }) });
        await assert.rejects(readCashOutSummary({ month }), e => e instanceof ApiError && !e.message.includes('PRIVATE'));
        globalThis.fetch = async () => ({ ok: true, headers: { get: () => 'text/html' } }); await assert.rejects(readCashOutSummary({ month }), ApiError);
        globalThis.fetch = async () => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => { throw Error('PRIVATE'); } }); await assert.rejects(readCashOutTransactions({ month }), ApiError);
    } finally { globalThis.fetch = original; }
});
test('Mount/start is idempotent: one Summary, metadata-only hierarchy and all-status catalog, no initial detail', async () => {
    const v = setup(); await v.workspace.start(); await v.workspace.start();
    assert.deepEqual(v.calls.summary, [{ month }]); assert.equal(v.calls.detail.length, 0); assert.equal(v.calls.hierarchy, 1);
    assert.deepEqual(v.calls.accounts, [{ type: 'ALL', status: 'ALL', page: 0 }]); assert.equal(v.state.summary.totals.totalCashOut, 1000);
});
test('Global filters update Summary and close detail without automatically opening another scope', async () => {
    const v = setup({ detail: async q => cashOutDetailFixture(q, { records: manyCashOutRecords() }) }); await v.workspace.start();
    await v.workspace.setFilters({ rootAllocationId: id(2) }); assert.equal(v.calls.summary.length, 2); assert.equal(v.calls.detail.length, 0);
    await v.workspace.openTransactions(id(2)); await v.workspace.next(); assert.equal(v.state.page, 2); assert.ok(v.calls.detail.at(-1).cursor);
    const count = v.calls.detail.length;
    await v.workspace.setFilters({ month: '2026-12' }); assert.equal(v.state.page, 1); assert.equal(v.state.detailScope, null); assert.equal(v.state.detail, null); assert.equal(v.calls.detail.length, count);
    await v.workspace.openTransactions(id(2)); assert.equal(v.calls.detail.at(-1).month, '2026-12'); assert.equal(v.calls.detail.at(-1).cursor, undefined);
    await v.workspace.setFilters({ accountId: id(20) }); assert.equal(v.calls.summary.at(-1).accountId, id(20)); assert.equal(v.state.detailScope, null);
    await v.workspace.openTransactions(id(2)); assert.equal(v.calls.detail.at(-1).accountId, id(20));
    const summaries = v.calls.summary.length; await v.workspace.setFilters({ accountId: id(20) }); assert.equal(v.calls.summary.length, summaries);
});
test('Node action only loads detail; Summary KPI stays authoritative; Previous uses retained cursor history', async () => {
    const v = setup({ detail: async q => cashOutDetailFixture(q, { records: manyCashOutRecords(101) }) }); await v.workspace.start();
    await v.workspace.openTransactions(id(3)); await v.workspace.next(); await v.workspace.next(); assert.equal(v.state.page, 3);
    const cursor = v.calls.detail[1].cursor; await v.workspace.previous(); assert.equal(v.state.page, 2); assert.equal(v.calls.detail.at(-1).cursor, cursor);
    await v.workspace.previous(); assert.equal(v.state.page, 1); assert.equal(v.calls.detail.at(-1).cursor, undefined);
    assert.equal(v.calls.summary.length, 1); assert.equal(v.state.summary.totals.totalCashOut, 1000); assert.equal(v.state.detail.totals.totalCashOut, 101);
    v.workspace.closeTransactions(); assert.equal(v.state.detail, null); assert.equal(v.state.detailScope, null);
});
test('Refresh loads report, active detail and both catalogs once, without clearing off-first-page selected account', async () => {
    const v = setup({ accounts: async q => ({ items: [cashOutAccounts()[q.page === 0 ? 0 : 1]], hasNext: q.page === 0 }) });
    await v.workspace.start(); await v.workspace.loadAccounts(); await v.workspace.setFilters({ accountId: id(21), rootAllocationId: id(2) }); await v.workspace.openTransactions(id(2));
    const counts = [v.calls.summary.length, v.calls.detail.length, v.calls.hierarchy, v.calls.accounts.length];
    await v.workspace.refresh(); assert.deepEqual([v.calls.summary.length, v.calls.detail.length, v.calls.hierarchy, v.calls.accounts.length], counts.map(n => n + 1));
    assert.equal(v.state.filters.accountId, id(21)); assert.equal(v.state.selectedAccount.id, id(21)); assert.equal(v.calls.accounts.at(-1).page, 0);
});
test('Catalog failures are contextual, preserve financial report, and recover without duplicate Summary reads', async () => {
    let fail = true;
    const v = setup({ hierarchy: async () => { if (fail) throw Error('PRIVATE'); return cashOutCatalog(); }, accounts: async () => { if (fail) throw Error('PRIVATE'); return { items: [], hasNext: false }; } });
    await v.workspace.start(); assert.equal(v.state.summary.totals.totalCashOut, 1000); assert.ok(v.state.accountError); assert.ok(v.state.allocationError);
    fail = false; await Promise.all([v.workspace.loadAccounts(true), v.workspace.loadHierarchy()]); assert.equal(v.state.accountError, ''); assert.equal(v.state.allocationError, ''); assert.equal(v.calls.summary.length, 1);
});
test('Filter change immediately clears old financial data, aborts old read and rejects stale fulfillment', async () => {
    const old = deferred(), latest = deferred(), signals = [];
    const v = setup({ summary: (q, t) => { signals.push(t.signal); return q.month === month ? old.promise : latest.promise; } });
    const first = v.workspace.start(), second = v.workspace.setFilters({ month: '2026-12' }); assert.equal(signals[0].aborted, true); assert.equal(v.state.summary, null);
    latest.resolve(cashOutSummaryFixture({ month: '2026-12' })); await second;
    old.resolve(cashOutSummaryFixture({ month })); await first; assert.equal(v.state.summary.month, '2026-12');
});
test('Late detail response cannot overwrite a newer scope or reappear after closing', async () => {
    const old = deferred(), signals = [];
    const v = setup({ detail: (q, t) => { signals.push(t.signal); return q.rootAllocationId === id(3) ? old.promise : Promise.resolve(cashOutDetailFixture(q)); } });
    await v.workspace.start(); const first = v.workspace.openTransactions(id(3)); await v.workspace.openTransactions(id(4)); assert.equal(signals[0].aborted, true);
    old.resolve(cashOutDetailFixture({ month, rootAllocationId: id(3), limit: 50 })); await first; assert.equal(v.state.detail.appliedFilters.rootAllocationId, id(4));
    v.workspace.closeTransactions(); assert.equal(v.state.detail, null);
});
for (const status of [401, 403, 404, 500, 503]) test('Sanitized operational error ' + status, async () => {
    const v = setup({ summary: async () => { throw new ApiError(status, status === 503 ? 'CASH_OUT_SUMMARY_TOO_LARGE' : status === 500 ? 'CASH_OUT_SUMMARY_DATA_INVALID' : 'REQUEST_ERROR', 'PRIVATE'); } });
    await v.workspace.start(); assert.equal(v.state.summary, null); assert.ok(!v.state.error.includes('PRIVATE'));
    if (status === 401) { assert.equal(v.auth.isAuthenticated, false); assert.equal(v.calls.routes[0].query.redirect, '/reports/cash-out-summary'); }
    else if (status === 403) { assert.equal(v.state.forbidden, true); assert.deepEqual(v.state.accounts, []); }
    else assert.ok(v.state.error);
});
for (const outcome of ['success', '401']) for (const change of ['epoch', 'user', 'role', 'anonymous', 'unmount']) test('Session/lifecycle protection discards old ' + outcome + ': ' + change, async () => {
    const wait = deferred(), v = setup({ summary: () => wait.promise }); const run = v.workspace.start();
    if (change === 'epoch') v.auth.sessionEpoch++;
    if (change === 'user') v.auth.user.id = 'other-user';
    if (change === 'role') v.auth.user.role = 'VIEWER';
    if (change === 'anonymous') v.auth.isAuthenticated = false;
    if (change === 'unmount') v.workspace.dispose();
    if (outcome === '401') wait.reject(new ApiError(401, 'UNAUTHORIZED', 'PRIVATE')); else wait.resolve(cashOutSummaryFixture());
    await run;
    assert.equal(v.state.summary, null); assert.equal(v.calls.routes.length, 0);
});
test('Loaded old financial values disappear immediately under changed month labels', async () => {
    const wait = deferred(), v = setup({ summary: q => q.month === month ? Promise.resolve(cashOutSummaryFixture(q)) : wait.promise });
    await v.workspace.start(); await v.workspace.openTransactions(id(2)); assert.ok(v.state.summary); assert.ok(v.state.detail);
    const run = v.workspace.setFilters({ month: '2026-12' });
    assert.equal(v.state.filters.month, '2026-12'); assert.equal(v.state.summary, null); assert.equal(v.state.detail, null); assert.equal(v.state.page, 1);
    wait.resolve(cashOutSummaryFixture({ month: '2026-12' })); await run;
    assert.equal(v.state.summary.month, '2026-12'); assert.equal(v.state.detail, null); assert.equal(v.state.detailScope, null);
});
test('Unabortable catalog completions cannot restore metadata after a session reset', async () => {
    const h = deferred(), a = deferred(), v = setup({ hierarchy: () => h.promise, accounts: () => a.promise });
    const run = v.workspace.start(); v.auth.sessionEpoch++; v.workspace.reset();
    h.resolve(cashOutCatalog()); a.resolve({ items: cashOutAccounts(), hasNext: false }); await run;
    assert.deepEqual(v.state.allocations, []); assert.deepEqual(v.state.accounts, []); assert.equal(v.state.summary, null);
});
test('Malformed JSON auth errors preserve HTTP 401/403 for session and role handling', async () => {
    const original = globalThis.fetch;
    try {
        for (const status of [401, 403]) {
            globalThis.fetch = async () => ({ ok: false, status, headers: { get: () => 'application/json' }, json: async () => { throw Error('PRIVATE'); } });
            await assert.rejects(readCashOutSummary({ month }), e => e instanceof ApiError && e.status === status && !e.message.includes('PRIVATE'));
        }
    } finally { globalThis.fetch = original; }
});
test('Viewer/anonymous/disposed workspace never requests reports or catalogs', async () => {
    for (const role of ['VIEWER', 'anonymous', 'disposed']) {
        const v = setup(); if (role === 'anonymous') v.auth.isAuthenticated = false; else if (role === 'disposed') v.workspace.dispose(); else v.auth.user.role = role;
        await v.workspace.start(); await v.workspace.refresh(); await v.workspace.openTransactions(id(3));
        assert.equal(v.calls.summary.length, 0); assert.equal(v.calls.detail.length, 0); assert.equal(v.calls.accounts.length, 0);
    }
});
