
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    FinancialPostingHttpValidationError,
    parseHttpObjectId,
    parseHttpTransactionAt,
    parseCashInHttpCommand,
    parseCashOutHttpCommand,
    parseReallocationHttpCommand
} from '../src/modules/transactions/financial-posting-http-contract.js';

const SOURCE =
    '507f1f77bcf86cd799439011';

const DESTINATION =
    '507f191e810c19729de860ea';

const ACCOUNT =
    '507f1f77bcf86cd799439012';

const ALLOCATION =
    '507f1f77bcf86cd799439013';

const TIMESTAMP =
    '2026-11-07T10:00:00.000+07:00';

function cashIn(overrides = {}) {
    return {
        accountId: ACCOUNT,
        amount: 100000,
        origin: 'MANUAL',
        transactionAt: TIMESTAMP,
        idempotencyKey: randomUUID(),
        description: 'Penerimaan toko',
        ...overrides
    };
}

function cashOut(overrides = {}) {
    return {
        accountId: ACCOUNT,
        allocationId: ALLOCATION,
        amount: 50000,
        transactionAt: TIMESTAMP,
        idempotencyKey: randomUUID(),
        description: 'Biaya operasional',
        ...overrides
    };
}

function reallocation(overrides = {}) {
    return {
        sourceAllocationId: SOURCE,
        destinationAllocationId: DESTINATION,
        amount: 25000,
        transactionAt: TIMESTAMP,
        idempotencyKey: randomUUID(),
        description: 'Pemindahan alokasi',
        ...overrides
    };
}

function rejectsValidation(fn) {
    assert.throws(
        fn,
        (error) =>
            error?.code === 'VALIDATION_ERROR'
    );
}

// 01
test('Parses a valid Cash In HTTP command', () => {
    const result = parseCashInHttpCommand(
        cashIn()
    );

    assert.ok(result.accountId instanceof ObjectId);
    assert.ok(result.transactionAt instanceof Date);

    assert.equal(
        result.accountId.toHexString(),
        ACCOUNT
    );

    assert.equal(result.amount, 100000);
    assert.equal(result.origin, 'MANUAL');

    assert.equal(
        result.transactionAt.toISOString(),
        '2026-11-07T03:00:00.000Z'
    );
});

// 02
test('AUTO Cash In uses the same public fields', () => {
    const result = parseCashInHttpCommand(
        cashIn({
            origin: 'AUTO'
        })
    );

    assert.equal(result.origin, 'AUTO');
    assert.equal(result.amount, 100000);
});

// 03
test('Parses a valid Cash Out HTTP command', () => {
    const result = parseCashOutHttpCommand(
        cashOut()
    );

    assert.ok(result.accountId instanceof ObjectId);
    assert.ok(result.allocationId instanceof ObjectId);

    assert.equal(
        result.allocationId.toHexString(),
        ALLOCATION
    );

    assert.equal(result.amount, 50000);
});

// 04
test('Parses a valid Reallocation HTTP command', () => {
    const result = parseReallocationHttpCommand(
        reallocation()
    );

    assert.ok(
        result.sourceAllocationId instanceof ObjectId
    );

    assert.ok(
        result.destinationAllocationId instanceof ObjectId
    );

    assert.equal(
        result.sourceAllocationId.toHexString(),
        SOURCE
    );

    assert.equal(
        result.destinationAllocationId.toHexString(),
        DESTINATION
    );
});

// 05
test('Normalizes uppercase hexadecimal ObjectIds', () => {
    const result = parseCashOutHttpCommand(
        cashOut({
            accountId: ACCOUNT.toUpperCase(),
            allocationId: ALLOCATION.toUpperCase()
        })
    );

    assert.equal(
        result.accountId.toHexString(),
        ACCOUNT
    );

    assert.equal(
        result.allocationId.toHexString(),
        ALLOCATION
    );
});

// 06
test('Rejects malformed HTTP ObjectIds', () => {
    const values = [
        null,
        undefined,
        '',
        'invalid',
        '123',
        'z'.repeat(24),
        '1'.repeat(25),
        123,
        {},
        [],
        new ObjectId()
    ];

    for (const value of values) {
        assert.throws(
            () => parseHttpObjectId(
                value,
                'accountId'
            ),
            FinancialPostingHttpValidationError
        );
    }
});

