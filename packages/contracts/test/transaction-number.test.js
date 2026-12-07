import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// Direct import preserves the existing package entrypoint during TN-03A.
import {
    TRANSACTION_NUMBER_TYPES,
    TRANSACTION_NUMBER_MAX_SEQUENCE,
    TransactionNumberDomainError,
    transactionNumberPrefix,
    validatePostingTimestamp,
    wibPostingDate,
    validatePostingDateWib,
    transactionNumberNamespace,
    validateTransactionNumberSequence,
    nextTransactionNumberSequence,
    validateTransactionNumberCounter,
    formatTransactionNumber,
    recognizeTransactionNumber
} from '../src/transaction-number.js';
import { TRANSACTION_TYPE, READ_TRANSACTION_TYPE } from '../src/constants.js';

const mappings = [
    ['CASH_IN', 'CI', 'CI'],
    ['CASH_OUT', 'CO', 'CO'],
    ['BOOK_TRANSFER', 'BT', 'BT'],
    ['ALLOCATION_REALLOCATION', 'RA', 'AR'],
    ['CASH_IN_REVERSAL', 'CIR', 'CIR'],
    ['CASH_OUT_REVERSAL', 'COR', 'COR']
];
const date = '2026-12-06';
const scope = Object.freeze({ transactionType: 'CASH_OUT', postingDateWib: date });
const makeCounter = (lastIssued = 15) => ({
    _id: 'CASH_OUT:2026-12-06', transactionType: 'CASH_OUT', postingDateWib: date, lastIssued
});
const invalid = action => assert.throws(action, error => {
    assert.ok(error instanceof TransactionNumberDomainError);
    assert.equal(error.code, 'TRANSACTION_NUMBER_INVALID');
    return true;
});

test('Numbering supports exactly the canonical six read types without broadening ordinary writers', () => {
    assert.deepEqual(TRANSACTION_NUMBER_TYPES, mappings.map(([type]) => type));
    assert.deepEqual(Object.values(READ_TRANSACTION_TYPE), TRANSACTION_NUMBER_TYPES);
    assert.deepEqual(Object.values(TRANSACTION_TYPE), mappings.slice(0, 4).map(([type]) => type));
    assert.ok(Object.isFrozen(TRANSACTION_NUMBER_TYPES));
    assert.throws(() => TRANSACTION_NUMBER_TYPES.push('UNKNOWN'), TypeError);
    assert.equal(TRANSACTION_NUMBER_MAX_SEQUENCE, 999999);
});

for (const [type, prefix, legacyPrefix] of mappings) {
    test(`Mapping and deterministic namespace: ${type}`, () => {
        assert.equal(transactionNumberPrefix(type), prefix);
        assert.equal(transactionNumberNamespace(type, date), `${type}:${date}`);
        assert.equal(transactionNumberNamespace(type, date), transactionNumberNamespace(type, date));
    });
    for (const [sequence, digits] of [[1, '000001'], [9, '000009'], [10, '000010'],
        [12345, '012345'], [999998, '999998'], [999999, '999999']]) {
        test(`Formatting ${type} sequence ${sequence}`, () => {
            const number = formatTransactionNumber(type, date, sequence);
            assert.equal(number, `${prefix}-20261206-${digits}`);
            assert.equal(number.length, prefix.length + 16);
            assert.deepEqual(recognizeTransactionNumber(number, type), {
                format: 'short', transactionType: type, postingDateWib: date, sequence
            });
        });
    }
    test(`Legacy ${legacyPrefix} remains recognized without UUID-bit restrictions`, () => {
        for (const suffix of ['0'.repeat(32), 'F'.repeat(32), '0123456789ABCDEF0123456789ABCDEF']) {
            const number = `${legacyPrefix}-20261206-${suffix}`;
            assert.deepEqual(recognizeTransactionNumber(number, type), {
                format: 'legacy', transactionType: type, postingDateWib: date, sequence: null
            });
            assert.equal(number, `${legacyPrefix}-20261206-${suffix}`);
        }
    });
}

const malformedTypes = [undefined, null, false, 0, 1n, {}, [], new String('CASH_IN'),
    Symbol('CASH_IN'), '', 'cash_in', ' CASH_IN', 'CASH_IN ', 'CI', 'AR', 'RA',
    'REALLOCATION', 'CASH_IN_REPLACEMENT', 'CASH_OUT_REPLACEMENT', 'UNKNOWN', '__proto__',
    'constructor', 'toString'];
