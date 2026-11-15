import test from 'node:test';
import assert from 'node:assert/strict';
import {createReadOnlyEngineTransport} from '../../../infra/m033b-per-run/engine-read-only.mjs';
import {validateInspectionDetails,validateMountPoints} from '../../../infra/m033b-per-run/engine-normalize.mjs';
import {createDockerAdapter} from '../../../infra/m033b-per-run/docker-adapter.mjs';
import {createRun} from '../../../infra/m033b-per-run/controller.mjs';
import {engineFixture,mongoEngineFixture,volumeMount,RUN,N,ID,IMAGE,REF} from '../test-support/docker-engine-fixture.js';
function fixture(raw=mongoEngineFixture()) {
    const calls=[];let realWire=0;
    const ref=raw.container.Config.Image;
    const client=createReadOnlyEngineTransport({socketPath:'/tmp/source-only-mongo-proof.sock',apiVersion:'1.52',daemonId:'fixture-daemon',platform:{os:'linux',architecture:'arm64'},runId:RUN,imagePins:{[ref]:IMAGE},
        httpRequest(){realWire++;throw Error('Real Engine forbidden');},
        async httpGet({path:p}){calls.push(p);raw.onGet?.(p);let body;
            if(p.endsWith('/version'))body=raw.version;else if(p.endsWith('/info'))body=raw.info;
            else if(p==='/v1.52/containers/json?all=1')body=raw.containers;
            else if(p==='/v1.52/networks')body=[raw.network];
            else if(p==='/v1.52/volumes')body={Volumes:[raw.volume,raw.configVolume],Warnings:[]};
            else if(p.includes('/containers/'))body=raw.container;
            else if(p.includes('/images/'))body=raw.image;
            else if(p.includes('/networks/'))body=raw.network;
            else if(p.endsWith('/'+N.data))body=raw.volume;
            else if(p.endsWith('/'+N.config))body=raw.configVolume;
            else assert.fail('Unexpected mock GET');
            return{status:200,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(body))};
        }});
    return {raw,client,calls,noMutation(){assert.equal(realWire,0);assert.deepEqual(Object.keys(client),['inspectDaemon','listResources','inspectImage','inspectResource','close']);},volumeReads(){return calls.filter(p=>p.startsWith('/v1.52/volumes/'));}};
}
test('Valid MongoDB retains every actual MountPoint and exact independent volume proof',async()=>{
    const f=fixture();try{const r=await f.client.inspectResource('mongo',N.mongo);
        assert.deepEqual(r.details.mountPoints,f.raw.container.Mounts);assert.notEqual(r.details.mountPoints,f.raw.container.Mounts);
        assert.deepEqual(f.volumeReads(),['/v1.52/volumes/'+N.data,'/v1.52/volumes/'+N.config]);
        for(const m of r.details.mountPoints.filter(m=>m.Type==='volume')){const v=r.details.volumeInspections.find(v=>v.name===m.Name);assert.equal(m.Source,v.details.mountpoint);assert.equal(m.Driver,v.spec.driver);assert.equal(v.details.daemonId,r.details.daemonId);assert.deepEqual(v.details.references,[ID]);}
        validateInspectionDetails('mongo',r,{id:IMAGE,repoDigests:f.raw.image.RepoDigests,defaults:{entrypoint:f.raw.image.Config.Entrypoint,healthcheck:{mode:'none',test:[],timing:{}}}},[],N,'fixture-daemon');
        f.noMutation();
    }finally{f.client.close();}
});
const defects=[
    ['plugin-only',r=>{r.container.Mounts[0].Driver='unapproved-plugin';}],
    ['same-suffix-source-only',r=>{r.container.Mounts[0].Source='/other/volumes/'+N.data+'/_data';}],
    ['other-volume-source',r=>{r.container.Mounts[0].Source=r.configVolume.Mountpoint;}],
    ['missing-source',r=>{delete r.container.Mounts[0].Source;}],
    ['numeric-source',r=>{r.container.Mounts[0].Source=3;}],
    ['relative-source',r=>{r.container.Mounts[0].Source='relative';}],
    ['missing-driver',r=>{delete r.container.Mounts[0].Driver;}],
    ['wrong-name',r=>{r.container.Mounts[0].Name='foreign';}],
    ['volume-plugin',r=>{r.volume.Driver='unapproved-plugin';}],
    ['missing-volume-mountpoint',r=>{delete r.volume.Mountpoint;}],
    ['numeric-volume-mountpoint',r=>{r.volume.Mountpoint=4;}],
    ['different-volume-mountpoint',r=>{r.volume.Mountpoint='/other/volumes/'+N.data+'/_data';}],
    ['foreign-volume-labels',r=>{r.volume.Labels['com.zhr.run']='foreign';}],
    ['missing-volume-labels',r=>{delete r.volume.Labels;}],
    ['wrong-volume-ID',r=>{r.volume.Name=N.config;}],
    ['foreign-consumer',r=>{r.containers.push({Id:'f'.repeat(64),Names:['/foreign'],State:'exited',Labels:{},Mounts:[volumeMount(N.data)]});}],
    ['duplicate-container-ID',r=>{r.containers.push({...structuredClone(r.containers[0]),Names:['/foreign']});}],
    ['duplicate-container-name',r=>{r.containers.push({...structuredClone(r.containers[0]),Id:'f'.repeat(64)});}],
    ['unknown-mount-Type',r=>{r.containers[0].Mounts[0].Type='invalid';}],
    ['actual-image-ID',r=>{r.container.Image='sha256:'+'f'.repeat(64);}],
    ['inherited-CMD',r=>{r.image.Config.Healthcheck={Test:['CMD','probe']};}],
    ['inherited-CMD-SHELL',r=>{r.image.Config.Healthcheck={Test:['CMD-SHELL','probe']};}],
    ['extra-bind',r=>{r.container.Mounts.push({Type:'bind',Source:'/unexpected',Destination:'/unexpected',Mode:'ro',RW:false,Propagation:'rprivate'});r.container.HostConfig.Mounts.push({Type:'bind',Source:'/unexpected',Target:'/unexpected',ReadOnly:true});}],
    ['published-port',r=>{r.container.NetworkSettings.Ports['27017/tcp']=[{HostIp:'0.0.0.0',HostPort:'27017'}];}],
    ['extra-network',r=>{r.container.NetworkSettings.Networks.foreign={...r.container.NetworkSettings.Networks[N.network],NetworkID:'f'.repeat(64)};}]
];
for(const [name,mutate] of defects)test(`Public MongoDB rejects ${name} without publishing security result`,async()=>{
    const f=fixture();mutate(f.raw);let published=false;
    try{await assert.rejects(f.client.inspectResource('mongo',N.mongo).then(r=>{published=true;return r;}));assert.equal(published,false);
        if(['plugin-only','same-suffix-source-only'].includes(name))assert.deepEqual(f.volumeReads(),['/v1.52/volumes/'+N.data,'/v1.52/volumes/'+N.config]);
        f.noMutation();
    }finally{f.client.close();}
});
for(const alias of ['/data/db/','/data/./db','/data//db'])test(`Canonical duplicate ${alias} rejects inventory, volume and container inspection`,async()=>{
    const f=fixture();const a=volumeMount(N.data),b=volumeMount(N.config,alias);f.raw.containers[0].Mounts=[a,b];f.raw.container.Mounts=[a,b,...f.raw.container.Mounts.filter(m=>m.Type==='bind')];
    try{await assert.rejects(f.client.listResources());await assert.rejects(f.client.inspectResource('data',N.data));await assert.rejects(f.client.inspectResource('mongo',N.mongo));assert.equal(f.volumeReads().filter(p=>p.endsWith(N.config)).length,0);f.noMutation();}finally{f.client.close();}
});
for(const destination of ['relative','//data/db','/data/../db','/data\\db','/data/\n/db'])test('Unsupported destination fails closed through public paths',async()=>{
    const f=fixture();f.raw.container.Mounts[0].Destination=destination;f.raw.containers[0].Mounts[0].Destination=destination;
    try{await assert.rejects(f.client.inspectResource('mongo',N.mongo));await assert.rejects(f.client.listResources());f.noMutation();}finally{f.client.close();}
});
for(const alias of ['/data/db/','/data/./db','/data//db'])test('Standalone lexical alias cannot broaden exact MongoDB mount profile',async()=>{
    const f=fixture();f.raw.container.Mounts[0].Destination=alias;f.raw.container.HostConfig.Mounts[0].Target=alias;f.raw.containers[0].Mounts[0].Destination=alias;
    try{await assert.rejects(f.client.inspectResource('mongo',N.mongo));f.noMutation();}finally{f.client.close();}
});
test('Runner mount evidence and matching actual image identity remain valid',async()=>{
    const f=fixture(engineFixture());try{const r=await f.client.inspectResource('runner',N.runner);assert.deepEqual(r.details.mountPoints,f.raw.container.Mounts);assert.equal(r.spec.imageId,IMAGE);assert.deepEqual(f.volumeReads(),[]);f.noMutation();}finally{f.client.close();}
});
test('Explicit NONE still disables executable image healthcheck after exact volume binding',async()=>{
    const f=fixture();f.raw.image.Config.Healthcheck={Test:['CMD','probe']};f.raw.container.Config.Healthcheck={Test:['NONE']};try{assert.equal((await f.client.inspectResource('mongo',N.mongo)).details.effectiveHealthcheck.state,'disabled');f.noMutation();}finally{f.client.close();}
});
for(const field of ['Driver','Source','Name','Destination','RW','Mode','Propagation'])test(`Adapter detail validation detects retained ${field} tampering`,async()=>{
    const f=fixture();try{const r=await f.client.inspectResource('mongo',N.mongo);const image=await f.client.inspectImage(f.raw.container.Config.Image);
        const m=r.details.mountPoints[0];m[field]=field==='RW'?false:field==='Source'?'/other/volumes/'+N.data+'/_data':field==='Driver'?'unapproved-plugin':'tampered';
        assert.throws(()=>validateInspectionDetails('mongo',r,image,[],N,'fixture-daemon'));f.noMutation();
    }finally{f.client.close();}
});
for(const defect of ['missing-mountPoints','missing-volumes','source-proof','driver-proof','daemon-proof','foreign-reference'])test(`Adapter rejects ${defect} evidence instead of trusting matching legacy spec`,async()=>{
    const f=fixture();try{const r=await f.client.inspectResource('mongo',N.mongo),image=await f.client.inspectImage(f.raw.container.Config.Image);const before=structuredClone(r.spec);
        if(defect==='missing-mountPoints')delete r.details.mountPoints;
        if(defect==='missing-volumes')delete r.details.volumeInspections;
        if(defect==='source-proof')r.details.volumeInspections[0].details.mountpoint='/other/volumes/'+N.data+'/_data';
        if(defect==='driver-proof')r.details.volumeInspections[0].spec.driver='plugin';
        if(defect==='daemon-proof')r.details.volumeInspections[0].details.daemonId='other-daemon';
        if(defect==='foreign-reference')r.details.volumeInspections[0].details.references.push('f'.repeat(64));
        assert.deepEqual(r.spec,before);assert.throws(()=>validateInspectionDetails('mongo',r,image,[],N,'fixture-daemon'));f.noMutation();
    }finally{f.client.close();}
});
test('Valid-shape source conflict reaches canonical identity map, separately from syntax rejection',()=>{
    const a=volumeMount(N.data),b={...volumeMount(N.data,'/other'),Source:'/other/volumes/'+N.data+'/_data'};validateMountPoints([a]);validateMountPoints([b]);
    let reads=0;class Mapping extends Map {get(k){reads++;return super.get(k);}}
    assert.throws(()=>validateMountPoints([a,b],new Mapping()));assert.equal(reads,1);
    reads=0;assert.throws(()=>validateMountPoints([{...a,Source:'relative'}],new Mapping()));assert.equal(reads,0);
});
for(const tamper of [false,true])test(`Controller/adapter consumes concrete MongoDB mount proof: ${tamper?'rejects changed actual driver':'preserves valid proof'}`,async()=>{
    const f=fixture();try{
        const proof=await f.client.inspectResource('mongo',N.mongo),mongoImage=await f.client.inspectImage(f.raw.container.Config.Image);
        const records=new Map(),creates=[],snapshots=[];
        const transport={
            async inspectDaemon(){return{id:'fixture-daemon'};},
            async listResources(){return [...records.values()].map(r=>({id:r.id,name:r.name,labels:r.spec.labels,type:r.name===N.network?'network':[N.data,N.config].includes(r.name)?'volume':'container'}));},
            async inspectResource(kind,name){if(!records.has(name))return null;if(kind==='mongo'){const r=structuredClone(proof);if(tamper)r.details.mountPoints[0].Driver='unapproved-plugin';return r;}return records.get(name);},
            async inspectImage(ref){return ref===f.raw.container.Config.Image?mongoImage:{id:IMAGE,repoDigests:[REF]};},
        };
        function create(name,spec){creates.push(name);const id=name===N.network?f.raw.network.Id:name===N.mongo?ID:name===N.runner?'f'.repeat(64):name;records.set(name,{id,name,spec:structuredClone(spec),createdAt:'2026-11-14T01:00:00Z'});return{id};}
        transport.createNetwork=create;transport.createVolume=create;transport.createContainer=create;
        const approval={daemonId:'fixture-daemon',exclusiveCreator:true,secretMapping:{runId:RUN,uid:1000,gid:1000,mode:0o400,method:'REVIEWED_FILE_MAPPING'},images:{mongo:{id:IMAGE,reference:f.raw.container.Config.Image},runner:{id:IMAGE,reference:REF}}};
        const options={runId:RUN,docker:createDockerAdapter({runId:RUN,transport,approval}),lock:async()=>({async assert(){},async release(){}}),store:{async reserve(){},async append(_s,m){snapshots.push(structuredClone(m));}}};
        if(tamper){await assert.rejects(createRun(options),e=>e.outcome==='uncertain'&&e.resourcesMayExist===true);assert.equal(creates.length,4);assert.equal(snapshots.at(-1).identities.length,3);assert.ok(snapshots.every(s=>s.identities.every(i=>i.kind!=='mongo')));}
        else{const m=await createRun(options);assert.equal(m.state,'CREATED');assert.equal(creates.length,5);assert.equal(m.identities.find(i=>i.kind==='mongo').id,ID);}
        // Above creates are isolated memory functions, never concrete transport APIs.
        f.noMutation();
    }finally{f.client.close();}
});

