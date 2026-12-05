import { ObjectId } from 'mongodb';

// Isolated domain vocabulary only. No shared posting/read type is enabled here.
export const CASH_OUT_REVISION_OPERATION = Object.freeze({
    REVERSE: 'REVERSE_CASH_OUT',
    CORRECT: 'CORRECT_CASH_OUT'
});
export const CASH_OUT_REVERSAL_TYPE = 'CASH_OUT_REVERSAL';
// Bounds on supplied evidence, not a promise about future reader traversal.
export const CASH_OUT_REVISION_LIMITS = Object.freeze({ records: 1000, allocationNodes: 1000 });

export class CashOutRevisionError extends Error {
    constructor(code, message, details = {}) {
        super(message);
        this.name = 'CashOutRevisionError';
        this.code = code;
        Object.assign(this, details);
    }
}

const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const own = (value, key) => Object.hasOwn(value, key);
const plain = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const uint = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => uint(value) && value > 0;
const fail = (code, message, details) => { throw new CashOutRevisionError(code, message, details); };
const invalid = message => fail('DATA_INVALID', message);
function id(value) {
    if (!(value instanceof ObjectId)) invalid('Expected an ObjectId');
    return value.toHexString();
}
const same = (a, b) => id(a) === id(b);
const copyId = value => new ObjectId(id(value));
function timestamp(value) {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) invalid('Invalid persisted timestamp');
    return value.getTime();
}

export function normalizeCashOutRevisionCommand(input) {
    if (!plain(input) || Reflect.ownKeys(input).some(key =>
        !['operation', 'reason', 'correctedAmount'].includes(key) ||
        !Object.getOwnPropertyDescriptor(input, key).enumerable ||
        !own(Object.getOwnPropertyDescriptor(input, key), 'value'))) {
        fail('VALIDATION_ERROR', 'Invalid Cash Out revision command');
    }
    if (!Object.values(CASH_OUT_REVISION_OPERATION).includes(input.operation)) {
        fail('VALIDATION_ERROR', 'Unsupported Cash Out revision operation');
    }
    if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 500) {
        fail('VALIDATION_ERROR', 'Reason must contain 1–500 characters');
    }
    const correct = input.operation === CASH_OUT_REVISION_OPERATION.CORRECT;
    if (correct ? !positive(input.correctedAmount) : own(input, 'correctedAmount')) {
        fail('VALIDATION_ERROR', 'Invalid corrected amount for operation');
    }
    return { operation: input.operation, reason: input.reason.trim(),
        ...(correct ? { correctedAmount: input.correctedAmount } : {}) };
}

function assertCashOut(row, selected = false) {
    if (!plain(row)) invalid('Missing Cash Out source');
    if (row.type !== 'CASH_OUT' || row.status !== 'POSTED') {
        fail(selected ? 'NOT_ELIGIBLE' : 'DATA_INVALID', 'Source must be POSTED CASH_OUT');
    }
    id(row._id); id(row.accountId); id(row.allocationId); id(row.postedBy);
    if (!positive(row.amount) || typeof row.transactionNo !== 'string' || !row.transactionNo.trim()) invalid('Invalid Cash Out identity or amount');
    timestamp(row.transactionAt); timestamp(row.postedAt);
    if (row.description != null && (typeof row.description !== 'string' || row.description.length > 500)) invalid('Invalid source description');
    if (['origin', 'policyId', 'policyVersion', 'reversesTransactionId', 'replacementTransactionId', 'operation', 'reason'].some(key => own(row, key))) {
        invalid('Foreign revision or policy fields on Cash Out');
    }
    if (own(row, 'correctionTransactionId')) id(row.correctionTransactionId);
    if (own(row, 'resolutionState')) {
        if (!['NONE', 'REVERSED', 'CORRECTED'].includes(row.resolutionState)) invalid('Invalid source resolution');
        if (selected && row.resolutionState !== 'NONE') fail('ALREADY_COMPENSATED', 'Source is already resolved');
    }
    if (own(row, 'compensationTransactionId')) {
        id(row.compensationTransactionId);
        if (selected) fail('ALREADY_COMPENSATED', 'Source has a direct compensation');
    }
}

