
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    ApiError
} from '../src/services/api.js';

import {
    AccountFormValidationError,
    normalizeCreateAccountInput,
    normalizeEditAccountInput,
    createPhysicalAccount,
    updatePhysicalAccount
} from '../src/services/account-mutations.js';

const ACCOUNT_ID = '507f1f77bcf86cd799439011';

const VALID_CREATE = {
    code: 'BANK-001',
    name: 'Bank BCA',
    type: 'BANK',
    description: 'Rekening utama'
};

const SAVED_ACCOUNT = {
    id: ACCOUNT_ID,
    code: 'BANK-001',
    name: 'Bank BCA',
    type: 'BANK',
    status: 'ACTIVE',
    description: 'Rekening utama',
    version: 1,
    createdAt: '2026-11-05T03:00:00.000Z',
    updatedAt: '2026-11-05T03:00:00.000Z'
};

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

async function withMockFetch(mock, callback) {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = mock;

    try {
        return await callback();
    } finally {
        globalThis.fetch = originalFetch;
    }
}

test('CREATE normalizes code and account name', () => {
    const result = normalizeCreateAccountInput({
        code: ' bank-001 ',
        name: ' Bank BCA ',
        type: 'BANK',
        description: ' Rekening utama '
    });

    assert.deepEqual(result, VALID_CREATE);
});

test('CREATE accepts omitted or empty description', () => {
    for (const description of [
        undefined,
        null,
        ''
    ]) {
        const result = normalizeCreateAccountInput({
            code: 'CASH-001',
            name: 'Kas Toko',
            type: 'CASH',
            description
        });

        assert.equal(result.description, null);
    }
});

test('CREATE rejects invalid account codes', () => {
    for (const code of [
        '',
        'AB',
        'BANK 001',
        'BANK--001',
        'BANK@001',
        'A'.repeat(33)
    ]) {
        assert.throws(
            () => normalizeCreateAccountInput({
                ...VALID_CREATE,
                code
            }),
            AccountFormValidationError
        );
    }
});

test('CREATE rejects invalid name and type', () => {
    assert.throws(
        () => normalizeCreateAccountInput({
            ...VALID_CREATE,
            name: '  '
        }),
        AccountFormValidationError
    );

    assert.throws(
        () => normalizeCreateAccountInput({
            ...VALID_CREATE,
            type: 'CRYPTO'
        }),
        AccountFormValidationError
    );

    assert.throws(
        () => normalizeCreateAccountInput({
            ...VALID_CREATE,
            name: 'A'.repeat(121)
        }),
        AccountFormValidationError
    );
});

test('CREATE rejects restricted payload fields', () => {
    for (const forbidden of [
        { balance: 1000000 },
        { status: 'INACTIVE' },
        { actorId: ACCOUNT_ID },
        { createdBy: ACCOUNT_ID }
    ]) {
        assert.throws(
            () => normalizeCreateAccountInput({
                ...VALID_CREATE,
                ...forbidden
            }),
            AccountFormValidationError
        );
    }
});

test('EDIT normalizes only name and description', () => {
    const result = normalizeEditAccountInput({
        name: ' Bank BCA Utama ',
        description: '  '
    });

    assert.deepEqual(result, {
        name: 'Bank BCA Utama',
        description: null
    });
});

test('EDIT rejects immutable fields and empty payload', () => {
    for (const payload of [
        {},
        { code: 'BANK-999' },
        { type: 'CASH' },
        { status: 'INACTIVE' },
        { balance: 999999 }
    ]) {
        assert.throws(
            () => normalizeEditAccountInput(payload),
            AccountFormValidationError
        );
    }
});

test('CREATE sends normalized POST request', async () => {
    let captured;

    const result = await withMockFetch(
        async (url, options) => {
            captured = { url, options };

            return jsonResponse(
                { account: SAVED_ACCOUNT },
                201
            );
        },
        () => createPhysicalAccount({
            ...VALID_CREATE,
            code: 'bank-001'
        })
    );

    assert.equal(captured.url, '/api/v1/accounts');
    assert.equal(captured.options.method, 'POST');
    assert.equal(
        captured.options.credentials,
        'same-origin'
    );

    const body = JSON.parse(
        captured.options.body
    );

    assert.deepEqual(body, VALID_CREATE);
    assert.equal(result.id, ACCOUNT_ID);
});

test('EDIT sends metadata-only PATCH request', async () => {
    let captured;

    const result = await withMockFetch(
        async (url, options) => {
            captured = { url, options };

            return jsonResponse({
                account: {
                    ...SAVED_ACCOUNT,
                    name: 'Bank BCA Utama',
                    version: 2
                }
            });
        },
        () => updatePhysicalAccount(
            ACCOUNT_ID,
            {
                name: ' Bank BCA Utama ',
                description: 'Rekening utama'
            }
        )
    );

    assert.equal(
        captured.url,
        `/api/v1/accounts/${ACCOUNT_ID}`
    );

    assert.equal(
        captured.options.method,
        'PATCH'
    );

    assert.deepEqual(
        JSON.parse(captured.options.body),
        {
            name: 'Bank BCA Utama',
            description: 'Rekening utama'
        }
    );

    assert.equal(result.version, 2);
});

test('Duplicate account code preserves HTTP 409', async () => {
    await withMockFetch(
        async () => jsonResponse({
            error: {
                code: 'CONFLICT',
                message: 'Account code already exists'
            }
        }, 409),
        async () => {
            await assert.rejects(
                () => createPhysicalAccount(
                    VALID_CREATE
                ),
                (error) => {
                    assert.ok(error instanceof ApiError);
                    assert.equal(error.status, 409);

                    return true;
                }
            );
        }
    );
});

test('Forbidden mutation preserves HTTP 403', async () => {
    await withMockFetch(
        async () => jsonResponse({
            error: {
                code: 'FORBIDDEN',
                message: 'Access denied.'
            }
        }, 403),
        async () => {
            await assert.rejects(
                () => updatePhysicalAccount(
                    ACCOUNT_ID,
                    { name: 'Updated' }
                ),
                (error) => {
                    assert.ok(error instanceof ApiError);
                    assert.equal(error.status, 403);

                    return true;
                }
            );
        }
    );
});

test('Malformed saved account response is rejected', async () => {
    await withMockFetch(
        async () => jsonResponse({
            account: {
                id: 'invalid'
            }
        }, 201),
        async () => {
            await assert.rejects(
                () => createPhysicalAccount(
                    VALID_CREATE
                ),
                (error) => {
                    assert.ok(error instanceof ApiError);
                    assert.equal(error.status, 502);

                    return true;
                }
            );
        }
    );
});

test('EDIT rejects invalid ID before API request', async () => {
    await assert.rejects(
        () => updatePhysicalAccount(
            'invalid-id',
            { name: 'Updated' }
        ),
        AccountFormValidationError
    );
});
