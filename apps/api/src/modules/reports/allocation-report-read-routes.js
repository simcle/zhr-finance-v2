import {USER_ROLE,ALLOCATION_STATUS} from '@zhr-finance/contracts';
import {parseAllocationReportQuery,AllocationReportQueryError,AllocationReportDataError,AllocationReportNotFoundError,AllocationReportLimitError,ALLOCATION_REPORT_MAX_NODES} from './allocation-report-read-repository.js';
export function publicAllocationReport(r){
 const bad=()=>{throw new AllocationReportDataError();};
 const uint=v=>Number.isSafeInteger(v)&&v>=0?v:bad();
 const id=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v)?v:bad();
 if(typeof r.snapshotAt!=='string'||!Number.isFinite(Date.parse(r.snapshotAt))||new Date(r.snapshotAt).toISOString()!==r.snapshotAt||!['ALL','SUBTREE'].includes(r.scope.kind)||(r.scope.kind==='ALL'?r.scope.rootAllocationId!==null:!id(r.scope.rootAllocationId))||!Array.isArray(r.nodes)||r.nodes.length>ALLOCATION_REPORT_MAX_NODES)bad();
 if(r.scope.kind==='SUBTREE'&&r.nodes[0]?.allocationId!==r.scope.rootAllocationId)bad();
 const seen=new Set();let groups=0,leaves=0,total=0n;
 const nodes=r.nodes.map(row=>{id(row.allocationId);if(seen.has(row.allocationId)||typeof row.name!=='string'||!row.name.trim()||row.name.length>120||!['GROUP','LEAF'].includes(row.nodeKind)||!Object.values(ALLOCATION_STATUS).includes(row.status))bad();seen.add(row.allocationId);if(row.parentId!==null)id(row.parentId);uint(row.balance);if(row.nodeKind==='GROUP')groups++;else{leaves++;total+=BigInt(row.balance);}return {allocationId:row.allocationId,parentId:row.parentId,nodeKind:row.nodeKind,name:row.name,status:row.status,balance:row.balance};});
 if(groups!==r.groupCount||leaves!==r.leafCount||total!==BigInt(uint(r.totalLeafBalance)))bad();
 return {snapshotAt:r.snapshotAt,hierarchyRevision:uint(r.hierarchyRevision),scope:{kind:r.scope.kind,rootAllocationId:r.scope.rootAllocationId},totalLeafBalance:r.totalLeafBalance,groupCount:uint(r.groupCount),leafCount:uint(r.leafCount),nodes};
}
export async function registerAllocationReportReadRoutes(app,{allocationReport,guards}){
 app.get('/allocations',{onRequest:async(_request,reply)=>{reply.header('Cache-Control','no-store');},preHandler:[guards.requireAuth,guards.authorizeRoles(USER_ROLE.ADMIN,USER_ROLE.FINANCE)]},async(request,reply)=>{
  try{const scope=parseAllocationReportQuery(request.query),result=await allocationReport.read(request.query);if(result.scope.rootAllocationId!==scope.rootAllocationId)throw new AllocationReportDataError();return publicAllocationReport(result);}
  catch(e){const query=e instanceof AllocationReportQueryError,missing=e instanceof AllocationReportNotFoundError,limit=e instanceof AllocationReportLimitError;return reply.code(query?400:missing?404:limit?503:500).send({error:{code:query?'VALIDATION_ERROR':missing?'NOT_FOUND':limit?'ALLOCATION_REPORT_TOO_LARGE':e instanceof AllocationReportDataError?'ALLOCATION_REPORT_DATA_INVALID':'INTERNAL_ERROR',message:query?e.message:missing?'Allocation not found.':limit?'Allocation report exceeds the supported read size.':'Allocation balance report is unavailable.',requestId:request.id}});}
 });
}
