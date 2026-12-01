import {performance,monitorEventLoopDelay} from 'node:perf_hooks';
export function percentile(values,p){
 const min=p===0.99?1000:p===0.95?100:1;
 if(values.length<min)return null;
 return [...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
}
export function summarize(samples,wallMS){
 const good=samples.filter(s=>s.status===200),values=good.map(s=>s.ms);
 return {samples:samples.length,successes:good.length,errors:samples.length-good.length,timeouts:samples.filter(s=>s.timeout).length,p50:values.length?percentile(values,.5):null,p95:percentile(values,.95),p99:percentile(values,.99),requestsPerSecond:samples.length/(wallMS/1000),wallMS,
  preparationP50:good.length?percentile(good.map(s=>s.preparationMS??s.ms),.5):null,
  encodedBytes:Math.max(0,...good.map(s=>s.bytes)),projectedInputBytes:Math.max(0,...good.map(s=>s.inputBytes??0)),transactionMaxMS:Math.max(0,...samples.flatMap(s=>s.transactionMS??[]))};
}
export async function resourcesDuring(run,slots=()=>0){
 let rss=0,heap=0,activeSlots=0;const sample=()=>{const m=process.memoryUsage();rss=Math.max(rss,m.rss);heap=Math.max(heap,m.heapUsed);activeSlots=Math.max(activeSlots,slots());};
 const start=performance.now(),cpu=process.cpuUsage(),loop=monitorEventLoopDelay({resolution:10});loop.enable();sample();const timer=setInterval(sample,5);
 try{const result=await run();sample();return {result,resources:{peakRSS:rss,peakHeap:heap,cpu:process.cpuUsage(cpu),wallMS:performance.now()-start,activeExportSlots:activeSlots,eventLoopP95MS:Number(loop.percentile(95))/1e6,rssSamplingMS:5}};}
 finally{clearInterval(timer);loop.disable();}
}
// Keep each lookup's statistics separate; adding nested totals would double count.
export function explainSummary(explain){
 const scans=[],sorts=[],lookups=[];
 function walk(value,path=''){
  if(!value||typeof value!=='object')return;
  if(['IXSCAN','EXPRESS_IXSCAN','COLLSCAN','SORT'].includes(value.stage))scans.push({path,stage:value.stage,index:value.indexName??null,docs:value.docsExamined,keys:value.keysExamined,usedDisk:value.usedDisk,spills:value.spills,bytes:value.totalDataSizeSorted});
  if(value.$sort)sorts.push({path,sortKey:value.$sort.sortKey,estimatedBytes:value.totalDataSizeSortedBytesEstimate,usedDisk:value.usedDisk,spills:value.spills});
  if(value.$lookup)lookups.push({from:value.$lookup.from,docs:value.totalDocsExamined,keys:value.totalKeysExamined,indexes:value.indexesUsed,collectionScans:value.collectionScans,estimatedMS:value.executionTimeMillisEstimate});
  for(const [key,child] of Object.entries(value))if(!['rejectedPlans','queryPlanner','command'].includes(key))walk(child,path+'/'+key);
 }
 walk(explain);
 const cursor=explain.stages?.find(s=>s.$cursor)?.$cursor??explain;
 return {execution:cursor.executionStats?{docs:cursor.executionStats.totalDocsExamined,keys:cursor.executionStats.totalKeysExamined,millis:cursor.executionStats.executionTimeMillis,returned:cursor.executionStats.nReturned}:null,winningPlan:cursor.queryPlanner?.winningPlan,scans,sorts,lookups};
}
