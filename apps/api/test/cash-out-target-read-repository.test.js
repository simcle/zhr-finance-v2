import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { CashOutTargetReadRepository, parseCashOutTargetQuery, selectCashOutTargets } from '../src/modules/allocations/cash-out-target-read-repository.js';

function node(name, nodeKind = 'GROUP', parentId = null, status = 'ACTIVE') {
    return { _id: new ObjectId(), name, nodeKind, parentId, status, children: [], createdBy: 'PRIVATE', balance: 999 };
}
function child(parent, name, kind = 'LEAF', status = 'ACTIVE') {
    const value = node(name, kind, parent._id, status); parent.children.push(value); return value;
}
function fixture(hierarchy = []) {
    const calls = [], session = { endSession: async () => { calls.push('endSession'); }, withTransaction: async (callback, options) => { calls.push(['transaction', options]); return callback(); } };
    const state = { hierarchy, fail: false };
    const client = {
        startSession: () => session,
        db: () => { throw new Error('Unexpected database access'); }
    };
    const allocations = { listHierarchy: async options => {
        calls.push('listHierarchy'); assert.equal(options.session, session);
        if (state.fail) throw new Error('PRIVATE database failure'); return state.hierarchy;
    } };
    return { state, calls, repo: new CashOutTargetReadRepository({ client, databaseName: 'test', allocations }) };
}