function assertReversal(row, source, correct) {
    if (!plain(row)) invalid('Missing compensation record');
    id(row._id); id(row.postedBy);
    if (row.type !== CASH_OUT_REVERSAL_TYPE || row.status !== 'POSTED' ||
        typeof row.transactionNo !== 'string' || !row.transactionNo.trim() ||
        row.operation !== (correct ? CASH_OUT_REVISION_OPERATION.CORRECT : CASH_OUT_REVISION_OPERATION.REVERSE) ||
        !same(row.reversesTransactionId, source._id) || same(row._id, source._id) ||
        !same(row.accountId, source.accountId) || !same(row.allocationId, source.allocationId) || row.amount !== source.amount ||
        ['origin', 'policyId', 'policyVersion', 'correctionTransactionId', 'compensationTransactionId', 'resolutionState'].some(key => own(row, key)) ||
        typeof row.reason !== 'string' || !row.reason || row.reason.trim() !== row.reason || row.reason.length > 500 ||
        timestamp(row.transactionAt) !== timestamp(row.postedAt) || timestamp(row.postedAt) < timestamp(source.postedAt)) {
        invalid('Invalid typed Cash Out compensation');
    }
    if (correct) {
        id(row.replacementTransactionId);
        if (same(row.replacementTransactionId, source._id) || same(row.replacementTransactionId, row._id)) invalid('Invalid replacement identity');
    } else if (own(row, 'replacementTransactionId')) invalid('Full reversal cannot have a replacement');
}

// A trusted future snapshot reader supplies complete root-to-source ancestry and
// an explicit compensation lookup result. Pure input cannot prove DB completeness.
function assertLineage(original, lineage, compensation) {
    if (!Array.isArray(lineage) || compensation === undefined) invalid('Complete resolution evidence is required');
    if (lineage.length * 2 + 1 > CASH_OUT_REVISION_LIMITS.records) fail('REVISION_LIMIT_EXCEEDED', 'Revision evidence exceeds the domain record budget');
    const seen = new Set([id(original._id)]);
    for (let index = 0; index < lineage.length; index++) {
        const pair = lineage[index];
        if (!plain(pair)) invalid('Invalid ancestry pair');
        const source = pair.original, reversal = pair.reversal;
        const child = index + 1 === lineage.length ? original : lineage[index + 1]?.original;
        assertCashOut(source); assertCashOut(child);
        if (index === 0 && own(source, 'correctionTransactionId')) invalid('Missing root ancestor');
        assertReversal(reversal, source, true);
        for (const row of [source, reversal]) {
            if (seen.has(id(row._id))) invalid('Duplicate or cyclic ancestry');
            seen.add(id(row._id));
        }
        if (!same(reversal.replacementTransactionId, child._id) || !same(child.correctionTransactionId, reversal._id) ||
            !same(child.accountId, source.accountId) || !same(child.allocationId, source.allocationId) ||
            !same(child.postedBy, reversal.postedBy) || child.amount === source.amount ||
            (child.description ?? null) !== (source.description ?? null) ||
            timestamp(child.transactionAt) !== timestamp(source.transactionAt) || timestamp(child.postedAt) !== timestamp(reversal.postedAt) ||
            own(source, 'resolutionState') && source.resolutionState !== 'CORRECTED' ||
            own(source, 'compensationTransactionId') && !same(source.compensationTransactionId, reversal._id)) {
            invalid('Inconsistent Cash Out ancestry');
        }
    }
    if (lineage.length === 0 && own(original, 'correctionTransactionId')) invalid('Orphan replacement');
    if (compensation !== null) {
        if (!plain(compensation) || !['REVERSE_CASH_OUT', 'CORRECT_CASH_OUT'].includes(compensation.operation)) invalid('Malformed compensation evidence');
        assertReversal(compensation, original, compensation.operation === CASH_OUT_REVISION_OPERATION.CORRECT);
        if (seen.has(id(compensation._id))) invalid('Compensation duplicates ancestry');
        fail('ALREADY_COMPENSATED', 'Source has a direct compensation');
    }
}

