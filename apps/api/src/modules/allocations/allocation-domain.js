
import { ObjectId } from 'mongodb';

import {
    ALLOCATION_STATUS
} from '@zhr-finance/contracts';

export const ALLOCATION_NODE_KIND = Object.freeze({
    GROUP: 'GROUP',
    LEAF: 'LEAF'
});

const CREATE_FIELDS = new Set([
    'name',
    'description',
    'nodeKind',
    'parentId'
]);

const UPDATE_FIELDS = new Set([
    'name',
    'description'
]);

export class AllocationValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'AllocationValidationError';
        this.code = 'VALIDATION_ERROR';
    }
}

function assertPlainObject(value) {
    if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.getPrototypeOf(value) !== Object.prototype
    ) {
        throw new AllocationValidationError(
            'Allocation input must be a plain object'
        );
    }
}

function assertAllowedFields(input, allowedFields) {
    for (const field of Object.keys(input)) {
        if (!allowedFields.has(field)) {
            throw new AllocationValidationError(
                `Unsupported allocation field: ${field}`
            );
        }
    }
}

function normalizeName(value) {
    if (typeof value !== 'string') {
        throw new AllocationValidationError(
            'Allocation name must be a string'
        );
    }

    const name = value.trim();

    if (name.length < 1 || name.length > 120) {
        throw new AllocationValidationError(
            'Allocation name must contain 1–120 characters'
        );
    }

    return name;
}

function normalizeDescription(value) {
    if (value === undefined) {
        return '';
    }

    if (typeof value !== 'string') {
        throw new AllocationValidationError(
            'Allocation description must be a string'
        );
    }

    const description = value.trim();

    if (description.length > 500) {
        throw new AllocationValidationError(
            'Allocation description exceeds 500 characters'
        );
    }

    return description;
}

export function normalizeCreateAllocationNode(input) {
    assertPlainObject(input);
    assertAllowedFields(input, CREATE_FIELDS);

    const { nodeKind } = input;

    if (
        !Object.values(ALLOCATION_NODE_KIND).includes(
            nodeKind
        )
    ) {
        throw new AllocationValidationError(
            'Invalid allocation node kind'
        );
    }

    let parentId = null;

    if (
        input.parentId !== undefined &&
        input.parentId !== null
    ) {
        if (!(input.parentId instanceof ObjectId)) {
            throw new AllocationValidationError(
                'Invalid allocation parent ID'
            );
        }

        parentId = input.parentId;
    }

    if (
        nodeKind === ALLOCATION_NODE_KIND.LEAF &&
        parentId === null
    ) {
        throw new AllocationValidationError(
            'Leaf allocation requires a parent group'
        );
    }

    return {
        name: normalizeName(input.name),
        description: normalizeDescription(
            input.description
        ),
        nodeKind,
        parentId,
        status: ALLOCATION_STATUS.ACTIVE
    };
}

export function normalizeUpdateAllocationNode(input) {
    assertPlainObject(input);
    assertAllowedFields(input, UPDATE_FIELDS);

    if (Object.keys(input).length === 0) {
        throw new AllocationValidationError(
            'Allocation update cannot be empty'
        );
    }

    const changes = {};

    if (Object.hasOwn(input, 'name')) {
        changes.name = normalizeName(input.name);
    }

    if (Object.hasOwn(input, 'description')) {
        changes.description = normalizeDescription(
            input.description
        );
    }

    return changes;
}

export function assertValidAllocationParent({
    parentId,
    parent
}) {
    if (parentId === null) {
        return;
    }

    if (!(parentId instanceof ObjectId)) {
        throw new AllocationValidationError(
            'Invalid allocation parent ID'
        );
    }

    if (
        !parent ||
        !(parent._id instanceof ObjectId) ||
        !parent._id.equals(parentId) ||
        parent.nodeKind !== ALLOCATION_NODE_KIND.GROUP ||
        parent.status !== ALLOCATION_STATUS.ACTIVE
    ) {
        throw new AllocationValidationError(
            'Allocation parent must be an ACTIVE group'
        );
    }
}
