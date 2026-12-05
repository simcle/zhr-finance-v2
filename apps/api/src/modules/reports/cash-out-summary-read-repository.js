import { CashOutRevisionReadError } from '../transactions/cash-out-revision-read.js';
import { REVISION_FIELDS, loadCashInRevisionContext, revisionReadRows } from '../transactions/transaction-revision-read.js';
import { BSON, ObjectId } from 'mongodb';
import { reportSnapshot, reportWait } from './report-export-budget.js';
import { parseCashOutTransactionsQuery, createCashOutTransactionsPage } from './cash-out-summary-transactions-domain.js';
import {
    CASH_OUT_SUMMARY_LIMITS, CashOutSummaryLimitError, CashOutSummaryNotFoundError,
    parseCashOutSummaryQuery, summaryAccount, summaryHierarchy, summarySelection,
    summaryInvalid, createCashOutSummary, validateSummaryAllocationHistory,
    validateSummaryReverseCashOut, validateSummaryPhysicalHistory
} from './cash-out-summary-domain.js';

const NODE_FIELDS = { _id: 1, parentId: 1, name: 1, nodeKind: 1, status: 1 };
const ACCOUNT_FIELDS = { _id: 1, code: 1, name: 1, type: 1, status: 1 };
const TRANSACTION_FIELDS = { ...REVISION_FIELDS,_id: 1, transactionNo: 1, type: 1, status: 1, postedAt: 1,
    transactionAt: 1, amount: 1, accountId: 1, allocationId: 1, sourceAccountId: 1,
    destinationAccountId: 1, sourceAllocationId: 1, destinationAllocationId: 1 };
const LEDGER_FIELDS = { _id: 1, transactionId: 1, accountId: 1, allocationId: 1, transactionType: 1,
    entryNo: 1, direction: 1, amount: 1, sequence: 1, balanceBefore: 1, balanceAfter: 1 };
const parentLookup = () => ({ $lookup: { from: 'financial_transactions', localField: 'transactionId', foreignField: '_id',
    pipeline: [{ $limit: 2 }, { $project: { ...TRANSACTION_FIELDS, ...REVISION_FIELDS } }], as: 'parents' } });

export function cashOutSummaryMonthlyPipeline(parsed, cutoff, cap = CASH_OUT_SUMMARY_LIMITS.monthlyTransactions) {
    return [
        { $match: { type: {$in:['CASH_OUT','CASH_OUT_REVERSAL']}, status: 'POSTED', postedAt: {
            $gte: parsed.periodStart, $lt: new Date(Math.min(parsed.periodEndExclusive.getTime(), cutoff.getTime()))
        } } },
        { $sort: { postedAt: -1, _id: -1 } },
        { $limit: cap + 1 },
        { $project: TRANSACTION_FIELDS },
        // Do not filter joins by owner/direction before checking raw cardinality.
        ...[['physical_account_ledgers', 'physicalEntries'], ['allocation_ledgers', 'allocationEntries']].map(([from, as]) => ({
            $lookup: { from, localField: '_id', foreignField: 'transactionId',
                pipeline: [{ $limit: 2 }, { $project: LEDGER_FIELDS }], as }
        })),
        { $lookup: { from: 'physical_accounts', localField: 'accountId', foreignField: '_id',
            pipeline: [{ $limit: 2 }, { $project: ACCOUNT_FIELDS }], as: 'accounts' } }
    ];
}

export function cashOutSummaryAllocationHistoryPipeline(leafIds, cap = CASH_OUT_SUMMARY_LIMITS.historyRows) {
    return [
        { $match: { allocationId: { $in: leafIds.map(id => new ObjectId(id)) } } },
        { $limit: cap + 1 },
        parentLookup(),
        { $lookup: { from: 'allocation_ledgers', localField: 'transactionId', foreignField: 'transactionId',
            let: { owner: '$allocationId', type: { $arrayElemAt: ['$parents.type', 0] } },
            pipeline: [
                { $match: { $expr: { $or: [{ $eq: ['$allocationId', '$$owner'] }, { $eq: ['$$type', 'ALLOCATION_REALLOCATION'] }] } } },
                { $limit: 3 }, { $project: LEDGER_FIELDS }
            ], as: 'entries' } },
        { $project: { _id: 1, owner: '$allocationId', transactionId: 1, parents: 1, entries: 1 } }
    ];
}

