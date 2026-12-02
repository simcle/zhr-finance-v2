import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import * as Vue from 'vue';
import * as Router from 'vue-router';
import {createPinia} from 'pinia';
import {renderToString} from '@vue/server-renderer';
import {parse,compileScript,compileTemplate,compileStyle} from '@vue/compiler-sfc';
import {useAuthStore} from '../src/stores/auth.js';

// Render the real registered pages inside the real shell. Only history is
// replaced with memory history for SSR; no catalog/report/posting API is used.
const base=new URL('../src/',import.meta.url),components=new Map(),descriptors=new Map();
async function imported(source,from){
    if(source==='vue-router')return {...Router,createWebHistory:Router.createMemoryHistory};
    if(source.endsWith('.vue'))return {default:await component(new URL(source,from))};
    return import(source.startsWith('.')?new URL(source,from).href:source);
}
async function moduleBody(source,url){
    const imports={};const matches=[...source.matchAll(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm)];
    for(const m of matches)imports[m[2]]=await imported(m[2],url);
    const code=source.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm,(_m,b,s)=>{
        const binding=b.trim();return binding.startsWith('{')?`const ${binding.replace(/\bas\b/g,':')}=imports[${JSON.stringify(s)}];`:
            binding.startsWith('* as ')?`const ${binding.slice(5)}=imports[${JSON.stringify(s)}];`:`const ${binding}=imports[${JSON.stringify(s)}].default;`;
    }).replace('export default','return');
    return new Function('imports',code)(imports);
}
async function component(url){
    if(components.has(url.href))return components.get(url.href);
    const loading=(async()=>{
        const {descriptor,errors}=parse(fs.readFileSync(url,'utf8'));assert.deepEqual(errors,[]);descriptors.set(url.href,descriptor);
        const scope='data-v-layout-'+components.size,script=compileScript(descriptor,{id:scope});
        const result=await moduleBody(script.content,url),template=compileTemplate({source:descriptor.template.content,filename:fileURLToPath(url),id:scope,compilerOptions:{mode:'function',bindingMetadata:script.bindings}});
        assert.deepEqual(template.errors,[]);result.render=new Function('Vue',template.code)(Vue);result.__scopeId=scope;return result;
    })();components.set(url.href,loading);return loading;
}
const appComponent=await component(new URL('App.vue',base)),routerURL=new URL('router/index.js',base);
const routerSource=fs.readFileSync(routerURL,'utf8');
const expected=[['overview','/'],['physical-accounts','/accounts'],['financial-transactions','/transactions'],['financial-transaction-detail','/transactions/507f1f77bcf86cd799439011'],['cash-in','/cash-in'],['cash-out','/cash-out'],['book-transfer','/book-transfer'],['reallocation','/reallocation'],['allocation-settings','/allocation-settings'],['cash-flow-report','/reports/cash-flow'],['account-balance-report','/reports/account-balances'],['account-movement-report','/reports/account-movements'],['allocation-balance-report','/reports/allocation-balances'],['allocation-movement-report','/reports/allocation-movements'],['cash-out-summary-report','/reports/cash-out-summary']];
async function render(path,authenticated=true){
    const original=globalThis.fetch,requests=[],unexpected=[];
    globalThis.fetch=async(url,options={})=>{
        requests.push(url);const u=new URL(url,'http://layout.invalid');let data,status=200;
        if((options.method??'GET')!=='GET')unexpected.push(url);
        if(u.pathname==='/api/v1/accounts')data={items:[]};
        else if(u.pathname==='/api/v1/transactions')data={items:[],pagination:{limit:+u.searchParams.get('limit'),skip:+u.searchParams.get('skip'),hasMore:false,nextSkip:null}};
        else if(/^\/api\/v1\/transactions\/[a-f0-9]{24}(?:\/ledger)?$/.test(u.pathname)){status=404;data={error:{code:'NOT_FOUND',message:'Synthetic layout target absent'}};}
        else{unexpected.push(url);data={error:{code:'LAYOUT_NETWORK_FORBIDDEN'}};status=500;}
        return new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
    };
    try{
        const router=await moduleBody(routerSource,routerURL),app=Vue.createSSRApp(appComponent),pinia=createPinia();app.use(pinia);
        const auth=useAuthStore(pinia);auth.initialized=true;auth.user=authenticated?{id:'507f1f77bcf86cd799439012',email:'layout@example.test',role:'ADMIN',status:'ACTIVE'}:null;
        app.use(router);await router.push(path);await router.isReady();const context={},html=await renderToString(app,context);await new Promise(setImmediate);assert.deepEqual(unexpected,[]);
        return {router,html,context};
    }finally{globalThis.fetch=original;}
}
for(const[name,path]of expected)test('Actual authenticated route '+name+' renders one directly owned page root',async()=>{
    const{html,router}=await render(path);assert.equal(router.currentRoute.value.name,name);assert.match(html,/<main[^>]*class="shell-content p-5"/);
    assert.equal([...html.matchAll(/class="[^"]*\bshell-page\b[^"]*"/g)].length,1);
    assert.match(html,/<main\b[^>]*>\s*(?:<!--[^]*?-->)?\s*<(?:section|div)\b[^>]*class="[^"]*\bshell-page\b/);
    assert.equal(router.getRoutes().filter(r=>r.meta.requiresAuth).length,15);
});
test('The router inventory covers every authenticated page, with Login and redirect kept separate',async()=>{
    const{router}=await render('/');assert.deepEqual(router.getRoutes().filter(r=>r.meta.requiresAuth).map(r=>r.name).sort(),expected.map(([name])=>name).sort());
    const login=await render('/login',false);assert.doesNotMatch(login.html,/shell-content|shell-page|shell-sidebar/);assert.match(login.html,/login-page/);
    assert.equal((await render('/unregistered-layout-route')).router.currentRoute.value.name,'overview');
});
test('Overview remains the exact spacing reference; shell keeps its existing all-size gutters',()=>{
    const overview=descriptors.get(new URL('views/OverviewView.vue',base).href),app=descriptors.get(new URL('App.vue',base).href),tokens=fs.readFileSync(new URL('assets/main.css',base),'utf8');
    const root=overview.styles[0].content.match(/\.overview\s*\{([^}]+)\}/)[1];assert.match(root,/display:\s*grid/);assert.match(root,/gap:\s*var\(--space-5\)/);assert.doesNotMatch(root,/max-width|margin|padding/);assert.match(tokens,/--space-5:\s*20px/);
    assert.match(app.template.content,/<main class="shell-content p-5">/);assert.match(app.styles[0].content,/\.shell-content\s*\{\s*min-width:\s*0;\s*padding:\s*var\(--space-5\);?\s*\}/);
});
test('Shared CSS owns only routed outer dimensions; original internal styles and overlays retain their own rules',()=>{
    const app=descriptors.get(new URL('App.vue',base).href),css=app.styles[0].content,rule=css.match(/\.shell-content > :deep\(\.shell-page\)\s*\{([^}]+)\}/)[1];
    for(const declaration of ['width: 100%','max-width: none','min-width: 0','margin: 0','padding: 0','row-gap: var(--space-5)'])assert.ok(rule.includes(declaration));
    assert.doesNotMatch(rule,/display|overflow|position|height|column-gap|border|font|color/);assert.equal(css.match(/:deep\(\.shell-page\)/g).length,1);
    const compiled=compileStyle({source:css,filename:'App.vue',id:'data-v-layout-app',scoped:true});assert.deepEqual(compiled.errors,[]);assert.match(compiled.code,/\.shell-content\[data-v-layout-app\] > \s*\.shell-page/);
    const modal=descriptors.get(new URL('views/CashOutSummaryReportView.vue',base).href);assert.match(modal.template.content,/max-w-\[920px\]/);assert.match(modal.template.content,/max-h-\[85vh\]/);assert.match(modal.styles[0].content,/transaction-modal-body\{min-height:0;overflow-y:auto/);
    assert.doesNotMatch(css,/\.shell-page\s+\*|\.shell-page\s+:(?:deep|is)|DialogPanel|transaction-modal|backdrop|tooltip|app-select/);
    for(const descriptor of descriptors.values())for(const block of descriptor.styles)assert.deepEqual(compileStyle({source:block.content,filename:'layout-view.vue',id:'data-v-layout-page',scoped:block.scoped}).errors,[]);
});
test('Every routed page has one existing 20px section rhythm and no added grid/margin stacking',()=>{
    const imports=[...routerSource.matchAll(/import (\w+View) from '([^']+)'/g)].filter(m=>m[1]!=='LoginView');assert.equal(imports.length,15);
    for(const m of imports){const d=descriptors.get(new URL(m[2],routerURL).href),root=d.template.ast.children.find(n=>n.type===1),classes=root.props.find(p=>p.name==='class')?.value?.content??'';
        const grid=d.styles.some(s=>s.content.match(new RegExp('\\.'+classes.split(' ')[0]+'\\s*\\{[^}]*display:\\s*grid')));
        if(grid)assert.doesNotMatch(classes,/space-y-/);else assert.ok(classes.split(' ').includes('space-y-5'),m[1]);
        assert.doesNotMatch(classes,/(?:^|\s)(?:p|px|py|pt|pb|pl|pr)-/);assert.ok(!root.props.some(p=>p.name==='style'));
    }
});
