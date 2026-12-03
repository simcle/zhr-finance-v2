
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';

import {
    ALLOCATION_STATUS
} from '@zhr-finance/contracts';

import {
    AllocationPolicyValidationError,
    normalizeAllocationPolicyDraft,
    distributeAllocationAmount,
    samePolicyStructure
} from '../src/modules/allocations/allocation-policy-domain.js';

function fixture() {
    const ids = {
        root: new ObjectId(),
        operational: new ObjectId(),
        rent: new ObjectId(),
        internet: new ObjectId(),
        reserve: new ObjectId()
    };

    const makeNode = (
        id,
        name,
        nodeKind,
        parentId,
        children = []
    ) => ({
        _id: id,
        name,
        nodeKind,
        parentId,
        status: ALLOCATION_STATUS.ACTIVE,
        children
    });

    const rent = makeNode(
        ids.rent,
        'Listrik',
        'LEAF',
        ids.operational
    );

    const internet = makeNode(
        ids.internet,
        'Internet',
        'LEAF',
        ids.operational
    );

    const operational = makeNode(
        ids.operational,
        'Operasional',
        'GROUP',
        ids.root,
        [rent, internet]
    );

    const reserve = makeNode(
        ids.reserve,
        'Cadangan',
        'LEAF',
        ids.root
    );

    const root = makeNode(
        ids.root,
        'Penerimaan',
        'GROUP',
        null,
        [operational, reserve]
    );

    const shares = [
        { allocationId: ids.root, basisPoints: 10000 },
        { allocationId: ids.operational, basisPoints: 6000 },
        { allocationId: ids.reserve, basisPoints: 4000 },
        { allocationId: ids.rent, basisPoints: 7000 },
        { allocationId: ids.internet, basisPoints: 3000 }
    ];

    return {
        ids,
        root,
        operational,
        rent,
        internet,
        reserve,
        roots: [root],
        shares
    };
}

function draft(f) {
    return normalizeAllocationPolicyDraft({
        name: 'Default Cash In Policy',
        shares: f.shares
    }, f.roots);
}

function amountFor(rows, allocationId) {
    const result = rows.find(
        (row) =>
            row.allocationId.equals(allocationId)
    );

    assert.ok(result);
    return result.amount;
}

function sumAmounts(rows) {
    return rows.reduce(
        (total, row) => total + row.amount,
        0
    );
}

test('Snapshots the full ACTIVE allocation hierarchy', () => {
    const f = fixture();
    const policy = draft(f);

    assert.equal(
        policy.name,
        'Default Cash In Policy'
    );
    assert.equal(policy.entries.length, 5);

    const operational = policy.entries.find(
        (entry) =>
            entry.allocationId.equals(
                f.ids.operational
            )
    );

    assert.equal(operational.name, 'Operasional');
    assert.equal(operational.nodeKind, 'GROUP');
    assert.equal(operational.basisPoints, 6000);
    assert.ok(
        operational.parentId.equals(f.ids.root)
    );

    f.operational.name = 'Changed Later';

    assert.equal(
        operational.name,
        'Operasional'
    );
});

test('Distributes 101 Rupiah through nested groups exactly', () => {
    const f = fixture();

    const rows = distributeAllocationAmount({
        policy: draft(f),
        amount: 101
    });

    assert.equal(rows.length, 3);
    assert.equal(amountFor(rows, f.ids.rent), 43);
    assert.equal(amountFor(rows, f.ids.internet), 18);
    assert.equal(amountFor(rows, f.ids.reserve), 40);
    assert.equal(sumAmounts(rows), 101);
});

test('Largest remainder breaks equal fractions by allocation ID', () => {
    const f = fixture();

    f.shares = f.shares.map((entry) => {
        if (
            entry.allocationId.equals(
                f.ids.operational
            ) ||
            entry.allocationId.equals(
                f.ids.reserve
            ) ||
            entry.allocationId.equals(
                f.ids.rent
            ) ||
            entry.allocationId.equals(
                f.ids.internet
            )
        ) {
            return {
                ...entry,
                basisPoints: 5000
            };
        }

        return entry;
    });

    const rows = distributeAllocationAmount({
        policy: draft(f),
        amount: 1
    });

    assert.equal(amountFor(rows, f.ids.rent), 1);
    assert.equal(amountFor(rows, f.ids.internet), 0);
    assert.equal(amountFor(rows, f.ids.reserve), 0);
    assert.equal(sumAmounts(rows), 1);
});

