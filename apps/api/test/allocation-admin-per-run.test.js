import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { names, runnerRole, fingerprint, validateManifest, credentialContract } from '../../../infra/m033b-per-run/contracts.mjs';
import { createRun, advance, reserveDirectory, appendManifest, acquireLockAt } from '../../../infra/m033b-per-run/controller.mjs';
const UUID = '123e4567-e89b-42d3-a456-426614174000';
function fixture() {
    const calls = [], snapshots = [], fault = {}, reserved = new Set(); let locked = false;
    return { calls, snapshots, fault, options: { runId: UUID,
        lock: async () => { if (locked) throw Error('LOCK_BUSY'); locked = true; calls.push('lock'); return { async assert() { if(fault.lost) throw Error("LOCK_LOST"); }, async release() { locked = false; calls.push('release'); if(fault.release) throw Error('secret'); } }; },
        store: { async reserve(id) { if(reserved.has(id)) throw Error('EXISTS'); reserved.add(id); calls.push('reserve'); }, async append(_seq, m) { if(fault.persist)throw Error('secret'); snapshots.push(structuredClone(m)); } },
        docker: { async inventory() { calls.push('inventory'); return fault.collision ? ['foreign'] : []; },
            async createFresh(kind, name) { calls.push(kind); if(fault.throw===kind)throw Error('mongodb://SECRET');
                return { created: !fault.ambiguous, kind, name, id: fault.identity ? 'invalid' : ['data','config'].includes(kind) ? name : 'a'.repeat(64) }; } }
    } };
}
for(const bad of [null,'','../run',UUID.toUpperCase(),UUID.replace('-4','-1')])test(`Reject malformed run UUID ${bad}`,()=>assert.throws(()=>names(bad)));
test('Names and exact scenario roles isolated per UUID, without destructive or broad grants',()=>{
    const n=names(UUID); assert.equal(n.databases.length,22);assert.equal(new Set(n.databases).size,22);
    assert.notDeepEqual(n,names('223e4567-e89b-42d3-a456-426614174000'));
    const r=runnerRole(UUID); assert.equal(r.privileges.length,23);assert.deepEqual(r.privileges.slice(0,22).map(p=>p.resource.db),n.databases);
    for(const p of r.privileges) for(const a of p.actions)assert.ok(!/drop|remove|User|Role|AnyDatabase/.test(a));
    assert.equal(credentialContract(UUID).fileMode,0o600);
});
test('Normal creation records actual receipts in order, retains resources and returns detached manifest',async()=>{
    const f=fixture(),m=await createRun(f.options);assert.equal(m.state,'CREATED');assert.equal(m.identities.length,5);
    assert.deepEqual(f.calls,['lock','reserve','inventory','network','data','config','mongo','runner','release']);
    m.identities[0].id='changed';assert.equal(f.snapshots.at(-1).identities[0].id,'a'.repeat(64));
});
for(const kind of ['network','data','config','mongo','runner'])test(`Partial ${kind} failure retains known identities without cleanup`,async()=>{
    const f=fixture();f.fault.throw=kind;await assert.rejects(createRun(f.options),/UNRESOLVED/);
    assert.equal(f.snapshots.at(-1).state,'UNRESOLVED');assert.equal(f.calls.at(-1),'release');
    assert.ok(!f.calls.some(c=>/drop|delete|down/.test(c)));assert.equal(f.calls.filter(c=>c===kind).length,1);
});
for(const fault of ['collision','ambiguous','identity','persist'])test(`Fail closed for ${fault}`,async()=>{
    const f=fixture();f.fault[fault]=true;await assert.rejects(createRun(f.options),e=>{assert.ok(!JSON.stringify(e).includes('SECRET'));return true;});
    if(fault==='collision')assert.ok(!f.calls.includes('network'));
    if(fault==='ambiguous'||fault==='identity')assert.ok(!f.calls.includes('data'));
});
test('Repeated run UUID is never adopted',async()=>{const f=fixture();await createRun(f.options);const count=f.calls.length;await assert.rejects(createRun(f.options),/RESERVATION_REFUSED/);assert.deepEqual(f.calls.slice(count),['lock','release']);});
test('Competing controllers cannot acquire creation lock concurrently',async()=>{
    const f=fixture();let resume;f.options.docker.inventory=()=>new Promise(r=>{resume=r;});
    const first=createRun(f.options);await new Promise(r=>setImmediate(r));await assert.rejects(createRun(f.options),/LOCK_BUSY/);resume([]);await first;
    assert.equal(f.calls.filter(c=>c==='network').length,1);
});
test('Release failure never reports successful creation',async()=>{const f=fixture();f.fault.release=true;await assert.rejects(createRun(f.options),/LOCK_RELEASE_FAILED/);});
test('Manifest schema and lifecycle reject identity substitution, missing receipts and illegal transitions',async()=>{
    const f=fixture(),m=await createRun(f.options);assert.throws(()=>advance(m,'PASSED'));const bad=structuredClone(m);bad.identities[0].name='foreign';assert.throws(()=>validateManifest(bad));
    assert.throws(()=>validateManifest({...m,password:'SECRET'}));assert.throws(()=>validateManifest({...m,identities:[]}));
    let next=m;for(const s of ['BOOTSTRAPPED','PINNED','PREFLIGHT_PASS','EXECUTING','PASSED'])next=advance(next,s);assert.throws(()=>advance(next,'EXECUTING'));
});
test('Fingerprint requires actual well-formed process identity and internal member',()=>{
    const i={replicaSet:names(UUID).replicaSet,hosts:['mongodb:27017'],processId:'a'.repeat(24)};
    assert.equal(fingerprint(i).length,64);assert.throws(()=>fingerprint({...i,processId:'FAKE'}));assert.throws(()=>fingerprint({...i,hosts:['127.0.0.1:27018']}));
});
test('Private local manifest snapshots refuse overwrite and duplicate directory reservation',async()=>{
    const root=await mkdtemp(join(tmpdir(),'m033b-source-test-'));const dir=await reserveDirectory(root,UUID);
    const m={schema:1,runId:UUID,names:names(UUID),state:'RESERVED',identities:[]};await appendManifest(dir,0,m);
    assert.equal((await stat(dir)).mode&0o777,0o700);assert.equal((await stat(join(dir,'manifest-0000.json'))).mode&0o777,0o600);
    await assert.rejects(appendManifest(dir,0,m));await assert.rejects(reserveDirectory(root,UUID));
});
test('Actual machine-global controller lock rejects contention without stale-lock takeover',async()=>{
    const root=await mkdtemp(join(tmpdir(),"m033b-lock-test-")),path=join(root,"lock"); const held=await acquireLockAt(path);try{await assert.rejects(acquireLockAt(path),/LOCK_UNAVAILABLE/);}finally{await held.release();}
});
test('Topology template has isolated internal network, hardened runner and no host publication',async()=>{
    const s=await readFile(new URL('../../../infra/m033b-per-run/compose.yaml',import.meta.url),'utf8');
    for(const term of ['internal: true','gateway_mode_ipv4: isolated','enable_ipv6: false','read_only: true','cap_drop: [ALL]'])assert.ok(s.includes(term));
    for(const term of ['ports:','docker.sock','host.docker.internal','27018','27019','privileged:'])assert.ok(!s.includes(term));
});