for (const [index, value] of malformedTypes.entries()) {
    test(`Unsupported or malformed type ${index} is rejected by every type-dependent operation`, () => {
        invalid(() => transactionNumberPrefix(value));
        invalid(() => transactionNumberNamespace(value, date));
        invalid(() => formatTransactionNumber(value, date, 1));
        invalid(() => recognizeTransactionNumber('CI-20261206-000001', value));
    });
}

const malformedSequences = [0, -0, -1, -999999, 0.1, 1.5, 999998.5, 1000000,
    Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity,
    '1', '000001', '', null, undefined, true, false, 1n, {}, [], new Number(1), Symbol('1')];
for (const [index, value] of malformedSequences.entries()) {
    test(`Malformed sequence ${index} fails without coercion or wraparound`, () => {
        invalid(() => validateTransactionNumberSequence(value));
        invalid(() => nextTransactionNumberSequence(value));
        invalid(() => formatTransactionNumber('CASH_OUT', date, value));
        invalid(() => validateTransactionNumberCounter({ ...makeCounter(), lastIssued: value }, scope));
    });
}

for (const lastIssued of [1, 15, 999998, 999999]) {
    test(`Stored counter ${lastIssued} is valid and validation does not mutate or alias it`, () => {
        const input = Object.freeze(makeCounter(lastIssued));
        const before = Object.getOwnPropertyDescriptors(input);
        const result = validateTransactionNumberCounter(input, scope);
        assert.deepEqual(result, input);
        assert.notEqual(result, input);
        assert.deepEqual(Object.getOwnPropertyDescriptors(input), before);
        assert.deepEqual(scope, { transactionType: 'CASH_OUT', postingDateWib: date });
        if (lastIssued < 999999) {
            assert.equal(nextTransactionNumberSequence(result.lastIssued), lastIssued + 1);
        } else {
            assert.throws(() => nextTransactionNumberSequence(result.lastIssued), {
                name: 'TransactionNumberDomainError', code: 'TRANSACTION_NUMBER_EXHAUSTED'
            });
            // Exhaustion does not invalidate the stored tip or the committed reference.
            assert.equal(formatTransactionNumber('CASH_OUT', date, lastIssued), 'CO-20261206-999999');
        }
    });
}

for (const field of ['_id', 'transactionType', 'postingDateWib', 'lastIssued']) {
    test(`Counter requires own data field ${field}`, () => {
        const missing = makeCounter();
        delete missing[field];
        invalid(() => validateTransactionNumberCounter(missing, scope));
        let accessed = false;
        Object.defineProperty(missing, field, { get() { accessed = true; throw new Error('getter ran'); } });
        invalid(() => validateTransactionNumberCounter(missing, scope));
        assert.equal(accessed, false);
    });
}

const corruptCounters = [
    null, undefined, [], {}, new Date('2026-12-06T00:00:00Z'),
    Object.create(makeCounter()),
    { ...makeCounter(), extra: true },
    { ...makeCounter(), [Symbol('extra')]: true },
    { ...makeCounter(), _id: 'CASH_IN:2026-12-06' },
    { ...makeCounter(), _id: 'CO:2026-12-06' },
    { ...makeCounter(), _id: 'CASH_OUT:20261206' },
    { ...makeCounter(), _id: 'CASH_OUT:2026-12-06 ' },
    { ...makeCounter(), _id: null },
    { ...makeCounter(), transactionType: 'CASH_IN' },
    { ...makeCounter(), transactionType: 'UNKNOWN' },
    { ...makeCounter(), postingDateWib: '2026-12-07' },
    { ...makeCounter(), postingDateWib: '2026-02-30' },
    { ...makeCounter(), postingDateWib: null },
    Object.defineProperty(makeCounter(), 'hidden', { value: 1 })
];
for (const [index, value] of corruptCounters.entries()) {
    test(`Corrupt counter ${index} cannot validate`, () => invalid(() =>
        validateTransactionNumberCounter(value, scope)));
}

test('Counter expected namespace is validated independently, including a self-consistent wrong namespace', () => {
    for (const expected of [undefined, null, {}, { transactionType: 'CASH_OUT' },
        { ...scope, transactionType: 'UNKNOWN' }, { ...scope, postingDateWib: '2026-02-30' },
        { ...scope, extra: true }]) {
        invalid(() => validateTransactionNumberCounter(makeCounter(), expected));
    }
    const wrongDay = { _id: 'CASH_OUT:2026-12-07', transactionType: 'CASH_OUT',
        postingDateWib: '2026-12-07', lastIssued: 15 };
    invalid(() => validateTransactionNumberCounter(wrongDay, scope));
    invalid(() => validateTransactionNumberCounter(makeCounter(),
        Object.defineProperty({ postingDateWib: date }, 'transactionType', {
            get() { throw new Error('must not execute an expected-metadata accessor'); }
        })));
});

