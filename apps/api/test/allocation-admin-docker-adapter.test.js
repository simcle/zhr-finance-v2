import test from 'node:test';
import assert from 'node:assert/strict';
import { createDockerAdapter } from '../../../infra/m033b-per-run/docker-adapter.mjs';
import { createRun } from '../../../infra/m033b-per-run/controller.mjs';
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
test('Adapter exposes fixed inventory/create interface only, no arbitrary commands or teardown',()=>{const f=fixture();assert.deepEqual(Object.keys(f.adapter),['inventory','createFresh']);assert.ok(Object.isFrozen(f.adapter));assert.deepEqual(f.calls,[]);});
for(const kind of ['network','data','config','mongo','runner','delete','pull','start'])test(`Missing controller authorization blocks ${kind} without I/O`,async()=>{const f=fixture();await assert.rejects(f.adapter.createFresh(kind,n[kind]));assert.deepEqual(f.calls,[]);});
test('Missing lock fails before transport I/O',async()=>{const f=fixture();await assert.rejects(createRun({...f.options,lock:async()=>({async release(){}})}));assert.equal(f.calls.filter(c=>c[0]==='create').length,0);});
test('Verified mock lifecycle records actual receipts and evidence through existing manifests',async()=>{
    const f=fixture(),m=await createRun(f.options);assert.equal(m.state,'CREATED');assert.equal(m.identities.length,5);
    assert.deepEqual(f.calls.filter(c=>c[0]==='create').map(c=>c[1]),[n.network,n.data,n.config,n.mongo,n.runner]);
    for(const row of m.identities){assert.equal(row.evidence.daemonId,'mock-daemon');assert.match(row.evidence.verificationHash,/^[a-f0-9]{64}$/);}
    for(let i=0;i<f.calls.length;i++)if(f.calls[i][0]==='create')assert.equal(f.calls[i-1][0],'guard');
    assert.equal(f.snapshots.at(-1).identities[4].id,f.resources.get(n.runner).id);
});
for(const type of ['container','network','volume'])test(`Existing ${type} rejects before any creation`,async()=>{const f=fixture();f.fault.collision=type;await assert.rejects(createRun(f.options));assert.equal(f.calls.filter(c=>c[0]==='create').length,0);});
test('Named-volume idempotency never becomes a claim: existing preinspect blocks volume create',async()=>{const f=fixture();f.fault.idempotent='data';await assert.rejects(createRun(f.options));assert.deepEqual(f.calls.filter(c=>c[0]==='create').map(c=>c[1]),[n.network]);});
for(const [fault,kind] of [['daemon',true],['labels','network'],['receipt','network'],['image',true],['network','runner'],['ports','mongo'],['mount','runner'],['partial','data'],['ambiguous','data'],['lost','network'],['manifest',true]])test(`Fail closed with ${fault} mismatch/uncertainty`,async()=>{
    const f=fixture();f.fault[fault]=kind;await assert.rejects(createRun(f.options),e=>{assert.ok(!JSON.stringify(e).includes('RAW_SECRET'));return true;});
    assert.notEqual(f.snapshots.at(-1)?.state,'CREATED');assert.ok(!f.calls.some(c=>['delete','remove','down','pull','build'].includes(c[0])));
    if(fault==='daemon')assert.equal(f.calls.filter(c=>c[0]==='create').length,0);
    if(fault==='lost'||fault==='manifest')assert.equal(f.calls.filter(c=>c[0]==='create').length,1);
});
for(const gate of ['digest','uid','exclusive'])test(`Unverified runtime ${gate} gate stays blocked`,async()=>{
    const f=fixture();if(gate==='digest')f.approval.images.mongo.reference='mongo:8.0';if(gate==='uid')f.approval.secretMapping.uid=501;if(gate==='exclusive')f.approval.exclusiveCreator=false;
    f.options.docker=createDockerAdapter({runId:UUID,transport:f.transport,approval:f.approval});await assert.rejects(createRun(f.options));assert.equal(f.calls.filter(c=>c[0]==='create').length,0);
});
test('Repeated UUID cannot reacquire resources or repeat creation',async()=>{const f=fixture();await createRun(f.options);const before=f.calls.filter(c=>c[0]==='create').length;await assert.rejects(createRun(f.options));assert.equal(f.calls.filter(c=>c[0]==='create').length,before);});

test('Even a live controller capability rejects unsupported operation; capability expires after run',async()=>{
    const f=fixture();let capability;
    f.options.docker={async inventory(derived,token){capability=token;
        await assert.rejects(f.adapter.createFresh('delete',n.network,{authorization:token}),/AUTHORIZATION_REQUIRED/);
        return f.adapter.inventory(derived,token);},createFresh:(...args)=>f.adapter.createFresh(...args)};
    await createRun(f.options);const count=f.calls.length;
    await assert.rejects(f.adapter.createFresh('network',n.network,{authorization:capability}),/AUTHORIZATION_REQUIRED/);
    assert.equal(f.calls.length,count);
});
test('Persisted evidence is detached from transport objects and cannot contain raw environment data',async()=>{
    const f=fixture(),m=await createRun(f.options);const before=structuredClone(m.identities);
    f.resources.get(n.mongo).spec.labels.secret='UNEXPECTED';assert.deepEqual(m.identities,before);
    assert.deepEqual(Object.keys(m.identities[3].evidence).sort(),['createdAt','daemonId','verificationHash']);
    assert.ok(!JSON.stringify(m).includes('runner-password'));
});
