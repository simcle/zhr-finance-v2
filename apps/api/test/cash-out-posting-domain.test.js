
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
    normalizeLedgerEntry
} from '../src/modules/ledger/ledger-domain.js';

import {
    CashOutPostingValidationError,
    normalizeCashOutPostingCommand,
    fingerprintCashOutCommand,
    createCashOutPostingPlan
} from '../src/modules/transactions/cash-out-posting-domain.js';

function command(overrides = {}) {
    return {
        accountId: new ObjectId(),
        allocationId: new ObjectId(),
        amount: 1000,
        transactionAt:
            new Date('2026-11-07T03:00:00.000Z'),
        idempotencyKey: randomUUID(),
        description: 'Biaya operasional toko',
        ...overrides
    };
}

function fixture() {
    return {
        input: command(),
        transactionId: new ObjectId()
    };
}

function createPlan(f, overrides = {}) {
    return createCashOutPostingPlan({
        command: f.input,
        transactionId: f.transactionId,
        ...overrides
    });
}

test('Normalizes a valid Cash Out command', () => {
    const input = command();

    const result =
        normalizeCashOutPostingCommand(input);

    assert.ok(
        result.accountId.equals(input.accountId)
    );

    assert.ok(
        result.allocationId.equals(input.allocationId)
    );

    assert.equal(result.amount, 1000);
    assert.equal(
        result.description,
        'Biaya operasional toko'
    );
});

test('Accepts omitted or null description', () => {
    const input = command();

    delete input.description;

    const first =
        normalizeCashOutPostingCommand(input);

    const second =
        normalizeCashOutPostingCommand(
            command({ description: null })
        );

    assert.equal(first.description, null);
    assert.equal(second.description, null);
});

test('Trims description and normalizes empty text', () => {
    const first =
        normalizeCashOutPostingCommand(
            command({
                description: '  Pembelian ATK  '
            })
        );

    const second =
        normalizeCashOutPostingCommand(
            command({
                description: '   '
            })
        );

    assert.equal(
        first.description,
        'Pembelian ATK'
    );

    assert.equal(second.description, null);
});

test('Normalizes uppercase UUID v4', () => {
    const key = randomUUID();

    const result =
        normalizeCashOutPostingCommand(
            command({
                idempotencyKey: key.toUpperCase()
            })
        );

    assert.equal(
        result.idempotencyKey,
        key
    );
});

test('Preserves and clones effective transaction date', () => {
    const input = command({
        transactionAt:
            new Date('2026-08-01T00:00:00.000Z')
    });

    const result =
        normalizeCashOutPostingCommand(input);

    assert.equal(
        result.transactionAt.toISOString(),
        input.transactionAt.toISOString()
    );

    assert.notStrictEqual(
        result.transactionAt,
        input.transactionAt
    );
});

test('Rejects non-plain Cash Out commands', () => {
    for (const value of [
        null,
        undefined,
        [],
        'CASH_OUT',
        1000,
        new Date(),
        Object.create(null),
        new (class CashOutInput {})()
    ]) {
        assert.throws(
            () => normalizeCashOutPostingCommand(value),
            CashOutPostingValidationError
        );
    }
});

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
        'allocations',
        'allocationMovements',
        'physicalMovement',
        'physicalLedgerEntry',
        'origin'
    ];

    for (const field of fields) {
        assert.throws(
            () => normalizeCashOutPostingCommand(
                command({
                    [field]: 'FORGED'
                })
            ),
            CashOutPostingValidationError
        );
    }
});

test('Rejects invalid Physical Account IDs', () => {
    for (const accountId of [
        null,
        undefined,
        '507f1f77bcf86cd799439011',
        {},
        123
    ]) {
        assert.throws(
            () => normalizeCashOutPostingCommand(
                command({ accountId })
            ),
            CashOutPostingValidationError
        );
    }
});

test('Rejects invalid Allocation IDs', () => {
    for (const allocationId of [
        null,
        undefined,
        '507f1f77bcf86cd799439011',
        {},
        123
    ]) {
        assert.throws(
            () => normalizeCashOutPostingCommand(
                command({ allocationId })
            ),
            CashOutPostingValidationError
        );
    }
});

