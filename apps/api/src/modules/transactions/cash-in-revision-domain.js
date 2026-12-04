import { ObjectId } from 'mongodb';
import { isPositiveRupiah } from '@zhr-finance/contracts';
import { calculateBalanceTransition } from '../balances/balance-domain.js';
import { normalizeLedgerEntry } from '../ledger/ledger-domain.js';
import { applyAllocationBalanceMovement } from '../allocations/allocation-balance-domain.js';
import { distributeAllocationAmount } from '../allocations/allocation-policy-domain.js';

// Deliberately isolated: these are planner contracts, not supported posting types.
export const CASH_IN_REVISION_OPERATION = Object.freeze({
    REVERSE: 'REVERSE_CASH_IN',
    CORRECT: 'CORRECT_CASH_IN'
});
export const CASH_IN_REVERSAL_TYPE = 'CASH_IN_REVERSAL';

export class CashInRevisionError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'CashInRevisionError';
        this.code = code;
    }
}

function fail(code, message) { throw new CashInRevisionError(code, message); }
function invalid(message) { fail('DATA_INVALID', message); }
function object(value) {
    return value !== null && typeof value === 'object' &&
        Object.getPrototypeOf(value) === Object.prototype;
}
function id(value) {
    if (!(value instanceof ObjectId)) invalid('Expected an ObjectId');
    return value.toHexString();
}
function same(left, right) { return id(left) === id(right); }
function copyId(value) { return new ObjectId(id(value)); }
function date(value) {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) invalid('Invalid transaction date');
    return value.getTime();
}
function integer(value, label) {
    if (!Number.isSafeInteger(value) || value < 0) invalid(`Invalid ${label}`);
    return value;
}
function checked(value) {
    if (value < -BigInt(Number.MAX_SAFE_INTEGER) || value > BigInt(Number.MAX_SAFE_INTEGER)) {
        fail('BALANCE_OVERFLOW', 'Amount exceeds safe integer range');
    }
    return Number(value);
}

export function normalizeCashInRevisionCommand(input) {
    if (!object(input) || Object.keys(input).some(key =>
        !['operation', 'reason', 'correctedAmount'].includes(key))) {
        fail('VALIDATION_ERROR', 'Invalid Cash In revision command');
    }
    if (!Object.values(CASH_IN_REVISION_OPERATION).includes(input.operation)) {
        fail('VALIDATION_ERROR', 'Unsupported operation');
    }
    if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 500) {
        fail('VALIDATION_ERROR', 'Reason must contain 1–500 characters');
    }
    const correct = input.operation === CASH_IN_REVISION_OPERATION.CORRECT;
    if (correct ? !isPositiveRupiah(input.correctedAmount) : Object.hasOwn(input, 'correctedAmount')) {
        fail('VALIDATION_ERROR', 'Invalid corrected amount for operation');
    }
    return { operation: input.operation, reason: input.reason.trim(),
        ...(correct ? { correctedAmount: input.correctedAmount } : {}) };
}

function assertCashIn(source) {
    if (!object(source)) invalid('Missing original transaction');
    id(source._id); id(source.accountId); id(source.policyId); id(source.postedBy);
    if (source.type !== 'CASH_IN' || source.status !== 'POSTED') {
        fail('NOT_ELIGIBLE', 'Only POSTED Cash In can be revised');
    }
    if (!isPositiveRupiah(source.amount) || !Number.isSafeInteger(source.policyVersion) ||
        source.policyVersion < 1 || !['AUTO', 'MANUAL'].includes(source.origin)) invalid('Invalid original Cash In');
    date(source.transactionAt); date(source.postedAt);
    if (source.description != null && (typeof source.description !== 'string' || source.description.length > 500)) {
        invalid('Invalid original description');
    }
    if (['reversesTransactionId', 'replacementTransactionId', 'operation', 'reason'].some(key => Object.hasOwn(source, key))) {
        invalid('Unexpected reversal fields on Cash In');
    }
    if (Object.hasOwn(source, 'correctionTransactionId')) id(source.correctionTransactionId);
}

