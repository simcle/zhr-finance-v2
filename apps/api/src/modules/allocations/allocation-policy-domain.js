
import { ObjectId } from 'mongodb';

import {
    ALLOCATION_STATUS
} from '@zhr-finance/contracts';

import {
    ALLOCATION_NODE_KIND
} from './allocation-domain.js';

const ROOT_KEY = '#ROOT';
const TOTAL_BPS = 10000;
const TOTAL_BPS_BIGINT = 10000n;

const DRAFT_FIELDS = new Set([
    'name',
    'shares'
]);

const SHARE_FIELDS = new Set([
    'allocationId',
    'basisPoints'
]);

const ENTRY_FIELDS = new Set([
    'allocationId',
    'parentId',
    'nodeKind',
    'name',
    'basisPoints'
]);

export class AllocationPolicyValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'AllocationPolicyValidationError';
        this.code = 'VALIDATION_ERROR';
    }
}

function invalid(message) {
    throw new AllocationPolicyValidationError(message);
}

function assertPlainObject(value, description) {
    if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.getPrototypeOf(value) !== Object.prototype
    ) {
        invalid(`${description} must be a plain object`);
    }
}

function assertFields(value, allowed, description) {
    for (const field of Object.keys(value)) {
        if (!allowed.has(field)) {
            invalid(
                `Unsupported ${description} field: ${field}`
            );
        }
    }
}

function normalizeName(value) {
    if (typeof value !== 'string') {
        invalid('Policy or allocation name must be a string');
    }

    const name = value.trim();

    if (name.length < 1 || name.length > 120) {
        invalid('Name must contain 1–120 characters');
    }

    return name;
}

function idKey(id) {
    return id === null
        ? ROOT_KEY
        : id.toHexString();
}

function assertObjectId(id, description) {
    if (!(id instanceof ObjectId)) {
        invalid(`${description} must be an ObjectId`);
    }
}

function assertBasisPoints(value) {
    if (
        !Number.isInteger(value) ||
        value < 0 ||
        value > TOTAL_BPS
    ) {
        invalid(
            'basisPoints must be an integer between 0 and 10000'
        );
    }
}

function collectActiveHierarchy(roots) {
    if (!Array.isArray(roots)) {
        invalid('Allocation hierarchy must be an array');
    }

    const seen = new Set();
    const eligible = [];

    const stack = roots.map((node) => ({
        node,
        parent: null,
        ancestorsActive: true
    }));

    while (stack.length > 0) {
        const {
            node,
            parent,
            ancestorsActive
        } = stack.pop();

        assertPlainObject(node, 'Hierarchy node');
        assertObjectId(node._id, 'Hierarchy node ID');

        const currentKey = idKey(node._id);

        if (seen.has(currentKey)) {
            invalid(
                'Allocation hierarchy contains duplicate or cyclic nodes'
            );
        }

        seen.add(currentKey);

        if (
            node.nodeKind !== ALLOCATION_NODE_KIND.GROUP &&
            node.nodeKind !== ALLOCATION_NODE_KIND.LEAF
        ) {
            invalid('Invalid hierarchy node kind');
        }

        if (
            !Object.values(ALLOCATION_STATUS).includes(
                node.status
            )
        ) {
            invalid('Invalid hierarchy node status');
        }

        if (!Array.isArray(node.children)) {
            invalid('Hierarchy node children must be an array');
        }

        if (parent === null) {
            if (
                node.parentId !== null ||
                node.nodeKind !== ALLOCATION_NODE_KIND.GROUP
            ) {
                invalid(
                    'Hierarchy roots must be GROUP nodes without parents'
                );
            }
        } else if (
            !(node.parentId instanceof ObjectId) ||
            !node.parentId.equals(parent._id) ||
            parent.nodeKind !== ALLOCATION_NODE_KIND.GROUP
        ) {
            invalid('Invalid hierarchy parent relationship');
        }

        if (
            node.nodeKind === ALLOCATION_NODE_KIND.LEAF &&
            node.children.length !== 0
        ) {
            invalid('LEAF nodes cannot have children');
        }

        const isEligible =
            ancestorsActive &&
            node.status === ALLOCATION_STATUS.ACTIVE;

        if (isEligible) {
            eligible.push({
                allocationId: new ObjectId(
                    node._id.toHexString()
                ),
                parentId: parent === null
                    ? null
                    : new ObjectId(
                        parent._id.toHexString()
                    ),
                nodeKind: node.nodeKind,
                name: normalizeName(node.name)
            });
        }

        for (const child of node.children) {
            stack.push({
                node: child,
                parent: node,
                ancestorsActive: isEligible
            });
        }
    }

    if (eligible.length === 0) {
        invalid('Policy requires an ACTIVE allocation hierarchy');
    }

    return eligible;
}

