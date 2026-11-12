
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    ApiError
} from '../src/services/api.js';

import {
    CashInValidationError,
    normalizeCashInInput,
    postCashIn
} from '../src/services/cash-in.js';

const ACCOUNT_ID = '507f1f77bcf86cd799439011';
const TRANSACTION_ID = '507f1f77bcf86cd799439012';
const POLICY_ID = '507f1f77bcf86cd799439013';

const IDEMPOTENCY_KEY =
    '123e4567-e89b-42d3-a456-426614174000';

const TRANSACTION_AT =
    '2026-11-13T02:00:00.000Z';

const POSTED_AT =
    '2026-11-13T02:00:01.000Z';

function makeInput() {
    return {
        accountId: ACCOUNT_ID,
        amount: '101',
        transactionAt: TRANSACTION_AT,
        description: '  Penerimaan demo  ',
        idempotencyKey: IDEMPOTENCY_KEY
    };
}

function makePostedRecord() {
    return {
        id: TRANSACTION_ID,
        transactionNo:
            'CI-20261113-123E4567E89B42D3A456426614174000',
        type: TRANSACTION_TYPE.CASH_IN,
        status: 'POSTED',
        amount: 101,
        transactionAt: TRANSACTION_AT,
        postedAt: POSTED_AT,
        description: 'Penerimaan demo',
        accountId: ACCOUNT_ID,
        origin: 'MANUAL',
        policyId: POLICY_ID,
        policyVersion: 1
    };
}

function jsonResponse(data, status = 201) {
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

function assertValidationError(error) {
    assert.ok(
        error instanceof CashInValidationError
    );

    assert.equal(error instanceof TypeError, true);
    return true;
}

function assertInvalidResponse(error) {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 502);
    assert.equal(error.code, 'INVALID_RESPONSE');
    return true;
}

// 01
test(
    'Cash In normalizes manual input without changing source',
    () => {
        const input = makeInput();
        const before = structuredClone(input);

        const result = normalizeCashInInput(input);

        assert.deepEqual(result, {
            accountId: ACCOUNT_ID,
            amount: 101,
            origin: 'MANUAL',
            transactionAt: TRANSACTION_AT,
            description: 'Penerimaan demo',
            idempotencyKey: IDEMPOTENCY_KEY
        });

        assert.deepEqual(input, before);
    }
);

// 02
test(
    'Cash In accepts integer Rupiah and optional description',
    () => {
        const result = normalizeCashInInput({
            ...makeInput(),
            amount: 100000,
            description: '   '
        });

        assert.equal(result.amount, 100000);
        assert.equal(result.description, null);
    }
);

// 03
test(
    'Cash In rejects malformed or unsafe input',
    () => {
        const invalidInputs = [
            {
                ...makeInput(),
                accountId: 'INVALID'
            },
            {
                ...makeInput(),
                amount: 0
            },
            {
                ...makeInput(),
                amount: -100
            },
            {
                ...makeInput(),
                amount: 1.5
            },
            {
                ...makeInput(),
                amount: '1.000'
            },
            {
                ...makeInput(),
                amount: '001'
            },
            {
                ...makeInput(),
                amount: Number.MAX_SAFE_INTEGER + 1
            },
            {
                ...makeInput(),
                transactionAt: '2026-11-13'
            },
            {
                ...makeInput(),
                transactionAt: '2026-11-13T09:00:00'
            },
            {
                ...makeInput(),
                transactionAt: '2026-02-30T02:00:00.000Z'
            },
            {
                ...makeInput(),
                idempotencyKey: 'INVALID_UUID'
            },
            {
                ...makeInput(),
                description: 123
            },
            {
                ...makeInput(),
                description: 'X'.repeat(501)
            },
            {
                ...makeInput(),
                policyId: POLICY_ID
            },
            {
                ...makeInput(),
                postedBy: ACCOUNT_ID
            },
            {
                ...makeInput(),
                origin: 'AUTO'
            }
        ];

        for (const input of invalidInputs) {
            assert.throws(
                () => normalizeCashInInput(input),
                assertValidationError
            );
        }
    }
);

// 04
test(
    'Cash In rejects non-plain input and accessors',
    () => {
        for (const input of [
            null,
            [],
            'invalid',
            Object.create(null)
        ]) {
            assert.throws(
                () => normalizeCashInInput(input),
                assertValidationError
            );
        }

        const input = makeInput();

        Object.defineProperty(
            input,
            'actorId',
            {
                get() {
                    throw new Error(
                        'Accessor must not execute'
                    );
                },
                enumerable: true
            }
        );

        assert.throws(
            () => normalizeCashInInput(input),
            assertValidationError
        );
    }
);

// 05
test(
    'Cash In POST uses same-origin cookies and exact public fields',
    async () => {
        let captured;

        await withMockFetch(
            async (url, options) => {
                captured = {
                    url,
                    options
                };

                return jsonResponse({
                    data: makePostedRecord()
                });
            },
            async () => {
                const result = await postCashIn(
                    makeInput()
                );

                assert.equal(
                    captured.url,
                    '/api/v1/transactions/cash-in'
                );

                assert.equal(
                    captured.options.method,
                    'POST'
                );

                assert.equal(
                    captured.options.credentials,
                    'same-origin'
                );

                assert.equal(
                    captured.options.cache,
                    'no-store'
                );

                const payload = JSON.parse(
                    captured.options.body
                );

                assert.deepEqual(
                    Object.keys(payload).sort(),
                    [
                        'accountId',
                        'amount',
                        'description',
                        'idempotencyKey',
                        'origin',
                        'transactionAt'
                    ].sort()
                );

                assert.equal(
                    payload.origin,
                    'MANUAL'
                );

                assert.equal(
                    payload.amount,
                    101
                );

                assert.equal(
                    payload.idempotencyKey,
                    IDEMPOTENCY_KEY
                );

                assert.equal(
                    Object.hasOwn(
                        payload,
                        'policyId'
                    ),
                    false
                );

                assert.equal(
                    result.id,
                    TRANSACTION_ID
                );

                assert.equal(
                    result.status,
                    'POSTED'
                );

                assert.equal(
                    result.policyVersion,
                    1
                );
            }
        );
    }
);

