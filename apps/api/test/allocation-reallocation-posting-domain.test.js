
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';

import {
    TRANSACTION_TYPE,
    LEDGER_DIRECTION
} from '@zhr-finance/contracts';

import {
    normalizeAllocationBalanceMovement
} from '../src/modules/allocations/allocation-balance-domain.js';

import {
    AllocationReallocationPostingValidationError,
    normalizeAllocationReallocationPostingCommand,
    fingerprintAllocationReallocationCommand,
    createAllocationReallocationPostingPlan
} from '../src/modules/transactions/allocation-reallocation-posting-domain.js';

function command(overrides = {}) {
    return {
        sourceAllocationId: new ObjectId(),
        destinationAllocationId: new ObjectId(),
        amount: 150000,
        transactionAt:
            new Date('2026-11-07T03:00:00.000Z'),
        idempotencyKey: randomUUID(),
        description: 'Penyesuaian dana operasional',
        ...overrides
    };
}

function fixture() {
    return {
        command: command(),
        transactionId: new ObjectId()
    };
}

function createPlan(f, overrides = {}) {
    return createAllocationReallocationPostingPlan({
        command: f.command,
        transactionId: f.transactionId,
        ...overrides
    });
}

function fingerprint(input) {
    return fingerprintAllocationReallocationCommand(
        input
    );
}

// 01
test('Normalizes an Allocation Reallocation command', () => {
    const input = command();

    const result =
        normalizeAllocationReallocationPostingCommand(
            input
        );

    assert.ok(
        result.sourceAllocationId.equals(
            input.sourceAllocationId
        )
    );

    assert.ok(
        result.destinationAllocationId.equals(
            input.destinationAllocationId
        )
    );

    assert.equal(result.amount, 150000);

    assert.equal(
        result.description,
        'Penyesuaian dana operasional'
    );
});

// 02
test('Accepts omitted and null descriptions', () => {
    const input = command();

    delete input.description;

    const first =
        normalizeAllocationReallocationPostingCommand(
            input
        );

    const second =
        normalizeAllocationReallocationPostingCommand(
            command({ description: null })
        );

    assert.equal(first.description, null);
    assert.equal(second.description, null);
});

// 03
test('Trims description and normalizes whitespace-only text', () => {
    const first =
        normalizeAllocationReallocationPostingCommand(
            command({
                description: '  Transfer dana cadangan  '
            })
        );

    const second =
        normalizeAllocationReallocationPostingCommand(
            command({
                description: '   '
            })
        );

    assert.equal(
        first.description,
        'Transfer dana cadangan'
    );

    assert.equal(second.description, null);
});

// 04
test('Normalizes uppercase UUID v4', () => {
    const key = randomUUID();

    const result =
        normalizeAllocationReallocationPostingCommand(
            command({
                idempotencyKey: key.toUpperCase()
            })
        );

    assert.equal(result.idempotencyKey, key);
});

// 05
test('Preserves and clones the effective transaction date', () => {
    const input = command({
        transactionAt:
            new Date('2026-08-01T00:00:00.000Z')
    });

    const result =
        normalizeAllocationReallocationPostingCommand(
            input
        );

    assert.equal(
        result.transactionAt.toISOString(),
        input.transactionAt.toISOString()
    );

    assert.notStrictEqual(
        result.transactionAt,
        input.transactionAt
    );
});

// 06
test('Rejects non-plain Reallocation commands', () => {
    const inputs = [
        null,
        undefined,
        [],
        'ALLOCATION_REALLOCATION',
        150000,
        new Date(),
        Object.create(null),
        new (class InvalidCommand {})()
    ];

    for (const input of inputs) {
        assert.throws(
            () =>
                normalizeAllocationReallocationPostingCommand(
                    input
                ),
            AllocationReallocationPostingValidationError
        );
    }
});

