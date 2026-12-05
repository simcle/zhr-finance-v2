import * as ci from './cash-in-reporting-read.js';
import * as co from './cash-out-reporting-read.js';
export { publicCashInReporting, CASH_IN_REPORTING_FIELDS } from './cash-in-reporting-read.js';
export { publicCashOutReporting, CASH_OUT_REPORTING_FIELDS } from './cash-out-reporting-read.js';
export function publicMovementRevisionFields(row){return ['CASH_OUT','CASH_OUT_REVERSAL'].includes(row.type)?co.publicMovementRevisionFields(row):ci.publicMovementRevisionFields(row);}
