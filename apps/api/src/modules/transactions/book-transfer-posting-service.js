import { TransactionNumberRepository, createTransactionNumberRetryBudget, canRetryTransactionNumberConflict, TransactionNumberRepositoryError } from './transaction-number-repository.js';
import { validatePostingTimestamp } from '../../../../../packages/contracts/src/transaction-number.js';

import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

import {
    normalizeBookTransferCommand,
    TransactionValidationError
} from './transaction-domain.js';

import {
    FinancialTransactionRepository,
    FinancialTransactionConflictError
} from './financial-transaction-repository.js';

import {
    BalanceGuardRepository
} from '../balances/balance-guard-repository.js';

import {
    LedgerRepository
} from '../ledger/ledger-repository.js';

const WIB_FORMATTER = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class IdempotencyConflictError extends Error {
    constructor() {
        super(
            'Idempotency key has already been used with a different request'
        );

        this.name = 'IdempotencyConflictError';
        this.code = 'IDEMPOTENCY_CONFLICT';
    }
}

export function createBookTransferTransactionNo({
    at = new Date(),
    uuid = randomUUID()
} = {}) {
    if (
        !(at instanceof Date) ||
        Number.isNaN(at.getTime())
    ) {
        throw new TypeError(
            'Transaction timestamp must be a valid Date'
        );
    }

    if (
        typeof uuid !== 'string' ||
        !UUID_V4_PATTERN.test(uuid)
    ) {
        throw new TypeError(
            'Transaction number UUID must be UUID v4'
        );
    }

    const parts = Object.fromEntries(
        WIB_FORMATTER.formatToParts(at)
            .map(({ type, value }) => [type, value])
    );

    const date = `${parts.year}${parts.month}${parts.day}`;

    return `BT-${date}-${uuid.replaceAll('-', '').toUpperCase()}`;
}

function resolveReplay(existing, requestHash) {
    if (existing.requestHash !== requestHash) {
        throw new IdempotencyConflictError();
    }

    return existing;
}

export class BookTransferPostingService {
    constructor({
        client,
        databaseName,
        transactions,
        balances,
        ledger,
        transactionNumbers,
        now = () => new Date()
    }) {
        if (!client || !databaseName) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        this.client = client;
        this.now = now;
        this.transactionNumbers = transactionNumbers ?? new TransactionNumberRepository({ client, databaseName });

        this.transactions = transactions ??
            new FinancialTransactionRepository({
                client,
                databaseName
            });

        this.balances = balances ??
            new BalanceGuardRepository({
                client,
                databaseName
            });

        this.ledger = ledger ??
            new LedgerRepository({
                client,
                databaseName
            });
    }

    async ensureIndexes() {
        await this.transactions.ensureIndexes();
        await this.balances.ensureIndexes();
        await this.ledger.ensureIndexes();
    }