// 07
test('Rejects forged financial and control fields', () => {
    const fields = [
        '_id',
        'actorId',
        'createdBy',
        'postedBy',
        'transactionId',
        'transactionNo',
        'transactionType',
        'status',
        'postedAt',
        'createdAt',
        'balance',
        'balanceBefore',
        'balanceAfter',
        'sequence',
        'entryNo',
        'policyId',
        'policyVersion',
        'allocationMovements',
        'physicalMovement',
        'physicalLedgerEntry',
        'accountId',
        'origin'
    ];

    for (const field of fields) {
        assert.throws(
            () =>
                normalizeAllocationReallocationPostingCommand(
                    command({
                        [field]: 'FORGED'
                    })
                ),
            AllocationReallocationPostingValidationError
        );
    }
});

// 08
test('Rejects invalid source Allocation IDs', () => {
    const values = [
        null,
        undefined,
        '507f1f77bcf86cd799439011',
        {},
        123
    ];

    for (const sourceAllocationId of values) {
        assert.throws(
            () =>
                normalizeAllocationReallocationPostingCommand(
                    command({
                        sourceAllocationId
                    })
                ),
            AllocationReallocationPostingValidationError
        );
    }
});

// 09
test('Rejects invalid destination Allocation IDs', () => {
    const values = [
        null,
        undefined,
        '507f1f77bcf86cd799439011',
        {},
        123
    ];

    for (const destinationAllocationId of values) {
        assert.throws(
            () =>
                normalizeAllocationReallocationPostingCommand(
                    command({
                        destinationAllocationId
                    })
                ),
            AllocationReallocationPostingValidationError
        );
    }
});

// 10
test('Rejects reallocation to the same Allocation', () => {
    const input = command();

    assert.throws(
        () =>
            normalizeAllocationReallocationPostingCommand({
                ...input,
                destinationAllocationId:
                    new ObjectId(
                        input.sourceAllocationId
                            .toHexString()
                    )
            }),
        AllocationReallocationPostingValidationError
    );
});

// 11
test('Rejects invalid Rupiah amounts', () => {
    const amounts = [
        0,
        -1,
        1.5,
        '150000',
        null,
        undefined,
        NaN,
        Infinity,
        -Infinity,
        Number.MAX_SAFE_INTEGER + 1
    ];

    for (const amount of amounts) {
        assert.throws(
            () =>
                normalizeAllocationReallocationPostingCommand(
                    command({ amount })
                ),
            AllocationReallocationPostingValidationError
        );
    }
});

// 12
test('Accepts MAX_SAFE_INTEGER at domain level', () => {
    const result =
        normalizeAllocationReallocationPostingCommand(
            command({
                amount: Number.MAX_SAFE_INTEGER
            })
        );

    assert.equal(
        result.amount,
        Number.MAX_SAFE_INTEGER
    );
});

// 13
test('Rejects invalid effective transaction dates', () => {
    const values = [
        null,
        undefined,
        '2026-11-07',
        123,
        new Date('invalid')
    ];

    for (const transactionAt of values) {
        assert.throws(
            () =>
                normalizeAllocationReallocationPostingCommand(
                    command({
                        transactionAt
                    })
                ),
            AllocationReallocationPostingValidationError
        );
    }
});

// 14
test('Rejects invalid idempotency keys', () => {
    const values = [
        null,
        undefined,
        '',
        'not-a-uuid',
        '00000000-0000-1000-8000-000000000000',
        '00000000-0000-4000-1000-000000000000'
    ];

    for (const idempotencyKey of values) {
        assert.throws(
            () =>
                normalizeAllocationReallocationPostingCommand(
                    command({
                        idempotencyKey
                    })
                ),
            AllocationReallocationPostingValidationError
        );
    }
});

// 15
test('Rejects invalid descriptions', () => {
    const values = [
        123,
        {},
        [],
        'A'.repeat(501)
    ];

    for (const description of values) {
        assert.throws(
            () =>
                normalizeAllocationReallocationPostingCommand(
                    command({ description })
                ),
            AllocationReallocationPostingValidationError
        );
    }
});

