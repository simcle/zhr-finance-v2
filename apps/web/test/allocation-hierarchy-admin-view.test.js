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
const h=()=>({hierarchyRevision:2,rows:[{id:ROOT,name:'Root GROUP',description:'',parentId:null,nodeKind:'GROUP',status:'ACTIVE',version:1,depth:0},{id:LEAF,name:'Child LEAF',description:'Existing description',parentId:ROOT,nodeKind:'LEAF',status:'ACTIVE',version:3,depth:1}]});
async function view(options,run){
 const auth=Vue.reactive({user:{id:USER,role:options.role??'ADMIN'},sessionEpoch:1,isAuthenticated:true,invalidateSession(){this.isAuthenticated=false;this.sessionEpoch++;}});
 const values=new Map();globalThis.sessionStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 if(options.pending)values.set(`zhr:hierarchy-admin:v1:${USER}`,JSON.stringify({status:'pending',attempt:options.pending}));
 let refreshes=0;const posts=[];
 const dialogPart=tag=>Vue.defineComponent({inheritAttrs:false,setup:(_,{slots,attrs})=>()=>Vue.h(tag,attrs,slots.default?.())});
 const headless={Dialog:Vue.defineComponent({props:{open:Boolean},inheritAttrs:false,setup:(props,{slots,attrs})=>()=>props.open?Vue.h('div',{...attrs,role:'dialog','aria-modal':'true'},slots.default?.()):null}),DialogPanel:dialogPart('section'),DialogTitle:dialogPart('h2'),DialogDescription:dialogPart('p')};
 const component=compile('../src/components/allocations/AllocationHierarchyAdmin.vue',{
  '../ui/AppSelect.vue': { default: Vue.defineComponent({ props: ['modelValue', 'options', 'disabled', 'label', 'placeholder'], emits: ['update:modelValue'], setup: (props, { emit, attrs }) => () => Vue.h('div', { 'data-edit-select': true, 'data-disabled': props.disabled, 'onUpdate:modelValue': value => emit('update:modelValue', value) }, [Vue.h('label', { for: attrs.id }, props.label), Vue.h('span', props.options.find(option => option.value === props.modelValue)?.label ?? props.placeholder), ...props.options.map(option => Vue.h('option', { value: option.value }, option.label))]) }) },
  '@headlessui/vue':headless,vue:Vue,'vue-router':{useRouter:()=>({replace:async()=>{}})},'../../stores/auth.js':{useAuthStore:()=>auth},
  '../../services/allocation-hierarchy-admin.js':{...admin,postHierarchyAttempt:async a=>{posts.push(a);return options.post?.(a);}},
  '../../services/allocation-hierarchy-editor.js':editorModule
 });
 const page=options.full?compile('../src/views/AllocationSettingsView.vue',{
  vue:Vue,'vue-router':{useRouter:()=>({replace:async()=>{}})},'../stores/auth.js':{useAuthStore:()=>auth},
  '../components/allocations/AllocationHierarchyAdmin.vue':{default:component},'../components/allocations/AllocationPolicyAdmin.vue':{default:{render:()=>null}},'../components/allocations/AllocationPolicySnapshot.vue':{default:{render:()=>null}},
  '../services/allocation-settings.js':{allocationSettingsReader:{hierarchy:async()=>h(),active:async()=>({policyState:{state:'NONE',hierarchyRevision:2,activeHierarchyRevision:null,activePolicyId:null,activeVersion:null},policy:null}),versions:async()=>[]}},
  '../services/allocation-settings-access.js':access,'../services/allocation-settings-workspace.js':workspace,'../utils/allocation-settings-format.js':format
 }):component;
 const root=host('root'),vnode=Vue.createVNode(page,{hierarchy:options.empty?null:(options.hierarchy??h()),refresh:async()=>{refreshes++;}});renderer.render(vnode,root);await flush();
 const v={root,auth,posts,state:vnode.component.setupState.state,text:()=>text(root),get refreshes(){return refreshes;},
 async click(label){const b=find(root,n=>n.type==='button'&&text(n).trim()===label);assert.ok(b,label);assert.ok(!b.props.disabled,`disabled ${label}`);await b.props.onClick();await flush();},
 async submit(){const form=find(root,n=>n.type==='form');assert.ok(form);await form.props.onSubmit({preventDefault(){}});await flush();}};
 try{await run(v);}finally{renderer.render(null,root);delete globalThis.sessionStorage;}
}
for(const role of ['FINANCE','VIEWER'])test(`${role} Vue component exposes no hierarchy mutation controls`,()=>view({role},async v=>{assert.equal(find(v.root,n=>['button','form','select','input'].includes(n.type)),null);assert.equal(v.posts.length,0);}));
test('ADMIN sees create actions and parent GROUP choices with no automatic selection',()=>view({},async v=>{
 await v.click('Create LEAF');assert.equal(v.state.nodeKind,'LEAF');assert.equal(find(v.root,n=>n.props.id==='hierarchy-kind'),null);assert.ok(find(v.root,n=>n.props.role==='dialog'));assert.equal(v.state.parentId,'');assert.match(v.text(),/Pilih parent GROUP/);assert.match(v.text(),/Root GROUP/);
 assert.equal(find(v.root,n=>n.type==='option'&&text(n).includes('Child LEAF'))?.props.value,LEAF); // edit selector only
 const parent=find(v.root,n=>n.props.id==='hierarchy-parent');assert.equal(find(parent,n=>n.type==='option'&&n.props.value===LEAF),null);
 for(const id of ['hierarchy-name','hierarchy-description','hierarchy-parent'])assert.ok(find(v.root,n=>n.type==='label'&&n.props.for===id));
}));
test('Vue edit form retains metadata and submitting invokes the exact PATCH intent',()=>view({},async v=>{
 const select=find(v.root,n=>n.props.id==='hierarchy-edit-node');select.props['onUpdate:modelValue'](LEAF);await flush();await v.click('Edit Metadata');
 assert.equal(v.state.name,'Child LEAF');assert.equal(v.state.description,'Existing description');v.state.description='Updated description';await v.submit();
 assert.equal(v.posts.length,1);assert.equal(v.posts[0].operation,'UPDATE_NODE_METADATA');assert.equal(v.posts[0].allocationId,LEAF);assert.equal(v.posts[0].body.expectedNodeVersion,3);assert.deepEqual(v.posts[0].body.changes,{description:'Updated description'});assert.equal(v.refreshes,1);
}));
test('Vue validation displays parent error and prevents dispatch',()=>view({},async v=>{await v.click('Create LEAF');v.state.name='Leaf';await v.submit();assert.match(v.text(),/Pilih parent GROUP yang ACTIVE/);assert.equal(v.posts.length,0);}));
test('Vue 503 locks form and retains explicit same-intent retry',()=>view({post:async()=>{throw new ApiError(503,'ADMIN_OUTCOME_UNKNOWN','Unknown');}},async v=>{
 await v.click('Create GROUP');v.state.name='New';await v.submit();assert.match(v.text(),/belum dapat dipastikan/);assert.ok(find(v.root,n=>n.type==='button'&&text(n).includes('Retry intent')));assert.equal(find(v.root,n=>n.type==='form'),null);assert.equal(v.posts.length,1);
 const original=JSON.stringify(v.posts[0]);await v.click('Retry intent yang sama');assert.equal(JSON.stringify(v.posts[1]),original);
}));
test('Vue pending restoration renders without hierarchy and without posting',()=>view({empty:true,pending:{operation:'CREATE_NODE',allocationId:null,body:{requestId:'123e4567-e89b-42d3-a456-000000000001',expectedHierarchyRevision:2,input:{name:'Recovered GROUP',description:'Original description',nodeKind:'GROUP',parentId:null}}}},async v=>{
 assert.match(v.text(),/Recovered GROUP/);assert.match(v.text(),/Original description/);assert.equal(find(v.root,n=>n.type==='form'),null);assert.equal(v.posts.length,0);assert.ok(!v.text().includes('123e4567'));
}));

