import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/services/api.js';
import { revisionCapability } from '../src/services/financial-transactions.js';
import { revisionEligible, correctedRupiah, normalizeRevisionIntent, revisionPreview, revisionReceipt, previewCashInRevision, postCashInRevision, revisionError } from '../src/services/cash-in-revision.js';
import { createRevisionRecovery } from '../src/services/cash-in-revision-recovery.js';
import { ids, key, user, transaction, intent, receipt, preview, memoryStorage } from '../test-support/cash-in-revision-fixture.js';
const posting = () => normalizeRevisionIntent({...intent, idempotencyKey:key}, true);
const copy = value => structuredClone(value);
for (const [label, account, source, available, expected] of [
    ['eligible',user,transaction,true,true], ['replacement',user,{...transaction,correctionTransactionId:ids.reversal},true,true],
    ['viewer',{...user,role:'VIEWER'},transaction,true,false], ['finance',{...user,role:'FINANCE'},transaction,true,false], ['anonymous',null,transaction,true,false],
    ['inactive',{...user,status:'INACTIVE'},transaction,true,false], ['reversed',user,{...transaction,resolutionState:'REVERSED'},true,false],
    ['corrected',user,{...transaction,resolutionState:'CORRECTED'},true,false], ['legacy implicit NONE',user,{...transaction,resolutionState:undefined},true,true],
    ['replacement missing resolution',user,{...transaction,resolutionState:undefined,correctionTransactionId:ids.reversal},true,false],
    ['inconsistent compensation',user,{...transaction,compensationTransactionId:ids.reversal},true,false],
    ['reversal',user,{...transaction,type:'CASH_IN_REVERSAL'},true,false], ['unposted',user,{...transaction,status:'DRAFT'},true,false],
    ['disabled',user,transaction,false,false], ['missing capability',user,transaction,undefined,false], ['string capability',user,transaction,'true',false]
]) test('Action eligibility '+label,()=>assert.equal(revisionEligible(account,source,available),expected));
for (const value of [undefined,null,{},[],{capabilities:null},{capabilities:{cashInRevision:null}},{capabilities:{cashInRevision:{}}},{capabilities:{cashInRevision:{available:'true'}}},{capabilities:{cashInRevision:{available:1}}},{capabilities:{cashInRevision:{available:false}}}]) test('Capability unavailable for '+JSON.stringify(value),()=>assert.equal(revisionCapability(value),false));
test('Only explicit boolean capability enables discovery',()=>assert.equal(revisionCapability({capabilities:{cashInRevision:{available:true}}}),true));
for (const [raw,expected] of [['',null],['0',null],['-1',null],['1.5',null],['1,5',null],['1e3',null],['10.000',null],[' 10 ',null],['0010',10],['10000',10000],['9007199254740991',Number.MAX_SAFE_INTEGER],['9007199254740992',null]]) test('Exact amount parsing '+raw,()=>assert.equal(correctedRupiah(raw),expected));
for (const mutation of [v=>v.reason='',v=>v.reason=' ',v=>v.reason='x'.repeat(501),v=>v.correctedAmount=0,v=>v.correctedAmount=-1,v=>v.correctedAmount=1.5,v=>v.correctedAmount=Number.MAX_SAFE_INTEGER+1,v=>v.correctedAmount='90',v=>v.actorId=ids.actor,v=>v.policyId=ids.policy,v=>v.sourceId='bad',v=>v.idempotencyKey='wrong']) test('Strict intent validation '+mutation,()=>{const value={...posting()};mutation(value);assert.throws(()=>normalizeRevisionIntent(value,true));});
test('Normalized intent trims reason and freezes exact posting payload',()=>{const normalized=normalizeRevisionIntent({...posting(),reason:' Amount mistyped '},true);assert.deepEqual(normalized,posting());assert.equal(Object.isFrozen(normalized),true);});
test('Reversal does not allow a partial amount or preview key',()=>{assert.throws(()=>normalizeRevisionIntent({...intent,operation:'REVERSE_CASH_IN'}));assert.throws(()=>normalizeRevisionIntent(posting()));});
test('Preview returns only validated backend impacts and no private fields',()=>{const value=revisionPreview({...preview,requestHash:'secret'},intent);assert.equal(value.accountImpact.balanceAfter,90);assert.equal(value.allocationImpacts[0].reversalDebit,100);assert.equal(value.requestHash,undefined);});
for (const mutation of [v=>v.netChange=0,v=>v.canCommit=false,v=>v.originalTransactionId=ids.leaf,v=>v.allocationImpacts=[],v=>v.allocationImpacts.push(v.allocationImpacts[0]),v=>v.accountImpact.balanceAfter=-1,v=>v.allocationImpacts[0].replacementCredit=89]) test('Reject malformed preview '+mutation,()=>{const value=copy(preview);mutation(value);assert.throws(()=>revisionPreview(value,intent));});
for (const mutation of [v=>v.netChange=0,v=>v.reason='other',v=>v.postedAt='yesterday',v=>v.replacementTransactionId=ids.source,v=>v.replayed='yes']) test('Malformed receipt remains ambiguous '+mutation,()=>{const value=copy(receipt);mutation(value);assert.throws(()=>revisionReceipt(value,posting()));});
test('Revision API maps preview/commit and sends exact safe payload with same-origin credentials',async()=>{
    const original=globalThis.fetch,calls=[];
    globalThis.fetch=async(path,options)=>{calls.push({path,options});return new Response(JSON.stringify({data:path.endsWith('/preview')?preview:receipt}),{headers:{'content-type':'application/json'}});};
    try{await previewCashInRevision(intent);await postCashInRevision(posting());assert.deepEqual(calls.map(v=>v.path),[`/api/v1/transactions/${ids.source}/correction/preview`,`/api/v1/transactions/${ids.source}/correction`]);assert.deepEqual(JSON.parse(calls[0].options.body),{reason:intent.reason,correctedAmount:90});assert.deepEqual(JSON.parse(calls[1].options.body),{reason:intent.reason,correctedAmount:90,idempotencyKey:key});assert.ok(calls.every(v=>v.options.credentials==='same-origin'&&v.options.cache==='no-store'));}finally{globalThis.fetch=original;}
});
function recovery(post,storage=memoryStorage(),isCurrent=()=>true){const controller=createRevisionRecovery({userId:ids.actor,storage,post,isCurrent});return {controller,storage};}
test('Prepare persists before dispatch; duplicate send has one POST and one receipt',async()=>{
    let finish,calls=0;const {controller}=recovery(()=>{calls++;return new Promise(resolve=>finish=resolve);});
    assert.equal(controller.prepare(posting()),true);assert.equal(calls,0);const first=controller.send();await controller.send();assert.equal(calls,1);assert.equal(controller.state.submitting,true);finish(receipt);await first;assert.deepEqual(controller.state.receipt,receipt);assert.equal(controller.state.pending,null);assert.equal(controller.prepare(posting()),false);
});
for (const error of [new Error('network'),new ApiError(503,'COMMIT_OUTCOME_UNKNOWN','unsafe'),new ApiError(500,'INTERNAL_ERROR','unsafe'),new ApiError(502,'INVALID_RESPONSE','unsafe'),new ApiError(409,'IDEMPOTENCY_CONFLICT','unsafe'),new ApiError(401,'UNAUTHORIZED','unsafe')]) test('Unknown/unsafe outcome locks intent '+error.code,async()=>{
    const sent=[];let fail=true;const {controller,storage}=recovery(async value=>{sent.push(value);if(fail)throw error;return {...receipt,replayed:true};});controller.prepare(posting());await controller.send();assert.deepEqual(controller.state.pending,posting());assert.equal(controller.state.uncertain,true);assert.equal(controller.prepare({...posting(),reason:'New'}),false);
    const restored=recovery(async value=>{sent.push(value);return {...receipt,replayed:true};},storage).controller;restored.restore();assert.deepEqual(restored.state.pending,posting());await restored.send();assert.deepEqual(sent,[posting(),posting()]);assert.equal(restored.state.receipt.replayed,true);
});
for (const status of [400,403,404,409]) test('Definitive initial rejection '+status+' allows correction but cannot clear an earlier unknown attempt',async()=>{
    let error=new ApiError(status,'CONFLICT','raw secret');const {controller}=recovery(async()=>{throw error;});controller.prepare(posting());await controller.send();assert.equal(controller.state.pending,null);
    error=new Error('network');controller.prepare(posting());await controller.send();error=new ApiError(status,'CONFLICT','raw secret');await controller.send();assert.deepEqual(controller.state.pending,posting());assert.equal(controller.state.uncertain,true);assert.ok(!controller.state.message.includes('raw secret'));
});
test('Route/unmount/session invalidation prevents new sends and suppresses old receipt UI',async()=>{
    let current=true,finish;const {controller,storage}=recovery(()=>new Promise(resolve=>finish=resolve),undefined,()=>current);controller.prepare(posting());const running=controller.send();current=false;finish(receipt);assert.equal(await running,null);assert.equal(controller.state.receipt,null);assert.equal(await controller.send(),null);const restored=recovery(async()=>receipt,storage).controller;restored.restore();assert.equal(restored.state.receipt,null);assert.equal(storage.data.size,0);
});
test('Storage failure before dispatch never sends',async()=>{let calls=0;const controller=createRevisionRecovery({userId:ids.actor,post:async()=>{calls++;},storage:{setItem(){throw Error();}}});assert.equal(controller.prepare(posting()),false);await controller.send();assert.equal(calls,0);assert.equal(controller.state.blocked,true);});
test('Storage failure after success still displays confirmed receipt and blocks new intents',async()=>{const storage=memoryStorage(),set=storage.setItem;let calls=0;storage.setItem=(key,value)=>{if(++calls===3)throw Error();set(key,value);};const {controller}=recovery(async()=>receipt,storage);controller.prepare(posting());await controller.send();assert.deepEqual(controller.state.receipt,receipt);assert.equal(controller.state.blocked,true);assert.equal(controller.prepare({...posting(),sourceId:ids.leaf}),false);});
test('Wrong actor or corrupted persistence blocks all posting',()=>{const storage=memoryStorage();storage.setItem(`zhr-finance:pending-cash-in-revision:v1:${ids.actor}`,'{"userId":"other"}');const {controller}=recovery(async()=>assert.fail(),storage);controller.restore();assert.equal(controller.state.blocked,true);});
test('User namespaces cannot restore another actor intent',()=>{const {controller,storage}=recovery(async()=>receipt);controller.prepare(posting());const other=createRevisionRecovery({userId:ids.leaf,storage,post:async()=>assert.fail()});other.restore();assert.equal(other.state.pending,null);});
for (const code of ['INSUFFICIENT_BALANCE','CONFLICT','IDEMPOTENCY_CONFLICT','COMMIT_OUTCOME_UNKNOWN','INTERNAL_ERROR']) test('Error '+code+' is sanitized Indonesian guidance',()=>{const message=revisionError(new ApiError(code==='COMMIT_OUTCOME_UNKNOWN'?503:409,code,'database password secret'),true);assert.ok(message.length>20);assert.ok(!message.includes('password'));});

