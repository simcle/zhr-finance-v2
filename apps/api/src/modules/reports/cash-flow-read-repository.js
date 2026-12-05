import { cashInReporting, cashOutReporting } from '@zhr-finance/contracts';
import { REVISION_FIELDS, revisionReadRows } from '../transactions/transaction-revision-read.js';
import {reportSnapshot,boundedRead,exportRows} from './report-export-budget.js';
import { Decimal128 } from 'mongodb';
import { parseDashboardQuery } from '../dashboard/dashboard-read-repository.js';

export class CashFlowQueryError extends Error {}
export class CashFlowDataError extends Error {}
const TYPES = ['CASH_IN', 'CASH_OUT', 'BOOK_TRANSFER', 'ALLOCATION_REALLOCATION', 'CASH_IN_REPLACEMENT', 'CASH_IN_REVERSAL','CASH_OUT_REPLACEMENT','CASH_OUT_REVERSAL'];
const KEYS = ['cashIn', 'cashOut', 'bookTransfer', 'allocationReallocation', 'replacementCredits', 'reversalDebits','replacementDebits','reversalCredits'];
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const invalid = () => { throw new CashFlowDataError('Cash flow data is invalid.'); };
export function parseCashFlowQuery(query = {}) {
    if (!query || typeof query !== 'object' || Array.isArray(query) || typeof query.month !== 'string') throw new CashFlowQueryError('month is required as YYYY-MM.');
    try { return parseDashboardQuery(query); }
    catch { throw new CashFlowQueryError('Provide month only, as YYYY-MM, between 1000-01 and 9998-12.'); }
}

