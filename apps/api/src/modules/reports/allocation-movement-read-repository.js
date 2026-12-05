import { cashInReporting, cashOutReporting } from '@zhr-finance/contracts';
import { REVISION_FIELDS, revisionReadRows, revisionReportFields, validateRevisionLedger } from '../transactions/transaction-revision-read.js';
import {reportSnapshot,reportWait,boundedRead,exportRows,EXPORT_MAX_ROWS} from './report-export-budget.js';
import { ObjectId } from 'mongodb';
import { ALLOCATION_STATUS, TRANSACTION_STATUS } from '@zhr-finance/contracts';
import { parseCashFlowQuery } from './cash-flow-read-repository.js';
import { normalizeCreateAllocationNode } from '../allocations/allocation-domain.js';
import { normalizeAllocationBalanceMovement, applyAllocationBalanceMovement } from '../allocations/allocation-balance-domain.js';

export class AllocationMovementQueryError extends Error {}
export class AllocationMovementDataError extends Error {}
export class AllocationMovementNotFoundError extends Error {}
export class AllocationMovementTargetError extends Error {}
const fail = () => { throw new AllocationMovementDataError('Allocation movement data is invalid.'); };
const id = value => value instanceof ObjectId ? value.toHexString() : fail();
const uint = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.trim().length > 0;
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const number = value => value >= -MAX && value <= MAX ? Number(value) : fail();
const fields = { transactionId:1, allocationId:1, transactionType:1, entryNo:1, direction:1, amount:1, sequence:1, balanceBefore:1, balanceAfter:1 };

export function parseAllocationMovementQuery(query = {}) {
    const bad = () => { throw new AllocationMovementQueryError('Provide allocationId, month YYYY-MM, optional limit (1–100) and a valid cursor.'); };
    if (!query || Object.keys(query).some(key => !['allocationId','month','limit','cursor'].includes(key)) || typeof query.allocationId !== 'string' || !/^[a-fA-F0-9]{24}$/.test(query.allocationId)) bad();
    let period; try { period = parseCashFlowQuery({ month:query.month }); } catch { bad(); }
    if (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9]\d{0,2}$/.test(query.limit) || +query.limit > 100)) bad();
    const allocationId = query.allocationId.toLowerCase();
    let after = null;
    if (query.cursor !== undefined) {
        try {
            if (typeof query.cursor !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(query.cursor)) bad();
            const bytes = Buffer.from(query.cursor,'base64url');
            if (bytes.toString('base64url') !== query.cursor) bad();
            after = JSON.parse(bytes.toString('utf8'));
            if (!after || Object.keys(after).sort().join(',') !== 'allocationId,id,month,postedAt,v' || after.v !== 1 || after.allocationId !== allocationId || after.month !== period.month || typeof after.id !== 'string' || !/^[a-f0-9]{24}$/.test(after.id) || typeof after.postedAt !== 'string' || !Number.isFinite(Date.parse(after.postedAt)) || new Date(after.postedAt).toISOString() !== after.postedAt) bad();
            if (new Date(after.postedAt) < period.periodStart || new Date(after.postedAt) >= period.periodEndExclusive) bad();
        } catch { bad(); }
    }
    return { ...period, allocationId, limit:query.limit === undefined ? 50 : +query.limit, after };
}

