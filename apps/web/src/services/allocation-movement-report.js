import { cashOutReportingKeys, readCashOutReporting, cashInReportingKeys, readCashInReporting, revisionReadKeys, readRevisionFields } from './transaction-read-contract.js';
import {apiRequest,ApiError} from './api.js';
import {readAllocationReport} from './allocation-balance-report.js';
export const canReadAllocationMovements=auth=>auth.isAuthenticated&&['ADMIN','FINANCE'].includes(auth.user?.role);
export async function allocationMovementReportGuard(auth,to){await auth.restoreSession();return !auth.isAuthenticated?{name:'login',query:{redirect:to.fullPath}}:canReadAllocationMovements(auth)?true:{name:'overview'};}
const invalid=()=>{throw new ApiError(502,'INVALID_RESPONSE','Respons Allocation Movement tidak valid atau tidak lengkap.');};
const exact=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))invalid();};
const uint=v=>{if(!Number.isSafeInteger(v)||v<0)invalid();};
const id=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
export function parseAllocationMovementReport(r,q){
 exact(r,['allocation','metadataBasis','month','timezone','periodStart','periodEndExclusive','cutoffExclusive','snapshotAt','dateBasis','status','totals','rows','pagination']);
 exact(r.allocation,['allocationId','parentId','name','nodeKind','status']);
 if(r.allocation.allocationId!==q.allocationId||!id(r.allocation.allocationId)||!id(r.allocation.parentId)||typeof r.allocation.name!=='string'||!r.allocation.name.trim()||r.allocation.nodeKind!=='LEAF'||!['ACTIVE','INACTIVE','ARCHIVED'].includes(r.allocation.status)||r.metadataBasis!=='current'||r.month!==q.month||r.timezone!=='Asia/Jakarta'||r.dateBasis!=='postedAt'||r.status!=='POSTED')invalid();
 const y=+q.month.slice(0,4),m=+q.month.slice(5),start=new Date(Date.UTC(y,m-1,1)-7*3600000).toISOString(),end=new Date(Date.UTC(y,m,1)-7*3600000).toISOString();
 if(r.periodStart!==start||r.periodEndExclusive!==end||!date(r.cutoffExclusive)||!date(r.snapshotAt))invalid();
 const metrics=['cashIn','cashOut','reallocationIn','reallocationOut'];exact(r.totals,[...metrics,...cashInReportingKeys(r.totals),...cashOutReportingKeys(r.totals),'netExternalAllocation','netAllocationMovement','movementCount','transactionCount']);
 for(const key of metrics){exact(r.totals[key],['amount','count']);uint(r.totals[key].amount);uint(r.totals[key].count);}
 for(const key of ['netExternalAllocation','netAllocationMovement'])if(!Number.isSafeInteger(r.totals[key]))invalid();uint(r.totals.transactionCount);uint(r.totals.movementCount);if(r.totals.movementCount!==r.totals.transactionCount)invalid();
 // Validate consistency only; all displayed metrics remain authoritative API fields.
 const amount=k=>BigInt(r.totals[k].amount);
 const cashIn=readCashInReporting(r.totals,r.totals.cashIn),cashOut=readCashOutReporting(r.totals,r.totals.cashOut);
 if(BigInt(r.totals.netExternalAllocation)!==BigInt(cashIn.netCashIn)-BigInt(cashOut.netCashOut)||BigInt(r.totals.netAllocationMovement)!==BigInt(cashIn.netCashIn)+amount('reallocationIn')-BigInt(cashOut.netCashOut)-amount('reallocationOut')||BigInt(r.totals.transactionCount)!==metrics.reduce((s,k)=>s+BigInt(r.totals[k].count),BigInt(cashIn.reversalDebits.count)+BigInt(cashOut.reversalCredits.count)))invalid();
 exact(r.pagination,['limit','hasMore','nextCursor']);const p=r.pagination;
 if(p.limit!==(q.limit??50)||p.limit<1||p.limit>100||typeof p.hasMore!=='boolean'||(p.hasMore?typeof p.nextCursor!=='string'||!/^[A-Za-z0-9_-]{1,1024}$/.test(p.nextCursor):p.nextCursor!==null)||!Array.isArray(r.rows)||r.rows.length>p.limit||r.rows.length>r.totals.transactionCount||(p.hasMore&&r.rows.length!==p.limit))invalid();
 let previous;const seen=new Set();
 for(const row of r.rows){readRevisionFields(row);exact(row,[...revisionReadKeys.filter(key=>Object.hasOwn(row,key)),'transactionId','transactionNo','type','postedAt','direction','amount','sequence','balanceBefore','balanceAfter','counterpartyAllocationId']);
  if(!id(row.transactionId)||seen.has(row.transactionId)||typeof row.transactionNo!=='string'||!row.transactionNo.trim()||!['CASH_IN','CASH_OUT','ALLOCATION_REALLOCATION','CASH_IN_REVERSAL','CASH_OUT_REVERSAL'].includes(row.type)||!['IN','OUT'].includes(row.direction)||!date(row.postedAt)||row.postedAt<start||row.postedAt>=end||row.postedAt>=r.cutoffExclusive)invalid();
  for(const k of ['amount','sequence','balanceBefore','balanceAfter'])uint(row[k]);if(row.amount===0||row.sequence===0||['CASH_IN','CASH_OUT_REVERSAL'].includes(row.type)&&row.direction!=='IN'||['CASH_OUT','CASH_IN_REVERSAL'].includes(row.type)&&row.direction!=='OUT'||(row.type==='ALLOCATION_REALLOCATION'? !id(row.counterpartyAllocationId)||row.counterpartyAllocationId===q.allocationId:row.counterpartyAllocationId!==null))invalid();
  if(row.sequence===1&&row.balanceBefore!==0)invalid();
  if(BigInt(row.balanceBefore)+(row.direction==='IN'?1n:-1n)*BigInt(row.amount)!==BigInt(row.balanceAfter))invalid();
  if(previous&&(row.postedAt>previous.postedAt||row.postedAt===previous.postedAt&&row.transactionId>=previous.transactionId))invalid();seen.add(row.transactionId);previous=row;
 }
 return r;
}
export async function readAllocationMovementReport(q){
 if(!id(q.allocationId)||typeof q.month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(q.month)||+q.month.slice(0,4)<1000||+q.month.slice(0,4)>9998||Object.keys(q).some(k=>!['allocationId','month','limit','cursor'].includes(k))||q.limit!==undefined&&(!Number.isInteger(q.limit)||q.limit<1||q.limit>100)||q.cursor!==undefined&&(typeof q.cursor!=='string'||!/^[A-Za-z0-9_-]{1,1024}$/.test(q.cursor)))throw new TypeError('Invalid movement report query');
 return parseAllocationMovementReport(await apiRequest(`/api/v1/reports/allocation-movements?${new URLSearchParams(q)}`),q);
}

