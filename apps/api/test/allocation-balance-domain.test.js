
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';

import {
    ALLOCATION_STATUS,
    LEDGER_DIRECTION,
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    AllocationBalanceValidationError,
    AllocationBalanceConflictError,
    AllocationInsufficientBalanceError,
    normalizeAllocationBalanceMovement,
    applyAllocationBalanceMovement,
    deriveAllocationBalanceHierarchy
} from '../src/modules/allocations/allocation-balance-domain.js';

function movement(overrides = {}) {
    return {
        allocationId: new ObjectId(),
        transactionId: new ObjectId(),
        transactionType: TRANSACTION_TYPE.CASH_IN,
        entryNo: 1,
        direction: LEDGER_DIRECTION.IN,
        amount: 1000,
        ...overrides
    };
}

function leaf(allocationId, status = ALLOCATION_STATUS.ACTIVE) {
    return {
        _id: allocationId,
        nodeKind: 'LEAF',
        status
    };
}

function current(allocationId, balance, sequence = 1) {
    return {
        allocationId,
        balance,
        sequence
    };
}

function apply(input, currentBalance = null, node = null) {
    return applyAllocationBalanceMovement({
        movement: input,
        currentBalance,
        node: node ?? leaf(input.allocationId)
    });
}

function hierarchyFixture() {
    const ids = {
        root: new ObjectId(),
        operational: new ObjectId(),
        rent: new ObjectId(),
        internet: new ObjectId(),
        reserve: new ObjectId()
    };

    const rent = {
        _id: ids.rent,
        parentId: ids.operational,
        name: 'Listrik',
        nodeKind: 'LEAF',
        status: 'ACTIVE',
        children: []
    };

    const internet = {
        _id: ids.internet,
        parentId: ids.operational,
        name: 'Internet',
        nodeKind: 'LEAF',
        status: 'ACTIVE',
        children: []
    };

    const operational = {
        _id: ids.operational,
        parentId: ids.root,
        name: 'Operasional',
        nodeKind: 'GROUP',
        status: 'ACTIVE',
        children: [rent, internet]
    };

    const reserve = {
        _id: ids.reserve,
        parentId: ids.root,
        name: 'Cadangan',
        nodeKind: 'LEAF',
        status: 'ACTIVE',
        children: []
    };

    const root = {
        _id: ids.root,
        parentId: null,
        name: 'Penerimaan',
        nodeKind: 'GROUP',
        status: 'ACTIVE',
        children: [operational, reserve]
    };

    return {
        ids,
        roots: [root],
        root,
        operational,
        rent,
        internet,
        reserve
    };
}

function balance(allocationId, amount, sequence = 1) {
    return {
        allocationId,
        balance: amount,
        sequence
    };
}

test('Normalizes a CASH_IN credit', () => {
    const input = movement();

    const result = normalizeAllocationBalanceMovement(input);

    assert.deepEqual(result, input);
    assert.equal(result.direction, 'IN');
    assert.equal(result.amount, 1000);
});

test('Normalizes a CASH_OUT debit', () => {
    const input = movement({
        transactionType: TRANSACTION_TYPE.CASH_OUT,
        direction: LEDGER_DIRECTION.OUT
    });

    const result = normalizeAllocationBalanceMovement(input);

    assert.equal(result.transactionType, 'CASH_OUT');
    assert.equal(result.direction, 'OUT');
});

test('Reallocation permits IN and OUT movements', () => {
    for (const direction of [
        LEDGER_DIRECTION.IN,
        LEDGER_DIRECTION.OUT
    ]) {
        const result = normalizeAllocationBalanceMovement(
            movement({
                transactionType:
                    TRANSACTION_TYPE.ALLOCATION_REALLOCATION,
                direction
            })
        );

        assert.equal(result.direction, direction);
    }
});

test('Book Transfer cannot mutate Allocation Balance', () => {
    assert.throws(
        () => normalizeAllocationBalanceMovement(
            movement({
                transactionType:
                    TRANSACTION_TYPE.BOOK_TRANSFER
            })
        ),
        AllocationBalanceValidationError
    );
});

