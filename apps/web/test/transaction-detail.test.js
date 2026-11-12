
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    transactionReferenceFields
} from '../src/utils/transaction-detail.js';

const ACCOUNT_A = '507f1f77bcf86cd799439011';
const ACCOUNT_B = '507f1f77bcf86cd799439012';
const ALLOCATION_A = '507f1f77bcf86cd799439013';
const ALLOCATION_B = '507f1f77bcf86cd799439014';
const POLICY_ID = '507f1f77bcf86cd799439015';

test('Book Transfer shows two Physical Account references', () => {
    const fields = transactionReferenceFields({
        type: TRANSACTION_TYPE.BOOK_TRANSFER,
        sourceAccountId: ACCOUNT_A,
        destinationAccountId: ACCOUNT_B
    });

    assert.deepEqual(fields, [
        {
            label: 'Source Account ID',
            value: ACCOUNT_A
        },
        {
            label: 'Destination Account ID',
            value: ACCOUNT_B
        }
    ]);
});

test('Cash In shows account, origin and immutable policy references', () => {
    const fields = transactionReferenceFields({
        type: TRANSACTION_TYPE.CASH_IN,
        accountId: ACCOUNT_A,
        origin: 'MANUAL',
        policyId: POLICY_ID,
        policyVersion: 3
    });

    assert.deepEqual(fields, [
        {
            label: 'Physical Account ID',
            value: ACCOUNT_A
        },
        {
            label: 'Origin',
            value: 'MANUAL'
        },
        {
            label: 'Allocation Policy ID',
            value: POLICY_ID
        },
        {
            label: 'Policy Version',
            value: '3'
        }
    ]);
});

test('Cash Out shows Physical Account and Allocation LEAF', () => {
    const fields = transactionReferenceFields({
        type: TRANSACTION_TYPE.CASH_OUT,
        accountId: ACCOUNT_B,
        allocationId: ALLOCATION_A
    });

    assert.deepEqual(fields, [
        {
            label: 'Physical Account ID',
            value: ACCOUNT_B
        },
        {
            label: 'Allocation LEAF ID',
            value: ALLOCATION_A
        }
    ]);
});

test('Reallocation shows only source and destination Allocation LEAFs', () => {
    const fields = transactionReferenceFields({
        type: TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
        sourceAllocationId: ALLOCATION_A,
        destinationAllocationId: ALLOCATION_B
    });

    assert.deepEqual(fields, [
        {
            label: 'Source Allocation LEAF ID',
            value: ALLOCATION_A
        },
        {
            label: 'Destination Allocation LEAF ID',
            value: ALLOCATION_B
        }
    ]);
});

test('Invalid or unsupported detail input has a safe fallback', () => {
    for (const input of [
        null,
        undefined,
        [],
        'invalid',
        {
            type: 'UNKNOWN'
        }
    ]) {
        assert.deepEqual(
            transactionReferenceFields(input),
            []
        );
    }
});

test('Detail references exclude internal metadata and do not mutate input', () => {
    const input = Object.freeze({
        type: TRANSACTION_TYPE.CASH_IN,
        accountId: ACCOUNT_A,
        origin: 'AUTO',
        policyId: POLICY_ID,
        policyVersion: 1,
        requestHash: 'PRIVATE_HASH',
        idempotencyKey: 'PRIVATE_KEY',
        postedBy: ACCOUNT_B
    });

    const fields = transactionReferenceFields(
        input
    );

    assert.equal(fields.length, 4);

    const serialized = JSON.stringify(fields);

    assert.equal(
        serialized.includes('PRIVATE_HASH'),
        false
    );

    assert.equal(
        serialized.includes('PRIVATE_KEY'),
        false
    );

    assert.equal(
        serialized.includes('postedBy'),
        false
    );

    assert.equal(
        input.policyVersion,
        1
    );
});
