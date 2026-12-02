import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { CashOutSummaryDataError, CashOutSummaryLimitError, CashOutSummaryNotFoundError } from '../src/modules/reports/cash-out-summary-domain.js';
import { summaryMemoryRepository, summaryOid as oid, summaryQuery } from '../test-support/cash-out-summary-fixture.js';

async function withApp(run) {
    const actor = oid(500), source = summaryMemoryRepository().repo, state = { role: 'ADMIN', active: true, reads: 0 };
    const cashOutSummary = { read: q => source.read(q), readTransactions: async q => { state.reads++; return source.readTransactions(q); } };
    const auth = { users: { findById: async () => ({ _id: actor, role: state.role, status: 'ACTIVE' }) }, sessions: { isActive: async () => state.active },
        authConfig: { jwtSecret: 'synthetic-cash-out-detail-test-only', cookieName: 'cash_out_detail', allowedOrigin: 'http://127.0.0.1:5173' } };
    const app = createApp({ auth, cashOutSummary });
    try {
        await app.ready(); const sign = options => app.jwt.sign({ sub: String(actor), jti: 'a'.repeat(64) }, options);
        const get = (query = '?month=2026-11', cookie = sign()) => app.inject({ method: 'GET', url: '/api/v1/reports/cash-out-summary/transactions' + query,
            headers: cookie ? { cookie: 'cash_out_detail=' + cookie } : {} });
        await run({ app, source, cashOutSummary, state, sign, get });
    } finally { await app.close(); }
}
for (const role of ['ADMIN', 'FINANCE', 'VIEWER', 'anonymous']) test('Detail authorization ' + role, () => withApp(async ({ state, get }) => {
    state.role = role; const r = await get(undefined, role === 'anonymous' ? null : undefined);
    assert.equal(r.statusCode, role === 'anonymous' ? 401 : role === 'VIEWER' ? 403 : 200);
    assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(state.reads, ['ADMIN', 'FINANCE'].includes(role) ? 1 : 0);
    assert.ok(!r.body.includes('PRIVATE')); if (r.statusCode === 200) assert.equal(r.json().totals.totalCashOut, 1000);
}));
test('Expired/revoked sessions do not invoke financial reads', () => withApp(async ({ get, sign, state }) => {
    assert.equal((await get(undefined, sign({ expiresIn: -60 }))).statusCode, 401);
    state.active = false; assert.equal((await get()).statusCode, 401); assert.equal(state.reads, 0);
}));
for (const query of ['', '?month=bad', '?month=2026-11&month=2026-12', '?month=2026-11&limit=1&limit=2',
    '?month=2026-11&accountId=bad', '?month=2026-11&rootAllocationId=', '?month=2026-11&limit=101', '?month=2026-11&cursor=bad',
    '?month=2026-11&cursor=a&cursor=b', '?month=2026-11&description=x', '?month=2026-11&skip=10']) test('HTTP query rejection ' + query, () => withApp(async ({ get, state }) => {
    const r = await get(query); assert.equal(r.statusCode, 400); assert.equal(r.json().error.code, 'VALIDATION_ERROR'); assert.equal(state.reads, 0);
    assert.equal(r.headers['cache-control'], 'no-store');
}));
test('HTTP cursor paging, ID forwarding, complete totals and Summary agreement', () => withApp(async ({ get, app, sign }) => {
    const first = (await get('?month=2026-11&limit=2')).json(); assert.deepEqual(first.rows.map(r => r.transactionId), [104, 103].map(n => String(oid(n))));
    const last = (await get('?month=2026-11&limit=2&cursor=' + first.pagination.nextCursor)).json(); assert.deepEqual(last.rows.map(r => r.transactionId), [102, 101].map(n => String(oid(n))));
    assert.equal(last.pagination.nextCursor, null); assert.deepEqual(first.totals, last.totals);
    const summary = await app.inject({ url: '/api/v1/reports/cash-out-summary?month=2026-11', headers: { cookie: 'cash_out_detail=' + sign() } });
    assert.equal(summary.statusCode, 200); assert.deepEqual(first.totals, summary.json().totals);
    assert.equal([...first.rows, ...last.rows].reduce((n, r) => n + BigInt(r.amount), 0n), BigInt(summary.json().totals.totalCashOut));
    const scoped = await get('?month=2026-11&rootAllocationId=' + String(oid(2)) + '&accountId=' + String(oid(21)));
    assert.equal(scoped.statusCode, 200); assert.equal(scoped.json().rows.length, 1); assert.equal(scoped.json().rows[0].allocationId, String(oid(4)));
}));
for (const [error, status, code] of [[new CashOutSummaryDataError('PRIVATE'), 500, 'CASH_OUT_SUMMARY_DATA_INVALID'],
    [new CashOutSummaryLimitError('PRIVATE'), 503, 'CASH_OUT_SUMMARY_TOO_LARGE'], [new CashOutSummaryNotFoundError('PRIVATE'), 404, 'NOT_FOUND'],
    [new Error('PRIVATE mongo details'), 500, 'INTERNAL_ERROR']]) test('Sanitized detail error ' + code, () => withApp(async ({ get, cashOutSummary }) => {
    cashOutSummary.readTransactions = async () => { throw error; }; const r = await get();
    assert.equal(r.statusCode, status); assert.equal(r.json().error.code, code); assert.ok(r.json().error.requestId); assert.ok(!r.body.includes('PRIVATE'));
    assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(r.headers['content-disposition'], undefined);
}));
for (const [label, change] of [
    ['description', r => { r.rows[0].description = 'unapproved'; }], ['account name', r => { r.rows[0].accountName = 'unapproved'; }],
    ['GROUP path', r => { r.rows[0].ancestorPath = []; }], ['summary nodes', r => { r.nodes = []; }], ['private top', r => { r.secret = 'PRIVATE'; }],
    ['private totals', r => { r.totals.guardVersion = 1; }], ['private filter', r => { r.appliedFilters.secret = 'PRIVATE'; }],
    ['private pagination', r => { r.pagination.totalPages = 1; }], ['historical basis', r => { r.hierarchyBasis = 'posting-time'; }],
    ['wrong month', r => { r.month = '2026-10'; }], ['wrong period', r => { r.periodStart = '2026-11-01T00:00:00.000Z'; }],
    ['invalid snapshot', r => { r.snapshotAt = 'bad'; }], ['invalid revision', r => { r.hierarchyRevision = -1; }],
    ['wrong filters', r => { r.appliedFilters.accountId = String(oid(20)); }], ['wrong full amount', r => { r.totals.totalCashOut++; }],
    ['count mismatch', r => { r.totals.allocationEntryCount++; }], ['unsafe money', r => { r.rows[0].amount = Number.MAX_SAFE_INTEGER + 1; }],
    ['fractional money', r => { r.rows[0].amount = 0.5; }], ['bad ID', r => { r.rows[0].transactionId = 'bad'; }],
    ['blank number', r => { r.rows[0].transactionNo = ' '; }], ['wrong type', r => { r.rows[0].type = 'CASH_IN'; }],
    ['wrong status', r => { r.rows[0].status = 'VOIDED'; }], ['bad effective date', r => { r.rows[0].transactionAt = 'bad'; }],
    ['outside month', r => { r.rows[0].postedAt = '2026-12-01T00:00:00.000Z'; }], ['cutoff', r => { r.rows[0].postedAt = r.cutoffExclusive; }],
    ['reordered', r => { r.rows.reverse(); }], ['duplicate ID', r => { r.rows[1].transactionId = r.rows[0].transactionId; }],
    ['wrong limit', r => { r.pagination.limit = 1; }], ['missing row', r => { r.rows.pop(); }],
    ['false more', r => { r.pagination.hasMore = true; }], ['unexpected cursor', r => { r.pagination.nextCursor = 'bad'; }]
]) test('Exact public detail allowlist/consistency: ' + label, () => withApp(async ({ get, cashOutSummary, source }) => {
    cashOutSummary.readTransactions = async () => { const r = await source.readTransactions(summaryQuery); change(r); return r; };
    const response = await get(); assert.equal(response.statusCode, 500); assert.equal(response.json().error.code, 'CASH_OUT_SUMMARY_DATA_INVALID');
    assert.ok(!response.body.includes('PRIVATE')); assert.equal(response.headers['cache-control'], 'no-store');
}));
test('Wrong hasMore cursor and after-cursor rows fail public serialization', () => withApp(async ({ get, cashOutSummary, source }) => {
    cashOutSummary.readTransactions = async query => { const r = await source.readTransactions(query); r.pagination.nextCursor = 'bad'; return r; };
    assert.equal((await get('?month=2026-11&limit=1')).statusCode, 500);
    const first = await source.readTransactions({ ...summaryQuery, limit: '1' });
    cashOutSummary.readTransactions = async query => { const r = await source.readTransactions(query); r.rows[0] = first.rows[0]; return r; };
    assert.equal((await get('?month=2026-11&limit=1&cursor=' + first.pagination.nextCursor)).statusCode, 500);
}));
test('Full transaction numbers remain unchanged; public output byte ceiling enforced', () => withApp(async ({ get, cashOutSummary, source }) => {
    cashOutSummary.readTransactions = async () => { const r = await source.readTransactions(summaryQuery); r.rows[0].transactionNo = 'LONG-' + 'X'.repeat(1000); return r; };
    assert.equal((await get()).json().rows[0].transactionNo.length, 1005);
    cashOutSummary.readTransactions = async () => { const r = await source.readTransactions(summaryQuery); r.rows[0].transactionNo = 'X'.repeat(2 * 1024 * 1024); return r; };
    const r = await get(); assert.equal(r.statusCode, 503); assert.equal(r.json().error.code, 'CASH_OUT_SUMMARY_TOO_LARGE');
}));
test('CSV remains unregistered and the JSON endpoint has no mutation route', () => withApp(async ({ app }) => {
    assert.equal((await app.inject('/api/v1/reports/cash-out-summary/export.csv?month=2026-11')).statusCode, 404);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/reports/cash-out-summary/transactions' })).statusCode, 404);
}));