test('Rejects incompatible transaction directions', () => {
    const invalid = [
        movement({
            transactionType: TRANSACTION_TYPE.CASH_IN,
            direction: LEDGER_DIRECTION.OUT
        }),
        movement({
            transactionType: TRANSACTION_TYPE.CASH_OUT,
            direction: LEDGER_DIRECTION.IN
        })
    ];

    for (const input of invalid) {
        assert.throws(
            () => normalizeAllocationBalanceMovement(input),
            AllocationBalanceValidationError
        );
    }
});

test('Rejects invalid Rupiah amounts', () => {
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
            () => normalizeAllocationBalanceMovement(
                movement({ amount })
            ),
            AllocationBalanceValidationError
        );
    }
});

test('Rejects invalid allocation and transaction IDs', () => {
    for (const allocationId of [
        null,
        '507f1f77bcf86cd799439011',
        123,
        {}
    ]) {
        assert.throws(
            () => normalizeAllocationBalanceMovement(
                movement({ allocationId })
            ),
            AllocationBalanceValidationError
        );
    }

    for (const transactionId of [
        null,
        '507f1f77bcf86cd799439011',
        123,
        {}
    ]) {
        assert.throws(
            () => normalizeAllocationBalanceMovement(
                movement({ transactionId })
            ),
            AllocationBalanceValidationError
        );
    }
});

