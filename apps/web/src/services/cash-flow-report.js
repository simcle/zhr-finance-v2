import { cashOutReportingKeys, readCashOutReporting, cashInReportingKeys, readCashInReporting } from './transaction-read-contract.js';
import { apiRequest, ApiError } from './api.js';
export const canReadCashFlow = auth => auth.isAuthenticated && ['ADMIN', 'FINANCE'].includes(auth.user?.role);
export async function cashFlowGuard(auth, to) {
    await auth.restoreSession();
    if (!auth.isAuthenticated) return { name: 'login', query: { redirect: to.fullPath } };
    return canReadCashFlow(auth) ? true : { name: 'overview' };
}
const invalid = () => { throw new ApiError(502, 'INVALID_RESPONSE', 'Respons Cash Flow tidak valid atau tidak lengkap.'); };
function exact(value, keys) { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) invalid(); }
function unsigned(value) { if (!Number.isSafeInteger(value) || value < 0) invalid(); }
function metric(value) { exact(value, ['amount', 'count']); unsigned(value.amount); unsigned(value.count); }
export function parseCashFlowReport(data, month) {
    if (typeof month !== 'string' || !/^(\d{4})-(0[1-9]|1[0-2])$/.test(month) || +month.slice(0,4) < 1000 || +month.slice(0,4) > 9998) invalid();
    exact(data, ['month','timezone','periodStart','periodEndExclusive','cutoffExclusive','dateBasis','status','totals','daily']);
    const year=+month.slice(0,4),m=+month.slice(5),start=Date.UTC(year,m-1,1)-7*3600000,end=Date.UTC(year,m,1)-7*3600000;
    if(data.month!==month || data.timezone!=='Asia/Jakarta' || data.dateBasis!=='postedAt' || data.status!=='POSTED' || data.periodStart!==new Date(start).toISOString() || data.periodEndExclusive!==new Date(end).toISOString()) invalid();
    if(typeof data.cutoffExclusive!=='string' || !Number.isFinite(Date.parse(data.cutoffExclusive)) || new Date(data.cutoffExclusive).toISOString()!==data.cutoffExclusive) invalid();
    const keys=['cashIn','cashOut','bookTransfer','allocationReallocation'];
    exact(data.totals,[...keys,...cashInReportingKeys(data.totals),...cashOutReportingKeys(data.totals),'netExternalMovement','transactionCount']); keys.forEach(key=>metric(data.totals[key])); unsigned(data.totals.transactionCount);
    const cashIn=readCashInReporting(data.totals,data.totals.cashIn),cashOut=readCashOutReporting(data.totals,data.totals.cashOut);
    if(!Number.isSafeInteger(data.totals.netExternalMovement)||BigInt(data.totals.netExternalMovement)!==BigInt(cashIn.netCashIn)-BigInt(cashOut.netCashOut)||BigInt(data.totals.transactionCount)!==keys.reduce((sum,key)=>sum+BigInt(data.totals[key].count),BigInt(cashIn.reversalDebits.count)+BigInt(cashOut.reversalCredits.count))) invalid();
    if(!Array.isArray(data.daily) || data.daily.length!==(end-start)/86400000) invalid();
    data.daily.forEach((row,index)=>{exact(row,['date','cashIn','cashOut',...cashInReportingKeys(row),...cashOutReportingKeys(row),'netExternalMovement']);metric(row.cashIn);metric(row.cashOut);
        if(row.date!==new Date(start+index*86400000+7*3600000).toISOString().slice(0,10) || !Number.isSafeInteger(row.netExternalMovement)||BigInt(row.netExternalMovement)!==BigInt(readCashInReporting(row,row.cashIn).netCashIn)-BigInt(readCashOutReporting(row,row.cashOut).netCashOut)) invalid();});
    for(const key of ['cashIn','cashOut'])for(const field of ['amount','count'])if(data.daily.reduce((sum,row)=>sum+BigInt(row[key][field]),0n)!==BigInt(data.totals[key][field]))invalid();
    for(const key of ['ordinaryCashIn','replacementCredits','grossCashIn','reversalDebits'])for(const field of ['amount','count']){
        if(data.daily.reduce((sum,row)=>sum+BigInt(readCashInReporting(row,row.cashIn)[key][field]),0n)!==BigInt(cashIn[key][field]))invalid();
    }
    for(const key of ['ordinaryCashOut','replacementDebits','grossCashOut','reversalCredits'])for(const field of ['amount','count']){
        if(data.daily.reduce((sum,row)=>sum+BigInt(readCashOutReporting(row,row.cashOut)[key][field]),0n)!==BigInt(cashOut[key][field]))invalid();
    }
    return data;
}
export async function readCashFlowReport(month) {
    if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new TypeError('Pilih bulan YYYY-MM.');
    return parseCashFlowReport(await apiRequest(`/api/v1/reports/cash-flow?${new URLSearchParams({month})}`),month);
}
// Pixel geometry only: financial amounts and labels never derive from chart scaling.
export function cashFlowBarHeight(amount, maximum) {
    unsigned(amount);
    if (typeof maximum !== 'bigint') unsigned(maximum);
    const bound = BigInt(maximum);
    if (bound < 0n || BigInt(amount) > bound) throw new TypeError('Invalid chart bounds');
    return bound === 0n ? 0 : Number(BigInt(amount) * 90n / bound);
}
export function cashFlowChartScale(maximum) {
    unsigned(maximum);
    const target = (BigInt(maximum) + 3n) / 4n || 1n;
    const power = 10n ** BigInt(target.toString().length - 1);
    const candidates = [power, power * 2n, ...(power >= 10n ? [power * 5n / 2n] : []), power * 5n, power * 10n];
    const step = candidates.find(value => value >= target);
    const upper = step * 4n;
    const ticks = Array.from({length:5}, (_, index) => {
        const value = step * BigInt(index);
        const units = [[1000000000000n,'T'],[1000000000n,'M'],[1000000n,'jt'],[1000n,'rb']];
        const [unit,suffix] = units.find(([size]) => value >= size) ?? [1n,''];
        const whole = (value / unit).toLocaleString('id-ID');
        const remainder = value % unit;
        const fraction = remainder ? ',' + remainder.toString().padStart(unit.toString().length - 1,'0').replace(/0+$/,'') : '';
        return { value, label: `Rp${whole}${fraction}${suffix}`, fullLabel: `Rp${value.toLocaleString('id-ID')}`, y: 105 - Number(value * 90n / upper) };
    });
    return { upper, ticks };
}
export const initialCashFlowState = () => ({data:null,loading:false,error:'',stale:false});
export function createCashFlowWorkspace({auth,router,state,read=readCashFlowReport}) {
    let generation=0,disposed=false;
    function reset(){generation++;state.data=null;state.loading=false;state.error='';state.stale=false;}
    async function refresh(month){
        const run=++generation,epoch=auth.sessionEpoch,user=auth.user?.id,role=auth.user?.role;
        if(disposed||!canReadCashFlow(auth)){reset();return;}
        const same=()=>auth.isAuthenticated&&auth.sessionEpoch===epoch&&auth.user?.id===user&&auth.user?.role===role;
        const current=()=>!disposed&&run===generation&&same();
        if(state.data?.month!==month)state.data=null;
        state.loading=true;state.error='';state.stale=false;
        try{const result=await read(month);if(current())state.data=result;}
        catch(error){
            if(error instanceof ApiError&&error.status===401&&same()&&!disposed){reset();auth.invalidateSession();try{await router.replace({name:'login',query:{redirect:'/reports/cash-flow'}});}catch{}return;}
            if(!current())return;
            if(error instanceof ApiError&&error.status===403)state.data=null;
            state.error='Laporan gagal dimuat. Periksa akses atau koneksi, lalu coba Refresh.';state.stale=!!state.data;
        }finally{if(current())state.loading=false;}
    }
    return {refresh,reset,dispose(){disposed=true;reset();}};
}
