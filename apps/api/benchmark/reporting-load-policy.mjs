// Explicit measurement budgets, not production limits or performance promises.
import assert from 'node:assert/strict';
import {MEMORY_LIMITS} from './memory-support.mjs';
export const LOAD_BASELINE='ccadfb8d9dd8495cdcbf6b4e64131af5c53856dc';
export const LOAD_LIMITS=Object.freeze({...MEMORY_LIMITS,mongoWarningMiB:1024,mongoStopMiB:1152,mongoHardMiB:1280,mongoCpuWarningCores:1.5,mongoCpuStopCores:2.5,mongoCpuStopSamples:3,mongoConnections:24,mongoOpenTransactions:12,bankStorageBytes:64*1048576,minFreeStorageBytes:2*1073741824,minHostAvailablePercent:15,maxSortBytes:16*1048576,cleanupMS:3000,requestMS:12000,normalTransactionMS:4000,soakDefaultMS:30000,soakMaxRequests:2000});
export function soakDuration(value=LOAD_LIMITS.soakDefaultMS){const ms=Number(value);assert.ok(Number.isInteger(ms)&&ms>=15000&&ms<=60000,'Soak must be explicitly bounded to 15–60 seconds');return ms;}
export function mongoSample(status,at=performance.now()){
 const cpu=status.extra_info?.user_time_us+status.extra_info?.system_time_us;assert.ok(Number.isSafeInteger(cpu)&&Number.isFinite(status.mem?.resident));return{at,residentMiB:status.mem.resident,cacheBytes:status.wiredTiger?.cache?.['bytes currently in the cache']??null,cpuMicros:cpu,connections:status.connections.current,openTransactions:status.transactions.currentOpen,activeTransactions:status.transactions.currentActive};
}
export function evaluateMongo(sample,previous,cpuStreak=0){
 const cpuCores=previous?(sample.cpuMicros-previous.cpuMicros)/((sample.at-previous.at)*1000):0;assert.ok(cpuCores>=0&&Number.isFinite(cpuCores));const warnings=[],stops=[];
 if(sample.residentMiB>=LOAD_LIMITS.mongoWarningMiB)warnings.push('MONGO_MEMORY_WARNING');if(sample.residentMiB>=LOAD_LIMITS.mongoStopMiB)stops.push('MONGO_MEMORY_STOP');if(cpuCores>=LOAD_LIMITS.mongoCpuWarningCores)warnings.push('MONGO_CPU_WARNING');const streak=cpuCores>=LOAD_LIMITS.mongoCpuStopCores?cpuStreak+1:0;if(streak>=LOAD_LIMITS.mongoCpuStopSamples)stops.push('MONGO_CPU_STOP');if(sample.connections>LOAD_LIMITS.mongoConnections)stops.push('MONGO_CONNECTION_STOP');if(sample.openTransactions>LOAD_LIMITS.mongoOpenTransactions)stops.push('MONGO_TRANSACTION_STOP');return{cpuCores,cpuStreak:streak,warnings,stops};
}
export function canEscalate({apiPeak,mongoResidentMiB,hostAvailablePercent,errors=0,timeouts=0},kind){assert.ok(['5k','10-clients','slow-client'].includes(kind));return errors===0&&timeouts===0&&apiPeak<(kind==='5k'?256:288)*1048576&&mongoResidentMiB<950&&hostAvailablePercent>=25;}
export const PROVISIONAL_TARGETS=Object.freeze({mediumBalanceCashFlowP95MS:500,mediumMovementP95MS:1000,csvPreparationP95MS:3000,twoCsvPreparationP99MS:10000,maxUnexpectedErrorRate:0.001,incorrectFinancialResults:0,successfulTruncations:0,financialMutations:0,leakedResources:0});
// Fastify JWT's default sign expiry overrides payload.exp; explicitly override
// expiresIn for the expired test user. Never publish these synthetic cookies.
export function loadFixtureCookies(app){const cookies={};for(const id of [900001,900002,900003,900004,900005,900006])cookies[id]='load_fixture='+app.jwt.sign({sub:id.toString(16).padStart(24,'0'),jti:(id===900006?'d':'c').repeat(64)},id===900005?{expiresIn:-60}:{});assert.throws(()=>app.jwt.verify(cookies[900005].slice('load_fixture='.length)),e=>e.code==='FAST_JWT_EXPIRED');return cookies;}