test('Rejects invalid ledger entry numbers', () => {
    for (const entryNo of [
        0,
        -1,
        1.5,
        '1',
        null,
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        assert.throws(
            () => normalizeAllocationBalanceMovement(
                movement({ entryNo })
            ),
            AllocationBalanceValidationError
        );
    }
});

test('Rejects forged financial and control fields', () => {
    for (const field of [
        'balance',
        'balanceBefore',
        'balanceAfter',
        'sequence',
        'status',
        'actorId',
        'createdBy',
        'updatedAt',
        '_id'
    ]) {
        assert.throws(
            () => normalizeAllocationBalanceMovement(
                movement({ [field]: 'FORGED' })
            ),
            AllocationBalanceValidationError
        );
    }
});

test('Rejects non-plain movement input', () => {
    for (const input of [
        null,
        [],
        new Date(),
        'CASH_IN'
    ]) {
        assert.throws(
            () => normalizeAllocationBalanceMovement(input),
            AllocationBalanceValidationError
        );
    }
});

test('First credit starts from zero at sequence one', () => {
    const input = movement({ amount: 5000 });

    const result = apply(input);

    assert.equal(result.balanceBefore, 0);
    assert.equal(result.balanceAfter, 5000);
    assert.equal(result.sequence, 1);
});

test('Explicit zero balance starts at sequence one', () => {
    const input = movement({ amount: 250 });

    const result = apply(
        input,
        current(input.allocationId, 0, 0)
    );

    assert.equal(result.balanceBefore, 0);
    assert.equal(result.balanceAfter, 250);
    assert.equal(result.sequence, 1);
});

test('Credit increases balance and sequence', () => {
    const input = movement({ amount: 2500 });

    const result = apply(
        input,
        current(input.allocationId, 10000, 3)
    );

    assert.equal(result.balanceBefore, 10000);
    assert.equal(result.balanceAfter, 12500);
    assert.equal(result.sequence, 4);
});

test('Debit decreases balance and sequence', () => {
    const input = movement({
        transactionType: TRANSACTION_TYPE.CASH_OUT,
        direction: LEDGER_DIRECTION.OUT,
        amount: 3000
    });

    const result = apply(
        input,
        current(input.allocationId, 10000, 5)
    );

    assert.equal(result.balanceBefore, 10000);
    assert.equal(result.balanceAfter, 7000);
    assert.equal(result.sequence, 6);
});

test('Debit may reduce balance exactly to zero', () => {
    const input = movement({
        transactionType: TRANSACTION_TYPE.CASH_OUT,
        direction: LEDGER_DIRECTION.OUT,
        amount: 5000
    });

    const result = apply(
        input,
        current(input.allocationId, 5000, 2)
    );

    assert.equal(result.balanceAfter, 0);
    assert.equal(result.sequence, 3);
});

test('Insufficient allocation balance is rejected', () => {
    const input = movement({
        transactionType: TRANSACTION_TYPE.CASH_OUT,
        direction: LEDGER_DIRECTION.OUT,
        amount: 5001
    });

    assert.throws(
        () => apply(
            input,
            current(input.allocationId, 5000, 2)
        ),
        AllocationInsufficientBalanceError
    );

    assert.throws(
        () => apply(input),
        AllocationInsufficientBalanceError
    );
});

test('Credit overflow is rejected', () => {
    const input = movement({
        amount: 2
    });

    assert.throws(
        () => apply(
            input,
            current(
                input.allocationId,
                Number.MAX_SAFE_INTEGER,
                1
            )
        ),
        AllocationBalanceConflictError
    );
});

test('Sequence overflow is rejected', () => {
    const input = movement();

    assert.throws(
        () => apply(
            input,
            current(
                input.allocationId,
                1000,
                Number.MAX_SAFE_INTEGER
            )
        ),
        AllocationBalanceConflictError
    );
});

test('Corrupted persisted balances are rejected', () => {
    const input = movement();

    const invalidBalances = [
        current(input.allocationId, -1, 1),
        current(input.allocationId, 1.5, 1),
        current(input.allocationId, '100', 1),
        current(input.allocationId, 100, -1),
        current(input.allocationId, 100, 1.5),
        current(input.allocationId, 100, 0),
        current(new ObjectId(), 100, 1),
        {}
    ];

    for (const existing of invalidBalances) {
        assert.throws(
            () => apply(input, existing),
            AllocationBalanceConflictError
        );
    }
});

test('Rejects GROUP, INACTIVE and ARCHIVED posting targets', () => {
    const input = movement();

    const invalidNodes = [
        {
            ...leaf(input.allocationId),
            nodeKind: 'GROUP'
        },
        leaf(
            input.allocationId,
            ALLOCATION_STATUS.INACTIVE
        ),
        leaf(
            input.allocationId,
            ALLOCATION_STATUS.ARCHIVED
        )
    ];

    for (const node of invalidNodes) {
        assert.throws(
            () => apply(input, null, node),
            AllocationBalanceConflictError
        );
    }
});

test('Rejects movement against a different allocation node', () => {
    const input = movement();

    assert.throws(
        () => apply(
            input,
            null,
            leaf(new ObjectId())
        ),
        AllocationBalanceConflictError
    );
});

test('Balance calculation does not mutate its inputs', () => {
    const input = movement({ amount: 300 });
    const existing = current(input.allocationId, 500, 4);
    const node = leaf(input.allocationId);

    const result = apply(input, existing, node);

    assert.equal(result.balanceAfter, 800);
    assert.equal(existing.balance, 500);
    assert.equal(existing.sequence, 4);
    assert.equal(input.amount, 300);
    assert.equal(node.status, 'ACTIVE');
});

test('Nested GROUP balance is the sum of descendant LEAF balances', () => {
    const f = hierarchyFixture();

    const rows = deriveAllocationBalanceHierarchy({
        hierarchy: f.roots,
        balances: [
            balance(f.ids.rent, 4000),
            balance(f.ids.internet, 6000),
            balance(f.ids.reserve, 2500)
        ]
    });

    assert.equal(rows.length, 1);
    assert.equal(rows[0].balance, 12500);

    const operational = rows[0].children[0];

    assert.equal(operational.balance, 10000);
    assert.equal(operational.children[0].balance, 4000);
    assert.equal(operational.children[1].balance, 6000);
    assert.equal(rows[0].children[1].balance, 2500);
});

test('Missing LEAF balance records contribute zero', () => {
    const f = hierarchyFixture();

    const rows = deriveAllocationBalanceHierarchy({
        hierarchy: f.roots,
        balances: [
            balance(f.ids.rent, 1000)
        ]
    });

    assert.equal(rows[0].balance, 1000);
    assert.equal(rows[0].children[0].balance, 1000);
    assert.equal(
        rows[0].children[0].children[1].balance,
        0
    );
    assert.equal(rows[0].children[1].balance, 0);
});

test('Inactive and archived LEAF balances remain in aggregation', () => {
    const f = hierarchyFixture();

    f.rent.status = ALLOCATION_STATUS.INACTIVE;
    f.reserve.status = ALLOCATION_STATUS.ARCHIVED;

    const rows = deriveAllocationBalanceHierarchy({
        hierarchy: f.roots,
        balances: [
            balance(f.ids.rent, 500),
            balance(f.ids.reserve, 700)
        ]
    });

    assert.equal(rows[0].balance, 1200);
    assert.equal(rows[0].children[0].balance, 500);
    assert.equal(rows[0].children[1].balance, 700);
});

test('Rejects independently stored GROUP balances', () => {
    const f = hierarchyFixture();

    assert.throws(
        () => deriveAllocationBalanceHierarchy({
            hierarchy: f.roots,
            balances: [
                balance(f.ids.operational, 1000)
            ]
        }),
        AllocationBalanceConflictError
    );
});

test('Rejects unknown and duplicate LEAF balance records', () => {
    const f = hierarchyFixture();

    assert.throws(
        () => deriveAllocationBalanceHierarchy({
            hierarchy: f.roots,
            balances: [
                balance(new ObjectId(), 1000)
            ]
        }),
        AllocationBalanceConflictError
    );

    assert.throws(
        () => deriveAllocationBalanceHierarchy({
            hierarchy: f.roots,
            balances: [
                balance(f.ids.rent, 1000),
                balance(f.ids.rent, 2000)
            ]
        }),
        AllocationBalanceConflictError
    );
});

test('Rejects corrupted LEAF balance records', () => {
    const f = hierarchyFixture();

    for (const invalidBalance of [
        -1,
        1.5,
        '500',
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        assert.throws(
            () => deriveAllocationBalanceHierarchy({
                hierarchy: f.roots,
                balances: [
                    balance(f.ids.rent, invalidBalance)
                ]
            }),
            AllocationBalanceConflictError
        );
    }

    assert.throws(
        () => deriveAllocationBalanceHierarchy({
            hierarchy: f.roots,
            balances: [
                balance(f.ids.rent, 500, -1)
            ]
        }),
        AllocationBalanceConflictError
    );
});

test('Rejects overflow during GROUP aggregation', () => {
    const f = hierarchyFixture();

    assert.throws(
        () => deriveAllocationBalanceHierarchy({
            hierarchy: f.roots,
            balances: [
                balance(
                    f.ids.rent,
                    Number.MAX_SAFE_INTEGER
                ),
                balance(f.ids.internet, 1)
            ]
        }),
        AllocationBalanceConflictError
    );
});

test('Rejects invalid hierarchy relationships', () => {
    const wrongParent = hierarchyFixture();

    wrongParent.rent.parentId = new ObjectId();

    assert.throws(
        () => deriveAllocationBalanceHierarchy({
            hierarchy: wrongParent.roots,
            balances: []
        }),
        AllocationBalanceConflictError
    );

    const childUnderLeaf = hierarchyFixture();

    childUnderLeaf.reserve.children.push({
        _id: new ObjectId(),
        parentId: childUnderLeaf.ids.reserve,
        name: 'Invalid Child',
        nodeKind: 'LEAF',
        status: 'ACTIVE',
        children: []
    });

    assert.throws(
        () => deriveAllocationBalanceHierarchy({
            hierarchy: childUnderLeaf.roots,
            balances: []
        }),
        AllocationBalanceConflictError
    );

    const duplicate = hierarchyFixture();

    duplicate.root.children.push(duplicate.reserve);

    assert.throws(
        () => deriveAllocationBalanceHierarchy({
            hierarchy: duplicate.roots,
            balances: []
        }),
        AllocationBalanceConflictError
    );
});

test('Hierarchy aggregation does not mutate source records', () => {
    const f = hierarchyFixture();

    const sourceBalance = balance(f.ids.rent, 1234);

    const rows = deriveAllocationBalanceHierarchy({
        hierarchy: f.roots,
        balances: [sourceBalance]
    });

    assert.equal(rows[0].balance, 1234);
    assert.equal(sourceBalance.balance, 1234);
    assert.equal(f.root.balance, undefined);
    assert.equal(f.operational.balance, undefined);
    assert.equal(f.rent.balance, undefined);
});
