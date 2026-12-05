
import { ObjectId } from 'mongodb';

import {
    ALLOCATION_STATUS,
    LEDGER_DIRECTION,
    TRANSACTION_TYPE
} from '@zhr-finance/contracts';

import {
    ALLOCATION_NODE_KIND
} from './allocation-domain.js';

const MAX_AMOUNT = Number.MAX_SAFE_INTEGER;

const MOVEMENT_FIELDS = new Set([
    'allocationId',
    'transactionId',
    'transactionType',
    'entryNo',
    'direction',
    'amount'
]);

const ALLOWED_TRANSACTION_TYPES = new Set([
    TRANSACTION_TYPE.CASH_IN,
    TRANSACTION_TYPE.CASH_OUT,
    TRANSACTION_TYPE.ALLOCATION_REALLOCATION
]);

export class AllocationBalanceValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'AllocationBalanceValidationError';
        this.code = 'VALIDATION_ERROR';
    }
}

export class AllocationBalanceConflictError extends Error {
    constructor(message = 'Allocation balance conflict') {
        super(message);
        this.name = 'AllocationBalanceConflictError';
        this.code = 'CONFLICT';
    }
}

export class AllocationInsufficientBalanceError extends Error {
    constructor() {
        super('Insufficient allocation balance');
        this.name = 'AllocationInsufficientBalanceError';
        this.code = 'INSUFFICIENT_BALANCE';
    }
}

function invalid(message) {
    throw new AllocationBalanceValidationError(message);
}

function conflict(message) {
    throw new AllocationBalanceConflictError(message);
}

function isPlainObject(value) {
    return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype
    );
}

function assertPlainObject(value, description) {
    if (!isPlainObject(value)) {
        invalid(`${description} must be a plain object`);
    }
}

function requireObjectId(value, description) {
    if (!(value instanceof ObjectId)) {
        invalid(`${description} must be an ObjectId`);
    }
}

function sameId(left, right) {
    return (
        left instanceof ObjectId &&
        right instanceof ObjectId &&
        left.equals(right)
    );
}

function isRupiahInteger(value) {
    return (
        Number.isSafeInteger(value) &&
        value >= 0
    );
}

function isValidSequence(value) {
    return (
        Number.isSafeInteger(value) &&
        value >= 0
    );
}

export function normalizeAllocationBalanceMovement(input) {
    return normalizeMovement(input, false);
}

function normalizeMovement(input, reversal) {
    assertPlainObject(input, 'Allocation movement');

    for (const field of Object.keys(input)) {
        if (!MOVEMENT_FIELDS.has(field)) {
            invalid(`Unsupported allocation movement field: ${field}`);
        }
    }

    requireObjectId(
        input.allocationId,
        'Allocation ID'
    );

    requireObjectId(
        input.transactionId,
        'Transaction ID'
    );

    if (
        !ALLOWED_TRANSACTION_TYPES.has(
            input.transactionType
        ) && !(reversal === true && input.transactionType === 'CASH_IN_REVERSAL')
        && !(reversal === 'cashOut' && input.transactionType === 'CASH_OUT_REVERSAL')
    ) {
        invalid('Unsupported allocation transaction type');
    }

    if (
        input.direction !== LEDGER_DIRECTION.IN &&
        input.direction !== LEDGER_DIRECTION.OUT
    ) {
        invalid('Invalid allocation movement direction');
    }

    if (
        !Number.isSafeInteger(input.entryNo) ||
        input.entryNo < 1
    ) {
        invalid('Allocation entry number must be a positive safe integer');
    }

    if (
        !isRupiahInteger(input.amount) ||
        input.amount === 0
    ) {
        invalid('Allocation movement amount must be a positive integer Rupiah');
    }

    if (
        input.transactionType === TRANSACTION_TYPE.CASH_IN &&
        input.direction !== LEDGER_DIRECTION.IN
    ) {
        invalid('CASH_IN can only credit an allocation');
    }

    if (
        input.transactionType === TRANSACTION_TYPE.CASH_OUT &&
        input.direction !== LEDGER_DIRECTION.OUT
    ) {
        invalid('CASH_OUT can only debit an allocation');
    }

    return {
        allocationId: input.allocationId,
        transactionId: input.transactionId,
        transactionType: input.transactionType,
        entryNo: input.entryNo,
        direction: input.direction,
        amount: input.amount
    };
}

