import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadOnlyEngineTransport } from '../../../infra/m033b-per-run/engine-read-only.mjs';
import { normalizeContainer,normalizeNetwork,normalizeVolume,normalizeImage,validateContainerProfile } from '../../../infra/m033b-per-run/engine-normalize.mjs';
import { engineFixture,RUN,N,ID,NET,IMAGE,REF,volumeMount } from '../test-support/docker-engine-fixture.js';
function fixture(){
    const raw=engineFixture(),calls=[],fault={};
    const options={socketPath:'/private/tmp/explicit-mock-only.sock',apiVersion:'1.52',daemonId:'fixture-daemon',platform:{os:'linux',architecture:'arm64'},runId:RUN,imagePins:{[REF]:IMAGE},timeoutMS:30,
        async httpGet(request){
            calls.push(request);let body;
            if(fault.hang)return new Promise(()=>{});
            if(request.path.endsWith('/version'))body=raw.version;
            else if(request.path.endsWith('/info'))body=raw.info;
            else if(request.path.endsWith('/containers/json?all=1'))body=raw.containers;
            else if(request.path==='/v1.52/networks')body=[raw.network];
            else if(request.path==='/v1.52/volumes')body={Volumes:[raw.volume],Warnings:[]};
            else if(request.path.includes('/containers/'))body=raw.container;
            else if(request.path.includes('/networks/'))body=raw.network;
            else if(request.path.includes('/volumes/'))body=raw.volume;
            else if(request.path.includes('/images/'))body=raw.image;
            else assert.fail('Unsupported path');
            if(fault.target404&&request.path.includes(fault.target404))return{status:404,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify({message:fault.message}))};
            const buffer=Buffer.from(fault.json?'not-json':JSON.stringify(body));
            return{status:fault.status??200,headers:{'content-type':'application/json',...(fault.header??{})},body:fault.oversize?Buffer.alloc(1048577):buffer};
        }};
    return{raw,calls,fault,options,client:createReadOnlyEngineTransport(options)};
}
test('Construction performs zero requests and only read/close methods are exposed',()=>{const f=fixture();assert.deepEqual(f.calls,[]);assert.deepEqual(Object.keys(f.client),['inspectDaemon','listResources','inspectImage','inspectResource','close']);assert.ok(Object.isFrozen(f.client));});
for(const field of ['socketPath','apiVersion','daemonId','platform'])test(`Explicit ${field} configuration is mandatory`,()=>{const f=fixture();delete f.options[field];assert.throws(()=>createReadOnlyEngineTransport(f.options));});
for(const bad of ['tcp://localhost:2375','unix:///var/run/docker.sock','relative.sock','/private/tmp/../docker.sock'])test(`Reject noncanonical/nonlocal socket configuration`,()=>{const f=fixture();assert.throws(()=>createReadOnlyEngineTransport({...f.options,socketPath:bad}));});
test('Daemon identity/version/platform are read from actual Engine response',async()=>{const f=fixture();const d=await f.client.inspectDaemon();assert.equal(d.id,'fixture-daemon');assert.equal(d.serverVersion,'29.1.3');assert.equal(d.apiVersion,'1.52');assert.deepEqual(f.calls.map(c=>c.path),['/v1.52/version','/v1.52/info']);assert.ok(f.calls.every(c=>c.socketPath===f.options.socketPath));});
for(const defect of ['daemon','api','version','platform'])test(`Reject mismatched ${defect}`,async()=>{const f=fixture();if(defect==='daemon')f.raw.info.ID='other';if(defect==='api')f.raw.version.ApiVersion='1.53';if(defect==='version')f.raw.version.Version='28.0.0';if(defect==='platform')f.raw.version.Arch='amd64';await assert.rejects(f.client.inspectDaemon());});
for(const status of [401,403,404,500,206,301])test(`HTTP ${status} never becomes an empty inventory`,async()=>{const f=fixture();f.fault.status=status;await assert.rejects(f.client.listResources());});
for(const fault of ['json','oversize','hang'])test(`Reject ${fault} response without raw output or fallback`,async()=>{const f=fixture();f.fault[fault]=true;await assert.rejects(f.client.inspectDaemon(),e=>e.message==='ENGINE_READ_FAILED');assert.equal(f.calls.length,1);assert.equal(f.calls[0].signal.aborted,true);});
for(const header of [{'content-length':'999'},{'content-encoding':'gzip'},{'content-range':'items 0-2/4'},{link:'next'}])test('Incomplete/encoded/paginated response rejects',async()=>{const f=fixture();f.fault.header=header;await assert.rejects(f.client.listResources());});
test('Inventory covers stopped containers, networks and volumes with no filters or limits',async()=>{
    const f=fixture(),rows=await f.client.listResources();assert.deepEqual(rows.map(r=>r.type),['container','network','volume']);assert.equal(rows[0].name,N.runner);assert.equal(rows[2].name,N.data);
    assert.ok(f.calls.some(c=>c.path==='/v1.52/containers/json?all=1'));assert.ok(!f.calls.some(c=>/filter|limit/.test(c.path)));
});
for(const defect of ['missingMounts','duplicate','wrongLabels','missingID'])test(`Inventory rejects malformed ${defect}`,async()=>{const f=fixture();if(defect==='missingMounts')delete f.raw.containers[0].Mounts;if(defect==='duplicate')f.raw.containers.push(f.raw.containers[0]);if(defect==='wrongLabels')f.raw.containers[0].Labels='bad';if(defect==='missingID')delete f.raw.containers[0].Id;await assert.rejects(f.client.listResources());});
test('Exact resource names prevent prefix lookup, path traversal and arbitrary operation',async()=>{const f=fixture();for(const [kind,name] of [['exec',N.mongo],['mongo','../mongo'],['network',N.network+'-other'],['data','zhr_finance_v2']])await assert.rejects(f.client.inspectResource(kind,name));assert.deepEqual(f.calls,[]);});
for(const [kind,message] of [['runner',`No such container: ${N.runner}`],['network',`network ${N.network} not found`],['data',`get ${N.data}: no such volume`]])test(`Exact reliable 404 proves ${kind} absence only`,async()=>{const f=fixture();f.fault.target404=kind==='runner'?'/containers/':kind==='network'?'/networks/':'/volumes/';f.fault.message=message;assert.equal(await f.client.inspectResource(kind,N[kind]),null);});
test('Unrecognized 404 message cannot prove absence',async()=>{const f=fixture();f.fault.target404='/containers/';f.fault.message='unknown proxy failure SECRET';await assert.rejects(f.client.inspectResource('runner',N.runner),e=>!e.message.includes('SECRET'));});
test('Actual container normalizer preserves image, mounts, ports, entrypoint and security settings',async()=>{const f=fixture(),r=await f.client.inspectResource('runner',N.runner);assert.equal(r.id,ID);assert.equal(r.spec.imageId,IMAGE);assert.equal(r.spec.user,'1000:1000');assert.equal(r.spec.readOnly,true);assert.deepEqual(r.spec.networks,[NET]);assert.deepEqual(r.details.entrypoint,['docker-entrypoint.sh']);assert.equal(r.spec.mounts[0].target,'/run/secrets/runner_password');});
for(const defect of ['readonly','ports','network','mount','labels','entrypoint','command','environment','missingSecurity','gateway','driver','ipam','endpoint'])test(`Reject unexpected actual ${defect}`,async()=>{
    const f=fixture();const c=f.raw.container;
    if(defect==='readonly')c.HostConfig.ReadonlyRootfs=false;
    if(defect==='ports')c.NetworkSettings.Ports['27017/tcp']=[{HostIp:'0.0.0.0',HostPort:'27017'}];
    if(defect==='network')c.NetworkSettings.Networks.foreign={...c.NetworkSettings.Networks[N.network],NetworkID:'e'.repeat(64)};
    if(defect==='mount')c.Mounts[0].Source='/var/run/docker.sock';
    if(defect==='labels')c.Config.Labels['com.zhr.run']='foreign';
    if(defect==='entrypoint')c.Config.Entrypoint=['sh','-c'];
    if(defect==='command')c.Config.Cmd=['sh'];
    if(defect==='environment')c.Config.Env.push('PASSWORD=SECRET');
    if(defect==='missingSecurity')delete c.HostConfig.ReadonlyRootfs;
    if(defect==='gateway')c.NetworkSettings.Networks[N.network].Gateway='172.25.0.1';
    if(defect==='driver')f.raw.network.Driver='overlay';
    if(defect==='ipam')f.raw.network.IPAM.Config[0].Gateway='172.25.0.1';
    if(defect==='endpoint')f.raw.network.Containers['f'.repeat(64)]={Name:'development-mongodb',EndpointID:'e'.repeat(64),IPv4Address:'172.25.0.2/16',IPv6Address:''};
    await assert.rejects(f.client.inspectResource('runner',N.runner));
});
test('Volume metadata and usage come from Engine and complete stopped-container inventory',async()=>{const f=fixture();f.raw.containers[0].Mounts=[volumeMount(N.data)];const v=await f.client.inspectResource('data',N.data);assert.equal(v.id,N.data);assert.equal(v.details.mountpoint,`/var/lib/docker/volumes/${N.data}/_data`);assert.deepEqual(v.details.references,[ID]);});
for(const defect of ['id','digest','platform','mutable'])test(`Immutable image ${defect} mismatch rejects`,async()=>{const f=fixture();if(defect==='id')f.raw.image.Id='sha256:'+'e'.repeat(64);if(defect==='digest')f.raw.image.RepoDigests=[];if(defect==='platform')f.raw.image.Architecture='amd64';await assert.rejects(f.client.inspectImage(defect==='mutable'?'zhr-m033b-runner:latest':REF));if(defect==='mutable')assert.equal(f.calls.length,0);});
test('Missing actual image pin remains blocked without any Engine call',async()=>{const f=fixture();const c=createReadOnlyEngineTransport({...f.options,imagePins:{}});await assert.rejects(c.inspectImage(REF));assert.equal(f.calls.length,0);});
test('Closed client does not reconnect or fallback',async()=>{const f=fixture();f.client.close();await assert.rejects(f.client.inspectDaemon());assert.equal(f.calls.length,0);});