test('Plain null-prototype counter data and frozen expected metadata are accepted', () => {
    const counter = Object.assign(Object.create(null), makeCounter());
    const expected = Object.assign(Object.create(null), scope);
    assert.deepEqual(validateTransactionNumberCounter(counter, expected), makeCounter());
});

test('Namespaces differ only with persisted type or posting date, not replacement role', () => {
    const keys = mappings.map(([type]) => transactionNumberNamespace(type, date));
    assert.equal(new Set(keys).size, 6);
    assert.notEqual(keys[0], transactionNumberNamespace('CASH_IN', '2026-12-07'));
    // Replacement is a role of CASH_IN/CASH_OUT, not another persisted type.
    for (const type of ['CASH_IN', 'CASH_OUT']) {
        const ordinary = transactionNumberNamespace(type, date);
        const replacement = transactionNumberNamespace(type, date);
        assert.equal(ordinary, replacement);
    }
});

const validDates = ['1000-01-01', '9999-12-31', '2026-12-06', '2024-02-29',
    '2000-02-29', '2400-02-29', '1900-02-28', '2100-03-01'];
for (const value of validDates) {
    test(`Supported calendar date ${value}`, () => {
        assert.equal(validatePostingDateWib(value), value);
        assert.equal(transactionNumberNamespace('CASH_OUT', value), `CASH_OUT:${value}`);
        assert.equal(formatTransactionNumber('CASH_OUT', value, 1), `CO-${value.replaceAll('-', '')}-000001`);
    });
}

const invalidDates = [undefined, null, 20261206, new Date('2026-12-06T00:00:00Z'), {}, [],
    '0999-12-31', '0000-01-01', '10000-01-01', '2026-02-29', '1900-02-29', '2100-02-29',
    '2024-02-30', '2026-04-31', '2026-06-31', '2026-09-31', '2026-11-31',
    '2026-00-01', '2026-13-01', '2026-01-00', '2026-01-32', '2026-2-01', '2026-02-1',
    '20261206', '2026/12/06', ' 2026-12-06', '2026-12-06 ', '2026-12-06\n',
    '２０２６-１２-０６', '2026-12-06T00:00:00Z'];
for (const [index, value] of invalidDates.entries()) {
    test(`Invalid calendar input ${index} is not normalized`, () => {
        invalid(() => validatePostingDateWib(value));
        invalid(() => transactionNumberNamespace('CASH_OUT', value));
        invalid(() => formatTransactionNumber('CASH_OUT', value, 1));
    });
}

const timestampCases = [
    ['2026-12-05T16:59:59.999Z', '2026-12-05'],
    ['2026-12-05T17:00:00.000Z', '2026-12-06'],
    ['2026-04-30T16:59:59.999Z', '2026-04-30'],
    ['2026-04-30T17:00:00.000Z', '2026-05-01'],
    ['2026-12-31T16:59:59.999Z', '2026-12-31'],
    ['2026-12-31T17:00:00.000Z', '2027-01-01'],
    ['2024-02-28T17:00:00.000Z', '2024-02-29'],
    ['2024-02-29T17:00:00.000Z', '2024-03-01'],
    ['2100-02-28T17:00:00.000Z', '2100-03-01'],
    ['1000-01-01T12:00:00.000Z', '1000-01-01'],
    ['9999-12-31T16:59:59.999Z', '9999-12-31']
];
for (const [timestamp, expected] of timestampCases) {
    test(`WIB timestamp boundary ${timestamp}`, () => {
        const input = Object.freeze(new Date(timestamp));
        const before = input.getTime();
        assert.equal(wibPostingDate(input), expected);
        const validated = validatePostingTimestamp(input);
        assert.notEqual(validated, input);
        assert.equal(validated.getTime(), before);
        validated.setTime(0);
        assert.equal(input.getTime(), before);
    });
}

const invalidTimestamps = [undefined, null, 0, 1n, '2026-12-06T00:00:00Z', {}, [],
    new Date(NaN), new Date(Infinity), Object.create(Date.prototype),
    { getTime: () => 0 }, new Date('0999-01-01T00:00:00Z'),
    new Date('9999-12-31T17:00:00.000Z'), new Date('+010000-01-01T00:00:00Z'),
    new Date('-001000-01-01T00:00:00Z')];
