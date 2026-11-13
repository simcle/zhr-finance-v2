
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    wibLocalToUtcIso,
    utcToWibLocal,
    currentWibLocal
} from '../src/utils/cash-in-wib.js';

test('WIB transaction time converts to canonical UTC', () => {
    assert.equal(
        wibLocalToUtcIso('2026-11-13T09:00'),
        '2026-11-13T02:00:00.000Z'
    );
});

test('WIB conversion preserves previous UTC calendar day', () => {
    assert.equal(
        wibLocalToUtcIso('2026-11-13T00:30'),
        '2026-11-12T17:30:00.000Z'
    );
});

test('Invalid WIB date and time are rejected', () => {
    for (const input of [
        '',
        '2026-02-30T09:00',
        '2026-11-13T24:00',
        '2026-11-13T09:60',
        '2026-11-13',
        '2026-11-13T09:00Z',
        null
    ]) {
        assert.throws(
            () => wibLocalToUtcIso(input),
            TypeError
        );
    }
});

test('UTC converts to WIB local input format', () => {
    assert.equal(
        utcToWibLocal('2026-11-13T02:00:00.000Z'),
        '2026-11-13T09:00'
    );
});

test('WIB date conversion round-trips correctly', () => {
    const original = '2026-11-13T23:45';

    assert.equal(
        utcToWibLocal(wibLocalToUtcIso(original)),
        original
    );

    assert.match(
        currentWibLocal(),
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
    );
});
