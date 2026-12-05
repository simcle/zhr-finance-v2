import assert from 'node:assert/strict';
import { BSON, ObjectId } from 'mongodb';
import { CashOutSummaryReadRepository } from '../src/modules/reports/cash-out-summary-read-repository.js';

export const summaryOid = n => new ObjectId(n.toString(16).padStart(24, '0'));
export const summaryQuery = { month: '2026-11' };
export const summaryCutoff = new Date('2026-12-01T00:00:00.000Z');
export const cloneSummaryFixture = f => BSON.EJSON.parse(BSON.EJSON.stringify(f, null, 0, { relaxed: false }));

// Synthetic identities/amounts only. Initial funding and ledger transitions are
// retained so history checks exercise actual posting relationships, not stubs.
export function cashOutSummaryFixture() {
    const node = (n, parent, kind, name, status = 'ACTIVE') => ({ _id: summaryOid(n), parentId: parent === null ? null : summaryOid(parent),
        nodeKind: kind, name, status, secret: 'PRIVATE' });
    const f = {
        control: { _id: 'GLOBAL', revision: 8, fenceVersion: 10, secret: 'PRIVATE' },
        allocations: [node(1, null, 'GROUP', 'Synthetic A', 'ARCHIVED'), node(2, 1, 'GROUP', 'Nested', 'INACTIVE'),
            node(3, 2, 'LEAF', 'Leaf A'), node(4, 2, 'LEAF', 'Leaf B', 'INACTIVE'), node(5, 1, 'LEAF', 'Direct', 'ARCHIVED'),
            node(6, null, 'GROUP', 'Synthetic B'), node(7, 6, 'LEAF', 'Leaf C')],
        accounts: [[20, 'CASH', 'ACTIVE'], [21, 'BANK', 'INACTIVE'], [22, 'MARKETPLACE', 'ACTIVE']].map(([n, type, status]) => ({
            _id: summaryOid(n), code: 'SYNTH-' + n, name: 'Synthetic account ' + n, type, status, secret: 'PRIVATE'
        })),
        transactions: [], physicalEntries: [], allocationEntries: []
    };
    let entryId = 9000;
    const tx = (n, type, amount, extra, postedAt = '2026-11-02T00:00:00.000Z') => {
        const row = { _id: summaryOid(n), transactionNo: 'SYNTHETIC-' + n, type, status: 'POSTED', amount,
            postedAt: new Date(postedAt), transactionAt: new Date('2000-01-01T00:00:00Z'), secret: 'PRIVATE', ...extra };
        f.transactions.push(row); return row;
    };
    const physical = (t, owner, direction, before, sequence, entryNo = 1) => f.physicalEntries.push({ _id: summaryOid(++entryId), transactionId: t._id,
        accountId: summaryOid(owner), direction, entryNo, amount: t.amount, sequence, balanceBefore: before,
        balanceAfter: before + (direction === 'IN' ? t.amount : -t.amount), createdAt: new Date('2001-01-01'), secret: 'PRIVATE' });
    const allocation = (t, owner, direction, amount, before, sequence, entryNo = 1) => f.allocationEntries.push({ _id: summaryOid(++entryId), transactionId: t._id,
        allocationId: summaryOid(owner), transactionType: t.type, direction, entryNo, amount, sequence, balanceBefore: before,
        balanceAfter: before + (direction === 'IN' ? amount : -amount), createdAt: new Date('2001-01-01'), secret: 'PRIVATE' });
    const fund = tx(90, 'CASH_IN', 6000, { accountId: summaryOid(20) }, '2026-10-01T00:00:00Z');
    physical(fund, 20, 'IN', 0, 1);
    allocation(fund, 3, 'IN', 3000, 0, 1); allocation(fund, 4, 'IN', 2000, 0, 1, 2); allocation(fund, 5, 'IN', 1000, 0, 1, 3);
    const bank = tx(91, 'CASH_IN', 4000, { accountId: summaryOid(21) }, '2026-10-01T00:00:00Z');
    physical(bank, 21, 'IN', 0, 1); allocation(bank, 7, 'IN', 4000, 0, 1);
    const market = tx(92, 'CASH_IN', 5000, { accountId: summaryOid(22) }, '2026-10-01T00:00:00Z');
    physical(market, 22, 'IN', 0, 1); allocation(market, 7, 'IN', 5000, 4000, 2);
    for (const [n, amount, accountId, allocationId, pBefore, pSeq, aBefore, aSeq] of [
        [101, 100, 20, 3, 6000, 2, 3000, 2], [102, 200, 20, 3, 5900, 3, 2900, 3],
        [103, 300, 21, 4, 4000, 2, 2000, 2], [104, 400, 22, 7, 5000, 2, 9000, 3]
    ]) {
        const t = tx(n, 'CASH_OUT', amount, { accountId: summaryOid(accountId), allocationId: summaryOid(allocationId) }, `2026-11-${String(n - 99).padStart(2, '0')}T00:00:00Z`);
        physical(t, accountId, 'OUT', pBefore, pSeq); allocation(t, allocationId, 'OUT', amount, aBefore, aSeq);
    }
    const transfer = tx(110, 'BOOK_TRANSFER', 50, { sourceAccountId: summaryOid(20), destinationAccountId: summaryOid(21) }, '2026-11-07T00:00:00Z');
    physical(transfer, 20, 'OUT', 5700, 4); physical(transfer, 21, 'IN', 3700, 3, 2);
    const reallocation = tx(111, 'ALLOCATION_REALLOCATION', 50, { sourceAllocationId: summaryOid(5), destinationAllocationId: summaryOid(4) }, '2026-11-08T00:00:00Z');
    allocation(reallocation, 5, 'OUT', 50, 1000, 2); allocation(reallocation, 4, 'IN', 50, 1700, 3, 2);
    const credit = tx(112, 'CASH_IN', 25, { accountId: summaryOid(20) }, '2026-11-10T00:00:00Z');
    physical(credit, 20, 'IN', 5650, 5); allocation(credit, 3, 'IN', 25, 2700, 4);
    tx(120, 'CASH_OUT', 999, { accountId: summaryOid(20), allocationId: summaryOid(3), status: 'VOIDED' });
    tx(121, 'CASH_OUT', 999, { accountId: summaryOid(20), allocationId: summaryOid(3), status: 'DRAFT' });
    return f;
}