// Scan selected-LEAF history without materializing it in application memory.
// Related entries are bounded: one per LEAF/transaction, or exactly two for a reallocation.
export function allocationMovementPipeline(allocationId) {
    const selected = new ObjectId(allocationId);
    const ownerLookup=(field,as)=>({ $lookup:{ from:'allocations',localField:'parent.'+field,foreignField:'_id',
        let:{ type:{ $arrayElemAt:['$parent.type',0] } },pipeline:[
            { $match:{ $expr:{ $eq:['$$type','ALLOCATION_REALLOCATION'] } } },
            { $limit:2 },
            { $project:{ name:1,nodeKind:1,parentId:1,status:1 } }
        ],as } });
    return [
        { $match:{ allocationId:selected } },
        { $lookup:{ from:'financial_transactions', localField:'transactionId', foreignField:'_id', pipeline:[{ $project:{ ...REVISION_FIELDS, transactionNo:1,type:1,status:1,postedAt:1,amount:1,allocationId:1,sourceAllocationId:1,destinationAllocationId:1 } }], as:'parent' } },
        { $lookup:{ from:'allocation_ledgers', localField:'transactionId', foreignField:'transactionId', let:{ type:{ $arrayElemAt:['$parent.type',0] } }, pipeline:[
            { $match:{ $expr:{ $or:[{ $eq:['$allocationId',selected] },{ $eq:['$$type','ALLOCATION_REALLOCATION'] }] } } },
            { $limit:3 }, { $project:fields }
        ], as:'ledgers' } },
        ownerLookup('sourceAllocationId','sourceMetadata'),
        ownerLookup('destinationAllocationId','destinationMetadata'),
        // Keep duplicates visible to strict cardinality/identity checks. A malformed
        // array owner may join several nodes; it must never become a valid scalar ID.
        { $set:{ allocations:{ $concatArrays:['$sourceMetadata','$destinationMetadata'] } } },
        { $unset:['sourceMetadata','destinationMetadata'] },
        { $sort:{ 'parent.postedAt':-1,'parent._id':-1,_id:-1 } },
        { $project:{ parent:1,ledgers:1,allocations:1 } }
    ];
}

// Detect missing mandatory selected-LEAF debits/transfer sides from the parent side.
// Cash In has no persisted per-LEAF entitlement on its parent; absence can mean zero share.
export function allocationMovementMissingPipeline(parsed, cutoff) {
    const selected = new ObjectId(parsed.allocationId);
    return [
        { $match:{ status:'POSTED',postedAt:{ $gte:parsed.periodStart,$lt:new Date(Math.min(parsed.periodEndExclusive.getTime(),cutoff.getTime())) },$or:[
            { type:{$in:['CASH_OUT','CASH_OUT_REVERSAL']},allocationId:selected },
            { type:'ALLOCATION_REALLOCATION',$or:[{ sourceAllocationId:selected },{ destinationAllocationId:selected }] }
        ] } },
        { $lookup:{ from:'allocation_ledgers',localField:'_id',foreignField:'transactionId',pipeline:[{ $match:{ allocationId:selected } },{ $limit:2 },{ $project:{ _id:1 } }],as:'entries' } },
        { $match:{ $expr:{ $ne:[{ $size:'$entries' },1] } } },{ $limit:1 },{ $project:{ _id:1 } }
    ];
}

export function validateAllocationMovementLeaf(allocation, allocationId) {
    if (!allocation || id(allocation._id) !== allocationId || !Object.values(ALLOCATION_STATUS).includes(allocation.status)) fail();
    try { normalizeCreateAllocationNode({ name:allocation.name,nodeKind:allocation.nodeKind,parentId:allocation.parentId }); } catch { fail(); }
    if (allocation.nodeKind === 'GROUP') throw new AllocationMovementTargetError('Select one Allocation LEAF; GROUP movement reports are not supported.');
    return { allocationId,parentId:id(allocation.parentId),name:allocation.name,nodeKind:'LEAF',status:allocation.status };
}

function validateImmediateParent(leaf,parent) {
    if (!parent || id(parent._id) !== id(leaf.parentId) || parent.nodeKind !== 'GROUP' || !Object.values(ALLOCATION_STATUS).includes(parent.status)) fail();
    try { normalizeCreateAllocationNode({ name:parent.name,nodeKind:parent.nodeKind,parentId:parent.parentId }); } catch { fail(); }
}