test('Validated resolution removes reason, financial intent and receipt from sessionStorage',async()=>{
 const {controller,storage}=recovery(async()=>receipt);controller.prepare(posting());await controller.send();assert.deepEqual(controller.state.receipt,receipt);assert.equal(storage.data.size,0);
});
test('Legacy confirmed receipt is validated then removed; unresolved data is not discarded',()=>{
 const storage=memoryStorage(),name=`zhr-finance:pending-cash-in-revision:v1:${ids.actor}`;
 storage.setItem(name,JSON.stringify({userId:ids.actor,phase:'confirmed',intent:posting(),receipt}));storage.setItem(name+':guard','confirmed');
 const {controller}=recovery(async()=>assert.fail(),storage);controller.restore();assert.deepEqual(controller.state.receipt,receipt);assert.equal(storage.data.size,0);
});
for(const outcome of ['success','unknown'])test('Late '+outcome+' from obsolete controller cannot overwrite a newer pending key',async()=>{
 const storage=memoryStorage();let finish;
 const a=recovery(()=>new Promise((resolve,reject)=>finish=()=>outcome==='success'?resolve(receipt):reject(Error('late network failure'))),storage).controller;
 a.prepare(posting());const running=a.send();
 // A new lifecycle resolves the original key before the old transport finishes.
 const b=recovery(async()=>receipt,storage).controller;b.restore();await b.send();
 const next={...posting(),sourceId:ids.leaf,idempotencyKey:'00000000-0000-4000-8000-000000000002'};
 assert.equal(b.prepare(next),true);const before=[...storage.data];finish();await running;assert.deepEqual([...storage.data],before);
});
test('A second controller cannot prepare over another unresolved slot without restoring it',()=>{
 const storage=memoryStorage(),a=recovery(async()=>receipt,storage).controller,b=recovery(async()=>receipt,storage).controller;
 a.prepare(posting());const before=[...storage.data];assert.equal(b.prepare({...posting(),reason:'Other'}),false);assert.deepEqual([...storage.data],before);
});
for(const step of ['guard','intent','marker'])test('Cleanup failure at '+step+' leaves a fail-closed tombstone or original intent',async()=>{
 const storage=memoryStorage(),set=storage.setItem,remove=storage.removeItem;
 storage.setItem=(name,value)=>{if(step==='guard'&&value==='confirmed')throw Error();set(name,value);};
 storage.removeItem=name=>{if(step==='intent'&&!name.endsWith(':guard')||step==='marker'&&name.endsWith(':guard')&&storage.getItem(name)==='confirmed')throw Error();remove(name);};
 const {controller}=recovery(async()=>receipt,storage);controller.prepare(posting());await controller.send();assert.equal(controller.state.blocked,true);assert.deepEqual(controller.state.receipt,receipt);assert.equal(controller.prepare({...posting(),sourceId:ids.leaf}),false);
});
test('Duplicated-tab storage copies preserve the same UUID; fresh tabs do not invent recovery',()=>{
 const source=memoryStorage(),a=recovery(async()=>receipt,source).controller;a.prepare(posting());
 const duplicate=memoryStorage();for(const [k,v] of source.data)duplicate.setItem(k,v);
 const b=recovery(async()=>receipt,duplicate).controller;b.restore();assert.deepEqual(b.state.pending,posting());assert.equal(b.state.submitting,false);
 const fresh=recovery(async()=>assert.fail()).controller;fresh.restore();assert.equal(fresh.state.pending,null);assert.equal(fresh.state.submitting,false);
});

test('Late unknown response cannot downgrade a legacy confirmed receipt back to pending',async()=>{
 const storage=memoryStorage();let fail;
 const controller=recovery(()=>new Promise((_resolve,reject)=>fail=()=>reject(Error('late unknown'))),storage).controller;
 controller.prepare(posting());const running=controller.send();const name=`zhr-finance:pending-cash-in-revision:v1:${ids.actor}`;
 storage.setItem(name,JSON.stringify({userId:ids.actor,phase:'confirmed',intent:posting(),receipt}));storage.setItem(name+':guard','confirmed');const before=[...storage.data];
 fail();await running;assert.deepEqual([...storage.data],before);
});
