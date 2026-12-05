import { reportSnapshot } from '../reports/report-export-budget.js';
import { REVISION_FIELDS, loadCashInRevisionContext } from './transaction-revision-read.js';

import { ObjectId } from 'mongodb';

import {
    READ_TRANSACTION_TYPE as TRANSACTION_TYPE,
    TRANSACTION_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

import {
    LedgerRepository
} from '../ledger/ledger-repository.js';

import {
    AllocationLedgerRepository
} from '../allocations/allocation-ledger-repository.js';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_SKIP = 100000;

const FILTER_FIELDS = new Set([
    'type',
    'status',
    'postedFrom',
    'postedTo',
    'limit',
    'skip'
]);

// MongoDB inclusion projection: internal metadata must
// not leave the read repository.
const PUBLIC_TRANSACTION_PROJECTION = Object.freeze({
    ...REVISION_FIELDS,
    _id: 1,
    transactionNo: 1,
    type: 1,
    status: 1,
    amount: 1,
    postedAt: 1,
    transactionAt: 1,
    description: 1,

    accountId: 1,
    allocationId: 1,

    sourceAccountId: 1,
    destinationAccountId: 1,

    sourceAllocationId: 1,
    destinationAllocationId: 1,

    origin: 1,
    policyId: 1,
    policyVersion: 1
});

const TRANSACTION_SORT = Object.freeze({
    postedAt: -1,
    _id: -1
});

export class FinancialTransactionReadValidationError
    extends Error {
    constructor(message) {
        super(message);

        this.name =
            'FinancialTransactionReadValidationError';

        this.code = 'VALIDATION_ERROR';
    }
}

function assertObjectId(value, fieldName) {
    if (!(value instanceof ObjectId)) {
        throw new FinancialTransactionReadValidationError(
            `${fieldName} must be a MongoDB ObjectId`
        );
    }

    return value;
}

function assertPlainFilters(filters) {
    if (
        filters === null ||
        typeof filters !== 'object' ||
        Array.isArray(filters) ||
        Object.getPrototypeOf(filters) !==
            Object.prototype
    ) {
        throw new FinancialTransactionReadValidationError(
            'Transaction read filters must be a plain object'
        );
    }

    const descriptors =
        Object.getOwnPropertyDescriptors(filters);

    for (const key of Reflect.ownKeys(descriptors)) {
        if (
            typeof key !== 'string' ||
            !FILTER_FIELDS.has(key)
        ) {
            throw new FinancialTransactionReadValidationError(
                'Unsupported transaction read filter'
            );
        }

        const descriptor = descriptors[key];

        if (
            !descriptor.enumerable ||
            !Object.hasOwn(descriptor, 'value')
        ) {
            throw new FinancialTransactionReadValidationError(
                'Invalid transaction read filter property'
            );
        }
    }
}

function normalizeDate(value, fieldName) {
    if (value === undefined) {
        return undefined;
    }

    if (
        !(value instanceof Date) ||
        !Number.isFinite(value.getTime())
    ) {
        throw new FinancialTransactionReadValidationError(
            `${fieldName} must be a valid Date`
        );
    }

    return new Date(value.getTime());
}

function normalizeLimit(value) {
    const limit =
        value === undefined
            ? DEFAULT_LIMIT
            : value;

    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > MAX_LIMIT
    ) {
        throw new FinancialTransactionReadValidationError(
            `limit must be an integer between 1 and ${MAX_LIMIT}`
        );
    }

    return limit;
}

function normalizeSkip(value) {
    const skip =
        value === undefined
            ? 0
            : value;

    if (
        !Number.isSafeInteger(skip) ||
        skip < 0 ||
        skip > MAX_SKIP
    ) {
        throw new FinancialTransactionReadValidationError(
            `skip must be an integer between 0 and ${MAX_SKIP}`
        );
    }

    return skip;
}

export function normalizeFinancialReadFilters(
    filters = {}
) {
    assertPlainFilters(filters);

    if (
        filters.type !== undefined &&
        !isEnumValue(
            TRANSACTION_TYPE,
            filters.type
        )
    ) {
        throw new FinancialTransactionReadValidationError(
            'Invalid financial transaction type'
        );
    }

    if (
        filters.status !== undefined &&
        !isEnumValue(
            TRANSACTION_STATUS,
            filters.status
        )
    ) {
        throw new FinancialTransactionReadValidationError(
            'Invalid financial transaction status'
        );
    }

    const postedFrom = normalizeDate(
        filters.postedFrom,
        'postedFrom'
    );

    const postedTo = normalizeDate(
        filters.postedTo,
        'postedTo'
    );

    if (
        postedFrom &&
        postedTo &&
        postedFrom.getTime() > postedTo.getTime()
    ) {
        throw new FinancialTransactionReadValidationError(
            'postedFrom must not exceed postedTo'
        );
    }

    return {
        type: filters.type,
        status: filters.status,
        postedFrom,
        postedTo,
        limit: normalizeLimit(filters.limit),
        skip: normalizeSkip(filters.skip)
    };
}

