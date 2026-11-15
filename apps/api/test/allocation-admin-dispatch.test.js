import test from 'node:test';
import assert from 'node:assert/strict';
import { createDockerAdapter } from '../../../infra/m033b-per-run/docker-adapter.mjs';
import { createRun, verifyAdapterAuthority } from '../../../infra/m033b-per-run/controller.mjs';
import { names } from '../../../infra/m033b-per-run/contracts.mjs';
const UUID='123e4567-e89b-42d3-a456-426614174000',n=names(UUID);
function fixture() {
    const calls=[],snapshots=[],resources=new Map(),fault={};let locked=true,reserved=false,adapter;
    // Synthetic mock image IDs, never real deployment evidence.
    const approval={daemonId:'mock-daemon',exclusiveCreator:true,secretMapping:{runId:UUID,uid:1000,gid:1000,mode:0o400,method:'REVIEWED_FILE_MAPPING'},images:{mongo:{id:'sha256:'+'1'.repeat(64),reference:'mongo@sha256:'+'2'.repeat(64)},runner:{id:'sha256:'+'3'.repeat(64),reference:'zhr-m033b-runner@sha256:'+'4'.repeat(64)}}};
    async function create(type,name,spec){calls.push(['create',name]);
        const kind=Object.keys(n).find(k=>n[k]===name);if(fault.partial===kind)throw Error('RAW_SECRET');
        const id=['data','config'].includes(kind)?name:(['network','mongo','runner'].indexOf(kind)+5).toString().repeat(64);
        const row={id,name,spec:structuredClone(spec),createdAt:'2026-11-14T00:00:00.000Z'};resources.set(name,row);
        if(fault.labels===kind)row.spec.labels['com.zhr.run']='foreign';
        if(fault.network===kind)row.spec.networks.push('foreign');
        if(fault.ports===kind)row.spec.ports.push('0.0.0.0:27017');
        if(fault.mount===kind)row.spec.mounts.push({source:'/var/run/docker.sock'});
        if(fault.lost===kind)locked=false;
        if(fault.ambiguous===kind)return {};
        if(fault.receipt===kind)return{id:'bad'};
        return{id};
    }
    const transport={async inspectDaemon(){calls.push(['daemon']);return{id:fault.daemon?'other':approval.daemonId};},
        async listResources(){calls.push(['inventory']);const result=[...resources.values()].map(r=>({id:r.id,name:r.name,labels:r.spec.labels,type:r.name===n.network?'network':[n.data,n.config].includes(r.name)?'volume':'container'}));
            if(fault.collision)result.push({id:'existing',type:fault.collision,name:fault.collision==='container'?n.mongo:fault.collision==='network'?n.network:n.data,labels:{}});return result;},
        async inspectResource(kind,name){calls.push(['inspect',kind]);if(fault.idempotent===kind&&!resources.has(name))return {id:name,name,spec:{},createdAt:'2020-01-01T00:00:00Z'};return resources.get(name)??null;},
        async inspectImage(ref){calls.push(['image']);const pin=ref===approval.images.mongo.reference?approval.images.mongo:approval.images.runner;return{id:fault.image?'sha256:'+'0'.repeat(64):pin.id,repoDigests:[ref]};},
        createNetwork:(name,spec)=>create('network',name,spec),createVolume:(name,spec)=>create('volume',name,spec),createContainer:(name,spec)=>create('container',name,spec)};
    adapter=createDockerAdapter({runId:UUID,transport,approval});
    const options={runId:UUID,docker:adapter,lock:async()=>({async assert(){calls.push(['guard']);if(!locked)throw Error('LOCK_LOST');},async release(){calls.push(['release']);}}),
        store:{async reserve(){if(reserved)throw Error('duplicate');reserved=true;},async append(seq,m){calls.push(['persist',seq]);if(fault.manifest&&seq===1)throw Error('uncertain');snapshots.push(structuredClone(m));}}};
    return{calls,snapshots,resources,fault,approval,transport,options,adapter};
}
const mutations=f=>f.calls.filter(c=>c[0]==='create');
function capture(f,hooks={}){
    const tokens={};
    f.options.docker={async inventory(derived,token){tokens.inventory=token;return hooks.inventory?hooks.inventory(derived,token):f.adapter.inventory(derived,token);},
        async createFresh(kind,name,options){tokens[kind]=options.authorization;return hooks.create?hooks.create(kind,name,options):f.adapter.createFresh(kind,name,options);}};
    return tokens;
}
test('Inventory dispatch cannot mutate: zero create calls and no receipt before controller create loop',async()=>{
    const f=fixture();capture(f,{async inventory(derived,token){
        await assert.rejects(f.adapter.createFresh('network',n.network,{authorization:token}),/AUTHORIZATION_REQUIRED/);
        assert.equal(mutations(f).length,0);assert.equal(f.snapshots.at(-1).identities.length,0);
        return f.adapter.inventory(derived,token);
    }});const m=await createRun(f.options);assert.equal(m.state,'CREATED');assert.equal(mutations(f).length,5);
});
test('Inventory lease replay and promotion reject in next dispatch',async()=>{
    const f=fixture();let tokens;tokens=capture(f,{async create(kind,name,options){
        if(kind==='network'){
            const before=f.calls.length;await assert.rejects(f.adapter.inventory(n,tokens.inventory),/AUTHORIZATION_REQUIRED/);
            await assert.rejects(f.adapter.createFresh(kind,name,{authorization:tokens.inventory}),/AUTHORIZATION_REQUIRED/);assert.equal(f.calls.length,before);
        }return f.adapter.createFresh(kind,name,options);
    }});await createRun(f.options);assert.equal(mutations(f).length,5);
});
test('Old create generation cannot authorize resource replay during next resource dispatch',async()=>{
    const f=fixture();let tokens;tokens=capture(f,{async create(kind,name,options){
        if(kind==='data'){
            const before=mutations(f).length;await assert.rejects(f.adapter.createFresh('network',n.network,{authorization:tokens.network}),/AUTHORIZATION_REQUIRED/);
            await assert.rejects(verifyAdapterAuthority(tokens.network,'create','network',n.network),/AUTHORIZATION_REQUIRED/);assert.equal(mutations(f).length,before);
        }return f.adapter.createFresh(kind,name,options);
    }});await createRun(f.options);assert.equal(mutations(f).length,5);
});
for(const variant of ['forged','wrong-resource','wrong-name','wrong-operation'])test(`Active create lease rejects ${variant} without transport I/O`,async()=>{
    const f=fixture();capture(f,{async create(kind,name,options){
        if(kind==='network'){
            const before=f.calls.length;
            if(variant==='forged')await assert.rejects(f.adapter.createFresh(kind,name,{authorization:{}}));
            if(variant==='wrong-resource')await assert.rejects(f.adapter.createFresh('data',n.data,options));
            if(variant==='wrong-name')await assert.rejects(f.adapter.createFresh(kind,n.runner,options));
            if(variant==='wrong-operation')await assert.rejects(f.adapter.inventory(n,options.authorization));
            assert.equal(f.calls.length,before);
        }return f.adapter.createFresh(kind,name,options);
    }});await createRun(f.options);assert.equal(mutations(f).length,5);
});
test('Concurrent identical create invocations claim lease once and call transport once',async()=>{
    const f=fixture();capture(f,{async create(kind,name,options){
        if(kind==='network'){
            const results=await Promise.allSettled([f.adapter.createFresh(kind,name,options),f.adapter.createFresh(kind,name,options)]);
            assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1);
            return results.find(r=>r.status==='fulfilled').value;
        }return f.adapter.createFresh(kind,name,options);
    }});await createRun(f.options);assert.equal(mutations(f).filter(c=>c[1]===n.network).length,1);
});
for(const target of ['network','data'])test(`Create transport callback cannot reenter ${target} mutation`,async()=>{
    const f=fixture(),tokens=capture(f),original=f.transport.createNetwork;
    f.transport.createNetwork=async(name,spec)=>{
        const before=mutations(f).length;
        await assert.rejects(f.adapter.createFresh(target,n[target],{authorization:tokens.network}));assert.equal(mutations(f).length,before);
        return original(name,spec);
    };await createRun(f.options);assert.equal(mutations(f).length,5);
});
test('Duplicate call after verified receipt but before manifest publication is rejected',async()=>{
    const f=fixture();capture(f,{async create(kind,name,options){
        const receipt=await f.adapter.createFresh(kind,name,options);const before=mutations(f).length;
        await assert.rejects(f.adapter.createFresh(kind,name,options));assert.equal(mutations(f).length,before);return receipt;
    }});await createRun(f.options);assert.equal(mutations(f).length,5);
});
test('Reentrant controller cannot use parent adapter instance or parent capability',async()=>{
    const f=fixture();capture(f,{async inventory(derived,token){
        const rows=await f.adapter.inventory(derived,token);
        const nested={...f.options,store:{async reserve(){},async append(){}},docker:f.adapter};
        await assert.rejects(createRun(nested));assert.equal(mutations(f).length,0);
        return rows;
    }});await createRun(f.options);assert.equal(mutations(f).length,5);
});
test('Lock loss during pre-create inspection stops transport mutation entirely',async()=>{
    const f=fixture();let lost=false;f.options.lock=async()=>({async assert(){if(lost)throw Error('LOCK_LOST');},async release(){}});
    const original=f.transport.inspectResource;f.transport.inspectResource=async(...args)=>{const value=await original(...args);lost=true;return value;};
    await assert.rejects(createRun(f.options));assert.equal(mutations(f).length,0);
});
for(const [fault,value] of [['lost','network'],['manifest',true],['ambiguous','network']])test(`${fault} preserves uncertainty and revokes capability`,async()=>{
    const f=fixture();f.fault[fault]=value;const tokens=capture(f);
    await assert.rejects(createRun(f.options),e=>{assert.equal(e.state,'UNRESOLVED');assert.equal(e.outcome,'uncertain');assert.equal(e.resourcesMayExist,true);return true;});
    const before=f.calls.length;await assert.rejects(f.adapter.createFresh('network',n.network,{authorization:tokens.network}));assert.equal(f.calls.length,before);assert.equal(mutations(f).length,1);
    assert.notEqual(f.snapshots.at(-1)?.state,'CREATED');
});
test('Daemon mismatch is not-attempted; create transport exception is uncertain',async()=>{
    const before=fixture();before.fault.daemon=true;
    await assert.rejects(createRun(before.options),e=>{assert.equal(e.outcome,'not-attempted');assert.equal(e.code,'DOCKER_NOT_ATTEMPTED_BLOCKED');assert.equal(e.phase,'inventory');assert.equal(e.resourcesMayExist,false);return true;});assert.equal(mutations(before).length,0);
    const during=fixture();during.fault.partial='network';
    await assert.rejects(createRun(during.options),e=>{assert.equal(e.outcome,'uncertain');assert.equal(e.code,'DOCKER_CREATE_UNCERTAIN_PRESERVED');assert.equal(e.phase,'create');assert.equal(e.resourcesMayExist,true);assert.ok(!JSON.stringify(e).includes('RAW_SECRET'));assert.equal(Object.hasOwn(e,'cause'),false);return true;});assert.equal(mutations(during).length,1);
});
test('Known collision preserves approved classification with zero mutation calls',async()=>{
    const f=fixture();f.fault.idempotent='network';await assert.rejects(createRun(f.options),e=>e.outcome==='collision'&&e.code==='DOCKER_KNOWN_COLLISION');assert.equal(mutations(f).length,0);
});
test('Sanitized controller diagnostics read each candidate once without coercion or secret retention',async()=>{
    const f=fixture(),reads={code:0,outcome:0,phase:0};
    f.options.docker={async inventory(){throw {get code(){reads.code++;return reads.code===1?'DOCKER_NOT_ATTEMPTED_BLOCKED':'SECRET';},get outcome(){reads.outcome++;return {toString(){throw Error('SECRET');}};},get phase(){reads.phase++;throw Error('SECRET');},get cause(){throw Error('SECRET');}};}};
    await assert.rejects(createRun(f.options),e=>{assert.equal(e.code,'DOCKER_NOT_ATTEMPTED_BLOCKED');assert.equal(e.outcome,'not-attempted');assert.equal(e.phase,'controller');assert.ok(!JSON.stringify(e).includes('SECRET'));return true;});assert.deepEqual(reads,{code:1,outcome:1,phase:1});assert.equal(mutations(f).length,0);
});
test('Late lock-check await revalidates generation after inventory dispatch revocation',async()=>{
    const f=fixture();let late,release,stall=false;
    f.options.lock=async()=>({async assert(){if(stall){stall=false;await new Promise(r=>{release=r;});}},async release(){}});
    capture(f,{async inventory(derived,token){
        const rows=await f.adapter.inventory(derived,token);
        stall=true;late=verifyAdapterAuthority(token,'inventory');late.catch(()=>{});
        return rows;
    },async create(kind,name,options){
        if(kind==='network'){assert.equal(mutations(f).length,0);release();await assert.rejects(late,/AUTHORIZATION/);}
        return f.adapter.createFresh(kind,name,options);
    }});
    await createRun(f.options);assert.equal(mutations(f).length,5);
});
test('Awaited authority cannot resume after manifest uncertainty revokes its dispatch',async()=>{
    const f=fixture();let late,release,stall=false;f.fault.manifest=true;
    f.options.lock=async()=>({async assert(){if(stall){stall=false;await new Promise(r=>{release=r;});}},async release(){}});
    capture(f,{async create(kind,name,options){
        const receipt=await f.adapter.createFresh(kind,name,options);
        if(kind==='network'){stall=true;late=verifyAdapterAuthority(options.authorization,'create',kind,name);late.catch(()=>{});}
        return receipt;
    }});
    await assert.rejects(createRun(f.options),e=>e.code==='MANIFEST_PUBLICATION_UNCERTAIN'&&e.outcome==='uncertain');
    release();await assert.rejects(late,/AUTHORIZATION/);assert.equal(mutations(f).length,1);
});

