import test from 'node:test';
import assert from 'node:assert/strict';
import { readPhysicalBalances, estimateBookTransferBalances } from '../src/services/physical-balances.js';
const source='507f1f77bcf86cd799439011',destination='507f1f77bcf86cd799439014';
const snapshot=()=>({items:[{accountId:source,balance:135000},{accountId:destination,balance:23000}],snapshotAt:'2026-11-20T01:00:00.000Z'});
async function withFetch(response,run){const original=globalThis.fetch;globalThis.fetch=async(url,options)=>{assert.match(url,/^\/api\/v1\/accounts\/balances\?/);assert.equal(options.method,'GET');assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.body,undefined);return new Response(JSON.stringify(response),{headers:{'Content-Type':'application/json'}});};try{await run();}finally{globalThis.fetch=original;}}
test('Authoritative balance DTO allows only requested identities and strips private metadata',async()=>{
    const data=snapshot();data.items[0].sequence=999;data.items[0].secret='PRIVATE';
    await withFetch(data,async()=>{const result=await readPhysicalBalances(source,destination);assert.deepEqual(result,snapshot());assert.equal(Object.isFrozen(result.items[0]),true);});
});
for(const mode of ['negative','fraction','unsafe','duplicate','missing','wrong identity','invalid time','missing time'])test(`Reject malformed ${mode} snapshot`,async()=>{
    const data=snapshot();if(mode==='negative')data.items[0].balance=-1;if(mode==='fraction')data.items[0].balance=1.5;if(mode==='unsafe')data.items[0].balance=Number.MAX_SAFE_INTEGER+1;if(mode==='duplicate')data.items[1]=data.items[0];if(mode==='missing')data.items.pop();if(mode==='wrong identity')data.items[0].accountId='a'.repeat(24);if(mode==='invalid time')data.snapshotAt='2026-02-30T01:00:00.000Z';if(mode==='missing time')delete data.snapshotAt;
    await withFetch(data,()=>assert.rejects(readPhysicalBalances(source,destination),e=>e.code==='INVALID_RESPONSE'));
});
test('Bad or equal identities never dispatch',async()=>{await assert.rejects(readPhysicalBalances('bad',destination),TypeError);await assert.rejects(readPhysicalBalances(source,source),TypeError);});
test('Exact integer before/after estimates conserve funds',()=>{
    assert.deepEqual(estimateBookTransferBalances(snapshot(),{sourceAccountId:source,destinationAccountId:destination,amount:5000}),{sourceBefore:135000,sourceAfter:130000,destinationBefore:23000,destinationAfter:28000});
});
test('Unknown snapshot never fabricates balances; wrong pair cannot be reused',()=>{
    assert.equal(estimateBookTransferBalances(null,{amount:5000}),null);
    assert.equal(estimateBookTransferBalances(snapshot(),{sourceAccountId:'a'.repeat(24),destinationAccountId:destination,amount:5000}),null);
});
test('Insufficient funds and destination overflow never yield unsafe estimates',()=>{
    const intent={sourceAccountId:source,destinationAccountId:destination,amount:135001};
    assert.match(estimateBookTransferBalances(snapshot(),intent).error,/tidak mencukupi/);
    const data=snapshot();data.items[1].balance=Number.MAX_SAFE_INTEGER;assert.match(estimateBookTransferBalances(data,{...intent,amount:1}).error,/batas/);
});
