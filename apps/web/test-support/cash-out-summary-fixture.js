export const cashOutId = n => n.toString(16).padStart(24, '0');
export const cashOutAccounts = () => [[20, 'CASH', 'ACTIVE'], [21, 'BANK', 'INACTIVE'], [22, 'MARKETPLACE', 'ACTIVE']].map(([n, type, status]) => ({
    id: cashOutId(n), code: 'SYNTH-' + n, name: 'Synthetic account ' + n, type, status, version: 1, updatedAt: '2026-11-01T00:00:00.000Z'
}));
const sourceNodes = () => [
    [1, null, 'GROUP', 'Belanja', 'ARCHIVED', 0], [2, 1, 'GROUP', 'Material', 'INACTIVE', 1],
    [3, 2, 'LEAF', 'Bahan A', 'ACTIVE', 2], [4, 2, 'LEAF', 'Bahan B', 'INACTIVE', 2],
    [5, 1, 'LEAF', 'Operasional', 'ARCHIVED', 1], [6, null, 'GROUP', 'Promosi', 'ACTIVE', 0], [7, 6, 'LEAF', 'Konten', 'ACTIVE', 1]
].map(([n, p, nodeKind, name, status, depth]) => ({ allocationId: cashOutId(n), parentId: p === null ? null : cashOutId(p), nodeKind, name, status, depth }));
export const cashOutCatalog = () => ({ hierarchyRevision: 8, rows: sourceNodes().map(({ allocationId, ...n }) => ({ ...n, id: allocationId, description: '', version: 1 })) });
const defaultRecords = [{ id: 101, amount: 100, account: 20, leaf: 3 }, { id: 102, amount: 200, account: 20, leaf: 3 },
    { id: 103, amount: 300, account: 21, leaf: 4 }, { id: 104, amount: 400, account: 22, leaf: 7 }];
export const manyCashOutRecords = (count = 51) => Array.from({ length: count }, (_, i) => ({ id: 1000 + i, amount: 1, account: 20, leaf: 3 }));
function context(q, { empty = false, records = defaultRecords } = {}) {
    const all = sourceNodes(), selected = q.rootAllocationId ? all.find(n => n.allocationId === q.rootAllocationId) : null;
    const nodes = q.rootAllocationId ? all.filter(n => {
        for (let a = n; a; a = all.find(p => p.allocationId === a.parentId)) if (a === selected) return true;
        return false;
    }) : all;
    const ancestorPath = [];
    for (let p = selected && all.find(n => n.allocationId === selected.parentId); p; p = all.find(n => n.allocationId === p.parentId)) {
        ancestorPath.unshift({ allocationId: p.allocationId, name: p.name, nodeKind: p.nodeKind, status: p.status });
    }
    const rows = (empty ? [] : records).map((r, i) => ({ transactionId: cashOutId(r.id), transactionNo: 'SYNTHETIC-' + r.id,
        type: 'CASH_OUT', status: 'POSTED', postedAt: q.month + '-' + String(2 + i % 20).padStart(2, '0') + 'T00:00:00.000Z',
        transactionAt: '2000-01-01T00:00:00.000Z', amount: r.amount, accountId: cashOutId(r.account), allocationId: cashOutId(r.leaf) }))
        .filter(r => nodes.some(n => n.allocationId === r.allocationId) && (!q.accountId || r.accountId === q.accountId))
        .sort((a, b) => b.postedAt.localeCompare(a.postedAt) || b.transactionId.localeCompare(a.transactionId));
    const totalCashOut = Number(rows.reduce((n, r) => n + BigInt(r.amount), 0n));
    const y = +q.month.slice(0, 4), m = +q.month.slice(5);
    const metadata = { month: q.month, timezone: 'Asia/Jakarta', dateBasis: 'postedAt', status: 'POSTED',
        periodStart: new Date(Date.UTC(y, m - 1, 1) - 7 * 3600000).toISOString(), periodEndExclusive: new Date(Date.UTC(y, m, 1) - 7 * 3600000).toISOString(),
        cutoffExclusive: '2027-01-01T00:00:00.000Z', snapshotAt: '2027-01-01T00:00:00.000Z', metadataBasis: 'current', hierarchyBasis: 'current', hierarchyRevision: 8,
        appliedFilters: { rootAllocationId: q.rootAllocationId || null, accountId: q.accountId || null }, totals: { totalCashOut, uniqueTransactionCount: rows.length, allocationEntryCount: rows.length } };
    return { all, selected, nodes, ancestorPath, rows, metadata };
}
export function cashOutSummaryFixture(q = { month: '2026-11' }, options) {
    const { all, selected, nodes, ancestorPath, rows, metadata } = context(q, options);
    const result = nodes.map(n => {
        const ids = new Set();
        for (const leaf of all.filter(a => a.nodeKind === 'LEAF')) {
            for (let p = leaf; p; p = all.find(a => a.allocationId === p.parentId)) if (p === n) { ids.add(leaf.allocationId); break; }
        }
        const matches = rows.filter(r => ids.has(r.allocationId)), totalCashOut = Number(matches.reduce((n, r) => n + BigInt(r.amount), 0n));
        return { ...n, depth: n.depth - (selected?.depth ?? 0), totalCashOut, uniqueTransactionCount: matches.length, allocationEntryCount: matches.length,
            shareOfFilteredTotalBps: metadata.totals.totalCashOut === 0 ? null : Number((BigInt(totalCashOut) * 10000n + BigInt(metadata.totals.totalCashOut) / 2n) / BigInt(metadata.totals.totalCashOut)) };
    });
    const frontier = selected ? selected.nodeKind === 'LEAF' ? [selected] : nodes.filter(n => n.parentId === selected.allocationId) : all.filter(n => n.parentId === null);
    const account = cashOutAccounts().find(a => a.id === q.accountId);
    return { ...metadata, scope: { kind: selected ? 'SUBTREE' : 'ALL', rootAllocationId: q.rootAllocationId || null, ancestorPath },
        paymentAccount: account ? { accountId: account.id, code: account.code, name: account.name, type: account.type, status: account.status } : null,
        nodes: result, chartNodeIds: frontier.filter(n => result.find(a => a.allocationId === n.allocationId)?.totalCashOut > 0).map(n => n.allocationId) };
}
export function cashOutDetailFixture(q = { month: '2026-11' }, options) {
    const { rows, metadata } = context(q, options), limit = q.limit ?? 50;
    const c = q.cursor ? JSON.parse(Buffer.from(q.cursor, 'base64url').toString()) : null;
    const remaining = rows.filter(r => !c || r.postedAt < c.postedAt || r.postedAt === c.postedAt && r.transactionId < c.id);
    const page = remaining.slice(0, limit), hasMore = remaining.length > limit, last = page.at(-1);
    const nextCursor = hasMore ? Buffer.from(JSON.stringify({ v: 1, month: q.month, rootAllocationId: q.rootAllocationId || null,
        accountId: q.accountId || null, postedAt: last.postedAt, id: last.transactionId })).toString('base64url') : null;
    return { ...metadata, rows: page, pagination: { limit, hasMore, nextCursor } };
}