function originalDebit(rows, source, dimension) {
    if (!Array.isArray(rows) || rows.length !== 1 || !plain(rows[0])) invalid('Exactly one original debit per dimension is required');
    const row = rows[0], owner = dimension === 'physical' ? 'accountId' : 'allocationId';
    if (!same(row.transactionId, source._id) || !same(row[owner], source[owner]) ||
        row.direction !== 'OUT' || row.entryNo !== 1 || row.amount !== source.amount ||
        !positive(row.sequence) || !uint(row.balanceBefore) || !uint(row.balanceAfter) ||
        row.sequence === 1 && row.balanceBefore !== 0 ||
        (dimension === 'allocation' || own(row, 'transactionType')) && row.transactionType !== 'CASH_OUT' ||
        BigInt(row.balanceBefore) - BigInt(row.amount) !== BigInt(row.balanceAfter)) {
        invalid('Original ledger identity, classification or transition is invalid');
    }
    return row;
}

function assertOwners(original, account, allocationNodes) {
    if (!plain(account) || !same(account._id, original.accountId) || !['ACTIVE', 'INACTIVE'].includes(account.status)) invalid('Invalid Physical Account metadata');
    if (account.status !== 'ACTIVE') fail('NOT_ELIGIBLE', 'Physical Account must be ACTIVE', { dimension: 'physical' });
    if (!Array.isArray(allocationNodes)) invalid('Allocation ancestor evidence is required');
    if (allocationNodes.length > CASH_OUT_REVISION_LIMITS.allocationNodes) fail('REVISION_LIMIT_EXCEEDED', 'Allocation evidence exceeds the domain node budget');
    const nodes = new Map();
    for (const node of allocationNodes) {
        if (!plain(node) || nodes.has(id(node._id)) || !['GROUP', 'LEAF'].includes(node.nodeKind) ||
            !['ACTIVE', 'INACTIVE', 'ARCHIVED'].includes(node.status)) invalid('Malformed or duplicate allocation metadata');
        if (node.parentId !== null) id(node.parentId);
        nodes.set(id(node._id), node);
    }
    let node = nodes.get(id(original.allocationId));
    if (!node) invalid('Missing original Allocation owner');
    if (node.nodeKind !== 'LEAF') fail('NOT_ELIGIBLE', 'Allocation owner must be LEAF', { dimension: 'allocation' });
    const seen = new Set();
    while (node) {
        const key = id(node._id);
        if (seen.has(key)) invalid('Cyclic allocation hierarchy');
        seen.add(key);
        if (node.status !== 'ACTIVE') fail('NOT_ELIGIBLE', 'Allocation owner and every ancestor must be ACTIVE', { dimension: 'allocation' });
        if (node.parentId === null) {
            if (node.nodeKind !== 'GROUP') invalid('ROOT LEAF is unsupported');
            break;
        }
        node = nodes.get(id(node.parentId));
        if (!node || node.nodeKind !== 'GROUP') invalid('Missing or invalid GROUP ancestor');
    }
    // Contract: referenced LEAF plus its complete ancestors, not arbitrary partial trees.
    if (seen.size !== nodes.size) invalid('Unrelated or disconnected allocation evidence');
}

function currentGuard(guard, owner, ownerId, counter, debit) {
    if (!plain(guard) || !same(guard[owner], ownerId) || !uint(guard.balance) || !uint(guard[counter]) ||
        guard[counter] < debit.sequence || guard[counter] === debit.sequence && guard.balance !== debit.balanceAfter) {
        invalid('Missing, malformed or inconsistent current balance guard');
    }
}

