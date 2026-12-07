import { TransactionNumberRepository, createTransactionNumberRetryBudget, canRetryTransactionNumberConflict, TransactionNumberRepositoryError } from './transaction-number-repository.js';
import { validatePostingTimestamp } from '../../../../../packages/contracts/src/transaction-number.js';

import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

import {
    CashOutPostingValidationError,
    normalizeCashOutPostingCommand,
    fingerprintCashOutCommand,
    createCashOutPostingPlan
} from './cash-out-posting-domain.js';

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

import {
    AllocationRepository
} from '../allocations/allocation-repository.js';

import {
    AllocationBalanceGuardRepository
} from '../allocations/allocation-balance-guard-repository.js';

import {
    AllocationLedgerRepository
} from '../allocations/allocation-ledger-repository.js';

const WIB_FORMATTER = new Intl.DateTimeFormat(
    'en-US',
    {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }
);

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TRANSACTION_OPTIONS = {
    readPreference: 'primary',
    readConcern: {
        level: 'snapshot'
    },
    writeConcern: {
        w: 'majority'
    }
};

export class CashOutIdempotencyConflictError extends Error {
    constructor() {
        super(
            'Idempotency key has already been used with a different request'
        );

        this.name = 'CashOutIdempotencyConflictError';
        this.code = 'IDEMPOTENCY_CONFLICT';
    }
}

/**
 * Generates a transaction number using the current
 * Asia/Jakarta calendar date.
 *
 * Timestamp is server-generated.
 * The effective transaction date remains a separate
 * field supplied in the validated Cash Out command.
 */
export function createCashOutTransactionNo({
    at = new Date(),
    uuid = randomUUID()
} = {}) {
    if (
        !(at instanceof Date) ||
        !Number.isFinite(at.getTime())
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
            .map(({ type, value }) => [
                type,
                value
            ])
    );

    const date =
        `${parts.year}${parts.month}${parts.day}`;

    return (
        `CO-${date}-` +
        uuid.replaceAll('-', '').toUpperCase()
    );
}

function resolveReplay(existing, requestHash) {
    if (existing.requestHash !== requestHash) {
        throw new CashOutIdempotencyConflictError();
    }

    return existing;
}

/**
 * Atomic Cash Out Posting Service.
 *
 * One command debits:
 *  1. One Physical Account.
 *  2. One ACTIVE Allocation LEAF.
 *
 * Both balances and both ledgers must be written
 * in one MongoDB transaction.
 *
 * The existing financial transaction idempotency
 * namespace is shared across all transaction types.
 */
