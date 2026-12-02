import {ApiError} from './api.js';

const reports = Object.freeze({
    'cash-out-summary': {keys:['month','rootAllocationId','accountId'], required:['month'], route:'/reports/cash-out-summary'},
    'cash-flow': {keys:['month'], required:['month'], route:'/reports/cash-flow'},
    'account-balances': {keys:['accountId','type','status'], required:[], route:'/reports/account-balances'},
    'account-movements': {keys:['accountId','month'], required:['accountId','month'], route:'/reports/account-movements'},
    allocations: {keys:['rootAllocationId'], required:[], route:'/reports/allocation-balances'},
    'allocation-movements': {keys:['allocationId','month'], required:['allocationId','month'], route:'/reports/allocation-movements'}
});
const invalid = () => {throw new ApiError(400,'VALIDATION_ERROR','Filter ekspor CSV tidak valid. Periksa pilihan laporan.');};
export function reportExportFilters(report, filters = {}) {
    if (!Object.hasOwn(reports,report) || !filters || typeof filters !== 'object' || Array.isArray(filters)) invalid();
    const spec=reports[report], query={};
    if (Object.keys(filters).some(key => !spec.keys.includes(key))) invalid();
    for (const key of spec.keys) {
        const value=filters[key];
        if (value === '' || value === null || value === undefined) {if (spec.required.includes(key)) invalid();continue;}
        if (typeof value !== 'string') invalid();
        if (key === 'month') {
            if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || +value.slice(0,4)<1000 || +value.slice(0,4)>9998) invalid();
        } else if (key === 'type') {if (!['BANK','CASH','MARKETPLACE'].includes(value)) invalid();}
        else if (key === 'status') {if (!['ACTIVE','INACTIVE'].includes(value)) invalid();}
        else if (!/^[a-fA-F0-9]{24}$/.test(value)) invalid();
        query[key]=key.endsWith('Id')?value.toLowerCase():value;
    }
    return query;
}
export function validReportExportFilters(report, filters) {
    try {reportExportFilters(report,filters);return true;} catch {return false;}
}
const messages = {
    VALIDATION_ERROR:'Filter ekspor CSV tidak valid. Periksa pilihan laporan.',
    NOT_FOUND:'Pilihan laporan tidak lagi tersedia. Coba Refresh.',
    EXPORT_TOO_LARGE:'Data melebihi batas ekspor CSV. Pilih scope atau periode lain jika tersedia.',
    EXPORT_USER_BUSY:'Ekspor CSV Anda masih diproses. Tunggu, lalu coba lagi.',
    EXPORT_CAPACITY_BUSY:'Kapasitas ekspor CSV sedang penuh. Coba lagi nanti.',
    EXPORT_TIMEOUT:'Persiapan CSV melewati batas waktu. Coba lagi nanti.',
    EXPORT_CANCELLED:'Ekspor CSV dibatalkan.',
    EXPORT_DATA_INVALID:'CSV tidak dapat dibuat karena pemeriksaan data gagal. Hubungi administrator.',
    INVALID_RESPONSE:'Respons ekspor CSV tidak valid. Tidak ada file yang diunduh.',
    NETWORK_ERROR:'Ekspor CSV gagal terhubung. Periksa koneksi, lalu coba lagi.'
};
export function reportExportMessage(error) {
    if (error instanceof ApiError && error.status===401) return 'Sesi berakhir. Silakan masuk kembali.';
    if (error instanceof ApiError && error.status===403) return 'Anda tidak memiliki akses untuk mengekspor laporan ini.';
    return error instanceof ApiError && Object.hasOwn(messages,error.code)?messages[error.code]:'Ekspor CSV gagal. Coba lagi nanti.';
}
const abortIfNeeded = signal => {if (signal?.aborted) throw new DOMException('Export cancelled','AbortError');};
const safeFilename = name => typeof name==='string' && name.length<=200 && /^[A-Za-z0-9][A-Za-z0-9_.-]*\.csv$/i.test(name) && !name.includes('..') && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
export function reportExportFilename(report, disposition) {
    if (!Object.hasOwn(reports,report)) invalid();
    const match=typeof disposition==='string'?/^attachment;\s*filename="([^"]+)"$/i.exec(disposition):null;
    return match && safeFilename(match[1])?match[1]:`zhr-finance-${report}.csv`;
}

