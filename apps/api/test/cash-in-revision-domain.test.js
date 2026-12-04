import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { TRANSACTION_TYPE } from '@zhr-finance/contracts';
import { distributeAllocationAmount } from '../src/modules/allocations/allocation-policy-domain.js';
import { normalizeAllocationBalanceMovement } from '../src/modules/allocations/allocation-balance-domain.js';
import { normalizeCashInPostingCommand } from '../src/modules/transactions/cash-in-posting-domain.js';
import { planCashInRevision, normalizeCashInRevisionCommand, CASH_IN_REVERSAL_TYPE } from '../src/modules/transactions/cash-in-revision-domain.js';

const oid = value => new ObjectId(value.toString(16).padStart(24, '0'));
const MAX = Number.MAX_SAFE_INTEGER;
function fixture({ amount = 1000, correctedAmount, shares = [6000, 4000] } = {}) {
    const policy = { _id: oid(4), version: 1, name: 'Historical policy', entries: [
        { allocationId: oid(5), parentId: null, nodeKind: 'GROUP', name: 'Original group', basisPoints: 10000 },
        ...shares.map((basisPoints, index) => ({ allocationId: oid(6 + index), parentId: oid(5), nodeKind: 'LEAF', name: `Leaf ${index}`, basisPoints }))
    ] };
    const original = { _id: oid(1), type: 'CASH_IN', status: 'POSTED', accountId: oid(2), postedBy: oid(3),
        amount, origin: 'MANUAL', transactionAt: new Date('2026-01-01T01:00:00Z'), postedAt: new Date('2026-01-01T02:00:00Z'),
        policyId: policy._id, policyVersion: 1, description: 'Original description' };
    const allocationMovements = distributeAllocationAmount({ policy, amount }).filter(row => row.amount > 0).map((row, index) => ({
        ...row, transactionId: original._id, transactionType: 'CASH_IN', entryNo: index + 1, direction: 'IN',
        sequence: 1, balanceBefore: 0, balanceAfter: row.amount
    }));
    return { command: correctedAmount === undefined ? { operation: 'REVERSE_CASH_IN', reason: '  Wrong receipt  ' } :
        { operation: 'CORRECT_CASH_IN', correctedAmount, reason: 'Correct receipt amount' },
    original, policy, physicalMovements: [{ transactionId: original._id, accountId: original.accountId, entryNo: 1,
        direction: 'IN', amount, sequence: 1, balanceBefore: 0, balanceAfter: amount }], allocationMovements,
    account: { _id: original.accountId, status: 'ACTIVE' }, physicalGuard: { accountId: original.accountId, balance: amount, version: 10 },
    allocationNodes: policy.entries.map(row => ({ _id: row.allocationId, parentId: row.parentId, nodeKind: row.nodeKind, status: 'ACTIVE', name: 'Renamed current metadata' })),
    allocationGuards: allocationMovements.map(row => ({ allocationId: row.allocationId, balance: row.amount, sequence: 10 })),
    lineage: [], compensation: null };
}
function rejects(input, code = 'DATA_INVALID') {
    assert.throws(() => planCashInRevision(input), error => error.code === code);
}
function deepFreeze(value) {
    if (value && typeof value === 'object' && !(value instanceof ObjectId) && !(value instanceof Date)) {
        Object.values(value).forEach(deepFreeze); Object.freeze(value);
    }
    return value;
}
function correctionChain(depth = 1) {
    const f = fixture({ amount: 1200, correctedAmount: 1300 });
    let source = { ...f.original, _id: oid(100), amount: 1000 };
    for (let index = 0; index < depth; index++) {
        const at = new Date(Date.UTC(2026, 1 + index, 1));
        const reversalId = oid(101 + index * 2);
        const child = { ...source, _id: index === depth - 1 ? f.original._id : oid(102 + index * 2),
            amount: index === depth - 1 ? 1200 : 1100 + index, correctionTransactionId: reversalId, postedAt: at };
        f.lineage.push({ original: source, reversal: { _id: reversalId, type: CASH_IN_REVERSAL_TYPE, status: 'POSTED',
            operation: 'CORRECT_CASH_IN', amount: source.amount, accountId: source.accountId, postedBy: child.postedBy,
            policyId: source.policyId, policyVersion: source.policyVersion, origin: source.origin,
            reversesTransactionId: source._id, replacementTransactionId: child._id, reason: 'Correction', transactionAt: at, postedAt: at } });
        source = child;
    }
    f.original = source;
    return f;
}

