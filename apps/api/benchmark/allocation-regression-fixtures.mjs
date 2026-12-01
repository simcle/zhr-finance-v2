// Independent dimensions for opt-in regression verification, never production data.
import assert from 'node:assert/strict';
import {BSON} from 'mongodb';
import {buildCandidateFixture,verifyCandidateFixture,WORKLOADS} from './candidate-workloads.mjs';
import {compactManifest} from './memory-support.mjs';
import {oid} from './fixtures.mjs';

const control={...WORKLOADS.core,monthly:80,history:200};
export const REGRESSION_PROFILES=Object.freeze({
 'base-1k':{...WORKLOADS.core,samples:100},
 'base-3k':{...WORKLOADS.scale,samples:100,concurrency:true},
 control:{...control,samples:20},
 'month-dense':{...control,monthly:160,samples:20},
 'history-medium':{...control,history:500,samples:20},
 'history-large':{...control,history:1500,samples:20,concurrency:true,pagination:true},
 'history-large-empty':{...control,history:1500,monthly:4,samples:20},
 'fanout-single':{...control,fanout:1,samples:20},
 'fanout-large':{...control,fanout:50,samples:20},
 'reallocation-dense':{...control,reallocationStride:2,samples:20},
 'equal-time-dense':{...control,equalEvery:20,samples:20,pagination:true},
 'hierarchy-deep':{...control,depth:8,samples:20},
 'hierarchy-wide':{...control,rootWidth:16,samples:20},
 'optional-5k':{...WORKLOADS.core,entities:5000,samples:20,optional:true}
});
export function hierarchyDimensions(nodes){
 const map=new Map(nodes.map(n=>[String(n._id),n])),children=new Map();let maxDepth=0;
 for(const node of nodes){let n=node,depth=0;const visited=new Set();while(n.parentId){assert.ok(!visited.has(String(n._id)),'Cycle');visited.add(String(n._id));n=map.get(String(n.parentId));assert.ok(n&&n.nodeKind==='GROUP','Invalid immediate parent');depth++;}assert.equal(n.nodeKind,'GROUP');maxDepth=Math.max(maxDepth,depth);const key=String(node.parentId);children.set(key,(children.get(key)??0)+1);}
 return{maxDepth,rootGroups:nodes.filter(n=>n.parentId===null).length,maxSiblingWidth:Math.max(...children.values()),groups:nodes.filter(n=>n.nodeKind==='GROUP').length,leaves:nodes.filter(n=>n.nodeKind==='LEAF').length};
}
export function regressionFixture(name){
 assert.ok(Object.hasOwn(REGRESSION_PROFILES,name),'Unknown regression profile');const p=REGRESSION_PROFILES[name],f=buildCandidateFixture(p),d=f.data;
 const held=new Set(d.allocation_balances.map(g=>String(g.allocationId)));
 const spare=()=>d.allocations.findLast(n=>n.nodeKind==='LEAF'&&!held.has(String(n._id)));
 const group=parent=>{const n=spare();assert.ok(n);Object.assign(n,{nodeKind:'GROUP',name:'Synthetic added GROUP '+String(n._id),parentId:parent});return n;};
 if(p.depth){let parent=d.allocations.find(n=>n._id.equals(oid(103)));for(let level=2;level<p.depth;level++)parent=group(parent._id);d.allocations.find(n=>n._id.equals(oid(102))).parentId=parent._id;}
 if(p.rootWidth){const roots=[oid(100)];while(roots.length<p.rootWidth)roots.push(group(null)._id);let i=0;for(const n of d.allocations)if(n.nodeKind==='LEAF'&&!n._id.equals(oid(101))&&!n._id.equals(oid(102)))n.parentId=roots[(i++)%roots.length];}
 const dimensions=hierarchyDimensions(d.allocations),original=f.expectedFor;
 f.expectedFor=(...args)=>({...original(...args),groupCount:dimensions.groups,leafCount:dimensions.leaves});f.expected=f.expectedFor('2026-11');
 f.groupBalances={};const nodes=new Map(d.allocations.map(n=>[String(n._id),n]));for(const g of d.allocation_balances){let n=nodes.get(String(g.allocationId));while(n.parentId){const key=String(n.parentId);f.groupBalances[key]=(f.groupBalances[key]??0)+g.balance;n=nodes.get(key);}}
 f.bytes=Object.values(d).flat().reduce((n,row)=>n+BSON.calculateObjectSize(row),0);verifyCandidateFixture(f);assert.ok(f.records+3000<=30000&&f.bytes<=10*1024*1024);
 const manifest=compactManifest(f),txs=new Map(d.financial_transactions.map(t=>[String(t._id),t]));
 for(const row of manifest.allocationRows){const tx=txs.get(row.transactionId);row.counterpartyAllocationId=tx.type==='ALLOCATION_REALLOCATION'?String(tx.sourceAllocationId)===String(oid(101))?String(tx.destinationAllocationId):String(tx.sourceAllocationId):null;}
 manifest.groupBalances=f.groupBalances;manifest.dimensions={...f.dimensions,...dimensions};manifest.profile=name;manifest.month='2026-11';
 return{f,manifest};
}
export function verifyPage(data,manifest,after=null,limit=50){
 assert.deepEqual(data.totals,manifest.expected.allocation);assert.equal(data.allocation.allocationId,String(oid(101)));assert.equal(data.metadataBasis,'current');
 const all=manifest.allocationRows,rows=after?all.filter(r=>r.postedAt<after.postedAt||r.postedAt===after.postedAt&&r.transactionId<after.id):all;
 const expected=rows.slice(0,limit);assert.equal(data.rows.length,expected.length);for(const [i,row]of data.rows.entries())for(const [key,value]of Object.entries(expected[i]))assert.equal(row[key],value);
 assert.equal(data.pagination.limit,limit);assert.equal(data.pagination.hasMore,rows.length>limit);assert.equal(data.pagination.nextCursor===null,rows.length<=limit);
}
