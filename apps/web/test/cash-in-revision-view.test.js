import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ApiError} from '../src/services/api.js';
import * as client from '../src/services/cash-in-revision.js';
import * as recovery from '../src/services/cash-in-revision-recovery.js';
import * as editing from '../src/utils/rupiah-input.js';
import * as money from '../src/utils/money.js';
import * as history from '../src/utils/transaction-history.js';
import {ids,user,transaction,intent,preview,receipt} from '../test-support/cash-in-revision-fixture.js';
import {Vue, Headless, compile, settle, button, fill} from '../test-support/cash-in-revision-dom.mjs';
const input=compile('../src/components/ui/AppRupiahInput.vue',{vue:Vue,'../../utils/rupiah-input.js':editing});
async function mount(options,run){
 sessionStorage.clear();const requests=[],posts=[],emits=[],nav=[];
 const auth=Vue.reactive({isAuthenticated:true,sessionEpoch:1,user:{...user,...options.user},invalidateSession(){this.sessionEpoch++;this.isAuthenticated=false;this.user=null;}});
 const props=Vue.reactive({transaction:{...transaction,...options.transaction},available:options.available??true,accountLabel:'CASH — Synthetic cash'});
 const component=compile('../src/components/transactions/CashInRevisionActions.vue',{
  vue:Vue,'@headlessui/vue':Headless,'vue-router':{useRoute:()=>({fullPath:'/transactions/'+ids.source}),useRouter:()=>({replace:async value=>nav.push(value)})},'../../stores/auth.js':{useAuthStore:()=>auth},'../ui/AppRupiahInput.vue':{default:input},'../../services/api.js':{ApiError},
  '../../services/cash-in-revision.js':{...client,previewCashInRevision:async value=>{requests.push(value);return options.preview?options.preview(value):client.revisionPreview(preview,value);},postCashInRevision:async value=>{posts.push(value);return options.post?options.post(value):{...receipt,reason:value.reason};}},
  '../../services/cash-in-revision-recovery.js':recovery,'../../utils/money.js':money,'../../utils/transaction-history.js':history
 });
 const host=document.createElement('div');document.body.append(host);const app=Vue.createApp({setup:()=>()=>Vue.h(component,{...props,onCommitted:value=>emits.push(value),onUnavailable:()=>emits.push('unavailable')})});
 app.component('RouterLink',{props:['to'],setup:(p,{slots})=>()=>Vue.h('a',{href:'/transactions/'+p.to.params.id},slots.default?.())});app.mount(host);await settle();
 try{await run({auth,props,requests,posts,emits,nav,app});}finally{app.unmount();host.remove();await settle();}
}
async function review(){button('Correct Transaction').click();await settle();await fill('#revision-amount','90');await fill('#revision-reason',intent.reason);button('Tinjau dampak').click();await settle();}
for(const [label,options,expected] of [['eligible',{},true],['legacy unrelated Cash In',{transaction:{resolutionState:undefined}},true],['replacement',{transaction:{correctionTransactionId:ids.reversal}},true],['viewer',{user:{role:'VIEWER'}},false],['finance',{user:{role:'FINANCE'}},false],['inactive',{user:{status:'INACTIVE'}},false],['disabled',{available:false},false],['reversed',{transaction:{resolutionState:'REVERSED'}},false],['corrected',{transaction:{resolutionState:'CORRECTED'}},false],['reversal',{transaction:{type:'CASH_IN_REVERSAL'}},false],['unposted',{transaction:{status:'DRAFT'}},false]])test('Mounted action visibility '+label,async()=>mount(options,async ctx=>{assert.equal(!!button('Correct Transaction'),expected);assert.equal(!!button('Reverse Transaction'),expected);assert.equal(ctx.posts.length,0);assert.equal(ctx.requests.length,0);}));
test('Correction preview renders exact impacts; no POST before explicit confirmation; receipt links and refresh event',async()=>mount({},async ctx=>{
 await review();assert.equal(ctx.requests.length,1);assert.equal(ctx.posts.length,0);assert.ok(document.body.textContent.includes('Rp90'));assert.ok(document.body.textContent.includes('-Rp10'));assert.ok(document.body.textContent.includes(ids.leaf));assert.ok(document.body.textContent.includes('tidak mereservasi dana'));assert.ok(button('Konfirmasi correction'));
 button('Konfirmasi correction').click();await settle();assert.equal(ctx.posts.length,1);assert.equal(ctx.posts[0].correctedAmount,90);assert.match(ctx.posts[0].idempotencyKey,/^[a-f0-9-]{36}$/);assert.equal(ctx.emits.length,1);assert.ok(document.querySelector(`a[href="/transactions/${ids.replacement}"]`));assert.equal(button('Correct Transaction'),undefined);
}));
test('Full reversal has no amount input; exact preview and immutable receipt',async()=>mount({preview:value=>client.revisionPreview({...preview,operation:'REVERSE_CASH_IN',correctedAmount:null,netChange:-100,accountImpact:{...preview.accountImpact,replacementCredit:0,balanceAfter:0},allocationImpacts:[{...preview.allocationImpacts[0],replacementCredit:0,balanceAfter:0}]},value),post:value=>({...receipt,operation:'REVERSE_CASH_IN',reason:value.reason,correctedAmount:null,netChange:-100,replacementTransactionId:null,resolutionState:'REVERSED'})},async ctx=>{
 button('Reverse Transaction').click();await settle();assert.equal(document.querySelector('#revision-amount'),null);await fill('#revision-reason',intent.reason);button('Tinjau dampak').click();await settle();assert.ok(button('Konfirmasi full reversal'));assert.equal(ctx.posts.length,0);button('Konfirmasi full reversal').click();await settle();assert.equal(ctx.posts.length,1);assert.equal(Object.hasOwn(ctx.posts[0],'correctedAmount'),false);assert.equal(document.querySelector(`a[href="/transactions/${ids.replacement}"]`),null);
}));
for(const [amount,reason] of [['100','same amount'],['0','zero'],['9007199254740992','unsafe'],['90',''],['90','x'.repeat(501)]])test('Form rejects invalid values '+amount+'/'+reason.slice(0,15),async()=>mount({},async ctx=>{button('Correct Transaction').click();await settle();await fill('#revision-amount',amount);await fill('#revision-reason',reason);button('Tinjau dampak').click();await settle();assert.equal(ctx.requests.length,0);assert.ok(document.querySelector('[role="alert"]'));}));
test('Any amount/reason change invalidates preview and explicit confirm',async()=>mount({},async ctx=>{await review();await fill('#revision-reason','Different reason');assert.equal(button('Konfirmasi correction'),undefined);assert.equal(ctx.posts.length,0);}));
test('Out-of-order preview never restores stale amount or reason',async()=>{
 const finishes=[];await mount({preview:value=>new Promise(resolve=>finishes.push(()=>resolve(client.revisionPreview({...preview,reason:value.reason,correctedAmount:value.correctedAmount,netChange:value.correctedAmount-100,accountImpact:{...preview.accountImpact,replacementCredit:value.correctedAmount,balanceAfter:value.correctedAmount},allocationImpacts:[{...preview.allocationImpacts[0],replacementCredit:value.correctedAmount,balanceAfter:value.correctedAmount}]},value))))},async ctx=>{
 await review();await fill('#revision-amount','80');button('Tinjau dampak').click();await settle();assert.equal(finishes.length,2);finishes[1]();await settle();finishes[0]();await settle();button('Konfirmasi correction').click();await settle();assert.equal(ctx.posts[0].correctedAmount,80);
 });
});
test('Unknown outcome locks inputs; explicit retry uses identical key/intent and displays replay once',async()=>{
 let calls=0;await mount({post:async value=>{if(++calls===1)throw new ApiError(503,'COMMIT_OUTCOME_UNKNOWN','lost');return {...receipt,reason:value.reason,replayed:true};}},async ctx=>{
 await review();button('Konfirmasi correction').click();await settle();assert.ok(button('Retry percobaan yang sama'));assert.equal(button('Correct Transaction'),undefined);assert.equal(ctx.emits.includes('unavailable'),false);button('Retry percobaan yang sama').click();await settle();assert.deepEqual(ctx.posts[0],ctx.posts[1]);assert.ok(document.body.textContent.includes('tidak menambah pergerakan dana'));assert.equal(ctx.emits.length,1);
 });
});
test('Writer becomes unavailable after detail load: backend rejection hides actions and preserves input safely',async()=>mount({preview:async()=>{throw new ApiError(503,'INTERNAL_ERROR','private');}},async ctx=>{await review();assert.equal(ctx.posts.length,0);assert.ok(ctx.emits.includes('unavailable'));assert.equal(document.querySelector('#revision-reason').value,intent.reason);assert.ok(!document.body.textContent.includes('private'));}));
test('Escape closes unsubmitted modal, traps focus and restores triggering control',async()=>mount({},async()=>{
 const trigger=button('Correct Transaction');trigger.focus();trigger.click();await settle();const dialog=document.querySelector('[role="dialog"]');assert.ok(dialog.contains(document.activeElement));document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await settle();assert.equal(document.querySelector('[role="dialog"]'),null);assert.equal(document.activeElement,trigger);
}));
test('Route and session changes discard preview without automatic submission',async()=>mount({},async ctx=>{await review();ctx.props.transaction={...transaction,id:ids.replacement};await settle();assert.equal(document.querySelector('[role="dialog"]'),null);ctx.auth.sessionEpoch++;ctx.auth.user={...user,role:'VIEWER'};await settle();assert.equal(button('Correct Transaction'),undefined);assert.equal(ctx.posts.length,0);}));
test('Responsive and themed dialog uses existing tokens with bounded panel/table overflow',()=>{
 const source=readFileSync(new URL('../src/components/transactions/CashInRevisionActions.vue',import.meta.url),'utf8');assert.match(source,/max-height: 85vh/);assert.match(source,/width: min\(920px, 100%\)/);assert.match(source,/@media \(max-width: 639px\)/);assert.match(source,/overflow-x: auto/);assert.match(source,/var\(--color-surface\)/);assert.match(source,/var\(--color-text-primary\)/);assert.ok(!source.includes('dark:bg-white'));
});