function transitions(balance, counter, credit, debit, dimension) {
    let current = balance, version = counter;
    const steps = [];
    for (const [stage, direction, amount] of [['REVERSAL', 'IN', credit], ['REPLACEMENT', 'OUT', debit]]) {
        if (amount === 0) continue;
        if (version === Number.MAX_SAFE_INTEGER) fail('COUNTER_OVERFLOW', 'Balance counter or sequence is exhausted', { dimension, stage });
        const after = BigInt(current) + (direction === 'IN' ? BigInt(amount) : -BigInt(amount));
        if (after > MAX) fail('BALANCE_OVERFLOW', 'Intermediate or final balance exceeds the safe integer range', { dimension, stage });
        if (after < 0n) fail(dimension === 'physical' ? 'INSUFFICIENT_PHYSICAL_BALANCE' : 'INSUFFICIENT_ALLOCATION_BALANCE', 'Replacement debit exceeds available balance after reversal', { dimension, stage });
        const next = Number(after);
        steps.push({ stage, direction, amount, balanceBefore: current, balanceAfter: next,
            counterBefore: version, counterAfter: version + 1, sequence: version + 1 });
        current = next; version++;
    }
    return { balanceBefore: balance, balanceAfter: current, netChange: Number(BigInt(credit) - BigInt(debit)), steps };
}

/**
 * Pure arithmetic over trusted same-snapshot evidence. Does not authorize, query,
 * claim uniqueness, allocate identities/timestamps, mutate a guard or post money.
 */
export function planCashOutRevision(input) {
    if (!plain(input) || Reflect.ownKeys(input).some(key => ![
        'command', 'original', 'physicalMovements', 'allocationMovements', 'account',
        'physicalGuard', 'allocationNodes', 'allocationGuard', 'lineage', 'compensation'
    ].includes(key))) invalid('Invalid planner evidence');
    const { original, physicalMovements, allocationMovements, account, physicalGuard,
        allocationNodes, allocationGuard, lineage, compensation } = input;
    const command = normalizeCashOutRevisionCommand(input.command);
    assertCashOut(original, true);
    assertLineage(original, lineage, compensation);
    const correct = command.operation === CASH_OUT_REVISION_OPERATION.CORRECT;
    if (correct && command.correctedAmount === original.amount) fail('VALIDATION_ERROR', 'Corrected amount must differ from source');
    const physicalDebit = originalDebit(physicalMovements, original, 'physical');
    const allocationDebit = originalDebit(allocationMovements, original, 'allocation');
    assertOwners(original, account, allocationNodes);
    currentGuard(physicalGuard, 'accountId', original.accountId, 'version', physicalDebit);
    currentGuard(allocationGuard, 'allocationId', original.allocationId, 'sequence', allocationDebit);
    const debit = correct ? command.correctedAmount : 0;
    const physical = transitions(physicalGuard.balance, physicalGuard.version, physicalDebit.amount, debit, 'physical');
    const allocation = transitions(allocationGuard.balance, allocationGuard.sequence, allocationDebit.amount, debit, 'allocation');
    const movement = (owner, value, direction, amount) => ({ [owner]: copyId(value), entryNo: 1, direction, amount });
    return {
        ...command, originalTransactionId: copyId(original._id), plannedResolutionState: correct ? 'CORRECTED' : 'REVERSED',
        movementOrder: correct ? ['REVERSAL', 'REPLACEMENT'] : ['REVERSAL'],
        reversal: { transactionType: CASH_OUT_REVERSAL_TYPE, reversesTransactionId: copyId(original._id),
            accountId: copyId(original.accountId), allocationId: copyId(original.allocationId), amount: original.amount,
            transactionAtBasis: 'OPERATION_TIME',
            physicalMovement: movement('accountId', original.accountId, 'IN', physicalDebit.amount),
            allocationMovements: [movement('allocationId', original.allocationId, 'IN', allocationDebit.amount)] },
        replacement: correct ? { transactionType: 'CASH_OUT', amount: debit,
            accountId: copyId(original.accountId), allocationId: copyId(original.allocationId),
            transactionAt: new Date(timestamp(original.transactionAt)), description: original.description ?? null,
            physicalMovement: movement('accountId', original.accountId, 'OUT', debit),
            allocationMovements: [movement('allocationId', original.allocationId, 'OUT', debit)] } : null,
        impact: { physical: { accountId: copyId(original.accountId), ...physical },
            allocations: [{ allocationId: copyId(original.allocationId), ...allocation }] }
    };
}
