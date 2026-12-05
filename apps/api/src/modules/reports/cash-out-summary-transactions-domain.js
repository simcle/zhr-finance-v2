import { revisionReportFields } from '../transactions/transaction-revision-read.js';
import { publicMovementRevisionFields } from './transaction-reporting-read.js';
import { publicCashOutSummaryMetrics, CASH_OUT_SUMMARY_REVISION_FIELDS } from './cash-out-reporting-read.js';
import { isDeepStrictEqual } from 'node:util';
import {
    CASH_OUT_SUMMARY_LIMITS, CashOutSummaryQueryError, CashOutSummaryLimitError,
    parseCashOutSummaryQuery, summaryInvalid, summaryUint
} from './cash-out-summary-domain.js';

const ID = /^[a-f0-9]{24}$/;
const TOP = ['month', 'timezone', 'dateBasis', 'status', 'periodStart', 'periodEndExclusive',
    'cutoffExclusive', 'snapshotAt', 'metadataBasis', 'hierarchyBasis', 'hierarchyRevision',
    'appliedFilters', 'totals', 'rows', 'pagination'];
const ROW = ['transactionId', 'transactionNo', 'type', 'status', 'postedAt', 'transactionAt', 'amount', 'accountId', 'allocationId'];
const METRICS = ['totalCashOut', 'uniqueTransactionCount', 'allocationEntryCount'];
const CURSOR = ['v', 'month', 'rootAllocationId', 'accountId', 'postedAt', 'id'];
const isTimestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const isId = value => typeof value === 'string' && ID.test(value);
const afterCursor = (row, after) => !after || row.postedAt < after.postedAt || row.postedAt === after.postedAt && row.transactionId < after.id;
function exact(object, fields) {
    if (!object || typeof object !== 'object' || Array.isArray(object) || Reflect.ownKeys(object).length !== fields.length ||
        fields.some(key => !Object.hasOwn(object, key))) summaryInvalid();
}

export function parseCashOutTransactionsQuery(query = {}) {
    const bad = () => { throw new CashOutSummaryQueryError('Provide month YYYY-MM, optional rootAllocationId/accountId, limit (1–100) and a valid cursor.'); };
    if (!query || typeof query !== 'object' || Array.isArray(query)) bad();
    const values = Object.create(null), filters = Object.create(null);
    for (const key of Reflect.ownKeys(query)) {
        const descriptor = Object.getOwnPropertyDescriptor(query, key);
        if (!['month', 'rootAllocationId', 'accountId', 'limit', 'cursor'].includes(key) || !Object.hasOwn(descriptor, 'value')) bad();
        values[key] = descriptor.value;
        if (['month', 'rootAllocationId', 'accountId'].includes(key)) filters[key] = descriptor.value;
    }
    const parsed = parseCashOutSummaryQuery(filters);
    if (values.limit !== undefined && (typeof values.limit !== 'string' || !/^[1-9]\d{0,2}$/.test(values.limit) || Number(values.limit) > 100)) bad();
    let after = null;
    if (values.cursor !== undefined) {
        try {
            if (typeof values.cursor !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(values.cursor)) bad();
            const bytes = Buffer.from(values.cursor, 'base64url');
            if (bytes.toString('base64url') !== values.cursor) bad();
            after = JSON.parse(bytes.toString('utf8'));
            exact(after, CURSOR);
            if (after.v !== 1 || after.month !== parsed.month || after.rootAllocationId !== parsed.rootAllocationId ||
                after.accountId !== parsed.accountId || !isId(after.id) || !isTimestamp(after.postedAt) ||
                new Date(after.postedAt) < parsed.periodStart || new Date(after.postedAt) >= parsed.periodEndExclusive) bad();
        } catch { bad(); }
    }
    return { ...parsed, limit: values.limit === undefined ? 50 : Number(values.limit), after };
}

export function cashOutTransactionsCursor(parsed, row) {
    return Buffer.from(JSON.stringify({ v: 1, month: parsed.month, rootAllocationId: parsed.rootAllocationId,
        accountId: parsed.accountId, postedAt: row.postedAt, id: row.transactionId })).toString('base64url');
}

// Receives only envelopes already validated by summary.add(). Retain at most
// limit+1 rows; financial totals and all integrity reads are never page-limited.
export function createCashOutTransactionsPage(parsed, selection) {
    const leaves = new Set(selection.leafIds), rows = [];
    return {
        add(transaction, validated) {
            if (!leaves.has(validated.allocationId) || parsed.accountId !== null && parsed.accountId !== validated.accountId) return;
            const row = { transactionId: validated.transactionId, transactionNo: transaction.transactionNo, ...revisionReportFields(transaction),direction:transaction.type==='CASH_OUT_REVERSAL'?'IN':'OUT',type:transaction.type,status:'POSTED',
                postedAt: transaction.postedAt.toISOString(), transactionAt: transaction.transactionAt.toISOString(),
                amount: validated.amount, accountId: validated.accountId, allocationId: validated.allocationId };
            if (rows.length <= parsed.limit && afterCursor(row, parsed.after)) rows.push(row);
        },
        finish(summary) {
            const hasMore = rows.length > parsed.limit, page = rows.slice(0, parsed.limit);
            return {
                ...Object.fromEntries(TOP.filter(key => !['rows', 'pagination'].includes(key)).map(key => [key, summary[key]])),
                rows: page, pagination: { limit: parsed.limit, hasMore,
                    nextCursor: hasMore ? cashOutTransactionsCursor(parsed, page.at(-1)) : null }
            };
        }
    };
}

