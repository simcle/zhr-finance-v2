import { ApiError } from './api.js';
import { policyAdminAllowed, eligiblePolicyNodes, validatePolicyEditor, validatePolicyAttempt, parseExampleRupiah } from './allocation-policy-admin.js';
export const initialPolicyEditor = () => ({ mode:'',phase:'idle',busy:false,name:'',shares:{},amount:'100000',context:null,preview:null,previewInput:'',errors:{},message:'',attempt:null,target:null,active:null,receipt:null });
export function createPolicyEditor({state,auth,router,hierarchy,refresh,api,storage,uuid=()=>crypto.randomUUID()}) {
    const actor=auth.user?.id,epoch=auth.sessionEpoch;let disposed=false,busy=false;
    const same=()=>auth.isAuthenticated&&auth.user?.id===actor&&auth.sessionEpoch===epoch;
    const allowed=()=>!disposed&&same()&&policyAdminAllowed(auth);
    const key=/^[a-f0-9]{24}$/.test(actor??'')?`zhr:policy-admin:v1:${actor}`:null;
    const visible=()=>allowed();
    const copy=v=>JSON.parse(JSON.stringify(v));
    function block(){state.phase='blocked';state.message='Pemulihan terblokir: data atau penyimpanan tidak aman. Jangan membuat intent baru; hubungi administrator.';}
    function persist(status){if(!key)throw Error();storage.setItem(key,JSON.stringify({status,attempt:state.attempt}));}
    function clear(){if(!key)throw Error();storage.removeItem(key);}
    async function unauthorized(error){
        if(!(error instanceof ApiError&&error.status===401))return false;
        if(same()){auth.invalidateSession();try{await router.replace({name:'login',query:{redirect:'/allocation-settings'}});}catch{/* Session invalidation is independent of navigation. */}}
        return true;
    }
    function errorMessage(error){return error instanceof ApiError?`Permintaan ditolak (${error.code}). Periksa input dan izin Anda.`:'Data tidak dapat dimuat. Coba lagi secara eksplisit.';}
    function syncShares(){const values={};for(const n of eligiblePolicyNodes(hierarchy()))values[n.id]=state.shares[n.id]??'';state.shares=values;state.preview=null;}
    async function context(){const c=await api.context();if(!visible())return null;if(!hierarchy()||hierarchy().hierarchyRevision!==c.hierarchyRevision)throw new ApiError(409,'HIERARCHY_REVISION_CONFLICT','Changed');return c;}
    async function activeFor(c){
        const active=await api.active();if(!visible())return null;
        const s=active.policyState;
        if(s.hierarchyRevision!==c.hierarchyRevision || s.activePolicyId!==c.activePolicyId || s.activeVersion!==c.activeVersion || s.activeHierarchyRevision!==c.activeHierarchyRevision)throw new ApiError(409,'ACTIVE_POLICY_CONFLICT','Active policy changed while reading confirmation.');
        return active;
    }
    const blockedPhase=()=>['uncertain','confirmed','blocked','conflict','forbidden','submitting'].includes(state.phase);
    async function startCreate(){
        if(!allowed()||busy||blockedPhase()||!hierarchy())return;
        busy=true;state.busy=true;state.mode='create';state.errors={};state.message='';state.preview=null;state.context=null;
        try{const c=await context();if(c){state.context=c;syncShares();state.phase='idle';}}
        catch(e){if(await unauthorized(e)||!visible())return;state.phase=e instanceof ApiError&&e.status===409?'conflict':'load-error';state.message=errorMessage(e);}
        finally{busy=false;if(!disposed)state.busy=false;}
    }
    async function startActivation(version){
        if(!allowed()||busy||blockedPhase()||!Number.isSafeInteger(version)||version<1||!hierarchy())return;
        busy=true;state.busy=true;state.mode='activate';state.errors={};state.message='';state.context=null;state.target=null;state.active=null;state.preview=null;
        try{const c=await context();if(!c)return;const target=await api.detail(version);if(!visible())return;if(target.version!==version)throw Error('Invalid version detail');const active=await activeFor(c);if(!active)return;state.context=c;state.target=target;state.active=active;state.phase='idle';}
        catch(e){if(await unauthorized(e)||!visible())return;state.phase=e instanceof ApiError&&e.status===409?'conflict':'load-error';state.message=errorMessage(e);}
        finally{busy=false;if(!disposed)state.busy=false;}
    }
    function draft(){const result=validatePolicyEditor(state.name,state.shares,hierarchy());state.errors=result.errors;return result.input;}
    async function preview(){
        if(!allowed()||busy||state.mode!=='create'||!state.context||!['idle','invalid'].includes(state.phase))return;
        const input=draft();if(!input)return;let amount;try{amount=parseExampleRupiah(state.amount);}catch{state.errors.amount='Gunakan bilangan bulat Rupiah ≥ 0 dalam batas safe integer.';return;}
        busy=true;state.busy=true;state.preview=null;state.message='';const fingerprint=JSON.stringify({input,amount});
        try{const value=await api.preview({expectedHierarchyRevision:state.context.hierarchyRevision,amount,input});if(visible()){state.preview=value;state.previewInput=fingerprint;}}
        catch(e){if(await unauthorized(e)||!visible())return;if(e instanceof ApiError&&e.status===409)state.phase='conflict';state.message=e instanceof ApiError&&e.status===409?'Hierarchy berubah. Refresh lalu tinjau ulang draft.':errorMessage(e);}
        finally{busy=false;if(!disposed)state.busy=false;}
    }
    function restore(){
        if(!allowed()||!key)return;
        try{const raw=storage.getItem(key);if(!raw)return;const saved=JSON.parse(raw);if(!['pending','confirmed'].includes(saved.status))throw Error();
            const a=validatePolicyAttempt(saved.attempt);state.attempt=a;state.mode=a.operation==='CREATE_POLICY_VERSION'?'create':'activate';
            if(state.mode==='create'){state.name=a.body.input.name;state.shares=Object.fromEntries(a.body.input.shares.map(s=>[s.allocationId,`${Math.floor(s.basisPoints/100)}.${String(s.basisPoints%100).padStart(2,'0')}`]));}
            state.phase=saved.status==='confirmed'?'confirmed':'uncertain';state.message=saved.status==='confirmed'?'Operasi sebelumnya dikonfirmasi berhasil. Refresh untuk membaca state terkini.':'Ada intent tersimpan yang belum dipastikan. Tidak ada pengiriman otomatis; retry memakai requestId dan payload asli.';
        }catch{block();}
    }
    async function finish(){
        await refresh();if(!visible()||!hierarchy()){state.message='Operasi berhasil. Refresh belum lengkap; jangan kirim ulang.';return;}
        try{clear();}catch{state.message='Operasi berhasil, tetapi cleanup penyimpanan gagal. Jangan membuat intent baru.';return;}
        const receipt=state.receipt,operation=receipt?.operation??state.attempt?.operation;state.attempt=null;state.mode='';state.context=null;state.active=null;state.preview=null;state.phase='idle';
        state.message=operation==='CREATE_POLICY_VERSION'?'Version berhasil dibuat; tidak diaktifkan otomatis.':receipt?.changed===false?'Policy sudah aktif; tidak ada perubahan pointer.':'Aktivasi telah dikonfirmasi. Lihat Active Policy untuk state terkini.';
    }
    async function dispatch(){
        state.phase='submitting';state.message='Menyimpan intent policy...';
        try{const receipt=await api.execute(copy(state.attempt));if(!same())return;state.receipt=receipt;state.phase='confirmed';state.message='Operasi dikonfirmasi berhasil.';
            try{persist('confirmed');}catch{state.message='Operasi berhasil, tetapi status recovery gagal disimpan. Jangan membuat intent baru; lakukan rekonsiliasi.';return;}
            if(!disposed)await finish();
        }catch(e){
            if(await unauthorized(e)||!visible())return;
            if(state.phase==='confirmed'){state.message='Operasi berhasil. Refresh gagal; jangan kirim ulang.';return;}
            if(e instanceof ApiError&&[400,403,404,409].includes(e.status)){
                try{clear();}catch{block();return;}state.attempt=null;
                state.phase=e.status===409?'conflict':e.status===403?'forbidden':'invalid';
                state.message=e.status===409?'Konflik data atau intent. Refresh eksplisit, tinjau ulang, lalu konfirmasi sebagai intent baru.':errorMessage(e);
            }else{state.phase='uncertain';state.message='Hasil operasi belum dapat dipastikan; rollback belum terbukti. Retry hanya intent asli atau hubungi administrator untuk rekonsiliasi.';}
        }
    }
    async function submit(confirmation=false){
        if(!allowed()||busy||!state.context||!['idle','invalid'].includes(state.phase))return;
        let attempt;
        if(state.mode==='create'){const input=draft();if(!input)return;attempt={operation:'CREATE_POLICY_VERSION',version:null,body:{expectedHierarchyRevision:state.context.hierarchyRevision,expectedLastVersion:state.context.lastVersion,input}};}
        else if(state.mode==='activate'&&state.target&&state.active&&confirmation===true){attempt={operation:'ACTIVATE_POLICY',version:state.target.version,body:{expectedHierarchyRevision:state.context.hierarchyRevision,expectedActiveVersion:state.context.activeVersion,expectedActivationRevision:state.context.activationRevision}};}
        else return;
        busy=true;state.busy=true;
        try{attempt.body.requestId=uuid();state.attempt=validatePolicyAttempt(attempt);try{persist('pending');}catch{block();return;}await dispatch();}
        catch{block();}finally{busy=false;if(!disposed)state.busy=false;}
    }
    async function retry(){if(!allowed()||busy||state.phase!=='uncertain'||!state.attempt)return;busy=true;state.busy=true;try{await dispatch();}finally{busy=false;if(!disposed)state.busy=false;}}
    async function reload(){
        if(!allowed()||busy||!['conflict','confirmed','load-error'].includes(state.phase))return;
        busy=true;state.busy=true;
        try{if(state.phase==='confirmed')await finish();else{const version=state.target?.version;await refresh();const c=await context();if(!c)return;
            if(state.mode==='create'){state.context=c;syncShares();}else if(version){const target=await api.detail(version);if(!visible())return;if(target.version!==version)throw Error('Invalid version detail');const active=await activeFor(c);if(!active)return;state.context=c;state.target=target;state.active=active;}else{state.mode='';state.context=null;state.active=null;}
            state.phase='idle';state.message='Data terbaru dimuat. Tinjau draft atau pilih ulang version; tidak ada eksekusi otomatis.';}}
        catch(e){if(await unauthorized(e)||!visible())return;state.message=errorMessage(e);}
        finally{busy=false;if(!disposed)state.busy=false;}
    }
    return{startCreate,startActivation,preview,submit,retry,reload,restore,
        cancel(){if(allowed()&&!busy&&!blockedPhase()){state.mode='';state.context=null;state.preview=null;state.errors={};state.message='';}},
        dispose(){disposed=true;}
    };
}
