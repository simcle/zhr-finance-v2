import { validateRevisionLedger } from '../transactions/cash-in-revision-read.js';

import { ObjectId } from 'mongodb';

import {
    ALLOCATION_STATUS
} from '@zhr-finance/contracts';

import {
    ALLOCATION_NODE_KIND
} from './allocation-domain.js';

import {
    AllocationBalanceValidationError,
    normalizeAllocationBalanceMovement,
    applyAllocationBalanceMovement,
    normalizeAllocationReversalMovement,
    applyAllocationReversalMovement,
    normalizeAllocationCashOutReversalMovement,
    applyAllocationCashOutReversalMovement
} from './allocation-balance-domain.js';

import {
    requireAllocationTransactionSession
} from './allocation-balance-guard-repository.js';

export class AllocationLedgerConflictError extends Error {
    constructor(message = 'Allocation ledger conflict') {
        super(message);
        this.name = 'AllocationLedgerConflictError';
        this.code = 'CONFLICT';
    }
}

function requireObjectId(value, description) {
    if (!(value instanceof ObjectId)) {
        throw new AllocationBalanceValidationError(
            `${description} must be an ObjectId`
        );
    }
}

function validatePagination(limit, skip) {
    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 1000 ||
        !Number.isSafeInteger(skip) ||
        skip < 0
    ) {
        throw new AllocationBalanceValidationError(
            'Invalid allocation ledger pagination'
        );
    }
}

function validateAppliedMovement(movement, reversal = false) {
    if (
        !movement ||
        typeof movement !== 'object' ||
        Array.isArray(movement) ||
        !Number.isSafeInteger(movement.sequence) ||
        movement.sequence < 1
    ) {
        throw new AllocationLedgerConflictError(
            'Invalid applied allocation movement'
        );
    }

    let expected;

    try {
        const command = (reversal === 'cashOut' ? normalizeAllocationCashOutReversalMovement : reversal ? normalizeAllocationReversalMovement : normalizeAllocationBalanceMovement)({
            allocationId: movement.allocationId,
            transactionId: movement.transactionId,
            transactionType: movement.transactionType,
            entryNo: movement.entryNo,
            direction: movement.direction,
            amount: movement.amount
        });

        expected = (reversal === 'cashOut' ? applyAllocationCashOutReversalMovement : reversal ? applyAllocationReversalMovement : applyAllocationBalanceMovement)({
            movement: command,
            currentBalance: {
                allocationId: command.allocationId,
                balance: movement.balanceBefore,
                sequence: movement.sequence - 1
            },
            node: {
                _id: command.allocationId,
                nodeKind: ALLOCATION_NODE_KIND.LEAF,
                status: ALLOCATION_STATUS.ACTIVE
            }
        });
    } catch {
        throw new AllocationLedgerConflictError(
            'Invalid allocation ledger balance transition'
        );
    }

    if (
        expected.sequence !== movement.sequence ||
        expected.balanceBefore !== movement.balanceBefore ||
        expected.balanceAfter !== movement.balanceAfter
    ) {
        throw new AllocationLedgerConflictError(
            'Allocation ledger balance transition mismatch'
        );
    }

    return expected;
}

export class AllocationLedgerRepository {
    constructor({ client, databaseName }) {
        if (
            !client ||
            typeof databaseName !== 'string' ||
            databaseName.trim().length === 0
        ) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        this.client = client;

        const db = client.db(databaseName);

        this.ledgers = db.collection('allocation_ledgers');
        this.balances = db.collection('allocation_balances');
    }

    async ensureIndexes() {
        await this.ledgers.createIndex(
            {
                allocationId: 1,
                sequence: 1
            },
            {
                unique: true,
                name: 'uq_allocation_ledger_sequence'
            }
        );

        await this.ledgers.createIndex(
            {
                transactionId: 1,
                entryNo: 1
            },
            {
                unique: true,
                name: 'uq_allocation_ledger_transaction_entry'
            }
        );
    }