// Exact approved DTO. Descriptions, labels, ledgers and hierarchy rows are not
// public detail fields. Repository validation supplies the ancestry proof.
export function publicCashOutTransactions(report, query) {
    try {
        exact(report, TOP);
        const parsed = parseCashOutTransactionsQuery(query);
        if (report.month !== parsed.month || report.timezone !== parsed.timezone || report.dateBasis !== 'postedAt' || report.status !== 'POSTED' ||
            report.periodStart !== parsed.periodStart.toISOString() || report.periodEndExclusive !== parsed.periodEndExclusive.toISOString() ||
            !isTimestamp(report.cutoffExclusive) || !isTimestamp(report.snapshotAt) || report.metadataBasis !== 'current' ||
            report.hierarchyBasis !== 'current' || !summaryUint(report.hierarchyRevision)) summaryInvalid();
        exact(report.appliedFilters, ['rootAllocationId', 'accountId']);
        if (!isDeepStrictEqual(report.appliedFilters, { rootAllocationId: parsed.rootAllocationId, accountId: parsed.accountId })) summaryInvalid();
        exact(report.totals,[...METRICS,...CASH_OUT_SUMMARY_REVISION_FIELDS.filter(key=>Object.hasOwn(report.totals,key))]);
        const totals = {...Object.fromEntries(METRICS.map(key => [key, report.totals[key]])),...publicCashOutSummaryMetrics(report.totals)};
        if (METRICS.some(key => !summaryUint(totals[key])) || totals.uniqueTransactionCount !== totals.allocationEntryCount ||
            (totals.totalCashOut === 0) !== (totals.uniqueTransactionCount === 0) || totals.uniqueTransactionCount > totals.totalCashOut) summaryInvalid();
        exact(report.pagination, ['limit', 'hasMore', 'nextCursor']);
        if (report.pagination.limit !== parsed.limit || typeof report.pagination.hasMore !== 'boolean' || !Array.isArray(report.rows) ||
            report.rows.length > parsed.limit || report.rows.length > totals.activityTransactionCount) summaryInvalid();
        let previous = null, pageAmount = 0n;
        const seen = new Set();
        const rows = report.rows.map(row => {
            exact(row,[...ROW,...['direction','category','resolutionState','reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId','operation','reason'].filter(key=>Object.hasOwn(row,key))]);
            if (!isId(row.transactionId) || seen.has(row.transactionId) || !isId(row.accountId) || !isId(row.allocationId) ||
                typeof row.transactionNo !== 'string' || !row.transactionNo.trim() || !['CASH_OUT','CASH_OUT_REVERSAL'].includes(row.type) || row.status !== 'POSTED' ||
                !isTimestamp(row.postedAt) || !isTimestamp(row.transactionAt) || !summaryUint(row.amount) || row.amount === 0 ||
                row.postedAt < report.periodStart || row.postedAt >= report.periodEndExclusive || row.postedAt >= report.cutoffExclusive ||
                parsed.accountId !== null && row.accountId !== parsed.accountId || !afterCursor(row, parsed.after) ||
                previous && !afterCursor(row, { postedAt: previous.postedAt, id: previous.transactionId })) summaryInvalid();
            seen.add(row.transactionId); previous = row; pageAmount += (row.type==='CASH_OUT_REVERSAL'?-1n:1n)*BigInt(row.amount);
            if(row.direction!==undefined&&row.direction!==(row.type==='CASH_OUT_REVERSAL'?'IN':'OUT'))summaryInvalid();
            return {...Object.fromEntries(ROW.map(key => [key,row[key]])),...(row.direction!==undefined?{direction:row.direction}:{}),...publicMovementRevisionFields(row)};
        });
        const { hasMore } = report.pagination;
        if (pageAmount > BigInt(totals.grossCashOut.amount)||pageAmount < -BigInt(totals.reversalCredits.amount) || hasMore && (rows.length !== parsed.limit || totals.activityTransactionCount <= rows.length)) summaryInvalid();
        if (!parsed.after && (rows.length !== Math.min(parsed.limit, totals.activityTransactionCount) || hasMore !== (totals.activityTransactionCount > parsed.limit) ||
            !hasMore && pageAmount !== BigInt(totals.netCashOut))) summaryInvalid();
        const nextCursor = hasMore ? cashOutTransactionsCursor(parsed, rows.at(-1)) : null;
        if (report.pagination.nextCursor !== nextCursor) summaryInvalid();
        const result = { ...Object.fromEntries(TOP.filter(key => !['rows', 'pagination'].includes(key)).map(key => [key, report[key]])),
            appliedFilters: { rootAllocationId: parsed.rootAllocationId, accountId: parsed.accountId }, totals, rows,
            pagination: { limit: parsed.limit, hasMore, nextCursor } };
        if (Buffer.byteLength(JSON.stringify(result), 'utf8') > CASH_OUT_SUMMARY_LIMITS.outputBytes) throw new CashOutSummaryLimitError();
        return result;
    } catch (error) {
        if (error instanceof CashOutSummaryLimitError) throw error;
        summaryInvalid();
    }
}
