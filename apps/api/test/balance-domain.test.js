
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

import {
    MAX_BALANCE,
    BalanceValidationError,
    InsufficientBalanceError,
    BalanceOverflowError,
    normalizeBalanceMovement,
    calculateBalanceTransition
} from '../src/modules/balances/balance-domain.js';

function validTransition(overrides = {}) {
    return {
        balanceBefore: 100000,
        versionBefore: 1,
        direction: LEDGER_DIRECTION.IN,
        amount: 50000,
        ...overrides
    };
}

test('IN increases balance and sequence', () => {
    const result = calculateBalanceTransition(
        validTransition()
    );

    assert.equal(result.balanceBefore, 100000);
    assert.equal(result.balanceAfter, 150000);
    assert.equal(result.versionAfter, 2);
    assert.equal(result.sequence, 2);
});

test('OUT decreases balance and sequence', () => {
    const result = calculateBalanceTransition(
        validTransition({
            direction: LEDGER_DIRECTION.OUT
        })
    );

    assert.equal(result.balanceAfter, 50000);
    assert.equal(result.sequence, 2);
});

test('First credit starts from zero and sequence one', () => {
    const result = calculateBalanceTransition(
        validTransition({
            balanceBefore: 0,
            versionBefore: 0,
            amount: 1
        })
    );

    assert.equal(result.balanceAfter, 1);
    assert.equal(result.sequence, 1);
});

test('Debit may reduce balance exactly to zero', () => {
    const result = calculateBalanceTransition(
        validTransition({
            direction: LEDGER_DIRECTION.OUT,
            amount: 100000
        })
    );

    assert.equal(result.balanceAfter, 0);
});

test('Debit exceeding available balance is rejected', () => {
    assert.throws(
        () => calculateBalanceTransition(
            validTransition({
                direction: LEDGER_DIRECTION.OUT,
                amount: 100001
            })
        ),
        InsufficientBalanceError
    );
});

test('Credit supports maximum safe integer balance', () => {
    const result = calculateBalanceTransition(
        validTransition({
            balanceBefore: MAX_BALANCE - 10,
            amount: 10
        })
    );

    assert.equal(result.balanceAfter, MAX_BALANCE);
});

test('Credit exceeding maximum safe integer is rejected', () => {
    assert.throws(
        () => calculateBalanceTransition(
            validTransition({
                balanceBefore: MAX_BALANCE - 10,
                amount: 11
            })
        ),
        BalanceOverflowError
    );
});

test('Zero and negative movement amounts are rejected', () => {
    for (const amount of [0, -1, -100000]) {
        assert.throws(
            () => normalizeBalanceMovement({
                direction: LEDGER_DIRECTION.IN,
                amount
            }),
            BalanceValidationError
        );
    }
});

test('Fractional, string and unsafe amounts are rejected', () => {
    for (const amount of [
        1.5,
        '1000',
        NaN,
        Infinity,
        MAX_BALANCE + 1
    ]) {
        assert.throws(
            () => normalizeBalanceMovement({
                direction: LEDGER_DIRECTION.OUT,
                amount
            }),
            BalanceValidationError
        );
    }
});

test('Unknown balance direction is rejected', () => {
    for (const direction of [
        'DEBIT',
        'CREDIT',
        '',
        null
    ]) {
        assert.throws(
            () => normalizeBalanceMovement({
                direction,
                amount: 1000
            }),
            BalanceValidationError
        );
    }
});

test('Invalid existing balance and version are rejected', () => {
    for (const balanceBefore of [
        -1,
        1.5,
        '1000',
        MAX_BALANCE + 1
    ]) {
        assert.throws(
            () => calculateBalanceTransition(
                validTransition({ balanceBefore })
            ),
            BalanceValidationError
        );
    }

    for (const versionBefore of [
        -1,
        1.5,
        '1'
    ]) {
        assert.throws(
            () => calculateBalanceTransition(
                validTransition({ versionBefore })
            ),
            BalanceValidationError
        );
    }

    assert.throws(
        () => calculateBalanceTransition(
            validTransition({
                versionBefore: MAX_BALANCE
            })
        ),
        BalanceOverflowError
    );
});

test('Unexpected fields and invalid input shapes are rejected', () => {
    assert.throws(
        () => normalizeBalanceMovement({
            direction: LEDGER_DIRECTION.IN,
            amount: 1000,
            balance: 1000
        }),
        BalanceValidationError
    );

    for (const input of [
        null,
        undefined,
        [],
        'invalid',
        Object.create(null)
    ]) {
        assert.throws(
            () => normalizeBalanceMovement(input),
            BalanceValidationError
        );
    }

    assert.throws(
        () => calculateBalanceTransition({
            ...validTransition(),
            createdBy: 'forged'
        }),
        BalanceValidationError
    );
});
