import { cashOutReporting } from '@zhr-finance/contracts';
import { ObjectId } from 'mongodb';
import { ACCOUNT_STATUS, ACCOUNT_TYPE, ALLOCATION_STATUS } from '@zhr-finance/contracts';
import { normalizeCreateAllocationNode } from '../allocations/allocation-domain.js';
import { classifyAllocationMovement } from './allocation-movement-read-repository.js';
import { classifyAccountMovement } from './account-movement-read-repository.js';
import { parseCashFlowQuery } from './cash-flow-read-repository.js';

export class CashOutSummaryQueryError extends Error {}
export class CashOutSummaryDataError extends Error {}
export class CashOutSummaryNotFoundError extends Error {}
export class CashOutSummaryLimitError extends Error {}

// Read-safety limits, not posting/domain limits. Excess rejects the whole report.
export const CASH_OUT_SUMMARY_LIMITS = Object.freeze({
    nodes: 1000,
    monthlyTransactions: 10000,
    historyRows: 10000,
    inputBytes: 10 * 1024 * 1024,
    outputBytes: 2 * 1024 * 1024
});
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
export const summaryInvalid = () => { throw new CashOutSummaryDataError('Cash Out Summary data is invalid.'); };
export const summaryId = value => value instanceof ObjectId ? value.toHexString() : summaryInvalid();
export const summaryUint = value => Number.isSafeInteger(value) && value >= 0;
const date = value => value instanceof Date && Number.isFinite(value.getTime());
const text = value => typeof value === 'string' && value.trim().length > 0;
export function summaryNumber(value) {
    if (typeof value !== 'bigint' || value < 0n || value > MAX) summaryInvalid();
    return Number(value);
}
export function summaryShare(amount, total) {
    return total === 0n ? null : summaryNumber((amount * 10000n + total / 2n) / total);
}

export function parseCashOutSummaryQuery(query = {}) {
    const bad = () => { throw new CashOutSummaryQueryError('Provide month YYYY-MM and optional rootAllocationId/accountId only.'); };
    if (!query || typeof query !== 'object' || Array.isArray(query)) bad();
    // Fastify uses its own empty query prototype. Read only validated own data
    // descriptors, never inherited values or accessors.
    const values = Object.create(null);
    for (const key of Reflect.ownKeys(query)) {
        const descriptor = Object.getOwnPropertyDescriptor(query, key);
        if (!['month', 'rootAllocationId', 'accountId'].includes(key) || !Object.hasOwn(descriptor, 'value')) bad();
        values[key] = descriptor.value;
    }
    let period;
    try { period = parseCashFlowQuery({ month: values.month }); } catch { bad(); }
    const filters = {};
    for (const key of ['rootAllocationId', 'accountId']) {
        if (values[key] !== undefined && (typeof values[key] !== 'string' || !/^[a-fA-F0-9]{24}$/.test(values[key]))) bad();
        filters[key] = values[key]?.toLowerCase() ?? null;
    }
    return { ...period, ...filters };
}

export function summaryAccount(account) {
    if (!account || !text(account.code) || account.code.length > 32 || !text(account.name) ||
        !Object.values(ACCOUNT_TYPE).includes(account.type) || !Object.values(ACCOUNT_STATUS).includes(account.status)) summaryInvalid();
    return { accountId: summaryId(account._id), code: account.code, name: account.name, type: account.type, status: account.status };
}

