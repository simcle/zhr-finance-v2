import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {parse,compileScript,compileTemplate} from '@vue/compiler-sfc';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://127.0.0.1/'});
for(const name of ['window','document','HTMLElement','Element','Node','SVGElement','HTMLIFrameElement','HTMLButtonElement','HTMLInputElement','HTMLSelectElement','HTMLTextAreaElement','MutationObserver','Event','MouseEvent','KeyboardEvent','FocusEvent','sessionStorage','getComputedStyle'])Object.defineProperty(globalThis,name,{configurable:true,value:name==='getComputedStyle'?dom.window[name].bind(dom.window):dom.window[name]});
globalThis.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};
globalThis.requestAnimationFrame=callback=>setTimeout(callback,0);globalThis.cancelAnimationFrame=clearTimeout;
HTMLElement.prototype.scrollIntoView=function(){};
export const Vue=await import('vue'),Headless=await import('@headlessui/vue');
export function compile(file,imports){
 const {descriptor}=parse(readFileSync(new URL(file,import.meta.url),'utf8'));const script=compileScript(descriptor,{id:file});
 const code=script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>`const ${b.replace(/\bas\b/g,':')} = imports[${JSON.stringify(s)}]${b.trim().startsWith('{')?'':'.default'};`).replace('export default','return');
 const component=new Function('imports',code)(imports),template=compileTemplate({source:descriptor.template.content,filename:file,id:file,compilerOptions:{mode:'function',bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);component.render=new Function('Vue',template.code)(Vue);
 for(const block of descriptor.styles){const style=document.createElement('style');style.textContent=block.content;document.head.append(style);}return component;
}
export const settle=async()=>{await Vue.nextTick();await new Promise(resolve=>setTimeout(resolve,25));await Vue.nextTick();};
export const button=label=>[...document.querySelectorAll('button')].find(node=>node.textContent.trim()===label);
export async function fill(selector,value){const field=document.querySelector(selector);assert.ok(field,selector);field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));await settle();}