export function summaryExpenseFixture(amounts = [1], dates = []) {
    const f = cashOutSummaryFixture(); f.transactions = []; f.physicalEntries = []; f.allocationEntries = [];
    const leaves = [3, 4, 5, 7]; assert.ok(amounts.length <= leaves.length);
    f.accounts = amounts.map((_, i) => ({ _id: summaryOid(20 + i), code: 'SYNTH-' + i, name: 'Synthetic ' + i, type: 'CASH', status: 'ACTIVE' }));
    for (const [i, amount] of amounts.entries()) {
        const accountId = summaryOid(20 + i), allocationId = summaryOid(leaves[i]);
        for (const [offset, type, direction, sequence, before, after, at] of [
            [1000, 'CASH_IN', 'IN', 1, 0, amount, '2026-10-01T00:00:00Z'],
            [2000, 'CASH_OUT', 'OUT', 2, amount, 0, dates[i] ?? '2026-11-03T00:00:00Z']
        ]) {
            const instant = type === 'CASH_IN' ? Math.min(Date.parse(at), Date.parse(dates[i] ?? '2026-11-03T00:00:00Z') - 1000) : Date.parse(at);
            const transaction = { _id: summaryOid(offset + i), transactionNo: 'SYNTH-' + (offset + i), type, status: 'POSTED', accountId,
                ...(type === 'CASH_OUT' ? { allocationId } : {}), amount, transactionAt: new Date('2000-01-01'), postedAt: new Date(instant) };
            f.transactions.push(transaction);
            const entry = { transactionId: transaction._id, entryNo: 1, direction, amount, sequence, balanceBefore: before, balanceAfter: after };
            f.physicalEntries.push({ ...entry, _id: summaryOid(3000 + i + offset), accountId });
            f.allocationEntries.push({ ...entry, _id: summaryOid(4000 + i + offset), allocationId, transactionType: type });
        }
    }
    return f;
}

const equal = (a, b) => a instanceof ObjectId && b instanceof ObjectId && a.equals(b);
const matches = (value, target) => Array.isArray(value) ? value.some(v => equal(v, target)) : equal(value, target);
export function summaryMonthlyEnvelopes(f, parsed, cutoff = summaryCutoff, limit = Infinity) {
    return f.transactions.filter(t => ['CASH_OUT','CASH_OUT_REVERSAL'].includes(t.type) && t.status === 'POSTED' && t.postedAt >= parsed.periodStart &&
        t.postedAt < parsed.periodEndExclusive && t.postedAt < cutoff).sort((a, b) => b.postedAt - a.postedAt || String(b._id).localeCompare(String(a._id))).slice(0, limit).map(t => ({ ...t,
        physicalEntries: f.physicalEntries.filter(e => matches(e.transactionId, t._id)).slice(0, 2),
        allocationEntries: f.allocationEntries.filter(e => matches(e.transactionId, t._id)).slice(0, 2),
        accounts: f.accounts.filter(a => matches(t.accountId, a._id)).slice(0, 2)
    }));
}