export function summaryHierarchy(nodes, control) {
    if (!Array.isArray(nodes) || !summaryUint(control?.revision) || !summaryUint(control?.fenceVersion)) summaryInvalid();
    const index = new Map(), roots = [];
    for (const raw of nodes) {
        const key = summaryId(raw?._id);
        if (index.has(key) || !Object.values(ALLOCATION_STATUS).includes(raw.status)) summaryInvalid();
        try {
            const normalized = normalizeCreateAllocationNode({ name: raw.name, nodeKind: raw.nodeKind, parentId: raw.parentId });
            if (normalized.name !== raw.name || raw.parentId === undefined) summaryInvalid();
        } catch { summaryInvalid(); }
        index.set(key, { allocationId: key, parentId: raw.parentId === null ? null : summaryId(raw.parentId),
            name: raw.name, nodeKind: raw.nodeKind, status: raw.status, children: [], depth: 0 });
    }
    for (const node of index.values()) {
        if (node.parentId === null) {
            if (node.nodeKind !== 'GROUP') summaryInvalid();
            roots.push(node);
        } else {
            const parent = index.get(node.parentId);
            if (!parent || parent.nodeKind !== 'GROUP') summaryInvalid();
            parent.children.push(node);
        }
    }
    const compare = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : a.allocationId.localeCompare(b.allocationId);
    roots.sort(compare);
    for (const node of index.values()) node.children.sort(compare);
    const stack = roots.slice().reverse(), preorder = [], visited = new Set();
    while (stack.length) {
        const node = stack.pop();
        if (visited.has(node.allocationId)) summaryInvalid();
        visited.add(node.allocationId); preorder.push(node);
        for (let i = node.children.length - 1; i >= 0; i--) {
            node.children[i].depth = node.depth + 1;
            stack.push(node.children[i]);
        }
    }
    if (visited.size !== nodes.length) summaryInvalid();
    return { index, roots, preorder, revision: control.revision };
}

export function summarySelection(tree, rootAllocationId) {
    const selected = rootAllocationId === null ? null : tree.index.get(rootAllocationId);
    if (rootAllocationId !== null && !selected) throw new CashOutSummaryNotFoundError();
    const roots = selected ? [selected] : tree.roots, stack = roots.slice().reverse(), nodes = [];
    while (stack.length) {
        const node = stack.pop(); nodes.push(node);
        for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
    }
    const ancestorPath = [];
    for (let parent = selected && tree.index.get(selected.parentId); parent; parent = tree.index.get(parent.parentId)) {
        ancestorPath.push({ allocationId: parent.allocationId, name: parent.name, nodeKind: 'GROUP', status: parent.status });
    }
    ancestorPath.reverse();
    return { selected, roots, nodes, ancestorPath, leafIds: nodes.filter(n => n.nodeKind === 'LEAF').map(n => n.allocationId) };
}

function leaf(tree, value) {
    const node = tree.index.get(summaryId(value));
    if (!node || node.nodeKind !== 'LEAF') summaryInvalid();
    return node;
}

export function validateSummaryCashOut(transaction, tree) {
    if (!transaction || !['CASH_OUT','CASH_OUT_REVERSAL'].includes(transaction.type) || transaction.status !== 'POSTED' ||
        !date(transaction.postedAt) || !date(transaction.transactionAt) ||
        !Array.isArray(transaction.physicalEntries) || !Array.isArray(transaction.allocationEntries) ||
        !Array.isArray(transaction.accounts) || transaction.accounts.length !== 1) summaryInvalid();
    const owner = leaf(tree, transaction.allocationId), account = summaryAccount(transaction.accounts[0]);
    if (account.accountId !== summaryId(transaction.accountId)) summaryInvalid();
    for (const entry of [...transaction.physicalEntries, ...transaction.allocationEntries]) summaryId(entry?._id);
    try {
        classifyAccountMovement({ ...transaction, ledgers: transaction.physicalEntries }, account.accountId);
        const classified = classifyAllocationMovement({ ...transaction, ledgers: transaction.allocationEntries }, owner.allocationId);
        if (!['cashOut','reversalCredits'].includes(classified.category)) summaryInvalid();
    } catch { summaryInvalid(); }
    return { transactionId: summaryId(transaction._id), allocationId: owner.allocationId, accountId: account.accountId, amount: transaction.amount };
}

