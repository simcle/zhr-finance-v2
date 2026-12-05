export const ids={source:'000000000000000000000001',account:'000000000000000000000002',group:'000000000000000000000003',leaf:'000000000000000000000004',actor:'000000000000000000000005',reversal:'000000000000000000000006',replacement:'000000000000000000000007'};
export const key='00000000-0000-4000-8000-000000000001';
export const user={id:ids.actor,role:'ADMIN',status:'ACTIVE'};
export const transaction={id:ids.source,transactionNo:'CO-SYNTHETIC-ONLY',type:'CASH_OUT',status:'POSTED',resolutionState:'NONE',accountId:ids.account,allocationId:ids.leaf,amount:100,description:'Synthetic original description',transactionAt:'2026-11-01T03:00:00.000Z',postedAt:'2026-12-01T03:00:00.000Z'};
export const intent={sourceId:ids.source,operation:'CORRECT_CASH_OUT',reason:'Amount mistyped',correctedAmount:90};
export const receipt={operation:intent.operation,originalTransactionId:ids.source,reason:intent.reason,originalAmount:100,correctedAmount:90,netChange:10,reversalTransactionId:ids.reversal,replacementTransactionId:ids.replacement,postedBy:ids.actor,postedAt:'2026-12-05T03:00:00.000Z',resolutionState:'CORRECTED',replayed:false};
export function previewFor(request=intent){
 const correct=request.operation==='CORRECT_CASH_OUT',amount=correct?request.correctedAmount:null;
 const impact={balanceBefore:100,intermediateBalance:200,reversalCredit:100,replacementDebit:amount??0,balanceAfter:200-(amount??0),netChange:100-(amount??0)};
 return {operation:request.operation,originalTransactionId:request.sourceId,reason:request.reason,originalAmount:100,correctedAmount:amount,netChange:impact.netChange,
  movementOrder:correct?['REVERSAL','REPLACEMENT']:['REVERSAL'],snapshotAt:receipt.postedAt,
  account:{accountId:ids.account,code:'CO05-CASH',name:'Synthetic cash',type:'CASH',status:'ACTIVE'},allocation:{allocationId:ids.leaf,parentId:ids.group,name:'Synthetic LEAF',nodeKind:'LEAF',status:'ACTIVE'},
  accountImpact:{accountId:ids.account,...impact},allocationImpacts:[{allocationId:ids.leaf,...impact}],canCommit:true};
}
export const preview=previewFor();
export function receiptFor(request={...intent,idempotencyKey:key}){const correct=request.operation==='CORRECT_CASH_OUT';return {...receipt,operation:request.operation,originalTransactionId:request.sourceId,reason:request.reason,correctedAmount:correct?request.correctedAmount:null,netChange:100-(correct?request.correctedAmount:0),replacementTransactionId:correct?ids.replacement:null,resolutionState:correct?'CORRECTED':'REVERSED'};}
export function memoryStorage(){const data=new Map();return {data,getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};}
