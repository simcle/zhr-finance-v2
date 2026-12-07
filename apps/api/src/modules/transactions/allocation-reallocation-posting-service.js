import { TransactionNumberRepository, createTransactionNumberRetryBudget, canRetryTransactionNumberConflict, TransactionNumberRepositoryError } from './transaction-number-repository.js';
import { validatePostingTimestamp } from '../../../../../packages/contracts/src/transaction-number.js';

import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    AllocationReallocationPostingValidationError,
    normalizeAllocationReallocationPostingCommand,
    fingerprintAllocationReallocationCommand,
    createAllocationReallocationPostingPlan
} from './allocation-reallocation-posting-domain.js';

import {
    FinancialTransactionRepository,
    FinancialTransactionConflictError
} from './financial-transaction-repository.js';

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

export class AllocationReallocationIdempotencyConflictError
    extends Error {
    constructor() {
        super(
            'Idempotency key has already been used with a different request'
        );

        this.name =
            'AllocationReallocationIdempotencyConflictError';

        this.code = 'IDEMPOTENCY_CONFLICT';
    }
}

export function createAllocationReallocationTransactionNo({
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
        `AR-${date}-` +
        uuid.replaceAll('-', '').toUpperCase()
    );
}

function resolveReplay(existing, requestHash) {
    if (existing.requestHash !== requestHash) {
        throw new AllocationReallocationIdempotencyConflictError();
    }

    return existing;
}

/**
 * Atomic Allocation Reallocation Posting Service.
 *
 * SOURCE LEAF       OUT amount
 * DESTINATION LEAF  IN  amount
 *
 * Both movements and both ledger entries are committed
 * in one MongoDB transaction.
 *
 * Physical Account Balance and Physical Ledger
 * are never modified by this service.
 */
export class AllocationReallocationPostingService {
    constructor({
        client,
        databaseName,
        transactions,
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

    async ensureIndexes() {
        await this.allocations.ensureIndexes();
        await this.transactions.ensureIndexes();
        await this.allocationBalances.ensureIndexes();
        await this.allocationLedger.ensureIndexes();
    }

    async postAllocationReallocation({
        input,
        actorId
    }) {
        if (!(actorId instanceof ObjectId)) {
            throw new AllocationReallocationPostingValidationError(
                'actorId must be a MongoDB ObjectId'
            );
        }

        const command =
            normalizeAllocationReallocationPostingCommand(
                input
            );

        const requestHash =
            fingerprintAllocationReallocationCommand(
                command
            );

        const operationAt = validatePostingTimestamp(this.now());
        const retryBudget = createTransactionNumberRetryBudget();

        const lookup = {
            actorId,
            idempotencyKey: command.idempotencyKey
        };

        for (let attempt = 0; attempt < 3; attempt++) {
            const previous =
                await this.transactions.findByActorAndKey(
                    lookup
                );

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
                        // Synchronize with concurrent
                        // Allocation hierarchy changes.
                        await this.allocations
                            .acquireHierarchyFence(
                                session
                            );

                        // Financial Transaction and both
                        // allocation movements share
                        // the same MongoDB transaction.
                        retryBudget.assertAdmission();
                        const transactionNo = await this.transactionNumbers.allocate({
                            transactionType: 'ALLOCATION_REALLOCATION', operationAt, session
                        });
                        const record =
                            await this.transactions
                                .createPostedAllocationReallocation({
                                    input: command,
                                    actorId,
                                    transactionNo,
                                    operationAt,
                                    session
                                });

                        const plan =
                            createAllocationReallocationPostingPlan({
                                command,
                                transactionId:
                                    record._id
                            });

                        // -----------------------------
                        // 1. SOURCE LEAF: OUT
                        // -----------------------------

                        const sourceMovement =
                            plan.allocationMovements[0];

                        const sourceDebit =
                            await this.allocationBalances
                                .applyMovement({
                                    movement:
                                        sourceMovement,
                                    session
                                });

                        await this.allocationLedger
                            .append({
                                movement: sourceDebit,
                                actorId,
                                session
                            });

                        // -----------------------------
                        // 2. DESTINATION LEAF: IN
                        // -----------------------------

                        const destinationMovement =
                            plan.allocationMovements[1];

                        const destinationCredit =
                            await this.allocationBalances
                                .applyMovement({
                                    movement:
                                        destinationMovement,
                                    session
                                });

                        await this.allocationLedger
                            .append({
                                movement:
                                    destinationCredit,
                                actorId,
                                session
                            });

                        // Commit both movements or
                        // rollback all financial writes.
                        return record;
                    },
                    TRANSACTION_OPTIONS
                );
            } catch (error) {
                // -----------------------------
                // AMBIGUOUS COMMIT
                // -----------------------------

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
                        // Unknown commit outcome:
                        // never blindly repost.
                        throw error;
                    }

                    if (committed) {
                        return resolveReplay(
                            committed,
                            requestHash
                        );
                    }

                    // Absence of a durable record
                    // does not prove that commit failed.
                    throw error;
                }

                // -----------------------------
                // IDEMPOTENCY COLLISION
                // -----------------------------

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

                    // A concurrent initialization
                    // may produce duplicate key 11000.
                    const guardInitializationCollision =
                        error?.code === 11000 &&
                        error?.keyPattern
                            ?.allocationId === 1;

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
            'Allocation Reallocation retry attempts exhausted'
        );
    }
}
