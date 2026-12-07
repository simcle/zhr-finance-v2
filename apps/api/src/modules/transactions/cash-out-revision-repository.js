import {recognizeTransactionNumber,validatePostingTimestamp,wibPostingDate} from '../../../../../packages/contracts/src/transaction-number.js';
import {ObjectId} from 'mongodb';
import {ACCOUNT_TYPE} from '@zhr-finance/contracts';
import {CashOutRevisionError,CASH_OUT_REVISION_LIMITS} from './cash-out-revision-domain.js';
import {loadCashOutRevisionContext,validateCashOutRevisionGraph,CASH_OUT_READ_LIMITS,CashOutRevisionReadError} from './cash-out-revision-read.js';
import {normalizeCreateAllocationNode} from '../allocations/allocation-domain.js';
const invalid=()=>{throw new CashOutRevisionError('DATA_INVALID','Invalid Cash Out revision financial data');};
const options=session=>({session,maxTimeMS:5000,batchSize:25});
async function rows(cursor,cap){const result=[];try{for await(const row of cursor){if(result.length===cap)invalid();result.push(row);}return result;}finally{await cursor.close();}}
export class CashOutRevisionRepository {
    constructor({client,databaseName}){this.database=client.db(databaseName);this.transactions=this.database.collection('financial_transactions');}
    async component(record,session,{prospective=false}={}){
        try{return await loadCashOutRevisionContext({database:this.database,session,records:[record],includeComponent:true});}
        catch(error){if(error instanceof CashOutRevisionReadError){if(prospective&&error.code==='REVISION_LIMIT_EXCEEDED')throw new CashOutRevisionError('REVISION_LIMIT_EXCEEDED','Prospective component exceeds the supported read budget');invalid();}throw error;}
    }
    async source(sourceId,session){return (await rows(this.transactions.find({_id:sourceId},options(session)).limit(2),1))[0]??null;}
    async findByKey(actorId,key,session){return this.transactions.findOne({postedBy:actorId,idempotencyKey:key},options(session));}
    async one(name,query,session){return (await rows(this.database.collection(name).find(query,options(session)).limit(2),1))[0]??null;}
    async planInput(original,command,session){
        const component=await this.component(original,session),byId=new Map(component.records.map(row=>[String(row._id),row]));
        const compensation=component.records.find(row=>row.reversesTransactionId?.equals(original._id))??null;
        const lineage=[];let current=original;
        while(current.correctionTransactionId){
            const reversal=byId.get(String(current.correctionTransactionId)),parent=byId.get(String(reversal?.reversesTransactionId));
            if(!reversal||!parent||lineage.length>=CASH_OUT_READ_LIMITS.records)invalid();lineage.unshift({original:parent,reversal});current=parent;
        }
        const account=await this.one('physical_accounts',{_id:original.accountId},session);
        if(account&&(!Object.values(ACCOUNT_TYPE).includes(account.type)||typeof account.code!=='string'||!account.code.trim()||typeof account.name!=='string'||!account.name.trim()))invalid();
        const physicalGuard=await this.one('physical_account_balances',{accountId:original.accountId},session);
        const allocationGuard=await this.one('allocation_balances',{allocationId:original.allocationId},session);
        const physicalMovements=await rows(this.database.collection('physical_account_ledgers').find({transactionId:original._id},options(session)).limit(2),1);
        const allocationMovements=await rows(this.database.collection('allocation_ledgers').find({transactionId:original._id},options(session)).limit(2),1);
        const nodes=[],seen=new Set();let pending=original.allocationId;
        while(pending!==null){
            if(!(pending instanceof ObjectId)||seen.has(String(pending))||nodes.length===CASH_OUT_REVISION_LIMITS.allocationNodes)invalid();seen.add(String(pending));
            const node=await this.one('allocations',{_id:pending},session);if(!node)invalid();
            try{normalizeCreateAllocationNode({name:node.name,nodeKind:node.nodeKind,parentId:node.parentId});}catch{invalid();}
            nodes.push(node);pending=node.parentId;
        }
        if(await this.database.collection('allocations').findOne({parentId:original.allocationId},options(session)))invalid();
        return {component,input:{command,original,physicalMovements,allocationMovements,account,physicalGuard,allocationNodes:nodes,allocationGuard,lineage,compensation}};
    }
    async prospective({component,reversal,replacement,plan,session}){
        const records=[...component.records,reversal,...(replacement?[replacement]:[])];
        if(records.length>CASH_OUT_READ_LIMITS.records)throw new CashOutRevisionError('REVISION_LIMIT_EXCEEDED','Correction component exceeds the supported read bound');
        const ids=component.records.map(row=>row._id),ledgers=[];
        for(const [name,owner] of [['physical_account_ledgers','accountId'],['allocation_ledgers','allocationId']]){
            const stored=await rows(this.database.collection(name).find({transactionId:{$in:ids}},options(session)).limit(component.records.length+1),component.records.length);
            const impact=owner==='accountId'?plan.impact.physical:plan.impact.allocations[0];
            for(const step of impact.steps){const record=step.stage==='REVERSAL'?reversal:replacement;
                stored.push({transactionId:record._id,[owner]:record[owner],transactionType:record.type,entryNo:1,direction:step.direction,amount:step.amount,
                    sequence:step.sequence,balanceBefore:step.balanceBefore,balanceAfter:step.balanceAfter});}
            ledgers.push(stored);
        }
        try{validateCashOutRevisionGraph(records,...ledgers);}catch{invalid();}
    }
    async insertOperation({reversal,replacement,session}){
        if(!session?.inTransaction())throw Error('Cash Out revision insert requires an active transaction');
        if(reversal.type!=='CASH_OUT_REVERSAL'||reversal.status!=='POSTED'||!(reversal.reversesTransactionId instanceof ObjectId)||
            !(reversal.postedBy instanceof ObjectId)||(reversal.operation==='CORRECT_CASH_OUT')!==!!replacement)invalid();
        for(const [record,type] of [[reversal,'CASH_OUT_REVERSAL'],...(replacement?[[replacement,'CASH_OUT']]:[])]){
            try{const parsed=recognizeTransactionNumber(record.transactionNo,type);
                const at=validatePostingTimestamp(record.postedAt);
                if(record.type!==type||parsed.format!=='short'||parsed.postingDateWib!==wibPostingDate(at))invalid();
            }catch{invalid();}
        }
        await this.transactions.insertOne(reversal,{session});if(replacement)await this.transactions.insertOne(replacement,{session});
    }
}