test('Zero Rupiah calculation retains every LEAF', () => {
    const f = fixture();

    const rows = distributeAllocationAmount({
        policy: draft(f),
        amount: 0
    });

    assert.equal(rows.length, 3);
    assert.ok(rows.every((row) => row.amount === 0));
});

test('MAX_SAFE_INTEGER is distributed without unsafe multiplication', () => {
    const f = fixture();

    const amount = Number.MAX_SAFE_INTEGER;

    const rows = distributeAllocationAmount({
        policy: draft(f),
        amount
    });

    assert.equal(sumAmounts(rows), amount);

    for (const row of rows) {
        assert.ok(Number.isSafeInteger(row.amount));
        assert.ok(row.amount >= 0);
    }
});

test('Conserves every Rupiah for amounts 1 through 200', () => {
    const f = fixture();
    const policy = draft(f);

    for (let amount = 1; amount <= 200; amount++) {
        const rows = distributeAllocationAmount({
            policy,
            amount
        });

        assert.equal(
            sumAmounts(rows),
            amount,
            `Failed reconciliation at Rp${amount}`
        );

        assert.ok(
            rows.every(
                (row) =>
                    Number.isSafeInteger(row.amount) &&
                    row.amount >= 0
            )
        );
    }
});

test('Multiple root GROUPs share a virtual 100 percent root', () => {
    const f = fixture();

    const secondRootId = new ObjectId();
    const secondLeafId = new ObjectId();

    f.roots.push({
        _id: secondRootId,
        name: 'Root Kedua',
        nodeKind: 'GROUP',
        parentId: null,
        status: 'ACTIVE',
        children: [{
            _id: secondLeafId,
            name: 'Leaf Kedua',
            nodeKind: 'LEAF',
            parentId: secondRootId,
            status: 'ACTIVE',
            children: []
        }]
    });

    f.shares = f.shares.map((entry) =>
        entry.allocationId.equals(f.ids.root)
            ? { ...entry, basisPoints: 6000 }
            : entry
    );

    f.shares.push(
        {
            allocationId: secondRootId,
            basisPoints: 4000
        },
        {
            allocationId: secondLeafId,
            basisPoints: 10000
        }
    );

    const rows = distributeAllocationAmount({
        policy: draft(f),
        amount: 101
    });

    assert.equal(
        amountFor(rows, secondLeafId),
        40
    );
    assert.equal(sumAmounts(rows), 101);
});

test('Zero basis points are allowed without dropping a LEAF', () => {
    const f = fixture();

    f.shares = f.shares.map((entry) => {
        if (
            entry.allocationId.equals(
                f.ids.operational
            )
        ) {
            return { ...entry, basisPoints: 0 };
        }

        if (
            entry.allocationId.equals(
                f.ids.reserve
            )
        ) {
            return { ...entry, basisPoints: 10000 };
        }

        return entry;
    });

    const rows = distributeAllocationAmount({
        policy: draft(f),
        amount: 5
    });

    assert.equal(amountFor(rows, f.ids.rent), 0);
    assert.equal(amountFor(rows, f.ids.internet), 0);
    assert.equal(amountFor(rows, f.ids.reserve), 5);
});

test('Rejects missing ACTIVE allocation shares', () => {
    const f = fixture();

    f.shares = f.shares.filter(
        (entry) =>
            !entry.allocationId.equals(
                f.ids.internet
            )
    );

    assert.throws(
        () => draft(f),
        AllocationPolicyValidationError
    );
});

test('Rejects unknown allocation shares', () => {
    const f = fixture();

    f.shares.push({
        allocationId: new ObjectId(),
        basisPoints: 0
    });

    assert.throws(
        () => draft(f),
        AllocationPolicyValidationError
    );
});

test('Rejects duplicate allocation shares', () => {
    const f = fixture();

    f.shares.push({
        ...f.shares[0]
    });

    assert.throws(
        () => draft(f),
        AllocationPolicyValidationError
    );
});

