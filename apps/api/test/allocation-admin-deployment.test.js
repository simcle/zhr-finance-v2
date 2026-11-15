import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ObjectId } from 'mongodb';
import { profileFromFacts, connectionEnvironment } from '../../../infra/m033b/profile.mjs';
import { readOnlyPreflight } from '../../../infra/m033b/preflight.mjs';

const FACTS={replicaSet:'zhr_m033b_test_rs',hosts:['127.0.0.1:27019'],processId:'507f1f77bcf86cd799439011',primary:true,maxWireVersion:25,sessionTimeoutMinutes:30};
const password='x'.repeat(43);
test('Profile derives fingerprint from reviewed facts without fabricated identity or credentials',()=>{
    const profile=profileFromFacts(FACTS);assert.equal(profile.deployment.processId,FACTS.processId);assert.equal(profile.deployment.fingerprint.length,64);assert.ok(!JSON.stringify(profile).includes(password));
});
for(const defect of ['replica','host','primary','wire','sessions','process','extra'])test(`Unverified deployment facts rejected: ${defect}`,()=>{
    const facts=structuredClone(FACTS);
    if(defect==='replica')facts.replicaSet='rs0';if(defect==='host')facts.hosts=['127.0.0.1:27018'];if(defect==='primary')facts.primary=false;
    if(defect==='wire')facts.maxWireVersion='25';if(defect==='sessions')facts.sessionTimeoutMinutes=0;if(defect==='process')facts.processId='UNVERIFIED';if(defect==='extra')facts.secret='unexpected';
    assert.throws(()=>profileFromFacts(facts),/UNVERIFIED_FACTS/);
});
for(const key of ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'])test(`Environment builder refuses inherited ${key}`,()=>{
    assert.throws(()=>connectionEnvironment({NODE_ENV:'test',[key]:'present'},password),/TEST_ONLY_ENVIRONMENT_REQUIRED/);
});
test('Connection environment only uses dedicated user, port and provided test secret',()=>{
    const env=connectionEnvironment({NODE_ENV:'test'},password);const uri=new URL(env.ZHR_M033B_TEST_URI);
    assert.equal(uri.host,'127.0.0.1:27019');assert.equal(uri.username,'zhr_m033b_test_runner');assert.equal(uri.password,password);assert.ok(!Object.hasOwn(env,'ZHR_M033B_EXECUTION_APPROVAL'));
    assert.throws(()=>connectionEnvironment({NODE_ENV:'development'},password));assert.throws(()=>connectionEnvironment({NODE_ENV:'test'},'short'));
});
function fake(){
    const calls=[],config=profileFromFacts(FACTS),state={wrongUser:false,wrongIdentity:false,nonTest:false,fail:false};
    const factory=(_config,env)=>{
        assert.equal(env.ZHR_M033B_EXECUTION_APPROVAL,'RUN_OWNED_M033B_INTEGRATION');
        return {async connect(){calls.push('connect');},async close(){calls.push('close');},db(name){assert.equal(name,'admin');return {
            async command(command){if(state.fail)throw new Error('mongodb://secret:SECRET@host');
                if(command.hello){calls.push('hello');return {setName:state.wrongIdentity?'rs0':FACTS.replicaSet,hosts:FACTS.hosts,me:FACTS.hosts[0],isWritablePrimary:true,maxWireVersion:25,logicalSessionTimeoutMinutes:30,topologyVersion:{processId:new ObjectId(FACTS.processId)}};}
                assert.deepEqual(command,{connectionStatus:1,showPrivileges:false});calls.push('connectionStatus');return {authInfo:{authenticatedUsers:[{user:state.wrongUser?'root':config.username,db:'admin'}]}};
            },admin(){return {async listDatabases(options){assert.equal(options.authorizedDatabases,false);calls.push('listDatabases');return {databases:(state.nonTest?['zhr_finance_v2']:['admin','local','config']).map(name=>({name}))};}};}
        };}};
    };
    return {calls,config,state,factory};
}
test('Read-only preflight uses only hello, connectionStatus and inventory; no writes/provisioning',async()=>{
    const f=fake(),result=await readOnlyPreflight(f.config,connectionEnvironment({NODE_ENV:'test'},password),f.factory);
    assert.equal(result.preflight,'PASS');assert.equal(result.databaseWrites,0);assert.deepEqual(f.calls,['connect','hello','connectionStatus','listDatabases','close']);assert.ok(!JSON.stringify(result).includes(password));
});
for(const defect of ['wrongUser','wrongIdentity','nonTest','fail'])test(`Read-only preflight fails closed without sensitive diagnostics: ${defect}`,async()=>{
    const f=fake();f.state[defect]=true;await assert.rejects(readOnlyPreflight(f.config,{},f.factory),error=>error.message==='READ_ONLY_TEST_PREFLIGHT_FAILED'&&!JSON.stringify(error).includes('SECRET'));assert.equal(f.calls.at(-1),'close');
});
test('Compose source reserves separate resources and loopback-only binding without embedded secrets',async()=>{
    const text=await readFile(new URL('../../../infra/m033b/compose.yaml',import.meta.url),'utf8');
    for(const name of ['name: zhr-m033b-isolated','container_name: zhr-m033b-mongodb','127.0.0.1:27019:27019','name: zhr-m033b-isolated_data','name: zhr-m033b-isolated_config','name: zhr-m033b-isolated_network','internal: true','container_name: zhr-m033b-mongo-access','name: zhr-m033b-isolated_host_access'])assert.ok(text.includes(name));
    assert.ok(!text.includes('zhr-finance-v2_mongodb_data'));assert.ok(!text.includes('environment:'));assert.ok(!text.includes('27018'));
});
test('Startup contains only private key preparation and authenticated mongod, no user or test initialization',async()=>{
    const text=await readFile(new URL('../../../infra/m033b/entrypoint.sh',import.meta.url),'utf8');
    assert.match(text,/--auth/);assert.match(text,/--keyFile/);assert.match(text,/disableSplitHorizonIPCheck=true/);assert.ok(!text.includes('createUser'));assert.ok(!text.includes('rs.initiate'));
});
test('Secrets and reviewed local profiles are explicitly gitignored',async()=>{
    const text=await readFile(new URL('../../../.gitignore',import.meta.url),'utf8');assert.ok(text.includes('/infra/m033b/.local/'));
});


