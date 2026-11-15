import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { safeFailure, finalizeScenario } from '../integration-support/allocation-admin-finalization.mjs';
const SECRET='SYNTHETIC_DIAGNOSTIC_CANARY_7F39';
const CATEGORY='INTEGRATION_SCENARIO_FAILED';
function noLeak(error) {
    const inspect = e => ({ message:e.message, stack:e.stack, ...e, ...(e instanceof AggregateError ? { errors:e.errors.map(inspect) } : {}) });
    assert.ok(!JSON.stringify(inspect(error)).includes(SECRET));
}
for(const approvedFirst of [true,false])test(`Stateful code getter is observed once, approvedFirst=${approvedFirst}`,()=>{
    let reads=0;const error={get code(){return ++reads===1?(approvedFirst?'ERR_ASSERTION':SECRET):(approvedFirst?SECRET:'ERR_ASSERTION');}};
    const result=safeFailure(error,CATEGORY);assert.equal(reads,1);assert.equal(result.code,approvedFirst?'ERR_ASSERTION':CATEGORY);noLeak(result);
});
for(const throws of [false,true])test(`Proxy code trap single access with throwing=${throws}`,()=>{
    const keys=[];const error=new Proxy({}, {get(_t,key){keys.push(key);if(throws)throw Error(SECRET);return 'ADMIN_OUTCOME_UNKNOWN';},ownKeys(){throw Error('Must not enumerate');}});
    const result=safeFailure(error,CATEGORY);assert.deepEqual(keys,['code']);assert.equal(result.code,throws?CATEGORY:'ADMIN_OUTCOME_UNKNOWN');noLeak(result);
});
test('Throwing getter emits safe fallback',()=>{let reads=0;const result=safeFailure({get code(){reads++;throw Error(SECRET);}},CATEGORY);assert.equal(reads,1);assert.equal(result.code,CATEGORY);noLeak(result);});
for(const kind of ['object','function','symbol','boxed-string'])test(`Reject ${kind} diagnostic without conversion`,()=>{
    let conversions=0;
    const hooks={toString(){conversions++;throw Error(SECRET);},valueOf(){conversions++;throw Error(SECRET);},toJSON(){conversions++;throw Error(SECRET);},[Symbol.toPrimitive](){conversions++;throw Error(SECRET);}};
    const value=kind==='function'?Object.assign(()=>{},hooks):kind==='symbol'?Symbol(SECRET):kind==='boxed-string'?Object.assign(new String('ERR_ASSERTION'),hooks):hooks;
    const result=safeFailure({code:value},CATEGORY);assert.equal(result.code,CATEGORY);assert.equal(conversions,0);noLeak(result);
});
test('Nested causes, raw messages and conversion hooks are not inspected',()=>{
    let accesses=0;const raw={code:'ADMIN_DATA_INVALID',get cause(){accesses++;throw Error(SECRET);},get message(){accesses++;return SECRET;},get stack(){accesses++;return SECRET;},toJSON(){accesses++;throw Error(SECRET);},toString(){accesses++;throw Error(SECRET);}};
    const result=safeFailure(raw,CATEGORY);assert.equal(result.code,'ADMIN_DATA_INVALID');assert.equal(accesses,0);assert.equal(Object.hasOwn(result,'cause'),false);noLeak(result);
});
for(const code of ['ADMIN_OUTCOME_UNKNOWN','ADMIN_DATA_INVALID','ADMIN_REQUEST_CONFLICT','ERR_ASSERTION','HIERARCHY_REVISION_CONFLICT','NODE_VERSION_CONFLICT','POLICY_VERSION_CONFLICT','ACTIVE_POLICY_CONFLICT'])test(`Approved code remains ${code}`,()=>{
    const result=safeFailure(Object.assign(Error(SECRET),{code}),CATEGORY);assert.equal(result.code,code);assert.equal(result.category,CATEGORY);noLeak(result);
});
for(const [kind,error] of [['null',null],['undefined',undefined],['false',false],['zero',0],['empty-string',''],['null-prototype',Object.assign(Object.create(null),{code:'ERR_ASSERTION'})]])test(`Thrown value ${kind} is safe`,()=>{const result=safeFailure(error,CATEGORY);assert.equal(result.code,kind==='null-prototype'?'ERR_ASSERTION':CATEGORY);noLeak(result);});
for(const field of ['phase','scenario'])test(`Adjacent ${field} getter validates and publishes same primitive`,()=>{
    let reads=0;const approved=field==='phase'?'commit':'s01';const context={get [field](){return ++reads===1?approved:SECRET;}};
    const result=safeFailure({},CATEGORY,context);assert.equal(reads,1);assert.equal(result[field],approved);noLeak(result);
});
for(const field of ['phase','scenario'])test(`Adjacent ${field} object rejected without coercion`,()=>{
    let conversions=0;const value={toString(){conversions++;return 's01';},toJSON(){conversions++;return SECRET;}};
    const result=safeFailure({},CATEGORY,{[field]:value});assert.ok(!Object.hasOwn(result,field));assert.equal(conversions,0);noLeak(result);
});
test('AggregateError preserves two sanitized failures without enumerating hostile context',async()=>{
    let finalizations=0,contextReads=0;const context=new Proxy({}, {get(_t,key){assert.equal(key,'scenario');contextReads++;return 's02';},ownKeys(){throw Error(SECRET);}});
    await assert.rejects(finalizeScenario({failed:true,error:{code:'ERR_ASSERTION',cause:{secret:SECRET}}},async()=>{finalizations++;throw {code:'ADMIN_OUTCOME_UNKNOWN',message:SECRET};},context),error=>{
        assert.ok(error instanceof AggregateError);assert.equal(error.errors.length,2);
        assert.deepEqual(error.errors.map(e=>e.category),[CATEGORY,'INTEGRATION_FINALIZATION_FAILED']);
        assert.deepEqual(error.errors.map(e=>e.code),['ERR_ASSERTION','ADMIN_OUTCOME_UNKNOWN']);
        assert.deepEqual(error.errors.map(e=>e.phase),['scenario','finalization']);noLeak(error);return true;
    });assert.equal(finalizations,1);assert.equal(contextReads,1);
});
test('Uncaught dual failure exits nonzero and child output contains no synthetic secret',()=>{
    const module=new URL('../integration-support/allocation-admin-finalization.mjs',import.meta.url).href;
    const result=spawnSync(process.execPath,['--input-type=module','-e',`import {finalizeScenario} from ${JSON.stringify(module)};await finalizeScenario({failed:true,error:{code:${JSON.stringify(SECRET)}}},async()=>{throw Error(${JSON.stringify(SECRET)});});`],{encoding:'utf8'});
    assert.notEqual(result.status,0);assert.match(result.stderr,/INTEGRATION_SCENARIO_AND_FINALIZATION_FAILED/);assert.ok(!(result.stdout+result.stderr).includes(SECRET));
});
