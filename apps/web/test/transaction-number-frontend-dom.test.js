import test from 'node:test';
import assert from 'node:assert/strict';
import * as Contracts from '@zhr-finance/contracts';
const Icons=await import('lucide-vue-next');
import {Vue,Headless,compile,settle,button,fill} from '../test-support/cash-in-revision-dom.mjs';
import * as ci from '../test-support/cash-in-revision-fixture.js';
import * as co from '../test-support/cash-out-revision-fixture.js';
import * as ciClient from '../src/services/cash-in-revision.js';
import * as coClient from '../src/services/cash-out-revision.js';
import * as ciRecovery from '../src/services/cash-in-revision-recovery.js';
import * as coRecovery from '../src/services/cash-out-revision-recovery.js';
import * as api from '../src/services/api.js';
import * as bt from '../src/services/book-transfer.js';
import * as btRecovery from '../src/services/book-transfer-recovery.js';
import * as balances from '../src/services/physical-balances.js';
import * as editing from '../src/utils/rupiah-input.js';
import * as money from '../src/utils/money.js';
import * as history from '../src/utils/transaction-history.js';
import * as details from '../src/utils/transaction-detail.js';
import * as btReview from '../src/utils/book-transfer-review.js';
import * as wib from '../src/utils/cash-in-wib.js';
const input=compile('../src/components/ui/AppRupiahInput.vue',{vue:Vue,'../../utils/rupiah-input.js':editing});
const select=compile('../src/components/ui/AppSelect.vue',{vue:Vue,'@headlessui/vue':Headless,'lucide-vue-next':Icons});
const link={props:['to'],setup:(p,{slots})=>()=>Vue.h('a',{href:typeof p.to==='string'?p.to:'/transactions/'+(p.to.params?.id??'')},slots.default?.())};
const auth=()=>Vue.reactive({isAuthenticated:true,sessionEpoch:1,user:{...ci.user},invalidateSession(){this.isAuthenticated=false;this.user=null;this.sessionEpoch++;}});
async function mount(component,props,run){const host=document.createElement('div');document.body.append(host);const app=Vue.createApp(component,props);app.component('RouterLink',link);app.mount(host);
 try{await settle();await run(host,app);}finally{app.unmount();host.remove();await settle();}}
