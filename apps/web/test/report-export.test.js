import test,{afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {ApiError} from '../src/services/api.js';
import {reportExportFilters,validReportExportFilters,reportExportFilename,requestReportCsv,saveReportCsv,initialReportExportState,createReportExportWorkspace} from '../src/services/report-export.js';

const originalFetch=globalThis.fetch,originalDocument=globalThis.document;
afterEach(()=>{globalThis.fetch=originalFetch;if(originalDocument===undefined)delete globalThis.document;else globalThis.document=originalDocument;});
const id='507f1f77bcf86cd799439011';
const queries={'cash-flow':{month:'2026-11'},'account-balances':{type:'BANK',status:'INACTIVE'},'account-movements':{accountId:id,month:'2026-11'},allocations:{rootAllocationId:id},'allocation-movements':{allocationId:id,month:'2026-11'}};
const bytes=Buffer.from('\uFEFF"record_type","key","value"\r\n"SUMMARY","net","-9007199254740991"\r\n'+Array.from({length:200},(_,i)=>`"DETAIL","${i}","Nama, ""Indonesia""\nJakarta"\r\n`).join(''));
const response=()=>new Response(bytes,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="zhr-finance-fixture_2026-11.csv"'}});
const deferred=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return{promise,resolve,reject};};
for(const [report,query] of Object.entries(queries))test(`${report}: exact relative query, cookie credentials and complete unmodified binary CSV`,async()=>{
 let calls=0;const controller=new AbortController();
 globalThis.fetch=async(path,options)=>{calls++;assert.equal(path,`/api/v1/reports/${report}/export.csv?${new URLSearchParams(query)}`);assert.equal(options.method,'GET');assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');assert.equal(options.headers.Accept,'text/csv');assert.equal(options.signal,controller.signal);assert.equal(options.body,undefined);return response();};
 const file=await requestReportCsv(report,query,{signal:controller.signal});assert.equal(calls,1);assert.equal(file.filename,'zhr-finance-fixture_2026-11.csv');assert.deepEqual(Buffer.from(await file.blob.arrayBuffer()),bytes);
});
test('All-account and All-Allocation filters omit blanks and never add pagination',async()=>{
 const seen=[];globalThis.fetch=async url=>{seen.push(url);return response();};
 await requestReportCsv('account-balances',{accountId:'',type:'',status:null});await requestReportCsv('allocations',{rootAllocationId:''});
 assert.deepEqual(seen,['/api/v1/reports/account-balances/export.csv','/api/v1/reports/allocations/export.csv']);
 assert.deepEqual(reportExportFilters('account-balances',{accountId:id.toUpperCase()}),{accountId:id});
});
for(const report of Object.keys(queries))test(`${report}: unknown, cursor and limit filters fail before fetch`,async()=>{
 globalThis.fetch=()=>assert.fail('must not fetch');
 for(const key of ['limit','cursor','page','token','collapsed'])await assert.rejects(requestReportCsv(report,{...queries[report],[key]:'1'}),e=>e instanceof ApiError&&e.code==='VALIDATION_ERROR');
});
for(const [report,query] of [['cash-flow',{}],['cash-flow',{month:'2026-13'}],['cash-flow',{month:'0999-12'}],['cash-flow',{month:'9999-01'}],['account-balances',{type:'ALL'}],['account-balances',{status:'ARCHIVED'}],['account-movements',{month:'2026-11',accountId:'bad'}],['allocation-movements',{month:'2026-11'}],['allocations',{rootAllocationId:42}],['../evil',{}]])test(`Strict export filters ${report} ${JSON.stringify(query)}`,()=>{
 assert.equal(validReportExportFilters(report,query),false);assert.throws(()=>reportExportFilters(report,query),ApiError);
});
for(const filename of ['report.csv','zhr-finance-account-balances_all_current_20261130T000000000Z.csv','safe-Report_1.CSV'])test(`Safe ASCII attachment filename ${filename}`,()=>assert.equal(reportExportFilename('cash-flow',`attachment; filename="${filename}"`),filename));
for(const value of [null,'inline; filename="safe.csv"','attachment; filename="../escape.csv"','attachment; filename="a..b.csv"','attachment; filename="C:\\file.csv"','attachment; filename="file.html"','attachment; filename="<script>.csv"','attachment; filename="file.csv.exe"','attachment; filename="CON.csv"','attachment; filename="/tmp/file.csv"','attachment; filename="file.csv\r\nX: Y"',"attachment; filename*=UTF-8''name.csv",`attachment; filename="${'a'.repeat(201)}.csv"`])test(`Unsafe or unsupported disposition uses fixed fallback ${String(value).slice(0,42)}`,()=>assert.equal(reportExportFilename('allocations',value),'zhr-finance-allocations.csv'));
for(const type of ['application/json','text/html','application/octet-stream','text/csv; charset=iso-8859-1',''])test(`Unexpected success Content-Type rejected ${type}`,async()=>{
 globalThis.fetch=async()=>new Response(bytes,{headers:{'Content-Type':type}});await assert.rejects(requestReportCsv('cash-flow',queries['cash-flow']),e=>e.code==='INVALID_RESPONSE');
});
test('Partial HTTP success and empty CSV cannot become downloads',async()=>{
 for(const [status,body] of [[206,bytes],[200,'']]){globalThis.fetch=async()=>new Response(body,{status,headers:{'Content-Type':'text/csv'}});await assert.rejects(requestReportCsv('cash-flow',queries['cash-flow']),e=>e.code==='INVALID_RESPONSE');}
});
for(const [status,code] of [[400,'VALIDATION_ERROR'],[401,'UNAUTHORIZED'],[403,'FORBIDDEN'],[404,'NOT_FOUND'],[429,'EXPORT_USER_BUSY'],[503,'EXPORT_CAPACITY_BUSY'],[503,'EXPORT_TOO_LARGE'],[503,'EXPORT_TIMEOUT'],[499,'EXPORT_CANCELLED'],[500,'EXPORT_DATA_INVALID'],[500,'PRIVATE_MONGO_ERROR']])test(`JSON export error ${status}/${code} is sanitized ApiError`,async()=>{
 globalThis.fetch=async()=>new Response(JSON.stringify({error:{code,message:'PRIVATE secret stack trace'}}),{status,headers:{'Content-Type':'application/json; charset=utf-8'}});
 await assert.rejects(requestReportCsv('cash-flow',queries['cash-flow']),e=>e instanceof ApiError&&e.status===status&&!/PRIVATE|secret|stack/.test(e.message)&&e.code!=='PRIVATE_MONGO_ERROR');
});
test('Malformed JSON and network/body failures never expose internal text',async()=>{
 globalThis.fetch=async()=>new Response('PRIVATE',{status:503,headers:{'Content-Type':'application/json'}});
 await assert.rejects(requestReportCsv('cash-flow',queries['cash-flow']),e=>e.status===503&&!e.message.includes('PRIVATE'));
 globalThis.fetch=async()=>{throw Error('PRIVATE');};await assert.rejects(requestReportCsv('cash-flow',queries['cash-flow']),e=>e.code==='NETWORK_ERROR'&&!e.message.includes('PRIVATE'));
 globalThis.fetch=async()=>({ok:true,status:200,headers:new Headers({'Content-Type':'text/csv'}),blob:async()=>{throw Error('PRIVATE');}});await assert.rejects(requestReportCsv('cash-flow',queries['cash-flow']),e=>e.code==='NETWORK_ERROR');
});
test('Cancellation before fetch and during body read rejects without download',async()=>{
 const abort=new AbortController();abort.abort();globalThis.fetch=()=>assert.fail('must not fetch');await assert.rejects(requestReportCsv('cash-flow',queries['cash-flow'],{signal:abort.signal}),e=>e.name==='AbortError');
 const body=deferred(),second=new AbortController();globalThis.fetch=async()=>({ok:true,status:200,headers:new Headers({'Content-Type':'text/csv'}),blob:()=>body.promise});
 const pending=requestReportCsv('cash-flow',queries['cash-flow'],{signal:second.signal});await new Promise(setImmediate);second.abort();body.resolve(new Blob([bytes]));await assert.rejects(pending,e=>e.name==='AbortError');
});
test('Blob download appends/clicks/removes temporary link and revokes URL after click',async t=>{
 const events=[],blob=new Blob([bytes]),link={remove:()=>events.push('remove'),click:()=>events.push('click')};
 globalThis.document={createElement:tag=>{assert.equal(tag,'a');return link;},body:{append:value=>{assert.equal(value,link);events.push('append');}}};
 t.mock.method(URL,'createObjectURL',value=>{assert.equal(value,blob);events.push('create');return 'blob:fixture';});t.mock.method(URL,'revokeObjectURL',url=>{assert.equal(url,'blob:fixture');events.push('revoke');});
 const pending=saveReportCsv({blob,filename:'fixture.csv'});assert.deepEqual(events,['create','append','click']);assert.equal(link.href,'blob:fixture');assert.equal(link.download,'fixture.csv');assert.equal(link.hidden,true);
 await pending;assert.deepEqual(events,['create','append','click','remove','revoke']);
});
test('Download failure still removes link and revokes URL',async t=>{
 let removed=0,revoked=0;globalThis.document={createElement:()=>({click(){throw Error('blocked');},remove(){removed++;}}),body:{append(){}}};
 t.mock.method(URL,'createObjectURL',()=> 'blob:fixture');t.mock.method(URL,'revokeObjectURL',()=>revoked++);
 await assert.rejects(saveReportCsv({blob:new Blob([bytes]),filename:'fixture.csv'}));assert.equal(removed,1);assert.equal(revoked,1);
 await assert.rejects(saveReportCsv({blob:new Blob([bytes]),filename:'../unsafe.csv'}),ApiError);
});
function workspace({request,save,report='cash-flow',ready=true,role='ADMIN'}={}){
 const state=initialReportExportState(),auth={isAuthenticated:true,sessionEpoch:1,user:{id:'actor',role},invalidations:0,invalidateSession(){this.invalidations++;this.sessionEpoch++;this.isAuthenticated=false;}},navigation=[],saved=[];
 let filters={...queries[report]},available=ready;
 const controller=createReportExportWorkspace({auth,router:{replace:async to=>navigation.push(to)},state,report,filters:()=>filters,available:()=>available,request:request??(async()=>({blob:new Blob([bytes]),filename:'fixture.csv'})),save:save??(async file=>saved.push(file))});
 return{state,auth,navigation,saved,controller,setFilters:next=>filters=next,setAvailable:value=>available=value};
}
for(const role of ['ADMIN','FINANCE'])test(`${role} starts and completes an authorized export`,async()=>{const w=workspace({role});assert.equal(await w.controller.start(),true);assert.equal(w.saved.length,1);assert.equal(w.state.status,'complete');});
for(const role of ['VIEWER','UNKNOWN'])test(`${role} cannot start export`,async()=>{const w=workspace({role});assert.equal(await w.controller.start(),false);assert.equal(w.saved.length,0);});
test('Missing readiness never fetches or treats missing data as zero',async()=>{const w=workspace({ready:false,request:()=>assert.fail('must not request')});assert.equal(await w.controller.start(),false);assert.equal(w.state.status,'idle');});
test('Preparing state prevents duplicate requests and releases on completion',async()=>{
 const gate=deferred();let calls=0;const w=workspace({request:async()=>{calls++;return gate.promise;}});const pending=w.controller.start();assert.equal(w.state.status,'preparing');assert.equal(await w.controller.start(),false);assert.equal(calls,1);gate.resolve({blob:new Blob([bytes]),filename:'fixture.csv'});await pending;assert.equal(w.saved.length,1);assert.equal(w.state.status,'complete');
});
for(const change of ['month','epoch','account','role','logout','unavailable'])test(`Late successful response after ${change} is discarded even if fetch ignores abort`,async()=>{
 const gate=deferred(),w=workspace({request:()=>gate.promise});const pending=w.controller.start();
 if(change==='month')w.setFilters({month:'2026-12'});if(change==='epoch')w.auth.sessionEpoch++;if(change==='account')w.auth.user.id='another';if(change==='role')w.auth.user.role='FINANCE';if(change==='logout')w.auth.isAuthenticated=false;if(change==='unavailable')w.setAvailable(false);
 gate.resolve({blob:new Blob([bytes]),filename:'fixture.csv'});assert.equal(await pending,false);assert.equal(w.saved.length,0);assert.equal(w.state.status,'cancelled');
});
test('Cancellation/dispose abort signal and suppresses late callback; older run cannot reset newer busy state',async()=>{
 const gates=[deferred(),deferred()],signals=[];const w=workspace({request:(_r,_q,{signal})=>{signals.push(signal);return gates[signals.length-1].promise;}});
 const first=w.controller.start();w.controller.cancel();assert.equal(signals[0].aborted,true);const second=w.controller.start();gates[0].resolve({});await first;assert.equal(w.state.status,'preparing');assert.equal(w.saved.length,0);
 w.controller.dispose();assert.equal(signals[1].aborted,true);gates[1].resolve({});await second;assert.equal(w.saved.length,0);assert.equal(await w.controller.start(),false);
});
for(const report of Object.keys(queries))test(`${report} current 401 invalidates session and preserves login redirect`,async()=>{
 const w=workspace({report,request:async()=>{throw new ApiError(401,'UNAUTHORIZED','PRIVATE');}});await w.controller.start();assert.equal(w.auth.invalidations,1);assert.equal(w.saved.length,0);assert.equal(w.navigation[0].name,'login');assert.equal(w.navigation[0].query.redirect,report==='allocations'?'/reports/allocation-balances':'/reports/'+report);
});
test('Stale 401 cannot expire a replacement session',async()=>{
 const gate=deferred(),w=workspace({request:()=>gate.promise});const pending=w.controller.start();w.auth.sessionEpoch++;gate.reject(new ApiError(401,'UNAUTHORIZED','PRIVATE'));await pending;assert.equal(w.auth.invalidations,0);assert.equal(w.navigation.length,0);assert.equal(w.saved.length,0);
});
test('403 blocks repeated export until context is reset without clearing report data',async()=>{
 let count=0;const w=workspace({request:async()=>{count++;throw new ApiError(403,'FORBIDDEN','PRIVATE');}});await w.controller.start();assert.equal(w.state.forbidden,true);assert.doesNotMatch(w.state.error,/PRIVATE/);await w.controller.start();assert.equal(count,1);w.controller.cancel();await w.controller.start();assert.equal(count,2);
});
test('Capacity failures release busy state and never automatically retry',async()=>{
 let count=0;const w=workspace({request:async()=>{count++;throw new ApiError(503,'EXPORT_CAPACITY_BUSY','PRIVATE');}});await w.controller.start();assert.equal(count,1);assert.equal(w.state.status,'error');assert.match(w.state.error,/Kapasitas/);assert.equal(w.saved.length,0);await w.controller.start();assert.equal(count,2);
});
