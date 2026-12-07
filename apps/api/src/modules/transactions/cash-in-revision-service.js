import {randomUUID,createHash} from 'node:crypto';
import {ObjectId} from 'mongodb';
import {normalizeCashInRevisionCommand,planCashInRevision,CashInRevisionError} from './cash-in-revision-domain.js';
import {CashInRevisionRepository} from './cash-in-revision-repository.js';
import {assertRevisionIndexes,RevisionPrerequisiteError} from './cash-in-revision-indexes.js';
import {TransactionNumberRepository,TransactionNumberRepositoryError,createTransactionNumberRetryBudget,canRetryTransactionNumberConflict} from './transaction-number-repository.js';
import {fingerprintCashInCommand} from './financial-transaction-repository.js';
import {AllocationRepository} from '../allocations/allocation-repository.js';
import {BalanceGuardRepository} from '../balances/balance-guard-repository.js';
import {LedgerRepository} from '../ledger/ledger-repository.js';
import {AllocationBalanceGuardRepository} from '../allocations/allocation-balance-guard-repository.js';
import {AllocationLedgerRepository} from '../allocations/allocation-ledger-repository.js';

const OPTIONS={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000};
const keyPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const fail=(code,message)=>{throw new CashInRevisionError(code,message);};
export function normalizeRevisionIntent({sourceId,operation,input,preview=false}){
    if(!(sourceId instanceof ObjectId)||!input||Object.getPrototypeOf(input)!==Object.prototype||
        Object.keys(input).some(key=>!['reason',...(operation==='CORRECT_CASH_IN'?['correctedAmount']:[]),...(preview?[]:['idempotencyKey'])].includes(key)))fail('VALIDATION_ERROR','Invalid revision request');
    const command=normalizeCashInRevisionCommand({operation,reason:input.reason,...(operation==='CORRECT_CASH_IN'?{correctedAmount:input.correctedAmount}:{})});
    if(!preview&&(typeof input.idempotencyKey!=='string'||!keyPattern.test(input.idempotencyKey)))fail('VALIDATION_ERROR','Idempotency key must be UUID v4');
    return {...command,...(preview?{}:{idempotencyKey:input.idempotencyKey.toLowerCase()})};
}
export function revisionIntentHash(sourceId,command){
    return createHash('sha256').update(JSON.stringify({operation:command.operation,originalTransactionId:sourceId.toHexString(),
        ...(command.operation==='CORRECT_CASH_IN'?{correctedAmount:command.correctedAmount}:{}),reason:command.reason})).digest('hex');
}
export class CashInRevisionService {
    constructor({client,databaseName,enabled=false,now=()=>new Date(),repository,hierarchy,balances,ledger,allocationBalances,allocationLedger,transactionNumbers}){
        if(typeof enabled!=='boolean')throw new RevisionPrerequisiteError();
        this.client=client;this.database=client.db(databaseName);this.enabled=enabled;this.ready=false;this.now=now;
        const args={client,databaseName};this.transactionNumbers=transactionNumbers;
        this.repository=repository??new CashInRevisionRepository(args);this.hierarchy=hierarchy??new AllocationRepository(args);
        this.balances=balances??new BalanceGuardRepository(args);this.ledger=ledger??new LedgerRepository(args);
        this.allocationBalances=allocationBalances??new AllocationBalanceGuardRepository(args);this.allocationLedger=allocationLedger??new AllocationLedgerRepository(args);
    }
    async initialize(){
        if(!this.enabled)return;
        const hello=await this.database.command({hello:1});
        if(hello.isWritablePrimary!==true||typeof hello.setName!=='string'||!hello.setName||!Number.isInteger(hello.logicalSessionTimeoutMinutes)||hello.logicalSessionTimeoutMinutes<1||!Number.isInteger(hello.maxWireVersion)||hello.maxWireVersion<13)throw new RevisionPrerequisiteError();
        await assertRevisionIndexes(this.database);
        const fence=await this.database.collection('allocation_hierarchy_control').findOne({_id:'GLOBAL'});
        if(!fence||!Number.isSafeInteger(fence.revision)||fence.revision<0||!Number.isSafeInteger(fence.fenceVersion)||fence.fenceVersion<0||fence.revision>=Number.MAX_SAFE_INTEGER||fence.fenceVersion>=Number.MAX_SAFE_INTEGER)throw new RevisionPrerequisiteError();
        this.ready=true;
    }
    async authorize(principal){
        if(!principal||principal.role!=='ADMIN'||principal.status!=='ACTIVE'||!(principal._id instanceof ObjectId))fail('FORBIDDEN','ADMIN required');
        if(!this.enabled||!this.ready)throw new RevisionPrerequisiteError();
        await assertRevisionIndexes(this.database);
    }
    async planning(sourceId,command,session){
        const original=await this.repository.source(sourceId,session);
        if(!original)fail('NOT_FOUND','Cash In source not found');
        if(original.type!=='CASH_IN'||original.status!=='POSTED')fail('NOT_ELIGIBLE','Only POSTED Cash In is eligible');
        const {idempotencyKey,...domainCommand}=command;
        const input=await this.repository.planInput(original,domainCommand,session);
        return {plan:planCashInRevision(input),input};
    }
    async preview({principal,sourceId,operation,input}){
        const command=normalizeRevisionIntent({sourceId,operation,input,preview:true});await this.authorize(principal);
        const session=this.client.startSession();
        try{return await session.withTransaction(async()=>{
            const {plan,input:loaded}=await this.planning(sourceId,command,session);
            const impact=row=>({balanceBefore:row.balanceBefore,replacementCredit:row.steps.filter(step=>step.direction==='IN').reduce((sum,step)=>sum+step.amount,0),
                reversalDebit:row.steps.filter(step=>step.direction==='OUT').reduce((sum,step)=>sum+step.amount,0),balanceAfter:row.balanceAfter});
            return {operation,originalTransactionId:String(sourceId),reason:command.reason,originalAmount:plan.reversal.amount,
                correctedAmount:plan.replacement?.amount??null,netChange:plan.impact.physical.netChange,
                policyId:String(loaded.original.policyId),
                policyVersion:loaded.original.policyVersion,
                snapshotAt:this.now().toISOString(),accountImpact:{accountId:String(plan.impact.physical.accountId),...impact(plan.impact.physical)},
                allocationImpacts:plan.impact.allocations.map(row=>({allocationId:String(row.allocationId),...impact(row)})),canCommit:true};
        },{readPreference:'primary',readConcern:{level:'snapshot'}});}finally{await session.endSession();}
    }
    async receipt(root,hash,session,replayed,{verifyPublicReads=false}={}){
        if(root.requestHash!==hash)fail('IDEMPOTENCY_CONFLICT','Different revision intent for this key');
        if(root.type!=='CASH_IN_REVERSAL')fail('DATA_INVALID','Invalid revision root');
        const component=await this.repository.component(root,session);
        const original=component.records.find(row=>row._id.equals(root.reversesTransactionId));
        const replacement=root.replacementTransactionId?component.records.find(row=>row._id.equals(root.replacementTransactionId)):null;
        if(!original||root.replacementTransactionId&&!replacement)fail('DATA_INVALID','Incomplete receipt');
        if(revisionIntentHash(root.reversesTransactionId,{operation:root.operation,reason:root.reason,...(replacement?{correctedAmount:replacement.amount}:{})})!==hash)fail('DATA_INVALID','Corrupt revision intent hash');
        if(verifyPublicReads){
            // A receipt anchored at R can fit the read budget while an endpoint
            // anchored at the original/last replacement needs another round.
            // Prove public endpoint readability before committing the new pair.
            const ancestors=component.records.filter(row=>row.type==='CASH_IN'&&!row.correctionTransactionId);
            if(ancestors.length!==1)fail('DATA_INVALID','Invalid correction root');
            await this.repository.component(ancestors[0],session);
            if(replacement)await this.repository.component(replacement,session);
        }
        return {operation:root.operation,originalTransactionId:String(original._id),reversalTransactionId:String(root._id),
            replacementTransactionId:replacement?String(replacement._id):null,originalAmount:root.amount,correctedAmount:replacement?.amount??null,
            netChange:Number(BigInt(replacement?.amount??0)-BigInt(root.amount)),reason:root.reason,postedBy:String(root.postedBy),
            postedAt:root.postedAt.toISOString(),resolutionState:replacement?'CORRECTED':'REVERSED',replayed};
    }
    async lookupReceipt(principal,key,hash){
        const session=this.client.startSession();
        try{return await session.withTransaction(async()=>{
            const root=await this.repository.findByKey(principal._id,key,session);
            return root?this.receipt(root,hash,session,true):null;
        },{readPreference:'primary',readConcern:{level:'snapshot'}});}finally{await session.endSession();}
    }
    async execute({principal,sourceId,operation,input}){
        const command=normalizeRevisionIntent({sourceId,operation,input});await this.authorize(principal);
        const hash=revisionIntentHash(sourceId,command),at=new Date(this.now().getTime());
        if(!Number.isFinite(at.getTime()))fail('DATA_INVALID','Invalid server timestamp');
        const reversalId=new ObjectId(),replacementId=new ObjectId(),replacementKey=randomUUID();
        const retryBudget=createTransactionNumberRetryBudget();
        for(let attempt=0;attempt<3;attempt++){
            retryBudget.beginAttempt();
            const session=this.client.startSession();
            try{return await session.withTransaction(async()=>{
                const previous=await this.repository.findByKey(principal._id,command.idempotencyKey,session);
                if(previous)return this.receipt(previous,hash,session,true);
                retryBudget.assertAdmission();
                await this.hierarchy.acquireHierarchyFence(session);
                const {plan,input:loaded}=await this.planning(sourceId,command,session),original=loaded.original;
                retryBudget.assertAdmission();
                this.transactionNumbers??=new TransactionNumberRepository({client:this.client,databaseName:this.database.databaseName});
                // Counter key order is independent of credit-before-debit financial order.
                const replacementNo=plan.replacement?await this.transactionNumbers.allocate({transactionType:'CASH_IN',operationAt:at,session}):null;
                retryBudget.assertAdmission();
                const reversalNo=await this.transactionNumbers.allocate({transactionType:'CASH_IN_REVERSAL',operationAt:at,session});
                const reversal={_id:reversalId,transactionNo:reversalNo,type:'CASH_IN_REVERSAL',status:'POSTED',accountId:original.accountId,
                    amount:original.amount,origin:original.origin,policyId:original.policyId,policyVersion:original.policyVersion,
                    reversesTransactionId:sourceId,operation,reason:command.reason,postedBy:principal._id,postedAt:at,transactionAt:at,
                    idempotencyKey:command.idempotencyKey,requestHash:hash,...(plan.replacement?{replacementTransactionId:replacementId}:{})};
                const replacement=plan.replacement?{_id:replacementId,transactionNo:replacementNo,type:'CASH_IN',status:'POSTED',
                    accountId:original.accountId,amount:plan.replacement.amount,origin:original.origin,transactionAt:original.transactionAt,
                    description:original.description??null,policyId:original.policyId,policyVersion:original.policyVersion,
                    correctionTransactionId:reversalId,postedBy:principal._id,postedAt:at,idempotencyKey:replacementKey,
                    requestHash:fingerprintCashInCommand({accountId:original.accountId,amount:plan.replacement.amount,origin:original.origin,transactionAt:original.transactionAt,description:original.description??null,idempotencyKey:replacementKey})}:null;
                await this.repository.insertOperation({reversal,replacement,session});
                const apply=async(record,descriptor,reversing)=>{
                    const physical=await this.balances.applyMovement({accountId:original.accountId,actorId:principal._id,
                        direction:reversing?'OUT':'IN',amount:record.amount,session});
                    await this.ledger.append({input:{transactionId:record._id,accountId:original.accountId,entryNo:1,
                        direction:physical.direction,amount:record.amount,sequence:physical.sequence,balanceBefore:physical.balanceBefore,balanceAfter:physical.balanceAfter},actorId:principal._id,session});
                    for(const row of descriptor.allocationMovements){
                        const movement={...row,transactionId:record._id,transactionType:record.type};
                        const applied=await this.allocationBalances[reversing?'applyReversalMovement':'applyMovement']({movement,session});
                        await this.allocationLedger[reversing?'appendReversal':'append']({movement:applied,actorId:principal._id,session});
                    }
                };
                if(replacement)await apply(replacement,plan.replacement,false);
                await apply(reversal,plan.reversal,true);
                // Validate the actual written pair/ledger component, including read caps,
                // before commit. Any failure rolls back the unique claim and all effects.
                return this.receipt(reversal,hash,session,false,{verifyPublicReads:true});
            },OPTIONS);}catch(error){
                if(error?.hasErrorLabel?.('UnknownTransactionCommitResult')){
                    try{const committed=await this.lookupReceipt(principal,command.idempotencyKey,hash);if(committed)return committed;}catch(recovery){if(recovery?.code==='IDEMPOTENCY_CONFLICT')throw recovery;}
                    fail('COMMIT_OUTCOME_UNKNOWN','Revision commit outcome is unknown; retain the same key');
                }
                if(canRetryTransactionNumberConflict(error,session)){
                    if(attempt<2)continue;
                    const committed=await this.lookupReceipt(principal,command.idempotencyKey,hash);if(committed)return committed;
                    retryBudget.beginAttempt();
                }
                if(error?.code===11000){
                    const committed=await this.lookupReceipt(principal,command.idempotencyKey,hash);if(committed)return committed;
                    if(JSON.stringify(error.keyPattern)==='{"transactionNo":1}')throw new TransactionNumberRepositoryError('TRANSACTION_NUMBER_DATA_INVALID','Transaction numbering data is inconsistent.');
                    if((error.keyPattern?.accountId||error.keyPattern?.allocationId)&&attempt<2)continue;
                    fail('CONFLICT','Source already compensated or identity conflict');
                }
                throw error;
            }finally{await session.endSession();}
        }
    }
}
