
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    mapFinancialPostingError
} from '../src/modules/transactions/financial-posting-routes.js';

import {
    AllocationNotFoundError
} from '../src/modules/allocations/allocation-repository.js';

import {
    AllocationPolicyNotFoundError
} from '../src/modules/allocations/allocation-policy-repository.js';

function codedError(code, message = 'Internal detail') {
    const error = new Error(message);
    error.code = code;
    return error;
}

function expectMapped(
    error,
    statusCode,
    code
) {
    const result = mapFinancialPostingError(error);

    assert.equal(result.statusCode, statusCode);
    assert.equal(result.body.error.code, code);

    assert.ok(
        typeof result.body.error.message === 'string'
    );
}

// 01
test('Request validation maps to HTTP 400', () => {
    expectMapped(
        codedError('VALIDATION_ERROR', 'Invalid amount'),
        400,
        'VALIDATION_ERROR'
    );
});

// 02
test('Insufficient balance maps to HTTP 409', () => {
    expectMapped(
        codedError('INSUFFICIENT_BALANCE'),
        409,
        'INSUFFICIENT_BALANCE'
    );
});

// 03
test('Physical balance overflow maps to HTTP 409', () => {
    expectMapped(
        codedError('BALANCE_OVERFLOW'),
        409,
        'CONFLICT'
    );
});

// 04
test('Repository business conflicts map to HTTP 409', () => {
    for (const code of [
        'CONFLICT',
        'ACCOUNT_UNAVAILABLE',
        'ALLOCATION_UNAVAILABLE',
        'BALANCE_NOT_INITIALIZED',
        'INSUFFICIENT_FUNDS'
    ]) {
        expectMapped(
            codedError(code),
            409,
            'CONFLICT'
        );
    }
});

// 05
test('Unavailable Allocation maps to HTTP 409', () => {
    expectMapped(
        new AllocationNotFoundError(),
        409,
        'CONFLICT'
    );
});

// 06
test('Unavailable Allocation Policy maps to HTTP 409', () => {
    expectMapped(
        new AllocationPolicyNotFoundError(),
        409,
        'CONFLICT'
    );
});

// 07
test('Idempotency conflict retains distinct HTTP code', () => {
    expectMapped(
        codedError('IDEMPOTENCY_CONFLICT'),
        409,
        'IDEMPOTENCY_CONFLICT'
    );
});

// 08
test('Ambiguous commit maps to HTTP 503', () => {
    const error = new Error('Unknown commit');

    error.hasErrorLabel = (label) =>
        label === 'UnknownTransactionCommitResult';

    expectMapped(
        error,
        503,
        'COMMIT_OUTCOME_UNKNOWN'
    );
});

// 09
test('Unknown internal errors fail closed', () => {
    for (const code of [
        'TRANSACTION_REQUIRED',
        'NOT_FOUND',
        'UNEXPECTED_DATABASE_ERROR'
    ]) {
        const result = mapFinancialPostingError(
            codedError(code, 'DATABASE_PASSWORD_SECRET')
        );

        assert.equal(result.statusCode, 500);
        assert.equal(
            result.body.error.code,
            'INTERNAL_ERROR'
        );

        assert.ok(
            !JSON.stringify(result).includes(
                'DATABASE_PASSWORD_SECRET'
            )
        );
    }
});
