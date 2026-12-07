import {recognizeTransactionNumber,validatePostingTimestamp,wibPostingDate} from '../../../../../packages/contracts/src/transaction-number.js';
import { ObjectId } from 'mongodb';
import { CashInRevisionError } from './cash-in-revision-domain.js';
import { loadCashInRevisionContext, REVISION_READ_LIMITS } from './cash-in-revision-read.js';
const invalid=()=>{throw new CashInRevisionError('DATA_INVALID','Invalid Cash In revision financial data');};
export async function revisionRows(cursor,cap=10000){
    const rows=[];try{for await(const row of cursor){if(rows.length===cap)invalid();rows.push(row);}return rows;}finally{await cursor.close();}
}
export class CashInRevisionRepository {
    constructor({client,databaseName}){this.database=client.db(databaseName);this.transactions=this.database.collection('financial_transactions');}
    async component(record,session){
        return loadCashInRevisionContext({database:this.database,session,records:[record],includeComponent:true});
    }
    async findByKey(actorId,key,session){return this.transactions.findOne({postedBy:actorId,idempotencyKey:key},{session});}
    async source(sourceId,session){
        const rows=await revisionRows(this.transactions.find({_id:sourceId},{session,maxTimeMS:5000}).limit(2),1);
        return rows[0]??null;
    }
    async planInput(original,command,session){
        const options={session,maxTimeMS:5000,batchSize:25},component=await this.component(original,session);
        const byId=new Map(component.records.map(row=>[String(row._id),row]));
        const compensation=component.records.find(row=>row.reversesTransactionId?.equals(original._id))??null;
        let current=original;const lineage=[];
        while(current.correctionTransactionId){
            const reversal=byId.get(String(current.correctionTransactionId)),parent=byId.get(String(reversal?.reversesTransactionId));
            if(!reversal||!parent||lineage.length>=REVISION_READ_LIMITS.rounds)invalid();
            lineage.unshift({original:parent,reversal});current=parent;
        }
        const one=async(name,query)=>{const rows=await revisionRows(this.database.collection(name).find(query,options).limit(2),1);return rows[0]??null;};
        const policy=await one('allocation_policy_versions',{_id:original.policyId,version:original.policyVersion});
        const account=await one('physical_accounts',{_id:original.accountId});
        const physicalGuard=await one('physical_account_balances',{accountId:original.accountId});
        const physicalMovements=await revisionRows(this.database.collection('physical_account_ledgers').find({transactionId:original._id},options).limit(3),2);
        const allocationMovements=await revisionRows(this.database.collection('allocation_ledgers').find({transactionId:original._id},options).limit(10001));
        // Policy LEAFs include historical zero recipients that may become positive.
        if(!policy||!Array.isArray(policy.entries))invalid();
        const nodes=new Map();let pending=policy.entries.filter(row=>row.nodeKind==='LEAF').map(row=>row.allocationId);
        for(let round=0;pending.length;round++){
            if(round>=64||pending.some(value=>!(value instanceof ObjectId)))invalid();
            const found=await revisionRows(this.database.collection('allocations').find({_id:{$in:pending}},options).limit(10001));
            pending=[];
            for(const node of found){if(nodes.has(String(node._id)))continue;nodes.set(String(node._id),node);if(nodes.size>10000)invalid();
                if(node.parentId!==null&&!nodes.has(String(node.parentId)))pending.push(node.parentId);}
            pending=[...new Map(pending.map(value=>[String(value),value])).values()];
        }
        const leafIds=policy.entries.filter(row=>row.nodeKind==='LEAF').map(row=>row.allocationId);
        if(await this.database.collection('allocations').findOne({parentId:{$in:leafIds}},options))invalid();
        const allocationGuards=await revisionRows(this.database.collection('allocation_balances').find({allocationId:{$in:leafIds}},options).limit(10001));
        return {command,original,policy,physicalMovements,allocationMovements,account,physicalGuard,allocationNodes:[...nodes.values()],allocationGuards,lineage,compensation};
    }
    async insertOperation({reversal,replacement,session}){
        if(!session?.inTransaction())throw Error('Revision insert requires an active transaction');
        if(reversal.type!=='CASH_IN_REVERSAL'||reversal.status!=='POSTED'||typeof reversal.reason!=='string'||!reversal.reason.trim()||
            !(reversal.postedBy instanceof ObjectId)||!(reversal.reversesTransactionId instanceof ObjectId)||
            (reversal.operation==='CORRECT_CASH_IN')!==!!replacement)invalid();
        // The immutable root is both the unique claim and mandatory audit record.
        for(const [record,type] of [[reversal,'CASH_IN_REVERSAL'],...(replacement?[[replacement,'CASH_IN']]:[])]){
            try{const parsed=recognizeTransactionNumber(record.transactionNo,type);
                const at=validatePostingTimestamp(record.postedAt);
                if(record.type!==type||parsed.format!=='short'||parsed.postingDateWib!==wibPostingDate(at))invalid();
            }catch{invalid();}
        }
        await this.transactions.insertOne(reversal,{session});
        if(replacement)await this.transactions.insertOne(replacement,{session});
    }
}