// Complete root-to-source correction ancestry, supplied by a trusted snapshot reader.
// No database lookup or claim of concurrent uniqueness is made by this pure function.
function assertLineage(original, lineage, compensation) {
    if (!Array.isArray(lineage) || compensation === undefined) invalid('Resolution evidence is required');
    const seen = new Set([id(original._id)]);
    for (let index = 0; index < lineage.length; index++) {
        const pair = lineage[index];
        if (!object(pair)) invalid('Invalid correction ancestry');
        const source = pair.original;
        const reversal = pair.reversal;
        const child = index + 1 === lineage.length ? original : lineage[index + 1]?.original;
        assertCashIn(source); assertCashIn(child);
        if (index === 0 && Object.hasOwn(source, 'correctionTransactionId')) invalid('Incomplete correction ancestry');
        for (const record of [source, reversal]) {
            if (!object(record) || seen.has(id(record._id))) invalid('Duplicate or cyclic correction ancestry');
            seen.add(id(record._id));
        }
        if (reversal.type !== CASH_IN_REVERSAL_TYPE || reversal.status !== 'POSTED' ||
            reversal.operation !== CASH_IN_REVISION_OPERATION.CORRECT ||
            !same(reversal.reversesTransactionId, source._id) ||
            !same(reversal.replacementTransactionId, child._id) ||
            !same(child.correctionTransactionId, reversal._id) ||
            !same(reversal.accountId, source.accountId) || !same(reversal.postedBy, child.postedBy) ||
            !same(reversal.policyId, source.policyId) || reversal.policyVersion !== source.policyVersion ||
            reversal.origin !== source.origin || Object.hasOwn(reversal, 'correctionTransactionId') ||
            reversal.amount !== source.amount || child.amount === source.amount ||
            !same(source.accountId, child.accountId) || !same(source.policyId, child.policyId) ||
            source.policyVersion !== child.policyVersion || source.origin !== child.origin ||
            (source.description ?? null) !== (child.description ?? null) ||
            date(source.transactionAt) !== date(child.transactionAt) ||
            date(reversal.transactionAt) !== date(reversal.postedAt) ||
            date(reversal.postedAt) !== date(child.postedAt) || date(source.postedAt) > date(child.postedAt)) {
            invalid('Inconsistent correction ancestry');
        }
        try {
            const normalized = normalizeCashInRevisionCommand({
                operation: reversal.operation, reason: reversal.reason, correctedAmount: child.amount
            });
            if (normalized.reason !== reversal.reason) invalid('Stored correction reason must be normalized');
        } catch { invalid('Invalid stored correction reason'); }
    }
    if (lineage.length === 0 && Object.hasOwn(original, 'correctionTransactionId')) invalid('Missing correction ancestry');
    if (compensation !== null) {
        // Any observed existing claim blocks planning; the future writer enforces
        // uniqueness and validates receipts, rather than trusting this evidence alone.
        fail('ALREADY_COMPENSATED', 'Original Cash In has already been compensated');
    }
}

function policyDistribution(policy, original, amount) {
    if (!object(policy) || !same(policy._id, original.policyId) || policy.version !== original.policyVersion) {
        invalid('Historical policy identity mismatch');
    }
    try { return distributeAllocationAmount({ policy, amount }); }
    catch { invalid('Invalid historical policy structure'); }
}

