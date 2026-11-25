import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import { wibLocalToUtcIso } from '../src/utils/cash-in-wib.js';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
const filename = new URL('../src/components/ui/AppDateTimePicker.vue', import.meta.url);
const {descriptor,errors}=parse(readFileSync(filename,'utf8'));assert.deepEqual(errors,[]);
const script=compileScript(descriptor,{id:'date-test'});
const template=compileTemplate({source:descriptor.template.content,filename:filename.pathname,id:'date-test',compilerOptions:{mode:'function',bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);
const code=script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>`const ${b} = imports[${JSON.stringify(s)}];`).replace('export default','return');
function hostNode(type, text = '') {
    return { get options() { return this.children.filter(child => child.type === 'option'); }, focus() { this.focused = true; }, type, tagName: type.toUpperCase(), text, children: [], parent: null, props: {}, listeners: {},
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
    patchProp(node, key, _old, value) { node.props[key] = value; if (key === 'value') node.value = value; }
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
 const component=new Function('imports',code)({vue:Vue,'@headlessui/vue':{Popover,PopoverButton,PopoverPanel},'lucide-vue-next':{CalendarDays:icon,ChevronLeft:icon,ChevronRight:icon},'../../utils/cash-in-wib.js':{wibLocalToUtcIso}});
 component.render=new Function('Vue',template.code)(Vue);
 const props=Vue.reactive({modelValue:value,id:'test-date',label:'Posting From',disabled,maxDate,resetKey:0});
 const parent={setup:()=>()=>Vue.h(component,{...props,'onUpdate:modelValue':v=>updates.push(v),'onValidity-change':v=>validity.push(v)})};
 const root=hostNode('root');renderer.render(Vue.h(parent),root);await flush();
 const state=root._vnode.component.subTree.component.setupState;
 try{await run({state,root,props,updates,validity,closes,text:()=>content(root)});}finally{renderer.render(null,root);}
}

test('Unified trigger shows dd/MM/yyyy, HH.mm with no editable trigger',async()=>picker('2026-11-25T11:00',async v=>{
 assert.equal(v.state.displayDateTime(v.props.modelValue),'25/11/2026, 11.00');
 assert.equal(find(v.root,n=>n.type==='input'),null);
 const trigger=find(v.root,n=>n.props['aria-label']==='Posting From: 25/11/2026, 11.00');assert.ok(trigger);assert.equal(trigger.type,'button');
}));
test('Opening initializes date, hour and minute without emitting',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();assert.equal(v.state.draftDate,'2026-11-25');assert.equal(v.state.hour,'11');assert.equal(v.state.minute,'23');assert.deepEqual(v.updates,[]);
}));
test('Date-only selection preserves existing time and waits for confirmation',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();v.state.choose(20);assert.equal(v.state.draftDate,'2026-11-20');assert.equal(v.state.hour,'11');assert.equal(v.state.minute,'23');assert.deepEqual(v.updates,[]);assert.deepEqual(v.closes,[]);
}));
test('Time-only change preserves date; confirmation atomically applies both and closes',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();v.state.hour='18';v.state.minute='45';assert.equal(v.state.draftDate,'2026-11-25');assert.deepEqual(v.updates,[]);
 v.state.applyDateTime(target=>v.closes.push(target));assert.deepEqual(v.updates,['2026-11-25T18:45']);assert.ok(v.closes[0]);
 assert.equal(wibLocalToUtcIso(v.updates[0]),'2026-11-25T11:45:00.000Z');
}));
test('Month/year browsing does not commit or close',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();await v.state.setMode('YEAR');await v.state.selectYear(2024);await v.state.setMode('MONTH');await v.state.selectMonth(2);
 assert.equal(v.state.count,29);assert.equal(v.state.draftDate,'2026-11-25');assert.equal(v.state.hour,'11');assert.deepEqual(v.updates,[]);
 v.state.choose(29);assert.equal(v.state.draftDate,'2024-02-29');assert.deepEqual(v.updates,[]);
}));
test('Cancellation followed by reopening discards uncommitted changes',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();v.state.choose(1);v.state.hour='00';v.state.minute='01';
 // Escape/outside click are owned by Headless UI; neither emits a parent change.
 assert.deepEqual(v.updates,[]);assert.equal(v.props.modelValue,'2026-11-25T11:23');
 v.state.openCalendar();assert.equal(v.state.draftDate,'2026-11-25');assert.equal(v.state.hour,'11');assert.equal(v.state.minute,'23');
}));
for(const [date,hour,minute] of [['2026-02-30','12','00'],['2026-11-25','24','00'],['2026-11-25','12','60']])test(`Invalid temporal draft ${date} ${hour}:${minute} is rejected`,async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();v.state.draftDate=date;v.state.hour=hour;v.state.minute=minute;v.state.applyDateTime(()=>assert.fail());assert.deepEqual(v.updates,[]);assert.ok(v.state.draftError);
}));
test('Empty value requires explicit date and does not invent parent value',async()=>picker('',async v=>{
 v.state.openCalendar();assert.equal(v.state.draftDate,'');v.state.applyDateTime(()=>assert.fail());assert.deepEqual(v.updates,[]);
}));
test('Disabled picker cannot select or apply',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();v.state.choose(1);v.state.applyDateTime(()=>assert.fail());assert.deepEqual(v.updates,[]);
},true));
test('Hours and minutes enumerate exact 24-hour ranges',async()=>picker('',async v=>{assert.equal(v.state.hours.length,24);assert.equal(v.state.hours[0],'00');assert.equal(v.state.hours.at(-1),'23');assert.equal(v.state.minutes.length,60);assert.equal(v.state.minutes.at(-1),'59');}));
test('External parent update reinitializes draft without emitting',async()=>picker('2026-11-25T11:23',async v=>{
 v.props.modelValue='2027-01-02T03:04';await flush();assert.equal(v.state.draftDate,'2027-01-02');assert.equal(v.state.hour,'03');assert.equal(v.state.minute,'04');assert.deepEqual(v.updates,[]);
}));
test('No invented future restriction and no interception of Escape/Tab',async()=>picker('2099-12-25T11:23',async v=>{
 v.state.openCalendar();assert.equal(v.state.dayDisabled(25),false);
 for(const key of ['Escape','Tab'])await v.state.dayKey({key,preventDefault:()=>assert.fail()},1);
}));
test('Scoped unified popover stylesheet compiles',()=>{const css=compileStyle({source:descriptor.styles[0].content,filename:filename.pathname,id:'data-v-datetime-test',scoped:true});assert.deepEqual(css.errors,[]);assert.match(css.code,/\.date-picker\[data-v-datetime-test\] \.date-panel/);} );


