import { readRevisionFields } from './transaction-read-contract.js';
import { cashOutRevisionCapability } from './cash-out-revision-capability.js';

import {
    READ_TRANSACTION_TYPE as TRANSACTION_TYPE,
    TRANSACTION_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

import {
    apiRequest,
    ApiError
} from './api.js';

export const TRANSACTION_PAGE_SIZE = 20;

const MAX_SKIP = 100000;
const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;

const UTC_TIMESTAMP_PATTERN =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const DIRECTIONS = new Set(['IN', 'OUT']);
const CASH_IN_ORIGINS = new Set(['MANUAL', 'AUTO']);

const BASE_PATH = '/api/v1/transactions';

function invalidResponse(message) {
    return new ApiError(
        502,
        'INVALID_RESPONSE',
        message
    );
}

function isRecord(value) {
    return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value)
    );
}

function isObjectId(value) {
    return (
        typeof value === 'string' &&
        OBJECT_ID_PATTERN.test(value)
    );
}

function isUtcTimestamp(value) {
    if (
        typeof value !== 'string' ||
        !UTC_TIMESTAMP_PATTERN.test(value)
    ) {
        return false;
    }

    const date = new Date(value);

    return (
        Number.isFinite(date.getTime()) &&
        date.toISOString() === value
    );
}

function isNonNegativeRupiah(value) {
    return (
        Number.isSafeInteger(value) &&
        value >= 0
    );
}

function isPositiveRupiah(value) {
    return (
        Number.isSafeInteger(value) &&
        value > 0
    );
}

function isPositiveInteger(value) {
    return (
        Number.isSafeInteger(value) &&
        value > 0
    );
}

function requireId(value) {
    if (!isObjectId(value)) {
        throw new TypeError(
            'Invalid financial transaction ID'
        );
    }

    return value.toLowerCase();
}

function requirePublicId(value) {
    if (!isObjectId(value)) {
        throw invalidResponse(
            'Respons transaksi memiliki ID tidak valid.'
        );
    }

    return value.toLowerCase();
}

function requirePublicDate(value) {
    if (!isUtcTimestamp(value)) {
        throw invalidResponse(
            'Respons transaksi memiliki tanggal tidak valid.'
        );
    }

    return value;
}

function requireDateFilter(value, fieldName) {
    if (value === undefined) {
        return undefined;
    }

    if (!isUtcTimestamp(value)) {
        throw new TypeError(
            `${fieldName} must be a UTC ISO timestamp`
        );
    }

    return value;
}

function requireFilter(value, enumObject, fieldName) {
    if (
        value !== 'ALL' &&
        !isEnumValue(enumObject, value)
    ) {
        throw new TypeError(
            `Invalid ${fieldName} filter`
        );
    }
}

function normalizePage(page) {
    if (
        !Number.isSafeInteger(page) ||
        page < 0 ||
        !Number.isSafeInteger(
            page * TRANSACTION_PAGE_SIZE
        ) ||
        page * TRANSACTION_PAGE_SIZE > MAX_SKIP
    ) {
        throw new RangeError(
            'Invalid financial transaction page'
        );
    }

    return page;
}

function normalizeFilters({
    type = 'ALL',
    status = 'ALL',
    postedFrom,
    postedTo,
    page = 0
} = {}) {
    requireFilter(
        type,
        TRANSACTION_TYPE,
        'transaction type'
    );

    requireFilter(
        status,
        TRANSACTION_STATUS,
        'transaction status'
    );

    const from = requireDateFilter(
        postedFrom,
        'postedFrom'
    );

    const to = requireDateFilter(
        postedTo,
        'postedTo'
    );

    if (
        from !== undefined &&
        to !== undefined &&
        Date.parse(from) > Date.parse(to)
    ) {
        throw new RangeError(
            'postedFrom must not exceed postedTo'
        );
    }

    return {
        type,
        status,
        postedFrom: from,
        postedTo: to,
        page: normalizePage(page)
    };
}

