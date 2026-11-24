import { ApiError } from './api.js';
import { readDashboard } from './dashboard.js';
import { listFinancialTransactions } from './financial-transactions.js';
export const canReadDashboard = auth => auth.isAuthenticated && ['ADMIN','FINANCE'].includes(auth.user?.role);
export function initialDashboardState() { return { data:null,recent:[],loading:false,error:'',stale:false,loaded:false }; }
export function createDashboardWorkspace({auth,router,state,readOverview=readDashboard,readRecent=listFinancialTransactions}) {
    let generation=0,disposed=false,identity='';
    const key=()=>`${auth.sessionEpoch}:${auth.user?.id}:${auth.user?.role}`;
    function clear() { state.data=null;state.recent=[];state.error='';state.stale=false;state.loaded=false; }
    async function refresh(month) {
        const run=++generation,epoch=auth.sessionEpoch,user=auth.user?.id,role=auth.user?.role;
        if(identity!==key()) { clear();identity=key(); }
        if(disposed||!auth.isAuthenticated||!['ADMIN','FINANCE','VIEWER'].includes(role)) { clear();state.loading=false;return; }
        const sameSession=()=>auth.isAuthenticated&&auth.sessionEpoch===epoch&&auth.user?.id===user;
        const current=()=>!disposed&&run===generation&&sameSession()&&auth.user?.role===role;
        state.loading=true;state.error='';state.stale=false;
        try {
            const result=role==='VIEWER'?await readRecent({status:'POSTED',page:0}):await readOverview(month);
            if(!current()) return;
            state.data=role==='VIEWER'?null:result;
            state.recent=role==='VIEWER'?result.items.slice(0,10):result.recentTransactions;
            state.loaded=true;
        } catch(error) {
            if(error instanceof ApiError&&error.status===401) {
                if(sameSession()) { generation++;clear();state.loading=false;auth.invalidateSession();try { await router.replace({name:'login',query:{redirect:'/'}}); }catch{ /* logout survives navigation failure */ } }
                return;
            }
            if(!current()) return;
            if(error instanceof ApiError&&error.status===403) clear();
            state.error=error instanceof ApiError?`${error.message} (${error.code})`:'Overview gagal dimuat. Periksa koneksi dan coba Refresh.';
            state.stale=state.loaded;
        } finally { if(current())state.loading=false; }
    }
    function reset() { generation++;clear();state.loading=false; }
    function dispose() { disposed=true;reset(); }
    return {refresh,reset,dispose};
}
