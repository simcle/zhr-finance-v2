import assert from 'node:assert/strict';
import {ObjectId, BSON} from 'mongodb';
export const oid = n => new ObjectId(n.toString(16).padStart(24,'0'));
export const MONTH = '2026-11';
export const NOW = new Date('2026-12-01T00:00:00Z');
export const QUERIES = {'cash-flow':{month:MONTH},'account-balances':{},'account-movements':{accountId:oid(1).toHexString(),month:MONTH},allocations:{},'allocation-movements':{allocationId:oid(101).toHexString(),month:MONTH}};
// Progression is explicit, never automatic. History varies independently of monthly activity.
export const DATASETS = {
 small:{accounts:10,nodes:20,monthly:100,history:100},
 medium:{accounts:100,nodes:100,monthly:400,history:500},
 history:{accounts:100,nodes:100,monthly:4,history:2000},
 'near-cap-1000':{accounts:1000,nodes:1000,monthly:40,history:100},
 'near-cap-5000':{accounts:5000,nodes:5000,monthly:40,history:100},
 'near-cap':{accounts:9000,nodes:9000,monthly:40,history:100}
};
export function fixture(spec = DATASETS.small) {
 const {accounts,nodes,monthly,history}=spec;
 assert.ok(Number.isInteger(accounts)&&accounts>=2&&accounts<=10000);
 assert.ok(Number.isInteger(nodes)&&nodes>=4&&nodes<=10000);
 assert.ok(Number.isInteger(monthly)&&monthly>=4&&monthly<=10000&&monthly%4===0);
 assert.ok(Number.isInteger(history)&&history>=monthly/4*3&&history<=10000);
 const data={physical_accounts:[],physical_account_balances:[],allocations:[],allocation_balances:[],allocation_hierarchy_control:[{_id:'GLOBAL',revision:1,fenceVersion:0}],financial_transactions:[],physical_account_ledgers:[],allocation_ledgers:[]};
 for(let i=0;i<accounts;i++)data.physical_accounts.push({_id:oid(1+i),code:'BENCH-'+String(i).padStart(5,'0'),name:'Synthetic account '+i,type:['BANK','CASH','MARKETPLACE'][i%3],status:i%2?'INACTIVE':'ACTIVE'});
 data.allocations.push({_id:oid(100),name:'Root',nodeKind:'GROUP',parentId:null,status:'ACTIVE'}, {_id:oid(103),name:'Nested',nodeKind:'GROUP',parentId:oid(100),status:'ACTIVE'});
 // Account and allocation IDs live in different collections and may overlap safely.
 for(let i=0;i<nodes-2;i++)data.allocations.push({_id:oid(i<2?101+i:100000+i),name:'Synthetic LEAF '+String(i).padStart(5,'0'),nodeKind:'LEAF',parentId:oid(i%2?103:100),status:['ACTIVE','INACTIVE','ARCHIVED'][i%3]});
 const balances={physical:new Map(),allocation:new Map()}, sequences={physical:new Map(),allocation:new Map()};
 let serial=0,ledgerSerial=0;
 function entry(tx,owner,amount,direction,entryNo,allocation=false){
  const k=allocation?'allocation':'physical',key=owner.toHexString(),before=balances[k].get(key)??0,sequence=(sequences[k].get(key)??0)+1;
  const after=before+(direction==='IN'?amount:-amount);assert.ok(after>=0&&Number.isSafeInteger(after));
  balances[k].set(key,after);sequences[k].set(key,sequence);
  data[allocation?'allocation_ledgers':'physical_account_ledgers'].push({_id:oid(20000000+(++ledgerSerial)),transactionId:tx._id,...(allocation?{allocationId:owner,transactionType:tx.type}:{accountId:owner}),amount,direction,entryNo,sequence,balanceBefore:before,balanceAfter:after});
 }
 function transaction(type,postedAt){
  const n=++serial,prefix={CASH_IN:'CI',CASH_OUT:'CO',BOOK_TRANSFER:'BT',ALLOCATION_REALLOCATION:'AR'}[type],day=new Date(+postedAt+7*3600000).toISOString().slice(0,10).replaceAll('-','');
  const tx={_id:oid(10000000+n),transactionNo:prefix+'-'+day+'-'+n.toString(16).toUpperCase().padStart(32,'0'),type,status:'POSTED',postedAt,postedBy:oid(999999),idempotencyKey:'10000000-0000-4000-8000-'+n.toString(16).padStart(12,'0'),amount:type==='CASH_IN'?1000:type==='ALLOCATION_REALLOCATION'?50:100};
  if(['CASH_IN','CASH_OUT'].includes(type))tx.accountId=oid(1);
  if(type==='CASH_OUT')tx.allocationId=oid(101);
  if(type==='BOOK_TRANSFER'){tx.sourceAccountId=oid(1);tx.destinationAccountId=oid(2);}
  if(type==='ALLOCATION_REALLOCATION'){tx.sourceAllocationId=oid(101);tx.destinationAllocationId=oid(102);}
  data.financial_transactions.push(tx);
  if(type==='CASH_IN'){entry(tx,oid(1),1000,'IN',1);entry(tx,oid(101),300,'IN',1,true);entry(tx,oid(102),700,'IN',2,true);}
  if(type==='CASH_OUT'){entry(tx,oid(1),100,'OUT',1);entry(tx,oid(101),100,'OUT',1,true);}
  if(type==='BOOK_TRANSFER'){entry(tx,oid(1),100,'OUT',1);entry(tx,oid(2),100,'IN',2);}
  if(type==='ALLOCATION_REALLOCATION'){entry(tx,oid(101),50,'OUT',1,true);entry(tx,oid(102),50,'IN',2,true);}
 }
 const old=history-monthly/4*3;
 for(let i=0;i<old;i++)transaction('CASH_IN',new Date(Date.UTC(2026,9,1)+Math.floor(i/2)*1000));
 for(let i=0;i<monthly/4;i++)for(const type of ['CASH_IN','CASH_OUT','BOOK_TRANSFER','ALLOCATION_REALLOCATION'])transaction(type,new Date(Date.UTC(2026,10,1,17)+Math.floor(i/2)*86400000% (27*86400000)));
 for(const [key,balance] of balances.physical)data.physical_account_balances.push({_id:oid(30000000+data.physical_account_balances.length),accountId:new ObjectId(key),balance,version:sequences.physical.get(key)});
 for(const [key,balance] of balances.allocation)data.allocation_balances.push({_id:oid(31000000+data.allocation_balances.length),allocationId:new ObjectId(key),balance,sequence:sequences.allocation.get(key)});
 const cycles=monthly/4,totalBalance=old*1000+cycles*900;
 const expected={totalBalance,accountCount:accounts,groupCount:2,leafCount:nodes-2,selectedHistory:history,monthlyAccountRows:cycles*3,monthlyAllocationRows:cycles*3,
  cashFlow:{cashIn:{amount:cycles*1000,count:cycles},cashOut:{amount:cycles*100,count:cycles},bookTransfer:{amount:cycles*100,count:cycles},allocationReallocation:{amount:cycles*50,count:cycles},netExternalMovement:cycles*900,transactionCount:monthly},
  account:{externalCashIn:{amount:cycles*1000,count:cycles},externalCashOut:{amount:cycles*100,count:cycles},transferIn:{amount:0,count:0},transferOut:{amount:cycles*100,count:cycles},netExternalMovement:cycles*900,netAccountMovement:cycles*800,transactionCount:cycles*3},
  allocation:{cashIn:{amount:cycles*300,count:cycles},cashOut:{amount:cycles*100,count:cycles},reallocationIn:{amount:0,count:0},reallocationOut:{amount:cycles*50,count:cycles},netExternalAllocation:cycles*200,netAllocationMovement:cycles*150,movementCount:cycles*3,transactionCount:cycles*3}};
 return {data,expected,spec,records:Object.values(data).reduce((n,rows)=>n+rows.length,0),bytes:Object.values(data).flat().reduce((n,row)=>n+BSON.calculateObjectSize(row),0)};
}
// Independent conservation, continuity, FK and uniqueness checks, before any database writes.
export function verifyFixture(f){
 const {data:d,expected:e}=f,txs=new Map(d.financial_transactions.map(t=>[String(t._id),t]));
 const byTransaction={};
 for(const name of ['physical_account_ledgers','allocation_ledgers']){const map=new Map();for(const row of d[name]){const key=String(row.transactionId);if(!map.has(key))map.set(key,[]);map.get(key).push(row);}byTransaction[name]=map;}
 assert.equal(txs.size,d.financial_transactions.length);
 for(const [collection,owner,guards] of [['physical_account_ledgers','accountId','physical_account_balances'],['allocation_ledgers','allocationId','allocation_balances']]){
  const running=new Map(),seq=new Map(),unique=new Set(),owners=new Set(d[owner==='accountId'?'physical_accounts':'allocations'].filter(n=>owner==='accountId'||n.nodeKind==='LEAF').map(n=>String(n._id)));
  for(const l of d[collection]){const k=String(l[owner]),t=txs.get(String(l.transactionId));assert.ok(t&&owners.has(k));assert.ok(['IN','OUT'].includes(l.direction)&&Number.isSafeInteger(l.amount)&&l.amount>0&&l.balanceAfter>=0);if(owner==='allocationId')assert.equal(l.transactionType,t.type);assert.ok(!unique.has(String(l.transactionId)+':'+l.entryNo));unique.add(String(l.transactionId)+':'+l.entryNo);assert.equal(l.balanceBefore,running.get(k)??0);assert.equal(l.sequence,(seq.get(k)??0)+1);assert.equal(BigInt(l.balanceAfter),BigInt(l.balanceBefore)+(l.direction==='IN'?1n:-1n)*BigInt(l.amount));running.set(k,l.balanceAfter);seq.set(k,l.sequence);}
  assert.equal(d[guards].reduce((n,g)=>n+BigInt(g.balance),0n),BigInt(e.totalBalance));
  for(const g of d[guards])assert.equal(g.balance,running.get(String(g[owner])));
 }
 for(const t of txs.values()){
  const p=byTransaction.physical_account_ledgers.get(String(t._id))??[],a=byTransaction.allocation_ledgers.get(String(t._id))??[];
  const net=ls=>ls.reduce((n,l)=>n+(l.direction==='IN'?1n:-1n)*BigInt(l.amount),0n);
  const external=t.type==='CASH_IN'?BigInt(t.amount):t.type==='CASH_OUT'?-BigInt(t.amount):0n;
  assert.equal(net(p),external);assert.equal(net(a),external);
  assert.equal(p.length,t.type==='BOOK_TRANSFER'?2:t.type==='ALLOCATION_REALLOCATION'?0:1);
  assert.equal(a.length,t.type==='CASH_IN'||t.type==='ALLOCATION_REALLOCATION'?2:t.type==='CASH_OUT'?1:0);
  if(t.type==='BOOK_TRANSFER')for(const [id,direction,no] of [[t.sourceAccountId,'OUT',1],[t.destinationAccountId,'IN',2]])assert.ok(p.some(l=>l.accountId.equals(id)&&l.direction===direction&&l.entryNo===no&&l.amount===t.amount));
  else if(p.length)assert.ok(p[0].accountId.equals(t.accountId)&&p[0].amount===t.amount);
  if(t.type==='ALLOCATION_REALLOCATION')for(const [id,direction,no] of [[t.sourceAllocationId,'OUT',1],[t.destinationAllocationId,'IN',2]])assert.ok(a.some(l=>l.allocationId.equals(id)&&l.direction===direction&&l.entryNo===no&&l.amount===t.amount));
  if(t.type==='CASH_OUT')assert.ok(a[0].allocationId.equals(t.allocationId)&&a[0].direction==='OUT'&&a[0].amount===t.amount);
 }
 assert.equal(d.physical_account_ledgers.filter(l=>l.accountId.equals(oid(1))).length,e.selectedHistory);
 assert.equal(d.allocation_ledgers.filter(l=>l.allocationId.equals(oid(101))).length,e.selectedHistory);
 const nodes=new Map(d.allocations.map(n=>[String(n._id),n]));
 for(const n of nodes.values())if(n.parentId)assert.equal(nodes.get(String(n.parentId))?.nodeKind,'GROUP');
 return true;
}
