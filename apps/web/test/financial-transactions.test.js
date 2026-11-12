
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    ApiError
} from '../src/services/api.js';

import {
    TRANSACTION_PAGE_SIZE,
    listFinancialTransactions,
    getFinancialTransaction,
    getFinancialTransactionLedger
} from '../src/services/financial-transactions.js';

const ID_A = '507f1f77bcf86cd799439011';
const ID_B = '507f1f77bcf86cd799439012';
const ID_C = '507f1f77bcf86cd799439013';
const ID_D = '507f1f77bcf86cd799439014';

const POSTED_AT = '2026-11-08T03:00:00.000Z';
const TRANSACTION_AT = '2026-11-07T03:00:00.000Z';

function jsonResponse(data, status = 200) {
    return new Response(
        JSON.stringify(data),
        {
            status,
            headers: {
                'Content-Type': 'application/json'
            }
        }
    );
}

async function withMockFetch(mock, run) {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = mock;

    try {
        return await run();
    } finally {
        globalThis.fetch = originalFetch;
    }
}

function makeTransaction(
    type = TRANSACTION_TYPE.CASH_IN,
    id = ID_A
) {
    const common = {
        id,
        transactionNo:
            `CI-20261108-${'A'.repeat(32)}`,
        type,
        status: 'POSTED',
        amount: 101,
        postedAt: POSTED_AT,

        // Internal fields must not be exposed.
        postedBy: ID_B,
        requestHash: 'PRIVATE_HASH',
        idempotencyKey: 'PRIVATE_KEY'
    };

    switch (type) {
        case TRANSACTION_TYPE.BOOK_TRANSFER:
            return {
                ...common,
                sourceAccountId: ID_B,
                destinationAccountId: ID_C
            };

        case TRANSACTION_TYPE.CASH_IN:
            return {
                ...common,
                accountId: ID_B,
                transactionAt: TRANSACTION_AT,
                description: 'Penerimaan',
                origin: 'MANUAL',
                policyId: ID_C,
                policyVersion: 1
            };

        case TRANSACTION_TYPE.CASH_OUT:
            return {
                ...common,
                accountId: ID_B,
                allocationId: ID_C,
                transactionAt: TRANSACTION_AT,
                description: 'Pengeluaran'
            };

        case TRANSACTION_TYPE.ALLOCATION_REALLOCATION:
            return {
                ...common,
                sourceAllocationId: ID_B,
                destinationAllocationId: ID_C,
                transactionAt: TRANSACTION_AT,
                description: null
            };

        default:
            throw new Error('Unsupported test type');
    }
}

function listResponse(
    items = [makeTransaction()],
    {
        limit = TRANSACTION_PAGE_SIZE,
        skip = 0,
        hasMore = false,
        nextSkip = null
    } = {}
) {
    return {
        items,
        pagination: {
            limit,
            skip,
            hasMore,
            nextSkip
        }
    };
}


function ledgerEntry(dimension) {
    const entry = {
        id: ID_D,
        transactionId: ID_A,
        entryNo: 1,
        sequence: 1,
        direction: 'IN',
        amount: 101,
        balanceBefore: 0,
        balanceAfter: 101,
        createdAt: POSTED_AT,

        // Internal fields must not be exposed.
        createdBy: ID_B,
        internalSecret: 'PRIVATE_LEDGER'
    };

    if (dimension === 'physical') {
        // Match the actual persisted Cash In
        // Physical Ledger response.
        //
        // Existing backend data may omit
        // transactionType entirely.
        return {
            ...entry,
            accountId: ID_B
        };
    }

    if (dimension === 'allocation') {
        return {
            ...entry,
            transactionType: TRANSACTION_TYPE.CASH_IN,
            allocationId: ID_C
        };
    }

    throw new TypeError(
        'Unsupported test ledger dimension'
    );
}


function assertInvalidResponse(error) {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 502);
    assert.equal(error.code, 'INVALID_RESPONSE');
    return true;
}

// 01
test('Transaction list uses backend pagination and same-origin cookies', async () => {
    let captured;

    await withMockFetch(
        async (url, options) => {
            captured = { url, options };

            return jsonResponse(
                listResponse()
            );
        },
        async () => {
            const result =
                await listFinancialTransactions();

            const url = new URL(
                captured.url,
                'http://localhost'
            );

            assert.equal(
                url.pathname,
                '/api/v1/transactions'
            );

            assert.equal(
                url.searchParams.get('limit'),
                '20'
            );

            assert.equal(
                url.searchParams.get('skip'),
                '0'
            );

            assert.equal(
                captured.options.method,
                'GET'
            );

            assert.equal(
                captured.options.credentials,
                'same-origin'
            );

            assert.equal(
                captured.options.cache,
                'no-store'
            );

            assert.equal(result.items.length, 1);
            assert.equal(result.hasNext, false);
            assert.equal(result.nextPage, null);
        }
    );
});

