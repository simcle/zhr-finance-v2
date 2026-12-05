// Typed dispatch only. Cash In validation and budgets remain unchanged.
import * as ci from './cash-in-revision-read.js';
import * as co from './cash-out-revision-read.js';
export { validateRevisionLedger, REVISION_READ_LIMITS } from './cash-in-revision-read.js';
export const REVISION_FIELDS=Object.freeze({...ci.REVISION_FIELDS,...co.CASH_OUT_REVISION_FIELDS});
const isCashOut=row=>['CASH_OUT','CASH_OUT_REVERSAL'].includes(row.type);
export async function loadCashInRevisionContext(options){
    const result=new Map(),records=[];
    for(const [loader,seeds] of [[ci.loadCashInRevisionContext,options.records.filter(row=>!isCashOut(row))],
        [co.loadCashOutRevisionContext,options.records.filter(isCashOut)]]){
        if(!seeds.length)continue;const loaded=await loader({...options,records:seeds});
        for(const [key,value] of loaded instanceof Map?loaded:loaded.metadata)result.set(key,value);
        if(options.includeComponent)records.push(...(loaded instanceof Map?seeds:loaded.records));
    }
    return options.includeComponent?{metadata:result,records}:result;
}
export const loadTransactionRevisionContext=loadCashInRevisionContext;
export function assertReadRevisionValidated(row){return isCashOut(row)?co.assertCashOutReadValidated(row):ci.assertReadRevisionValidated(row);}
export function revisionReportFields(row){return isCashOut(row)?co.cashOutRevisionReportFields(row):ci.revisionReportFields(row);}
export async function* revisionReadRows(rows,options){
    let batch=[];async function* flush(){const metadata=await loadTransactionRevisionContext({...options,records:batch});
        for(const row of batch)yield {...row,...metadata.get(row._id.toHexString())};}
    for await(const row of rows){batch.push(row);if(batch.length===ci.REVISION_READ_LIMITS.batch){yield* flush();batch=[];}}
    if(batch.length)yield* flush();
}
