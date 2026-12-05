import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId, BSON } from 'mongodb';
import { TRANSACTION_TYPE, READ_TRANSACTION_TYPE } from '@zhr-finance/contracts';
import {
    CASH_OUT_REVERSAL_TYPE, CASH_OUT_REVISION_OPERATION, CASH_OUT_REVISION_LIMITS,
    CashOutRevisionError, normalizeCashOutRevisionCommand, planCashOutRevision
} from '../src/modules/transactions/cash-out-revision-domain.js';
import { normalizeAllocationBalanceMovement, normalizeAllocationReversalMovement } from '../src/modules/allocations/allocation-balance-domain.js';

const MAX = Number.MAX_SAFE_INTEGER;
const oid = n => new ObjectId(n.toString(16).padStart(24, '0'));
const snapshot = value => BSON.EJSON.stringify(value, null, 0, { relaxed: false });
function fixture({ amount = 1000, correctedAmount, physical = 500, allocation = 500 } = {}) {
    const original = { _id: oid(1), transactionNo: 'CO-20261201-' + 'A'.repeat(32), type: 'CASH_OUT', status: 'POSTED',
        accountId: oid(2), allocationId: oid(4), amount, postedBy: oid(3),
        transactionAt: new Date('2026-11-01T03:00:00Z'), postedAt: new Date('2026-12-01T03:00:00Z'), description: 'Original expense' };
    const balanceBefore = amount > MAX - 500 ? amount : amount + 500;
    const entry = { transactionId: original._id, direction: 'OUT', entryNo: 1, amount,
        sequence: 2, balanceBefore, balanceAfter: balanceBefore - amount };
    return { command: correctedAmount === undefined ? { operation: 'REVERSE_CASH_OUT', reason: '  Incorrect expense  ' } :
        { operation: 'CORRECT_CASH_OUT', correctedAmount, reason: 'Correct expense amount' },
    original, physicalMovements: [{ ...entry, accountId: original.accountId }],
    allocationMovements: [{ ...entry, allocationId: original.allocationId, transactionType: 'CASH_OUT' }],
    account: { _id: original.accountId, status: 'ACTIVE' },
    physicalGuard: { accountId: original.accountId, balance: physical, version: 10 },
    allocationGuard: { allocationId: original.allocationId, balance: allocation, sequence: 10 },
    allocationNodes: [{ _id: original.allocationId, parentId: oid(5), nodeKind: 'LEAF', status: 'ACTIVE' },
        { _id: oid(5), parentId: null, nodeKind: 'GROUP', status: 'ACTIVE' }],
    lineage: [], compensation: null };
}
function rejects(f, code = 'DATA_INVALID', details = {}) {
    const before = snapshot(f);
    assert.throws(() => planCashOutRevision(f), error => {
        assert.ok(error instanceof CashOutRevisionError);
        assert.equal(error.code, code);
        for (const [key, value] of Object.entries(details)) assert.equal(error[key], value);
        return true;
    });
    assert.equal(snapshot(f), before, 'Rejected planning must not mutate evidence');
}
function correctionChain(depth = 1) {
    const f = fixture({ amount: 1200, correctedAmount: 1300 });
    let source = { ...f.original, _id: oid(1000), amount: 1000 };
    for (let index = 0; index < depth; index++) {
        const at = new Date(Date.UTC(2026, 11, 5, 0, 0, index));
        const reversalId = oid(1001 + index * 2);
        const child = { ...source, _id: index === depth - 1 ? f.original._id : oid(1002 + index * 2),
            amount: index === depth - 1 ? 1200 : 1001 + index, correctionTransactionId: reversalId,
            postedAt: at, postedBy: oid(9000 + index) };
        f.lineage.push({ original: source, reversal: { _id: reversalId, transactionNo: 'COR-' + reversalId.toHexString(), type: CASH_OUT_REVERSAL_TYPE, status: 'POSTED',
            operation: 'CORRECT_CASH_OUT', accountId: source.accountId, allocationId: source.allocationId,
            amount: source.amount, reversesTransactionId: source._id, replacementTransactionId: child._id,
            reason: 'Correction', postedBy: child.postedBy, postedAt: at, transactionAt: at } });
        source = child;
    }
    f.original = source;
    for (const row of [...f.physicalMovements, ...f.allocationMovements]) { row.transactionId = source._id; row.sequence = 2 + depth * 2; }
    f.physicalGuard.version = 10 + depth * 2; f.allocationGuard.sequence = 10 + depth * 2;
    return f;
}
function compensation(f, correct = false) {
    const at = new Date('2026-12-02T03:00:00Z');
    return { _id: oid(80), transactionNo: 'COR-synthetic', type: CASH_OUT_REVERSAL_TYPE, status: 'POSTED',
        operation: correct ? 'CORRECT_CASH_OUT' : 'REVERSE_CASH_OUT',
        reversesTransactionId: f.original._id, ...(correct ? { replacementTransactionId: oid(81) } : {}),
        accountId: f.original.accountId, allocationId: f.original.allocationId, amount: f.original.amount,
        postedBy: oid(82), reason: 'Prior operation', transactionAt: at, postedAt: at };
}

