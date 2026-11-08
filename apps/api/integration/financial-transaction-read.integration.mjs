
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    TRANSACTION_STATUS
} from '@zhr-finance/contracts';

import {
    FinancialTransactionReadRepository
} from '../src/modules/transactions/financial-transaction-read-repository.js';

const PREFIX =
    'zhr_finance_v2_tx_read_test_';

const DATE_OLD =
    new Date('2026-11-07T01:00:00.000Z');

const DATE_TIE =
    new Date('2026-11-07T02:00:00.000Z');

const DATE_NEW =
    new Date('2026-11-07T03:00:00.000Z');

let client;

before(async () => {
    const uri = process.env.MONGODB_URI;

    if (
        process.env.NODE_ENV === 'production' ||
        typeof uri !== 'string' ||
        !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):27018(?:\/|\?|$)/.test(uri)
    ) {
        throw new Error(
            'Read integration requires local MongoDB port 27018'
        );
    }

    client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 5000
    });

    await client.connect();
});

after(async () => {
    await client?.close();
});

async function withFixture(run) {
    const databaseName =
        PREFIX +
        randomUUID()
            .replaceAll('-', '')
            .slice(0, 16);

    const db = client.db(databaseName);

    const ids = {
        book: new ObjectId(),
        cashIn: new ObjectId(),
        cashOut: new ObjectId(),
        reallocation: new ObjectId()
    };

    const accounts = {
        cash: new ObjectId(),
        source: new ObjectId(),
        destination: new ObjectId()
    };

    const allocations = {
        operational: new ObjectId(),
        reserve: new ObjectId()
    };

    const actorId = new ObjectId();

    try {
        // Existing read-order index. All writes here
        // belong only to this isolated test fixture.
        await db.collection(
            'financial_transactions'
        ).createIndex(
            {
                postedAt: -1,
                _id: -1
            }
        );

        function transactionBase({
            id,
            transactionNo,
            type,
            amount,
            postedAt
        }) {
            return {
                _id: id,
                transactionNo,
                type,
                status: TRANSACTION_STATUS.POSTED,
                amount,
                postedAt,
                postedBy: actorId,
                idempotencyKey: randomUUID(),
                requestHash:
                    'PRIVATE_REQUEST_HASH'
            };
        }

        const transactions = [
            {
                ...transactionBase({
                    id: ids.book,
                    transactionNo:
                        `BT-20261107-${'A'.repeat(32)}`,
                    type: TRANSACTION_TYPE.BOOK_TRANSFER,
                    amount: 25,
                    postedAt: DATE_OLD
                }),
                sourceAccountId: accounts.source,
                destinationAccountId:
                    accounts.destination

                // Book Transfer intentionally has no
                // transactionAt or description.
            },
            {
                ...transactionBase({
                    id: ids.cashIn,
                    transactionNo:
                        `CI-20261107-${'B'.repeat(32)}`,
                    type: TRANSACTION_TYPE.CASH_IN,
                    amount: 101,
                    postedAt: DATE_TIE
                }),
                accountId: accounts.cash,
                transactionAt:
                    new Date('2026-11-06T03:00:00Z'),
                description: 'Penerimaan',
                origin: 'MANUAL',
                policyId: new ObjectId(),
                policyVersion: 1
            },
            {
                ...transactionBase({
                    id: ids.cashOut,
                    transactionNo:
                        `CO-20261107-${'C'.repeat(32)}`,
                    type: TRANSACTION_TYPE.CASH_OUT,
                    amount: 20,
                    postedAt: DATE_TIE
                }),
                accountId: accounts.cash,
                allocationId:
                    allocations.operational,
                transactionAt:
                    new Date('2026-11-06T04:00:00Z'),
                description: 'Pengeluaran'
            },
            {
                ...transactionBase({
                    id: ids.reallocation,
                    transactionNo:
                        `AR-20261107-${'D'.repeat(32)}`,
                    type:
                        TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
                    amount: 15,
                    postedAt: DATE_NEW
                }),
                sourceAllocationId:
                    allocations.operational,
                destinationAllocationId:
                    allocations.reserve,
                transactionAt:
                    new Date('2026-11-06T05:00:00Z'),
                description:
                    'Pemindahan antar allocation'
            }
        ];

        await db.collection(
            'financial_transactions'
        ).insertMany(transactions);

        function physicalEntry({
            transactionId,
            transactionType,
            accountId,
            entryNo,
            sequence,
            direction,
            amount,
            balanceBefore,
            balanceAfter
        }) {
            return {
                _id: new ObjectId(),
                transactionId,
                transactionType,
                accountId,
                entryNo,
                sequence,
                direction,
                amount,
                balanceBefore,
                balanceAfter,
                createdAt: new Date(),
                createdBy: actorId,
                internalSecret:
                    'PRIVATE_PHYSICAL_LEDGER'
            };
        }

        const physicalEntries = [
            physicalEntry({
                transactionId: ids.book,
                transactionType:
                    TRANSACTION_TYPE.BOOK_TRANSFER,
                accountId: accounts.destination,
                entryNo: 2,
                sequence: 1,
                direction: 'IN',
                amount: 25,
                balanceBefore: 0,
                balanceAfter: 25
            }),
            physicalEntry({
                transactionId: ids.book,
                transactionType:
                    TRANSACTION_TYPE.BOOK_TRANSFER,
                accountId: accounts.source,
                entryNo: 1,
                sequence: 1,
                direction: 'OUT',
                amount: 25,
                balanceBefore: 100,
                balanceAfter: 75
            }),
            physicalEntry({
                transactionId: ids.cashIn,
                transactionType:
                    TRANSACTION_TYPE.CASH_IN,
                accountId: accounts.cash,
                entryNo: 1,
                sequence: 1,
                direction: 'IN',
                amount: 101,
                balanceBefore: 0,
                balanceAfter: 101
            }),
            physicalEntry({
                transactionId: ids.cashOut,
                transactionType:
                    TRANSACTION_TYPE.CASH_OUT,
                accountId: accounts.cash,
                entryNo: 1,
                sequence: 2,
                direction: 'OUT',
                amount: 20,
                balanceBefore: 101,
                balanceAfter: 81
            })
        ];

        await db.collection(
            'physical_account_ledgers'
        ).insertMany(physicalEntries);

        function allocationEntry({
            transactionId,
            transactionType,
            allocationId,
            entryNo,
            sequence,
            direction,
            amount,
            balanceBefore,
            balanceAfter
        }) {
            return {
                _id: new ObjectId(),
                transactionId,
                transactionType,
                allocationId,
                entryNo,
                sequence,
                direction,
                amount,
                balanceBefore,
                balanceAfter,
                createdAt: new Date(),
                createdBy: actorId,
                internalSecret:
                    'PRIVATE_ALLOCATION_LEDGER'
            };
        }

        const allocationEntries = [
            allocationEntry({
                transactionId: ids.cashIn,
                transactionType:
                    TRANSACTION_TYPE.CASH_IN,
                allocationId:
                    allocations.operational,
                entryNo: 1,
                sequence: 1,
                direction: 'IN',
                amount: 61,
                balanceBefore: 0,
                balanceAfter: 61
            }),
            allocationEntry({
                transactionId: ids.cashIn,
                transactionType:
                    TRANSACTION_TYPE.CASH_IN,
                allocationId:
                    allocations.reserve,
                entryNo: 2,
                sequence: 1,
                direction: 'IN',
                amount: 40,
                balanceBefore: 0,
                balanceAfter: 40
            }),
            allocationEntry({
                transactionId: ids.cashOut,
                transactionType:
                    TRANSACTION_TYPE.CASH_OUT,
                allocationId:
                    allocations.operational,
                entryNo: 1,
                sequence: 2,
                direction: 'OUT',
                amount: 20,
                balanceBefore: 61,
                balanceAfter: 41
            }),
            // Insert entryNo 2 before entryNo 1.
            // The repository must restore order.
            allocationEntry({
                transactionId: ids.reallocation,
                transactionType:
                    TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
                allocationId:
                    allocations.reserve,
                entryNo: 2,
                sequence: 2,
                direction: 'IN',
                amount: 15,
                balanceBefore: 40,
                balanceAfter: 55
            }),
            allocationEntry({
                transactionId: ids.reallocation,
                transactionType:
                    TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
                allocationId:
                    allocations.operational,
                entryNo: 1,
                sequence: 3,
                direction: 'OUT',
                amount: 15,
                balanceBefore: 41,
                balanceAfter: 26
            })
        ];

        await db.collection(
            'allocation_ledgers'
        ).insertMany(allocationEntries);

        const repository =
            new FinancialTransactionReadRepository({
                client,
                databaseName
            });

        await run({
            db,
            repository,
            ids,
            accounts,
            allocations,
            actorId
        });
    } finally {
        // Never drop any database outside the
        // isolated test namespace.
        if (databaseName.startsWith(PREFIX)) {
            await db.dropDatabase();
        }
    }
}

