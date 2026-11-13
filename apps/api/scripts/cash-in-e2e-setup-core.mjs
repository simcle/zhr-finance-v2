import { ObjectId } from 'mongodb';
import { normalizeAllocationPolicyDraft } from '../src/modules/allocations/allocation-policy-domain.js';

export const TARGET_DATABASE = 'zhr_finance_v2';
export const CONFIRMATION = 'CREATE_CASH_IN_E2E_SETUP';
export const LABELS = Object.freeze({
    group: 'E2E DEVELOPMENT TEST — Cash In GROUP',
    leaf: 'E2E DEVELOPMENT TEST — Cash In LEAF',
    policy: 'E2E DEVELOPMENT TEST — Cash In Policy'
});

export class SetupError extends Error {}

function requireCondition(condition, message) {
    if (!condition) throw new SetupError(message);
}

export function validateOptions({ mode, database, actor, confirm }, config) {
    requireCondition(config.nodeEnv === 'development', 'NODE_ENV must explicitly be development.');
    requireCondition(database === TARGET_DATABASE && config.mongodbDatabase === TARGET_DATABASE,
        'Both --database and configured database must be zhr_finance_v2.');
    requireCondition(mode === 'PLAN' || mode === 'APPLY', 'Mode must be PLAN or APPLY.');
    requireCondition(typeof actor === 'string' && /^[a-f0-9]{24}$/i.test(actor), '--actor must be an existing ADMIN ObjectId.');
    requireCondition(mode === 'PLAN' ? confirm === undefined : confirm === CONFIRMATION,
        'APPLY requires --confirm CREATE_CASH_IN_E2E_SETUP; PLAN does not accept confirmation.');
}

export function parseArguments(args) {
    const [mode, ...rest] = args;
    const options = { mode };
    const names = new Set(['database', 'actor', 'confirm']);
    for (let index = 0; index < rest.length; index += 2) {
        const flag = rest[index];
        const name = flag?.slice(2);
        requireCondition(flag?.startsWith('--') && names.has(name) && !Object.hasOwn(options, name), 'Unknown or duplicate argument.');
        const value = rest[index + 1];
        requireCondition(typeof value === 'string' && !value.startsWith('--') && value.length > 0, 'Argument value is required.');
        options[name] = value;
    }
    return options;
}

async function requireAdmin(scope, actorId) {
    const actor = await scope.readActor(actorId);
    requireCondition(actor?._id instanceof ObjectId && actor._id.equals(actorId) && actor.role === 'ADMIN' && actor.status === 'ACTIVE',
        'Actor must be an existing ACTIVE ADMIN.');
}

async function inspectEmpty(scope, actorId) {
    await requireAdmin(scope, actorId);
    const hierarchy = await scope.allocations.listHierarchy();
    const state = await scope.policies.getState();
    const versions = await scope.policies.listVersions({ limit: 1 });
    const fence = await scope.readFence();
    requireCondition(fence?.revision === 0 && Number.isSafeInteger(fence.fenceVersion) && fence.fenceVersion >= 0,
        'Expected initialized, unchanged hierarchy control.');
    requireCondition(hierarchy.length === 0 && versions.length === 0 && state.lastVersion === 0 &&
        state.activePolicyId === null && state.activeVersion === null && state.activeHierarchyRevision === undefined,
    'Existing hierarchy or policy configuration conflicts with setup; no overwrite or repeat is allowed.');
    requireCondition(await scope.countSetupAudits() === 0, 'Existing setup audits require manual reconciliation.');
    return { hierarchyNodes: hierarchy.length, policyVersions: versions.length, hierarchyRevision: fence.revision, lastVersion: state.lastVersion, activePolicyId: state.activePolicyId, activeVersion: state.activeVersion };
}

