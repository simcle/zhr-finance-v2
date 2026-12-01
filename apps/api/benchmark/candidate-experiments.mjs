// All definitions are test-only. No production repository or index setup is changed.
import assert from 'node:assert/strict';
import {BSON} from 'mongodb';
import {cashFlowPipeline,parseCashFlowQuery} from '../src/modules/reports/cash-flow-read-repository.js';
import {accountMovementPipeline,parseAccountMovementQuery} from '../src/modules/reports/account-movement-read-repository.js';
import {allocationMovementPipeline,allocationMovementMissingPipeline,parseAllocationMovementQuery} from '../src/modules/reports/allocation-movement-read-repository.js';
import {QUERIES} from './fixtures.mjs';
import {explainSummary} from './metrics.mjs';
const index=(collection,key,name)=>({collection,key,options:{name}});
const account=field=>index('financial_transactions',{[field]:1,status:1,postedAt:-1,_id:-1},'bench_account_'+field);
const allocation=field=>index('financial_transactions',{[field]:1,status:1,type:1,postedAt:-1,_id:-1},'bench_allocation_'+field);
export const EXPERIMENTS=Object.freeze({
 related:{kind:'INDEX CANDIDATE',target:'allocation-movements',query:'allocation-history',indexes:[index('allocation_ledgers',{transactionId:1,allocationId:1},'bench_allocation_transaction_owner')]},
 metadata:{kind:'QUERY REWRITE CANDIDATE',target:'allocation-movements',query:'allocation-history',indexes:[],rewrite:true},
 cashflow:{kind:'INDEX CANDIDATE',target:'cash-flow',query:'cash-flow',indexes:[index('financial_transactions',{status:1,postedAt:-1,_id:-1},'bench_status_posted_at')]},
 'account-id':{kind:'INDEX CANDIDATE',target:'account-movements',query:'account-month',indexes:[account('accountId')]},
 'account-source':{kind:'INDEX CANDIDATE',target:'account-movements',query:'account-month',indexes:[account('sourceAccountId')]},
 'account-destination':{kind:'INDEX CANDIDATE',target:'account-movements',query:'account-month',indexes:[account('destinationAccountId')]},
 'account-group':{kind:'INDEX CANDIDATE',target:'account-movements',query:'account-month',groupReason:'All three OR identity branches need index coverage to permit an indexed union/merge.',indexes:['accountId','sourceAccountId','destinationAccountId'].map(account)},
 'probe-id':{kind:'INDEX CANDIDATE',target:'allocation-movements',query:'allocation-probe',indexes:[allocation('allocationId')]},
 'probe-source':{kind:'INDEX CANDIDATE',target:'allocation-movements',query:'allocation-probe',indexes:[allocation('sourceAllocationId')]},
 'probe-destination':{kind:'INDEX CANDIDATE',target:'allocation-movements',query:'allocation-probe',indexes:[allocation('destinationAllocationId')]},
 'probe-group':{kind:'INDEX CANDIDATE',target:'allocation-movements',query:'allocation-probe',groupReason:'CASH_OUT allocation identity and both REALLOCATION identity branches require separate equality prefixes.',indexes:['allocationId','sourceAllocationId','destinationAllocationId'].map(allocation)},
});
export function experiment(id){assert.ok(Object.hasOwn(EXPERIMENTS,id),'Unknown opt-in candidate');return EXPERIMENTS[id];}
export function rewriteMetadata(pipeline){
 return pipeline.flatMap(stage=>{
  if(stage.$lookup?.from!=='allocations'||stage.$lookup.as!=='allocations'||!stage.$lookup.let?.type)return[stage];
  const projection=stage.$lookup.pipeline.find(s=>s.$project)?.$project;assert.ok(projection);
  const lookup=(field,as)=>({$lookup:{from:'allocations',localField:'parent.'+field,foreignField:'_id',let:{type:stage.$lookup.let.type},pipeline:[{$match:{$expr:{$eq:['$$type','ALLOCATION_REALLOCATION']}}},{$project:projection}],as}});
  return[lookup('sourceAllocationId','__candidateSource'),lookup('destinationAllocationId','__candidateDestination'),{$set:{allocations:{$setUnion:['$__candidateSource','$__candidateDestination']}}},{$unset:['__candidateSource','__candidateDestination']}];
 });
}
// B3 comparison only: restore the exact pre-optimization owner join while using
// the current corrected repository validator. All other pipeline stages stay intact.
export function correlatedMetadata(pipeline){
 if(pipeline.some(s=>s.$lookup?.as==='allocations'))return pipeline;
 const first=pipeline.findIndex(s=>s.$lookup?.as==='sourceMetadata');
 if(first<0)return pipeline;
 const projection=pipeline[first].$lookup.pipeline.find(s=>s.$project).$project;
 const legacy={$lookup:{from:'allocations',let:{type:{$arrayElemAt:['$parent.type',0]},source:{$arrayElemAt:['$parent.sourceAllocationId',0]},destination:{$arrayElemAt:['$parent.destinationAllocationId',0]}},pipeline:[{$match:{$expr:{$and:[{$eq:['$$type','ALLOCATION_REALLOCATION']},{$in:['$_id',['$$source','$$destination']]}]}}},{$limit:3},{$project:projection}],as:'allocations'}};
 return [...pipeline.slice(0,first),legacy,...pipeline.slice(first+4)];
}
export function correctedMetadataComparison(pipeline,profile){return profile==='B'?correlatedMetadata(pipeline):pipeline;}
export function targetQuery(id,month='2026-11',cutoff=new Date('2026-12-01T00:00:00Z')){
 const e=experiment(id);
 if(e.query==='cash-flow')return{collection:'financial_transactions',pipeline:cashFlowPipeline(parseCashFlowQuery({month}),cutoff)};
 if(e.query==='account-month')return{collection:'financial_transactions',pipeline:accountMovementPipeline(parseAccountMovementQuery({...QUERIES['account-movements'],month}),cutoff)};
 if(e.query==='allocation-probe')return{collection:'financial_transactions',pipeline:allocationMovementMissingPipeline(parseAllocationMovementQuery({...QUERIES['allocation-movements'],month}),cutoff)};
 return{collection:'allocation_ledgers',pipeline:allocationMovementPipeline(QUERIES['allocation-movements'].allocationId)};
}
// Normalize only arrays whose order has no role in the read validators. Parent/row order stays intact.
export function canonicalQueryRows(rows){return rows.map(row=>{const copy={...row};for(const key of ['ledgers','allocations'])if(Array.isArray(copy[key]))copy[key]=[...copy[key]].sort((a,b)=>String(a._id).localeCompare(String(b._id)));return BSON.EJSON.serialize(copy,{relaxed:false});});}
export const NEGATIVE_CASES=['missing-counterpart','corrupt-reference','duplicate-allocation-entry','orphan-history','invalid-selected-parent','invalid-counterpart-root','unknown-counterpart-parent','missing-mandatory','duplicate-physical-entry','unsafe-credit','same-reallocation-owner','unsafe-parent','invalid-transaction-type'];
export function corruptFixture(f,name){
 assert.ok(NEGATIVE_CASES.includes(name));const d=f.data,ar=d.financial_transactions.find(t=>t.type==='ALLOCATION_REALLOCATION'&&t.postedAt.getUTCMonth()===10),co=d.financial_transactions.find(t=>t.type==='CASH_OUT'&&t.postedAt.getUTCMonth()===10),ci=d.financial_transactions.find(t=>t.type==='CASH_IN'&&t.postedAt.getUTCMonth()===10),node=d.allocations.find(n=>String(n._id)===String(ar.destinationAllocationId));
 const duplicate=(collection,tx)=>{const row=d[collection].find(l=>String(l.transactionId)===String(tx._id));const copy=BSON.deserialize(BSON.serialize(row));copy._id=new row._id.constructor('eeeeeeeeeeeeeeeeeeeeeeee');copy.entryNo=3;copy.sequence=100000;d[collection].push(copy);};
 if(name==='missing-counterpart')d.allocations=d.allocations.filter(n=>String(n._id)!==String(ar.destinationAllocationId));
 if(name==='corrupt-reference')ar.sourceAllocationId='malformed';
 if(name==='duplicate-allocation-entry')duplicate('allocation_ledgers',co);
 if(name==='orphan-history')d.financial_transactions=d.financial_transactions.filter(t=>String(t._id)!==String(d.allocation_ledgers[0].transactionId));
 if(name==='invalid-selected-parent')d.allocations.find(n=>String(n._id)==='000000000000000000000065').parentId=new node._id.constructor('dddddddddddddddddddddddd');
 if(name==='invalid-counterpart-root')node.parentId=null;
 if(name==='unknown-counterpart-parent')node.parentId=new node._id.constructor('dddddddddddddddddddddddd');
 if(name==='missing-mandatory')d.allocation_ledgers=d.allocation_ledgers.filter(l=>String(l.transactionId)!==String(co._id));
 if(name==='duplicate-physical-entry')duplicate('physical_account_ledgers',ci);
 if(name==='unsafe-credit')d.allocation_ledgers.find(l=>String(l.transactionId)===String(ci._id)&&String(l.allocationId)==='000000000000000000000065').amount=Number.MAX_SAFE_INTEGER+1;
 if(name==='same-reallocation-owner')ar.destinationAllocationId=ar.sourceAllocationId;
 if(name==='unsafe-parent')ci.amount=Number.MAX_SAFE_INTEGER+1;
 if(name==='invalid-transaction-type')ci.type='UNSUPPORTED';
}
export function explainEvidence(raw){const result=explainSummary(raw),operators=[];function walk(v){if(!v||typeof v!=='object')return;if(['OR','SORT_MERGE','UNIQUE','FETCH','SORT'].includes(v.stage))operators.push({stage:v.stage,dupsTested:v.dupsTested,dupsDropped:v.dupsDropped,works:v.works,advanced:v.advanced,usedDisk:v.usedDisk,spills:v.spills,totalDataSizeSorted:v.totalDataSizeSorted});for(const[k,x]of Object.entries(v))if(!['queryPlanner','command','rejectedPlans'].includes(k))walk(x);}walk(raw);return{...result,operators};}
export async function writeProbe(db,profile,e,declared){
 const collection=db.collection('_candidate_write_probe'),source=e.indexes[0]?.collection??'allocation_ledgers',times=[];
 for(const i of declared.filter(i=>i.collection===source))await collection.createIndex(i.key,i.options);
 if(profile==='C')for(const i of e.indexes){const at=performance.now();await collection.createIndex(i.key,i.options);times.push(performance.now()-at);}
 const batches=[];
 for(let batch=0;batch<3;batch++){
  const rows=Array.from({length:1000},(_,j)=>{const n=batch*1000+j+1;return{_id:new (BSON.ObjectId)(n.toString(16).padStart(24,'0')),accountId:new (BSON.ObjectId)((n%100+1).toString(16).padStart(24,'0')),sourceAccountId:new (BSON.ObjectId)((n%100+1).toString(16).padStart(24,'0')),destinationAccountId:new (BSON.ObjectId)((n%100+101).toString(16).padStart(24,'0')),allocationId:new (BSON.ObjectId)((n%100+1).toString(16).padStart(24,'0')),sourceAllocationId:new (BSON.ObjectId)((n%100+1).toString(16).padStart(24,'0')),destinationAllocationId:new (BSON.ObjectId)((n%100+101).toString(16).padStart(24,'0')),transactionId:new (BSON.ObjectId)(n.toString(16).padStart(24,'0')),transactionNo:'WRITE-PROBE-'+n,postedBy:new (BSON.ObjectId)('ffffffffffffffffffffffff'),idempotencyKey:'write-probe-'+n,sequence:n,entryNo:1,status:n%10?'VOIDED':'POSTED',type:'CASH_IN',postedAt:new Date(Date.UTC(2026,10,1)+n*1000)};});
  const at=performance.now();await collection.insertMany(rows);batches.push(performance.now()-at);
 }
 return{sourceShape:source,rows:3000,batchRows:1000,batchMS:batches,indexBuildMS:times,indexSizes:(await db.command({collStats:'_candidate_write_probe'})).indexSizes,scope:'Generic test-only index maintenance records; not financial posting throughput'};
}