const router=(navigation=[])=>({RouterLink:link,useRoute:()=>({params:{id:ci.ids.source},fullPath:'/transactions/'+ci.ids.source}),useRouter:()=>({replace:async q=>{navigation.push(q);}})});
function detailComponent(record){
 return compile('../src/views/FinancialTransactionDetailView.vue',{vue:Vue,'lucide-vue-next':Icons,'vue-router':router(),'../stores/auth.js':{useAuthStore:()=>auth()},'../services/api.js':{...api,apiRequest:async()=>({})},
 '../services/financial-transactions.js':{getFinancialTransaction:async()=>record,getFinancialTransactionLedger:async()=>({physicalLedger:[],allocationLedger:[]})},
 '../components/transactions/CashInRevisionActions.vue':{default:{setup:()=>()=>null}},'../components/transactions/CashOutRevisionActions.vue':{default:{setup:()=>()=>null}},
 '../utils/money.js':money,'../utils/transaction-history.js':history,'../utils/transaction-detail.js':details});
}
for(const number of ['BT-20261206-000001','BT-20261120-123E4567E89B42D3A456426614174000'])test('Mounted Book Transfer validates receipt and navigates exact identity '+number,async()=>{
 sessionStorage.clear();const originalFetch=globalThis.fetch,calls=[],navigation=[],payload={sourceAccountId:ci.ids.account,destinationAccountId:co.ids.group,amount:100,idempotencyKey:ci.key};
 sessionStorage.setItem('zhr-finance:pending-book-transfer:v1:'+ci.user.id,JSON.stringify({userId:ci.user.id,payload}));
 globalThis.fetch=async(_url,options)=>{calls.push(JSON.parse(options.body));return new Response(JSON.stringify({transaction:{id:ci.ids.replacement,type:'BOOK_TRANSFER',status:'POSTED',transactionNo:number,sourceAccountId:payload.sourceAccountId,destinationAccountId:payload.destinationAccountId,amount:100,postedAt:'2026-12-06T03:00:00.000Z'}}),{headers:{'content-type':'application/json'}});};
 const component=compile('../src/views/BookTransferView.vue',{vue:Vue,'vue-router':router(navigation),'lucide-vue-next':Icons,'@zhr-finance/contracts':Contracts,
 '../components/ui/AppSelect.vue':{default:select},'../components/ui/AppRupiahInput.vue':{default:input},'../stores/auth.js':{useAuthStore:()=>auth()},'../services/api.js':api,'../services/book-transfer.js':bt,
 '../services/book-transfer-recovery.js':btRecovery,'../services/cash-out-accounts.js':{listActiveCashOutAccounts:async()=>[]},'../services/physical-balances.js':balances,
 '../utils/cash-in-wib.js':wib,'../utils/book-transfer-review.js':btReview,'../utils/money.js':money});
 try{await mount(component,{},async host=>{assert.equal(calls.length,0);const retry=button('Retry Same Attempt');assert.ok(retry);retry.click();retry.click();await settle();assert.equal(calls.length,1);assert.deepEqual(calls[0],payload);
  assert.match(host.textContent,/berhasil diposting/);assert.deepEqual(navigation,[{name:'financial-transaction-detail',params:{id:ci.ids.replacement}}]);assert.equal(sessionStorage.length,0);});
  await mount(detailComponent({...ci.transaction,id:ci.ids.replacement,type:'BOOK_TRANSFER',transactionNo:number}),{},async host=>assert.ok(host.textContent.includes(number)));
 }finally{globalThis.fetch=originalFetch;sessionStorage.clear();}
});
for(const kind of ['CI','CO'])for(const[status,code]of [[409,'TRANSACTION_NUMBER_EXHAUSTED'],[503,'TRANSACTION_NUMBER_NOT_READY'],[503,'TRANSACTION_NUMBER_BUSY']])test(kind+' mounted preview -> uncertainty -> '+code+' -> explicit replay',async()=>{
 sessionStorage.clear();const fixture=kind==='CI'?ci:co,client=kind==='CI'?ciClient:coClient,recovery=kind==='CI'?ciRecovery:coRecovery,posts=[],events=[];let stage=0;
 const preview=request=>kind==='CI'?ciClient.revisionPreview(ci.preview,request):coClient.cashOutRevisionPreview(co.previewFor(request),request);
 const post=async request=>{posts.push(structuredClone(request));if(stage++===0)throw Error('Controlled lost response');if(stage===2)throw new api.ApiError(status,code,'PRIVATE DATABASE');return kind==='CI'?{...ci.receipt,reason:request.reason,replayed:true}:{...co.receiptFor(request),replayed:true};};
 const module={...client,...(kind==='CI'?{previewCashInRevision:preview,postCashInRevision:post}:{previewCashOutRevision:preview,postCashOutRevision:post,cashOutRevisionLedgerEvidence:async()=>{throw Error('Ledger GET unavailable');}})};
 const key=kind==='CI'?'cash-in':'cash-out';
 const component=compile('../src/components/transactions/'+(kind==='CI'?'CashIn':'CashOut')+'RevisionActions.vue',{vue:Vue,'@headlessui/vue':Headless,'vue-router':router(),'../../stores/auth.js':{useAuthStore:()=>auth()},
 '../ui/AppRupiahInput.vue':{default:input},'../../services/api.js':api,['../../services/'+key+'-revision.js']:module,['../../services/'+key+'-revision-recovery.js']:recovery,'../../utils/money.js':money,'../../utils/transaction-history.js':history});
 await mount(component,{transaction:{...fixture.transaction,transactionNo:kind+'-20261206-000001'},available:true,accountLabel:'Synthetic account',onUnavailable:()=>events.push('unavailable'),onCommitted:()=>events.push('committed')},async()=>{
  button('Correct Transaction').click();await settle();await fill(kind==='CI'?'#revision-amount':'#co-revision-amount','90');await fill(kind==='CI'?'#revision-reason':'#co-revision-reason',fixture.intent.reason);
  button('Tinjau dampak').click();await settle();assert.equal(posts.length,0);assert.ok(button('Konfirmasi correction'));button('Konfirmasi correction').click();await settle();
  assert.ok(button('Retry percobaan yang sama'));assert.equal(posts.length,1);const frozen=[...Object.entries(sessionStorage)].filter(([k])=>!k.endsWith(':guard'));
  button('Retry percobaan yang sama').click();await settle();assert.equal(posts.length,2);assert.deepEqual(posts[0],posts[1]);assert.match(document.body.textContent,/penomoran|Nomor transaksi/i);assert.ok(!document.body.textContent.includes('PRIVATE'));assert.equal(events.includes('unavailable'),false);
  assert.deepEqual(Object.entries(sessionStorage).filter(([k])=>!k.endsWith(':guard')),frozen);assert.ok(button('Retry percobaan yang sama'));
  button('Retry percobaan yang sama').click();await settle();assert.equal(posts.length,3);assert.deepEqual(posts[1],posts[2]);assert.equal(sessionStorage.length,0);assert.ok(events.includes('committed'));
  assert.ok(document.querySelector('a[href="/transactions/'+fixture.ids.replacement+'"]'));
 });sessionStorage.clear();
});
for(const [type,prefix,legacy]of [['CASH_IN','CI','CI'],['CASH_OUT','CO','CO'],['BOOK_TRANSFER','BT','BT'],['ALLOCATION_REALLOCATION','RA','AR'],['CASH_IN_REVERSAL','CIR','CIR'],['CASH_OUT_REVERSAL','COR','COR']])for(const number of [prefix+'-20261206-000001',legacy+'-20261206-123E4567E89B42D3A456426614174000'])test('Mounted Detail full authoritative '+number,async()=>{
 const record={...ci.transaction,type,transactionNo:number,...(type.endsWith('_REVERSAL')?{reversesTransactionId:co.ids.account,replacementTransactionId:co.ids.replacement,reason:'Synthetic reason',operation:type==='CASH_IN_REVERSAL'?'CORRECT_CASH_IN':'CORRECT_CASH_OUT'}:{})};
 await mount(detailComponent(record),{},async host=>{const grid=host.querySelector('.detail-summary-grid');assert.ok(grid.textContent.includes(number));assert.ok(grid.classList.contains('md:grid-cols-2'));assert.ok(grid.classList.contains('xl:grid-cols-3'));
  if(type.endsWith('_REVERSAL'))assert.ok(host.querySelector('a[href="/transactions/'+co.ids.replacement+'"]'));
 });
});
test('Mounted History preserves mixed numbers and ObjectId links in supplied order',async()=>{
 const rows=[['CASH_IN','CI'],['CASH_OUT','CO'],['BOOK_TRANSFER','BT'],['ALLOCATION_REALLOCATION','RA'],['ALLOCATION_REALLOCATION','AR'],['CASH_IN_REVERSAL','CIR'],['CASH_OUT_REVERSAL','COR']].map(([type,prefix],i)=>({...ci.transaction,id:String(i+10).padStart(24,'0'),type,transactionNo:prefix+'-20261206-'+(prefix==='AR'?'123E4567E89B42D3A456426614174000':'000001')}));
 const component=compile('../src/views/FinancialTransactionsView.vue',{vue:Vue,'vue-router':router(),'@zhr-finance/contracts':Contracts,'lucide-vue-next':Icons,
 '../components/ui/AppSelect.vue':{default:select},'../components/ui/AppDatePicker.vue':{default:{setup:()=>()=>null}},'../stores/auth.js':{useAuthStore:()=>auth()},'../services/api.js':api,
 '../services/financial-transactions.js':{TRANSACTION_PAGE_SIZE:50,listFinancialTransactions:async()=>({items:rows,pagination:{hasMore:false}})},'../utils/money.js':money,'../utils/transaction-history.js':history});
 await mount(component,{},async host=>{const links=[...host.querySelectorAll('a[title]')];assert.deepEqual(links.map(a=>a.textContent.trim()),rows.map(r=>r.transactionNo));assert.deepEqual(links.map(a=>a.getAttribute('href')),rows.map(r=>'/transactions/'+r.id));for(const a of links)assert.equal(a.title,a.textContent.trim());});
});
