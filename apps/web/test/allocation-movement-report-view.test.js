import * as reportExport from '../src/services/report-export.js';
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {parse,compileScript,compileTemplate,compileStyle} from '@vue/compiler-sfc';
import * as report from '../src/services/allocation-movement-report.js';
import {allocationMovementFixture,leafA,leafB,leafC,catalogFixture} from '../test-support/allocation-movement-fixture.js';
import {formatRupiah} from '../src/utils/money.js';
import {formatWibDateTime} from '../src/utils/transaction-history.js';
import {ApiError} from '../src/services/api.js';
const dom=new JSDOM('<!doctype html><html><body></body></html>');
for(const name of ['window','document','Document','ShadowRoot','HTMLElement','Element','SVGElement','Node','Event'])globalThis[name]=dom.window[name];
after(()=>dom.window.close());
const Vue=await import('vue');
const file=new URL('../src/views/AllocationMovementReportView.vue',import.meta.url);
const {descriptor,errors}=parse(readFileSync(file,'utf8'));assert.deepEqual(errors,[]);
const script=compileScript(descriptor,{id:'allocation-movement-view'});
const code=script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>b.trim().startsWith('{')?`const ${b}=imports[${JSON.stringify(s)}];`:`const ${b}=imports[${JSON.stringify(s)}].default;`).replace('export default','return');
const template=compileTemplate({source:descriptor.template.content,filename:file.pathname,id:'allocation-movement-view',compilerOptions:{mode:'function',bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);
const flush=async()=>{await new Promise(resolve=>setImmediate(resolve));await Vue.nextTick();};
// Mount the real view/controller. Shared controls have contract stubs; their Headless UI
// keyboard/popover behavior is covered by existing shared-component DOM regressions.
async function view(options,run){
 const calls=[],catalogCalls=[],navigation=[];
 const auth=Vue.reactive({isAuthenticated:true,sessionEpoch:1,user:{id:'fixture-user',role:options.role??'ADMIN'},invalidateSession(){this.isAuthenticated=false;}});
 const component=new Function('imports',code)({
  '../services/report-export.js':reportExport,'lucide-vue-next':{Download:{setup:()=>()=>Vue.h('svg',{'aria-hidden':'true'})}},vue:Vue,'vue-router':{useRouter:()=>({replace:async r=>navigation.push(r)}),RouterLink:{props:['to'],setup:(p,{slots})=>()=>Vue.h('a',{href:'/transactions/'+p.to.params.id},slots.default())}},
  '../stores/auth.js':{useAuthStore:()=>auth},
  '../components/ui/AppSelect.vue':{default:{props:['modelValue','label','options','placeholder','disabled'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('div',{},[Vue.h('label',p.label),Vue.h('select',{'aria-label':p.label,'data-placeholder':p.placeholder,disabled:p.disabled,value:p.modelValue,onChange:e=>emit('update:modelValue',e.target.value)},p.options.map(o=>Vue.h('option',{value:o.value},o.label)))])}},
  '../components/ui/AppMonthPicker.vue':{default:{props:['modelValue','label'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('button',{'data-month':true,'aria-label':p.label,onClick:()=>emit('update:modelValue','2026-12')},p.modelValue)}},
  '../services/dashboard.js':{currentWibMonth:()=> '2026-11'},
  '../services/allocation-movement-report.js':{...report,createAllocationMovementWorkspace:args=>report.createAllocationMovementWorkspace({...args,
   read:async query=>{calls.push({...query});return options.read?options.read(query):allocationMovementFixture(query,query.cursor?2:1);},
   catalogRead:async scope=>{catalogCalls.push(scope);return options.catalogRead?options.catalogRead(scope):catalogFixture();}
  })},'../utils/money.js':{formatRupiah},'../utils/transaction-history.js':{formatWibDateTime}
 });
 component.render=new Function('Vue',template.code)(Vue);
 const root=document.createElement('div');document.body.append(root);const app=Vue.createApp(component);app.mount(root);await flush();
 try{await run({root,calls,catalogCalls,auth,flush,navigation});}finally{app.unmount();root.remove();}
}
const click=async(v,label)=>{const b=[...v.root.querySelectorAll('button')].find(b=>b.textContent===label);assert.ok(b,label);b.click();await v.flush();};
const choose=async(v,id=leafA)=>{const s=v.root.querySelector('select');s.value=id;s.dispatchEvent(new Event('change',{bubbles:true}));await v.flush();};
for(const role of ['ADMIN','FINANCE'])test(`${role} sees all-status LEAF catalog, full paths and six authoritative KPIs`,()=>view({role},async v=>{
 assert.equal(v.calls.length,0);assert.deepEqual(v.catalogCalls,['']);assert.match(v.root.textContent,/Pilih Allocation LEAF/);
 const options=[...v.root.querySelectorAll('option')];assert.deepEqual(options.map(o=>o.value),[leafA,leafB,leafC]);assert.match(options[0].textContent,/Root \/ Nested \/ Material \(ACTIVE\)/);assert.match(options[1].textContent,/ARCHIVED/);assert.match(options[2].textContent,/INACTIVE/);
 assert.ok(!options.some(o=>o.value===''));assert.equal(v.root.querySelector('select').dataset.placeholder,'Pilih Allocation LEAF');
 await choose(v);assert.equal(v.calls.length,1);assert.deepEqual([...v.root.querySelectorAll('.report-kpis strong')].map(n=>n.textContent),['Rp4.800','Rp100','Rp4.700','Rp100','Rp100','Rp4.700']);assert.match(v.root.textContent,/Reallocation internal/);assert.match(v.root.textContent,/bukan saldo terkini atau laba/);
 await choose(v,leafB);assert.match(v.root.querySelector('.report-allocation').textContent,/Supplier.*ARCHIVED/);
}));
test('VIEWER has no catalog/report requests, selectors or financial data',()=>view({role:'VIEWER'},async v=>{assert.equal(v.calls.length,0);assert.equal(v.catalogCalls.length,0);assert.equal(v.root.querySelector('select'),null);assert.equal(v.root.querySelector('table'),null);assert.match(v.root.textContent,/ADMIN dan FINANCE/);}));
test('Compact current metadata retains catalog path, month, posting basis and WIB timestamps without raw IDs',()=>view({},async v=>{
 await choose(v);
 const identity=v.root.querySelector('.report-allocation'),metadata=identity.querySelector('.report-meta').textContent;
 assert.match(identity.textContent,/Material.*LEAF.*ACTIVE/);
 assert.match(metadata,/Root \/ Nested \/ Material · Metadata terkini/);
 assert.match(metadata,/Periode 2026-11.*POSTED.*postedAt \(WIB\)/);
 assert.ok(metadata.includes('Snapshot: '+formatWibDateTime('2026-11-29T00:00:00.000Z')));
 assert.ok(metadata.includes('Cutoff: '+formatWibDateTime('2030-01-01T00:00:00.000Z')));
 assert.equal(identity.querySelectorAll('br').length,2);
 assert.ok(!identity.textContent.includes(leafA));
 assert.doesNotMatch(identity.textContent,/[a-f0-9]{24}|Parent:|inklusif|eksklusif|WIB\s+WIB/);
 assert.doesNotMatch(v.root.textContent,/Setiap request memakai snapshot tersendiri|token lintas request|terlambat commit/);
 assert.match(v.root.textContent,/Balance Before\/After adalah konteks ledger transaksi, bukan saldo awal\/akhir bulan/);
 assert.match(v.root.textContent,/bukan saldo terkini atau laba/);
}));
test('History preserves server order, actual amounts, zero before/after and detail links',()=>view({},async v=>{await choose(v);const rows=[...v.root.querySelectorAll('tbody tr')];assert.equal(rows.length,50);assert.match(rows[0].textContent,/SYNTHETIC-100.*Cash Out.*OUT.*Rp100.*Rp100.*Rp0/);assert.equal(rows[0].querySelector('a').getAttribute('href'),'/transactions/000000000000000000000064');assert.deepEqual(rows.slice(0,4).map(row=>row.querySelector('.movement-type').textContent),['Cash Out','Reallocation','Reallocation','Cash In']);assert.doesNotMatch(v.root.querySelector('tbody').textContent,/CASH_IN|CASH_OUT|ALLOCATION_REALLOCATION/);assert.match(v.root.textContent,/bukan saldo awal\/akhir bulan/);}));
test('Long transaction number keeps prefix/suffix, full title/ARIA and navigation',()=>{
 const full='AR-20261129-1234567890ABCDEF12345678DEADBEEF';
 return view({read:async q=>{const r=allocationMovementFixture(q);r.rows[0].transactionNo=full;return r;}},async v=>{await choose(v);const link=v.root.querySelector('tbody .transaction-number a');assert.equal(link.textContent,full.slice(0,18)+'…'+full.slice(-8));assert.equal(link.title,full);assert.equal(link.getAttribute('aria-label'),full);assert.equal(link.getAttribute('href'),'/transactions/000000000000000000000064');});
});
test('Unknown presentation type has safe fallback without leaking enum text',()=>view({read:async q=>{const r=allocationMovementFixture(q);r.rows[0].type='PRIVATE_NEW_ENUM';return r;}},async v=>{await choose(v);assert.equal(v.root.querySelector('.movement-type').textContent,'Unknown transaction type');assert.doesNotMatch(v.root.querySelector('tbody').textContent,/PRIVATE_NEW_ENUM/);}));
test('Next/Previous and LEAF/month/Refresh reset cursor without total page inventions',()=>view({},async v=>{await choose(v);assert.equal([...v.root.querySelectorAll('button')].find(b=>b.textContent==='Previous').disabled,true);await click(v,'Next');assert.match(v.root.textContent,/Halaman 2/);assert.equal(v.root.querySelectorAll('tbody tr').length,1);assert.equal([...v.root.querySelectorAll('button')].find(b=>b.textContent==='Next').disabled,true);assert.match(v.root.querySelector('.report-kpis').textContent,/Rp4.800/);await click(v,'Previous');assert.match(v.root.textContent,/Halaman 1/);await click(v,'Next');await click(v,'Refresh');assert.equal(v.calls.at(-1).cursor,undefined);v.root.querySelector('[data-month]').click();await v.flush();assert.equal(v.calls.at(-1).month,'2026-12');assert.equal(v.calls.at(-1).cursor,undefined);await choose(v,leafB);assert.equal(v.calls.at(-1).allocationId,leafB);assert.doesNotMatch(v.root.textContent,/Halaman \d+ dari/);}));
test('Main Refresh issues one catalog/report read and retains valid selection',()=>view({},async v=>{await choose(v,leafB);await click(v,'Next');const reads=v.calls.length,catalogReads=v.catalogCalls.length;await click(v,'Refresh');assert.equal(v.calls.length,reads+1);assert.equal(v.catalogCalls.length,catalogReads+1);assert.deepEqual(v.calls.at(-1),{allocationId:leafB,month:'2026-11',limit:50});assert.equal(v.root.querySelector('select').value,leafB);}));
test('Refresh removes disappeared LEAF, clears old KPIs/table and requests no removed report',()=>{let removed=false;return view({catalogRead:async()=>{const r=catalogFixture();if(removed)r.nodes=r.nodes.filter(n=>n.allocationId!==leafA);return r;}},async v=>{await choose(v);const reads=v.calls.length;removed=true;await click(v,'Refresh');assert.equal(v.calls.length,reads);assert.match(v.root.textContent,/tidak lagi tersedia setelah Refresh/);assert.equal(v.root.querySelector('.report-kpis'),null);assert.equal(v.root.querySelector('table'),null);});});
test('Empty valid month has authoritative zero KPIs and compact empty history',()=>view({read:async q=>allocationMovementFixture(q,1,true)},async v=>{await choose(v);assert.match(v.root.textContent,/Tidak ada pergerakan/);assert.equal(v.root.querySelector('table'),null);assert.equal(v.root.querySelectorAll('.report-kpis strong').length,6);assert.ok([...v.root.querySelectorAll('.report-kpis strong')].every(n=>n.textContent==='Rp0'));}));
test('Negative net and maximum safe Rupiah values remain exact',()=>view({read:async q=>{const r=allocationMovementFixture(q,1,true);r.totals.cashOut={amount:Number.MAX_SAFE_INTEGER,count:1};r.totals.netExternalAllocation=r.totals.netAllocationMovement=-Number.MAX_SAFE_INTEGER;r.totals.transactionCount=r.totals.movementCount=1;return r;}},async v=>{await choose(v);assert.match(v.root.querySelector('.report-kpis').textContent,/-Rp9\.007\.199\.254\.740\.991/);}));
test('Catalog loading has explicit state, disabled selector and no movement request',async()=>{let resolve;await view({catalogRead:()=>new Promise(r=>resolve=r)},async v=>{assert.match(v.root.textContent,/Memuat daftar Allocation LEAF/);assert.equal(v.root.querySelector('select').disabled,true);assert.equal(v.calls.length,0);resolve(catalogFixture());await v.flush();assert.equal(v.root.querySelector('select').disabled,false);});});
test('Empty LEAF catalog permits Refresh but never requests movement data',()=>view({catalogRead:async()=>({nodes:[]})},async v=>{assert.match(v.root.textContent,/Belum ada Allocation LEAF/);assert.equal(v.calls.length,0);await click(v,'Refresh');assert.equal(v.catalogCalls.length,2);assert.equal(v.calls.length,0);}));
test('Catalog error has contextual Retry only and can recover',()=>{let fail=true;return view({catalogRead:async()=>{if(fail)throw Error('PRIVATE');return catalogFixture();}},async v=>{assert.match(v.root.textContent,/Daftar Allocation LEAF gagal dimuat/);assert.doesNotMatch(v.root.textContent,/Belum ada Allocation LEAF|PRIVATE/);assert.ok([...v.root.querySelectorAll('button')].some(b=>b.textContent==='Coba lagi daftar Allocation'));fail=false;await click(v,'Coba lagi daftar Allocation');assert.equal(v.catalogCalls.length,2);assert.equal(v.calls.length,0);assert.equal(v.root.querySelector('[role="alert"]'),null);assert.ok(![...v.root.querySelectorAll('button')].some(b=>b.textContent==='Coba lagi daftar Allocation'));});});
test('Loading and report error remove KPIs rather than fabricate zeros',async()=>{let reject;await view({read:()=>new Promise((_r,j)=>reject=j)},async v=>{await choose(v);assert.match(v.root.textContent,/Memuat laporan/);assert.equal(v.root.querySelector('.report-kpis'),null);reject(Error('PRIVATE'));await v.flush();assert.match(v.root.textContent,/Laporan gagal dimuat/);assert.doesNotMatch(v.root.textContent,/PRIVATE|Rp0/);});});
test('Rapid selector responses cannot restore old financial data',async()=>{const pending=[];await view({read:q=>new Promise(resolve=>pending.push({q,resolve}))},async v=>{await choose(v,leafA);await choose(v,leafB);pending[1].resolve(allocationMovementFixture(pending[1].q));await v.flush();pending[0].resolve(allocationMovementFixture(pending[0].q));await v.flush();assert.match(v.root.querySelector('.report-allocation').textContent,/Supplier.*ARCHIVED/);});});
test('Session role changes clear report/catalog and restricted view immediately',()=>view({},async v=>{await choose(v);v.auth.user.role='VIEWER';await v.flush();assert.equal(v.root.querySelector('table'),null);assert.equal(v.root.querySelector('select'),null);assert.equal(v.calls.length,1);}));
test('Stale session 401 does not invalidate replacement session or publish old report',async()=>{let reject;await view({read:()=>new Promise((_r,j)=>reject=j)},async v=>{await choose(v);v.auth.sessionEpoch++;v.auth.user.id='replacement';await v.flush();reject(new ApiError(401,'OLD','PRIVATE'));await v.flush();assert.equal(v.auth.isAuthenticated,true);assert.deepEqual(v.navigation,[]);assert.equal(v.root.querySelector('.report-kpis'),null);});});
test('Compact right-aligned filters and enterprise scoped styles compile',()=>view({},async v=>{const filters=v.root.querySelector('.report-filters');assert.equal(filters.querySelectorAll(':scope > .filter-allocation').length,1);assert.equal(filters.querySelectorAll(':scope > .filter-period').length,1);assert.equal(filters.querySelector('.catalog-feedback'),null);assert.doesNotMatch(filters.textContent,/Reload Allocation|Muat ulang/);const css=descriptor.styles[0].content;assert.match(css,/max-width:1100px/);assert.match(css,/grid-template-columns:minmax\(0,1fr\) 220px/);assert.match(css,/\.filter-period\{width:220px;max-width:100%;justify-self:end;/);assert.match(css,/grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);assert.match(css,/height:40px;border-radius:5px/);assert.match(css,/white-space:nowrap;overflow:hidden;text-overflow:ellipsis/);for(const style of descriptor.styles)assert.deepEqual(compileStyle({source:style.content,filename:file.pathname,id:'data-v-allocation-movement-view',scoped:true}).errors,[]);assert.doesNotMatch(v.root.textContent,/10\.000|materialization|full-history|index|produksi/);}));

test('CO-03 Allocation credit is Cash Out Reversal, not policy distribution or Cash In',()=>view({read:async query=>{
    const r=allocationMovementFixture(query);r.totals.netCashOut=-10;
    r.rows[0]={...r.rows[0],type:'CASH_OUT_REVERSAL',direction:'IN',amount:100,balanceBefore:0,balanceAfter:100};
    r.rows[1]={...r.rows[1],type:'CASH_OUT',correctionTransactionId:r.rows[0].transactionId};return r;
}},async v=>{await choose(v);assert.match(v.root.textContent,/Net Cash Out Allocation.*-Rp10/);assert.match(v.root.querySelectorAll('tbody tr')[0].textContent,/Cash Out Reversal.*IN/);assert.match(v.root.querySelectorAll('tbody tr')[1].textContent,/Replacement Cash Out/);}));
