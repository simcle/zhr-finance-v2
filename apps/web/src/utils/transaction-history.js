
import {
    READ_TRANSACTION_TYPE as TRANSACTION_TYPE
} from '@zhr-finance/contracts';

const DATE_PATTERN =
    /^(\d{4})-(\d{2})-(\d{2})$/;

const UTC_TIMESTAMP_PATTERN =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const dateTimeFormatter =
    new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    });

const TYPE_LABELS = Object.freeze({
    [TRANSACTION_TYPE.CASH_IN]: 'Cash In',
    [TRANSACTION_TYPE.CASH_IN_REVERSAL]: 'Cash In Reversal',
    [TRANSACTION_TYPE.CASH_OUT]: 'Cash Out',
    [TRANSACTION_TYPE.CASH_OUT_REVERSAL]: 'Cash Out Reversal',
    [TRANSACTION_TYPE.BOOK_TRANSFER]: 'Book Transfer',
    [TRANSACTION_TYPE.ALLOCATION_REALLOCATION]:
        'Allocation Reallocation'
});

export function transactionTypeLabel(type) {
    return Object.hasOwn(TYPE_LABELS, type)
        ? TYPE_LABELS[type]
        : '—';
}

export function formatWibDateTime(value) {
    if (
        typeof value !== 'string' ||
        !UTC_TIMESTAMP_PATTERN.test(value)
    ) {
        return '—';
    }

    const date = new Date(value);

    if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString() !== value
    ) {
        return '—';
    }

    return `${dateTimeFormatter.format(date)} WIB`;
}

function validateWibDate(value, fieldName) {
    if (value === '') {
        return null;
    }

    if (typeof value !== 'string') {
        throw new TypeError(
            `${fieldName} must be a date string`
        );
    }

    const match = DATE_PATTERN.exec(value);

    if (!match) {
        throw new TypeError(
            `${fieldName} must use YYYY-MM-DD`
        );
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    if (year < 1000 || year > 9999) {
        throw new RangeError(
            `Invalid ${fieldName} year`
        );
    }

    const date = new Date(
        Date.UTC(year, month - 1, day)
    );

    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        throw new RangeError(
            `Invalid ${fieldName} calendar date`
        );
    }

    return value;
}

/**
 * Interprets HTML date inputs as WIB calendar dates.
 *
 * WIB is UTC+07:00, with no daylight saving.
 *
 * The backend accepts explicit UTC ISO timestamps
 * and filters against the persisted postedAt field.
 */
export function postedDateRangeFromWib({
    fromDate = '',
    toDate = ''
} = {}) {
    const from = validateWibDate(
        fromDate,
        'fromDate'
    );

    const to = validateWibDate(
        toDate,
        'toDate'
    );

    if (from && to && from > to) {
        throw new RangeError(
            'Tanggal awal tidak boleh melebihi tanggal akhir.'
        );
    }

    return {
        postedFrom: from
            ? new Date(
                `${from}T00:00:00.000+07:00`
            ).toISOString()
            : undefined,

        postedTo: to
            ? new Date(
                `${to}T23:59:59.999+07:00`
            ).toISOString()
            : undefined
    };
}
