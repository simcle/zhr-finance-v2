
import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { recognizeTransactionNumber, validatePostingTimestamp, wibPostingDate }
    from '../../../../../packages/contracts/src/transaction-number.js';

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

import {
    normalizeAllocationReallocationPostingCommand,
    fingerprintAllocationReallocationCommand
} from './allocation-reallocation-posting-domain.js';

const TRANSACTION_NO_PATTERN =
    /^BT-[0-9]{8}-[0-9A-F]{32}$/;

const CASH_IN_TRANSACTION_NO_PATTERN =
    /^CI-[0-9]{8}-[0-9A-F]{32}$/;

const CASH_OUT_TRANSACTION_NO_PATTERN =
    /^CO-[0-9]{8}-[0-9A-F]{32}$/;

const ALLOCATION_REALLOCATION_NO_PATTERN =
    /^AR-[0-9]{8}-[0-9A-F]{32}$/;

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class FinancialTransactionConflictError extends Error {
    constructor({ numberCollision = false } = {}) {
        super(
            'Financial transaction unique constraint violated'
        );

        this.name = 'FinancialTransactionConflictError';
        this.code = 'CONFLICT';
        if (numberCollision) this.numberCollision = true;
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

function assertAllocationReallocationNo(value) {
    if (
        typeof value !== 'string' ||
        !ALLOCATION_REALLOCATION_NO_PATTERN.test(value)
    ) {
        throw new TransactionValidationError(
            'Invalid Allocation Reallocation transaction number'
        );
    }

    return value;
}

// Presence of trusted operationAt selects the new ordinary-write contract.
// Omission retains the existing legacy fixture/direct-caller contract, not a writer fallback.
function ordinaryPostingTime(transactionNo, type, operationAt, legacyValidator) {
    if (operationAt === undefined) { legacyValidator(transactionNo); return null; }
    try {
        const at = validatePostingTimestamp(operationAt);
        const parsed = recognizeTransactionNumber(transactionNo, type);
        if (parsed.format !== 'short' || parsed.postingDateWib !== wibPostingDate(at)) throw Error('Invalid numbering date');
        return at;
    } catch { throw new TransactionValidationError('Invalid ordinary transaction number or posting timestamp'); }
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

    // ========================================================
    // BOOK TRANSFER — EXISTING CONTRACT
    // ========================================================

    async createPostedBookTransfer({
        input,
        actorId,
        transactionNo,
        operationAt,
        session
    }) {
        requireActiveTransaction(session);

        assertObjectId(actorId, 'actorId');
        const postedAt = ordinaryPostingTime(transactionNo, TRANSACTION_TYPE.BOOK_TRANSFER, operationAt, assertTransactionNo);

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
            postedAt: postedAt ?? new Date()
        };

        try {
            await this.transactions.insertOne(
                document,
                { session }
            );
        } catch (error) {
            if (error?.code === 11000 && !error.hasErrorLabel?.('TransientTransactionError') &&
                !error.hasErrorLabel?.('UnknownTransactionCommitResult')) {
                throw new FinancialTransactionConflictError({ numberCollision:
                    JSON.stringify(error.keyPattern) === '{"transactionNo":1}' });
            }

            throw error;
        }

        return document;
    }

    // ========================================================
    // CASH IN — EXISTING CONTRACT
    // ========================================================

    async createPostedCashIn({
        input,
        actorId,
        transactionNo,
        operationAt,
        policyId,
        policyVersion,
        session
    }) {
        requireActiveTransaction(session);

        assertObjectId(actorId, 'actorId');
        assertObjectId(policyId, 'policyId');
        const postedAt = ordinaryPostingTime(transactionNo, TRANSACTION_TYPE.CASH_IN, operationAt, assertCashInTransactionNo);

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
            postedAt: postedAt ?? new Date()
        };

        try {
            await this.transactions.insertOne(
                document,
                { session }
            );
        } catch (error) {
            if (error?.code === 11000 && !error.hasErrorLabel?.('TransientTransactionError') &&
                !error.hasErrorLabel?.('UnknownTransactionCommitResult')) {
                throw new FinancialTransactionConflictError({ numberCollision:
                    JSON.stringify(error.keyPattern) === '{"transactionNo":1}' });
            }

            throw error;
        }

        return document;
    }

    // ========================================================
    // CASH OUT — EXISTING CONTRACT
    // ========================================================

    async createPostedCashOut({
        input,
        actorId,
        transactionNo,
        operationAt,
        session
    }) {
        requireActiveTransaction(session);

        assertObjectId(actorId, 'actorId');
        const postedAt = ordinaryPostingTime(transactionNo, TRANSACTION_TYPE.CASH_OUT, operationAt, assertCashOutTransactionNo);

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
            postedAt: postedAt ?? new Date()
        };

        try {
            await this.transactions.insertOne(
                document,
                { session }
            );
        } catch (error) {
            if (error?.code === 11000 && !error.hasErrorLabel?.('TransientTransactionError') &&
                !error.hasErrorLabel?.('UnknownTransactionCommitResult')) {
                throw new FinancialTransactionConflictError({ numberCollision:
                    JSON.stringify(error.keyPattern) === '{"transactionNo":1}' });
            }

            throw error;
        }

        return document;
    }

    // ========================================================
    // ALLOCATION REALLOCATION — NEW CONTRACT
    // ========================================================

    /**
     * Creates the Financial Transaction record for an
     * Allocation Reallocation.
     *
     * Requires an active MongoDB transaction session.
     *
     * The posting service performs the two Allocation
     * Balance movements and their corresponding ledger
     * entries in the same transaction.
     *
     * This repository method never modifies physical
     * balances, physical ledgers or allocation policies.
     */
    async createPostedAllocationReallocation({
        input,
        actorId,
        transactionNo,
        operationAt,
        session
    }) {
        requireActiveTransaction(session);

        assertObjectId(actorId, 'actorId');
        const postedAt = ordinaryPostingTime(transactionNo, TRANSACTION_TYPE.ALLOCATION_REALLOCATION, operationAt, assertAllocationReallocationNo);

        const normalized =
            normalizeAllocationReallocationPostingCommand(
                input
            );

        const document = {
            _id: new ObjectId(),
            transactionNo,
            type:
                TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
            status: TRANSACTION_STATUS.POSTED,
            sourceAllocationId:
                normalized.sourceAllocationId,
            destinationAllocationId:
                normalized.destinationAllocationId,
            amount: normalized.amount,
            transactionAt: normalized.transactionAt,
            description: normalized.description,
            idempotencyKey: normalized.idempotencyKey,
            requestHash:
                fingerprintAllocationReallocationCommand(
                    normalized
                ),
            postedBy: actorId,
            postedAt: postedAt ?? new Date()
        };

        try {
            await this.transactions.insertOne(
                document,
                { session }
            );
        } catch (error) {
            if (error?.code === 11000 && !error.hasErrorLabel?.('TransientTransactionError') &&
                !error.hasErrorLabel?.('UnknownTransactionCommitResult')) {
                throw new FinancialTransactionConflictError({ numberCollision:
                    JSON.stringify(error.keyPattern) === '{"transactionNo":1}' });
            }

            throw error;
        }

        return document;
    }

    // ========================================================
    // SHARED LOOKUPS
    // ========================================================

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
