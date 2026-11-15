import { fileURLToPath } from 'node:url';
import { request } from 'node:http';
import { isAbsolute, normalize } from 'node:path';
import { names } from './contracts.mjs';
import { object, string, strings, engineId, digestId, resourceName, labels, normalizeImage, normalizeContainer, normalizeNetwork, normalizeVolume, validateContainerProfile, validateVolumeConsumers, validateMountPoints, reject } from './engine-normalize.mjs';
export const ENGINE_API = '1.52';
// Private wire implementation. No exported generic request or method selector.
function unixGet({socketPath,path,signal,maxBytes,requestImpl=request}) {
    return new Promise((resolve,rejectRequest)=>{
        let response;
        const req=requestImpl({socketPath,path,method:'GET',agent:false,signal,maxHeaderSize:16384,headers:{Accept:'application/json',Connection:'close'}},res=>{
            response=res;const chunks=[];let length=0;
            res.on('data',chunk=>{length+=chunk.length;if(length>maxBytes){req.destroy();rejectRequest(Error('ENGINE_RESPONSE_TOO_LARGE'));}else chunks.push(chunk);});
            res.on('end',()=>{if(!res.complete)rejectRequest(Error('ENGINE_RESPONSE_INCOMPLETE'));else resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)});});
            res.on('error',()=>rejectRequest(Error('ENGINE_RESPONSE_FAILED')));
            res.on('aborted',()=>rejectRequest(Error('ENGINE_RESPONSE_INCOMPLETE')));
        });
        req.on('error',()=>{response?.destroy();rejectRequest(Error('ENGINE_REQUEST_FAILED'));});req.end();
    });
}
export function createReadOnlyEngineTransport({socketPath,apiVersion,daemonId,platform,runId,imagePins={},timeoutMS=1000,maxBytes=1048576,httpGet,httpRequest=request,readGuard}={}) {
    const n=names(runId);
    const privateDirectory=fileURLToPath(new URL(`./.local/${runId}/`,import.meta.url)).replace(/\/$/,'');
    if(typeof socketPath!=='string'||!isAbsolute(socketPath)||normalize(socketPath)!==socketPath||socketPath.includes('\0')||!socketPath.endsWith('.sock')||apiVersion!==ENGINE_API||
        typeof daemonId!=='string'||!/^[A-Za-z0-9:-]{1,128}$/.test(daemonId)||platform?.os!=='linux'||!['arm64','amd64'].includes(platform?.architecture)||
        !Number.isSafeInteger(timeoutMS)||timeoutMS<1||timeoutMS>5000||!Number.isSafeInteger(maxBytes)||maxBytes<64||maxBytes>4194304)throw Error('EXPLICIT_LOCAL_ENGINE_CONFIGURATION_REQUIRED');
    const wire=httpGet??(options=>unixGet({...options,requestImpl:httpRequest}));
    const pins=structuredClone(imagePins),targetPlatform=structuredClone(platform);
    let closed=false;const pending=new Set();
    const prefix=`/v${ENGINE_API}`;
    async function get(path,absentMessage) {
        if(closed)throw Error('ENGINE_TRANSPORT_CLOSED');
        // Only internally constructed fixed GET endpoint shapes can reach wire.
        if(!/^\/v1\.52\/(version|info|containers\/json\?all=1|networks|volumes|containers\/[A-Za-z0-9_.-]+\/json|networks\/[A-Za-z0-9_.-]+|volumes\/[A-Za-z0-9_.-]+|images\/[a-zA-Z0-9%_.-]+\/json)$/.test(path))throw Error('ENGINE_ENDPOINT_FORBIDDEN');
        const abort=new AbortController();pending.add(abort);let timer;
        try{
            await readGuard?.();
            if(closed||abort.signal.aborted)throw Error('ENGINE_TRANSPORT_CLOSED');
            const response=await Promise.race([Promise.resolve().then(()=>{if(closed||abort.signal.aborted)throw Error('ENGINE_TRANSPORT_CLOSED');return wire({socketPath,path,signal:abort.signal,maxBytes});}),new Promise((_r,no)=>{timer=setTimeout(()=>{abort.abort();no(Error('ENGINE_REQUEST_TIMEOUT'));},timeoutMS);}),new Promise((_r,no)=>abort.signal.addEventListener('abort',()=>no(Error('ENGINE_REQUEST_ABORTED')),{once:true}))]);
            if(closed)throw Error('ENGINE_TRANSPORT_CLOSED');
            await readGuard?.();
            if(closed||abort.signal.aborted)throw Error('ENGINE_TRANSPORT_CLOSED');
            object(response);object(response.headers);
            if(!Buffer.isBuffer(response.body)||response.body.length>maxBytes)reject();
            if(response.headers['content-encoding']!==undefined&&response.headers['content-encoding']!=='identity')reject();
            if(response.headers['link']!==undefined||response.headers['content-range']!==undefined)reject();
            const contentType=response.headers['content-type'];if(typeof contentType!=='string'||!/^application\/json(?:;|$)/i.test(contentType))reject();
            const length=response.headers['content-length'];if(length!==undefined&&(typeof length!=='string'||!/^\d+$/.test(length)||Number(length)!==response.body.length))reject();
            const body=JSON.parse(response.body.toString('utf8'));
            if(response.status===404&&absentMessage&&body&&typeof body.message==='string'&&absentMessage.includes(body.message))return null;
            if(response.status!==200)throw Error('ENGINE_HTTP_REJECTED');
            return body;
        }catch{throw Error('ENGINE_READ_FAILED');}
        finally{clearTimeout(timer);pending.delete(abort);abort.abort();}
    }
    async function daemon() {
        const v=object(await get(`${prefix}/version`)),info=object(await get(`${prefix}/info`));
        if(v.ApiVersion!==ENGINE_API||typeof v.MinAPIVersion!=='string'||!/^1\.\d+$/.test(v.MinAPIVersion)||Number(v.MinAPIVersion.split('.')[1])>52||
            typeof v.Version!=='string'||!/^29\.1\.\d+$/.test(v.Version)||info.ServerVersion!==v.Version||info.ID!==daemonId||v.Os!==targetPlatform.os||v.Arch!==targetPlatform.architecture||info.OSType!=='linux')reject();
        const securityOptions=strings(info.SecurityOptions);if(securityOptions.some(s=>!/^name=(seccomp(,profile=[A-Za-z0-9_-]+)?|apparmor|selinux|rootless|userns|cgroupns|no-new-privileges)$/.test(s)))reject();
        return{id:info.ID,serverVersion:v.Version,apiVersion:v.ApiVersion,os:v.Os,architecture:v.Arch,securityOptions};
    }
    function exactName(kind,name){if(!['network','data','config','mongo','runner'].includes(kind)||name!==n[kind])throw Error('EXACT_RUN_RESOURCE_REQUIRED');return resourceName(name);}
    async function inventory() {
        await daemon();
        const containers=await get(`${prefix}/containers/json?all=1`),networks=await get(`${prefix}/networks`),volumes=object(await get(`${prefix}/volumes`));
        if(volumes.Volumes===null)volumes.Volumes=[];if(volumes.Warnings===null)volumes.Warnings=[];
        if(!Array.isArray(containers)||!Array.isArray(networks)||!Array.isArray(volumes.Volumes)||!Array.isArray(volumes.Warnings)||volumes.Warnings.length)reject();
        const rows=[],seenNames=new Set(),seenIds=new Set(),volumeIdentities=new Map();
        for(const c of containers){object(c);engineId(c.Id);if(!Array.isArray(c.Names)||c.Names.length!==1||!Array.isArray(c.Mounts)||!['created','running','paused','restarting','exited','dead','removing'].includes(c.State))reject();
            const rawName=string(c.Names[0]);if(!rawName.startsWith('/'))reject();const name=resourceName(rawName.slice(1));rows.push({type:'container',id:c.Id,name,labels:labels(c.Labels)});
            validateMountPoints(c.Mounts,volumeIdentities);
        }
        for(const r of networks){object(r);rows.push({type:'network',id:engineId(r.Id),name:resourceName(r.Name),labels:labels(r.Labels)});}
        for(const r of volumes.Volumes){object(r);rows.push({type:'volume',id:resourceName(r.Name),name:r.Name,labels:labels(r.Labels)});}
        for(const row of rows){
            const nameKey=`${row.type}:${row.name}`,idKey=`${row.type}:${row.id}`;
            if(seenNames.has(nameKey)||seenIds.has(idKey))reject();
            seenNames.add(nameKey);seenIds.add(idKey);
        }
        // Build the authoritative mapping only after ALL namespaces validate.
        const containerById=new Map(containers.map(c=>[c.Id,{id:c.Id,name:c.Names[0].slice(1),labels:labels(c.Labels),mounts:structuredClone(c.Mounts)}]));
        await daemon();return{rows,containers,containerById};
    }
    const api={
        async inspectDaemon(){return daemon();},
        async listResources(){return(await inventory()).rows;},
        async inspectImage(reference){
            if(typeof reference!=='string'||! /^(mongo|zhr-m033b-runner)@sha256:[a-f0-9]{64}$/.test(reference)||!Object.hasOwn(pins,reference))throw Error('VERIFIED_IMMUTABLE_IMAGE_PIN_REQUIRED');
            const expected=digestId(pins[reference]);await daemon();
            const raw=await get(`${prefix}/images/${encodeURIComponent(reference)}/json`,[`No such image: ${reference}`]);
            if(raw===null){await daemon();return null;}
            const result=normalizeImage(raw,reference,expected,targetPlatform);await daemon();return result;
        },
        async inspectResource(kind,name){
            exactName(kind,name);const before=await daemon();let result;
            if(['mongo','runner'].includes(kind)){
                const raw=await get(`${prefix}/containers/${name}/json`,[`No such container: ${name}`]);result=raw===null?null:normalizeContainer(raw);
                if(result){
                    result.details.daemonId=before.id;
                    const image=await api.inspectImage(result.spec.image),network=await api.inspectResource('network',n.network);
                    let volumes;
                    if(kind==='mongo'){
                        volumes=[];
                        for(const volumeKind of ['data','config'])volumes.push(await api.inspectResource(volumeKind,n[volumeKind]));
                        if(volumes.some(v=>v===null))reject();
                        result.details.volumeInspections=volumes;
                    }
                    validateContainerProfile(result,kind,n,image,privateDirectory,network,volumes);
                }
            }else if(kind==='network'){
                const raw=await get(`${prefix}/networks/${name}`,[`network ${name} not found`]);result=raw===null?null:normalizeNetwork(raw);
                if(result&&result.details.endpoints.some(e=>![n.mongo,n.runner].includes(e.name)))reject();
            }else{
                const raw=await get(`${prefix}/volumes/${name}`,[`get ${name}: no such volume`,`No such volume: ${name}`]);const all=await inventory();result=raw===null?null:normalizeVolume(raw,all.containers);
                if(result)validateVolumeConsumers(result.details.references,all.containerById,[n.mongo,n.runner],{runId,project:n.project,kinds:{[n.mongo]:'mongo',[n.runner]:'runner'}});
            }
            if(result&&(result.name!==name||JSON.stringify(result.spec.labels)!==JSON.stringify({'com.zhr.run':runId,'com.docker.compose.project':n.project,'com.zhr.kind':kind})))reject();const after=await daemon();if(result)result.details.daemonId=after.id;return result;
        },
        close(){closed=true;for(const a of pending)a.abort();}
    };
    return Object.freeze(api);
}
