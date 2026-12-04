import { ObjectId, BSON } from 'mongodb';
import { distributeAllocationAmount } from '../allocations/allocation-policy-domain.js';
import { reportWait } from '../reports/report-export-budget.js';

export const REVISION_READ_LIMITS = Object.freeze({ records: 1000, rounds: 64, ledgers: 10000, batch: 100, bytes: 10 * 1024 * 1024 });
export const REVISION_FIELDS = Object.freeze({ transactionNo:1,type:1,status:1,amount:1,accountId:1,origin:1,
    transactionAt:1,postedAt:1,description:1,policyId:1,policyVersion:1,postedBy:1,
    reversesTransactionId:1,replacementTransactionId:1,correctionTransactionId:1,operation:1,reason:1 });
const links = ['reversesTransactionId','replacementTransactionId','correctionTransactionId'];
export class CashInRevisionReadError extends Error {
    constructor() { super('Cash In revision data is invalid or exceeds the read budget.'); this.code='REVISION_DATA_INVALID'; }
}
const invalid = () => { throw new CashInRevisionReadError(); };
const id = v => v instanceof ObjectId ? v.toHexString() : invalid();
const equal = (a,b) => id(a)===id(b);
const uint = v => Number.isSafeInteger(v)&&v>=0;
const timestamp = v => v instanceof Date&&Number.isFinite(v.getTime()) ? v.getTime() : invalid();
const isRevision = row => row?.type==='CASH_IN_REVERSAL'||[...links,'operation','reason'].some(key=>Object.hasOwn(row??{},key));
export function validateRevisionLedger(row) {
    id(row.transactionId); const owner = row.allocationId ?? row.accountId; id(owner);
    if(!['IN','OUT'].includes(row.direction)||!Number.isSafeInteger(row.entryNo)||row.entryNo<1||
        !Number.isSafeInteger(row.sequence)||row.sequence<1||!uint(row.amount)||row.amount===0||
        !uint(row.balanceBefore)||!uint(row.balanceAfter)||
        BigInt(row.balanceBefore)+(row.direction==='IN'?1n:-1n)*BigInt(row.amount)!==BigInt(row.balanceAfter)||
        row.sequence===1&&row.balanceBefore!==0)invalid();
}
function assertCashIn(row) {
    if(row?.type!=='CASH_IN'||row.status!=='POSTED'||!uint(row.amount)||row.amount===0||
        !['AUTO','MANUAL'].includes(row.origin)||!Number.isSafeInteger(row.policyVersion)||row.policyVersion<1||
        row.description!=null&&(typeof row.description!=='string'||row.description.length>500))invalid();
    id(row._id);id(row.accountId);id(row.policyId);id(row.postedBy);
    timestamp(row.transactionAt);timestamp(row.postedAt);
    if(['reversesTransactionId','replacementTransactionId','operation','reason'].some(key=>Object.hasOwn(row,key)))invalid();
}