test('Rejects invalid basis point values', () => {
    for (const basisPoints of [
        -1,
        10001,
        1.5,
        '6000',
        null,
        NaN,
        Infinity
    ]) {
        const f = fixture();

        f.shares[1] = {
            ...f.shares[1],
            basisPoints
        };

        assert.throws(
            () => draft(f),
            AllocationPolicyValidationError
        );
    }
});

test('Rejects forged policy metadata and invalid names', () => {
    const f = fixture();

    for (const name of [
        '',
        '   ',
        'X'.repeat(121),
        123
    ]) {
        assert.throws(
            () => normalizeAllocationPolicyDraft({
                name,
                shares: f.shares
            }, f.roots),
            AllocationPolicyValidationError
        );
    }

    for (const field of [
        'version',
        'status',
        'active',
        'createdBy',
        'actorId'
    ]) {
        assert.throws(
            () => normalizeAllocationPolicyDraft({
                name: 'Protected',
                shares: f.shares,
                [field]: 'FORGED'
            }, f.roots),
            AllocationPolicyValidationError
        );
    }

    assert.throws(
        () => normalizeAllocationPolicyDraft({
            name: 'Protected',
            shares: [
                {
                    ...f.shares[0],
                    percentage: 100
                },
                ...f.shares.slice(1)
            ]
        }, f.roots),
        AllocationPolicyValidationError
    );
});

test('Rejects root shares that do not total 100 percent', () => {
    const f = fixture();

    f.shares[0] = {
        ...f.shares[0],
        basisPoints: 9999
    };

    assert.throws(
        () => draft(f),
        AllocationPolicyValidationError
    );
});

test('Rejects nested siblings that do not total 100 percent', () => {
    const f = fixture();

    f.shares = f.shares.map((entry) =>
        entry.allocationId.equals(f.ids.rent)
            ? { ...entry, basisPoints: 6999 }
            : entry
    );

    assert.throws(
        () => draft(f),
        AllocationPolicyValidationError
    );
});

test('Inactive branches and their descendants are excluded', () => {
    const f = fixture();

    const inactiveLeafId = new ObjectId();

    f.root.children.push({
        _id: inactiveLeafId,
        name: 'Inactive Leaf',
        nodeKind: 'LEAF',
        parentId: f.ids.root,
        status: ALLOCATION_STATUS.INACTIVE,
        children: []
    });

    const inactiveGroupId = new ObjectId();

    f.root.children.push({
        _id: inactiveGroupId,
        name: 'Archived Branch',
        nodeKind: 'GROUP',
        parentId: f.ids.root,
        status: ALLOCATION_STATUS.ARCHIVED,
        children: [{
            _id: new ObjectId(),
            name: 'Descendant',
            nodeKind: 'LEAF',
            parentId: inactiveGroupId,
            status: ALLOCATION_STATUS.ACTIVE,
            children: []
        }]
    });

    const policy = draft(f);

    assert.equal(policy.entries.length, 5);
    assert.ok(
        !policy.entries.some(
            (entry) =>
                entry.allocationId.equals(
                    inactiveLeafId
                )
        )
    );
});

test('Rejects an ACTIVE GROUP without eligible children', () => {
    const f = fixture();

    f.operational.children = [];

    f.shares = f.shares.filter(
        (entry) =>
            !entry.allocationId.equals(f.ids.rent) &&
            !entry.allocationId.equals(f.ids.internet)
    );

    assert.throws(
        () => draft(f),
        AllocationPolicyValidationError
    );
});

test('Rejects corrupted hierarchy relationships', () => {
    const leafWithChildren = fixture();

    leafWithChildren.reserve.children.push({
        _id: new ObjectId(),
        name: 'Invalid Child',
        nodeKind: 'LEAF',
        parentId: leafWithChildren.ids.reserve,
        status: 'ACTIVE',
        children: []
    });

    assert.throws(
        () => draft(leafWithChildren),
        AllocationPolicyValidationError
    );

    const wrongParent = fixture();

    wrongParent.operational.parentId = new ObjectId();

    assert.throws(
        () => draft(wrongParent),
        AllocationPolicyValidationError
    );

    const duplicate = fixture();

    duplicate.root.children.push(duplicate.reserve);

    assert.throws(
        () => draft(duplicate),
        AllocationPolicyValidationError
    );
});