function assertPostingNode(node, allocationId) {
    if (
        !isPlainObject(node) ||
        !sameId(node._id, allocationId)
    ) {
        conflict('Allocation destination is unavailable');
    }

    if (node.nodeKind !== ALLOCATION_NODE_KIND.LEAF) {
        conflict('Only LEAF allocations can hold balance');
    }

    if (node.status !== ALLOCATION_STATUS.ACTIVE) {
        conflict('Allocation LEAF is not ACTIVE');
    }
}

function validateCurrentBalance(currentBalance, allocationId) {
    if (currentBalance === null) {
        return {
            balance: 0,
            sequence: 0
        };
    }

    if (
        !isPlainObject(currentBalance) ||
        !sameId(currentBalance.allocationId, allocationId) ||
        !isRupiahInteger(currentBalance.balance) ||
        !isValidSequence(currentBalance.sequence) ||
        (
            currentBalance.sequence === 0 &&
            currentBalance.balance !== 0
        )
    ) {
        conflict('Invalid stored allocation balance');
    }

    return {
        balance: currentBalance.balance,
        sequence: currentBalance.sequence
    };
}

export function applyAllocationBalanceMovement({
    movement,
    currentBalance = null,
    node
}) {
    const command = normalizeAllocationBalanceMovement(movement);
    return calculateAllocationTransition(command, currentBalance, node);
}

// Dedicated compensation path. Existing normal posting eligibility is unchanged.
export function normalizeAllocationReversalMovement(input) {
    if (!isPlainObject(input) || input.transactionType !== 'CASH_IN_REVERSAL' || input.direction !== 'OUT') {
        invalid('Only CASH_IN_REVERSAL OUT is supported');
    }
    return normalizeMovement(input, true);
}

export function applyAllocationReversalMovement({ movement, currentBalance = null, node }) {
    return calculateAllocationTransition(normalizeAllocationReversalMovement(movement), currentBalance, node);
}

// Dedicated Cash Out compensation. Neither ordinary nor Cash In paths accept it.
export function normalizeAllocationCashOutReversalMovement(input) {
    if (!isPlainObject(input) || input.transactionType !== 'CASH_OUT_REVERSAL' || input.direction !== 'IN' || input.entryNo !== 1 ||
        Reflect.ownKeys(input).some(key => !MOVEMENT_FIELDS.has(key) || !Object.getOwnPropertyDescriptor(input,key).enumerable ||
            !Object.hasOwn(Object.getOwnPropertyDescriptor(input,key),'value'))) invalid('Only validated CASH_OUT_REVERSAL IN is supported');
    return normalizeMovement(input, 'cashOut');
}
export function applyAllocationCashOutReversalMovement({movement,currentBalance=null,node}) {
    if (currentBalance === null) conflict('Cash Out reversal requires an existing allocation guard');
    return calculateAllocationTransition(normalizeAllocationCashOutReversalMovement(movement),currentBalance,node);
}

function calculateAllocationTransition(command, currentBalance, node) {


    assertPostingNode(
        node,
        command.allocationId
    );

    const before = validateCurrentBalance(
        currentBalance,
        command.allocationId
    );

    if (before.sequence === MAX_AMOUNT) {
        conflict('Allocation sequence overflow');
    }

    let balanceAfter;

    if (command.direction === LEDGER_DIRECTION.IN) {
        if (command.amount > MAX_AMOUNT - before.balance) {
            conflict('Allocation balance overflow');
        }

        balanceAfter = before.balance + command.amount;
    } else {
        if (command.amount > before.balance) {
            throw new AllocationInsufficientBalanceError();
        }

        balanceAfter = before.balance - command.amount;
    }

    return {
        ...command,
        balanceBefore: before.balance,
        balanceAfter,
        sequence: before.sequence + 1
    };
}

