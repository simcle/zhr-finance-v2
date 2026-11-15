// The legacy metadata path is pure. The explicit evidence-consumption path below
// performs guarded reads only; neither path has runtime mutation authority.
import {fileURLToPath} from 'node:url';
import {names,runnerRole,credentialContract} from './contracts.mjs';
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
function jsonMetadata(value,depth=0,budget={nodes:0}){
    if(++budget.nodes>20000||depth>30)fixedError('INVALID_METADATA_SHAPE');
    if(value===null||typeof value==='string'||typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value)))return;
    if(typeof value!=='object')fixedError('INVALID_METADATA_SHAPE');
    if(![Object.prototype,null,Array.prototype].includes(Object.getPrototypeOf(value)))fixedError('INVALID_METADATA_SHAPE');
    const descriptors=Object.getOwnPropertyDescriptors(value);
    if(Array.isArray(value)){
        if(Reflect.ownKeys(descriptors).length!==value.length+1)fixedError('INVALID_METADATA_SHAPE');
        for(let i=0;i<value.length;i++){const d=descriptors[i];if(!d||!Object.hasOwn(d,'value'))fixedError('INVALID_METADATA_SHAPE');jsonMetadata(d.value,depth+1,budget);}
    }else for(const key of Reflect.ownKeys(descriptors)){
        const d=descriptors[key];if(typeof key!=='string'||!d.enumerable||!Object.hasOwn(d,'value'))fixedError('INVALID_METADATA_SHAPE');jsonMetadata(d.value,depth+1,budget);
    }
}
const fixedError=code=>{throw new Error(code);};
function exact(value,keys){
    if(value===undefined||value===null)fixedError('CONFIGURATION_FIELD_MISSING');
    if(typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))fixedError('INVALID_METADATA_SHAPE');
    const descriptors=Object.getOwnPropertyDescriptors(value);
    if(keys.some(k=>!Object.hasOwn(descriptors,k)))fixedError('CONFIGURATION_FIELD_MISSING');
    if(Reflect.ownKeys(descriptors).length!==keys.length||keys.some(k=>!Object.hasOwn(descriptors,k)||!Object.hasOwn(descriptors[k],'value')||!descriptors[k].enumerable))fixedError('INVALID_METADATA_SHAPE');
    return value;
}
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const metadata=kind=>({entrypoint:['docker-entrypoint.sh'],command:kind==='mongo'?['mongod']:['node','-e',"process.stderr.write('M033B_PER_RUN_EXECUTION_NOT_IMPLEMENTED\\n');process.exit(1)"],
    healthcheck:{mode:'none',test:[]},volumes:kind==='mongo'?['/data/db','/data/configdb']:[],user:kind==='mongo'?'':'node'});
