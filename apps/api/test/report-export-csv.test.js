import test from 'node:test';
import assert from 'node:assert/strict';
import {Writable} from 'node:stream';
import {once} from 'node:events';
import {csvCell,encodeReportCsv} from '../src/modules/reports/report-export-csv.js';
import {createExportContext,ExportCapacity,ReportExportError,EXPORT_MAX_BYTES,reportSnapshot,boundedRead,releaseOnResponseCompletion} from '../src/modules/reports/report-export-budget.js';
const context=()=>({check(){}});
test('UTF-8 BOM once, rectangular records and CRLF escaping preserve Indonesian text',()=>{
 const result=encodeReportCsv({columns:[{key:'name',type:'text'},{key:'amount',type:'integer'}],metadata:[{key:'currency',value:'IDR',type:'text'}],summary:[{key:'net',value:-5000,type:'integer'}],details:[{name:'Biaya, "Produksi"\nJakarta – café',amount:0}]},context());
 assert.deepEqual([...result.subarray(0,3)],[239,187,191]);const s=result.toString('utf8');assert.equal(s.match(/\uFEFF/g).length,1);assert.match(s,/"METADATA","currency","IDR","",""\r\n/);assert.match(s,/"SUMMARY","net","-5000","",""\r\n/);assert.match(s,/"Biaya, ""Produksi""\nJakarta – café","0"\r\n/);
});
for(const value of ['=SUM(A1:A2)','+1','-5000','@X','  =1','\t\r\n +1','＝1','＋1','－1','＠X','\u00A0  =1'])test(`Untrusted text formula protection ${JSON.stringify(value)}`,()=>assert.equal(csvCell(value,'text'),'"\t'+value.replaceAll('"','""')+'"'));
test('Numbers remain exact without text mitigation, symbols, separators, exponent or negative zero',()=>{for(const n of [Number.MAX_SAFE_INTEGER,-Number.MAX_SAFE_INTEGER,-5000,0,10000])assert.equal(csvCell(n,'integer'),`"${n}"`);assert.equal(csvCell(-0,'integer'),'"0"');assert.equal(csvCell(null,'integer',true),'""');assert.equal(csvCell('ordinary name','text'),'"ordinary name"');});
for(const [value,type] of [[null,'integer'],['\uFEFF=1','text'],[1.5,'integer'],[Number.MAX_SAFE_INTEGER+1,'integer'],['1000','integer'],[1n,'integer'],[Infinity,'integer'],[NaN,'integer'],[{},'text'],[undefined,'text'],['bad\0name','text'],['\u0001=1','text'],['\ud800','text'],[true,'integer']])test(`Malformed typed cell rejected ${String(value)} ${type}`,()=>assert.throws(()=>csvCell(value,type),e=>e.code==='EXPORT_DATA_INVALID'));
test('10 MiB includes BOM, header, delimiters, escaping and CRLF; exact boundary allowed',()=>{
 const document={columns:[{key:'x',type:'text'}],metadata:[],summary:[],details:[{x:''}]};const overhead=encodeReportCsv(document,context()).length;document.details[0].x='a'.repeat(EXPORT_MAX_BYTES-overhead);assert.equal(encodeReportCsv(document,context()).length,EXPORT_MAX_BYTES);document.details[0].x+='a';assert.throws(()=>encodeReportCsv(document,context()),e=>e.code==='EXPORT_TOO_LARGE');
});
test('Process-local one-user/two-process leases reject and release idempotently',()=>{const capacity=new ExportCapacity(),a=capacity.acquire('a');assert.throws(()=>capacity.acquire('a'),e=>e.status===429);const b=capacity.acquire('b');assert.throws(()=>capacity.acquire('c'),e=>e.status===503);a();a();const c=capacity.acquire('c');b();c();assert.equal(capacity.users.size,0);});
test('Slow transport keeps its lease after writableEnded until finish or close',async()=>{
 for(const disconnect of [false,true]){
  const capacity=new ExportCapacity();let finish;
  const response=new Writable({write(_chunk,_encoding,done){done();},final(done){finish=done;}});
  const release=capacity.acquire('user');response.end('csv');
  assert.equal(response.writableEnded,true);assert.equal(response.writableFinished,false);
  releaseOnResponseCompletion(response,release);
  assert.throws(()=>capacity.acquire('user'),e=>e.code==='EXPORT_USER_BUSY');
  const completed=once(response,disconnect?'close':'finish');
  if(disconnect)response.destroy();else finish();
  await completed;assert.equal(capacity.users.size,0);assert.equal(response.listenerCount('finish'),0);
 }
});
test('Overall execution timeout interrupts a pending read',async()=>{const c=createExportContext({timeoutMS:10});try{await assert.rejects(c.wait(new Promise(()=>{})),e=>e.code==='EXPORT_TIMEOUT');}finally{c.dispose();}});
test('External and already-aborted cancellation interrupts work',async()=>{for(const prior of [false,true]){const abort=new AbortController();if(prior)abort.abort();const c=createExportContext({signal:abort.signal});try{const pending=c.wait(new Promise(()=>{}));if(!prior)abort.abort();await assert.rejects(pending,e=>e.code==='EXPORT_CANCELLED');}finally{c.dispose();}}});
test('CPU/encoding deadline checks do not depend on a timer callback running',()=>{let clock=0;const c=createExportContext({timeoutMS:1000,clock:()=>clock});clock=1001;try{assert.throws(()=>encodeReportCsv({columns:[],metadata:[],summary:[],details:[]},c),e=>e.code==='EXPORT_TIMEOUT');}finally{c.dispose();}});
test('Bounded cursor closes on excess records and projected input bytes',async()=>{
 for(const bytes of [false,true]){let closed=false;const c=createExportContext();const cursor={async *[Symbol.asyncIterator](){yield {name:bytes?'a'.repeat(EXPORT_MAX_BYTES):'a'};yield {name:'b'};},close:async()=>closed=true};try{await assert.rejects(boundedRead(cursor,c,1),e=>e.code==='EXPORT_TOO_LARGE');assert.ok(closed);}finally{c.dispose();}}
});
test('Export snapshot aborts/ends on timeout, without an automatic retry loop',async()=>{const seen=[],c=createExportContext({timeoutMS:10}),session={startTransaction:o=>{assert.equal(o.readConcern.level,'snapshot');assert.equal(o.readPreference,'primary');seen.push('start');},inTransaction:()=>true,commitTransaction:async()=>seen.push('commit'),abortTransaction:async()=>seen.push('abort'),endSession:async()=>seen.push('end')};try{await assert.rejects(reportSnapshot({startSession:()=>session},c,()=>c.wait(new Promise(()=>{}))),ReportExportError);assert.deepEqual(seen,['start','abort','end']);}finally{c.dispose();}});
test('Export deadline cannot be disabled or enlarged through timeout configuration',()=>{
 for(const timeoutMS of [0,-1,Infinity,NaN,10001,'1000'])assert.throws(()=>createExportContext({timeoutMS}),TypeError);
});
test('Cancellation during commit waits for settlement before ending the session and never returns data',async()=>{
 const abort=new AbortController(),c=createExportContext({signal:abort.signal}),seen=[];
 let finishCommit,started;
 const committing=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>finishCommit=resolve);
 const session={startTransaction(){},inTransaction:()=>false,
  async commitTransaction(){seen.push('commit');started();await gate;seen.push('settled');},
  async abortTransaction(){seen.push('abort');},async endSession(){seen.push('end');}};
 const result=reportSnapshot({startSession:()=>session},c,async()=>({private:'not returned'}));
 const rejected=assert.rejects(result,e=>e.code==='EXPORT_CANCELLED');
 try{await committing;abort.abort();await new Promise(setImmediate);assert.deepEqual(seen,['commit']);finishCommit();await rejected;assert.deepEqual(seen,['commit','settled','end']);}
 finally{finishCommit();c.dispose();}
});
