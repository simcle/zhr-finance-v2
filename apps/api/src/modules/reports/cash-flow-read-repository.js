import {reportSnapshot,boundedRead} from './report-export-budget.js';
import { Decimal128 } from 'mongodb';
import { parseDashboardQuery } from '../dashboard/dashboard-read-repository.js';

export class CashFlowQueryError extends Error {}
export class CashFlowDataError extends Error {}
const TYPES = ['CASH_IN', 'CASH_OUT', 'BOOK_TRANSFER', 'ALLOCATION_REALLOCATION'];
const KEYS = ['cashIn', 'cashOut', 'bookTransfer', 'allocationReallocation'];
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const invalid = () => { throw new CashFlowDataError('Cash flow data is invalid.'); };
export function parseCashFlowQuery(query = {}) {
    if (!query || typeof query !== 'object' || Array.isArray(query) || typeof query.month !== 'string') throw new CashFlowQueryError('month is required as YYYY-MM.');
    try { return parseDashboardQuery(query); }
    catch { throw new CashFlowQueryError('Provide month only, as YYYY-MM, between 1000-01 and 9998-12.'); }
}

// At most five type buckets per day, including one fail-closed invalid-type bucket.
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
                type: { $cond: [{ $in: ['$type', TYPES] }, '$type', 'INVALID'] } },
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
    if (!Array.isArray(rows) || rows.length > 155) invalid();
    const daily = [], byDate = new Map();
    for (let at = period.periodStart.getTime(); at < period.periodEndExclusive.getTime(); at += 86400000) {
        const date = new Date(at + 7 * 3600000).toISOString().slice(0, 10);
        const row = { date, cashIn: metric(), cashOut: metric(), netExternalMovement: 0 };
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
        if (index < 2) byDate.get(date)[key] = { amount, count };
    }
    totals.netExternalMovement = totals.cashIn.amount - totals.cashOut.amount;
    totals.transactionCount = KEYS.reduce((count, key) => add(count, totals[key].count), 0);
    for (const row of daily) row.netExternalMovement = row.cashIn.amount - row.cashOut.amount;
    return { month: period.month, timezone: period.timezone, periodStart: period.periodStart.toISOString(),
        periodEndExclusive: period.periodEndExclusive.toISOString(), cutoffExclusive: cutoff.toISOString(),
        dateBasis: 'postedAt', status: 'POSTED', totals, daily };
}
export class CashFlowReadRepository {
    constructor({ client, databaseName, now = () => new Date() }) {
        if (!client || !databaseName) throw new TypeError('MongoDB client and databaseName required.');
        this.client = client; this.now = now;
        this.transactions = client.db(databaseName).collection('financial_transactions');
    }
    readForExport(query, context) { return this.read(query,context); }
    async read(query, context) {
        const period = parseCashFlowQuery(query), cutoff = new Date(this.now().getTime());
        if (!Number.isFinite(cutoff.getTime())) invalid();
        return reportSnapshot(this.client,context,async session => {
            const cursor = this.transactions.aggregate(cashFlowPipeline(period,cutoff), {
                ...(context ? context.options(session) : {session,maxTimeMS:5000}),allowDiskUse:false
            });
            const rows = context ? await boundedRead(cursor,context,155) : await cursor.toArray();
            return buildCashFlow(rows,period,cutoff);
        });
    }
}
