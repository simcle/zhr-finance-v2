import { CASH_IN_REPORTING_FIELDS, validateCashInReporting } from '@zhr-finance/contracts';
import { ApiError } from './api.js';
const invalid=()=>{throw new ApiError(502,'INVALID_RESPONSE','Respons revisi Cash In tidak valid.');};
const id=value=>typeof value==='string'&&/^[a-f0-9]{24}$/.test(value);
export const cashInReportingKeys=value=>CASH_IN_REPORTING_FIELDS.filter(key=>Object.hasOwn(value,key));
export function readCashInReporting(value,legacyGross){try{return validateCashInReporting(value,legacyGross);}catch{invalid();}}
export const revisionReadKeys=Object.freeze(['reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId','resolutionState','operation','reason','postedBy','historicalPolicy','category']);
export function readRevisionFields(record){
    const result={};
    for(const field of ['reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId']){
        if(record[field]!==undefined){if(!id(record[field]))invalid();result[field]=record[field];}
    }
    if(record.resolutionState!==undefined){if(record.type!=='CASH_IN'||!['NONE','REVERSED','CORRECTED'].includes(record.resolutionState))invalid();result.resolutionState=record.resolutionState;}
    if(record.operation!==undefined){if(record.type!=='CASH_IN_REVERSAL'||!['REVERSE_CASH_IN','CORRECT_CASH_IN'].includes(record.operation))invalid();result.operation=record.operation;}
    if(record.reason!==undefined){if(record.type!=='CASH_IN_REVERSAL'||typeof record.reason!=='string'||record.reason.trim()!==record.reason||!record.reason||record.reason.length>500)invalid();result.reason=record.reason;}
    if(Object.keys(result).length&&record.postedBy!==undefined){if(!id(record.postedBy))invalid();result.postedBy=record.postedBy;}
    if(record.historicalPolicy!==undefined){const policy=record.historicalPolicy;
        if(!policy||Object.keys(policy).sort().join(',')!=='id,name,version'||!id(policy.id)||typeof policy.name!=='string'||!policy.name.trim()||!Number.isSafeInteger(policy.version)||policy.version<1||record.policyId!==undefined&&policy.id!==record.policyId||record.policyVersion!==undefined&&policy.version!==record.policyVersion)invalid();
        result.historicalPolicy={id:policy.id,name:policy.name,version:policy.version};
    }
    if(record.category!==undefined){if(!['ordinaryCashIn','replacementCredit','cashInReversal'].includes(record.category)||record.category==='ordinaryCashIn'&&record.type!=='CASH_IN'||record.category==='cashInReversal'&&record.type!=='CASH_IN_REVERSAL'||record.category==='replacementCredit'&&(!record.correctionTransactionId||record.type!=='CASH_IN'))invalid();result.category=record.category;}
    if(record.type==='CASH_IN_REVERSAL'&&(record.id!==undefined&&!result.postedBy||record.direction!==undefined&&record.category!=='cashInReversal'||record.status!==undefined&&record.status!=='POSTED'||record.transactionAt!==undefined&&record.transactionAt!==record.postedAt||!result.reversesTransactionId||!result.operation||!result.reason||result.correctionTransactionId||
        (result.operation==='CORRECT_CASH_IN')!==!!result.replacementTransactionId||record.direction!==undefined&&record.direction!=='OUT'))invalid();
    if(record.type!=='CASH_IN_REVERSAL'&&(result.reversesTransactionId||result.replacementTransactionId||result.reason||result.operation))invalid();
    if(record.direction!==undefined&&record.correctionTransactionId&&(record.type!=='CASH_IN'||record.category!=='replacementCredit'))invalid();
    return result;
}
