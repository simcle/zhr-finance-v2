import {request} from 'node:http';
import {fileURLToPath} from 'node:url';
import {createReadOnlyEngineTransport} from './engine-read-only.mjs';
import {createDockerAdapter} from './docker-adapter.mjs';
import {names} from './contracts.mjs';
import {object,digestId,engineId} from './engine-normalize.mjs';
const blocked=()=>{throw Error('ENGINE_CREATE_UNVERIFIED');};
const stable=v=>JSON.stringify(v.map(r=>JSON.stringify(r)).sort());
// ONLY this factory is exported. Raw mutators and POST are closure-private.
// The audited adapter is their sole caller, after synchronous permit consumption.
export function createControlledDockerAdapter({runId,approval,engine}={}) {
    const n=names(runId),a=structuredClone(approval),e={...engine,platform:structuredClone(engine?.platform)};
    if(!a||a.daemonId!==e.daemonId)blocked();
    const pins={};for(const [kind,repo] of [['mongo','mongo'],['runner','zhr-m033b-runner']]){
        const p=a.images?.[kind];if(!p||!new RegExp(`^${repo}@sha256:[a-f0-9]{64}$`).test(p.reference))blocked();pins[p.reference]=digestId(p.id);
    }
    const ro=createReadOnlyEngineTransport({...e,runId,imagePins:pins});
    const timeoutMS=e.timeoutMS??1000,maxBytes=e.maxBytes??1048576;
    const httpRequest=e.httpRequest??request,dir=fileURLToPath(new URL(`./.local/${runId}/`,import.meta.url)).replace(/\/$/,'');
    const images=new Map(),resources=new Map();let catalog,absent,pending,poisoned=false;
    const labels=kind=>({'com.zhr.run':runId,'com.docker.compose.project':n.project,'com.zhr.kind':kind});
    function build(kind,name){
        if(poisoned||pending||name!==n[kind]||!catalog||absent!==name)blocked();
        if(kind==='network')return{path:'/v1.52/networks/create',body:{Name:name,Driver:'bridge',Scope:'local',Internal:true,EnableIPv6:false,Attachable:false,Ingress:false,Options:{'com.docker.network.bridge.gateway_mode_ipv4':'isolated','com.docker.network.bridge.enable_ip_masquerade':'false'},Labels:labels(kind)}};
        if(['data','config'].includes(kind))return{path:'/v1.52/volumes/create',body:{Name:name,Driver:'local',DriverOpts:{},Labels:labels(kind)}};
        if(!['mongo','runner'].includes(kind))blocked();
        const image=images.get(a.images[kind].reference),network=resources.get(n.network);
        if(!image||image.id!==a.images[kind].id||!network||!Array.isArray(image.defaults?.volumes))blocked();
        for(const vk of ['data','config'])if(resources.get(n[vk])?.spec.driver!=='local')blocked();
        const targets=kind==='mongo'?['/data/db','/data/configdb']:[];
        if(image.defaults.volumes.some(path=>!targets.includes(path)))blocked();
        const mounts=kind==='mongo'?[{Type:'volume',Source:n.data,Target:'/data/db',ReadOnly:false},{Type:'volume',Source:n.config,Target:'/data/configdb',ReadOnly:false},
            {Type:'bind',Source:dir+'/replica-key',Target:'/run/secrets/replica_key',ReadOnly:true},{Type:'bind',Source:dir+'/bootstrap-password',Target:'/run/secrets/bootstrap_password',ReadOnly:true}]:
            [{Type:'bind',Source:dir+'/runner-password',Target:'/run/secrets/runner_password',ReadOnly:true}];
        return{path:`/v1.52/containers/create?name=${name}&platform=${encodeURIComponent(e.platform.os+'/'+e.platform.architecture)}`,body:{Image:a.images[kind].reference,User:kind==='mongo'?'mongodb':'1000:1000',Env:[...image.defaults.env],Entrypoint:[...image.defaults.entrypoint],
            Cmd:kind==='mongo'?['mongod','--replSet',n.replicaSet,'--auth','--keyFile','/run/secrets/replica_key','--bind_ip_all','--port','27017']:['node','--test','/work/apps/api/integration/allocation-admin-isolated.integration.mjs'],
            Labels:labels(kind),Healthcheck:{Test:['NONE']},Volumes:{},ExposedPorts:{},
            HostConfig:{NetworkMode:network.id,Mounts:mounts,ReadonlyRootfs:kind==='runner',Privileged:false,CapAdd:[],CapDrop:['ALL'],SecurityOpt:['no-new-privileges:true'],PublishAllPorts:false,PortBindings:{},AutoRemove:false,RestartPolicy:{Name:'no',MaximumRetryCount:0},ExtraHosts:[],
                ...(kind==='runner'?{Tmpfs:{'/tmp':'size=67108864,mode=0700,uid=1000,gid=1000'}}:{})},
            NetworkingConfig:{EndpointsConfig:{[network.id]:{Aliases:[name]}}}}};
    }
    // No await between the adapter's consumeAdapterMutation and invoking this
    // fixed request implementation. There is no public raw request/transport API.
    function serialize(body){const bytes=Buffer.from(JSON.stringify(body));if(bytes.length>65536)blocked();return bytes;}
    function post(path,body){
        const platform=encodeURIComponent(e.platform.os+'/'+e.platform.architecture);
        if(!['/v1.52/networks/create','/v1.52/volumes/create',...['mongo','runner'].map(k=>`/v1.52/containers/create?name=${n[k]}&platform=${platform}`)].includes(path))blocked();
        const bytes=serialize(body);
        return new Promise((resolve,reject)=>{
            const abort=new AbortController();let req,res,timer,settled=false;
            const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);abort.abort();res?.destroy();req?.destroy();error?reject(Error(error)):resolve(value);};
            timer=setTimeout(()=>finish('ENGINE_CREATE_TIMEOUT'),timeoutMS);
            try{
                req=httpRequest({socketPath:e.socketPath,path,method:'POST',agent:false,signal:abort.signal,maxHeaderSize:16384,headers:{Accept:'application/json','Content-Type':'application/json','Content-Length':String(bytes.length),Connection:'close'}},response=>{
                    res=response;let length=0;const chunks=[];
                    res.on('error',()=>finish('ENGINE_CREATE_RESPONSE_FAILED'));res.on('aborted',()=>finish('ENGINE_CREATE_RESPONSE_INCOMPLETE'));
                    res.on('data',chunk=>{length+=chunk.length;if(length>maxBytes)finish('ENGINE_CREATE_RESPONSE_TOO_LARGE');else chunks.push(chunk);});
                    res.on('end',()=>{try{
                        if(!res.complete||res.statusCode!==201)blocked();const h=object(res.headers);
                        if(typeof h['content-type']!=='string'||!/^application\/json(?:;|$)/i.test(h['content-type'])||(h['content-encoding']!==undefined&&h['content-encoding']!=='identity')||h.link!==undefined||h['content-range']!==undefined)blocked();
                        if(h['content-length']!==undefined&&(typeof h['content-length']!=='string'||!/^\d+$/.test(h['content-length'])||Number(h['content-length'])!==length))blocked();
                        finish(null,object(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
                    }catch{finish('ENGINE_CREATE_RESPONSE_UNVERIFIED');}});
                });
                req.on('error',()=>finish('ENGINE_CREATE_CONNECTION_UNCERTAIN'));if(settled)req.destroy();else req.end(bytes);
            }catch{finish('ENGINE_CREATE_CONNECTION_UNCERTAIN');}
        });
    }
    function create(kind,name){
        let packet;try{packet=build(kind,name);}catch{poisoned=true;throw Error('ENGINE_CREATE_PREFLIGHT_BLOCKED');}
        const before=structuredClone(catalog);absent=undefined;pending={kind,name,before};
        return post(packet.path,packet.body).then(response=>{
            if(kind==='data'||kind==='config'){if(response.Name!==name||response.Driver!=='local')blocked();pending.id=name;}
            else{pending.id=engineId(response.Id);if(kind==='network'){if(!Object.hasOwn(response,'Warning')||typeof response.Warning!=='string'||response.Warning!=='')blocked();}else if(!Array.isArray(response.Warnings)||response.Warnings.length)blocked();}
            return{id:pending.id};
        }).catch(()=>{poisoned=true;throw Error('ENGINE_CREATE_UNCERTAIN');});
    }
    const privateTransport={
        inspectDaemon:()=>ro.inspectDaemon(),
        async listResources(){
            const rows=await ro.listResources();
            for(const known of resources.values())if(!rows.some(r=>r.id===known.id&&r.name===known.name&&JSON.stringify(r.labels)===JSON.stringify(known.spec.labels)))blocked();
            catalog=rows;return structuredClone(catalog);
        },
        async inspectImage(ref){
            const image=await ro.inspectImage(ref),allowed=ref===a.images.mongo.reference?['/data/db','/data/configdb']:[];
            if(!Array.isArray(image.defaults?.volumes)||image.defaults.volumes.some(path=>!allowed.includes(path)))blocked();
            // Re-inspect prerequisites before the adapter's final lock/lease
            // check and permit consumption. Cached names alone cannot authorize
            // container-create's implicit named-volume behavior.
            for(const kind of ['network','data','config']){
                const previous=resources.get(n[kind]);if(!previous)blocked();
                const current=await ro.inspectResource(kind,n[kind]);
                if(!current||current.id!==previous.id||current.name!==previous.name||current.createdAt!==previous.createdAt||JSON.stringify(current.spec)!==JSON.stringify(previous.spec)||(['data','config'].includes(kind)&&current.details.mountpoint!==previous.details.mountpoint))blocked();
            }
            images.set(ref,structuredClone(image));
            const kind=ref===a.images.mongo.reference?'mongo':'runner';serialize(build(kind,n[kind]).body);
            return image;
        },
        async inspectResource(kind,name){
            const result=await ro.inspectResource(kind,name);
            if(pending){
                if(name!==pending.name||kind!==pending.kind||!result||result.id!==pending.id)blocked();
                const after=await ro.listResources(),type=kind==='network'?'network':['data','config'].includes(kind)?'volume':'container';
                const expected=[...pending.before,{type,id:result.id,name:result.name,labels:result.spec.labels}];
                if(stable(after)!==stable(expected))blocked();
                resources.set(name,structuredClone(result));pending=undefined;
            }else if(result===null)absent=name;
            return result;
        },
        createNetwork:name=>create('network',name),
        createVolume:name=>create(name===n.data?'data':name===n.config?'config':'invalid',name),
        createContainer:name=>create(name===n.mongo?'mongo':name===n.runner?'runner':'invalid',name)
    };
    return createDockerAdapter({runId,approval:a,transport:privateTransport});
}
