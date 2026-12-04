import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import * as Icons from 'lucide-vue-next';
import * as Contracts from '@zhr-finance/contracts';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
import { ApiError } from '../src/services/api.js';
import { formatRupiah } from '../src/utils/money.js';
import * as History from '../src/utils/transaction-history.js';
const originalDocument = globalThis.Document, originalShadowRoot = globalThis.ShadowRoot;
globalThis.Document ??= class TestDocument {};
globalThis.ShadowRoot ??= class TestShadowRoot {};
after(() => {
 if (originalDocument === undefined) delete globalThis.Document; else globalThis.Document = originalDocument;
 if (originalShadowRoot === undefined) delete globalThis.ShadowRoot; else globalThis.ShadowRoot = originalShadowRoot;
});
const filename = new URL('../src/views/FinancialTransactionsView.vue', import.meta.url);
const {descriptor, errors} = parse(readFileSync(filename, 'utf8'));
assert.deepEqual(errors, []);
const script = compileScript(descriptor, {id:'history-view-test'});
const compiled = compileTemplate({source:descriptor.template.content,filename:filename.pathname,id:'history-view-test',compilerOptions:{mode:'function',bindingMetadata:script.bindings}});
assert.deepEqual(compiled.errors, []);
const code = script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>`const ${b} = imports[${JSON.stringify(s)}];`).replace('export default','return');
const instantiate = new Function('imports',code), render = new Function('Vue',compiled.code)(Vue);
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