test('Initial inventory collision preserves classification before creation dispatch',async()=>{
    const f=fixture();f.fault.collision='volume';
    await assert.rejects(createRun(f.options),e=>{assert.equal(e.outcome,'collision');assert.equal(e.code,'DOCKER_KNOWN_COLLISION');assert.equal(e.phase,'inventory');assert.equal(e.resourcesMayExist,false);return true;});
    assert.equal(mutations(f).length,0);
});

test('Consumed create cannot be downgraded by a misleading approved not-attempted diagnostic',async()=>{
    const f=fixture();f.fault.partial='network';capture(f,{async create(kind,name,options){
        try{return await f.adapter.createFresh(kind,name,options);}catch{throw {code:'DOCKER_NOT_ATTEMPTED_BLOCKED',outcome:'not-attempted',phase:'create',cause:{secret:'SECRET'}};}
    }});
    await assert.rejects(createRun(f.options),e=>{assert.equal(e.outcome,'uncertain');assert.equal(e.code,'DOCKER_CREATE_UNCERTAIN_PRESERVED');assert.equal(e.resourcesMayExist,true);assert.ok(!JSON.stringify(e).includes('SECRET'));return true;});
    assert.equal(mutations(f).length,1);
});
test('Dispatch readiness is disabled throughout manifest publication await',async()=>{
    const f=fixture(),tokens=capture(f),append=f.options.store.append;let checked=0;
    f.options.store.append=async(seq,m)=>{
        if(seq===1){
            const before=mutations(f).length;
            await assert.rejects(verifyAdapterAuthority(tokens.network,'create','network',n.network),/AUTHORIZATION/);
            await assert.rejects(f.adapter.createFresh('network',n.network,{authorization:tokens.network}),/AUTHORIZATION/);
            assert.equal(mutations(f).length,before);checked++;
        }return append(seq,m);
    };
    await createRun(f.options);assert.equal(checked,1);assert.equal(mutations(f).length,5);
});