function buildPolicyIndex(policy) {
    assertPlainObject(policy, 'Policy');
    normalizeName(policy.name);

    if (
        !Array.isArray(policy.entries) ||
        policy.entries.length === 0
    ) {
        invalid('Policy requires allocation entries');
    }

    const byId = new Map();
    const children = new Map();

    for (const entry of policy.entries) {
        assertPlainObject(entry, 'Policy entry');
        assertFields(entry, ENTRY_FIELDS, 'policy entry');

        assertObjectId(
            entry.allocationId,
            'Policy allocation ID'
        );

        if (
            entry.parentId !== null &&
            !(entry.parentId instanceof ObjectId)
        ) {
            invalid('Invalid policy parent ID');
        }

        if (
            entry.nodeKind !== ALLOCATION_NODE_KIND.GROUP &&
            entry.nodeKind !== ALLOCATION_NODE_KIND.LEAF
        ) {
            invalid('Invalid policy node kind');
        }

        normalizeName(entry.name);
        assertBasisPoints(entry.basisPoints);

        const key = idKey(entry.allocationId);

        if (byId.has(key)) {
            invalid('Duplicate allocation in policy');
        }

        if (
            entry.parentId === null &&
            entry.nodeKind !== ALLOCATION_NODE_KIND.GROUP
        ) {
            invalid('Policy root must be a GROUP');
        }

        byId.set(key, entry);

        const parentKey = idKey(entry.parentId);

        if (!children.has(parentKey)) {
            children.set(parentKey, []);
        }

        children.get(parentKey).push(entry);
    }

    for (const entry of policy.entries) {
        if (entry.parentId !== null) {
            const parent = byId.get(
                idKey(entry.parentId)
            );

            if (
                !parent ||
                parent.nodeKind !== ALLOCATION_NODE_KIND.GROUP
            ) {
                invalid('Policy entry requires a GROUP parent');
            }
        }

        if (
            entry.nodeKind === ALLOCATION_NODE_KIND.GROUP &&
            !children.has(idKey(entry.allocationId))
        ) {
            invalid(
                'ACTIVE GROUP requires at least one ACTIVE child'
            );
        }
    }

    for (const siblings of children.values()) {
        const total = siblings.reduce(
            (sum, entry) => sum + entry.basisPoints,
            0
        );

        if (total !== TOTAL_BPS) {
            invalid(
                'Every sibling group must total exactly 10000 basis points'
            );
        }

        siblings.sort((a, b) =>
            idKey(a.allocationId)
                .localeCompare(idKey(b.allocationId))
        );
    }

    const roots = children.get(ROOT_KEY) ?? [];

    if (roots.length === 0) {
        invalid('Policy requires a root GROUP');
    }

    // Check reachability. This detects disconnected
    // policy nodes, including cycles.
    const visited = new Set();
    const stack = [...roots];

    while (stack.length > 0) {
        const entry = stack.pop();
        const key = idKey(entry.allocationId);

        if (visited.has(key)) {
            invalid('Policy contains a repeated node or cycle');
        }

        visited.add(key);

        for (
            const child of
            children.get(key) ?? []
        ) {
            stack.push(child);
        }
    }

    if (visited.size !== policy.entries.length) {
        invalid('Policy contains a disconnected hierarchy');
    }

    if (
        !policy.entries.some(
            (entry) =>
                entry.nodeKind === ALLOCATION_NODE_KIND.LEAF
        )
    ) {
        invalid('Policy requires at least one LEAF');
    }

    return children;
}

