import { CASH_OUT_REPORTING_FIELDS, validateCashOutReporting } from '@zhr-finance/contracts';
import { ApiError } from './api.js';
const invalid=()=>{throw new ApiError(502,'INVALID_RESPONSE','Respons revisi Cash Out tidak valid.');};
const id=value=>typeof value==='string'&&/^[a-f0-9]{24}$/.test(value);
export const cashOutReportingKeys=value=>CASH_OUT_REPORTING_FIELDS.filter(key=>Object.hasOwn(value,key));
export function readCashOutReporting(value,legacyGross){try{return validateCashOutReporting(value,legacyGross);}catch{invalid();}}
export const revisionReadKeys=Object.freeze(['reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId','resolutionState','operation','reason','postedBy','historicalPolicy','category']);
export function readRevisionFields(record){
    const result={};
    for(const field of ['reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId']){
        if(record[field]!==undefined){if(!id(record[field]))invalid();result[field]=record[field];}
    }
    if(record.resolutionState!==undefined){if(record.type!=='CASH_OUT'||!['NONE','REVERSED','CORRECTED'].includes(record.resolutionState))invalid();result.resolutionState=record.resolutionState;}
    if(record.operation!==undefined){if(record.type!=='CASH_OUT_REVERSAL'||!['REVERSE_CASH_OUT','CORRECT_CASH_OUT'].includes(record.operation))invalid();result.operation=record.operation;}
    if(record.reason!==undefined){if(record.type!=='CASH_OUT_REVERSAL'||typeof record.reason!=='string'||record.reason.trim()!==record.reason||!record.reason||record.reason.length>500)invalid();result.reason=record.reason;}
    if(Object.keys(result).length&&record.postedBy!==undefined){if(!id(record.postedBy))invalid();result.postedBy=record.postedBy;}
    if(record.historicalPolicy!==undefined)invalid();
    if(record.category!==undefined){if(!['ordinaryCashOut','replacementDebit','cashOutReversal'].includes(record.category)||record.category==='ordinaryCashOut'&&record.type!=='CASH_OUT'||record.category==='cashOutReversal'&&record.type!=='CASH_OUT_REVERSAL'||record.category==='replacementDebit'&&(!record.correctionTransactionId||record.type!=='CASH_OUT'))invalid();result.category=record.category;}
    if(record.type==='CASH_OUT_REVERSAL'&&(record.id!==undefined&&!result.postedBy||record.direction!==undefined&&record.category!=='cashOutReversal'||record.status!==undefined&&record.status!=='POSTED'||record.transactionAt!==undefined&&record.transactionAt!==record.postedAt||!result.reversesTransactionId||!result.operation||!result.reason||result.correctionTransactionId||
        (result.operation==='CORRECT_CASH_OUT')!==!!result.replacementTransactionId||record.direction!==undefined&&record.direction!=='IN'))invalid();
    if(record.type!=='CASH_OUT_REVERSAL'&&(result.reversesTransactionId||result.replacementTransactionId||result.reason||result.operation))invalid();
    if(record.direction!==undefined&&record.correctionTransactionId&&(record.type!=='CASH_OUT'||record.category!=='replacementDebit'))invalid();
    return result;
}

export const cashOutSummaryRevisionKeys=value=>[...cashOutReportingKeys(value),...['reversalTransactionCount','activityTransactionCount'].filter(key=>Object.hasOwn(value,key))];
export function readCashOutSummaryMetrics(value){
    const reporting=readCashOutReporting(value,{amount:value.totalCashOut,count:value.uniqueTransactionCount});
    const activity=BigInt(value.uniqueTransactionCount)+BigInt(reporting.reversalCredits.count);
    if(value.uniqueTransactionCount!==value.allocationEntryCount||activity>BigInt(Number.MAX_SAFE_INTEGER)||
        (cashOutSummaryRevisionKeys(value).length&&(value.reversalTransactionCount!==reporting.reversalCredits.count||value.activityTransactionCount!==Number(activity))))invalid();
    return {...reporting,reversalTransactionCount:reporting.reversalCredits.count,activityTransactionCount:Number(activity)};
}