import { EventEmitter } from 'node:events';
import { createDockerAdapter } from '../../../infra/m033b-per-run/docker-adapter.mjs';
import { createRun } from '../../../infra/m033b-per-run/controller.mjs';
for(const defect of ['none','oversize','truncated','error'])test(`Built-in HTTP request path uses GET and bounded lifecycle: ${defect}`,async()=>{
    const f=fixture(),requests=[];
    function httpRequest(options,callback){
        requests.push(options);assert.equal(options.method,'GET');assert.equal(options.agent,false);assert.equal(options.socketPath,f.options.socketPath);assert.equal(options.headers.Connection,'close');
        const req=new EventEmitter();req.destroy=()=>{req.emit('error',Error('SYNTHETIC_WIRE_SECRET'));};
        req.end=()=>queueMicrotask(()=>{
            if(defect==='error'){req.emit('error',Error('SYNTHETIC_WIRE_SECRET'));return;}
            const res=new EventEmitter();res.destroy=()=>{};res.statusCode=200;res.headers={'content-type':'application/json'};res.complete=defect!=='truncated';callback(res);
            const body=defect==='oversize'?Buffer.alloc(1048577):Buffer.from(JSON.stringify(options.path.endsWith('/version')?f.raw.version:f.raw.info));res.emit('data',body);res.emit('end');
        });return req;
    }
    const c=createReadOnlyEngineTransport({...f.options,httpGet:undefined,httpRequest});
    if(defect==='none'){assert.equal((await c.inspectDaemon()).id,'fixture-daemon');assert.equal(requests.length,2);}
    else await assert.rejects(c.inspectDaemon(),e=>e.message==='ENGINE_READ_FAILED'&&!e.message.includes('SYNTHETIC_WIRE_SECRET'));
    c.close();
});
test('Close aborts a pending injected request without awaiting its timeout',async()=>{
    const f=fixture();f.fault.hang=true;const c=createReadOnlyEngineTransport({...f.options,timeoutMS:5000});
    const pending=c.inspectDaemon();await new Promise(r=>setImmediate(r));c.close();await assert.rejects(pending);assert.equal(f.calls.length,1);assert.equal(f.calls[0].signal.aborted,true);
});
test('Empty complete Engine inventory is valid; partial inventory is not empty',async()=>{
    const f=fixture(),wire=f.options.httpGet;
    const httpGet=async request=>{
        if(request.path==='/v1.52/containers/json?all=1'||request.path==='/v1.52/networks')return{status:200,headers:{'content-type':'application/json'},body:Buffer.from('[]')};
        if(request.path==='/v1.52/volumes')return{status:200,headers:{'content-type':'application/json'},body:Buffer.from('{"Volumes":null,"Warnings":null}')};
        return wire(request);
    };
    assert.deepEqual(await createReadOnlyEngineTransport({...f.options,httpGet}).listResources(),[]);
    const partial=async request=>request.path==='/v1.52/volumes'?{status:200,headers:{'content-type':'application/json'},body:Buffer.from('{"Volumes":[],"Warnings":["partial inventory"]}')}:httpGet(request);
    await assert.rejects(createReadOnlyEngineTransport({...f.options,httpGet:partial}).listResources());
});
test('Read-only concrete transport fits adapter inventory but cannot provision any resource',async()=>{
    const f=fixture(),wire=f.options.httpGet;const paths=[];
    const httpGet=async request=>{
        paths.push(request.path);
        if(request.path==='/v1.52/containers/json?all=1'||request.path==='/v1.52/networks')return{status:200,headers:{'content-type':'application/json'},body:Buffer.from('[]')};
        if(request.path==='/v1.52/volumes')return{status:200,headers:{'content-type':'application/json'},body:Buffer.from('{"Volumes":[],"Warnings":[]}')};
        if(request.path===`/v1.52/networks/${N.network}`)return{status:404,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify({message:`network ${N.network} not found`}))};
        return wire(request);
    };
    const transport=createReadOnlyEngineTransport({...f.options,httpGet});
    const approval={daemonId:'fixture-daemon',exclusiveCreator:true,secretMapping:{runId:RUN,uid:1000,gid:1000,mode:0o400,method:'REVIEWED_FILE_MAPPING'},images:{mongo:{id:IMAGE,reference:'mongo@sha256:'+'e'.repeat(64)},runner:{id:IMAGE,reference:REF}}};
    const adapter=createDockerAdapter({runId:RUN,transport,approval});
    const snapshots=[];
    await assert.rejects(createRun({runId:RUN,docker:adapter,lock:async()=>({async assert(){},async release(){}}),store:{async reserve(){},async append(_s,m){snapshots.push(structuredClone(m));}}}),e=>e.outcome==='not-attempted'&&!e.resourcesMayExist);
    assert.ok(snapshots.every(m=>m.identities.length===0));assert.equal(Object.hasOwn(transport,'createNetwork'),false);assert.ok(paths.every(p=>p.startsWith('/v1.52/')));
});