function buildMongoFilter(filters) {
    const query = {};

    if (filters.type !== undefined) {
        query.type = filters.type;
    }

    if (filters.status !== undefined) {
        query.status = filters.status;
    }

    if (
        filters.postedFrom !== undefined ||
        filters.postedTo !== undefined
    ) {
        query.postedAt = {};

        if (filters.postedFrom !== undefined) {
            query.postedAt.$gte = filters.postedFrom;
        }

        if (filters.postedTo !== undefined) {
            query.postedAt.$lte = filters.postedTo;
        }
    }

    return query;
}

function publicPhysicalLedger(entry) {
    return {
        _id: entry._id,
        transactionId: entry.transactionId,
        transactionType: entry.transactionType,
        accountId: entry.accountId,
        entryNo: entry.entryNo,
        sequence: entry.sequence,
        direction: entry.direction,
        amount: entry.amount,
        balanceBefore: entry.balanceBefore,
        balanceAfter: entry.balanceAfter,
        createdAt: entry.createdAt
    };
}

function publicAllocationLedger(entry) {
    return {
        _id: entry._id,
        transactionId: entry.transactionId,
        transactionType: entry.transactionType,
        allocationId: entry.allocationId,
        entryNo: entry.entryNo,
        sequence: entry.sequence,
        direction: entry.direction,
        amount: entry.amount,
        balanceBefore: entry.balanceBefore,
        balanceAfter: entry.balanceAfter,
        createdAt: entry.createdAt
    };
}

/**
 * Read-only repository.
 *
 * Responsibilities:
 * - Query stored financial transactions
 * - Read existing physical ledger entries
 * - Read existing allocation ledger entries
 * - Restrict exposed fields
 *
 * This class must not perform:
 * - insertOne / updateOne / deleteOne
 * - posting or recalculation
 * - balance guard updates
 * - policy changes
 */
export class FinancialTransactionReadRepository {
    constructor({ client, databaseName } = {}) {
        if (
            !client ||
            typeof client.db !== 'function' ||
            typeof databaseName !== 'string' ||
            databaseName.trim().length === 0
        ) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        const db = client.db(databaseName);
        this.database = db; this.client = client;

        this.transactions = db.collection(
            'financial_transactions'
        );

        this.physicalLedgers =
            new LedgerRepository({
                client,
                databaseName
            });

        this.allocationLedgers =
            new AllocationLedgerRepository({
                client,
                databaseName
            });
    }

    /**
     * Lists authoritative financial transactions.
     *
     * postedAt DESC + _id DESC gives deterministic
     * ordering, including identical postedAt values.
     *
     * Offset pagination is bounded. Concurrent new
     * postings can shift subsequent offset pages;
     * cursor pagination may be added separately.
     */
    async list(filters = {}) {
        const normalized =
            normalizeFinancialReadFilters(filters);

        const query =
            buildMongoFilter(normalized);

        return reportSnapshot(this.client, null, async session => {
        const rows = await this.transactions
            .find(
                query,
                {
                    session, maxTimeMS: 5000, projection:
                        PUBLIC_TRANSACTION_PROJECTION
                }
            )
            .sort(TRANSACTION_SORT)
            .skip(normalized.skip)
            .limit(normalized.limit + 1)
            .toArray();

        const hasMore =
            rows.length > normalized.limit;

        const items = rows.slice(
            0,
            normalized.limit
        );

        const metadata = await loadCashInRevisionContext({database:this.database,session,records:items});
        return {
            items: items.map(row => ({...row,...metadata.get(row._id.toHexString())})),
            pagination: {
                limit: normalized.limit,
                skip: normalized.skip,
                hasMore,
                nextSkip: hasMore
                    ? normalized.skip + normalized.limit
                    : null
            }
        };
        });
    }

    /**
     * Returns a transaction's public persisted fields.
     * Returns null for a missing transaction.
     */
    async findById(transactionId) {
        assertObjectId(
            transactionId,
            'transactionId'
        );

        return reportSnapshot(this.client, null, async session => {
            const record = await this.transactions.findOne({_id:transactionId}, {session,maxTimeMS:5000,projection:PUBLIC_TRANSACTION_PROJECTION});
            if (!record) return null;
            const metadata = await loadCashInRevisionContext({database:this.database,session,records:[record]});
            return {...record,...metadata.get(record._id.toHexString())};
        });
    }

    /**
     * Lists both immutable ledgers for an existing
     * financial transaction.
     *
     * Missing transaction -> null.
     * Existing transaction with no entries -> empty arrays.
     *
     * Reallocation naturally has no Physical Ledger.
     */
    async listLedgersByTransaction(
        transactionId
    ) {
        assertObjectId(
            transactionId,
            'transactionId'
        );

        return reportSnapshot(this.client, null, async session => {
            const transaction=await this.transactions.findOne({_id:transactionId},{session,maxTimeMS:5000,projection:PUBLIC_TRANSACTION_PROJECTION});
            if(!transaction)return null;
            await loadCashInRevisionContext({database:this.database,session,records:[transaction]});
            const physicalEntries=await this.physicalLedgers.listByTransaction(transactionId,{session});
            const allocationEntries=await this.allocationLedgers.listByTransaction(transactionId,{session});
            return {transactionId,physicalLedger:physicalEntries.map(publicPhysicalLedger),allocationLedger:allocationEntries.map(publicAllocationLedger)};
        });
    }
}
