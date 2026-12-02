// Test-only, independent metadata/guard/history dimensions. No database calls.
import assert from 'node:assert/strict';
import {BSON} from 'mongodb';
import {buildCandidateFixture,verifyCandidateFixture,WORKLOADS} from './candidate-workloads.mjs';
import {compactManifest,verifyJson,verifyCsv} from './memory-support.mjs';
import {parseCsv,summaryOf} from '../test-support/report-export-fixture.js';
import {oid} from './fixtures.mjs';
const control={accounts:1000,nodes:1000,monthly:80,history:200,fanout:2,extraAccount:0,extraAllocation:0,relatedStride:1,reallocationStride:0,voided:0,equalEvery:2,samples:20};
const NORMAL_PROFILES={
 small:{...control,accounts:20,nodes:30,monthly:40,history:100,concurrency:true,failures:true},
 medium:{...control,monthly:200,history:400,fanout:10,relatedStride:2,extraAccount:100,extraAllocation:100,reallocationStride:2,physicalGuards:'all',allocationGuards:'all',samples:100,concurrency:true,soak:true},
 large:{...control,accounts:3000,nodes:3000,monthly:400,history:800,fanout:10,relatedStride:4,extraAccount:200,extraAllocation:300,reallocationStride:2,physicalGuards:'all',allocationGuards:'all',concurrency:true},
 control,
 'accounts-only':{...control,accounts:3000},
 'nodes-only':{...control,nodes:3000},
 'physical-guards':{...control,physicalGuards:'all'},
 'allocation-guards':{...control,allocationGuards:'all'},
 'global-volume':{...control,voided:1500},
 'account-history':{...control,extraAccount:1000},
 'allocation-history':{...control,extraAllocation:1000},
 'sparse-history':{...control,monthly:4,extraAccount:1000,extraAllocation:1000},
 'month-volume':{...control,monthly:200},
 'fanout':{...control,fanout:50},
 'reallocation':{...control,reallocationStride:2},
 gated:{...control,accounts:5000,nodes:5000,physicalGuards:'all',allocationGuards:'all',gated:true},
 'slow-client':{...control,accounts:3000,nodes:1000,monthly:40,history:100,nameBytes:2000,samples:2,slowClient:true,gated:true}
};
export const LOAD_FAILURES=Object.freeze({
 'invalid-guard':{report:'account-balances',code:'ACCOUNT_BALANCE_DATA_INVALID'},
 'missing-counterpart':{report:'allocation-movements',code:'ALLOCATION_MOVEMENT_DATA_INVALID'},
 'invalid-parent':{report:'allocation-movements',code:'ALLOCATION_MOVEMENT_DATA_INVALID'},
 'duplicate-ledger':{report:'allocation-movements',code:'ALLOCATION_MOVEMENT_DATA_INVALID'},
 'orphan-transaction':{report:'account-movements',code:'ACCOUNT_MOVEMENT_DATA_INVALID'}
});
export const LOAD_PROFILES=Object.freeze({...NORMAL_PROFILES,...Object.fromEntries(Object.entries(LOAD_FAILURES).map(([kind,definition])=>['negative-'+kind,{...NORMAL_PROFILES.small,concurrency:false,failures:false,samples:2,negative:{kind,...definition}}]))});
export function makeLoadFixture(p){
 assert.ok(Number.isInteger(p.accounts)&&p.accounts>=4&&p.accounts<=5000&&Number.isInteger(p.nodes)&&p.nodes>=4&&p.nodes<=5000);
 assert.ok(p.fanout<=p.nodes-2&&(!p.nameBytes||p.nameBytes<=2000));
 const f=buildCandidateFixture({...WORKLOADS.core,...p,entities:Math.max(p.accounts,p.nodes)});verifyCandidateFixture(f);
 const d=f.data;d.physical_accounts=d.physical_accounts.slice(0,p.accounts);d.allocations=d.allocations.slice(0,p.nodes);f.spec={...f.spec,accounts:p.accounts,nodes:p.nodes};
 if(p.nameBytes)for(const a of d.physical_accounts.slice(2))a.name=a.name+' x'.repeat(Math.floor((p.nameBytes-a.name.length)/2));
 for(const [key,owners,field,seq,start]of [['physical_account_balances',d.physical_accounts,'accountId','version',50000000],['allocation_balances',d.allocations.filter(n=>n.nodeKind==='LEAF'),'allocationId','sequence',51000000]]){
  const target=key==='physical_account_balances'?p.physicalGuards:p.allocationGuards;
  if(target==='all'){const held=new Set(d[key].map(g=>String(g[field])));for(const owner of owners)if(!held.has(String(owner._id)))d[key].push({_id:oid(start+d[key].length),[field]:owner._id,balance:0,[seq]:0});}
  const ids=new Set(owners.map(o=>String(o._id))),unique=new Set();for(const g of d[key]){assert.ok(ids.has(String(g[field]))&&!unique.has(String(g[field])));unique.add(String(g[field]));assert.ok(Number.isSafeInteger(g.balance)&&g.balance>=0&&Number.isSafeInteger(g[seq])&&g[seq]>=0);}
  assert.equal(d[key].reduce((n,g)=>n+BigInt(g.balance),0n),BigInt(f.expected.totalBalance));
 }
 f.expected={...f.expected,accountCount:p.accounts,groupCount:2,leafCount:p.nodes-2};
 f.records=Object.values(d).reduce((n,a)=>n+a.length,0);f.bytes=Object.values(d).flat().reduce((n,r)=>n+BSON.calculateObjectSize(r),0);assert.ok(f.records+3000<=30000&&f.bytes<=10*1048576);
 const manifest=compactManifest(f),txs=new Map(d.financial_transactions.map(t=>[String(t._id),t]));
 for(const [rows,source,destination,target]of [[manifest.accountRows,'sourceAccountId','destinationAccountId','counterpartyAccountId'],[manifest.allocationRows,'sourceAllocationId','destinationAllocationId','counterpartyAllocationId']])for(const r of rows){const t=txs.get(r.transactionId),selected=target==='counterpartyAccountId'?String(oid(1)):String(oid(101));r[target]=t[source]?String(t[source])===selected?String(t[destination]):String(t[source]):null;}
 const children=new Map();for(const n of d.allocations){const key=String(n.parentId);if(!children.has(key))children.set(key,[]);children.get(key).push(n);}for(const rows of children.values())rows.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:String(a._id).localeCompare(String(b._id)));const pending=[...(children.get('null')??[])].reverse().map(n=>({n,depth:0}));manifest.allocationMetadata=[];while(pending.length){const {n,depth}=pending.pop();manifest.allocationMetadata.push({allocationId:String(n._id),parentId:n.parentId?String(n.parentId):null,name:n.name,nodeKind:n.nodeKind,status:n.status,depth});for(const child of [...(children.get(String(n._id))??[])].reverse())pending.push({n:child,depth:depth+1});}
 manifest.accountMetadata=d.physical_accounts.map(a=>({accountId:String(a._id),code:a.code,name:a.name,type:a.type,status:a.status}));manifest.groupBalances=f.groupBalances;
 manifest.dimensions={accounts:p.accounts,nodes:p.nodes,physicalGuards:d.physical_account_balances.length,allocationGuards:d.allocation_balances.length,globalTransactions:d.financial_transactions.length,postedTransactions:d.financial_transactions.filter(t=>t.status==='POSTED').length,monthly:p.monthly,selectedAccountHistory:d.physical_account_ledgers.filter(l=>l.accountId.equals(oid(1))).length,selectedLeafHistory:d.allocation_ledgers.filter(l=>l.allocationId.equals(oid(101))).length,monthlyAccountRows:manifest.accountRows.length,monthlyAllocationRows:manifest.allocationRows.length,fanout:p.fanout,reallocationStride:p.reallocationStride,nameBytes:p.nameBytes??0};return{f,manifest};
}
export function loadFixture(name){
 assert.ok(Object.hasOwn(LOAD_PROFILES,name),'Unknown bounded load profile');const p=LOAD_PROFILES[name],r=makeLoadFixture(p);r.manifest.profile=name;
 if(p.negative){const d=r.f.data,kind=p.negative.kind;if(kind==='invalid-guard')d.physical_account_balances[0].balance=-1;
  if(kind==='missing-counterpart')d.allocations=d.allocations.filter(n=>!n._id.equals(oid(102)));
  if(kind==='invalid-parent')d.allocations.find(n=>n._id.equals(oid(102))).parentId=oid(90000);
  if(kind==='duplicate-ledger'){const row=d.allocation_ledgers.find(l=>l.transactionType==='ALLOCATION_REALLOCATION'&&l.direction==='IN');d.allocation_ledgers.push({...row,_id:oid(88888888),sequence:999,entryNo:3});}
  if(kind==='orphan-transaction')d.financial_transactions=d.financial_transactions.filter(t=>!t._id.equals(d.physical_account_ledgers[0].transactionId));
  r.f.records=Object.values(d).reduce((n,a)=>n+a.length,0);r.f.bytes=Object.values(d).flat().reduce((n,row)=>n+BSON.calculateObjectSize(row),0);r.manifest.negative=p.negative;
 }return r;
}
export function balanceExpectation(m,q={}){const rows=m.accountMetadata.filter(a=>['accountId','type','status'].every(k=>q[k]===undefined||q[k]===a[k])).map(a=>({...a,balance:m.physicalBalances[a.accountId]??0})).sort((a,b)=>a.code.localeCompare(b.code)||a.accountId.localeCompare(b.accountId));return{rows,total:rows.reduce((n,r)=>n+BigInt(r.balance),0n),active:rows.filter(r=>r.status==='ACTIVE').length};}
export function verifyLoad(report,data,m,{csv=false,query={}}={}){
 if(report!=='account-balances'){
  if(csv){const count=verifyCsv(report,data,m);if(report==='allocations'){const parsed=parseCsv(data),header=parsed[0],rows=parsed.filter(r=>r[0]==='DETAIL');for(const [i,row]of rows.entries())for(const[k,v]of Object.entries(m.allocationMetadata[i]))assert.equal(row[header.indexOf(k)],String(v??''));}return count;}
  verifyJson(report,data,m);if(report==='allocations')for(const [i,row]of data.nodes.entries())for(const[k,v]of Object.entries(m.allocationMetadata[i]))if(k!=='depth')assert.equal(row[k],v);return;
 }

 const expected=balanceExpectation(m,query);
 if(csv){const rows=parseCsv(data),summary=summaryOf(rows),header=rows[0],details=rows.filter(r=>r[0]==='DETAIL').map(r=>Object.fromEntries(header.map((k,i)=>[k,r[i]])));assert.ok(rows.every(r=>r.length===header.length));assert.equal(summary.totalBalance,String(expected.total));assert.equal(summary.accountCount,String(expected.rows.length));assert.equal(summary.activeAccountCount,String(expected.active));assert.equal(summary.inactiveAccountCount,String(expected.rows.length-expected.active));assert.equal(details.length,expected.rows.length);for(const [i,r]of details.entries())for(const[k,v]of Object.entries(expected.rows[i]))assert.equal(r[k],String(v));return details.length;}
 assert.equal(BigInt(data.totalBalance),expected.total);assert.equal(data.accountCount,expected.rows.length);assert.equal(data.activeAccountCount,expected.active);assert.equal(data.inactiveAccountCount,expected.rows.length-expected.active);const after=query.cursor?JSON.parse(Buffer.from(query.cursor,'base64url')):null;const rows=after?expected.rows.filter(r=>r.code>after.code||r.code===after.code&&r.accountId>after.accountId):expected.rows,limit=Number(query.limit??50);assert.deepEqual(data.rows,rows.slice(0,limit));assert.equal(data.pagination.limit,limit);assert.equal(data.pagination.hasMore,rows.length>limit);assert.equal(data.pagination.nextCursor===null,rows.length<=limit);
}
