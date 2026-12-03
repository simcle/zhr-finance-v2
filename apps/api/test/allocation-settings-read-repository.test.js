import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { fixture, allocation, policy, clone, ROOT_ID, LEAF_ID } from '../test-support/allocation-settings-fixture.js';
import { AllocationSettingsQueryError, AllocationSettingsDataError, AllocationSettingsCatalogChangedError,
    AllocationSettingsNotFoundError } from '../src/modules/allocations/allocation-settings-read-repository.js';

const stringify = value => JSON.stringify(value);
test('Complete hierarchy preserves metadata/parents/statuses and exact public allowlist', async () => {
    const f = fixture(); const groupId = new ObjectId(), nestedLeafId = new ObjectId();
    f.state.allocations.push(allocation(groupId, 'Nested group', 'GROUP', ROOT_ID), allocation(nestedLeafId, 'Nested leaf', 'LEAF', groupId, 'INACTIVE'));
    f.state.allocations.push(allocation(new ObjectId(), 'Archived root', 'GROUP', null, 'ARCHIVED'));
    const before = stringify(f.state), result = await f.repo.hierarchy();
    assert.equal(result.hierarchyRevision, 2); assert.equal(result.items.length, 2);
    const root = result.items.find(node => node.id === ROOT_ID.toHexString());
    const nested = root.children.find(node => node.id === groupId.toHexString());
    assert.equal(nested.children[0].parentId, groupId.toHexString()); assert.equal(nested.children[0].status, 'INACTIVE');
    assert.equal(result.items[0].status, 'ARCHIVED');
    const inspect = nodes => { for (const node of nodes) {
        assert.deepEqual(Object.keys(node).sort(), ['children','description','id','name','nodeKind','parentId','status','version']); inspect(node.children);
    } }; inspect(result.items);
    assert.ok(!stringify(result).includes('PRIVATE')); assert.equal(stringify(f.state), before);
});
test('Hierarchy order is deterministic by name then ID at every level', async () => {
    const f = fixture(); const a = allocation(new ObjectId('507f1f77bcf86cd799439020'), 'Same', 'LEAF', ROOT_ID);
    const b = allocation(new ObjectId('507f1f77bcf86cd799439021'), 'Same', 'LEAF', ROOT_ID);
    f.state.allocations.push(b, a); const first = await f.repo.hierarchy(); f.state.allocations.reverse();
    assert.deepEqual(await f.repo.hierarchy(), first);
    assert.deepEqual(first.items[0].children.map(n => n.name), ['Leaf','Same','Same']);
    assert.equal(first.items[0].children[1].id, a._id.toHexString());
});
test('Initialized empty hierarchy and empty policy catalog are safe', async () => {
    const f = fixture(); f.empty(); assert.deepEqual(await f.repo.hierarchy(), { hierarchyRevision: 0, items: [] });
    const result = await f.repo.versions(); assert.deepEqual(result.items, []); assert.equal(result.pagination.total, 0);
    assert.equal(result.pagination.hasNext, false); assert.equal(result.pagination.nextSkip, null);
});
for (const kind of ['missing parent','root leaf','leaf children','cycle','bad status','bad version','bad name','bad description']) test(`Corrupt hierarchy fails closed: ${kind}`, async () => {
    const f = fixture(); const [root, leaf] = f.state.allocations;
    if (kind === 'missing parent') leaf.parentId = new ObjectId();
    if (kind === 'root leaf') leaf.parentId = null;
    if (kind === 'leaf children') f.state.allocations.push(allocation(new ObjectId(), 'Invalid', 'LEAF', LEAF_ID));
    if (kind === 'cycle') root.parentId = root._id;
    if (kind === 'bad status') root.status = 'UNKNOWN';
    if (kind === 'bad version') root.version = 0;
    if (kind === 'bad name') root.name = ' ';
    if (kind === 'bad description') leaf.description = null;
    await assert.rejects(f.repo.hierarchy()); assert.equal(f.calls.at(-1).method, 'endSession');
});
test('Version pagination is bounded, ordered, complete and duplicate-free', async () => {
    const f = fixture(); f.state.allocation_policy_versions = Array.from({length: 205}, (_, i) => policy(i + 1));
    f.state.allocation_policy_state[0].lastVersion = 205;
    const versions = []; let skip = 0, token;
    do {
        const page = await f.repo.versions({ limit: '100', skip: String(skip), ...(token ? { catalogVersion: token } : {}) });
        assert.ok(page.items.length <= 100); assert.equal(page.pagination.total, 205);
        versions.push(...page.items.map(p => p.version)); skip = page.pagination.nextSkip; token = page.pagination.catalogVersion;
    } while (skip !== null);
    assert.deepEqual(versions, Array.from({length: 205}, (_, i) => 205 - i)); assert.equal(new Set(versions).size, 205);
});
test('Version append causes explicit catalog conflict; first page restart gets new version', async () => {
    const f = fixture(), first = await f.repo.versions();
    f.state.allocation_policy_versions.push(policy(2)); f.state.allocation_policy_state[0].lastVersion = 2;
    await assert.rejects(f.repo.versions({ skip: '1', catalogVersion: first.pagination.catalogVersion }), AllocationSettingsCatalogChangedError);
    const current = await f.repo.versions(); assert.equal(current.items[0].version, 2); assert.notEqual(current.pagination.catalogVersion, first.pagination.catalogVersion);
});
test('Hierarchy/active pointer changes do not reorder immutable version pages', async () => {
    const f = fixture(), first = await f.repo.versions();
    f.state.allocation_hierarchy_control[0].revision++;
    f.state.allocation_policy_state[0].activePolicyId = null; f.state.allocation_policy_state[0].activeVersion = null;
    assert.deepEqual(await f.repo.versions({ catalogVersion: first.pagination.catalogVersion }), first);
});
test('Beyond-end pagination returns empty page with valid metadata', async () => {
    const f = fixture(); const token = (await f.repo.versions()).pagination.catalogVersion;
    const result = await f.repo.versions({ skip: '1000', catalogVersion: token }); assert.deepEqual(result.items, []); assert.equal(result.pagination.nextSkip, null);
});
for (const query of [{unknown:'x'},{limit:'0'},{limit:'101'},{limit:'1.5'},{limit:'01'},{limit:''},{limit:['1','2']},
    {skip:'-1'},{skip:'9007199254740992'},{skip:'1'},{catalogVersion:'bad'},{catalogVersion:['a'.repeat(64)]}]) test(`Strict pagination rejects ${stringify(query)}`, async () => {
    const f = fixture(); await assert.rejects(f.repo.versions(query), AllocationSettingsQueryError); assert.deepEqual(f.calls, []);
});
for (const version of ['0','-1','01','1.0','1e2','9007199254740992','abc','',undefined]) test(`Strict version rejects ${version}`, async () => {
    const f = fixture(); await assert.rejects(f.repo.version(version), AllocationSettingsQueryError); assert.deepEqual(f.calls, []);
});
test('Version details preserve immutable snapshot and exclude actor/private metadata', async () => {
    const f = fixture(); const before = stringify(f.state); const {policy: result} = await f.repo.version('1');
    assert.deepEqual(Object.keys(result).sort(), ['createdAt','entries','id','name','version']);
    for (const entry of result.entries) assert.deepEqual(Object.keys(entry).sort(), ['allocationId','basisPoints','name','nodeKind','parentId']);
    assert.equal(result.entries[0].basisPoints, 10000); assert.equal(result.entries[1].parentId, ROOT_ID.toHexString());
    assert.ok(!stringify(result).includes('PRIVATE')); assert.equal(stringify(f.state), before);
});
test('Unknown positive policy version is not found', async () => {
    await assert.rejects(fixture().repo.version('999'), AllocationSettingsNotFoundError);
});
test('Policy NONE normalizes absent persisted activeHierarchyRevision to DTO null', async () => {
    const f = fixture(); f.empty(); assert.deepEqual(await f.repo.active(), { policyState: { state: 'NONE', activePolicyId: null,
        activeVersion: null, activeHierarchyRevision: null, hierarchyRevision: 0 }, policy: null });
});
test('NONE also permits null revision and existing unactivated candidate versions', async () => {
    const f = fixture(); Object.assign(f.state.allocation_policy_state[0], { activePolicyId: null, activeVersion: null,
        activeHierarchyRevision: null, activatedAt: null, activatedBy: null });
    const result = await f.repo.active(); assert.equal(result.policyState.state, 'NONE'); assert.equal(result.policy, null);
});
test('CURRENT returns the referenced immutable snapshot with exact state DTO', async () => {
    const f = fixture(); const result = await f.repo.active();
    assert.deepEqual(result.policyState, { state: 'CURRENT', activePolicyId: policy()._id.toHexString(), activeVersion: 1,
        activeHierarchyRevision: 2, hierarchyRevision: 2 }); assert.equal(result.policy.version, 1);
});
test('STALE remains HTTP-success data with historical snapshot after valid hierarchy change', async () => {
    const f = fixture(); f.state.allocation_hierarchy_control[0].revision = 3; f.state.allocations[1].name = 'Renamed leaf';
    const result = await f.repo.active(); assert.equal(result.policyState.state, 'STALE');
    assert.equal(result.policy.entries[1].name, 'Leaf'); assert.equal(result.policyState.activeHierarchyRevision, 2);
});
for (const corrupt of ['missing state','missing control','partial pointer','invalid id','invalid version','bad counter','future revision',
    'missing active revision','missing snapshot','bad shares','missing allocation reference','invalid snapshot name','bad timestamp','bad activation actor']) test(`Corruption is not STALE or NONE: ${corrupt}`, async () => {
    const f = fixture(), state = f.state.allocation_policy_state[0];
    if (corrupt === 'missing state') f.state.allocation_policy_state = [];
    if (corrupt === 'missing control') f.state.allocation_hierarchy_control = [];
    if (corrupt === 'partial pointer') state.activePolicyId = null;
    if (corrupt === 'invalid id') state.activePolicyId = 'bad';
    if (corrupt === 'invalid version') state.activeVersion = 0;
    if (corrupt === 'bad counter') state.lastVersion = 0;
    if (corrupt === 'future revision') state.activeHierarchyRevision = 999;
    if (corrupt === 'missing active revision') delete state.activeHierarchyRevision;
    if (corrupt === 'missing snapshot') { state.activePolicyId = new ObjectId(); f.state.allocation_hierarchy_control[0].revision = 3; }
    if (corrupt === 'bad shares') { f.state.allocation_policy_versions[0].entries[1].basisPoints = 1; f.state.allocation_hierarchy_control[0].revision = 3; }
    if (corrupt === 'missing allocation reference') { f.state.allocations.pop(); f.state.allocation_hierarchy_control[0].revision = 3; }
    if (corrupt === 'invalid snapshot name') f.state.allocation_policy_versions[0].entries[1].name = '';
    if (corrupt === 'bad timestamp') state.activatedAt = new Date(NaN);
    if (corrupt === 'bad activation actor') state.activatedBy = 'bad';
    await assert.rejects(f.repo.active(), AllocationSettingsDataError); assert.equal(f.calls.at(-1).method, 'endSession');
});
test('Snapshot consistency prevents mixing concurrent revision/state/version reads', async () => {
    const f = fixture(); let changed = false;
    f.hooks.onRead = name => {
        if (name === 'allocation_hierarchy_control' && !changed) {
            changed = true; f.state.allocation_hierarchy_control[0].revision = 3;
            f.state.allocations[1].name = 'Renamed';
        }
    };
    const first = await f.repo.active(); assert.equal(first.policyState.state, 'CURRENT'); assert.equal(first.policyState.hierarchyRevision, 2);
    const next = await f.repo.active(); assert.equal(next.policyState.state, 'STALE'); assert.equal(next.policyState.hierarchyRevision, 3);
});
test('All operations are read-only and close sessions; no financial/audit/index/fence access', async () => {
    const f = fixture(), before = stringify(f.state);
    await f.repo.hierarchy(); await f.repo.versions(); await f.repo.version('1'); await f.repo.active();
    assert.equal(stringify(f.state), before); assert.equal(f.calls.filter(c => c.method === 'endSession').length, 4);
    assert.ok(f.calls.every(c => ['find','findOne','countDocuments','snapshot','endSession'].includes(c.method)));
    assert.ok(f.calls.every(c => !c.name || !/balance|ledger|audit/.test(c.name)));
});

