import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {parse,compileScript,compileTemplate,compileStyle} from '@vue/compiler-sfc';
import * as exports from '../src/services/report-export.js';
import * as cashFlow from '../src/services/cash-flow-report.js';
import * as balances from '../src/services/account-balance-report.js';
import * as movements from '../src/services/account-movement-report.js';
import * as allocations from '../src/services/allocation-balance-report.js';
import * as allocationMovements from '../src/services/allocation-movement-report.js';
import {cashFlowFixture} from '../test-support/cash-flow-fixture.js';
import {accountBalanceFixture} from '../test-support/account-balance-fixture.js';
import {movementFixture,accountA,accountB,catalogAccount} from '../test-support/account-movement-fixture.js';
import {allocationReportFixture,allocationId} from '../test-support/allocation-report-fixture.js';
import {allocationMovementFixture,leafA,leafB,catalogFixture} from '../test-support/allocation-movement-fixture.js';
import {formatRupiah} from '../src/utils/money.js';
import {formatWibDateTime} from '../src/utils/transaction-history.js';

const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://127.0.0.1/'});
for(const name of ['window','document','Document','ShadowRoot','HTMLElement','HTMLAnchorElement','Element','SVGElement','Node','Event','MouseEvent'])globalThis[name]=dom.window[name];
after(()=>dom.window.close());
const Vue=await import('vue'),Icons=await import('lucide-vue-next');
const deferred=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return{promise,resolve,reject};};
const cases={
 'cash-flow':{view:'CashFlowReportView',filters:{month:'2026-11'}},
 'account-balances':{view:'AccountBalanceReportView',filters:{}},
 'account-movements':{view:'AccountMovementReportView',filters:{accountId:accountA,month:'2026-11'},label:'Physical Account',selected:accountA},
 allocations:{view:'AllocationBalanceReportView',filters:{}},
 'allocation-movements':{view:'AllocationMovementReportView',filters:{allocationId:leafA,month:'2026-11'},label:'Allocation LEAF',selected:leafA}
};
const sources=new Map();
for(const {view} of Object.values(cases)){
 const file=new URL('../src/views/'+view+'.vue',import.meta.url),{descriptor,errors}=parse(readFileSync(file,'utf8'));assert.deepEqual(errors,[]);
 const script=compileScript(descriptor,{id:view});
 const code=script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>b.trim().startsWith('{')?`const ${b}=imports[${JSON.stringify(s)}];`:`const ${b}=imports[${JSON.stringify(s)}].default;`).replace('export default','return');
 const template=compileTemplate({source:descriptor.template.content,filename:file.pathname,id:view,compilerOptions:{mode:'function',bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);
 sources.set(view,{code,template,descriptor,file});
}
// These are opaque backend response bytes; the UI must preserve them, never rebuild them from its 50 visible rows.
const backendCsv=Buffer.from('\uFEFF"record_type","key","value"\r\n"METADATA","schemaVersion","1"\r\n"SUMMARY","net","-9007199254740991"\r\n'+Array.from({length:200},(_,i)=>`"DETAIL","","backend-${i}"\r\n`).join(''));
const success=()=>new Response(backendCsv,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="zhr-finance-backend-complete.csv"'}});
const flush=async()=>{await Vue.nextTick();await new Promise(resolve=>setTimeout(resolve,10));await Vue.nextTick();};
async function view(report,options,run){
 const config=cases[report],source=sources.get(config.view),reads=[],catalogReads=[],requests=[],downloads=[],revoked=[],navigation=[],blobs=new Map();
 const auth=Vue.reactive({isAuthenticated:true,sessionEpoch:1,user:{id:'fixture-user',role:options.role??'ADMIN'},invalidateSession(){this.sessionEpoch++;this.isAuthenticated=false;this.user=null;}});
 const read=(kind,q,normal)=>{reads.push({kind,q});return options.read?options.read(kind,q,normal):normal();};
 const catalog=(kind,q,normal)=>{catalogReads.push({kind,q});return options.catalog?options.catalog(kind,q,normal):normal();};
 const component=new Function('imports',source.code)({
  vue:Vue,'lucide-vue-next':Icons,'vue-router':{useRouter:()=>({replace:async to=>navigation.push(to)}),RouterLink:{props:['to'],setup:(p,{slots})=>()=>Vue.h('a',{href:'/transactions/'+p.to.params.id},slots.default())}},
  '../stores/auth.js':{useAuthStore:()=>auth},'../services/report-export.js':exports,
  '../components/ui/AppSelect.vue':{default:{props:['modelValue','label','options','disabled'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('select',{'aria-label':p.label,value:p.modelValue,disabled:p.disabled,onChange:e=>emit('update:modelValue',e.target.value)},p.options.map(o=>Vue.h('option',{value:o.value},o.label))) }},
  '../components/ui/AppMonthPicker.vue':{default:{props:['modelValue','label'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('button',{'data-month':true,onClick:()=>emit('update:modelValue',options.nextMonth??'2026-12')},p.modelValue)}},
  '../services/dashboard.js':{currentWibMonth:()=> '2026-11'},
  '../services/cash-flow-report.js':{...cashFlow,createCashFlowWorkspace:args=>cashFlow.createCashFlowWorkspace({...args,read:async q=>read('cash-flow',q,()=>cashFlowFixture(q,options.empty))})},
  '../services/account-balance-report.js':{...balances,createAccountBalanceWorkspace:args=>balances.createAccountBalanceWorkspace({...args,read:async q=>read('account-balances',q,()=>{
   const data=accountBalanceFixture(q,q.cursor?2:1);if(options.empty)Object.assign(data,{rows:[],totalBalance:0,accountCount:0,activeAccountCount:0,inactiveAccountCount:0,pagination:{limit:50,hasMore:false,nextCursor:null}});return data;
  })})},
  '../services/account-movement-report.js':{...movements,createAccountMovementWorkspace:args=>movements.createAccountMovementWorkspace({...args,read:async q=>read('account-movements',q,()=>movementFixture(q,q.cursor?2:1,options.empty))}),createMovementCatalog:args=>movements.createMovementCatalog({...args,list:async q=>catalog('accounts',q,()=>({items:[catalogAccount(),catalogAccount(accountB,'INACTIVE')],hasNext:false}))})},
  '../services/allocation-balance-report.js':{...allocations,createAllocationReportWorkspace:args=>allocations.createAllocationReportWorkspace({...args,read:async q=>read('allocations',q,()=>{
   const data=allocationReportFixture(q);if(options.empty)Object.assign(data,{nodes:[],totalLeafBalance:0,groupCount:0,leafCount:0});return data;
  })})},
  '../services/allocation-movement-report.js':{...allocationMovements,createAllocationMovementWorkspace:args=>allocationMovements.createAllocationMovementWorkspace({...args,read:async q=>read('allocation-movements',q,()=>allocationMovementFixture(q,q.cursor?2:1,options.empty)),catalogRead:async q=>catalog('allocations',q,()=>catalogFixture())})},
  '../utils/money.js':{formatRupiah},'../utils/transaction-history.js':{formatWibDateTime}
 });
 component.render=new Function('Vue',source.template.code)(Vue);
 const oldFetch=globalThis.fetch,oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL,oldClick=HTMLAnchorElement.prototype.click;
 globalThis.fetch=async(url,init)=>{requests.push({url,init});return options.fetch?options.fetch(url,init):success();};
 URL.createObjectURL=blob=>{const url='blob:export-'+blobs.size;blobs.set(url,blob);return url;};
 URL.revokeObjectURL=url=>revoked.push(url);
 HTMLAnchorElement.prototype.click=function(){downloads.push({filename:this.download,href:this.href,hidden:this.hidden});};
 const root=document.createElement('div');document.body.append(root);const app=Vue.createApp(component);let mounted=true;
 const unmount=()=>{if(mounted){app.unmount();mounted=false;root.remove();}};
 try{
  app.mount(root);await flush();
  const button=()=>root.querySelector('.report-export-button');
  const click=async label=>{const button=[...root.querySelectorAll('button')].find(b=>b.textContent.trim()===label);assert.ok(button,label);button.click();await flush();};
  const choose=async(label,value)=>{const select=root.querySelector(`select[aria-label="${label}"]`);assert.ok(select);select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));await flush();};
  const selectRequired=async()=>{if(config.label)await choose(config.label,config.selected);};
  await run({root,reads,catalogReads,requests,downloads,revoked,blobs,auth,navigation,button,click,choose,selectRequired,flush,unmount});
 }finally{unmount();await flush();globalThis.fetch=oldFetch;URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;HTMLAnchorElement.prototype.click=oldClick;}
}
for(const report of Object.keys(cases))for(const role of ['ADMIN','FINANCE'])test(`${report}: ${role} header export downloads complete backend bytes without extra report reads`,()=>view(report,{role},async v=>{
 assert.ok(v.button());assert.ok(v.button().querySelector('svg'));assert.ok(v.button().title.includes('saat diekspor'));
 if(cases[report].label)assert.equal(v.button().disabled,true);
 await v.selectRequired();assert.equal(v.button().disabled,false);
 const reads=v.reads.length,kpis=v.root.querySelector('.report-kpis').textContent;
 assert.equal(v.button().previousElementSibling.textContent,'Refresh');
 await v.click('Export CSV');assert.equal(v.requests.length,1);
 const expected='/api/v1/reports/'+report+'/export.csv',params=new URLSearchParams(cases[report].filters);
 assert.equal(v.requests[0].url,expected+(params.size?'?'+params:''));assert.equal(v.requests[0].init.credentials,'same-origin');
 assert.equal(v.downloads.length,1);assert.equal(v.downloads[0].filename,'zhr-finance-backend-complete.csv');
 assert.deepEqual(Buffer.from(await v.blobs.get(v.downloads[0].href).arrayBuffer()),backendCsv);
 assert.deepEqual(v.revoked,[v.downloads[0].href]);assert.equal(document.querySelector('a[download]'),null);
 assert.equal(v.reads.length,reads);assert.equal(v.root.querySelector('.report-kpis').textContent,kpis);assert.equal(v.button().disabled,false);
 assert.match(v.root.textContent,/Unduhan CSV dimulai/);
}));
for(const report of Object.keys(cases))test(`${report}: VIEWER has no export control or request`,()=>view(report,{role:'VIEWER'},async v=>{assert.equal(v.button(),null);assert.equal(v.requests.length,0);assert.equal(v.reads.length,0);}));
for(const report of Object.keys(cases))test(`${report}: valid empty/zero reports remain exportable`,()=>view(report,{empty:true},async v=>{
 await v.selectRequired();assert.equal(v.button().disabled,false);assert.ok(v.root.querySelector('.report-kpis').textContent.includes('Rp0'));
 await v.click('Export CSV');assert.equal(v.downloads.length,1);
}));
for(const report of ['account-balances','account-movements','allocation-movements'])test(`${report}: cursor page is excluded from export and pagination is preserved`,()=>view(report,{},async v=>{
 await v.selectRequired();await v.click('Next');assert.match(v.root.textContent,/Halaman 2/);const reads=v.reads.length;
 await v.click('Export CSV');const url=new URL(v.requests[0].url,'http://127.0.0.1');assert.equal(url.searchParams.has('limit'),false);assert.equal(url.searchParams.has('cursor'),false);assert.equal(url.searchParams.has('page'),false);
 assert.match(v.root.textContent,/Halaman 2/);assert.equal(v.reads.length,reads);
}));
test('Account Balance exports current Type/Status filters only',()=>view('account-balances',{},async v=>{
 await v.choose('Account Type','CASH');await v.choose('Account Status','INACTIVE');await v.click('Export CSV');assert.equal(v.requests[0].url,'/api/v1/reports/account-balances/export.csv?type=CASH&status=INACTIVE');
}));
test('Allocation scope ignores collapse state and exports complete chosen subtree',()=>view('allocations',{},async v=>{
 await v.choose('Allocation Scope',allocationId(2));const toggle=v.root.querySelector('[aria-expanded]');assert.ok(toggle);toggle.click();await v.flush();
 await v.click('Export CSV');assert.equal(v.requests[0].url,'/api/v1/reports/allocations/export.csv?rootAllocationId='+allocationId(2));assert.deepEqual(Buffer.from(await v.blobs.values().next().value.arrayBuffer()),backendCsv);
}));
for(const report of Object.keys(cases))test(`${report}: export failure keeps existing data/filters and Refresh works normally`,()=>view(report,{fetch:async()=>{throw Error('PRIVATE');}},async v=>{
 await v.selectRequired();const before=v.root.querySelector('.report-kpis').textContent;
 await v.click('Export CSV');assert.equal(v.downloads.length,0);assert.equal(v.root.querySelector('.report-kpis').textContent,before);assert.match(v.root.querySelector('.report-export-feedback').textContent,/koneksi/);assert.doesNotMatch(v.root.textContent,/PRIVATE/);assert.equal(v.button().disabled,false);
 const reads=v.reads.length;await v.click('Refresh');assert.ok(v.reads.length>reads);assert.equal(v.root.querySelector('.report-export-feedback'),null);
}));
for(const report of Object.keys(cases))test(`${report}: busy duplicate prevention and Refresh cancels old-filter download`,async()=>{
 const gate=deferred();await view(report,{fetch:()=>gate.promise},async v=>{
  await v.selectRequired();v.button().click();await v.flush();assert.equal(v.button().textContent.trim(),'Preparing CSV...');assert.equal(v.button().getAttribute('aria-busy'),'true');assert.equal(v.button().disabled,true);v.button().click();assert.equal(v.requests.length,1);
  await v.click('Refresh');assert.equal(v.requests[0].init.signal.aborted,true);gate.resolve(success());await v.flush();assert.equal(v.downloads.length,0);assert.equal(v.button().disabled,false);
 });
});
for(const [report,label,selection] of [['cash-flow',null,null],['account-balances','Account Type','BANK'],['account-movements','Physical Account',accountB],['allocations','Allocation Scope',allocationId(4)],['allocation-movements','Allocation LEAF',leafB]])test(`${report}: relevant filter change aborts and discards pending bytes`,async()=>{
 const gate=deferred();await view(report,{fetch:()=>gate.promise},async v=>{
  await v.selectRequired();v.button().click();await v.flush();
  if(label)await v.choose(label,selection);else{v.root.querySelector('[data-month]').click();await v.flush();}
  assert.equal(v.requests[0].init.signal.aborted,true);gate.resolve(success());await v.flush();assert.equal(v.downloads.length,0);assert.equal(v.revoked.length,0);
 });
});
for(const report of ['account-movements','allocation-movements'])test(`${report}: month change independently cancels export`,async()=>{
 const gate=deferred();await view(report,{fetch:()=>gate.promise},async v=>{await v.selectRequired();v.button().click();await v.flush();v.root.querySelector('[data-month]').click();await v.flush();assert.equal(v.requests[0].init.signal.aborted,true);gate.resolve(success());await v.flush();assert.equal(v.downloads.length,0);});
});
for(const report of Object.keys(cases))test(`${report}: unmount aborts and cannot download late result`,async()=>{
 const gate=deferred();await view(report,{fetch:()=>gate.promise},async v=>{await v.selectRequired();v.button().click();await v.flush();v.unmount();assert.equal(v.requests[0].init.signal.aborted,true);gate.resolve(success());await v.flush();assert.equal(v.downloads.length,0);});
});
for(const change of ['logout','epoch','user','role'])test(`Session ${change} suppresses pending export`,async()=>{
 const gate=deferred();await view('cash-flow',{fetch:()=>gate.promise},async v=>{v.button().click();await v.flush();if(change==='logout')v.auth.invalidateSession();if(change==='epoch')v.auth.sessionEpoch++;if(change==='user')v.auth.user.id='replacement';if(change==='role')v.auth.user.role='VIEWER';assert.equal(v.requests[0].init.signal.aborted,true);gate.resolve(success());await v.flush();assert.equal(v.downloads.length,0);});
});
for(const [status,code] of [[401,'UNAUTHORIZED'],[403,'FORBIDDEN'],[429,'EXPORT_USER_BUSY'],[503,'EXPORT_TOO_LARGE'],[503,'EXPORT_TIMEOUT'],[500,'EXPORT_DATA_INVALID']])test(`Mounted error ${status}/${code} is contextual and never downloads`,()=>view('cash-flow',{fetch:async()=>new Response(JSON.stringify({error:{code,message:'PRIVATE'}}),{status,headers:{'Content-Type':'application/json'}})},async v=>{
 v.button().click();await v.flush();assert.equal(v.downloads.length,0);assert.equal(v.blobs.size,0);assert.doesNotMatch(v.root.textContent,/PRIVATE/);
 if(status===401){assert.equal(v.navigation[0].name,'login');assert.equal(v.navigation[0].query.redirect,'/reports/cash-flow');}
 else{assert.ok(v.root.querySelector('.report-export-feedback'));assert.equal(v.button().disabled,status===403);}
}));
test('Catalog loading/error blocks export even when prior report data exists',async()=>{
 const gate=deferred();let calls=0;
 await view('account-movements',{catalog:(_kind,_q,normal)=>++calls===1?normal():gate.promise},async v=>{await v.selectRequired();await v.click('Refresh');assert.equal(v.button().disabled,true);gate.reject(Error('PRIVATE'));await v.flush();assert.equal(v.button().disabled,true);assert.equal(v.requests.length,0);});
});
test('Initial loading and unresolved report errors disable export',async()=>{
 const gate=deferred();await view('cash-flow',{read:()=>gate.promise},async v=>{assert.equal(v.button().disabled,true);gate.reject(Error('PRIVATE'));await v.flush();assert.equal(v.button().disabled,true);assert.equal(v.requests.length,0);});
});
test('Stale displayed Cash Flow data cannot be exported after refresh failure',async()=>{
 let calls=0;await view('cash-flow',{read:(_kind,q,normal)=>++calls===1?normal():Promise.reject(Error('PRIVATE'))},async v=>{assert.equal(v.button().disabled,false);await v.click('Refresh');assert.ok(v.root.querySelector('.report-kpis'));assert.match(v.root.textContent,/Data lama/);assert.equal(v.button().disabled,true);});
});
test('Toolbar styling keeps compact enterprise controls and explicit icon dimensions',()=>{
 for(const {descriptor,file} of sources.values()){
  for(const block of descriptor.styles)assert.deepEqual(compileStyle({source:block.content,filename:file.pathname,id:'export-view',scoped:true}).errors,[]);
  const css=descriptor.styles.map(s=>s.content).join('');assert.match(css,/height:\s*40px/);assert.match(css,/border-radius:\s*5px/);assert.match(css,/\.report-export-button[^}]*white-space:nowrap/);assert.match(css,/\.report-export-button :deep\(svg\)[^}]*width:16px;height:16px/);assert.match(css,/max-width:\s*1100px/);
 }
});