for(const role of ['ADMIN','FINANCE','VIEWER'])test(`Actual Allocation Settings page integrates administration for ${role}`,()=>view({role,full:true},async v=>{
 if(role==='VIEWER'){assert.match(v.text(),/Akses ditolak/);assert.ok(!v.text().includes('Root GROUP'));}
 else{assert.match(v.text(),/Allocation Hierarchy/);assert.match(v.text(),/Root GROUP/);assert.match(v.text(),/Child LEAF/);assert.match(v.text(),/Active Allocation Policy/);assert.match(v.text(),/Policy Version History/);}
 assert.equal(!!find(v.root,n=>n.type==='button'&&text(n).trim()==='Create GROUP'),role==='ADMIN');
 assert.equal(!!find(v.root,n=>n.type==='button'&&text(n).trim()==='Create LEAF'),role==='ADMIN');
 assert.equal(v.posts.length,0);
}));

for(const kind of ['GROUP','LEAF'])test(`Drawer presets ${kind} and uses contextual submit with aligned Cancel`,()=>view({},async v=>{
 assert.equal(find(v.root,n=>n.type==='form'),null);
 await v.click(`Create ${kind}`);assert.equal(v.state.nodeKind,kind);
 const dialog=find(v.root,n=>n.props.role==='dialog');assert.ok(dialog);assert.match(text(dialog),new RegExp(`Buat ${kind}`));
 assert.equal(find(dialog,n=>n.props.id==='hierarchy-kind'),null);
 const save=find(dialog,n=>n.type==='button'&&n.props.type==='submit');const cancel=find(dialog,n=>n.type==='button'&&text(n).trim()==='Batal');
 assert.equal(text(save),`Buat ${kind}`);assert.equal(save.parent,cancel.parent);assert.match(save.parent.props.class,/flex/);
 await v.click('Batal');assert.equal(find(v.root,n=>n.props.role==='dialog'),null);assert.equal(v.posts.length,0);
}));
test('Metadata drawer close uses existing cancellation without mutation',()=>view({},async v=>{
 const select=find(v.root,n=>n.props.id==='hierarchy-edit-node');select.props['onUpdate:modelValue'](LEAF);await flush();await v.click('Edit Metadata');
 const dialog=find(v.root,n=>n.props.role==='dialog');assert.ok(dialog);assert.match(text(dialog),/Simpan perubahan/);
 const close=find(dialog,n=>n.props['aria-label']==='Tutup drawer');await close.props.onClick();await flush();assert.equal(find(v.root,n=>n.props.role==='dialog'),null);assert.equal(v.posts.length,0);
}));
test('Drawer dismissal cannot reset an uncertain operation',()=>view({post:async()=>{throw new ApiError(503,'ADMIN_OUTCOME_UNKNOWN','Unknown');}},async v=>{
 await v.click('Create GROUP');v.state.name='Pending';await v.submit();
 const dialog=find(v.root,n=>n.props.role==='dialog');assert.ok(dialog);dialog.props.onClose();await flush();
 assert.equal(v.state.phase,'uncertain');assert.ok(find(v.root,n=>n.props.role==='dialog'));assert.equal(v.posts.length,1);
}));

