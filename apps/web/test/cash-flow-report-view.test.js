import * as reportExport from '../src/services/report-export.js';
import test,{after} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {JSDOM} from 'jsdom';import {parse,compileScript,compileTemplate,compileStyle} from '@vue/compiler-sfc';
import * as report from '../src/services/cash-flow-report.js';import {cashFlowFixture} from '../test-support/cash-flow-fixture.js';import {formatRupiah} from '../src/utils/money.js';import {formatWibDateTime} from '../src/utils/transaction-history.js';
const dom=new JSDOM('<!doctype html><html><body></body></html>');for(const name of ['window','document','Document','ShadowRoot','HTMLElement','Element','SVGElement','Node','Event'])globalThis[name]=dom.window[name];after(()=>dom.window.close());
const Vue=await import('vue');const file=new URL('../src/views/CashFlowReportView.vue',import.meta.url);const {descriptor,errors}=parse(readFileSync(file,'utf8'));assert.deepEqual(errors,[]);const script=compileScript(descriptor,{id:'report-view'});const code=script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>b.trim().startsWith('{')?`const ${b}=imports[${JSON.stringify(s)}];`:`const ${b}=imports[${JSON.stringify(s)}].default;`).replace('export default','return');const template=compileTemplate({source:descriptor.template.content,filename:file.pathname,id:'report-view',compilerOptions:{mode:'function',bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);
const flush=async()=>{await new Promise(resolve=>setImmediate(resolve));await Vue.nextTick();};
async function view(options,run){const calls=[];const auth=Vue.reactive({isAuthenticated:true,sessionEpoch:1,user:{id:'fixture-user',role:options.role??'ADMIN'},invalidateSession(){this.isAuthenticated=false;}});const component=new Function('imports',code)({'../services/report-export.js':reportExport,'lucide-vue-next':{Download:{setup:()=>()=>Vue.h('svg',{'aria-hidden':'true'})}},vue:Vue,'vue-router':{useRouter:()=>({replace:async()=>{}})},'../stores/auth.js':{useAuthStore:()=>auth},'../components/ui/AppMonthPicker.vue':{default:{props:['modelValue','label'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('button',{'data-month':true,onClick:()=>emit('update:modelValue','2026-12')},p.modelValue)}},'../services/dashboard.js':{currentWibMonth:()=> '2026-11'},'../services/cash-flow-report.js':{...report,createCashFlowWorkspace:args=>report.createCashFlowWorkspace({...args,read:async month=>{calls.push(month);if(options.read)return options.read(month);return cashFlowFixture(month,options.empty);}})},'../utils/money.js':{formatRupiah},'../utils/transaction-history.js':{formatWibDateTime}});component.render=new Function('Vue',template.code)(Vue);const root=document.createElement('div');document.body.append(root);const app=Vue.createApp(component);app.mount(root);await flush();try{await run({root,calls,auth,flush});}finally{app.unmount();root.remove();}}
for(const role of ['ADMIN','FINANCE'])test(`${role} sees backend KPI totals, internal separation and all daily values`,()=>view({role},async v=>{assert.deepEqual(v.calls,['2026-11']);assert.match(v.root.textContent,/Arus kas berdasarkan tanggal posting/);const cards=[...v.root.querySelectorAll('.report-kpis article')];assert.equal(cards.length,4);for(const [i,value]of [100000,30000,70000,5000].entries())assert.ok(cards[i].textContent.includes(formatRupiah(value)));assert.match(cards[3].textContent,/Pergerakan internal/);assert.match(v.root.textContent,/Rp2.000/);assert.equal(v.root.querySelectorAll('tbody tr').length,30);assert.match(v.root.querySelector('tbody tr').textContent,/01\/11\/2026/);assert.match(v.root.textContent,/bukan laba akuntansi/);assert.match(v.root.textContent,/Cutoff eksklusif/);}));
test('VIEWER receives no reporting read or financial values',()=>view({role:'VIEWER'},async v=>{assert.deepEqual(v.calls,[]);assert.match(v.root.textContent,/ADMIN dan FINANCE/);assert.equal(v.root.querySelector('table'),null);}));
test('Daily SVG uses complete ordered data with exact-value titles and text table alternative',()=>view({},async v=>{const svg=v.root.querySelector('svg[role="img"]');assert.equal(svg.getAttribute('role'),'img');assert.equal(svg.querySelectorAll('g:not(.chart-y-axis):not(.chart-y-tick)').length,30);assert.equal(svg.querySelectorAll('rect').length,60);assert.match(svg.querySelector('rect title').textContent,/2026-11-01 Cash In Rp100.000/);assert.ok(v.root.querySelector('table caption'));assert.match(v.root.textContent,/Skala visual/);}));
test('Month picker fetches exactly once, updates period and all returned days',()=>view({},async v=>{v.root.querySelector('[data-month]').click();await v.flush();assert.deepEqual(v.calls,['2026-11','2026-12']);assert.equal(v.root.querySelectorAll('tbody tr').length,31);assert.match(v.root.textContent,/01\/12\/2026/);}));
test('Valid zero period shows zero KPIs and an explicit empty external chart',()=>view({empty:true},async v=>{assert.match(v.root.textContent,/Tidak ada Cash In, reversal, atau Cash Out/);assert.equal(v.root.querySelector('svg[role="img"]'),null);assert.equal(v.root.querySelectorAll('tbody tr').length,30);assert.ok(v.root.querySelector('.report-kpis').textContent.includes('Rp0'));}));
test('Network error never creates zero financial values or a fabricated chart',()=>view({read:async()=>{throw Error('PRIVATE');}},async v=>{assert.match(v.root.querySelector('[role="alert"]').textContent,/gagal dimuat/);assert.equal(v.root.querySelector('table'),null);assert.doesNotMatch(v.root.textContent,/PRIVATE|Rp0/);}));
test('Initial loading displays status without financial placeholders',async()=>{let resolve;await view({read:()=>new Promise(done=>resolve=done)},async v=>{assert.match(v.root.querySelector('[role="status"]').textContent,/Memuat laporan/);assert.equal(v.root.querySelector('table'),null);resolve(cashFlowFixture());await v.flush();assert.equal(v.root.querySelectorAll('tbody tr').length,30);});});
test('Role/session change immediately clears loaded financial data',()=>view({},async v=>{v.auth.user.role='VIEWER';await v.flush();assert.equal(v.root.querySelector('table'),null);assert.equal(v.calls.length,1);}));
test('Report scoped styles compile without new UI dependencies',()=>{for(const style of descriptor.styles)assert.deepEqual(compileStyle({source:style.content,filename:file.pathname,id:'data-v-report-view',scoped:true}).errors,[]);});


test('Monetary Y-axis starts at zero, reaches a readable upper bound and aligns all gridlines',()=>view({},async v=>{
 const ticks=[...v.root.querySelectorAll('.chart-y-tick')];assert.equal(ticks.length,5);
 assert.equal(ticks[0].querySelector('text').childNodes[0].textContent,'Rp0');
 assert.equal(ticks.at(-1).querySelector('text title').textContent,'Rp100.000');
 for(const tick of ticks){const line=tick.querySelector('line'),label=tick.querySelector('text');assert.equal(line.getAttribute('y1'),label.getAttribute('y'));assert.equal(line.getAttribute('y2'),label.getAttribute('y'));}
 const svg=v.root.querySelector('svg[role="img"]');assert.equal(svg.querySelector('rect').getAttribute('height'),'90');
 assert.match(svg.querySelector('rect title').textContent,/Rp100.000/);
}));
test('Negative daily net retains positive inflow/outflow axis and exact negative table values',()=>view({read:async month=>{const r=cashFlowFixture(month);r.totals.cashOut.amount=200000;r.totals.netExternalMovement=-100000;r.daily[0].cashOut.amount=200000;r.daily[0].netExternalMovement=-100000;return r;}},async v=>{
 assert.match(v.root.querySelector('tbody tr').textContent,/-Rp100.000/);
 const ticks=[...v.root.querySelectorAll('.chart-y-tick')];assert.equal(ticks[0].querySelector('text title').textContent,'Rp0');assert.equal(ticks.at(-1).querySelector('text title').textContent,'Rp200.000');
}));

test('negative period Net Cash In and separate reversal remain readable in chart and daily table',async()=>{
    const {cashInReporting}=await import('@zhr-finance/contracts');
    const data=cashFlowFixture('2026-11',true),zero={amount:0,count:0};
    for(const row of data.daily)Object.assign(row,cashInReporting({ordinaryCashIn:zero}));
    const metrics=cashInReporting({ordinaryCashIn:zero,replacementCredits:{amount:90000000,count:1},reversalDebits:{amount:100000000,count:1}});
    Object.assign(data.totals,metrics,{cashIn:metrics.grossCashIn,netExternalMovement:-10000000,transactionCount:2});
    Object.assign(data.daily[0],metrics,{cashIn:metrics.grossCashIn,netExternalMovement:-10000000});
    await view({read:async()=>data},async v=>{
        assert.ok(v.root.textContent.includes(formatRupiah(-10000000)));assert.match(v.root.textContent,/Ordinary Cash In/);
        const reversal=v.root.querySelector('rect[fill="#b45309"] title');assert.ok(reversal);assert.match(reversal.textContent,/Cash In Reversal Rp100.000.000/);
        assert.ok(v.root.querySelector('tbody tr').textContent.includes(formatRupiah(-10000000)));
    });
});

test('CO-03 negative net Cash Out renders a distinct credit bar, exact titles, daily values and text alternative',async()=>{
    const {cashOutReporting}=await import('@zhr-finance/contracts'),data=cashFlowFixture('2026-11',true);
    const co=cashOutReporting({ordinaryCashOut:{amount:0,count:0},replacementDebits:{amount:90,count:1},reversalCredits:{amount:100,count:1}});
    Object.assign(data.totals,co,{cashOut:co.grossCashOut,netExternalMovement:10,transactionCount:2});
    for(const row of data.daily)Object.assign(row,cashOutReporting({ordinaryCashOut:{amount:0,count:0}}));
    Object.assign(data.daily[0],co,{cashOut:co.grossCashOut,netExternalMovement:10});
    await view({read:async()=>data},async v=>{
        assert.match(v.root.querySelector('.report-kpis').textContent,/Net Cash Out.*-Rp10/);
        assert.match(v.root.querySelector('rect[fill="#0f766e"] title').textContent,/Cash Out Reversal Rp100/);
        assert.match(v.root.querySelector('tbody tr').textContent,/Rp90.*Rp100.*-Rp10.*Rp10/);assert.ok(v.root.querySelector('table caption'));
    });
});
