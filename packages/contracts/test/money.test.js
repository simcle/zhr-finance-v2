
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    isRupiahInteger,
    isPositiveRupiah,
    assertRupiahInteger,
    assertPositiveRupiah,
    sumRupiah
} from '../src/index.js';

test('Accepts integer Rupiah', () => {
    assert.equal(isRupiahInteger(1000000), true);
    assert.equal(isRupiahInteger(0), true);
    assert.equal(isRupiahInteger(-500000), true);
});

test('Rejects fractional Rupiah', () => {
    assert.equal(isRupiahInteger(1000.5), false);
});

test('Rejects unsafe integer', () => {
    assert.equal(
        isRupiahInteger(Number.MAX_SAFE_INTEGER + 1),
        false
    );
});

test('Rejects numeric string', () => {
    assert.equal(isRupiahInteger('1000000'), false);
});

test('Positive Rupiah requires amount greater than zero', () => {
    assert.equal(isPositiveRupiah(1000), true);
    assert.equal(isPositiveRupiah(0), false);
    assert.equal(isPositiveRupiah(-1000), false);
});

test('assertRupiahInteger returns valid amount', () => {
    assert.equal(assertRupiahInteger(-1000), -1000);
});

test('assertPositiveRupiah rejects zero', () => {
    assert.throws(
        () => assertPositiveRupiah(0),
        RangeError
    );
});

test('assertPositiveRupiah rejects fractional amount', () => {
    assert.throws(
        () => assertPositiveRupiah(100.5),
        RangeError
    );
});

test('sumRupiah returns exact total', () => {
    assert.equal(
        sumRupiah([1000000, 250000, -50000]),
        1200000
    );
});

test('sumRupiah rejects unsafe totals', () => {
    assert.throws(
        () => sumRupiah([
            Number.MAX_SAFE_INTEGER,
            1
        ]),
        RangeError
    );
});

test('sumRupiah rejects invalid elements', () => {
    assert.throws(
        () => sumRupiah([1000, '2000']),
        TypeError
    );
});

test('sumRupiah rejects non-array inputs', () => {
    assert.throws(
        () => sumRupiah('1000'),
        TypeError
    );
});