// Eight financial buckets plus one fail-closed invalid-type bucket per day.
export function cashFlowPipeline(period, cutoff) {
    const numeric = { $isNumber: '$amount' };
    const valid = { $cond: [numeric, { $and: [
        { $gt: ['$amount', 0] }, { $lte: ['$amount', Number.MAX_SAFE_INTEGER] },
        { $eq: ['$amount', { $trunc: '$amount' }] }
    ] }, false] };
    return [
        { $match: { status: 'POSTED', postedAt: { $gte: period.periodStart, $lt: new Date(Math.min(period.periodEndExclusive.getTime(), cutoff.getTime())) } } },
        { $group: {
            _id: { date: { $dateToString: { date: '$postedAt', format: '%Y-%m-%d', timezone: '+07:00' } },
                type: { $cond: [{ $in: ['$type', TYPES.filter(type=>!['CASH_IN_REPLACEMENT','CASH_OUT_REPLACEMENT'].includes(type))] }, { $cond: [{ $and: [{ $eq: ['$type','CASH_IN'] },{ $ne: [{ $type:'$correctionTransactionId' },'missing'] }] },'CASH_IN_REPLACEMENT',{$cond:[{$and:[{$eq:['$type','CASH_OUT']},{$ne:[{$type:'$correctionTransactionId'},'missing']}]},'CASH_OUT_REPLACEMENT','$type']}] }, 'INVALID'] } },
            // Convert validated integer values through int64 before Decimal128:
            // direct double -> decimal conversion can lose significant digits.
            amount: { $sum: { $convert: { input: { $convert: { input: '$amount', to: 'long', onError: 0, onNull: 0 } }, to: 'decimal' } } },
            count: { $sum: Decimal128.fromString('1') },
            invalid: { $sum: { $cond: [valid, 0, 1] } }
        } },
        { $sort: { '_id.date': 1, '_id.type': 1 } }
    ];
}
function exact(value) {
    if (!(value instanceof Decimal128) || !/^\d+$/.test(value.toString())) invalid();
    const integer = BigInt(value.toString());
    if (integer > MAX) invalid();
    return Number(integer);
}
function add(a, b) { if (a > Number.MAX_SAFE_INTEGER - b) invalid(); return a + b; }
const metric = () => ({ amount: 0, count: 0 });
export function buildCashFlow(rows, period, cutoff) {
    if (!Array.isArray(rows) || rows.length > 279) invalid();
    const daily = [], byDate = new Map();
    for (let at = period.periodStart.getTime(); at < period.periodEndExclusive.getTime(); at += 86400000) {
        const date = new Date(at + 7 * 3600000).toISOString().slice(0, 10);
        const row = { date, cashIn: metric(), cashOut: metric(), replacementCredits: metric(), reversalDebits: metric(), replacementDebits:metric(),reversalCredits:metric(), netExternalMovement: 0 };
        daily.push(row); byDate.set(date, row);
    }
    const totals = Object.fromEntries(KEYS.map(key => [key, metric()]));
    const seen = new Set();
    for (const row of rows) {
        const index = TYPES.indexOf(row?._id?.type), date = row?._id?.date;
        if (index < 0 || !byDate.has(date) || row.invalid !== 0 || seen.has(`${date}:${index}`)) invalid();
        seen.add(`${date}:${index}`);
        const amount = exact(row.amount), count = exact(row.count);
        if (count === 0 || amount === 0) invalid();
        const key = KEYS[index];
        totals[key].amount = add(totals[key].amount, amount); totals[key].count = add(totals[key].count, count);
        if ([0,1,4,5,6,7].includes(index)) byDate.get(date)[key] = { amount, count };
    }
    totals.transactionCount = KEYS.reduce((count, key) => add(count, totals[key].count), 0);
    try { Object.assign(totals,cashInReporting({ordinaryCashIn:totals.cashIn,replacementCredits:totals.replacementCredits,reversalDebits:totals.reversalDebits})); }
    catch { invalid(); }
    totals.cashIn=totals.grossCashIn;
    try{Object.assign(totals,cashOutReporting({ordinaryCashOut:totals.cashOut,replacementDebits:totals.replacementDebits,reversalCredits:totals.reversalCredits}));}catch{invalid();}
    totals.cashOut=totals.grossCashOut;
    const signed=value=>value>=-MAX&&value<=MAX?Number(value):invalid();
    totals.netExternalMovement=signed(BigInt(totals.netCashIn)-BigInt(totals.netCashOut));
    for (const row of daily) {
        try { Object.assign(row,cashInReporting({ordinaryCashIn:row.cashIn,replacementCredits:row.replacementCredits,reversalDebits:row.reversalDebits})); } catch { invalid(); }
        row.cashIn=row.grossCashIn;
        try{Object.assign(row,cashOutReporting({ordinaryCashOut:row.cashOut,replacementDebits:row.replacementDebits,reversalCredits:row.reversalCredits}));}catch{invalid();}
        row.cashOut=row.grossCashOut;
        row.netExternalMovement=signed(BigInt(row.netCashIn)-BigInt(row.netCashOut));
    }
    return { month: period.month, timezone: period.timezone, periodStart: period.periodStart.toISOString(),
        periodEndExclusive: period.periodEndExclusive.toISOString(), cutoffExclusive: cutoff.toISOString(),
        dateBasis: 'postedAt', status: 'POSTED', totals, daily };
}
export class CashFlowReadRepository {
    constructor({ client, databaseName, now = () => new Date() }) {
        if (!client || !databaseName) throw new TypeError('MongoDB client and databaseName required.');
        this.client = client; this.now = now;
        this.database=client.db(databaseName);
        this.transactions = this.database.collection('financial_transactions');
    }
    readForExport(query, context) { return this.read(query,context); }
    async read(query, context) {
        const period = parseCashFlowQuery(query), cutoff = new Date(this.now().getTime());
        if (!Number.isFinite(cutoff.getTime())) invalid();
        return reportSnapshot(this.client,context,async session => {
            const source=this.transactions.find({...cashFlowPipeline(period,cutoff)[0].$match,$or:[
                {type:'CASH_IN'},{type:'CASH_IN_REVERSAL'},{type:'CASH_OUT'},{type:'CASH_OUT_REVERSAL'},...['correctionTransactionId','reversesTransactionId','replacementTransactionId','operation','reason'].map(field=>({[field]:{$exists:true}}))
            ]},
                {...(context?context.options(session):{session,maxTimeMS:5000}),projection:REVISION_FIELDS,batchSize:100});
            try { for await(const _row of revisionReadRows(context?exportRows(source,context):source,{database:this.database,session,context})) { /* Integrity before totals. */ } }
            finally { await source.close(); }
            const cursor = this.transactions.aggregate(cashFlowPipeline(period,cutoff), {
                ...(context ? context.options(session) : {session,maxTimeMS:5000}),allowDiskUse:false
            });
            const rows = context ? await boundedRead(cursor,context,279) : await cursor.toArray();
            return buildCashFlow(rows,period,cutoff);
        });
    }
}