// 16
test('Reallocation fingerprint is deterministic SHA-256', () => {
    const input = command();

    const first = fingerprint(input);
    const second = fingerprint(input);

    assert.equal(first, second);
    assert.match(first, /^[0-9a-f]{64}$/);
});

// 17
test('Idempotency key is excluded from request fingerprint', () => {
    const input = command();

    assert.equal(
        fingerprint(input),
        fingerprint({
            ...input,
            idempotencyKey: randomUUID()
        })
    );
});

// 18
test('Equivalent normalized descriptions produce the same fingerprint', () => {
    const input = command({
        description: '  Transfer dana  '
    });

    assert.equal(
        fingerprint(input),
        fingerprint({
            ...input,
            description: 'Transfer dana'
        })
    );
});

// 19
test('Changing source Allocation changes fingerprint', () => {
    const input = command();

    assert.notEqual(
        fingerprint(input),
        fingerprint({
            ...input,
            sourceAllocationId: new ObjectId()
        })
    );
});

// 20
test('Changing destination Allocation changes fingerprint', () => {
    const input = command();

    assert.notEqual(
        fingerprint(input),
        fingerprint({
            ...input,
            destinationAllocationId: new ObjectId()
        })
    );
});

// 21
test('Changing amount changes fingerprint', () => {
    const input = command();

    assert.notEqual(
        fingerprint(input),
        fingerprint({
            ...input,
            amount: input.amount + 1
        })
    );
});

// 22
test('Changing transaction date changes fingerprint', () => {
    const input = command();

    assert.notEqual(
        fingerprint(input),
        fingerprint({
            ...input,
            transactionAt:
                new Date('2026-11-08T03:00:00.000Z')
        })
    );
});

// 23
test('Changing description changes fingerprint', () => {
    const input = command();

    assert.notEqual(
        fingerprint(input),
        fingerprint({
            ...input,
            description: 'Transfer dana lainnya'
        })
    );
});

// 24
test('Fingerprint rejects invalid Reallocation commands', () => {
    assert.throws(
        () => fingerprint(
            command({ amount: -100 })
        ),
        AllocationReallocationPostingValidationError
    );
});

// 25
test('Posting plan includes trusted transaction metadata', () => {
    const f = fixture();
    const plan = createPlan(f);

    assert.equal(
        plan.transactionType,
        TRANSACTION_TYPE.ALLOCATION_REALLOCATION
    );

    assert.equal(
        plan.transactionType,
        'ALLOCATION_REALLOCATION'
    );

    assert.equal(plan.amount, 150000);

    assert.ok(
        plan.transactionId.equals(f.transactionId)
    );

    assert.ok(
        plan.sourceAllocationId.equals(
            f.command.sourceAllocationId
        )
    );

    assert.ok(
        plan.destinationAllocationId.equals(
            f.command.destinationAllocationId
        )
    );

    assert.equal(
        plan.requestHash,
        fingerprint(f.command)
    );
});

// 26
test('First movement debits source Allocation LEAF', () => {
    const f = fixture();
    const plan = createPlan(f);

    assert.deepEqual(
        plan.allocationMovements[0],
        {
            allocationId:
                f.command.sourceAllocationId,
            transactionId:
                f.transactionId,
            transactionType:
                TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
            entryNo: 1,
            direction: LEDGER_DIRECTION.OUT,
            amount: 150000
        }
    );
});

// 27
test('Second movement credits destination Allocation LEAF', () => {
    const f = fixture();
    const plan = createPlan(f);

    assert.deepEqual(
        plan.allocationMovements[1],
        {
            allocationId:
                f.command.destinationAllocationId,
            transactionId:
                f.transactionId,
            transactionType:
                TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
            entryNo: 2,
            direction: LEDGER_DIRECTION.IN,
            amount: 150000
        }
    );
});

