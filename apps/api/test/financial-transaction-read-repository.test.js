
import test from 'node:test';
import assert from 'node:assert/strict';

import { ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    TRANSACTION_STATUS
} from '@zhr-finance/contracts';

import {
    FinancialTransactionReadRepository,
    FinancialTransactionReadValidationError,
    normalizeFinancialReadFilters
} from '../src/modules/transactions/financial-transaction-read-repository.js';

function expectValidation(callback) {
    assert.throws(
        callback,
        (error) =>
            error instanceof
                FinancialTransactionReadValidationError &&
            error.code === 'VALIDATION_ERROR'
    );
}

function fakeClient() {
    return {
        db() {
            return {
                collection() {
                    return {};
                }
            };
        }
    };
}

// 01
test('Read filters use bounded defaults', () => {
    const filters =
        normalizeFinancialReadFilters();

    assert.equal(filters.limit, 20);
    assert.equal(filters.skip, 0);

    assert.equal(filters.type, undefined);
    assert.equal(filters.status, undefined);
    assert.equal(filters.postedFrom, undefined);
    assert.equal(filters.postedTo, undefined);
});

// 02
test('Read filters accept all transaction types', () => {
    for (
        const type of
        Object.values(TRANSACTION_TYPE)
    ) {
        const filters =
            normalizeFinancialReadFilters({
                type
            });

        assert.equal(filters.type, type);
    }
});

// 03
test('Read filters accept supported statuses', () => {
    for (
        const status of
        Object.values(TRANSACTION_STATUS)
    ) {
        const filters =
            normalizeFinancialReadFilters({
                status
            });

        assert.equal(filters.status, status);
    }
});

// 04
test('Read filters reject malformed input shapes', () => {
    for (const input of [
        null,
        [],
        123,
        'bad',
        new Date(),
        Object.create(null)
    ]) {
        expectValidation(
            () => normalizeFinancialReadFilters(input)
        );
    }
});

// 05
test('Unsupported filters are rejected', () => {
    for (const field of [
        'postedBy',
        'requestHash',
        'idempotencyKey',
        '$where',
        'balance'
    ]) {
        expectValidation(
            () => normalizeFinancialReadFilters({
                [field]: 'unexpected'
            })
        );
    }
});

// 06
test('Accessors and hidden filter properties are rejected', () => {
    const accessor = {};

    Object.defineProperty(
        accessor,
        'limit',
        {
            enumerable: true,
            get() {
                return 10;
            }
        }
    );

    expectValidation(
        () => normalizeFinancialReadFilters(accessor)
    );

    const hidden = {};

    Object.defineProperty(
        hidden,
        'limit',
        {
            enumerable: false,
            value: 10
        }
    );

    expectValidation(
        () => normalizeFinancialReadFilters(hidden)
    );
});

// 07
test('Unknown type and status are rejected', () => {
    expectValidation(
        () => normalizeFinancialReadFilters({
            type: 'UNKNOWN'
        })
    );

    expectValidation(
        () => normalizeFinancialReadFilters({
            status: 'PENDING'
        })
    );
});

// 08
test('Read pagination accepts valid boundaries', () => {
    for (const limit of [1, 20, 100]) {
        assert.equal(
            normalizeFinancialReadFilters({
                limit
            }).limit,
            limit
        );
    }

    for (const skip of [0, 1, 100000]) {
        assert.equal(
            normalizeFinancialReadFilters({
                skip
            }).skip,
            skip
        );
    }
});

// 09
test('Invalid pagination is rejected', () => {
    for (const limit of [
        0,
        -1,
        101,
        1.5,
        '20',
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        expectValidation(
            () => normalizeFinancialReadFilters({
                limit
            })
        );
    }

    for (const skip of [
        -1,
        100001,
        0.5,
        '0',
        NaN,
        Infinity
    ]) {
        expectValidation(
            () => normalizeFinancialReadFilters({
                skip
            })
        );
    }
});

// 10
test('Valid postedAt range is preserved', () => {
    const from =
        new Date('2026-11-01T00:00:00.000Z');

    const to =
        new Date('2026-11-30T23:59:59.999Z');

    const filters =
        normalizeFinancialReadFilters({
            postedFrom: from,
            postedTo: to
        });

    assert.equal(
        filters.postedFrom.getTime(),
        from.getTime()
    );

    assert.equal(
        filters.postedTo.getTime(),
        to.getTime()
    );
});

// 11
test('Read date filters reject invalid Dates', () => {
    for (const value of [
        null,
        '2026-11-07',
        123456,
        new Date(NaN),
        {}
    ]) {
        expectValidation(
            () => normalizeFinancialReadFilters({
                postedFrom: value
            })
        );

        expectValidation(
            () => normalizeFinancialReadFilters({
                postedTo: value
            })
        );
    }
});

// 12
test('Reversed postedAt range is rejected', () => {
    expectValidation(
        () => normalizeFinancialReadFilters({
            postedFrom:
                new Date('2026-11-08T00:00:00Z'),
            postedTo:
                new Date('2026-11-07T00:00:00Z')
        })
    );
});

// 13
test('Normalization clones Dates without mutating input', () => {
    const original = {
        type: TRANSACTION_TYPE.CASH_IN,
        postedFrom:
            new Date('2026-11-07T00:00:00Z')
    };

    const before =
        original.postedFrom.getTime();

    const normalized =
        normalizeFinancialReadFilters(original);

    assert.notStrictEqual(
        normalized.postedFrom,
        original.postedFrom
    );

    normalized.postedFrom.setFullYear(2030);

    assert.equal(
        original.postedFrom.getTime(),
        before
    );

    assert.equal(
        original.type,
        TRANSACTION_TYPE.CASH_IN
    );
});

// 14
test('Read repository requires database dependencies', () => {
    assert.throws(
        () => new FinancialTransactionReadRepository(),
        /MongoDB client/
    );

    assert.throws(
        () => new FinancialTransactionReadRepository({
            client: fakeClient(),
            databaseName: ''
        }),
        /MongoDB client/
    );
});

// 15
test('Read repository rejects invalid transaction IDs', async () => {
    const repository =
        new FinancialTransactionReadRepository({
            client: fakeClient(),
            databaseName: 'test'
        });

    for (const value of [
        null,
        undefined,
        'invalid',
        new ObjectId().toHexString(),
        123
    ]) {
        await assert.rejects(
            repository.findById(value),
            {
                name:
                    'FinancialTransactionReadValidationError',
                code: 'VALIDATION_ERROR'
            }
        );

        await assert.rejects(
            repository.listLedgersByTransaction(
                value
            ),
            {
                name:
                    'FinancialTransactionReadValidationError',
                code: 'VALIDATION_ERROR'
            }
        );
    }
});
