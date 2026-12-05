import {ObjectId} from 'mongodb';
import {randomUUID} from 'node:crypto';
import {fingerprintCashOutCommand} from '../src/modules/transactions/cash-out-posting-domain.js';
import {fingerprintCashInCommand} from '../src/modules/transactions/financial-transaction-repository.js';
export const co04id=n=>new ObjectId(n.toString(16).padStart(24,'0'));
export function co04Fixture({actorId=co04id(500),balance=500,amount=1000,sourceAt=new Date('2026-12-02T03:00:00Z')}={}){
    const id=co04id,accountId=id(400),allocationId=id(800),policyId=id(600),group=id(700),at=new Date(sourceAt);
    const original={_id:id(10000),transactionNo:'CO-20261202-'+randomUUID().replaceAll('-','').toUpperCase(),type:'CASH_OUT',status:'POSTED',amount,accountId,allocationId,
        postedBy:actorId,postedAt:at,transactionAt:new Date('2026-11-01T03:00:00Z'),description:'Synthetic CO04 source',idempotencyKey:randomUUID()};
    original.requestHash=fingerprintCashOutCommand(Object.fromEntries(['accountId','allocationId','amount','transactionAt','description','idempotencyKey'].map(key=>[key,original[key]])));
    const funding={_id:id(9999),transactionNo:'CI-20261201-'+randomUUID().replaceAll('-','').toUpperCase(),type:'CASH_IN',status:'POSTED',amount:balance+amount,accountId,
        origin:'MANUAL',policyId,policyVersion:1,postedBy:actorId,postedAt:new Date('2026-12-01T03:00:00Z'),transactionAt:new Date('2026-12-01T03:00:00Z'),description:null,idempotencyKey:randomUUID()};
    funding.requestHash=fingerprintCashInCommand(Object.fromEntries(['accountId','amount','origin','transactionAt','description','idempotencyKey'].map(key=>[key,funding[key]])));
    const entries=[{transactionId:funding._id,direction:'IN',amount:funding.amount,sequence:1,balanceBefore:0,balanceAfter:funding.amount,createdAt:funding.postedAt},
        {transactionId:original._id,direction:'OUT',amount,sequence:2,balanceBefore:funding.amount,balanceAfter:balance,createdAt:at}];
    const nodes=[{_id:group,name:'Synthetic group',nodeKind:'GROUP',parentId:null,status:'ACTIVE',version:1},
        {_id:allocationId,name:'Synthetic source leaf',nodeKind:'LEAF',parentId:group,status:'ACTIVE',version:1},
        {_id:id(801),name:'Synthetic other leaf',nodeKind:'LEAF',parentId:group,status:'ACTIVE',version:1}];
    const data={physical_accounts:[{_id:accountId,code:'CO04-CASH-A',name:'Synthetic cash A',type:'CASH',status:'ACTIVE',version:1},{_id:id(401),code:'CO04-CASH-B',name:'Synthetic cash B',type:'BANK',status:'ACTIVE',version:1}],
        allocations:nodes,allocation_hierarchy_control:[{_id:'GLOBAL',revision:1,fenceVersion:1}],
        allocation_policy_versions:[{_id:policyId,version:1,name:'Synthetic historical policy',hierarchyRevision:1,createdAt:funding.postedAt,createdBy:actorId,
            entries:nodes.map(node=>({allocationId:node._id,parentId:node.parentId,name:node.name,nodeKind:node.nodeKind,basisPoints:node._id.equals(id(801))?0:10000}))}],
        allocation_policy_state:[{_id:'GLOBAL',activePolicyId:policyId,activeVersion:1,lastVersion:1,activationRevision:1,activeHierarchyRevision:1}],
        financial_transactions:[funding,original],physical_account_balances:[{accountId,balance,version:2},{accountId:id(401),balance:0,version:0}],
        allocation_balances:[{allocationId,balance,sequence:2},{allocationId:id(801),balance:0,sequence:0}],
        physical_account_ledgers:entries.map((entry,index)=>({...entry,_id:id(20000+index),entryNo:1,accountId,createdBy:actorId})),
        allocation_ledgers:entries.map((entry,index)=>({...entry,_id:id(30000+index),entryNo:1,allocationId,transactionType:index?'CASH_OUT':'CASH_IN',createdBy:actorId}))};
    return {data,original,funding,accountId,allocationId,group,policyId};
}