export function bootstrapStages(){return Object.freeze([
    'TRUSTED_CONTROLLER','EXCLUSIVE_CREATOR','VERIFIED_IMAGES','SECRET_ACCESS','FRESH_NAMESPACE','NETWORK_AND_VOLUMES',
    'CONTROLLER_CREATE','SEPARATE_START_AUTHORITY','REPLICA_INIT','PER_RUN_AUTH','RUNNER_ROLE','DATABASE_ALLOWLIST','PRIMARY_READY','ISOLATION_VERIFIED','RUNNER_AUTHORITY'
]);}
export function bootstrapAdminRole(runId){
    names(runId);
    return {role:'m033b_bootstrap_'+runId.replaceAll('-',''),roles:[],privileges:[
        {resource:{cluster:true},actions:['replSetConfigure','replSetGetStatus']},
        {resource:{db:'admin',collection:''},actions:['createRole','createUser','grantRole','viewRole','viewUser']}
    ]};
}
export function unverifiedBootstrapConfiguration(runId){
    const n=names(runId),secret=credentialContract(runId),directory=fileURLToPath(new URL(`./.local/${runId}/`,import.meta.url)).replace(/\/$/,'');
    const image=kind=>({reference:null,id:null,os:'linux',architecture:null,provenance:{source:kind==='mongo'?'OFFICIAL_IMAGE_SOURCE_REVIEW':'LOCAL_BUILD_SOURCE_REVIEW',status:'UNVERIFIED',reviewDigest:null},expected:metadata(kind)});
    const files=[['bootstrap-password','bootstrap_password','mongo'],['runner-password','runner_password','runner'],['replica-key','replica_key','mongo']].map(([name,target,recipient])=>({name,runId,path:directory+'/'+name,target:'/run/secrets/'+target,transport:'STANDALONE_READ_ONLY_BIND',directoryMode:secret.directoryMode,hostMode:secret.fileMode,hostUid:null,hostGid:null,containerMode:0o400,containerUid:null,containerGid:null,readOnly:true,recipient,allowedReaders:['controller',recipient],lifetime:'RETAIN_PRIVATE_UNTIL_VERIFIED_RECONCILIATION',mapping:'UNVERIFIED'}));
    return {schema:1,runId,images:{mongo:image('mongo'),runner:image('runner')},engine:{apiVersion:'1.52',os:'linux',architecture:null},
        identities:{controller:{uid:null,gid:null},mongo:{uid:null,gid:null,imageId:null},runner:{uid:null,gid:null,imageId:null}},
        volumeOwners:{data:{uid:null,gid:null},config:{uid:null,gid:null}},
        credentials:{scope:'FRESH_RUN_ONLY',reuse:false,delivery:'FILES_ONLY',bootstrap:{role:bootstrapAdminRole(runId),purpose:'TEMPORARY_SETUP_ONLY',runnerAccess:false},runner:{role:runnerRole(runId),adminAccess:false},files},
        deployment:{network:n.network,internal:true,ipv6:false,ports:[],hostNetwork:false,replicaSet:n.replicaSet,replicaMembers:['mongodb:27017'],databases:n.databases},
        runner:{user:'1000:1000',readOnly:true,privileged:false,capAdd:[],capDrop:['ALL'],securityOpt:['no-new-privileges:true'],writable:['/tmp'],command:['node','--test','/work/apps/api/integration/allocation-admin-isolated.integration.mjs']},
        bootstrap:{stages:bootstrapStages(),startAuthority:'UNIMPLEMENTED',authenticationChannel:'UNIMPLEMENTED',readiness:'UNAVAILABLE'}};
}
function validate(config){
    jsonMetadata(config);
    exact(config,['schema','runId','images','engine','identities','volumeOwners','credentials','deployment','runner','bootstrap']);
    if(config.schema!==1)fixedError('INVALID_METADATA_SHAPE');
    const template=unverifiedBootstrapConfiguration(config.runId);
    exact(config.engine,['apiVersion','os','architecture']);
    if(config.engine.apiVersion!=='1.52'||config.engine.os!=='linux')fixedError('PLATFORM_MISMATCH');
    if(config.engine.architecture===null)fixedError('PLATFORM_UNVERIFIED');
    if(!['arm64','amd64'].includes(config.engine.architecture))fixedError('PLATFORM_MISMATCH');
    exact(config.images,['mongo','runner']);
    for(const kind of ['mongo','runner']){
        const i=exact(config.images[kind],['reference','id','os','architecture','provenance','expected']);
        if(i.reference===null||i.id===null)fixedError('IMAGE_IDENTITY_MISSING');
        if(typeof i.reference!=='string'||!new RegExp(`^${kind==='mongo'?'mongo':'zhr-m033b-runner'}@sha256:[a-f0-9]{64}$`).test(i.reference)||typeof i.id!=='string'||!/^sha256:[a-f0-9]{64}$/.test(i.id))fixedError('IMAGE_IDENTITY_INVALID');
        if(i.os!=='linux'||i.architecture!==config.engine.architecture)fixedError('PLATFORM_MISMATCH');
        exact(i.provenance,['source','status','reviewDigest']);
        if(i.provenance.source!==template.images[kind].provenance.source||i.provenance.status!=='SOURCE_REVIEWED'||typeof i.provenance.reviewDigest!=='string'||!/^sha256:[a-f0-9]{64}$/.test(i.provenance.reviewDigest))fixedError('PROVENANCE_UNVERIFIED');
        // These are candidate expected values, not invented observations.
        exact(i.expected,['entrypoint','command','healthcheck','volumes','user']);
        if(!same(i.expected,template.images[kind].expected))fixedError('IMAGE_CONFIGURATION_MISMATCH');
    }
    exact(config.identities,['controller','mongo','runner']);
    for(const kind of ['controller','mongo','runner']){
        const i=exact(config.identities[kind],kind==='controller'?['uid','gid']:['uid','gid','imageId']);
        if(i.uid===null||i.gid===null)fixedError('UID_GID_UNVERIFIED');
        if(!integer(i.uid)||!integer(i.gid)||(kind!=='controller'&&(i.uid===0||i.gid===0)))fixedError('UID_GID_MISMATCH');
        if(kind!=='controller'&&i.imageId!==config.images[kind].id)fixedError('UID_GID_MISMATCH');
    }
    if(config.identities.runner.uid!==1000||config.identities.runner.gid!==1000)fixedError('UID_GID_MISMATCH');
    exact(config.volumeOwners,['data','config']);
    for(const kind of ['data','config']){
        exact(config.volumeOwners[kind],['uid','gid']);
        if(config.volumeOwners[kind].uid!==config.identities.mongo.uid||config.volumeOwners[kind].gid!==config.identities.mongo.gid)fixedError('VOLUME_OWNERSHIP_MISMATCH');
    }
    const c=exact(config.credentials,['scope','reuse','delivery','bootstrap','runner','files']);
    if(c.scope!=='FRESH_RUN_ONLY'||c.reuse!==false||c.delivery!=='FILES_ONLY')fixedError('CREDENTIAL_POLICY_VIOLATION');
    exact(c.bootstrap,['role','purpose','runnerAccess']);exact(c.runner,['role','adminAccess']);
    if(!same(c.bootstrap,template.credentials.bootstrap)||!same(c.runner,template.credentials.runner))fixedError('PRIVILEGE_SCOPE_VIOLATION');
    if(!Array.isArray(c.files)||c.files.length!==3)fixedError('SECRET_METADATA_MISSING');
    const seen=new Set();
    for(const file of c.files){
        exact(file,Object.keys(template.credentials.files[0]));
        const required=template.credentials.files.find(f=>f.name===file.name);
        if(!required||seen.has(file.name))fixedError('SECRET_METADATA_INVALID');seen.add(file.name);
        const expected={...required,hostUid:config.identities.controller.uid,hostGid:config.identities.controller.gid,
            containerUid:config.identities[file.recipient]?.uid,containerGid:config.identities[file.recipient]?.gid,mapping:'REVIEWED_FILE_MAPPING'};
        if(!same(file,expected))fixedError('SECRET_METADATA_INVALID');
    }
    exact(config.deployment,Object.keys(template.deployment));
    if(!same(config.deployment,template.deployment))fixedError('DEPLOYMENT_SCOPE_VIOLATION');
    exact(config.runner,Object.keys(template.runner));if(!same(config.runner,template.runner))fixedError('RUNNER_PROFILE_VIOLATION');
    exact(config.bootstrap,['stages','startAuthority','authenticationChannel','readiness']);
    if(!same(config.bootstrap,template.bootstrap))fixedError('BOOTSTRAP_CONTRACT_INVALID');
    return template;
}
const codes=new Set(['CONFIGURATION_FIELD_MISSING','INVALID_METADATA_SHAPE','PLATFORM_UNVERIFIED','PLATFORM_MISMATCH','IMAGE_IDENTITY_MISSING','IMAGE_IDENTITY_INVALID','PROVENANCE_UNVERIFIED','IMAGE_CONFIGURATION_MISMATCH','UID_GID_UNVERIFIED','UID_GID_MISMATCH','VOLUME_OWNERSHIP_MISMATCH','CREDENTIAL_POLICY_VIOLATION','PRIVILEGE_SCOPE_VIOLATION','SECRET_METADATA_MISSING','SECRET_METADATA_INVALID','DEPLOYMENT_SCOPE_VIOLATION','RUNNER_PROFILE_VIOLATION','BOOTSTRAP_CONTRACT_INVALID']);
const incomplete=new Set(['CONFIGURATION_FIELD_MISSING','PLATFORM_UNVERIFIED','IMAGE_IDENTITY_MISSING','PROVENANCE_UNVERIFIED','UID_GID_UNVERIFIED','SECRET_METADATA_MISSING']);
export function validateBootstrapConfiguration(config){
    try{validate(config);return {status:'CONFIGURATION_VALID',category:'CONFIGURATION_ONLY',code:'CONFIGURATION_VALID'};}
    catch(error){let code='INVALID_METADATA_SHAPE';try{if(codes.has(error?.message))code=error.message;}catch{}
        return {status:'CONFIGURATION_INVALID',category:incomplete.has(code)?'CONFIGURATION_INCOMPLETE':'SECURITY_VIOLATION',code};}
}
// Supplied observations are compared independently; neither matching JSON nor a
// caller's "verified" flag is trusted runtime evidence or an authorization token.
export function bootstrapPreflight(config,observations=null,context={creation:'NOT_ATTEMPTED',bootstrap:'UNAVAILABLE'}){
    const configuration=validateBootstrapConfiguration(config),issues=[configuration.code];let observationStatus='UNAVAILABLE';
    if(configuration.status==='CONFIGURATION_VALID'&&observations!==null){
        try{
            jsonMetadata(observations);exact(observations,['mongo','runner']);
            for(const kind of ['mongo','runner']){
                const o=exact(observations[kind],['id','reference','os','architecture','metadata']);const expected=config.images[kind];
                if(o.id!==expected.id||o.reference!==expected.reference||o.os!==expected.os||o.architecture!==expected.architecture||!same(o.metadata,expected.expected))fixedError('IMAGE_OBSERVATION_MISMATCH');
            }
            observationStatus='MATCHED_UNTRUSTED_METADATA';
        }catch{observationStatus='REJECTED';issues.push('IMAGE_OBSERVATION_MISMATCH');}
    }
    let attempted=true;
    try{exact(context,['creation','bootstrap']);attempted=context.creation!=='NOT_ATTEMPTED';if(!['NOT_ATTEMPTED','ATTEMPTED','UNKNOWN'].includes(context.creation))issues.push('CREATION_STATE_UNAVAILABLE');if(context.bootstrap!=='UNAVAILABLE')issues.push('BOOTSTRAP_STATE_UNTRUSTED');}catch{issues.push('CREATION_STATE_UNAVAILABLE');}
    issues.push('RUNTIME_EVIDENCE_UNAVAILABLE','UID_FILE_MAPPING_UNVERIFIED','VOLUME_WRITE_ACCESS_UNVERIFIED','START_AUTHORITY_UNIMPLEMENTED','BOOTSTRAP_CHANNEL_UNIMPLEMENTED','REPLICA_HOST_MAPPING_UNVERIFIED','BOOTSTRAP_READINESS_UNAVAILABLE');
    return {status:attempted?'UNRESOLVED':'BLOCKED',outcome:attempted?'uncertain':'not-attempted',resourcesMayExist:attempted,configuration:configuration.status,configurationCategory:configuration.category,runtime:'UNVERIFIED',observations:observationStatus,
        canCreate:false,canStart:false,canBootstrap:false,canRun:false,issues:[...new Set(issues)].sort()};
}