function normalizeTransaction(record) {
    if (
        !isRecord(record) ||
        !isObjectId(record.id) ||
        typeof record.transactionNo !== 'string' ||
        record.transactionNo.length === 0 ||
        !isEnumValue(
            TRANSACTION_TYPE,
            record.type
        ) ||
        !isEnumValue(
            TRANSACTION_STATUS,
            record.status
        ) ||
        !isPositiveRupiah(record.amount) ||
        !isUtcTimestamp(record.postedAt)
    ) {
        throw invalidResponse(
            'Respons financial transaction tidak valid.'
        );
    }

    const transaction = {
        id: requirePublicId(record.id),
        transactionNo: record.transactionNo,
        type: record.type,
        status: record.status,
        amount: record.amount,
        postedAt: requirePublicDate(record.postedAt)
    };

    if (
        record.type !==
        TRANSACTION_TYPE.BOOK_TRANSFER
    ) {
        transaction.transactionAt =
            requirePublicDate(
                record.transactionAt
            );

        if (
            record.description !== undefined &&
            record.description !== null &&
            typeof record.description !== 'string'
        ) {
            throw invalidResponse(
                'Deskripsi transaksi tidak valid.'
            );
        }

        transaction.description =
            record.description ?? null;
    }

    switch (record.type) {
        case TRANSACTION_TYPE.BOOK_TRANSFER:
            transaction.sourceAccountId =
                requirePublicId(
                    record.sourceAccountId
                );

            transaction.destinationAccountId =
                requirePublicId(
                    record.destinationAccountId
                );
            break;

        case TRANSACTION_TYPE.CASH_IN_REVERSAL:
        case TRANSACTION_TYPE.CASH_IN:
            if (
                !CASH_IN_ORIGINS.has(record.origin) ||
                !isPositiveInteger(
                    record.policyVersion
                )
            ) {
                throw invalidResponse(
                    'Metadata Cash In tidak valid.'
                );
            }

            transaction.accountId =
                requirePublicId(record.accountId);

            transaction.origin = record.origin;

            transaction.policyId =
                requirePublicId(record.policyId);

            transaction.policyVersion =
                record.policyVersion;
            break;

        case TRANSACTION_TYPE.CASH_OUT_REVERSAL:
        case TRANSACTION_TYPE.CASH_OUT:
            transaction.accountId =
                requirePublicId(record.accountId);

            transaction.allocationId =
                requirePublicId(record.allocationId);
            break;

        case TRANSACTION_TYPE.ALLOCATION_REALLOCATION:
            transaction.sourceAllocationId =
                requirePublicId(
                    record.sourceAllocationId
                );

            transaction.destinationAllocationId =
                requirePublicId(
                    record.destinationAllocationId
                );
            break;

        default:
            throw invalidResponse(
                'Jenis transaksi tidak dikenal.'
            );
    }

    // Whitelist output: internal metadata and
    // arbitrary response fields are never copied.
    Object.assign(transaction,readRevisionFields(record));
    return transaction;
}

function normalizeLedgerEntry(
    entry,
    transactionId,
    dimension
) {
    if (
        !isRecord(entry) ||
        !isObjectId(entry.id) ||
        !isObjectId(entry.transactionId) ||
        entry.transactionId.toLowerCase() !==
            transactionId ||
        !(
            (
                dimension === 'physical' &&
                entry.transactionType === undefined
            ) ||
            isEnumValue(
                TRANSACTION_TYPE,
                entry.transactionType
            )
        ) ||
        !isPositiveInteger(entry.entryNo) ||
        !isPositiveInteger(entry.sequence) ||
        !DIRECTIONS.has(entry.direction) ||
        entry.transactionType === 'CASH_IN_REVERSAL' && entry.direction !== 'OUT' ||
        entry.transactionType === 'CASH_OUT_REVERSAL' && entry.direction !== 'IN' ||
        !isPositiveRupiah(entry.amount) ||
        !isNonNegativeRupiah(
            entry.balanceBefore
        ) ||
        !isNonNegativeRupiah(
            entry.balanceAfter
        ) ||
        !isUtcTimestamp(entry.createdAt)
    ) {
        throw invalidResponse(
            'Respons financial ledger tidak valid.'
        );
    }

    const normalized = {
        id: requirePublicId(entry.id),
        transactionId,
        entryNo: entry.entryNo,
        sequence: entry.sequence,
        direction: entry.direction,
        amount: entry.amount,
        balanceBefore: entry.balanceBefore,
        balanceAfter: entry.balanceAfter,
        createdAt: entry.createdAt
    };

    if (entry.transactionType !== undefined) {
        normalized.transactionType =
            entry.transactionType;
    }
    if (dimension === 'physical') {
        normalized.accountId =
            requirePublicId(entry.accountId);
    } else {
        normalized.allocationId =
            requirePublicId(entry.allocationId);
    }

    return normalized;
}

