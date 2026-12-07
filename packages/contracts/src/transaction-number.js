import { READ_TRANSACTION_TYPE } from './constants.js';

const PREFIXES = Object.freeze({
    [READ_TRANSACTION_TYPE.CASH_IN]: 'CI',
    [READ_TRANSACTION_TYPE.CASH_OUT]: 'CO',
    [READ_TRANSACTION_TYPE.BOOK_TRANSFER]: 'BT',
    [READ_TRANSACTION_TYPE.ALLOCATION_REALLOCATION]: 'RA',
    [READ_TRANSACTION_TYPE.CASH_IN_REVERSAL]: 'CIR',
    [READ_TRANSACTION_TYPE.CASH_OUT_REVERSAL]: 'COR'
});

export const TRANSACTION_NUMBER_TYPES = Object.freeze(Object.keys(PREFIXES));
export const TRANSACTION_NUMBER_MAX_SEQUENCE = 999999;

// Domain codes only: HTTP mapping and persistence belong to later stages.
export class TransactionNumberDomainError extends Error {
    constructor(message, code = 'TRANSACTION_NUMBER_INVALID') {
        super(message);
        this.name = 'TransactionNumberDomainError';
        this.code = code;
    }
}

const WIB_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    calendar: 'gregory',
    numberingSystem: 'latn',
    era: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});

export function transactionNumberPrefix(transactionType) {
    if (typeof transactionType !== 'string' || !Object.hasOwn(PREFIXES, transactionType)) {
        throw new TransactionNumberDomainError('Unsupported transaction numbering type');
    }
    return PREFIXES[transactionType];
}

export function validatePostingDateWib(value) {
    if (typeof value !== 'string' || value.length !== 10 || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) {
        throw new TransactionNumberDomainError('Posting date must be canonical YYYY-MM-DD');
    }
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(5, 7));
    const day = Number(value.slice(8, 10));
    const date = new Date(Date.UTC(year, month - 1, day));
    if (year < 1000 || year > 9999 || date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        throw new TransactionNumberDomainError('Posting date is outside the supported calendar');
    }
    return value;
}

function timestampMilliseconds(value) {
    let milliseconds;
    try {
        // Use the Date internal slot, not a coercion or an overridable input method.
        milliseconds = Date.prototype.getTime.call(value);
    } catch {
        throw new TransactionNumberDomainError('Posting timestamp must be a finite Date');
    }
    if (!Number.isFinite(milliseconds)) {
        throw new TransactionNumberDomainError('Posting timestamp must be a finite Date');
    }
    return milliseconds;
}

function postingDateFromMilliseconds(milliseconds) {
    const parts = Object.fromEntries(
        WIB_DATE_FORMATTER.formatToParts(new Date(milliseconds)).map(({ type, value }) => [type, value])
    );
    if (parts.era !== 'AD') {
        throw new TransactionNumberDomainError('Posting timestamp is outside the supported calendar');
    }
    return validatePostingDateWib(`${parts.year}-${parts.month}-${parts.day}`);
}

// A fresh Date avoids exposing the supplied mutable object as a validated result.
export function validatePostingTimestamp(value) {
    const milliseconds = timestampMilliseconds(value);
    postingDateFromMilliseconds(milliseconds);
    return new Date(milliseconds);
}

export function wibPostingDate(postedAt) {
    return postingDateFromMilliseconds(timestampMilliseconds(postedAt));
}

export function transactionNumberNamespace(transactionType, postingDateWib) {
    transactionNumberPrefix(transactionType);
    validatePostingDateWib(postingDateWib);
    return `${transactionType}:${postingDateWib}`;
}

export function validateTransactionNumberSequence(value) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) ||
        value < 1 || value > TRANSACTION_NUMBER_MAX_SEQUENCE) {
        throw new TransactionNumberDomainError('Sequence must be an integer from 1 through 999999');
    }
    return value;
}

// Arithmetic/classification only; this function neither allocates nor reserves a number.
export function nextTransactionNumberSequence(lastIssued) {
    validateTransactionNumberSequence(lastIssued);
    if (lastIssued === TRANSACTION_NUMBER_MAX_SEQUENCE) {
        throw new TransactionNumberDomainError(
            'Transaction number sequence exhausted', 'TRANSACTION_NUMBER_EXHAUSTED'
        );
    }
    return lastIssued + 1;
}

function ownDataFields(value, fields) {
    if (value === null || typeof value !== 'object' || Array.isArray(value) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
        throw new TransactionNumberDomainError('Counter metadata must be a plain data object');
    }
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors);
    if (keys.length !== fields.length || fields.some(field =>
        !Object.hasOwn(descriptors, field) || !Object.hasOwn(descriptors[field], 'value'))) {
        throw new TransactionNumberDomainError('Counter metadata has invalid fields');
    }
    return Object.fromEntries(fields.map(field => [field, descriptors[field].value]));
}

// expected is exactly {transactionType, postingDateWib}; a missing counter is not a valid document.
export function validateTransactionNumberCounter(record, expected) {
    const scope = ownDataFields(expected, ['transactionType', 'postingDateWib']);
    const namespace = transactionNumberNamespace(scope.transactionType, scope.postingDateWib);
    const counter = ownDataFields(record, ['_id', 'transactionType', 'postingDateWib', 'lastIssued']);
    if (counter._id !== namespace || counter.transactionType !== scope.transactionType ||
        counter.postingDateWib !== scope.postingDateWib) {
        throw new TransactionNumberDomainError('Counter namespace and metadata do not match');
    }
    validateTransactionNumberSequence(counter.lastIssued);
    return counter;
}

export function formatTransactionNumber(transactionType, postingDateWib, sequence) {
    const prefix = transactionNumberPrefix(transactionType);
    const date = validatePostingDateWib(postingDateWib).replaceAll('-', '');
    validateTransactionNumberSequence(sequence);
    return `${prefix}-${date}-${String(sequence).padStart(6, '0')}`;
}

// Recognition is type-aware, not a new-write validator or an authorization decision.
// Generic historical readers must retain their existing nonempty-text contracts.
export function recognizeTransactionNumber(value, transactionType) {
    const prefix = transactionNumberPrefix(transactionType);
    if (typeof value !== 'string') {
        throw new TransactionNumberDomainError('Transaction number must be a string');
    }
    const match = /^([A-Z]+)-([0-9]{8})-([0-9]{6}|[0-9A-F]{32})$/.exec(value);
    if (!match || match[0] !== value) {
        throw new TransactionNumberDomainError('Malformed transaction number');
    }
    const [, actualPrefix, compactDate, suffix] = match;
    const postingDateWib = validatePostingDateWib(
        `${compactDate.slice(0, 4)}-${compactDate.slice(4, 6)}-${compactDate.slice(6, 8)}`
    );
    const format = suffix.length === 6 ? 'short' : 'legacy';
    const expectedPrefix = format === 'legacy' &&
        transactionType === READ_TRANSACTION_TYPE.ALLOCATION_REALLOCATION ? 'AR' : prefix;
    if (actualPrefix !== expectedPrefix) {
        throw new TransactionNumberDomainError('Transaction number prefix does not match its type');
    }
    const sequence = format === 'short' ? validateTransactionNumberSequence(Number(suffix)) : null;
    return { format, transactionType, postingDateWib, sequence };
}