test('Enterprise drawer keeps labelled fields, revision intent and horizontal actions while editing', () => view({}, async v => {
    await v.click('Create GROUP');
    const dialog = find(v.root, n => n.props.role === 'dialog');
    const panel = find(dialog, n => n.type === 'section');
    assert.match(panel.props.class, /hierarchy-drawer/);
    const name = find(panel, n => n.props.id === 'hierarchy-name');
    assert.equal(name.props.maxlength, '120'); assert.equal(name.props.required, '');
    const description = find(panel, n => n.props.id === 'hierarchy-description');
    assert.equal(description.props.maxlength, '500');
    v.state.name = 'Enterprise group'; v.state.description = 'Metadata preserved';
    const actions = find(panel, n => n.props.class?.includes('hierarchy-drawer-actions'));
    assert.ok(find(actions, n => n.type === 'button' && text(n) === 'Batal'));
    assert.ok(find(actions, n => n.type === 'button' && text(n) === 'Buat GROUP'));
    await v.submit();
    assert.equal(v.posts.length, 1);
    assert.equal(v.posts[0].body.expectedHierarchyRevision, 2);
    assert.deepEqual(v.posts[0].body.input, { name: 'Enterprise group', description: 'Metadata preserved', nodeKind: 'GROUP', parentId: null });
}));

test('Enterprise edit drawer retains validation ARIA and cancel never submits metadata', () => view({}, async v => {
    find(v.root, n => n.props.id === 'hierarchy-edit-node').props['onUpdate:modelValue'](LEAF);
    await flush(); await v.click('Edit Metadata');
    v.state.name = ''; await v.submit();
    const name = find(v.root, n => n.props.id === 'hierarchy-name');
    assert.equal(name.props['aria-invalid'], true);
    assert.equal(name.props['aria-describedby'], 'hierarchy-name-error');
    assert.match(v.text(), /1–120/); assert.equal(v.posts.length, 0);
    await v.click('Batal'); assert.equal(find(v.root, n => n.props.role === 'dialog'), null);
    assert.equal(v.posts.length, 0);
}));