// Complete, bounded connected components. Legacy unrelated Cash In does not need
// additional snapshot/policy fields; every record participating in a revision does.
export function validateCashInRevisionGraph(records, policies=[], physical=[], allocations=[]) {
    if(!Array.isArray(records)||records.length>REVISION_READ_LIMITS.records||!Array.isArray(policies)||
        policies.length>REVISION_READ_LIMITS.records||!Array.isArray(physical)||physical.length>REVISION_READ_LIMITS.ledgers||
        !Array.isArray(allocations)||allocations.length>REVISION_READ_LIMITS.ledgers)invalid();
    const byId=new Map(),compensations=new Map(),children=new Map(),policyMap=new Map();
    for(const row of records){const key=id(row._id);if(byId.has(key))invalid();byId.set(key,row);
        for(const field of links)if(Object.hasOwn(row,field))id(row[field]);
        if(isRevision(row)&&!['CASH_IN','CASH_IN_REVERSAL'].includes(row.type))invalid();
        if(row.reversesTransactionId){const key=id(row.reversesTransactionId);if(compensations.has(key))invalid();compensations.set(key,row);}
        if(row.correctionTransactionId){const key=id(row.correctionTransactionId);if(children.has(key))invalid();children.set(key,row);}
    }
    for(const policy of policies){const key=id(policy._id);if(policyMap.has(key))invalid();policyMap.set(key,policy);}
    const participating=new Set();
    for(const row of records)if(isRevision(row)){
        participating.add(id(row._id));for(const field of links)if(row[field])participating.add(id(row[field]));
    }
    for(const [rows,owner] of [[physical,'accountId'],[allocations,'allocationId']]){
        const sequences=new Set();for(const row of rows){const key=id(row[owner])+':'+row.sequence;
            if(sequences.has(key))invalid();sequences.add(key);}
    }
    const metadata=new Map();
    const get = key => byId.get(id(key))??invalid();
    for(const key of participating){const row=byId.get(key);if(!row)invalid();
        const policy=policyMap.get(id(row.policyId));
        if(!policy||policy.version!==row.policyVersion)invalid();
        if(row.type==='CASH_IN')assertCashIn(row);
        else if(row.type!=='CASH_IN_REVERSAL'||row.status!=='POSTED'||Object.hasOwn(row,'correctionTransactionId'))invalid();
        let distribution;try{distribution=distributeAllocationAmount({policy,amount:row.amount});}catch{invalid();}
        const physicalRows=physical.filter(entry=>equal(entry.transactionId,row._id));
        const allocationRows=allocations.filter(entry=>equal(entry.transactionId,row._id));
        if(physicalRows.length!==1)invalid();
        for(const entry of [...physicalRows,...allocationRows])validateRevisionLedger(entry);
        const expectedDirection=row.type==='CASH_IN'?'IN':'OUT';
        if(!equal(physicalRows[0].accountId,row.accountId)||physicalRows[0].entryNo!==1||
            physicalRows[0].direction!==expectedDirection||physicalRows[0].amount!==row.amount)invalid();
        let expected=distribution.filter(entry=>entry.amount>0);
        if(row.type==='CASH_IN_REVERSAL'){
            const original=get(row.reversesTransactionId);
            expected=allocations.filter(entry=>equal(entry.transactionId,original._id)).sort((a,b)=>a.entryNo-b.entryNo);
        }
        if(expected.length!==allocationRows.length||!expected.length)invalid();
        const seen=new Set();let total=0n;
        expected.forEach((entry,index)=>{
            const matches=allocationRows.filter(stored=>equal(stored.allocationId,entry.allocationId));
            if(matches.length!==1||seen.has(id(entry.allocationId)))invalid();seen.add(id(entry.allocationId));
            const stored=matches[0];
            if(stored.direction!==expectedDirection||stored.transactionType!==row.type||stored.amount!==entry.amount||stored.entryNo!==index+1)invalid();
            total+=BigInt(stored.amount);
        });
        if(total!==BigInt(row.amount))invalid();
        metadata.set(key,{historicalPolicy:{id:policy._id,version:policy.version,name:policy.name}});
    }
    for(const row of records)if(row.type==='CASH_IN_REVERSAL'){
        const original=get(row.reversesTransactionId);assertCashIn(original);
        if(!equal(original.accountId,row.accountId)||!equal(original.policyId,row.policyId)||
            original.policyVersion!==row.policyVersion||original.origin!==row.origin||row.amount!==original.amount||
            timestamp(row.transactionAt)!==timestamp(row.postedAt)||timestamp(row.postedAt)<timestamp(original.postedAt)||
            typeof row.reason!=='string'||!row.reason||row.reason.trim()!==row.reason||row.reason.length>500)invalid();
        id(row.postedBy);
        if(row.operation==='CORRECT_CASH_IN'){
            const child=get(row.replacementTransactionId);assertCashIn(child);
            if(!equal(child.correctionTransactionId,row._id)||!equal(child.accountId,original.accountId)||
                !equal(child.policyId,original.policyId)||child.policyVersion!==original.policyVersion||child.origin!==original.origin||
                (child.description??null)!==(original.description??null)||timestamp(child.transactionAt)!==timestamp(original.transactionAt)||
                timestamp(child.postedAt)!==timestamp(row.postedAt)||!equal(child.postedBy,row.postedBy)||child.amount===original.amount||
                children.get(id(row._id))!==child)invalid();
            for(const [rows,owner] of [[physical,'accountId'],[allocations,'allocationId']]){
                for(const debit of rows.filter(entry=>equal(entry.transactionId,row._id))){
                    const credit=rows.find(entry=>equal(entry.transactionId,child._id)&&equal(entry[owner],debit[owner]));
                    if(credit&&(debit.sequence!==credit.sequence+1||debit.balanceBefore!==credit.balanceAfter))invalid();
                }
            }
        }else if(row.operation!=='REVERSE_CASH_IN'||Object.hasOwn(row,'replacementTransactionId')||children.has(id(row._id)))invalid();
        // A debit must happen after the original owner's persisted credit.
        for(const [rows,owner] of [[physical,'accountId'],[allocations,'allocationId']]){
            for(const debit of rows.filter(entry=>equal(entry.transactionId,row._id))){
                const credit=rows.find(entry=>equal(entry.transactionId,original._id)&&equal(entry[owner],debit[owner]));
                if(!credit||debit.sequence<=credit.sequence)invalid();
            }
        }
    }
    for(const row of records)if(row.correctionTransactionId){
        const reversal=get(row.correctionTransactionId);
        if(reversal.type!=='CASH_IN_REVERSAL'||reversal.operation!=='CORRECT_CASH_IN'||!equal(reversal.replacementTransactionId,row._id))invalid();
    }
    // Iterative cycle detection; no recursion and no unbounded ancestry walk.
    for(const row of records)if(row.type==='CASH_IN'){
        const seen=new Set();let current=row;
        while(current){const key=id(current._id);if(seen.has(key))invalid();seen.add(key);
            const claim=compensations.get(key);current=claim?.replacementTransactionId?get(claim.replacementTransactionId):null;
        }
        const claim=compensations.get(id(row._id));
        if(claim||row.correctionTransactionId)metadata.set(id(row._id),{...metadata.get(id(row._id)),
            resolutionState:claim?(claim.operation==='CORRECT_CASH_IN'?'CORRECTED':'REVERSED'):'NONE',
            ...(claim?{compensationTransactionId:claim._id}:{} )});
    }
    for(const key of participating)metadata.set(key,{...metadata.get(key),[validatedRevision]:true});
    return metadata;
}