function assertOriginalMovements(original, physical, allocations, distribution) {
    if (!Array.isArray(physical) || physical.length !== 1 || !Array.isArray(allocations)) {
        invalid('Original movement set is incomplete');
    }
    const entry = physical[0];
    if (!object(entry)) invalid('Invalid physical movement');
    try {
        normalizeLedgerEntry(Object.fromEntries(['transactionId', 'accountId', 'entryNo', 'direction',
            'amount', 'sequence', 'balanceBefore', 'balanceAfter'].map(key => [key, entry[key]])));
    } catch { invalid('Invalid original physical ledger transition'); }
    if (!same(entry.transactionId, original._id) || !same(entry.accountId, original.accountId) ||
        entry.entryNo !== 1 || entry.direction !== 'IN' || entry.amount !== original.amount) {
        invalid('Original physical movement mismatch');
    }
    const expected = distribution.filter(row => row.amount > 0);
    if (allocations.length !== expected.length) invalid('Original allocation coverage mismatch');
    const byOwner = new Map();
    const entryNumbers = new Set();
    let total = 0n;
    for (const row of allocations) {
        if (!object(row)) invalid('Invalid original allocation movement');
        const key = id(row.allocationId);
        if (byOwner.has(key) || entryNumbers.has(row.entryNo)) invalid('Duplicate original allocation movement');
        byOwner.set(key, row); entryNumbers.add(row.entryNo);
        if (!same(row.transactionId, original._id) || row.transactionType !== 'CASH_IN' || row.direction !== 'IN') {
            invalid('Original allocation relationship mismatch');
        }
        try {
            const result = applyAllocationBalanceMovement({
                movement: { allocationId: row.allocationId, transactionId: row.transactionId,
                    transactionType: row.transactionType, entryNo: row.entryNo, direction: row.direction, amount: row.amount },
                currentBalance: { allocationId: row.allocationId, balance: row.balanceBefore, sequence: row.sequence - 1 },
                node: { _id: row.allocationId, nodeKind: 'LEAF', status: 'ACTIVE' }
            });
            if (result.balanceAfter !== row.balanceAfter || result.sequence !== row.sequence) invalid('Allocation transition mismatch');
        } catch { invalid('Invalid original allocation ledger transition'); }
        total += BigInt(row.amount);
    }
    expected.forEach((row, index) => {
        const stored = byOwner.get(id(row.allocationId));
        if (!stored || stored.amount !== row.amount || stored.entryNo !== index + 1) {
            invalid('Original allocations do not match historical attribution');
        }
    });
    if (total !== BigInt(original.amount)) invalid('Original allocation amounts do not reconcile');
    return [...byOwner.values()].sort((a, b) => a.entryNo - b.entryNo);
}

function indexNodes(nodes) {
    if (!Array.isArray(nodes)) invalid('Allocation nodes are required');
    const result = new Map();
    for (const node of nodes) {
        if (!object(node) || result.has(id(node._id)) || !['GROUP', 'LEAF'].includes(node.nodeKind) ||
            !['ACTIVE', 'INACTIVE', 'ARCHIVED'].includes(node.status)) invalid('Invalid or duplicate allocation metadata');
        if (node.parentId !== null) id(node.parentId);
        result.set(id(node._id), node);
    }
    return result;
}
function assertOwner(key, nodes) {
    let node = nodes.get(key);
    if (!node || node.nodeKind !== 'LEAF') invalid('Referenced LEAF is unavailable');
    const seen = new Set();
    while (node) {
        const current = id(node._id);
        if (seen.has(current)) invalid('Cyclic owner hierarchy');
        seen.add(current);
        if (node.status !== 'ACTIVE') fail('NOT_ELIGIBLE', 'Referenced allocation owner or ancestor is not ACTIVE');
        if (node.parentId === null) {
            if (node.nodeKind !== 'GROUP') invalid('ROOT LEAF is unsupported');
            return;
        }
        node = nodes.get(id(node.parentId));
        if (!node || node.nodeKind !== 'GROUP') invalid('Referenced GROUP parent is unavailable');
    }
}

function transitions(balance, counter, credit, debit) {
    let current = integer(balance, 'current balance');
    let version = integer(counter, 'guard counter');
    const steps = [];
    for (const [stage, direction, amount] of [['REPLACEMENT', 'IN', credit], ['REVERSAL', 'OUT', debit]]) {
        if (amount === 0) continue;
        // Reuse existing non-negative, safe-integer and sequence/version rules.
        const result = calculateBalanceTransition({ balanceBefore: current, versionBefore: version, direction, amount });
        steps.push({ stage, ...result });
        current = result.balanceAfter; version = result.versionAfter;
    }
    return { balanceBefore: balance, balanceAfter: current,
        netChange: checked(BigInt(credit) - BigInt(debit)), steps };
}

/**
 * Trusted snapshot input only. This returns arithmetic, not write commands or
 * transaction records. Callers must revalidate and enforce CAS/unique claims in
 * one transaction; a preview never reserves funds. Missing guards mean zero
 * only for a historical zero-share LEAF receiving its first replacement credit.
 */
