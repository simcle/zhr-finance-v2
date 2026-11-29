import { apiRequest, ApiError } from './api.js';
export const canReadAccountBalances = auth => auth.isAuthenticated && ['ADMIN', 'FINANCE'].includes(auth.user?.role);
export async function accountBalanceReportGuard(auth, to) {
    await auth.restoreSession();
    if (!auth.isAuthenticated) return { name: 'login', query: { redirect: to.fullPath } };
    return canReadAccountBalances(auth) ? true : { name: 'overview' };
}
const invalid = () => { throw new ApiError(502, 'INVALID_RESPONSE', 'Respons Account Balance tidak valid atau tidak lengkap.'); };
function exact(value, keys) { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) invalid(); }
const unsigned = value => { if (!Number.isSafeInteger(value) || value < 0) invalid(); };
export function parseAccountBalanceReport(data, query = {}) {
    exact(data, ['snapshotAt','appliedFilters','totalBalance','accountCount','activeAccountCount','inactiveAccountCount','rows','pagination']);
    if (typeof data.snapshotAt !== 'string' || !Number.isFinite(Date.parse(data.snapshotAt)) || new Date(data.snapshotAt).toISOString() !== data.snapshotAt) invalid();
    exact(data.appliedFilters, ['accountId','type','status']);
    for (const key of ['accountId','type','status']) if (data.appliedFilters[key] !== (query[key] || null)) invalid();
    for (const key of ['totalBalance','accountCount','activeAccountCount','inactiveAccountCount']) unsigned(data[key]);
    if (BigInt(data.activeAccountCount) + BigInt(data.inactiveAccountCount) !== BigInt(data.accountCount)) invalid();
    exact(data.pagination, ['limit','hasMore','nextCursor']);
    const p = data.pagination;
    if (p.limit !== (query.limit ?? 50) || p.limit < 1 || p.limit > 100 || typeof p.hasMore !== 'boolean' || (p.hasMore ? typeof p.nextCursor !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(p.nextCursor) : p.nextCursor !== null)) invalid();
    if (!Array.isArray(data.rows) || data.rows.length > p.limit || data.rows.length > data.accountCount || (p.hasMore && data.rows.length !== p.limit)) invalid();
    let previous = null;
    const seen = new Set();
    for (const row of data.rows) {
        exact(row, ['accountId','code','name','type','status','balance']);
        if (typeof row.accountId !== 'string' || !/^[a-f0-9]{24}$/.test(row.accountId) || typeof row.code !== 'string' || !row.code.trim() || typeof row.name !== 'string' || !row.name.trim() || !['BANK','CASH','MARKETPLACE'].includes(row.type) || !['ACTIVE','INACTIVE'].includes(row.status)) invalid();
        unsigned(row.balance);
        if (seen.has(row.accountId)) invalid();
        seen.add(row.accountId);
        for (const key of ['accountId','type','status']) if (query[key] && row[key] !== query[key]) invalid();
        if (previous && (previous.code > row.code || (previous.code === row.code && previous.accountId >= row.accountId))) invalid();
        previous = row;
    }
    return data;
}
export async function readAccountBalanceReport(query = {}) {
    const params = new URLSearchParams();
    for (const [key,value] of Object.entries(query)) {
        if (!['type','status','cursor','limit'].includes(key)) throw new TypeError('Unsupported report filter');
        if (value !== '') params.set(key, String(value));
    }
    if (query.type && !['BANK','CASH','MARKETPLACE'].includes(query.type) || query.status && !['ACTIVE','INACTIVE'].includes(query.status) || query.limit !== undefined && (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 100)) throw new TypeError('Invalid report filter');
    return parseAccountBalanceReport(await apiRequest(`/api/v1/reports/account-balances${params.size ? '?' + params : ''}`), query);
}
export const initialAccountBalanceState = () => ({ data:null, loading:false, error:'', page:1 });
export function createAccountBalanceWorkspace({ auth, router, state, read = readAccountBalanceReport }) {
    let generation = 0, disposed = false, filters = {type:'',status:''}, cursors = [null];
    function reset() { generation++; state.data=null; state.loading=false; state.error=''; state.page=1; cursors=[null]; }
    async function load(page, nextCursors) {
        const run=++generation, epoch=auth.sessionEpoch, user=auth.user?.id, role=auth.user?.role;
        if (disposed || !canReadAccountBalances(auth)) { reset(); return; }
        const same=()=>auth.isAuthenticated && auth.sessionEpoch===epoch && auth.user?.id===user && auth.user?.role===role;
        const current=()=>!disposed && run===generation && same();
        const query={...filters,limit:50,...(nextCursors[page-1]?{cursor:nextCursors[page-1]}:{})};
        state.data=null; state.loading=true; state.error='';
        try { const result=await read(query); if(current()){state.data=result;state.page=page;cursors=nextCursors;} }
        catch(error) {
            if(!current())return;
            if(error instanceof ApiError && error.status===401){reset();auth.invalidateSession();try{await router.replace({name:'login',query:{redirect:'/reports/account-balances'}});}catch{}return;}
            state.error='Laporan gagal dimuat. Periksa akses atau koneksi, lalu coba Refresh.';
        } finally { if(current())state.loading=false; }
    }
    return {
        refresh(next=filters){filters={type:next.type??'',status:next.status??''};cursors=[null];state.page=1;return load(1,[null]);},
        next(){if(state.loading || !state.data?.pagination.hasMore)return;return load(state.page+1,[...cursors.slice(0,state.page),state.data.pagination.nextCursor]);},
        previous(){if(state.loading || state.page<=1)return;return load(state.page-1,cursors.slice(0,state.page-1));},
        reset, dispose(){disposed=true;reset();}
    };
}