// Preserve selected-LEAF persisted-transition/paired-Reallocation validation,
// including history outside the reporting month. No current policy is consulted.
export function validateSummaryAllocationHistory(envelope, tree) {
    const owner = leaf(tree, envelope?.owner);
    if (!Array.isArray(envelope.parents) || envelope.parents.length !== 1 || !Array.isArray(envelope.entries)) summaryInvalid();
    const parent = envelope.parents[0], txId = summaryId(envelope.transactionId);
    for (const entry of envelope.entries) summaryId(entry?._id);
    if (summaryId(parent?._id) !== txId || !envelope.entries.some(e => summaryId(e._id) === summaryId(envelope._id))) summaryInvalid();
    if (parent.type === 'ALLOCATION_REALLOCATION') {
        leaf(tree, parent.sourceAllocationId); leaf(tree, parent.destinationAllocationId);
    }
    try { classifyAllocationMovement({ ...parent, ledgers: envelope.entries }, owner.allocationId); }
    catch { summaryInvalid(); }
}

// Global CASH_OUT Allocation-ledger identity probe. It intentionally has no
// postedAt filter: a missing parent cannot supply a reporting timestamp.
export function validateSummaryReverseCashOut(envelope, tree) {
    const owner = leaf(tree, envelope?.owner);
    summaryId(envelope._id);
    if (!Array.isArray(envelope.parents) || envelope.parents.length !== 1) summaryInvalid();
    const parent = envelope.parents[0];
    if (summaryId(parent?._id) !== summaryId(envelope.transactionId) || !['CASH_OUT','CASH_OUT_REVERSAL'].includes(parent.type) ||
        !date(parent.postedAt) || summaryId(parent.allocationId) !== owner.allocationId) summaryInvalid();
}

// Same identity-only scope as Account Movement's all-history integrity probe.
export function validateSummaryPhysicalHistory(envelope) {
    const owner = summaryId(envelope?.owner);
    summaryId(envelope._id);
    if (!Array.isArray(envelope.parents) || envelope.parents.length !== 1) summaryInvalid();
    const parent = envelope.parents[0];
    if (summaryId(parent?._id) !== summaryId(envelope.transactionId) || !date(parent.postedAt) ||
        !['CASH_IN', 'CASH_OUT', 'BOOK_TRANSFER', 'CASH_IN_REVERSAL', 'CASH_OUT_REVERSAL'].includes(parent.type) ||
        ![parent.accountId, parent.sourceAccountId, parent.destinationAccountId].some(v => v instanceof ObjectId && v.toHexString() === owner)) summaryInvalid();
}