for (const [id, kind, name] of [[ROOT, 'GROUP', 'Root GROUP'], [LEAF, 'LEAF', 'Child LEAF']]) test(`AppSelect ${kind} selection opens exact metadata context`, () => view({}, async v => {
    const select = find(v.root, n => n.props.id === 'hierarchy-edit-node');
    assert.ok(select.props['data-edit-select']);
    assert.match(text(select), /Pilih Allocation/);
    assert.equal(find(select, n => n.type === 'option' && n.props.value === ''), null);
    const edit = find(v.root, n => n.type === 'button' && text(n).trim() === 'Edit Metadata');
    assert.equal(edit.props.disabled, true);
    const leaf = find(select, n => n.type === 'option' && n.props.value === LEAF);
    assert.equal(text(leaf), 'Root GROUP / Child LEAF · LEAF');
    select.props['onUpdate:modelValue'](id); await flush();
    assert.equal(edit.props.disabled, false);
    await v.click('Edit Metadata');
    assert.equal(v.state.nodeId, id); assert.equal(v.state.name, name); assert.equal(v.state.nodeKind, kind);
    assert.equal(v.posts.length, 0);
}));

test('Edit options retain ordered identities and full long hierarchy paths without eligibility filtering', () => {
    const hierarchy = h(); hierarchy.rows[0].name = 'Long root name '.repeat(12); hierarchy.rows[1].status = 'INACTIVE';
    return view({ hierarchy }, async v => {
        const select = find(v.root, n => n.props.id === 'hierarchy-edit-node');
        const options = select.children.filter(n => n.type === 'option');
        assert.deepEqual(options.map(n => n.props.value), [ROOT, LEAF]);
        assert.equal(text(options[1]), `${hierarchy.rows[0].name} / Child LEAF · LEAF`);
        select.props['onUpdate:modelValue'](LEAF); await flush(); await v.click('Edit Metadata');
        assert.equal(v.state.nodeId, LEAF); assert.equal(v.state.nodeVersion, 3); assert.equal(v.state.revision, 2);
        assert.equal(v.posts.length, 0);
    });
});


for (const kind of ['GROUP', 'LEAF']) test(`Parent AppSelect ${kind} keeps ROOT mapping and eligible nested GROUP identity`, () => {
 const nested = '507f1f77bcf86cd799439014'; const hierarchy = h(); hierarchy.rows.push({ ...hierarchy.rows[0], id: nested, name: 'Nested GROUP', parentId: ROOT, depth: 1 });
 return view({ hierarchy }, async v => {
  await v.click(`Create ${kind}`);
  const parent = find(v.root, n => n.props.id === 'hierarchy-parent');
  assert.equal(parent.type, 'div');
  const options = parent.children.filter(n => n.type === 'option');
  assert.deepEqual(options.map(n => n.props.value), kind === 'GROUP' ? ['', ROOT, nested] : [ROOT, nested]);
  assert.ok(text(options.at(-1)).includes('Root GROUP / Nested GROUP'));
  assert.equal(find(parent,n=>n.type==='option'&&text(n).includes('Pilih parent')), null);
  parent.props['onUpdate:modelValue'](nested); await flush();
  v.state.name = 'New node'; await v.submit();
  assert.equal(v.posts[0].body.input.parentId, nested); assert.equal(v.posts[0].body.input.nodeKind, kind);
  assert.equal(v.posts[0].body.expectedHierarchyRevision, 2);
 });
});
test('Explicit ROOT option maps to null without automatic node creation',()=>view({},async v=>{
 await v.click('Create GROUP');const parent=find(v.root,n=>n.props.id==='hierarchy-parent');
 assert.ok(find(parent,n=>n.type==='option'&&n.props.value===''&&text(n)==='ROOT (tanpa parent)'));
 parent.props['onUpdate:modelValue'](ROOT);await flush();parent.props['onUpdate:modelValue']('');await flush();
 assert.equal(v.posts.length,0);v.state.name='Root node';await v.submit();assert.equal(v.posts[0].body.input.parentId,null);
}));

test('Metadata dialog explains compatibility while structural creation keeps STALE warning',()=>view({},async v=>{
 find(v.root,n=>n.props.id==='hierarchy-edit-node').props['onUpdate:modelValue'](LEAF);await flush();await v.click('Edit Metadata');assert.match(text(v.root),/tanpa mengubah struktur maupun kompatibilitas policy/);assert.doesNotMatch(text(v.root),/Perubahan nama dapat membuat policy STALE/);
 await v.click('Batal');await v.click('Create GROUP');assert.match(text(v.root),/Policy aktif mungkin menjadi STALE/);
}));