function validateLedger(row, transaction) {
    if (id(row.transactionId) !== id(transaction._id) || row.transactionType !== transaction.type || !uint(row.sequence) || row.sequence === 0) fail();
    try {
        if(['CASH_IN_REVERSAL','CASH_OUT_REVERSAL'].includes(transaction.type)){
            validateRevisionLedger(row);if(row.direction!==(transaction.type==='CASH_OUT_REVERSAL'?'IN':'OUT'))fail();return;
        }
        const movement = normalizeAllocationBalanceMovement(Object.fromEntries(['allocationId','transactionId','transactionType','entryNo','direction','amount'].map(key => [key,row[key]])));
        // Same persisted-transition validation as AllocationLedgerRepository. ACTIVE here
        // models posting-time eligibility, not a restriction on current read eligibility.
        const expected = applyAllocationBalanceMovement({ movement,currentBalance:{ allocationId:row.allocationId,balance:row.balanceBefore,sequence:row.sequence-1 },node:{ _id:row.allocationId,nodeKind:'LEAF',status:'ACTIVE' } });
        if (expected.balanceAfter !== row.balanceAfter || expected.balanceBefore !== row.balanceBefore || expected.sequence !== row.sequence) fail();
    } catch { fail(); }
}

export function classifyAllocationMovement(transaction, allocationId) {
    const transactionId = id(transaction._id);
    if (!text(transaction.transactionNo) || !Object.values(TRANSACTION_STATUS).includes(transaction.status) || !(transaction.postedAt instanceof Date) || !Number.isFinite(transaction.postedAt.getTime()) || !uint(transaction.amount) || transaction.amount === 0 || !Array.isArray(transaction.ledgers)) fail();
    const reallocation = transaction.type === 'ALLOCATION_REALLOCATION';
    if (!reallocation && !['CASH_IN','CASH_OUT','CASH_IN_REVERSAL','CASH_OUT_REVERSAL'].includes(transaction.type)) fail();
    const selected = transaction.ledgers.filter(row => id(row.allocationId) === allocationId);
    if (selected.length !== 1 || transaction.ledgers.length !== (reallocation ? 2 : 1)) fail();
    const row = selected[0];
    for (const entry of transaction.ledgers) validateLedger(entry,transaction);
    let category, counterpartyAllocationId = null;
    if (reallocation) {
        const source = id(transaction.sourceAllocationId),destination = id(transaction.destinationAllocationId);
        if (source === destination || ![source,destination].includes(allocationId)) fail();
        for (const [owner,direction,entryNo] of [[source,'OUT',1],[destination,'IN',2]]) {
            const matches = transaction.ledgers.filter(entry => id(entry.allocationId) === owner);
            if (matches.length !== 1 || matches[0].direction !== direction || matches[0].entryNo !== entryNo || matches[0].amount !== transaction.amount) fail();
        }
        category = row.direction === 'IN' ? 'reallocationIn' : 'reallocationOut';
        counterpartyAllocationId = allocationId === source ? destination : source;
    } else if (['CASH_OUT','CASH_OUT_REVERSAL'].includes(transaction.type)) {
        if (id(transaction.allocationId) !== allocationId || row.amount !== transaction.amount || row.entryNo !== 1) fail();
        category = transaction.type==='CASH_OUT_REVERSAL'?'reversalCredits':'cashOut';
    } else {
        if (row.amount > transaction.amount) fail();
        category = transaction.type==='CASH_IN_REVERSAL'?'reversalDebits':'cashIn';
    }
    return { category,row:{ ...revisionReportFields(transaction), transactionId,transactionNo:transaction.transactionNo,type:transaction.type,postedAt:transaction.postedAt.toISOString(),direction:row.direction,amount:row.amount,sequence:row.sequence,balanceBefore:row.balanceBefore,balanceAfter:row.balanceAfter,counterpartyAllocationId } };
}

