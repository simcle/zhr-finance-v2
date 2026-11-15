// In-process origin binding, conditional on a trusted host and Node process.
// No import/construction I/O, discovery, mutation authority or persistent tokens.
import fs from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {dirname,isAbsolute,normalize} from 'node:path';
import {createReadOnlyEngineTransport,ENGINE_API} from './engine-read-only.mjs';
import {validateBootstrapConfiguration} from './bootstrap-preflight.mjs';
const sessions=new WeakMap(),evidence=new WeakMap(),errors=new WeakMap();
const TTL=30000;
const levels=Object.freeze(['CALLER_METADATA','SYNTHETIC_TEST_EVIDENCE','LOCAL_ENGINE_OBSERVATION','VERIFIED_LOCAL_IMAGE_METADATA','RUNTIME_COMPATIBILITY_VERIFIED']);
export const EVIDENCE_TRUST_LEVELS=levels;
function fail(code='ENGINE_EVIDENCE_UNVERIFIED'){const error=Error(code);errors.set(error,code);throw error;}
function freeze(value){if(value&&typeof value==='object'){for(const v of Object.values(value))freeze(v);Object.freeze(value);}return value;}
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const binding=v=>JSON.stringify(canonical(v));
function exact(value,keys){
    if(!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value)))fail();
    const d=Object.getOwnPropertyDescriptors(value);
    if(Reflect.ownKeys(d).length!==keys.length||keys.some(k=>!d[k]?.enumerable||!Object.hasOwn(d[k],'value')))fail();
}
function approved(options){
    exact(options,['configuration','socketPath','daemonId','socketPolicy']);
    const validation=validateBootstrapConfiguration(options.configuration);
    if(validation.status!=='CONFIGURATION_VALID')fail(validation.code==='IMAGE_IDENTITY_MISSING'?'IMAGE_PIN_UNRESOLVED':'ENGINE_EVIDENCE_UNVERIFIED');
    const {socketPath,daemonId,socketPolicy}=options;
    exact(socketPolicy,['uid','gid','mode']);
    if(typeof socketPath!=='string'||!isAbsolute(socketPath)||normalize(socketPath)!==socketPath||socketPath.includes('\0')||!socketPath.endsWith('.sock')||
        typeof daemonId!=='string'||!/^[A-Za-z0-9:-]{1,128}$/.test(daemonId)||
        !Number.isSafeInteger(socketPolicy.uid)||socketPolicy.uid<0||!Number.isSafeInteger(socketPolicy.gid)||socketPolicy.gid<0||
        ![0o600,0o660].includes(socketPolicy.mode)||socketPolicy.uid!==options.configuration.identities.controller.uid)fail();
    return freeze(structuredClone(options));
}
const disabled={canCreate:false,canStart:false,canBootstrap:false,canRun:false};
function summary(s,verified=false){
    return freeze({schema:1,trust:s.synthetic?'SYNTHETIC_TEST_EVIDENCE':verified?'VERIFIED_LOCAL_IMAGE_METADATA':'LOCAL_ENGINE_OBSERVATION',
        images:verified&&!s.synthetic?'IMAGE_METADATA_VERIFIED':s.synthetic?'SYNTHETIC_TEST_EVIDENCE':'ENGINE_EVIDENCE_UNVERIFIED',
        runtime:'RUNTIME_COMPATIBILITY_UNVERIFIED',bootstrap:'BOOTSTRAP_NOT_AUTHORIZED',...disabled});
}
function factory(options,deps,synthetic){
    const approvedConfig=approved(options),collector=Object.freeze({});
    // Dependencies are supplied only by the explicitly synthetic factory.
    const io=synthetic?deps.fs:fs,now=synthetic?deps.now:()=>performance.now();
    return Object.freeze({openSession(){
        const sessionIdentity=Object.freeze({});
        const s={collector,session:sessionIdentity,approved:approvedConfig,synthetic,state:'NEW',generation:0,socket:null,record:null,transport:null};
        let timer,stopReject;
        const stopped=new Promise((_r,reject)=>{stopReject=reject;});stopped.catch(()=>{});
        function alive(){if(!['COLLECTING','AVAILABLE','CONSUMING'].includes(s.state))fail();}
        function guard(phase,generation){
            alive();
            if(s.state!==phase||s.generation!==generation||s.collector!==collector||s.session!==sessionIdentity)fail();
        }
        function close(){if(s.state==='CLOSED')return;s.generation++;s.state='CLOSED';if(s.record)s.record.revoked=true;clearTimeout(timer);s.transport?.close();stopReject(Error('ENGINE_EVIDENCE_UNVERIFIED'));}
        async function step(p){const generation=s.generation,phase=s.state;guard(phase,generation);const v=await Promise.race([p,stopped]);guard(phase,generation);return v;}
        async function socket(){
            const generation=s.generation,phase=s.state;guard(phase,generation);
            const {socketPath,socketPolicy:p}=approvedConfig,paths=[];
            for(let current=socketPath;;current=dirname(current)){paths.unshift(current);if(current==='/')break;}
            const rows=[];
            for(const path of paths){
                const st=await step(io.lstat(path));guard(phase,generation);
                if(st.isSymbolicLink()||!Number.isSafeInteger(st.dev)||!Number.isSafeInteger(st.ino)||st.ino<=0||
                    !Number.isSafeInteger(st.uid)||!Number.isSafeInteger(st.gid)||!Number.isSafeInteger(st.mode))fail();
                const mode=st.mode&0o7777,isSocket=path===socketPath;
                if(isSocket?(!st.isSocket()||st.uid!==p.uid||st.gid!==p.gid||mode!==p.mode):
                    (!st.isDirectory()||![0,p.uid].includes(st.uid)||(mode&0o022)!==0||(mode&0o7000)!==0))fail();
                const resolved=await step(io.realpath(path));guard(phase,generation);
                if(resolved!==path)fail();
                rows.push({path,dev:st.dev,ino:st.ino,uid:st.uid,gid:st.gid,mode});
            }
            guard(phase,generation);
            if(s.socket&&binding(rows)!==binding(s.socket))fail();
            if(!s.socket)s.socket=freeze(rows);
        }
        const c=approvedConfig.configuration;
        s.transport=createReadOnlyEngineTransport({socketPath:approvedConfig.socketPath,daemonId:approvedConfig.daemonId,apiVersion:ENGINE_API,
            runId:c.runId,platform:{os:c.engine.os,architecture:c.engine.architecture},imagePins:Object.fromEntries(Object.values(c.images).map(i=>[i.reference,i.id])),
            readGuard:socket,...(synthetic?{httpGet:deps.httpGet}:{})});
        async function collect(){
            if(s.state!=='NEW'){close();fail();}s.state='COLLECTING';
            // Collection deadline also bounds filesystem awaits; transport bounds each GET.
            timer=setTimeout(close,10000);const generation=s.generation;
            try{
                const started=now();if(!Number.isFinite(started))fail();
                guard('COLLECTING',generation);
                await step(socket());guard('COLLECTING',generation);
                const before=await step(s.transport.inspectDaemon()),images={};guard('COLLECTING',generation);
                for(const kind of ['mongo','runner']){
                    const expected=c.images[kind],actual=await step(s.transport.inspectImage(expected.reference));guard('COLLECTING',generation);
                    if(actual===null)fail('IMAGE_NOT_AVAILABLE');
                    if(!Object.hasOwn(actual.defaults,'command')||!Object.hasOwn(actual.defaults,'user')||actual.declarations.Entrypoint==='missing')fail();
                    const metadata={entrypoint:actual.defaults.entrypoint,command:actual.defaults.command,user:actual.defaults.user,
                        healthcheck:{mode:actual.defaults.healthcheck.mode,test:actual.defaults.healthcheck.test},volumes:actual.defaults.volumes};
                    if(binding(metadata)!==binding(expected.expected)||Object.keys(actual.defaults.healthcheck.timing).length||
                        actual.id!==expected.id||!actual.repoDigests.includes(expected.reference))fail();
                    // Retain required actual fields privately. Env is never retained in evidence.
                    images[kind]=freeze({id:actual.id,reference:expected.reference,repoDigests:actual.repoDigests,platform:actual.platform,
                        declarations:actual.declarations,metadata,healthcheck:actual.defaults.healthcheck});
                }
                const after=await step(s.transport.inspectDaemon());guard('COLLECTING',generation);
                await step(socket());guard('COLLECTING',generation);
                if(binding(before)!==binding(after)||before.id!==approvedConfig.daemonId)fail();
                const timestamp=now();if(!Number.isFinite(timestamp)||timestamp<started||timestamp>=started+10000)fail();
                const handle=Object.freeze(Object.create(null));
                const record={schema:1,collector,session:sessionIdentity,generation,runId:c.runId,config:binding(c),daemon:freeze(after),socket:s.socket,
                    images:freeze(images),timestamp,deadline:timestamp+TTL,used:false,published:false,revoked:false,handle};
                // Final linearization guard: no await/callback until registration and AVAILABLE.
                const publicationTime=now();
                if(!Number.isFinite(publicationTime)||publicationTime<timestamp||publicationTime>=record.deadline||publicationTime>=started+10000)fail();
                guard('COLLECTING',generation);
                if(record.generation!==generation||s.record!==null||record.revoked||record.used||record.schema!==1||record.collector!==collector||record.session!==sessionIdentity)fail();
                evidence.set(handle,record);s.record=record;s.state='AVAILABLE';clearTimeout(timer);timer=setTimeout(close,TTL);
                return Object.freeze({handle,summary:summary(s)});
            }catch(error){const code=errors.get(error)??'ENGINE_EVIDENCE_UNVERIFIED';if(s.state!=='CLOSED')s.state='FAILED';close();fail(code);}
        }
        async function consume(handle,configuration,allowSynthetic){
            // A competing claim is rejected without interrupting the sole owner.
            if(s.state==='CONSUMING')fail();
            const r=evidence.get(handle);
            // Claim synchronously, before any await. No caller callback can mint membership.
            if(!r||s.state!=='AVAILABLE'||r!==s.record||r.schema!==1||r.collector!==collector||r.session!==s.session||r.generation!==s.generation||r.used||r.revoked||
                (!allowSynthetic&&synthetic)){close();fail();}
            const generation=s.generation,claim=Object.freeze({});
            r.used=true;r.claim=claim;s.state='CONSUMING';
            try{
                if(validateBootstrapConfiguration(configuration).status!=='CONFIGURATION_VALID'||r.runId!==configuration.runId||r.config!==binding(configuration))fail();
                const fresh=()=>{const time=now();if(!Number.isFinite(time)||time<r.timestamp||time>=r.deadline)fail();};
                fresh();guard('CONSUMING',generation);
                await step(socket());guard('CONSUMING',generation);
                const daemon=await step(s.transport.inspectDaemon());guard('CONSUMING',generation);
                await step(socket());guard('CONSUMING',generation);
                if(binding(daemon)!==binding(r.daemon)||daemon.id!==approvedConfig.daemonId||binding(s.socket)!==binding(r.socket))fail();
                const result=summary(s,true);fresh();
                // Successful consumption commits here; terminal close in finally cannot renew it.
                guard('CONSUMING',generation);
                if(evidence.get(handle)!==r||s.record!==r||r.schema!==1||r.collector!==collector||r.session!==sessionIdentity||
                    r.generation!==generation||!r.used||r.claim!==claim||r.published||r.revoked)fail();
                r.published=true;return result;
            }catch{fail();}finally{close();}
        }
        const session=Object.freeze({collect,close,abort:close,...(synthetic?{consumeSynthetic:(h,config)=>consume(h,config,true)}:{})});
        sessions.set(session,{s,consume});return session;
    }});
}
export function createTrustedEngineCollector(options){return factory(options,null,false);}
export function createSyntheticEngineCollector(options,dependencies){
    exact(dependencies,['fs','httpGet','now']);
    if(typeof dependencies.httpGet!=='function'||typeof dependencies.now!=='function'||typeof dependencies.fs?.lstat!=='function'||typeof dependencies.fs?.realpath!=='function')fail();
    return factory(options,dependencies,true);
}
// Verification/consumption is public; registration and minting are private.
export async function consumeEngineEvidence(session,handle,configuration){
    const entry=sessions.get(session);
    if(!entry||entry.s.synthetic)fail();
    return entry.consume(handle,configuration,false);
}
