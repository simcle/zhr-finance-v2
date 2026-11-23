import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { PhysicalBalanceReadRepository, parsePhysicalBalanceQuery } from '../src/modules/accounts/physical-balance-read-repository.js';
function fixture() {
    const source=new ObjectId(),destination=new ObjectId();
    const state={accounts:[{_id:source,status:'ACTIVE',version:999},{_id:destination,status:'ACTIVE',version:999}],balances:[{accountId:source,balance:115000,version:6},{accountId:destination,balance:55000,version:2}],fail:false};
    const calls=[],session={withTransaction:async(cb,options)=>{calls.push(['snapshot',options]);return cb();},endSession:async()=>{calls.push('closed');}};
    const client={startSession:()=>session,db:()=>({collection:name=>({findOne:async(filter,options)=>{
        assert.equal(options.session,session);calls.push(name);
        if(state.fail)throw Error('PRIVATE');
        if(name==='physical_accounts')return state.accounts.find(x=>x._id.equals(filter._id)&&x.status===filter.status)??null;
        if(name==='physical_account_balances')return state.balances.find(x=>x.accountId.equals(filter.accountId))??null;
        throw Error('Unexpected collection');
    }})})};
    return {source,destination,state,calls,repo:new PhysicalBalanceReadRepository({client,databaseName:'mock'}),query:{accountIds:[source,destination].join(',')}};
}
test('Existing balance guard reads both eligibility and balances in one read-only snapshot',async()=>{
 const f=fixture(),before=JSON.stringify(f.state),r=await f.repo.read(f.query);
 assert.deepEqual(r.items,[{accountId:f.source.toHexString(),balance:115000},{accountId:f.destination.toHexString(),balance:55000}]);
 assert.deepEqual(Object.keys(r).sort(),['items','snapshotAt']);assert.equal(new Date(r.snapshotAt).toISOString(),r.snapshotAt);
 assert.deepEqual(f.calls,[['snapshot',{readPreference:'primary',readConcern:{level:'snapshot'}}],'physical_accounts','physical_account_balances','physical_accounts','physical_account_balances','closed']);assert.equal(JSON.stringify(f.state),before);
});
test('Missing guards are zero without document creation or initialization',async()=>{const f=fixture();f.state.balances=[];assert.deepEqual((await f.repo.read(f.query)).items.map(x=>x.balance),[0,0]);assert.deepEqual(f.state.balances,[]);});
for(const corruption of ['negative','fraction','unsafe','bad version','missing version','missing balance'])test(`Corrupt stored guard ${corruption} fails closed and closes session`,async()=>{
 const f=fixture(),row=f.state.balances[0];if(corruption==='negative')row.balance=-1;if(corruption==='fraction')row.balance=1.5;if(corruption==='unsafe')row.balance=Number.MAX_SAFE_INTEGER+1;if(corruption==='bad version')row.version=-1;if(corruption==='missing version')delete row.version;if(corruption==='missing balance')delete row.balance;
 await assert.rejects(f.repo.read(f.query));assert.equal(f.calls.at(-1),'closed');
});
for(const status of ['INACTIVE','ARCHIVED','missing'])test(`Reject ${status} account before its balance is read`,async()=>{
 const f=fixture();if(status==='missing')f.state.accounts.shift();else f.state.accounts[0].status=status;
 await assert.rejects(f.repo.read(f.query),e=>e.code==='ACCOUNT_UNAVAILABLE');assert.ok(!f.calls.includes('physical_account_balances'));assert.equal(f.calls.at(-1),'closed');
});
test('Repository read failure closes session',async()=>{const f=fixture();f.state.fail=true;await assert.rejects(f.repo.read(f.query),/PRIVATE/);assert.equal(f.calls.at(-1),'closed');});
for(const query of [{},{accountIds:[]},{accountIds:'bad'},{accountIds:'a'.repeat(24)+','+'A'.repeat(24)},{accountIds:Array(3).fill('a'.repeat(24)).join(',')},{accountIds:'a'.repeat(24),version:'1'},{accountIds:' '+ 'a'.repeat(24)}])test(`Strict bounded ID query ${JSON.stringify(query)}`,()=>assert.throws(()=>parsePhysicalBalanceQuery(query)));
test('Single uppercase ID accepted and canonicalized',async()=>{const f=fixture();assert.deepEqual(parsePhysicalBalanceQuery({accountIds:f.source.toHexString().toUpperCase()}),[f.source.toHexString()]);const r=await f.repo.read({accountIds:f.source.toHexString()});assert.equal(r.items.length,1);});
test('Invalid query never opens a session',async()=>{const f=fixture();await assert.rejects(f.repo.read({accountIds:'bad'}));assert.deepEqual(f.calls,[]);});
test('Wrong guard identity cannot be returned under requested account',async()=>{const f=fixture();f.repo.guards.findByAccountId=async()=>({accountId:new ObjectId(),balance:100,version:1});await assert.rejects(f.repo.read(f.query),/identity/);assert.equal(f.calls.at(-1),'closed');});
