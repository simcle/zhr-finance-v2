// Synthetic read-side triage fixtures only. No posting, repair or database calls.
import {BSON, ObjectId} from 'mongodb';
import {createAllocationReallocationPostingPlan,fingerprintAllocationReallocationCommand} from '../src/modules/transactions/allocation-reallocation-posting-domain.js';
import {fingerprintCashInCommand} from '../src/modules/transactions/financial-transaction-repository.js';

export const oid = n => new ObjectId(n.toString(16).padStart(24, '0'));
export const IDS = Object.freeze({group:1, source:2, destination:3, other:4, account:10, cashIn:20, reallocation:21, actor:90, unknown:999});
export const clone = value => BSON.deserialize(BSON.serialize({value})).value;
export const NOW = '2026-12-01T00:00:00.000Z';
const node = (n, kind, parent, status='ACTIVE') => ({_id:oid(n), name:`Synthetic ${n}`, nodeKind:kind, parentId:parent===null?null:oid(parent), status});
const stamp = '2026-11-02T00:00:00.000Z';
const cashInHash=tx=>fingerprintCashInCommand(Object.fromEntries(['accountId','amount','origin','transactionAt','description','idempotencyKey'].map(key=>[key,tx[key]])));

export function triageFixture() {
    const actor=oid(IDS.actor), command={sourceAllocationId:oid(IDS.source), destinationAllocationId:oid(IDS.destination), amount:40,
        transactionAt:new Date(stamp), idempotencyKey:'10000000-0000-4000-8000-000000000021', description:null};
    const plan=createAllocationReallocationPostingPlan({command, transactionId:oid(IDS.reallocation)});
    const ci={_id:oid(IDS.cashIn), transactionNo:'CI-20261101-'+'1'.repeat(32), type:'CASH_IN', status:'POSTED', accountId:oid(IDS.account),
        amount:100, origin:'MANUAL', transactionAt:new Date('2026-11-01T00:00:00Z'), description:null, policyId:oid(80), policyVersion:1,
        idempotencyKey:'10000000-0000-4000-8000-000000000020', postedBy:actor, postedAt:new Date('2026-11-01T00:00:00Z')};
    ci.requestHash=cashInHash(ci);
    const ar={_id:plan.transactionId, transactionNo:'AR-20261102-'+'2'.repeat(32), type:plan.transactionType, status:'POSTED',
        sourceAllocationId:plan.sourceAllocationId, destinationAllocationId:plan.destinationAllocationId, amount:plan.amount,
        transactionAt:plan.transactionAt, description:plan.description, idempotencyKey:plan.idempotencyKey, requestHash:plan.requestHash, postedBy:actor, postedAt:new Date(stamp)};
    const audit={createdBy:actor, createdAt:new Date(stamp)};
    const entries=plan.allocationMovements.map((m,i)=>({_id:oid(102+i), ...m, sequence:i===0?2:1, balanceBefore:i===0?100:0, balanceAfter:i===0?60:40, ...audit}));
    return {
        allocations:[node(IDS.group,'GROUP',null), node(IDS.source,'LEAF',IDS.group), node(IDS.destination,'LEAF',IDS.group)],
        allocation_hierarchy_control:[{_id:'GLOBAL',revision:1,fenceVersion:1}],
        financial_transactions:[ci,ar],
        allocation_ledgers:[{_id:oid(101), allocationId:oid(IDS.source), transactionId:ci._id, transactionType:'CASH_IN', entryNo:1, direction:'IN', amount:100, sequence:1, balanceBefore:0, balanceAfter:100, ...audit}, ...entries],
        allocation_balances:[{_id:oid(201),allocationId:oid(IDS.source),balance:60,sequence:2},{_id:oid(202),allocationId:oid(IDS.destination),balance:40,sequence:1}],
        physical_accounts:[{_id:oid(IDS.account),code:'SYNTHETIC',name:'Synthetic physical account',type:'BANK',status:'ACTIVE'}],
        physical_account_balances:[{_id:oid(203),accountId:oid(IDS.account),balance:100,version:1}],
        physical_account_ledgers:[{_id:oid(104),accountId:oid(IDS.account),transactionId:ci._id,entryNo:1,direction:'IN',amount:100,sequence:1,balanceBefore:0,balanceAfter:100,...audit}]
    };
}
const dest=f=>f.allocations.find(n=>n._id.equals(oid(IDS.destination)));
const ar=f=>f.financial_transactions.find(t=>t._id.equals(oid(IDS.reallocation)));
const counterpart=f=>f.allocation_ledgers.find(l=>l.transactionId.equals(oid(IDS.reallocation))&&l.direction==='IN');
function laterCredit(f) {
    const tx={...clone(f.financial_transactions[0]),_id:oid(22),transactionNo:'CI-20261103-'+'3'.repeat(32),amount:10,
        idempotencyKey:'10000000-0000-4000-8000-000000000022',transactionAt:new Date('2026-11-03T00:00:00Z'),postedAt:new Date('2026-11-03T00:00:00Z')};
    tx.requestHash=cashInHash(tx);
    f.financial_transactions.push(tx);
    f.allocation_ledgers.push({...clone(f.allocation_ledgers[0]),_id:oid(105),transactionId:tx._id,amount:10,sequence:3,balanceBefore:60,balanceAfter:70});
    f.physical_account_ledgers.push({...clone(f.physical_account_ledgers[0]),_id:oid(106),transactionId:tx._id,amount:10,sequence:2,balanceBefore:100,balanceAfter:110});
    Object.assign(f.allocation_balances[0],{balance:70,sequence:3});Object.assign(f.physical_account_balances[0],{balance:110,version:2});
}
const gap=f=>{dest(f).parentId=oid(IDS.unknown);};
const wrongAmount=f=>{Object.assign(counterpart(f),{amount:39,balanceAfter:39});};
const historical=f=>{
    for(const tx of f.financial_transactions){
        tx.postedAt=new Date('2026-10-02T00:00:00Z');tx.transactionAt=new Date(tx.postedAt);
        tx.transactionNo=tx.transactionNo.replace('20261101','20261002').replace('20261102','20261002');
        tx.requestHash=tx.type==='CASH_IN'?cashInHash(tx):fingerprintAllocationReallocationCommand(Object.fromEntries(['sourceAllocationId','destinationAllocationId','amount','transactionAt','description','idempotencyKey'].map(key=>[key,tx[key]])));
    }
    for(const row of [...f.allocation_ledgers,...f.physical_account_ledgers])row.createdAt=new Date('2026-10-02T00:00:00Z');
};

