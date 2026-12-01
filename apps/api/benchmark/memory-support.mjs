import assert from 'node:assert/strict';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import {getHeapSpaceStatistics} from 'node:v8';
import {BSON} from 'mongodb';
import {parseCsv,summaryOf} from '../test-support/report-export-fixture.js';
import {oid,QUERIES} from './fixtures.mjs';
export const MEMORY_LIMITS=Object.freeze({warningRSS:384*1024*1024,stopRSS:448*1024*1024,hardRSS:512*1024*1024});
export function checkMemory(memory,limits=MEMORY_LIMITS){
 assert.ok(limits.warningRSS<limits.stopRSS&&limits.stopRSS<limits.hardRSS&&limits.hardRSS<=MEMORY_LIMITS.hardRSS);
 if(memory.rss>=limits.stopRSS){const error=new Error('Diagnostic memory stop');Object.assign(error,{code:memory.rss>=limits.hardRSS?'MEMORY_HARD_STOP':'MEMORY_EARLY_STOP',memory,limits});throw error;}
 return memory.rss>=limits.warningRSS?'warning':'normal';
}
export class MemoryProbe{
 constructor(){this.started=performance.now();this.snapshots=[];this.stages=[];this.peak={};this.current=null;this.failure=null;this.timer=setInterval(()=>{try{this.sample();}catch(e){this.failure??=e;}},5);this.begin('startup');}
 sample(){const memory=process.memoryUsage();for(const[k,v]of Object.entries(memory)){this.peak[k]=Math.max(this.peak[k]??0,v);if(this.current)this.current.peak[k]=Math.max(this.current.peak[k]??0,v);}checkMemory(memory);return memory;}
 checkpoint(label,detail){const memory=this.sample();if(this.snapshots.length<200)this.snapshots.push({label,ms:performance.now()-this.started,memory,detail,spaces:getHeapSpaceStatistics().map(s=>({name:s.space_name,used:s.space_used_size,size:s.space_size}))});return memory;}
 begin(name){this.end();const memory=this.checkpoint('before:'+name);const loop=monitorEventLoopDelay({resolution:10});loop.enable();this.current={name,start:performance.now(),cpuStart:process.cpuUsage(),before:memory,peak:{...memory},loop};}
 end(){if(!this.current)return;const c=this.current;c.after=process.memoryUsage();for(const[k,v]of Object.entries(c.after))c.peak[k]=Math.max(c.peak[k]??0,v);c.wallMS=performance.now()-c.start;c.cpu=process.cpuUsage(c.cpuStart);c.eventLoopP95MS=c.loop.percentile(95)/1e6;c.loop.disable();delete c.loop;delete c.start;delete c.cpuStart;this.stages.push(c);this.current=null;}
 report(){return{pid:process.pid,peak:this.peak,stages:this.stages,snapshots:this.snapshots,samplingMS:5,failure:this.failure?{code:this.failure.code,memory:this.failure.memory}:null};}
 close(){clearInterval(this.timer);this.end();}
}
export function compactManifest(f){
 const start=Date.parse('2026-10-31T17:00:00Z'),end=Date.parse('2026-11-30T17:00:00Z');
 const txs=new Map(f.data.financial_transactions.filter(t=>+t.postedAt>=start&&+t.postedAt<end).map(t=>[String(t._id),t]));
 const movement=(collection,owner,id)=>f.data[collection].filter(l=>String(l[owner])===String(id)&&txs.has(String(l.transactionId))).map(l=>({transactionId:String(l.transactionId),transactionNo:txs.get(String(l.transactionId)).transactionNo,postedAt:txs.get(String(l.transactionId)).postedAt.toISOString(),type:txs.get(String(l.transactionId)).type,direction:l.direction,amount:l.amount,sequence:l.sequence,balanceBefore:l.balanceBefore,balanceAfter:l.balanceAfter})).sort((a,b)=>b.postedAt.localeCompare(a.postedAt)||b.transactionId.localeCompare(a.transactionId));
 return{spec:f.spec,expected:f.expected,records:f.records,bytes:f.bytes,names:Object.keys(f.data),physicalBalances:Object.fromEntries(f.data.physical_account_balances.map(g=>[String(g.accountId),g.balance])),allocationBalances:Object.fromEntries(f.data.allocation_balances.map(g=>[String(g.allocationId),g.balance])),accountRows:movement('physical_account_ledgers','accountId',oid(1)),allocationRows:movement('allocation_ledgers','allocationId',oid(101)),fixtureSHA256:null};
}
function nodeBalance(node,m){return node.nodeKind==='LEAF'?(m.allocationBalances[node.allocationId]??0):m.groupBalances?.[node.allocationId]??(node.allocationId===String(oid(100))?m.expected.totalBalance:m.allocationBalances[String(oid(102))]);}
function accountIdentity(row,m){assert.match(row.accountId,/^[a-f0-9]{24}$/);const i=parseInt(row.accountId,16)-1;assert.ok(i>=0&&i<m.spec.accounts);assert.equal(row.code,'BENCH-'+String(i).padStart(5,'0'));assert.equal(row.name,'Synthetic account '+i);assert.equal(row.type,['BANK','CASH','MARKETPLACE'][i%3]);assert.equal(row.status,i%2?'INACTIVE':'ACTIVE');}
export function verifyJson(report,d,m){const e=m.expected;
 if(report==='cash-flow'){assert.deepEqual(d.totals,e.cashFlow);for(const key of ['cashIn','cashOut'])for(const field of ['amount','count'])assert.equal(d.daily.reduce((n,r)=>n+BigInt(r[key][field]),0n),BigInt(e.cashFlow[key][field]));assert.equal(d.daily.length,m.periodDays??30);}
 if(report==='account-balances'){assert.equal(d.totalBalance,e.totalBalance);assert.equal(d.accountCount,e.accountCount);assert.equal(d.activeAccountCount,Math.ceil(e.accountCount/2));assert.equal(d.inactiveAccountCount,Math.floor(e.accountCount/2));assert.equal(d.rows.length,Math.min(50,e.accountCount));for(const row of d.rows){accountIdentity(row,m);assert.equal(row.balance,m.physicalBalances[row.accountId]??0);}}
 if(report==='allocations'){assert.equal(d.totalLeafBalance,e.totalBalance);assert.equal(d.groupCount,e.groupCount);assert.equal(d.leafCount,e.leafCount);assert.equal(d.nodes.length,m.spec.nodes);assert.equal(new Set(d.nodes.map(n=>n.allocationId)).size,m.spec.nodes);for(const node of d.nodes)assert.equal(node.balance,nodeBalance(node,m));assert.equal(d.nodes.filter(n=>n.nodeKind==='LEAF').reduce((n,r)=>n+BigInt(r.balance),0n),BigInt(e.totalBalance));}
 if(report.endsWith('movements')){assert.deepEqual(d.totals,report==='account-movements'?e.account:e.allocation);const expected=report==='account-movements'?m.accountRows:m.allocationRows;assert.equal(d.rows.length,Math.min(expected.length,50));for(const [i,row]of d.rows.entries())for(const key of Object.keys(expected[i]))assert.equal(row[key],expected[i][key]);}
}
export function verifyCsv(report,buffer,m){
 assert.ok(buffer.length<=10*1024*1024);const rows=parseCsv(buffer),summary=summaryOf(rows),header=rows[0],detail=rows.filter(r=>r[0]==='DETAIL'),e=m.expected;
 assert.ok(rows.every(r=>r.length===header.length));const at=(row,key)=>row[header.indexOf(key)],metric=(key,value)=>assert.equal(summary[key],String(value));
 if(report==='cash-flow'){for(const[key,v]of Object.entries(e.cashFlow))typeof v==='object'?Object.entries(v).forEach(([k,x])=>metric('totals.'+key+'.'+k,x)):metric('totals.'+key,v);assert.equal(detail.length,m.periodDays??30);for(const key of ['cashIn','cashOut'])assert.equal(detail.reduce((n,r)=>n+BigInt(at(r,key+'.amount')),0n),BigInt(e.cashFlow[key].amount));}
 if(report==='account-balances'){metric('totalBalance',e.totalBalance);metric('accountCount',e.accountCount);assert.equal(detail.length,e.accountCount);assert.equal(new Set(detail.map(r=>at(r,'accountId'))).size,e.accountCount);for(const row of detail){accountIdentity(Object.fromEntries(['accountId','code','name','type','status'].map(k=>[k,at(row,k)])),m);assert.equal(at(row,'balance'),String(m.physicalBalances[at(row,'accountId')]??0));}assert.equal(detail.reduce((n,r)=>n+BigInt(at(r,'balance')),0n),BigInt(e.totalBalance));}
 if(report==='allocations'){metric('totalLeafBalance',e.totalBalance);metric('groupCount',e.groupCount);metric('leafCount',e.leafCount);assert.equal(detail.length,m.spec.nodes);assert.equal(new Set(detail.map(r=>at(r,'allocationId'))).size,m.spec.nodes);for(const row of detail){const kind=at(row,'nodeKind');assert.equal(at(row,kind==='LEAF'?'leafBalanceRupiah':'groupRollupRupiah'),String(nodeBalance({nodeKind:kind,allocationId:at(row,'allocationId')},m)));}assert.equal(detail.filter(r=>at(r,'nodeKind')==='LEAF').reduce((n,r)=>n+BigInt(at(r,'leafBalanceRupiah')),0n),BigInt(e.totalBalance));}
 if(report.endsWith('movements')){const expected=report==='account-movements'?e.account:e.allocation,records=report==='account-movements'?m.accountRows:m.allocationRows;for(const[key,v]of Object.entries(expected))typeof v==='object'?Object.entries(v).forEach(([k,x])=>metric('totals.'+key+'.'+k,x)):metric('totals.'+key,v);assert.equal(detail.length,records.length);for(const[i,row]of detail.entries())for(const[key,value]of Object.entries(records[i]))assert.equal(at(row,key),String(value??''));}
 return detail.length;
}
export function validateDiagnosticSize(size){assert.ok([1000,3000,5000].includes(size),'Diagnostic permits only 1000, 3000 or 5000; never automatically runs 9000');return{accounts:size,nodes:size,monthly:40,history:100};}
export {QUERIES};
