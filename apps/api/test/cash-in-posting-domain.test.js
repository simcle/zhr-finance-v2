
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

import {
    CashInPostingValidationError,
    CashInPostingConflictError,
    normalizeCashInPostingCommand,
    createCashInAllocationPostingPlan
} from '../src/modules/transactions/cash-in-posting-domain.js';

function command(overrides = {}) {
    return {
        accountId: new ObjectId(),
        amount: 1000,
        origin: 'MANUAL',
        transactionAt: new Date('2026-11-01T10:00:00.000Z'),
        idempotencyKey: randomUUID(),
        description: 'Penjualan toko',
        ...overrides
    };
}

function fixture() {
    const rootId = new ObjectId();
    const firstId = new ObjectId();
    const secondId = new ObjectId();

    const input = command();

    const policy = {
        _id: new ObjectId(),
        version: 1,
        name: 'Allocation Policy V1',
        entries: [
            {
                allocationId: rootId,
                nodeKind: 'GROUP',
                name: 'Penerimaan',
                parentId: null,
                basisPoints: 10000
            },
            {
                allocationId: firstId,
                nodeKind: 'LEAF',
                name: 'Operasional',
                parentId: rootId,
                basisPoints: 6000
            },
            {
                allocationId: secondId,
                nodeKind: 'LEAF',
                name: 'Cadangan',
                parentId: rootId,
                basisPoints: 4000
            }
        ]
    };

    const distribution = [
        {
            allocationId: firstId,
            amount: 600
        },
        {
            allocationId: secondId,
            amount: 400
        }
    ];

    return {
        input,
        policy,
        distribution,
        transactionId: new ObjectId(),
        firstId,
        secondId
    };
}

function createPlan(f, overrides = {}) {
    return createCashInAllocationPostingPlan({
        command: f.input,
        policy: f.policy,
        distribution: f.distribution,
        transactionId: f.transactionId,
        ...overrides
    });
}

test('Normalizes MANUAL Cash In', () => {
    const input = command();

    const result =
        normalizeCashInPostingCommand(input);

    assert.equal(result.origin, 'MANUAL');
    assert.equal(result.amount, 1000);
    assert.equal(result.description, 'Penjualan toko');
    assert.ok(result.accountId.equals(input.accountId));
});

test('Normalizes AUTO Cash In', () => {
    const result = normalizeCashInPostingCommand(
        command({ origin: 'AUTO' })
    );

    assert.equal(result.origin, 'AUTO');
});

test('Normalizes uppercase UUID and trims description', () => {
    const key = randomUUID();

    const result = normalizeCashInPostingCommand(
        command({
            idempotencyKey: key.toUpperCase(),
            description: '  Penerimaan harian  '
        })
    );

    assert.equal(result.idempotencyKey, key);
    assert.equal(
        result.description,
        'Penerimaan harian'
    );
});

test('Preserves backdated effective transaction date', () => {
    const date = new Date(
        '2026-08-01T00:00:00.000Z'
    );

    const result = normalizeCashInPostingCommand(
        command({ transactionAt: date })
    );

    assert.equal(
        result.transactionAt.toISOString(),
        date.toISOString()
    );

    assert.notStrictEqual(
        result.transactionAt,
        date
    );
});

test('Rejects non-plain Cash In input', () => {
    for (const input of [
        null,
        undefined,
        [],
        'CASH_IN',
        new Date()
    ]) {
        assert.throws(
            () => normalizeCashInPostingCommand(input),
            CashInPostingValidationError
        );
    }
});

test('Rejects forged posting and allocation fields', () => {
    const fields = [
        'actorId',
        'createdBy',
        'transactionId',
        'transactionNo',
        'postedAt',
        'createdAt',
        'status',
        'balance',
        'balanceAfter',
        'policyId',
        'policyVersion',
        'allocationMovements',
        'allocations',
        'shares',
        '_id'
    ];

    for (const field of fields) {
        assert.throws(
            () => normalizeCashInPostingCommand(
                command({
                    [field]: 'FORGED'
                })
            ),
            CashInPostingValidationError
        );
    }
});

test('Rejects invalid Physical Account IDs', () => {
    for (const accountId of [
        null,
        '507f1f77bcf86cd799439011',
        {},
        100
    ]) {
        assert.throws(
            () => normalizeCashInPostingCommand(
                command({ accountId })
            ),
            CashInPostingValidationError
        );
    }
});