test('Hierarchy revision and complete tree come from the same snapshot during concurrent creation', async () => {
    const f = fixture(); let changed = false;
    f.hooks.onRead = name => {
        if (name === 'allocation_hierarchy_control' && !changed) {
            changed = true; f.state.allocation_hierarchy_control[0].revision = 3;
            f.state.allocations.push(allocation(new ObjectId(), 'New leaf', 'LEAF', ROOT_ID));
        }
    };
    const first = await f.repo.hierarchy(); assert.equal(first.hierarchyRevision, 2); assert.equal(first.items[0].children.length, 1);
    const next = await f.repo.hierarchy(); assert.equal(next.hierarchyRevision, 3); assert.equal(next.items[0].children.length, 2);
});
test('Concurrent policy append cannot mix counter, total and returned page', async () => {
    const f = fixture(); let changed = false;
    f.hooks.onRead = name => {
        if (name === 'allocation_policy_state' && !changed) {
            changed = true; f.state.allocation_policy_state[0].lastVersion = 2; f.state.allocation_policy_versions.push(policy(2));
        }
    };
    const first = await f.repo.versions({ limit: '1' }); assert.equal(first.pagination.total, 1); assert.equal(first.items[0].version, 1);
    await assert.rejects(f.repo.versions({ limit: '1', skip: '1', catalogVersion: first.pagination.catalogVersion }), AllocationSettingsCatalogChangedError);
});
test('NONE with a leftover activation revision is corrupt, not an empty configuration', async () => {
    const f = fixture(); f.empty(); f.state.allocation_policy_state[0].activeHierarchyRevision = 0;
    await assert.rejects(f.repo.active(), AllocationSettingsDataError);
});
test('Counter/catalog disagreement and missing version cannot silently truncate list', async () => {
    const f = fixture(); f.state.allocation_policy_state[0].lastVersion = 2;
    await assert.rejects(f.repo.versions(), AllocationSettingsDataError);
    f.state.allocation_policy_versions.push(policy(3));
    await assert.rejects(f.repo.versions(), AllocationSettingsDataError);
});
test('Historical policy details are independent of current hierarchy names and status', async () => {
    const f = fixture(); const before = await f.repo.version('1');
    f.state.allocations[1].name = 'Changed'; f.state.allocations[1].status = 'ARCHIVED';
    assert.deepEqual(await f.repo.version('1'), before);
});
test('Corrupt immutable snapshot details fail explicitly', async () => {
    const f = fixture(); f.state.allocation_policy_versions[0].entries[0].basisPoints = 9999;
    await assert.rejects(f.repo.version('1'), AllocationSettingsDataError);
});
test('Existing domain validator rejects duplicated tree nodes from injected hierarchy reads', async () => {
    const f = fixture();
    f.repo.allocations.listHierarchy = async () => [{ ...clone(f.state.allocations[0]), children: [
        { ...clone(f.state.allocations[1]), children: [] }, { ...clone(f.state.allocations[1]), children: [] }
    ] }];
    await assert.rejects(f.repo.hierarchy(), AllocationSettingsDataError);
});

for(const index of [0,1])test(`CURRENT policy retains historical name after node ${index} rename`,async()=>{
 const f=fixture(),snapshot=stringify(f.state.allocation_policy_versions);f.state.allocations[index].name='Current renamed label';f.state.allocations[index].version++;
 const before=stringify(f.state),r=await f.repo.active();assert.equal(r.policyState.state,'CURRENT');assert.equal(r.policyState.hierarchyRevision,2);assert.equal(r.policy.entries[index].name,index===0?'Root':'Leaf');assert.equal(stringify(f.state.allocation_policy_versions),snapshot);assert.equal(stringify(f.state),before);assert.equal((await f.repo.administrationContext()).hierarchyRevision,2);
});