function assertNoInternalFields(document) {
    for (const field of [
        'postedBy',
        'idempotencyKey',
        'requestHash',
        'createdBy',
        'internalSecret'
    ]) {
        assert.equal(
            Object.hasOwn(document, field),
            false,
            `Internal field leaked: ${field}`
        );
    }
}

// 01
test('Transactions list in deterministic newest-first order', async () => {
    await withFixture(async ({ repository, ids }) => {
        const result = await repository.list();

        assert.deepEqual(
            result.items.map(
                (item) => item._id.toHexString()
            ),
            [
                ids.reallocation,
                ids.cashOut,
                ids.cashIn,
                ids.book
            ].map((id) => id.toHexString())
        );

        assert.equal(result.pagination.limit, 20);
        assert.equal(result.pagination.skip, 0);
        assert.equal(result.pagination.hasMore, false);

        for (const transaction of result.items) {
            assertNoInternalFields(transaction);
        }
    });
});

// 02
test('Pagination returns limit, hasMore and nextSkip', async () => {
    await withFixture(async ({ repository, ids }) => {
        const first = await repository.list({
            limit: 2,
            skip: 0
        });

        assert.equal(first.items.length, 2);
        assert.equal(first.pagination.hasMore, true);
        assert.equal(first.pagination.nextSkip, 2);

        assert.deepEqual(
            first.items.map(
                (item) => item._id.toHexString()
            ),
            [
                ids.reallocation,
                ids.cashOut
            ].map((id) => id.toHexString())
        );

        const second = await repository.list({
            limit: 2,
            skip: first.pagination.nextSkip
        });

        assert.deepEqual(
            second.items.map(
                (item) => item._id.toHexString()
            ),
            [
                ids.cashIn,
                ids.book
            ].map((id) => id.toHexString())
        );

        assert.equal(
            second.pagination.hasMore,
            false
        );

        assert.equal(
            second.pagination.nextSkip,
            null
        );
    });
});

