import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { CashOutSummaryDataError, CashOutSummaryLimitError, CashOutSummaryNotFoundError } from '../src/modules/reports/cash-out-summary-domain.js';
import { summaryMemoryRepository, summaryOid as oid, summaryQuery } from '../test-support/cash-out-summary-fixture.js';

async function withApp(run) {
    const actor = oid(500), state = { role: 'ADMIN', active: true, reads: 0 }, source = summaryMemoryRepository().repo;
    const cashOutSummary = { read: async query => { state.reads++; return source.read(query); } };
    const auth = { users: { findById: async () => ({ _id: actor, role: state.role, status: 'ACTIVE' }) },
        sessions: { isActive: async () => state.active }, authConfig: { jwtSecret: 'synthetic-summary-test-only', cookieName: 'summary_session', allowedOrigin: 'http://127.0.0.1:5173' } };
    const app = createApp({ auth, cashOutSummary });
    try {
        await app.ready(); const sign = options => app.jwt.sign({ sub: String(actor), jti: 'a'.repeat(64) }, options);
        const get = (query = '?month=2026-11', cookie = sign()) => app.inject({ method: 'GET', url: '/api/v1/reports/cash-out-summary' + query,
            headers: cookie ? { cookie: 'summary_session=' + cookie } : {} });
        await run({ app, get, sign, state, cashOutSummary, source });
    } finally { await app.close(); }
}
for (const role of ['ADMIN', 'FINANCE', 'VIEWER', 'anonymous']) test('Cash Out Summary authorization ' + role, () => withApp(async ({ get, state }) => {
    state.role = role; const r = await get(undefined, role === 'anonymous' ? null : undefined);
    assert.equal(r.statusCode, role === 'anonymous' ? 401 : role === 'VIEWER' ? 403 : 200);
    assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(state.reads, ['ADMIN', 'FINANCE'].includes(role) ? 1 : 0);
    assert.ok(!r.body.includes('PRIVATE')); if (r.statusCode === 200) assert.equal(r.json().totals.totalCashOut, 1000);
}));
test('Expired and revoked sessions never invoke the report', () => withApp(async ({ get, state, sign }) => {
    assert.equal((await get(undefined, sign({ expiresIn: -60 }))).statusCode, 401); state.active = false;
    assert.equal((await get()).statusCode, 401); assert.equal(state.reads, 0);
}));
for (const query of ['', '?month=bad', '?month=2026-11&month=2026-12', '?month=2026-11&rootAllocationId=',
    '?month=2026-11&accountId=bad', '?month=2026-11&limit=1', '?month=2026-11&cursor=x', '?month=2026-11&accountId=' + String(oid(20)) + '&accountId=' + String(oid(21))]) test('HTTP rejects unsupported or duplicate filters ' + query, () => withApp(async ({ get, state }) => {
    const r = await get(query); assert.equal(r.statusCode, 400); assert.equal(r.json().error.code, 'VALIDATION_ERROR');
    assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(state.reads, 0);
}));
for (const [error, status, code] of [[new CashOutSummaryDataError('PRIVATE'), 500, 'CASH_OUT_SUMMARY_DATA_INVALID'],
    [new CashOutSummaryLimitError('PRIVATE'), 503, 'CASH_OUT_SUMMARY_TOO_LARGE'],
    [new CashOutSummaryNotFoundError('PRIVATE'), 404, 'NOT_FOUND'], [new Error('PRIVATE'), 500, 'INTERNAL_ERROR']]) test('Sanitized error ' + code, () => withApp(async ({ get, cashOutSummary }) => {
    cashOutSummary.read = async () => { throw error; }; const r = await get();
    assert.equal(r.statusCode, status); assert.equal(r.json().error.code, code); assert.ok(r.json().error.requestId); assert.ok(!r.body.includes('PRIVATE'));
}));
for (const [label, change] of [
    ['private top field', r => { r.secret = 'PRIVATE'; }], ['private node field', r => { r.nodes[0].guardVersion = 99; }],
    ['wrong total', r => { r.totals.totalCashOut++; }], ['duplicate count', r => { r.totals.allocationEntryCount++; }],
    ['wrong rollup', r => { r.nodes[0].totalCashOut++; }], ['overlapping chart', r => { r.chartNodeIds.push(String(oid(3))); }],
    ['wrong percentage', r => { r.nodes[0].shareOfFilteredTotalBps++; }], ['historical claim', r => { r.metadataBasis = 'posting-time'; }],
    ['invalid snapshot', r => { r.snapshotAt = 'bad'; }], ['wrong scope', r => { r.appliedFilters.accountId = String(oid(20)); }],
    ['missing hierarchy', r => { r.nodes.pop(); }], ['bad order', r => { r.nodes.reverse(); }]
]) test('Strict public DTO fails closed: ' + label, () => withApp(async ({ get, cashOutSummary, source }) => {
    cashOutSummary.read = async () => { const r = await source.read(summaryQuery); change(r); return r; };
    const response = await get(); assert.equal(response.statusCode, 500); assert.equal(response.json().error.code, 'CASH_OUT_SUMMARY_DATA_INVALID');
    assert.ok(!response.body.includes('PRIVATE')); assert.equal(response.headers['content-disposition'], undefined);
}));
test('Account/subtree scope is forwarded without changing IDs and empty summary is valid', () => withApp(async ({ get }) => {
    const q = '?month=2026-11&accountId=' + String(oid(20)) + '&rootAllocationId=' + String(oid(7));
    const r = await get(q); assert.equal(r.statusCode, 200); assert.equal(r.json().totals.totalCashOut, 0);
    assert.equal(r.json().nodes[0].allocationId, String(oid(7))); assert.equal(r.json().paymentAccount.accountId, String(oid(20)));
}));
test('Summary-only injected reader keeps drill-down unregistered; CSV remains unavailable', () => withApp(async ({ app }) => {
    for (const path of ['/transactions', '/export.csv']) assert.equal((await app.inject('/api/v1/reports/cash-out-summary' + path + '?month=2026-11')).statusCode, 404);
}));
test('Report cannot be configured without existing authentication', () => assert.throws(() => createApp({ cashOutSummary: { read() {} } }), /authentication/));
test('Public response byte guard also covers injected repositories', () => withApp(async ({ get, cashOutSummary, source }) => {
    const query = { ...summaryQuery, accountId: String(oid(20)) };
    cashOutSummary.read = async () => { const r = await source.read(query); r.paymentAccount.name = 'x'.repeat(2 * 1024 * 1024); return r; };
    const response = await get('?month=2026-11&accountId=' + query.accountId);
    assert.equal(response.statusCode, 503); assert.equal(response.json().error.code, 'CASH_OUT_SUMMARY_TOO_LARGE');
}));
