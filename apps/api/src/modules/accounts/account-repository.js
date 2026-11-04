
import { ObjectId } from 'mongodb';

import {
    ACCOUNT_TYPE,
    ACCOUNT_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

import {
    normalizeAccountCreate,
    normalizeAccountMetadataUpdate,
    AccountValidationError
} from './account-domain.js';

export class AccountConflictError extends Error {
    constructor(message) {
        super(message);

        this.name = 'AccountConflictError';
        this.code = 'CONFLICT';
    }
}

export class AccountNotFoundError extends Error {
    constructor() {
        super('Physical account not found');

        this.name = 'AccountNotFoundError';
        this.code = 'NOT_FOUND';
    }
}

function assertObjectId(value, fieldName) {
    if (!(value instanceof ObjectId)) {
        throw new AccountValidationError(
            `${fieldName} must be a MongoDB ObjectId`
        );
    }
}

function auditSnapshot(account) {
    return {
        code: account.code,
        name: account.name,
        type: account.type,
        status: account.status,
        description: account.description,
        version: account.version
    };
}

export class AccountRepository {
    constructor({ client, databaseName }) {
        if (!client || !databaseName) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        this.client = client;
        this.database = client.db(databaseName);

        this.accounts = this.database.collection(
            'physical_accounts'
        );

        this.audits = this.database.collection(
            'physical_account_audits'
        );
    }

    async ensureIndexes() {
        await this.accounts.createIndex(
            { code: 1 },
            {
                unique: true,
                name: 'uq_physical_accounts_code'
            }
        );

        await this.accounts.createIndex(
            { type: 1, status: 1 },
            { name: 'idx_physical_accounts_type_status' }
        );

        await this.audits.createIndex(
            { accountId: 1, at: -1 },
            { name: 'idx_physical_account_audits_account' }
        );
    }

    async create({ input, actorId }) {
        assertObjectId(actorId, 'actorId');

        const normalized = normalizeAccountCreate(input);
        const now = new Date();

        const account = {
            _id: new ObjectId(),
            ...normalized,
            version: 1,
            createdAt: now,
            createdBy: actorId,
            updatedAt: now,
            updatedBy: actorId
        };

        const session = this.client.startSession();

        try {
            await session.withTransaction(async () => {
                await this.accounts.insertOne(
                    account,
                    { session }
                );

                await this.audits.insertOne(
                    {
                        accountId: account._id,
                        action: 'ACCOUNT_CREATED',
                        before: null,
                        after: auditSnapshot(account),
                        actorId,
                        at: now
                    },
                    { session }
                );
            });

            return account;
        } catch (error) {
            if (error?.code === 11000) {
                throw new AccountConflictError(
                    'Account code already exists'
                );
            }

            throw error;
        } finally {
            await session.endSession();
        }
    }

    async findById(accountId) {
        assertObjectId(accountId, 'accountId');

        return this.accounts.findOne({
            _id: accountId
        });
    }

    async list({
        type,
        status,
        limit = 50,
        skip = 0
    } = {}) {
        if (
            type !== undefined &&
            !isEnumValue(ACCOUNT_TYPE, type)
        ) {
            throw new AccountValidationError(
                'Invalid account type filter'
            );
        }

        if (
            status !== undefined &&
            !isEnumValue(ACCOUNT_STATUS, status)
        ) {
            throw new AccountValidationError(
                'Invalid account status filter'
            );
        }

        if (
            !Number.isInteger(limit) ||
            limit < 1 ||
            limit > 100 ||
            !Number.isSafeInteger(skip) ||
            skip < 0
        ) {
            throw new AccountValidationError(
                'Invalid pagination parameters'
            );
        }

        const filter = {};

        if (type !== undefined) {
            filter.type = type;
        }

        if (status !== undefined) {
            filter.status = status;
        }

        return this.accounts
            .find(filter)
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(limit)
            .toArray();
    }

    async updateMetadata({
        accountId,
        changes,
        actorId
    }) {
        assertObjectId(accountId, 'accountId');
        assertObjectId(actorId, 'actorId');

        const patch = normalizeAccountMetadataUpdate(changes);
        const session = this.client.startSession();

        let updatedAccount;

        try {
            await session.withTransaction(async () => {
                const previous = await this.accounts.findOne(
                    { _id: accountId },
                    { session }
                );

                if (!previous) {
                    throw new AccountNotFoundError();
                }

                const actualChanges = {};

                for (const [field, value] of Object.entries(patch)) {
                    if (previous[field] !== value) {
                        actualChanges[field] = value;
                    }
                }

                if (Object.keys(actualChanges).length === 0) {
                    updatedAccount = previous;
                    return;
                }

                const now = new Date();

                const result = await this.accounts.updateOne(
                    {
                        _id: accountId,
                        version: previous.version
                    },
                    {
                        $set: {
                            ...actualChanges,
                            updatedAt: now,
                            updatedBy: actorId
                        },
                        $inc: {
                            version: 1
                        }
                    },
                    { session }
                );

                if (result.matchedCount !== 1) {
                    throw new AccountConflictError(
                        'Account was modified concurrently'
                    );
                }

                updatedAccount = {
                    ...previous,
                    ...actualChanges,
                    updatedAt: now,
                    updatedBy: actorId,
                    version: previous.version + 1
                };

                await this.audits.insertOne(
                    {
                        accountId,
                        action: 'ACCOUNT_METADATA_UPDATED',
                        before: auditSnapshot(previous),
                        after: auditSnapshot(updatedAccount),
                        actorId,
                        at: now
                    },
                    { session }
                );
            });

            return updatedAccount;
        } finally {
            await session.endSession();
        }
    }
}