    async postBookTransfer({ input, actorId }) {
        if (!(actorId instanceof ObjectId)) {
            throw new TransactionValidationError(
                'actorId must be a MongoDB ObjectId'
            );
        }

        const normalized =
            normalizeBookTransferCommand(input);

        // Pass only allowed fields to the locked
        // FinancialTransactionRepository contract.
        const command = {
            sourceAccountId: normalized.sourceAccountId,
            destinationAccountId:
                normalized.destinationAccountId,
            amount: normalized.amount,
            idempotencyKey: normalized.idempotencyKey
        };

        // Trusted operation time is fixed across internal transaction retries.
        const operationAt = validatePostingTimestamp(this.now());
        const retryBudget = createTransactionNumberRetryBudget();

        const lookup = {
            actorId,
            idempotencyKey: command.idempotencyKey
        };

        // Bounded retry is only for duplicate-key collisions
        // while initializing a missing balance guard.
        for (let attempt = 0; attempt < 3; attempt++) {
            const previous =
                await this.transactions.findByActorAndKey(
                    lookup
                );

            if (previous) {
                return resolveReplay(
                    previous,
                    normalized.requestHash
                );
            }

            retryBudget.beginAttempt();
            const session = this.client.startSession();

            try {
                return await session.withTransaction(
                    async () => {
                        const replay = await this.transactions.findByActorAndKey({ ...lookup, session });
                        if (replay) return resolveReplay(replay, normalized.requestHash);
                        retryBudget.assertAdmission();
                        const transactionNo = await this.transactionNumbers.allocate({
                            transactionType: 'BOOK_TRANSFER', operationAt, session
                        });
                        const record =
                            await this.transactions
                                .createPostedBookTransfer({
                                    input: command,
                                    actorId,
                                    transactionNo,
                                    operationAt,
                                    session
                                });

                        // An existing source guard must never
                        // be reset. Missing guards start at zero.
                        const sourceGuard =
                            await this.balances
                                .findByAccountId(
                                    command.sourceAccountId,
                                    { session }
                                );

                        if (!sourceGuard) {
                            await this.balances.initializeZero({
                                accountId:
                                    command.sourceAccountId,
                                session
                            });
                        }

                        const debit =
                            await this.balances.applyMovement({
                                accountId:
                                    command.sourceAccountId,
                                actorId,
                                direction:
                                    LEDGER_DIRECTION.OUT,
                                amount: command.amount,
                                session
                            });

                        const destinationGuard =
                            await this.balances
                                .findByAccountId(
                                    command.destinationAccountId,
                                    { session }
                                );

                        if (!destinationGuard) {
                            await this.balances.initializeZero({
                                accountId:
                                    command.destinationAccountId,
                                session
                            });
                        }

                        const credit =
                            await this.balances.applyMovement({
                                accountId:
                                    command.destinationAccountId,
                                actorId,
                                direction:
                                    LEDGER_DIRECTION.IN,
                                amount: command.amount,
                                session
                            });

                        await this.ledger.append({
                            input: {
                                transactionId: record._id,
                                accountId:
                                    command.sourceAccountId,
                                entryNo: 1,
                                direction:
                                    LEDGER_DIRECTION.OUT,
                                amount: command.amount,
                                sequence: debit.sequence,
                                balanceBefore:
                                    debit.balanceBefore,
                                balanceAfter:
                                    debit.balanceAfter
                            },
                            actorId,
                            session
                        });

                        await this.ledger.append({
                            input: {
                                transactionId: record._id,
                                accountId:
                                    command.destinationAccountId,
                                entryNo: 2,
                                direction:
                                    LEDGER_DIRECTION.IN,
                                amount: command.amount,
                                sequence: credit.sequence,
                                balanceBefore:
                                    credit.balanceBefore,
                                balanceAfter:
                                    credit.balanceAfter
                            },
                            actorId,
                            session
                        });

                        return record;
                    },
                    {
                        readPreference: 'primary',
                        writeConcern: {
                            w: 'majority'
                        }
                    }
                );
            } catch (error) {


                // The driver may have committed the transaction
                // even when the final commit response is unknown.
                // Reconcile by idempotency key before returning
                // an ambiguous outcome to the caller.
                if (
                    error?.hasErrorLabel?.(
                        'UnknownTransactionCommitResult'
                    ) === true
                ) {
                    let committed;

                    try {
                        committed = await this.transactions
                            .findByActorAndKey(lookup);
                    } catch {
                        // The outcome is still unknown.
                        // Do not start a new financial posting.
                        throw error;
                    }

                    if (committed) {
                        return resolveReplay(
                            committed,
                            normalized.requestHash
                        );
                    }

                    // Not finding the record does NOT prove
                    // that the transaction was rolled back.
                    // Caller must retry with the SAME key.
                    throw error;
                }

                // The transaction has been aborted before
                // checking for a committed idempotency result.
                if (canRetryTransactionNumberConflict(error, session)) {
                    if (attempt < 2) continue;
                    const committed = await this.transactions.findByActorAndKey(lookup);
                    if (committed) return resolveReplay(committed, normalized.requestHash);
                    retryBudget.beginAttempt(); // Throws BUSY at the shared third-attempt limit.
                }

                if (
                    error instanceof
                        FinancialTransactionConflictError ||
                    error?.code === 11000
                ) {
                    const previous =
                        await this.transactions
                            .findByActorAndKey(lookup);

                    if (previous) {
                        return resolveReplay(
                            previous,
                            normalized.requestHash
                        );
                    }

                    if (error.numberCollision === true) {
                        throw new TransactionNumberRepositoryError('TRANSACTION_NUMBER_DATA_INVALID', 'Transaction numbering data is inconsistent.');
                    }

                    // MongoDB 8.1: duplicate key on balance
                    // upsert may not be retried automatically.
                    const balanceInitializationCollision =
                        error?.code === 11000 &&
                        error?.keyPattern?.accountId === 1;

                    if (
                        balanceInitializationCollision &&
                        attempt < 2
                    ) {
                        continue;
                    }
                }

                throw error;
            } finally {
                await session.endSession();
            }
        }

        throw new Error(
            'Book Transfer retry attempts exhausted'
        );
    }
}
