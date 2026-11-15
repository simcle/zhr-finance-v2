import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createIsolationHarness } from '../integration-support/allocation-admin-isolation.mjs';
import { finalizeScenario } from '../integration-support/allocation-admin-finalization.mjs';

test('MongoDB identical existing collection create succeeds and does not establish ownership', async () => {
    const calls = [], namespaces = new Set(['_m033b_ownership']);
    const mongo = { async createCollection(name) { calls.push('create'); namespaces.add(name); return { name }; } };
    assert.equal((await mongo.createCollection('_m033b_ownership')).name, '_m033b_ownership');
    assert.equal(namespaces.size, 1);
    assert.throws(() => createIsolationHarness({ client: mongo }), /LEGACY_SHARED_DEPLOYMENT_EXECUTION_DISABLED/);
    assert.deepEqual(calls, ['create']);
});
for (const scenario of ['existing','raced','empty','ambiguous','competing','marker mismatch','registry mismatch','identity changed']) {
    test(`Retired harness cannot adopt, provision or delete ${scenario} resources`, () => {
        const calls = [];
        const client = new Proxy({}, { get(_t, key) { calls.push(key); throw Error('Unexpected I/O'); } });
        assert.throws(() => createIsolationHarness({ client, scenario }), /EXECUTION_DISABLED/);
        assert.deepEqual(calls, []);
    });
}
for (const [primary, secondary] of [[false,false],[true,false],[false,true],[true,true]]) {
    test(`Finalization preserves sanitized failures: scenario=${primary}, finalize=${secondary}`, async () => {
        const secret = 'mongodb://credential:PRIVATE@host/token'; let called = 0;
        const operation = () => finalizeScenario({ failed: primary, error: Error(secret) }, async () => { called++; if (secondary) throw Error(secret); });
        if (!primary && !secondary) await operation();
        else await assert.rejects(operation, error => {
            assert.ok(!JSON.stringify(error).includes('PRIVATE')); assert.ok(!error.stack.includes('credential'));
            if (primary && secondary) assert.deepEqual(error.errors.map(e => e.code), ['INTEGRATION_SCENARIO_FAILED','INTEGRATION_FINALIZATION_FAILED']);
            return true;
        });
        assert.equal(called, 1);
    });
}
test('M03.3 execution sources have no destructive database cleanup and legacy launcher cannot spawn', async () => {
    for (const file of ['../integration-support/allocation-admin-isolation.mjs','../integration/allocation-admin-isolated.integration.mjs']) {
        const source = await readFile(new URL(file, import.meta.url), 'utf8');
        assert.ok(!source.includes('.dropDatabase(')); assert.ok(!source.includes('harness.cleanup('));
    }
    const launch = await readFile(new URL('../../../infra/m033b/launch-integration.mjs', import.meta.url), 'utf8');
    assert.ok(!launch.includes('spawn')); assert.match(launch, /process.exitCode = 1/);
});

// Keep the retired deployment's read-only validation coverage; it remains usable
// for inspecting protected existing resources, never for mutation execution.
import { ObjectId } from 'mongodb';
import { APPROVAL, CLIENT_OPTIONS, deploymentFingerprint, validateConfiguration, verifyDeployment, createTestClient } from '../integration-support/allocation-admin-isolation.mjs';
function inputs() {
    const deployment = { replicaSet:'zhr_m033b_test_rs', hosts:['127.0.0.1:27028'], processId:'507f1f77bcf86cd799439011' };
    return { config:{kind:'zhr-m033b-isolated-v1',environment:'test',username:'zhr_m033b_test_runner',deployment:{...deployment,fingerprint:deploymentFingerprint(deployment)}},
        env:{NODE_ENV:'test',ZHR_M033B_EXECUTION_APPROVAL:APPROVAL,ZHR_M033B_TEST_CONFIG:'/secure/test-only.json',ZHR_M033B_TEST_URI:'mongodb://zhr_m033b_test_runner:unit-test-only@127.0.0.1:27028/admin?replicaSet=zhr_m033b_test_rs&authSource=admin'} };
}
for(const key of ['NODE_ENV','ZHR_M033B_EXECUTION_APPROVAL','ZHR_M033B_TEST_CONFIG','ZHR_M033B_TEST_URI'])test(`Missing explicit config ${key} rejects before I/O`,()=>{const f=inputs();delete f.env[key];assert.throws(()=>validateConfiguration(f.config,f.env));});
for(const key of ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'])test(`Reject inherited ${key} fallback`,()=>{const f=inputs();f.env[key]='present';assert.throws(()=>validateConfiguration(f.config,f.env));});
for(const defect of ['environment','relative','no password','user','host','port','extra option','extra field','fingerprint','replica'])test(`Read-only legacy configuration rejects ${defect}`,()=>{
    const {config,env}=inputs();
    if(defect==='environment')env.NODE_ENV='development';if(defect==='relative')env.ZHR_M033B_TEST_CONFIG='relative.json';
    if(defect==='no password')env.ZHR_M033B_TEST_URI='mongodb://127.0.0.1:27028/admin';
    if(defect==='user')env.ZHR_M033B_TEST_URI=env.ZHR_M033B_TEST_URI.replace('zhr_m033b_test_runner','root');
    if(defect==='host')env.ZHR_M033B_TEST_URI=env.ZHR_M033B_TEST_URI.replace('127.0.0.1','production.example');
    if(defect==='port')env.ZHR_M033B_TEST_URI=env.ZHR_M033B_TEST_URI.replace('27028','27018');
    if(defect==='extra option')env.ZHR_M033B_TEST_URI+='&directConnection=true';if(defect==='extra field')config.secret='unexpected';
    if(defect==='fingerprint')config.deployment.fingerprint='a'.repeat(64);if(defect==='replica')config.deployment.replicaSet='rs0';
    assert.throws(()=>validateConfiguration(config,env));
});
for(const field of ['isWritablePrimary','setName','hosts','me','processId','maxWireVersion','logicalSessionTimeoutMinutes'])test(`Read-only runtime mismatch rejects ${field}`,async()=>{
    const {config}=inputs();const h={setName:config.deployment.replicaSet,hosts:config.deployment.hosts,me:config.deployment.hosts[0],topologyVersion:{processId:new ObjectId(config.deployment.processId)},isWritablePrimary:true,logicalSessionTimeoutMinutes:30,maxWireVersion:25};
    if(field==='processId')h.topologyVersion.processId=new ObjectId();else h[field]=null;
    const calls=[];const client={db(name){assert.equal(name,'admin');return{async command(cmd){calls.push(cmd);return h;}};}};
    await assert.rejects(verifyDeployment(client,config));assert.deepEqual(calls,[{hello:1}]);
});
test('Actual driver constructs finite transport settings without connection',async()=>{const f=inputs();const c=createTestClient(f.config,f.env);for(const[k,v]of Object.entries(CLIENT_OPTIONS))assert.equal(c.options[k],v);await c.close();});