/**
 * GET /api/v1/transactions
 *
 * The backend owns pagination calculations.
 * Never request pageSize + 1 records here.
 */
export async function listFinancialTransactions(
    options = {}
) {
    const filters = normalizeFilters(options);

    const skip =
        filters.page * TRANSACTION_PAGE_SIZE;

    const params = new URLSearchParams({
        limit: String(TRANSACTION_PAGE_SIZE),
        skip: String(skip)
    });

    if (filters.type !== 'ALL') {
        params.set('type', filters.type);
    }

    if (filters.status !== 'ALL') {
        params.set('status', filters.status);
    }

    if (filters.postedFrom !== undefined) {
        params.set(
            'postedFrom',
            filters.postedFrom
        );
    }

    if (filters.postedTo !== undefined) {
        params.set(
            'postedTo',
            filters.postedTo
        );
    }

    const data = await apiRequest(
        `${BASE_PATH}?${params.toString()}`
    );

    const pagination = data?.pagination;

    if (
        !Array.isArray(data?.items) ||
        data.items.length >
            TRANSACTION_PAGE_SIZE ||
        !isRecord(pagination) ||
        pagination.limit !==
            TRANSACTION_PAGE_SIZE ||
        pagination.skip !== skip ||
        typeof pagination.hasMore !== 'boolean' ||
        (
            pagination.hasMore
                ? pagination.nextSkip !==
                    skip + TRANSACTION_PAGE_SIZE ||
                  data.items.length !==
                    TRANSACTION_PAGE_SIZE
                : pagination.nextSkip !== null
        )
    ) {
        throw invalidResponse(
            'Respons daftar transaksi tidak valid.'
        );
    }

    const items = data.items.map(
        normalizeTransaction
    );

    // The backend imposes an upper skip bound.
    const hasNext =
        pagination.hasMore &&
        pagination.nextSkip <= MAX_SKIP;

    return {
        items,
        page: filters.page,
        hasNext,
        nextPage: hasNext
            ? filters.page + 1
            : null
    };
}

/**
 * GET /api/v1/transactions/:id
 */
export function revisionCapability(envelope) {
    return isRecord(envelope?.capabilities) && isRecord(envelope.capabilities.cashInRevision) &&
        envelope.capabilities.cashInRevision.available === true;
}

export async function getFinancialTransaction(
    transactionId,
    { includeCapabilities = false } = {}
) {
    const id = requireId(transactionId);

    const data = await apiRequest(
        `${BASE_PATH}/${id}`
    );

    const transaction = normalizeTransaction(
        data?.transaction
    );

    if (transaction.id !== id) {
        throw invalidResponse(
            'ID detail transaksi tidak sesuai.'
        );
    }

    return includeCapabilities
        ? { transaction, revisionAvailable: revisionCapability(data), cashOutRevisionAvailable: cashOutRevisionCapability(data) }
        : transaction;
}

/**
 * GET /api/v1/transactions/:id/ledger
 *
 * Uses the historical balanceBefore/balanceAfter
 * supplied by the backend. No new balance
 * calculation is performed.
 */
export async function getFinancialTransactionLedger(
    transactionId
) {
    const id = requireId(transactionId);

    const data = await apiRequest(
        `${BASE_PATH}/${id}/ledger`
    );

    const ledger = data?.ledger;

    if (
        !isRecord(ledger) ||
        !isObjectId(ledger.transactionId) ||
        ledger.transactionId.toLowerCase() !== id ||
        !Array.isArray(ledger.physicalLedger) ||
        !Array.isArray(ledger.allocationLedger)
    ) {
        throw invalidResponse(
            'Respons histori ledger tidak valid.'
        );
    }

    return {
        transactionId: id,

        physicalLedger:
            ledger.physicalLedger.map(
                (entry) => normalizeLedgerEntry(
                    entry,
                    id,
                    'physical'
                )
            ),

        allocationLedger:
            ledger.allocationLedger.map(
                (entry) => normalizeLedgerEntry(
                    entry,
                    id,
                    'allocation'
                )
            )
    };
}