function validateHierarchyNode(node, parent) {
    if (
        !isPlainObject(node) ||
        !(node._id instanceof ObjectId) ||
        typeof node.name !== 'string' ||
        node.name.trim().length === 0 ||
        !Array.isArray(node.children)
    ) {
        conflict('Invalid allocation hierarchy node');
    }

    if (
        node.nodeKind !== ALLOCATION_NODE_KIND.GROUP &&
        node.nodeKind !== ALLOCATION_NODE_KIND.LEAF
    ) {
        conflict('Invalid allocation node kind');
    }

    if (
        !Object.values(ALLOCATION_STATUS).includes(
            node.status
        )
    ) {
        conflict('Invalid allocation node status');
    }

    if (parent === null) {
        if (
            node.parentId !== null ||
            node.nodeKind !== ALLOCATION_NODE_KIND.GROUP
        ) {
            conflict('Allocation root must be a GROUP');
        }
    } else if (
        parent.nodeKind !== ALLOCATION_NODE_KIND.GROUP ||
        !sameId(node.parentId, parent.allocationId)
    ) {
        conflict('Invalid allocation parent relationship');
    }

    if (
        node.nodeKind === ALLOCATION_NODE_KIND.LEAF &&
        node.children.length !== 0
    ) {
        conflict('LEAF allocations cannot contain children');
    }
}

export function deriveAllocationBalanceHierarchy({
    hierarchy,
    balances
}) {
    if (!Array.isArray(hierarchy)) {
        invalid('Allocation hierarchy must be an array');
    }

    if (!Array.isArray(balances)) {
        invalid('Allocation balances must be an array');
    }

    const roots = [];
    const nodeIndex = new Map();
    const traversal = [];

    const pending = hierarchy
        .slice()
        .reverse()
        .map((node) => ({
            node,
            parent: null
        }));

    while (pending.length > 0) {
        const { node, parent } = pending.pop();

        validateHierarchyNode(node, parent);

        const key = node._id.toHexString();

        if (nodeIndex.has(key)) {
            conflict('Duplicate or cyclic allocation hierarchy');
        }

        const row = {
            allocationId: node._id,
            parentId: node.parentId,
            name: node.name,
            nodeKind: node.nodeKind,
            status: node.status,
            balance: 0,
            children: []
        };

        nodeIndex.set(key, row);
        traversal.push(row);

        if (parent === null) {
            roots.push(row);
        } else {
            parent.children.push(row);
        }

        for (
            let index = node.children.length - 1;
            index >= 0;
            index--
        ) {
            pending.push({
                node: node.children[index],
                parent: row
            });
        }
    }

    const seenBalances = new Set();

    for (const record of balances) {
        if (
            !isPlainObject(record) ||
            !(record.allocationId instanceof ObjectId)
        ) {
            conflict('Invalid allocation balance record');
        }

        const key = record.allocationId.toHexString();
        const node = nodeIndex.get(key);

        if (!node) {
            conflict('Allocation balance references an unknown LEAF');
        }

        if (node.nodeKind !== ALLOCATION_NODE_KIND.LEAF) {
            conflict('GROUP allocations cannot store balance');
        }

        if (seenBalances.has(key)) {
            conflict('Duplicate allocation balance record');
        }

        if (
            !isRupiahInteger(record.balance) ||
            !isValidSequence(record.sequence) ||
            (
                record.sequence === 0 &&
                record.balance !== 0
            )
        ) {
            conflict('Invalid stored allocation balance');
        }

        seenBalances.add(key);
        node.balance = record.balance;
    }

    // Compute parents from descendants, bottom-up.
    // No GROUP balance is stored independently.
    for (let index = traversal.length - 1; index >= 0; index--) {
        const node = traversal[index];

        if (node.nodeKind !== ALLOCATION_NODE_KIND.GROUP) {
            continue;
        }

        let total = 0;

        for (const child of node.children) {
            if (child.balance > MAX_AMOUNT - total) {
                conflict('Allocation GROUP balance overflow');
            }

            total += child.balance;
        }

        node.balance = total;
    }

    return roots;
}
