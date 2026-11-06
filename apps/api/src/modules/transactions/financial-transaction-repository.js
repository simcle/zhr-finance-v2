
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

const TRANSACTION_NO_PATTERN =
    /^BT-[0-9]{8}-[0-9A-F]{32}$/;

const CASH_IN_TRANSACTION_NO_PATTERN =
    /^CI-[0-9]{8}-[0-9A-F]{32}$/;

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class FinancialTransactionConflictError extends Error {
    constructor() {
        super('Financial transaction unique constraint violated');

        this.name = 'FinancialTransactionConflictError';
        this.code = 'CONFLICT';
    }
}

export class FinancialTransactionRequiredError extends Error {
    constructor() {
        super('Financial transaction write requires an active MongoDB transaction');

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
 * A canonical request fingerprint shared by Cash In posting and
 * its idempotency replay. Deliberately excludes the active policy:
 * retries must resolve the ORIGINAL transaction even if policy
 * activation changes after the first successful commit.
 */
export function fingerprintCashInCommand(input) {
    const normalized = normalizeCashInPostingCommand(input);

    const canonical = JSON.stringify({
        type: TRANSACTION_TYPE.CASH_IN,
        accountId: normalized.accountId.toHexString(),
        amount: normalized.amount,
        origin: normalized.origin,
        transactionAt: normalized.transactionAt.toISOString(),
        description: normalized.description
    });

    return createHash('sha256')
        .update(canonical, 'utf8')
        .digest('hex');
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

    async createPostedBookTransfer({
        input,
        actorId,
        transactionNo,
        session
    }) {
        requireActiveTransaction(session);

        assertObjectId(actorId, 'actorId');
        assertTransactionNo(transactionNo);

        const normalized = normalizeBookTransferCommand(input);

        const document = {
            _id: new ObjectId(),
            transactionNo,
            type: TRANSACTION_TYPE.BOOK_TRANSFER,
            status: TRANSACTION_STATUS.POSTED,
            sourceAccountId: normalized.sourceAccountId,
            destinationAccountId: normalized.destinationAccountId,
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
     * Cash In and Book Transfer share the same financial transaction
     * collection and global (actor, idempotencyKey) uniqueness.
     * Financial mutations must be coordinated by the posting service.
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

        const normalized = normalizeCashInPostingCommand(input);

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
            requestHash: fingerprintCashInCommand(normalized),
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