export async function buildAllocationMovementReport({allocation,transactions,parsed,cutoff,snapshotAt}) {
    const metadata = validateAllocationMovementLeaf(allocation,parsed.allocationId);
    const totals = Object.fromEntries(['cashIn','cashOut','reallocationIn','reallocationOut','reversalDebits','reversalCredits'].map(key => [key,{ amount:0n,count:0n }]));
    const rows = []; let previous = null;
    const ordinaryCashIn={amount:0,count:0},replacementCredits={amount:0,count:0},ordinaryCashOut={amount:0,count:0},replacementDebits={amount:0,count:0};
    for await (const transaction of transactions) {
        const {category,row} = classifyAllocationMovement(transaction,parsed.allocationId);
        if (previous && (row.postedAt > previous.postedAt || row.postedAt === previous.postedAt && row.transactionId >= previous.transactionId)) fail();
        previous = row;
        if (transaction.status !== 'POSTED' || transaction.postedAt < parsed.periodStart || transaction.postedAt >= parsed.periodEndExclusive || transaction.postedAt >= cutoff) continue;
        totals[category].amount += BigInt(row.amount); totals[category].count++;
        number(totals[category].amount); number(totals[category].count);
        if(category==='cashIn'){const metric=transaction.correctionTransactionId?replacementCredits:ordinaryCashIn;
            metric.amount=number(BigInt(metric.amount)+BigInt(row.amount));metric.count=number(BigInt(metric.count)+1n);}
        if(category==='cashOut'){const metric=transaction.correctionTransactionId?replacementDebits:ordinaryCashOut;
            metric.amount=number(BigInt(metric.amount)+BigInt(row.amount));metric.count=number(BigInt(metric.count)+1n);}
        if ((!parsed.after || row.postedAt < parsed.after.postedAt || row.postedAt === parsed.after.postedAt && row.transactionId < parsed.after.id) && rows.length <= parsed.limit) rows.push(row);
    }
    let cashIn;try{cashIn=cashInReporting({ordinaryCashIn,replacementCredits,reversalDebits:{amount:number(totals.reversalDebits.amount),count:number(totals.reversalDebits.count)}});}catch{fail();}
    let cashOut;try{cashOut=cashOutReporting({ordinaryCashOut,replacementDebits,reversalCredits:{amount:number(totals.reversalCredits.amount),count:number(totals.reversalCredits.count)}});}catch{fail();}
    const netExternalAllocation = number(BigInt(cashIn.netCashIn)-BigInt(cashOut.netCashOut));
    const netAllocationMovement = number(BigInt(cashIn.netCashIn)+totals.reallocationIn.amount-BigInt(cashOut.netCashOut)-totals.reallocationOut.amount);
    const movementCount = number(Object.values(totals).reduce((sum,row) => sum+row.count,0n));
    const hasMore = rows.length > parsed.limit; if (hasMore) rows.pop(); const last = rows.at(-1);
    return { allocation:metadata,metadataBasis:'current',month:parsed.month,timezone:parsed.timezone,periodStart:parsed.periodStart.toISOString(),periodEndExclusive:parsed.periodEndExclusive.toISOString(),cutoffExclusive:cutoff.toISOString(),snapshotAt,dateBasis:'postedAt',status:'POSTED',
        totals:{ ...Object.fromEntries(Object.entries(totals).map(([key,row]) => [key,{ amount:number(row.amount),count:number(row.count) }])),...cashIn,...cashOut,netExternalAllocation,netAllocationMovement,movementCount,transactionCount:movementCount },rows,
        pagination:{ limit:parsed.limit,hasMore,nextCursor:hasMore ? Buffer.from(JSON.stringify({ v:1,allocationId:parsed.allocationId,month:parsed.month,postedAt:last.postedAt,id:last.transactionId })).toString('base64url') : null } };
}