test('Concrete network post-inspection fits adapter receipt verification without echoing expected spec',async()=>{
    const f=fixture(),wire=f.options.httpGet;let created=false,mutations=0;
    const httpGet=async request=>{
        if(request.path==='/v1.52/containers/json?all=1')return{status:200,headers:{'content-type':'application/json'},body:Buffer.from('[]')};
        if(request.path==='/v1.52/networks')return{status:200,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(created?[f.raw.network]:[]))};
        if(request.path==='/v1.52/volumes')return{status:200,headers:{'content-type':'application/json'},body:Buffer.from('{"Volumes":[],"Warnings":[]}')};
        if(request.path===`/v1.52/networks/${N.network}`&&!created)return{status:404,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify({message:`network ${N.network} not found`}))};
        if(request.path===`/v1.52/volumes/${N.data}`)return{status:404,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify({message:`get ${N.data}: no such volume`}))};
        return wire(request);
    };
    const ro=createReadOnlyEngineTransport({...f.options,httpGet});
    const transport={...ro,async createNetwork(name){assert.equal(name,N.network);created=true;mutations++;return{id:NET};}};
    const approval={daemonId:'fixture-daemon',exclusiveCreator:true,secretMapping:{runId:RUN,uid:1000,gid:1000,mode:0o400,method:'REVIEWED_FILE_MAPPING'},images:{mongo:{id:IMAGE,reference:'mongo@sha256:'+'e'.repeat(64)},runner:{id:IMAGE,reference:REF}}};
    const snapshots=[];
    await assert.rejects(createRun({runId:RUN,docker:createDockerAdapter({runId:RUN,transport,approval}),lock:async()=>({async assert(){},async release(){}}),store:{async reserve(){},async append(_s,m){snapshots.push(structuredClone(m));}}}));
    assert.equal(mutations,1);assert.equal(snapshots.at(-1).identities.length,1);assert.equal(snapshots.at(-1).identities[0].id,NET);
});
test('Foreign volume consumer makes otherwise valid run volume ineligible',async()=>{
    const f=fixture();f.raw.containers[0].Names=['/development-protected'];f.raw.containers[0].Mounts=[volumeMount(N.data)];await assert.rejects(f.client.inspectResource('data',N.data));
});