// 02
test('Transaction filters and offset pagination reach the API', async () => {
    let capturedUrl;

    await withMockFetch(
        async (url) => {
            capturedUrl = url;

            return jsonResponse(
                listResponse([], {
                    skip: 40
                })
            );
        },
        async () => {
            const result =
                await listFinancialTransactions({
                    type: TRANSACTION_TYPE.CASH_OUT,
                    status: 'POSTED',
                    postedFrom:
                        '2026-11-01T00:00:00.000Z',
                    postedTo:
                        '2026-11-30T23:59:59.999Z',
                    page: 2
                });

            const url = new URL(
                capturedUrl,
                'http://localhost'
            );

            assert.equal(
                url.searchParams.get('type'),
                TRANSACTION_TYPE.CASH_OUT
            );

            assert.equal(
                url.searchParams.get('status'),
                'POSTED'
            );

            assert.equal(
                url.searchParams.get('skip'),
                '40'
            );

            assert.equal(
                url.searchParams.get('postedFrom'),
                '2026-11-01T00:00:00.000Z'
            );

            assert.equal(
                url.searchParams.get('postedTo'),
                '2026-11-30T23:59:59.999Z'
            );

            assert.equal(result.page, 2);
        }
    );
});

// 03
test('Backend hasMore and nextSkip enable the next page', async () => {
    const items = Array.from(
        { length: TRANSACTION_PAGE_SIZE },
        (_, index) => makeTransaction(
            TRANSACTION_TYPE.CASH_IN,
            (index + 1)
                .toString(16)
                .padStart(24, '0')
        )
    );

    await withMockFetch(
        async () => jsonResponse(
            listResponse(items, {
                hasMore: true,
                nextSkip: 20
            })
        ),
        async () => {
            const result =
                await listFinancialTransactions();

            assert.equal(result.items.length, 20);
            assert.equal(result.hasNext, true);
            assert.equal(result.nextPage, 1);
        }
    );
});

// 04
test('An empty transaction list is valid', async () => {
    await withMockFetch(
        async () => jsonResponse(
            listResponse([])
        ),
        async () => {
            const result =
                await listFinancialTransactions();

            assert.deepEqual(result.items, []);
            assert.equal(result.hasNext, false);
            assert.equal(result.nextPage, null);
        }
    );
});

// 05
test('Invalid transaction type and status filters are rejected', async () => {
    await assert.rejects(
        () => listFinancialTransactions({
            type: 'CRYPTO'
        }),
        TypeError
    );

    await assert.rejects(
        () => listFinancialTransactions({
            status: 'UNKNOWN'
        }),
        TypeError
    );
});

// 06
test('Invalid transaction page numbers are rejected', async () => {
    for (const page of [
        -1,
        0.5,
        '1',
        5001,
        Number.MAX_SAFE_INTEGER
    ]) {
        await assert.rejects(
            () => listFinancialTransactions({
                page
            }),
            RangeError
        );
    }
});

// 07
test('Invalid and reversed date filters are rejected', async () => {
    for (const postedFrom of [
        '2026-11-08',
        '2026-02-30T00:00:00.000Z',
        '2026-11-08T10:00:00',
        'invalid'
    ]) {
        await assert.rejects(
            () => listFinancialTransactions({
                postedFrom
            }),
            TypeError
        );
    }

    await assert.rejects(
        () => listFinancialTransactions({
            postedFrom:
                '2026-11-09T00:00:00.000Z',
            postedTo:
                '2026-11-08T00:00:00.000Z'
        }),
        RangeError
    );
});

// 08
test('Malformed pagination response is rejected', async () => {
    const invalid = [
        {
            items: [],
            pagination: null
        },
        listResponse([], {
            limit: 21
        }),
        listResponse([], {
            skip: 40
        }),
        listResponse([], {
            hasMore: true,
            nextSkip: null
        }),
        listResponse([], {
            hasMore: false,
            nextSkip: 20
        })
    ];

    for (const responseBody of invalid) {
        await withMockFetch(
            async () => jsonResponse(
                responseBody
            ),
            async () => {
                await assert.rejects(
                    () => listFinancialTransactions(),
                    assertInvalidResponse
                );
            }
        );
    }
});