test('MongoDB keeps only the internal network; loopback publishing belongs to credential-free relay',async()=>{
    const text=await readFile(new URL('../../../infra/m033b/compose.yaml',import.meta.url),'utf8');
    const mongo=text.slice(text.indexOf('  mongodb:'),text.indexOf('  mongo-access:'));
    const relay=text.slice(text.indexOf('  mongo-access:'),text.indexOf('\nsecrets:'));
    assert.ok(!mongo.includes('    ports:'));assert.ok(mongo.includes('networks: [isolated]'));assert.ok(mongo.includes('expose: ["27019"]'));
    assert.ok(relay.includes('127.0.0.1:27019:27019'));assert.ok(relay.includes('TCP4:mongodb:27019'));assert.ok(relay.includes('networks: [isolated, host_access]'));
    assert.ok(!relay.includes('    secrets:'));assert.ok(!relay.includes('    volumes:'));assert.ok(!relay.includes('network_mode:'));
});
test('Relay hardening preserves non-root, no credentials, no IP forwarding and no default public bind',async()=>{
    const text=await readFile(new URL('../../../infra/m033b/compose.yaml',import.meta.url),'utf8');
    for(const setting of ['user: "65534:65534"','read_only: true','cap_drop: [ALL]','no-new-privileges:true','net.ipv4.ip_forward: "0"','com.docker.network.bridge.host_binding_ipv4: "127.0.0.1"','com.docker.network.bridge.enable_ip_masquerade: "false"','com.docker.network.bridge.enable_icc: "false"'])assert.ok(text.includes(setting));
    assert.ok(!text.includes('0.0.0.0'));assert.ok(!text.includes('/var/run/docker.sock'));assert.ok(!text.includes('privileged: true'));
});
