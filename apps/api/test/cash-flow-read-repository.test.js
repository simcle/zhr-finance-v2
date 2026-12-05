import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal128, ObjectId } from 'mongodb';
import { CashFlowReadRepository, CashFlowDataError, CashFlowQueryError, parseCashFlowQuery, cashFlowPipeline, buildCashFlow } from '../src/modules/reports/cash-flow-read-repository.js';
const decimal = value => Decimal128.fromString(String(value));
const period = () => parseCashFlowQuery({ month: '2026-11' });
const cutoff = () => new Date('2026-12-01T00:00:00Z');
const bucket = (type, amount, count = 1, date = '2026-11-01') => ({ _id: { type, date }, amount: decimal(amount), count: decimal(count), invalid: 0 });
test('External cash flow excludes both internal movement types; daily sums reconcile', () => {
 const result = buildCashFlow([bucket('CASH_IN',100),bucket('CASH_OUT',30),bucket('BOOK_TRANSFER',50),bucket('ALLOCATION_REALLOCATION',20),bucket('CASH_IN',10,1,'2026-11-02')],period(),cutoff());
 assert.deepEqual(result.totals,{cashIn:{amount:110,count:2},cashOut:{amount:30,count:1},bookTransfer:{amount:50,count:1},allocationReallocation:{amount:20,count:1},ordinaryCashIn:{amount:110,count:2},replacementCredits:{amount:0,count:0},grossCashIn:{amount:110,count:2},reversalDebits:{amount:0,count:0},netCashIn:110,ordinaryCashOut:{amount:30,count:1},replacementDebits:{amount:0,count:0},grossCashOut:{amount:30,count:1},reversalCredits:{amount:0,count:0},netCashOut:30,netExternalMovement:80,transactionCount:5});
 assert.equal(result.daily.length,30);
 for(const key of ['cashIn','cashOut'])for(const field of ['amount','count'])assert.equal(result.daily.reduce((sum,row)=>sum+row[key][field],0),result.totals[key][field]);
 assert.equal(result.daily.reduce((sum,row)=>sum+row.netExternalMovement,0),80);
});
test('Empty period emits complete zero-valued calendar days and signed net can be negative',()=>{
 const empty=buildCashFlow([],period(),cutoff());assert.equal(empty.totals.transactionCount,0);assert.ok(empty.daily.every(row=>row.cashIn.amount===0&&row.cashOut.amount===0));
 assert.equal(buildCashFlow([bucket('CASH_OUT',5)],period(),cutoff()).totals.netExternalMovement,-5);
});
test('WIB boundaries, leap years and supported bounds reuse the existing month contract',()=>{
 assert.equal(period().periodStart.toISOString(),'2026-10-31T17:00:00.000Z');assert.equal(period().periodEndExclusive.toISOString(),'2026-11-30T17:00:00.000Z');
 assert.equal(buildCashFlow([],parseCashFlowQuery({month:'2024-02'}),cutoff()).daily.length,29);
 assert.equal(buildCashFlow([],parseCashFlowQuery({month:'2023-02'}),cutoff()).daily.length,28);
 for(const month of ['1000-01','9998-12'])assert.equal(parseCashFlowQuery({month}).month,month);
});
for(const query of [{},{month:'2026-1'},{month:'2026-13'},{month:['2026-11']},{month:'0999-01'},{month:'9999-01'},{month:'2026-11',skip:'0'},null])test(`Reject invalid query ${JSON.stringify(query)}`,()=>assert.throws(()=>parseCashFlowQuery(query),CashFlowQueryError));
test('Safe integer maximum survives decimal conversion; overflow across days fails closed',()=>{
 assert.equal(buildCashFlow([bucket('CASH_IN',Number.MAX_SAFE_INTEGER)],period(),cutoff()).totals.cashIn.amount,Number.MAX_SAFE_INTEGER);
 assert.throws(()=>buildCashFlow([bucket('CASH_IN','9007199254740992')],period(),cutoff()),CashFlowDataError);
 assert.throws(()=>buildCashFlow([bucket('CASH_IN',Number.MAX_SAFE_INTEGER),bucket('CASH_IN',1,1,'2026-11-02')],period(),cutoff()),CashFlowDataError);
});
for(const change of [row=>row.invalid=1,row=>row._id.type='INVALID',row=>row._id.date='2026-12-01',row=>row.amount=decimal('1.5'),row=>row.count=decimal('9007199254740992'),row=>row.amount=0])test(`Reject corrupt aggregate ${change}`,()=>{
 const row=bucket('CASH_IN',1);change(row);assert.throws(()=>buildCashFlow([row],period(),cutoff()),CashFlowDataError);
});
test('Duplicate aggregate buckets fail closed',()=>assert.throws(()=>buildCashFlow([bucket('CASH_IN',1),bucket('CASH_IN',1)],period(),cutoff()),CashFlowDataError));
function fixture({retry=false,fail=false}={}) {
 const calls=[], times=[new Date('2026-11-15T00:00:00Z'),new Date('2026-11-16T00:00:00Z')];
 const records=[{type:'CASH_IN',amount:100,status:'POSTED',postedAt:new Date('2026-10-31T17:00:00Z')},
 {type:'CASH_OUT',amount:20,status:'POSTED',postedAt:new Date('2026-11-14T23:59:59.999Z')},
 {type:'CASH_IN',amount:999,status:'VOIDED',postedAt:new Date('2026-11-01T00:00:00Z')},
 {type:'CASH_IN',amount:999,status:'POSTED',postedAt:new Date('2026-10-31T16:59:59.999Z')},
 {type:'CASH_IN',amount:999,status:'POSTED',postedAt:new Date('2026-11-15T00:00:00Z')}];
 const session={withTransaction:async(cb,options)=>{calls.push(['transaction',options]);const first=await cb();if(retry){records.push({type:'CASH_IN',amount:500,status:'POSTED',postedAt:new Date('2026-11-15T00:00:01Z')});return cb();}return first;},endSession:async()=>calls.push('end')};
 const collection={find:(query)=>({limit(){return this;},async *[Symbol.asyncIterator](){
   for(const [index,row] of records.entries()){
    const _id=new ObjectId((index+1).toString(16).padStart(24,'0'));
    if(query.$or?!query.$or.some(part=>part._id?.$in.some(value=>value.equals(_id))):!(row.status===query.status&&row.postedAt>=query.postedAt.$gte&&row.postedAt<query.postedAt.$lt))continue;
    yield {...row,_id};
   }
  },async close(){}}),aggregate:(pipeline,options)=>{calls.push(['aggregate',pipeline,options]);assert.equal(options.session,session);assert.equal(options.maxTimeMS,5000);assert.equal(options.allowDiskUse,false);
 return {toArray:async()=>{if(fail)throw Error('database unavailable');const match=pipeline[0].$match;return records.filter(row=>row.status===match.status&&row.postedAt>=match.postedAt.$gte&&row.postedAt<match.postedAt.$lt).map(row=>bucket(row.type,row.amount,1,new Date(row.postedAt.getTime()+7*3600000).toISOString().slice(0,10)));}};}};
 const client={db:()=>({collection:name=>{assert.equal(name,'financial_transactions');return collection;}}),startSession:()=>{calls.push('start');return session;}};
 return {repo:new CashFlowReadRepository({client,databaseName:'fixture',now:()=>times.shift()}),calls};
}
test('Only period POSTED rows before exclusive cutoff are included; one read-only snapshot',async()=>{
 const {repo,calls}=fixture();const result=await repo.read({month:'2026-11'});assert.equal(result.totals.cashIn.amount,100);assert.equal(result.totals.cashOut.amount,20);assert.equal(result.cutoffExclusive,'2026-11-15T00:00:00.000Z');
 assert.deepEqual(calls[1],['transaction',{readPreference:'primary',readConcern:{level:'snapshot'}}]);assert.equal(calls.filter(c=>Array.isArray(c)&&c[0]==='aggregate').length,1);assert.equal(calls.at(-1),'end');
});
test('Cutoff remains fixed across snapshot retry and excludes concurrent later postings',async()=>{
 const {repo,calls}=fixture({retry:true});const result=await repo.read({month:'2026-11'});assert.equal(result.totals.cashIn.amount,100);
 const queries=calls.filter(c=>Array.isArray(c)&&c[0]==='aggregate');assert.equal(queries.length,2);assert.deepEqual(queries[0][1],queries[1][1]);
});
test('Validation precedes session creation; failures always close the session',async()=>{
 const f=fixture();await assert.rejects(f.repo.read({}),CashFlowQueryError);assert.deepEqual(f.calls,[]);
 const g=fixture({fail:true});await assert.rejects(g.repo.read({month:'2026-11'}));assert.equal(g.calls.at(-1),'end');
});
test('Pipeline is month-bounded, caps end at cutoff and uses exact int64 then decimal sums',()=>{
 const pipeline=cashFlowPipeline(period(),new Date('2027-01-01T00:00:00Z'));
 assert.equal(pipeline[0].$match.postedAt.$lt.toISOString(),'2026-11-30T17:00:00.000Z');
 assert.equal(pipeline[1].$group.amount.$sum.$convert.to,'decimal');assert.equal(pipeline[1].$group.amount.$sum.$convert.input.$convert.to,'long');
 assert.equal(pipeline[1].$group._id.date.$dateToString.timezone,'+07:00');
 assert.ok(pipeline.every(stage=>!('$out'in stage)&&!('$merge'in stage)));
});
