import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createControlledDockerAdapter} from '../../../infra/m033b-per-run/engine-create.mjs';
import {createRun} from '../../../infra/m033b-per-run/controller.mjs';
import {engineFixture,mongoEngineFixture,RUN,N,NET,ID,IMAGE,REF} from '../test-support/docker-engine-fixture.js';
function fixture(){
    const base=engineFixture(),mongo=mongoEngineFixture(),runner=engineFixture();runner.container.Id='f'.repeat(64);
    mongo.image.Config.Volumes={'/data/db':{},'/data/configdb':{}};runner.image.Config.Volumes={};
    const live=new Map(),calls=[],posts=[],snapshots=[],fault={};let locked=true,reserved=false;
    const reply=(body,status=200)=>({status,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(body))});
    const approval={daemonId:'fixture-daemon',exclusiveCreator:true,secretMapping:{runId:RUN,uid:1000,gid:1000,mode:0o400,method:'REVIEWED_FILE_MAPPING'},images:{mongo:{id:IMAGE,reference:mongo.container.Config.Image},runner:{id:IMAGE,reference:REF}}};
    const engine={socketPath:'/tmp/mock-create-only.sock',apiVersion:'1.52',daemonId:'fixture-daemon',platform:{os:'linux',architecture:'arm64'},timeoutMS:30,
        async httpGet({path:p}){calls.push(['GET',p]);
            if(p.endsWith('/version'))return reply(base.version);if(p.endsWith('/info'))return reply({...base.info,ID:fault.daemon?'wrong':base.info.ID});
            if(p==='/v1.52/containers/json?all=1')return reply([...live.values()].filter(r=>r.Type==='container').map(r=>({Id:r.raw.Id,Names:[r.raw.Name],State:'created',Labels:r.raw.Config.Labels,Mounts:r.raw.Mounts})));
            if(p==='/v1.52/networks')return reply([...live.values()].filter(r=>r.Type==='network').map(r=>r.raw));
            if(p==='/v1.52/volumes')return reply({Volumes:[...live.values()].filter(r=>r.Type==='volume').map(r=>r.raw),Warnings:[]});
            if(p.includes('/images/')){const r=decodeURIComponent(p).includes('zhr-m033b-runner')?runner.image:mongo.image;return reply(r);}
            let name=p.split('/').at(-1);if(name==='json')name=p.split('/').at(-2);
            const row=live.get(name);
            if(!row)return reply({message:p.includes('/containers/')?`No such container: ${name}`:p.includes('/networks/')?`network ${name} not found`:`get ${name}: no such volume`},404);
            if(fault.postInspect&&posts.length)return reply({message:'RAW_ENGINE_SECRET'},500);
            return reply(row.raw);
        },
        httpRequest(options,callback){
            assert.equal(options.method,'POST');assert.equal(options.socketPath,engine.socketPath);assert.equal(options.agent,false);assert.equal(options.headers.Connection,'close');
            const req=new EventEmitter();req.destroy=()=>{};
            if(fault.connect)throw Error('RAW_CONNECTION_SECRET');
            req.end=bytes=>{const body=JSON.parse(bytes.toString());assert.equal(String(bytes.length),options.headers['Content-Length']);posts.push({path:options.path,body});calls.push(['POST',options.path]);
                if(fault.beforeTransmit)return;
                queueMicrotask(()=>{
                    const p=options.path;let name,id,out;
                    if(p==='/v1.52/networks/create'){name=body.Name;id=NET;const raw=structuredClone(base.network);Object.assign(raw,{Name:name,Labels:body.Labels,Driver:body.Driver,Internal:body.Internal,EnableIPv6:body.EnableIPv6,Options:body.Options});live.set(name,{Type:'network',raw});out={Id:id,Warning:''};}
                    else if(p==='/v1.52/volumes/create'){name=body.Name;id=name;const raw=structuredClone(name===N.data?base.volume:base.configVolume);Object.assign(raw,{Name:name,Driver:body.Driver,Labels:body.Labels,Options:body.DriverOpts});live.set(name,{Type:'volume',raw});out=structuredClone(raw);}
                    else{
                        assert.ok(p.startsWith('/v1.52/containers/create?name='));const q=new URLSearchParams(p.split('?')[1]);name=q.get('name');assert.equal(q.get('platform'),'linux/arm64');
                        const raw=structuredClone(name===N.mongo?mongo.container:runner.container);id=raw.Id;Object.assign(raw.Config,{Image:body.Image,User:body.User,Env:body.Env,Entrypoint:body.Entrypoint,Cmd:body.Cmd,Labels:body.Labels,Healthcheck:body.Healthcheck});
                        Object.assign(raw.HostConfig,body.HostConfig);raw.HostConfig.Tmpfs=body.HostConfig.Tmpfs??null;
                        raw.Mounts=body.HostConfig.Mounts.map(m=>m.Type==='volume'?{Type:'volume',Name:m.Source,Source:live.get(m.Source).raw.Mountpoint,Driver:live.get(m.Source).raw.Driver,Destination:m.Target,Mode:m.ReadOnly?'ro':'rw',RW:!m.ReadOnly,Propagation:''}:{Type:'bind',Source:m.Source,Destination:m.Target,Mode:m.ReadOnly?'ro':'rw',RW:!m.ReadOnly,Propagation:'rprivate'});
                        live.set(name,{Type:'container',raw});out={Id:id,Warnings:[]};
                    }
                    if(fault.onCreated)fault.onCreated(name,live.get(name).raw);
                    if(fault.extraResource)live.set('unexpected',{Type:'volume',raw:{...structuredClone(base.volume),Name:'unexpected',Labels:{}}});
                    if(fault.lockAfter)locked=false;
                    if(fault.afterTransmit)return;
                    const res=new EventEmitter();res.destroy=()=>{};res.complete=!fault.truncated;res.statusCode=fault.status??201;res.headers={'content-type':'application/json',...(fault.header??{})};callback(res);
                    if(fault.networkResponse&&p==='/v1.52/networks/create')out=fault.networkResponse(out);
                    if(fault.id)out.Id='invalid';if(fault.volumeResponse&&name===N.data)out.Name='existing-other';
                    const data=fault.oversize?Buffer.alloc(1048577):Buffer.from(fault.malformed?'not JSON':JSON.stringify(out));res.emit('data',data);res.emit('end');
                });
            };return req;
        }};
    const adapter=createControlledDockerAdapter({runId:RUN,approval,engine});
    const options={runId:RUN,docker:adapter,lock:async()=>({async assert(){if(!locked)throw Error('LOCK_LOST');},async release(){}}),store:{async reserve(){if(reserved)throw Error('Duplicate');reserved=true;},async append(seq,m){if(fault.manifest&&seq===1)throw Error('RAW_MANIFEST_SECRET');snapshots.push(structuredClone(m));}}};
    return{base,mongo,runner,live,calls,posts,snapshots,fault,engine,approval,adapter,options,setLock(v){locked=v;}};
}
test('Construction exposes only the existing capability-gated adapter, zero I/O',()=>{const f=fixture();assert.deepEqual(Object.keys(f.adapter),['inventory','createFresh']);assert.ok(Object.isFrozen(f.adapter));assert.deepEqual(f.calls,[]);assert.deepEqual(f.posts,[]);});
test('Authorized ordered lifecycle builds fixed API requests and records actual evidence',async()=>{
    const f=fixture(),m=await createRun(f.options);assert.equal(m.state,'CREATED');assert.equal(f.posts.length,5);assert.equal(m.identities.length,5);
    assert.deepEqual(f.posts.slice(0,3).map(p=>p.path),['/v1.52/networks/create','/v1.52/volumes/create','/v1.52/volumes/create']);
    assert.deepEqual(f.posts[0].body,{Name:N.network,Driver:'bridge',Scope:'local',Internal:true,EnableIPv6:false,Attachable:false,Ingress:false,Options:{'com.docker.network.bridge.gateway_mode_ipv4':'isolated','com.docker.network.bridge.enable_ip_masquerade':'false'},Labels:{'com.zhr.run':RUN,'com.docker.compose.project':N.project,'com.zhr.kind':'network'}});
    for(const [i,kind] of [[1,'data'],[2,'config']])assert.deepEqual(f.posts[i].body,{Name:N[kind],Driver:'local',DriverOpts:{},Labels:{'com.zhr.run':RUN,'com.docker.compose.project':N.project,'com.zhr.kind':kind}});
    for(const [i,kind] of [[3,'mongo'],[4,'runner']]){const b=f.posts[i].body;assert.equal(b.Image,f.approval.images[kind].reference);assert.equal(b.HostConfig.NetworkMode,NET);assert.deepEqual(b.HostConfig.PortBindings,{});assert.equal(b.HostConfig.Privileged,false);assert.deepEqual(b.HostConfig.CapDrop,['ALL']);assert.deepEqual(b.Healthcheck,{Test:['NONE']});assert.deepEqual(b.Volumes,{});assert.ok(b.HostConfig.Mounts.every(m=>!m.Source.includes('docker.sock')));const row=m.identities.find(r=>r.kind===kind);assert.equal(row.evidence.image.id,IMAGE);assert.equal(row.evidence.labels['com.zhr.kind'],kind);}
    assert.equal(f.posts[3].body.User,'mongodb');assert.equal(f.posts[4].body.User,'1000:1000');assert.equal(f.posts[4].body.HostConfig.ReadonlyRootfs,true);assert.equal(f.posts[4].body.HostConfig.Mounts.length,1);
    assert.ok(!f.calls.some(([,p])=>/start|stop|exec|delete|pull|build|prune/.test(p)));assert.equal(f.snapshots.at(-1).state,'CREATED');
});
for(const token of [undefined,{},Object.freeze({})])test('Forged/missing capability cannot issue any request',async()=>{const f=fixture();await assert.rejects(f.adapter.createFresh('network',N.network,{authorization:token}));assert.equal(f.calls.length,0);});
test('Inventory lease cannot create; legitimate lifecycle remains ordered',async()=>{const f=fixture();f.options.docker={async inventory(n,t){const count=f.calls.length;await assert.rejects(f.adapter.createFresh('network',N.network,{authorization:t}));assert.equal(f.calls.length,count);return f.adapter.inventory(n,t);},createFresh:(...args)=>f.adapter.createFresh(...args)};await createRun(f.options);assert.equal(f.posts.length,5);});
test('Wrong kind/name rejects without consuming valid create lease',async()=>{const f=fixture();f.options.docker={inventory:(...a)=>f.adapter.inventory(...a),async createFresh(k,n,o){const before=f.calls.length;await assert.rejects(f.adapter.createFresh('data',N.data,o));assert.equal(f.calls.length,before);return f.adapter.createFresh(k,n,o);}}; // only first dispatch needs wrong-kind probe
    const original=f.options.docker.createFresh;f.options.docker.createFresh=(k,n,o)=>k==='network'?original(k,n,o):f.adapter.createFresh(k,n,o);
    await createRun(f.options);assert.equal(f.posts.length,5);
});
test('Concurrent same lease is claimed once; consumed/expired lease cannot replay',async()=>{const f=fixture();let saved;f.options.docker={inventory:(...a)=>f.adapter.inventory(...a),async createFresh(k,n,o){saved=o.authorization;const results=await Promise.allSettled([f.adapter.createFresh(k,n,o),f.adapter.createFresh(k,n,o)]);assert.equal(results[0].status,'fulfilled');assert.equal(results[1].status,'rejected');return results[0].value;}};await createRun(f.options);const count=f.calls.length;await assert.rejects(f.adapter.createFresh('runner',N.runner,{authorization:saved}));assert.equal(f.calls.length,count);assert.equal(f.posts.length,5);});
for(const kind of ['network','data','mongo'])test(`Existing ${kind} collision refuses adoption and POST`,async()=>{const f=fixture();const raw=structuredClone(kind==='network'?f.base.network:kind==='data'?f.base.volume:f.mongo.container);f.live.set(N[kind],{Type:kind==='network'?'network':kind==='data'?'volume':'container',raw});await assert.rejects(createRun(f.options),e=>e.outcome==='collision');assert.equal(f.posts.length,0);});
for(const defect of ['daemon','beforeLock','connect','beforeTransmit','afterTransmit','id','malformed','oversize','truncated','postInspect','lockAfter','manifest','extraResource'])test(`Failure ${defect} preserves resources, stops subsequent creation and never retries`,async()=>{
    const f=fixture();if(defect==='beforeLock')f.setLock(false);else f.fault[defect]=true;
    await assert.rejects(createRun(f.options),e=>{assert.ok(!JSON.stringify(e).includes('RAW_'));if(['beforeTransmit','afterTransmit','id','malformed','oversize','truncated','postInspect','lockAfter','extraResource'].includes(defect))assert.equal(e.outcome,'uncertain');return true;});
    if(defect==='beforeTransmit')assert.equal(f.live.size,0);if(defect==='afterTransmit')assert.equal(f.live.size,1);
    assert.equal(f.posts.length,['daemon','beforeLock','connect'].includes(defect)?0:1);assert.ok(f.snapshots.every(s=>s.state!=='CREATED'));assert.ok(!f.calls.some(([,p])=>/delete|remove|prune|start|stop|exec/.test(p)));
});
for(const status of [400,401,403,404,409,500,503])test(`Unexpected HTTP ${status} is uncertain after a single POST`,async()=>{const f=fixture();f.fault.status=status;await assert.rejects(createRun(f.options),e=>e.outcome==='uncertain');assert.equal(f.posts.length,1);});
for(const header of [{'content-type':'text/plain'},{'content-encoding':'gzip'},{'content-length':'999'},{link:'next'},{'content-range':'items 0-1/2'}])test('Malformed create response headers reject without retry',async()=>{const f=fixture();f.fault.header=header;await assert.rejects(createRun(f.options));assert.equal(f.posts.length,1);});
for(const defect of ['name','labels','image','network','mount','ports'])test(`Actual post-inspection ${defect} mismatch cannot become a verified identity`,async()=>{const f=fixture();f.fault.onCreated=(name,r)=>{if(name!==N.mongo)return;if(defect==='name')r.Name='/wrong';if(defect==='labels')r.Config.Labels['com.zhr.run']='foreign';if(defect==='image')r.Image='sha256:'+'e'.repeat(64);if(defect==='network')r.NetworkSettings.Networks.foreign={...r.NetworkSettings.Networks[N.network],NetworkID:'e'.repeat(64)};if(defect==='mount')r.Mounts[0].Source='/other/volumes/'+N.data+'/_data';if(defect==='ports')r.NetworkSettings.Ports['27017/tcp']=[{HostIp:'0.0.0.0',HostPort:'1234'}];};await assert.rejects(createRun(f.options),e=>e.outcome==='uncertain');assert.equal(f.posts.length,4);assert.ok(f.snapshots.at(-1).identities.every(i=>i.kind!=='mongo'));});
test('Idempotent-looking volume success still requires exact receipt and inspection',async()=>{const f=fixture();f.fault.volumeResponse=true;await assert.rejects(createRun(f.options),e=>e.outcome==='uncertain');assert.equal(f.posts.length,2);assert.equal(f.snapshots.at(-1).identities.length,1);});
for(const kind of ['mongo','runner'])test(`Unexpected image-declared volume blocks ${kind} before its create`,async()=>{const f=fixture();f[kind].image.Config.Volumes={'/anonymous':{}};await assert.rejects(createRun(f.options));assert.equal(f.posts.length,kind==='mongo'?3:4);assert.ok(!f.posts.some(p=>p.path.includes('name='+N[kind])));});
test('Constructor rejects conflicting daemon config before I/O',()=>{const f=fixture();assert.throws(()=>createControlledDockerAdapter({runId:RUN,approval:f.approval,engine:{...f.engine,daemonId:'other'}}));assert.equal(f.calls.length,0);});
for(const defect of ['missing-volume','changed-volume-createdAt','changed-volume-source','changed-volume-driver'])test(`Container preflight rejects ${defect} before container POST`,async()=>{
    const f=fixture();f.fault.onCreated=name=>{if(name!==N.config)return;const v=f.live.get(N.data).raw;
        if(defect==='missing-volume')f.live.delete(N.data);if(defect==='changed-volume-createdAt')v.CreatedAt='2026-11-15T01:00:00Z';if(defect==='changed-volume-source')v.Mountpoint='/other/volumes/'+N.data+'/_data';if(defect==='changed-volume-driver')v.Driver='plugin';};
    await assert.rejects(createRun(f.options));assert.equal(f.posts.length,3);assert.ok(!f.posts.some(p=>p.path.includes('/containers/create')));
});
for(const gate of ['exclusive','uid','pin'])test(`Explicit ${gate} runtime approval gate remains mandatory before any HTTP`,async()=>{const f=fixture();if(gate==='exclusive')f.approval.exclusiveCreator=false;if(gate==='uid')f.approval.secretMapping.uid=0;if(gate==='pin')f.approval.images.mongo.reference='mongo:latest';
    if(gate==='pin')assert.throws(()=>createControlledDockerAdapter({runId:RUN,approval:f.approval,engine:f.engine}));else{f.options.docker=createControlledDockerAdapter({runId:RUN,approval:f.approval,engine:f.engine});await assert.rejects(createRun(f.options));}assert.equal(f.calls.length,0);
});
test('Factory exports no raw POST, standalone mutator or provisioning entrypoint',async()=>{const m=await import('../../../infra/m033b-per-run/engine-create.mjs');assert.deepEqual(Object.keys(m),['createControlledDockerAdapter']);});
test('Another controller instance cannot reuse a bound controlled adapter',async()=>{const f=fixture();await createRun(f.options);const before=f.calls.length;await assert.rejects(createRun({...f.options,store:{async reserve(){},async append(){}}}));assert.equal(f.calls.length,before);assert.equal(f.posts.length,5);});
test('Mutation failure poisons adapter and stale caller cannot retry or issue HTTP',async()=>{const f=fixture();let token;f.fault.afterTransmit=true;f.options.docker={inventory:(...a)=>f.adapter.inventory(...a),createFresh(k,n,o){token=o.authorization;return f.adapter.createFresh(k,n,o);}};await assert.rejects(createRun(f.options));const before=f.calls.length;await assert.rejects(f.adapter.createFresh('network',N.network,{authorization:token}));assert.equal(f.calls.length,before);assert.equal(f.posts.length,1);});
test('New manifest evidence rejects missing/forged labels and image field shapes',async()=>{const f=fixture(),m=await createRun(f.options);const {validateManifest}=await import('../../../infra/m033b-per-run/contracts.mjs');
    for(const field of ['labels','image'])for(const value of [null,[],{},'invalid']){const changed=structuredClone(m);changed.identities.find(i=>i.kind==='mongo').evidence[field]=value;assert.throws(()=>validateManifest(changed));}
    const changed=structuredClone(m);delete changed.identities.find(i=>i.kind==='mongo').evidence.image;assert.throws(()=>validateManifest(changed));
});
test('Oversized generated request is blocked before container permit consumption or POST',async()=>{const f=fixture();f.mongo.image.Config.Env=Array.from({length:100},()=> 'PATH='+ 'x'.repeat(1000));await assert.rejects(createRun(f.options),e=>e.outcome==='not-attempted'&&e.resourcesMayExist===true);assert.equal(f.posts.length,3);});
test('Caller platform mutation cannot change captured approved request platform',async()=>{const f=fixture();f.engine.platform.architecture='amd64';await createRun(f.options);assert.ok(f.posts.filter(p=>p.path.includes('/containers/create')).every(p=>p.path.endsWith('platform=linux%2Farm64')));});