test('Duplicate confirmation clicks send exactly one request while in flight',async()=>{
 let finish;await mount({post:value=>new Promise(resolve=>finish=()=>resolve({...receipt,reason:value.reason}))},async ctx=>{
  await review();const confirm=button('Konfirmasi correction');confirm.click();confirm.click();await settle();assert.equal(ctx.posts.length,1);assert.ok(document.body.textContent.includes('Posting sedang diproses'));finish();await settle();assert.equal(ctx.emits.length,1);
 });
});
test('Late preview cannot enter review after session generation changes',async()=>{
 let finish;await mount({preview:value=>new Promise(resolve=>finish=()=>resolve(client.revisionPreview(preview,value)))},async ctx=>{
  await review();ctx.auth.sessionEpoch++;ctx.auth.user={...user,role:'VIEWER'};finish();await settle();assert.equal(button('Konfirmasi correction'),undefined);assert.equal(document.querySelector('[role="dialog"]'),null);assert.equal(ctx.posts.length,0);
 });
});
test('Replayed recovery survives actual component remount with the same user and exact intent',async()=>{
 let saved;
 await mount({post:async()=>{throw new Error('network');}},async()=>{await review();button('Konfirmasi correction').click();await settle();saved=Object.entries(sessionStorage);assert.ok(button('Retry percobaan yang sama'));});
 await mount({post:async value=>({...receipt,reason:value.reason,replayed:true})},async ctx=>{
  for(const [key,value] of saved)sessionStorage.setItem(key,value);
  // Simulate a fresh authenticated lifecycle, as on reload/session restoration.
  ctx.auth.sessionEpoch++;await settle();assert.ok(button('Retry percobaan yang sama'));assert.equal(button('Correct Transaction'),undefined);button('Retry percobaan yang sama').click();await settle();assert.equal(ctx.posts.length,1);assert.ok(document.body.textContent.includes('idempotent replay'));
 });
});
