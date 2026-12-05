// Reuse the exact existing global relationship/prerequisite index specifications.
// No provisioning function is introduced or called by startup.
import {assertRevisionIndexes,REVISION_INDEXES} from './cash-in-revision-indexes.js';
export const CASH_OUT_REVISION_INDEXES=REVISION_INDEXES;
export class CashOutRevisionPrerequisiteError extends Error {
    constructor(){super('Cash Out revision writer prerequisites are unavailable.');this.code='REVISION_NOT_READY';}
}
export function cashOutRevisionWritesEnabled(env=process.env){
    const value=env.CASH_OUT_REVISION_WRITES_ENABLED??'false';
    if(!['true','false'].includes(value))throw new CashOutRevisionPrerequisiteError();return value==='true';
}
export async function assertCashOutRevisionIndexes(database){
    try{await assertRevisionIndexes(database);}catch{throw new CashOutRevisionPrerequisiteError();}
}
export async function assertCashOutRevisionReadiness(database){
    try{
        const hello=await database.command({hello:1});
        if(hello.isWritablePrimary!==true||typeof hello.setName!=='string'||!hello.setName||!Number.isInteger(hello.logicalSessionTimeoutMinutes)||
            hello.logicalSessionTimeoutMinutes<1||!Number.isInteger(hello.maxWireVersion)||hello.maxWireVersion<13)throw new CashOutRevisionPrerequisiteError();
        await assertCashOutRevisionIndexes(database);
        const fence=await database.collection('allocation_hierarchy_control').findOne({_id:'GLOBAL'});
        if(!fence||!Number.isSafeInteger(fence.revision)||fence.revision<0||fence.revision>=Number.MAX_SAFE_INTEGER||
            !Number.isSafeInteger(fence.fenceVersion)||fence.fenceVersion<0||fence.fenceVersion>=Number.MAX_SAFE_INTEGER)throw new CashOutRevisionPrerequisiteError();
    }catch{throw new CashOutRevisionPrerequisiteError();}
}
