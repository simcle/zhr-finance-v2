import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { AllocationBalanceReadRepository, parseAllocationBalanceQuery } from '../src/modules/allocations/allocation-balance-read-repository.js';
function fixture() {
    const root={_id:new ObjectId(),name:'Group',nodeKind:'GROUP',parentId:null,status:'ACTIVE',children:[]};
    const leaf=name=>({_id:new ObjectId(),name,nodeKind:'LEAF',parentId:root._id,status:'ACTIVE',children:[]});
    const source=leaf('Source'),destination=leaf('Destination');root.children=[source,destination];
    const state={hierarchy:[root],records:[{allocationId:source._id,balance:135000,sequence:3},{allocationId:destination._id,balance:23000,sequence:2}],fail:false};
    const calls=[];const session={withTransaction:async(cb,options)=>{calls.push(['snapshot',options]);return cb();},endSession:async()=>{calls.push('closed');}};
    const client={startSession:()=>session,db:()=>{throw Error('Unexpected DB access');}};
    const repo=new AllocationBalanceReadRepository({client,databaseName:'mock',allocations:{listHierarchy:async options=>{assert.equal(options.session,session);calls.push('hierarchy');return state.hierarchy;}},balances:{listByAllocationIds:async(ids,options)=>{assert.equal(options.session,session);assert.deepEqual(ids,[source._id,destination._id]);calls.push('balances');if(state.fail)throw Error('PRIVATE');return state.records;}}});
    return {root,source,destination,state,calls,repo,query:{allocationIds:[source._id,destination._id].join(',')}};
}
test('Pair identity and integer balances are returned from the same read-only snapshot',async()=>{
    const f=fixture(),before=JSON.stringify(f.state);const result=await f.repo.read(f.query);
    assert.deepEqual(result.items,[{allocationId:f.source._id.toHexString(),balance:135000},{allocationId:f.destination._id.toHexString(),balance:23000}]);
    assert.equal(new Date(result.snapshotAt).toISOString(),result.snapshotAt);
    assert.deepEqual(f.calls,[['snapshot',{readPreference:'primary',readConcern:{level:'snapshot'}}],'hierarchy','balances','closed']);
    assert.equal(JSON.stringify(f.state),before);
    assert.deepEqual(Object.keys(result.items[0]).sort(),['allocationId','balance']);
});
test('Absent record is domain-defined zero without creating any record',async()=>{const f=fixture();f.state.records=[];assert.deepEqual((await f.repo.read(f.query)).items.map(x=>x.balance),[0,0]);assert.deepEqual(f.state.records,[]);});
for(const corruption of ['negative','fraction','unsafe','sequence','zero sequence','duplicate','wrong identity'])test(`Corrupt ${corruption} balance fails closed and closes session`,async()=>{
    const f=fixture(),r=f.state.records[0];
    if(corruption==='negative')r.balance=-1;if(corruption==='fraction')r.balance=1.5;if(corruption==='unsafe')r.balance=Number.MAX_SAFE_INTEGER+1;if(corruption==='sequence')r.sequence=-1;if(corruption==='zero sequence')r.sequence=0;if(corruption==='duplicate')f.state.records.push(r);if(corruption==='wrong identity')r.allocationId=new ObjectId();
    await assert.rejects(f.repo.read(f.query));assert.equal(f.calls.at(-1),'closed');
});
for(const mode of ['GROUP','missing','inactive','archived ancestor'])test(`Reject ${mode} target before balances are accessed`,async()=>{
    const f=fixture();if(mode==='GROUP')f.source.nodeKind='GROUP';if(mode==='missing')f.root.children.shift();if(mode==='inactive')f.source.status='INACTIVE';if(mode==='archived ancestor')f.root.status='ARCHIVED';
    await assert.rejects(f.repo.read(f.query),e=>e.name==='Error'&&e.constructor.name==='AllocationBalanceTargetError');assert.ok(!f.calls.includes('balances'));assert.equal(f.calls.at(-1),'closed');
});
test('Read error closes session without mutation',async()=>{const f=fixture();f.state.fail=true;await assert.rejects(f.repo.read(f.query),/PRIVATE/);assert.equal(f.calls.at(-1),'closed');});
for(const query of [{},{allocationIds:[]},{allocationIds:'bad'},{allocationIds:'a'.repeat(24)+','+'a'.repeat(24)},{allocationIds:Array(3).fill('a'.repeat(24)).join(',')},{allocationIds:'a'.repeat(24),balance:'0'},{allocationIds:' '+ 'a'.repeat(24)}])test(`Strict bounded query ${JSON.stringify(query)}`,()=>assert.throws(()=>parseAllocationBalanceQuery(query)));
test('One ID accepted; uppercase identities canonicalized',()=>assert.deepEqual(parseAllocationBalanceQuery({allocationIds:'A'.repeat(24)}),['a'.repeat(24)]));
test('Hierarchy failure ends snapshot session and never reads balances',async()=>{
 const f=fixture();f.repo.allocations.listHierarchy=async()=>{throw Error('hierarchy failed');};
 await assert.rejects(f.repo.read(f.query),/hierarchy failed/);assert.deepEqual(f.calls,[['snapshot',{readPreference:'primary',readConcern:{level:'snapshot'}}],'closed']);
});
test('Invalid query fails before even opening a session',async()=>{
 const f=fixture();await assert.rejects(f.repo.read({allocationIds:'bad'}));assert.deepEqual(f.calls,[]);
});
