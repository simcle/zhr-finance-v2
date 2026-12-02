import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import * as Icons from 'lucide-vue-next';
import { renderToString } from '@vue/server-renderer';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
import { canReadAllocationSettings } from '../src/services/allocation-settings-access.js';

const source = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');
const { descriptor, errors } = parse(source);
assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: 'shell-test' });
const template = compileTemplate({ source: descriptor.template.content, filename: 'App.vue', id: 'shell-test', compilerOptions: { mode: 'function', bindingMetadata: script.bindings } });
assert.deepEqual(template.errors, []);
const code = script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm, (_m, bindings, source) => `const ${bindings} = imports[${JSON.stringify(source)}];`).replace('export default', 'return');
function shell({role = 'ADMIN', route = {name:'overview',path:'/',meta:{requiresAuth:true}}, logout = async () => {}, navigate = async () => {}} = {}) {
 const auth = { isAuthenticated:true, user:{email:'finance@example.test',role},canManageAccounts:['ADMIN','FINANCE'].includes(role),logout };
 const component = new Function('imports', code)({vue:Vue,'lucide-vue-next':Icons,'./services/allocation-settings-access.js':{canReadAllocationSettings},'./stores/auth.js':{useAuthStore:()=>auth},'vue-router':{
  useRoute:()=>route,useRouter:()=>({replace:navigate}),
  RouterView:{setup:()=>()=>Vue.h('div',{'data-page':true},'Page content')},
  RouterLink:{props:['to'],setup:(p,{slots})=>()=>Vue.h('a',{href:p.to},slots.default?.())}
 }});
 component.render = new Function('Vue', template.code)(Vue);
 return {component,auth};
}
const destinations = ['/', '/accounts', '/transactions', '/cash-in', '/cash-out', '/reallocation', '/book-transfer', '/reports/cash-flow', '/reports/account-balances', '/reports/account-movements', '/reports/allocation-balances', '/reports/allocation-movements', '/reports/cash-out-summary', '/allocation-settings'];
for(const role of ['ADMIN','FINANCE','VIEWER']) test(`Shell ${role} retains menu order and role-based visibility`,async()=>{
 const {component}=shell({role}); const html=await renderToString(Vue.createSSRApp(component));
 const links=[...html.matchAll(/href="([^"]+)"/g)].map(m=>m[1]);
 assert.deepEqual(links,role==='VIEWER'?destinations.slice(0,3):destinations);
 assert.match(html,/ZHR FINANCE/);assert.match(html,/ZHR Finance V2/);assert.match(html,/finance@example.test/);assert.match(html,new RegExp(role));
});
for(const [name,path,href] of [['cash-out-summary-report','/reports/cash-out-summary','/reports/cash-out-summary'],['allocation-movement-report','/reports/allocation-movements','/reports/allocation-movements'],['allocation-balance-report','/reports/allocation-balances','/reports/allocation-balances'],['account-movement-report','/reports/account-movements','/reports/account-movements'],['account-balance-report','/reports/account-balances','/reports/account-balances'],['overview','/','/'],['physical-accounts','/accounts','/accounts'],['cash-in','/cash-in','/cash-in'],['cash-out','/cash-out','/cash-out'],['reallocation','/reallocation','/reallocation'],['book-transfer','/book-transfer','/book-transfer'],['allocation-settings','/allocation-settings','/allocation-settings']]) test(`Shell marks ${name} current`,async()=>{
 const {component}=shell({route:{name,path,meta:{requiresAuth:true}}});const html=await renderToString(Vue.createSSRApp(component));
 const anchor=[...html.matchAll(/<a\b[^>]*>/g)].map(m=>m[0]).find(s=>s.includes(`href="${href}"`));
 assert.match(anchor,/aria-current="page"/);
 assert.equal((html.match(/aria-current="page"/g)??[]).length,1);
});
test('Transaction detail keeps history menu highlighted as current location',async()=>{
 const {component}=shell({route:{name:'financial-transaction-detail',path:'/transactions/example',meta:{requiresAuth:true}}});
 const html=await renderToString(Vue.createSSRApp(component));
 assert.match(html,/<a[^>]*href="\/transactions"[^>]*aria-current="location"/);
});
test('Unauthenticated page excludes shell and logout',async()=>{
 const {component}=shell({route:{name:'login',path:'/login',meta:{requiresAuth:false}}});
 const html=await renderToString(Vue.createSSRApp(component));assert.doesNotMatch(html,/<aside|Logout|finance@example/);assert.match(html,/Page content/);
});
test('Logout prevents concurrent submission and navigates only after completion',async()=>{
 let finish;const calls=[];const {component}=shell({logout:()=>{calls.push('logout');return new Promise(resolve=>finish=resolve);},navigate:async target=>calls.push(target)});
 const state=component.setup({}, {expose(){}});const first=state.handleLogout();await state.handleLogout();
 assert.deepEqual(calls,['logout']);assert.equal(state.loggingOut.value,true);
 finish();await first;assert.deepEqual(calls,['logout',{name:'login'}]);assert.equal(state.loggingOut.value,false);
});
for(const failure of ['logout','navigation'])test(`Logout ${failure} failure retains visible error and releases busy state`,async()=>{
 const calls=[];const {component}=shell({logout:async()=>{calls.push('logout');if(failure==='logout')throw Error('offline');},navigate:async()=>{calls.push('navigation');throw Error('navigation');}});
 const state=component.setup({}, {expose(){}});await state.handleLogout();assert.equal(state.loggingOut.value,false);assert.match(state.logoutError.value,/Logout gagal/);assert.deepEqual(calls,failure==='logout'?['logout']:['logout','navigation']);
});
test('Desktop-only shell CSS compiles and provides scrolling and keyboard focus',()=>{
 const css=descriptor.styles[0];assert.equal(css.scoped,true);
 assert.deepEqual(compileStyle({source:css.content,filename:'App.vue',id:'data-v-shell-test',scoped:true}).errors,[]);
 assert.match(css.content,/@media \(min-width: 768px\)/);
 assert.match(css.content,/overflow-y: auto/);assert.match(css.content,/min-height: 0/);
 assert.match(css.content,/:focus-visible/);assert.match(css.content,/var\(--sidebar-width\)/);
});
test('Authenticated shell forwards its shared layout class only to the existing routed page',async()=>{
 const {component}=shell();const html=await renderToString(Vue.createSSRApp(component));
 assert.equal([...html.matchAll(/class="[^"]*\bshell-page\b[^"]*"/g)].length,1);assert.match(html,/<div[^>]*data-page[^>]*class="shell-page"/);assert.match(html,/<main class="shell-content p-5"/);
 const {component:login}=shell({route:{name:'login',path:'/login',meta:{requiresAuth:false}}});assert.doesNotMatch(await renderToString(Vue.createSSRApp(login)),/shell-page/);
});
