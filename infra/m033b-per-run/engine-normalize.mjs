import { isIP } from 'node:net';
import { posix } from 'node:path';
export const reject = () => { throw new Error('ENGINE_RESPONSE_UNVERIFIED'); };
export const object = v => { if (!v || typeof v !== 'object' || Array.isArray(v)) reject(); return v; };
export const string = v => { if (typeof v !== 'string') reject(); return v; };
const bool = v => { if (typeof v !== 'boolean') reject(); return v; };
export const strings = v => { if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) reject(); return [...v]; };
export const engineId = v => { if (typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v)) reject(); return v; };
export const digestId = v => { if (typeof v !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(v)) reject(); return v; };
export const resourceName = v => { if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(v)) reject(); return v; };
const date = v => { if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v) || !Number.isFinite(Date.parse(v))) reject(); return v; };
const labelsKeys = ['com.zhr.run','com.docker.compose.project','com.zhr.kind'];
export function labels(raw, exact = false) {
    if (raw === null && !exact) return {};
    object(raw); if (exact && Object.keys(raw).some(k => !labelsKeys.includes(k))) reject();
    return Object.fromEntries(labelsKeys.filter(k => Object.hasOwn(raw,k)).map(k => [k,string(raw[k])]));
}
// Image inspect Config is the effective image configuration. Absence there is
// authoritative no-definition; absence on a container still requires image proof.
export function normalizeHealthcheck(raw, source) {
    if(raw === undefined || raw === null)return{mode:source==='image'?'none':'inherit',test:[],timing:{}};
    object(raw);
    if(Object.keys(raw).some(k=>!['Test','Interval','Timeout','StartPeriod','StartInterval','Retries'].includes(k)))reject();
    const timing={};
    for(const key of ['Interval','Timeout','StartPeriod','StartInterval','Retries'])if(Object.hasOwn(raw,key)){
        if(!Number.isSafeInteger(raw[key])||raw[key]<0||(key!=='Retries'&&raw[key]!==0&&raw[key]<1000000))reject();timing[key]=raw[key];
    }
    const test=raw.Test===undefined||raw.Test===null?[]:strings(raw.Test);
    if(!test.length)return{mode:'inherit',test,timing};
    if(test[0]==='NONE'&&test.length===1)return{mode:'disabled',test,timing};
    if((test[0]==='CMD'&&test.length>=2&&test[1]!=='')||(test[0]==='CMD-SHELL'&&test.length===2&&test[1]!==''))return{mode:'executable',test,timing};
    reject();
}
export function resolveHealthcheck(container, image) {
    if(!container||!image||!['inherit','disabled','executable'].includes(container.mode)||!['none','inherit','disabled','executable'].includes(image.mode))reject();
    for(const declaration of [container,image]){
        if(!Array.isArray(declaration.test)||declaration.test.some(x=>typeof x!=='string')||(['none','inherit'].includes(declaration.mode)&&declaration.test.length)||(declaration.mode==='disabled'&&JSON.stringify(declaration.test)!=='[\"NONE\"]'))reject();
    }
    const inherited=container.mode==='inherit',effective=inherited?image:container;
    if(!['none','disabled'].includes(effective.mode))reject();
    if(!Array.isArray(effective.test)||JSON.stringify(effective.test)!==(effective.mode==='disabled'?'["NONE"]':'[]'))reject();
    return{state:effective.mode,source:inherited?'image':'container',test:[...effective.test]};
}
export function normalizeImage(raw, reference, pin, platform) {
    object(raw);object(raw.Config);
    const id=digestId(raw.Id),repoDigests=strings(raw.RepoDigests);
    if(id!==pin || !repoDigests.includes(reference) || raw.Os!==platform.os || raw.Architecture!==platform.architecture) reject();
    const volumes=raw.Config.Volumes===undefined||raw.Config.Volumes===null?[]:Object.keys(object(raw.Config.Volumes));
    for(const path of volumes){if(canonicalDestination(path)!==path||Object.keys(object(raw.Config.Volumes[path])).length)reject();}
    const env=strings(raw.Config.Env),entrypoint=raw.Config.Entrypoint===null?[]:strings(raw.Config.Entrypoint);
    // Preserve the complete environment ONLY for known non-credential image defaults.
    if(env.some(x=>! /^(PATH|HOME|LANG|NODE_VERSION|YARN_VERSION|GOSU_VERSION|MONGO_VERSION|MONGO_MAJOR|MONGO_PACKAGE|MONGO_REPO)=/.test(x))) reject();
    const configuration={};
    if(Object.hasOwn(raw.Config,'User'))configuration.user=string(raw.Config.User);
    if(Object.hasOwn(raw.Config,'Cmd'))configuration.command=raw.Config.Cmd===null?null:strings(raw.Config.Cmd);
    const declarations=Object.fromEntries(['User','Cmd','Entrypoint','Healthcheck','Volumes'].map(k=>[k,!Object.hasOwn(raw.Config,k)?'missing':raw.Config[k]===null?'null':'present']));
    return {id,repoDigests,declarations,platform:{os:string(raw.Os),architecture:string(raw.Architecture),variant:raw.Variant===undefined?'':string(raw.Variant)},defaults:{...configuration,env,entrypoint,volumes,healthcheck:normalizeHealthcheck(raw.Config.Healthcheck,'image')}};
}
export function normalizeNetwork(raw) {
    object(raw);object(raw.Options);object(raw.IPAM);object(raw.Containers);
    if(raw.Driver!=='bridge'||raw.Scope!=='local'||raw.Internal!==true||raw.EnableIPv6!==false||raw.Attachable!==false||raw.Ingress!==false) reject();
    if(raw.Options['com.docker.network.bridge.gateway_mode_ipv4']!=='isolated'||raw.Options['com.docker.network.bridge.enable_ip_masquerade']!=='false') reject();
    if(Object.keys(raw.Options).some(k=>!['com.docker.network.bridge.gateway_mode_ipv4','com.docker.network.bridge.enable_ip_masquerade'].includes(k))) reject();
    if(Object.keys(raw.IPAM).some(k=>!['Driver','Config','Options'].includes(k)))reject();
    if(raw.IPAM.Driver!=='default'||!Array.isArray(raw.IPAM.Config)) reject();
    for(const c of raw.IPAM.Config){object(c);if(Object.keys(c).some(k=>!['Subnet','Gateway'].includes(k)))reject();const [ip,prefix]=string(c.Subnet).split('/');if(isIP(ip)!==4||!/^\d+$/.test(prefix??'')||Number(prefix)>32)reject();if(c.Gateway!==undefined&&c.Gateway!=='')reject();}
    const endpoints=Object.entries(raw.Containers).map(([id,e])=>{engineId(id);object(e);return{id,name:resourceName(e.Name),endpointId:engineId(e.EndpointID),ipv4:string(e.IPv4Address),ipv6:string(e.IPv6Address)};});
    return {id:engineId(raw.Id),name:resourceName(raw.Name),createdAt:date(raw.Created),spec:{internal:bool(raw.Internal),ipv6:bool(raw.EnableIPv6),driver:raw.Driver,
        options:{gateway_mode_ipv4:raw.Options['com.docker.network.bridge.gateway_mode_ipv4'],enable_ip_masquerade:raw.Options['com.docker.network.bridge.enable_ip_masquerade']==='true'},labels:labels(raw.Labels,true)},
        details:{ipam:structuredClone(raw.IPAM),endpoints}};
}
// Lexical Linux identity only; this does NOT resolve filesystem symlinks.
export function canonicalDestination(value) {
    string(value);
    if(!value.startsWith('/')||value.startsWith('//')||/[\x00-\x1f\x7f\\]/.test(value)||value.split('/').includes('..'))reject();
    return posix.normalize(value).replace(/\/$/,'')||'/';
}
// API 1.52 knows six MountTypes; this Linux isolated profile supports only
// bind/volume/tmpfs. Unsupported API types are errors, never absent consumers.
export function validateMountPoints(raw, volumeIdentities = new Map()) {
    if(!Array.isArray(raw))reject();
    const destinations=new Set();
    const path=value=>{string(value);if(!value.startsWith('/')||value.includes('\0')||value.includes('\\')||posix.normalize(value)!==value)reject();return value;};
    for(const m of raw){
        object(m);
        if(Object.keys(m).some(k=>!['Type','Name','Source','Destination','Driver','Mode','RW','Propagation'].includes(k)))reject();
        if(!['bind','volume','tmpfs','npipe','cluster','image'].includes(m.Type)||!['bind','volume','tmpfs'].includes(m.Type))reject();
        const target=canonicalDestination(m.Destination);
        if(destinations.has(target)||typeof m.RW!=='boolean'||!['','ro','rw'].includes(m.Mode)||!['','rprivate'].includes(m.Propagation))reject();
        destinations.add(target);
        if((m.Mode==='ro'&&m.RW)||(m.Mode==='rw'&&!m.RW))reject();
        if(m.Type==='volume'){
            const name=resourceName(m.Name),source=path(m.Source),driver=string(m.Driver);
            if(!driver||driver.includes('\0')||(driver==='local'&&!source.endsWith(`/volumes/${name}/_data`)))reject();
            const identity=JSON.stringify([source,driver]);
            if(volumeIdentities.has(name)&&volumeIdentities.get(name)!==identity)reject();
            volumeIdentities.set(name,identity);
        }else{
            for(const key of ['Name','Driver'])if(m[key]!==undefined&&m[key]!=='')reject();
            if(m.Type==='bind')path(m.Source);
            else if((m.Source!==undefined&&m.Source!=='')||!m.RW)reject();
        }
    }
    return raw;
}
// Config.Image is a repository reference; only these actual content IDs bind
// the inspected defaults to the container. Check BEFORE deriving any defaults.
export function validateImageBinding(observed, image) {
    if(digestId(observed?.spec?.imageId)!==digestId(image?.id))reject();
    if(!Array.isArray(image.repoDigests)||!image.repoDigests.includes(observed.spec.image))reject();
}
export function normalizeVolume(raw, containers) {
    object(raw);if(raw.Driver!=='local'||raw.Scope!=='local'||(raw.Options!==null&&Object.keys(object(raw.Options)).length))reject();
    const name=resourceName(raw.Name);const mountpoint=string(raw.Mountpoint);
    const identities=new Map();
    if(!Array.isArray(containers))reject();
    for(const c of containers){object(c);engineId(c.Id);validateMountPoints(c.Mounts,identities);}
    if(identities.has(name)&&identities.get(name)!==JSON.stringify([mountpoint,raw.Driver]))reject();
    if(!mountpoint.endsWith(`/volumes/${name}/_data`))reject();
    return {id:name,name,createdAt:date(raw.CreatedAt),spec:{driver:raw.Driver,options:{},labels:labels(raw.Labels,true)},
        details:{mountpoint,scope:raw.Scope,references:containers.filter(c=>c.Mounts.some(m=>m.Type==='volume'&&m.Name===name)).map(c=>engineId(c.Id))}};
}
function tmpfs(raw) {
    object(raw);return Object.entries(raw).map(([path,options])=>{
        const entries=string(options).split(',').map(x=>x.split('='));if(entries.some(([k,v])=>!['size','mode','uid','gid'].includes(k)||!/^\d+$/.test(v??''))||new Set(entries.map(([k])=>k)).size!==4)reject();
        const o=Object.fromEntries(entries);return{path,type:'tmpfs',size:Number(o.size),mode:parseInt(o.mode,8),uid:Number(o.uid),gid:Number(o.gid)};
    });
}
export function normalizeContainer(raw) {
    object(raw);const c=object(raw.Config),h=object(raw.HostConfig),ns=object(raw.NetworkSettings);
    object(ns.Networks);if(h.PortBindings===null)h.PortBindings={};if(ns.Ports===null)ns.Ports={};object(h.PortBindings);object(ns.Ports);object(h.RestartPolicy);object(raw.State);
    const imageId=digestId(raw.Image);if(typeof c.Image!=='string'||!/^([a-z0-9./_-]+)@sha256:[a-f0-9]{64}$/.test(c.Image))reject();
    validateMountPoints(raw.Mounts);
    // These are actual settings, not expected values supplied by adapter.
    for(const key of ['Devices','DeviceRequests','Links','VolumesFrom','DeviceCgroupRules','Dns','DnsOptions','DnsSearch'])if(h[key]!==null&&(!Array.isArray(h[key])||h[key].length))reject();
    for(const key of ['PidMode','IpcMode','UTSMode','UsernsMode','CgroupnsMode'])if(typeof h[key]!=='string'||!['','private'].includes(h[key]))reject();
    if(!['','runc'].includes(h.Runtime)||!['','default'].includes(h.Isolation))reject();
    if(h.PublishAllPorts!==false||h.AutoRemove!==false||h.NetworkMode==='host'||h.NetworkMode==='none'||string(h.NetworkMode).startsWith('container:'))reject();
    if(h.Sysctls!==null&&Object.keys(object(h.Sysctls)).length)reject();
    const endpoints=Object.entries(ns.Networks).map(([name,e])=>{object(e);return{name:resourceName(name),id:engineId(e.NetworkID),gateway:string(e.Gateway),ipv6Gateway:string(e.IPv6Gateway),aliases:strings(e.Aliases)};});
    const mounts=raw.Mounts.map(m=>{
        object(m);if(!['bind','volume','tmpfs'].includes(m.Type)||typeof m.RW!=='boolean')reject();
        if(m.Type==='tmpfs')return{type:m.Type,target:string(m.Destination)};
        if(typeof m.Mode!=='string'||!['','ro','rw'].includes(m.Mode)||typeof m.Propagation!=='string'||!['','rprivate'].includes(m.Propagation))reject();
        const source=m.Type==='volume'?resourceName(m.Name):string(m.Source);
        if(!string(m.Destination).startsWith('/')||!source)reject();
        return{type:m.Type,source,target:m.Destination,readOnly:!m.RW};
    });
    const bindings=Object.entries(h.PortBindings).flatMap(([port,bs])=>{if(!Array.isArray(bs))reject();return bs.map(b=>({port,ip:string(b.HostIp),hostPort:string(b.HostPort)}));});
    const published=Object.entries(ns.Ports).flatMap(([port,bs])=>bs===null?[]:(Array.isArray(bs)?bs.map(b=>({port,ip:string(b.HostIp),hostPort:string(b.HostPort)})):reject()));
    const requested=[];
    if(h.Binds!==null){for(const bind of strings(h.Binds)){const pieces=bind.split(':');if(pieces.length<2||pieces.length>3||!['ro','rw',undefined].includes(pieces[2]))reject();requested.push({source:pieces[0],target:pieces[1],readOnly:pieces[2]==='ro'});}}
    if(h.Mounts!==null){if(!Array.isArray(h.Mounts))reject();for(const m of h.Mounts){object(m);if(!['bind','volume'].includes(m.Type)||typeof m.ReadOnly!=='boolean'||Object.keys(m).some(k=>!['Type','Source','Target','ReadOnly'].includes(k)))reject();requested.push({source:string(m.Source),target:string(m.Target),readOnly:m.ReadOnly});}}
    if(requested.length!==mounts.filter(m=>m.type!=='tmpfs').length||requested.some(r=>!mounts.some(m=>m.source===r.source&&m.target===r.target&&m.readOnly===r.readOnly)))reject();
    const writable=tmpfs(h.Tmpfs===null?{}:h.Tmpfs);
    for(const m of mounts.filter(m=>m.type==='tmpfs'))if(!writable.some(w=>w.path===m.target))reject();
    const extraHosts=h.ExtraHosts===null?[]:strings(h.ExtraHosts);
    const restart=string(h.RestartPolicy.Name);if(h.RestartPolicy.MaximumRetryCount!==0)reject();
    return{id:engineId(raw.Id),name:resourceName(string(raw.Name).replace(/^\//,'')),createdAt:date(raw.Created),spec:{image:c.Image,imageId,labels:labels(c.Labels,true),
        networks:endpoints.map(e=>e.id),ports:[...bindings,...published],defaultRoute:endpoints.some(e=>e.gateway!==''||e.ipv6Gateway!==''),hostNetwork:h.NetworkMode==='host',
        privileged:bool(h.Privileged),capAdd:h.CapAdd===null?[]:strings(h.CapAdd),restart,extraHosts,env:strings(c.Env),writable,
        mounts:mounts.filter(m=>m.type!=='tmpfs'),user:string(c.User),readOnly:bool(h.ReadonlyRootfs),capDrop:strings(h.CapDrop),securityOpt:strings(h.SecurityOpt),command:strings(c.Cmd)},
        details:{mountPoints:structuredClone(raw.Mounts),healthcheck:normalizeHealthcheck(c.Healthcheck,'container'),networkMode:h.NetworkMode,entrypoint:c.Entrypoint===null?[]:strings(c.Entrypoint),endpoints,state:string(raw.State.Status),portBindings:bindings,publishedPorts:published}};
}
// Preserve the legacy logical mount spec for adapter compatibility, but require
// retained ACTUAL Engine MountPoints to agree; Source and Driver remain separate.
export function validateMountEvidence(observed) {
    const points=validateMountPoints(observed.details?.mountPoints);
    const projected=points.filter(m=>m.Type!=='tmpfs').map(m=>({type:m.Type,source:m.Type==='volume'?m.Name:m.Source,target:m.Destination,readOnly:!m.RW}));
    if(JSON.stringify(projected)!==JSON.stringify(observed.spec.mounts))reject();
    return points;
}
export function validateMongoVolumeBinding(observed,n,volumes) {
    const points=validateMountEvidence(observed).filter(m=>m.Type==='volume');
    if(!n||!Array.isArray(volumes)||volumes.length!==2||points.length!==2||typeof observed.details.daemonId!=='string'||!observed.details.daemonId)reject();
    for(const [kind,target] of [['data','/data/db'],['config','/data/configdb']]){
        const matches=points.filter(m=>m.Name===n[kind]);
        const inspected=volumes.filter(v=>v?.name===n[kind]);
        if(matches.length!==1||inspected.length!==1)reject();
        const m=matches[0],v=inspected[0];
        if(m.Type!=='volume'||m.Driver!=='local'||m.Destination!==target||!m.RW||v.id!==n[kind]||v.spec?.driver!=='local'||v.details?.scope!=='local'||v.details.daemonId!==observed.details.daemonId)reject();
        const expected={'com.zhr.run':observed.spec.labels['com.zhr.run'],'com.docker.compose.project':n.project,'com.zhr.kind':kind};
        const actual=labels(v.spec.labels,true);
        if(Object.keys(actual).length!==3||Object.keys(expected).some(k=>actual[k]!==expected[k])||Object.keys(object(v.spec.options)).length)reject();
        // Both paths are daemon-internal Linux evidence. No macOS conversion,
        // expected-path substitution or suffix-based ownership proof is used.
        if(typeof v.details.mountpoint!=='string'||canonicalDestination(v.details.mountpoint)!==v.details.mountpoint||m.Source!==v.details.mountpoint)reject();
        if(!Array.isArray(v.details.references)||new Set(v.details.references).size!==v.details.references.length)reject();
        for(const id of v.details.references)engineId(id);
    }
}
// Additional actual metadata must not be discarded just to fit expected spec.
export function validateInspectionDetails(kind, observed, image, allowedContainers=[], expectedNames, expectedDaemonId) {
    if(!observed.details)reject();
    if(kind==='network'){
        if(observed.details.endpoints.some(e=>!allowedContainers.includes(e.id)))reject();
    }else if(['data','config'].includes(kind)){
        if(observed.details.references.some(id=>!allowedContainers.includes(id)))reject();
    }else{
        validateImageBinding(observed,image);
        validateMountEvidence(observed);
        if(expectedDaemonId!==undefined&&observed.details.daemonId!==expectedDaemonId)reject();
        if(kind==='mongo'){
            validateMongoVolumeBinding(observed,expectedNames,observed.details.volumeInspections);
            for(const v of observed.details.volumeInspections)if(v.details.references.some(id=>![observed.id,...allowedContainers].includes(id)))reject();
        }
        if(!image?.defaults || JSON.stringify(observed.details.entrypoint)!==JSON.stringify(image.defaults.entrypoint)||observed.details.state!=='created')reject();
        const effective=resolveHealthcheck(observed.details.healthcheck,image.defaults.healthcheck);
        if(JSON.stringify(observed.details.effectiveHealthcheck)!==JSON.stringify(effective))reject();
    }
}

export function validateContainerProfile(result,kind,n,image,privateDirectory,network,volumes) {
    const s=result.spec,d=result.details;
    validateImageBinding(result,image);
    validateMountEvidence(result);
    d.effectiveHealthcheck=resolveHealthcheck(d.healthcheck,image?.defaults?.healthcheck);
    if(!network||![n.network,network.id].includes(d.networkMode)||JSON.stringify(s.networks)!==JSON.stringify([network.id])||d.endpoints.length!==1||d.endpoints[0].name!==n.network||
        s.ports.length||s.defaultRoute||s.hostNetwork||s.privileged||s.capAdd.length||JSON.stringify(s.capDrop)!=='["ALL"]'||
        JSON.stringify(s.securityOpt)!=='["no-new-privileges:true"]'||s.restart!=='no'||s.extraHosts.length||
        JSON.stringify(s.env)!==JSON.stringify(image.defaults.env)||JSON.stringify(d.entrypoint)!==JSON.stringify(image.defaults.entrypoint))reject();
    if(kind==='runner'){
        if(s.user!=='1000:1000'||!s.readOnly||JSON.stringify(s.command)!=='["node","--test","/work/apps/api/integration/allocation-admin-isolated.integration.mjs"]'||
            JSON.stringify(s.writable)!==JSON.stringify([{path:'/tmp',type:'tmpfs',size:67108864,mode:0o700,uid:1000,gid:1000}])||
            JSON.stringify(s.mounts)!==JSON.stringify([{type:'bind',source:`${privateDirectory}/runner-password`,target:'/run/secrets/runner_password',readOnly:true}]))reject();
    }else{
        validateMongoVolumeBinding(result,n,volumes);
        const expected=[{type:'volume',source:n.data,target:'/data/db',readOnly:false},{type:'volume',source:n.config,target:'/data/configdb',readOnly:false},
            {type:'bind',source:`${privateDirectory}/replica-key`,target:'/run/secrets/replica_key',readOnly:true},{type:'bind',source:`${privateDirectory}/bootstrap-password`,target:'/run/secrets/bootstrap_password',readOnly:true}];
        if(s.user!=='mongodb'||s.readOnly||s.writable.length||JSON.stringify([...s.mounts].sort((a,b)=>a.target.localeCompare(b.target)))!==JSON.stringify(expected.sort((a,b)=>a.target.localeCompare(b.target)))||
            JSON.stringify(s.command)!==JSON.stringify(['mongod','--replSet',n.replicaSet,'--auth','--keyFile','/run/secrets/replica_key','--bind_ip_all','--port','27017']))reject();
    }
}

// The caller builds this map only after the entire inventory passes ID/name
// uniqueness checks. Never resolve contradictory identities by any-match lookup.
export function validateVolumeConsumers(references, containerById, allowedNames, policy) {
    if(!Array.isArray(references)||!(containerById instanceof Map)||new Set(references).size!==references.length)reject();
    for(const id of references){engineId(id);const consumer=containerById.get(id);if(!consumer||consumer.id!==id||!allowedNames.includes(consumer.name))reject();
        if(!policy||!consumer.labels||consumer.labels['com.zhr.run']!==policy.runId||consumer.labels['com.docker.compose.project']!==policy.project||consumer.labels['com.zhr.kind']!==policy.kinds[consumer.name])reject();}
}
