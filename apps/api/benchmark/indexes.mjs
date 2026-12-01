// Capture source-declared indexes without invoking production startup or real ensureIndexes.
import {AccountRepository} from '../src/modules/accounts/account-repository.js';
import {BalanceGuardRepository} from '../src/modules/balances/balance-guard-repository.js';
import {LedgerRepository} from '../src/modules/ledger/ledger-repository.js';
import {FinancialTransactionRepository} from '../src/modules/transactions/financial-transaction-repository.js';
import {AllocationRepository} from '../src/modules/allocations/allocation-repository.js';
import {AllocationLedgerRepository} from '../src/modules/allocations/allocation-ledger-repository.js';
import {AllocationBalanceGuardRepository} from '../src/modules/allocations/allocation-balance-guard-repository.js';
export async function declaredIndexes(){
 const out=[];
 const collection=name=>({async createIndex(key,options){out.push({collection:name,key,options});},async updateOne(){/* Deliberate inert stub; never changes hierarchy control. */}});
 for(const [Type,props] of [
  [AccountRepository,{accounts:'physical_accounts',audits:'physical_account_audits'}],
  [BalanceGuardRepository,{balances:'physical_account_balances'}],
  [LedgerRepository,{entries:'physical_account_ledgers'}],
  [FinancialTransactionRepository,{transactions:'financial_transactions'}],
  [AllocationRepository,{allocations:'allocations',audits:'allocation_audits',hierarchyControl:'allocation_hierarchy_control'}],
  [AllocationLedgerRepository,{ledgers:'allocation_ledgers'}],
  [AllocationBalanceGuardRepository,{balances:'allocation_balances'}]
 ])await Type.prototype.ensureIndexes.call(Object.fromEntries(Object.entries(props).map(([key,name])=>[key,collection(name)])));
 // Audit collections aren't read by any of the ten benchmark endpoints.
 return out.filter(index=>!index.collection.endsWith('_audits'));
}
export const CANDIDATES = [
 {collection:'financial_transactions',key:{status:1,postedAt:-1,_id:-1}},
 ...['accountId','sourceAccountId','destinationAccountId'].map(field=>({collection:'financial_transactions',key:{[field]:1,status:1,postedAt:-1,_id:-1}})),
 ...['allocationId','sourceAllocationId','destinationAllocationId'].map(field=>({collection:'financial_transactions',key:{[field]:1,status:1,type:1,postedAt:-1,_id:-1}})),
 {collection:'allocation_ledgers',key:{transactionId:1,allocationId:1}}
];