// 03
test('Type and status filters use persisted transaction fields', async () => {
    await withFixture(async ({ repository, ids }) => {
        const result = await repository.list({
            type: TRANSACTION_TYPE.CASH_IN,
            status: TRANSACTION_STATUS.POSTED
        });

        assert.equal(result.items.length, 1);

        assert.ok(
            result.items[0]._id.equals(
                ids.cashIn
            )
        );

        const empty = await repository.list({
            status: TRANSACTION_STATUS.VOIDED
        });

        assert.equal(empty.items.length, 0);
    });
});

// 04
test('postedAt date range includes both boundaries', async () => {
    await withFixture(async ({ repository, ids }) => {
        const result = await repository.list({
            postedFrom: DATE_TIE,
            postedTo: DATE_TIE
        });

        assert.deepEqual(
            result.items.map(
                (item) => item._id.toHexString()
            ),
            [
                ids.cashOut,
                ids.cashIn
            ].map((id) => id.toHexString())
        );
    });
});

// 05
test('Transaction detail preserves type-specific fields safely', async () => {
    await withFixture(async ({ repository, ids }) => {
        const book = await repository.findById(
            ids.book
        );

        assert.equal(
            book.type,
            TRANSACTION_TYPE.BOOK_TRANSFER
        );

        assert.equal(
            Object.hasOwn(book, 'transactionAt'),
            false
        );

        assert.equal(
            Object.hasOwn(book, 'description'),
            false
        );

        assertNoInternalFields(book);

        const cashIn = await repository.findById(
            ids.cashIn
        );

        assert.equal(cashIn.origin, 'MANUAL');
        assert.equal(cashIn.policyVersion, 1);
        assert.ok(cashIn.transactionAt instanceof Date);

        assertNoInternalFields(cashIn);

        const cashOut = await repository.findById(
            ids.cashOut
        );

        assert.equal(
            cashOut.type,
            TRANSACTION_TYPE.CASH_OUT
        );

        assert.ok(cashOut.allocationId);

        assertNoInternalFields(cashOut);

        const reallocation =
            await repository.findById(
                ids.reallocation
            );

        assert.ok(
            reallocation.sourceAllocationId
        );

        assert.ok(
            reallocation.destinationAllocationId
        );

        assertNoInternalFields(reallocation);
    });
});