test('Rejects negative, fractional and unsafe distribution amounts', () => {
    const f = fixture();
    const policy = draft(f);

    for (const amount of [
        -1,
        1.5,
        '1000',
        NaN,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1
    ]) {
        assert.throws(
            () => distributeAllocationAmount({
                policy,
                amount
            }),
            AllocationPolicyValidationError
        );
    }
});

test('Rejects tampered policy snapshots during distribution', () => {
    const f = fixture();

    const modifiedShares = draft(f);

    const rent = modifiedShares.entries.find(
        (entry) =>
            entry.allocationId.equals(f.ids.rent)
    );

    rent.basisPoints = 6999;

    assert.throws(
        () => distributeAllocationAmount({
            policy: modifiedShares,
            amount: 100
        }),
        AllocationPolicyValidationError
    );

    const modifiedParent = draft(f);

    const internet = modifiedParent.entries.find(
        (entry) =>
            entry.allocationId.equals(f.ids.internet)
    );

    internet.parentId = new ObjectId();

    assert.throws(
        () => distributeAllocationAmount({
            policy: modifiedParent,
            amount: 100
        }),
        AllocationPolicyValidationError
    );
});

test('Structural compatibility ignores labels only, preserves metadata and exact rounding',()=>{
 const f=fixture(),stored=draft(f),before=JSON.stringify(stored);f.root.name='New root';f.rent.name='New leaf';const current=draft(f);
 assert.equal(samePolicyStructure(stored,current),true);for(const amount of [0,1,101,100001,Number.MAX_SAFE_INTEGER])assert.deepEqual(distributeAllocationAmount({policy:stored,amount}),distributeAllocationAmount({policy:current,amount}));assert.equal(JSON.stringify(stored),before);
});
for(const defect of ['id','parent','kind','coverage','shares','duplicate','cycle','name','policy name','extra field'])test(`Compatibility rejects invalid snapshot ${defect}`,()=>{
 const f=fixture(),stored=draft(f),current=draft(f),entry=stored.entries.find(e=>e.allocationId.equals(f.ids.rent));
 if(defect==='id')entry.allocationId='bad';if(defect==='parent')entry.parentId=new ObjectId();if(defect==='kind')entry.nodeKind='OTHER';if(defect==='coverage')stored.entries.pop();if(defect==='shares')entry.basisPoints=1;if(defect==='duplicate')stored.entries.push({...entry});if(defect==='cycle')stored.entries.find(e=>e.allocationId.equals(f.ids.root)).parentId=f.ids.operational;if(defect==='name')entry.name=' ';if(defect==='policy name')stored.name='';if(defect==='extra field')entry.privateField=true;
 assert.throws(()=>samePolicyStructure(stored,current),AllocationPolicyValidationError);
});
for(const change of ['new identity','new parent','new kind','new coverage','ineligible','changed shares'])test(`Current hierarchy incompatibility fails closed: ${change}`,()=>{
 const f=fixture(),stored=draft(f);
 if(change==='new identity'){f.rent._id=new ObjectId();f.shares[3].allocationId=f.rent._id;}
 if(change==='new parent'){f.operational.children=[f.internet];f.root.children.push(f.rent);f.rent.parentId=f.ids.root;f.shares[1].basisPoints=4000;f.shares[3].basisPoints=2000;f.shares[4].basisPoints=10000;}
 if(change==='new kind'){f.rent.nodeKind='GROUP';f.rent.children=[{_id:new ObjectId(),name:'Child',nodeKind:'LEAF',parentId:f.rent._id,status:'ACTIVE',children:[]}];f.shares.push({allocationId:f.rent.children[0]._id,basisPoints:10000});}
 if(change==='new coverage'){f.reserve._id=new ObjectId();}
 if(change==='ineligible')f.rent.status='INACTIVE';
 if(change==='changed shares'){f.shares[3].basisPoints=6000;f.shares[4].basisPoints=4000;}
 try{const current=draft(f);assert.equal(samePolicyStructure(stored,current),false);}catch(e){assert.ok(e instanceof AllocationPolicyValidationError);}
});
