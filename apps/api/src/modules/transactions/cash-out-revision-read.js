import { ObjectId, BSON } from 'mongodb';
import { validateRevisionLedger } from './cash-in-revision-read.js';
import { reportWait } from '../reports/report-export-budget.js';

// Component limit, not the CO-02 supplied-evidence limit. 31 corrections and a
// terminal full reversal fit. CO-04 must check the entire prospective component.
export const CASH_OUT_READ_LIMITS=Object.freeze({records:64,rounds:64,batch:100,bytes:10*1024*1024});
export const CASH_OUT_REVISION_FIELDS=Object.freeze({transactionNo:1,type:1,status:1,amount:1,accountId:1,allocationId:1,
    transactionAt:1,postedAt:1,description:1,postedBy:1,origin:1,policyId:1,policyVersion:1,
    reversesTransactionId:1,replacementTransactionId:1,correctionTransactionId:1,operation:1,reason:1});
const links=['reversesTransactionId','replacementTransactionId','correctionTransactionId'];
const marker=Symbol('validated Cash Out revision');
export class CashOutRevisionReadError extends Error {
    constructor(code='REVISION_DATA_INVALID'){super('Cash Out revision data is unavailable.');this.code=code;}
}
const invalid=()=>{throw new CashOutRevisionReadError();};
const limit=()=>{throw new CashOutRevisionReadError('REVISION_LIMIT_EXCEEDED');};
const id=v=>v instanceof ObjectId?v.toHexString():invalid();
const same=(a,b)=>id(a)===id(b);
const time=v=>v instanceof Date&&Number.isFinite(v.getTime())?v.getTime():invalid();
const uint=v=>Number.isSafeInteger(v)&&v>=0;
const related=row=>row.type==='CASH_OUT_REVERSAL'||[...links,'operation','reason'].some(key=>Object.hasOwn(row,key));
function debit(row){
    if(row?.type!=='CASH_OUT'||row.status!=='POSTED'||!uint(row.amount)||!row.amount||
        typeof row.transactionNo!=='string'||!row.transactionNo.trim()||
        row.description!=null&&(typeof row.description!=='string'||row.description.length>500)||
        ['origin','policyId','policyVersion','reversesTransactionId','replacementTransactionId','operation','reason'].some(key=>Object.hasOwn(row,key)))invalid();
    id(row._id);id(row.accountId);id(row.allocationId);id(row.postedBy);time(row.transactionAt);time(row.postedAt);
}
export function validateCashOutRevisionGraph(records,physical=[],allocations=[]){
    if(!Array.isArray(records)||!Array.isArray(physical)||!Array.isArray(allocations))invalid();
    if(records.length>CASH_OUT_READ_LIMITS.records)limit();
    if(physical.length>records.length||allocations.length>records.length)invalid();
    const byId=new Map(),claims=new Map(),children=new Map(),participants=new Set(),metadata=new Map();
    for(const row of records){const key=id(row._id);if(byId.has(key))invalid();byId.set(key,row);
        if(!['CASH_OUT','CASH_OUT_REVERSAL'].includes(row.type))invalid();
        for(const field of links)if(Object.hasOwn(row,field)){participants.add(key);participants.add(id(row[field]));}
        if(related(row))participants.add(key);
        if(row.reversesTransactionId){const target=id(row.reversesTransactionId);if(claims.has(target))invalid();claims.set(target,row);}
        if(row.correctionTransactionId){const target=id(row.correctionTransactionId);if(children.has(target))invalid();children.set(target,row);}
    }
    const get=value=>byId.get(id(value))??invalid();
    const entries=(rows,row,owner)=>{
        const matches=rows.filter(entry=>same(entry.transactionId,row._id));if(matches.length!==1)invalid();
        const entry=matches[0];validateRevisionLedger(entry);
        if(!same(entry[owner],row[owner])||entry.entryNo!==1||entry.amount!==row.amount||
            entry.direction!==(row.type==='CASH_OUT'?'OUT':'IN')||
            owner==='allocationId'&&entry.transactionType!==row.type||
            owner==='accountId'&&entry.transactionType!==undefined&&entry.transactionType!==row.type)invalid();
        return entry;
    };
    for(const [rows,owner] of [[physical,'accountId'],[allocations,'allocationId']]){
        const seen=new Set();for(const entry of rows){if(!byId.has(id(entry.transactionId)))invalid();
            const key=id(entry[owner])+':'+entry.sequence;if(seen.has(key))invalid();seen.add(key);}
    }
    for(const key of participants){const row=byId.get(key);if(!row)invalid();
        if(row.type==='CASH_OUT')debit(row);
        else {
            if(row.status!=='POSTED'||!uint(row.amount)||!row.amount||typeof row.transactionNo!=='string'||!row.transactionNo.trim()||
                ['origin','policyId','policyVersion','correctionTransactionId','compensationTransactionId','resolutionState'].some(field=>Object.hasOwn(row,field))||
                row.description!=null&&(typeof row.description!=='string'||row.description.length>500)||
                typeof row.reason!=='string'||!row.reason||row.reason.trim()!==row.reason||row.reason.length>500)invalid();
            id(row.accountId);id(row.allocationId);id(row.postedBy);
            const source=get(row.reversesTransactionId);debit(source);
            if(!same(source.accountId,row.accountId)||!same(source.allocationId,row.allocationId)||source.amount!==row.amount||
                time(row.transactionAt)!==time(row.postedAt)||time(row.postedAt)<time(source.postedAt))invalid();
            if(row.operation==='CORRECT_CASH_OUT'){
                const child=get(row.replacementTransactionId);debit(child);
                if(!same(child.correctionTransactionId,row._id)||children.get(key)!==child||
                    !same(child.accountId,source.accountId)||!same(child.allocationId,source.allocationId)||
                    (child.description??null)!==(source.description??null)||time(child.transactionAt)!==time(source.transactionAt)||
                    time(child.postedAt)!==time(row.postedAt)||!same(child.postedBy,row.postedBy)||child.amount===source.amount)invalid();
            }else if(row.operation!=='REVERSE_CASH_OUT'||Object.hasOwn(row,'replacementTransactionId')||children.has(key))invalid();
        }
        for(const [rows,owner] of [[physical,'accountId'],[allocations,'allocationId']])entries(rows,row,owner);
        metadata.set(key,{[marker]:true});
    }
    for(const row of records){
        if(row.correctionTransactionId){const reversal=get(row.correctionTransactionId);
            if(reversal.type!=='CASH_OUT_REVERSAL'||reversal.operation!=='CORRECT_CASH_OUT'||!same(reversal.replacementTransactionId,row._id))invalid();}
        if(row.type==='CASH_OUT_REVERSAL'){
            const source=get(row.reversesTransactionId);
            for(const [rows,owner] of [[physical,'accountId'],[allocations,'allocationId']]){
                const credit=entries(rows,row,owner),original=entries(rows,source,owner);
                if(credit.sequence<=original.sequence)invalid();
                if(row.replacementTransactionId){const replacement=entries(rows,get(row.replacementTransactionId),owner);
                    if(replacement.sequence!==credit.sequence+1||replacement.balanceBefore!==credit.balanceAfter)invalid();}
            }
        }
        if(row.type==='CASH_OUT'){
            let current=row;const seen=new Set();while(current){const key=id(current._id);if(seen.has(key))invalid();seen.add(key);
                const claim=claims.get(key);current=claim?.replacementTransactionId?get(claim.replacementTransactionId):null;}
            const claim=claims.get(id(row._id));if(claim||row.correctionTransactionId)metadata.set(id(row._id),{[marker]:true,
                resolutionState:claim?(claim.operation==='CORRECT_CASH_OUT'?'CORRECTED':'REVERSED'):'NONE',
                ...(claim?{compensationTransactionId:claim._id}:{})});
        }
    }
    return metadata;
}
export function assertCashOutReadValidated(row){if((related(row)||row.resolutionState!==undefined||row.compensationTransactionId!==undefined)&&row[marker]!==true)invalid();}
export function cashOutRevisionReportFields(row){
    assertCashOutReadValidated(row);const result={};
    for(const field of [...links,'compensationTransactionId'])if(row[field]!==undefined)result[field]=id(row[field]);
    for(const field of ['operation','reason','resolutionState'])if(row[field]!==undefined)result[field]=row[field];
    if(Object.keys(result).length)result.category=row.type==='CASH_OUT_REVERSAL'?'cashOutReversal':row.correctionTransactionId?'replacementDebit':'ordinaryCashOut';
    return result;
}
export async function loadCashOutRevisionContext({database,session,records,context,includeComponent=false}){
    if(records.length>CASH_OUT_READ_LIMITS.batch)limit();
    if(new Set(records.map(row=>id(row._id))).size!==records.length)invalid();
    const options=context?context.options(session):{session,maxTimeMS:5000,signal:AbortSignal.timeout(5000)};
    options.batchSize=25;let bytes=0;
    const budget=context??{check(){if(options.signal.aborted)limit();},input(row){bytes+=BSON.calculateObjectSize(row);if(bytes>CASH_OUT_READ_LIMITS.bytes)limit();},wait:p=>p};
    async function read(collection,query,cap,projection){const cursor=database.collection(collection).find(query,{...options,projection}).limit(cap+1);const result=[];
        try{const it=cursor[Symbol.asyncIterator]();while(true){const next=await reportWait(budget,it.next());budget.check();if(next.done)break;
            budget.input(next.value);if(result.length===cap)limit();result.push(next.value);}return result;}finally{await cursor.close();}}
    // Independent components do not share a chain-length cap. The batch still
    // shares its byte/deadline budget; failure rejects the whole response.
    const all=new Map(),metadata=new Map();
    for(const seed of records){const seedKey=id(seed._id);if(all.has(seedKey))continue;
        const known=new Map([[seedKey,seed]]);let frontier=[seed._id],round=0;
        while(frontier.length){if(++round>CASH_OUT_READ_LIMITS.rounds)limit();budget.check();
            const wanted=new Map(frontier.map(value=>[id(value),value]));for(const value of frontier){const row=known.get(id(value));
                for(const field of links)if(Object.hasOwn(row,field))wanted.set(id(row[field]),row[field]);}
            const ids=[...wanted.values()],rows=await read('financial_transactions',{$or:[{_id:{$in:ids}},...links.map(field=>({[field]:{$in:ids}}))]},CASH_OUT_READ_LIMITS.records,CASH_OUT_REVISION_FIELDS);
            const returned=new Set();frontier=[];
            for(const row of rows){const key=id(row._id);if(returned.has(key))invalid();returned.add(key);
                if(!['CASH_OUT','CASH_OUT_REVERSAL'].includes(row.type))invalid();
                if(!known.has(key))frontier.push(row._id);known.set(key,{...known.get(key),...row});if(known.size>CASH_OUT_READ_LIMITS.records)limit();}
            for(const key of wanted.keys())if(!known.has(key)||!returned.has(key))invalid();
        }
        const component=[...known.values()];
        if(component.some(related)){
            const ids=component.map(row=>row._id),ledgers=[];
            for(const name of ['physical_account_ledgers','allocation_ledgers'])ledgers.push(await read(name,{transactionId:{$in:ids}},component.length+1,{transactionId:1,accountId:1,allocationId:1,transactionType:1,entryNo:1,direction:1,amount:1,sequence:1,balanceBefore:1,balanceAfter:1}));
            for(const [key,value] of validateCashOutRevisionGraph(component,...ledgers))metadata.set(key,value);
        }
        for(const row of component)all.set(id(row._id),row);
    }
    return includeComponent?{metadata,records:[...all.values()]}:metadata;
}
