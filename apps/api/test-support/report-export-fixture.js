import {ObjectId,Decimal128} from 'mongodb';
import {CashFlowReadRepository} from '../src/modules/reports/cash-flow-read-repository.js';
import {AccountBalanceReadRepository} from '../src/modules/reports/account-balance-read-repository.js';
import {AccountMovementReadRepository} from '../src/modules/reports/account-movement-read-repository.js';
import {AllocationReportReadRepository} from '../src/modules/reports/allocation-report-read-repository.js';
import {AllocationMovementReadRepository} from '../src/modules/reports/allocation-movement-read-repository.js';
import {ReportExportService} from '../src/modules/reports/report-export-service.js';
export const oid=i=>new ObjectId(i.toString(16).padStart(24,'0'));
export const accountId=oid(1).toHexString(),allocationId=oid(101).toHexString();
export const queries={'cash-flow':{month:'2026-11'},'account-balances':{},'account-movements':{accountId,month:'2026-11'},allocations:{},'allocation-movements':{allocationId,month:'2026-11'}};
const same=(a,b)=>a instanceof ObjectId&&b instanceof ObjectId&&a.equals(b);
const sort=(a,b)=>b.postedAt-a.postedAt||b._id.toHexString().localeCompare(a._id.toHexString());
export function exportFixture(count=150){
 const seen=[],state={hang:null},db={physical_accounts:[{_id:oid(1),code:'BANK-A',name:'Bank Jakarta',type:'BANK',status:'ACTIVE'},{_id:oid(2),code:'CASH-B',name:'Kas',type:'CASH',status:'INACTIVE'}],physical_account_balances:[],allocations:[{_id:oid(100),name:'Produksi',nodeKind:'GROUP',parentId:null,status:'ACTIVE'},{_id:oid(101),name:'Material',nodeKind:'LEAF',parentId:oid(100),status:'ACTIVE'},{_id:oid(102),name:'Supplier',nodeKind:'LEAF',parentId:oid(100),status:'ARCHIVED'}],allocation_balances:[],allocation_hierarchy_control:[{_id:'GLOBAL',revision:8,fenceVersion:1}],financial_transactions:[],physical_account_ledgers:[],allocation_ledgers:[]};
 function entry(tx,owner,direction,amount,sequence,before,entryNo=1,allocation=false){return{_id:new ObjectId(),transactionId:tx._id,...(allocation?{allocationId:owner,transactionType:tx.type}:{accountId:owner}),entryNo,direction,amount,sequence,balanceBefore:before,balanceAfter:before+(direction==='IN'?amount:-amount),private:'PRIVATE'};}
 for(let i=1;i<=count;i++){
  const tx={_id:oid(1000+i),transactionNo:'CI-'+i,type:'CASH_IN',status:'POSTED',postedAt:new Date('2026-11-02T00:00:00Z'),accountId:oid(1),amount:100,private:'PRIVATE'};db.financial_transactions.push(tx);
  db.physical_account_ledgers.push(entry(tx,oid(1),'IN',100,i,(i-1)*100));
  db.allocation_ledgers.push(entry(tx,oid(101),'IN',20,i,(i-1)*20,1,true),entry(tx,oid(102),'IN',80,i,(i-1)*80,2,true));
 }
 if(count){
  const out={_id:oid(20000),transactionNo:'CO-1',type:'CASH_OUT',status:'POSTED',postedAt:new Date('2026-11-03'),accountId:oid(1),allocationId:oid(101),amount:10};
  db.financial_transactions.push(out);db.physical_account_ledgers.push(entry(out,oid(1),'OUT',10,count+1,count*100));db.allocation_ledgers.push(entry(out,oid(101),'OUT',10,count+1,count*20,1,true));
  const move={_id:oid(20001),transactionNo:'AR-1',type:'ALLOCATION_REALLOCATION',status:'POSTED',postedAt:new Date('2026-11-04'),sourceAllocationId:oid(101),destinationAllocationId:oid(102),amount:5};
  db.financial_transactions.push(move);db.allocation_ledgers.push(entry(move,oid(101),'OUT',5,count+2,count*20-10,1,true),entry(move,oid(102),'IN',5,count+1,count*80,2,true));
  const transfer={_id:oid(20002),transactionNo:'BT-1',type:'BOOK_TRANSFER',status:'POSTED',postedAt:new Date('2026-11-05'),sourceAccountId:oid(1),destinationAccountId:oid(2),amount:10};
  db.financial_transactions.push(transfer);db.physical_account_ledgers.push(entry(transfer,oid(1),'OUT',10,count+2,count*100-10,1),entry(transfer,oid(2),'IN',10,1,0,2));
 }
 db.physical_account_balances=[{accountId:oid(1),balance:count?count*100-20:0,version:count?count+2:0},{accountId:oid(2),balance:count?10:0,version:count?1:0}];
 db.allocation_balances=[{allocationId:oid(101),balance:count?count*20-15:0,sequence:count?count+2:0},{allocationId:oid(102),balance:count?count*80+5:0,sequence:count?count+1:0}];
 function cursor(rows,options,label){let cap=Infinity;return{limit(n){cap=n;seen.push({kind:'limit',label,n});return this;},toArray:async()=>rows.slice(0,cap),async *[Symbol.asyncIterator](){if(state.hang===label)await new Promise(()=>{});for(const row of rows.slice(0,cap))yield row;},close:async()=>seen.push({kind:'close',label})};}
 const matches=(row,filter)=>Object.entries(filter).every(([key,value])=>key==='$or'?value.some(part=>matches(row,part)):value&&typeof value==='object'&&!(value instanceof ObjectId)&&!(value instanceof Date)?Object.entries(value).every(([op,target])=>op==='$in'?target.some(v=>same(row[key],v)):op==='$exists'?Object.hasOwn(row,key)===target:op==='$gte'?row[key]>=target:op==='$lt'?row[key]<target:false):same(row[key],value)||row[key]===value);
 const inPeriod=(t,match)=>t.status==='POSTED'&&t.postedAt>=match.postedAt.$gte&&t.postedAt<match.postedAt.$lt;
 const client={startSession(){let active=false;const session={startTransaction(options){assertOptions(options);active=true;seen.push({kind:'start',session});},withTransaction:async(fn,options)=>{assertOptions(options);seen.push({kind:'json-start',session});return fn();},commitTransaction:async()=>{active=false;seen.push({kind:'commit',session});},abortTransaction:async()=>{active=false;seen.push({kind:'abort',session});},inTransaction:()=>active,endSession:async()=>seen.push({kind:'end',session})};return session;},db:()=>({collection:name=>({
  find(filter,options){seen.push({kind:'find',name,filter,options});return cursor((db[name]??[]).filter(row=>matches(row,filter)),options,name);},
  async findOne(filter,options){seen.push({kind:'findOne',name,filter,options});if(state.hang===name)await new Promise(()=>{});return(db[name]??[]).find(row=>matches(row,filter))??null;},
  aggregate(pipeline,options){seen.push({kind:'aggregate',name,pipeline,options});let rows=[];
   if(name==='financial_transactions'){
    const match=pipeline[0].$match;
    if(pipeline.some(stage=>stage.$group)){
     const buckets=new Map();for(const tx of db.financial_transactions.filter(t=>inPeriod(t,match))){const date=new Date(tx.postedAt.getTime()+7*3600000).toISOString().slice(0,10),key=date+tx.type;const b=buckets.get(key)??{_id:{date,type:tx.type},amount:0n,count:0n,invalid:0};b.amount+=BigInt(tx.amount);b.count++;buckets.set(key,b);}rows=[...buckets.values()].map(b=>({...b,amount:Decimal128.fromString(String(b.amount)),count:Decimal128.fromString(String(b.count))}));
    }else if(pipeline[1]?.$lookup?.from==='allocation_ledgers'){
     const selected=pipeline[1].$lookup.pipeline[0].$match.allocationId;
     rows=db.financial_transactions.filter(t=>inPeriod(t,match)&&(t.type==='CASH_OUT'&&same(t.allocationId,selected)||t.type==='ALLOCATION_REALLOCATION'&&(same(t.sourceAllocationId,selected)||same(t.destinationAllocationId,selected)))).filter(t=>db.allocation_ledgers.filter(l=>same(l.transactionId,t._id)&&same(l.allocationId,selected)).length!==1).slice(0,1);
    }else{
     const selected=match.$or[0].accountId;rows=db.financial_transactions.filter(t=>inPeriod(t,match)&&[t.accountId,t.sourceAccountId,t.destinationAccountId].some(id=>same(id,selected))).sort(sort).map(t=>({...t,ledgers:db.physical_account_ledgers.filter(l=>same(l.transactionId,t._id)).slice(0,3)}));
    }
   }else if(name==='physical_account_ledgers'){
    const selected=pipeline[0].$match.accountId;rows=db.physical_account_ledgers.filter(l=>same(l.accountId,selected)).filter(l=>{const parent=db.financial_transactions.find(t=>same(t._id,l.transactionId));return !parent||![parent.accountId,parent.sourceAccountId,parent.destinationAccountId].some(id=>same(id,selected));}).slice(0,1);
   }else if(name==='allocation_ledgers'){
    const selected=pipeline[0].$match.allocationId;rows=db.allocation_ledgers.filter(l=>same(l.allocationId,selected)).map(l=>{const parent=db.financial_transactions.filter(t=>same(t._id,l.transactionId));return{parent,ledgers:db.allocation_ledgers.filter(r=>same(r.transactionId,l.transactionId)&&(same(r.allocationId,selected)||parent[0]?.type==='ALLOCATION_REALLOCATION')).slice(0,3),allocations:db.allocations.filter(n=>[parent[0]?.sourceAllocationId,parent[0]?.destinationAllocationId].some(id=>same(id,n._id))).slice(0,3)};}).sort((a,b)=>a.parent[0]&&b.parent[0]?sort(a.parent[0],b.parent[0]):0);
   }
   return cursor(rows,options,name+':aggregate');
  }
 })})};
 function assertOptions(options){if(options.readConcern?.level!=='snapshot'||options.readPreference!=='primary')throw Error('Wrong snapshot options');}
 const args={client,databaseName:'read-only-fake',now:()=>new Date('2026-12-01T00:00:00Z')};
 const repositories={cashFlow:new CashFlowReadRepository(args),accountBalanceReport:new AccountBalanceReadRepository(args),accountMovements:new AccountMovementReadRepository(args),allocationReport:new AllocationReportReadRepository(args),allocationMovements:new AllocationMovementReadRepository(args)};
 return{db,seen,state,client,repositories,service:new ReportExportService({...repositories,now:args.now})};
}
// CSV parsing used by tests is independent from the encoder and supports embedded newlines.
export function parseCsv(buffer){const s=buffer.toString('utf8');if(!s.startsWith('\uFEFF'))throw Error('No BOM');const rows=[];let row=[],field='',quoted=false;
 for(let i=1;i<s.length;i++){const ch=s[i];if(ch==='"'){if(quoted&&s[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(ch===','&&!quoted){row.push(field);field='';}else if(ch==='\r'&&s[i+1]==='\n'&&!quoted){row.push(field);rows.push(row);row=[];field='';i++;}else field+=ch;}if(quoted||field||row.length)throw Error('Malformed CSV');return rows;}
export const summaryOf=rows=>Object.fromEntries(rows.filter(row=>row[0]==='SUMMARY').map(row=>[row[1],row[2]]));