const row = {id:'507f1f77bcf86cd799439011',transactionNo:'CI-'+'1234567890'.repeat(12),type:'CASH_IN',status:'POSTED',amount:100000,description:'Deskripsi transaksi',transactionAt:'2026-11-20T01:00:00.000Z',postedAt:'2026-11-20T02:00:00.000Z'};
async function view(read, run) {
 const calls=[],nav=[];const auth={invalidateSession(){calls.push('logout');}};
 const Select={props:['modelValue','label','disabled','options'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('button',{'data-select':p.label,disabled:p.disabled,onClick:()=>emit('update:modelValue',p.label==='Status'?'POSTED':'CASH_OUT')},p.modelValue)};
 const component=instantiate({vue:Vue,'lucide-vue-next':Icons,'@zhr-finance/contracts':Contracts,'../components/ui/AppSelect.vue':Select,'../components/ui/AppDatePicker.vue':{props:['modelValue','label','disabled','resetKey'],emits:['update:modelValue','validity-change'],setup:(p,{emit})=>()=>Vue.h('button',{'data-date':p.label,onClick:()=>emit('update:modelValue','2026-11-01')},p.modelValue)},'../stores/auth.js':{useAuthStore:()=>auth},'../services/api.js':{ApiError},'../services/financial-transactions.js':{TRANSACTION_PAGE_SIZE:20,listFinancialTransactions:async query=>{calls.push(query);return read?read(query):{items:[row],hasNext:true};}},'../utils/money.js':{formatRupiah},'../utils/transaction-history.js':History,'vue-router':{useRoute:()=>({fullPath:'/transactions'}),useRouter:()=>({replace:async target=>nav.push(target)}),RouterLink:{props:['to'],setup:(p,{slots})=>()=>Vue.h('a',{'data-target':p.to},slots.default?.())}}});
 component.render=render;
 const root=hostNode('root'),vnode=Vue.createVNode(component);renderer.render(vnode,root);await flush();
 const v={root,calls,nav,state:vnode.component.setupState,text:()=>content(root)};
 try{await run(v);}finally{renderer.render(null,root);}
}
test('History renders complete copyable identity, formatted amount and exact detail target',async()=>view(null,async v=>{
 const link=find(v.root,n=>n.type==='a');assert.equal(content(link).trim(),row.transactionNo);
 assert.deepEqual(link.props['data-target'],{name:'financial-transaction-detail',params:{id:row.id}});
 assert.ok(v.text().includes(formatRupiah(row.amount)));assert.ok(v.text().includes(History.formatWibDateTime(row.postedAt)));
 assert.equal(find(v.root,n=>n.props['aria-label']==='Tabel riwayat transaksi').props.tabindex,'0');
}));
test('History filters retain exact query and reset page',async()=>view(null,async v=>{
 v.state.nextPage();await flush();assert.equal(v.calls.at(-1).page,1);
 find(v.root,n=>n.props['data-select']==='Transaction Type').props.onClick();await flush();
 assert.equal(v.calls.at(-1).type,'CASH_OUT');assert.equal(v.calls.at(-1).page,0);
 assert.match(v.text(),/Filter aktif/);
}));
test('Draft dates do not query until Apply; WIB range is preserved and Reset clears it',async()=>view(null,async v=>{
 const count=v.calls.length;v.state.draftFromDate='2026-11-01';v.state.draftToDate='2026-11-02';await flush();assert.equal(v.calls.length,count);
 v.state.applyPeriod();await flush();const expected=History.postedDateRangeFromWib({fromDate:'2026-11-01',toDate:'2026-11-02'});
 assert.equal(v.calls.at(-1).postedFrom,expected.postedFrom);assert.equal(v.calls.at(-1).postedTo,expected.postedTo);
 v.state.resetFilters();await flush();assert.equal(v.calls.at(-1).postedFrom,undefined);assert.equal(v.state.typeFilter,'ALL');
}));
test('Invalid period retains error without dispatch',async()=>view(null,async v=>{
 const count=v.calls.length;v.state.draftFromDate='2026-12-02';v.state.draftToDate='2026-11-01';v.state.applyPeriod();await flush();
 assert.equal(v.calls.length,count);assert.match(v.text(),/Periode tidak valid/);
}));
test('Pagination honors boundaries and hasNext',async()=>view(()=>({items:[row],hasNext:false}),async v=>{
 const count=v.calls.length;v.state.previousPage();v.state.nextPage();await flush();assert.equal(v.calls.length,count);
}));
test('Loading and empty results stay truthful',async()=>{
 let resolve;await view(()=>new Promise(r=>resolve=r),async v=>{
 assert.match(v.text(),/Mengambil data transaksi/);assert.doesNotMatch(v.text(),/Belum ada transaksi|Rp0/);
 resolve({items:[],hasNext:false});await flush();assert.match(v.text(),/Belum ada transaksi/);
 });
});
test('Read error displays retry and retry uses same query',async()=>{
 let failed=true;await view(()=>{if(failed)throw Error('offline');return{items:[row],hasNext:false};},async v=>{
 assert.match(v.text(),/Gagal mengambil riwayat/);failed=false;v.state.reload();await flush();assert.equal(v.calls.length,2);assert.deepEqual(v.calls[0],v.calls[1]);assert.ok(v.text().includes(row.transactionNo));
 });
});
test('401 retains frontend session invalidation and login redirect contract',async()=>view(()=>{throw new ApiError(401,'UNAUTHORIZED','Expired');},async v=>{
 assert.ok(v.calls.includes('logout'));assert.deepEqual(v.nav,[{name:'login',query:{redirect:'/transactions'}}]);
}));
test('Scoped history styles compile with border-only controls',()=>{
 const style=descriptor.styles[0];assert.equal(style.scoped,true);
 assert.deepEqual(compileStyle({source:style.content,filename:filename.pathname,id:'data-v-history-test',scoped:true}).errors,[]);
 assert.match(style.content,/border: 2px solid var\(--color-primary\); outline: none; box-shadow: none/);
});


test('DatePicker draft selection waits for Apply with no duplicate request', async()=>view(null,async v=>{
 const count=v.calls.length;
 find(v.root,n=>n.props['data-date']==='Posting From (WIB)').props.onClick();await flush();
 assert.equal(v.state.draftFromDate,'2026-11-01');assert.equal(v.calls.length,count);
 v.state.applyPeriod();await flush();assert.equal(v.calls.length,count+1);
 assert.equal(v.calls.at(-1).postedFrom,'2026-10-31T17:00:00.000Z');
}));
test('Invalid typed DatePicker state disables Apply without changing applied query',async()=>view(null,async v=>{
 v.state.fromDateValid=false;await flush();
 const apply=find(v.root,n=>n.type==='button'&&content(n).includes('Apply'));
 assert.equal(apply.props.disabled,true);
}));


test('Both posting date controls receive dynamic WIB-today maximum',()=>{
 assert.equal((descriptor.template.content.match(/:max-date="wibToday\(\)"/g)??[]).length,2);
 assert.match(descriptor.scriptSetup.content,/timeZone: 'Asia\/Jakarta'/);
});

test('History shows read-only Cash In Reversal label and keeps POSTED separate from resolution',async()=>view(async()=>({items:[{...row,type:'CASH_IN_REVERSAL'},{...row,id:'507f1f77bcf86cd799439012',resolutionState:'CORRECTED'}],hasNext:false}),async v=>{
    assert.match(v.text(),/Cash In Reversal/);assert.match(v.text(),/CORRECTED/);assert.match(v.text(),/POSTED/);
    assert.doesNotMatch(v.text(),/Confirm Reversal|Confirm Correction/);
}));

test('History distinguishes a replacement credit from an ordinary Cash In without new requests',async()=>view(async()=>({items:[{...row,correctionTransactionId:'507f1f77bcf86cd799439014',resolutionState:'NONE'}],hasNext:false}),async v=>{
    assert.match(v.text(),/Replacement Cash In/);assert.equal(v.calls.length,1);assert.match(v.text(),/POSTED/);
}));