for (const [index, value] of invalidTimestamps.entries()) {
    test(`Untrusted, invalid or unsupported timestamp ${index} fails`, () => {
        invalid(() => validatePostingTimestamp(value));
        invalid(() => wibPostingDate(value));
    });
}

test('Timestamp derivation uses the Date internal value without calling input overrides', () => {
    const timestamp = new Date('2026-12-05T17:00:00Z');
    timestamp.getTime = () => { throw new Error('overridden method must not execute'); };
    assert.equal(wibPostingDate(timestamp), date);
    assert.equal(validatePostingTimestamp(timestamp).toISOString(), '2026-12-05T17:00:00.000Z');
});

test('WIB conversion is independent of process-local timezone and current clock', () => {
    const moduleUrl = new URL('../src/transaction-number.js', import.meta.url).href;
    const script = `
        import {wibPostingDate, formatTransactionNumber} from ${JSON.stringify(moduleUrl)};
        Date.now = () => { throw new Error('domain must not read the current clock'); };
        console.log(JSON.stringify(${JSON.stringify(timestampCases)}.map(([timestamp]) =>
            formatTransactionNumber('CASH_IN', wibPostingDate(new Date(timestamp)), 1))));
    `;
    const expected = timestampCases.map(([, day]) => `CI-${day.replaceAll('-', '')}-000001`);
    for (const timezone of ['UTC', 'America/Los_Angeles', 'Asia/Tokyo']) {
        const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
            env: { ...process.env, TZ: timezone }, encoding: 'utf8'
        });
        assert.deepEqual(JSON.parse(output), expected);
    }
});

test('Legacy AR and short RA remain distinct type-aware formats', () => {
    assert.equal(formatTransactionNumber('ALLOCATION_REALLOCATION', date, 1), 'RA-20261206-000001');
    invalid(() => recognizeTransactionNumber('AR-20261206-000001', 'ALLOCATION_REALLOCATION'));
    invalid(() => recognizeTransactionNumber(`RA-20261206-${'A'.repeat(32)}`, 'ALLOCATION_REALLOCATION'));
    invalid(() => recognizeTransactionNumber('CI-20261206-000001', 'CASH_IN_REVERSAL'));
    invalid(() => recognizeTransactionNumber('CO-20261206-000001', 'CASH_OUT_REVERSAL'));
    invalid(() => recognizeTransactionNumber('CIR-20261206-000001', 'CASH_IN'));
    invalid(() => recognizeTransactionNumber('COR-20261206-000001', 'CASH_OUT'));
});

const malformedReferences = [undefined, null, {}, [], 123, new String('CI-20261206-000001'),
    '', 'CI-20261206-000000', 'CI-20261206-00001', 'CI-20261206-0000001', 'CI-20261206-1000000',
    'CI-20261206-00000A', 'CI-20261206--00001', 'CI-20261206-0001.0', 'CI-20261206-１２３４５６',
    'CI-20261206-abcdefabcdefabcdefabcdefabcdefab', `CI-20261206-${'A'.repeat(31)}`,
    `CI-20261206-${'A'.repeat(33)}`, `CI-20261206-${'G'.repeat(32)}`,
    'CI-20261206-000001\n', ' CI-20261206-000001', 'CI-20261206-000001 ', 'ci-20261206-000001',
    'BT-20261206-000001', 'UNKNOWN-20261206-000001', 'CI-20260229-000001',
    `CI-19000229-${'F'.repeat(32)}`, 'CI-09991231-000001', 'CI-20261301-000001',
    'CI-2026-12-06-000001', 'CI-2026126-000001'];
for (const [index, value] of malformedReferences.entries()) {
    test(`Malformed or type-inconsistent reference ${index} is rejected`, () =>
        invalid(() => recognizeTransactionNumber(value, 'CASH_IN')));
}

test('Recognition does not impose postedAt matching on a historical reference', () => {
    const original = `BT-20261205-${'0'.repeat(32)}`;
    assert.equal(recognizeTransactionNumber(original, 'BOOK_TRANSFER').postingDateWib, '2026-12-05');
    assert.equal(wibPostingDate(new Date('2026-12-05T17:00:00Z')), '2026-12-06');
    // A future short-receipt parser checks the response postedAt separately; the domain reads no clock.
    assert.equal(recognizeTransactionNumber('BT-20261206-000001', 'BOOK_TRANSFER').format, 'short');
});
