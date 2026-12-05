import * as reportExport from '../src/services/report-export.js';
import test,{after} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {JSDOM} from 'jsdom';import {parse,compileScript,compileTemplate,compileStyle} from '@vue/compiler-sfc';
import * as report from '../src/services/account-movement-report.js';import {movementFixture,accountA,accountB,catalogAccount} from '../test-support/account-movement-fixture.js';import {formatRupiah} from '../src/utils/money.js';import {formatWibDateTime} from '../src/utils/transaction-history.js';
const dom=new JSDOM('<!doctype html><html><body></body></html>');for(const name of ['window','document','Document','ShadowRoot','HTMLElement','Element','SVGElement','Node','Event'])globalThis[name]=dom.window[name];after(()=>dom.window.close());
const Vue=await import('vue');const file=new URL('../src/views/AccountMovementReportView.vue',import.meta.url);const {descriptor,errors}=parse(readFileSync(file,'utf8'));assert.deepEqual(errors,[]);const script=compileScript(descriptor,{id:'report-view'});const code=script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>b.trim().startsWith('{')?`const ${b}=imports[${JSON.stringify(s)}];`:`const ${b}=imports[${JSON.stringify(s)}].default;`).replace('export default','return');const template=compileTemplate({source:descriptor.template.content,filename:file.pathname,id:'report-view',compilerOptions:{mode:'function',bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);
const flush=async()=>{await new Promise(resolve=>setImmediate(resolve));await Vue.nextTick();};
async function view(options,run){const calls=[],catalogCalls=[];const auth=Vue.reactive({isAuthenticated:true,sessionEpoch:1,user:{id:'fixture-user',role:options.role??'ADMIN'},invalidateSession(){this.isAuthenticated=false;}});const component=new Function('imports',code)({'../services/report-export.js':reportExport,'lucide-vue-next':{Download:{setup:()=>()=>Vue.h('svg',{'aria-hidden':'true'})}},vue:Vue,'vue-router':{useRouter:()=>({replace:async()=>{}}),RouterLink:{props:['to'],setup:(p,{slots})=>()=>Vue.h('a',{href:'/transactions/'+p.to.params.id},slots.default())}},'../stores/auth.js':{useAuthStore:()=>auth},'../components/ui/AppSelect.vue':{default:{props:['modelValue','label','options'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('select',{'aria-label':p.label,value:p.modelValue,onChange:e=>emit('update:modelValue',e.target.value)},p.options.map(o=>Vue.h('option',{value:o.value},o.label))) }},'../components/ui/AppMonthPicker.vue':{default:{props:['modelValue','label'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('button',{'data-month':true,onClick:()=>emit('update:modelValue','2026-12')},p.modelValue)}},'../services/dashboard.js':{currentWibMonth:()=> '2026-11'},'../services/account-movement-report.js':{...report,createAccountMovementWorkspace:args=>report.createAccountMovementWorkspace({...args,read:async query=>{calls.push({...query});if(options.read)return options.read(query);return movementFixture(query,query.cursor?2:1);}}),createMovementCatalog:args=>report.createMovementCatalog({...args,list:async q=>{catalogCalls.push({...q});return options.list?options.list(q):{items:[catalogAccount(),catalogAccount(accountB,'INACTIVE')],hasNext:false};}})},'../utils/money.js':{formatRupiah},'../utils/transaction-history.js':{formatWibDateTime}});component.render=new Function('Vue',template.code)(Vue);const root=document.createElement('div');document.body.append(root);const app=Vue.createApp(component);app.mount(root);await flush();try{await run({root,calls,catalogCalls,auth,flush});}finally{app.unmount();root.remove();}}
const click=async(v,label)=>{const b=[...v.root.querySelectorAll('button')].find(b=>b.textContent===label);assert.ok(b);b.click();await v.flush();};
const choose=async(v,id=accountA)=>{const s=v.root.querySelector('select');s.value=id;s.dispatchEvent(new Event('change',{bubbles:true}));await v.flush();};
for(const role of ['ADMIN','FINANCE'])test(`${role} selects ACTIVE/INACTIVE metadata and sees six authoritative KPIs`,()=>view({role},async v=>{assert.equal(v.calls.length,0);assert.match(v.root.textContent,/Pilih Physical Account/);const opts=[...v.root.querySelectorAll('option')];assert.ok(opts.some(o=>o.textContent.includes('INACTIVE')));await choose(v);assert.equal(v.calls.length,1);assert.equal(v.root.querySelectorAll('.report-kpis article').length,6);assert.deepEqual([...v.root.querySelectorAll('.report-kpis strong')].map(n=>n.textContent),['Rp4.800','Rp100','Rp4.700','Rp100','Rp100','Rp4.700']);assert.match(v.root.textContent,/Book Transfer internal/);assert.match(v.root.textContent,/bukan saldo terkini atau laba/);await choose(v,accountB);assert.match(v.root.querySelector('.report-account').textContent,/CASH-B.*INACTIVE/);}));
test('VIEWER has no catalog selector, report read or financial data',()=>view({role:'VIEWER',list:async()=>{throw Error('must not read');}},async v=>{assert.equal(v.calls.length,0);assert.equal(v.root.querySelector('select'),null);assert.equal(v.root.querySelector('table'),null);}));
test('Movement rows retain exact ordering, zero ledger balances and transaction navigation',()=>view({},async v=>{await choose(v);const rows=[...v.root.querySelectorAll('tbody tr')];assert.equal(rows.length,50);assert.match(rows[0].textContent,/SYNTHETIC-100.*Cash Out.*OUT.*Rp100.*Rp100.*Rp0/);assert.equal(rows[0].querySelector('a').getAttribute('href'),'/transactions/000000000000000000000064');assert.ok(rows[0].textContent.includes(formatWibDateTime('2026-10-31T17:00:00.000Z')));assert.match(v.root.textContent,/bukan saldo awal\/akhir bulan/);}));
test('Next/Previous preserve total metrics, Refresh/month/account reset pagination',()=>view({},async v=>{await choose(v);await click(v,'Next');assert.match(v.root.textContent,/Halaman 2/);assert.equal(v.root.querySelectorAll('tbody tr').length,1);assert.match(v.root.querySelector('.report-kpis').textContent,/Rp4.800/);await click(v,'Previous');assert.match(v.root.textContent,/Halaman 1/);await click(v,'Next');await click(v,'Refresh');assert.equal(v.calls.at(-1).cursor,undefined);v.root.querySelector('[data-month]').click();await v.flush();assert.equal(v.calls.at(-1).month,'2026-12');assert.equal(v.calls.at(-1).cursor,undefined);await choose(v,accountB);assert.equal(v.calls.at(-1).accountId,accountB);assert.doesNotMatch(v.root.textContent,/Halaman \d+ dari/);}));
test('Zero-activity period displays authoritative zeros and compact empty state',()=>view({read:async q=>movementFixture(q,1,true)},async v=>{await choose(v);assert.match(v.root.textContent,/Tidak ada pergerakan/);assert.equal(v.root.querySelector('table'),null);assert.equal(v.root.querySelectorAll('.report-kpis strong').length,6);assert.ok([...v.root.querySelectorAll('.report-kpis strong')].every(n=>n.textContent==='Rp0'));}));
test('Negative net values remain signed and distinguish external/internal activity',()=>view({read:async q=>{const r=movementFixture(q,1,true);r.totals.externalCashOut={amount:5000,count:1};r.totals.netExternalMovement=-5000;r.totals.netAccountMovement=-5000;r.totals.transactionCount=1;return r;}},async v=>{await choose(v);assert.match(v.root.querySelector('.report-kpis').textContent,/-Rp5.000/);}));
test('Loading and API failure never fabricate balances',async()=>{let reject;await view({read:()=>new Promise((_r,j)=>reject=j)},async v=>{await choose(v);assert.match(v.root.textContent,/Memuat laporan/);assert.equal(v.root.querySelector('.report-kpis'),null);reject(Error('PRIVATE'));await v.flush();assert.match(v.root.textContent,/gagal dimuat/);assert.doesNotMatch(v.root.textContent,/PRIVATE|Rp0/);});});
test('Empty catalog can be refreshed from main Refresh without a report request',()=>view({list:async()=>({items:[],hasNext:false})},async v=>{assert.match(v.root.textContent,/Belum ada Physical Account/);assert.equal(v.calls.length,0);assert.equal(v.catalogCalls.length,1);await click(v,'Refresh');assert.equal(v.catalogCalls.length,2);assert.equal(v.calls.length,0);}));
test('Catalog error is not confused with empty account list',()=>view({list:async()=>{throw Error('PRIVATE');}},async v=>{assert.match(v.root.textContent,/Daftar akun gagal dimuat/);assert.doesNotMatch(v.root.textContent,/Belum ada Physical Account|PRIVATE/);}));
test('Catalog later-page action exposes previously unavailable account',()=>view({list:async q=>({items:[catalogAccount(q.page===0?accountA:accountB,q.page===0?'ACTIVE':'INACTIVE')],hasNext:q.page===0})},async v=>{assert.ok([...v.root.querySelectorAll('button')].some(b=>b.textContent==='Muat akun berikutnya'));await click(v,'Muat akun berikutnya');assert.ok([...v.root.querySelectorAll('option')].some(n=>n.value===accountB));await choose(v,accountB);assert.equal(v.calls[0].accountId,accountB);const reads=v.calls.length,catalogReads=v.catalogCalls.length;await click(v,'Refresh');assert.equal(v.calls.length,reads+1);assert.equal(v.catalogCalls.length,catalogReads+1);assert.equal(v.catalogCalls.at(-1).page,0);assert.equal(v.root.querySelector('select').value,accountB);assert.ok([...v.root.querySelectorAll('option')].some(n=>n.value===accountB));}));
test('Session role change clears report and catalog immediately',()=>view({},async v=>{await choose(v);v.auth.user.role='VIEWER';await v.flush();assert.equal(v.root.querySelector('table'),null);assert.equal(v.root.querySelector('select'),null);assert.equal(v.calls.length,1);}));
test('Scoped styles compile and preserve enterprise dimensions',()=>{for(const style of descriptor.styles)assert.deepEqual(compileStyle({source:style.content,filename:file.pathname,id:'data-v-report-view',scoped:true}).errors,[]);assert.match(descriptor.styles[0].content,/max-width:1100px/);} );

test('Compact filter row anchors fixed-width period at right without permanent catalog reload/explanations',()=>view({},async v=>{
 const filters=v.root.querySelector('.report-filters');
 assert.equal(filters.querySelectorAll(':scope > .filter-account').length,1);
 assert.equal(filters.querySelectorAll(':scope > .filter-period').length,1);
 assert.equal(filters.querySelector('.filter-label').textContent,'Bulan laporan (WIB)');
 assert.equal(filters.querySelector('.catalog-feedback'),null);
 assert.doesNotMatch(filters.textContent,/Muat ulang daftar akun|Semua status|Masih ada akun/);
 assert.match(descriptor.styles[0].content,/grid-template-columns:minmax\(0,1fr\) 220px/);
 assert.match(descriptor.styles[0].content,/\.filter-period\{width:220px;max-width:100%;justify-self:end;/);
 assert.match(descriptor.styles[0].content,/align-items:start;padding:16px/);
 assert.match(descriptor.styles[0].content,/height:40px;border-radius:5px/);
}));
test('Contextual catalog Retry appears only on error and recovers without report requests',()=>{
 let fail=true;
 return view({list:async()=>{if(fail)throw Error('PRIVATE');return {items:[catalogAccount(accountB,'INACTIVE')],hasNext:false};}},async v=>{
  assert.ok([...v.root.querySelectorAll('button')].some(b=>b.textContent==='Coba lagi daftar akun'));
  fail=false;await click(v,'Coba lagi daftar akun');
  assert.equal(v.catalogCalls.length,2);assert.equal(v.calls.length,0);
  assert.equal(v.root.querySelector('[role="alert"]'),null);
  assert.ok([...v.root.querySelectorAll('option')].some(o=>o.value===accountB));
  assert.ok(![...v.root.querySelectorAll('button')].some(b=>b.textContent==='Coba lagi daftar akun'));
 });
});
test('Main Refresh issues one report read and one catalog read, retaining selected month/account',()=>view({},async v=>{
 await choose(v,accountB);v.root.querySelector('[data-month]').click();await v.flush();await click(v,'Next');
 const reports=v.calls.length,catalogs=v.catalogCalls.length;
 await click(v,'Refresh');
 assert.equal(v.calls.length,reports+1);assert.equal(v.catalogCalls.length,catalogs+1);
 assert.deepEqual(v.calls.at(-1),{accountId:accountB,month:'2026-12',limit:50});
 assert.equal(v.root.querySelector('select').value,accountB);assert.match(v.root.textContent,/Halaman 1/);
}));

test('Long transaction number is single-line and retains prefix/suffix plus accessible full identity',()=>{
 const full='BT-20261129-1234567890ABCDEF12345678DEADBEEF';
 return view({read:async q=>{const r=movementFixture(q);r.rows[0].transactionNo=full;return r;}},async v=>{
  await choose(v);const link=v.root.querySelector('tbody tr .transaction-number a');
  assert.equal(link.textContent,full.slice(0,18)+'…'+full.slice(-8));
  assert.equal(link.getAttribute('title'),full);assert.equal(link.getAttribute('aria-label'),full);
  assert.equal(link.getAttribute('href'),'/transactions/000000000000000000000064');
  assert.match(descriptor.styles[0].content,/white-space:nowrap;overflow:hidden;text-overflow:ellipsis/);
 });
});
test('Movement types use narrow friendly labels for all supported transaction types',()=>view({},async v=>{
 await choose(v);const types=[...v.root.querySelectorAll('tbody .movement-type')].map(n=>n.textContent);
 assert.deepEqual(types.slice(0,4),['Cash Out','Book Transfer','Book Transfer','Cash In']);
 assert.doesNotMatch(v.root.querySelector('tbody').textContent,/CASH_IN|CASH_OUT|BOOK_TRANSFER/);
}));
test('Unknown presentation type has a safe explicit fallback',()=>view({read:async q=>{const r=movementFixture(q);r.rows[0].type='UNSUPPORTED_PRIVATE_ENUM';return r;}},async v=>{
 await choose(v);assert.equal(v.root.querySelector('tbody .movement-type').textContent,'Unknown transaction type');
 assert.doesNotMatch(v.root.querySelector('tbody').textContent,/UNSUPPORTED_PRIVATE_ENUM/);
}));

test('CO-03 Cash Out reversal credit and replacement labels remain distinct from Cash In',()=>view({read:async query=>{
    const r=movementFixture(query);r.totals.netCashOut=-10;
    r.rows[0]={...r.rows[0],type:'CASH_OUT_REVERSAL',direction:'IN',amount:100,balanceBefore:0,balanceAfter:100};
    r.rows[1]={...r.rows[1],type:'CASH_OUT',correctionTransactionId:r.rows[0].transactionId};return r;
}},async v=>{await choose(v);assert.match(v.root.textContent,/Net Cash Out.*-Rp10/);assert.match(v.root.querySelectorAll('tbody tr')[0].textContent,/Cash Out Reversal.*IN/);assert.match(v.root.querySelectorAll('tbody tr')[1].textContent,/Replacement Cash Out/);}));
