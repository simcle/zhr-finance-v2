import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { editRupiahInput, formatRupiahInput, parseRupiahPaste, rupiahCaret } from '../src/utils/rupiah-input.js';
import { normalizeCashInInput } from '../src/services/cash-in.js';
const input = amount => ({accountId:'507f1f77bcf86cd799439011',amount,transactionAt:'2026-11-20T03:30:00.000Z',description:'test',idempotencyKey:'123e4567-e89b-42d3-a456-426614174000'});
for(const [raw,display] of [['',''],['1000','1.000'],['10000','10.000'],['100000','100.000'],['1500000','1.500.000'],['9007199254740991','9.007.199.254.740.991']])test(`String-only formatting ${JSON.stringify(raw)}`,()=>assert.equal(formatRupiahInput(raw),display));
test('Leading zeros remain exact and existing positive amount validation rejects them',()=>{assert.equal(formatRupiahInput('0001'),'0.001');assert.throws(()=>normalizeCashInInput(input('0001')));});
for(const value of ['1,5','1.5','-1000','1e3','Rp1000','1..000','10.00',' 1000 '])test(`Reject malformed paste ${JSON.stringify(value)}`,()=>assert.equal(parseRupiahPaste(value),null));
test('Raw and grouped pastes have the same exact digits',()=>{assert.equal(parseRupiahPaste('1500000'),'1500000');assert.equal(parseRupiahPaste('1.500.000'),'1500000');});
test('Safe-integer maximum remains valid and larger values are never rounded or truncated',()=>{
 const max='9007199254740991',large='9007199254740992';assert.equal(normalizeCashInInput(input(max)).amount,Number.MAX_SAFE_INTEGER);
 assert.equal(parseRupiahPaste(formatRupiahInput(large)),large);assert.throws(()=>normalizeCashInInput(input(large)));
});
test('Backspace beside a separator deletes a digit and restores logical caret',()=>{assert.deepEqual(editRupiahInput('10000',3,3,'','backward'),{raw:'1000',display:'1.000',caret:1});});
test('Delete beside a separator deletes next digit',()=>{assert.deepEqual(editRupiahInput('12345',2,2,'','forward'),{raw:'1245',display:'1.245',caret:3});});
test('Middle insertion stays near edited digit rather than jumping to end',()=>{const edit=editRupiahInput('123456',2,2,'9');assert.equal(edit.raw,'1293456');assert.equal(edit.display,'1.293.456');assert.equal(edit.caret,4);assert.ok(edit.caret<edit.display.length);});
test('Selected digits can be replaced or cut without losing other digits',()=>{assert.equal(editRupiahInput('123456',1,5,'9').raw,'1956');assert.equal(editRupiahInput('123456',0,7,'','delete').raw,'');});
test('Invalid typed insertion leaves original intent untouched',()=>{assert.equal(editRupiahInput('1000',1,1,'.'),null);assert.equal(editRupiahInput('1000',1,1,'-'),null);});

const filename=new URL('../src/components/ui/AppRupiahInput.vue',import.meta.url);
const {descriptor,errors}=parse(readFileSync(filename,'utf8'));assert.deepEqual(errors,[]);
const script=compileScript(descriptor,{id:'rupiah-test'});
const code=script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>`const ${b}=imports[${JSON.stringify(s)}];`).replace('export default','return');
function control(raw='10000',disabled=false){
 const props=Vue.reactive({modelValue:raw,disabled}),values=[];
 const component=new Function('imports',code)({vue:Vue,'../../utils/rupiah-input.js':{editRupiahInput,formatRupiahInput,parseRupiahPaste,rupiahCaret}});
 const state=component.setup(props,{expose(){},emit:(_event,value)=>{values.push(value);props.modelValue=value;}});
 const element={value:formatRupiahInput(raw),selectionStart:3,selectionEnd:3,isConnected:true,setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}};
 return{state,props,values,element};
}
test('Actual beforeinput handler preserves caret after Vue flush',async()=>{const c=control();let prevented=false;c.state.beforeInput({inputType:'insertText',data:'2',target:c.element,preventDefault(){prevented=true;}});await Vue.nextTick();assert.equal(prevented,true);assert.equal(c.values[0],'102000');assert.equal(c.element.value,'102.000');assert.equal(c.element.selectionStart,3);});
test('Actual paste handler replaces selection with parsed integer digits',async()=>{const c=control();c.element.selectionStart=0;c.element.selectionEnd=6;c.state.paste({target:c.element,clipboardData:{getData:()=> '1.500.000'},preventDefault(){}});await Vue.nextTick();assert.deepEqual(c.values,['1500000']);assert.equal(c.element.value,'1.500.000');});
test('Invalid paste and disabled input do not emit',()=>{const c=control();c.state.paste({target:c.element,clipboardData:{getData:()=>'-1.000'},preventDefault(){}});assert.deepEqual(c.values,[]);c.props.disabled=true;c.state.beforeInput({inputType:'insertText',data:'2',target:c.element});assert.deepEqual(c.values,[]);});
test('Input fallback reconciles undo/redo without accepting malformed financial values',async()=>{const c=control();c.element.value='1.000';c.element.selectionStart=2;c.state.fallback({target:c.element});await Vue.nextTick();assert.equal(c.values.at(-1),'1000');c.element.value='1,5';c.state.fallback({target:c.element});assert.equal(c.values.length,1);assert.equal(c.element.value,'1.000');});
test('Component stays a text input with numeric keyboard and compiles',()=>{assert.match(descriptor.template.content,/type="text" inputmode="numeric"/);assert.deepEqual(compileTemplate({source:descriptor.template.content,filename:filename.pathname,id:'rupiah-test',compilerOptions:{bindingMetadata:script.bindings}}).errors,[]);});