test('File manifest history rejects changed immutable identity and skipped lifecycle',async()=>{
    const root=await mkdtemp(join(tmpdir(),'m033b-source-test-'));const dir=await reserveDirectory(root,UUID);
    const first={schema:1,runId:UUID,names:names(UUID),state:'RESERVED',identities:[]};await appendManifest(dir,0,first);
    const next={...first,identities:[{kind:'network',name:names(UUID).network,id:'b'.repeat(64)}]};await appendManifest(dir,1,next);
    await assert.rejects(appendManifest(dir,2,{...next,identities:[{...next.identities[0],id:'c'.repeat(64)}]}),/PUBLICATION_UNCERTAIN/);
    await assert.rejects(appendManifest(dir,2,{...next,state:'EXECUTING'}));
    await assert.rejects(appendManifest(dir,2,{...next,state:'UNRESOLVED'}));
    await assert.rejects(appendManifest(dir,3,{...next,state:'RESERVED'}));
});
test('Explicit isolated npm entry validates harness scope before database connection',async()=>{
    const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
    assert.equal(pkg.scripts.test,'node --test');
    const source=await readFile(new URL('../integration/allocation-admin-isolated.integration.mjs',import.meta.url),'utf8');
    assert.ok(source.indexOf('createIsolationHarness({') < source.indexOf('await client.connect()'));
});