export function normalizeAllocationPolicyDraft(
    input,
    hierarchy
) {
    assertPlainObject(input, 'Policy draft');
    assertFields(input, DRAFT_FIELDS, 'policy draft');

    const name = normalizeName(input.name);

    if (
        !Array.isArray(input.shares) ||
        input.shares.length === 0
    ) {
        invalid('Policy shares must be a non-empty array');
    }

    const shares = new Map();

    for (const share of input.shares) {
        assertPlainObject(share, 'Policy share');
        assertFields(share, SHARE_FIELDS, 'policy share');

        assertObjectId(
            share.allocationId,
            'Share allocation ID'
        );

        assertBasisPoints(share.basisPoints);

        const key = idKey(share.allocationId);

        if (shares.has(key)) {
            invalid('Duplicate allocation share');
        }

        shares.set(key, share.basisPoints);
    }

    const eligible = collectActiveHierarchy(
        hierarchy
    );

    if (shares.size !== eligible.length) {
        invalid(
            'Policy must cover every eligible ACTIVE allocation exactly once'
        );
    }

    const entries = eligible.map((node) => {
        const key = idKey(node.allocationId);

        if (!shares.has(key)) {
            invalid(
                'Missing share for an ACTIVE allocation'
            );
        }

        return {
            ...node,
            basisPoints: shares.get(key)
        };
    });

    entries.sort((a, b) =>
        idKey(a.allocationId)
            .localeCompare(idKey(b.allocationId))
    );

    const normalized = {
        name,
        entries
    };

    buildPolicyIndex(normalized);

    return normalized;
}

// Both snapshots retain their historical labels. Validate those labels and all
// financial structure; only label equality is irrelevant to compatibility.
export function samePolicyStructure(stored, current) {
    buildPolicyIndex(stored);
    buildPolicyIndex(current);
    return stored.name === current.name &&
        stored.entries.length === current.entries.length &&
        stored.entries.every((entry, index) => {
            const expected = current.entries[index];
            return entry.allocationId.equals(expected.allocationId) &&
                entry.nodeKind === expected.nodeKind &&
                entry.basisPoints === expected.basisPoints &&
                (expected.parentId === null ? entry.parentId === null :
                    entry.parentId instanceof ObjectId && entry.parentId.equals(expected.parentId));
        });
}

function apportion(amount, siblings) {
    let assigned = 0;

    const parts = siblings.map((entry) => {
        const numerator =
            BigInt(amount) *
            BigInt(entry.basisPoints);

        const base = Number(
            numerator / TOTAL_BPS_BIGINT
        );

        const remainder = Number(
            numerator % TOTAL_BPS_BIGINT
        );

        assigned += base;

        return {
            entry,
            amount: base,
            remainder
        };
    });

    const remaining = amount - assigned;

    if (
        remaining < 0 ||
        remaining > parts.length
    ) {
        invalid('Invalid policy apportionment');
    }

    const ranked = [...parts].sort((a, b) =>
        b.remainder - a.remainder ||
        idKey(a.entry.allocationId)
            .localeCompare(
                idKey(b.entry.allocationId)
            )
    );

    for (let index = 0; index < remaining; index++) {
        ranked[index].amount += 1;
    }

    return parts;
}

export function distributeAllocationAmount({
    policy,
    amount
}) {
    if (
        !Number.isSafeInteger(amount) ||
        amount < 0
    ) {
        invalid(
            'Distribution amount must be a non-negative safe integer Rupiah'
        );
    }

    // Revalidate the snapshot before calculating.
    // Never silently trust a modified policy object.
    const children = buildPolicyIndex(policy);

    const pending = [{
        parentKey: ROOT_KEY,
        amount
    }];

    const distribution = [];

    while (pending.length > 0) {
        const current = pending.pop();

        const siblings = children.get(
            current.parentKey
        );

        if (!siblings || siblings.length === 0) {
            invalid('Policy distribution has no destination');
        }

        const parts = apportion(
            current.amount,
            siblings
        );

        for (const part of parts) {
            if (
                part.entry.nodeKind ===
                ALLOCATION_NODE_KIND.GROUP
            ) {
                pending.push({
                    parentKey: idKey(
                        part.entry.allocationId
                    ),
                    amount: part.amount
                });
            } else {
                distribution.push({
                    allocationId: new ObjectId(
                        idKey(part.entry.allocationId)
                    ),
                    amount: part.amount
                });
            }
        }
    }

    distribution.sort((a, b) =>
        idKey(a.allocationId)
            .localeCompare(idKey(b.allocationId))
    );

    const total = distribution.reduce(
        (sum, entry) => sum + entry.amount,
        0
    );

    if (total !== amount) {
        invalid('Distribution does not reconcile');
    }

    return distribution;
}
