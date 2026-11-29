import {apiRequest,ApiError} from './api.js';
export const canReadAllocationReport=auth=>auth.isAuthenticated&&['ADMIN','FINANCE'].includes(auth.user?.role);
export async function allocationReportGuard(auth,to){await auth.restoreSession();return !auth.isAuthenticated?{name:'login',query:{redirect:to.fullPath}}:canReadAllocationReport(auth)?true:{name:'overview'};}
const invalid=()=>{throw new ApiError(502,'INVALID_RESPONSE','Respons Allocation Balance tidak valid atau tidak lengkap.');};
const exact=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))invalid();};
const id=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
const uint=v=>{if(!Number.isSafeInteger(v)||v<0)invalid();};
// Presentation structure only: never derives balance or GROUP rollup values.
export function allocationDisplayRows(nodes,collapsed=new Set()){
 const stack=[],rows=[];
 for(const node of nodes){
  while(stack.length&&stack.at(-1).allocationId!==node.parentId)stack.pop();
  const depth=stack.length,hidden=stack.at(-1)?.hiddenChildren??false;
  rows.push({...node,depth,hidden});
  if(node.nodeKind==='GROUP')stack.push({allocationId:node.allocationId,hiddenChildren:hidden||collapsed.has(node.allocationId)});
 }
 return rows;
}
export function parseAllocationReport(r,rootAllocationId=''){
 exact(r,['snapshotAt','hierarchyRevision','scope','totalLeafBalance','groupCount','leafCount','nodes']);exact(r.scope,['kind','rootAllocationId']);
 if(typeof r.snapshotAt!=='string'||!Number.isFinite(Date.parse(r.snapshotAt))||new Date(r.snapshotAt).toISOString()!==r.snapshotAt||r.scope.kind!==(rootAllocationId?'SUBTREE':'ALL')||r.scope.rootAllocationId!==(rootAllocationId||null))invalid();
 for(const k of ['hierarchyRevision','totalLeafBalance','groupCount','leafCount'])uint(r[k]);
 if(!Array.isArray(r.nodes)||r.nodes.length>10000||BigInt(r.groupCount)+BigInt(r.leafCount)!==BigInt(r.nodes.length))invalid();
 const seen=new Set(),stack=[];let groups=0,leaves=0;
 for(const [index,node] of r.nodes.entries()){
  exact(node,['allocationId','parentId','nodeKind','name','status','balance']);
  if(!id(node.allocationId)||seen.has(node.allocationId)||node.parentId!==null&&!id(node.parentId)||!['GROUP','LEAF'].includes(node.nodeKind)||!['ACTIVE','INACTIVE','ARCHIVED'].includes(node.status)||typeof node.name!=='string'||!node.name.trim()||node.name.length>120)invalid();uint(node.balance);
  if(index===0&&rootAllocationId){if(node.allocationId!==rootAllocationId||node.parentId===rootAllocationId)invalid();}
  else if(node.parentId===null){if(rootAllocationId||node.nodeKind!=='GROUP')invalid();stack.length=0;}
  else{while(stack.length&&stack.at(-1)!==node.parentId)stack.pop();if(!stack.length)invalid();}
  if(node.nodeKind==='GROUP'){groups++;stack.push(node.allocationId);}else leaves++;
  seen.add(node.allocationId);
 }
 if(groups!==r.groupCount||leaves!==r.leafCount)invalid();
 return r;
}
export async function readAllocationReport(rootAllocationId=''){
 if(rootAllocationId!==''&&!id(rootAllocationId))throw new TypeError('Invalid Allocation ID');
 return parseAllocationReport(await apiRequest('/api/v1/reports/allocations'+(rootAllocationId?'?'+new URLSearchParams({rootAllocationId}):'')),rootAllocationId);
}
export const initialAllocationReportState=()=>({data:null,catalog:[],selection:'',loading:false,error:'',notice:''});
export function createAllocationReportWorkspace({auth,router,state,read=readAllocationReport}){
 let generation=0,disposed=false;
 function reset(){generation++;state.data=null;state.catalog=[];state.selection='';state.loading=false;state.error='';state.notice='';}
 async function load(selection,refreshCatalog){
  const run=++generation,epoch=auth.sessionEpoch,user=auth.user?.id,role=auth.user?.role;
  if(disposed||!canReadAllocationReport(auth)){reset();return;}
  const current=()=>!disposed&&run===generation&&auth.isAuthenticated&&auth.sessionEpoch===epoch&&auth.user?.id===user&&auth.user?.role===role;
  state.selection=selection;state.data=null;state.loading=true;state.error='';state.notice='';
  try{
   let all;
   if(refreshCatalog){all=await read('');if(!current())return;state.catalog=all.nodes;
    if(selection&&!all.nodes.some(n=>n.allocationId===selection)){selection='';state.selection='';state.notice='Allocation terpilih tidak lagi tersedia. Menampilkan All Allocations.';}
   }
   const result=selection?await read(selection):(all??await read(''));if(!current())return;
   if(!selection)state.catalog=result.nodes;state.data=result;
  }catch(e){
   if(!current())return;
   if(e instanceof ApiError&&e.status===401){reset();auth.invalidateSession();try{await router.replace({name:'login',query:{redirect:'/reports/allocation-balances'}});}catch{}return;}
   if(e instanceof ApiError&&e.status===404&&selection){
    try{const all=await read('');if(!current())return;state.catalog=all.nodes;state.selection='';state.data=all;state.notice='Allocation terpilih tidak lagi tersedia. Menampilkan All Allocations.';}
    catch(fallback){if(!current())return;if(fallback instanceof ApiError&&fallback.status===401){reset();auth.invalidateSession();try{await router.replace({name:'login',query:{redirect:'/reports/allocation-balances'}});}catch{}return;}state.error='Laporan gagal dimuat. Coba Refresh.';}
   }else{if(e instanceof ApiError&&e.status===403)state.catalog=[];state.error=e instanceof ApiError&&e.code==='ALLOCATION_REPORT_TOO_LARGE'?'Hierarchy melebihi batas baca report 10.000 node/guard. Laporan tidak tersedia.':'Laporan gagal dimuat. Periksa akses atau koneksi, lalu coba Refresh.';}
  }finally{if(current())state.loading=false;}
 }
 return {refresh:()=>load(state.selection,true),select:id=>load(id,false),reset,dispose(){disposed=true;reset();}};
}
