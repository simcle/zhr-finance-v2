
import { ObjectId } from 'mongodb';

import {
    AllocationBalanceValidationError,
    AllocationBalanceConflictError,
    normalizeAllocationBalanceMovement,
    applyAllocationBalanceMovement,
    normalizeAllocationReversalMovement,
    applyAllocationReversalMovement,
    normalizeAllocationCashOutReversalMovement,
    applyAllocationCashOutReversalMovement
} from './allocation-balance-domain.js';

export function requireAllocationTransactionSession(session) {
    if (
        !session ||
        typeof session.inTransaction !== 'function' ||
        !session.inTransaction()
    ) {
        throw new Error(
            'Allocation financial writes require an active MongoDB transaction'
        );
    }
}

function requireAllocationId(allocationId) {
    if (!(allocationId instanceof ObjectId)) {
        throw new AllocationBalanceValidationError(
            'Allocation ID must be an ObjectId'
        );
    }
}

export class AllocationBalanceGuardRepository {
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

        this.allocations = db.collection('allocations');
        this.balances = db.collection('allocation_balances');
    }

    async ensureIndexes() {
        await this.balances.createIndex(
            { allocationId: 1 },
            {
                unique: true,
                name: 'uq_allocation_balance_allocation'
            }
        );
    }

    async findByAllocationId(allocationId, { session } = {}) {
        requireAllocationId(allocationId);

        return this.balances.findOne(
            { allocationId },
            session ? { session } : {}
        );
    }

    async listByAllocationIds(allocationIds, { session } = {}) {
        if (
            !Array.isArray(allocationIds) ||
            !allocationIds.every(
                (id) => id instanceof ObjectId
            )
        ) {
            throw new AllocationBalanceValidationError(
                'Allocation IDs must be an array of ObjectIds'
            );
        }

        if (allocationIds.length === 0) {
            return [];
        }

        return this.balances.find(
            {
                allocationId: {
                    $in: allocationIds
                }
            },
            session ? { session } : {}
        ).toArray();
    }

    async applyMovement(input) { return this.#apply(input, false); }

    async applyReversalMovement(input) { return this.#apply(input, true); }

    async applyCashOutReversalMovement(input) { return this.#apply(input, 'cashOut'); }

    async #apply({ movement, session }, reversal) {
        requireAllocationTransactionSession(session);

        const command =
            (reversal === 'cashOut' ? normalizeAllocationCashOutReversalMovement : reversal ? normalizeAllocationReversalMovement : normalizeAllocationBalanceMovement)(movement);

        const node = await this.allocations.findOne(
            { _id: command.allocationId },
            { session }
        );

        const existing = await this.balances.findOne(
            { allocationId: command.allocationId },
            { session }
        );

        // Domain validates ACTIVE LEAF, Rupiah integer,
        // allowed transaction type, direction, sequence,
        // insufficient balance and overflow.
        const applied = (reversal === 'cashOut' ? applyAllocationCashOutReversalMovement : reversal ? applyAllocationReversalMovement : applyAllocationBalanceMovement)({
            movement: command,
            currentBalance: existing,
            node
        });

        const now = new Date();

        if (existing === null) {
            // First successful credit creates the balance.
            // Unique allocationId protects against
            // concurrent first writes.
            await this.balances.insertOne(
                {
                    allocationId: command.allocationId,
                    balance: applied.balanceAfter,
                    sequence: applied.sequence,
                    createdAt: now,
                    updatedAt: now
                },
                { session }
            );
        } else {
            // Optimistic concurrency guard.
            // The transaction caller must retry on
            // transient MongoDB transaction errors.
            const result = await this.balances.updateOne(
                {
                    allocationId: command.allocationId,
                    balance: existing.balance,
                    sequence: existing.sequence
                },
                {
                    $set: {
                        balance: applied.balanceAfter,
                        sequence: applied.sequence,
                        updatedAt: now
                    }
                },
                { session }
            );

            if (result.matchedCount !== 1) {
                throw new AllocationBalanceConflictError(
                    'Allocation balance changed concurrently'
                );
            }
        }

        return applied;
    }
}
