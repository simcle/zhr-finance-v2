import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createReadOnlyEngineTransport } from '../../../infra/m033b-per-run/engine-read-only.mjs';
import { normalizeContainer,normalizeImage,normalizeNetwork,validateContainerProfile,validateInspectionDetails,validateVolumeConsumers } from '../../../infra/m033b-per-run/engine-normalize.mjs';
import { engineFixture,RUN,N,ID,NET,IMAGE,REF,volumeMount } from '../test-support/docker-engine-fixture.js';
const dir=fileURLToPath(new URL(`../../../infra/m033b-per-run/.local/${RUN}`,import.meta.url));
function fixture(){
    const raw=engineFixture(),calls=[];
    const options={socketPath:'/private/tmp/mock-normalization-only.sock',apiVersion:'1.52',daemonId:'fixture-daemon',platform:{os:'linux',architecture:'arm64'},runId:RUN,imagePins:{[REF]:IMAGE},
        async httpGet(request){calls.push(request.path);let body;
            const path=request.path;
            if(path.endsWith('/version'))body=raw.version;else if(path.endsWith('/info'))body=raw.info;
            else if(path==='/v1.52/containers/json?all=1')body=raw.containers;
            else if(path==='/v1.52/networks')body=raw.networks??[raw.network];
            else if(path==='/v1.52/volumes')body=raw.volumes??{Volumes:[raw.volume],Warnings:[]};
            else if(path.includes('/containers/'))body=raw.container;
            else if(path.includes('/images/'))body=raw.image;
            else if(path.includes('/networks/'))body=raw.network;
            else if(path.includes('/volumes/'))body=path.endsWith('/'+N.config)?raw.configVolume:raw.volume;
            else assert.fail('Unknown mock GET');
            return{status:200,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(body))};
        }};
    return{raw,calls,options,client:createReadOnlyEngineTransport(options)};
}
test('Omitted container healthcheck resolves through verified image absence',async()=>{
    const f=fixture(),r=await f.client.inspectResource('runner',N.runner);
    assert.deepEqual(r.details.healthcheck,{mode:'inherit',test:[],timing:{}});
    assert.deepEqual(r.details.effectiveHealthcheck,{state:'none',source:'image',test:[]});
    assert.ok(f.calls.some(p=>p.includes('/images/')));
});
test('Explicit disabled container overrides executable image healthcheck',async()=>{
    const f=fixture();f.raw.image.Config.Healthcheck={Test:['CMD','image-probe']};f.raw.container.Config.Healthcheck={Test:['NONE']};
    const r=await f.client.inspectResource('runner',N.runner);assert.deepEqual(r.details.effectiveHealthcheck,{state:'disabled',source:'container',test:['NONE']});
});
for(const form of ['omitted','null','emptyTest','missingTest'])test(`Executable image healthcheck is not hidden by ${form} container config`,async()=>{
    const f=fixture();f.raw.image.Config.Healthcheck={Test:['CMD-SHELL','SYNTHETIC_HEALTHCHECK_COMMAND']};
    if(form==='null')f.raw.container.Config.Healthcheck=null;if(form==='emptyTest')f.raw.container.Config.Healthcheck={Test:[]};if(form==='missingTest')f.raw.container.Config.Healthcheck={};
    await assert.rejects(f.client.inspectResource('runner',N.runner),e=>!e.message.includes('SYNTHETIC_HEALTHCHECK_COMMAND'));
});
for(const kind of ['CMD','CMD-SHELL'])test(`Container ${kind} override is preserved but rejected through public inspection`,async()=>{
    const f=fixture();f.raw.container.Config.Healthcheck={Test:[kind,'SYNTHETIC_EXECUTABLE_PROBE'],Interval:1000000000};
    const normalized=normalizeContainer(f.raw.container);assert.equal(normalized.details.healthcheck.mode,'executable');assert.deepEqual(normalized.details.healthcheck.test,[kind,'SYNTHETIC_EXECUTABLE_PROBE']);
    await assert.rejects(f.client.inspectResource('runner',N.runner));
});
for(const malformed of [{Test:'NONE'},{Test:[7]},{Test:['NONE','extra']},{Test:['CMD']},{Test:['CMD-SHELL','']},{Test:['UNKNOWN','x']},{Test:['NONE'],Timeout:-1},{Test:['NONE'],Injected:'x'}])test('Malformed healthcheck never becomes disabled/absent evidence',async()=>{
    const f=fixture();f.raw.container.Config.Healthcheck=malformed;await assert.rejects(f.client.inspectResource('runner',N.runner));
});
test('Ambiguous image inheritance fails closed even when container Test is empty',async()=>{
    const f=fixture();f.raw.image.Config.Healthcheck={Test:[]};f.raw.container.Config.Healthcheck={Test:[]};await assert.rejects(f.client.inspectResource('runner',N.runner));
});
test('Missing verified image healthcheck evidence rejects profile and adapter details',()=>{
    const f=fixture(),r=normalizeContainer(f.raw.container),image=normalizeImage(f.raw.image,REF,IMAGE,{os:'linux',architecture:'arm64'});delete image.defaults.healthcheck;
    assert.throws(()=>validateContainerProfile(r,'runner',N,image,dir,normalizeNetwork(f.raw.network)));
    assert.throws(()=>validateInspectionDetails('runner',r,image));
});
test('Adapter detail verification rejects falsified or missing effective healthcheck',()=>{
    const f=fixture(),r=normalizeContainer(f.raw.container),image=normalizeImage(f.raw.image,REF,IMAGE,{os:'linux',architecture:'arm64'});validateContainerProfile(r,'runner',N,image,dir,normalizeNetwork(f.raw.network));
    validateInspectionDetails('runner',r,image);
    for(const value of [{state:'disabled',source:'image',test:['NONE']},{state:'none',source:'container',test:[]},{state:'none',source:'image',test:['CMD','probe']},undefined]){
        const changed=structuredClone(r);if(value===undefined)delete changed.details.effectiveHealthcheck;else changed.details.effectiveHealthcheck=value;
        assert.throws(()=>validateInspectionDetails('runner',changed,image));
    }
    validateInspectionDetails('runner',r,image);
});
test('Valid MongoDB profile resolves verified image healthcheck absence',async()=>{
    const f=fixture();const reference='mongo@sha256:'+'e'.repeat(64);
    f.raw.image.RepoDigests=[reference];f.raw.image.Config.Env=['PATH=/usr/local/bin:/usr/bin:/bin','MONGO_MAJOR=8.0','MONGO_VERSION=8.0.16'];f.raw.container.Config.Env=[...f.raw.image.Config.Env];f.raw.container.Name='/'+N.mongo;f.raw.container.Config.Image=reference;f.raw.container.Config.Labels['com.zhr.kind']='mongo';
    f.raw.container.Config.User='mongodb';f.raw.container.HostConfig.ReadonlyRootfs=false;f.raw.container.HostConfig.Tmpfs=null;
    f.raw.container.Config.Cmd=['mongod','--replSet',N.replicaSet,'--auth','--keyFile','/run/secrets/replica_key','--bind_ip_all','--port','27017'];
    const mounts=[{Type:'volume',Name:N.data,Source:'/var/lib/docker/volumes/'+N.data+'/_data',Destination:'/data/db',Driver:'local',Mode:'rw',RW:true,Propagation:''},
        {Type:'volume',Name:N.config,Source:'/var/lib/docker/volumes/'+N.config+'/_data',Destination:'/data/configdb',Driver:'local',Mode:'rw',RW:true,Propagation:''},
        {Type:'bind',Source:dir+'/replica-key',Destination:'/run/secrets/replica_key',Mode:'ro',RW:false,Propagation:'rprivate'},
        {Type:'bind',Source:dir+'/bootstrap-password',Destination:'/run/secrets/bootstrap_password',Mode:'ro',RW:false,Propagation:'rprivate'}];
    f.raw.container.Mounts=mounts;f.raw.container.HostConfig.Mounts=mounts.map(m=>({Type:m.Type,Source:m.Type==='volume'?m.Name:m.Source,Target:m.Destination,ReadOnly:!m.RW}));
    const client=createReadOnlyEngineTransport({...f.options,imagePins:{[reference]:IMAGE}});
    const r=await client.inspectResource('mongo',N.mongo);assert.equal(r.details.effectiveHealthcheck.state,'none');
    f.raw.container.Config.Healthcheck={Test:['CMD','probe']};await assert.rejects(client.inspectResource('mongo',N.mongo));
});
for(const defect of ['sameID-differentName','sameID-sameName','sameName-differentID','sameID-conflictingMetadata','malformedID','noncanonicalName','networkID','networkName','volumeName'])test(`Complete inventory rejects ${defect} without deduplication`,async()=>{
    const f=fixture(),row=structuredClone(f.raw.containers[0]);
    if(defect==='sameID-differentName')row.Names=['/foreign'];
    if(defect==='sameName-differentID')row.Id='f'.repeat(64);
    if(defect==='sameID-conflictingMetadata'){row.Names=['/foreign'];row.Labels={'com.zhr.run':'other'};row.Mounts=[volumeMount(N.data)];}
    if(defect==='malformedID')f.raw.containers[0].Id='invalid';
    else if(defect==='noncanonicalName')f.raw.containers[0].Names=[N.runner];
    else if(defect==='networkID')f.raw.networks=[f.raw.network,{...structuredClone(f.raw.network),Name:'foreign'}];
    else if(defect==='networkName')f.raw.networks=[f.raw.network,{...structuredClone(f.raw.network),Id:'f'.repeat(64)}];
    else if(defect==='volumeName')f.raw.volumes={Volumes:[f.raw.volume,structuredClone(f.raw.volume)],Warnings:[]};
    else f.raw.containers.push(row);
    await assert.rejects(f.client.listResources());assert.ok(f.calls.every(p=>p.startsWith('/v1.52/')));
});
test('Critical duplicate-ID trick cannot hide a foreign volume consumer',async()=>{
    const f=fixture();f.raw.containers.push({...structuredClone(f.raw.containers[0]),Names:['/foreign-consumer'],Mounts:[volumeMount(N.data)]});
    await assert.rejects(f.client.listResources());await assert.rejects(f.client.inspectResource('data',N.data));assert.ok(!f.calls.some(p=>/create|delete|start/.test(p)));
});
for(const consumer of ['runner','mongo'])test(`Authorized ${consumer} volume reference resolves through canonical mapping`,async()=>{
    const f=fixture();f.raw.containers[0].Names=['/'+N[consumer]];f.raw.containers[0].Labels['com.zhr.kind']=consumer;f.raw.containers[0].Mounts=[volumeMount(N.data)];
    const r=await f.client.inspectResource('data',N.data);assert.deepEqual(r.details.references,[ID]);
});
test('Unknown and foreign consumer IDs are rejected rather than first-match resolved',()=>{
    assert.throws(()=>validateVolumeConsumers([ID],new Map(),[N.mongo,N.runner]));
    assert.throws(()=>validateVolumeConsumers([ID],new Map([[ID,{id:ID,name:'foreign'}]]),[N.mongo,N.runner]));
});
for(const missing of [false,true])test(`Container inventory ${missing?'incomplete':'empty'} is never guessed`,async()=>{
    const f=fixture();f.raw.containers=missing?undefined:[];
    if(missing)await assert.rejects(f.client.listResources());else{assert.equal((await f.client.listResources()).filter(r=>r.type==='container').length,0);assert.deepEqual((await f.client.inspectResource('data',N.data)).details.references,[]);}
});
for(const marker of ['name=no-new-privileges','name=seccomp,profile=builtin','name=apparmor','name=selinux','name=rootless','name=userns','name=cgroupns'])test(`Exact daemon marker ${marker} remains supported`,async()=>{
    const f=fixture();f.raw.info.SecurityOptions=[marker];assert.deepEqual((await f.client.inspectDaemon()).securityOptions,[marker]);
});
for(const marker of ['name=no-new-privileges:true','name=no-new-privileges-extra','prefix-name=no-new-privileges','name=no-new-privileges,suffix=x','name=unknown','no-new-privileges'])test(`Unsupported daemon marker substitution rejects`,async()=>{
    const f=fixture();f.raw.info.SecurityOptions=[marker];await assert.rejects(f.client.inspectDaemon());
});
test('Daemon no-new-privileges never substitutes for container SecurityOpt',async()=>{
    const f=fixture();f.raw.info.SecurityOptions.push('name=no-new-privileges');f.raw.container.HostConfig.SecurityOpt=[];await assert.rejects(f.client.inspectResource('runner',N.runner));
});

test('Exact run-like consumer name with foreign labels cannot authorize volume use',async()=>{
    const f=fixture();f.raw.containers[0].Labels['com.zhr.run']='foreign';f.raw.containers[0].Mounts=[volumeMount(N.data)];await assert.rejects(f.client.inspectResource('data',N.data));
});

for(const field of ['Interval','Timeout','StartPeriod','StartInterval'])test(`Docker minimum healthcheck duration rejects sub-millisecond ${field}`,async()=>{
    const f=fixture();f.raw.container.Config.Healthcheck={Test:['NONE'],[field]:1};await assert.rejects(f.client.inspectResource('runner',N.runner));
});
test('Disabled healthcheck retains valid inheritance-zero and nanosecond timing metadata',async()=>{
    const f=fixture();f.raw.container.Config.Healthcheck={Test:['NONE'],Interval:0,Timeout:1000000,StartPeriod:0,StartInterval:1000000,Retries:0};
    const r=await f.client.inspectResource('runner',N.runner);assert.deepEqual(r.details.healthcheck.timing,{Interval:0,Timeout:1000000,StartPeriod:0,StartInterval:1000000,Retries:0});assert.equal(r.details.effectiveHealthcheck.state,'disabled');
});
