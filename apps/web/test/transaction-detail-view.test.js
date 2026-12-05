import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import * as Icons from 'lucide-vue-next';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
import { ApiError } from '../src/services/api.js';
import { formatRupiah } from '../src/utils/money.js';
import * as History from '../src/utils/transaction-history.js';
import { transactionReferenceFields } from '../src/utils/transaction-detail.js';
const filename=new URL('../src/views/FinancialTransactionDetailView.vue',import.meta.url);
const {descriptor,errors}=parse(readFileSync(filename,'utf8'));assert.deepEqual(errors,[]);
const script=compileScript(descriptor,{id:'detail-view-test'});
const template=compileTemplate({source:descriptor.template.content,filename:filename.pathname,id:'detail-view-test',compilerOptions:{mode:'function',bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);
const code=script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>`const ${b} = imports[${JSON.stringify(s)}]${b.trim().startsWith('{') ? '' : '.default'};`).replace('export default','return');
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
async function flush() { for (let index=0; index<8; index++) { await Promise.resolve(); await Vue.nextTick(); } }


const ID='507f1f77bcf86cd799439011';
const base={id:ID,transactionNo:'TX-'+ '1234567890'.repeat(10),status:'POSTED',amount:5000,transactionAt:'2026-11-20T01:00:00.000Z',postedAt:'2026-11-20T02:00:00.000Z',description:'Deskripsi panjang transaksi',accountId:'account',sourceAccountId:'source',destinationAccountId:'destination',allocationId:'leaf',sourceAllocationId:'source-leaf',destinationAllocationId:'destination-leaf',policyId:'policy',policyVersion:2,origin:'MANUAL'};
const entry={id:'entry',entryNo:1,direction:'OUT',amount:5000,balanceBefore:10000,balanceAfter:5000,sequence:2,createdAt:base.postedAt,accountId:'account',allocationId:'leaf'};
async function view(options,run){
 const calls=[],nav=[],metadataCalls=[];const auth=Vue.reactive({isAuthenticated:true,sessionEpoch:1,user:{id:'user',role:options.role??'ADMIN'},invalidateSession(){calls.push('logout');this.isAuthenticated=false;}});const detail={...base,type:options.type??'CASH_IN'};
 const ledgers=options.ledger??{physicalLedger:[entry],allocationLedger:[{...entry,id:'allocation-entry',direction:'IN'}]};
 const component=new Function('imports',code)({vue:Vue,'lucide-vue-next':Icons,'../stores/auth.js':{useAuthStore:()=>auth},'../services/api.js':{ApiError,apiRequest:async path=>{metadataCalls.push(path);return options.metadata?options.metadata(path):{};}},'../services/financial-transactions.js':{getFinancialTransaction:async id=>{calls.push(['detail',id]);return options.read?options.read():detail;},getFinancialTransactionLedger:async id=>{calls.push(['ledger',id]);return ledgers;}},'../utils/money.js':{formatRupiah},'../utils/transaction-history.js':History,'../utils/transaction-detail.js':{transactionReferenceFields},'../components/transactions/CashInRevisionActions.vue':{default:{setup:()=>()=>null}},'../components/transactions/CashOutRevisionActions.vue':{default:{setup:()=>()=>null}},'vue-router':{useRoute:()=>({params:{id:ID},fullPath:`/transactions/${ID}`}),useRouter:()=>({replace:async target=>nav.push(target)})}});
 component.render=new Function('Vue',template.code)(Vue);
 component.components={RouterLink:{props:['to'],setup:(p,{slots})=>()=>Vue.h('a',{'data-target':p.to},slots.default?.())}};
 const root=hostNode('root'),vnode=Vue.createVNode(component);renderer.render(vnode,root);await flush();
 try{await run({root,text:()=>content(root),state:vnode.component.setupState,calls,nav,detail,metadataCalls,auth});}finally{renderer.render(null,root);}
}
for(const type of ['CASH_IN','CASH_OUT','BOOK_TRANSFER','ALLOCATION_REALLOCATION'])test(`${type} preserves complete summary, type-specific references and ledger values`,async()=>view({type},async v=>{
 assert.ok(v.text().includes(base.transactionNo));assert.ok(v.text().includes(formatRupiah(base.amount)));assert.ok(v.text().includes(History.transactionTypeLabel(type)));assert.ok(v.text().includes(base.description));
 for(const field of transactionReferenceFields(v.detail)){assert.ok(v.text().includes(field.label));assert.ok(v.text().includes(String(field.value)));}
 assert.ok(v.text().includes('OUT'));assert.ok(v.text().includes('IN'));assert.ok(v.text().includes(formatRupiah(entry.balanceBefore)));assert.ok(v.text().includes(formatRupiah(entry.balanceAfter)));
 assert.deepEqual(v.calls,[['detail',ID],['ledger',ID]]);
 assert.deepEqual(find(v.root,n=>n.type==='a').props['data-target'],{name:'financial-transactions'});
 assert.equal(find(v.root,n=>n.props['aria-label']==='Physical Ledger').props.tabindex,'0');
}));
test('Reallocation preserves truthful empty physical ledger and hides empty optional description',async()=>view({type:'ALLOCATION_REALLOCATION',read:()=>({...base,type:'ALLOCATION_REALLOCATION',description:''}),ledger:{physicalLedger:[],allocationLedger:[entry]}},async v=>{assert.match(v.text(),/Tidak ada pergerakan Physical Ledger/);assert.doesNotMatch(v.text(),/Description/);}));
test('No allocation movement renders empty state without invented entries',async()=>view({type:'BOOK_TRANSFER',ledger:{physicalLedger:[entry],allocationLedger:[]}},async v=>{assert.match(v.text(),/Book Transfer tidak memengaruhi Allocation Ledger/);assert.equal(find(v.root,n=>n.props['aria-label']==='Allocation Ledger'),null);}));
test('Loading does not render financial values before response',async()=>{let finish;await view({read:()=>new Promise(resolve=>finish=resolve)},async v=>{assert.match(v.text(),/Mengambil detail/);assert.doesNotMatch(v.text(),/Rp0|Balance Before/);finish({...base,type:'CASH_IN'});await flush();assert.match(v.text(),/Transaction Information/);});});
test('Error and explicit refresh keep request identities',async()=>{let fail=true;await view({read:()=>{if(fail)throw Error('offline');return{...base,type:'CASH_IN'};}},async v=>{assert.match(v.text(),/Gagal mengambil detail/);fail=false;v.state.refresh();await flush();assert.ok(v.text().includes(base.transactionNo));assert.equal(v.calls.length,4);assert.ok(v.calls.every(c=>c[1]===ID));});});
test('401 invalidates session and preserves login redirect',async()=>view({read:()=>{throw new ApiError(401,'UNAUTHORIZED','Expired');}},async v=>{assert.ok(v.calls.includes('logout'));assert.deepEqual(v.nav,[{name:'login',query:{redirect:`/transactions/${ID}`}}]);}));
test('Detail styling remains scoped and compiles',()=>{assert.equal(descriptor.styles[0].scoped,true);assert.deepEqual(compileStyle({source:descriptor.styles[0].content,filename:filename.pathname,id:'data-v-detail-test',scoped:true}).errors,[]);});


const ACCOUNT_ID='507f1f77bcf86cd799439099';
const metadataOptions={read:()=>({...base,type:'CASH_IN',accountId:ACCOUNT_ID}),ledger:{physicalLedger:[{...entry,accountId:ACCOUNT_ID}],allocationLedger:[]}};
for(const role of ['ADMIN','FINANCE','VIEWER'])test(`${role} resolves public account metadata once and retains full ID`,async()=>view({...metadataOptions,role,metadata:()=>({account:{id:ACCOUNT_ID,code:'BANK-123',name:'Nama rekening'}})},async v=>{
 assert.match(v.text(),/BANK-123 — Nama rekening/);assert.ok(v.text().includes(ACCOUNT_ID));assert.deepEqual(v.metadataCalls,[`/api/v1/accounts/${ACCOUNT_ID}`]);
}));
for(const response of ['failure','mismatch','empty'])test(`Account metadata ${response} preserves ID and financial detail`,async()=>view({...metadataOptions,metadata:()=>{
 if(response==='failure')throw Error('offline');return response==='mismatch'?{account:{id:ID,code:'WRONG',name:'Wrong identity'}}:{};
}},async v=>{assert.ok(v.text().includes(ACCOUNT_ID));assert.ok(v.text().includes(base.transactionNo));assert.doesNotMatch(v.text(),/Wrong identity/);}));
test('Metadata 401 uses existing session invalidation and redirect',async()=>view({...metadataOptions,metadata:()=>{throw new ApiError(401,'UNAUTHORIZED','Expired');}},async v=>{assert.ok(v.calls.includes('logout'));assert.equal(v.nav[0].name,'login');}));
test('Unknown role cannot request account metadata',async()=>view({...metadataOptions,role:'UNKNOWN',metadata:()=>assert.fail('must not query')},async v=>{assert.deepEqual(v.metadataCalls,[]);assert.ok(v.text().includes(ACCOUNT_ID));}));
test('Empty non-transfer allocation ledger has neutral compact state',async()=>view({type:'CASH_OUT',ledger:{physicalLedger:[entry],allocationLedger:[]}},async v=>{assert.match(v.text(),/Tidak ada pergerakan Allocation Ledger/);assert.equal(find(v.root,n=>n.props['aria-label']==='Allocation Ledger'),null);}));

test('Revision Detail shows exact linked source/replacement, reason, actor and historical policy without actions',async()=>{
    const source='507f1f77bcf86cd799439012',replacement='507f1f77bcf86cd799439013';
    await view({read:()=>({...base,type:'CASH_IN_REVERSAL',reversesTransactionId:source,replacementTransactionId:replacement,
        operation:'CORRECT_CASH_IN',reason:'Incorrect receipt amount',postedBy:'507f1f77bcf86cd799439014',historicalPolicy:{id:'policy',version:2,name:'Historical policy name'}})},async v=>{
        assert.match(v.text(),/Cash In Reversal/);assert.match(v.text(),/Incorrect receipt amount/);assert.match(v.text(),/Historical policy name/);
        for(const id of [source,replacement])assert.ok(find(v.root,node=>node.type==='a'&&node.props['data-target']?.params?.id===id));
        assert.doesNotMatch(v.text(),/Confirm Reversal|Confirm Correction/);assert.equal(v.calls.filter(call=>call[0]==='detail').length,1);
    });
});
