
import { ObjectId } from 'mongodb';

import {
    ACCOUNT_STATUS,
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

import {
    MAX_BALANCE,
    BalanceValidationError,
    normalizeBalanceMovement,
    calculateBalanceTransition
} from './balance-domain.js';

export class BalanceTransactionRequiredError extends Error {
    constructor() {
        super('Balance mutation requires an active MongoDB transaction');
        this.name = 'BalanceTransactionRequiredError';
        this.code = 'TRANSACTION_REQUIRED';
    }
}

export class BalanceAccountUnavailableError extends Error {
    constructor() {
        super('Physical account is missing or not ACTIVE');
        this.name = 'BalanceAccountUnavailableError';
        this.code = 'ACCOUNT_UNAVAILABLE';
    }
}

export class BalanceNotInitializedError extends Error {
    constructor() {
        super('Physical account balance has not been initialized');
        this.name = 'BalanceNotInitializedError';
        this.code = 'BALANCE_NOT_INITIALIZED';
    }
}

export class BalanceGuardConflictError extends Error {
    constructor() {
        super('Physical account balance could not be updated');
        this.name = 'BalanceGuardConflictError';
        this.code = 'CONFLICT';
    }
}

function assertObjectId(value, fieldName) {
    if (!(value instanceof ObjectId)) {
        throw new BalanceValidationError(
            `${fieldName} must be a MongoDB ObjectId`
        );
    }
}

function requireTransaction(session) {
    if (
        !session ||
        typeof session.inTransaction !== 'function' ||
        !session.inTransaction()
    ) {
        throw new BalanceTransactionRequiredError();
    }
}

function assertStoredGuard(guard) {
    if (
        !guard ||
        !Number.isSafeInteger(guard.balance) ||
        guard.balance < 0 ||
        !Number.isSafeInteger(guard.version) ||
        guard.version < 0
    ) {
        throw new BalanceValidationError(
            'Stored balance guard is invalid'
        );
    }

    return guard;
}

export class BalanceGuardRepository {
    constructor({ client, databaseName }) {
        if (!client || !databaseName) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        this.client = client;
        this.database = client.db(databaseName);

        this.balances = this.database.collection(
            'physical_account_balances'
        );

        this.accounts = this.database.collection(
            'physical_accounts'
        );
    }

    async ensureIndexes() {
        await this.balances.createIndex(
            { accountId: 1 },
            {
                unique: true,
                name: 'uq_physical_account_balance_account'
            }
        );
    }

    async requireActiveAccount(accountId, session) {
        const account = await this.accounts.findOne(
            {
                _id: accountId,
                status: ACCOUNT_STATUS.ACTIVE
            },
            {
                session,
                projection: { _id: 1 }
            }
        );

        if (!account) {
            throw new BalanceAccountUnavailableError();
        }
    }

    async initializeZero({ accountId, session }) {
        requireTransaction(session);
        assertObjectId(accountId, 'accountId');

        await this.requireActiveAccount(accountId, session);

        const now = new Date();

        await this.balances.updateOne(
            { accountId },
            {
                $setOnInsert: {
                    balance: 0,
                    version: 0,
                    createdAt: now,
                    updatedAt: now
                }
            },
            {
                upsert: true,
                session
            }
        );

        const guard = await this.balances.findOne(
            { accountId },
            { session }
        );

        return assertStoredGuard(guard);
    }

    async findByAccountId(
        accountId,
        { session } = {}
    ) {
        assertObjectId(accountId, 'accountId');

        const guard = await this.balances.findOne(
            { accountId },
            { session }
        );

        return guard ? assertStoredGuard(guard) : null;
    }

    async applyMovement({
        accountId,
        actorId,
        direction,
        amount,
        session
    }) {
        requireTransaction(session);

        assertObjectId(accountId, 'accountId');
        assertObjectId(actorId, 'actorId');

        const movement = normalizeBalanceMovement({
            direction,
            amount
        });

        await this.requireActiveAccount(accountId, session);

        const delta =
            movement.direction === LEDGER_DIRECTION.IN
                ? movement.amount
                : -movement.amount;

        const allowedBalance =
            movement.direction === LEDGER_DIRECTION.IN
                ? {
                    $gte: 0,
                    $lte: MAX_BALANCE - movement.amount
                }
                : {
                    $gte: movement.amount,
                    $lte: MAX_BALANCE
                };

        const updated = await this.balances.findOneAndUpdate(
            {
                accountId,
                balance: allowedBalance,
                version: {
                    $gte: 0,
                    $lt: Number.MAX_SAFE_INTEGER
                }
            },
            {
                $inc: {
                    balance: delta,
                    version: 1
                },
                $set: {
                    updatedAt: new Date(),
                    updatedBy: actorId
                }
            },
            {
                session,
                returnDocument: 'after',
                includeResultMetadata: false
            }
        );

        if (!updated) {
            const current = await this.findByAccountId(
                accountId,
                { session }
            );

            if (!current) {
                throw new BalanceNotInitializedError();
            }

            // Throws a specific error when the mutation
            // exceeds funds or the supported integer range.
            calculateBalanceTransition({
                balanceBefore: current.balance,
                versionBefore: current.version,
                ...movement
            });

            throw new BalanceGuardConflictError();
        }

        const result = calculateBalanceTransition({
            balanceBefore: updated.balance - delta,
            versionBefore: updated.version - 1,
            ...movement
        });

        if (
            result.balanceAfter !== updated.balance ||
            result.versionAfter !== updated.version
        ) {
            throw new BalanceGuardConflictError();
        }

        return {
            accountId,
            ...result,
            updatedAt: updated.updatedAt
        };
    }
}