for(const defect of ['driver','source','labels'])test(`Config volume ${defect} integrity is mandatory independently of data volume`,async()=>{
    const f=fixture();
    if(defect==='driver')f.raw.container.Mounts[1].Driver='unapproved-plugin';
    if(defect==='source')f.raw.container.Mounts[1].Source='/other/volumes/'+N.config+'/_data';
    if(defect==='labels')f.raw.configVolume.Labels['com.zhr.kind']='data';
    try{await assert.rejects(f.client.inspectResource('mongo',N.mongo));assert.ok(f.volumeReads().includes('/v1.52/volumes/'+N.config));f.noMutation();}finally{f.client.close();}
});
test('Exact daemon evidence permits a different Docker data root without inventing host mapping',async()=>{
    const f=fixture();
    for(const [i,v] of [[0,f.raw.volume],[1,f.raw.configVolume]]){
        v.Mountpoint='/daemon/custom/volumes/'+v.Name+'/_data';f.raw.container.Mounts[i].Source=v.Mountpoint;f.raw.containers[0].Mounts[i].Source=v.Mountpoint;
    }
    try{const r=await f.client.inspectResource('mongo',N.mongo);for(const m of r.details.mountPoints.filter(m=>m.Type==='volume'))assert.equal(m.Source,r.details.volumeInspections.find(v=>v.name===m.Name).details.mountpoint);f.noMutation();}finally{f.client.close();}
});
test('Daemon identity change during independent volume reads rejects the entire MongoDB inspection',async()=>{
    const f=fixture();f.raw.onGet=p=>{if(p==='/v1.52/volumes/'+N.config)f.raw.info.ID='different-daemon';};let published=false;
    try{await assert.rejects(f.client.inspectResource('mongo',N.mongo).then(r=>{published=true;return r;}));assert.equal(published,false);f.noMutation();}finally{f.client.close();}
});
