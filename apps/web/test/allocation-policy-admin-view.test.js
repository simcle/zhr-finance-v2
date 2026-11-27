import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { ApiError } from '../src/services/api.js';
import { parseHierarchy, parsePolicy, parseActive, createAllocationSettingsReader } from '../src/services/allocation-settings.js';
import * as access from '../src/services/allocation-settings-access.js';
import * as workspace from '../src/services/allocation-settings-workspace.js';
import * as admin from '../src/services/allocation-hierarchy-admin.js';
import * as editorModule from '../src/services/allocation-hierarchy-editor.js';
import * as policyService from '../src/services/allocation-policy-admin.js';
import * as policyEditor from '../src/services/allocation-policy-editor.js';
import * as format from '../src/utils/allocation-settings-format.js';

function compile(path, imports) {
    const {descriptor,errors}=parse(readFileSync(new URL(path,import.meta.url),'utf8')); assert.deepEqual(errors,[]);
    const script=compileScript(descriptor,{id:path});
    const template=compileTemplate({source:descriptor.template.content,filename:path,id:path,compilerOptions:{mode:'function',bindingMetadata:script.bindings}});
    assert.deepEqual(template.errors,[]);
    const code=script.content.replace(/^import (.+) from ['"]([^'"]+)['"];?$/gm,(_match,bindings,source)=>bindings.startsWith('{')
        ? `const ${bindings.replace(/\bas\b/g, ':')} = imports[${JSON.stringify(source)}];`
        : `const ${bindings} = imports[${JSON.stringify(source)}].default;`).replace('export default','return');
    const component=new Function('imports',code)(imports); component.render=new Function('Vue',template.code)(Vue); return component;
}
globalThis.Document ??= class Document {};
globalThis.ShadowRoot ??= class ShadowRoot {};
const host=(type,text='')=>({type,text,children:[],parent:null,props:{},value:'',addEventListener(){},removeEventListener(){},getRootNode(){return {};},get options(){return this.children.filter(n=>n.type==='option');}});
const renderer=Vue.createRenderer({
    createElement:type=>host(type),createText:text=>host('#text',text),createComment:text=>host('#comment',text),
    insert(node,parent,anchor=null){if(node.parent)node.parent.children.splice(node.parent.children.indexOf(node),1);const i=anchor?parent.children.indexOf(anchor):-1;parent.children.splice(i<0?parent.children.length:i,0,node);node.parent=parent;},
    remove(node){if(node.parent)node.parent.children.splice(node.parent.children.indexOf(node),1);},
    setText(node,text){node.text=text;},setElementText(node,text){node.text=text;node.children=[];},
    parentNode:node=>node.parent,nextSibling:node=>node.parent?.children[node.parent.children.indexOf(node)+1]??null,
    patchProp(node,key,_old,value){node.props[key]=value;if(key==='value'){node.value=value;node._value=value;}}
});
const text=node=>node.type==='#comment'?'':node.text+node.children.map(text).join(' ');
function find(node,predicate){if(predicate(node))return node;for(const child of node.children){const result=find(child,predicate);if(result)return result;}return null;}
async function flush(){for(let i=0;i<12;i++)await Promise.resolve();await Vue.nextTick();}