// 09
test('Malformed financial transaction records are rejected', async () => {
    const invalidRecords = [
        {
            ...makeTransaction(),
            amount: '101'
        },
        {
            ...makeTransaction(),
            id: 'BAD_ID'
        },
        {
            ...makeTransaction(),
            postedAt: 'INVALID_DATE'
        },
        {
            ...makeTransaction(),
            origin: 'UNKNOWN'
        }
    ];

    for (const item of invalidRecords) {
        await withMockFetch(
            async () => jsonResponse(
                listResponse([item])
            ),
            async () => {
                await assert.rejects(
                    () => listFinancialTransactions(),
                    assertInvalidResponse
                );
            }
        );
    }
});

// 10
test('Transaction detail supports all four transaction types', async () => {
    for (const type of Object.values(
        TRANSACTION_TYPE
    )) {
        const record = makeTransaction(type);

        await withMockFetch(
            async () => jsonResponse({
                transaction: record
            }),
            async () => {
                const transaction =
                    await getFinancialTransaction(
                        record.id
                    );

                assert.equal(
                    transaction.type,
                    type
                );

                assert.equal(
                    transaction.amount,
                    101
                );

                assert.equal(
                    transaction.id,
                    record.id
                );

                assert.equal(
                    Object.hasOwn(
                        transaction,
                        'requestHash'
                    ),
                    false
                );

                assert.equal(
                    Object.hasOwn(
                        transaction,
                        'idempotencyKey'
                    ),
                    false
                );

                if (
                    type ===
                    TRANSACTION_TYPE.BOOK_TRANSFER
                ) {
                    assert.equal(
                        Object.hasOwn(
                            transaction,
                            'transactionAt'
                        ),
                        false
                    );

                    assert.equal(
                        Object.hasOwn(
                            transaction,
                            'description'
                        ),
                        false
                    );
                } else {
                    assert.equal(
                        transaction.transactionAt,
                        TRANSACTION_AT
                    );
                }
            }
        );
    }
});

// 11
test('Invalid transaction IDs are rejected before API requests', async () => {
    let calls = 0;

    await withMockFetch(
        async () => {
            calls += 1;
            throw new Error('Fetch must not run');
        },
        async () => {
            for (const id of [
                null,
                undefined,
                'invalid',
                '123',
                123
            ]) {
                await assert.rejects(
                    () => getFinancialTransaction(id),
                    TypeError
                );

                await assert.rejects(
                    () => getFinancialTransactionLedger(id),
                    TypeError
                );
            }

            assert.equal(calls, 0);
        }
    );
});

// 12
test('Transaction API preserves HTTP 401 and 404', async () => {
    await withMockFetch(
        async () => jsonResponse(
            {
                error: {
                    code: 'UNAUTHORIZED',
                    message:
                        'Authentication required.'
                }
            },
            401
        ),
        async () => {
            await assert.rejects(
                () => listFinancialTransactions(),
                (error) => {
                    assert.ok(error instanceof ApiError);
                    assert.equal(error.status, 401);
                    return true;
                }
            );
        }
    );

    await withMockFetch(
        async () => jsonResponse(
            {
                error: {
                    code: 'NOT_FOUND',
                    message:
                        'Financial transaction not found.'
                }
            },
            404
        ),
        async () => {
            await assert.rejects(
                () => getFinancialTransaction(ID_A),
                (error) => {
                    assert.ok(error instanceof ApiError);
                    assert.equal(error.status, 404);
                    return true;
                }
            );
        }
    );
});

// 13
test('Ledger response returns both dimensions without internal metadata', async () => {
    let capturedUrl;

    await withMockFetch(
        async (url) => {
            capturedUrl = url;

            return jsonResponse({
                ledger: {
                    transactionId: ID_A,
                    physicalLedger: [
                        ledgerEntry('physical')
                    ],
                    allocationLedger: [
                        ledgerEntry('allocation')
                    ]
                }
            });
        },
        async () => {
            const ledger =
                await getFinancialTransactionLedger(
                    ID_A
                );

            assert.equal(
                capturedUrl,
                `/api/v1/transactions/${ID_A}/ledger`
            );

            assert.equal(
                ledger.physicalLedger.length,
                1
            );

            assert.equal(
                ledger.allocationLedger.length,
                1
            );

            assert.equal(
                ledger.physicalLedger[0].accountId,
                ID_B
            );

            assert.equal(
                ledger.allocationLedger[0].allocationId,
                ID_C
            );

            assert.equal(
                ledger.physicalLedger[0].balanceAfter,
                101
            );

            for (const entry of [
                ...ledger.physicalLedger,
                ...ledger.allocationLedger
            ]) {
                assert.equal(
                    Object.hasOwn(
                        entry,
                        'createdBy'
                    ),
                    false
                );

                assert.equal(
                    Object.hasOwn(
                        entry,
                        'internalSecret'
                    ),
                    false
                );
            }
        }
    );
});

