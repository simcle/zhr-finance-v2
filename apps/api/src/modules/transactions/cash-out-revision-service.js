import {randomUUID} from 'node:crypto';
import {ObjectId} from 'mongodb';
import {CashOutRevisionError,planCashOutRevision} from './cash-out-revision-domain.js';
import {normalizeCashOutRevisionIntent,cashOutRevisionIntentHash} from './cash-out-revision-http-contract.js';
import {CashOutRevisionRepository} from './cash-out-revision-repository.js';
import {CashOutRevisionPrerequisiteError,assertCashOutRevisionReadiness} from './cash-out-revision-readiness.js';
import {TransactionNumberRepository,TransactionNumberRepositoryError,createTransactionNumberRetryBudget,canRetryTransactionNumberConflict} from './transaction-number-repository.js';
import {fingerprintCashOutCommand} from './cash-out-posting-domain.js';
import {AllocationRepository} from '../allocations/allocation-repository.js';
import {BalanceGuardRepository} from '../balances/balance-guard-repository.js';
import {LedgerRepository} from '../ledger/ledger-repository.js';
import {AllocationBalanceGuardRepository} from '../allocations/allocation-balance-guard-repository.js';
import {AllocationLedgerRepository} from '../allocations/allocation-ledger-repository.js';
const OPTIONS=Object.freeze({readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
const fail=(code,message)=>{throw new CashOutRevisionError(code,message);};
export class CashOutRevisionService {
    constructor({client,databaseName,enabled=false,now=()=>new Date(),repository,hierarchy,balances,ledger,allocationBalances,allocationLedger,transactionNumbers}){
        if(!client||!databaseName||typeof enabled!=='boolean')throw new CashOutRevisionPrerequisiteError();
        this.client=client;this.database=client.db(databaseName);this.enabled=enabled;this.ready=false;this.now=now;
        const args={client,databaseName};this.transactionNumbers=transactionNumbers;this.repository=repository??new CashOutRevisionRepository(args);this.hierarchy=hierarchy??new AllocationRepository(args);
        this.balances=balances??new BalanceGuardRepository(args);this.ledger=ledger??new LedgerRepository(args);
        this.allocationBalances=allocationBalances??new AllocationBalanceGuardRepository(args);this.allocationLedger=allocationLedger??new AllocationLedgerRepository(args);
    }
    async initialize(){if(!this.enabled)return;this.ready=false;await assertCashOutRevisionReadiness(this.database);this.ready=true;}
    async authorize(principal){
        if(!principal||principal.role!=='ADMIN'||principal.status!=='ACTIVE'||!(principal._id instanceof ObjectId))fail('FORBIDDEN','ACTIVE ADMIN required');
        if(!this.enabled)fail('CASH_OUT_REVISION_DISABLED','Cash Out revision writer is disabled');
        if(!this.ready)throw new CashOutRevisionPrerequisiteError();
        try{await assertCashOutRevisionReadiness(this.database);}catch(error){this.ready=false;throw error;}
    }
    async planning(sourceId,command,session){
        const original=await this.repository.source(sourceId,session);
        if(!original)fail('NOT_FOUND','Cash Out source not found');
        if(original.type!=='CASH_OUT'||original.status!=='POSTED')fail('NOT_ELIGIBLE','Only POSTED Cash Out is eligible');
        const {idempotencyKey,...domainCommand}=command,loaded=await this.repository.planInput(original,domainCommand,session);
        return {...loaded,plan:planCashOutRevision(loaded.input)};
    }
    async preview({principal,sourceId,operation,input}){
        const command=normalizeCashOutRevisionIntent({sourceId,operation,input,preview:true});await this.authorize(principal);
        const session=this.client.startSession();
        try{return await session.withTransaction(async()=>{
            const {plan,input:loaded,component}=await this.planning(sourceId,command,session);
            const descriptors=this.descriptors({sourceId,operation,command,plan,original:loaded.original,principal,at:new Date(this.now().getTime()),
                // In-memory graph descriptors only; never issued or persisted references.
                reversalNo:'PREVIEW_ONLY_REVERSAL',replacementNo:'PREVIEW_ONLY_REPLACEMENT'});
            await this.repository.prospective({...descriptors,component,plan,session});
            const impact=row=>({balanceBefore:row.balanceBefore,intermediateBalance:row.steps[0].balanceAfter,balanceAfter:row.balanceAfter,
                reversalCredit:plan.reversal.amount,replacementDebit:plan.replacement?.amount??0,netChange:row.netChange});
            const leaf=loaded.allocationNodes.find(node=>node._id.equals(loaded.original.allocationId));
            return {operation,originalTransactionId:String(sourceId),reason:command.reason,originalAmount:plan.reversal.amount,
                correctedAmount:plan.replacement?.amount??null,netChange:plan.impact.physical.netChange,movementOrder:plan.movementOrder,
                snapshotAt:this.now().toISOString(),account:{accountId:String(loaded.account._id),code:loaded.account.code,name:loaded.account.name,type:loaded.account.type,status:loaded.account.status},
                allocation:{allocationId:String(leaf._id),parentId:String(leaf.parentId),name:leaf.name,nodeKind:leaf.nodeKind,status:leaf.status},
                accountImpact:{accountId:String(plan.impact.physical.accountId),...impact(plan.impact.physical)},
                allocationImpacts:plan.impact.allocations.map(row=>({allocationId:String(row.allocationId),...impact(row)})),canCommit:true};
        },{readPreference:'primary',readConcern:{level:'snapshot'}});}finally{await session.endSession();}
    }
    descriptors({sourceId,operation,command,plan,original,principal,at,reversalId=new ObjectId(),replacementId=new ObjectId(),replacementKey=randomUUID(),reversalNo,replacementNo}){
        if(!(at instanceof Date)||!Number.isFinite(at.getTime()))fail('DATA_INVALID','Invalid server posting time');
        const reversal={_id:reversalId,transactionNo:reversalNo,type:'CASH_OUT_REVERSAL',status:'POSTED',
            accountId:original.accountId,allocationId:original.allocationId,amount:plan.reversal.amount,reversesTransactionId:sourceId,operation,reason:command.reason,
            postedBy:principal._id,postedAt:at,transactionAt:at,...(plan.replacement?{replacementTransactionId:replacementId}:{})};
        const replacement=plan.replacement?{_id:replacementId,transactionNo:replacementNo,type:'CASH_OUT',status:'POSTED',
            accountId:original.accountId,allocationId:original.allocationId,amount:plan.replacement.amount,description:original.description??null,transactionAt:original.transactionAt,
            correctionTransactionId:reversalId,postedBy:principal._id,postedAt:at,idempotencyKey:replacementKey,
            requestHash:fingerprintCashOutCommand({accountId:original.accountId,allocationId:original.allocationId,amount:plan.replacement.amount,
                transactionAt:original.transactionAt,description:original.description??null,idempotencyKey:replacementKey})}:null;
        return {reversal,replacement};
    }
    async receipt(root,hash,session,replayed,{verifyPublicReads=false}={}){
        if(root.requestHash!==hash)fail('IDEMPOTENCY_CONFLICT','Different operation intent for this actor/key');
        if(root.type!=='CASH_OUT_REVERSAL')fail('DATA_INVALID','Invalid Cash Out operation root');
        const component=await this.repository.component(root,session,{prospective:verifyPublicReads});
        const original=component.records.find(row=>row._id.equals(root.reversesTransactionId)),replacement=root.replacementTransactionId?component.records.find(row=>row._id.equals(root.replacementTransactionId)):null;
        if(!original||root.replacementTransactionId&&!replacement)fail('DATA_INVALID','Incomplete Cash Out receipt');
        if(cashOutRevisionIntentHash(root.reversesTransactionId,{operation:root.operation,reason:root.reason,...(replacement?{correctedAmount:replacement.amount}:{})})!==hash)fail('DATA_INVALID','Corrupt operation intent');
        if(verifyPublicReads){
            // Every public anchor must remain readable before this transaction commits.
            for(const record of component.records)await this.repository.component(record,session,{prospective:true});
        }
        return {operation:root.operation,originalTransactionId:String(original._id),reversalTransactionId:String(root._id),
            replacementTransactionId:replacement?String(replacement._id):null,originalAmount:root.amount,correctedAmount:replacement?.amount??null,
            netChange:Number(BigInt(root.amount)-BigInt(replacement?.amount??0)),reason:root.reason,postedBy:String(root.postedBy),postedAt:root.postedAt.toISOString(),
            resolutionState:replacement?'CORRECTED':'REVERSED',replayed};
    }
    async lookupReceipt(principal,key,hash){
        const session=this.client.startSession();try{return await session.withTransaction(async()=>{
            const root=await this.repository.findByKey(principal._id,key,session);return root?this.receipt(root,hash,session,true):null;
        },{readPreference:'primary',readConcern:{level:'snapshot'}});}finally{await session.endSession();}
    }
    async execute({principal,sourceId,operation,input}){
        const command=normalizeCashOutRevisionIntent({sourceId,operation,input});await this.authorize(principal);
        const hash=cashOutRevisionIntentHash(sourceId,command),at=new Date(this.now().getTime());
        if(!Number.isFinite(at.getTime()))fail('DATA_INVALID','Invalid server posting time');
        const stable={at,reversalId:new ObjectId(),replacementId:new ObjectId(),replacementKey:randomUUID()};
        const retryBudget=createTransactionNumberRetryBudget();
        for(let attempt=0;attempt<3;attempt++){
        retryBudget.beginAttempt();
        const session=this.client.startSession();
        try{return await session.withTransaction(async()=>{
            const previous=await this.repository.findByKey(principal._id,command.idempotencyKey,session);
            if(previous)return this.receipt(previous,hash,session,true);
            retryBudget.assertAdmission();
            await this.hierarchy.acquireHierarchyFence(session);
            const {plan,input:loaded,component}=await this.planning(sourceId,command,session);
            retryBudget.assertAdmission();
            this.transactionNumbers??=new TransactionNumberRepository({client:this.client,databaseName:this.database.databaseName});
            // CO sorts before COR; financial effects still apply reversal credit first.
            const replacementNo=plan.replacement?await this.transactionNumbers.allocate({transactionType:'CASH_OUT',operationAt:at,session}):null;
            retryBudget.assertAdmission();
            const reversalNo=await this.transactionNumbers.allocate({transactionType:'CASH_OUT_REVERSAL',operationAt:at,session});
            const {reversal,replacement}=this.descriptors({sourceId,operation,command,plan,original:loaded.original,principal,...stable,reversalNo,replacementNo});
            reversal.idempotencyKey=command.idempotencyKey;reversal.requestHash=hash;
            await this.repository.prospective({component,reversal,replacement,plan,session});
            await this.repository.insertOperation({reversal,replacement,session});
            const apply=async(record,stage)=>{
                const step=plan.impact.physical.steps.find(row=>row.stage===stage);
                const physical=await this.balances.applyMovement({accountId:record.accountId,actorId:principal._id,direction:step.direction,amount:record.amount,session});
                if(physical.sequence!==step.sequence||physical.balanceBefore!==step.balanceBefore||physical.balanceAfter!==step.balanceAfter)fail('DATA_INVALID','Physical transition differs from approved plan');
                await this.ledger.append({input:{transactionId:record._id,accountId:record.accountId,entryNo:1,direction:step.direction,amount:record.amount,
                    sequence:physical.sequence,balanceBefore:physical.balanceBefore,balanceAfter:physical.balanceAfter},actorId:principal._id,session});
                const movement={allocationId:record.allocationId,transactionId:record._id,transactionType:record.type,entryNo:1,direction:step.direction,amount:record.amount};
                const allocation=await this.allocationBalances[stage==='REVERSAL'?'applyCashOutReversalMovement':'applyMovement']({movement,session});
                const expected=plan.impact.allocations[0].steps.find(row=>row.stage===stage);
                if(allocation.sequence!==expected.sequence||allocation.balanceBefore!==expected.balanceBefore||allocation.balanceAfter!==expected.balanceAfter)fail('DATA_INVALID','Allocation transition differs from approved plan');
                await this.allocationLedger[stage==='REVERSAL'?'appendCashOutReversal':'append']({movement:allocation,actorId:principal._id,session});
            };
            await apply(reversal,'REVERSAL');if(replacement)await apply(replacement,'REPLACEMENT');
            for(const [name,owner,counter,expected] of [['physical_account_balances','accountId','version',plan.impact.physical],['allocation_balances','allocationId','sequence',plan.impact.allocations[0]]]){
                const final=await this.repository.one(name,{[owner]:loaded.original[owner]},session);
                if(!final||final.balance!==expected.balanceAfter||final[counter]!==expected.steps.at(-1).counterAfter)fail('DATA_INVALID','Final guard differs from approved plan');
            }
            return this.receipt(reversal,hash,session,false,{verifyPublicReads:true});
        },OPTIONS);}catch(error){
            if(error?.hasErrorLabel?.('UnknownTransactionCommitResult')){
                try{const receipt=await this.lookupReceipt(principal,command.idempotencyKey,hash);if(receipt)return receipt;}catch(recovery){if(recovery?.code==='IDEMPOTENCY_CONFLICT')throw recovery;}
                fail('COMMIT_OUTCOME_UNKNOWN','Posting outcome is unknown; retain the same operation key');
            }
            if(canRetryTransactionNumberConflict(error,session)){
                if(attempt<2)continue;
                const committed=await this.lookupReceipt(principal,command.idempotencyKey,hash);if(committed)return committed;
                retryBudget.beginAttempt();
            }
            if(error?.code===11000){const receipt=await this.lookupReceipt(principal,command.idempotencyKey,hash);if(receipt)return receipt;if(JSON.stringify(error.keyPattern)==='{"transactionNo":1}')throw new TransactionNumberRepositoryError('TRANSACTION_NUMBER_DATA_INVALID','Transaction numbering data is inconsistent.');fail('CONFLICT','Source already compensated or transaction identity conflict');}
            throw error;
        }finally{await session.endSession();}
        }
    }
}