function verifyHierarchy(hierarchy, groupId, leafId) {
    const root = hierarchy[0], leaf = root?.children?.[0];
    requireCondition(hierarchy.length === 1 && root?._id?.equals(groupId) && root.name === LABELS.group &&
        root.nodeKind === 'GROUP' && root.parentId === null && root.status === 'ACTIVE' && root.children.length === 1 &&
        leaf?._id?.equals(leafId) && leaf.name === LABELS.leaf && leaf.nodeKind === 'LEAF' && leaf.status === 'ACTIVE' &&
        leaf.parentId?.equals(groupId) && leaf.children.length === 0, 'Resulting hierarchy does not match the approved setup.');
}

export async function runSetup(options, config, dependencies) {
    validateOptions(options, config);
    await dependencies.checkReady();
    const actorId = new ObjectId(options.actor);
    return dependencies.withSnapshot(options.mode === 'APPLY', async (scope) => {
        if (options.mode === 'APPLY') await scope.allocations.acquireHierarchyFence(scope.session);
        const current = await inspectEmpty(scope, actorId);
        const proposal = {
            group: { name: LABELS.group, nodeKind: 'GROUP', parentId: null, basisPoints: 10000 },
            leaf: { name: LABELS.leaf, nodeKind: 'LEAF', parent: LABELS.group, basisPoints: 10000 },
            policy: LABELS.policy,
            note: 'Each sibling group totals 10000 bps. APPLY creates and explicitly activates one version.'
        };
        if (options.mode === 'PLAN') return { mode: 'PLAN', database: options.database, actorId: actorId.toHexString(), current, proposal, writes: false };
        const group = await scope.allocations.create({ actorId, input: { name: LABELS.group, nodeKind: 'GROUP', parentId: null } });
        const leaf = await scope.allocations.create({ actorId, input: { name: LABELS.leaf, nodeKind: 'LEAF', parentId: group._id } });
        const input = { name: LABELS.policy, shares: [
            { allocationId: group._id, basisPoints: 10000 },
            { allocationId: leaf._id, basisPoints: 10000 }
        ] };
        const policy = await scope.policies.createVersion({ actorId, input });
        await requireAdmin(scope, actorId);
        await scope.policies.activateVersion({ version: policy.version, actorId });
        const hierarchy = await scope.allocations.listHierarchy();
        verifyHierarchy(hierarchy, group._id, leaf._id);
        const expected = normalizeAllocationPolicyDraft(input, hierarchy);
        const active = await scope.policies.getActiveVersion();
        const state = await scope.policies.getState();
        const fence = await scope.readFence();
        requireCondition(fence.revision === current.hierarchyRevision + 2 && state.activeHierarchyRevision === fence.revision &&
            state.activePolicyId?.equals(policy._id) && state.activeVersion === 1 && state.lastVersion === 1 &&
            active?._id?.equals(policy._id) && active.version === 1 && active.name === expected.name &&
            JSON.stringify(active.entries) === JSON.stringify(expected.entries), 'Policy pointer, snapshot, or hierarchy revision verification failed.');
        const groupAudits = await scope.allocations.listAudits(group._id);
        const leafAudits = await scope.allocations.listAudits(leaf._id);
        const policyAudits = await scope.policies.listAudits(policy._id);
        requireCondition(groupAudits.length === 1 && leafAudits.length === 1 && policyAudits.length === 2 &&
            groupAudits[0].action === 'ALLOCATION_CREATED' && leafAudits[0].action === 'ALLOCATION_CREATED' &&
            policyAudits.some(a => a.action === 'POLICY_VERSION_CREATED') && policyAudits.some(a => a.action === 'POLICY_ACTIVATED') &&
            [...groupAudits, ...leafAudits, ...policyAudits].every(a => a.actorId?.equals(actorId)), 'Setup audit verification failed.');
        return { mode: 'APPLY', database: options.database, groupId: group._id.toHexString(), leafId: leaf._id.toHexString(), policyId: policy._id.toHexString(), version: active.version, hierarchyRevision: fence.revision, verified: true };
    });
}