// 14
test('Malformed ledger records are rejected', async () => {
    const invalidEntries = [
        {
            ...ledgerEntry('physical'),
            balanceAfter: '101'
        },
        {
            ...ledgerEntry('physical'),
            transactionId: ID_B
        },
        {
            ...ledgerEntry('physical'),
            direction: 'TRANSFER'
        }
    ];

    for (const entry of invalidEntries) {
        await withMockFetch(
            async () => jsonResponse({
                ledger: {
                    transactionId: ID_A,
                    physicalLedger: [entry],
                    allocationLedger: []
                }
            }),
            async () => {
                await assert.rejects(
                    () => getFinancialTransactionLedger(
                        ID_A
                    ),
                    assertInvalidResponse
                );
            }
        );
    }
});

// 15
test('Transaction detail rejects a mismatched response ID', async () => {
    await withMockFetch(
        async () => jsonResponse({
            transaction: makeTransaction(
                TRANSACTION_TYPE.CASH_IN,
                ID_B
            )
        }),
        async () => {
            await assert.rejects(
                () => getFinancialTransaction(ID_A),
                assertInvalidResponse
            );
        }
    );
});


// 16
test(
    'Physical Ledger accepts missing transactionType without synthesizing it',
    async () => {
        const physical = ledgerEntry('physical');

        assert.equal(
            Object.hasOwn(
                physical,
                'transactionType'
            ),
            false
        );

        await withMockFetch(
            async () => jsonResponse({
                ledger: {
                    transactionId: ID_A,
                    physicalLedger: [
                        physical
                    ],
                    allocationLedger: [
                        ledgerEntry('allocation')
                    ]
                }
            }),
            async () => {
                const result =
                    await getFinancialTransactionLedger(
                        ID_A
                    );

                assert.equal(
                    result.physicalLedger.length,
                    1
                );

                assert.equal(
                    result.allocationLedger.length,
                    1
                );

                const entry = result.physicalLedger[0];

                assert.equal(
                    entry.accountId,
                    ID_B
                );

                assert.equal(
                    entry.balanceBefore,
                    0
                );

                assert.equal(
                    entry.balanceAfter,
                    101
                );

                assert.equal(
                    Object.hasOwn(
                        entry,
                        'transactionType'
                    ),
                    false
                );

                assert.equal(
                    result.allocationLedger[0]
                        .transactionType,
                    TRANSACTION_TYPE.CASH_IN
                );
            }
        );
    }
);

// 17
test(
    'Physical Ledger accepts a valid transactionType when supplied',
    async () => {
        const physical = {
            ...ledgerEntry('physical'),
            transactionType: TRANSACTION_TYPE.CASH_IN
        };

        await withMockFetch(
            async () => jsonResponse({
                ledger: {
                    transactionId: ID_A,
                    physicalLedger: [physical],
                    allocationLedger: []
                }
            }),
            async () => {
                const result =
                    await getFinancialTransactionLedger(
                        ID_A
                    );

                assert.equal(
                    result.physicalLedger[0]
                        .transactionType,
                    TRANSACTION_TYPE.CASH_IN
                );
            }
        );
    }
);

// 18
test(
    'Physical Ledger rejects invalid transactionType when supplied',
    async () => {
        for (const value of [
            null,
            'UNKNOWN_TYPE',
            123
        ]) {
            const physical = {
                ...ledgerEntry('physical'),
                transactionType: value
            };

            await withMockFetch(
                async () => jsonResponse({
                    ledger: {
                        transactionId: ID_A,
                        physicalLedger: [physical],
                        allocationLedger: []
                    }
                }),
                async () => {
                    await assert.rejects(
                        () =>
                            getFinancialTransactionLedger(
                                ID_A
                            ),
                        assertInvalidResponse
                    );
                }
            );
        }
    }
);

// 19
test(
    'Allocation Ledger requires a valid transactionType',
    async () => {
        const allocation =
            ledgerEntry('allocation');

        delete allocation.transactionType;

        await withMockFetch(
            async () => jsonResponse({
                ledger: {
                    transactionId: ID_A,
                    physicalLedger: [],
                    allocationLedger: [
                        allocation
                    ]
                }
            }),
            async () => {
                await assert.rejects(
                    () =>
                        getFinancialTransactionLedger(
                            ID_A
                        ),
                    assertInvalidResponse
                );
            }
        );
    }
);

