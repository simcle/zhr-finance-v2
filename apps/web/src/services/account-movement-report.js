import { cashOutReportingKeys, readCashOutReporting, cashInReportingKeys, readCashInReporting, revisionReadKeys, readRevisionFields } from './transaction-read-contract.js';
import {apiRequest,ApiError} from './api.js';
import {listPhysicalAccounts} from './accounts.js';
export const canReadAccountMovements=auth=>auth.isAuthenticated&&['ADMIN','FINANCE'].includes(auth.user?.role);
export async function accountMovementReportGuard(auth,to){await auth.restoreSession();return !auth.isAuthenticated?{name:'login',query:{redirect:to.fullPath}}:canReadAccountMovements(auth)?true:{name:'overview'};}
const invalid=()=>{throw new ApiError(502,'INVALID_RESPONSE','Respons Account Movement tidak valid atau tidak lengkap.');};
const exact=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))invalid();};
const uint=v=>{if(!Number.isSafeInteger(v)||v<0)invalid();};
const id=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
export function parseAccountMovementReport(r,q){
 exact(r,['account','metadataBasis','month','timezone','periodStart','periodEndExclusive','cutoffExclusive','snapshotAt','dateBasis','status','totals','rows','pagination']);
 exact(r.account,['accountId','code','name','type','status']);
 if(r.account.accountId!==q.accountId||!id(r.account.accountId)||typeof r.account.code!=='string'||!r.account.code.trim()||typeof r.account.name!=='string'||!r.account.name.trim()||!['BANK','CASH','MARKETPLACE'].includes(r.account.type)||!['ACTIVE','INACTIVE'].includes(r.account.status)||r.metadataBasis!=='current'||r.month!==q.month||r.timezone!=='Asia/Jakarta'||r.dateBasis!=='postedAt'||r.status!=='POSTED')invalid();
 const y=+q.month.slice(0,4),m=+q.month.slice(5),start=new Date(Date.UTC(y,m-1,1)-7*3600000).toISOString(),end=new Date(Date.UTC(y,m,1)-7*3600000).toISOString();
 if(r.periodStart!==start||r.periodEndExclusive!==end||!date(r.cutoffExclusive)||!date(r.snapshotAt))invalid();
 const metrics=['externalCashIn','externalCashOut','transferIn','transferOut'];exact(r.totals,[...metrics,...cashInReportingKeys(r.totals),...cashOutReportingKeys(r.totals),'netExternalMovement','netAccountMovement','transactionCount']);
 for(const key of metrics){exact(r.totals[key],['amount','count']);uint(r.totals[key].amount);uint(r.totals[key].count);}
 for(const key of ['netExternalMovement','netAccountMovement'])if(!Number.isSafeInteger(r.totals[key]))invalid();uint(r.totals.transactionCount);
 // Validate consistency only; all displayed metrics remain authoritative API fields.
 const amount=k=>BigInt(r.totals[k].amount);
 const cashIn=readCashInReporting(r.totals,r.totals.externalCashIn),cashOut=readCashOutReporting(r.totals,r.totals.externalCashOut);
 if(BigInt(r.totals.netExternalMovement)!==BigInt(cashIn.netCashIn)-BigInt(cashOut.netCashOut)||BigInt(r.totals.netAccountMovement)!==BigInt(cashIn.netCashIn)+amount('transferIn')-BigInt(cashOut.netCashOut)-amount('transferOut')||BigInt(r.totals.transactionCount)!==metrics.reduce((s,k)=>s+BigInt(r.totals[k].count),BigInt(cashIn.reversalDebits.count)+BigInt(cashOut.reversalCredits.count)))invalid();
 exact(r.pagination,['limit','hasMore','nextCursor']);const p=r.pagination;
 if(p.limit!==(q.limit??50)||p.limit<1||p.limit>100||typeof p.hasMore!=='boolean'||(p.hasMore?typeof p.nextCursor!=='string'||!/^[A-Za-z0-9_-]{1,1024}$/.test(p.nextCursor):p.nextCursor!==null)||!Array.isArray(r.rows)||r.rows.length>p.limit||r.rows.length>r.totals.transactionCount||(p.hasMore&&r.rows.length!==p.limit))invalid();
 let previous;const seen=new Set();
 for(const row of r.rows){readRevisionFields(row);exact(row,[...revisionReadKeys.filter(key=>Object.hasOwn(row,key)),'transactionId','transactionNo','type','postedAt','direction','amount','sequence','balanceBefore','balanceAfter','counterpartyAccountId']);
  if(!id(row.transactionId)||seen.has(row.transactionId)||typeof row.transactionNo!=='string'||!row.transactionNo.trim()||!['CASH_IN','CASH_OUT','BOOK_TRANSFER','CASH_IN_REVERSAL','CASH_OUT_REVERSAL'].includes(row.type)||!['IN','OUT'].includes(row.direction)||!date(row.postedAt)||row.postedAt<start||row.postedAt>=end||row.postedAt>=r.cutoffExclusive)invalid();
  for(const k of ['amount','sequence','balanceBefore','balanceAfter'])uint(row[k]);if(row.amount===0||row.sequence===0||['CASH_IN','CASH_OUT_REVERSAL'].includes(row.type)&&row.direction!=='IN'||['CASH_OUT','CASH_IN_REVERSAL'].includes(row.type)&&row.direction!=='OUT'||(row.type==='BOOK_TRANSFER'? !id(row.counterpartyAccountId)||row.counterpartyAccountId===q.accountId:row.counterpartyAccountId!==null))invalid();
  if(BigInt(row.balanceBefore)+(row.direction==='IN'?1n:-1n)*BigInt(row.amount)!==BigInt(row.balanceAfter))invalid();
  if(previous&&(row.postedAt>previous.postedAt||row.postedAt===previous.postedAt&&row.transactionId>=previous.transactionId))invalid();seen.add(row.transactionId);previous=row;
 }
 return r;
}
export async function readAccountMovementReport(q){
 if(!id(q.accountId)||typeof q.month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(q.month)||+q.month.slice(0,4)<1000||+q.month.slice(0,4)>9998||Object.keys(q).some(k=>!['accountId','month','limit','cursor'].includes(k))||q.limit!==undefined&&(!Number.isInteger(q.limit)||q.limit<1||q.limit>100)||q.cursor!==undefined&&(typeof q.cursor!=='string'||!/^[A-Za-z0-9_-]{1,1024}$/.test(q.cursor)))throw new TypeError('Invalid movement report query');
 return parseAccountMovementReport(await apiRequest(`/api/v1/reports/account-movements?${new URLSearchParams(q)}`),q);
}
export const initialAccountMovementState=()=>({data:null,loading:false,error:'',page:1});
export function createAccountMovementWorkspace({auth,router,state,read=readAccountMovementReport}){
 let generation=0,disposed=false,filters={accountId:'',month:''},cursors=[null];
 function reset(){generation++;state.data=null;state.loading=false;state.error='';state.page=1;cursors=[null];}
 async function load(page,history){const run=++generation,epoch=auth.sessionEpoch,user=auth.user?.id,role=auth.user?.role;
  if(disposed||!canReadAccountMovements(auth)||!filters.accountId){reset();return;}
  const current=()=>!disposed&&run===generation&&auth.isAuthenticated&&auth.sessionEpoch===epoch&&auth.user?.id===user&&auth.user?.role===role;
  const q={...filters,limit:50,...(history[page-1]?{cursor:history[page-1]}:{})};state.data=null;state.loading=true;state.error='';
  try{const result=await read(q);if(current()){state.data=result;state.page=page;cursors=history;}}
  catch(e){if(!current())return;if(e instanceof ApiError&&e.status===401){reset();auth.invalidateSession();try{await router.replace({name:'login',query:{redirect:'/reports/account-movements'}});}catch{}return;}state.error='Laporan gagal dimuat. Periksa akses atau koneksi, lalu coba Refresh.';}
  finally{if(current())state.loading=false;}
 }
 return {refresh(next=filters){filters={accountId:next.accountId??'',month:next.month};cursors=[null];state.page=1;return load(1,[null]);},next(){if(state.loading||!state.data?.pagination.hasMore)return;return load(state.page+1,[...cursors.slice(0,state.page),state.data.pagination.nextCursor]);},previous(){if(state.loading||state.page<=1)return;return load(state.page-1,cursors.slice(0,state.page-1));},reset,dispose(){disposed=true;reset();}};
}
export const initialMovementCatalogState=()=>({items:[],loading:false,error:'',hasNext:false,page:-1});
export function createMovementCatalog({auth,router,state,list=listPhysicalAccounts}){
 let generation=0,disposed=false;
 function reset(){generation++;state.items=[];state.loading=false;state.error='';state.hasNext=false;state.page=-1;}
 async function load(refresh=false){if(state.loading&&!refresh||disposed||!canReadAccountMovements(auth))return;
  const run=++generation,epoch=auth.sessionEpoch,user=auth.user?.id,role=auth.user?.role,current=()=>!disposed&&run===generation&&auth.isAuthenticated&&auth.sessionEpoch===epoch&&auth.user?.id===user&&auth.user?.role===role;
  const page=refresh?0:state.page+1;if(refresh){state.items=[];state.page=-1;state.hasNext=false;}state.loading=true;state.error='';
  try{const result=await list({type:'ALL',status:'ALL',page});if(!current())return;
   const items=refresh?result.items:[...state.items,...result.items];if(new Set(items.map(r=>r.id)).size!==items.length)throw new ApiError(502,'INVALID_RESPONSE','Catalog changed');
   state.items=items;state.page=page;state.hasNext=result.hasNext;
  }catch(e){if(!current())return;if(e instanceof ApiError&&e.status===401){reset();auth.invalidateSession();try{await router.replace({name:'login',query:{redirect:'/reports/account-movements'}});}catch{}return;}if(e instanceof ApiError&&e.status===403){state.items=[];state.hasNext=false;}state.error='Daftar akun gagal dimuat. Muat ulang daftar akun.';}
  finally{if(current())state.loading=false;}
 }
 return {load,reset,dispose(){disposed=true;reset();}};
}
