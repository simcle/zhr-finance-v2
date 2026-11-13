import { createHash } from 'node:crypto';
import { ALLOCATION_STATUS } from '@zhr-finance/contracts';
import { ALLOCATION_NODE_KIND } from './allocation-domain.js';
import { AllocationRepository } from './allocation-repository.js';
import { deriveAllocationBalanceHierarchy } from './allocation-balance-domain.js';

export class CashOutTargetQueryError extends Error {}
export class CashOutTargetCatalogChangedError extends Error {}

function integer(value, fallback, min, max) {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) {
        throw new CashOutTargetQueryError('Invalid pagination parameter.');
    }
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < min || number > max) {
        throw new CashOutTargetQueryError('Pagination parameter out of range.');
    }
    return number;
}

export function parseCashOutTargetQuery(query = {}) {
    for (const key of Object.keys(query)) {
        if (!['limit', 'skip', 'catalogVersion'].includes(key)) {
            throw new CashOutTargetQueryError('Unsupported query parameter.');
        }
    }
    const limit = integer(query.limit, 50, 1, 100);
    const skip = integer(query.skip, 0, 0, Number.MAX_SAFE_INTEGER - 100);
    const catalogVersion = query.catalogVersion;
    if (catalogVersion !== undefined && (typeof catalogVersion !== 'string' || !/^[a-f0-9]{64}$/.test(catalogVersion))) {
        throw new CashOutTargetQueryError('Invalid catalogVersion.');
    }
    if (skip > 0 && catalogVersion === undefined) {
        throw new CashOutTargetQueryError('catalogVersion is required for subsequent pages.');
    }
    return { limit, skip, catalogVersion };
}

function compareStrings(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}

export function selectCashOutTargets(hierarchy) {
    // Reuse existing structural validation; no balance collection is read.
    const roots = deriveAllocationBalanceHierarchy({ hierarchy, balances: [] });
    const items = [];
    const pending = roots.map(node => ({ node, path: [], ancestorsActive: true }));
    while (pending.length) {
        const { node, path, ancestorsActive } = pending.pop();
        const active = ancestorsActive && node.status === ALLOCATION_STATUS.ACTIVE;
        const nextPath = [...path, { id: node.allocationId.toHexString(), name: node.name }];
        if (active && node.nodeKind === ALLOCATION_NODE_KIND.LEAF) {
            items.push({ id: node.allocationId.toHexString(), name: node.name, path: nextPath });
        }
        for (const child of node.children) {
            pending.push({ node: child, path: nextPath, ancestorsActive: active });
        }
    }
    return items.sort((a, b) => {
        const length = Math.min(a.path.length, b.path.length);
        for (let index = 0; index < length; index++) {
            const comparison = compareStrings(a.path[index].name, b.path[index].name);
            if (comparison) return comparison;
        }
        return a.path.length - b.path.length || compareStrings(a.id, b.id);
    });
}

export class CashOutTargetReadRepository {
    constructor({ client, databaseName, allocations }) {
        if (!client || !databaseName) throw new TypeError('MongoDB client and databaseName are required.');
        this.client = client;
        this.allocations = allocations ?? new AllocationRepository({ client, databaseName });
    }

    async list(query = {}) {
        const filters = parseCashOutTargetQuery(query);
        const session = this.client.startSession();
        try {
            return await session.withTransaction(async () => {
                const hierarchy = await this.allocations.listHierarchy({ session });
                const items = selectCashOutTargets(hierarchy);
                // Opaque pagination token derives only from the sorted public dataset.
                const catalogVersion = createHash('sha256').update(JSON.stringify(items)).digest('hex');
                if (filters.catalogVersion !== undefined && filters.catalogVersion !== catalogVersion) {
                    throw new CashOutTargetCatalogChangedError('Allocation catalog changed; restart pagination from the first page.');
                }
                const end = filters.skip + filters.limit;
                const hasNext = end < items.length;
                return {
                    items: items.slice(filters.skip, end),
                    pagination: {
                        limit: filters.limit, skip: filters.skip, total: items.length,
                        hasNext, nextSkip: hasNext ? end : null,
                        catalogVersion
                    }
                };
            }, { readPreference: 'primary', readConcern: { level: 'snapshot' } });
        } finally {
            await session.endSession();
        }
    }
}