test('Rejects invalid Rupiah amounts', () => {
    const amounts = [
        0,
        -1,
        1.5,
        '1000',
        null,
        undefined,
        NaN,
        Infinity,
        -Infinity,
        Number.MAX_SAFE_INTEGER + 1
    ];

    for (const amount of amounts) {
        assert.throws(
            () => normalizeCashOutPostingCommand(
                command({ amount })
            ),
            CashOutPostingValidationError
        );
    }
});

test('Accepts maximum safe integer amount at domain level', () => {
    const result =
        normalizeCashOutPostingCommand(
            command({
                amount: Number.MAX_SAFE_INTEGER
            })
        );

    assert.equal(
        result.amount,
        Number.MAX_SAFE_INTEGER
    );
});

test('Rejects invalid effective transaction dates', () => {
    for (const transactionAt of [
        null,
        undefined,
        '2026-11-07',
        123,
        new Date('invalid')
    ]) {
        assert.throws(
            () => normalizeCashOutPostingCommand(
                command({ transactionAt })
            ),
            CashOutPostingValidationError
        );
    }
});

test('Rejects invalid idempotency keys', () => {
    const keys = [
        null,
        undefined,
        '',
        'random-key',
        '00000000-0000-1000-8000-000000000000',
        '00000000-0000-4000-1000-000000000000'
    ];

    for (const idempotencyKey of keys) {
        assert.throws(
            () => normalizeCashOutPostingCommand(
                command({ idempotencyKey })
            ),
            CashOutPostingValidationError
        );
    }
});

test('Rejects invalid descriptions', () => {
    const descriptions = [
        123,
        {},
        [],
        'A'.repeat(501)
    ];

    for (const description of descriptions) {
        assert.throws(
            () => normalizeCashOutPostingCommand(
                command({ description })
            ),
            CashOutPostingValidationError
        );
    }
});

test('Cash Out fingerprint is deterministic', () => {
    const input = command();

    const first = fingerprintCashOutCommand(input);
    const second = fingerprintCashOutCommand(input);

    assert.equal(first, second);
    assert.match(first, /^[0-9a-f]{64}$/);
});

test('Idempotency key does not change request fingerprint', () => {
    const input = command();

    const first = fingerprintCashOutCommand(input);

    const second = fingerprintCashOutCommand({
        ...input,
        idempotencyKey: randomUUID()
    });

    assert.equal(first, second);
});

test('Equivalent normalized descriptions have the same fingerprint', () => {
    const input = command({
        description: '  Biaya toko  '
    });

    const first = fingerprintCashOutCommand(input);

    const second = fingerprintCashOutCommand({
        ...input,
        description: 'Biaya toko'
    });

    assert.equal(first, second);
});

test('Changing Physical Account changes fingerprint', () => {
    const input = command();

    assert.notEqual(
        fingerprintCashOutCommand(input),
        fingerprintCashOutCommand({
            ...input,
            accountId: new ObjectId()
        })
    );
});

test('Changing Allocation LEAF changes fingerprint', () => {
    const input = command();

    assert.notEqual(
        fingerprintCashOutCommand(input),
        fingerprintCashOutCommand({
            ...input,
            allocationId: new ObjectId()
        })
    );
});

test('Changing amount changes fingerprint', () => {
    const input = command();

    assert.notEqual(
        fingerprintCashOutCommand(input),
        fingerprintCashOutCommand({
            ...input,
            amount: 1001
        })
    );
});

test('Changing effective date changes fingerprint', () => {
    const input = command();

    assert.notEqual(
        fingerprintCashOutCommand(input),
        fingerprintCashOutCommand({
            ...input,
            transactionAt:
                new Date('2026-11-08T03:00:00.000Z')
        })
    );
});

test('Changing description changes fingerprint', () => {
    const input = command();

    assert.notEqual(
        fingerprintCashOutCommand(input),
        fingerprintCashOutCommand({
            ...input,
            description: 'Pengeluaran lain'
        })
    );
});

test('Fingerprint rejects invalid Cash Out payload', () => {
    assert.throws(
        () => fingerprintCashOutCommand(
            command({
                amount: -100
            })
        ),
        CashOutPostingValidationError
    );
});

