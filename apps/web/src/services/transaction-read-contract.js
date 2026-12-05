import * as ci from './cash-in-read-contract.js';
import * as co from './cash-out-read-contract.js';
export { cashInReportingKeys, readCashInReporting, revisionReadKeys } from './cash-in-read-contract.js';
export { cashOutReportingKeys, readCashOutReporting } from './cash-out-read-contract.js';
export function readRevisionFields(row){return ['CASH_OUT','CASH_OUT_REVERSAL'].includes(row.type)?co.readRevisionFields(row):ci.readRevisionFields(row);}
