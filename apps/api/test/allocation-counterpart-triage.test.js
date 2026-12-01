import test from 'node:test';
import assert from 'node:assert/strict';
import {BSON} from 'mongodb';
import {IDS,oid,triageFixture,scenario,TRIAGE_CASES} from '../integration-support/allocation-counterpart-triage-fixtures.mjs';
import {classifyAllocationMovement,validateAllocationMovementLeaf} from '../src/modules/reports/allocation-movement-read-repository.js';

test('Minimal triage fixture preserves persisted Reallocation identities and conservation',()=>{
    const f=triageFixture(),tx=f.financial_transactions[1],ledgers=f.allocation_ledgers.filter(l=>l.transactionId.equals(tx._id));
    const result=classifyAllocationMovement({...tx,ledgers},oid(IDS.source).toHexString());
    assert.equal(result.category,'reallocationOut');assert.equal(result.row.amount,40);
    assert.equal(ledgers.reduce((n,l)=>n+(l.direction==='IN'?l.amount:-l.amount),0),0);
    assert.equal(f.allocation_balances.reduce((n,g)=>n+g.balance,0),f.physical_account_balances[0].balance);
});
test('Unknown-parent reproduction changes only counterpart current metadata',()=>{
    const base=triageFixture(),broken=scenario('unknown-counterpart-parent').data;
    assert.deepEqual(broken.financial_transactions,base.financial_transactions);assert.deepEqual(broken.allocation_ledgers,base.allocation_ledgers);
    assert.deepEqual(broken.allocation_balances,base.allocation_balances);
    assert.equal(broken.allocations[2].parentId.toHexString(),oid(IDS.unknown).toHexString());
    assert.ok(!broken.allocations.some(n=>n._id.equals(oid(IDS.unknown))));
});
test('Current LEAF shape validator accepts unresolved but well-formed parent; not a fix expectation',()=>{
    const f=scenario('unknown-counterpart-parent').data;
    assert.equal(validateAllocationMovementLeaf(f.allocations[2],oid(IDS.destination).toHexString()).parentId,oid(IDS.unknown).toHexString());
    assert.equal(scenario('unknown-counterpart-parent').expectedAfterFix,500);
});
test('Valid historical INACTIVE/ARCHIVED counterparts retain read eligibility',()=>{
    for(const status of ['inactive','archived']){const f=scenario('counterpart-'+status).data;assert.equal(validateAllocationMovementLeaf(f.allocations[2],oid(IDS.destination).toHexString()).status,status.toUpperCase());}
});
test('Triage scenarios are bounded, deterministic, distinct and reject unknown names',()=>{
    assert.equal(new Set(TRIAGE_CASES.map(c=>c.name)).size,TRIAGE_CASES.length);
    for(const c of TRIAGE_CASES){const a=scenario(c.name).data,b=scenario(c.name).data;assert.equal(BSON.EJSON.stringify(a),BSON.EJSON.stringify(b));assert.ok(Object.values(a).reduce((n,r)=>n+r.length,0)<=25);}
    assert.throws(()=>scenario('not-allowed'));
});
