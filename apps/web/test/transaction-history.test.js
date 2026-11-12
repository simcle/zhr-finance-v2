
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    transactionTypeLabel,
    formatWibDateTime,
    postedDateRangeFromWib
} from '../src/utils/transaction-history.js';

// 01
test('All financial transaction types have labels', () => {
    const expected = {
        [TRANSACTION_TYPE.CASH_IN]: 'Cash In',
        [TRANSACTION_TYPE.CASH_OUT]: 'Cash Out',
        [TRANSACTION_TYPE.BOOK_TRANSFER]: 'Book Transfer',
        [TRANSACTION_TYPE.ALLOCATION_REALLOCATION]:
            'Allocation Reallocation'
    };

    for (const [type, label] of Object.entries(expected)) {
        assert.equal(
            transactionTypeLabel(type),
            label
        );
    }
});

// 02
test('Unknown transaction types have a safe fallback', () => {
    assert.equal(
        transactionTypeLabel('UNKNOWN'),
        '—'
    );
});

// 03
test('UTC transaction timestamps display in WIB', () => {
    const formatted = formatWibDateTime(
        '2026-11-12T03:00:00.000Z'
    );

    assert.match(formatted, /12/);
    assert.match(formatted, /2026/);
    assert.match(formatted, /10[.:]00/);
    assert.match(formatted, /WIB$/);
});

// 04
test('Invalid transaction timestamps display a placeholder', () => {
    for (const value of [
        undefined,
        null,
        '',
        'invalid',
        '2026-02-30T03:00:00.000Z',
        '2026-11-12'
    ]) {
        assert.equal(
            formatWibDateTime(value),
            '—'
        );
    }
});

// 05
test('Empty WIB date filters do not restrict the query', () => {
    assert.deepEqual(
        postedDateRangeFromWib(),
        {
            postedFrom: undefined,
            postedTo: undefined
        }
    );
});

// 06
test('WIB start date converts to inclusive UTC start', () => {
    const result = postedDateRangeFromWib({
        fromDate: '2026-11-12'
    });

    assert.equal(
        result.postedFrom,
        '2026-11-11T17:00:00.000Z'
    );

    assert.equal(result.postedTo, undefined);
});

// 07
test('WIB end date converts to inclusive UTC end', () => {
    const result = postedDateRangeFromWib({
        toDate: '2026-11-12'
    });

    assert.equal(result.postedFrom, undefined);

    assert.equal(
        result.postedTo,
        '2026-11-12T16:59:59.999Z'
    );
});

// 08
test('Complete WIB date range preserves calendar boundaries', () => {
    const result = postedDateRangeFromWib({
        fromDate: '2026-11-12',
        toDate: '2026-11-14'
    });

    assert.deepEqual(result, {
        postedFrom: '2026-11-11T17:00:00.000Z',
        postedTo: '2026-11-14T16:59:59.999Z'
    });
});

// 09
test('Invalid WIB calendar dates are rejected', () => {
    for (const date of [
        '2026-02-30',
        '2026-13-01',
        '2026-00-12',
        '2026-11-32',
        '2026-1-12',
        '2026-11-12T00:00:00Z'
    ]) {
        assert.throws(
            () => postedDateRangeFromWib({
                fromDate: date
            }),
            {
                name: /TypeError|RangeError/
            }
        );
    }
});

// 10
test('Reversed WIB posting range is rejected', () => {
    assert.throws(
        () => postedDateRangeFromWib({
            fromDate: '2026-11-14',
            toDate: '2026-11-12'
        }),
        RangeError
    );
});
