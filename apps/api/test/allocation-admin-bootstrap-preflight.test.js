import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {unverifiedBootstrapConfiguration,validateBootstrapConfiguration,bootstrapPreflight,bootstrapStages,bootstrapAdminRole} from '../../../infra/m033b-per-run/bootstrap-preflight.mjs';
import {names,runnerRole,validateManifest} from '../../../infra/m033b-per-run/contracts.mjs';
const RUN='123e4567-e89b-42d3-a456-426614174000';
// Synthetic test-only identities; no real image, user or deployment is represented.
function fixture(){
    const c=unverifiedBootstrapConfiguration(RUN);c.engine.architecture='arm64';
    for(const [kind,letter,repo] of [['mongo','a','mongo'],['runner','b','zhr-m033b-runner']]){
        const i=c.images[kind];i.id='sha256:'+letter.repeat(64);i.reference=repo+'@sha256:'+'c'.repeat(64);i.architecture='arm64';i.provenance.status='SOURCE_REVIEWED';i.provenance.reviewDigest='sha256:'+'d'.repeat(64);
    }
    c.identities.controller={uid:23450,gid:23450};c.identities.mongo={uid:23451,gid:23451,imageId:c.images.mongo.id};c.identities.runner={uid:1000,gid:1000,imageId:c.images.runner.id};
    c.volumeOwners={data:{uid:23451,gid:23451},config:{uid:23451,gid:23451}};
    for(const f of c.credentials.files){f.hostUid=23450;f.hostGid=23450;f.containerUid=c.identities[f.recipient].uid;f.containerGid=c.identities[f.recipient].gid;f.mapping='REVIEWED_FILE_MAPPING';}
    return c;
}
function observations(c){return Object.fromEntries(['mongo','runner'].map(kind=>{const i=c.images[kind];return[kind,{id:i.id,reference:i.reference,os:i.os,architecture:i.architecture,metadata:structuredClone(i.expected)}];}));}
test('Valid synthetic configuration is configuration-only; matching supplied observations never grant runtime authority',()=>{
    const c=fixture();assert.equal(validateBootstrapConfiguration(c).status,'CONFIGURATION_VALID');const r=bootstrapPreflight(c,observations(c));
    assert.equal(r.configuration,'CONFIGURATION_VALID');assert.equal(r.observations,'MATCHED_UNTRUSTED_METADATA');assert.equal(r.status,'BLOCKED');
    for(const key of ['canCreate','canStart','canBootstrap','canRun'])assert.equal(r[key],false);
    assert.ok(r.issues.includes('RUNTIME_EVIDENCE_UNAVAILABLE'));assert.ok(r.issues.includes('BOOTSTRAP_READINESS_UNAVAILABLE'));
});
test('Committed template contains no fabricated pin, UID or platform evidence and fails closed',()=>{
    const c=unverifiedBootstrapConfiguration(RUN);for(const i of Object.values(c.images)){assert.equal(i.id,null);assert.equal(i.reference,null);assert.equal(i.architecture,null);assert.equal(i.provenance.status,'UNVERIFIED');}
    assert.equal(c.identities.mongo.uid,null);assert.equal(c.identities.runner.uid,null);assert.equal(validateBootstrapConfiguration(c).status,'CONFIGURATION_INVALID');assert.equal(bootstrapPreflight(c).canCreate,false);
});
const negative=[
 ['missing digest',c=>{c.images.mongo.reference=null;}],['mutable tag',c=>{c.images.mongo.reference='mongo:8.0';}],['placeholder digest',c=>{c.images.mongo.reference='UNVERIFIED';}],
 ['missing image ID',c=>{c.images.runner.id=null;}],['malformed image ID',c=>{c.images.runner.id='sha256:UNRESOLVED';}],
 ['missing image profile',c=>{delete c.images.mongo;}],['wrong OS',c=>{c.images.mongo.os='windows';}],['wrong architecture',c=>{c.images.runner.architecture='amd64';}],['unknown platform',c=>{c.engine.architecture=null;}],
 ['missing provenance review',c=>{c.images.mongo.provenance.reviewDigest=null;}],['unknown provenance',c=>{c.images.mongo.provenance.status='UNVERIFIED';}],['forged verification flag',c=>{c.images.runner.verified=true;}],
 ['entrypoint mismatch',c=>{c.images.mongo.expected.entrypoint=['sh','-c'];}],['command mismatch',c=>{c.images.runner.expected.command=['node','unapproved'];}],
 ['executable healthcheck',c=>{c.images.mongo.expected.healthcheck={mode:'executable',test:['CMD','probe']};}],['unexpected declared volume',c=>{c.images.runner.expected.volumes=['/extra'];}],
 ['missing credential metadata',c=>{delete c.credentials;}],['password exposed',c=>{c.credentials.password='SYNTHETIC_SECRET_CANARY';}],
 ['URI exposed',c=>{c.credentials.uri='mongodb://dummy:SYNTHETIC_SECRET_CANARY@127.0.0.1:27018/zhr_finance_v2';}],
 ['credential reuse',c=>{c.credentials.reuse=true;}],['environment delivery',c=>{c.credentials.delivery='ENV';}],['missing secret file',c=>{c.credentials.files.pop();}],
 ['foreign secret path',c=>{c.credentials.files[0].path='/outside/secret';}],['path traversal',c=>{c.credentials.files[0].path+='/../bootstrap-password';}],
 ['wrong secret target',c=>{c.credentials.files[1].target='/run/secrets/bootstrap_password';}],['secret world-readable',c=>{c.credentials.files[0].hostMode=0o644;}],
 ['secret wrong owner',c=>{c.credentials.files[0].hostUid=0;}],['secret directory mode',c=>{c.credentials.files[0].directoryMode=0o755;}],
 ['secret writable bind',c=>{c.credentials.files[1].readOnly=false;}],['Swarm assumption',c=>{c.credentials.files[1].transport='SWARM_SECRET';}],
 ['unverified mapping',c=>{c.credentials.files[1].mapping='UNVERIFIED';}],['admin secret to runner',c=>{c.credentials.files[0].recipient='runner';}],
 ['bootstrap key to runner',c=>{c.credentials.files[2].allowedReaders.push('runner');}],['foreign-run secret',c=>{c.credentials.files[1].runId='other';}],
 ['unverified Mongo UID',c=>{c.identities.mongo.uid=null;}],['root Mongo UID',c=>{c.identities.mongo.uid=0;}],['runner wrong UID',c=>{c.identities.runner.uid=1234;}],
 ['UID evidence wrong image',c=>{c.identities.mongo.imageId=c.images.runner.id;}],['volume UID mismatch',c=>{c.volumeOwners.data.uid=99;}],
 ['runner root role',c=>{c.credentials.runner.role.roles=['root'];}],['runner admin access',c=>{c.credentials.runner.adminAccess=true;}],
 ['unauthorized runner DB',c=>{c.credentials.runner.role.privileges[0].resource.db='zhr_finance_v2';}],['runner dropDatabase',c=>{c.credentials.runner.role.privileges[0].actions.push('dropDatabase');}],
 ['missing replica set',c=>{delete c.deployment.replicaSet;}],['missing replica members',c=>{delete c.deployment.replicaMembers;}],['wrong replica member',c=>{c.deployment.replicaMembers=['127.0.0.1:27018'];}],['wrong replica set',c=>{c.deployment.replicaSet='development';}],['missing database allowlist',c=>{delete c.deployment.databases;}],
 ['development host port',c=>{c.deployment.ports=[27018];}],['external network',c=>{c.deployment.internal=false;}],['unexpected host network',c=>{c.deployment.hostNetwork=true;}],
 ['runner privileged',c=>{c.runner.privileged=true;}],['runner writable root',c=>{c.runner.readOnly=false;}],['runner added capability',c=>{c.runner.capAdd=['SYS_ADMIN'];}],
 ['runner suite override',c=>{c.runner.command=['sh'];}],['claimed bootstrap readiness',c=>{c.bootstrap.readiness='READY';}],['invented start authority',c=>{c.bootstrap.startAuthority='APPROVED';}],
 ['missing bootstrap metadata',c=>{delete c.bootstrap;}]
];
for(const [name,mutate] of negative)test(`Preflight rejects ${name} without mutation or sensitive reporting`,()=>{
    const c=fixture();mutate(c);let creates=0;const before=structuredClone(c),r=bootstrapPreflight(c);
    assert.equal(r.configuration,'CONFIGURATION_INVALID');assert.equal(r.status,'BLOCKED');assert.equal(r.canCreate,false);if(r.canCreate)creates++;
    assert.equal(creates,0);assert.deepEqual(c,before);assert.ok(!JSON.stringify(r).includes('SYNTHETIC_SECRET_CANARY'));assert.ok(!JSON.stringify(r).includes('mongodb://'));
});
for(const field of ['id','reference','os','architecture','metadata'])test(`Separate image observation ${field} mismatch is rejected without expected substitution`,()=>{
    const c=fixture(),o=observations(c);o.mongo[field]=field==='metadata'?{...o.mongo.metadata,entrypoint:['sh']}: 'contradictory';
    const r=bootstrapPreflight(c,o);assert.equal(r.observations,'REJECTED');assert.equal(r.canCreate,false);assert.ok(r.issues.includes('IMAGE_OBSERVATION_MISMATCH'));
});
test('Unknown runtime evidence and unavailable bootstrap readiness remain explicitly blocked',()=>{
    const r=bootstrapPreflight(fixture());assert.equal(r.observations,'UNAVAILABLE');assert.ok(r.issues.includes('START_AUTHORITY_UNIMPLEMENTED'));assert.ok(r.issues.includes('UID_FILE_MAPPING_UNVERIFIED'));assert.ok(r.issues.includes('VOLUME_WRITE_ACCESS_UNVERIFIED'));
});
for(const state of ['ATTEMPTED','UNKNOWN'])test(`Already attempted or unknown creation ${state} is unresolved, never not-attempted`,()=>{
    const r=bootstrapPreflight(fixture(),null,{creation:state,bootstrap:'UNAVAILABLE'});assert.equal(r.status,'UNRESOLVED');assert.equal(r.outcome,'uncertain');assert.equal(r.resourcesMayExist,true);assert.equal(r.canCreate,false);
});
test('Absent versus violated configuration uses distinct fixed classifications',()=>{
    const a=fixture();delete a.credentials;assert.equal(validateBootstrapConfiguration(a).category,'CONFIGURATION_INCOMPLETE');
    const b=fixture();b.runner.privileged=true;assert.equal(validateBootstrapConfiguration(b).category,'SECURITY_VIOLATION');
});
test('Malformed/accessor metadata is rejected without executing user callbacks',()=>{
    let invoked=0;const c=fixture();Object.defineProperty(c.images.mongo.expected,'entrypoint',{enumerable:true,get(){invoked++;throw Error('SYNTHETIC_SECRET_CANARY');}});
    assert.equal(bootstrapPreflight(c).canCreate,false);assert.equal(invoked,0);
    const ctx={creation:'NOT_ATTEMPTED',bootstrap:'UNAVAILABLE',create(){invoked++;}};assert.equal(bootstrapPreflight(fixture(),null,ctx).canCreate,false);assert.equal(invoked,0);
});
test('Least-privilege runner role reuses exact fixed 22-database contract without dropDatabase',()=>{
    const c=fixture();assert.deepEqual(c.credentials.runner.role,runnerRole(RUN));assert.deepEqual(c.deployment.databases,names(RUN).databases);assert.equal(c.deployment.databases.length,22);
    assert.ok(!c.credentials.runner.role.privileges.some(p=>p.actions.includes('dropDatabase')));assert.deepEqual(c.credentials.bootstrap.role,bootstrapAdminRole(RUN));assert.equal(bootstrapStages().length,15);
});
test('Preflight cannot add credentials or raw evidence to public controller manifest schema',()=>{
    const c=fixture(),report=bootstrapPreflight(c,observations(c));assert.ok(!JSON.stringify(report).includes('bootstrap-password'));assert.ok(!JSON.stringify(report).includes('runner-password'));
    const m={schema:1,runId:RUN,names:names(RUN),state:'RESERVED',identities:[]};validateManifest(m);assert.throws(()=>validateManifest({...m,password:'SYNTHETIC_SECRET_CANARY'}));assert.deepEqual(m.identities,[]);
});
test('Metadata key ordering does not change deterministic configuration validation',()=>{
    const c=fixture();c.images.mongo.expected=Object.fromEntries(Object.entries(c.images.mongo.expected).reverse());assert.equal(validateBootstrapConfiguration(c).status,'CONFIGURATION_VALID');assert.deepEqual(bootstrapPreflight(c),bootstrapPreflight(fixture()));
});

