
import { ObjectId } from 'mongodb';

import {
    assertLedgerObjectId,
    normalizeLedgerEntry,
    LedgerValidationError
} from './ledger-domain.js';

export class LedgerConflictError extends Error {
    constructor(message) {
        super(message);

        this.name = 'LedgerConflictError';
        this.code = 'CONFLICT';
    }
}

export class LedgerTransactionRequiredError extends Error {
    constructor() {
        super(
            'Ledger append requires an active MongoDB transaction'
        );

        this.name = 'LedgerTransactionRequiredError';
        this.code = 'TRANSACTION_REQUIRED';
    }
}

function requireActiveTransaction(session) {
    if (
        !session ||
        typeof session.inTransaction !== 'function' ||
        !session.inTransaction()
    ) {
        throw new LedgerTransactionRequiredError();
    }
}

export class LedgerRepository {
    constructor({ client, databaseName }) {
        if (!client || !databaseName) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        this.client = client;
        this.database = client.db(databaseName);

        this.entries = this.database.collection(
            'physical_account_ledgers'
        );
    }

    async ensureIndexes() {
        await this.entries.createIndex(
            {
                accountId: 1,
                sequence: 1
            },
            {
                unique: true,
                name: 'uq_account_ledger_sequence'
            }
        );

        await this.entries.createIndex(
            {
                transactionId: 1,
                entryNo: 1
            },
            {
                unique: true,
                name: 'uq_transaction_ledger_entry'
            }
        );
    }

    async append({ input, actorId, session }) {
        requireActiveTransaction(session);

        assertLedgerObjectId(
            actorId,
            'actorId'
        );

        const normalized = normalizeLedgerEntry(
            input
        );

        const entry = {
            _id: new ObjectId(),
            ...normalized,
            createdAt: new Date(),
            createdBy: actorId
        };

        try {
            await this.entries.insertOne(
                entry,
                { session }
            );
        } catch (error) {
            if (error?.code === 11000) {
                throw new LedgerConflictError(
                    'Ledger sequence or transaction entry already exists'
                );
            }

            throw error;
        }

        return entry;
    }

    async findById(entryId, { session } = {}) {
        assertLedgerObjectId(
            entryId,
            'entryId'
        );

        return this.entries.findOne(
            { _id: entryId },
            { session }
        );
    }

    async listByAccount({
        accountId,
        afterSequence = 0,
        limit = 50,
        session
    } = {}) {
        assertLedgerObjectId(
            accountId,
            'accountId'
        );

        if (
            !Number.isSafeInteger(afterSequence) ||
            afterSequence < 0 ||
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > 100
        ) {
            throw new LedgerValidationError(
                'Invalid ledger pagination parameters'
            );
        }

        return this.entries
            .find(
                {
                    accountId,
                    sequence: {
                        $gt: afterSequence
                    }
                },
                { session }
            )
            .sort({
                sequence: 1
            })
            .limit(limit)
            .toArray();
    }

    async listByTransaction(
        transactionId,
        { session } = {}
    ) {
        assertLedgerObjectId(
            transactionId,
            'transactionId'
        );

        return this.entries
            .find(
                { transactionId },
                { session }
            )
            .sort({
                entryNo: 1
            })
            .toArray();
    }
}