export function cashOutSummaryReversePipeline(cap = CASH_OUT_SUMMARY_LIMITS.historyRows) {
    return [
        { $match: { transactionType: {$in:['CASH_OUT','CASH_OUT_REVERSAL']} } }, { $limit: cap + 1 }, parentLookup(),
        { $project: { _id: 1, owner: '$allocationId', transactionId: 1, parents: 1 } }
    ];
}

export function cashOutSummaryPhysicalHistoryPipeline(accountIds, cap = CASH_OUT_SUMMARY_LIMITS.historyRows) {
    return [
        { $match: { accountId: { $in: accountIds.map(id => new ObjectId(id)) } } },
        { $limit: cap + 1 }, parentLookup(),
        { $project: { _id: 1, owner: '$accountId', transactionId: 1, parents: 1 } }
    ];
}

function readLimits(overrides) {
    const limits = { ...CASH_OUT_SUMMARY_LIMITS, ...overrides };
    if (Object.keys(limits).length !== Object.keys(CASH_OUT_SUMMARY_LIMITS).length ||
        Object.entries(limits).some(([key, value]) => !Number.isSafeInteger(value) || value <= 0 || value > CASH_OUT_SUMMARY_LIMITS[key])) {
        throw new TypeError('Report safety limits may only be lowered.');
    }
    return Object.freeze(limits);
}

export class CashOutSummaryReadRepository {
    constructor({ client, databaseName, now = () => new Date(), limits }) {
        if (!client || !databaseName) throw new TypeError('MongoDB client and databaseName required.');
        this.client = client; this.now = now; this.limits = readLimits(limits);
        const db = client.db(databaseName); this.database=db;
        this.control = db.collection('allocation_hierarchy_control');
        this.allocations = db.collection('allocations'); this.accounts = db.collection('physical_accounts');
        this.transactions = db.collection('financial_transactions');
        this.allocationLedgers = db.collection('allocation_ledgers'); this.physicalLedgers = db.collection('physical_account_ledgers');
    }

    async read(query = {}) {
        return this.#read(parseCashOutSummaryQuery(query), false);
    }

    async readTransactions(query = {}) {
        return this.#read(parseCashOutTransactionsQuery(query), true);
    }

    async readForExport(query = {}, context) {
        return this.#read(parseCashOutSummaryQuery(query), false, context);
    }

