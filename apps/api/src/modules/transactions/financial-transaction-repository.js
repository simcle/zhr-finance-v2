
import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    TRANSACTION_STATUS
} from '@zhr-finance/contracts';

import {
    normalizeBookTransferCommand,
    TransactionValidationError
} from './transaction-domain.js';

import {
    normalizeCashInPostingCommand
} from './cash-in-posting-domain.js';

import {
    normalizeCashOutPostingCommand,
    fingerprintCashOutCommand
} from './cash-out-posting-domain.js';

const TRANSACTION_NO_PATTERN =
    /^BT-[0-9]{8}-[0-9A-F]{32}$/;

const CASH_IN_TRANSACTION_NO_PATTERN =
    /^CI-[0-9]{8}-[0-9A-F]{32}$/;

const CASH_OUT_TRANSACTION_NO_PATTERN =
    /^CO-[0-9]{8}-[0-9A-F]{32}$/;

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class FinancialTransactionConflictError extends Error {
    constructor() {
        super(
            'Financial transaction unique constraint violated'
        );

        this.name = 'FinancialTransactionConflictError';
        this.code = 'CONFLICT';
    }
}

export class FinancialTransactionRequiredError extends Error {
    constructor() {
        super(
            'Financial transaction write requires an active MongoDB transaction'
        );

        this.name = 'FinancialTransactionRequiredError';
        this.code = 'TRANSACTION_REQUIRED';
    }
}

function assertObjectId(value, fieldName) {
    if (!(value instanceof ObjectId)) {
        throw new TransactionValidationError(
            `${fieldName} must be a MongoDB ObjectId`
        );
    }

    return value;
}

function requireActiveTransaction(session) {
    if (
        !session ||
        typeof session.inTransaction !== 'function' ||
        !session.inTransaction()
    ) {
        throw new FinancialTransactionRequiredError();
    }
}

function assertTransactionNo(value) {
    if (
        typeof value !== 'string' ||
        !TRANSACTION_NO_PATTERN.test(value)
    ) {
        throw new TransactionValidationError(
            'Invalid Book Transfer transaction number'
        );
    }

    return value;
}

function assertCashInTransactionNo(value) {
    if (
        typeof value !== 'string' ||
        !CASH_IN_TRANSACTION_NO_PATTERN.test(value)
    ) {
        throw new TransactionValidationError(
            'Invalid Cash In transaction number'
        );
    }

    return value;
}

function assertCashOutTransactionNo(value) {
    if (
        typeof value !== 'string' ||
        !CASH_OUT_TRANSACTION_NO_PATTERN.test(value)
    ) {
        throw new TransactionValidationError(
            'Invalid Cash Out transaction number'
        );
    }

    return value;
}

function assertIdempotencyKey(value) {
    if (
        typeof value !== 'string' ||
        !UUID_V4_PATTERN.test(value)
    ) {
        throw new TransactionValidationError(
            'Invalid idempotency key'
        );
    }

    return value.toLowerCase();
}

/**
 * Cash In fingerprint excludes the active policy because
 * idempotent replay must return the original transaction,
 * even if the active policy has changed afterward.
 */
export function fingerprintCashInCommand(input) {
    const normalized =
        normalizeCashInPostingCommand(input);

    const canonical = JSON.stringify({
        type: TRANSACTION_TYPE.CASH_IN,
        accountId: normalized.accountId.toHexString(),
        amount: normalized.amount,
        origin: normalized.origin,
        transactionAt:
            normalized.transactionAt.toISOString(),
        description: normalized.description
    });

    return createHash('sha256')
        .update(canonical, 'utf8')
        .digest('hex');
}

export class FinancialTransactionRepository {
    constructor({ client, databaseName }) {
        if (!client || !databaseName) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        this.client = client;
        this.database = client.db(databaseName);

        this.transactions = this.database.collection(
            'financial_transactions'
        );
    }

    async ensureIndexes() {
        await this.transactions.createIndex(
            { transactionNo: 1 },
            {
                unique: true,
                name: 'uq_financial_transaction_number'
            }
        );

        await this.transactions.createIndex(
            {
                postedBy: 1,
                idempotencyKey: 1
            },
            {
                unique: true,
                name: 'uq_financial_transaction_actor_key'
            }
        );

        await this.transactions.createIndex(
            { postedAt: -1, _id: -1 },
            {
                name: 'idx_financial_transaction_posted_at'
            }
        );
    }