test('exact full reversal uses persisted positive credits and retains original POSTED source', () => {
    const f = fixture(); const plan = planCashInRevision(f);
    assert.equal(plan.reversal.amount, 1000); assert.equal(plan.replacement, null);
    assert.equal(plan.reason, 'Wrong receipt'); assert.equal(f.original.status, 'POSTED');
    assert.deepEqual(plan.reversal.allocationMovements.map(row => [row.direction, row.amount]), [['OUT', 600], ['OUT', 400]]);
    assert.equal(plan.impact.physical.balanceAfter, 0);
    assert.deepEqual(plan.impact.allocations.map(row => row.balanceAfter), [0, 0]);
});
for (const correctedAmount of [900, 1100]) test(`correction ${correctedAmount} reconciles both owner systems separately`, () => {
    const f = fixture({ correctedAmount }); const plan = planCashInRevision(f);
    assert.equal(plan.replacement.amount, correctedAmount);
    assert.equal(plan.impact.physical.netChange, correctedAmount - 1000);
    assert.equal(plan.impact.physical.balanceAfter, correctedAmount);
    assert.equal(plan.replacement.allocationMovements.reduce((sum, row) => sum + BigInt(row.amount), 0n), BigInt(correctedAmount));
    assert.equal(plan.impact.allocations.reduce((sum, row) => sum + BigInt(row.netChange), 0n), BigInt(correctedAmount - 1000));
    assert.deepEqual(plan.impact.physical.steps.map(step => step.stage), ['REPLACEMENT', 'REVERSAL']);
    for (const row of plan.impact.allocations) assert.deepEqual(row.steps.map(step => step.direction), ['IN', 'OUT']);
});
test('100m to 90m correction succeeds credit-first with only 30m remaining', () => {
    const f = fixture({ amount: 100000000, correctedAmount: 90000000 });
    f.physicalGuard.balance = 30000000;
    f.allocationGuards[0].balance = 18000000; f.allocationGuards[1].balance = 12000000;
    const plan = planCashInRevision(f);
    assert.deepEqual(plan.impact.physical.steps.map(row => row.balanceAfter), [120000000, 20000000]);
    assert.deepEqual(plan.impact.allocations.map(row => row.balanceAfter), [12000000, 8000000]);
});
test('aggregate-positive correction still rejects insufficient individual LEAF', () => {
    const f = fixture({ amount: 100000000, correctedAmount: 90000000 });
    f.physicalGuard.balance = 30000000;
    f.allocationGuards[0].balance = 3000000; f.allocationGuards[1].balance = 27000000;
    rejects(f, 'INSUFFICIENT_BALANCE');
});
for (const owner of ['physical', 'allocation']) test(`full reversal rejects insufficient ${owner} balance`, () => {
    const f = fixture(); if (owner === 'physical') f.physicalGuard.balance = 999; else f.allocationGuards[0].balance = 599;
    rejects(f, 'INSUFFICIENT_BALANCE');
});
for (const owner of ['physical', 'allocation']) test(`rejects intermediate ${owner} credit overflow even when final balance fits`, () => {
    const f = fixture({ correctedAmount: 900 });
    if (owner === 'physical') f.physicalGuard.balance = MAX - 500; else f.allocationGuards[0].balance = MAX - 500;
    rejects(f, 'BALANCE_OVERFLOW');
});
for (const owner of ['physical', 'allocation']) test(`rejects ${owner} sequence exhaustion on second movement`, () => {
    const f = fixture({ correctedAmount: 900 });
    if (owner === 'physical') f.physicalGuard.version = MAX - 1; else f.allocationGuards[0].sequence = MAX - 1;
    rejects(f, 'BALANCE_OVERFLOW');
});
test('safe integer maximum reversal remains exact', () => {
    const f = fixture({ amount: MAX }); const plan = planCashInRevision(f);
    assert.equal(plan.impact.physical.netChange, -MAX);
    assert.equal(plan.reversal.allocationMovements.reduce((sum, row) => sum + BigInt(row.amount), 0n), BigInt(MAX));
});
test('safe integer maximum replacement uses BigInt rounding products', () => {
    const f = fixture({ amount: 1, correctedAmount: MAX });
    f.physicalGuard.balance = 0; f.allocationGuards[0].balance = 0;
    const plan = planCashInRevision(f);
    assert.equal(plan.impact.physical.balanceAfter, MAX - 1);
    assert.equal(plan.replacement.allocationMovements.reduce((sum, row) => sum + BigInt(row.amount), 0n), BigInt(MAX));
});
test('historical small-amount rounding and newly positive LEAF use original policy', () => {
    const f = fixture({ amount: 1, correctedAmount: 3, shares: [5000, 5000] });
    const plan = planCashInRevision(f);
    assert.deepEqual(plan.reversal.allocationMovements.map(row => row.amount), [1]);
    assert.deepEqual(plan.replacement.allocationMovements.map(row => row.amount), [2, 1]);
    assert.equal(plan.impact.allocations[1].balanceBefore, 0);
});
test('zero shares never create zero ledger movements', () => {
    const plan = planCashInRevision(fixture({ correctedAmount: 11, shares: [10000, 0] }));
    assert.equal(plan.reversal.allocationMovements.length, 1); assert.equal(plan.replacement.allocationMovements.length, 1);
    assert.equal(plan.impact.allocations.length, 1);
});
test('replacement preserves account, origin, description, business date and immutable policy', () => {
    const f = fixture({ correctedAmount: 900 }); const plan = planCashInRevision(f);
    for (const field of ['accountId', 'policyId']) assert.ok(plan.replacement[field].equals(f.original[field]));
    for (const field of ['origin', 'description', 'policyVersion']) assert.equal(plan.replacement[field], f.original[field]);
    assert.equal(plan.replacement.transactionAt.getTime(), f.original.transactionAt.getTime());
});
test('no current policy or active hierarchy revision is required', () => {
    const f = fixture({ correctedAmount: 900 });
    f.allocationNodes.push({ _id: oid(99), parentId: oid(5), nodeKind: 'LEAF', status: 'ACTIVE' });
    assert.equal(planCashInRevision(f).replacement.allocationMovements.length, 2);
});
const corruptions = {
    'missing physical movement': f => { f.physicalMovements = []; },
    'duplicate physical movement': f => { f.physicalMovements.push(f.physicalMovements[0]); },
    'missing allocation movement': f => { f.allocationMovements.pop(); },
    'duplicate allocation movement': f => { f.allocationMovements[1] = f.allocationMovements[0]; },
    'duplicate allocation entryNo': f => { f.allocationMovements[1].entryNo = 1; },
    'wrong physical owner': f => { f.physicalMovements[0].accountId = oid(90); },
    'wrong physical transaction': f => { f.physicalMovements[0].transactionId = oid(90); },
    'wrong physical entryNo': f => { f.physicalMovements[0].entryNo = 2; },
    'wrong physical direction': f => { f.physicalMovements[0].direction = 'OUT'; },
    'wrong physical amount': f => { f.physicalMovements[0].amount--; },
    'invalid physical transition': f => { f.physicalMovements[0].balanceAfter--; },
    'unsafe physical sequence': f => { f.physicalMovements[0].sequence = MAX + 1; },
    'wrong allocation owner': f => { f.allocationMovements[0].allocationId = oid(90); },
    'wrong allocation transaction': f => { f.allocationMovements[0].transactionId = oid(90); },
    'wrong allocation type': f => { f.allocationMovements[0].transactionType = 'CASH_OUT'; },
    'wrong allocation direction': f => { f.allocationMovements[0].direction = 'OUT'; },
    'wrong allocation amount': f => { f.allocationMovements[0].amount--; },
    'redistribution conserving total': f => { f.allocationMovements[0].amount++; f.allocationMovements[0].balanceAfter++; f.allocationMovements[1].amount--; f.allocationMovements[1].balanceAfter--; },
    'zero stored allocation': f => { f.allocationMovements[0].amount = 0; },
    'invalid allocation transition': f => { f.allocationMovements[0].balanceAfter++; },
    'invalid allocation sequence': f => { f.allocationMovements[0].sequence = 0; },
    'wrong policy ID': f => { f.policy._id = oid(90); },
    'wrong policy version': f => { f.policy.version = 2; },
    'duplicate policy entries': f => { f.policy.entries.push(f.policy.entries[1]); },
    'invalid policy shares': f => { f.policy.entries[1].basisPoints--; },
    'missing policy parent': f => { f.policy.entries[1].parentId = oid(90); },
    'policy cycle': f => { f.policy.entries[0].parentId = f.policy.entries[0].allocationId; },
    'policy leaf as parent': f => { f.policy.entries[1].parentId = f.policy.entries[2].allocationId; },
    'missing physical guard': f => { f.physicalGuard = null; },
    'wrong physical guard owner': f => { f.physicalGuard.accountId = oid(90); },
    'missing physical balance': f => { delete f.physicalGuard.balance; },
    'negative physical balance': f => { f.physicalGuard.balance = -1; },
    'unsafe physical balance': f => { f.physicalGuard.balance = MAX + 1; },
    'guard precedes physical credit': f => { f.physicalGuard.version = 0; },
    'guard contradicts last physical credit': f => { f.physicalGuard.version = 1; f.physicalGuard.balance++; },
    'missing original LEAF guard': f => { f.allocationGuards.pop(); },
    'duplicate allocation guard': f => { f.allocationGuards.push(f.allocationGuards[0]); },
    'negative allocation guard': f => { f.allocationGuards[0].balance = -1; },
    'invalid allocation guard counter': f => { f.allocationGuards[0].sequence = 0; },
    'guard contradicts last allocation credit': f => { f.allocationGuards[0].sequence = 1; f.allocationGuards[0].balance++; },
    'missing current owner': f => { f.allocationNodes.splice(1, 1); },
    'duplicate current owner': f => { f.allocationNodes.push(f.allocationNodes[1]); },
    'unknown current GROUP parent': f => { f.allocationNodes[1].parentId = oid(90); },
    'current parent is LEAF': f => { f.allocationNodes[1].parentId = f.allocationNodes[2]._id; },
    'current hierarchy cycle': f => { f.allocationNodes[0].parentId = f.allocationNodes[0]._id; },
    'current ROOT LEAF': f => { f.allocationNodes[1].parentId = null; },
    'missing resolution evidence': f => { delete f.compensation; },
    'reversal fields on Cash In': f => { f.original.reversesTransactionId = oid(90); },
    'invalid original amount': f => { f.original.amount = MAX + 1; },
    'invalid original business date': f => { f.original.transactionAt = new Date('invalid'); }
};
for (const [name, corrupt] of Object.entries(corruptions)) test(`fails closed: ${name}`, () => {
    const f = fixture(); corrupt(f); rejects(f);
});
for (const status of ['INACTIVE', 'ARCHIVED']) for (const index of [0, 1]) test(`blocks ${status} allocation ${index === 0 ? 'ancestor' : 'LEAF'}`, () => {
    const f = fixture(); f.allocationNodes[index].status = status; rejects(f, 'NOT_ELIGIBLE');
});
test('blocks INACTIVE account', () => { const f = fixture(); f.account.status = 'INACTIVE'; rejects(f, 'NOT_ELIGIBLE'); });
for (const type of ['CASH_IN_REVERSAL', 'CASH_OUT', 'BOOK_TRANSFER', 'ALLOCATION_REALLOCATION']) test(`rejects source type ${type}`, () => {
    const f = fixture(); f.original.type = type; rejects(f, 'NOT_ELIGIBLE');
});
test('rejects non-POSTED source', () => { const f = fixture(); f.original.status = 'VOIDED'; rejects(f, 'NOT_ELIGIBLE'); });
test('already compensated source is rejected', () => { const f = fixture(); f.compensation = { _id: oid(80) }; rejects(f, 'ALREADY_COMPENSATED'); });
for (const reason of [undefined, null, '', '   ', 123, 'a'.repeat(501)]) test(`rejects invalid reason ${String(reason).slice(0, 20)}`, () => {
    const f = fixture(); f.command.reason = reason; rejects(f, 'VALIDATION_ERROR');
});
for (const amount of [0, -1, 1.5, '900', MAX + 1, NaN, Infinity, 1000]) test(`rejects corrected amount ${String(amount)}`, () => {
    rejects(fixture({ correctedAmount: amount }), 'VALIDATION_ERROR');
});
test('rejects correctedAmount on reversal and unsupported client fields', () => {
    const f = fixture(); f.command.correctedAmount = 900; rejects(f, 'VALIDATION_ERROR');
    delete f.command.correctedAmount; f.command.policyId = oid(4); rejects(f, 'VALIDATION_ERROR');
});
test('command accepts trimmed reason at length boundary', () => {
    assert.equal(normalizeCashInRevisionCommand({ operation: 'REVERSE_CASH_IN', reason: ` ${'a'.repeat(500)} ` }).reason.length, 500);
});
for (const depth of [1, 2, 3]) test(`replacement can be corrected again at lineage depth ${depth}`, () => {
    const f = correctionChain(depth); assert.equal(planCashInRevision(f).replacement.amount, 1300);
    f.command = { operation: 'REVERSE_CASH_IN', reason: 'Reverse replacement' };
    assert.equal(planCashInRevision(f).replacement, null);
});
for (const [name, corrupt] of Object.entries({
    'missing ancestry': f => { f.lineage = []; },
    'wrong reciprocal child': f => { f.lineage[0].reversal.replacementTransactionId = oid(90); },
    'wrong reciprocal reversal': f => { f.original.correctionTransactionId = oid(90); },
    'self cycle': f => { f.lineage[0].original._id = f.original._id; },
    'repeated ancestor': f => { f.lineage.push(f.lineage[0]); },
    'missing root ancestor': f => { f.lineage[0].original.correctionTransactionId = oid(90); },
    'non-correction reversal': f => { f.lineage[0].reversal.operation = 'REVERSE_CASH_IN'; },
    'mismatched original debit': f => { f.lineage[0].reversal.amount++; },
    'mismatched account': f => { f.lineage[0].reversal.accountId = oid(90); },
    'changed business date': f => { f.original.transactionAt = new Date('2026-01-02'); },
    'changed policy': f => { f.lineage[0].original.policyVersion = 2; },
    'changed origin': f => { f.lineage[0].original.origin = 'AUTO'; },
    'changed description': f => { f.lineage[0].original.description = 'Different'; },
    'different correction posting timestamp': f => { f.lineage[0].reversal.postedAt = new Date('2026-03-01'); },
    'changed actor': f => { f.lineage[0].reversal.postedBy = oid(90); },
    'wrong reversal policy': f => { f.lineage[0].reversal.policyId = oid(90); },
    'wrong reversal origin': f => { f.lineage[0].reversal.origin = 'AUTO'; },
    'reversal as replacement': f => { f.lineage[0].reversal.correctionTransactionId = oid(90); },
    'missing stored reason': f => { delete f.lineage[0].reversal.reason; },
    'unnormalized stored reason': f => { f.lineage[0].reversal.reason = ' Correction '; }
})) test(`rejects invalid correction lineage: ${name}`, () => { const f = correctionChain(); corrupt(f); rejects(f); });
test('frozen snapshot and inputs are unchanged; output is deterministic and owns copied IDs/dates', () => {
    const f = deepFreeze(fixture({ correctedAmount: 900 })); const before = JSON.stringify(f);
    const first = planCashInRevision(f); assert.deepEqual(first, planCashInRevision(f));
    first.replacement.transactionAt.setFullYear(2030); first.replacement.accountId.id[0] = 255;
    assert.equal(JSON.stringify(f), before);
});
test('input ordering does not affect arithmetic or persisted entry ordering', () => {
    const f = fixture({ correctedAmount: 900 }); const before = planCashInRevision(f);
    f.allocationMovements.reverse(); f.allocationNodes.reverse(); f.allocationGuards.reverse(); f.policy.entries.reverse();
    assert.deepEqual(planCashInRevision(f), before);
});
test('reversal is not added to shared enums or enabled in existing allocation validators', () => {
    assert.equal(Object.values(TRANSACTION_TYPE).includes(CASH_IN_REVERSAL_TYPE), false);
    assert.throws(() => normalizeAllocationBalanceMovement({ allocationId: oid(6), transactionId: oid(1),
        transactionType: CASH_IN_REVERSAL_TYPE, entryNo: 1, direction: 'OUT', amount: 1 }));
    assert.throws(() => normalizeCashInPostingCommand({ type: CASH_IN_REVERSAL_TYPE }));
});