    async append(input) { return this.#append(input, false); }

    async appendReversal(input) { return this.#append(input, true); }

    async appendCashOutReversal(input) { return this.#append(input, 'cashOut'); }

    async #append({ movement, actorId, session }, reversal) {
        requireAllocationTransactionSession(session);
        requireObjectId(actorId, 'Actor ID');

        const applied = validateAppliedMovement(movement, reversal);

        // The balance guard must have been updated
        // inside the same MongoDB transaction.
        const balance = await this.balances.findOne(
            {
                allocationId: applied.allocationId
            },
            { session }
        );

        if (
            !balance ||
            balance.balance !== applied.balanceAfter ||
            balance.sequence !== applied.sequence
        ) {
            throw new AllocationLedgerConflictError(
                'Allocation ledger requires the matching balance guard'
            );
        }

        const record = {
            _id: new ObjectId(),
            allocationId: applied.allocationId,
            transactionId: applied.transactionId,
            transactionType: applied.transactionType,
            entryNo: applied.entryNo,
            sequence: applied.sequence,
            direction: applied.direction,
            amount: applied.amount,
            balanceBefore: applied.balanceBefore,
            balanceAfter: applied.balanceAfter,
            createdBy: actorId,
            createdAt: new Date()
        };

        // Append-only. No update/delete methods.
        await this.ledgers.insertOne(
            record,
            { session }
        );

        return record;
    }

    async listByAllocation(
        allocationId,
        { limit = 100, skip = 0, session } = {}
    ) {
        requireObjectId(allocationId, 'Allocation ID');
        validatePagination(limit, skip);

        return this.ledgers.find(
            { allocationId },
            session ? { session } : {}
        )
            .sort({ sequence: 1 })
            .skip(skip)
            .limit(limit)
            .toArray();
    }

    async listByTransaction(transactionId, { session } = {}) {
        requireObjectId(transactionId, 'Transaction ID');

        return this.ledgers.find(
            { transactionId },
            session ? { session } : {}
        )
            .sort({ entryNo: 1 })
            .toArray();
    }

    async reconcileAllocation({ allocationId, session }) {
        requireAllocationTransactionSession(session);
        requireObjectId(allocationId, 'Allocation ID');

        const history = await this.ledgers.find(
            { allocationId },
            { session }
        )
            .sort({ sequence: 1 })
            .toArray();

        let expectedBalance = 0;
        let expectedSequence = 0;

        for (const entry of history) {
            if (
                !(entry.allocationId instanceof ObjectId) ||
                !entry.allocationId.equals(allocationId) ||
                !(entry.createdBy instanceof ObjectId) ||
                !(entry.createdAt instanceof Date)
            ) {
                throw new AllocationLedgerConflictError(
                    'Invalid allocation ledger record'
                );
            }

            let applied;
            if (['CASH_IN_REVERSAL','CASH_OUT_REVERSAL'].includes(entry.transactionType)) {
                // Read reconciliation only. append() still uses its original
                // posting validator, which deliberately rejects reversal writes.
                try {
                    validateRevisionLedger(entry);
                    if (entry.direction !== (entry.transactionType==='CASH_OUT_REVERSAL'?'IN':'OUT')) throw new Error('Invalid reversal direction');
                    applied = entry;
                } catch { throw new AllocationLedgerConflictError('Invalid reversal ledger balance transition'); }
            } else {
                applied = validateAppliedMovement(entry);
            }

            if (
                applied.sequence !== expectedSequence + 1 ||
                applied.balanceBefore !== expectedBalance
            ) {
                throw new AllocationLedgerConflictError(
                    'Allocation ledger sequence or balance gap'
                );
            }

            expectedBalance = applied.balanceAfter;
            expectedSequence = applied.sequence;
        }

        const persisted = await this.balances.findOne(
            { allocationId },
            { session }
        );

        if (persisted === null) {
            if (expectedSequence !== 0) {
                throw new AllocationLedgerConflictError(
                    'Allocation balance guard is missing'
                );
            }
        } else if (
            persisted.balance !== expectedBalance ||
            persisted.sequence !== expectedSequence
        ) {
            throw new AllocationLedgerConflictError(
                'Allocation balance does not reconcile with ledger'
            );
        }

        return {
            allocationId,
            balance: expectedBalance,
            sequence: expectedSequence,
            ledgerCount: history.length,
            reconciled: true
        };
    }
}
