import { cashOutSummaryFixture, summaryOid as oid } from './cash-out-summary-fixture.js';

// Direct synthetic storage fixtures, never posting calls. Cash In funds the
// account/LEAF first; each expense preserves the persisted transition contract.
export function cashOutTransactionsFixture(count = 6, sameTimestamp = false) {
    const f = cashOutSummaryFixture();
    f.transactions = f.transactions.filter(t => t.type === 'CASH_IN' && t._id.equals(oid(90)));
    f.physicalEntries = f.physicalEntries.filter(e => e.transactionId.equals(oid(90)));
    f.allocationEntries = f.allocationEntries.filter(e => e.transactionId.equals(oid(90)));
    if (!Number.isSafeInteger(count) || count < 0 || count > 1000) throw new TypeError('Bounded synthetic count required.');
    for (let i = 0; i < count; i++) {
        const transactionId = oid(20000 + i), accountId = oid(20), allocationId = oid(3);
        f.transactions.push({ _id: transactionId, transactionNo: 'SYNTHETIC-CASH-OUT-' + i, type: 'CASH_OUT', status: 'POSTED',
            accountId, allocationId, amount: 1, postedAt: new Date(Date.parse('2026-11-02T00:00:00Z') + (sameTimestamp ? 0 : i * 1000)),
            transactionAt: new Date('2026-10-01T00:00:00Z'), description: i % 2 ? null : 'Persisted synthetic description', secret: 'PRIVATE' });
        const entry = { transactionId, entryNo: 1, sequence: i + 2, direction: 'OUT', amount: 1 };
        f.physicalEntries.push({ ...entry, _id: oid(30000 + i), accountId, balanceBefore: 6000 - i, balanceAfter: 5999 - i });
        f.allocationEntries.push({ ...entry, _id: oid(40000 + i), allocationId, transactionType: 'CASH_OUT', balanceBefore: 3000 - i, balanceAfter: 2999 - i });
    }
    return f;
}
