import { apiRequest, ApiError } from './api.js';

const BASE = '/api/v1/allocations/cash-out-targets';
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const MAX_RESTARTS = 2;
const isId = value => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
const isName = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 120;
const invalid = () => new ApiError(502, 'INVALID_RESPONSE', 'Respons katalog Allocation LEAF tidak valid atau tidak konsisten.');

function normalizeTarget(item) {
    if (!item || !isId(item.id) || !isName(item.name) || !Array.isArray(item.path) || item.path.length < 2 || item.path.length > 256) throw invalid();
    const seen = new Set();
    const path = item.path.map(segment => {
        if (!segment || !isId(segment.id) || !isName(segment.name)) throw invalid();
        const id = segment.id.toLowerCase();
        if (seen.has(id)) throw invalid();
        seen.add(id);
        return { id, name: segment.name };
    });
    const id = item.id.toLowerCase();
    if (path.at(-1).id !== id || path.at(-1).name !== item.name) throw invalid();
    return { id, name: item.name, path };
}

export function allocationPathLabel(target) {
    return target.path.map(segment => segment.name).join(' / ');
}

export async function listActiveCashOutAllocations() {
    for (let restart = 0; restart <= MAX_RESTARTS; restart++) {
        // All accumulated state is discarded on a catalog restart.
        const targets = [], ids = new Set(), nodes = new Map();
        let version, total;
        try {
            for (let page = 0; page < MAX_PAGES; page++) {
                const skip = page * PAGE_SIZE;
                const params = new URLSearchParams({ limit: String(PAGE_SIZE), skip: String(skip) });
                if (version) params.set('catalogVersion', version);
                const response = await apiRequest(`${BASE}?${params}`);
                const p = response?.pagination;
                if (!Array.isArray(response?.items) || !p || p.limit !== PAGE_SIZE || p.skip !== skip ||
                    !Number.isSafeInteger(p.total) || p.total < 0 || typeof p.hasNext !== 'boolean' ||
                    typeof p.catalogVersion !== 'string' || !/^[a-f0-9]{64}$/.test(p.catalogVersion)) throw invalid();
                if (p.total > PAGE_SIZE * MAX_PAGES) throw new ApiError(502, 'ALLOCATION_LIST_INCOMPLETE', 'Katalog Allocation LEAF melebihi batas pemuatan.');
                if (version !== undefined && (p.catalogVersion !== version || p.total !== total)) throw invalid();
                version = p.catalogVersion;
                total = p.total;
                const expectedCount = Math.min(PAGE_SIZE, Math.max(0, total - skip));
                const hasNext = skip + expectedCount < total;
                if (response.items.length !== expectedCount || p.hasNext !== hasNext || p.nextSkip !== (hasNext ? skip + PAGE_SIZE : null)) throw invalid();
                for (const item of response.items) {
                    const target = normalizeTarget(item);
                    if (ids.has(target.id)) throw invalid();
                    ids.add(target.id);
                    for (let index = 0; index < target.path.length; index++) {
                        const segment = target.path[index];
                        const signature = JSON.stringify(target.path.slice(0, index + 1));
                        if (nodes.has(segment.id) && nodes.get(segment.id) !== signature) throw invalid();
                        nodes.set(segment.id, signature);
                    }
                    targets.push(target);
                }
                if (!hasNext) {
                    if (targets.length !== total) throw invalid();
                    for (const target of targets) {
                        if (target.path.slice(0, -1).some(segment => ids.has(segment.id))) throw invalid();
                    }
                    return targets;
                }
            }
            throw new ApiError(502, 'ALLOCATION_LIST_INCOMPLETE', 'Katalog Allocation LEAF tidak dapat dimuat seluruhnya.');
        } catch (error) {
            if (!(error instanceof ApiError && error.status === 409 && error.code === 'CATALOG_CHANGED')) throw error;
            if (restart === MAX_RESTARTS) throw new ApiError(409, 'CATALOG_CHANGED', 'Katalog Allocation berubah berulang kali. Refresh pilihan sebelum melanjutkan.');
        }
    }
}
