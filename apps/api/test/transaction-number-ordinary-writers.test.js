import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient, ObjectId, MongoServerError } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { CashInPostingService, createCashInTransactionNo } from '../src/modules/transactions/cash-in-posting-service.js';
import { CashOutPostingService, createCashOutTransactionNo } from '../src/modules/transactions/cash-out-posting-service.js';
import { BookTransferPostingService, createBookTransferTransactionNo } from '../src/modules/transactions/book-transfer-posting-service.js';
import { AllocationReallocationPostingService, createAllocationReallocationTransactionNo } from '../src/modules/transactions/allocation-reallocation-posting-service.js';
import { FinancialTransactionRepository, fingerprintCashInCommand } from '../src/modules/transactions/financial-transaction-repository.js';
import { fingerprintCashOutCommand } from '../src/modules/transactions/cash-out-posting-domain.js';
import { fingerprintAllocationReallocationCommand } from '../src/modules/transactions/allocation-reallocation-posting-domain.js';
import { normalizeBookTransferCommand } from '../src/modules/transactions/transaction-domain.js';
const actorId = new ObjectId(), a = new ObjectId(), b = new ObjectId(), at = new Date('2026-12-06T03:00:00Z');
const policyId = new ObjectId();
const configs = [
    { type: 'CASH_IN', prefix: 'CI', Class: CashInPostingService, method: 'postCashIn', create: 'createPostedCashIn', generator: createCashInTransactionNo,
        input: () => ({ accountId: a, amount: 100, origin: 'MANUAL', transactionAt: new Date('2026-01-01'), description: null, idempotencyKey: randomUUID() }), hash: fingerprintCashInCommand },
    { type: 'CASH_OUT', prefix: 'CO', Class: CashOutPostingService, method: 'postCashOut', create: 'createPostedCashOut', generator: createCashOutTransactionNo,
        input: () => ({ accountId: a, allocationId: b, amount: 100, transactionAt: new Date('2026-01-01'), description: null, idempotencyKey: randomUUID() }), hash: fingerprintCashOutCommand },
    { type: 'BOOK_TRANSFER', prefix: 'BT', Class: BookTransferPostingService, method: 'postBookTransfer', create: 'createPostedBookTransfer', generator: createBookTransferTransactionNo,
        input: () => ({ sourceAccountId: a, destinationAccountId: b, amount: 100, idempotencyKey: randomUUID() }), hash: i => normalizeBookTransferCommand(i).requestHash },
    { type: 'ALLOCATION_REALLOCATION', prefix: 'RA', Class: AllocationReallocationPostingService, method: 'postAllocationReallocation', create: 'createPostedAllocationReallocation', generator: createAllocationReallocationTransactionNo,
        input: () => ({ sourceAllocationId: a, destinationAllocationId: b, amount: 100, transactionAt: new Date('2026-01-01'), description: null, idempotencyKey: randomUUID() }), hash: fingerprintAllocationReallocationCommand }
];
for (const c of configs) {
    for (const mode of ['external-replay', 'in-transaction-replay', 'changed-intent']) test(c.type + ' ' + mode + ' never allocates', async () => {
        const client = new MongoClient('mongodb://127.0.0.1:1');
        let allocations = 0, lookups = 0, sessions = 0; const calls = [];
        const input = c.input(), existing = { _id: new ObjectId(), requestHash: mode === 'changed-intent' ? 'other' : c.hash(input),
            transactionNo: `${c.prefix}-20261205-000001`, type: c.type };
        const session = { withTransaction: async callback => callback(), endSession: async () => {} };
        client.startSession = () => { sessions++; return session; };
        const transactions = { findByActorAndKey: async args => { calls.push(args); lookups++;
            if (mode !== 'external-replay' && lookups === 1) return null; return existing; } };
        try {
            const writer = new c.Class({ client, databaseName: 'unit', transactions, now: () => new Date('2026-12-07'),
                transactionNumbers: { allocate: async () => { allocations++; throw Error('must not allocate'); } } });
            if (mode === 'changed-intent') await assert.rejects(() => writer[c.method]({ input, actorId }), { code: 'IDEMPOTENCY_CONFLICT' });
            else assert.equal(await writer[c.method]({ input, actorId }), existing);
            assert.equal(allocations, 0); assert.equal(sessions, mode === 'external-replay' ? 0 : 1);
            if (sessions) assert.equal(calls[1].session, session);
        } finally { await client.close(); }
    });
    test(c.type + ' preserved exported generator remains legacy only', () => {
        const n = c.generator({ at }); assert.match(n, new RegExp(`^${c.type === 'ALLOCATION_REALLOCATION' ? 'AR' : c.prefix}-20261206-[0-9A-F]{32}$`));
    });
    function repository() {
        let captured;
        const repo = new FinancialTransactionRepository({ client: { db: () => ({ collection: () => ({ insertOne: async doc => { captured = doc; } }) }) }, databaseName: 'unit' });
        return { repo, captured: () => captured };
    }
    test(c.type + ' strict short write binds cloned postedAt without changing canonical hash', async () => {
        const f = repository(), input = c.input(), timestamp = new Date(at);
        const doc = await f.repo[c.create]({ input, actorId, policyId, policyVersion: 1,
            transactionNo: `${c.prefix}-20261206-000001`, operationAt: timestamp, session: { inTransaction: () => true } });
        assert.equal(doc.postedAt.toISOString(), at.toISOString()); assert.notEqual(doc.postedAt, timestamp);
        assert.equal(doc.type, c.type); assert.equal(doc.requestHash, c.hash(input));
        timestamp.setTime(0); assert.equal(doc.postedAt.toISOString(), at.toISOString());
        assert.equal(f.captured(), doc);
    });
    for (const suffix of ['000000', '1000000', '00000A']) test(c.type + ' rejects malformed short suffix ' + suffix, async () => {
        const f = repository(); await assert.rejects(() => f.repo[c.create]({ input: c.input(), actorId, policyId, policyVersion: 1,
            transactionNo: `${c.prefix}-20261206-${suffix}`, operationAt: at, session: { inTransaction: () => true } }), { code: 'VALIDATION_ERROR' });
        assert.equal(f.captured(), undefined);
    });
    for (const [label, number] of [['wrong-day', `${c.prefix}-20261205-000001`], ['invalid-date', `${c.prefix}-20260230-000001`],
        ['wrong-prefix', 'INVALID-20261206-000001'], ['legacy-on-new-path', c.generator({ at })]]) test(c.type + ' rejects ' + label, async () => {
        const f = repository(); await assert.rejects(() => f.repo[c.create]({ input: c.input(), actorId, policyId, policyVersion: 1,
            transactionNo: number, operationAt: at, session: { inTransaction: () => true } }), { code: 'VALIDATION_ERROR' });
    });
    test(c.type + ' direct legacy fixture path remains available without trusted operationAt', async () => {
        const f = repository(), number = c.generator({ at });
        const doc = await f.repo[c.create]({ input: c.input(), actorId, policyId, policyVersion: 1,
            transactionNo: number, session: { inTransaction: () => true } });
        assert.equal(doc.transactionNo, number); assert.ok(Number.isFinite(doc.postedAt.getTime()));
    });
    test(c.type + ' cannot use a short number through legacy omission', async () => {
        const f = repository(); await assert.rejects(() => f.repo[c.create]({ input: c.input(), actorId, policyId, policyVersion: 1,
            transactionNo: `${c.prefix}-20261206-000001`, session: { inTransaction: () => true } }), { code: 'VALIDATION_ERROR' });
    });
}
test('Financial unique number private discriminator distinguishes actor/key conflict', async () => {
    for (const keyPattern of [{ transactionNo: 1 }, { postedBy: 1, idempotencyKey: 1 }]) {
        const repo = new FinancialTransactionRepository({ client: { db: () => ({ collection: () => ({ insertOne: async () => {
            throw new MongoServerError({ code: 11000, keyPattern });
        } }) }) }, databaseName: 'unit' });
        await assert.rejects(() => repo.createPostedBookTransfer({ input: configs[2].input(), actorId,
            transactionNo: 'BT-20261206-000001', operationAt: at, session: { inTransaction: () => true } }),
        error => error.code === 'CONFLICT' && (error.numberCollision === true) === ('transactionNo' in keyPattern));
    }
});

test('Third counter-conflict attempt reconciles a committed same-key winner before BUSY', async () => {
    const { TransactionNumberRepositoryError } = await import('../src/modules/transactions/transaction-number-repository.js');
    const client = new MongoClient('mongodb://127.0.0.1:1'), c = configs[2], input = c.input();
    const existing = { _id: new ObjectId(), transactionNo: 'BT-20261206-000001', requestHash: c.hash(input) };
    let lookups = 0, allocations = 0;
    try {
        const writer = new BookTransferPostingService({ client, databaseName: 'unit',
            transactions: { findByActorAndKey: async () => ++lookups === 7 ? existing : null },
            transactionNumbers: { allocate: async () => { allocations++; throw new TransactionNumberRepositoryError('TRANSACTION_NUMBER_COUNTER_CONFLICT', 'safe', 'INITIALIZATION'); } } });
        assert.equal(await writer.postBookTransfer({ input, actorId }), existing);
        assert.equal(allocations, 3); assert.equal(lookups, 7);
    } finally { await client.close(); }
});
