import { READ_TRANSACTION_TYPE, cashInReporting, cashOutReporting } from '@zhr-finance/contracts';
import { REVISION_FIELDS, revisionReadRows, assertReadRevisionValidated } from '../transactions/transaction-revision-read.js';
import { ObjectId } from 'mongodb';
import { ACCOUNT_STATUS, ACCOUNT_TYPE, TRANSACTION_TYPE, isEnumValue } from '@zhr-finance/contracts';
import { BalanceGuardRepository } from '../balances/balance-guard-repository.js';
import { AllocationRepository } from '../allocations/allocation-repository.js';
import { AllocationBalanceGuardRepository } from '../allocations/allocation-balance-guard-repository.js';
import { deriveAllocationBalanceHierarchy } from '../allocations/allocation-balance-domain.js';
import { FinancialTransactionReadRepository } from '../transactions/financial-transaction-read-repository.js';

export const DASHBOARD_TYPES = Object.freeze(Object.values(READ_TRANSACTION_TYPE));
export class DashboardQueryError extends Error {}
export class DashboardDataError extends Error {}
const invalid = () => { throw new DashboardDataError('Dashboard financial data is invalid.'); };
const id = value => value instanceof ObjectId ? value.toHexString() : invalid();
const integer = value => Number.isSafeInteger(value) && value >= 0;
function add(a, b) { if (!integer(a) || !integer(b) || a > Number.MAX_SAFE_INTEGER - b) invalid(); return a + b; }
const text = value => typeof value === 'string' && value.trim().length > 0;
export function parseDashboardQuery(query = {}, now = new Date()) {
    if (Object.keys(query).some(key => key !== 'month')) throw new DashboardQueryError('Unsupported dashboard query.');
    const month = query.month ?? new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 7);
    if (typeof month !== 'string' || !/^(\d{4})-(0[1-9]|1[0-2])$/.test(month) || +month.slice(0, 4) < 1000 || +month.slice(0, 4) > 9998) throw new DashboardQueryError('month must be YYYY-MM.');
    const year = +month.slice(0, 4), m = +month.slice(5);
    return { month, periodStart: new Date(Date.UTC(year, m - 1, 1) - 7 * 3600000), periodEndExclusive: new Date(Date.UTC(year, m, 1) - 7 * 3600000), timezone: 'Asia/Jakarta' };
}

