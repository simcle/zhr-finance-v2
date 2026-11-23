import { ObjectId } from 'mongodb';
import { BalanceGuardRepository } from '../balances/balance-guard-repository.js';

export class PhysicalBalanceQueryError extends Error {}
export function parsePhysicalBalanceQuery(query = {}) {
    if (Object.keys(query).some(key => key !== 'accountIds') || typeof query.accountIds !== 'string') throw new PhysicalBalanceQueryError('Provide accountIds only.');
    const ids = query.accountIds.split(',');
    if (ids.length < 1 || ids.length > 2 || ids.some(id => !/^[a-f0-9]{24}$/i.test(id))) throw new PhysicalBalanceQueryError('Provide one or two Physical Account ObjectIds.');
    const normalized = ids.map(id => id.toLowerCase());
    if (new Set(normalized).size !== normalized.length) throw new PhysicalBalanceQueryError('Duplicate Physical Account IDs.');
    return normalized;
}

export class PhysicalBalanceReadRepository {
    constructor({ client, databaseName, guards }) {
        if (!client || !databaseName) throw new TypeError('MongoDB client and databaseName are required.');
        this.client = client;
        this.guards = guards ?? new BalanceGuardRepository({ client, databaseName });
    }
    async read(query) {
        const ids = parsePhysicalBalanceQuery(query);
        const session = this.client.startSession();
        try {
            return await session.withTransaction(async () => {
                const items = [];
                for (const accountId of ids) {
                    const id = new ObjectId(accountId);
                    // Both eligibility and guards use the same snapshot. These
                    // existing repository methods only read; never initializeZero.
                    await this.guards.requireActiveAccount(id, session);
                    const guard = await this.guards.findByAccountId(id, { session });
                    if (guard !== null && (!(guard.accountId instanceof ObjectId) || !guard.accountId.equals(id))) throw new Error('Unexpected physical balance identity');
                    // Missing guards start at zero in the existing posting contract.
                    items.push({ accountId, balance: guard === null ? 0 : guard.balance });
                }
                return { items, snapshotAt: new Date().toISOString() };
            }, { readPreference: 'primary', readConcern: { level: 'snapshot' } });
        } finally { await session.endSession(); }
    }
}
