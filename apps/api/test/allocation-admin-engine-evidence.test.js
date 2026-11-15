import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {createTrustedEngineCollector,createSyntheticEngineCollector,consumeEngineEvidence,EVIDENCE_TRUST_LEVELS} from '../../../infra/m033b-per-run/engine-evidence.mjs';
import {bootstrapPreflight,bootstrapPreflightWithEngineEvidence,unverifiedBootstrapConfiguration,validateBootstrapConfiguration} from '../../../infra/m033b-per-run/bootstrap-preflight.mjs';
import {assertAdapterDispatch} from '../../../infra/m033b-per-run/controller.mjs';
const RUN='123e4567-e89b-42d3-a456-426614174000',CANARY='SECRET_EVIDENCE_CANARY';
function fixture(){
    const c=unverifiedBootstrapConfiguration(RUN);c.engine.architecture='arm64';
    for(const [kind,letter,repo] of [['mongo','a','mongo'],['runner','b','zhr-m033b-runner']]){
        Object.assign(c.images[kind],{id:'sha256:'+letter.repeat(64),reference:repo+'@sha256:'+'c'.repeat(64),architecture:'arm64'});
        c.images[kind].provenance={source:c.images[kind].provenance.source,status:'SOURCE_REVIEWED',reviewDigest:'sha256:'+'d'.repeat(64)};
    }
    c.identities.controller={uid:23450,gid:23450};c.identities.mongo={uid:23451,gid:23451,imageId:c.images.mongo.id};c.identities.runner={uid:1000,gid:1000,imageId:c.images.runner.id};
    c.volumeOwners={data:{uid:23451,gid:23451},config:{uid:23451,gid:23451}};
    for(const f of c.credentials.files)Object.assign(f,{hostUid:23450,hostGid:23450,containerUid:c.identities[f.recipient].uid,containerGid:c.identities[f.recipient].gid,mapping:'REVIEWED_FILE_MAPPING'});
    const options={configuration:c,socketPath:'/trusted/docker.sock',daemonId:'reviewed-daemon',socketPolicy:{uid:23450,gid:23450,mode:0o600}};
    const images=Object.fromEntries(Object.entries(c.images).map(([kind,i])=>[kind,{Id:i.id,RepoDigests:[i.reference],Os:i.os,Architecture:i.architecture,Variant:'v8',
        Config:{User:i.expected.user,Cmd:[...i.expected.command],Entrypoint:[...i.expected.entrypoint],Env:['PATH='+CANARY],Volumes:Object.fromEntries(i.expected.volumes.map(p=>[p,{}]))}}]));
    const f={options,c,images,calls:[],fsCalls:[],time:0,ino:9,mutateStat:null,wire:null,hold:null};
    f.stat=async path=>{
        f.fsCalls.push(path);const sock=path===options.socketPath;
        const st={dev:1,ino:sock?f.ino:path==='/'?1:2,uid:path==='/'?0:23450,gid:23450,mode:sock?0o140600:0o40755,
            isSocket:()=>sock,isDirectory:()=>!sock,isSymbolicLink:()=>false};f.mutateStat?.(st,path);return st;
    };
    f.realpath=async path=>path;
    f.httpGet=async req=>{
        f.calls.push(req);if(f.hold)await f.hold;
        let body;if(req.path.endsWith('/version'))body={Version:'29.1.3',ApiVersion:'1.52',MinAPIVersion:'1.44',Os:'linux',Arch:'arm64'};
        else if(req.path.endsWith('/info'))body={ID:'reviewed-daemon',ServerVersion:'29.1.3',OSType:'linux',SecurityOptions:['name=seccomp,profile=builtin']};
        else {const ref=decodeURIComponent(req.path.split('/images/')[1].slice(0,-5));body=images[ref.startsWith('mongo@')?'mongo':'runner'];}
        const response={status:200,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(body))};
        return f.wire?await f.wire(req,response):response;
    };
    f.synthetic=()=>createSyntheticEngineCollector(options,{fs:{lstat:path=>f.stat(path),realpath:path=>f.realpath(path)},httpGet:f.httpGet,now:()=>f.time});
    return f;
}
function production(t,f){
    // Test process only: all built-in I/O is intercepted BEFORE factory invocation.
    // These are wiring tests, never live Docker evidence or runtime verification.
    t.mock.method(fs,'lstat',path=>f.stat(path));t.mock.method(fs,'realpath',path=>f.realpath(path));
    t.mock.method(http,'request',(options,callback)=>{
        assert.equal(options.method,'GET');assert.equal(options.socketPath,f.options.socketPath);assert.equal(options.agent,false);
        const req=new EventEmitter();let destroyed=false;
        req.destroy=()=>{destroyed=true;queueMicrotask(()=>req.emit('error',Error(CANARY)));};
        req.end=()=>{void f.httpGet(options).then(raw=>{
            if(destroyed)return;const res=new EventEmitter();Object.assign(res,{statusCode:raw.status,headers:raw.headers,complete:true,destroy(){}});
            callback(res);queueMicrotask(()=>{res.emit('data',raw.body);res.emit('end');});
        },()=>req.emit('error',Error(CANARY)));};
        options.signal.addEventListener('abort',()=>req.destroy(),{once:true});return req;
    });syncBuiltinESMExports();
    t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();});
    return createTrustedEngineCollector(f.options);
}
function disabled(r){for(const k of ['canCreate','canStart','canBootstrap','canRun'])assert.equal(r[k],false);assert.equal(r.runtime,'RUNTIME_COMPATIBILITY_UNVERIFIED');}
async function rejectedCollection(f){const s=f.synthetic().openSession();try{await assert.rejects(s.collect(),e=>!e.message.includes(CANARY));}finally{s.close();}}
test('Production constructor and session creation perform zero I/O',t=>{const f=fixture(),s=production(t,f).openSession();assert.equal(f.calls.length,0);assert.equal(f.fsCalls.length,0);s.close();});
test('Trust levels are explicit and runtime compatibility cannot be minted',()=>{assert.equal(EVIDENCE_TRUST_LEVELS.length,5);assert.ok(Object.isFrozen(EVIDENCE_TRUST_LEVELS));});
test('Synthetic collection validates actual fields but never grants production provenance',async()=>{const f=fixture(),s=f.synthetic().openSession();try{const {handle,summary}=await s.collect();assert.equal(summary.trust,'SYNTHETIC_TEST_EVIDENCE');disabled(summary);await assert.rejects(consumeEngineEvidence(s,handle,f.c));const r=await s.consumeSynthetic(handle,f.c);disabled(r);assert.equal(r.images,'SYNTHETIC_TEST_EVIDENCE');}finally{s.close();}});
test('Mocked production wiring verifies metadata and guarded preflight consumes it once',async t=>{const f=fixture(),s=production(t,f).openSession();try{const {handle}=await s.collect();const r=await bootstrapPreflightWithEngineEvidence(f.c,s,handle);assert.equal(r.observations,'IMAGE_METADATA_VERIFIED');assert.equal(r.evidence.trust,'VERIFIED_LOCAL_IMAGE_METADATA');disabled(r.evidence);for(const k of ['canCreate','canStart','canBootstrap','canRun'])assert.equal(r[k],false);assert.equal(r.runtime,'UNVERIFIED');await assert.rejects(consumeEngineEvidence(s,handle,f.c));assert.ok(f.calls.length>0);assert.ok(f.calls.every(r=>/^\/v1\.52\/(version|info|images\/)/.test(r.path)));assert.ok(!JSON.stringify(r).includes(CANARY));}finally{s.close();}});
for(const key of ['httpGet','httpRequest','fs','now','transport','trusted'])test(`Production rejects injected ${key} before I/O`,()=>{const f=fixture();assert.throws(()=>createTrustedEngineCollector({...f.options,[key]:()=>{throw Error(CANARY);}}));assert.equal(f.calls.length,0);assert.equal(f.fsCalls.length,0);});
for(const kind of ['forged','json','spread','unknown-trust'])test(`Private membership rejects ${kind} evidence`,async t=>{const f=fixture(),s=production(t,f).openSession();try{const {handle}=await s.collect();const fake=kind==='json'?JSON.parse(JSON.stringify(handle)):kind==='spread'?{...handle}:kind==='unknown-trust'?{trust:'FUTURE_TRUST'}:{trusted:true};await assert.rejects(consumeEngineEvidence(s,fake,f.c));await assert.rejects(consumeEngineEvidence(s,handle,f.c));}finally{s.close();}});
for(const separateCollector of [false,true])test(`Rejects cross-${separateCollector?'collector':'session'} handle`,async t=>{const f=fixture(),factory=production(t,f),a=factory.openSession(),b=(separateCollector?createTrustedEngineCollector(f.options):factory).openSession();try{const {handle}=await a.collect();await assert.rejects(consumeEngineEvidence(b,handle,f.c));assert.equal((await consumeEngineEvidence(a,handle,f.c)).images,'IMAGE_METADATA_VERIFIED');}finally{a.close();b.close();}});
test('Concurrent consumption claims synchronously exactly once',async t=>{const f=fixture(),s=production(t,f).openSession();try{const {handle}=await s.collect();const results=await Promise.allSettled([consumeEngineEvidence(s,handle,f.c),consumeEngineEvidence(s,handle,f.c)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1);}finally{s.close();}});
for(const action of ['close','abort'])test(`${action} during collection revokes pending request and prevents publication`,async()=>{const f=fixture();let release;f.hold=new Promise(r=>{release=r;});const s=f.synthetic().openSession(),p=s.collect();while(!f.calls.length)await new Promise(r=>setImmediate(r));s[action]();await assert.rejects(p);release();await assert.rejects(s.collect());});
for(const delta of [30000,30001,-1])test(`Monotonic expiry rejects time ${delta}`,async()=>{const f=fixture(),s=f.synthetic().openSession();const {handle}=await s.collect();f.time=delta;const before=f.calls.length;await assert.rejects(s.consumeSynthetic(handle,f.c));assert.equal(f.calls.length,before);});
test('Fresh evidence at 29999 ms is consumable once',async()=>{const f=fixture(),s=f.synthetic().openSession();const {handle}=await s.collect();f.time=29999;disabled(await s.consumeSynthetic(handle,f.c));await assert.rejects(s.consumeSynthetic(handle,f.c));});
test('Collection timeout interrupts a pending filesystem read without HTTP dispatch',async t=>{const f=fixture();f.stat=()=>new Promise(()=>{});t.mock.timers.enable({apis:['setTimeout']});const s=f.synthetic().openSession(),p=s.collect();t.mock.timers.tick(10000);await assert.rejects(p);assert.equal(f.calls.length,0);s.close();});
for(const kind of ['mongo','runner'])test(`Missing ${kind} pin prevents every Engine request`,()=>{const f=fixture();f.c.images[kind].id=null;assert.throws(()=>f.synthetic(),/IMAGE_PIN_UNRESOLVED/);assert.equal(f.calls.length,0);});
const corruptImages=[
 ['wrong ID',i=>{i.Id='sha256:'+'f'.repeat(64);}],['wrong digest',i=>{i.RepoDigests=[];}],['wrong OS',i=>{i.Os='windows';}],['wrong architecture',i=>{i.Architecture='amd64';}],
 ['missing Cmd',i=>{delete i.Config.Cmd;}],['null Cmd',i=>{i.Config.Cmd=null;}],['invalid Cmd',i=>{i.Config.Cmd='mongod';}],['missing User',i=>{delete i.Config.User;}],['null User',i=>{i.Config.User=null;}],
 ['invalid entrypoint',i=>{i.Config.Entrypoint='sh';}],['missing entrypoint',i=>{delete i.Config.Entrypoint;}],['null entrypoint',i=>{i.Config.Entrypoint=null;}],
 ['unexpected user',i=>{i.Config.User='root';}],['unexpected command',i=>{i.Config.Cmd=[CANARY];}],
 ['executable healthcheck',i=>{i.Config.Healthcheck={Test:['CMD',CANARY]};}],['health timing',i=>{i.Config.Healthcheck={Test:['NONE'],Interval:1000000};}],
 ['extra volumes',i=>{i.Config.Volumes['/unexpected']={};}],['noncanonical volume',i=>{i.Config.Volumes['/data/../db']={};}],['malformed volume',i=>{i.Config.Volumes['/data/db']={secret:CANARY};}],
 ['missing required volumes',i=>{delete i.Config.Volumes;}],['malformed environment',i=>{i.Config.Env=['PASSWORD='+CANARY];}]
];
for(const kind of ['mongo','runner'])for(const [name,mutate] of corruptImages){
    // Missing Volumes is authoritative absence for the runner, but not MongoDB.
    if(kind==='runner'&&name==='missing required volumes')continue;
    test(`Actual ${kind} image ${name} fails closed`,async()=>{const f=fixture();mutate(f.images[kind]);await rejectedCollection(f);assert.ok(f.calls.length>0);});
}
for(const defect of ['wrong-daemon','changed-daemon','wrong-engine','wrong-api','wrong-platform','incomplete','malformed-json','http-error'])test(`Engine ${defect} is unverified`,async()=>{const f=fixture();let info=0;f.wire=(req,r)=>{const b=JSON.parse(r.body);if(req.path.endsWith('/info')){info++;if(defect==='wrong-daemon'||(defect==='changed-daemon'&&info>1))b.ID='other';}if(req.path.endsWith('/version')){if(defect==='wrong-engine')b.Version='28.0.1';if(defect==='wrong-api')b.ApiVersion='1.51';if(defect==='wrong-platform')b.Os='windows';if(defect==='incomplete')delete b.Arch;}r.body=Buffer.from(defect==='malformed-json'?'invalid':JSON.stringify(b));if(defect==='http-error')r.status=403;return r;};await rejectedCollection(f);});
for(const defect of ['symlink','world-writable-parent','foreign-parent','wrong-owner','wrong-mode','non-socket','missing','realpath','unsupported-stat'])test(`Socket policy rejects ${defect} before HTTP`,async()=>{const f=fixture();if(defect==='missing')f.stat=async()=>{throw Error(CANARY);};else if(defect==='realpath')f.realpath=async()=>'/other.sock';else f.mutateStat=(st,path)=>{if(defect==='symlink'&&path===f.options.socketPath)st.isSymbolicLink=()=>true;if(path==='/trusted'){if(defect==='world-writable-parent')st.mode=0o40777;if(defect==='foreign-parent')st.uid=987;}if(path===f.options.socketPath){if(defect==='wrong-owner')st.uid=987;if(defect==='wrong-mode')st.mode=0o140666;if(defect==='non-socket')st.isSocket=()=>false;if(defect==='unsupported-stat')st.ino=undefined;}};await rejectedCollection(f);assert.equal(f.calls.length,0);});
test('Socket replacement during collection rejects entire batch',async()=>{const f=fixture();f.wire=(_req,r)=>{f.ino++;return r;};await rejectedCollection(f);assert.equal(f.calls.length,1);});
test('Socket replacement before consumption blocks additional Engine requests',async()=>{const f=fixture(),s=f.synthetic().openSession();const {handle}=await s.collect();f.ino++;const before=f.calls.length;await assert.rejects(s.consumeSynthetic(handle,f.c));assert.equal(f.calls.length,before);});
for(const mode of ['exact404','generic404','timeout','throw'])test(`Image absence classification ${mode}`,async()=>{const f=fixture();f.wire=(req,r)=>{if(req.path.includes('/images/')){if(mode==='throw')throw Error(CANARY);r.status=mode==='timeout'?503:404;r.body=Buffer.from(JSON.stringify({message:mode==='exact404'?'No such image: '+f.c.images.mongo.reference:CANARY}));}return r;};const s=f.synthetic().openSession();await assert.rejects(s.collect(),e=>e.message===(mode==='exact404'?'IMAGE_NOT_AVAILABLE':'ENGINE_EVIDENCE_UNVERIFIED'));s.close();});
test('Public output contains no Env, raw metadata, commands, socket or secret paths',async()=>{const f=fixture(),s=f.synthetic().openSession();const batch=await s.collect(),text=JSON.stringify(batch);for(const forbidden of [CANARY,'Env','docker-entrypoint.sh','/trusted','/run/secrets'])assert.ok(!text.includes(forbidden));assert.equal(Object.keys(batch.handle).length,0);s.close();});
test('Caller mutation cannot change bound approved snapshot or expand flags',async t=>{const f=fixture(),s=production(t,f).openSession();const batch=await s.collect();assert.throws(()=>{batch.summary.canRun=true;});const config=structuredClone(f.c);config.images.mongo.id='sha256:'+'e'.repeat(64);await assert.rejects(consumeEngineEvidence(s,batch.handle,config));await assert.rejects(consumeEngineEvidence(s,batch.handle,f.c));});
test('Controller rejects opaque evidence and mutated public reports as dispatch capabilities',async()=>{const f=fixture(),s=f.synthetic().openSession();const {handle,summary}=await s.collect();assert.throws(()=>assertAdapterDispatch(handle,'inventory'));assert.throws(()=>assertAdapterDispatch({...summary,canCreate:true},'inventory'));s.close();});
test('Caller preflight observations retain MATCHED_UNTRUSTED_METADATA',()=>{const f=fixture(),o=Object.fromEntries(Object.entries(f.c.images).map(([k,i])=>[k,{id:i.id,reference:i.reference,os:i.os,architecture:i.architecture,metadata:i.expected}]));const r=bootstrapPreflight(f.c,o);assert.equal(r.observations,'MATCHED_UNTRUSTED_METADATA');assert.equal(r.canCreate,false);});
test('Synthetic evidence cannot enter dedicated trusted preflight path',async()=>{const f=fixture(),s=f.synthetic().openSession();const {handle}=await s.collect(),r=await bootstrapPreflightWithEngineEvidence(f.c,s,handle);assert.equal(r.evidence,'ENGINE_EVIDENCE_UNVERIFIED');assert.equal(r.canRun,false);s.close();});
test('Collector source imports no MongoDB, registry, create or execution dependencies',()=>{const source=readFileSync(new URL('../../../infra/m033b-per-run/engine-evidence.mjs',import.meta.url),'utf8');for(const forbidden of ['mongodb','child_process','engine-create','docker-adapter','dropDatabase','execFile','fetch('])assert.ok(!source.includes(forbidden));});
for(const action of ['close','abort'])test(`${action} during consumption revokes result after awaited HTTP`,async t=>{
    const f=fixture(),s=production(t,f).openSession();const {handle}=await s.collect();let release;f.hold=new Promise(r=>{release=r;});const before=f.calls.length,p=consumeEngineEvidence(s,handle,f.c);
    while(f.calls.length===before)await new Promise(r=>setImmediate(r));s[action]();await assert.rejects(p);release();await assert.rejects(consumeEngineEvidence(s,handle,f.c));
});
test('Closed available session rejects evidence without another request',async t=>{const f=fixture(),s=production(t,f).openSession();const {handle}=await s.collect();s.close();const before=f.calls.length;await assert.rejects(consumeEngineEvidence(s,handle,f.c));assert.equal(f.calls.length,before);});
test('Per-request timeout is not image absence and never retries',async t=>{
    const f=fixture();t.mock.timers.enable({apis:['setTimeout']});let entered=false;
    f.wire=async(req,r)=>{if(req.path.includes('/images/')){entered=true;return new Promise(()=>{});}return r;};
    const s=f.synthetic().openSession(),p=s.collect();while(!entered)await new Promise(r=>setImmediate(r));const count=f.calls.length;t.mock.timers.tick(1000);
    await assert.rejects(p,e=>e.message==='ENGINE_EVIDENCE_UNVERIFIED');assert.equal(f.calls.length,count);await assert.rejects(s.collect());
});
test('HTTP error canary is sanitized through mocked production path',async t=>{const f=fixture();f.wire=()=>{throw Error('mongodb://user:'+CANARY+'@host/secret');};const s=production(t,f).openSession();await assert.rejects(s.collect(),e=>e.message==='ENGINE_EVIDENCE_UNVERIFIED'&&e.cause===undefined);assert.equal(f.calls.length,1);});
test('Changing daemon before consumption invalidates evidence',async()=>{const f=fixture(),s=f.synthetic().openSession();const {handle}=await s.collect();f.wire=(req,r)=>{if(req.path.endsWith('/info'))r.body=Buffer.from(JSON.stringify({ID:'changed'}));return r;};await assert.rejects(s.consumeSynthetic(handle,f.c));await assert.rejects(s.consumeSynthetic(handle,f.c));});
test('Invalid socket paths and unknown policies reject before I/O',()=>{for(const path of ['docker.sock','/trusted/../docker.sock','tcp://127.0.0.1:27019','/trusted/docker.sock\0']){const f=fixture();f.options.socketPath=path;assert.throws(()=>f.synthetic());assert.equal(f.fsCalls.length,0);}const f=fixture();f.options.socketPolicy.allowSymlinks=true;assert.throws(()=>f.synthetic());});
test('Collection cannot be repeated or renewed after a successful batch',async()=>{const f=fixture(),s=f.synthetic().openSession();await s.collect();const count=f.calls.length;await assert.rejects(s.collect());assert.equal(f.calls.length,count);s.close();await assert.rejects(s.collect());});
test('Caller accessors are rejected before invocation',()=>{const f=fixture();let calls=0;Object.defineProperty(f.options,'socketPath',{enumerable:true,get(){calls++;return '/trusted/docker.sock';}});assert.throws(()=>createTrustedEngineCollector(f.options));assert.equal(calls,0);});

// Deferred final filesystem completion plus a fixed Promise-continuation schedule.
// Controlled microtasks cover the helper-to-caller gap; no wall-clock sleeps or I/O.
// Three ancestors; two socket guards per GET, plus two direct continuity checks.
const COLLECTION_FINAL_PATH=3*(14*2+2),CONSUMPTION_FINAL_PATH=3*(2*2+2);
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
function finalBoundary(f,target,action,depth=5){
    const reached=deferred(),release=deferred();let count=0;
    f.realpath=async path=>{
        if(++count===target){reached.resolve();await release.promise;
            const tick=n=>queueMicrotask(()=>n?tick(n-1):action());tick(depth);
        }
        return path;
    };
    return{reached:reached.promise,release:release.resolve};
}
for(const depth of [4,5])test(`Final collection continuation rejects prior close (microtask ${depth})`,async()=>{
    const f=fixture();let s,closed=false;const boundary=finalBoundary(f,COLLECTION_FINAL_PATH,()=>{closed=true;s.close();},depth);
    s=f.synthetic().openSession();const pending=s.collect();await boundary.reached;boundary.release();
    try{await assert.rejects(pending);assert.equal(closed,true);const count=f.calls.length;await assert.rejects(s.collect());assert.equal(f.calls.length,count);}finally{s.close();}
});
for(const depth of [4,5])test(`Trusted preflight final continuation rejects prior close (microtask ${depth})`,async t=>{
    const f=fixture(),s=production(t,f).openSession();const {handle}=await s.collect();let closed=false;
    const boundary=finalBoundary(f,CONSUMPTION_FINAL_PATH,()=>{closed=true;s.close();},depth);
    const pending=bootstrapPreflightWithEngineEvidence(f.c,s,handle);await boundary.reached;boundary.release();const r=await pending;
    assert.equal(closed,true);assert.equal(r.observations,'UNAVAILABLE');assert.equal(r.evidence,'ENGINE_EVIDENCE_UNVERIFIED');
    for(const k of ['canCreate','canStart','canBootstrap','canRun'])assert.equal(r[k],false);
    const count=f.calls.length;await assert.rejects(consumeEngineEvidence(s,handle,f.c));await assert.rejects(s.collect());assert.equal(f.calls.length,count);s.close();
});
test('Trusted preflight cannot mix initially invalid classification with later restored caller configuration',async t=>{
    const f=fixture(),s=production(t,f).openSession();const {handle}=await s.collect();f.c.runner.privileged=true;
    const pending=bootstrapPreflightWithEngineEvidence(f.c,s,handle);f.c.runner.privileged=false;const r=await pending;
    assert.equal(r.configuration,'CONFIGURATION_INVALID');assert.equal(r.evidence,'ENGINE_EVIDENCE_UNVERIFIED');assert.notEqual(r.observations,'IMAGE_METADATA_VERIFIED');s.close();
});
for(const separateCollector of [false,true])test(`Two AVAILABLE sessions reject cross-${separateCollector?'collector':'session'} binding without I/O`,async t=>{
    // Both recipients are AVAILABLE; rejection cannot be attributed to NEW.
    for(const reverse of [false,true]){
        const f=fixture(),factory=production(t,f),a=factory.openSession(),b=(separateCollector?createTrustedEngineCollector(f.options):factory).openSession();
        try{const ah=await a.collect(),bh=await b.collect(),count=f.calls.length;
            const recipient=reverse?a:b,foreign=reverse?bh:ah,owner=reverse?b:a,own=reverse?ah:bh;
            await assert.rejects(consumeEngineEvidence(recipient,foreign.handle,f.c));assert.equal(f.calls.length,count);
            await assert.rejects(consumeEngineEvidence(recipient,own.handle,f.c));assert.equal(f.calls.length,count);
            assert.equal((await consumeEngineEvidence(owner,foreign.handle,f.c)).images,'IMAGE_METADATA_VERIFIED');
        }finally{a.close();b.close();}
    }
});
for(const action of ['close','abort'])test(`${action} before collection and repeated revocation cannot activate a session`,async()=>{
    const f=fixture(),s=f.synthetic().openSession();s[action]();s.close();s.abort();await assert.rejects(s.collect());assert.equal(f.calls.length,0);assert.equal(f.fsCalls.length,0);
});
test('Final consumption publication rejects evidence that expires after continuity verification',async()=>{
    const f=fixture(),s=f.synthetic().openSession();const {handle}=await s.collect();
    const boundary=finalBoundary(f,CONSUMPTION_FINAL_PATH,()=>{f.time=30000;},5);const pending=s.consumeSynthetic(handle,f.c);await boundary.reached;boundary.release();
    await assert.rejects(pending);const count=f.calls.length;await assert.rejects(s.consumeSynthetic(handle,f.c));await assert.rejects(s.collect());assert.equal(f.calls.length,count);s.close();
});
test('Final collection publication enforces the monotonic collection deadline',async()=>{
    const f=fixture();let s;const boundary=finalBoundary(f,COLLECTION_FINAL_PATH,()=>{f.time=10000;},5);s=f.synthetic().openSession();
    const pending=s.collect();await boundary.reached;boundary.release();await assert.rejects(pending);const count=f.calls.length;await assert.rejects(s.collect());assert.equal(f.calls.length,count);s.close();
});
test('Concurrent close and consume cannot dispatch or revive AVAILABLE evidence',async t=>{
    const f=fixture(),s=production(t,f).openSession();const {handle}=await s.collect(),count=f.calls.length;
    s.close();const r=await bootstrapPreflightWithEngineEvidence(f.c,s,handle);assert.equal(r.evidence,'ENGINE_EVIDENCE_UNVERIFIED');
    assert.equal(f.calls.length,count);await assert.rejects(consumeEngineEvidence(s,handle,f.c));s.close();
});
test('Close after the final HTTP response prevents further continuity publication',async()=>{
    const f=fixture();let s;f.wire=(req,r)=>{if(f.calls.length===14)queueMicrotask(()=>s.close());return r;};s=f.synthetic().openSession();
    await assert.rejects(s.collect());assert.equal(f.calls.length,14);const count=f.calls.length;await assert.rejects(s.collect());assert.equal(f.calls.length,count);s.close();
});
const mutations=[
    ['nested metadata',c=>{c.runner.privileged=true;}],
    ['image digest',c=>{c.images.mongo.reference='mongo@sha256:'+'e'.repeat(64);}],
    ['run UUID',c=>{c.runId='223e4567-e89b-42d3-a456-426614174000';}],
    ['secret metadata',c=>{c.credentials.files[0].hostMode=0o644;}],
    ['nested command',c=>{c.images.runner.expected.command[0]=CANARY;}]
];
for(const [name,mutate] of mutations)for(const afterCapture of [false,true])test(`Trusted configuration ${name} mutation ${afterCapture?'after':'before'} snapshot capture is consistent`,async t=>{
    const f=fixture(),s=production(t,f).openSession();const {handle}=await s.collect(),count=f.calls.length;
    if(!afterCapture)mutate(f.c);
    const pending=bootstrapPreflightWithEngineEvidence(f.c,s,handle);
    if(afterCapture)mutate(f.c);
    const r=await pending;
    if(afterCapture){assert.equal(r.configuration,'CONFIGURATION_VALID');assert.equal(r.observations,'IMAGE_METADATA_VERIFIED');assert.equal(r.evidence.images,'IMAGE_METADATA_VERIFIED');}
    else{assert.notEqual(r.observations,'IMAGE_METADATA_VERIFIED');assert.equal(r.evidence,'ENGINE_EVIDENCE_UNVERIFIED');assert.equal(f.calls.length,count);}
    for(const key of ['canCreate','canStart','canBootstrap','canRun'])assert.equal(r[key],false);
    assert.ok(!JSON.stringify(r).includes(CANARY));s.close();
});
for(const shape of ['accessor','prototype','date','map'])test(`Trusted snapshot rejects unsupported ${shape} without callbacks or Engine reads`,async t=>{
    const f=fixture(),s=production(t,f).openSession();const {handle}=await s.collect();let invoked=0;
    if(shape==='accessor')Object.defineProperty(f.c.images.mongo,'id',{enumerable:true,get(){invoked++;throw Error(CANARY);}});
    if(shape==='prototype')Object.setPrototypeOf(f.c.images.mongo,{unapproved:true});
    if(shape==='date')f.c.images.mongo.expected.command=new Date();if(shape==='map')f.c.images.mongo.expected.command=new Map();
    const count=f.calls.length,r=await bootstrapPreflightWithEngineEvidence(f.c,s,handle);
    assert.equal(r.configuration,'CONFIGURATION_INVALID');assert.equal(r.evidence,'ENGINE_EVIDENCE_UNVERIFIED');assert.equal(f.calls.length,count);assert.equal(invoked,0);assert.ok(!JSON.stringify(r).includes(CANARY));s.close();
});
for(const variant of ['run','configuration','clone'])test(`AVAILABLE evidence rejects ${variant} binding without continuity I/O`,async t=>{
    const f=fixture(),s=production(t,f).openSession();const {handle}=await s.collect();let c=structuredClone(f.c),token=handle;
    if(variant==='run'){const other='223e4567-e89b-42d3-a456-426614174000';c=JSON.parse(JSON.stringify(c).replaceAll(RUN,other).replaceAll(RUN.replaceAll('-',''),other.replaceAll('-','')));}
    if(variant==='configuration')c.images.mongo.provenance.reviewDigest='sha256:'+'e'.repeat(64);
    if(variant==='clone')token=structuredClone(handle);
    assert.equal(validateBootstrapConfiguration(c).status,'CONFIGURATION_VALID');
    const count=f.calls.length;await assert.rejects(consumeEngineEvidence(s,token,c));assert.equal(f.calls.length,count);await assert.rejects(consumeEngineEvidence(s,handle,f.c));s.close();
});
for(const kind of ['mongo','runner'])test(`Valid actual ${kind} metadata participates in production-wiring verification`,async t=>{
    const f=fixture(),s=production(t,f).openSession();const original=structuredClone(f.images[kind]);
    try{const {handle}=await s.collect();assert.deepEqual(f.images[kind],original);const result=await bootstrapPreflightWithEngineEvidence(f.c,s,handle);assert.equal(result.evidence.images,'IMAGE_METADATA_VERIFIED');assert.equal(result.evidence.canCreate,false);}finally{s.close();}
});
test('Concurrent trusted preflights keep their independently captured configuration snapshots',async t=>{
    const f=fixture(),factory=production(t,f),a=factory.openSession(),b=factory.openSession();const ah=await a.collect(),bh=await b.collect();
    const good=structuredClone(f.c),bad=structuredClone(f.c);bad.runner.privileged=true;
    const p=bootstrapPreflightWithEngineEvidence(good,a,ah.handle),q=bootstrapPreflightWithEngineEvidence(bad,b,bh.handle);
    good.runner.privileged=true;bad.runner.privileged=false;const [yes,no]=await Promise.all([p,q]);
    assert.equal(yes.configuration,'CONFIGURATION_VALID');assert.equal(yes.observations,'IMAGE_METADATA_VERIFIED');assert.equal(no.configuration,'CONFIGURATION_INVALID');assert.equal(no.evidence,'ENGINE_EVIDENCE_UNVERIFIED');a.close();b.close();
});
