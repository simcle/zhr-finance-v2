import { cashOutSummaryRevisionKeys, readCashOutSummaryMetrics } from './cash-out-read-contract.js';
import { revisionReadKeys, readRevisionFields } from './transaction-read-contract.js';
import { ApiError } from './api.js';
import { allocationSettingsReader } from './allocation-settings.js';
import { listPhysicalAccounts } from './accounts.js';
import { currentWibMonth } from './dashboard.js';

export const canReadCashOutSummary = auth => auth.isAuthenticated && ['ADMIN', 'FINANCE'].includes(auth.user?.role);
export async function cashOutSummaryGuard(auth, to) {
    await auth.restoreSession();
    return !auth.isAuthenticated ? { name: 'login', query: { redirect: to.fullPath } } : canReadCashOutSummary(auth) ? true : { name: 'overview' };
}
const invalid = () => { throw new ApiError(502, 'INVALID_RESPONSE', 'Respons Cash Out Summary tidak valid.'); };
const id = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const uint = value => Number.isSafeInteger(value) && value >= 0;
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const exact = (value, keys) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Reflect.ownKeys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) invalid();
};
const same = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) invalid(); };
const metaKeys = ['month', 'timezone', 'dateBasis', 'status', 'periodStart', 'periodEndExclusive', 'cutoffExclusive', 'snapshotAt', 'metadataBasis', 'hierarchyBasis', 'hierarchyRevision', 'appliedFilters'];
const metrics = ['totalCashOut', 'uniqueTransactionCount', 'allocationEntryCount'];
const rowKeys = ['transactionId', 'transactionNo', 'type', 'status', 'postedAt', 'transactionAt', 'amount', 'accountId', 'allocationId'];

