
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    TRANSACTION_TYPE,
    CASH_IN_ORIGIN,
    ACCOUNT_TYPE,
    ALLOCATION_STATUS,
    TRANSACTION_STATUS,
    LEDGER_DIRECTION,
    USER_ROLE,
    isEnumValue
} from '../src/index.js';

test('Financial transaction types are complete', () => {
    assert.deepEqual(
        Object.values(TRANSACTION_TYPE),
        [
            'CASH_IN',
            'CASH_OUT',
            'BOOK_TRANSFER',
            'ALLOCATION_REALLOCATION'
        ]
    );
});

test('Cash In supports AUTO and MANUAL origins', () => {
    assert.deepEqual(
        Object.values(CASH_IN_ORIGIN),
        ['AUTO', 'MANUAL']
    );
});

test('Account types include physical channels', () => {
    assert.deepEqual(
        Object.values(ACCOUNT_TYPE),
        ['CASH', 'BANK', 'MARKETPLACE']
    );
});

test('Allocation supports ACTIVE, INACTIVE and ARCHIVED', () => {
    assert.deepEqual(
        Object.values(ALLOCATION_STATUS),
        ['ACTIVE', 'INACTIVE', 'ARCHIVED']
    );
});

test('Transaction statuses include POSTED and VOIDED', () => {
    assert.deepEqual(
        Object.values(TRANSACTION_STATUS),
        ['POSTED', 'VOIDED']
    );
});

test('Ledger directions are IN and OUT', () => {
    assert.deepEqual(
        Object.values(LEDGER_DIRECTION),
        ['IN', 'OUT']
    );
});

test('User roles match locked RBAC baseline', () => {
    assert.deepEqual(
        Object.values(USER_ROLE),
        ['ADMIN', 'FINANCE', 'VIEWER']
    );
});

test('Enum validation accepts only defined values', () => {
    assert.equal(
        isEnumValue(ACCOUNT_TYPE, 'BANK'),
        true
    );

    assert.equal(
        isEnumValue(ACCOUNT_TYPE, 'CRYPTO'),
        false
    );

    assert.equal(
        isEnumValue(ACCOUNT_TYPE, null),
        false
    );
});

test('Shared constants cannot be modified', () => {
    assert.equal(Object.isFrozen(USER_ROLE), true);
    assert.equal(Object.isFrozen(TRANSACTION_TYPE), true);
});