test('full reversal credits exactly one persisted physical and LEAF debit, no policy or redistribution', () => {
    const f = fixture(), before = snapshot(f), plan = planCashOutRevision(f);
    assert.equal(plan.reason, 'Incorrect expense'); assert.equal(plan.reversal.transactionType, CASH_OUT_REVERSAL_TYPE);
    assert.equal(plan.plannedResolutionState, 'REVERSED'); assert.equal(plan.replacement, null);
    assert.deepEqual(plan.movementOrder, ['REVERSAL']);
    assert.deepEqual(plan.reversal.physicalMovement, { accountId: f.original.accountId, entryNo: 1, direction: 'IN', amount: 1000 });
    assert.deepEqual(plan.reversal.allocationMovements, [{ allocationId: f.original.allocationId, entryNo: 1, direction: 'IN', amount: 1000 }]);
    assert.equal(plan.impact.physical.balanceAfter, 1500); assert.equal(plan.impact.allocations[0].balanceAfter, 1500);
    assert.equal(plan.impact.physical.netChange, 1000); assert.equal(f.original.status, 'POSTED');
    assert.equal(plan.reversal.transactionAtBasis, 'OPERATION_TIME'); assert.equal('postedAt' in plan.reversal, false);
    assert.equal('policyId' in plan.reversal, false); assert.equal(snapshot(f), before);
});
for (const correctedAmount of [900, 1100]) test(`correction ${correctedAmount} is reversal-first, preserves every independent movement and counter`, () => {
    const plan = planCashOutRevision(fixture({ correctedAmount }));
    assert.equal(plan.plannedResolutionState, 'CORRECTED'); assert.deepEqual(plan.movementOrder, ['REVERSAL', 'REPLACEMENT']);
    assert.equal(plan.replacement.transactionType, 'CASH_OUT'); assert.equal(plan.replacement.amount, correctedAmount);
    for (const impact of [plan.impact.physical, ...plan.impact.allocations]) {
        assert.equal(impact.netChange, 1000 - correctedAmount); assert.equal(impact.balanceAfter, 1500 - correctedAmount);
        assert.deepEqual(impact.steps.map(s => [s.stage, s.direction, s.amount]), [['REVERSAL', 'IN', 1000], ['REPLACEMENT', 'OUT', correctedAmount]]);
        assert.deepEqual(impact.steps.map(s => [s.counterBefore, s.counterAfter, s.sequence]), [[10, 11, 11], [11, 12, 12]]);
        assert.equal(impact.steps[0].balanceAfter, impact.steps[1].balanceBefore);
    }
});
test('full reversal from zero balances credits the full original amount', () => {
    const p = planCashOutRevision(fixture({ physical: 0, allocation: 0 }));
    assert.equal(p.impact.physical.balanceAfter, 1000); assert.equal(p.impact.allocations[0].balanceAfter, 1000);
});
test('higher correction may use restored funds and end exactly at zero', () => {
    const p = planCashOutRevision(fixture({ correctedAmount: 1500 }));
    assert.equal(p.impact.physical.balanceAfter, 0); assert.equal(p.impact.allocations[0].balanceAfter, 0);
});
for (const dimension of ['physical', 'allocation']) {
    test(`${dimension} insufficiency is independently classified`, () => {
        const f = fixture({ correctedAmount: 1300, [dimension]: 200 });
        rejects(f, dimension === 'physical' ? 'INSUFFICIENT_PHYSICAL_BALANCE' : 'INSUFFICIENT_ALLOCATION_BALANCE', { dimension, stage: 'REPLACEMENT' });
    });
    for (const correct of [false, true]) test(`${dimension} intermediate credit overflow rejects ${correct ? 'correction with representable final net' : 'full reversal'}`, () => {
        const f = fixture({ ...(correct ? { correctedAmount: 900 } : {}), [dimension]: MAX - 500 });
        rejects(f, 'BALANCE_OVERFLOW', { dimension, stage: 'REVERSAL' });
    });
    for (const [counter, correct, stage] of [[MAX, false, 'REVERSAL'], [MAX, true, 'REVERSAL'], [MAX - 1, true, 'REPLACEMENT']]) {
        test(`${dimension} counter capacity ${counter}, correction=${correct}`, () => {
            const f = fixture(correct ? { correctedAmount: 900 } : {});
            if (dimension === 'physical') f.physicalGuard.version = counter; else f.allocationGuard.sequence = counter;
            rejects(f, 'COUNTER_OVERFLOW', { dimension, stage });
        });
    }
}
test('maximum safe original reversal and maximum safe replacement are exact', () => {
    const r = planCashOutRevision(fixture({ amount: MAX, physical: 0, allocation: 0 }));
    assert.equal(r.impact.physical.balanceAfter, MAX); assert.equal(r.impact.allocations[0].balanceAfter, MAX);
    const p = planCashOutRevision(fixture({ amount: MAX - 1, correctedAmount: MAX, physical: 1, allocation: 1 }));
    assert.equal(p.impact.physical.steps[0].balanceAfter, MAX); assert.equal(p.impact.physical.balanceAfter, 0);
    assert.equal(p.impact.physical.netChange, -1); assert.equal(p.impact.allocations[0].balanceAfter, 0);
});
test('last available counter can support one reversal; two available counters support correction', () => {
    const f = fixture(); f.physicalGuard.version = MAX - 1; f.allocationGuard.sequence = MAX - 1;
    const p = planCashOutRevision(f); assert.equal(p.impact.physical.steps[0].sequence, MAX);
    f.command = { operation: 'CORRECT_CASH_OUT', reason: 'Valid', correctedAmount: 900 };
    f.physicalGuard.version = MAX - 2; f.allocationGuard.sequence = MAX - 2;
    assert.equal(planCashOutRevision(f).impact.allocations[0].steps[1].sequence, MAX);
});
test('independent BigInt oracle covers multiple amounts and unequal owner balances', () => {
    for (const a of [1, 3, 1000]) for (const c of [1, 2, 999, 1500]) for (const bp of [0, 2, 500]) for (const bl of [0, 1, 700]) {
        if (a === c) continue;
        const f = fixture({ amount: a, correctedAmount: c, physical: bp, allocation: bl });
        const p = BigInt(bp) + BigInt(a) - BigInt(c), l = BigInt(bl) + BigInt(a) - BigInt(c);
        if (p < 0n) rejects(f, 'INSUFFICIENT_PHYSICAL_BALANCE');
        else if (l < 0n) rejects(f, 'INSUFFICIENT_ALLOCATION_BALANCE');
        else { const plan = planCashOutRevision(f); assert.equal(BigInt(plan.impact.physical.balanceAfter), p); assert.equal(BigInt(plan.impact.allocations[0].balanceAfter), l); }
    }
});