// 06
test(
    'Cash In rejects invalid input before making HTTP requests',
    async () => {
        let calls = 0;

        await withMockFetch(
            async () => {
                calls += 1;
                throw new Error(
                    'Fetch must not run'
                );
            },
            async () => {
                await assert.rejects(
                    () => postCashIn({
                        ...makeInput(),
                        amount: 'INVALID'
                    }),
                    assertValidationError
                );

                assert.equal(calls, 0);
            }
        );
    }
);

// 07
test(
    'Cash In response excludes internal financial metadata',
    async () => {
        const serverRecord = {
            ...makePostedRecord(),
            postedBy: ACCOUNT_ID,
            requestHash: 'PRIVATE_HASH',
            idempotencyKey: 'PRIVATE_KEY',
            balanceAfter: 999999
        };

        await withMockFetch(
            async () => jsonResponse({
                data: serverRecord
            }),
            async () => {
                const result = await postCashIn(
                    makeInput()
                );

                for (const field of [
                    'postedBy',
                    'requestHash',
                    'idempotencyKey',
                    'balanceAfter'
                ]) {
                    assert.equal(
                        Object.hasOwn(result, field),
                        false
                    );
                }
            }
        );
    }
);

// 08
test(
    'Cash In rejects malformed success responses',
    async () => {
        const invalidRecords = [
            null,
            {
                ...makePostedRecord(),
                id: 'INVALID'
            },
            {
                ...makePostedRecord(),
                type: TRANSACTION_TYPE.CASH_OUT
            },
            {
                ...makePostedRecord(),
                status: 'DRAFT'
            },
            {
                ...makePostedRecord(),
                amount: 102
            },
            {
                ...makePostedRecord(),
                accountId: POLICY_ID
            },
            {
                ...makePostedRecord(),
                policyVersion: 0
            },
            {
                ...makePostedRecord(),
                policyId: 'INVALID'
            },
            {
                ...makePostedRecord(),
                postedAt: 'INVALID'
            },
            {
                ...makePostedRecord(),
                transactionAt: POSTED_AT
            }
        ];

        for (const record of invalidRecords) {
            await withMockFetch(
                async () => jsonResponse({
                    data: record
                }),
                async () => {
                    await assert.rejects(
                        () => postCashIn(makeInput()),
                        assertInvalidResponse
                    );
                }
            );
        }
    }
);

// 09
test(
    'Cash In preserves HTTP authentication and conflict errors',
    async () => {
        const errors = [
            {
                status: 401,
                code: 'UNAUTHORIZED'
            },
            {
                status: 403,
                code: 'FORBIDDEN'
            },
            {
                status: 409,
                code: 'CONFLICT'
            },
            {
                status: 409,
                code: 'IDEMPOTENCY_CONFLICT'
            }
        ];

        for (const { status, code } of errors) {
            await withMockFetch(
                async () => jsonResponse(
                    {
                        error: {
                            code,
                            message: 'Request rejected.'
                        }
                    },
                    status
                ),
                async () => {
                    await assert.rejects(
                        () => postCashIn(makeInput()),
                        (error) => {
                            assert.ok(
                                error instanceof ApiError
                            );
                            assert.equal(
                                error.status,
                                status
                            );
                            assert.equal(
                                error.code,
                                code
                            );
                            return true;
                        }
                    );
                }
            );
        }
    }
);

// 10
test(
    'Unknown commit outcome is propagated without automatic retry',
    async () => {
        let calls = 0;
        let sentKey;

        await withMockFetch(
            async (_url, options) => {
                calls += 1;

                sentKey = JSON.parse(
                    options.body
                ).idempotencyKey;

                return jsonResponse(
                    {
                        error: {
                            code: 'COMMIT_OUTCOME_UNKNOWN',
                            message:
                                'Transaction outcome could not be confirmed.'
                        }
                    },
                    503
                );
            },
            async () => {
                await assert.rejects(
                    () => postCashIn(makeInput()),
                    (error) => {
                        assert.ok(
                            error instanceof ApiError
                        );

                        assert.equal(
                            error.status,
                            503
                        );

                        assert.equal(
                            error.code,
                            'COMMIT_OUTCOME_UNKNOWN'
                        );

                        return true;
                    }
                );
            }
        );

        assert.equal(calls, 1);
        assert.equal(sentKey, IDEMPOTENCY_KEY);
    }
);

// 11
test(
    'Network failure is propagated without retrying automatically',
    async () => {
        let calls = 0;

        await withMockFetch(
            async () => {
                calls += 1;
                throw new TypeError(
                    'Failed to fetch'
                );
            },
            async () => {
                await assert.rejects(
                    () => postCashIn(makeInput()),
                    TypeError
                );
            }
        );

        assert.equal(calls, 1);
    }
);
