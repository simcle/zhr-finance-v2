import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
const filename = new URL('../src/components/ui/AppDatePicker.vue', import.meta.url);
const {descriptor,errors}=parse(readFileSync(filename,'utf8'));assert.deepEqual(errors,[]);
const script=compileScript(descriptor,{id:'date-test'});
const template=compileTemplate({source:descriptor.template.content,filename:filename.pathname,id:'date-test',compilerOptions:{mode:'function',bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);
const code=script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>`const ${b} = imports[${JSON.stringify(s)}];`).replace('export default','return');
function hostNode(type, text = '') {
    return { focus() { this.focused = true; }, type, tagName: type.toUpperCase(), text, children: [], parent: null, props: {}, listeners: {},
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



async function picker(value, run, disabled=false, maxDate=undefined){
 const updates=[],validity=[],closes=[];
 const Popover={setup:(_p,{slots})=>()=>Vue.h('div',{},slots.default({close:target=>closes.push(target)}))};
 const PopoverButton={setup:(_p,{slots})=>()=>Vue.h('button',{},slots.default?.())};
 const PopoverPanel={setup:(_p,{slots})=>()=>Vue.h('div',{},slots.default?.())};
 const icon={setup:()=>()=>Vue.h('svg')};
 const component=new Function('imports',code)({vue:Vue,'@headlessui/vue':{Popover,PopoverButton,PopoverPanel},'lucide-vue-next':{CalendarDays:icon,ChevronLeft:icon,ChevronRight:icon}});
 component.render=new Function('Vue',template.code)(Vue);
 const props=Vue.reactive({modelValue:value,id:'test-date',label:'Posting From',disabled,maxDate,resetKey:0});
 const parent={setup:()=>()=>Vue.h(component,{...props,'onUpdate:modelValue':v=>updates.push(v),'onValidity-change':v=>validity.push(v)})};
 const root=hostNode('root');renderer.render(Vue.h(parent),root);await flush();
 const state=root._vnode.component.subTree.component.setupState;
 try{await run({state,root,props,updates,validity,closes,text:()=>content(root)});}finally{renderer.render(null,root);}
}
test('Empty optional value has muted placeholder without invented date',async()=>picker('',async v=>{assert.equal(v.state.text,'');assert.deepEqual(v.updates,[]);assert.ok(find(v.root,n=>n.type==='button'&&content(n).includes('dd/MM/yyyy')));assert.equal(find(v.root,n=>n.props['aria-selected']===true),null);}));
test('Selected ISO date displays dd/MM/yyyy without timezone shift',async()=>picker('2026-11-20',async v=>{assert.equal(v.state.text,'20/11/2026');assert.equal(v.state.year,2026);assert.equal(v.state.month,11);assert.ok(find(v.root,n=>n.props['aria-selected']===true));}));
for(const date of ['2026-02-29','1900-02-29','2026-04-31','2026-13-01','2026-00-01','2026-01-00','0999-12-31'])test(`Reject invalid calendar ${date}`,async()=>picker('',async v=>{assert.equal(v.state.parse(date),null);}));
for(const date of ['2000-02-29','2024-02-29','1000-01-01','9999-12-31'])test(`Accept strict calendar ${date}`,async()=>picker('',async v=>{assert.ok(v.state.parse(date));}));
test('Calendar-only trigger is one full button with no editable date input',async()=>picker('2026-11-20',async v=>{
 assert.equal(find(v.root,n=>n.type==='input'),null);
 const button=find(v.root,n=>n.props['aria-label']==='Buka kalender Posting From');
 // The accessible label includes the displayed value, not an icon-only action.
 const trigger=find(v.root,n=>n.props['aria-label']==='Posting From: 20/11/2026');
 assert.ok(trigger);assert.equal(trigger.type,'button');assert.equal(v.state.typeDate,undefined);
 trigger.props.onClick();assert.equal(v.state.mode,'DATE');assert.deepEqual(v.updates,[]);
}));
test('Calendar month/year browsing does not emit selection',async()=>picker('2026-12-20',async v=>{
 v.state.navigate(1);assert.equal(v.state.year,2027);assert.equal(v.state.month,1);await v.state.selectYear(2024);assert.equal(v.state.year,2024);assert.deepEqual(v.updates,[]);
}));
test('Calendar has Monday offset and correct leap-year day count',async()=>picker('2024-02-29',async v=>{assert.equal(v.state.count,29);assert.equal(v.state.offset,3);}));
test('Day selection emits exact ISO and closes toward trigger for focus restoration',async()=>picker('2026-11-20',async v=>{v.state.choose(3,target=>v.closes.push(target));assert.deepEqual(v.updates,['2026-11-03']);assert.equal(v.state.text,'03/11/2026');assert.ok(v.closes[0]);}));
for(const [key,day,expected] of [['ArrowRight',3,4],['ArrowLeft',3,2],['ArrowDown',3,10],['ArrowUp',10,3],['Home',4,2],['End',4,8]])test(`Keyboard ${key} moves focus without selecting`,async()=>picker('2026-11-20',async v=>{
 const focused=[];v.state.dayButtons=Array.from({length:32},(_,i)=>({focus:()=>focused.push(i)}));
 let prevented=false;await v.state.dayKey({key,preventDefault:()=>prevented=true},day);assert.equal(prevented,true);assert.ok(find(v.root,n=>n.focused && n.props['aria-label']===`${expected} November 2026`));assert.deepEqual(v.updates,[]);
}));
test('PageDown clamps day and crosses year without selecting',async()=>picker('2026-12-31',async v=>{await v.state.dayKey({key:'PageDown',preventDefault(){}},31);assert.equal(v.state.year,2027);assert.equal(v.state.month,1);assert.deepEqual(v.updates,[]);}));
test('PageUp from March 31 focuses leap February 29',async()=>picker('2024-03-31',async v=>{const focused=[];v.state.dayButtons=Array.from({length:32},(_,i)=>({focus:()=>focused.push(i)}));await v.state.dayKey({key:'PageUp',preventDefault(){}},31);assert.ok(find(v.root,n=>n.focused && n.props['aria-label']==='29 Februari 2024'));}));
test('Escape and Tab remain delegated to Headless UI/browser',async()=>picker('',async v=>{for(const key of ['Escape','Tab','Enter'])await v.state.dayKey({key,preventDefault:()=>assert.fail('must not intercept')},1);}));
test('Disabled picker cannot type or select',async()=>picker('',async v=>{v.state.choose(1,()=>assert.fail());assert.deepEqual(v.updates,[]);},true));
test('External reset clears selected date and placeholder without emitting',async()=>picker('2026-11-20',async v=>{
 v.props.modelValue='';v.props.resetKey++;await flush();assert.equal(v.state.text,'');assert.equal(find(v.root,n=>n.props['aria-selected']===true),null);assert.deepEqual(v.updates,[]);
}));
test('External ISO model changes resynchronize displayed date',async()=>picker('',async v=>{v.props.modelValue='2026-12-01';await flush();assert.equal(v.state.text,'01/12/2026');assert.deepEqual(v.updates,[]);}));
test('Scoped stylesheet compiles; Headless panel uses deep selector from native anchor',()=>{
 const css=compileStyle({source:descriptor.styles[0].content,filename:filename.pathname,id:'data-v-date-test',scoped:true});assert.deepEqual(css.errors,[]);assert.match(css.code,/\.date-picker\[data-v-date-test\] \.date-panel/);
});


test('DATE to MONTH selects displayed month and returns focus to day without emit',async()=>picker('2026-11-20',async v=>{
 await v.state.setMode('MONTH');assert.equal(v.state.mode,'MONTH');
 assert.ok(find(v.root,n=>n.focused && n.props['aria-label']==='November 2026'));
 assert.equal(find(v.root,n=>n.type==='input' && n.props.type==='number'),null);
 await v.state.selectMonth(2);assert.equal(v.state.mode,'DATE');assert.equal(v.state.month,2);
 assert.ok(find(v.root,n=>n.focused && n.props['aria-label']==='20 Februari 2026'));
 assert.deepEqual(v.updates,[]);assert.equal(v.state.text,'20/11/2026');
}));
test('DATE to YEAR selects year preserving month without emit',async()=>picker('2026-11-20',async v=>{
 await v.state.setMode('YEAR');assert.equal(v.state.mode,'YEAR');
 assert.ok(find(v.root,n=>n.focused && n.props['aria-label']==='Tahun 2026'));
 await v.state.selectYear(2024);assert.equal(v.state.mode,'DATE');assert.equal(v.state.year,2024);assert.equal(v.state.month,11);assert.deepEqual(v.updates,[]);
}));
test('Year groups page by twelve and stay within supported range',async()=>picker('2026-11-20',async v=>{
 await v.state.setMode('YEAR');const start=v.state.yearStart;v.state.navigateHeader(1);assert.equal(v.state.yearStart,start+12);v.state.navigateHeader(-1);assert.equal(v.state.yearStart,start);
 v.state.yearStart=1000;v.state.navigateHeader(-1);assert.equal(v.state.yearStart,1000);
 v.state.yearStart=9988;v.state.navigateHeader(1);assert.equal(v.state.yearStart,9988);assert.deepEqual(v.updates,[]);
}));
test('Month-mode arrows browse years without changing committed date',async()=>picker('2026-11-20',async v=>{
 await v.state.setMode('MONTH');v.state.navigateHeader(1);assert.equal(v.state.year,2027);v.state.navigateHeader(-1);assert.equal(v.state.year,2026);assert.deepEqual(v.updates,[]);
}));
test('Browsing leap February commits only the final chosen day once',async()=>picker('2026-11-20',async v=>{
 await v.state.setMode('YEAR');await v.state.selectYear(2024);await v.state.setMode('MONTH');await v.state.selectMonth(2);assert.equal(v.state.count,29);assert.deepEqual(v.updates,[]);
 v.state.choose(29,()=>{});assert.deepEqual(v.updates,['2024-02-29']);
}));
for(const mode of ['MONTH','YEAR'])test(`${mode} grid supports arrows, Home/End and PageDown without selecting`,async()=>picker('2026-11-20',async v=>{
 await v.state.setMode(mode);
 for(const [key,index,target] of [['ArrowRight',0,1],['ArrowLeft',0,11],['ArrowDown',0,3],['ArrowUp',0,9],['Home',4,0],['End',4,11],['PageDown',0,0]]){
  let prevented=false;await v.state.choiceKey({key,preventDefault:()=>prevented=true},index);assert.equal(prevented,true);
  const label=mode==='MONTH'?`${v.state.months[target]} ${v.state.year}`:`Tahun ${v.state.yearStart+target}`;
  assert.ok(find(v.root,n=>n.focused&&n.props['aria-label']===label));
 }
 assert.deepEqual(v.updates,[]);
}));
test('Reopening calendar returns to committed date in DATE mode',async()=>picker('2026-11-20',async v=>{
 await v.state.setMode('YEAR');v.state.navigateHeader(1);v.state.openCalendar();assert.equal(v.state.mode,'DATE');assert.equal(v.state.year,2026);assert.equal(v.state.month,11);assert.deepEqual(v.updates,[]);
}));


test('Selected date style is blue, white and semibold; today-only marker excludes selection',()=>{
 const css=descriptor.styles[0].content;
 assert.match(css,/\.date-grid button\.selected[^}]+background: var\(--color-primary\); color: white; font-weight: 600; text-decoration: none/);
 assert.match(css,/\[aria-current="date"\]:not\(\.selected\)/);
 assert.match(descriptor.template.content,/role="row"/);assert.match(descriptor.template.content,/:aria-selected=/);
});
test('Today and committed selection can coincide with independent ARIA semantics',async()=>picker('',async v=>{
 v.props.modelValue=v.state.today;await flush();v.state.openCalendar();await flush();
 const selected=find(v.root,n=>n.props['aria-selected']===true);assert.ok(selected);assert.equal(selected.props['aria-current'],'date');
}));


test('Maximum disables future days with native disabled semantics and guards selection',async()=>picker('2024-02-20',async v=>{
 assert.equal(find(v.root,n=>n.props['aria-label']==='21 Februari 2024').props.disabled,false);
 assert.equal(find(v.root,n=>n.props['aria-label']==='22 Februari 2024').props.disabled,true);
 v.state.choose(22,()=>assert.fail('future date must not close'));assert.deepEqual(v.updates,[]);
 v.state.choose(21,()=>{});assert.deepEqual(v.updates,['2024-02-21']);
},false,'2024-02-21'));
test('MONTH maximum blocks future months and future-year navigation',async()=>picker('2024-02-20',async v=>{
 await v.state.setMode('MONTH');assert.equal(find(v.root,n=>n.props['aria-label']==='Maret 2024').props.disabled,true);
 assert.equal(v.state.nextDisabled,true);v.state.navigateHeader(1);assert.equal(v.state.year,2024);
 await v.state.selectMonth(3);assert.equal(v.state.month,2);assert.deepEqual(v.updates,[]);
 v.state.navigateHeader(-1);await Vue.nextTick();assert.equal(find(v.root,n=>n.props['aria-label']==='Desember 2023').props.disabled,false);
},false,'2024-02-21'));
test('YEAR mixed group disables future years; future-only group cannot be reached',async()=>picker('2024-02-20',async v=>{
 await v.state.setMode('YEAR');assert.equal(find(v.root,n=>n.props['aria-label']==='Tahun 2025').props.disabled,true);
 assert.equal(v.state.nextDisabled,true);const start=v.state.yearStart;v.state.navigateHeader(1);assert.equal(v.state.yearStart,start);
 await v.state.selectYear(2025);assert.equal(v.state.year,2024);assert.deepEqual(v.updates,[]);
},false,'2024-02-21'));
test('Keyboard cannot move day focus past maximum or page into future month',async()=>picker('2024-02-21',async v=>{
 for(const key of ['ArrowRight','ArrowDown','End','PageDown']){
 await v.state.dayKey({key,preventDefault(){}},21);
 assert.equal(v.state.month,2);assert.ok(find(v.root,n=>n.focused&&n.props['aria-label']==='21 Februari 2024'));
 }
 assert.deepEqual(v.updates,[]);
},false,'2024-02-21'));
test('Month/year grid keyboard clamps focus to last enabled period',async()=>picker('2024-02-20',async v=>{
 await v.state.setMode('MONTH');await v.state.choiceKey({key:'End',preventDefault(){}},1);
 assert.ok(find(v.root,n=>n.focused&&n.props['aria-label']==='Februari 2024'));
 await v.state.setMode('YEAR');await v.state.choiceKey({key:'End',preventDefault(){}},0);
 assert.ok(find(v.root,n=>n.focused&&n.props['aria-label']==='Tahun 2024'));assert.deepEqual(v.updates,[]);
},false,'2024-02-21'));
test('Future existing selection is preserved while opening clamps displayed calendar',async()=>picker('2024-12-31',async v=>{
 v.state.openCalendar();assert.equal(v.state.month,2);assert.equal(v.state.year,2024);assert.equal(v.props.modelValue,'2024-12-31');assert.deepEqual(v.updates,[]);
},false,'2024-02-21'));
test('Invalid explicit maximum fails closed; omitted maximum still permits future dates',async()=>{
 await picker('2024-02-20',async v=>{assert.equal(v.state.dayDisabled(1),true);v.state.choose(1,()=>assert.fail());assert.deepEqual(v.updates,[]);},false,'invalid');
 await picker('2099-12-20',async v=>{assert.equal(v.state.dayDisabled(31),false);});
});
