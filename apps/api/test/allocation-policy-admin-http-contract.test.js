import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { parsePolicyPreview, serializeAdministrationContext, serializePolicyPreview } from '../src/modules/allocations/allocation-policy-admin-http-contract.js';
const ID='507f1f77bcf86cd799439011';
const body=()=>({expectedHierarchyRevision:2,amount:100,input:{name:'Draft',shares:[{allocationId:ID,basisPoints:10000}]}});
test('Preview parser constructs a detached ObjectId draft with no actor/request identity',()=>{
    const source=body(),result=parsePolicyPreview(source);assert.ok(result.input.shares[0].allocationId instanceof ObjectId);source.input.shares[0].allocationId='0'.repeat(24);source.amount=999;
    assert.equal(result.input.shares[0].allocationId.toHexString(),ID);assert.equal(result.amount,100);assert.deepEqual(Object.keys(result),['expectedHierarchyRevision','amount','input']);
});
for(const key of ['actorId','operation','requestId','status','createdAt','balance','ledger','activationRevision'])test(`Parser rejects injected ${key}`,()=>{assert.throws(()=>parsePolicyPreview({...body(),[key]:'CANARY'}));});
for(const where of ['input','share'])test(`Parser rejects unexpected nested ${where} fields`,()=>{const b=body();(where==='input'?b.input:b.input.shares[0]).secret='CANARY';assert.throws(()=>parsePolicyPreview(b));});
for(const amount of [-1,1.5,'100',null,undefined,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,1n])test(`Parser rejects invalid amount ${String(amount)}`,()=>{const b=body();b.amount=amount;assert.throws(()=>parsePolicyPreview(b));});
for(const revision of [-1,0.5,'2',null,undefined,Number.MAX_SAFE_INTEGER])test(`Parser rejects invalid expected revision ${String(revision)}`,()=>{const b=body();b.expectedHierarchyRevision=revision;assert.throws(()=>parsePolicyPreview(b));});
for(const value of ['', 'invalid', 'a'.repeat(23), 123, null])test(`Parser rejects invalid allocation ID ${String(value)}`,()=>{const b=body();b.input.shares[0].allocationId=value;assert.throws(()=>parsePolicyPreview(b));});
for(const value of [0,Number.MAX_SAFE_INTEGER])test(`Parser accepts supported amount ${value}`,()=>{const b=body();b.amount=value;assert.equal(parsePolicyPreview(b).amount,value);});
test('Parser rejects accessors and unexpected prototypes without invoking getters',()=>{let invoked=0;const b=body();Object.defineProperty(b.input,'name',{enumerable:true,get(){invoked++;throw Error('CANARY');}});assert.throws(()=>parsePolicyPreview(b));assert.equal(invoked,0);const other=body();Object.setPrototypeOf(other.input,{name:'forged'});assert.throws(()=>parsePolicyPreview(other));});
test('Context serializer allows only the six approved fields',()=>{const c={hierarchyRevision:2,lastVersion:1,activePolicyId:ID,activeVersion:1,activeHierarchyRevision:2,activationRevision:0,secret:'CANARY'};assert.equal(JSON.stringify(serializeAdministrationContext(c)).includes('CANARY'),false);assert.equal(Object.keys(serializeAdministrationContext(c)).length,6);assert.throws(()=>serializeAdministrationContext({...c,activationRevision:-1}));});
test('Preview serializer preserves zero LEAF rows and strips all injected nested metadata',()=>{
    const leaf='507f1f77bcf86cd799439012',raw={hierarchyRevision:2,amount:0,totalAllocated:0,secret:'CANARY',policy:{name:'Draft',secret:'CANARY',entries:[{allocationId:ID,parentId:null,nodeKind:'GROUP',name:'Root',basisPoints:10000,secret:'CANARY'},{allocationId:leaf,parentId:ID,nodeKind:'LEAF',name:'Leaf',basisPoints:10000,secret:'CANARY'}]},distribution:[{allocationId:leaf,amount:0,secret:'CANARY'}]};
    const result=serializePolicyPreview(raw);assert.equal(result.distribution.length,1);assert.equal(result.distribution[0].amount,0);assert.ok(!JSON.stringify(result).includes('CANARY'));assert.throws(()=>serializePolicyPreview({...raw,totalAllocated:1}));assert.throws(()=>serializePolicyPreview({...raw,distribution:[]}));
});