// Dedicated origin-checked path. Existing caller observation semantics stay intact.
// This report still has no relation to controller dispatch authorization.
export async function bootstrapPreflightWithEngineEvidence(config,session,handle,context){
    // Capture data before the first await; never re-read the mutable caller object.
    let snapshot;
    try{
        jsonMetadata(config);
        snapshot=structuredClone(config);
        const freeze=value=>{if(value&&typeof value==='object'){for(const v of Object.values(value))freeze(v);Object.freeze(value);}return value;};
        freeze(snapshot);
    }catch{
        return Object.freeze({...bootstrapPreflight(undefined,null,context),evidence:'ENGINE_EVIDENCE_UNVERIFIED'});
    }
    const report=bootstrapPreflight(snapshot,null,context);
    if(report.configuration!=='CONFIGURATION_VALID')return Object.freeze({...report,evidence:'ENGINE_EVIDENCE_UNVERIFIED'});
    try{
        const {consumeEngineEvidence}=await import('./engine-evidence.mjs');
        const verified=await consumeEngineEvidence(session,handle,snapshot);
        return Object.freeze({...report,evidence:verified,observations:'IMAGE_METADATA_VERIFIED',
            canCreate:false,canStart:false,canBootstrap:false,canRun:false});
    }catch{
        return Object.freeze({...report,evidence:'ENGINE_EVIDENCE_UNVERIFIED',
            canCreate:false,canStart:false,canBootstrap:false,canRun:false});
    }
}