export class CashOutPostingService {
    constructor({
        client,
        databaseName,
        transactions,
        balances,
        ledger,
        allocations,
        allocationBalances,
        allocationLedger,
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

        this.allocations = allocations ??
            new AllocationRepository({
                client,
                databaseName
            });

        this.allocationBalances = allocationBalances ??
            new AllocationBalanceGuardRepository({
                client,
                databaseName
            });

        this.allocationLedger = allocationLedger ??
            new AllocationLedgerRepository({
                client,
                databaseName
            });

        if (
            typeof this.allocations.acquireHierarchyFence !==
            'function'
        ) {
            throw new Error(
                'Allocation repository must provide a transactional hierarchy fence'
            );
        }
    }

    /**
     * Index initialization must be completed during
     * application setup, before financial posting starts.
     */
    async ensureIndexes() {
        await this.allocations.ensureIndexes();

        await this.transactions.ensureIndexes();
        await this.balances.ensureIndexes();
        await this.ledger.ensureIndexes();

        await this.allocationBalances.ensureIndexes();
        await this.allocationLedger.ensureIndexes();
    }

    /**
     * Performs an atomic Cash Out.
     *
     * This service is responsible for:
     * - Idempotency replay.
     * - Transaction session lifecycle.
     * - Hierarchy mutation synchronization.
     * - Both balance debits.
     * - Both ledger writes.
     * - Transaction rollback.
     * - Ambiguous commit reconciliation.
     */
    async postCashOut({ input, actorId }) {
        if (!(actorId instanceof ObjectId)) {
            throw new CashOutPostingValidationError(
                'actorId must be a MongoDB ObjectId'
            );
        }

        const command =
            normalizeCashOutPostingCommand(input);

        const requestHash =
            fingerprintCashOutCommand(command);

        // Trusted operation time is fixed across internal transaction retries.
        const operationAt = validatePostingTimestamp(this.now());
        const retryBudget = createTransactionNumberRetryBudget();

        const lookup = {
            actorId,
            idempotencyKey: command.idempotencyKey
        };

        // Retry only selected first-write collisions.
        // MongoDB handles transient transaction retries
        // through withTransaction().
        for (
            let attempt = 0;
            attempt < 3;
            attempt++
        ) {
            const previous =
                await this.transactions
                    .findByActorAndKey(lookup);

            if (previous) {
                return resolveReplay(
                    previous,
                    requestHash
                );
            }

            retryBudget.beginAttempt();
            const session =
                this.client.startSession();

            try {
                return await session.withTransaction(
                    async () => {
                        const replay = await this.transactions.findByActorAndKey({ ...lookup, session });
                        if (replay) return resolveReplay(replay, requestHash);
                        retryBudget.assertAdmission();
                        // Hierarchy changes use the same fence.
                        //
                        // This prevents an Allocation node
                        // from being concurrently changed
                        // while the transaction validates
                        // its ACTIVE LEAF status.
                        await this.allocations
                            .acquireHierarchyFence(
                                session
                            );

                        // Financial transaction record is
                        // inserted inside the same session.
                        retryBudget.assertAdmission();
                        const transactionNo = await this.transactionNumbers.allocate({
                            transactionType: 'CASH_OUT', operationAt, session
                        });
                        const record =
                            await this.transactions
                                .createPostedCashOut({
                                    input: command,
                                    actorId,
                                    transactionNo,
                                    operationAt,
                                    session
                                });

                        const plan =
                            createCashOutPostingPlan({
                                command,
                                transactionId:
                                    record._id
                            });

                        // --------------------------------
                        // Physical Account Balance
                        // --------------------------------

                        const existingPhysical =
                            await this.balances
                                .findByAccountId(
                                    plan.accountId,
                                    { session }
                                );

                        if (!existingPhysical) {
                            // Missing guard starts at zero.
                            // A positive debit then fails
                            // insufficient-balance validation.
                            //
                            // This zero initialization is also
                            // rolled back if the debit fails.
                            await this.balances
                                .initializeZero({
                                    accountId:
                                        plan.accountId,
                                    session
                                });
                        }

                        const physicalDebit =
                            await this.balances
                                .applyMovement({
                                    ...plan.physicalMovement,
                                    actorId,
                                    session
                                });

                        // --------------------------------
                        // Physical Account Ledger
                        // --------------------------------

                        await this.ledger.append({
                            input: {
                                ...plan.physicalLedgerEntry,
                                sequence:
                                    physicalDebit.sequence,
                                balanceBefore:
                                    physicalDebit.balanceBefore,
                                balanceAfter:
                                    physicalDebit.balanceAfter
                            },
                            actorId,
                            session
                        });

                        // --------------------------------
                        // Allocation LEAF Balance
                        // --------------------------------

                        // The allocation guard validates:
                        // - Node exists.
                        // - Node is ACTIVE.
                        // - Node is a LEAF.
                        // - Debit does not exceed balance.
                        // - Sequence and balance integrity.
                        const allocationDebit =
                            await this.allocationBalances
                                .applyMovement({
                                    movement:
                                        plan.allocationMovement,
                                    session
                                });

                        // --------------------------------
                        // Allocation Ledger
                        // --------------------------------

                        await this.allocationLedger
                            .append({
                                movement:
                                    allocationDebit,
                                actorId,
                                session
                            });

                        // Every change above commits
                        // together with this record.
                        return record;
                    },
                    TRANSACTION_OPTIONS
                );
            } catch (error) {
                // --------------------------------
                // Ambiguous MongoDB commit
                // --------------------------------

                if (
                    error?.hasErrorLabel?.(
                        'UnknownTransactionCommitResult'
                    ) === true
                ) {
                    let committed;

                    try {
                        committed =
                            await this.transactions
                                .findByActorAndKey(
                                    lookup
                                );
                    } catch {
                        // Do not repost while the
                        // original commit is uncertain.
                        throw error;
                    }

                    if (committed) {
                        return resolveReplay(
                            committed,
                            requestHash
                        );
                    }

                    // Missing durable record does not
                    // prove that the transaction failed.
                    //
                    // Caller may retry using the same
                    // idempotency key after resolution.
                    throw error;
                }

                // --------------------------------
                // Idempotency uniqueness collision
                // --------------------------------

                if (canRetryTransactionNumberConflict(error, session)) {
                    if (attempt < 2) continue;
                    const committed = await this.transactions.findByActorAndKey(lookup);
                    if (committed) return resolveReplay(committed, requestHash);
                    retryBudget.beginAttempt(); // Throws BUSY at the shared third-attempt limit.
                }

                if (
                    error instanceof
                        FinancialTransactionConflictError ||
                    error?.code === 11000
                ) {
                    const committed =
                        await this.transactions
                            .findByActorAndKey(
                                lookup
                            );

                    if (committed) {
                        return resolveReplay(
                            committed,
                            requestHash
                        );
                    }

                    if (error.numberCollision === true) {
                        throw new TransactionNumberRepositoryError('TRANSACTION_NUMBER_DATA_INVALID', 'Transaction numbering data is inconsistent.');
                    }

                    // MongoDB 8.1 duplicate-key
                    // collisions on newly initialized
                    // guards may not automatically retry.
                    const guardInitializationCollision =
                        error?.code === 11000 &&
                        (
                            error?.keyPattern
                                ?.accountId === 1 ||
                            error?.keyPattern
                                ?.allocationId === 1
                        );

                    if (
                        guardInitializationCollision &&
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
            'Cash Out retry attempts exhausted'
        );
    }
}