export function planCashInRevision({ command: input, original, policy, physicalMovements,
    allocationMovements, account, physicalGuard, allocationNodes, allocationGuards,
    lineage, compensation }) {
    const command = normalizeCashInRevisionCommand(input);
    assertCashIn(original);
    assertLineage(original, lineage, compensation);
    const correct = command.operation === CASH_IN_REVISION_OPERATION.CORRECT;
    if (correct && command.correctedAmount === original.amount) fail('VALIDATION_ERROR', 'Corrected amount must differ');
    const historical = policyDistribution(policy, original, original.amount);
    const stored = assertOriginalMovements(original, physicalMovements, allocationMovements, historical);
    const replacement = correct ? policyDistribution(policy, original, command.correctedAmount).filter(row => row.amount > 0) : [];
    if (!object(account) || !same(account._id, original.accountId)) invalid('Physical account identity mismatch');
    if (account.status !== 'ACTIVE') fail('NOT_ELIGIBLE', 'Physical account is not ACTIVE');
    if (physicalGuard === undefined || (physicalGuard !== null &&
        (!object(physicalGuard) || !same(physicalGuard.accountId, original.accountId)))) invalid('Invalid physical guard');
    if (physicalGuard === null) invalid('Original physical credit requires an existing guard');
    integer(physicalGuard.balance, 'physical balance'); integer(physicalGuard.version, 'physical version');
    if (physicalGuard.version < physicalMovements[0].sequence ||
        (physicalGuard.version === physicalMovements[0].sequence && physicalGuard.balance !== physicalMovements[0].balanceAfter)) {
        invalid('Physical guard precedes or contradicts original credit');
    }
    const physical = transitions(physicalGuard.balance, physicalGuard.version,
        correct ? command.correctedAmount : 0, original.amount);
    if (!Array.isArray(allocationGuards)) invalid('Allocation guards are required');
    const guards = new Map();
    for (const guard of allocationGuards) {
        if (!object(guard) || guards.has(id(guard.allocationId))) invalid('Invalid or duplicate allocation guard');
        integer(guard.balance, 'allocation balance'); integer(guard.sequence, 'allocation sequence');
        if (guard.sequence === 0 && guard.balance !== 0) invalid('Invalid allocation guard sequence');
        guards.set(id(guard.allocationId), guard);
    }
    const nodes = indexNodes(allocationNodes);
    const oldById = new Map(stored.map(row => [id(row.allocationId), row]));
    const newById = new Map(replacement.map(row => [id(row.allocationId), row]));
    const keys = [...new Set([...oldById.keys(), ...newById.keys()])].sort();
    const allocations = keys.map(key => {
        assertOwner(key, nodes);
        const guard = guards.get(key);
        const previous = oldById.get(key);
        if (previous && (!guard || guard.sequence < previous.sequence ||
            (guard.sequence === previous.sequence && guard.balance !== previous.balanceAfter))) {
            invalid('Allocation guard precedes or contradicts original credit');
        }
        return { allocationId: new ObjectId(key), ...transitions(guard?.balance ?? 0, guard?.sequence ?? 0,
            newById.get(key)?.amount ?? 0, oldById.get(key)?.amount ?? 0) };
    });
    return {
        ...command, originalTransactionId: copyId(original._id), plannedResolutionState: correct ? 'CORRECTED' : 'REVERSED',
        reversal: { transactionType: CASH_IN_REVERSAL_TYPE, amount: original.amount,
            physicalMovement: { accountId: copyId(original.accountId), entryNo: 1, direction: 'OUT', amount: physicalMovements[0].amount },
            allocationMovements: stored.map(row => ({ allocationId: copyId(row.allocationId), entryNo: row.entryNo, direction: 'OUT', amount: row.amount })) },
        replacement: correct ? { transactionType: 'CASH_IN', amount: command.correctedAmount,
            accountId: copyId(original.accountId), origin: original.origin, transactionAt: new Date(date(original.transactionAt)),
            description: original.description ?? null,
            policyId: copyId(policy._id), policyVersion: policy.version,
            allocationMovements: replacement.map((row, index) => ({ allocationId: copyId(row.allocationId), entryNo: index + 1, direction: 'IN', amount: row.amount })) } : null,
        impact: { physical: { accountId: copyId(original.accountId), ...physical }, allocations }
    };
}
