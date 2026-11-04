import test from 'node:test';
import assert from 'node:assert/strict';

import { formatRupiah } from '../src/utils/money.js';

test('Formats positive Rupiah', () => {
    assert.equal(formatRupiah(1000000), 'Rp1.000.000');
});

test('Formats zero Rupiah', () => {
    assert.equal(formatRupiah(0), 'Rp0');
});

test('Formats negative Rupiah', () => {
    assert.equal(formatRupiah(-500000), '-Rp500.000');
});

test('Rejects fractional amounts', () => {
    assert.throws(
        () => formatRupiah(1000.5),
        TypeError
    );
});

test('Rejects unsafe integer amounts', () => {
    assert.throws(
        () => formatRupiah(Number.MAX_SAFE_INTEGER + 1),
        TypeError
    );
});