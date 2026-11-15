import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { NEXT, names } from '../../../infra/m033b-per-run/contracts.mjs';
import { advance, reserveDirectory, acquireLockAt, createRun } from '../../../infra/m033b-per-run/controller.mjs';
import { manifestWriter, inspectHistory } from '../../../infra/m033b-per-run/manifest.mjs';
import { finalizeScenario } from '../integration-support/allocation-admin-finalization.mjs';
const UUID='123e4567-e89b-42d3-a456-426614174000';
const initial=()=>({schema:1,runId:UUID,names:names(UUID),state:'RESERVED',identities:[]});
async function directory(){return reserveDirectory(await fs.mkdtemp(join(tmpdir(),'m033b-hardening-')),UUID);}
test('Every lifecycle array and replacement is immutable, including future calls',()=>{
    for(const state of Object.keys(NEXT)){
        const before=[...NEXT[state]];
        assert.throws(()=>NEXT[state].push('PASSED'),TypeError);
        assert.throws(()=>{NEXT[state]=['PASSED'];},TypeError);
        assert.deepEqual(NEXT[state],before);
    }
    const m={...initial(),state:'CREATED',identities:['network','data','config','mongo','runner'].map(kind=>({kind,name:names(UUID)[kind],id:['data','config'].includes(kind)?names(UUID)[kind]:'a'.repeat(64)}))};
    assert.throws(()=>advance(m,'PASSED'));let n=m;
    for(const s of ['BOOTSTRAPPED','PINNED','PREFLIGHT_PASS','EXECUTING','PASSED'])n=advance(n,s);
    for(const terminal of ['PASSED','FAILED','UNRESOLVED'])assert.throws(()=>advance({...n,state:terminal},'EXECUTING'));
});
for(const value of [undefined,null,false,0,'',new Error('SECRET')])for(const secondary of [false,true])test(`Arbitrary throw ${String(value)} and finalization=${secondary} fails`,async()=>{
    let outcome={failed:false},finalized=0;try{throw value;}catch(error){outcome={failed:true,error};}
    await assert.rejects(finalizeScenario(outcome,async()=>{finalized++;if(secondary)throw 'SECRET';}),e=>{
        const errors=secondary?e.errors:[e];assert.equal(errors.length,secondary?2:1);
        assert.equal(errors[0].category,'INTEGRATION_SCENARIO_FAILED');assert.equal(errors[0].thrownKind,value===undefined?'undefined':value===null?'null':value===false?'false':value===0?'zero':value===''?'empty-string':typeof value);assert.ok(!errors.map(x=>x.stack).join().includes('SECRET'));return true;
    });assert.equal(finalized,1);
});
test('Diagnostics allow approved codes/context only and survive hostile raw getters',async()=>{
    const raw=Object.assign(Error('mongodb://PRIVATE'),{code:'ERR_ASSERTION',token:'PRIVATE'});
    await assert.rejects(finalizeScenario({failed:true,error:raw},async()=>{}, {scenario:'s01',phase:'commit',token:'PRIVATE'}),e=>{
        assert.equal(e.code,'ERR_ASSERTION');assert.equal(e.scenario,'s01');assert.equal(e.phase,'scenario');assert.equal(e.assertionCategory,'assertion');assert.ok(!JSON.stringify(e).includes('PRIVATE'));return true;
    });
    await assert.rejects(finalizeScenario({failed:true,error:{get code(){throw 'PRIVATE';}}},async()=>{}),/INTEGRATION_SCENARIO_FAILED/);
});
test('Uncaught sanitized failure causes nonzero child process exit without secret output',()=>{
    const module=new URL('../integration-support/allocation-admin-finalization.mjs',import.meta.url).href;
    const p=spawnSync(process.execPath,['--input-type=module','-e',`import {finalizeScenario} from ${JSON.stringify(module)}; await finalizeScenario({failed:true,error:undefined},async()=>{});`],{encoding:'utf8'});
    assert.notEqual(p.status,0);assert.match(p.stderr,/INTEGRATION_SCENARIO_FAILED/);
});
for(const fault of ['open','partialWrite','write','fileSync','beforeLink','unknownLink','directoryOpen','directorySync','directoryClose'])test(`Atomic publication fault ${fault} preserves evidence and forbids retry`,async()=>{
    const dir=await directory(),calls=[];
    const io={...fs,async open(path,...args){
        if(fault==='open'&&String(path).includes('.publication'))throw Error('injected');
        if(fault==='directoryOpen'&&path===dir)throw Error('injected');
        const h=await fs.open(path,...args);const isDir=path===dir;
        return {stat:()=>h.stat(),async writeFile(body){calls.push('write');if(fault==='partialWrite'){await h.writeFile(body.slice(0,8));throw Error('partial');}if(fault==='write')throw Error('write');await h.writeFile(body);},
            async sync(){calls.push(isDir?'directorySync':'fileSync');if((isDir&&fault==='directorySync')||(!isDir&&fault==='fileSync'))throw Error('flush');await h.sync();},
            async close(){await h.close();if(isDir&&fault==='directoryClose')throw Error('uncertain');}};
    },async link(a,b){calls.push('link');if(fault==='beforeLink')throw Error('link');await fs.link(a,b);if(fault==='unknownLink')throw Error('unknown');}};
    const writer=manifestWriter(dir,io);await assert.rejects(writer.append(0,initial()),/UNCERTAIN/);
    const before=await fs.readdir(dir);await assert.rejects(writer.append(0,initial()),/NO_RETRY/);assert.deepEqual(await fs.readdir(dir),before);
    if(['unknownLink','directoryOpen','directorySync','directoryClose'].includes(fault)){
        assert.ok(before.includes('manifest-0000.json'));assert.deepEqual(JSON.parse(await fs.readFile(join(dir,'manifest-0000.json'),'utf8')),initial());
    }
    if(fault==='unknownLink')assert.ok(calls.indexOf('fileSync')<calls.indexOf('link'));
});
test('Real filesystem hard-link publication is complete, non-overwriting and directory-synced',async()=>{
    const dir=await directory(),writer=manifestWriter(dir);await writer.append(0,initial());
    const files=await fs.readdir(dir),temp=files.find(x=>x.startsWith('.publication'));
    const s=await fs.stat(join(dir,'manifest-0000.json')),t=await fs.stat(join(dir,temp));assert.equal(s.ino,t.ino);assert.equal(s.nlink,2);assert.equal(s.mode&0o777,0o600);
    const before=await fs.readFile(join(dir,'manifest-0000.json'),'utf8');await assert.rejects(writer.append(0,initial()));assert.equal(await fs.readFile(join(dir,'manifest-0000.json'),'utf8'),before);
    const inspected=await inspectHistory(dir);assert.equal(inspected.status,'OPERATOR_REVIEW_REQUIRED_NO_RESUME');assert.equal(inspected.snapshots.length,1);
    await assert.rejects(manifestWriter(dir).append(0,initial()));
});
test('Existing destination raced into link is preserved and never overwritten',async()=>{
    const dir=await directory();const io={...fs,async link(a,b){await fs.writeFile(b,'FOREIGN',{flag:'wx',mode:0o600});await fs.link(a,b);}};
    await assert.rejects(manifestWriter(dir,io).append(0,initial()));assert.equal(await fs.readFile(join(dir,'manifest-0000.json'),'utf8'),'FOREIGN');await assert.rejects(inspectHistory(dir));
});
for(const corrupt of ['temporary','incomplete','gap'])test(`Read-only crash inspection rejects ${corrupt} without repair`,async()=>{
    const dir=await directory();const path=join(dir,corrupt==='temporary'?'.publication-interrupted':corrupt==='gap'?'manifest-0001.json':'manifest-0000.json');
    await fs.writeFile(path,'{',{mode:0o600});const before=await fs.readdir(dir);await assert.rejects(inspectHistory(dir));assert.deepEqual(await fs.readdir(dir),before);
});
for(const loss of ['remove','replace','ownership'])test(`Lock ${loss} is detected and replacement is never deleted`,async()=>{
    const root=await fs.mkdtemp(join(tmpdir(),'m033b-lock-hardening-')),path=join(root,'lock'),held=await acquireLockAt(path);
    if(loss==='remove')await fs.rmdir(path);
    else if(loss==='replace'){await fs.rename(path,join(root,'original'));await fs.mkdir(path,{mode:0o700});}
    else await fs.chmod(path,0o755);
    await assert.rejects(held.assert());await assert.rejects(held.release());
    if(loss!=='remove')assert.ok((await fs.stat(path)).isDirectory());
});
test('Stale lock and repeated contenders cannot take over',async()=>{
    const root=await fs.mkdtemp(join(tmpdir(),'m033b-lock-hardening-')),path=join(root,'lock');await fs.mkdir(path,{mode:0o700});
    for(let i=0;i<3;i++)await assert.rejects(acquireLockAt(path),/LOCK_UNAVAILABLE/);
    assert.ok((await fs.stat(path)).isDirectory());
});
for(const stage of ['before','after'])test(`Controller stops external effects on lock loss ${stage} create`,async()=>{
    let lost=false;const calls=[];
    const held={async assert(){if(lost)throw Error('lost');},async release(){if(lost)throw Error('lost');}};
    const options={runId:UUID,lock:async()=>held,store:{async reserve(){},async append(){calls.push('persist');}},docker:{async inventory(){if(stage==='before')lost=true;return[];},async createFresh(kind,name,guard){await guard.assertLock();calls.push('create');lost=true;return {created:true,kind,name,id:'a'.repeat(64)};}}};
    await assert.rejects(createRun(options));assert.deepEqual(calls,stage==='before'?['persist']:['persist','create']);
});
test('Persistence failure stops external creation and does not advance/retry snapshot sequence',async()=>{
    const sequences=[],creates=[];const options={runId:UUID,lock:async()=>({async assert(){},async release(){}}),store:{async reserve(){},async append(n){sequences.push(n);if(n===1)throw Error('uncertain');}},docker:{async inventory(){return[];},async createFresh(kind,name){creates.push(kind);return{created:true,kind,name,id:'a'.repeat(64)};}}};
    await assert.rejects(createRun(options),e=>e.state==='UNRESOLVED'&&e.durableUnresolved===false);assert.deepEqual(sequences,[0,1]);assert.deepEqual(creates,['network']);
});

// Valid hard-link pairs deliberately pass the earlier artifact/metadata checks,
// isolating JSON parsing, sequence-gap and history-validation branches.
for(const defect of ['incomplete-json','sequence-gap','history-conflict'])test(`Crash inspection reaches intended ${defect} branch`,async()=>{
    const dir=await directory();
    async function pair(n,body){
        const temporary=join(dir,`.publication-00000000-0000-4000-8000-${String(n).padStart(12,'0')}`);
        await fs.writeFile(temporary,body,{flag:'wx',mode:0o600});
        await fs.link(temporary,join(dir,`manifest-${String(n).padStart(4,'0')}.json`));
    }
    if(defect==='incomplete-json')await pair(0,'{');
    else if(defect==='sequence-gap')await pair(1,JSON.stringify(initial()));
    else{await pair(0,JSON.stringify(initial()));await pair(1,JSON.stringify(initial()));}
    const before=await fs.readdir(dir);
    await assert.rejects(inspectHistory(dir),defect==='incomplete-json'?SyntaxError:defect==='sequence-gap'?/MANIFEST_SEQUENCE_GAP/:/MANIFEST_HISTORY_MISMATCH/);
    assert.deepEqual(await fs.readdir(dir),before);
});