export class AllocationMovementReadRepository {
    constructor({client,databaseName,now=()=>new Date()}) {
        if (!client || !databaseName) throw new TypeError('MongoDB client and databaseName required.');
        this.client=client; this.now=now; const db=client.db(databaseName); this.database=db;
        this.allocations=db.collection('allocations'); this.transactions=db.collection('financial_transactions'); this.ledgers=db.collection('allocation_ledgers');
    }
    readForExport(query,context) { return this.read(query,context); }
    async read(query,context) {
        const parsed=parseAllocationMovementQuery(query),cutoff=new Date(this.now().getTime()); if (!Number.isFinite(cutoff.getTime())) fail();
        if(context)parsed.limit=EXPORT_MAX_ROWS;
        return reportSnapshot(this.client,context,async session => {
            const options=context?context.options(session):{ session,maxTimeMS:5000 },projection={ name:1,nodeKind:1,parentId:1,status:1 };
            const allocation=await reportWait(context,this.allocations.findOne({ _id:new ObjectId(parsed.allocationId) },{ ...options,projection }));
            if (!allocation) throw new AllocationMovementNotFoundError();
            validateAllocationMovementLeaf(allocation,parsed.allocationId);
            const parent=await reportWait(context,this.allocations.findOne({ _id:allocation.parentId },{ ...options,projection }));
            validateImmediateParent(allocation,parent);
            if (await reportWait(context,this.allocations.findOne({ parentId:allocation._id },{ ...options,projection:{ _id:1 } }))) fail();
            if(context){context.input(allocation);context.input(parent);await boundedRead(this.ledgers.find({allocationId:allocation._id},{...options,projection:{_id:1}}).limit(EXPORT_MAX_ROWS+1),context,EXPORT_MAX_ROWS,false);}
            const probe=this.transactions.aggregate(allocationMovementMissingPipeline(parsed,cutoff),{ ...options,allowDiskUse:false });
            const invalid=context?await boundedRead(probe,context,1):await probe.toArray();
            if(invalid.length)fail();
            const cursor=this.ledgers.aggregate(allocationMovementPipeline(parsed.allocationId),{ ...options,allowDiskUse:false,batchSize:100 });
            let lastOwnerParent=null;
            const validateOwnerParent=async leaf => {
                // Constant retention, local to this transaction callback (also on retry).
                // Reuse immutable snapshot metadata without a growing/request-global map.
                if (id(leaf.parentId) === id(parent._id)) return;
                if (lastOwnerParent && id(leaf.parentId) === id(lastOwnerParent._id)) return;
                const ownerParent=await reportWait(context,this.allocations.findOne({ _id:leaf.parentId },{ ...options,projection }));
                validateImmediateParent(leaf,ownerParent);
                if(context)context.input(ownerParent);
                lastOwnerParent=ownerParent;
            };
            async function* transactions() {
                for await (const envelope of (context?exportRows(cursor,context):cursor)) {
                    if (!Array.isArray(envelope.parent) || envelope.parent.length !== 1) fail();
                    const transaction=envelope.parent[0];
                    if (!transaction || typeof transaction !== 'object' || Array.isArray(transaction)) fail();
                    if (transaction.type === 'ALLOCATION_REALLOCATION') {
                        const source=id(transaction.sourceAllocationId),destination=id(transaction.destinationAllocationId);
                        if(source===destination)fail();
                        if (!Array.isArray(envelope.allocations) || envelope.allocations.length !== 2) fail();
                        for (const owner of [source,destination]) {
                            const matches=envelope.allocations.filter(node => id(node?._id) === owner);
                            if (matches.length !== 1) fail();
                            try { validateAllocationMovementLeaf(matches[0],owner); } catch { fail(); }
                            await validateOwnerParent(matches[0]);
                        }
                    }
                    yield { ...transaction,ledgers:envelope.ledgers };
                }
            }
            try { return await buildAllocationMovementReport({ allocation,transactions:revisionReadRows(transactions(),{database:this.database,session,context}),parsed,cutoff,snapshotAt:this.now().toISOString() }); }
            finally { await cursor.close(); }
        });
    }
}