export function createCashOutSummary({ tree, parsed, cutoff, paymentAccount = null }) {
    if (!date(cutoff)) summaryInvalid();
    const selection = summarySelection(tree, parsed.rootAllocationId), selectedLeaves = new Set(selection.leafIds);
    const metrics = new Map(tree.preorder.map(n => [n.allocationId, { amount:0n,count:0n,ordinaryAmount:0n,ordinaryCount:0n,replacementAmount:0n,replacementCount:0n,reversalAmount:0n,reversalCount:0n }]));
    const seenTransactions = new Set();
    let previous = null;
    return {
        selection,
        add(transaction) {
            const row = validateSummaryCashOut(transaction, tree);
            if (transaction.postedAt < parsed.periodStart || transaction.postedAt >= parsed.periodEndExclusive || transaction.postedAt >= cutoff) summaryInvalid();
            if (seenTransactions.has(row.transactionId)) summaryInvalid();
            seenTransactions.add(row.transactionId);
            const order = { at: transaction.postedAt.toISOString(), id: row.transactionId };
            if (previous && (order.at > previous.at || order.at === previous.at && order.id >= previous.id)) summaryInvalid();
            previous = order;
            if (!selectedLeaves.has(row.allocationId) || parsed.accountId !== null && parsed.accountId !== row.accountId) return row;
            const metric = metrics.get(row.allocationId);
            const category=transaction.type==='CASH_OUT_REVERSAL'?'reversal':transaction.correctionTransactionId?'replacement':'ordinary';
            metric[category+'Amount']+=BigInt(row.amount);metric[category+'Count']++;
            if(category!=='reversal'){metric.amount += BigInt(row.amount); metric.count++;}
            for(const value of Object.values(metric))summaryNumber(value);
            summaryNumber(metric.amount); summaryNumber(metric.count);
            return row;
        },
        finish(snapshotAt) {
            const rolled = new Map([...metrics].map(([id, value]) => [id, { ...value }]));
            for (const node of tree.preorder.slice().reverse()) {
                if (node.parentId !== null) {
                    const source = rolled.get(node.allocationId), target = rolled.get(node.parentId);
                    for(const key of Object.keys(target)){target[key]+=source[key];summaryNumber(target[key]);}
                }
            }
            const total = selection.roots.reduce((n, node) => n + rolled.get(node.allocationId).amount, 0n);
            const count = selection.roots.reduce((n, node) => n + rolled.get(node.allocationId).count, 0n);
            const publicMetrics=m=>{const reporting=cashOutReporting({ordinaryCashOut:{amount:summaryNumber(m.ordinaryAmount),count:summaryNumber(m.ordinaryCount)},replacementDebits:{amount:summaryNumber(m.replacementAmount),count:summaryNumber(m.replacementCount)},reversalCredits:{amount:summaryNumber(m.reversalAmount),count:summaryNumber(m.reversalCount)}});
                return {...reporting,reversalTransactionCount:reporting.reversalCredits.count,activityTransactionCount:summaryNumber(m.count+m.reversalCount)};};
            const complete=selection.roots.reduce((result,node)=>{for(const key of Object.keys(result))result[key]+=rolled.get(node.allocationId)[key];return result;},Object.fromEntries(Object.keys(metrics.values().next().value??{amount:0n,count:0n,ordinaryAmount:0n,ordinaryCount:0n,replacementAmount:0n,replacementCount:0n,reversalAmount:0n,reversalCount:0n}).map(key=>[key,0n])));
            const frontier = selection.selected ? selection.selected.nodeKind === 'LEAF' ? [selection.selected] : selection.selected.children : tree.roots;
            return {
                month: parsed.month, timezone: parsed.timezone, dateBasis: 'postedAt', status: 'POSTED',
                periodStart: parsed.periodStart.toISOString(), periodEndExclusive: parsed.periodEndExclusive.toISOString(),
                cutoffExclusive: cutoff.toISOString(), snapshotAt, metadataBasis: 'current', hierarchyBasis: 'current', hierarchyRevision: tree.revision,
                appliedFilters: { rootAllocationId: parsed.rootAllocationId, accountId: parsed.accountId },
                scope: { kind: parsed.rootAllocationId === null ? 'ALL' : 'SUBTREE', rootAllocationId: parsed.rootAllocationId, ancestorPath: selection.ancestorPath },
                paymentAccount,
                totals: { ...publicMetrics(complete),totalCashOut: summaryNumber(total), uniqueTransactionCount: summaryNumber(count), allocationEntryCount: summaryNumber(count) },
                nodes: selection.nodes.map(node => {
                    const m = rolled.get(node.allocationId);
                    return { allocationId: node.allocationId, parentId: node.parentId, name: node.name, nodeKind: node.nodeKind, status: node.status,
                        ...publicMetrics(m),depth: node.depth - (selection.selected?.depth ?? 0), totalCashOut: summaryNumber(m.amount),
                        uniqueTransactionCount: summaryNumber(m.count), allocationEntryCount: summaryNumber(m.count), shareOfFilteredTotalBps: summaryShare(m.amount, total) };
                }),
                chartNodeIds: frontier.filter(n => rolled.get(n.allocationId).amount > 0n).map(n => n.allocationId)
            };
        }
    };
}