// Corrected fail-closed expectations. observedBeforeFix preserves the accepted triage reproduction.
export const TRIAGE_CASES = [
    {name:'valid',current:200,mutate:()=>{}},
    {name:'unknown-counterpart-parent',current:500,observedBeforeFix:200,expectedAfterFix:500,mutate:gap},
    {name:'missing-counterpart-metadata',current:500,mutate:f=>{f.allocations=f.allocations.filter(n=>!n._id.equals(oid(IDS.destination)));}},
    {name:'missing-counterpart-ledger',current:500,mutate:f=>{f.allocation_ledgers=f.allocation_ledgers.filter(l=>!l._id.equals(counterpart(f)._id));}},
    {name:'missing-selected-parent',current:500,mutate:f=>{f.allocations=f.allocations.filter(n=>!n._id.equals(oid(IDS.group)));}},
    {name:'counterpart-parent-is-leaf',current:500,observedBeforeFix:200,expectedAfterFix:500,mutate:f=>{f.allocations.push(node(IDS.other,'LEAF',IDS.group));dest(f).parentId=oid(IDS.other);}},
    {name:'counterpart-parent-invalid-status',current:500,observedBeforeFix:200,expectedAfterFix:500,mutate:f=>{f.allocations.push(node(IDS.other,'GROUP',IDS.group,'INVALID'));dest(f).parentId=oid(IDS.other);}},
    {name:'counterpart-root-leaf',current:500,mutate:f=>{dest(f).parentId=null;}},
    {name:'incorrect-source',current:500,mutate:f=>{f.allocations.push(node(IDS.other,'LEAF',IDS.group));ar(f).sourceAllocationId=oid(IDS.other);}},
    {name:'incorrect-destination',current:500,mutate:f=>{f.allocations.push(node(IDS.other,'LEAF',IDS.group));ar(f).destinationAllocationId=oid(IDS.other);}},
    {name:'incorrect-counterpart-owner',current:500,mutate:f=>{counterpart(f).allocationId=oid(IDS.other);}},
    {name:'incorrect-direction',current:500,mutate:f=>{Object.assign(counterpart(f),{direction:'OUT',sequence:2,balanceBefore:80,balanceAfter:40});}},
    {name:'incorrect-amount',current:500,mutate:wrongAmount},
    {name:'duplicate-counterpart',current:500,mutate:f=>{f.allocation_ledgers.push({...clone(counterpart(f)),_id:oid(107),entryNo:3,sequence:2});}},
    {name:'orphan-parent-transaction',current:500,mutate:f=>{f.financial_transactions=f.financial_transactions.filter(t=>!t._id.equals(oid(IDS.reallocation)));}},
    {name:'invalid-parent-transaction-type',current:500,mutate:f=>{ar(f).type='UNSUPPORTED';}},
    {name:'gap-outside-month',current:500,observedBeforeFix:200,expectedAfterFix:500,mutate:f=>{historical(f);gap(f);}},
    {name:'gap-outside-page',current:500,observedBeforeFix:200,expectedAfterFix:500,mutate:f=>{laterCredit(f);gap(f);}},
    {name:'valid-outside-page',current:200,mutate:laterCredit},
    {name:'wrong-amount-outside-month',current:500,mutate:f=>{historical(f);wrongAmount(f);}},
    {name:'wrong-amount-outside-page',current:500,mutate:f=>{laterCredit(f);wrongAmount(f);}},
    {name:'valid-history-outside-month',current:200,mutate:historical},
    ...['INACTIVE','ARCHIVED'].map(status=>({name:'counterpart-'+status.toLowerCase(),current:200,mutate:f=>{dest(f).status=status;}})),
    ...['INACTIVE','ARCHIVED'].map(status=>({name:'parent-'+status.toLowerCase(),current:200,mutate:f=>{f.allocations[0].status=status;}})),
    {name:'sequence-gap-is-not-parent-gap',current:200,mutate:f=>{counterpart(f).sequence=5;}},
    {name:'invalid-balance-transition',current:500,mutate:f=>{counterpart(f).balanceAfter=41;}},
    {name:'unrelated-global-parent-gap',current:200,mutate:f=>{f.allocations.push(node(IDS.other,'LEAF',IDS.unknown));}},
    {name:'missing-parent-reference',current:500,mutate:f=>{delete dest(f).parentId;}},
    {name:'malformed-parent-reference',current:500,mutate:f=>{dest(f).parentId=[oid(IDS.group)];}},
    {name:'counterpart-invalid-name',current:500,mutate:f=>{dest(f).name='';}},
    {name:'counterpart-invalid-status',current:500,mutate:f=>{dest(f).status='INVALID';}},
    {name:'counterpart-parent-invalid-shape',current:500,mutate:f=>{f.allocations.push({...node(IDS.other,'GROUP',IDS.group),name:''});dest(f).parentId=oid(IDS.other);}},
    {name:'valid-different-parent',current:200,mutate:f=>{f.allocations.push(node(IDS.other,'GROUP',IDS.group));dest(f).parentId=oid(IDS.other);}},
    {name:'same-reallocation-owner',current:500,mutate:f=>{ar(f).destinationAllocationId=ar(f).sourceAllocationId;}},
    ...[null,'malformed',{id:'malformed'}].map((value,i)=>({name:'malformed-source-'+i,current:500,mutate:f=>{ar(f).sourceAllocationId=value;}})),
    {name:'missing-source-reference',current:500,mutate:f=>{delete ar(f).sourceAllocationId;}},
    {name:'malformed-source-array',current:500,mutate:f=>{ar(f).sourceAllocationId=[oid(IDS.source)];}}
];

export function scenario(name) {
    const selected=TRIAGE_CASES.find(c=>c.name===name);
    if(!selected)throw new Error('Unknown triage case');
    const data=triageFixture();selected.mutate(data);return {data,...selected};
}
