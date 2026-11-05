
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    TransactionValidationError,
    normalizeBookTransferCommand
} from '../src/modules/transactions/transaction-domain.js';

function validCommand(overrides = {}) {
    return {
        sourceAccountId: new ObjectId(),
        destinationAccountId: new ObjectId(),
        amount: 250000,
        idempotencyKey: randomUUID(),
        ...overrides
    };
}

test('Normalizes a valid BOOK_TRANSFER command', () => {
    const input = validCommand();
    const result = normalizeBookTransferCommand(input);

    assert.equal(result.type, TRANSACTION_TYPE.BOOK_TRANSFER);
    assert.equal(result.amount, 250000);
    assert.ok(result.sourceAccountId.equals(input.sourceAccountId));
    assert.ok(
        result.destinationAccountId.equals(
            input.destinationAccountId
        )
    );
    assert.match(result.requestHash, /^[0-9a-f]{64}$/);
});

test('Normalizes uppercase UUID v4 to lowercase', () => {
    const key = randomUUID();

    const result = normalizeBookTransferCommand(
        validCommand({
            idempotencyKey: key.toUpperCase()
        })
    );

    assert.equal(result.idempotencyKey, key);
});

test('Equivalent transfer payload produces the same hash', () => {
    const input = validCommand();

    const first = normalizeBookTransferCommand(input);

    const second = normalizeBookTransferCommand({
        idempotencyKey: randomUUID(),
        amount: input.amount,
        destinationAccountId: new ObjectId(
            input.destinationAccountId.toHexString()
        ),
        sourceAccountId: new ObjectId(
            input.sourceAccountId.toHexString()
        )
    });

    assert.equal(first.requestHash, second.requestHash);
});

test('Changing source account changes request hash', () => {
    const input = validCommand();

    const first = normalizeBookTransferCommand(input);
    const second = normalizeBookTransferCommand({
        ...input,
        sourceAccountId: new ObjectId()
    });

    assert.notEqual(first.requestHash, second.requestHash);
});

test('Changing destination account changes request hash', () => {
    const input = validCommand();

    const first = normalizeBookTransferCommand(input);
    const second = normalizeBookTransferCommand({
        ...input,
        destinationAccountId: new ObjectId()
    });

    assert.notEqual(first.requestHash, second.requestHash);
});

test('Changing amount changes request hash', () => {
    const input = validCommand();

    const first = normalizeBookTransferCommand(input);
    const second = normalizeBookTransferCommand({
        ...input,
        amount: input.amount + 1
    });

    assert.notEqual(first.requestHash, second.requestHash);
});

test('Rejects transfer to the same account', () => {
    const accountId = new ObjectId();

    assert.throws(
        () => normalizeBookTransferCommand(
            validCommand({
                sourceAccountId: accountId,
                destinationAccountId: new ObjectId(
                    accountId.toHexString()
                )
            })
        ),
        TransactionValidationError
    );
});

test('Rejects missing source or destination account', () => {
    for (const field of [
        'sourceAccountId',
        'destinationAccountId'
    ]) {
        assert.throws(
            () => normalizeBookTransferCommand(
                validCommand({
                    [field]: undefined
                })
            ),
            TransactionValidationError
        );
    }
});

test('Rejects non-ObjectId account identifiers', () => {
    for (const field of [
        'sourceAccountId',
        'destinationAccountId'
    ]) {
        for (const value of [
            '507f1f77bcf86cd799439011',
            null,
            123
        ]) {
            assert.throws(
                () => normalizeBookTransferCommand(
                    validCommand({
                        [field]: value
                    })
                ),
                TransactionValidationError
            );
        }
    }
});

test('Rejects invalid transfer amounts', () => {
    for (const amount of [
        0,
        -1,
        1.5,
        '250000',
        NaN,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        assert.throws(
            () => normalizeBookTransferCommand(
                validCommand({ amount })
            ),
            TransactionValidationError
        );
    }
});

test('Rejects invalid idempotency keys', () => {
    for (const idempotencyKey of [
        undefined,
        null,
        '',
        'abc',
        '12345678-1234-1234-1234-123456789abc',
        ` ${randomUUID()}`,
        `${randomUUID()} `,
        123
    ]) {
        assert.throws(
            () => normalizeBookTransferCommand(
                validCommand({ idempotencyKey })
            ),
            TransactionValidationError
        );
    }
});

test('Rejects non-plain commands and forged metadata', () => {
    for (const input of [
        null,
        undefined,
        [],
        'invalid',
        Object.create(null),
        {}
    ]) {
        assert.throws(
            () => normalizeBookTransferCommand(input),
            TransactionValidationError
        );
    }

    for (const injected of [
        { actorId: new ObjectId() },
        { transactionNo: 'FAKE-001' },
        { status: 'POSTED' },
        { balanceAfter: 1000 },
        { requestHash: 'forged' },
        { type: TRANSACTION_TYPE.CASH_IN }
    ]) {
        assert.throws(
            () => normalizeBookTransferCommand(
                validCommand(injected)
            ),
            TransactionValidationError
        );
    }
});