for (const amount of [0, -1, 1.5, NaN, Infinity, MAX + 1, '900', 900n, null, undefined]) test(`rejects invalid corrected amount ${String(amount)}`, () => {
    const f = fixture(); f.command = { operation: 'CORRECT_CASH_OUT', reason: 'Reason', correctedAmount: amount }; rejects(f, 'VALIDATION_ERROR');
});
test('same-amount correction is a validation error, zero cannot cancel via correction', () => rejects(fixture({ correctedAmount: 1000 }), 'VALIDATION_ERROR'));
for (const reason of ['', ' \n ', 'x'.repeat(501), null, undefined, 1, [], {}]) test(`rejects reason ${typeof reason}/${String(reason).slice(0, 16)}`, () => {
    const f = fixture(); f.command.reason = reason; rejects(f, 'VALIDATION_ERROR');
});
test('normalization trims reason and permits exactly 500 normalized characters', () => {
    assert.deepEqual(normalizeCashOutRevisionCommand({ operation: 'REVERSE_CASH_OUT', reason: '  ' + 'x'.repeat(500) + '\n' }), { operation: 'REVERSE_CASH_OUT', reason: 'x'.repeat(500) });
});
for (const operation of ['REVERSE_CASH_IN', 'CORRECT_CASH_IN', 'CASH_OUT', '', null, undefined]) test(`rejects foreign operation ${operation}`, () => {
    const f = fixture(); f.command.operation = operation; rejects(f, 'VALIDATION_ERROR');
});
for (const key of ['accountId', 'allocationId', 'actorId', 'postedBy', 'postedAt', 'transactionAt', 'description', 'policyId', 'distributions', 'balance', 'idempotencyKey']) test(`command rejects client ${key}`, () => {
    const f = fixture(); f.command[key] = 'untrusted'; rejects(f, 'VALIDATION_ERROR');
});
for (const value of [0, null, undefined, 900]) test(`full reversal rejects correctedAmount property ${value}`, () => {
    const f = fixture(); f.command.correctedAmount = value; rejects(f, 'VALIDATION_ERROR');
});
test('normalizer rejects symbolic, hidden and accessor command fields without invoking accessors', () => {
    for (const kind of ['symbol', 'hidden', 'accessor']) {
        const f = fixture();
        if (kind === 'symbol') f.command[Symbol('unexpected')] = 1;
        else Object.defineProperty(f.command, 'unexpected', kind === 'hidden' ? { value: 1 } : { enumerable: true, get() { assert.fail('must not evaluate'); } });
        assert.throws(() => normalizeCashOutRevisionCommand(f.command), e => e.code === 'VALIDATION_ERROR');
    }
});

