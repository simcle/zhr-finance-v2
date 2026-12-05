import { CashOutRevisionReadError } from '../transactions/cash-out-revision-read.js';
import { validateCashOutReporting, CASH_OUT_REPORTING_FIELDS } from '@zhr-finance/contracts';
export function publicCashOutReporting(value,legacyGross){try{return validateCashOutReporting(value,legacyGross);}catch{throw new CashOutRevisionReadError();}}
export function publicMovementRevisionFields(row){
    const result={};
    for(const field of ['reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId']){
        if(row[field]!==undefined){if(typeof row[field]!=='string'||!/^[a-f0-9]{24}$/.test(row[field]))throw new TypeError('Invalid revision link');result[field]=row[field];}
    }
    if(row.category!==undefined){if(!['ordinaryCashOut','replacementDebit','cashOutReversal'].includes(row.category)||
        row.category==='ordinaryCashOut'&&row.type!=='CASH_OUT'||row.category==='cashOutReversal'&&row.type!=='CASH_OUT_REVERSAL'||row.category==='replacementDebit'&&(!row.correctionTransactionId||row.type!=='CASH_OUT'))throw new TypeError('Invalid movement category');result.category=row.category;}
    if(row.resolutionState!==undefined){if(!['NONE','REVERSED','CORRECTED'].includes(row.resolutionState)||row.type!=='CASH_OUT')throw new TypeError('Invalid resolution state');result.resolutionState=row.resolutionState;}
    if(row.operation!==undefined){if(!['REVERSE_CASH_OUT','CORRECT_CASH_OUT'].includes(row.operation)||row.type!=='CASH_OUT_REVERSAL')throw new TypeError('Invalid revision operation');result.operation=row.operation;}
    if(row.reason!==undefined){if(typeof row.reason!=='string'||row.reason.trim()!==row.reason||!row.reason||row.reason.length>500||row.type!=='CASH_OUT_REVERSAL')throw new TypeError('Invalid revision reason');result.reason=row.reason;}
    if(row.type==='CASH_OUT_REVERSAL'&&(!row.reversesTransactionId||!row.operation||!row.reason||row.direction!=='IN'||row.category!=='cashOutReversal'||row.correctionTransactionId||(row.operation==='CORRECT_CASH_OUT')!==!!row.replacementTransactionId))throw new TypeError('Incomplete reversal movement');
    if(row.correctionTransactionId&&(row.type!=='CASH_OUT'||row.category!=='replacementDebit'))throw new TypeError('Invalid replacement movement');
    return result;
}
export { CASH_OUT_REPORTING_FIELDS };

export const CASH_OUT_SUMMARY_REVISION_FIELDS=Object.freeze([...CASH_OUT_REPORTING_FIELDS,'reversalTransactionCount','activityTransactionCount']);
export function publicCashOutSummaryMetrics(value){
    const reporting=publicCashOutReporting(value,{amount:value.totalCashOut,count:value.uniqueTransactionCount});
    const reversalTransactionCount=reporting.reversalCredits.count;
    const activity=BigInt(value.uniqueTransactionCount)+BigInt(reversalTransactionCount);
    if(value.allocationEntryCount!==value.uniqueTransactionCount||activity>BigInt(Number.MAX_SAFE_INTEGER)||
        (CASH_OUT_SUMMARY_REVISION_FIELDS.some(key=>Object.hasOwn(value,key))&&
        (value.reversalTransactionCount!==reversalTransactionCount||value.activityTransactionCount!==Number(activity))))throw new CashOutRevisionReadError();
    return {...reporting,reversalTransactionCount,activityTransactionCount:Number(activity)};
}
