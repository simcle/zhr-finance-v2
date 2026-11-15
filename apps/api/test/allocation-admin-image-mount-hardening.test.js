import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createReadOnlyEngineTransport } from '../../../infra/m033b-per-run/engine-read-only.mjs';
import { normalizeContainer, normalizeImage, normalizeNetwork, validateContainerProfile, validateInspectionDetails, validateMountPoints } from '../../../infra/m033b-per-run/engine-normalize.mjs';
import { engineFixture, volumeMount, RUN, N, ID, IMAGE, REF } from '../test-support/docker-engine-fixture.js';
const dir=fileURLToPath(new URL(`../../../infra/m033b-per-run/.local/${RUN}`,import.meta.url));
function fixture(kind='runner') {
    const raw=engineFixture(),calls=[];let wireCalls=0;
    const ref=kind==='mongo'?'mongo@sha256:'+'e'.repeat(64):REF;
    if(kind==='mongo'){
        raw.image.RepoDigests=[ref];raw.image.Config.Env=['PATH=/usr/bin','MONGO_MAJOR=8.0'];
        raw.container.Name='/'+N.mongo;Object.assign(raw.container.Config,{Image:ref,User:'mongodb',Env:[...raw.image.Config.Env],Labels:{...raw.container.Config.Labels,'com.zhr.kind':'mongo'},Cmd:['mongod','--replSet',N.replicaSet,'--auth','--keyFile','/run/secrets/replica_key','--bind_ip_all','--port','27017']});
        raw.container.HostConfig.ReadonlyRootfs=false;raw.container.HostConfig.Tmpfs=null;
        raw.container.Mounts=[volumeMount(N.data),volumeMount(N.config,'/data/configdb'),
            {Type:'bind',Source:dir+'/replica-key',Destination:'/run/secrets/replica_key',RW:false,Mode:'ro',Propagation:'rprivate'},
            {Type:'bind',Source:dir+'/bootstrap-password',Destination:'/run/secrets/bootstrap_password',RW:false,Mode:'ro',Propagation:'rprivate'}];
        raw.container.HostConfig.Mounts=raw.container.Mounts.map(m=>({Type:m.Type,Source:m.Type==='volume'?m.Name:m.Source,Target:m.Destination,ReadOnly:!m.RW}));
    }
    const client=createReadOnlyEngineTransport({socketPath:'/tmp/source-only-image-mount.sock',apiVersion:'1.52',daemonId:'fixture-daemon',platform:{os:'linux',architecture:'arm64'},runId:RUN,imagePins:{[ref]:IMAGE},
        httpRequest(){wireCalls++;assert.fail('Real wire must never be invoked');},
        async httpGet(request){calls.push(request.path);const p=request.path;
            const body=p.endsWith('/version')?raw.version:p.endsWith('/info')?raw.info:p==='/v1.52/containers/json?all=1'?raw.containers:p==='/v1.52/networks'?[raw.network]:p==='/v1.52/volumes'?{Volumes:kind==='mongo'?[raw.volume,raw.configVolume]:[raw.volume],Warnings:[]}:p.includes('/images/')?raw.image:p.includes('/containers/')?raw.container:p.includes('/networks/')?raw.network:p.endsWith('/'+N.config)?raw.configVolume:raw.volume;
            return{status:200,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(body))};
        }});
    return{raw,client,calls,ref,noMutation(){assert.equal(wireCalls,0);assert.deepEqual(Object.keys(client),['inspectDaemon','listResources','inspectImage','inspectResource','close']);assert.ok(calls.every(p=>/^\/v1\.52\/(version|info|containers|networks|volumes|images)(\/|\?|$)/.test(p)));}};
}
for(const kind of ['runner','mongo']){
    test(`${kind}: public inspection binds matching actual image ID independently of repository digest`,async()=>{
        const f=fixture(kind);try{const r=await f.client.inspectResource(kind,N[kind]);assert.equal(r.spec.imageId,IMAGE);assert.equal(r.spec.image,f.ref);assert.notEqual(f.ref.split('@')[1],IMAGE);assert.deepEqual(r.details.effectiveHealthcheck,{state:'none',source:'image',test:[]});assert.equal(f.calls.filter(p=>p.includes('/images/')).length,1);f.noMutation();}finally{f.client.close();}
    });
    for(const defect of ['container-ID-only','image-ID-only','missing-container-ID','missing-image-ID','malformed-container-ID','malformed-image-ID','wrong-platform','wrong-repository-digest'])test(`${kind}: public inspection rejects ${defect} without publishing security evidence`,async()=>{
        const f=fixture(kind);
        if(defect==='container-ID-only')f.raw.container.Image='sha256:'+'f'.repeat(64);
        if(defect==='image-ID-only')f.raw.image.Id='sha256:'+'f'.repeat(64);
        if(defect==='missing-container-ID')delete f.raw.container.Image;
        if(defect==='missing-image-ID')delete f.raw.image.Id;
        if(defect==='malformed-container-ID')f.raw.container.Image='sha256:invalid';
        if(defect==='malformed-image-ID')f.raw.image.Id='sha256:invalid';
        if(defect==='wrong-platform')f.raw.image.Architecture='amd64';
        if(defect==='wrong-repository-digest')f.raw.image.RepoDigests=[];
        let published=false;
        try{await assert.rejects(f.client.inspectResource(kind,N[kind]).then(r=>{published=true;return r;}));assert.equal(published,false);assert.equal(f.raw.container.Config.Image,f.ref);f.noMutation();}finally{f.client.close();}
    });
    for(const disabled of [false,true])test(`${kind}: matching image ${disabled?'explicit NONE disables':'inherited executable rejects'}`,async()=>{
        const f=fixture(kind);f.raw.image.Config.Healthcheck={Test:['CMD','synthetic-probe']};if(disabled)f.raw.container.Config.Healthcheck={Test:['NONE']};
        try{if(disabled)assert.deepEqual((await f.client.inspectResource(kind,N[kind])).details.effectiveHealthcheck,{state:'disabled',source:'container',test:['NONE']});else await assert.rejects(f.client.inspectResource(kind,N[kind]));f.noMutation();}finally{f.client.close();}
    });
    test(`${kind}: mismatch rejects before accessing healthcheck or assigning effective result`,()=>{
        const f=fixture(kind),r=normalizeContainer(f.raw.container),image=normalizeImage(f.raw.image,f.ref,IMAGE,{os:'linux',architecture:'arm64'});r.spec.imageId='sha256:'+'f'.repeat(64);let reads=0;
        Object.defineProperty(image.defaults,'healthcheck',{get(){reads++;throw Error('Wrong validation stage');}});
        assert.throws(()=>validateContainerProfile(r,kind,N,image,dir,normalizeNetwork(f.raw.network)),e=>e.message==='ENGINE_RESPONSE_UNVERIFIED');
        assert.equal(reads,0);assert.equal(Object.hasOwn(r.details,'effectiveHealthcheck'),false);
        assert.throws(()=>validateInspectionDetails(kind,r,image),e=>e.message==='ENGINE_RESPONSE_UNVERIFIED');assert.equal(reads,0);f.noMutation();f.client.close();
    });
}
function inventoryMount(f,mount){f.raw.containers[0].Mounts=[mount];}
for(const kind of ['runner','mongo'])test(`Canonical ${kind} volume consumer remains authorized`,async()=>{
    const f=fixture();f.raw.containers[0].Names=['/'+N[kind]];f.raw.containers[0].Labels['com.zhr.kind']=kind;inventoryMount(f,volumeMount(N.data));
    try{assert.equal((await f.client.listResources()).filter(r=>r.type==='container').length,1);assert.deepEqual((await f.client.inspectResource('data',N.data)).details.references,[ID]);f.noMutation();}finally{f.client.close();}
});
for(const type of ['bind','tmpfs'])test(`Valid ${type} MountPoint accepted through public runner and inventory inspection`,async()=>{
    const f=fixture();const m=type==='bind'?structuredClone(f.raw.container.Mounts[0]):{Type:'tmpfs',Source:'',Destination:'/tmp',Mode:'',RW:true,Propagation:''};
    if(type==='tmpfs')f.raw.container.Mounts.push(m);inventoryMount(f,m);
    try{const r=await f.client.inspectResource('runner',N.runner);assert.equal(r.spec.mounts.length,1);assert.equal((await f.client.listResources()).length,3);assert.deepEqual((await f.client.inspectResource('data',N.data)).details.references,[]);f.noMutation();}finally{f.client.close();}
});
const badMounts=[
    ['missing-Type',m=>{delete m.Type;}],['invalid-Type',m=>{m.Type='invalid';}],['empty-Type',m=>{m.Type='';}],['null-Type',m=>{m.Type=null;}],['object-Type',m=>{m.Type={};}],
    ['empty-Name',m=>{m.Name='';}],['missing-Name',m=>{delete m.Name;}],['numeric-Name',m=>{m.Name=7;}],
    ['missing-Source',m=>{delete m.Source;}],['relative-Source',m=>{m.Source='relative';}],['numeric-Source',m=>{m.Source=4;}],
    ['missing-Destination',m=>{delete m.Destination;}],['relative-Destination',m=>{m.Destination='relative';}],['missing-Driver',m=>{delete m.Driver;}],['empty-Driver',m=>{m.Driver='';}],
    ['wrong-RW',m=>{m.RW='true';}],['contradictory-mode',m=>{m.Mode='ro';}],['wrong-Mode',m=>{m.Mode=7;}],['wrong-Propagation',m=>{m.Propagation=false;}],
    ...['npipe','cluster','image'].map(type=>[`unsupported-${type}`,m=>{m.Type=type;}]),
    ['nonvolume-with-volume-name',m=>{m.Type='bind';}],['tmpfs-with-volume-source',m=>{m.Type='tmpfs';delete m.Name;delete m.Driver;}]
];
for(const [name,mutate] of badMounts)test(`Malformed ${name} rejects inventory, public volume and container inspections`,async()=>{
    const f=fixture(),m=volumeMount(N.data);mutate(m);inventoryMount(f,m);f.raw.containers[0].Names=['/foreign'];
    // Invalid row following a valid row must not publish a partial extraction.
    f.raw.containers[0].Mounts.unshift(volumeMount(N.config,'/data/configdb'));
    let published=false;
    try{await assert.rejects(f.client.listResources());await assert.rejects(f.client.inspectResource('data',N.data).then(r=>{published=true;return r;}));assert.equal(published,false);
        f.raw.container.Mounts.push(m);await assert.rejects(f.client.inspectResource('runner',N.runner));f.noMutation();
    }finally{f.client.close();}
});
test('Valid unique foreign consumer is rejected instead of adopted',async()=>{
    const f=fixture();f.raw.containers[0].Names=['/foreign'];inventoryMount(f,volumeMount(N.data));try{assert.equal((await f.client.listResources()).length,3);await assert.rejects(f.client.inspectResource('data',N.data));f.noMutation();}finally{f.client.close();}
});
for(const defect of ['duplicate-target','contradictory-source','contradictory-driver','volume-inspect-source','volume-inspect-driver','incomplete-inventory','mixed-invalid'])test(`Volume extraction rejects ${defect} rather than empty references`,async()=>{
    const f=fixture(),m=volumeMount(N.data);inventoryMount(f,m);
    if(defect==='duplicate-target')f.raw.containers[0].Mounts.push(structuredClone(m));
    if(defect==='contradictory-source'||defect==='contradictory-driver'){const other=volumeMount(N.data,'/other');if(defect==='contradictory-source')other.Source='/other/volumes/'+N.data+'/_data';else other.Driver='other';f.raw.containers[0].Mounts.push(other);}
    if(defect==='volume-inspect-source')f.raw.volume.Mountpoint='/other/volumes/'+N.data+'/_data';
    if(defect==='volume-inspect-driver')m.Driver='other';
    if(defect==='incomplete-inventory')delete f.raw.containers[0].Mounts;
    if(defect==='mixed-invalid')f.raw.containers[0].Mounts.push({Type:'invalid',Name:N.data});
    try{await assert.rejects(f.client.inspectResource('data',N.data));f.noMutation();}finally{f.client.close();}
});
test('Same volume with consistent identity at separate targets produces one consumer ID',async()=>{
    const f=fixture();f.raw.containers[0].Mounts=[volumeMount(N.data),volumeMount(N.data,'/other')];try{assert.deepEqual((await f.client.inspectResource('data',N.data)).details.references,[ID]);f.noMutation();}finally{f.client.close();}
});

test('Source-conflict regression reaches identity map after both individual shapes pass',()=>{
    const first=volumeMount(N.data),second={...volumeMount(N.data,'/other'),Source:'/other/volumes/'+N.data+'/_data'};
    validateMountPoints([first]);validateMountPoints([second]);
    let mappingReads=0;
    class ObservedMap extends Map {get(key){mappingReads++;return super.get(key);}}
    assert.throws(()=>validateMountPoints([first,second],new ObservedMap()));assert.equal(mappingReads,1);
});