export function buildDashboard({ accounts, physicalGuards, hierarchy, allocationGuards, transactions, period, snapshotAt }) {
    const accountMap = new Map(), guards = new Map();
    for (const account of accounts) {
        const key = id(account._id);
        if (accountMap.has(key) || !text(account.name) || !text(account.code) || !isEnumValue(ACCOUNT_STATUS, account.status) || !isEnumValue(ACCOUNT_TYPE, account.type)) invalid();
        accountMap.set(key, account);
    }
    for (const guard of physicalGuards) {
        const key = id(guard.accountId);
        if (!accountMap.has(key) || guards.has(key) || !integer(guard.balance) || !integer(guard.version)) invalid();
        guards.set(key, guard.balance);
    }
    let physicalTotal = 0;
    const physicalAccounts = [...accountMap].map(([accountId, account]) => {
        const balance = guards.get(accountId) ?? 0;
        physicalTotal = add(physicalTotal, balance);
        return { accountId, code: account.code, name: account.name, type: account.type, status: account.status, balance };
    }).sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : a.accountId.localeCompare(b.accountId));
    let roots;
    try { roots = deriveAllocationBalanceHierarchy({ hierarchy, balances: allocationGuards }); } catch { invalid(); }
    const allocationLeaves = [], allocationGroups = [], stack = roots.map(node => ({ node, path: [] })).reverse();
    let allocationTotal = 0;
    while (stack.length) {
        const { node, path } = stack.pop();
        const nextPath = [...path, { id: id(node.allocationId), name: node.name }];
        const row = { allocationId: id(node.allocationId), parentId: node.parentId === null ? null : id(node.parentId), name: node.name, status: node.status, balance: node.balance, path: nextPath };
        if (node.nodeKind === 'LEAF') { allocationLeaves.push(row); allocationTotal = add(allocationTotal, row.balance); }
        else allocationGroups.push(row);
        for (let i = node.children.length - 1; i >= 0; i--) stack.push({ node: node.children[i], path: nextPath });
    }
    const activity = DASHBOARD_TYPES.map(type => ({ type, count: 0, amount: 0 }));
    const seen = new Set(), recent = [];
    const ordinaryCashIn={amount:0,count:0},replacementCredits={amount:0,count:0},ordinaryCashOut={amount:0,count:0},replacementDebits={amount:0,count:0};
    for (const t of transactions) {
        assertReadRevisionValidated(t);
        const key = id(t._id);
        if (seen.has(key) || !text(t.transactionNo) || t.status !== 'POSTED' || !DASHBOARD_TYPES.includes(t.type) || !integer(t.amount) || t.amount === 0 || !(t.postedAt instanceof Date) || !Number.isFinite(t.postedAt.getTime())) invalid();
        seen.add(key);
        if (t.postedAt >= period.periodStart && t.postedAt < period.periodEndExclusive) {
            const row = activity.find(row => row.type === t.type);
            row.count = add(row.count, 1); row.amount = add(row.amount, t.amount);
            if(t.type==='CASH_IN'){const metric=t.correctionTransactionId?replacementCredits:ordinaryCashIn;
                metric.amount=add(metric.amount,t.amount);metric.count=add(metric.count,1); }
            if(t.type==='CASH_OUT'){const metric=t.correctionTransactionId?replacementDebits:ordinaryCashOut;metric.amount=add(metric.amount,t.amount);metric.count=add(metric.count,1);}
        }
        recent.push({ ...(t.type==='CASH_OUT'&&t.correctionTransactionId?{correctionTransactionId:id(t.correctionTransactionId)}:{}),id: key, transactionNo: t.transactionNo, type: t.type, status: 'POSTED', amount: t.amount, postedAt: t.postedAt.toISOString() });
    }
    recent.sort((a, b) => b.postedAt.localeCompare(a.postedAt) || b.id.localeCompare(a.id));
    let cashIn;try{cashIn=cashInReporting({ordinaryCashIn,replacementCredits,
        reversalDebits:activity.find(row=>row.type==='CASH_IN_REVERSAL')});}catch{invalid();}
    let cashOut;try{cashOut=cashOutReporting({ordinaryCashOut,replacementDebits,reversalCredits:activity.find(row=>row.type==='CASH_OUT_REVERSAL')});}catch{invalid();}
    const net=BigInt(cashIn.netCashIn)-BigInt(cashOut.netCashOut);
    if(net < -BigInt(Number.MAX_SAFE_INTEGER)||net>BigInt(Number.MAX_SAFE_INTEGER))invalid();
    return { ...cashIn,...cashOut,snapshotAt, month: period.month, periodStart: period.periodStart.toISOString(), periodEndExclusive: period.periodEndExclusive.toISOString(), timezone: period.timezone,
        physicalTotal, allocationTotal, physicalAccounts, allocationLeaves, allocationGroups, activity,
        netExternalMovement: Number(net),
        recentTransactions: recent.slice(0, 10) };
}

export class DashboardReadRepository {
    constructor({ client, databaseName, physical, allocations, allocationBalances, transactions, now = () => new Date() }) {
        if (!client || !databaseName) throw new TypeError('MongoDB client and databaseName are required.');
        this.client = client; this.now = now; this.database=client.db(databaseName);
        this.physical = physical ?? new BalanceGuardRepository({ client, databaseName });
        this.allocations = allocations ?? new AllocationRepository({ client, databaseName });
        this.allocationBalances = allocationBalances ?? new AllocationBalanceGuardRepository({ client, databaseName });
        this.transactions = transactions ?? new FinancialTransactionReadRepository({ client, databaseName });
    }
    async overview(query = {}) {
        const period = parseDashboardQuery(query, this.now()), session = this.client.startSession();
        try {
            return await session.withTransaction(async () => {
                const options = { session };
                // Full collections, without eligibility filters or pagination: non-ACTIVE funds count too.
                const accounts = await this.physical.accounts.find({}, options).toArray();
                const physicalGuards = await this.physical.balances.find({}, options).toArray();
                const hierarchy = await this.allocations.listHierarchy(options);
                const allocationGuards = await this.allocationBalances.balances.find({}, options).toArray();
                const transactions = await this.transactions.transactions.find({ status: 'POSTED' }, { ...options, projection: { _id: 1, ...REVISION_FIELDS } }).toArray();
                const validated=[];
                for await(const row of revisionReadRows(transactions,{database:this.database,session}))validated.push(row);
                return buildDashboard({ accounts, physicalGuards, hierarchy, allocationGuards, transactions:validated, period, snapshotAt: this.now().toISOString() });
            }, { readPreference: 'primary', readConcern: { level: 'snapshot' } });
        } finally { await session.endSession(); }
    }
}