test('Day keyboard moves calendar focus without committing time or date',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();await flush();await v.state.dayKey({key:'ArrowRight',preventDefault(){}},25);
 assert.ok(find(v.root,n=>n.focused && n.props['aria-label']==='26 November 2026'));
 assert.equal(v.state.draftDate,'2026-11-25');assert.equal(v.state.hour,'11');assert.deepEqual(v.updates,[]);
}));

test('Horizontal popover contains one time-control pair and one confirmation action',async()=>picker('2026-11-25T11:23',async v=>{
 const collect=(node,predicate)=>[...(predicate(node)?[node]:[]),...node.children.flatMap(child=>collect(child,predicate))];
 assert.equal(collect(v.root,n=>n.type==='select').length,0);assert.equal(collect(v.root,n=>n.props['aria-haspopup']==='listbox').length,2);
 assert.equal(collect(v.root,n=>n.type==='button'&&content(n)==='Gunakan').length,1);
 assert.equal(collect(v.root,n=>n.props['aria-label']==='Waktu WIB').length,1);
}));
for(const [viewport,left,expected] of [[1440,500,0],[1024,700,-242],[768,275,-73],[375,20,-4],[1024,5,11]])test(`Popover horizontal position fits viewport ${viewport} at ${left}`,async()=>picker('2026-11-25T11:23',async v=>{
 v.state.anchor={getBoundingClientRect:()=>({left}),ownerDocument:{documentElement:{clientWidth:viewport}}};
 v.state.positionPanel();assert.equal(v.state.panelLeft,expected);
 const actualLeft=left+v.state.panelLeft,width=Math.min(550,viewport-32);
 assert.ok(actualLeft>=16);assert.ok(actualLeft+width<=viewport-16);assert.deepEqual(v.updates,[]);
}));


