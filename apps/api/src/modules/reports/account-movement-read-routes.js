import { publicCashOutReporting, publicCashInReporting, publicMovementRevisionFields } from './transaction-reporting-read.js';
import { USER_ROLE, ACCOUNT_TYPE, ACCOUNT_STATUS } from '@zhr-finance/contracts';
import { parseAccountMovementQuery, AccountMovementQueryError, AccountMovementDataError, AccountMovementNotFoundError } from './account-movement-read-repository.js';
export function publicAccountMovementReport(r) {
    const bad=()=>{throw new AccountMovementDataError();};
    const text=v=>typeof v==='string'&&v.trim()?v:bad();
    const id=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v)?v:bad();
    const integer=v=>Number.isSafeInteger(v)?v:bad();
    const uint=v=>integer(v)>=0?v:bad();
    const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?v:bad();
    const metric=v=>({amount:uint(v.amount),count:uint(v.count)});
    let p;try{p=parseAccountMovementQuery({accountId:r.account.accountId,month:r.month});}catch{bad();}
    if(r.timezone!==p.timezone||r.periodStart!==p.periodStart.toISOString()||r.periodEndExclusive!==p.periodEndExclusive.toISOString()||r.metadataBasis!=='current'||r.dateBasis!=='postedAt'||r.status!=='POSTED'||!Object.values(ACCOUNT_TYPE).includes(r.account.type)||!Object.values(ACCOUNT_STATUS).includes(r.account.status))bad();
    if(!Array.isArray(r.rows)||!Number.isInteger(r.pagination.limit)||r.pagination.limit<1||r.pagination.limit>100||r.rows.length>r.pagination.limit||typeof r.pagination.hasMore!=='boolean'||(r.pagination.hasMore?typeof r.pagination.nextCursor!=='string':r.pagination.nextCursor!==null))bad();
    const cashIn=publicCashInReporting(r.totals,r.totals.externalCashIn),cashOut=publicCashOutReporting(r.totals,r.totals.externalCashOut);
    if(BigInt(integer(r.totals.netExternalMovement))!==BigInt(cashIn.netCashIn)-BigInt(cashOut.netCashOut)||
        BigInt(integer(r.totals.netAccountMovement))!==BigInt(r.totals.netExternalMovement)+BigInt(uint(r.totals.transferIn.amount))-BigInt(uint(r.totals.transferOut.amount))||
        BigInt(uint(r.totals.transactionCount))!==['externalCashIn','externalCashOut','transferIn','transferOut'].reduce((sum,key)=>sum+BigInt(uint(r.totals[key].count)),BigInt(cashIn.reversalDebits.count)+BigInt(cashOut.reversalCredits.count)))bad();
    return {account:{accountId:id(r.account.accountId),code:text(r.account.code),name:text(r.account.name),type:r.account.type,status:r.account.status},metadataBasis:'current',month:r.month,timezone:r.timezone,periodStart:r.periodStart,periodEndExclusive:r.periodEndExclusive,cutoffExclusive:date(r.cutoffExclusive),snapshotAt:date(r.snapshotAt),dateBasis:'postedAt',status:'POSTED',
        totals:{...cashIn,...cashOut,externalCashIn:metric(r.totals.externalCashIn),externalCashOut:metric(r.totals.externalCashOut),transferIn:metric(r.totals.transferIn),transferOut:metric(r.totals.transferOut),netExternalMovement:integer(r.totals.netExternalMovement),netAccountMovement:integer(r.totals.netAccountMovement),transactionCount:uint(r.totals.transactionCount)},
        rows:r.rows.map(row=>{if(!['CASH_IN','CASH_OUT','BOOK_TRANSFER','CASH_IN_REVERSAL','CASH_OUT_REVERSAL'].includes(row.type)||!['IN','OUT'].includes(row.direction))bad();return {...publicMovementRevisionFields(row),transactionId:id(row.transactionId),transactionNo:text(row.transactionNo),type:row.type,postedAt:date(row.postedAt),direction:row.direction,amount:uint(row.amount),sequence:uint(row.sequence),balanceBefore:uint(row.balanceBefore),balanceAfter:uint(row.balanceAfter),counterpartyAccountId:row.counterpartyAccountId===null?null:id(row.counterpartyAccountId)};}),pagination:{limit:r.pagination.limit,hasMore:r.pagination.hasMore,nextCursor:r.pagination.nextCursor}};
}
export async function registerAccountMovementReadRoutes(app,{accountMovements,guards}) {
    app.get('/account-movements',{onRequest:async(_request,reply)=>{reply.header('Cache-Control','no-store');},preHandler:[guards.requireAuth,guards.authorizeRoles(USER_ROLE.ADMIN,USER_ROLE.FINANCE)]},async(request,reply)=>{
        try{parseAccountMovementQuery(request.query);return publicAccountMovementReport(await accountMovements.read(request.query));}
        catch(error){if(error?.code==='REVISION_LIMIT_EXCEEDED')return reply.code(409).send({error:{code:'REVISION_LIMIT_EXCEEDED',message:'Revision read resource limit exceeded.',requestId:request.id}});const validation=error instanceof AccountMovementQueryError,missing=error instanceof AccountMovementNotFoundError;return reply.code(validation?400:missing?404:500).send({error:{code:validation?'VALIDATION_ERROR':missing?'NOT_FOUND':error instanceof AccountMovementDataError||error?.code==='REVISION_DATA_INVALID'?'ACCOUNT_MOVEMENT_DATA_INVALID':'INTERNAL_ERROR',message:validation?error.message:missing?'Physical account not found.':'Account movement report is unavailable.',requestId:request.id}});}
    });
}
