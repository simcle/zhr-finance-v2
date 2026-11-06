
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';

import {
    ALLOCATION_STATUS
} from '@zhr-finance/contracts';

import {
    ALLOCATION_NODE_KIND,
    AllocationValidationError,
    normalizeCreateAllocationNode,
    normalizeUpdateAllocationNode,
    assertValidAllocationParent
} from '../src/modules/allocations/allocation-domain.js';

const groupInput = () => ({
    name: 'Operasional',
    nodeKind: ALLOCATION_NODE_KIND.GROUP
});

test('Creates an ACTIVE root group', () => {
    const result = normalizeCreateAllocationNode(
        groupInput()
    );

    assert.equal(result.name, 'Operasional');
    assert.equal(result.nodeKind, 'GROUP');
    assert.equal(result.parentId, null);
    assert.equal(result.status, ALLOCATION_STATUS.ACTIVE);
    assert.equal(result.description, '');
});

test('Creates a nested group', () => {
    const parentId = new ObjectId();

    const result = normalizeCreateAllocationNode({
        name: 'Biaya Toko',
        nodeKind: 'GROUP',
        parentId
    });

    assert.ok(result.parentId.equals(parentId));
    assert.equal(result.nodeKind, 'GROUP');
});

test('Creates a leaf under a group', () => {
    const parentId = new ObjectId();

    const result = normalizeCreateAllocationNode({
        name: 'Listrik',
        description: 'Tagihan listrik toko',
        nodeKind: 'LEAF',
        parentId
    });

    assert.equal(result.nodeKind, 'LEAF');
    assert.ok(result.parentId.equals(parentId));
    assert.equal(result.status, 'ACTIVE');
});

test('Rejects missing and unsupported node kinds', () => {
    for (const nodeKind of [
        undefined,
        '',
        'CATEGORY',
        'POS',
        'UNKNOWN'
    ]) {
        assert.throws(
            () => normalizeCreateAllocationNode({
                ...groupInput(),
                nodeKind
            }),
            AllocationValidationError
        );
    }
});

test('Rejects leaf without parent', () => {
    for (const parentId of [
        undefined,
        null
    ]) {
        assert.throws(
            () => normalizeCreateAllocationNode({
                name: 'Listrik',
                nodeKind: 'LEAF',
                parentId
            }),
            AllocationValidationError
        );
    }
});

test('Rejects invalid parent identifiers', () => {
    for (const parentId of [
        '507f1f77bcf86cd799439011',
        123,
        {},
        []
    ]) {
        assert.throws(
            () => normalizeCreateAllocationNode({
                ...groupInput(),
                parentId
            }),
            AllocationValidationError
        );
    }
});

test('Rejects forged financial and control fields', () => {
    for (const field of [
        'balance',
        'percentage',
        'status',
        'actorId',
        'createdBy',
        'version',
        '_id'
    ]) {
        assert.throws(
            () => normalizeCreateAllocationNode({
                ...groupInput(),
                [field]: 'FORGED'
            }),
            AllocationValidationError
        );
    }
});

test('Rejects non-plain creation input', () => {
    for (const input of [
        null,
        [],
        new Date(),
        'Operasional'
    ]) {
        assert.throws(
            () => normalizeCreateAllocationNode(input),
            AllocationValidationError
        );
    }
});

test('Validates and trims allocation names', () => {
    const result = normalizeCreateAllocationNode({
        ...groupInput(),
        name: '  Operasional  '
    });

    assert.equal(result.name, 'Operasional');

    for (const name of [
        '',
        '   ',
        'X'.repeat(121),
        null,
        123
    ]) {
        assert.throws(
            () => normalizeCreateAllocationNode({
                ...groupInput(),
                name
            }),
            AllocationValidationError
        );
    }
});

test('Normalizes and validates descriptions', () => {
    const result = normalizeCreateAllocationNode({
        ...groupInput(),
        description: '  Biaya rutin  '
    });

    assert.equal(result.description, 'Biaya rutin');

    for (const description of [
        null,
        123,
        'X'.repeat(501)
    ]) {
        assert.throws(
            () => normalizeCreateAllocationNode({
                ...groupInput(),
                description
            }),
            AllocationValidationError
        );
    }
});

test('Updates name and description only', () => {
    const changes = normalizeUpdateAllocationNode({
        name: '  Operasional Baru ',
        description: '  Revisi  '
    });

    assert.deepEqual(changes, {
        name: 'Operasional Baru',
        description: 'Revisi'
    });
});

test('Rejects immutable and financial updates', () => {
    for (const field of [
        'nodeKind',
        'parentId',
        'status',
        'balance',
        'percentage',
        'version'
    ]) {
        assert.throws(
            () => normalizeUpdateAllocationNode({
                [field]: 'FORGED'
            }),
            AllocationValidationError
        );
    }
});

test('Rejects empty update', () => {
    assert.throws(
        () => normalizeUpdateAllocationNode({}),
        AllocationValidationError
    );
});

test('Accepts an ACTIVE group as parent', () => {
    const parentId = new ObjectId();

    assert.doesNotThrow(() => {
        assertValidAllocationParent({
            parentId,
            parent: {
                _id: parentId,
                nodeKind: 'GROUP',
                status: ALLOCATION_STATUS.ACTIVE
            }
        });
    });

    assert.doesNotThrow(() => {
        assertValidAllocationParent({
            parentId: null,
            parent: null
        });
    });
});

test('Rejects missing, inactive or leaf parents', () => {
    const parentId = new ObjectId();

    const invalidParents = [
        null,
        {
            _id: parentId,
            nodeKind: 'GROUP',
            status: ALLOCATION_STATUS.INACTIVE
        },
        {
            _id: parentId,
            nodeKind: 'GROUP',
            status: ALLOCATION_STATUS.ARCHIVED
        },
        {
            _id: parentId,
            nodeKind: 'LEAF',
            status: ALLOCATION_STATUS.ACTIVE
        },
        {
            _id: new ObjectId(),
            nodeKind: 'GROUP',
            status: ALLOCATION_STATUS.ACTIVE
        }
    ];

    for (const parent of invalidParents) {
        assert.throws(
            () => assertValidAllocationParent({
                parentId,
                parent
            }),
            AllocationValidationError
        );
    }
});
