import {reportSnapshot,reportWait,boundedRead} from './report-export-budget.js';
import {ObjectId} from 'mongodb';
import {AllocationRepository} from '../allocations/allocation-repository.js';
import {normalizeCreateAllocationNode} from '../allocations/allocation-domain.js';
import {deriveAllocationBalanceHierarchy} from '../allocations/allocation-balance-domain.js';
export class AllocationReportQueryError extends Error {}
export class AllocationReportDataError extends Error {}
export class AllocationReportNotFoundError extends Error {}
export class AllocationReportLimitError extends Error {}
// Read-safety ceiling, not a hierarchy creation or financial domain limit.
export const ALLOCATION_REPORT_MAX_NODES=10000;
const fail=()=>{throw new AllocationReportDataError('Allocation reporting data is invalid.');};
const uint=v=>Number.isSafeInteger(v)&&v>=0;
const add=(a,b)=>{if(!uint(a)||!uint(b)||b>Number.MAX_SAFE_INTEGER-a)fail();return a+b;};
export function parseAllocationReportQuery(query={}){
 if(!query||Object.keys(query).some(k=>k!=='rootAllocationId')||query.rootAllocationId!==undefined&&(typeof query.rootAllocationId!=='string'||!/^[a-fA-F0-9]{24}$/.test(query.rootAllocationId)))throw new AllocationReportQueryError('Provide optional rootAllocationId as a 24-hex Allocation ID only.');
 return {rootAllocationId:query.rootAllocationId?.toLowerCase()??null};
}
export async function buildAllocationReport({nodes,balances,control,scope,snapshotAt}){
 try{
  if(!Array.isArray(nodes)||!Array.isArray(balances))fail();
  if(nodes.length>ALLOCATION_REPORT_MAX_NODES||balances.length>ALLOCATION_REPORT_MAX_NODES)throw new AllocationReportLimitError();
  if(!uint(control?.revision)||!uint(control?.fenceVersion))fail();
  const ids=new Set();
  for(const node of nodes){
   if(!(node._id instanceof ObjectId)||ids.has(node._id.toHexString()))fail();ids.add(node._id.toHexString());
   const normalized=normalizeCreateAllocationNode({name:node.name,nodeKind:node.nodeKind,parentId:node.parentId});
   if(normalized.name!==node.name)fail();
  }
  // Reuse repository assembly and disconnected/cycle checks on the bounded raw read.
  // It assembles without touching the database; deterministic sibling sorting follows below.
  const hierarchy=await AllocationRepository.prototype.listHierarchy.call({allocations:{find:()=>({sort:()=>({toArray:async()=>nodes})})}});
  const roots=deriveAllocationBalanceHierarchy({hierarchy,balances});
  const compare=(a,b)=>a.name<b.name?-1:a.name>b.name?1:a.allocationId.toHexString().localeCompare(b.allocationId.toHexString());
  const index=new Map(),pending=[...roots];let globalTotal=0;
  roots.sort(compare);
  while(pending.length){const node=pending.pop();index.set(node.allocationId.toHexString(),node);node.children.sort(compare);if(node.nodeKind==='LEAF')globalTotal=add(globalTotal,node.balance);pending.push(...node.children);}
  const selected=scope.rootAllocationId?index.get(scope.rootAllocationId):null;
  if(scope.rootAllocationId&&!selected)throw new AllocationReportNotFoundError();
  const stack=(selected?[selected]:roots).slice().reverse(),rows=[];let totalLeafBalance=0,groupCount=0,leafCount=0;
  while(stack.length){const node=stack.pop();rows.push({allocationId:node.allocationId.toHexString(),parentId:node.parentId?.toHexString()??null,nodeKind:node.nodeKind,name:node.name,status:node.status,balance:node.balance});if(node.nodeKind==='LEAF'){leafCount++;totalLeafBalance=add(totalLeafBalance,node.balance);}else groupCount++;for(let i=node.children.length-1;i>=0;i--)stack.push(node.children[i]);}
  return {snapshotAt,hierarchyRevision:control.revision,scope:{kind:scope.rootAllocationId?'SUBTREE':'ALL',rootAllocationId:scope.rootAllocationId},totalLeafBalance,groupCount,leafCount,nodes:rows};
 }catch(e){if(e instanceof AllocationReportNotFoundError||e instanceof AllocationReportLimitError)throw e;throw new AllocationReportDataError('Allocation reporting data is invalid.');}
}
export class AllocationReportReadRepository{
 constructor({client,databaseName,now=()=>new Date()}){
  if(!client||!databaseName)throw new TypeError('MongoDB client and databaseName required.');this.client=client;this.now=now;const db=client.db(databaseName);
  this.allocations=db.collection('allocations');this.balances=db.collection('allocation_balances');this.control=db.collection('allocation_hierarchy_control');
 }
 readForExport(query,context){return this.read(query,context);}
 async read(query={},context){
  const scope=parseAllocationReportQuery(query);
  return reportSnapshot(this.client,context,async session=>{
   const options=context?context.options(session):{session,maxTimeMS:5000};
   const control=await reportWait(context,this.control.findOne({_id:'GLOBAL'},{...options,projection:{revision:1,fenceVersion:1}}));
   if(context&&control)context.input(control);
   const nodeCursor=this.allocations.find({},{...options,projection:{_id:1,parentId:1,nodeKind:1,name:1,status:1}}).limit(ALLOCATION_REPORT_MAX_NODES+1);
   const nodes=context?await boundedRead(nodeCursor,context,ALLOCATION_REPORT_MAX_NODES):await nodeCursor.toArray();
   if(nodes.length>ALLOCATION_REPORT_MAX_NODES)throw new AllocationReportLimitError();
   const balanceCursor=this.balances.find({},{...options,projection:{allocationId:1,balance:1,sequence:1}}).limit(ALLOCATION_REPORT_MAX_NODES+1);
   const balances=context?await boundedRead(balanceCursor,context,ALLOCATION_REPORT_MAX_NODES):await balanceCursor.toArray();
   return buildAllocationReport({nodes,balances,control,scope,snapshotAt:this.now().toISOString()});
  });
 }
}