function timeKey(key){return {key,preventDefault(){},stopPropagation(){}};}
test('Custom hour list opens, selects valid value and closes without parent commit',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();await v.state.toggleSegment('hour');assert.equal(v.state.activeSegment,'hour');
 assert.ok(find(v.root,n=>n.props.role==='listbox'&&n.props['aria-label']==='Pilih jam'));
 await v.state.commitSegment('18');assert.equal(v.state.hour,'18');assert.equal(v.state.minute,'23');assert.equal(v.state.activeSegment,'');assert.deepEqual(v.updates,[]);
}));
test('Minute numeric entry and Enter update only local draft',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();await v.state.toggleSegment('minute');await v.state.segmentKey(timeKey('5'),'minute');await v.state.segmentKey(timeKey('9'),'minute');
 assert.equal(v.state.minute,'23');await v.state.segmentKey(timeKey('Enter'),'minute');assert.equal(v.state.minute,'59');assert.equal(v.state.draftDate,'2026-11-25');assert.deepEqual(v.updates,[]);
}));
for(const [segment,keys] of [['hour',['2','4']],['minute',['6','0']]])test(`Invalid ${segment} keyboard entry is rejected without normalization`,async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();await v.state.toggleSegment(segment);for(const key of keys)await v.state.segmentKey(timeKey(key),segment);
 assert.ok(v.state.timeError);await v.state.segmentKey(timeKey('Enter'),segment);assert.equal(v.state.activeSegment,segment);
 v.state.applyDateTime(()=>assert.fail('invalid draft must not apply'));assert.deepEqual(v.updates,[]);assert.equal(v.state.hour,'11');assert.equal(v.state.minute,'23');
}));
test('Time arrows clamp at valid bounds; Escape closes list and preserves draft',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();await v.state.toggleSegment('hour');await v.state.segmentKey(timeKey('End'),'hour');await v.state.segmentKey(timeKey('ArrowDown'),'hour');assert.equal(v.state.timeIndex,23);
 await v.state.segmentKey(timeKey('Home'),'hour');await v.state.segmentKey(timeKey('ArrowUp'),'hour');assert.equal(v.state.timeIndex,0);
 let stopped=false;await v.state.segmentKey({key:'Escape',preventDefault(){},stopPropagation(){stopped=true;}},'hour');assert.equal(stopped,true);assert.equal(v.state.activeSegment,'');assert.equal(v.state.hour,'11');assert.deepEqual(v.updates,[]);
}));
test('Malformed direct segment values never change draft',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();await v.state.toggleSegment('hour');for(const value of ['24','-1','1.5','1','abc'])await v.state.commitSegment(value);assert.equal(v.state.hour,'11');assert.deepEqual(v.updates,[]);
}));
test('Selected custom time commits once only through Gunakan and reopening cancels draft edits',async()=>picker('2026-11-25T11:23',async v=>{
 v.state.openCalendar();await v.state.toggleSegment('hour');await v.state.commitSegment('18');assert.deepEqual(v.updates,[]);
 v.state.openCalendar();assert.equal(v.state.hour,'11');await v.state.toggleSegment('minute');await v.state.commitSegment('32');
 v.state.applyDateTime(()=>{});assert.deepEqual(v.updates,['2026-11-25T11:32']);
}));