test('Builds Cash Out posting plan for two debit guards', () => {
    const f = fixture();
    const plan = createPlan(f);

    assert.equal(
        plan.transactionType,
        TRANSACTION_TYPE.CASH_OUT
    );

    assert.equal(plan.amount, 1000);

    assert.ok(
        plan.transactionId.equals(f.transactionId)
    );

    assert.ok(
        plan.accountId.equals(f.input.accountId)
    );

    assert.ok(
        plan.allocationId.equals(
            f.input.allocationId
        )
    );

    assert.deepEqual(
        plan.physicalMovement,
        {
            accountId: f.input.accountId,
            direction: LEDGER_DIRECTION.OUT,
            amount: 1000
        }
    );

    assert.deepEqual(
        plan.allocationMovement,
        {
            allocationId: f.input.allocationId,
            transactionId: f.transactionId,
            transactionType:
                TRANSACTION_TYPE.CASH_OUT,
            entryNo: 1,
            direction: LEDGER_DIRECTION.OUT,
            amount: 1000
        }
    );
});

test('Physical ledger entry follows the locked ledger contract', () => {
    const f = fixture();
    const plan = createPlan(f);

    const normalized = normalizeLedgerEntry({
        ...plan.physicalLedgerEntry,
        sequence: 1,
        balanceBefore: 1000,
        balanceAfter: 0
    });

    assert.equal(
        normalized.direction,
        LEDGER_DIRECTION.OUT
    );

    assert.equal(normalized.amount, 1000);
    assert.equal(normalized.entryNo, 1);
    assert.equal(normalized.balanceAfter, 0);
});

test('Allocation movement follows locked balance contract', () => {
    const f = fixture();
    const plan = createPlan(f);

    const normalized =
        normalizeAllocationBalanceMovement(
            plan.allocationMovement
        );

    assert.equal(
        normalized.transactionType,
        TRANSACTION_TYPE.CASH_OUT
    );

    assert.equal(
        normalized.direction,
        LEDGER_DIRECTION.OUT
    );

    assert.equal(normalized.amount, 1000);
    assert.equal(normalized.entryNo, 1);
});

test('Both debit movements conserve the same transaction amount', () => {
    const f = fixture();
    const plan = createPlan(f);

    assert.equal(
        plan.physicalMovement.amount,
        plan.amount
    );

    assert.equal(
        plan.physicalLedgerEntry.amount,
        plan.amount
    );

    assert.equal(
        plan.allocationMovement.amount,
        plan.amount
    );

    assert.equal(
        plan.physicalLedgerEntry.entryNo,
        1
    );

    assert.equal(
        plan.allocationMovement.entryNo,
        1
    );
});

test('Posting plan exposes the canonical request fingerprint', () => {
    const f = fixture();
    const plan = createPlan(f);

    assert.equal(
        plan.requestHash,
        fingerprintCashOutCommand(f.input)
    );

    assert.equal(
        plan.idempotencyKey,
        f.input.idempotencyKey
    );
});

test('Posting plan does not mutate its source command', () => {
    const f = fixture();

    const initialDate =
        f.input.transactionAt.getTime();

    const initialAmount = f.input.amount;

    const plan = createPlan(f);

    assert.equal(
        f.input.transactionAt.getTime(),
        initialDate
    );

    assert.equal(
        f.input.amount,
        initialAmount
    );

    assert.notStrictEqual(
        plan.transactionAt,
        f.input.transactionAt
    );

    assert.notStrictEqual(
        plan.physicalMovement,
        f.input
    );
});

test('Rejects invalid posting transaction IDs', () => {
    const f = fixture();

    for (const transactionId of [
        null,
        undefined,
        '507f1f77bcf86cd799439011',
        {}
    ]) {
        assert.throws(
            () => createPlan(f, {
                transactionId
            }),
            CashOutPostingValidationError
        );
    }
});

test('Rejects invalid commands when building a posting plan', () => {
    const f = fixture();

    assert.throws(
        () => createPlan(f, {
            command: {
                ...f.input,
                amount: 0
            }
        }),
        CashOutPostingValidationError
    );
});

test('Cash Out cannot select an allocation policy directly', () => {
    const f = fixture();

    assert.throws(
        () => createPlan(f, {
            command: {
                ...f.input,
                policyId: new ObjectId()
            }
        }),
        CashOutPostingValidationError
    );
});
