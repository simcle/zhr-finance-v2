const bad=()=>{throw Error('Invalid Cash Out revision response');};
const id=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v)?v:bad();
const uint=v=>Number.isSafeInteger(v)&&v>=0?v:bad();
const positive=v=>uint(v)>0?v:bad();
const signed=v=>Number.isSafeInteger(v)?v:bad();
const text=v=>typeof v==='string'&&v.trim()?v:bad();
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?v:bad();
export function publicCashOutRevisionResponse(value,preview){
    if(!value||!['REVERSE_CASH_OUT','CORRECT_CASH_OUT'].includes(value.operation)||typeof value.reason!=='string'||!value.reason||value.reason.trim()!==value.reason||value.reason.length>500)bad();
    const correct=value.operation==='CORRECT_CASH_OUT',amount=positive(value.originalAmount),replacement=correct?positive(value.correctedAmount):value.correctedAmount===null?0:bad();
    if(correct&&amount===replacement||BigInt(signed(value.netChange))!==BigInt(amount)-BigInt(replacement))bad();
    const result={operation:value.operation,originalTransactionId:id(value.originalTransactionId),reason:value.reason,originalAmount:amount,correctedAmount:correct?replacement:null,netChange:value.netChange};
    if(!preview){
        const reversalTransactionId=id(value.reversalTransactionId),replacementTransactionId=correct?id(value.replacementTransactionId):value.replacementTransactionId===null?null:bad();
        if(reversalTransactionId===result.originalTransactionId||replacementTransactionId===result.originalTransactionId||replacementTransactionId===reversalTransactionId||value.resolutionState!==(correct?'CORRECTED':'REVERSED')||typeof value.replayed!=='boolean')bad();
        return {...result,reversalTransactionId,replacementTransactionId,postedBy:id(value.postedBy),postedAt:date(value.postedAt),resolutionState:value.resolutionState,replayed:value.replayed};
    }
    const impact=row=>{
        const output={balanceBefore:uint(row.balanceBefore),intermediateBalance:uint(row.intermediateBalance),reversalCredit:uint(row.reversalCredit),replacementDebit:uint(row.replacementDebit),balanceAfter:uint(row.balanceAfter),netChange:signed(row.netChange)};
        if(output.reversalCredit!==amount||output.replacementDebit!==replacement||BigInt(output.balanceBefore)+BigInt(amount)!==BigInt(output.intermediateBalance)||
            BigInt(output.intermediateBalance)-BigInt(replacement)!==BigInt(output.balanceAfter)||output.netChange!==value.netChange)bad();return output;
    };
    if(value.canCommit!==true||!Array.isArray(value.allocationImpacts)||value.allocationImpacts.length!==1||!Array.isArray(value.movementOrder)||
        value.movementOrder.join(',')!==(correct?'REVERSAL,REPLACEMENT':'REVERSAL'))bad();
    const account=value.account,allocation=value.allocation;
    if(account.status!=='ACTIVE'||!['BANK','CASH','MARKETPLACE'].includes(account.type)||allocation.status!=='ACTIVE'||allocation.nodeKind!=='LEAF')bad();
    const accountImpact={accountId:id(value.accountImpact.accountId),...impact(value.accountImpact)},allocationImpacts=value.allocationImpacts.map(row=>({allocationId:id(row.allocationId),...impact(row)}));
    if(accountImpact.accountId!==id(account.accountId)||allocationImpacts[0].allocationId!==id(allocation.allocationId))bad();
    return {...result,movementOrder:[...value.movementOrder],snapshotAt:date(value.snapshotAt),
        account:{accountId:id(account.accountId),code:text(account.code),name:text(account.name),type:account.type,status:account.status},
        allocation:{allocationId:id(allocation.allocationId),parentId:id(allocation.parentId),name:text(allocation.name),nodeKind:'LEAF',status:'ACTIVE'},
        accountImpact,allocationImpacts,canCommit:true};
}