test('Image normalizer preserves actual Cmd/User and distinguishes missing from null declarations',()=>{
    const f=fixture(),raw=f.raw.image;
    let image=normalizeImage(raw,REF,IMAGE,f.options.platform);
    assert.equal(image.declarations.Cmd,'missing');assert.equal(image.declarations.User,'missing');assert.ok(!Object.hasOwn(image.defaults,'command'));
    raw.Config.Cmd=null;raw.Config.User='';raw.Config.Entrypoint=null;
    image=normalizeImage(raw,REF,IMAGE,f.options.platform);
    assert.equal(image.defaults.command,null);assert.equal(image.defaults.user,'');assert.equal(image.declarations.Cmd,'null');assert.equal(image.declarations.Entrypoint,'null');
    raw.Config.Cmd=['actual-command'];raw.Config.User='actual-user';
    image=normalizeImage(raw,REF,IMAGE,f.options.platform);assert.deepEqual(image.defaults.command,['actual-command']);assert.equal(image.defaults.user,'actual-user');
    raw.Config.Cmd=['changed'];assert.deepEqual(image.defaults.command,['actual-command']);
});
for(const field of ['Cmd','User'])test(`Image normalizer rejects malformed actual ${field}`,()=>{const f=fixture();f.raw.image.Config[field]=42;assert.throws(()=>normalizeImage(f.raw.image,REF,IMAGE,f.options.platform));});
test('Exact image 404 proves absence; unrelated image errors remain failures',async()=>{
    const f=fixture();f.fault.target404='/images/';f.fault.message=`No such image: ${REF}`;assert.equal(await f.client.inspectImage(REF),null);
    f.fault.message='proxy SECRET failure';await assert.rejects(f.client.inspectImage(REF));f.client.close();
});
test('Internal read guard runs before and after each fixed GET and can stop dispatch',async()=>{
    const f=fixture();let guards=0;const client=createReadOnlyEngineTransport({...f.options,readGuard:async()=>{guards++;}});
    await client.inspectDaemon();assert.equal(guards,4);assert.equal(f.calls.length,2);client.close();
    const blocked=createReadOnlyEngineTransport({...f.options,readGuard:async()=>{throw Error('SECRET');}});const before=f.calls.length;await assert.rejects(blocked.inspectDaemon(),e=>e.message==='ENGINE_READ_FAILED');assert.equal(f.calls.length,before);blocked.close();
});