    /**
     * Existing Book Transfer contract.
     *
     * Keep its stored document format unchanged.
     */
    async createPostedBookTransfer({
        input,
        actorId,
        transactionNo,
        session
    }) {
        requireActiveTransaction(session);

        assertObjectId(actorId, 'actorId');
        assertTransactionNo(transactionNo);

        const normalized =
            normalizeBookTransferCommand(input);

        const document = {
            _id: new ObjectId(),
            transactionNo,
            type: TRANSACTION_TYPE.BOOK_TRANSFER,
            status: TRANSACTION_STATUS.POSTED,
            sourceAccountId: normalized.sourceAccountId,
            destinationAccountId:
                normalized.destinationAccountId,
            amount: normalized.amount,
            idempotencyKey: normalized.idempotencyKey,
            requestHash: normalized.requestHash,
            postedBy: actorId,
            postedAt: new Date()
        };

        try {
            await this.transactions.insertOne(
                document,
                { session }
            );
        } catch (error) {
            if (error?.code === 11000) {
                throw new FinancialTransactionConflictError();
            }

            throw error;
        }

        return document;
    }

    /**
     * Existing Cash In contract.
     *
     * MANUAL and AUTO both use the active allocation policy.
     * Cash In posting service coordinates all financial writes.
     */
    async createPostedCashIn({
        input,
        actorId,
        transactionNo,
        policyId,
        policyVersion,
        session
    }) {
        requireActiveTransaction(session);

        assertObjectId(actorId, 'actorId');
        assertObjectId(policyId, 'policyId');
        assertCashInTransactionNo(transactionNo);

        if (
            !Number.isSafeInteger(policyVersion) ||
            policyVersion < 1
        ) {
            throw new TransactionValidationError(
                'policyVersion must be a positive safe integer'
            );
        }

        const normalized =
            normalizeCashInPostingCommand(input);

        const document = {
            _id: new ObjectId(),
            transactionNo,
            type: TRANSACTION_TYPE.CASH_IN,
            status: TRANSACTION_STATUS.POSTED,
            accountId: normalized.accountId,
            amount: normalized.amount,
            origin: normalized.origin,
            transactionAt: normalized.transactionAt,
            description: normalized.description,
            policyId,
            policyVersion,
            idempotencyKey: normalized.idempotencyKey,
            requestHash:
                fingerprintCashInCommand(normalized),
            postedBy: actorId,
            postedAt: new Date()
        };

        try {
            await this.transactions.insertOne(
                document,
                { session }
            );
        } catch (error) {
            if (error?.code === 11000) {
                throw new FinancialTransactionConflictError();
            }

            throw error;
        }

        return document;
    }

    /**
     * New Cash Out contract.
     *
     * One source Physical Account and one Allocation LEAF.
     *
     * No allocation policy is selected for Cash Out.
     * The posting service must atomically:
     *  - debit the Physical Account,
     *  - append Physical Ledger OUT,
     *  - debit the selected Allocation LEAF,
     *  - append Allocation Ledger OUT.
     *
     * This insert alone is not a completed financial posting.
     */
    async createPostedCashOut({
        input,
        actorId,
        transactionNo,
        session
    }) {
        requireActiveTransaction(session);

        assertObjectId(actorId, 'actorId');
        assertCashOutTransactionNo(transactionNo);

        const normalized =
            normalizeCashOutPostingCommand(input);

        const document = {
            _id: new ObjectId(),
            transactionNo,
            type: TRANSACTION_TYPE.CASH_OUT,
            status: TRANSACTION_STATUS.POSTED,
            accountId: normalized.accountId,
            allocationId: normalized.allocationId,
            amount: normalized.amount,
            transactionAt: normalized.transactionAt,
            description: normalized.description,
            idempotencyKey: normalized.idempotencyKey,
            requestHash:
                fingerprintCashOutCommand(normalized),
            postedBy: actorId,
            postedAt: new Date()
        };

        try {
            await this.transactions.insertOne(
                document,
                { session }
            );
        } catch (error) {
            if (error?.code === 11000) {
                throw new FinancialTransactionConflictError();
            }

            throw error;
        }

        return document;
    }

    async findById(transactionId, { session } = {}) {
        assertObjectId(transactionId, 'transactionId');

        return this.transactions.findOne(
            { _id: transactionId },
            { session }
        );
    }

    async findByActorAndKey({
        actorId,
        idempotencyKey,
        session
    }) {
        assertObjectId(actorId, 'actorId');

        const key = assertIdempotencyKey(
            idempotencyKey
        );

        return this.transactions.findOne(
            {
                postedBy: actorId,
                idempotencyKey: key
            },
            { session }
        );
    }
}