export function summaryMemoryRepository({ fixture = cashOutSummaryFixture(), limits, retry = false, afterRead, failCollection } = {}) {
    const calls = [], cursors = [], state = { snapshot: null, fixture, sessions: 0 };
    const session = { withTransaction: async (read, options) => {
        assert.deepEqual(options, { readPreference: 'primary', readConcern: { level: 'snapshot' } });
        const attempt = async () => { state.snapshot = cloneSummaryFixture(state.fixture); return read(); };
        if (retry) await attempt();
        return attempt();
    }, endSession: async () => { state.sessions--; calls.push({ operation: 'end' }); } };
    const cursor = (rows, name) => {
        const c = { closed: false, size: Infinity, limit(n) { this.size = n; return this; },
            async *[Symbol.asyncIterator]() {
                if (failCollection === name) throw Error('Synthetic read failure');
                for (const row of rows.slice(0, c.size)) { afterRead?.(name, state.fixture); yield row; }
            }, async close() { this.closed = true; } };
        cursors.push(c); return c;
    };
    const client = { startSession: () => { state.sessions++; return session; }, db: name => {
        assert.equal(name, 'synthetic_summary');
        return { collection: name => ({
            findOne: async (filter, options) => {
                assert.equal(name, 'allocation_hierarchy_control'); assert.equal(options.session, session); assert.equal(options.maxTimeMS, 5000);
                calls.push({ name, filter, options }); return state.snapshot.control;
            },
            find: (filter, options) => {
                assert.equal(options.session, session); assert.equal(options.maxTimeMS, 5000); assert.ok(options.projection);
                calls.push({ name, filter, options });
                if (name === 'allocations') return cursor(state.snapshot.allocations, name);
                if (name === 'financial_transactions') return cursor(state.snapshot.transactions.filter(row=>filter.$or.some(part=>
                    Object.entries(part).some(([field,condition])=>condition.$in.some(value=>matches(row[field],value))))),name);
                if (name === 'allocation_policy_versions') return cursor((state.snapshot.policies??[]).filter(row=>filter._id.$in.some(value=>equal(row._id,value))),name);
                if (['allocation_ledgers','physical_account_ledgers'].includes(name))return cursor((name==='allocation_ledgers'?state.snapshot.allocationEntries:state.snapshot.physicalEntries).filter(row=>filter.transactionId.$in.some(value=>equal(row.transactionId,value))),name);
                assert.equal(name, 'physical_accounts'); return cursor(state.snapshot.accounts.filter(a => matches(a._id, filter._id)), name);
            },
            aggregate: (pipeline, options) => {
                assert.equal(options.session, session); assert.equal(options.maxTimeMS, 5000); assert.equal(options.allowDiskUse, false); assert.equal(options.batchSize, 25);
                calls.push({ name, pipeline, options }); const f = state.snapshot, match = pipeline[0].$match, cap = pipeline.find(s => s.$limit)?.$limit ?? Infinity;
                if (name === 'financial_transactions') {
                    assert.deepEqual(Object.keys(match).sort(), ['postedAt', 'status', 'type']);
                    return cursor(summaryMonthlyEnvelopes(f, { periodStart: match.postedAt.$gte, periodEndExclusive: match.postedAt.$lt }, match.postedAt.$lt, cap), name);
                }
                const physical = name === 'physical_account_ledgers', entries = physical ? f.physicalEntries : f.allocationEntries;
                const key = physical ? 'accountId' : 'allocationId', ids = match[key]?.$in;
                const rows = entries.filter(e => ids ? ids.some(id => matches(e[key], id)) : ['CASH_OUT','CASH_OUT_REVERSAL'].includes(e.transactionType)).slice(0, cap);
                return cursor(rows.map(e => {
                    const parents = f.transactions.filter(t => matches(e.transactionId, t._id)).slice(0, 2);
                    const result = { _id: e._id, owner: e[key], transactionId: e.transactionId, parents };
                    if (ids && !physical) result.entries = entries.filter(l => matches(l.transactionId, e.transactionId) &&
                        (equal(l.allocationId, e.allocationId) || parents[0]?.type === 'ALLOCATION_REALLOCATION')).slice(0, 3);
                    return result;
                }), name);
            }
        }) };
    } };
    return { repo: new CashOutSummaryReadRepository({ client, databaseName: 'synthetic_summary', now: () => summaryCutoff, limits }),
        state, calls, cursors, session };
}
