import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { ApiError } from '../src/services/api.js';
import { currentWibMonth } from '../src/services/dashboard.js';
import { canReadDashboard, initialDashboardState, createDashboardWorkspace } from '../src/services/dashboard-workspace.js';
import { formatRupiah } from '../src/utils/money.js';
import { formatWibDateTime, transactionTypeLabel } from '../src/utils/transaction-history.js';
import { dashboard } from '../test-support/dashboard-fixture.js';
const filename=new URL('../src/views/OverviewView.vue',import.meta.url);
const {descriptor,errors}=parse(readFileSync(filename,'utf8'));assert.deepEqual(errors,[]);
const script=compileScript(descriptor,{id:'overview-test'}),template=compileTemplate({source:descriptor.template.content,filename:filename.pathname,id:'overview-test',compilerOptions:{mode:'function',bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);
const scriptCode=script.content.replace(/^import (.+) from ['"]([^'"]+)['"];?$/gm,(_match,bindings,source)=>`const ${bindings.replace(/\bas\b/g,':')} = imports[${JSON.stringify(source)}];`).replace('export default','return');
const instantiate=new Function('imports',scriptCode),renderTemplate=new Function('Vue',template.code)(Vue);
const originalDocument = globalThis.Document, originalShadowRoot = globalThis.ShadowRoot;
globalThis.Document ??= class TestDocument {};
globalThis.ShadowRoot ??= class TestShadowRoot {};
after(() => {
    if (originalDocument === undefined) delete globalThis.Document; else globalThis.Document = originalDocument;
    if (originalShadowRoot === undefined) delete globalThis.ShadowRoot; else globalThis.ShadowRoot = originalShadowRoot;
});

function hostNode(type, text = '') {
    return { type, tagName: type.toUpperCase(), text, children: [], parent: null, props: {}, listeners: {},
        getRootNode() { let root = this; while (root.parent) root = root.parent; return root; },
        addEventListener(name, callback) { this.listeners[name] = callback; },
        removeEventListener(name) { delete this.listeners[name]; } };
}
const renderer = Vue.createRenderer({
    createElement: type => hostNode(type), createText: text => hostNode('#text', text), createComment: text => hostNode('#comment', text),
    insert(node, parent, anchor = null) {
        if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
        const index = anchor ? parent.children.indexOf(anchor) : -1;
        parent.children.splice(index < 0 ? parent.children.length : index, 0, node); node.parent = parent;
    },
    remove(node) { if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1); node.parent = null; },
    setText(node, text) { node.text = text; }, setElementText(node, text) { node.text = text; node.children = []; },
    parentNode: node => node.parent, nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
    patchProp(node, key, _old, value) { node.props[key] = value; }
});
const content = node => node.type === '#comment' ? '' : node.text + node.children.map(content).join(' ');
function find(node, predicate) {
    if (predicate(node)) return node;
    for (const child of node.children) { const result = find(child, predicate); if (result) return result; }
    return null;
}
async function flush() { await Promise.resolve(); await Promise.resolve(); await Vue.nextTick(); }


async function harness(options={}) {
 const calls={full:[],recent:0,logout:0,nav:[]};
 const auth=Vue.reactive({isAuthenticated:true,sessionEpoch:1,user:{id:'user',role:options.role??'ADMIN'},invalidateSession(){calls.logout++;this.isAuthenticated=false;this.user=null;this.sessionEpoch++;}});
 const router={replace:async target=>{calls.nav.push(target);if(options.navFail)throw Error('nav');}};
 const imports={'../components/ui/AppMonthPicker.vue':{props:['modelValue','label'],emits:['update:modelValue'],setup:(props,{emit})=>()=>Vue.h('button',{'data-month-picker':true,onClick:()=>emit('update:modelValue','2026-12')},props.modelValue)},vue:Vue,'vue-router':{RouterLink:{props:['to'],setup:(_props,{slots})=>()=>Vue.h('a',{},slots.default?.())},useRouter:()=>router},'../stores/auth.js':{useAuthStore:()=>auth},'../services/dashboard.js':{currentWibMonth:()=> '2026-11'},'../services/dashboard-workspace.js':{canReadDashboard,initialDashboardState,createDashboardWorkspace:deps=>createDashboardWorkspace({...deps,readOverview:async month=>{calls.full.push(month);return options.full?options.full(month):dashboard(month);},readRecent:async()=>{calls.recent++;return{items:dashboard().recentTransactions};}})},'../utils/money.js':{formatRupiah},'../utils/transaction-history.js':{formatWibDateTime,transactionTypeLabel}};
 const component=instantiate(imports);component.render=renderTemplate;
 const root=hostNode('root'),vnode=Vue.createVNode(component);renderer.render(vnode,root);await flush();
 return{root,auth,calls,vm:vnode.component.setupState,text:()=>content(root),close:()=>renderer.render(null,root)};
}
async function view(options,run){const v=await harness(options);try{await run(v);}finally{v.close();}}
for(const role of ['ADMIN','FINANCE'])test(`Actual Overview ${role} renders current balances, activity and history navigation`,async()=>view({role},async v=>{
 assert.match(v.text(),/Total Physical Balance/);assert.match(v.text(),/Total Allocation Balance/);assert.match(v.text(),/INACTIVE/);assert.match(v.text(),/GROUP rollups/);assert.match(v.text(),/TX-99/);assert.match(v.text(),/bukan saldo historis/);assert.equal(v.calls.full.length,1);assert.equal(v.calls.recent,0);
}));
test('Actual VIEWER wiring requests only existing history and never renders restricted KPIs',async()=>view({role:'VIEWER'},async v=>{assert.equal(v.calls.full.length,0);assert.equal(v.calls.recent,1);assert.doesNotMatch(v.text(),/Total Physical Balance|GROUP rollups|Transaction Activity —/);assert.match(v.text(),/TX-99/);assert.equal(find(v.root,n=>n.type==='input'),null);}));
test('Initial loading has no fabricated zero or premature empty state',async()=>{let reject;await view({full:()=>new Promise((_resolve,fail)=>{reject=fail;})},async v=>{
 assert.match(v.text(),/Memuat Overview/);assert.doesNotMatch(v.text(),/Rp0|Belum ada/);reject(Error('offline'));await flush();assert.match(v.text(),/gagal dimuat/);assert.doesNotMatch(v.text(),/Rp0|Belum ada/);
});});
test('Empty successful snapshot displays truthful zero and empty sections',async()=>view({full:()=>{const d=dashboard();d.physicalAccounts=[];d.allocationLeaves=[];d.allocationGroups=[];d.physicalTotal=0;d.allocationTotal=0;d.recentTransactions=[];d.activity.forEach(r=>{r.count=0;r.amount=0;});d.netExternalMovement=0;return d;}},async v=>{assert.match(v.text(),/Rp0/);assert.match(v.text(),/Belum ada Physical Account/);assert.match(v.text(),/Belum ada Allocation LEAF/);assert.match(v.text(),/Belum ada transaksi POSTED/);}));
test('Month changes refresh, and failed refresh labels retained activity with its original month',async()=>{let fail=false;await view({full:month=>{if(fail)throw Error('offline');return dashboard(month);}},async v=>{
 fail=true;v.vm.month='2026-12';await flush();assert.equal(v.calls.full.at(-1),'2026-12');assert.match(v.text(),/Data lama/);assert.match(v.text(),/tetap bulan 2026-11/);assert.match(v.text(),/Transaction Activity — 2026-11/);
});});
test('Actual role transition clears full dashboard and requests VIEWER history',async()=>view({},async v=>{v.auth.user.role='VIEWER';await flush();assert.equal(v.calls.recent,1);assert.equal(v.vm.state.data,null);assert.doesNotMatch(v.text(),/Total Physical Balance/);}));
test('401 wiring clears summary and invalidates session even if login navigation fails',async()=>view({full:()=>{throw new ApiError(401,'UNAUTHORIZED','Expired');},navFail:true},async v=>{await flush();assert.equal(v.calls.logout,1);assert.equal(v.auth.isAuthenticated,false);assert.match(v.text(),/Sesi berakhir/);assert.doesNotMatch(v.text(),/Total Physical Balance/);}));

test('Overview preserves complete long names, hierarchy paths and transaction identity', async () => {
 const longName = 'Nama rekening dan allocation '.repeat(12);
 const transactionNo = 'BT-' + '1234567890'.repeat(12);
 await view({full: () => {
  const d = dashboard();
  d.physicalAccounts[0].name = longName;
  d.allocationLeaves[0].name = longName;
  d.allocationLeaves[0].path[0].name = 'Parent panjang ' + longName;
  d.recentTransactions[0].transactionNo = transactionNo;
  return d;
 }}, async v => {
  assert.ok(v.text().includes(longName));
  assert.ok(v.text().includes('Parent panjang ' + longName));
  const identity = find(v.root, n => n.type === 'a' && content(n) === transactionNo);
  assert.ok(identity, 'full identity remains the transaction detail link text');
  assert.ok(v.text().includes('bukan saldo tambahan'));
  assert.ok(v.text().includes('Eksternal'));
  assert.ok(v.text().includes('Internal'));
  const region = find(v.root, n => n.props['aria-label'] === 'Transaksi terbaru');
  assert.equal(region.props.tabindex, '0');
  assert.equal(v.calls.full.length, 1);
 });
});


test('MonthPicker selection flows through the existing month watcher exactly once', async () => view({}, async v => {
 const picker = find(v.root, n => n.props['data-month-picker']);
 assert.ok(picker);
 assert.equal(content(picker), '2026-11');
 picker.props.onClick();
 await flush();
 assert.deepEqual(v.calls.full, ['2026-11', '2026-12']);
 picker.props.onClick();
 await flush();
 assert.equal(v.calls.full.length, 2);
}));

test('primary receipt KPI uses negative Net Cash In rather than gross replacement credits',async()=>view({full:month=>{
    const report=dashboard(month);report.netCashIn=-10000000;report.netExternalMovement=-10000000;
    report.activity.push({type:'CASH_IN_REVERSAL',amount:100000000,count:1});return report;
}},async v=>{
    assert.match(v.text(),/Net Cash In/);assert.ok(v.text().includes(formatRupiah(-10000000)));
    assert.match(v.text(),/Penyesuaian Cash In/);assert.equal(v.calls.full.length,1);
}));