// Metadata-only catalog mapping. Balances and GROUP rollups are never recomputed.
export function allocationLeafOptions(nodes) {
 const stack=[],options=[];
 for(const node of nodes){
  while(stack.length&&stack.at(-1).allocationId!==node.parentId)stack.pop();
  if(node.nodeKind==='GROUP')stack.push(node);
  else options.push({value:node.allocationId,label:[...stack.map(parent=>parent.name),node.name].join(' / ')+` (${node.status})`});
 }
 return options;
}
export const initialAllocationMovementState=()=>({data:null,catalog:[],selection:'',loading:false,catalogLoading:false,error:'',catalogError:'',notice:'',page:1});
export function createAllocationMovementWorkspace({auth,router,state,read=readAllocationMovementReport,catalogRead=readAllocationReport}) {
 let generation=0,catalogGeneration=0,disposed=false,filters={allocationId:'',month:''},cursors=[null];
 const identity=()=>({epoch:auth.sessionEpoch,user:auth.user?.id,role:auth.user?.role});
 const same=who=>!disposed&&canReadAllocationMovements(auth)&&auth.sessionEpoch===who.epoch&&auth.user?.id===who.user&&auth.user?.role===who.role;
 function resetReport(){generation++;state.data=null;state.loading=false;state.error='';state.page=1;cursors=[null];}
 function reset(){resetReport();catalogGeneration++;filters={allocationId:'',month:''};state.catalog=[];state.selection='';state.catalogLoading=false;state.catalogError='';state.notice='';}
 async function unauthorized(){reset();auth.invalidateSession();try{await router.replace({name:'login',query:{redirect:'/reports/allocation-movements'}});}catch{}}
 async function load(page=1,history=[null]) {
  if(disposed||!canReadAllocationMovements(auth)){reset();return;}
  if(!filters.allocationId||state.catalogLoading||state.catalogError)return;
  const run=++generation,who=identity(),current=()=>run===generation&&same(who);
  const query={...filters,limit:50,...(history[page-1]?{cursor:history[page-1]}:{})};
  state.data=null;state.loading=true;state.error='';
  try {const result=await read(query);if(current()){state.data=result;state.page=page;cursors=history;}}
  catch(error){
   if(!current())return;
   if(error instanceof ApiError&&error.status===401){await unauthorized();return;}
   if(error instanceof ApiError&&error.status===404){state.catalog=state.catalog.filter(option=>option.value!==filters.allocationId);filters.allocationId='';state.selection='';state.page=1;cursors=[null];state.notice='Allocation LEAF terpilih tidak lagi tersedia. Pilih Allocation LEAF lain.';}
   else state.error='Laporan gagal dimuat. Periksa akses atau koneksi, lalu coba Refresh.';
  } finally {if(current())state.loading=false;}
 }
 function select(next) {
  filters={allocationId:next.allocationId??'',month:next.month};state.selection=filters.allocationId;state.notice='';resetReport();
  if(!canReadAllocationMovements(auth)||disposed){reset();return;}
  if(!state.catalogLoading&&filters.allocationId&&!state.catalog.some(option=>option.value===filters.allocationId)){
   filters.allocationId='';state.selection='';state.notice='Allocation LEAF terpilih tidak lagi tersedia. Pilih Allocation LEAF lain.';return;
  }
  return load();
 }
 async function refresh(next=filters) {
  if(disposed||!canReadAllocationMovements(auth)){reset();return;}
  filters={allocationId:next.allocationId??'',month:next.month};state.selection=filters.allocationId;state.notice='';resetReport();
  const run=++catalogGeneration,who=identity(),current=()=>run===catalogGeneration&&same(who);
  state.catalogLoading=true;state.catalogError='';
  try {
   const catalog=await catalogRead('');if(!current())return;
   state.catalog=allocationLeafOptions(catalog.nodes);
   if(filters.allocationId&&!state.catalog.some(option=>option.value===filters.allocationId)){
    filters.allocationId='';state.selection='';state.notice='Allocation LEAF terpilih tidak lagi tersedia setelah Refresh. Pilih Allocation LEAF lain.';
   }
   state.catalogLoading=false;
   return await load();
  } catch(error){
   if(!current())return;
   if(error instanceof ApiError&&error.status===401){await unauthorized();return;}
   state.catalogError='Daftar Allocation LEAF gagal dimuat. Coba lagi daftar Allocation.';
   if(error instanceof ApiError&&error.status===403)state.catalog=[];
  } finally {if(current())state.catalogLoading=false;}
 }
 return {select,refresh,next(){if(state.loading||state.catalogLoading||!state.data?.pagination.hasMore)return;return load(state.page+1,[...cursors.slice(0,state.page),state.data.pagination.nextCursor]);},previous(){if(state.loading||state.catalogLoading||state.page<=1)return;return load(state.page-1,cursors.slice(0,state.page-1));},reset,dispose(){disposed=true;reset();}};
}