// 06
test('Unknown transaction detail and ledger return null', async () => {
    await withFixture(async ({ repository }) => {
        const unknown = new ObjectId();

        assert.equal(
            await repository.findById(unknown),
            null
        );

        assert.equal(
            await repository.listLedgersByTransaction(
                unknown
            ),
            null
        );
    });
});

// 07
test('Reallocation returns Allocation Ledger only in entry order', async () => {
    await withFixture(async ({ repository, ids }) => {
        const result =
            await repository.listLedgersByTransaction(
                ids.reallocation
            );

        assert.ok(
            result.transactionId.equals(
                ids.reallocation
            )
        );

        assert.equal(
            result.physicalLedger.length,
            0
        );

        assert.equal(
            result.allocationLedger.length,
            2
        );

        assert.deepEqual(
            result.allocationLedger.map(
                (entry) => entry.entryNo
            ),
            [1, 2]
        );

        assert.deepEqual(
            result.allocationLedger.map(
                (entry) => entry.direction
            ),
            ['OUT', 'IN']
        );

        for (const entry of result.allocationLedger) {
            assertNoInternalFields(entry);
        }
    });
});

// 08
test('Book Transfer and Cash In return correct ledger dimensions', async () => {
    await withFixture(async ({ repository, ids }) => {
        const book =
            await repository.listLedgersByTransaction(
                ids.book
            );

        assert.equal(
            book.physicalLedger.length,
            2
        );

        assert.equal(
            book.allocationLedger.length,
            0
        );

        assert.deepEqual(
            book.physicalLedger.map(
                (entry) => entry.entryNo
            ),
            [1, 2]
        );

        for (const entry of book.physicalLedger) {
            assertNoInternalFields(entry);
        }

        const incoming =
            await repository.listLedgersByTransaction(
                ids.cashIn
            );

        assert.equal(
            incoming.physicalLedger.length,
            1
        );

        assert.equal(
            incoming.allocationLedger.length,
            2
        );
    });
});

// 09
test('Read repository never modifies persisted records', async () => {
    await withFixture(async ({ db, repository, ids }) => {
        const collections = [
            'financial_transactions',
            'physical_account_ledgers',
            'allocation_ledgers'
        ];

        async function counts() {
            return Promise.all(
                collections.map((name) =>
                    db.collection(name)
                        .countDocuments({})
                )
            );
        }

        const before = await counts();

        await repository.list({
            limit: 2
        });

        await repository.findById(
            ids.cashOut
        );

        await repository.listLedgersByTransaction(
            ids.cashIn
        );

        await repository.listLedgersByTransaction(
            ids.reallocation
        );

        const after = await counts();

        assert.deepEqual(after, before);
        assert.deepEqual(after, [4, 4, 5]);
    });
});
