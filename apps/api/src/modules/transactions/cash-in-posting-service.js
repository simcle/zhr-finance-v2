import { TransactionNumberRepository, createTransactionNumberRetryBudget, canRetryTransactionNumberConflict, TransactionNumberRepositoryError } from './transaction-number-repository.js';
import { validatePostingTimestamp } from '../../../../../packages/contracts/src/transaction-number.js';

import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

import {
    CashInPostingValidationError,
    createCashInAllocationPostingPlan,
    normalizeCashInPostingCommand
} from './cash-in-posting-domain.js';

import {
    FinancialTransactionRepository,
    FinancialTransactionConflictError,
    fingerprintCashInCommand
} from './financial-transaction-repository.js';

import {
    BalanceGuardRepository
} from '../balances/balance-guard-repository.js';

import {
    LedgerRepository
} from '../ledger/ledger-repository.js';

import {
    AllocationPolicyRepository,
    AllocationPolicyConflictError
} from '../allocations/allocation-policy-repository.js';

import {
    distributeAllocationAmount
} from '../allocations/allocation-policy-domain.js';

import {
    AllocationBalanceGuardRepository
} from '../allocations/allocation-balance-guard-repository.js';

import {
    AllocationLedgerRepository
} from '../allocations/allocation-ledger-repository.js';

const WIB_FORMATTER = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TRANSACTION_OPTIONS = {
    readPreference: 'primary',
    readConcern: { level: 'snapshot' },
    writeConcern: { w: 'majority' }
};

export class CashInIdempotencyConflictError extends Error {
    constructor() {
        super(
            'Idempotency key has already been used with a different request'
        );

        this.name = 'CashInIdempotencyConflictError';
        this.code = 'IDEMPOTENCY_CONFLICT';
    }
}

export function createCashInTransactionNo({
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
            .map(({ type, value }) => [type, value])
    );

    return `CI-${parts.year}${parts.month}${parts.day}-${uuid.replaceAll('-', '').toUpperCase()}`;
}

function resolveReplay(existing, requestHash) {
    if (existing.requestHash !== requestHash) {
        throw new CashInIdempotencyConflictError();
    }

    return existing;
}

/**
 * Cash In posting coordinates all financial writes
 * under ONE MongoDB transaction.
 */
export class CashInPostingService {
    constructor({
        client,
        databaseName,
        transactions,
        balances,
        ledger,
        policies,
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

        this.policies = policies ??
            new AllocationPolicyRepository({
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
    }

    async ensureIndexes() {
        // Initialize the hierarchy fence and active policy state.
        await this.policies.hierarchy.ensureIndexes();
        await this.policies.ensureIndexes();

        await this.transactions.ensureIndexes();
        await this.balances.ensureIndexes();
        await this.ledger.ensureIndexes();

        await this.allocationBalances.ensureIndexes();
        await this.allocationLedger.ensureIndexes();
    }

    async readLockedActivePolicy(session) {
        // Serialize Cash In with hierarchy mutations
        // and policy activation using the shared fence.
        const fence = await this.policies.hierarchy
            .acquireHierarchyFence(session);

        const state = await this.policies.state.findOne(
            { _id: 'GLOBAL' },
            { session }
        );

        if (
            !state ||
            !(state.activePolicyId instanceof ObjectId) ||
            !Number.isSafeInteger(state.activeVersion) ||
            state.activeVersion < 1 ||
            state.activeHierarchyRevision !== fence.revision
        ) {
            throw new AllocationPolicyConflictError(
                'Cash In requires an active, current allocation policy'
            );
        }

        const policy = await this.policies.versions.findOne(
            {
                _id: state.activePolicyId,
                version: state.activeVersion
            },
            { session }
        );

        if (!policy) {
            throw new AllocationPolicyConflictError(
                'Active allocation policy snapshot is missing'
            );
        }

        return policy;
    }

    async postCashIn({ input, actorId }) {
        if (!(actorId instanceof ObjectId)) {
            throw new CashInPostingValidationError(
                'actorId must be a MongoDB ObjectId'
            );
        }

        const command =
            normalizeCashInPostingCommand(input);

        const requestHash =
            fingerprintCashInCommand(command);

        // Trusted operation time is fixed across all internal attempts.
        const operationAt = validatePostingTimestamp(this.now());
        const retryBudget = createTransactionNumberRetryBudget();

        const lookup = {
            actorId,
            idempotencyKey: command.idempotencyKey
        };

        // Bounded retry for first-write unique-key collisions.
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
            const session = this.client.startSession();

            try {
                return await session.withTransaction(
                    async () => {
                        const replay = await this.transactions.findByActorAndKey({ ...lookup, session });
                        if (replay) return resolveReplay(replay, requestHash);
                        retryBudget.assertAdmission();
                        // Policy read and validation happen
                        // inside the financial transaction.
                        const policy =
                            await this.readLockedActivePolicy(
                                session
                            );

                        // Never accept a client-provided distribution.
                        const distribution =
                            distributeAllocationAmount({
                                policy,
                                amount: command.amount
                            });

                        retryBudget.assertAdmission();
                        const transactionNo = await this.transactionNumbers.allocate({
                            transactionType: 'CASH_IN', operationAt, session
                        });
                        const record =
                            await this.transactions.createPostedCashIn({
                                input: command,
                                actorId,
                                transactionNo,
                                operationAt,
                                policyId: policy._id,
                                policyVersion: policy.version,
                                session
                            });

                        const plan =
                            createCashInAllocationPostingPlan({
                                command,
                                policy,
                                distribution,
                                transactionId: record._id
                            });

                        // Physical Account Balance
                        const physical =
                            await this.balances.findByAccountId(
                                command.accountId,
                                { session }
                            );

                        if (!physical) {
                            await this.balances.initializeZero({
                                accountId: command.accountId,
                                session
                            });
                        }

                        const credit =
                            await this.balances.applyMovement({
                                accountId: command.accountId,
                                actorId,
                                direction: LEDGER_DIRECTION.IN,
                                amount: command.amount,
                                session
                            });

                        // Physical Account Ledger
                        await this.ledger.append({
                            input: {
                                transactionId: record._id,
                                accountId: command.accountId,
                                entryNo: 1,
                                direction: LEDGER_DIRECTION.IN,
                                amount: command.amount,
                                sequence: credit.sequence,
                                balanceBefore: credit.balanceBefore,
                                balanceAfter: credit.balanceAfter
                            },
                            actorId,
                            session
                        });

                        // Allocation Balance + Allocation Ledger.
                        // All movements use this same session.
                        for (
                            const movement of
                            plan.allocationMovements
                        ) {
                            const applied =
                                await this.allocationBalances
                                    .applyMovement({
                                        movement,
                                        session
                                    });

                            await this.allocationLedger.append({
                                movement: applied,
                                actorId,
                                session
                            });
                        }

                        return record;
                    },
                    TRANSACTION_OPTIONS
                );
            } catch (error) {
                // A commit response may be ambiguous.
                // Never interpret it as proof of rollback.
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
                        throw error;
                    }

                    if (committed) {
                        return resolveReplay(
                            committed,
                            requestHash
                        );
                    }

                    // Never start another posting on
                    // an unresolved commit outcome.
                    throw error;
                }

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
                        await this.transactions.findByActorAndKey(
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

                    // MongoDB 8.1 may not retry duplicate-key
                    // collisions for new balance guard records.
                    const guardInitializationCollision =
                        error?.code === 11000 &&
                        (
                            error?.keyPattern?.accountId === 1 ||
                            error?.keyPattern?.allocationId === 1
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
            'Cash In retry attempts exhausted'
        );
    }
}