test('Expected runner image command matches the reviewed disabled Dockerfile template',()=>{
    const source=readFileSync(new URL('../../../infra/m033b-per-run/runner.Dockerfile',import.meta.url),'utf8');
    const command=JSON.parse(source.split('\n').find(line=>line.startsWith('CMD ')).slice(4));assert.deepEqual(unverifiedBootstrapConfiguration(RUN).images.runner.expected.command,command);
});

test('Dedicated evidence preflight rejects caller JSON without upgrading original observations',async()=>{
    const {bootstrapPreflightWithEngineEvidence}=await import('../../../infra/m033b-per-run/bootstrap-preflight.mjs');
    const c=fixture(),r=await bootstrapPreflightWithEngineEvidence(c,{trusted:true},{schema:1,trust:'VERIFIED_LOCAL_IMAGE_METADATA'});
    assert.equal(r.evidence,'ENGINE_EVIDENCE_UNVERIFIED');assert.equal(r.observations,'UNAVAILABLE');assert.equal(r.runtime,'UNVERIFIED');
    for(const key of ['canCreate','canStart','canBootstrap','canRun'])assert.equal(r[key],false);
    assert.equal(bootstrapPreflight(c,observations(c)).observations,'MATCHED_UNTRUSTED_METADATA');
});

test('Trusted preflight captures invalid configuration before an asynchronous caller repair',async()=>{
    const {bootstrapPreflightWithEngineEvidence}=await import('../../../infra/m033b-per-run/bootstrap-preflight.mjs');
    const c=fixture();c.runner.privileged=true;const pending=bootstrapPreflightWithEngineEvidence(c,null,null);c.runner.privileged=false;
    const r=await pending;assert.equal(r.configuration,'CONFIGURATION_INVALID');assert.equal(r.evidence,'ENGINE_EVIDENCE_UNVERIFIED');assert.notEqual(r.observations,'IMAGE_METADATA_VERIFIED');
    for(const key of ['canCreate','canStart','canBootstrap','canRun'])assert.equal(r[key],false);
});
test('Trusted preflight snapshot rejects nested accessors without invocation or raw diagnostics',async()=>{
    const {bootstrapPreflightWithEngineEvidence}=await import('../../../infra/m033b-per-run/bootstrap-preflight.mjs');
    const c=fixture();let invoked=0;Object.defineProperty(c.credentials.files[0],'hostUid',{enumerable:true,get(){invoked++;throw Error('SNAPSHOT_SECRET_CANARY');}});
    const r=await bootstrapPreflightWithEngineEvidence(c,null,null);assert.equal(invoked,0);assert.equal(r.configuration,'CONFIGURATION_INVALID');assert.equal(r.evidence,'ENGINE_EVIDENCE_UNVERIFIED');assert.ok(!JSON.stringify(r).includes('SNAPSHOT_SECRET_CANARY'));assert.equal(r.canCreate,false);
});