    async #read(parsed, transactions, context = null) {
        const cutoff = new Date(this.now().getTime());
        if (!Number.isFinite(cutoff.getTime())) summaryInvalid();
        // Summary and detail use this same validation path and one read snapshot.
        return reportSnapshot(this.client, context, async session => {
            // Retry-local state: callback retries cannot reuse partial totals/caches.
            const options = context ? context.options(session) : { session, maxTimeMS: 5000 }, aggregateOptions = { ...options, allowDiskUse: false, batchSize: 25 };
            let inputBytes = 0, nodeCount = 0, monthlyCount = 0, historyCount = 0;
            const input = row => {
                context?.input(row);
                inputBytes += BSON.calculateObjectSize(row);
                if (inputBytes > this.limits.inputBytes) throw new CashOutSummaryLimitError();
            };
            const scan = async (cursor, kind, accept) => {
                try {
                    const iterator = cursor[Symbol.asyncIterator]();
                    while (true) {
                        const next = await reportWait(context, iterator.next());
                        if (next.done) break;
                        context?.check();
                        const row = next.value;
                        if (kind === 'nodes' && ++nodeCount > this.limits.nodes ||
                            kind === 'monthly' && ++monthlyCount > this.limits.monthlyTransactions ||
                            kind === 'history' && ++historyCount > this.limits.historyRows) throw new CashOutSummaryLimitError();
                        input(row); await accept(row);
                    }
                } finally { await cursor.close(); }
            };
            const control = await reportWait(context, this.control.findOne({ _id: 'GLOBAL' }, { ...options, projection: { revision: 1, fenceVersion: 1 } }));
            if (control) input(control);
            const nodes = [];
            await scan(this.allocations.find({}, { ...options, projection: NODE_FIELDS, batchSize: 25 }).limit(this.limits.nodes + 1), 'nodes', row => nodes.push(row));
            const tree = summaryHierarchy(nodes, control), selection = summarySelection(tree, parsed.rootAllocationId);
            let paymentAccount = null;
            if (parsed.accountId !== null) {
                const accounts = [];
                await scan(this.accounts.find({ _id: new ObjectId(parsed.accountId) }, { ...options, projection: ACCOUNT_FIELDS }).limit(2), 'metadata', row => accounts.push(row));
                if (!accounts.length) throw new CashOutSummaryNotFoundError();
                if (accounts.length !== 1) summaryInvalid();
                paymentAccount = summaryAccount(accounts[0]);
                if (paymentAccount.accountId !== parsed.accountId) summaryInvalid();
            }
            const summary = createCashOutSummary({ tree, parsed, cutoff, paymentAccount });
            const page = transactions ? createCashOutTransactionsPage(parsed, selection) : null;
            const accountIds = new Set(parsed.accountId === null ? [] : [parsed.accountId]);
            const monthly=this.transactions.aggregate(cashOutSummaryMonthlyPipeline(parsed, cutoff, this.limits.monthlyTransactions), aggregateOptions);
            const validatedMonthly=revisionReadRows(monthly,{database:this.database,session,context});
            validatedMonthly.close=()=>monthly.close();
            await scan(validatedMonthly, 'monthly', transaction => {
                const row = summary.add(transaction);
                page?.add(transaction, row);
                accountIds.add(row.accountId);
            });
            // Global Cash Out identities run even for an empty/subtree report.
            await scan(this.allocationLedgers.aggregate(cashOutSummaryReversePipeline(this.limits.historyRows), aggregateOptions), 'history', row => validateSummaryReverseCashOut(row, tree));
            const scanHistory=async (cursor,validate)=>{
                let batch=[];
                const flush=async()=>{
                    const parents=new Map();for(const envelope of batch)for(const parent of envelope.parents??[])parents.set(parent._id.toHexString(),parent);
                    const metadata=await loadCashInRevisionContext({database:this.database,session,context,records:[...parents.values()]});
                    for(const envelope of batch)validate({...envelope,parents:(envelope.parents??[]).map(parent=>({...parent,...metadata.get(parent._id.toHexString())}))});
                    batch=[];
                };
                await scan(cursor,'history',async row=>{batch.push(row);if(batch.length===100)await flush();});
                if(batch.length)await flush();
            };
            if (selection.leafIds.length) {
                await scanHistory(this.allocationLedgers.aggregate(cashOutSummaryAllocationHistoryPipeline(selection.leafIds, this.limits.historyRows), aggregateOptions), row => validateSummaryAllocationHistory(row, tree));
            }
            if (accountIds.size) {
                await scanHistory(this.physicalLedgers.aggregate(cashOutSummaryPhysicalHistoryPipeline([...accountIds], this.limits.historyRows), aggregateOptions), validateSummaryPhysicalHistory);
            }
            const summaryReport = summary.finish(this.now().toISOString());
            const report = page ? page.finish(summaryReport) : summaryReport;
            context?.check();
            if (Buffer.byteLength(JSON.stringify(report), 'utf8') > this.limits.outputBytes) throw new CashOutSummaryLimitError();
            return report;
        }).catch(error=>{if(error instanceof CashOutRevisionReadError&&error.code==='REVISION_DATA_INVALID')summaryInvalid();throw error;});
    }
}
