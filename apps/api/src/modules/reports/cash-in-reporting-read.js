import { CashInRevisionReadError } from '../transactions/cash-in-revision-read.js';
import { validateCashInReporting, CASH_IN_REPORTING_FIELDS } from '@zhr-finance/contracts';
export function publicCashInReporting(value,legacyGross){try{return validateCashInReporting(value,legacyGross);}catch{throw new CashInRevisionReadError();}}
export function publicMovementRevisionFields(row){
    const result={};
    for(const field of ['reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId']){
        if(row[field]!==undefined){if(typeof row[field]!=='string'||!/^[a-f0-9]{24}$/.test(row[field]))throw new TypeError('Invalid revision link');result[field]=row[field];}
    }
    if(row.category!==undefined){if(!['ordinaryCashIn','replacementCredit','cashInReversal'].includes(row.category)||
        row.category==='ordinaryCashIn'&&row.type!=='CASH_IN'||row.category==='cashInReversal'&&row.type!=='CASH_IN_REVERSAL'||row.category==='replacementCredit'&&(!row.correctionTransactionId||row.type!=='CASH_IN'))throw new TypeError('Invalid movement category');result.category=row.category;}
    if(row.resolutionState!==undefined){if(!['NONE','REVERSED','CORRECTED'].includes(row.resolutionState)||row.type!=='CASH_IN')throw new TypeError('Invalid resolution state');result.resolutionState=row.resolutionState;}
    if(row.operation!==undefined){if(!['REVERSE_CASH_IN','CORRECT_CASH_IN'].includes(row.operation)||row.type!=='CASH_IN_REVERSAL')throw new TypeError('Invalid revision operation');result.operation=row.operation;}
    if(row.reason!==undefined){if(typeof row.reason!=='string'||row.reason.trim()!==row.reason||!row.reason||row.reason.length>500||row.type!=='CASH_IN_REVERSAL')throw new TypeError('Invalid revision reason');result.reason=row.reason;}
    if(row.type==='CASH_IN_REVERSAL'&&(!row.reversesTransactionId||!row.operation||!row.reason||row.direction!=='OUT'||row.category!=='cashInReversal'||row.correctionTransactionId||(row.operation==='CORRECT_CASH_IN')!==!!row.replacementTransactionId))throw new TypeError('Incomplete reversal movement');
    if(row.correctionTransactionId&&(row.type!=='CASH_IN'||row.category!=='replacementCredit'))throw new TypeError('Invalid replacement movement');
    return result;
}
export { CASH_IN_REPORTING_FIELDS };