const ROOT='507f1f77bcf86cd799439011',LEAF='507f1f77bcf86cd799439012',USER='507f1f77bcf86cd799439013';
const h=()=>({hierarchyRevision:2,rows:[{id:ROOT,name:'Root GROUP',nodeKind:'GROUP',description:'',parentId:null,status:'ACTIVE',version:1,depth:0},{id:LEAF,name:'Leaf',nodeKind:'LEAF',description:'',parentId:ROOT,status:'ACTIVE',version:1,depth:1}]});
const policy=()=>({id:ROOT,version:1,name:'Historical policy',createdAt:'2026-11-15T00:00:00.000Z',rows:[{allocationId:ROOT,parentId:null,nodeKind:'GROUP',name:'Root GROUP',basisPoints:10000,depth:0},{allocationId:LEAF,parentId:ROOT,nodeKind:'LEAF',name:'Leaf',basisPoints:10000,depth:1}]});
async function view(options,run){
 const auth=Vue.reactive({user:{id:USER,role:options.role??'ADMIN'},isAuthenticated:true,sessionEpoch:1,invalidateSession(){this.isAuthenticated=false;this.sessionEpoch++;}});
 const values=new Map();globalThis.sessionStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const calls={contexts:0,previews:[],posts:[],refresh:0};
 const api={active:async()=>options.active??({policyState:{state:'NONE',hierarchyRevision:2,activeHierarchyRevision:null,activePolicyId:null,activeVersion:null},policy:null}),context:async()=>{calls.contexts++;return options.context??{hierarchyRevision:2,lastVersion:1,activePolicyId:null,activeVersion:null,activeHierarchyRevision:null,activationRevision:0};},detail:async version=>{calls.details??=[];calls.details.push(version);return {...policy(),version};},preview:async b=>{calls.previews.push(b);return {hierarchyRevision:2,amount:b.amount,policy:{name:b.input.name,rows:policy().rows},distribution:[{allocationId:LEAF,amount:b.amount}],totalAllocated:b.amount};},execute:async a=>{calls.posts.push(a);if(options.execute)return options.execute(a);return {requestId:a.body.requestId,operation:a.operation,replayed:false,historical:true,changed:options.noop?false:true,result:{targetId:ROOT,version:a.version??a.body.expectedLastVersion+1,hierarchyRevision:2,activationRevision:1}};}};
 const part=tag=>Vue.defineComponent({inheritAttrs:false,setup:(_,{slots,attrs})=>()=>Vue.h(tag,attrs,slots.default?.())});
 const headless={Dialog:Vue.defineComponent({props:{open:Boolean},inheritAttrs:false,setup:(props,{slots,attrs})=>()=>props.open?Vue.h('div',{...attrs,role:'dialog'},slots.default?.()):null}),DialogPanel:part('section'),DialogTitle:part('h2'),DialogDescription:part('p')};
 const snapshot=compile('../src/components/allocations/AllocationPolicySnapshot.vue',{'../../utils/allocation-settings-format.js':format});
 const component=compile('../src/components/allocations/AllocationPolicyAdmin.vue',{
  vue:Vue,'@headlessui/vue':headless,'vue-router':{useRouter:()=>({replace:async()=>{}})},'../../stores/auth.js':{useAuthStore:()=>auth},
  '../ui/AppSelect.vue':{default:Vue.defineComponent({props:['modelValue','options','disabled','label','placeholder'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('div',{'data-version-select':true,'data-disabled':p.disabled,'onUpdate:modelValue':value=>emit('update:modelValue',String(value))},[Vue.h('span',p.options.find(o=>o.value===p.modelValue)?.label??p.placeholder),...p.options.map(o=>Vue.h('option',{value:o.value},o.label))])})},
  './AllocationPolicySnapshot.vue':{default:snapshot},'../../services/allocation-policy-admin.js':{...policyService,policyAdminClient:api},'../../services/allocation-policy-editor.js':policyEditor,'../../utils/allocation-settings-format.js':format
 });
 const page=options.full?compile('../src/views/AllocationSettingsView.vue',{
  vue:Vue,'vue-router':{useRouter:()=>({replace:async()=>{}})},'../stores/auth.js':{useAuthStore:()=>auth},
  '../components/allocations/AllocationHierarchyAdmin.vue':{default:{render:()=>null}},'../components/allocations/AllocationPolicyAdmin.vue':{default:component},'../components/allocations/AllocationPolicySnapshot.vue':{default:snapshot},
  '../services/allocation-settings.js':{allocationSettingsReader:{hierarchy:async()=>options.hierarchy??h(),active:async()=>({policyState:{state:'NONE',hierarchyRevision:2,activeHierarchyRevision:null,activePolicyId:null,activeVersion:null},policy:null}),versions:async()=>[policy()],version:async()=>policy()}},
  '../services/allocation-settings-access.js':access,'../services/allocation-settings-workspace.js':workspace,'../utils/allocation-settings-format.js':format
 }):component;
 const root=host('root'),vnode=Vue.createVNode(page,{hierarchy:options.hierarchy??h(),versions:options.versions??[policy()],loading:options.loading??false,refresh:async()=>{calls.refresh++;}});renderer.render(vnode,root);await flush();
 const v={root,calls,state:vnode.component.setupState.state,text:()=>text(root),
 async setVersions(versions){renderer.render(Vue.createVNode(page,{...vnode.props,versions}),root);await flush();},
 async click(label){const b=find(root,n=>n.type==='button'&&text(n).trim()===label);assert.ok(b,label);assert.ok(!b.props.disabled,'disabled '+label);await b.props.onClick();await flush();},
 async submit(){const f=find(root,n=>n.type==='form');assert.ok(f);await f.props.onSubmit({preventDefault(){}});await flush();}};
 try{await run(v);}finally{renderer.render(null,root);delete globalThis.sessionStorage;}
}
for(const role of ['FINANCE','VIEWER'])test(`${role} has no policy mutation controls or ADMIN reads`,()=>view({role},async v=>{assert.equal(find(v.root,n=>['button','input','select','form'].includes(n.type)),null);assert.equal(v.calls.contexts,0);assert.equal(v.calls.posts.length,0);}));
test('ADMIN policy drawer edits GROUP/LEAF shares and previews server totals without mutations',()=>view({},async v=>{
 await v.click('Buat policy version');assert.ok(find(v.root,n=>n.props.role==='dialog'));assert.match(v.text(),/Root GROUP/);assert.match(v.text(),/LEAF/);
 v.state.name='New policy';v.state.shares={[ROOT]:'100',[LEAF]:'100'};v.state.amount='3';await v.click('Lihat preview');
 assert.equal(v.calls.previews.length,1);assert.equal(v.calls.posts.length,0);assert.match(v.text(),/Total:/);assert.match(v.text(),/Rp/);
 v.state.shares[LEAF]='50';await flush();assert.match(v.text(),/Jalankan preview lagi/);assert.match(v.text(),/belum valid/);
}));
test('Invalid sibling totals prevent create version HTTP dispatch',()=>view({},async v=>{
 await v.click('Buat policy version');v.state.name='New';v.state.shares={[ROOT]:'100',[LEAF]:'50'};await v.submit();assert.equal(v.calls.posts.length,0);assert.match(v.text(),/tepat 100%/);
}));
test('Create version is explicit, refreshes reads, and never activates',()=>view({},async v=>{
 await v.click('Buat policy version');v.state.name='New';v.state.shares={[ROOT]:'100',[LEAF]:'100'};await v.submit();assert.equal(v.calls.posts.length,1);assert.equal(v.calls.posts[0].operation,'CREATE_POLICY_VERSION');assert.equal(v.calls.posts[0].body.expectedLastVersion,1);assert.equal(v.calls.refresh,1);assert.match(v.text(),/tidak diaktifkan otomatis/);
}));
test('Activation displays immutable snapshot and requires checkbox plus explicit confirmation',()=>view({noop:true},async v=>{
 const select=find(v.root,n=>n.props.id==='policy-activation-version');select.props['onUpdate:modelValue'](1);await flush();await v.click('Tinjau aktivasi');
 assert.match(v.text(),/Historical policy/);assert.match(v.text(),/10000 bps/);await v.submit();assert.equal(v.calls.posts.length,0);
 const checkbox=find(v.root,n=>n.type==='input'&&n.props.type==='checkbox');checkbox.props['onUpdate:modelValue'](true);await flush();await v.submit();assert.equal(v.calls.posts.length,1);assert.equal(v.calls.posts[0].version,1);assert.equal(v.calls.posts[0].body.expectedActivationRevision,0);assert.match(v.text(),/tidak ada perubahan pointer/);
}));
test('Conflict refresh preserves draft and never submits automatically',()=>view({execute:async()=>{throw new ApiError(409,'POLICY_VERSION_CONFLICT','Changed');}},async v=>{
 await v.click('Buat policy version');v.state.name='Draft retained';v.state.shares={[ROOT]:'100',[LEAF]:'100'};await v.submit();assert.match(v.text(),/Konflik/);await v.click('Refresh dan tinjau ulang');assert.equal(v.state.name,'Draft retained');assert.equal(v.calls.posts.length,1);assert.equal(v.calls.refresh,1);
}));
test('Unknown outcome prevents dismissal and retries the exact original intent',()=>view({execute:async()=>{throw new ApiError(503,'ADMIN_OUTCOME_UNKNOWN','Unknown');}},async v=>{
 await v.click('Buat policy version');v.state.name='Pending';v.state.shares={[ROOT]:'100',[LEAF]:'100'};await v.submit();const original=JSON.stringify(v.calls.posts[0]);assert.match(v.text(),/rollback belum terbukti/);
 const dialog=find(v.root,n=>n.props.role==='dialog');dialog.props.onClose();await flush();assert.equal(v.state.phase,'uncertain');await v.click('Retry intent yang sama');assert.equal(JSON.stringify(v.calls.posts[1]),original);assert.ok(!v.text().includes(v.calls.posts[0].body.requestId));
}));
for(const role of ['ADMIN','FINANCE','VIEWER'])test(`Allocation page preserves history and hierarchy while policy UI is gated for ${role}`,()=>view({role,full:true},async v=>{
 if(role==='VIEWER')assert.match(v.text(),/Akses ditolak/);else{assert.match(v.text(),/Allocation Hierarchy/);assert.match(v.text(),/Policy Version History/);assert.match(v.text(),/Historical policy/);}
 assert.equal(!!find(v.root,n=>n.type==='button'&&text(n).trim()==='Buat policy version'),role==='ADMIN');assert.equal(v.calls.posts.length,0);
}));

test('Untouched empty policy inputs have no red field errors or invalid ARIA state',()=>view({},async v=>{
 await v.click('Buat policy version');
 assert.equal(find(v.root,n=>n.props.id==='policy-name-error'),null);
 for(const id of [ROOT,LEAF]){assert.equal(find(v.root,n=>n.props.id===`policy-share-error-${id}`),null);assert.equal(find(v.root,n=>n.props.id===`policy-share-${id}`).props['aria-invalid'],false);}
 const list=find(v.root,n=>n.props['aria-label']==='Share GROUP dan LEAF');assert.equal(find(list,n=>String(n.props.class).includes('text-red-700')),null);
 assert.equal(v.calls.posts.length,0);assert.equal(v.calls.previews.length,0);
}));
test('Blur reveals only the interacted missing field; correcting it clears the message',()=>view({},async v=>{
 await v.click('Buat policy version');const input=find(v.root,n=>n.props.id===`policy-share-${ROOT}`);input.props.onBlur();await flush();
 assert.match(text(find(v.root,n=>n.props.id===`policy-share-error-${ROOT}`)),/Share belum diisi/);
 assert.equal(find(v.root,n=>n.props.id===`policy-share-error-${LEAF}`),null);
 v.state.shares[ROOT]='100';await flush();assert.equal(find(v.root,n=>n.props.id===`policy-share-error-${ROOT}`),null);assert.equal(input.props['aria-invalid'],false);
}));
test('Invalid percentage differs from missing share and incorrect sibling total',()=>view({},async v=>{
 await v.click('Buat policy version');v.state.shares[ROOT]='100.001';find(v.root,n=>n.props.id===`policy-share-${ROOT}`).props.onBlur();await flush();
 assert.match(text(find(v.root,n=>n.props.id===`policy-share-error-${ROOT}`)),/Persentase tidak valid/);
 v.state.shares[ROOT]='100';v.state.shares[LEAF]='50';find(v.root,n=>n.props.id===`policy-share-${LEAF}`).props.onBlur();await flush();
 assert.equal(find(v.root,n=>n.props.id===`policy-share-error-${LEAF}`),null);assert.match(v.text(),/50.00% \/ 100%/);
 const rootLabel=find(v.root,n=>n.type==='label'&&n.props.for===`policy-share-${ROOT}`);const rootRow=rootLabel.parent.parent;
 assert.match(text(rootRow),/Child Root GROUP/);assert.match(text(rootRow),/50.00%/);
 const child=find(v.root,n=>n.type==='li'&&n.props.style?.marginLeft==='16px');assert.ok(child);assert.match(text(child),/Leaf/);
}));
for(const action of ['preview','create'])test(`Attempted ${action} reveals required-field errors without dispatch`,()=>view({},async v=>{
 await v.click('Buat policy version');if(action==='preview')await v.click('Lihat preview');else await v.submit();
 assert.match(text(find(v.root,n=>n.props.id==='policy-name-error')),/Nama policy/);
 for(const id of [ROOT,LEAF])assert.match(text(find(v.root,n=>n.props.id===`policy-share-error-${id}`)),/Share belum diisi/);
 assert.equal(v.calls.previews.length,0);assert.equal(v.calls.posts.length,0);
}));
test('Structural GROUP error is explained separately and cannot be repaired by entering shares',()=>view({hierarchy:{hierarchyRevision:2,rows:[h().rows[0]]}},async v=>{
 await v.click('Buat policy version');assert.match(v.text(),/Hierarchy perlu diperbaiki/);assert.match(v.text(),/GROUP ACTIVE belum memiliki child ACTIVE/);assert.match(v.text(),/Perbaiki di Allocation Hierarchy/);
 assert.equal(find(v.root,n=>n.props.id===`policy-share-error-${ROOT}`),null);
 v.state.name='Cannot create';v.state.shares[ROOT]='100';await v.submit();assert.equal(v.calls.posts.length,0);assert.match(v.text(),/Hierarchy perlu diperbaiki/);
}));
for(const status of ['CURRENT','STALE'])test(`Activation summary shows authoritative active ${status} and immutable target`,()=>view({context:{hierarchyRevision:2,lastVersion:7,activePolicyId:USER,activeVersion:7,activeHierarchyRevision:status==='CURRENT'?2:1,activationRevision:9},active:{policyState:{state:status,hierarchyRevision:2,activePolicyId:USER,activeVersion:7,activeHierarchyRevision:status==='CURRENT'?2:1},policy:{...policy(),id:USER,version:7,name:'Existing operational policy'}}},async v=>{
 const select=find(v.root,n=>n.props.id==='policy-activation-version');select.props['onUpdate:modelValue'](1);await flush();await v.click('Tinjau aktivasi');
 const summary=find(v.root,n=>n.props['aria-label']==='Transisi policy aktif');assert.ok(summary);assert.match(text(summary),/v7 · Existing operational policy/);assert.match(text(summary),/v1 · Historical policy/);assert.match(text(summary),status==='CURRENT'?/ACTIVE \(CURRENT\)/:/STALE/);assert.match(text(summary),/snapshot historis tidak berubah/);
 assert.match(v.text(),/10000 bps/);assert.equal(v.calls.posts.length,0);await v.submit();assert.equal(v.calls.posts.length,0);
 const checkbox=find(v.root,n=>n.type==='input'&&n.props.type==='checkbox');checkbox.props['onUpdate:modelValue'](true);await flush();await v.submit();assert.equal(v.calls.posts[0].body.expectedActiveVersion,7);assert.equal(v.calls.posts[0].body.expectedActivationRevision,9);
}));
test('Activation summary distinguishes NONE without inventing active name or version',()=>view({},async v=>{
 const select=find(v.root,n=>n.props.id==='policy-activation-version');select.props['onUpdate:modelValue'](1);await flush();await v.click('Tinjau aktivasi');const summary=find(v.root,n=>n.props['aria-label']==='Transisi policy aktif');assert.match(text(summary),/Belum ada policy aktif/);assert.match(text(summary),/NONE/);assert.match(text(summary),/v1 · Historical policy/);assert.equal(v.calls.posts.length,0);
}));


test('Version AppSelect preserves numeric mapping and only explicit review reads selected target',()=>view({versions:[{...policy(),version:9,name:'Long policy name '.repeat(12)},{...policy(),version:2}]},async v=>{
 const select=find(v.root,n=>n.props.id==='policy-activation-version');assert.ok(select.props['data-version-select']);
 const choices=select.children.filter(n=>n.type==='option');assert.deepEqual(choices.map(n=>n.props.value),['9','2']);
 assert.match(text(choices[0]),/v9 · Long policy name/);assert.match(text(select.children[0]),/Pilih version dari riwayat/);
 select.props['onUpdate:modelValue']('9');await flush();assert.match(text(select.children[0]),/v9 · Long policy name/);
 assert.equal(v.calls.posts.length,0);assert.equal(v.calls.contexts,0);assert.equal(v.calls.details,undefined);
 await v.click('Tinjau aktivasi');assert.deepEqual(v.calls.details,[9]);assert.equal(v.state.target.version,9);assert.equal(v.calls.posts.length,0);
}));
for(const options of [{versions:[]},{loading:true}])test(`Version selector preserves disabled state ${JSON.stringify(options)}`,()=>view(options,async v=>{
 const select=find(v.root,n=>n.props.id==='policy-activation-version');assert.equal(select.props['data-disabled'],true);
 const review=find(v.root,n=>n.type==='button'&&text(n).trim()==='Tinjau aktivasi');assert.equal(review.props.disabled,true);assert.equal(v.calls.posts.length,0);
}));

test('Refreshing version options preserves the chosen version without automatic selection or activation',()=>view({},async v=>{
 const select=find(v.root,n=>n.props.id==='policy-activation-version');select.props['onUpdate:modelValue']('1');await flush();
 await v.setVersions([{...policy(),name:'Updated label'},{...policy(),version:8}]);
 assert.match(text(select.children[0]),/v1 · Updated label/);
 assert.equal(v.calls.posts.length,0);assert.equal(v.calls.contexts,0);
 select.props['onUpdate:modelValue']('');await flush();assert.match(text(select.children[0]),/Pilih version dari riwayat/);
 assert.equal(find(v.root,n=>n.type==='button'&&text(n).trim()==='Tinjau aktivasi').props.disabled,true);
}));


for (const version of [1, 2]) test(`Trigger-only placeholder and real version ${version} preserve review mapping`,()=>view({versions:[policy(),{...policy(),version:2}]},async v=>{
 const select=find(v.root,n=>n.props.id==='policy-activation-version');
 const choices=select.children.filter(n=>n.type==='option');
 assert.match(text(select.children[0]),/Pilih version dari riwayat/);
 assert.deepEqual(choices.map(n=>n.props.value),['1','2']);
 assert.ok(choices.every(n=>!text(n).includes('Pilih version dari riwayat')));
 assert.equal(find(v.root,n=>n.type==='button'&&text(n).trim()==='Tinjau aktivasi').props.disabled,true);
 select.props['onUpdate:modelValue'](String(version));await flush();
 assert.match(text(select.children[0]),new RegExp(`v${version} · Historical policy`));
 assert.equal(v.calls.posts.length,0);assert.equal(v.calls.details,undefined);
 await v.click('Tinjau aktivasi');assert.deepEqual(v.calls.details,[version]);assert.equal(v.state.target.version,version);assert.equal(v.calls.posts.length,0);
}));
test('Refresh removal preserves selected identity but disables review of an unavailable version',()=>view({},async v=>{
 const select=find(v.root,n=>n.props.id==='policy-activation-version');select.props['onUpdate:modelValue']('1');await flush();
 await v.setVersions([{...policy(),version:2}]);
 assert.equal(find(v.root,n=>n.type==='button'&&text(n).trim()==='Tinjau aktivasi').props.disabled,true);
 assert.match(text(select.children[0]),/Pilih version dari riwayat/);
 await v.setVersions([policy()]);assert.match(text(select.children[0]),/v1 · Historical policy/);
 assert.equal(v.calls.posts.length,0);assert.equal(v.calls.contexts,0);
}));

test('Compact creation share rows preserve complete ordered hierarchy, labels and draft values',()=>view({hierarchy:{...h(),rows:[{...h().rows[0],name:'Long GROUP name '.repeat(12)},h().rows[1]]}},async v=>{
 await v.click('Buat policy version');
 const tree=find(v.root,n=>n.props['aria-label']==='Share GROUP dan LEAF');
 const rows=tree.children.filter(n=>n.type==='li');
 assert.deepEqual(rows.map(n=>n.props['data-kind']),['GROUP','LEAF']);
 assert.deepEqual(rows.map(n=>n.props['data-depth']),[0,1]);
 assert.deepEqual(rows.map(n=>n.props.style.marginLeft),['0px','16px']);
 assert.ok(text(rows[0]).includes('Long GROUP name '.repeat(12)));
 for(const [index,id] of [ROOT,LEAF].entries())assert.ok(find(rows[index],n=>n.type==='label'&&n.props.for===`policy-share-${id}`));
 v.state.name='Preserved draft';v.state.shares={[ROOT]:'100',[LEAF]:'0'};await flush();
 assert.equal(find(v.root,n=>n.props.id===`policy-share-${LEAF}`).value,'0');
 find(v.root,n=>n.props.id===`policy-share-${LEAF}`).props.onBlur();await flush();
 assert.match(v.text(),/0.00% \/ 100%/);assert.equal(v.state.name,'Preserved draft');assert.equal(v.state.shares[LEAF],'0');
 assert.equal(v.calls.posts.length,0);assert.equal(v.calls.previews.length,0);
}));
test('Compact share editor preview retains exact integer bps, name, amount and revision without mutation',()=>view({},async v=>{
 await v.click('Buat policy version');v.state.name='Preview draft';v.state.shares={[ROOT]:'100',[LEAF]:'100'};v.state.amount='10000';
 await v.click('Lihat preview');
 assert.deepEqual(v.calls.previews,[{expectedHierarchyRevision:2,amount:10000,input:{name:'Preview draft',shares:[{allocationId:ROOT,basisPoints:10000},{allocationId:LEAF,basisPoints:10000}]}}]);
 assert.equal(v.state.name,'Preview draft');assert.equal(v.state.shares[ROOT],'100');assert.equal(v.state.shares[LEAF],'100');
 assert.match(v.text(),/Total:/);assert.equal(v.calls.posts.length,0);
}));