async function readRows(cursor,context,cap){
    const result=[];
    try{const iterator=cursor[Symbol.asyncIterator]();while(true){
        const next=await reportWait(context,iterator.next());context?.check();if(next.done)break;
        context?.input(next.value);if(result.length===cap)invalid();result.push(next.value);
    }return result;}
    finally{await cursor.close();}
}
export async function loadCashInRevisionContext({database,session,records,context,includeComponent=false}){
    const seeds=records.filter(row=>row.type==='CASH_IN'||isRevision(row));
    if(!seeds.length)return new Map();
    const options=context?context.options(session):{session,maxTimeMS:5000,signal:AbortSignal.timeout(5000)};
    options.batchSize=25;
    let bytes=0;
    const budget=context??{
        check(){if(options.signal.aborted)invalid();},
        input(row){bytes+=BSON.calculateObjectSize(row);if(bytes>REVISION_READ_LIMITS.bytes)invalid();},
        wait:promise=>promise
    };
    const collection=database.collection('financial_transactions');
    const known=new Map(seeds.map(row=>[id(row._id),row]));
    if(known.size!==seeds.length||known.size>REVISION_READ_LIMITS.records)invalid();
    let frontier=[...known.values()].map(row=>row._id),round=0;
    while(frontier.length){
        if(options.signal?.aborted||++round>REVISION_READ_LIMITS.rounds)invalid();
        const wanted=new Map(frontier.map(value=>[id(value),value]));
        for(const key of [...wanted.keys()]){const row=known.get(key);if(row)for(const field of links)if(Object.hasOwn(row,field))wanted.set(id(row[field]),row[field]);}
        const ids=[...wanted.values()];
        const rows=await readRows(collection.find({$or:[{_id:{$in:ids}},...links.map(field=>({[field]:{$in:ids}}))]},
            {...options,projection:REVISION_FIELDS}).limit(REVISION_READ_LIMITS.records+1),budget,REVISION_READ_LIMITS.records);
        const returned=new Set();frontier=[];
        for(const row of rows){const key=id(row._id);if(returned.has(key))invalid();returned.add(key);
            const previous=known.get(key);if(previous){known.set(key,{...previous,...row});continue;}
            if(known.size===REVISION_READ_LIMITS.records)invalid();known.set(key,row);frontier.push(row._id);
        }
        for(const key of wanted.keys())if(!known.has(key))invalid();
    }
    const related=[...known.values()].filter(isRevision);
    budget.check();
    if(!related.length)return includeComponent?{metadata:new Map(),records:[...known.values()]}:new Map();
    const policyIds=new Map(),participantIds=new Map();
    for(const row of related){participantIds.set(id(row._id),row._id);for(const field of links)if(row[field])participantIds.set(id(row[field]),row[field]);}
    for(const key of participantIds.keys()){const row=known.get(key);if(!row)invalid();policyIds.set(id(row.policyId),row.policyId);}
    const policies=await readRows(database.collection('allocation_policy_versions').find({_id:{$in:[...policyIds.values()]}},
        {...options,projection:{name:1,version:1,entries:1}}).limit(REVISION_READ_LIMITS.records+1),budget,REVISION_READ_LIMITS.records);
    const ledgers=[];
    for(const name of ['physical_account_ledgers','allocation_ledgers']){
        ledgers.push(await readRows(database.collection(name).find({transactionId:{$in:[...participantIds.values()]}},{...options,projection:{transactionId:1,accountId:1,allocationId:1,transactionType:1,entryNo:1,direction:1,amount:1,sequence:1,balanceBefore:1,balanceAfter:1}})
            .limit(REVISION_READ_LIMITS.ledgers+1),budget,REVISION_READ_LIMITS.ledgers));
    }
    if(options.signal?.aborted)invalid();
    const metadata=validateCashInRevisionGraph([...known.values()],policies,...ledgers);
    return includeComponent?{metadata,records:[...known.values()]}:metadata;
}

// Batch stream adaptation keeps the existing monthly/history scans bounded in
// application memory. Components are validated before any row in a batch is used.
export async function* revisionReadRows(rows,options){
    let batch=[];
    async function* flush(){const metadata=await loadCashInRevisionContext({...options,records:batch});
        for(const row of batch)yield {...row,...metadata.get(id(row._id))};}
    for await(const row of rows){batch.push(row);if(batch.length===REVISION_READ_LIMITS.batch){yield* flush();batch=[];}}
    if(batch.length)yield* flush();
}

const validatedRevision = Symbol('validated Cash In revision');
export function assertReadRevisionValidated(row){if(isRevision(row)&&row[validatedRevision]!==true)invalid();}
export function revisionReportFields(row){
    assertReadRevisionValidated(row);
    const result={};
    for(const field of [...links,'compensationTransactionId'])if(row[field]!==undefined)result[field]=id(row[field]);
    for(const field of ['operation','reason','resolutionState'])if(row[field]!==undefined)result[field]=row[field];
    if(Object.keys(result).length){
        result.category=row.type==='CASH_IN_REVERSAL'?'cashInReversal':row.correctionTransactionId?'replacementCredit':'ordinaryCashIn';
    }
    return result;
}