test('Rejects invalid Cash In amounts', () => {
    for (const amount of [
        0,
        -1,
        1.5,
        '1000',
        null,
        NaN,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        assert.throws(
            () => normalizeCashInPostingCommand(
                command({ amount })
            ),
            CashInPostingValidationError
        );
    }
});

test('Rejects unknown Cash In origins', () => {
    for (const origin of [
        null,
        undefined,
        'IMPORT',
        'BOOK_TRANSFER',
        'manual'
    ]) {
        assert.throws(
            () => normalizeCashInPostingCommand(
                command({ origin })
            ),
            CashInPostingValidationError
        );
    }
});

test('Rejects invalid transactionAt', () => {
    for (const transactionAt of [
        null,
        '2026-11-01',
        new Date('invalid'),
        123
    ]) {
        assert.throws(
            () => normalizeCashInPostingCommand(
                command({ transactionAt })
            ),
            CashInPostingValidationError
        );
    }
});

test('Rejects invalid idempotency keys', () => {
    for (const idempotencyKey of [
        null,
        '',
        'random-key',
        '00000000-0000-1000-8000-000000000000',
        '00000000-0000-4000-1000-000000000000'
    ]) {
        assert.throws(
            () => normalizeCashInPostingCommand(
                command({ idempotencyKey })
            ),
            CashInPostingValidationError
        );
    }
});

test('Normalizes optional descriptions and rejects invalid ones', () => {
    assert.equal(
        normalizeCashInPostingCommand(
            command({ description: null })
        ).description,
        null
    );

    assert.equal(
        normalizeCashInPostingCommand(
            command({ description: '   ' })
        ).description,
        null
    );

    for (const description of [
        123,
        {},
        'A'.repeat(501)
    ]) {
        assert.throws(
            () => normalizeCashInPostingCommand(
                command({ description })
            ),
            CashInPostingValidationError
        );
    }
});

test('Builds Cash In movement plan using immutable policy', () => {
    const f = fixture();
    const plan = createPlan(f);

    assert.equal(
        plan.transactionType,
        TRANSACTION_TYPE.CASH_IN
    );

    assert.equal(plan.origin, 'MANUAL');
    assert.equal(plan.amount, 1000);
    assert.equal(plan.policyVersion, 1);

    assert.ok(
        plan.policyId.equals(f.policy._id)
    );

    assert.equal(
        plan.allocationMovements.length,
        2
    );

    assert.equal(
        plan.allocationMovements.reduce(
            (total, row) => total + row.amount,
            0
        ),
        1000
    );

    for (const row of plan.allocationMovements) {
        assert.equal(
            row.transactionType,
            TRANSACTION_TYPE.CASH_IN
        );

        assert.equal(
            row.direction,
            LEDGER_DIRECTION.IN
        );

        assert.ok(
            row.transactionId.equals(
                f.transactionId
            )
        );
    }
});

test('AUTO and MANUAL share the same allocation policy', () => {
    const f = fixture();

    const manual = createPlan(f);

    const auto = createPlan(f, {
        command: {
            ...f.input,
            origin: 'AUTO'
        }
    });

    assert.equal(manual.policyVersion, 1);
    assert.equal(auto.policyVersion, 1);

    assert.deepEqual(
        auto.allocationMovements,
        manual.allocationMovements
    );
});

test('Zero Rupiah LEAF does not create a ledger movement', () => {
    const f = fixture();

    const plan = createPlan(f, {
        distribution: [
            {
                allocationId: f.firstId,
                amount: 1000
            },
            {
                allocationId: f.secondId,
                amount: 0
            }
        ]
    });

    assert.equal(
        plan.allocationMovements.length,
        1
    );

    assert.equal(
        plan.allocationMovements[0].amount,
        1000
    );

    assert.equal(
        plan.allocationMovements[0].entryNo,
        1
    );
});

test('Movement order is deterministic by allocation ID', () => {
    const f = fixture();

    const forward = createPlan(f);

    const reversed = createPlan(f, {
        distribution: [...f.distribution].reverse()
    });

    assert.deepEqual(
        forward.allocationMovements,
        reversed.allocationMovements
    );

    assert.deepEqual(
        forward.allocationMovements.map(
            (row) => row.entryNo
        ),
        [1, 2]
    );
});

test('Rejects malformed policy ID and version', () => {
    const f = fixture();

    const invalidPolicies = [
        {
            ...f.policy,
            _id: 'INVALID'
        },
        {
            ...f.policy,
            version: 0
        },
        {
            ...f.policy,
            version: 1.5
        },
        {
            ...f.policy,
            entries: null
        }
    ];

    for (const policy of invalidPolicies) {
        assert.throws(
            () => createPlan(f, { policy }),
            CashInPostingConflictError
        );
    }
});

test('Rejects policy with duplicate or missing LEAFs', () => {
    const f = fixture();

    assert.throws(
        () => createPlan(f, {
            policy: {
                ...f.policy,
                entries: [
                    ...f.policy.entries,
                    f.policy.entries[1]
                ]
            }
        }),
        CashInPostingConflictError
    );

    assert.throws(
        () => createPlan(f, {
            policy: {
                ...f.policy,
                entries: [
                    f.policy.entries[0]
                ]
            }
        }),
        CashInPostingConflictError
    );
});

test('Rejects malformed distribution rows', () => {
    const f = fixture();

    for (const distribution of [
        null,
        {},
        [null],
        ['INVALID']
    ]) {
        assert.throws(
            () => createPlan(f, { distribution }),
            CashInPostingValidationError
        );
    }
});

test('Rejects forged distribution fields', () => {
    const f = fixture();

    assert.throws(
        () => createPlan(f, {
            distribution: [
                {
                    ...f.distribution[0],
                    balanceAfter: 999999
                },
                f.distribution[1]
            ]
        }),
        CashInPostingValidationError
    );
});

test('Rejects duplicate, unknown and missing LEAF destinations', () => {
    const f = fixture();

    assert.throws(
        () => createPlan(f, {
            distribution: [
                f.distribution[0],
                f.distribution[0],
                f.distribution[1]
            ]
        }),
        CashInPostingConflictError
    );

    assert.throws(
        () => createPlan(f, {
            distribution: [
                f.distribution[0],
                {
                    allocationId: new ObjectId(),
                    amount: 400
                }
            ]
        }),
        CashInPostingConflictError
    );

    assert.throws(
        () => createPlan(f, {
            distribution: [
                f.distribution[0]
            ]
        }),
        CashInPostingConflictError
    );
});

test('Rejects allocation totals different from Cash In amount', () => {
    const f = fixture();

    assert.throws(
        () => createPlan(f, {
            distribution: [
                {
                    allocationId: f.firstId,
                    amount: 600
                },
                {
                    allocationId: f.secondId,
                    amount: 399
                }
            ]
        }),
        CashInPostingConflictError
    );

    assert.throws(
        () => createPlan(f, {
            distribution: [
                {
                    allocationId: f.firstId,
                    amount: Number.MAX_SAFE_INTEGER
                },
                {
                    allocationId: f.secondId,
                    amount: 1
                }
            ]
        }),
        CashInPostingConflictError
    );
});

test('Rejects negative, fractional and unsafe distribution amounts', () => {
    const f = fixture();

    for (const amount of [
        -1,
        1.5,
        '100',
        NaN,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        assert.throws(
            () => createPlan(f, {
                distribution: [
                    {
                        allocationId: f.firstId,
                        amount
                    },
                    f.distribution[1]
                ]
            }),
            CashInPostingValidationError
        );
    }
});

test('Rejects invalid posting transaction ID', () => {
    const f = fixture();

    assert.throws(
        () => createPlan(f, {
            transactionId: 'INVALID'
        }),
        CashInPostingValidationError
    );
});

test('Posting plan does not mutate command, policy or distribution', () => {
    const f = fixture();

    const originalDate =
        f.input.transactionAt.getTime();

    const originalFirstAmount =
        f.distribution[0].amount;

    const originalPolicyVersion =
        f.policy.version;

    const plan = createPlan(f);

    assert.equal(
        f.input.transactionAt.getTime(),
        originalDate
    );

    assert.equal(
        f.distribution[0].amount,
        originalFirstAmount
    );

    assert.equal(
        f.policy.version,
        originalPolicyVersion
    );

    assert.notStrictEqual(
        plan.transactionAt,
        f.input.transactionAt
    );
});
