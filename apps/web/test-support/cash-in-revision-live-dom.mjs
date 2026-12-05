// Explicit synthetic mounted Vue -> real HTTP -> isolated MongoDB verification.
// This is not a browser visual test and is never discovered by npm test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Vue,Headless,compile,settle,button,fill} from './cash-in-revision-dom.mjs';
import * as client from '../src/services/cash-in-revision.js';
import * as recovery from '../src/services/cash-in-revision-recovery.js';
import * as editing from '../src/utils/rupiah-input.js';
import * as api from '../src/services/api.js';
import * as reads from '../src/services/financial-transactions.js';
import * as money from '../src/utils/money.js';
import * as history from '../src/utils/transaction-history.js';
import * as details from '../src/utils/transaction-detail.js';
import * as Icons from 'lucide-vue-next';
const name=process.env.ZHR_TR05_TEST_DATABASE;
if(process.env.NODE_ENV!=='test'||!/^zhr_tr05_test_[a-f0-9]{32}$/.test(name??'')||process.env.ZHR_TR05_WRITE_APPROVAL!==name)throw Error('Explicit owned TR05 fixture approval required');
const folder=path.resolve(import.meta.dirname,'../../../infra/m033b/.local',name);
const stat=await fs.lstat(path.join(folder,'browser.json'));
assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.uid===process.getuid()&&(stat.mode&0o777)===0o600);
const manifest=JSON.parse(await fs.readFile(path.join(folder,'browser.json'),'utf8'));
assert.equal(manifest.name,name);assert.equal(manifest.productionAccess,false);assert.deepEqual(manifest.origins,['http://127.0.0.1:4178','http://127.0.0.1:4179']);process.kill(manifest.pid,0);
const nativeFetch=globalThis.fetch,traffic=[],passed=[];
let origin,cookie,app,auth,route;
const waitFor=async(predicate)=>{for(let n=0;n<200;n++){await settle();if(predicate())return;}throw Error('Mounted state did not become available');};
async function login(port=4178,role='ADMIN'){
    origin='http://127.0.0.1:'+port;
    const response=await nativeFetch(origin+'/api/v1/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:role==='ADMIN'?'admin@tr05.example.invalid':'viewer@tr05.example.invalid',password:'Synthetic-TR05-Only-123!'})});
    assert.equal(response.status,200);cookie=response.headers.get('set-cookie').split(';')[0];
    const me=await nativeFetch(origin+'/api/v1/auth/me',{headers:{cookie}});assert.equal(me.status,200);const data=await me.json();
    auth=Vue.reactive({isAuthenticated:true,user:data.user,sessionEpoch:1,invalidateSession(){this.sessionEpoch++;this.isAuthenticated=false;this.user=null;}});
}
globalThis.fetch=async(url,options={})=>{
    assert.ok(typeof url==='string'&&url.startsWith('/api/v1/'));
    traffic.push({origin,path:url,method:options.method??'GET',...(options.body?{body:JSON.parse(options.body)}:{})});
    return nativeFetch(origin+url,{...options,headers:{...options.headers,cookie,origin}});
};
const input=compile('../src/components/ui/AppRupiahInput.vue',{vue:Vue,'../../utils/rupiah-input.js':editing});
function mount(id){
    route=Vue.reactive({params:{id},fullPath:'/transactions/'+id});
    const router={replace:async()=>{}};
    const actions=compile('../src/components/transactions/CashInRevisionActions.vue',{vue:Vue,'@headlessui/vue':Headless,'vue-router':{useRoute:()=>route,useRouter:()=>router},'../../stores/auth.js':{useAuthStore:()=>auth},'../ui/AppRupiahInput.vue':{default:input},'../../services/api.js':api,'../../services/cash-in-revision.js':client,'../../services/cash-in-revision-recovery.js':recovery,'../../utils/money.js':money,'../../utils/transaction-history.js':history});
    const page=compile('../src/views/FinancialTransactionDetailView.vue',{vue:Vue,'lucide-vue-next':Icons,'vue-router':{useRoute:()=>route,useRouter:()=>router},'../stores/auth.js':{useAuthStore:()=>auth},'../services/api.js':api,'../services/financial-transactions.js':reads,'../components/transactions/CashInRevisionActions.vue':{default:actions},'../components/transactions/CashOutRevisionActions.vue':{default:{setup:()=>()=>null}},'../utils/money.js':money,'../utils/transaction-history.js':history,'../utils/transaction-detail.js':details});
    const root=document.createElement('div');root.id='live-root';document.body.append(root);app=Vue.createApp(page);
    app.component('RouterLink',{props:['to'],setup:(props,{slots})=>()=>Vue.h('a',{href:'/transactions/'+(props.to.params?.id??''),onClick:event=>{if(!props.to.params?.id)return;event.preventDefault();route.params.id=props.to.params.id;route.fullPath='/transactions/'+props.to.params.id;}},slots.default?.())});app.mount(root);
}
async function unmount(){app?.unmount();document.getElementById('live-root')?.remove();await settle();}
async function correct(id,reason){
    mount(id);await waitFor(()=>!!button('Correct Transaction'));
    button('Correct Transaction').click();await settle();await fill('#revision-amount','90000');await fill('#revision-reason',reason);button('Tinjau dampak').click();await waitFor(()=>!!button('Konfirmasi correction'));
    assert.ok(document.body.textContent.includes('Rp90.000'));assert.ok(document.body.textContent.includes('-Rp10.000'));
    button('Konfirmasi correction').click();
}
test('TR05 mounted frontend against fingerprint-verified isolated real backend',async t=>{
    let failed=false;
    async function check(label,run){await t.test(label,async()=>{try{await run();passed.push(label);}catch(error){failed=true;throw error;}});if(failed)throw Error('Stopped after live mounted failure; no successful evidence recorded');}
    try{
        await login();sessionStorage.clear();
        await check('Original Detail, authoritative preview, explicit atomic correction and refreshed CORRECTED state',async()=>{
            await correct(manifest.sources.CORRECT,'Live mounted correction');
            await waitFor(()=>!!document.querySelector('.revision-receipt')&&document.body.textContent.includes('CORRECTED'));
            const commits=traffic.filter(row=>row.method==='POST'&&row.path.endsWith('/correction'));assert.equal(commits.length,1);assert.equal(commits[0].body.correctedAmount,90000);
        });
        await check('Linked replacement navigation and full reversal retain correct child eligibility',async()=>{
            const link=[...document.querySelectorAll('.revision-receipt a')].at(-1);assert.ok(link);link.click();await waitFor(()=>!!button('Reverse Transaction'));
            button('Reverse Transaction').click();await settle();assert.equal(document.querySelector('#revision-amount'),null);await fill('#revision-reason','Reverse linked replacement');button('Tinjau dampak').click();await waitFor(()=>!!button('Konfirmasi full reversal'));button('Konfirmasi full reversal').click();await waitFor(()=>!!document.querySelector('.revision-receipt')&&document.body.textContent.includes('REVERSED'));
        });
        await unmount();
        await check('Full reversal of independent eligible synthetic Cash In succeeds',async()=>{
            mount(manifest.sources.REVERSE);await waitFor(()=>!!button('Reverse Transaction'));button('Reverse Transaction').click();await settle();await fill('#revision-reason','Full synthetic reversal');button('Tinjau dampak').click();await waitFor(()=>!!button('Konfirmasi full reversal'));button('Konfirmasi full reversal').click();await waitFor(()=>!!document.querySelector('.revision-receipt')&&document.body.textContent.includes('REVERSED'));
        });
        await unmount();
        await check('Insufficient physical balance is rejected during preview without a commit',async()=>{
            const before=traffic.filter(row=>row.method==='POST'&&!row.path.endsWith('/preview')).length;
            mount(manifest.sources.INSUFFICIENT);await waitFor(()=>!!button('Reverse Transaction'));button('Reverse Transaction').click();await settle();await fill('#revision-reason','Insufficient synthetic source');button('Tinjau dampak').click();await waitFor(()=>document.body.textContent.includes('tidak mencukupi'));assert.equal(button('Konfirmasi full reversal'),undefined);assert.equal(traffic.filter(row=>row.method==='POST'&&!row.path.endsWith('/preview')).length,before);
        });
        await unmount();
        await check('Lost response after real commit preserves exact intent across remount and retries as replay',async()=>{
            await correct(manifest.sources.UNKNOWN,'Live deterministic lost commit response');await waitFor(()=>!!button('Retry percobaan yang sama'));assert.equal(button('Correct Transaction'),undefined);
            await unmount();mount(manifest.sources.UNKNOWN);await waitFor(()=>!!button('Retry percobaan yang sama')&&!button('Retry percobaan yang sama').disabled);
            button('Retry percobaan yang sama').click();await waitFor(()=>document.body.textContent.includes('idempotent replay'));
            const commits=traffic.filter(row=>row.path===`/api/v1/transactions/${manifest.sources.UNKNOWN}/correction`);assert.equal(commits.length,2);assert.deepEqual(commits[0].body,commits[1].body);
            assert.ok(document.body.textContent.includes('tidak menambah pergerakan dana'));
        });
        await unmount();
        await check('Disabled writer preserves existing detail reads and excludes both actions',async()=>{
            await login(4179);mount(manifest.sources.INSUFFICIENT);await waitFor(()=>document.body.textContent.includes('Transaction Information'));
            assert.equal(button('Correct Transaction'),undefined);assert.equal(button('Reverse Transaction'),undefined);assert.ok(document.body.textContent.includes('Revisi transaksi belum tersedia'));
        });
        await unmount();
        await check('Actual authenticated VIEWER receives detail but no revision actions or pending ADMIN intent',async()=>{
            await login(4178,'VIEWER');mount(manifest.sources.INSUFFICIENT);await waitFor(()=>document.body.textContent.includes('Transaction Information'));assert.equal(button('Correct Transaction'),undefined);assert.equal(button('Reverse Transaction'),undefined);assert.equal(document.querySelector('.revision-warning'),null);
        });
        await fs.writeFile(path.join(folder,'live-dom.json'),JSON.stringify({name,passed:passed.length,tests:passed,requests:traffic,realHttp:true,realMongo:true,browserVisual:false,productionAccess:false},null,2),{mode:0o600});
    } finally{await unmount();globalThis.fetch=nativeFetch;}
});