// 07
test('Accepts ISO timestamp with UTC timezone', () => {
    const date = parseHttpTransactionAt(
        '2026-11-07T03:00:00Z'
    );

    assert.equal(
        date.toISOString(),
        '2026-11-07T03:00:00.000Z'
    );
});

// 08
test('Accepts ISO timestamp with explicit WIB offset', () => {
    const date = parseHttpTransactionAt(
        TIMESTAMP
    );

    assert.equal(
        date.toISOString(),
        '2026-11-07T03:00:00.000Z'
    );
});

// 09
test('Preserves milliseconds in transactionAt', () => {
    const date = parseHttpTransactionAt(
        '2026-11-07T03:00:00.125Z'
    );

    assert.equal(
        date.toISOString(),
        '2026-11-07T03:00:00.125Z'
    );
});

// 10
test('Rejects timezone-less timestamps', () => {
    const invalidValues = [
        '2026-11-07',
        '2026-11-07T03:00:00',
        '2026-11-07 03:00:00',
        '2026-11-07T03:00',
        ''
    ];

    for (const value of invalidValues) {
        rejectsValidation(
            () => parseHttpTransactionAt(value)
        );
    }
});

// 11
test('Rejects invalid calendar dates', () => {
    const invalidValues = [
        '2026-02-29T03:00:00Z',
        '2026-02-30T03:00:00Z',
        '2026-04-31T03:00:00Z',
        '2026-13-01T03:00:00Z',
        '2026-00-01T03:00:00Z'
    ];

    for (const value of invalidValues) {
        rejectsValidation(
            () => parseHttpTransactionAt(value)
        );
    }
});

// 12
test('Rejects invalid clock time and offsets', () => {
    const invalidValues = [
        '2026-11-07T25:00:00Z',
        '2026-11-07T03:60:00Z',
        '2026-11-07T03:00:60Z',
        '2026-11-07T03:00:00+15:00',
        '2026-11-07T03:00:00+14:30'
    ];

    for (const value of invalidValues) {
        rejectsValidation(
            () => parseHttpTransactionAt(value)
        );
    }
});

// 13
test('Rejects non-string HTTP transaction dates', () => {
    const values = [
        null,
        undefined,
        0,
        123456,
        new Date(),
        {},
        []
    ];

    for (const value of values) {
        rejectsValidation(
            () => parseHttpTransactionAt(value)
        );
    }
});

// 14
test('Rejects non-object HTTP bodies', () => {
    const bodies = [
        null,
        undefined,
        [],
        123,
        'cash-in',
        new Date(),
        Object.create(null)
    ];

    for (const body of bodies) {
        rejectsValidation(
            () => parseCashInHttpCommand(body)
        );

        rejectsValidation(
            () => parseCashOutHttpCommand(body)
        );

        rejectsValidation(
            () => parseReallocationHttpCommand(body)
        );
    }
});

// 15
test('Rejects forged Cash In financial metadata', () => {
    const forbidden = [
        'actorId',
        'postedBy',
        'transactionNo',
        'status',
        'policyId',
        'policyVersion',
        'balanceAfter',
        'allocationMovements'
    ];

    for (const field of forbidden) {
        rejectsValidation(
            () => parseCashInHttpCommand(
                cashIn({
                    [field]: 'FORGED'
                })
            )
        );
    }
});

// 16
test('Rejects forged Cash Out financial metadata', () => {
    const forbidden = [
        'actorId',
        'postedBy',
        'transactionNo',
        'status',
        'policyId',
        'origin',
        'balanceBefore',
        'physicalMovement'
    ];

    for (const field of forbidden) {
        rejectsValidation(
            () => parseCashOutHttpCommand(
                cashOut({
                    [field]: 'FORGED'
                })
            )
        );
    }
});

// 17
test('Rejects forged Reallocation metadata', () => {
    const forbidden = [
        'actorId',
        'postedBy',
        'transactionNo',
        'status',
        'accountId',
        'policyId',
        'balanceAfter',
        'allocationMovements'
    ];

    for (const field of forbidden) {
        rejectsValidation(
            () => parseReallocationHttpCommand(
                reallocation({
                    [field]: 'FORGED'
                })
            )
        );
    }
});

