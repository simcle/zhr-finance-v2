export class RevisionPrerequisiteError extends Error {
    constructor(){super('Cash In revision writer prerequisites are unavailable.');this.code='REVISION_NOT_READY';}
}
export const REVISION_INDEXES = Object.freeze([
    {collection:'financial_transactions',name:'uq_financial_transaction_number',key:{transactionNo:1}},
    {collection:'financial_transactions',name:'uq_financial_transaction_actor_key',key:{postedBy:1,idempotencyKey:1}},
    {collection:'physical_account_balances',name:'uq_physical_account_balance_account',key:{accountId:1}},
    {collection:'physical_account_ledgers',name:'uq_account_ledger_sequence',key:{accountId:1,sequence:1}},
    {collection:'physical_account_ledgers',name:'uq_transaction_ledger_entry',key:{transactionId:1,entryNo:1}},
    {collection:'allocation_balances',name:'uq_allocation_balance_allocation',key:{allocationId:1}},
    {collection:'allocation_ledgers',name:'uq_allocation_ledger_sequence',key:{allocationId:1,sequence:1}},
    {collection:'allocation_ledgers',name:'uq_allocation_ledger_transaction_entry',key:{transactionId:1,entryNo:1}},
    {collection:'financial_transactions',name:'uq_cash_in_revision_source',key:{reversesTransactionId:1},partialFilterExpression:{reversesTransactionId:{$type:'objectId'}}},
    {collection:'financial_transactions',name:'uq_cash_in_revision_replacement',key:{correctionTransactionId:1},partialFilterExpression:{correctionTransactionId:{$type:'objectId'}}}
]);
export function revisionWritesEnabled(env=process.env){
    const value=env.CASH_IN_REVISION_WRITES_ENABLED??'false';
    if(!['true','false'].includes(value))throw new RevisionPrerequisiteError();
    return value==='true';
}
export async function assertRevisionIndexes(database,{relationships=true}={}){
    try{
        const required=REVISION_INDEXES.filter(spec=>relationships||!spec.partialFilterExpression),catalog=new Map();
        for(const spec of required){
            if(!catalog.has(spec.collection))catalog.set(spec.collection,await database.collection(spec.collection).listIndexes().toArray());
            const actual=catalog.get(spec.collection).find(index=>index.name===spec.name);
            if(!actual||actual.unique!==true||actual.sparse===true||actual.hidden===true||actual.expireAfterSeconds!==undefined||
                actual.collation&&actual.collation.locale!=='simple'||JSON.stringify(actual.key)!==JSON.stringify(spec.key)||
                JSON.stringify(actual.partialFilterExpression)!==JSON.stringify(spec.partialFilterExpression))throw new RevisionPrerequisiteError();
        }
    }catch{throw new RevisionPrerequisiteError();}
}
// Explicit opt-in provisioning only. Never called by server startup or preview.
export async function provisionRevisionIndexes(database){
    await assertRevisionIndexes(database,{relationships:false});
    const transactions=database.collection('financial_transactions');
    for(const field of ['reversesTransactionId','correctionTransactionId']){
        if(await transactions.findOne({[field]:{$exists:true},$expr:{$ne:[{$type:'$'+field},'objectId']}}))throw new RevisionPrerequisiteError();
        const duplicates=await transactions.aggregate([{$match:{[field]:{$type:'objectId'}}},{$group:{_id:'$'+field,count:{$sum:1}}},{$match:{count:{$gt:1}}},{$limit:1}],{maxTimeMS:5000,allowDiskUse:false}).toArray();
        if(duplicates.length)throw new RevisionPrerequisiteError();
    }
    for(const spec of REVISION_INDEXES.filter(spec=>spec.partialFilterExpression)){
        await transactions.createIndex(spec.key,{name:spec.name,unique:true,partialFilterExpression:spec.partialFilterExpression});
    }
    await assertRevisionIndexes(database);
}
