import { cashInReporting, cashOutReporting } from '@zhr-finance/contracts';
import { REVISION_FIELDS, revisionReadRows, revisionReportFields } from '../transactions/transaction-revision-read.js';
import {reportSnapshot,reportWait,boundedRead,exportRows,EXPORT_MAX_ROWS} from './report-export-budget.js';
import { ObjectId } from 'mongodb';
import { ACCOUNT_TYPE, ACCOUNT_STATUS } from '@zhr-finance/contracts';
import { parseCashFlowQuery } from './cash-flow-read-repository.js';
export class AccountMovementQueryError extends Error {}
export class AccountMovementDataError extends Error {}
export class AccountMovementNotFoundError extends Error {}
const fail = () => { throw new AccountMovementDataError('Account movement data is invalid.'); };
const id = value => value instanceof ObjectId ? value.toHexString() : fail();
const uint = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.trim().length > 0;
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const number = value => value >= -MAX && value <= MAX ? Number(value) : fail();
export function parseAccountMovementQuery(query = {}) {
    const bad = () => { throw new AccountMovementQueryError('Provide accountId, month YYYY-MM, optional limit (1–100) and a valid cursor.'); };
    if (!query || Object.keys(query).some(key => !['accountId','month','limit','cursor'].includes(key)) || typeof query.accountId !== 'string' || !/^[a-fA-F0-9]{24}$/.test(query.accountId)) bad();
    let period; try { period = parseCashFlowQuery({month:query.month}); } catch { bad(); }
    if (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9]\d{0,2}$/.test(query.limit) || +query.limit > 100)) bad();
    const accountId = query.accountId.toLowerCase();
    let after = null;
    if (query.cursor !== undefined) {
        try {
            if (typeof query.cursor !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(query.cursor)) bad();
            const bytes=Buffer.from(query.cursor,'base64url'); if(bytes.toString('base64url')!==query.cursor)bad();
            after=JSON.parse(bytes.toString('utf8'));
            if (!after || Object.keys(after).sort().join(',')!=='accountId,id,month,postedAt,v' || after.v!==1 || after.accountId!==accountId || after.month!==period.month || typeof after.id!=='string' || !/^[a-f0-9]{24}$/.test(after.id) || typeof after.postedAt!=='string' || !Number.isFinite(Date.parse(after.postedAt)) || new Date(after.postedAt).toISOString()!==after.postedAt) bad();
            if(new Date(after.postedAt)<period.periodStart || new Date(after.postedAt)>=period.periodEndExclusive)bad();
        } catch { bad(); }
    }
    return { ...period, accountId, limit:query.limit===undefined?50:+query.limit, after };
}
export function accountMovementPipeline(parsed, cutoff) {
    const accountId=new ObjectId(parsed.accountId);
    return [
        {$match:{status:'POSTED',postedAt:{$gte:parsed.periodStart,$lt:new Date(Math.min(parsed.periodEndExclusive.getTime(),cutoff.getTime()))},$or:[{accountId},{sourceAccountId:accountId},{destinationAccountId:accountId}]}},
        {$sort:{postedAt:-1,_id:-1}},
        {$project:{...REVISION_FIELDS,transactionNo:1,type:1,status:1,postedAt:1,amount:1,accountId:1,sourceAccountId:1,destinationAccountId:1}},
        {$lookup:{from:'physical_account_ledgers',localField:'_id',foreignField:'transactionId',pipeline:[{$limit:3},{$project:{transactionId:1,accountId:1,entryNo:1,direction:1,amount:1,sequence:1,balanceBefore:1,balanceAfter:1}}],as:'ledgers'}}
    ];
}
// This separate database-side integrity probe scans selected-account ledger identities,
// but returns at most one invalid row, never materializing historical ledger data.
export function accountMovementIntegrityPipeline(accountId) {
    return [{$match:{accountId:new ObjectId(accountId)}},
        {$lookup:{from:'financial_transactions',localField:'transactionId',foreignField:'_id',pipeline:[{$project:{accountId:1,sourceAccountId:1,destinationAccountId:1,type:1,postedAt:1}}],as:'parent'}},
        {$match:{$expr:{$or:[{$ne:[{$size:'$parent'},1]},{$ne:[{$type:{$arrayElemAt:['$parent.postedAt',0]}},'date']},{$not:[{$in:['$accountId',[{$arrayElemAt:['$parent.accountId',0]},{$arrayElemAt:['$parent.sourceAccountId',0]},{$arrayElemAt:['$parent.destinationAccountId',0]}]]}]},{$not:[{$in:[{$arrayElemAt:['$parent.type',0]},['CASH_IN','CASH_OUT','BOOK_TRANSFER','CASH_IN_REVERSAL','CASH_OUT_REVERSAL']]}]}]}}},{$limit:1},{$project:{_id:1}}];
}
export function classifyAccountMovement(transaction, accountId) {
    const transactionId=id(transaction._id);
    if (!text(transaction.transactionNo) || transaction.status!=='POSTED' || !(transaction.postedAt instanceof Date) || !Number.isFinite(transaction.postedAt.getTime()) || !uint(transaction.amount) || transaction.amount===0 || !Array.isArray(transaction.ledgers)) fail();
    const transfer=transaction.type==='BOOK_TRANSFER';
    if (!transfer && !['CASH_IN','CASH_OUT','CASH_IN_REVERSAL','CASH_OUT_REVERSAL'].includes(transaction.type)) fail();
    const source=transfer?id(transaction.sourceAccountId):id(transaction.accountId);
    const destination=transfer?id(transaction.destinationAccountId):null;
    if (transfer && source===destination || ![source,destination].includes(accountId) || transaction.ledgers.length!==(transfer?2:1)) fail();
    const expected=transfer?[[source,'OUT',1],[destination,'IN',2]]:[[source,['CASH_IN','CASH_OUT_REVERSAL'].includes(transaction.type)?'IN':'OUT',1]];
    let selected;
    for(const [owner,direction,entryNo] of expected){
        const entries=transaction.ledgers.filter(row=>id(row.accountId)===owner);
        if(entries.length!==1)fail(); const row=entries[0];
        if(id(row.transactionId)!==transactionId || row.direction!==direction || row.entryNo!==entryNo || row.amount!==transaction.amount || !uint(row.sequence) || row.sequence===0 || !uint(row.balanceBefore) || !uint(row.balanceAfter) || BigInt(row.balanceBefore)+(direction==='IN'?1n:-1n)*BigInt(row.amount)!==BigInt(row.balanceAfter))fail();
        if(owner===accountId)selected=row;
    }
    const category=transfer?(selected.direction==='IN'?'transferIn':'transferOut'):(transaction.type==='CASH_IN'?'externalCashIn':transaction.type==='CASH_IN_REVERSAL'?'reversalDebits':transaction.type==='CASH_OUT_REVERSAL'?'reversalCredits':'externalCashOut');
    return {category,row:{...revisionReportFields(transaction),transactionId,transactionNo:transaction.transactionNo,type:transaction.type,postedAt:transaction.postedAt.toISOString(),direction:selected.direction,amount:selected.amount,sequence:selected.sequence,balanceBefore:selected.balanceBefore,balanceAfter:selected.balanceAfter,counterpartyAccountId:transfer?(source===accountId?destination:source):null}};
}
export async function buildAccountMovementReport({account,transactions,parsed,cutoff,snapshotAt}) {
    if(id(account._id)!==parsed.accountId || !text(account.code) || !text(account.name) || !Object.values(ACCOUNT_TYPE).includes(account.type) || !Object.values(ACCOUNT_STATUS).includes(account.status))fail();
    const totals=Object.fromEntries(['externalCashIn','externalCashOut','transferIn','transferOut','reversalDebits','reversalCredits'].map(key=>[key,{amount:0n,count:0n}]));
    const rows=[]; let previous=null;
    const ordinaryCashIn={amount:0,count:0},replacementCredits={amount:0,count:0},ordinaryCashOut={amount:0,count:0},replacementDebits={amount:0,count:0};
    for await (const transaction of transactions) {
        if(transaction.postedAt<parsed.periodStart || transaction.postedAt>=parsed.periodEndExclusive || transaction.postedAt>=cutoff)fail();
        const {category,row}=classifyAccountMovement(transaction,parsed.accountId);
        if(previous && (row.postedAt>previous.postedAt || row.postedAt===previous.postedAt && row.transactionId>=previous.transactionId))fail();
        previous=row;
        totals[category].amount+=BigInt(row.amount);totals[category].count++;
        number(totals[category].amount);number(totals[category].count);
        if(category==='externalCashIn'){const metric=transaction.correctionTransactionId?replacementCredits:ordinaryCashIn;
            metric.amount=number(BigInt(metric.amount)+BigInt(row.amount));metric.count=number(BigInt(metric.count)+1n);}
        if(category==='externalCashOut'){const metric=transaction.correctionTransactionId?replacementDebits:ordinaryCashOut;
            metric.amount=number(BigInt(metric.amount)+BigInt(row.amount));metric.count=number(BigInt(metric.count)+1n);}
        if((!parsed.after || row.postedAt<parsed.after.postedAt || row.postedAt===parsed.after.postedAt && row.transactionId<parsed.after.id) && rows.length<=parsed.limit)rows.push(row);
    }
    let cashIn;try{cashIn=cashInReporting({ordinaryCashIn,replacementCredits,reversalDebits:{amount:number(totals.reversalDebits.amount),count:number(totals.reversalDebits.count)}});}catch{fail();}
    let cashOut;try{cashOut=cashOutReporting({ordinaryCashOut,replacementDebits,reversalCredits:{amount:number(totals.reversalCredits.amount),count:number(totals.reversalCredits.count)}});}catch{fail();}
    const netExternalMovement=number(BigInt(cashIn.netCashIn)-BigInt(cashOut.netCashOut));
    const netAccountMovement=number(BigInt(cashIn.netCashIn)+totals.transferIn.amount-BigInt(cashOut.netCashOut)-totals.transferOut.amount);
    const transactionCount=number(Object.values(totals).reduce((sum,r)=>sum+r.count,0n));
    const hasMore=rows.length>parsed.limit;if(hasMore)rows.pop();const last=rows.at(-1);
    return {account:{accountId:parsed.accountId,code:account.code,name:account.name,type:account.type,status:account.status},metadataBasis:'current',month:parsed.month,timezone:parsed.timezone,periodStart:parsed.periodStart.toISOString(),periodEndExclusive:parsed.periodEndExclusive.toISOString(),cutoffExclusive:cutoff.toISOString(),snapshotAt,dateBasis:'postedAt',status:'POSTED',
        totals:{...Object.fromEntries(Object.entries(totals).map(([key,r])=>[key,{amount:number(r.amount),count:number(r.count)}])),...cashIn,...cashOut,netExternalMovement,netAccountMovement,transactionCount},rows,pagination:{limit:parsed.limit,hasMore,nextCursor:hasMore?Buffer.from(JSON.stringify({v:1,accountId:parsed.accountId,month:parsed.month,postedAt:last.postedAt,id:last.transactionId})).toString('base64url'):null}};
}
export class AccountMovementReadRepository {
    constructor({client,databaseName,now=()=>new Date()}) {
        if(!client||!databaseName)throw new TypeError('MongoDB client and databaseName required.');
        this.client=client;this.now=now;const db=client.db(databaseName);this.database=db;
        this.accounts=db.collection('physical_accounts');this.transactions=db.collection('financial_transactions');this.ledgers=db.collection('physical_account_ledgers');
    }
    readForExport(query,context) { return this.read(query,context); }
    async read(query,context) {
        const parsed=parseAccountMovementQuery(query),cutoff=new Date(this.now().getTime());if(!Number.isFinite(cutoff.getTime()))fail();
        if(context)parsed.limit=EXPORT_MAX_ROWS;
        return reportSnapshot(this.client,context,async session=>{
            const options=context?context.options(session):{session,maxTimeMS:5000};
            const account=await reportWait(context,this.accounts.findOne({_id:new ObjectId(parsed.accountId)},{...options,projection:{code:1,name:1,type:1,status:1}}));
            if(!account)throw new AccountMovementNotFoundError();
            if(context){context.input(account);await boundedRead(this.ledgers.find({accountId:new ObjectId(parsed.accountId)},{...options,projection:{_id:1}}).limit(EXPORT_MAX_ROWS+1),context,EXPORT_MAX_ROWS,false);}
            const probe=this.ledgers.aggregate(accountMovementIntegrityPipeline(parsed.accountId),{...options,allowDiskUse:false});
            const invalid=context?await boundedRead(probe,context,1):await probe.toArray();
            if(invalid.length)fail();
            const cursor=this.transactions.aggregate(accountMovementPipeline(parsed,cutoff),{...options,allowDiskUse:false,batchSize:100});
            try{return await buildAccountMovementReport({account,transactions:revisionReadRows(context?exportRows(cursor,context):cursor,{database:this.database,session,context}),parsed,cutoff,snapshotAt:this.now().toISOString()});}finally{await cursor.close();}
        });
    }
}
