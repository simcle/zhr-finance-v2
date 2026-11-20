import { ObjectId } from 'mongodb';
import { AllocationRepository } from './allocation-repository.js';
import { AllocationBalanceGuardRepository } from './allocation-balance-guard-repository.js';
import { deriveAllocationBalanceHierarchy } from './allocation-balance-domain.js';
import { selectCashOutTargets } from './cash-out-target-read-repository.js';

export class AllocationBalanceQueryError extends Error {}
export class AllocationBalanceTargetError extends Error {}

export function parseAllocationBalanceQuery(query = {}) {
    if (Object.keys(query).some(key => key !== 'allocationIds') || typeof query.allocationIds !== 'string') {
        throw new AllocationBalanceQueryError('Provide allocationIds only.');
    }
    const ids = query.allocationIds.split(',');
    if (ids.length < 1 || ids.length > 2 || ids.some(id => !/^[a-f0-9]{24}$/i.test(id))) {
        throw new AllocationBalanceQueryError('Provide one or two Allocation ObjectIds.');
    }
    const normalized = ids.map(id => id.toLowerCase());
    if (new Set(normalized).size !== normalized.length) throw new AllocationBalanceQueryError('Duplicate Allocation IDs.');
    return normalized;
}

export class AllocationBalanceReadRepository {
    constructor({ client, databaseName, allocations, balances }) {
        if (!client || !databaseName) throw new TypeError('MongoDB client and databaseName are required.');
        this.client = client;
        this.allocations = allocations ?? new AllocationRepository({ client, databaseName });
        this.balances = balances ?? new AllocationBalanceGuardRepository({ client, databaseName });
    }

    async read(query) {
        const ids = parseAllocationBalanceQuery(query);
        const session = this.client.startSession();
        try {
            return await session.withTransaction(async () => {
                const hierarchy = await this.allocations.listHierarchy({ session });
                const eligible = new Set(selectCashOutTargets(hierarchy).map(node => node.id));
                if (ids.some(id => !eligible.has(id))) throw new AllocationBalanceTargetError('Allocation is missing or no longer an eligible ACTIVE LEAF.');
                const records = await this.balances.listByAllocationIds(ids.map(id => new ObjectId(id)), { session });
                // Existing domain validates identity, integer balance, sequence and
                // duplicate records. Absent LEAF balances are zero by domain contract.
                if (records.some(row => !ids.includes(row.allocationId?.toHexString?.()))) throw new Error('Unexpected balance identity');
                const roots = deriveAllocationBalanceHierarchy({ hierarchy, balances: records });
                const rows = new Map(), pending = [...roots];
                while (pending.length) { const node = pending.pop(); rows.set(node.allocationId.toHexString(), node.balance); pending.push(...node.children); }
                return { items: ids.map(allocationId => ({ allocationId, balance: rows.get(allocationId) })), snapshotAt: new Date().toISOString() };
            }, { readPreference: 'primary', readConcern: { level: 'snapshot' } });
        } finally { await session.endSession(); }
    }
}