test('new zero share omits its credit but preserves the original positive debit', () => {
    const f = fixture({ amount: 3, correctedAmount: 1, shares: [5000, 5000] });
    const plan = planCashInRevision(f);
    assert.deepEqual(plan.replacement.allocationMovements.map(row => row.amount), [1]);
    assert.deepEqual(plan.reversal.allocationMovements.map(row => row.amount), [2, 1]);
    assert.deepEqual(plan.impact.allocations[1].steps.map(row => [row.direction, row.amount]), [['OUT', 1]]);
});
test('nested historical groups preserve per-sibling rounding at each depth', () => {
    const f = fixture({ amount: 3, correctedAmount: 5, shares: [5000, 5000] });
    const group = { allocationId: oid(8), parentId: oid(5), nodeKind: 'GROUP', name: 'Nested', basisPoints: 5000 };
    f.policy.entries[1].basisPoints = 10000;
    f.policy.entries[1].parentId = group.allocationId;
    f.policy.entries.push(group);
    f.allocationNodes = f.policy.entries.map(row => ({ _id: row.allocationId, parentId: row.parentId,
        nodeKind: row.nodeKind, status: 'ACTIVE' }));
    // Equal remainders at the root go to LEAF 7 before GROUP 8, whereas the
    // old flat policy gave the extra Rupiah to LEAF 6. Persisted attribution wins.
    const distribution = distributeAllocationAmount({ policy: f.policy, amount: 3 });
    distribution.forEach((row, index) => {
        f.allocationMovements[index].amount = row.amount;
        f.allocationMovements[index].balanceAfter = row.amount;
        f.allocationGuards[index].balance = row.amount;
    });
    const plan = planCashInRevision(f);
    assert.deepEqual(plan.reversal.allocationMovements.map(row => row.amount), [1, 2]);
    assert.deepEqual(plan.replacement.allocationMovements.map(row => row.amount), [2, 3]);
});
test('small deterministic amount matrix reconciles original, replacement and net', () => {
    for (let amount = 1; amount <= 13; amount++) for (let correctedAmount = 1; correctedAmount <= 13; correctedAmount++) {
        if (amount === correctedAmount) continue;
        const plan = planCashInRevision(fixture({ amount, correctedAmount, shares: [3333, 6667] }));
        assert.equal(plan.reversal.allocationMovements.reduce((sum, row) => sum + BigInt(row.amount), 0n), BigInt(amount));
        assert.equal(plan.replacement.allocationMovements.reduce((sum, row) => sum + BigInt(row.amount), 0n), BigInt(correctedAmount));
        assert.equal(plan.impact.allocations.reduce((sum, row) => sum + BigInt(row.netChange), 0n), BigInt(correctedAmount - amount));
        assert.equal(plan.impact.physical.balanceAfter, correctedAmount);
        for (const owner of plan.impact.allocations) for (const step of owner.steps) {
            assert.ok(Number.isSafeInteger(step.balanceAfter) && step.balanceAfter >= 0);
        }
    }
});
for (const value of [undefined, null, [], 'command', { operation: 'UNKNOWN', reason: 'Reason' }]) {
    test(`rejects malformed command ${String(value)}`, () => {
        assert.throws(() => normalizeCashInRevisionCommand(value), error => error.code === 'VALIDATION_ERROR');
    });
}
test('source business date is retained without inventing a new temporal restriction', () => {
    const f = fixture({ correctedAmount: 900 });
    f.original.transactionAt = new Date('2026-01-02');
    assert.equal(planCashInRevision(f).replacement.transactionAt.getTime(), f.original.transactionAt.getTime());
});
test('all-zero original ledger set cannot masquerade as a positive Cash In', () => {
    const f = fixture(); f.original.amount = 0; f.physicalMovements = []; f.allocationMovements = [];
    rejects(f);
});
test('a current LEAF changed to GROUP cannot receive a historical correction', () => {
    const f = fixture({ correctedAmount: 900 }); f.allocationNodes[1].nodeKind = 'GROUP'; rejects(f);
});
test('a replacement that has itself been compensated cannot be compensated again', () => {
    const f = correctionChain(2); f.compensation = { _id: oid(200) }; rejects(f, 'ALREADY_COMPENSATED');
});
test('distinct root GROUP branches reconcile without adding GROUP money', () => {
    const f = fixture({ correctedAmount: 900 });
    f.policy.entries[0].basisPoints = 6000;
    f.policy.entries[1].basisPoints = 10000;
    f.policy.entries[2].basisPoints = 10000;
    f.policy.entries[2].parentId = oid(8);
    f.policy.entries.push({ allocationId: oid(8), parentId: null, nodeKind: 'GROUP', name: 'Other root', basisPoints: 4000 });
    f.allocationNodes = f.policy.entries.map(row => ({ _id: row.allocationId, parentId: row.parentId,
        nodeKind: row.nodeKind, status: 'ACTIVE' }));
    const plan = planCashInRevision(f);
    assert.equal(plan.impact.allocations.length, 2);
    assert.deepEqual(plan.replacement.allocationMovements.map(row => row.amount), [540, 360]);
});