// 18
test('Rejects invalid amount values', () => {
    const values = [
        0,
        -1,
        10.25,
        '100000',
        null,
        Number.MAX_SAFE_INTEGER + 1
    ];

    for (const amount of values) {
        rejectsValidation(
            () => parseCashInHttpCommand(
                cashIn({ amount })
            )
        );

        rejectsValidation(
            () => parseCashOutHttpCommand(
                cashOut({ amount })
            )
        );

        rejectsValidation(
            () => parseReallocationHttpCommand(
                reallocation({ amount })
            )
        );
    }
});

// 19
test('Rejects invalid Cash In origin', () => {
    for (const origin of [
        'UNKNOWN',
        'manual',
        '',
        null
    ]) {
        rejectsValidation(
            () => parseCashInHttpCommand(
                cashIn({ origin })
            )
        );
    }
});

// 20
test('Rejects invalid idempotency keys', () => {
    for (const idempotencyKey of [
        '',
        'not-a-uuid',
        null,
        123,
        '00000000-0000-1000-8000-000000000000'
    ]) {
        rejectsValidation(
            () => parseCashInHttpCommand(
                cashIn({ idempotencyKey })
            )
        );

        rejectsValidation(
            () => parseCashOutHttpCommand(
                cashOut({ idempotencyKey })
            )
        );

        rejectsValidation(
            () => parseReallocationHttpCommand(
                reallocation({ idempotencyKey })
            )
        );
    }
});

// 21
test('Rejects Reallocation to the same LEAF', () => {
    rejectsValidation(
        () => parseReallocationHttpCommand(
            reallocation({
                sourceAllocationId: SOURCE,
                destinationAllocationId: SOURCE
            })
        )
    );
});

// 22
test('Normalizes optional descriptions', () => {
    const incoming = cashIn({
        description: '  Penerimaan harian  '
    });

    const outgoing = cashOut({
        description: '   '
    });

    const moving = reallocation({
        description: null
    });

    assert.equal(
        parseCashInHttpCommand(
            incoming
        ).description,
        'Penerimaan harian'
    );

    assert.equal(
        parseCashOutHttpCommand(
            outgoing
        ).description,
        null
    );

    assert.equal(
        parseReallocationHttpCommand(
            moving
        ).description,
        null
    );
});

// 23
test('Rejects oversized description', () => {
    const description = 'X'.repeat(501);

    rejectsValidation(
        () => parseCashInHttpCommand(
            cashIn({ description })
        )
    );

    rejectsValidation(
        () => parseCashOutHttpCommand(
            cashOut({ description })
        )
    );

    rejectsValidation(
        () => parseReallocationHttpCommand(
            reallocation({ description })
        )
    );
});

// 24
test('Parsing does not mutate the HTTP request body', () => {
    const bodies = [
        cashIn(),
        cashOut(),
        reallocation()
    ];

    const parsers = [
        parseCashInHttpCommand,
        parseCashOutHttpCommand,
        parseReallocationHttpCommand
    ];

    for (let index = 0; index < bodies.length; index++) {
        const original = structuredClone(
            bodies[index]
        );

        parsers[index](
            bodies[index]
        );

        assert.deepStrictEqual(
            bodies[index],
            original
        );
    }
});

// 25
test('Rejects missing mandatory HTTP fields', () => {
    for (const [factory, parser] of [
        [cashIn, parseCashInHttpCommand],
        [cashOut, parseCashOutHttpCommand],
        [reallocation, parseReallocationHttpCommand]
    ]) {
        const required = factory();

        for (const field of Object.keys(required)) {
            if (field === 'description') {
                continue;
            }

            const input = factory();
            delete input[field];

            rejectsValidation(
                () => parser(input)
            );
        }
    }
});

// 26
test('Rejects non-enumerable and accessor fields', () => {
    const hidden = cashIn();

    Object.defineProperty(
        hidden,
        'hiddenBalance',
        {
            value: 999999,
            enumerable: false
        }
    );

    rejectsValidation(
        () => parseCashInHttpCommand(hidden)
    );

    const accessor = cashOut();

    Object.defineProperty(
        accessor,
        'amount',
        {
            enumerable: true,
            get() {
                return 50000;
            }
        }
    );

    rejectsValidation(
        () => parseCashOutHttpCommand(accessor)
    );
});
