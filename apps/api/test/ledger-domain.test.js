
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';

import {
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

import {
    normalizeLedgerEntry,
    LedgerValidationError
} from '../src/modules/ledger/ledger-domain.js';

function validEntry(overrides = {}) {
    return {
        transactionId: new ObjectId(),
        accountId: new ObjectId(),
        entryNo: 1,
        direction: LEDGER_DIRECTION.IN,
        amount: 100000,
        sequence: 1,
        balanceBefore: 0,
        balanceAfter: 100000,
        ...overrides
    };
}

test('Normalizes a valid IN ledger entry', () => {
    const input = validEntry();
    const result = normalizeLedgerEntry(input);

    assert.deepEqual(result, input);
    assert.equal(result.balanceAfter, 100000);
});

test('Accepts a valid OUT ledger entry', () => {
    const result = normalizeLedgerEntry(
        validEntry({
            direction: LEDGER_DIRECTION.OUT,
            amount: 25000,
            balanceBefore: 100000,
            balanceAfter: 75000
        })
    );

    assert.equal(result.balanceAfter, 75000);
});

test('IN can start from zero balance', () => {
    const result = normalizeLedgerEntry(
        validEntry({
            amount: 1,
            balanceBefore: 0,
            balanceAfter: 1
        })
    );

    assert.equal(result.balanceAfter, 1);
});

test('Rejects zero and negative ledger amount', () => {
    for (const amount of [0, -1, -100000]) {
        assert.throws(
            () => normalizeLedgerEntry(
                validEntry({ amount })
            ),
            LedgerValidationError
        );
    }
});

test('Rejects fractional and unsafe ledger amount', () => {
    for (const amount of [
        1.5,
        '100000',
        Number.MAX_SAFE_INTEGER + 1,
        NaN,
        Infinity
    ]) {
        assert.throws(
            () => normalizeLedgerEntry(
                validEntry({ amount })
            ),
            LedgerValidationError
        );
    }
});

test('Rejects invalid ledger direction', () => {
    for (const direction of [
        'DEBIT',
        'CREDIT',
        '',
        null
    ]) {
        assert.throws(
            () => normalizeLedgerEntry(
                validEntry({ direction })
            ),
            LedgerValidationError
        );
    }
});

test('Rejects invalid balance values', () => {
    for (const balanceBefore of [
        -1,
        1.5,
        '1000',
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        assert.throws(
            () => normalizeLedgerEntry(
                validEntry({ balanceBefore })
            ),
            LedgerValidationError
        );
    }
});

test('Rejects inconsistent balance transitions', () => {
    const invalidEntries = [
        validEntry({
            balanceAfter: 99999
        }),
        validEntry({
            direction: LEDGER_DIRECTION.OUT,
            amount: 100,
            balanceBefore: 1000,
            balanceAfter: 950
        })
    ];

    for (const input of invalidEntries) {
        assert.throws(
            () => normalizeLedgerEntry(input),
            LedgerValidationError
        );
    }
});

test('Rejects OUT that exceeds available balance', () => {
    assert.throws(
        () => normalizeLedgerEntry(
            validEntry({
                direction: LEDGER_DIRECTION.OUT,
                amount: 200000,
                balanceBefore: 100000,
                balanceAfter: 0
            })
        ),
        LedgerValidationError
    );
});

test('Rejects IN overflow beyond safe integer', () => {
    assert.throws(
        () => normalizeLedgerEntry(
            validEntry({
                amount: 20,
                balanceBefore:
                    Number.MAX_SAFE_INTEGER - 10,
                balanceAfter:
                    Number.MAX_SAFE_INTEGER
            })
        ),
        LedgerValidationError
    );
});

test('Rejects invalid MongoDB identifiers', () => {
    for (const field of [
        'transactionId',
        'accountId'
    ]) {
        assert.throws(
            () => normalizeLedgerEntry(
                validEntry({
                    [field]: '507f1f77bcf86cd799439011'
                })
            ),
            LedgerValidationError
        );
    }
});

test('Rejects invalid entry and account sequence', () => {
    for (const field of [
        'entryNo',
        'sequence'
    ]) {
        for (const value of [
            0,
            -1,
            1.5,
            '1',
            Number.MAX_SAFE_INTEGER + 1
        ]) {
            assert.throws(
                () => normalizeLedgerEntry(
                    validEntry({
                        [field]: value
                    })
                ),
                LedgerValidationError
            );
        }
    }
});

test('Rejects injected ledger metadata', () => {
    for (const injected of [
        { _id: new ObjectId() },
        { createdAt: new Date() },
        { createdBy: new ObjectId() },
        { status: 'VOIDED' },
        { balance: 100000 }
    ]) {
        assert.throws(
            () => normalizeLedgerEntry(
                validEntry(injected)
            ),
            LedgerValidationError
        );
    }
});

test('Rejects non-plain and missing ledger input', () => {
    for (const input of [
        null,
        undefined,
        [],
        'invalid',
        Object.create(null),
        {}
    ]) {
        assert.throws(
            () => normalizeLedgerEntry(input),
            LedgerValidationError
        );
    }
});
