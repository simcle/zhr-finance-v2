// Representative Engine 29.1 / API 1.52 JSON shapes. All identities synthetic.
import { names } from '../../../infra/m033b-per-run/contracts.mjs';
import { fileURLToPath } from 'node:url';
export const RUN='123e4567-e89b-42d3-a456-426614174000',N=names(RUN);
export const ID='a'.repeat(64),NET='b'.repeat(64),IMAGE='sha256:'+'c'.repeat(64),REF='zhr-m033b-runner@sha256:'+'d'.repeat(64);
const dir=fileURLToPath(new URL(`../../../infra/m033b-per-run/.local/${RUN}/`,import.meta.url)).replace(/\/$/,'');
export function engineFixture(){
    const labels=kind=>({'com.zhr.run':RUN,'com.docker.compose.project':N.project,'com.zhr.kind':kind});
    const version={Version:'29.1.3',ApiVersion:'1.52',MinAPIVersion:'1.44',Os:'linux',Arch:'arm64'};
    const info={ID:'fixture-daemon',ServerVersion:'29.1.3',OSType:'linux',SecurityOptions:['name=seccomp,profile=builtin','name=cgroupns']};
    const network={Name:N.network,Id:NET,Created:'2026-11-14T01:00:00.000Z',Scope:'local',Driver:'bridge',EnableIPv6:false,Internal:true,Attachable:false,Ingress:false,
        IPAM:{Driver:'default',Options:null,Config:[{Subnet:'172.25.0.0/16'}]},Containers:{},Options:{'com.docker.network.bridge.gateway_mode_ipv4':'isolated','com.docker.network.bridge.enable_ip_masquerade':'false'},Labels:labels('network')};
    const volume={Name:N.data,Driver:'local',Mountpoint:`/var/lib/docker/volumes/${N.data}/_data`,CreatedAt:'2026-11-14T01:00:00Z',Scope:'local',Labels:labels('data'),Options:null};
    const image={Id:IMAGE,RepoDigests:[REF],Os:'linux',Architecture:'arm64',Variant:'v8',Config:{Env:['PATH=/usr/local/bin:/usr/bin:/bin','NODE_VERSION=24.11.1'],Entrypoint:['docker-entrypoint.sh']}};
    const container={Id:ID,Name:`/${N.runner}`,Created:'2026-11-14T01:00:00.000Z',Image:IMAGE,State:{Status:'created'},
        Config:{Image:REF,User:'1000:1000',Env:[...image.Config.Env],Labels:labels('runner'),Cmd:['node','--test','/work/apps/api/integration/allocation-admin-isolated.integration.mjs'],Entrypoint:['docker-entrypoint.sh']},
        HostConfig:{NetworkMode:N.network,PortBindings:{},PublishAllPorts:false,AutoRemove:false,Privileged:false,ReadonlyRootfs:true,CapAdd:null,CapDrop:['ALL'],SecurityOpt:['no-new-privileges:true'],RestartPolicy:{Name:'no',MaximumRetryCount:0},ExtraHosts:null,
            Runtime:'runc',Isolation:'',Dns:[],DnsOptions:[],DnsSearch:[],Devices:[],DeviceRequests:[],Links:null,VolumesFrom:null,DeviceCgroupRules:null,PidMode:'',IpcMode:'private',UTSMode:'',UsernsMode:'',CgroupnsMode:'private',Sysctls:null,
            Binds:null,Mounts:[{Type:'bind',Source:`${dir}/runner-password`,Target:'/run/secrets/runner_password',ReadOnly:true}],Tmpfs:{'/tmp':'size=67108864,mode=0700,uid=1000,gid=1000'}},
        Mounts:[{Type:'bind',Source:`${dir}/runner-password`,Destination:'/run/secrets/runner_password',Mode:'ro',RW:false,Propagation:'rprivate'}],
        NetworkSettings:{Networks:{[N.network]:{NetworkID:NET,Gateway:'',IPv6Gateway:'',Aliases:[N.runner]}},Ports:{'27017/tcp':null}}};
    const containers=[{Id:ID,Names:[`/${N.runner}`],State:'exited',Labels:labels('runner'),Mounts:[]}];
    const configVolume={...structuredClone(volume),Name:N.config,Mountpoint:`/var/lib/docker/volumes/${N.config}/_data`,Labels:labels('config')};
    return{version,info,network,volume,configVolume,image,container,containers};
}

export function volumeMount(name, destination='/data/db') {
    return {Type:'volume',Name:name,Source:`/var/lib/docker/volumes/${name}/_data`,Destination:destination,Driver:'local',Mode:'rw',RW:true,Propagation:''};
}

export function mongoEngineFixture() {
    const raw=engineFixture(),reference='mongo@sha256:'+'e'.repeat(64);
    raw.image.RepoDigests=[reference];raw.image.Config.Env=['PATH=/usr/bin','MONGO_MAJOR=8.0'];
    raw.container.Name='/'+N.mongo;
    Object.assign(raw.container.Config,{Image:reference,User:'mongodb',Env:[...raw.image.Config.Env],Labels:{...raw.container.Config.Labels,'com.zhr.kind':'mongo'},Cmd:['mongod','--replSet',N.replicaSet,'--auth','--keyFile','/run/secrets/replica_key','--bind_ip_all','--port','27017']});
    raw.container.HostConfig.ReadonlyRootfs=false;raw.container.HostConfig.Tmpfs=null;
    raw.container.Mounts=[volumeMount(N.data),volumeMount(N.config,'/data/configdb'),
        {Type:'bind',Source:dir+'/replica-key',Destination:'/run/secrets/replica_key',RW:false,Mode:'ro',Propagation:'rprivate'},
        {Type:'bind',Source:dir+'/bootstrap-password',Destination:'/run/secrets/bootstrap_password',RW:false,Mode:'ro',Propagation:'rprivate'}];
    raw.container.HostConfig.Mounts=raw.container.Mounts.map(m=>({Type:m.Type,Source:m.Type==='volume'?m.Name:m.Source,Target:m.Destination,ReadOnly:!m.RW}));
    raw.containers=[{Id:raw.container.Id,Names:[raw.container.Name],State:'created',Labels:{...raw.container.Config.Labels},Mounts:structuredClone(raw.container.Mounts)}];
    return raw;
}
