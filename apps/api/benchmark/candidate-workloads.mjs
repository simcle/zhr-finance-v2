// Deterministic, bounded test-only workloads. No posting services or live data.
import assert from 'node:assert/strict';
import {BSON} from 'mongodb';
import {fixture,oid} from './fixtures.mjs';
export const WORKLOADS=Object.freeze({
 core:{entities:1000,monthly:40,history:100,fanout:2,relatedStride:1,extraAccount:0,extraAllocation:0,reallocationStride:0,voided:0,equalEvery:2},
 fanout:{entities:1000,monthly:80,history:200,fanout:50,relatedStride:2,extraAccount:20,extraAllocation:30,reallocationStride:2,voided:0,equalEvery:8},
 scale:{entities:3000,monthly:80,history:200,fanout:20,relatedStride:4,extraAccount:30,extraAllocation:50,reallocationStride:2,voided:0,equalEvery:4},
 posted100:{entities:1000,monthly:400,history:500,fanout:2,relatedStride:10,extraAccount:20,extraAllocation:20,reallocationStride:0,voided:0,equalEvery:4},
 posted10:{entities:1000,monthly:400,history:500,fanout:2,relatedStride:10,extraAccount:20,extraAllocation:20,reallocationStride:0,voided:3600,equalEvery:4},
});
const clone=value=>BSON.deserialize(BSON.serialize({value})).value;
const id=value=>String(value),same=(a,b)=>id(a)===id(b);
export function candidateFixture(name){
 assert.ok(Object.hasOwn(WORKLOADS,name));return buildCandidateFixture(WORKLOADS[name]);
}
export function buildCandidateFixture(w){
 assert.ok(w&&Number.isInteger(w.fanout)&&w.fanout>=1&&w.fanout<=50&&Number.isInteger(w.equalEvery)&&w.equalEvery>=1&&Number.isInteger(w.relatedStride)&&w.relatedStride>=1);
 const f=fixture({accounts:w.entities,nodes:w.entities,monthly:w.monthly,history:w.history});
 const nodes=f.data.allocations.filter(n=>n.nodeKind==='LEAF');let cycle=0,serial=0;
 for(const tx of f.data.financial_transactions){
  const monthly=tx.postedAt.getUTCMonth()===10;
  if(tx.type==='CASH_IN'){tx.amount=10000;if(monthly)cycle++;if(monthly&&(cycle-1)%w.relatedStride!==0)tx.accountId=oid(3);}
  if(monthly&&tx.type==='CASH_OUT'&&(cycle-1)%w.relatedStride!==0)tx.accountId=oid(3);
  if(monthly&&tx.type==='BOOK_TRANSFER'){
   if(w.reallocationStride&&(cycle-1)%w.reallocationStride===1){tx.type='ALLOCATION_REALLOCATION';delete tx.sourceAccountId;delete tx.destinationAccountId;tx.sourceAllocationId=oid(101);tx.destinationAllocationId=oid(102);tx.amount=50;}
   else if((cycle-1)%w.relatedStride!==0){tx.sourceAccountId=oid(3);tx.destinationAccountId=oid(4);}
   else if(Math.floor((cycle-1)/w.relatedStride)%2){tx.sourceAccountId=oid(2);tx.destinationAccountId=oid(1);}
  }
  if(monthly&&tx.type==='ALLOCATION_REALLOCATION'&&cycle%2===0){tx.sourceAllocationId=oid(102);tx.destinationAllocationId=oid(101);}
  if(monthly)tx.postedAt=new Date(Date.UTC(2026,10,1,17)+Math.floor((cycle-1)/w.equalEvery)*3600000);
  const prefix={CASH_IN:'CI',CASH_OUT:'CO',BOOK_TRANSFER:'BT',ALLOCATION_REALLOCATION:'AR'}[tx.type];tx.transactionNo=prefix+'-'+new Date(+tx.postedAt+7*3600000).toISOString().slice(0,10).replaceAll('-','')+'-'+(++serial).toString(16).toUpperCase().padStart(32,'0');
 }
 function historical(type,i){const n=++serial;return{_id:oid(16000000+n),transactionNo:(type==='BOOK_TRANSFER'?'BT':'AR')+'-20261015-'+n.toString(16).toUpperCase().padStart(32,'0'),type,status:'POSTED',postedAt:new Date(Date.UTC(2026,9,15)+Math.floor(i/2)*1000),postedBy:oid(999999),idempotencyKey:'20000000-0000-4000-8000-'+n.toString(16).padStart(12,'0'),amount:10,...(type==='BOOK_TRANSFER'?{sourceAccountId:oid(1),destinationAccountId:oid(2)}:{sourceAllocationId:oid(101),destinationAllocationId:oid(102)})};}
 for(let i=0;i<w.extraAccount;i++)f.data.financial_transactions.push(historical('BOOK_TRANSFER',i));
 for(let i=0;i<w.extraAllocation;i++)f.data.financial_transactions.push(historical('ALLOCATION_REALLOCATION',i));
 f.data.financial_transactions.sort((a,b)=>a.postedAt-b.postedAt||id(a._id).localeCompare(id(b._id)));
 f.data.physical_account_ledgers=[];f.data.allocation_ledgers=[];const physical=new Map(),allocation=new Map(),sequences={physical:new Map(),allocation:new Map()};let ledger=0;
 function entry(tx,owner,direction,amount,entryNo,isAllocation=false){const kind=isAllocation?'allocation':'physical',balances=isAllocation?allocation:physical,k=id(owner),before=balances.get(k)??0,after=before+(direction==='IN'?amount:-amount),sequence=(sequences[kind].get(k)??0)+1;assert.ok(Number.isSafeInteger(after)&&after>=0);balances.set(k,after);sequences[kind].set(k,sequence);f.data[isAllocation?'allocation_ledgers':'physical_account_ledgers'].push({_id:oid(30000000+(++ledger)),transactionId:tx._id,...(isAllocation?{allocationId:owner,transactionType:tx.type}:{accountId:owner}),direction,amount,entryNo,sequence,balanceBefore:before,balanceAfter:after});}
 for(const tx of f.data.financial_transactions){
  if(tx.type==='CASH_IN'){entry(tx,tx.accountId,'IN',tx.amount,1);for(let i=0;i<w.fanout;i++)entry(tx,nodes[i]._id,'IN',Math.floor(tx.amount/w.fanout)+(i<tx.amount%w.fanout?1:0),i+1,true);}
  if(tx.type==='CASH_OUT'){entry(tx,tx.accountId,'OUT',tx.amount,1);entry(tx,tx.allocationId,'OUT',tx.amount,1,true);}
  if(tx.type==='BOOK_TRANSFER'){entry(tx,tx.sourceAccountId,'OUT',tx.amount,1);entry(tx,tx.destinationAccountId,'IN',tx.amount,2);}
  if(tx.type==='ALLOCATION_REALLOCATION'){entry(tx,tx.sourceAllocationId,'OUT',tx.amount,1,true);entry(tx,tx.destinationAllocationId,'IN',tx.amount,2,true);}
 }
 f.data.physical_account_balances=[...physical].map(([key,balance],i)=>({_id:oid(40000000+i),accountId:oid(parseInt(key,16)),balance,version:sequences.physical.get(key)}));
 f.data.allocation_balances=[...allocation].map(([key,balance],i)=>({_id:oid(41000000+i),allocationId:oid(parseInt(key,16)),balance,sequence:sequences.allocation.get(key)}));
 // VOIDED decoys have no posting/ledger effects. They test status selection, not a void workflow.
 for(let i=0;i<w.voided;i++){const n=++serial;f.data.financial_transactions.push({_id:oid(17000000+n),transactionNo:'CI-20261102-'+n.toString(16).toUpperCase().padStart(32,'0'),type:['CASH_IN','CASH_OUT','BOOK_TRANSFER','ALLOCATION_REALLOCATION'][i%4],status:'VOIDED',postedAt:new Date(Date.UTC(2026,10,1,17)+i%24*3600000),postedBy:oid(999999),idempotencyKey:'30000000-0000-4000-8000-'+n.toString(16).padStart(12,'0'),accountId:oid(3),sourceAccountId:oid(3),destinationAccountId:oid(4),allocationId:oid(101),sourceAllocationId:oid(101),destinationAllocationId:oid(102),amount:100});}
 const totalBalance=[...physical.values()].reduce((a,b)=>a+b,0),groupBalances={};const nodeMap=new Map(f.data.allocations.map(n=>[id(n._id),n]));for(const [key,balance]of allocation){let n=nodeMap.get(key);while(n.parentId){const parent=id(n.parentId);groupBalances[parent]=(groupBalances[parent]??0)+balance;n=nodeMap.get(parent);}}
 const expectedFor=(month,cutoff=new Date('2026-12-01T00:00:00Z'))=>{
  const year=+month.slice(0,4),m=+month.slice(5),start=Date.UTC(year,m-1,1)-7*3600000,end=Date.UTC(year,m,1)-7*3600000,inPeriod=t=>t.status==='POSTED'&&+t.postedAt>=start&&+t.postedAt<end&&t.postedAt<cutoff;
  const cashFlow=Object.fromEntries(['cashIn','cashOut','bookTransfer','allocationReallocation'].map(k=>[k,{amount:0,count:0}]));for(const tx of f.data.financial_transactions.filter(inPeriod)){const key={CASH_IN:'cashIn',CASH_OUT:'cashOut',BOOK_TRANSFER:'bookTransfer',ALLOCATION_REALLOCATION:'allocationReallocation'}[tx.type];cashFlow[key].amount+=tx.amount;cashFlow[key].count++;}cashFlow.netExternalMovement=cashFlow.cashIn.amount-cashFlow.cashOut.amount;cashFlow.transactionCount=Object.values(cashFlow).filter(v=>v&&typeof v==='object').reduce((n,v)=>n+v.count,0);
  const txs=new Map(f.data.financial_transactions.filter(inPeriod).map(t=>[id(t._id),t]));const account=Object.fromEntries(['externalCashIn','externalCashOut','transferIn','transferOut'].map(k=>[k,{amount:0,count:0}])),alloc=Object.fromEntries(['cashIn','cashOut','reallocationIn','reallocationOut'].map(k=>[k,{amount:0,count:0}]));
  for(const row of f.data.physical_account_ledgers.filter(l=>same(l.accountId,oid(1))&&txs.has(id(l.transactionId)))){const tx=txs.get(id(row.transactionId)),key=tx.type==='CASH_IN'?'externalCashIn':tx.type==='CASH_OUT'?'externalCashOut':row.direction==='IN'?'transferIn':'transferOut';account[key].amount+=row.amount;account[key].count++;}
  account.netExternalMovement=account.externalCashIn.amount-account.externalCashOut.amount;account.netAccountMovement=account.netExternalMovement+account.transferIn.amount-account.transferOut.amount;account.transactionCount=['externalCashIn','externalCashOut','transferIn','transferOut'].reduce((n,k)=>n+account[k].count,0);
  for(const row of f.data.allocation_ledgers.filter(l=>same(l.allocationId,oid(101))&&txs.has(id(l.transactionId)))){const tx=txs.get(id(row.transactionId)),key=tx.type==='CASH_IN'?'cashIn':tx.type==='CASH_OUT'?'cashOut':row.direction==='IN'?'reallocationIn':'reallocationOut';alloc[key].amount+=row.amount;alloc[key].count++;}
  alloc.netExternalAllocation=alloc.cashIn.amount-alloc.cashOut.amount;alloc.netAllocationMovement=alloc.netExternalAllocation+alloc.reallocationIn.amount-alloc.reallocationOut.amount;alloc.movementCount=['cashIn','cashOut','reallocationIn','reallocationOut'].reduce((n,k)=>n+alloc[k].count,0);alloc.transactionCount=alloc.movementCount;
  return{totalBalance,accountCount:w.entities,groupCount:2,leafCount:w.entities-2,cashFlow,account,allocation:alloc,monthlyAccountRows:account.transactionCount,monthlyAllocationRows:alloc.movementCount};
 };
 f.expected=expectedFor('2026-11');f.periodExpected=Object.fromEntries(['2026-08','2026-10','2026-11'].map(month=>[month,expectedFor(month)]));f.groupBalances=groupBalances;f.dimensions={...w,selectedAccountHistory:f.data.physical_account_ledgers.filter(l=>same(l.accountId,oid(1))).length,selectedLeafHistory:f.data.allocation_ledgers.filter(l=>same(l.allocationId,oid(101))).length};f.records=Object.values(f.data).reduce((n,r)=>n+r.length,0);f.bytes=Object.values(f.data).flat().reduce((n,row)=>n+BSON.calculateObjectSize(row),0);f.expectedFor=expectedFor;
 return f;
}
export function verifyCandidateFixture(f){
 const d=f.data,txs=new Map(d.financial_transactions.map(t=>[id(t._id),t]));assert.equal(txs.size,d.financial_transactions.length);let physicalTotal=0n,allocationTotal=0n;
 for(const [name,owner,guards]of [['physical_account_ledgers','accountId','physical_account_balances'],['allocation_ledgers','allocationId','allocation_balances']]){
  const balances=new Map(),sequence=new Map(),entries=new Set(),owners=new Set(d[owner==='accountId'?'physical_accounts':'allocations'].filter(n=>owner==='accountId'||n.nodeKind==='LEAF').map(n=>id(n._id)));
  for(const l of d[name]){const tx=txs.get(id(l.transactionId)),key=id(l[owner]);assert.ok(tx&&tx.status==='POSTED'&&owners.has(key));assert.ok(Number.isSafeInteger(l.amount)&&l.amount>0);assert.equal(l.balanceBefore,balances.get(key)??0);assert.equal(l.sequence,(sequence.get(key)??0)+1);assert.equal(BigInt(l.balanceAfter),BigInt(l.balanceBefore)+(l.direction==='IN'?1n:-1n)*BigInt(l.amount));assert.ok(l.balanceAfter>=0);assert.ok(!entries.has(id(l.transactionId)+':'+l.entryNo));entries.add(id(l.transactionId)+':'+l.entryNo);balances.set(key,l.balanceAfter);sequence.set(key,l.sequence);}
  for(const g of d[guards])assert.equal(g.balance,balances.get(id(g[owner])));
  const total=d[guards].reduce((n,g)=>n+BigInt(g.balance),0n);if(owner==='accountId')physicalTotal=total;else allocationTotal=total;
 }
 const byTx=name=>{const m=new Map();for(const l of d[name]){const key=id(l.transactionId);if(!m.has(key))m.set(key,[]);m.get(key).push(l);}return m;};const p=byTx('physical_account_ledgers'),a=byTx('allocation_ledgers');const net=ls=>ls.reduce((n,l)=>n+(l.direction==='IN'?1n:-1n)*BigInt(l.amount),0n);
 for(const tx of txs.values()){const pl=p.get(id(tx._id))??[],al=a.get(id(tx._id))??[];if(tx.status!=='POSTED'){assert.equal(pl.length+al.length,0);continue;}const external=tx.type==='CASH_IN'?BigInt(tx.amount):tx.type==='CASH_OUT'?-BigInt(tx.amount):0n;assert.equal(net(pl),external);assert.equal(net(al),external);if(tx.type==='ALLOCATION_REALLOCATION'){assert.equal(al.length,2);for(const[owner,dir,no]of[[tx.sourceAllocationId,'OUT',1],[tx.destinationAllocationId,'IN',2]])assert.ok(al.some(l=>same(l.allocationId,owner)&&l.direction===dir&&l.entryNo===no&&l.amount===tx.amount));}}
 assert.equal(physicalTotal,allocationTotal);assert.equal(physicalTotal,BigInt(f.expected.totalBalance));assert.ok(f.records<=30000&&f.bytes<=10*1024*1024);return true;
}
export {clone};