export function cashOutSummaryQuery(q, detail = false) {
    if (!q || typeof q !== 'object' || Array.isArray(q) || Object.keys(q).some(key => !['month', 'rootAllocationId', 'accountId', ...(detail ? ['limit', 'cursor'] : [])].includes(key)) ||
        typeof q.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(q.month) || +q.month.slice(0, 4) < 1000 || +q.month.slice(0, 4) > 9998) throw new TypeError('Invalid report filters');
    for (const key of ['rootAllocationId', 'accountId']) if (q[key] !== undefined && q[key] !== '' && !id(q[key])) throw new TypeError('Invalid report ID');
    if (detail && (q.limit !== undefined && (!Number.isInteger(q.limit) || q.limit < 1 || q.limit > 100) ||
        q.cursor !== undefined && (typeof q.cursor !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(q.cursor)))) throw new TypeError('Invalid detail page');
    return { month: q.month, ...(q.rootAllocationId ? { rootAllocationId: q.rootAllocationId } : {}), ...(q.accountId ? { accountId: q.accountId } : {}),
        ...(detail ? { limit: q.limit ?? 50, ...(q.cursor ? { cursor: q.cursor } : {}) } : {}) };
}
function metadata(r, q) {
    const y = +q.month.slice(0, 4), m = +q.month.slice(5);
    if (r.month !== q.month || r.timezone !== 'Asia/Jakarta' || r.dateBasis !== 'postedAt' || r.status !== 'POSTED' ||
        r.periodStart !== new Date(Date.UTC(y, m - 1, 1) - 7 * 3600000).toISOString() ||
        r.periodEndExclusive !== new Date(Date.UTC(y, m, 1) - 7 * 3600000).toISOString() || !timestamp(r.cutoffExclusive) || !timestamp(r.snapshotAt) ||
        r.metadataBasis !== 'current' || r.hierarchyBasis !== 'current' || !uint(r.hierarchyRevision)) invalid();
    exact(r.appliedFilters, ['rootAllocationId', 'accountId']);
    if (r.appliedFilters.rootAllocationId !== (q.rootAllocationId || null) || r.appliedFilters.accountId !== (q.accountId || null)) invalid();
    exact(r.totals,[...metrics,...cashOutSummaryRevisionKeys(r.totals)]);readCashOutSummaryMetrics(r.totals);
    if (metrics.some(key => !uint(r.totals[key])) || r.totals.uniqueTransactionCount !== r.totals.allocationEntryCount ||
        (r.totals.totalCashOut === 0) !== (r.totals.uniqueTransactionCount === 0) || r.totals.uniqueTransactionCount > r.totals.totalCashOut) invalid();
}
function nodeMetadata(n) {
    if (!id(n.allocationId) || typeof n.name !== 'string' || !n.name.trim() || n.name.trim() !== n.name || n.name.length > 120 ||
        !['GROUP', 'LEAF'].includes(n.nodeKind) || !['ACTIVE', 'INACTIVE', 'ARCHIVED'].includes(n.status)) invalid();
}
export function parseCashOutSummary(r, query) {
    const q = cashOutSummaryQuery(query);
    exact(r, [...metaKeys, 'scope', 'paymentAccount', 'totals', 'nodes', 'chartNodeIds']); metadata(r, q);
    exact(r.scope, ['kind', 'rootAllocationId', 'ancestorPath']);
    if (r.scope.kind !== (q.rootAllocationId ? 'SUBTREE' : 'ALL') || r.scope.rootAllocationId !== (q.rootAllocationId || null) ||
        !Array.isArray(r.scope.ancestorPath) || !Array.isArray(r.nodes) || r.nodes.length + r.scope.ancestorPath.length > 1000 || !Array.isArray(r.chartNodeIds)) invalid();
    const ancestors = new Set();
    for (const n of r.scope.ancestorPath) {
        exact(n, ['allocationId', 'name', 'nodeKind', 'status']); nodeMetadata(n);
        if (n.nodeKind !== 'GROUP' || ancestors.has(n.allocationId) || n.allocationId === q.rootAllocationId) invalid();
        ancestors.add(n.allocationId);
    }
    if (!q.rootAllocationId && ancestors.size) invalid();
    const index = new Map(), stack = [], roots = [], children = new Map(), siblings = new Map();
    for (const [i, n] of r.nodes.entries()) {
        exact(n, ['allocationId', 'parentId', 'name', 'nodeKind', 'status', 'depth', ...metrics,...cashOutSummaryRevisionKeys(n), 'shareOfFilteredTotalBps']); nodeMetadata(n);readCashOutSummaryMetrics(n);
        if (index.has(n.allocationId) || ancestors.has(n.allocationId) || n.parentId !== null && !id(n.parentId) || !uint(n.depth) ||
            metrics.some(key => !uint(n[key])) || n.uniqueTransactionCount !== n.allocationEntryCount ||
            (n.totalCashOut === 0) !== (n.uniqueTransactionCount === 0) || n.uniqueTransactionCount > n.totalCashOut) invalid();
        const expectedShare = r.totals.totalCashOut === 0 ? null : Number((BigInt(n.totalCashOut) * 10000n + BigInt(r.totals.totalCashOut) / 2n) / BigInt(r.totals.totalCashOut));
        if (n.shareOfFilteredTotalBps !== expectedShare || n.totalCashOut > r.totals.totalCashOut) invalid();
        if (i === 0 && q.rootAllocationId) {
            if (n.allocationId !== q.rootAllocationId || n.parentId !== (r.scope.ancestorPath.at(-1)?.allocationId ?? null) || !ancestors.size && n.nodeKind !== 'GROUP') invalid();
        } else if (n.parentId === null) { if (q.rootAllocationId || n.nodeKind !== 'GROUP') invalid(); stack.length = 0; }
        else {
            while (stack.length && stack.at(-1).allocationId !== n.parentId) stack.pop();
            if (!stack.length) invalid();
        }
        if (n.depth !== stack.length) invalid();
        if (n.depth === 0) roots.push(n);
        else { const list = children.get(n.parentId) ?? []; list.push(n); children.set(n.parentId, list); }
        const previous = siblings.get(n.parentId);
        if (previous && (previous.name > n.name || previous.name === n.name && previous.allocationId >= n.allocationId)) invalid();
        siblings.set(n.parentId, n); index.set(n.allocationId, n);
        if (n.nodeKind === 'GROUP') stack.push(n);
    }
    if (q.rootAllocationId && !r.nodes.length) invalid();
    // Consistency checks only: displayed totals and rollups are never derived here.
    for (const n of r.nodes) if (n.nodeKind === 'GROUP') for (const key of metrics) {
        if (BigInt(n[key]) !== (children.get(n.allocationId) ?? []).reduce((s, c) => s + BigInt(c[key]), 0n)) invalid();
    }
    for (const key of metrics) if (BigInt(r.totals[key]) !== roots.reduce((s, n) => s + BigInt(n[key]), 0n)) invalid();
    for(const key of ['ordinaryCashOut','replacementDebits','grossCashOut','reversalCredits'])for(const field of ['amount','count']){
        for(const node of r.nodes)if(node.nodeKind==='GROUP'&&BigInt(readCashOutSummaryMetrics(node)[key][field])!==(children.get(node.allocationId)??[]).reduce((sum,c)=>sum+BigInt(readCashOutSummaryMetrics(c)[key][field]),0n))invalid();
        if(BigInt(readCashOutSummaryMetrics(r.totals)[key][field])!==roots.reduce((sum,node)=>sum+BigInt(readCashOutSummaryMetrics(node)[key][field]),0n))invalid();
    }
    const frontier = q.rootAllocationId ? r.nodes[0].nodeKind === 'LEAF' ? [r.nodes[0]] : children.get(q.rootAllocationId) ?? [] : roots;
    same(r.chartNodeIds, frontier.filter(n => n.totalCashOut > 0).map(n => n.allocationId));
    if (q.accountId) {
        exact(r.paymentAccount, ['accountId', 'code', 'name', 'type', 'status']);
        const a = r.paymentAccount;
        if (a.accountId !== q.accountId || typeof a.code !== 'string' || !a.code.trim() || typeof a.name !== 'string' || !a.name.trim() ||
            !['BANK', 'CASH', 'MARKETPLACE'].includes(a.type) || !['ACTIVE', 'INACTIVE'].includes(a.status)) invalid();
    } else if (r.paymentAccount !== null) invalid();
    return r;
}
function decodeCursor(value, q) {
    try {
        const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
        if (btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_') !== value) invalid();
        const c = JSON.parse(binary); exact(c, ['v', 'month', 'rootAllocationId', 'accountId', 'postedAt', 'id']);
        if (c.v !== 1 || c.month !== q.month || c.rootAllocationId !== (q.rootAllocationId || null) || c.accountId !== (q.accountId || null) || !id(c.id) || !timestamp(c.postedAt)) invalid();
        return c;
    } catch { invalid(); }
}
const after = (row, c) => !c || row.postedAt < c.postedAt || row.postedAt === c.postedAt && row.transactionId < c.id;
export function parseCashOutTransactions(r, query) {
    const q = cashOutSummaryQuery(query, true);
    exact(r, [...metaKeys, 'totals', 'rows', 'pagination']); metadata(r, q);
    const cursor = q.cursor ? decodeCursor(q.cursor, q) : null;
    if (cursor && (cursor.postedAt < r.periodStart || cursor.postedAt >= r.periodEndExclusive)) invalid();
    exact(r.pagination, ['limit', 'hasMore', 'nextCursor']); const p = r.pagination;
    if (p.limit !== q.limit || typeof p.hasMore !== 'boolean' || !Array.isArray(r.rows) || r.rows.length > q.limit || r.rows.length > readCashOutSummaryMetrics(r.totals).activityTransactionCount ||
        p.hasMore && (r.rows.length !== q.limit || readCashOutSummaryMetrics(r.totals).activityTransactionCount <= r.rows.length)) invalid();
    const totals=readCashOutSummaryMetrics(r.totals);
    let previous, amount = 0n; const seen = new Set();
    for (const row of r.rows) {
        exact(row,[...rowKeys,...revisionReadKeys.filter(key=>Object.hasOwn(row,key)),...(Object.hasOwn(row,'direction')?['direction']:[])]);readRevisionFields(row);
        if (!id(row.transactionId) || seen.has(row.transactionId) || !id(row.accountId) || !id(row.allocationId) || typeof row.transactionNo !== 'string' || !row.transactionNo.trim() ||
            !['CASH_OUT','CASH_OUT_REVERSAL'].includes(row.type) || row.status !== 'POSTED' || !timestamp(row.postedAt) || !timestamp(row.transactionAt) || !uint(row.amount) || row.amount === 0 ||
            row.postedAt < r.periodStart || row.postedAt >= r.periodEndExclusive || row.postedAt >= r.cutoffExclusive || q.accountId && row.accountId !== q.accountId ||
            !after(row, cursor) || previous && !after(row, { postedAt: previous.postedAt, id: previous.transactionId })) invalid();
        if(row.direction!==undefined&&row.direction!==(row.type==='CASH_OUT_REVERSAL'?'IN':'OUT'))invalid();
        amount += (row.type==='CASH_OUT_REVERSAL'?-1n:1n)*BigInt(row.amount); seen.add(row.transactionId); previous = row;
    }
    if (amount > BigInt(totals.grossCashOut.amount)||amount < -BigInt(totals.reversalCredits.amount) || !cursor && (r.rows.length !== Math.min(q.limit,totals.activityTransactionCount) ||
        p.hasMore !== (totals.activityTransactionCount > q.limit) || !p.hasMore && amount !== BigInt(totals.netCashOut))) invalid();
    if (p.hasMore) {
        if (typeof p.nextCursor !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(p.nextCursor)) invalid();
        const c = decodeCursor(p.nextCursor, q), last = r.rows.at(-1);
        if (c.postedAt !== last.postedAt || c.id !== last.transactionId) invalid();
    } else if (p.nextCursor !== null) invalid();
    return r;
}

async function reportRequest(path, { signal } = {}) {
    const response = await fetch(path, { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
    let data;
    if ((response.headers.get('content-type') ?? '').includes('application/json')) {
        try { data = await response.json(); } catch {
            if (!response.ok) throw new ApiError(response.status, 'REQUEST_ERROR', 'Laporan tidak dapat dimuat.');
            invalid();
        }
    }
    if (!response.ok) throw new ApiError(response.status, data?.error?.code ?? 'REQUEST_ERROR', 'Laporan tidak dapat dimuat.');
    if (!data) invalid(); return data;
}
export async function readCashOutSummary(query, context) {
    const q = cashOutSummaryQuery(query);
    return parseCashOutSummary(await reportRequest('/api/v1/reports/cash-out-summary?' + new URLSearchParams(q), context), q);
}
export async function readCashOutTransactions(query, context) {
    const q = cashOutSummaryQuery(query, true);
    return parseCashOutTransactions(await reportRequest('/api/v1/reports/cash-out-summary/transactions?' + new URLSearchParams(q), context), q);
}

export const formatCashOutShare = bps => bps === null ? '—' : `${Math.floor(bps / 100)},${String(bps % 100).padStart(2, '0')}%`;
// SVG geometry only. Amounts, totals and percentages displayed by the page stay
// the API's exact integers; even tiny slices remain in the complete legend.
export function cashOutDonutSegments(summary) {
    const index = new Map(summary.nodes.map(n => [n.allocationId, n])), total = BigInt(summary.totals.totalCashOut);
    let cumulative = 0n;
    return summary.chartNodeIds.map(allocationId => {
        const node = index.get(allocationId), start = total ? cumulative * 1000000n / total : 0n;
        cumulative += BigInt(node.totalCashOut);
        const end = total ? cumulative * 1000000n / total : 0n;
        return { node, start: Number(start), length: Number(end - start) };
    });
}

export const initialCashOutSummaryState = (month = currentWibMonth()) => ({
    filters: { month, rootAllocationId: '', accountId: '' }, summary: null, loading: false, error: '', forbidden: false,
    detail: null, detailScope: null, detailLoading: false, detailError: '', page: 1,
    allocations: [], allocationLoading: false, allocationError: '', accounts: [], accountLoading: false, accountError: '', accountHasNext: false, accountPage: -1, selectedAccount: null
});
export function createCashOutSummaryWorkspace({ auth, router, state, readSummary = readCashOutSummary, readDetail = readCashOutTransactions,
    hierarchy = context => allocationSettingsReader.hierarchy(context), listAccounts = listPhysicalAccounts }) {
    const initialMonth = state.filters.month, generations = { summary: 0, detail: 0, hierarchy: 0, accounts: 0 }, controllers = {};
    let disposed = false, started = false, cursors = [null];
    const stop = channel => { generations[channel]++; controllers[channel]?.abort(); };
    function reset() { for (const k of Object.keys(generations)) stop(k); cursors = [null]; started = false; Object.assign(state, initialCashOutSummaryState(initialMonth)); }
    function ticket(channel) {
        stop(channel); const generation = generations[channel], controller = new AbortController(); controllers[channel] = controller;
        const epoch = auth.sessionEpoch, user = auth.user?.id, role = auth.user?.role;
        return { signal: controller.signal, current: () => !disposed && !controller.signal.aborted && generation === generations[channel] &&
            canReadCashOutSummary(auth) && auth.sessionEpoch === epoch && auth.user?.id === user && auth.user?.role === role };
    }
    async function failure(error, t, key) {
        if (!t.current()) return;
        if (error instanceof ApiError && error.status === 401) {
            reset(); auth.invalidateSession(); try { await router.replace({ name: 'login', query: { redirect: '/reports/cash-out-summary' } }); } catch {} return;
        }
        if (error instanceof ApiError && error.status === 403) {
            reset(); state.forbidden = true; state.error = 'Akses Cash Out Summary ditolak. Laporan hanya tersedia untuk ADMIN dan FINANCE.'; return;
        }
        state[key] = error instanceof ApiError && error.code === 'CASH_OUT_SUMMARY_TOO_LARGE' ? 'Laporan tidak tersedia untuk cakupan ini. Hubungi administrator.' :
            error instanceof ApiError && error.status === 404 ? 'Pilihan laporan tidak lagi tersedia. Periksa filter lalu coba Refresh.' :
                error instanceof ApiError && ['INVALID_RESPONSE', 'CASH_OUT_SUMMARY_DATA_INVALID'].includes(error.code) ? 'Data laporan tidak dapat diverifikasi. Coba Refresh.' : 'Data gagal dimuat. Periksa koneksi lalu coba lagi.';
    }
    const allowed = () => !disposed && !state.forbidden && canReadCashOutSummary(auth);
    function clearDetail() { stop('detail'); state.detail = null; state.detailScope = null; state.detailLoading = false; state.detailError = ''; state.page = 1; cursors = [null]; }
    async function loadSummary() {
        if (!allowed()) return;
        const t = ticket('summary'), q = cashOutSummaryQuery(state.filters); state.summary = null; state.loading = true; state.error = '';
        try {
            const r = await readSummary(q, t); if (!t.current()) return; state.summary = r;
            if (r.paymentAccount) state.selectedAccount = { ...r.paymentAccount, id: r.paymentAccount.accountId };
        } catch (e) { await failure(e, t, 'error'); } finally { if (t.current()) state.loading = false; }
    }
    async function loadDetail(scope, page = 1, history = [null]) {
        if (!allowed()) return;
        const t = ticket('detail'); state.detailScope = scope; state.detail = null; state.detailLoading = true; state.detailError = ''; state.page = page;
        const q = cashOutSummaryQuery({ month: state.filters.month, accountId: state.filters.accountId, rootAllocationId: scope, limit: 50,
            ...(history[page - 1] ? { cursor: history[page - 1] } : {}) }, true);
        try { const r = await readDetail(q, t); if (t.current()) { state.detail = r; cursors = history; } }
        catch (e) { await failure(e, t, 'detailError'); } finally { if (t.current()) state.detailLoading = false; }
    }
    async function loadHierarchy() {
        if (!allowed()) return;
        const t = ticket('hierarchy'); state.allocationLoading = true; state.allocationError = '';
        try { const r = await hierarchy({ signal: t.signal, isCurrent: t.current }); if (t.current()) state.allocations = r.rows; }
        catch (e) { await failure(e, t, 'allocationError'); } finally { if (t.current()) state.allocationLoading = false; }
    }
    async function loadAccounts(refresh = false) {
        if (!allowed() || state.accountLoading && !refresh) return;
        const t = ticket('accounts'), page = refresh ? 0 : state.accountPage + 1;
        state.accountLoading = true; state.accountError = '';
        if (refresh) { state.accounts = []; state.accountPage = -1; state.accountHasNext = false; }
        try {
            const r = await listAccounts({ type: 'ALL', status: 'ALL', page }); if (!t.current()) return;
            const items = refresh ? r.items : [...state.accounts, ...r.items];
            if (new Set(items.map(a => a.id)).size !== items.length) invalid();
            state.accounts = items; state.accountPage = page; state.accountHasNext = r.hasNext;
            const selected = items.find(a => a.id === state.filters.accountId); if (selected) state.selectedAccount = selected;
        } catch (e) { await failure(e, t, 'accountError'); } finally { if (t.current()) state.accountLoading = false; }
    }
    return {
        start() { if (started || !allowed()) return; started = true; return Promise.all([loadSummary(), loadHierarchy(), loadAccounts(true)]); },
        setFilters(change) {
            const next = { ...state.filters, ...change }; cashOutSummaryQuery(next);
            if (Object.keys(next).every(k => next[k] === state.filters[k]) || !allowed()) return;
            if (next.accountId !== state.filters.accountId) state.selectedAccount = state.accounts.find(a => a.id === next.accountId) ?? null;
            state.filters = next; clearDetail();
            return loadSummary();
        },
        refresh() {
            if (!allowed() || state.loading || state.detailLoading || state.accountLoading || state.allocationLoading) return;
            return Promise.all([loadSummary(), loadHierarchy(), loadAccounts(true), ...(state.detailScope !== null ? [loadDetail(state.detailScope)] : [])]);
        },
        openTransactions(scope = '') { if (scope !== '' && !id(scope)) throw new TypeError('Invalid scope'); if (state.detailLoading && state.detailScope === scope) return; return loadDetail(scope); },
        retryDetail() { if (state.detailScope !== null && !state.detailLoading) return loadDetail(state.detailScope); },
        next() { if (state.detailLoading || !state.detail?.pagination.hasMore) return; return loadDetail(state.detailScope, state.page + 1, [...cursors.slice(0, state.page), state.detail.pagination.nextCursor]); },
        previous() { if (state.detailLoading || state.page <= 1) return; return loadDetail(state.detailScope, state.page - 1, cursors.slice(0, state.page - 1)); },
        loadHierarchy, loadAccounts, closeTransactions: clearDetail, reset,
        dispose() { disposed = true; reset(); }
    };
}
