import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
import * as Icons from 'lucide-vue-next';
import { USER_ROLE } from '@zhr-finance/contracts';
import { ApiError } from '../src/services/api.js';
import { CashInValidationError, normalizeCashInInput } from '../src/services/cash-in.js';
import { createCashInRecovery, toClientInput } from '../src/services/cash-in-recovery.js';
import * as Wib from '../src/utils/cash-in-wib.js';
import { formatRupiahInput } from '../src/utils/rupiah-input.js';
import { formatRupiah } from '../src/utils/money.js';
const filename=new URL('../src/views/CashInView.vue',import.meta.url);
const {descriptor,errors}=parse(readFileSync(filename,'utf8'));assert.deepEqual(errors,[]);
const script=compileScript(descriptor,{id:'cash-in-view-test'});
const template=compileTemplate({source:descriptor.template.content,filename:filename.pathname,id:'cash-in-view-test',compilerOptions:{mode:'function',bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);
const code=script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>`const ${b} = imports[${JSON.stringify(s)}];`).replace('export default','return');
// runtime-dom's text v-model checks these browser types even on a custom host.
const originalDocument = globalThis.Document, originalShadowRoot = globalThis.ShadowRoot;
globalThis.Document ??= class TestDocument {};
globalThis.ShadowRoot ??= class TestShadowRoot {};
after(() => {
    if (originalDocument === undefined) delete globalThis.Document; else globalThis.Document = originalDocument;
    if (originalShadowRoot === undefined) delete globalThis.ShadowRoot; else globalThis.ShadowRoot = originalShadowRoot;
});

function hostNode(type, text = '') {
    return { scrollCalls: [], focusCalls: [], scrollIntoView(options) { this.scrollCalls.push(options); }, focus(options) { this.focusCalls.push(options); }, type, tagName: type.toUpperCase(), text, children: [], parent: null, props: {}, listeners: {},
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


const ACCOUNT='507f1f77bcf86cd799439011',USER='507f1f77bcf86cd799439020',UUID='123e4567-e89b-42d3-a456-426614174000';
async function view(options,run){
 const calls={posts:[],uuid:0,accounts:0,nav:[]},data=new Map();
 if(options.pending)data.set(`zhr-finance:pending-cash-in:v1:${USER}`,JSON.stringify({userId:USER,payload:options.pending}));
 const auth=Vue.reactive({isAuthenticated:true,user:{id:USER,role:options.role??'ADMIN'},invalidateSession(){this.isAuthenticated=false;this.user=null;}});
 const storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};
 const component=new Function('imports','window','globalThis',code)({vue:Vue,'lucide-vue-next':Icons,'@zhr-finance/contracts':{USER_ROLE},'../services/cash-in-recovery.js':{createCashInRecovery,toClientInput},'../components/ui/AppRupiahInput.vue':{props:['modelValue','disabled'],setup:p=>()=>Vue.h('input',{id:'cash-in-amount',value:formatRupiahInput(p.modelValue),disabled:p.disabled})},'../components/ui/AppDateTimePicker.vue':{props:['modelValue','label','disabled','invalid'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('button',{'data-datetime':true,disabled:p.disabled,'aria-invalid':p.invalid,onClick:()=>emit('update:modelValue','2026-11-25T11:00')},p.modelValue)},'../components/ui/AppSelect.vue':{props:['modelValue','label','disabled','options'],setup:p=>()=>Vue.h('button',{'data-selector':true,disabled:p.disabled},p.label)},'../stores/auth.js':{useAuthStore:()=>auth},'../services/api.js':{ApiError},'../services/cash-in.js':{CashInValidationError,normalizeCashInInput,postCashIn:async payload=>{calls.posts.push(structuredClone(payload));return options.post?options.post(payload):{id:'posted'};}},'../services/cash-in-accounts.js':{listActiveCashInAccounts:async()=>{calls.accounts++;if(options.accountError)throw Error('offline');return[{id:ACCOUNT,code:'BANK-123',name:'Nama rekening',type:'BANK',status:'ACTIVE'}];}},'../utils/cash-in-wib.js':Wib,'../utils/money.js':{formatRupiah},'vue-router':{RouterLink:{props:['to'],setup:(_p,{slots})=>()=>Vue.h('a',{},slots.default?.())},useRoute:()=>({fullPath:'/cash-in'}),useRouter:()=>({replace:async target=>{calls.nav.push(target);if(options.navFail)throw Error('navigation');}})}},{sessionStorage:storage},{crypto:{randomUUID:()=>{calls.uuid++;return UUID;}}});
 component.render=new Function('Vue',template.code)(Vue);
 const root=hostNode('root'),vnode=Vue.createVNode(component);renderer.render(vnode,root);await flush();
 const state=vnode.component.setupState;
 const fill=()=>Object.assign(state.form,{accountId:ACCOUNT,amount:'100000',transactionLocal:'2026-11-20T10:30',description:'Intent asli'});
 try{await run({root,state,fill,calls,auth,text:()=>content(root)});}finally{renderer.render(null,root);}
}
for(const role of ['ADMIN','FINANCE'])test(`${role} review uses real validation, shows account identity and does not post`,async()=>view({role},async v=>{
 v.fill();v.state.reviewPosting();await flush();assert.match(v.text(),/Confirm Cash In/);assert.match(v.text(),/BANK-123 — Nama rekening/);assert.ok(v.text().includes(formatRupiah(100000)));assert.equal(v.calls.posts.length,0);assert.equal(v.calls.uuid,0);assert.equal(find(v.root,n=>n.props['data-selector']).props.disabled,true);
 const snapshot={...v.state.form};v.state.preview=null;await flush();assert.deepEqual({...v.state.form},snapshot);assert.equal(find(v.root,n=>n.props.id==='cash-in-amount').props.value,'100.000');
}));
test('VIEWER cannot render or submit posting form',async()=>view({role:'VIEWER'},async v=>{assert.match(v.text(),/tidak memiliki izin/);v.fill();v.state.reviewPosting();await v.state.confirmPosting();assert.equal(v.calls.posts.length,0);assert.equal(v.calls.accounts,0);assert.equal(find(v.root,n=>n.type==='form'),null);}));
test('Invalid amount renders field error without posting',async()=>view({},async v=>{v.fill();v.state.form.amount='0';v.state.reviewPosting();await flush();assert.ok(v.state.fieldErrors.amount);assert.ok(find(v.root,n=>n.props['aria-invalid']===true));assert.equal(v.calls.posts.length,0);}));
test('Account loading error prevents review and retains visible error',async()=>view({accountError:true},async v=>{v.fill();v.state.reviewPosting();assert.equal(v.state.preview,null);assert.match(v.text(),/Gagal memuat rekening/);assert.equal(v.calls.posts.length,0);}));
test('Explicit confirmation preserves exact posting intent and prevents double dispatch',async()=>{
 let finish;await view({post:()=>new Promise(resolve=>finish=resolve)},async v=>{
 v.fill();v.state.reviewPosting();const expected={...v.state.preview,idempotencyKey:UUID};const posting=v.state.confirmPosting();await flush();await v.state.confirmPosting();
 assert.equal(v.calls.posts.length,1);assert.deepEqual(v.calls.posts[0],expected);assert.equal(v.calls.uuid,1);assert.match(v.text(),/Memproses Cash In/);assert.equal(find(v.root,n=>n.props['data-selector']).props.disabled,true);
 finish({id:'posted'});await posting;assert.deepEqual(v.calls.nav,[{name:'financial-transaction-detail',params:{id:'posted'}}]);
 });
});
test('Ambiguous outcome retains explicit same-intent recovery',async()=>view({post:async()=>{throw Error('network');}},async v=>{
 v.fill();v.state.reviewPosting();await v.state.confirmPosting();await flush();assert.match(v.text(),/Status posting belum dapat dipastikan/);assert.match(v.text(),/Retry Same Attempt/);const original=v.calls.posts[0];await v.state.retryPending();assert.deepEqual(v.calls.posts[1],original);assert.equal(v.calls.uuid,1);
}));
test('Confirmed navigation failure stays blocked and does not become ambiguous',async()=>view({navFail:true},async v=>{
 v.fill();v.state.reviewPosting();await v.state.confirmPosting();await flush();assert.match(v.text(),/berhasil diposting/);assert.doesNotMatch(v.text(),/Status posting belum dapat dipastikan/);await v.state.confirmPosting();assert.equal(v.calls.posts.length,1);
}));
test('Desktop-only scoped enterprise presentation compiles',()=>{
 const style=descriptor.styles[0];assert.equal(style.scoped,true);assert.deepEqual(compileStyle({source:style.content,filename:filename.pathname,id:'data-v-cash-in-test',scoped:true}).errors,[]);assert.match(style.content,/@media \(min-width: 768px\)/);assert.match(style.content,/border: 2px solid var\(--color-primary\); outline: none; box-shadow: none/);
});


test('Cash In options contain real accounts only; required validation rejects empty selection',async()=>view({},async v=>{
 assert.deepEqual(v.state.accountOptions.map(option=>option.value),[ACCOUNT]);
 assert.ok(v.state.accountOptions.every(option=>option.value!==''));
 v.fill();v.state.form.accountId='';v.state.reviewPosting();await flush();
 assert.match(v.state.fieldErrors.accountId,/Pilih Physical Account ACTIVE/);assert.equal(v.state.preview,null);assert.equal(v.calls.posts.length,0);
}));
test('Cash In selector receives explicit loading/empty placeholder separately from options',()=>{
 assert.match(descriptor.template.content,/:placeholder="loadingAccounts \? 'Loading accounts\.\.\.' : 'Select Physical Account'"/);
 assert.match(descriptor.template.content,/:options="accountOptions"/);
});


test('Confirmation hides empty optional description while retaining form and posting intent',async()=>view({},async v=>{
 v.fill();v.state.form.description='';v.state.reviewPosting();await flush();
 const review=find(v.root,n=>typeof n.props.class==='string'&&n.props.class.split(' ').includes('cash-in-review'));
 assert.ok(review);assert.doesNotMatch(content(review),/Description/);
 assert.ok(content(review).includes(formatRupiah(100000)));
 assert.equal(v.state.form.description,'');assert.equal(v.calls.posts.length,0);
 v.state.preview=null;await flush();assert.equal(v.state.form.amount,'100000');
}));
test('Nonempty confirmation description remains complete',async()=>view({},async v=>{
 v.fill();v.state.form.description='Catatan lengkap yang harus dipertahankan';v.state.reviewPosting();await flush();
 const review=find(v.root,n=>typeof n.props.class==='string'&&n.props.class.split(' ').includes('cash-in-review'));
 assert.ok(content(review).includes(v.state.form.description));assert.match(content(review),/Description/);
}));


test('Description is an optional single-line text input with original 500-character limit',async()=>view({},async v=>{
 const input=find(v.root,n=>n.props.id==='cash-in-description');
 assert.equal(input.type,'input');assert.equal(input.props.type,'text');assert.equal(input.props.maxlength,'500');assert.equal(input.props.required,undefined);
 assert.equal(find(v.root,n=>n.type==='textarea'),null);
 v.fill();v.state.form.description='Catatan penerimaan';v.state.reviewPosting();await flush();
 assert.equal(v.state.preview.description,'Catatan penerimaan');v.state.preview=null;await flush();assert.equal(v.state.form.description,'Catatan penerimaan');
}));
test('Description boundary validation remains 500 characters with no truncation',async()=>view({},async v=>{
 v.fill();v.state.form.description='a'.repeat(500);v.state.reviewPosting();assert.equal(v.state.preview.description.length,500);
 v.state.preview=null;v.state.form.description='a'.repeat(501);v.state.reviewPosting();await flush();assert.equal(v.state.preview,null);assert.ok(v.state.fieldErrors.description);assert.equal(v.state.form.description.length,501);assert.equal(v.calls.posts.length,0);
}));


test('Unified DateTimePicker applies one local value and review preserves exact WIB intent',async()=>view({},async v=>{
 v.fill();find(v.root,n=>n.props['data-datetime']).props.onClick();await flush();
 assert.equal(v.state.form.transactionLocal,'2026-11-25T11:00');assert.equal(v.calls.posts.length,0);
 v.state.reviewPosting();assert.equal(v.state.preview.transactionAt,'2026-11-25T04:00:00.000Z');
 v.state.preview=null;await flush();assert.equal(v.state.form.transactionLocal,'2026-11-25T11:00');
}));


test('Successful Review scrolls exactly once after render and focuses heading without extra scroll',async()=>view({},async v=>{
 assert.equal(v.state.confirmationPanel,null);v.fill();v.state.reviewPosting();assert.equal(v.state.confirmationPanel,null);
 await flush();const panel=v.state.confirmationPanel;assert.deepEqual(panel.scrollCalls,[{behavior:'smooth',block:'start'}]);
 assert.deepEqual(v.state.confirmationHeading.focusCalls,[{preventScroll:true}]);
 v.state.reviewPosting();await flush();assert.equal(panel.scrollCalls.length,1);
 const saved={...v.state.form};v.state.preview=null;await flush();assert.deepEqual({...v.state.form},saved);assert.equal(panel.scrollCalls.length,1);
}));
test('Invalid Review, field edits, initial load and account refresh do not scroll',async()=>view({},async v=>{
 v.fill();v.state.form.amount='0';v.state.reviewPosting();await flush();assert.equal(v.state.confirmationPanel,null);
 v.state.form.amount='1000';await flush();await v.state.loadAccounts();await flush();assert.equal(v.state.confirmationPanel,null);assert.equal(v.state.preview,null);
}));
test('Reduced motion uses immediate scroll, and cancelled review does not scroll',async()=>view({},async v=>{
 v.fill();v.state.reviewPosting();
 await Vue.nextTick();
 // Test the same review helper after providing the host's browser motion preference.
 const panel=v.state.confirmationPanel;panel.scrollCalls=[];
 panel.ownerDocument={defaultView:{matchMedia:()=>({matches:true})}};
 await v.state.scrollToConfirmation(v.state.preview);assert.deepEqual(panel.scrollCalls,[{behavior:'auto',block:'start'}]);
 panel.scrollCalls=[];const old=v.state.preview;v.state.preview=null;await v.state.scrollToConfirmation(old);assert.deepEqual(panel.scrollCalls,[]);
}));
test('Confirmation scroll margin accounts for sticky topbar plus breathing room',()=>{
 assert.match(descriptor.styles[0].content,/scroll-margin-top: calc\(var\(--navbar-height\) \+ var\(--space-4\)\)/);
});