const corruptions = {
    'missing original': f => { f.original = null; },
    'source amount zero': f => { f.original.amount = 0; },
    'source amount negative': f => { f.original.amount = -1; },
    'source amount fractional': f => { f.original.amount = 1.5; },
    'source amount unsafe': f => { f.original.amount = MAX + 1; },
    'source account ID malformed': f => { f.original.accountId = 'bad'; },
    'source LEAF ID missing': f => { delete f.original.allocationId; },
    'source actor missing': f => { delete f.original.postedBy; },
    'source number missing': f => { delete f.original.transactionNo; },
    'source business timestamp invalid': f => { f.original.transactionAt = new Date(NaN); },
    'source posting timestamp string': f => { f.original.postedAt = '2026-12-01'; },
    'source description invalid': f => { f.original.description = {}; },
    'source description oversized': f => { f.original.description = 'x'.repeat(501); },
    'source policy contamination': f => { f.original.policyId = oid(99); },
    'source Cash In origin contamination': f => { f.original.origin = 'MANUAL'; },
    'source reversal field contamination': f => { f.original.reversesTransactionId = oid(99); },
    'source invalid resolution': f => { f.original.resolutionState = 'INVALID'; },
    'missing physical ledger': f => { f.physicalMovements = []; },
    'duplicate physical ledger': f => { f.physicalMovements.push(f.physicalMovements[0]); },
    'missing allocation ledger': f => { f.allocationMovements = []; },
    'duplicate allocation ledger': f => { f.allocationMovements.push(f.allocationMovements[0]); },
    'physical ledger wrong transaction': f => { f.physicalMovements[0].transactionId = oid(99); },
    'physical ledger wrong owner': f => { f.physicalMovements[0].accountId = oid(99); },
    'physical ledger wrong direction': f => { f.physicalMovements[0].direction = 'IN'; },
    'physical ledger amount mismatch': f => { f.physicalMovements[0].amount--; },
    'physical ledger entry number mismatch': f => { f.physicalMovements[0].entryNo = 2; },
    'physical ledger wrong type if supplied': f => { f.physicalMovements[0].transactionType = 'CASH_IN'; },
    'physical ledger transition mismatch': f => { f.physicalMovements[0].balanceAfter++; },
    'physical ledger sequence zero': f => { f.physicalMovements[0].sequence = 0; },
    'physical ledger sequence one with nonzero initial balance': f => { f.physicalMovements[0].sequence = 1; },
    'physical ledger unsafe before': f => { f.physicalMovements[0].balanceBefore = MAX + 1; },
    'physical ledger negative after': f => { f.physicalMovements[0].balanceAfter = -1; },
    'allocation ledger wrong transaction': f => { f.allocationMovements[0].transactionId = oid(99); },
    'allocation ledger wrong owner': f => { f.allocationMovements[0].allocationId = oid(99); },
    'allocation ledger wrong type': f => { f.allocationMovements[0].transactionType = 'CASH_IN_REVERSAL'; },
    'allocation ledger missing type': f => { delete f.allocationMovements[0].transactionType; },
    'allocation ledger wrong direction': f => { f.allocationMovements[0].direction = 'IN'; },
    'allocation ledger amount mismatch': f => { f.allocationMovements[0].amount++; },
    'allocation ledger entry number mismatch': f => { f.allocationMovements[0].entryNo = 2; },
    'allocation ledger transition mismatch': f => { f.allocationMovements[0].balanceBefore--; },
    'allocation ledger unsafe sequence': f => { f.allocationMovements[0].sequence = MAX + 1; },
    'missing physical guard': f => { f.physicalGuard = null; },
    'physical guard wrong owner': f => { f.physicalGuard.accountId = oid(99); },
    'physical guard negative balance': f => { f.physicalGuard.balance = -1; },
    'physical guard unsafe balance': f => { f.physicalGuard.balance = MAX + 1; },
    'physical guard invalid counter': f => { f.physicalGuard.version = 1.5; },
    'physical guard precedes ledger': f => { f.physicalGuard.version = 1; },
    'physical guard contradicts latest ledger': f => { f.physicalGuard.version = 2; f.physicalGuard.balance++; },
    'missing Allocation guard': f => { f.allocationGuard = undefined; },
    'Allocation guard wrong owner': f => { f.allocationGuard.allocationId = oid(99); },
    'Allocation guard negative balance': f => { f.allocationGuard.balance = -1; },
    'Allocation guard unsafe balance': f => { f.allocationGuard.balance = MAX + 1; },
    'Allocation guard unsafe sequence': f => { f.allocationGuard.sequence = MAX + 1; },
    'Allocation guard precedes ledger': f => { f.allocationGuard.sequence = 0; },
    'Allocation guard contradicts latest ledger': f => { f.allocationGuard.sequence = 2; f.allocationGuard.balance++; },
    'missing account': f => { f.account = null; },
    'account mismatched': f => { f.account._id = oid(99); },
    'account invalid status': f => { f.account.status = 'ARCHIVED'; },
    'missing Allocation evidence': f => { f.allocationNodes = undefined; },
    'missing LEAF': f => { f.allocationNodes.shift(); },
    'missing GROUP ancestor': f => { f.allocationNodes.pop(); },
    'duplicate node': f => { f.allocationNodes.push(f.allocationNodes[0]); },
    'malformed node': f => { f.allocationNodes.push(null); },
    'invalid node kind': f => { f.allocationNodes[0].nodeKind = 'CATEGORY'; },
    'invalid node status': f => { f.allocationNodes[1].status = 'DELETED'; },
    'parent ID malformed': f => { f.allocationNodes[0].parentId = 'bad'; },
    'ROOT LEAF': f => { f.allocationNodes[0].parentId = null; },
    'ancestor is LEAF': f => { f.allocationNodes[1].nodeKind = 'LEAF'; },
    'cyclic ancestor': f => { f.allocationNodes[1].parentId = f.allocationNodes[1]._id; },
    'disconnected node': f => { f.allocationNodes.push({ _id: oid(99), nodeKind: 'GROUP', parentId: null, status: 'ACTIVE' }); },
    'missing lineage evidence': f => { delete f.lineage; },
    'missing compensation lookup': f => { delete f.compensation; },
    'boolean compensation evidence': f => { f.compensation = false; },
    'foreign compensation': f => { f.compensation = { ...compensation(f), type: 'CASH_IN_REVERSAL' }; },
    'wrong compensation source': f => { f.compensation = { ...compensation(f), reversesTransactionId: oid(99) }; },
    'planner receives forbidden policy': f => { f.policy = {}; }
};
for (const [name, mutate] of Object.entries(corruptions)) test(`fails closed: ${name}`, () => { const f = fixture(); mutate(f); rejects(f); });
for (const type of ['CASH_IN', 'CASH_IN_REVERSAL', 'CASH_OUT_REVERSAL', 'BOOK_TRANSFER', 'ALLOCATION_REALLOCATION']) test(`source ${type} is ineligible`, () => {
    const f = fixture(); f.original.type = type; rejects(f, 'NOT_ELIGIBLE');
});
test('VOIDED Cash Out is ineligible', () => { const f = fixture(); f.original.status = 'VOIDED'; rejects(f, 'NOT_ELIGIBLE'); });
for (const state of ['REVERSED', 'CORRECTED']) test(`derived resolved source ${state} cannot be planned`, () => {
    const f = fixture(); f.original.resolutionState = state; rejects(f, 'ALREADY_COMPENSATED');
});
test('a derived compensation reference blocks another operation', () => { const f = fixture(); f.original.compensationTransactionId = oid(80); rejects(f, 'ALREADY_COMPENSATED'); });
for (const correct of [false, true]) test(`a valid direct ${correct ? 'correction' : 'reversal'} claim blocks compensation`, () => {
    const f = fixture(); f.compensation = compensation(f, correct); rejects(f, 'ALREADY_COMPENSATED');
});
for (const operation of ['REVERSE_CASH_OUT', 'CORRECT_CASH_OUT']) for (const where of ['account', 'leaf', 'ancestor']) {
    for (const status of where === 'account' ? ['INACTIVE'] : ['INACTIVE', 'ARCHIVED']) test(`${operation} rejects ${status} ${where}`, () => {
        const f = fixture(operation === 'CORRECT_CASH_OUT' ? { correctedAmount: 900 } : {});
        if (where === 'account') f.account.status = status; else f.allocationNodes[where === 'leaf' ? 0 : 1].status = status;
        rejects(f, 'NOT_ELIGIBLE', { dimension: where === 'account' ? 'physical' : 'allocation' });
    });
}
test('valid GROUP cannot replace the selected LEAF owner', () => { const f = fixture(); f.allocationNodes[0].nodeKind = 'GROUP'; rejects(f, 'NOT_ELIGIBLE'); });
test('nested ACTIVE ancestors are validated independently of supplied order and mutable names', () => {
    const f = fixture(); f.allocationNodes[1].parentId = oid(6); f.allocationNodes.push({ _id: oid(6), nodeKind: 'GROUP', parentId: null, status: 'ACTIVE' });
    const p = planCashOutRevision(f); f.allocationNodes.reverse(); f.allocationNodes[0].name = 'Renamed group';
    assert.deepEqual(planCashOutRevision(f), p);
});