test('Includes ACTIVE LEAF only, excludes inactive/archived nodes and ancestors, preserves complete path', () => {
    const root = node('Root'); const group = child(root, 'Group', 'GROUP'); const leaf = child(group, 'Leaf');
    child(root, 'Inactive', 'LEAF', 'INACTIVE'); child(root, 'Archived', 'LEAF', 'ARCHIVED');
    const inactive = child(root, 'Disabled group', 'GROUP', 'INACTIVE'); child(inactive, 'Hidden');
    const archived = node('Archived root', 'GROUP', null, 'ARCHIVED'); child(archived, 'Hidden');
    const inactiveRoot = node('Inactive root', 'GROUP', null, 'INACTIVE'); child(inactiveRoot, 'Hidden');
    const archivedGroup = child(root, 'Archived group', 'GROUP', 'ARCHIVED'); child(archivedGroup, 'Hidden');
    assert.deepEqual(selectCashOutTargets([root, archived, inactiveRoot]), [{
        id: leaf._id.toHexString(), name: 'Leaf', path: [root, group, leaf].map(n => ({ id: n._id.toHexString(), name: n.name }))
    }]);
});
test('Ordering is deterministic by path names then ID, independent of source order', () => {
    const a = node('A'), b = node('B'); const a2 = child(a, 'Same'), a1 = child(a, 'Same'); const b1 = child(b, 'A');
    const expected = [a1, a2].sort((x,y) => x._id.toHexString() < y._id.toHexString() ? -1 : 1).map(n => n._id.toHexString()); expected.push(b1._id.toHexString());
    assert.deepEqual(selectCashOutTargets([b,a]).map(n => n.id), expected);
    a.children.reverse(); assert.deepEqual(selectCashOutTargets([a,b]).map(n => n.id), expected);
});
for (const corrupt of ['duplicate', 'invalid parent', 'leaf children', 'invalid status']) test(`Existing hierarchy validator rejects ${corrupt}`, () => {
    const root = node('Root'), leaf = child(root, 'Leaf');
    if (corrupt === 'duplicate') root.children.push(leaf);
    if (corrupt === 'invalid parent') leaf.parentId = new ObjectId();
    if (corrupt === 'leaf children') child(leaf, 'Invalid');
    if (corrupt === 'invalid status') leaf.status = 'UNKNOWN';
    assert.throws(() => selectCashOutTargets([root]));
});
test('Public target allowlist and original hierarchy immutability', () => {
    const root = node('Root'); child(root, 'Leaf'); const before = JSON.stringify(root);
    const [target] = selectCashOutTargets([root]);
    assert.deepEqual(Object.keys(target).sort(), ['id','name','path']);
    for (const part of target.path) assert.deepEqual(Object.keys(part).sort(), ['id','name']);
    assert.equal(JSON.stringify(root), before);
    assert.ok(!JSON.stringify(target).includes('PRIVATE'));
});
test('Read-only snapshot uses only hierarchy/control reads, never balances, fence or index writes', async () => {
    const root = node('Root'); child(root, 'Leaf'); const f = fixture([root]); await f.repo.list();
    assert.deepEqual(f.calls, [['transaction', {readPreference:'primary',readConcern:{level:'snapshot'}}], 'listHierarchy', 'endSession']);
});
test('Complete bounded pagination has no overlap or omissions', async () => {
    const root = node('Root'); for (let i=0;i<205;i++) child(root, String(i).padStart(3,'0'));
    const f = fixture([root]); const seen=[]; let skip=0, catalogVersion;
    do {
        const result=await f.repo.list({limit:'100',skip:String(skip),...(skip?{catalogVersion}:{})});
        assert.ok(result.items.length<=100); assert.equal(result.pagination.total,205);
        seen.push(...result.items.map(n=>n.id)); skip=result.pagination.nextSkip; catalogVersion=result.pagination.catalogVersion;
        assert.equal(result.pagination.hasNext,skip!==null);
    } while(skip!==null);
    assert.equal(seen.length,205);assert.equal(new Set(seen).size,205);
    assert.deepEqual(seen,selectCashOutTargets([root]).map(n=>n.id));
});
test('Default, empty and beyond-end pages have predictable metadata', async () => {
    const f=fixture(); const first=await f.repo.list();
    const {catalogVersion}=first.pagination;assert.match(catalogVersion,/^[a-f0-9]{64}$/);
    assert.deepEqual(first,{items:[],pagination:{limit:50,skip:0,total:0,hasNext:false,nextSkip:null,catalogVersion}});
    assert.deepEqual((await f.repo.list({limit:'1',skip:'999',catalogVersion})).items,[]);
    assert.equal(parseCashOutTargetQuery({limit:'100'}).limit,100);
});
test('Dataset change rejects stale page token; restart returns current dataset', async () => {
    const root=node('Root');child(root,'Leaf');const f=fixture([root]);
    const first=await f.repo.list();child(root,'New Leaf');
    await assert.rejects(f.repo.list({skip:'1',catalogVersion:first.pagination.catalogVersion}),/catalog changed/);
    assert.equal(f.calls.at(-1),'endSession');
    const current=await f.repo.list();assert.notEqual(current.pagination.catalogVersion,first.pagination.catalogVersion);
    assert.equal(current.pagination.total,2);
});
for (const query of [
    {limit:'0'},{limit:'101'},{limit:'-1'},{limit:'1.5'},{limit:'01'},{limit:''},{limit:['1','2']},
    {skip:'-1'},{skip:'9007199254740992'},{skip:'1'}, {status:'ACTIVE'},{balance:'1'},
    {catalogVersion:'-1'},{catalogVersion:'NaN'},{limit:'1e2'}
]) test(`Reject invalid query ${JSON.stringify(query)}`, async () => {
    const f=fixture();await assert.rejects(f.repo.list(query));assert.deepEqual(f.calls,[]);
});
test('Repository failures close snapshot session', async () => {
    const f=fixture();f.state.fail=true;await assert.rejects(f.repo.list());assert.equal(f.calls.at(-1),'endSession');
});

test('Production adapter reuses AllocationRepository using only snapshot find', async () => {
    const root = node('Root'); const leaf = child(root, 'Leaf');
    const raw = [{ ...root }, { ...leaf }];
    const calls = [];
    const session = { withTransaction: async callback => callback(), endSession: async () => { calls.push('endSession'); } };
    const client = {
        startSession: () => session,
        db: () => ({ collection: name => {
            // Constructor collection handles are harmless; only these reads exist.
            if (name === 'allocations') return {
                find: (filter, options) => {
                    assert.deepEqual(filter, {}); assert.equal(options.session, session); calls.push('allocations');
                    return { sort: () => ({ toArray: async () => raw }) };
                }
            };
            if (name === 'allocation_audits' || name === 'allocation_hierarchy_control') return {};
            throw new Error(`Unexpected collection: ${name}`);
        } })
    };
    const repo = new CashOutTargetReadRepository({ client, databaseName: 'in-memory' });
    const result = await repo.list();
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].id, leaf._id.toHexString());
    assert.match(result.pagination.catalogVersion, /^[a-f0-9]{64}$/);
    assert.deepEqual(calls, ['allocations', 'endSession']);
});