// Separate from apiRequest: that helper parses JSON and has no binary/cancellation contract.
// Same fixed origin-relative API path, credentials and no-store conventions; no URL tokens.
export async function requestReportCsv(report, filters, {signal} = {}) {
    const query=reportExportFilters(report,filters),params=new URLSearchParams(query);
    abortIfNeeded(signal);
    let response;
    try {
        response=await fetch(`/api/v1/reports/${report}/export.csv${params.size?'?'+params:''}`, {
            method:'GET', credentials:'same-origin', cache:'no-store', redirect:'error', headers:{Accept:'text/csv'}, signal
        });
    } catch (error) {
        abortIfNeeded(signal);
        if (error?.name==='AbortError') throw error;
        throw new ApiError(0,'NETWORK_ERROR',messages.NETWORK_ERROR);
    }
    abortIfNeeded(signal);
    if (!response.ok) {
        let code='REQUEST_ERROR';
        if (/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')) {
            try {
                const data=await response.json(),candidate=data?.error?.code;
                if (Object.hasOwn(messages,candidate)) code=candidate;
            } catch {} // Never surface raw server error bodies/messages.
        }
        abortIfNeeded(signal);
        throw new ApiError(response.status,code,reportExportMessage(new ApiError(response.status,code,'')));
    }
    if (response.status!==200 || response.redirected || !/^text\/csv(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/i.test(response.headers.get('content-type')??'')) {
        throw new ApiError(502,'INVALID_RESPONSE',messages.INVALID_RESPONSE);
    }
    let blob;
    try {blob=await response.blob();}
    catch (error) {abortIfNeeded(signal);if (error?.name==='AbortError') throw error;throw new ApiError(0,'NETWORK_ERROR',messages.NETWORK_ERROR);}
    abortIfNeeded(signal);
    if (!blob.size) throw new ApiError(502,'INVALID_RESPONSE',messages.INVALID_RESPONSE);
    return {blob,filename:reportExportFilename(report,response.headers.get('content-disposition'))};
}

export async function saveReportCsv({blob,filename}) {
    if (!safeFilename(filename)) invalid();
    let url,link;
    try {
        url=URL.createObjectURL(blob);
        link=document.createElement('a');link.href=url;link.download=filename;link.hidden=true;
        document.body.append(link);link.click();
        // Let the browser consume the click before revoking the URL (including Firefox).
        await new Promise(resolve => setTimeout(resolve,0));
    } finally {link?.remove();if (url) URL.revokeObjectURL(url);}
}

export const initialReportExportState = () => ({status:'idle',error:'',forbidden:false});
export function createReportExportWorkspace({auth,router,state,report,filters,available,request=requestReportCsv,save=saveReportCsv}) {
    if (!Object.hasOwn(reports,report)) invalid();
    let generation=0,controller=null,disposed=false;
    const permitted=() => auth.isAuthenticated && ['ADMIN','FINANCE'].includes(auth.user?.role);
    function cancel() {
        generation++;controller?.abort();controller=null;
        state.status=state.status==='preparing'?'cancelled':'idle';state.error='';state.forbidden=false;
    }
    async function start() {
        if (disposed || state.status==='preparing' || state.forbidden || !permitted() || !available()) return false;
        let query;
        try {query=reportExportFilters(report,filters());}
        catch (error) {state.status='error';state.error=reportExportMessage(error);return false;}
        const run=++generation,epoch=auth.sessionEpoch,user=auth.user?.id,role=auth.user?.role,scope=JSON.stringify(query),abort=new AbortController();
        controller=abort;state.status='preparing';state.error='';
        const same=() => permitted() && auth.sessionEpoch===epoch && auth.user?.id===user && auth.user?.role===role;
        const current=() => {
            if (disposed || run!==generation || abort.signal.aborted || !same() || !available()) return false;
            try {return JSON.stringify(reportExportFilters(report,filters()))===scope;} catch {return false;}
        };
        try {
            const file=await request(report,query,{signal:abort.signal});
            if (!current()) return false;
            await save(file);
            if (!current()) return false;
            state.status='complete';return true;
        } catch (error) {
            if (!current()) return false;
            if (error instanceof ApiError && error.status===401) {
                cancel();auth.invalidateSession();
                try {await router.replace({name:'login',query:{redirect:reports[report].route}});} catch {}
                return false;
            }
            state.status=error?.name==='AbortError' || error?.code==='EXPORT_CANCELLED'?'cancelled':'error';
            state.forbidden=error instanceof ApiError && error.status===403;
            state.error=error?.name==='AbortError'?messages.EXPORT_CANCELLED:reportExportMessage(error);
            return false;
        } finally {
            if (run===generation) {controller=null;if (state.status==='preparing') state.status='cancelled';}
        }
    }
    return {start,cancel,dispose(){disposed=true;cancel();}};
}