test('valid replacement can be corrected repeatedly or fully reversed', () => {
    for (const depth of [1, 2, 4]) {
        const f = correctionChain(depth); assert.equal(planCashOutRevision(f).replacement.amount, 1300);
        f.command = { operation: 'REVERSE_CASH_OUT', reason: 'Cancel replacement' };
        assert.equal(planCashOutRevision(f).replacement, null);
    }
});
const badHistory = {
    'orphan replacement': f => { f.lineage = []; },
    'malformed ancestry pair': f => { f.lineage[0] = null; },
    'missing ancestor': f => { f.lineage[0].original = null; },
    'foreign ancestor': f => { f.lineage[0].original.type = 'CASH_IN'; },
    'VOIDED ancestor': f => { f.lineage[0].original.status = 'VOIDED'; },
    'missing root segment': f => { f.lineage[0].original.correctionTransactionId = oid(99); },
    'foreign reversal': f => { f.lineage[0].reversal.type = 'CASH_IN_REVERSAL'; },
    'missing reversal number': f => { delete f.lineage[0].reversal.transactionNo; },
    'missing historical actor': f => { delete f.lineage[0].reversal.postedBy; },
    'malformed historic timestamp': f => { f.lineage[0].reversal.postedAt = '2026-12-05'; },
    'VOIDED historic reversal': f => { f.lineage[0].reversal.status = 'VOIDED'; },
    'wrong operation': f => { f.lineage[0].reversal.operation = 'REVERSE_CASH_OUT'; },
    'wrong original link': f => { f.lineage[0].reversal.reversesTransactionId = oid(99); },
    'wrong child link': f => { f.lineage.at(-1).reversal.replacementTransactionId = oid(99); },
    'wrong reciprocal link': f => { f.original.correctionTransactionId = oid(99); },
    'cyclic reversal ID': f => { f.lineage[0].reversal._id = f.original._id; },
    'duplicate ancestor identity': f => { f.lineage[1].original._id = f.lineage[0].original._id; },
    'wrong account on reversal': f => { f.lineage[0].reversal.accountId = oid(99); },
    'wrong LEAF on reversal': f => { f.lineage[0].reversal.allocationId = oid(99); },
    'wrong replacement account': f => { f.original.accountId = oid(99); },
    'wrong replacement LEAF': f => { f.original.allocationId = oid(99); },
    'replacement description changed': f => { f.original.description = 'Changed'; },
    'replacement business date changed': f => { f.original.transactionAt = new Date('2026-11-02'); },
    'reversal amount mismatch': f => { f.lineage[0].reversal.amount--; },
    'replacement amount unchanged': f => { f.original.amount = f.lineage.at(-1).original.amount; },
    'posting actor mismatch': f => { f.original.postedBy = oid(99); },
    'operation timestamp mismatch': f => { f.lineage[0].reversal.transactionAt = new Date('2026-11-01'); },
    'replacement timestamp mismatch': f => { f.original.postedAt = new Date('2026-12-20'); },
    'reversal precedes source posting': f => { f.lineage[0].reversal.postedAt = f.lineage[0].reversal.transactionAt = new Date('2026-10-01'); },
    'unnormalized historic reason': f => { f.lineage[0].reversal.reason = ' Correction '; },
    'foreign policy on reversal': f => { f.lineage[0].reversal.policyVersion = 1; },
    'contradictory ancestor resolution': f => { f.lineage[0].original.resolutionState = 'REVERSED'; },
    'contradictory ancestor claim': f => { f.lineage[0].original.compensationTransactionId = oid(99); }
};
for (const [name, mutate] of Object.entries(badHistory)) test(`typed history rejects ${name}`, () => { const f = correctionChain(2); mutate(f); rejects(f); });
test('selected orphan replacement cannot borrow unrelated history', () => { const f = correctionChain(); delete f.original.correctionTransactionId; rejects(f); });
test('domain record budget accepts 999 supplied lineage records and rejects 1001', () => {
    const maxPairs = Math.floor((CASH_OUT_REVISION_LIMITS.records - 1) / 2);
    assert.equal(planCashOutRevision(correctionChain(maxPairs)).replacement.amount, 1300);
    rejects(correctionChain(maxPairs + 1), 'REVISION_LIMIT_EXCEEDED');
});
test('oversized owner projection fails with explicit domain resource conflict', () => {
    const f = fixture(); f.allocationNodes = Array(CASH_OUT_REVISION_LIMITS.allocationNodes + 1).fill(null);
    rejects(f, 'REVISION_LIMIT_EXCEEDED');
});
test('replacement preserves source IDs, exact business time and optional description', () => {
    for (const description of [undefined, null, '', 'Original expense']) {
        const f = fixture({ correctedAmount: 900 }); f.original.description = description;
        const p = planCashOutRevision(f);
        assert.ok(p.replacement.accountId.equals(f.original.accountId)); assert.ok(p.replacement.allocationId.equals(f.original.allocationId));
        assert.equal(p.replacement.description, description ?? null); assert.equal(p.replacement.transactionAt.getTime(), f.original.transactionAt.getTime());
        assert.equal('postedBy' in p.replacement, false); assert.equal('postedAt' in p.replacement, false);
    }
});
test('planner is deterministic, preserves frozen inputs and does not expose mutable input aliases', () => {
    const f = correctionChain(2), before = snapshot(f);
    function freeze(value) { if (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof ObjectId)) { Object.values(value).forEach(freeze); Object.freeze(value); } }
    freeze(f); const p = planCashOutRevision(f); assert.deepEqual(planCashOutRevision(f), p); assert.equal(snapshot(f), before);
    p.originalTransactionId.id[0] ^= 255; p.replacement.accountId.id[0] ^= 255; p.replacement.transactionAt.setUTCFullYear(2000);
    p.reversal.allocationMovements[0].allocationId.id[0] ^= 255; assert.equal(snapshot(f), before);
});
test('100 -> 90 -> 95 -> full reversal conserves independent owner balances and net expense', () => {
    const first = planCashOutRevision(fixture({ amount: 100, correctedAmount: 90, physical: 30, allocation: 10 }));
    assert.equal(first.impact.physical.balanceAfter, 40); assert.equal(first.impact.allocations[0].balanceAfter, 20);
    const f = correctionChain(); f.original.amount = 90; f.lineage[0].original.amount = f.lineage[0].reversal.amount = 100;
    for (const row of [...f.physicalMovements, ...f.allocationMovements]) { row.amount = 90; row.balanceBefore = 130; row.balanceAfter = 40; }
    f.physicalGuard.balance = 40; f.allocationGuard.balance = 20; f.command.correctedAmount = 95;
    const second = planCashOutRevision(f); assert.equal(second.impact.physical.balanceAfter, 35); assert.equal(second.impact.allocations[0].balanceAfter, 15);
    assert.equal(100n - BigInt(first.reversal.amount) + BigInt(first.replacement.amount) - BigInt(second.reversal.amount) + BigInt(second.replacement.amount), 95n);
    const latest = correctionChain(2);
    latest.lineage[0].original.amount = latest.lineage[0].reversal.amount = 100;
    latest.lineage[1].original.amount = latest.lineage[1].reversal.amount = 90;
    latest.original.amount = 95;
    Object.assign(latest.physicalMovements[0], { amount: 95, balanceBefore: 130, balanceAfter: 35 });
    Object.assign(latest.allocationMovements[0], { amount: 95, balanceBefore: 110, balanceAfter: 15 });
    latest.physicalGuard.balance = 35; latest.allocationGuard.balance = 15;
    latest.command = { operation: 'REVERSE_CASH_OUT', reason: 'Cancel eligible replacement' };
    const reverse = planCashOutRevision(latest);
    assert.equal(95n - BigInt(reverse.reversal.amount), 0n);
    assert.equal(reverse.impact.physical.balanceAfter, 130); assert.equal(reverse.impact.allocations[0].balanceAfter, 110);
});
test('domain vocabulary cannot enable any shared writer, reader enum or existing Allocation reversal path', () => {
    assert.equal(CASH_OUT_REVISION_OPERATION.REVERSE, 'REVERSE_CASH_OUT');
    assert.ok(!Object.values(TRANSACTION_TYPE).includes(CASH_OUT_REVERSAL_TYPE)); assert.ok(Object.values(READ_TRANSACTION_TYPE).includes(CASH_OUT_REVERSAL_TYPE));
    const movement = { allocationId: oid(4), transactionId: oid(8), transactionType: CASH_OUT_REVERSAL_TYPE, entryNo: 1, direction: 'IN', amount: 100 };
    assert.throws(() => normalizeAllocationBalanceMovement(movement)); assert.throws(() => normalizeAllocationReversalMovement(movement));
});