// These cases drive the public controller/adapter and real JSON response parser.
// JSON cannot encode undefined; an own undefined property is omitted on the wire.
const invalidNetworkWarnings=[
    ['missing',out=>{delete out.Warning;return out;}],
    ['own undefined',out=>{out.Warning=undefined;return out;}],
    ['null',out=>({...out,Warning:null})],
    ['false',out=>({...out,Warning:false})],
    ['zero',out=>({...out,Warning:0})],
    ['array',out=>({...out,Warning:[]})],
    ['object',out=>({...out,Warning:{}})],
    ['nonempty string',out=>({...out,Warning:'warning'})],
    ['malformed string-like object',out=>({...out,Warning:{type:'String',value:''}})],
    ['inherited property',out=>Object.assign(Object.create({Warning:''}),{Id:out.Id})],
    ['null response',()=>null],
    ['array response',()=>[]]
];
for(const [name,change] of invalidNetworkWarnings)test(`Network Warning ${name} rejects after one POST and durably records UNRESOLVED without verified identity`,async()=>{
    const f=fixture();f.fault.networkResponse=change;
    await assert.rejects(createRun(f.options),e=>{
        assert.equal(e.outcome,'uncertain');assert.equal(e.resourcesMayExist,true);assert.equal(e.state,'UNRESOLVED');assert.equal(e.durableUnresolved,true);assert.equal(e.code,'DOCKER_CREATE_UNCERTAIN_PRESERVED');return true;
    });
    assert.deepEqual(f.posts.map(p=>p.path),['/v1.52/networks/create']);
    assert.equal(f.calls.filter(([method])=>method==='POST').length,1);
    assert.equal(f.live.size,1);assert.equal(f.live.has(N.network),true); // Engine may have created it.
    assert.equal(f.snapshots.length,2);assert.equal(f.snapshots[0].state,'RESERVED');assert.equal(f.snapshots.at(-1).state,'UNRESOLVED');
    assert.ok(f.snapshots.every(m=>m.identities.length===0&&m.state!=='CREATED'));
    assert.ok(!f.calls.some(([,path])=>/delete|remove|prune|start|stop|exec/.test(path)));
});
test('Network own primitive empty Warning preserves valid ordered creation and committed evidence',async()=>{
    const f=fixture();let observed=false;f.fault.networkResponse=out=>{assert.equal(Object.hasOwn(out,'Warning'),true);assert.equal(typeof out.Warning,'string');assert.equal(out.Warning,'');observed=true;return out;};
    const m=await createRun(f.options);assert.equal(observed,true);assert.equal(f.posts.length,5);assert.equal(f.posts[0].path,'/v1.52/networks/create');assert.equal(m.state,'CREATED');
    assert.equal(m.identities[0].kind,'network');assert.equal(m.identities[0].id,NET);assert.equal(f.snapshots.at(-1).state,'CREATED');
});