// 28
test('Both movements conserve exactly the same Rupiah', () => {
    const plan = createPlan(fixture());

    assert.equal(
        plan.allocationMovements.length,
        2
    );

    const debit = plan.allocationMovements[0];
    const credit = plan.allocationMovements[1];

    assert.equal(debit.amount, credit.amount);

    const netChange =
        -debit.amount + credit.amount;

    assert.equal(netChange, 0);
});

// 29
test('Both movements follow locked Allocation Balance contract', () => {
    const plan = createPlan(fixture());

    const debit =
        normalizeAllocationBalanceMovement(
            plan.allocationMovements[0]
        );

    const credit =
        normalizeAllocationBalanceMovement(
            plan.allocationMovements[1]
        );

    assert.equal(
        debit.transactionType,
        TRANSACTION_TYPE.ALLOCATION_REALLOCATION
    );

    assert.equal(
        credit.transactionType,
        TRANSACTION_TYPE.ALLOCATION_REALLOCATION
    );

    assert.equal(
        debit.direction,
        LEDGER_DIRECTION.OUT
    );

    assert.equal(
        credit.direction,
        LEDGER_DIRECTION.IN
    );

    assert.equal(debit.entryNo, 1);
    assert.equal(credit.entryNo, 2);

    assert.equal(
        debit.amount,
        credit.amount
    );
});

// 30
test('Reallocation plan does not contain Physical Account writes', () => {
    const plan = createPlan(fixture());

    assert.equal(
        Object.hasOwn(plan, 'accountId'),
        false
    );

    assert.equal(
        Object.hasOwn(plan, 'physicalMovement'),
        false
    );

    assert.equal(
        Object.hasOwn(plan, 'physicalLedgerEntry'),
        false
    );

    assert.equal(
        Object.hasOwn(plan, 'policyId'),
        false
    );

    assert.equal(
        Object.hasOwn(plan, 'policyVersion'),
        false
    );
});

// 31
test('Posting plan does not mutate the source command', () => {
    const f = fixture();

    const originalDate =
        f.command.transactionAt.getTime();

    const originalAmount =
        f.command.amount;

    const originalSource =
        f.command.sourceAllocationId.toHexString();

    const originalDestination =
        f.command.destinationAllocationId.toHexString();

    const plan = createPlan(f);

    assert.equal(
        f.command.transactionAt.getTime(),
        originalDate
    );

    assert.equal(
        f.command.amount,
        originalAmount
    );

    assert.equal(
        f.command.sourceAllocationId.toHexString(),
        originalSource
    );

    assert.equal(
        f.command.destinationAllocationId.toHexString(),
        originalDestination
    );

    assert.notStrictEqual(
        plan.transactionAt,
        f.command.transactionAt
    );

    assert.notStrictEqual(
        plan.allocationMovements,
        f.command
    );
});

// 32
test('Posting plan rejects invalid transaction IDs', () => {
    const f = fixture();

    const ids = [
        null,
        undefined,
        '507f1f77bcf86cd799439011',
        {}
    ];

    for (const transactionId of ids) {
        assert.throws(
            () => createPlan(f, {
                transactionId
            }),
            AllocationReallocationPostingValidationError
        );
    }
});

// 33
test('Posting plan rejects invalid commands', () => {
    const f = fixture();

    assert.throws(
        () => createPlan(f, {
            command: {
                ...f.command,
                amount: 0
            }
        }),
        AllocationReallocationPostingValidationError
    );
});

// 34
test('Client cannot choose policy or inject ledger movements', () => {
    const f = fixture();

    const forgedPayloads = [
        {
            ...f.command,
            policyId: new ObjectId()
        },
        {
            ...f.command,
            allocationMovements: [
                {
                    direction: 'IN',
                    amount: 999999
                }
            ]
        },
        {
            ...f.command,
            balanceAfter: 999999
        }
    ];

    for (const payload of forgedPayloads) {
        assert.throws(
            () => createPlan(f, {
                command: payload
            }),
            AllocationReallocationPostingValidationError
        );
    }
});
