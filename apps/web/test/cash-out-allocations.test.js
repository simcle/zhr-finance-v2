import test from 'node:test';
import assert from 'node:assert/strict';
import { listActiveCashOutAllocations, allocationPathLabel } from '../src/services/cash-out-allocations.js';
const id=n=>n.toString(16).padStart(24,'0');
const target=n=>({id:id(n),name:`Leaf ${n}`,path:[{id:id(999999),name:'Root'},{id:id(n),name:`Leaf ${n}`} ]});
const TOKEN='a'.repeat(64),NEW_TOKEN='b'.repeat(64);
function page(items,total=items.length,skip=0,token=TOKEN){return{items,pagination:{limit:100,skip,total,hasNext:skip+items.length<total,nextSkip:skip+items.length<total?skip+100:null,catalogVersion:token}};}
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
async function mock(fetch,run){const original=globalThis.fetch;globalThis.fetch=fetch;try{return await run();}finally{globalThis.fetch=original;}}

test('Loads complete catalog and sends version on subsequent pages; full path label',async()=>{
    const urls=[];await mock(async url=>{urls.push(url);return json(urls.length===1?page(Array.from({length:100},(_,i)=>target(i+1)),101):page([target(101)],101,100));},async()=>{
        const items=await listActiveCashOutAllocations();assert.equal(items.length,101);assert.equal(new Set(items.map(x=>x.id)).size,101);assert.equal(allocationPathLabel(items[0]),'Root / Leaf 1');
    });
    const first=new URL(urls[0],'http://localhost'),second=new URL(urls[1],'http://localhost');assert.equal(first.pathname,'/api/v1/allocations/cash-out-targets');assert.equal(first.searchParams.has('catalogVersion'),false);assert.equal(second.searchParams.get('catalogVersion'),TOKEN);assert.equal(second.searchParams.get('skip'),'100');
});
test('CATALOG_CHANGED discards every prior page and restarts at skip 0',async()=>{
    const urls=[];await mock(async url=>{urls.push(url);if(urls.length===1)return json(page(Array.from({length:100},(_,i)=>target(i+1)),101));if(urls.length===2)return json({error:{code:'CATALOG_CHANGED'}},409);return json(page([target(500)],1,0,NEW_TOKEN));},async()=>{
        assert.deepEqual((await listActiveCashOutAllocations()).map(x=>x.id),[id(500)]);
    });assert.equal(new URL(urls[2],'http://localhost').searchParams.get('skip'),'0');assert.equal(new URL(urls[2],'http://localhost').searchParams.has('catalogVersion'),false);
});
test('Repeated catalog changes stop after bounded retries',async()=>{
    let calls=0;await mock(async()=>{calls++;return json({error:{code:'CATALOG_CHANGED'}},409);},async()=>{await assert.rejects(listActiveCashOutAllocations(),e=>e.code==='CATALOG_CHANGED');});assert.equal(calls,3);
});
test('Empty catalog is safe and does not generate a selection',async()=>{
    await mock(async()=>json(page([])),async()=>assert.deepEqual(await listActiveCashOutAllocations(),[]));
});
for(const status of [401,403,500])test(`Does not restart on HTTP ${status}`,async()=>{
    let calls=0;await mock(async()=>{calls++;return json({error:{code:'REQUEST_ERROR'}},status);},async()=>{await assert.rejects(listActiveCashOutAllocations(),e=>e.status===status);});assert.equal(calls,1);
});
for(const kind of ['duplicate','malformed id','empty path','wrong terminal','wrong terminal name','cycle','missing root','empty name','inconsistent ancestor','leaf ancestor'])test(`Reject ${kind}`,async()=>{
    let items=[target(1)];
    if(kind==='duplicate')items.push(target(1));
    if(kind==='malformed id')items[0].id='bad';
    if(kind==='empty path')items[0].path=[];
    if(kind==='wrong terminal')items[0].path[1].id=id(2);
    if(kind==='wrong terminal name')items[0].path[1].name='Other';
    if(kind==='cycle')items[0].path[0].id=id(1);
    if(kind==='missing root')items[0].path.shift();
    if(kind==='empty name')items[0].name=' ';
    if(kind==='inconsistent ancestor'){items.push(target(2));items[1].path[0].name='Other root';}
    if(kind==='leaf ancestor'){items.push(target(2));items[1].path.splice(1,0,{id:id(1),name:'Leaf 1'});}
    await mock(async()=>json(page(items)),async()=>{await assert.rejects(listActiveCashOutAllocations(),e=>e.code==='INVALID_RESPONSE');});
});
for(const override of [{limit:99},{skip:1},{total:-1},{total:1.5},{hasNext:true},{nextSkip:100},{catalogVersion:'bad'}])test(`Reject malformed pagination ${Object.keys(override)}`,async()=>{
    const body=page([target(1)]);Object.assign(body.pagination,override);await mock(async()=>json(body),async()=>{await assert.rejects(listActiveCashOutAllocations(),e=>e.code==='INVALID_RESPONSE');});
});
test('Rejects unexpected version or total changes in successful pages',async()=>{
    for(const [total,token]of [[101,NEW_TOKEN],[102,TOKEN]]){
        let calls=0;await mock(async()=>json(++calls===1?page(Array.from({length:100},(_,i)=>target(i+1)),101):page([target(101)],total,100,token)),async()=>{await assert.rejects(listActiveCashOutAllocations(),e=>e.code==='INVALID_RESPONSE');});
    }
});
test('Oversized catalog fails closed before unbounded pagination',async()=>{
    let calls=0;await mock(async()=>{calls++;return json(page([],10001));},async()=>{await assert.rejects(listActiveCashOutAllocations(),e=>e.code==='ALLOCATION_LIST_INCOMPLETE');});assert.equal(calls,1);
});
test('Returns only public target/path fields',async()=>{
    const item={...target(1),balance:999,createdBy:'PRIVATE'};item.path[0].balance=999;
    await mock(async()=>json(page([item])),async()=>assert.deepEqual(await listActiveCashOutAllocations(),[target(1)]));
});

test('Rejects duplicate IDs spanning pages including different hex casing',async()=>{
    let calls=0;
    await mock(async()=>{
        if(++calls===1)return json(page(Array.from({length:100},(_,i)=>target(i+1)),101));
        const duplicate=target(15);duplicate.id=duplicate.id.toUpperCase();duplicate.path.at(-1).id=duplicate.id;
        return json(page([duplicate],101,100));
    },async()=>{await assert.rejects(listActiveCashOutAllocations(),e=>e.code==='INVALID_RESPONSE');});
});
test('Rejects short or overfull pages instead of returning a partial dataset',async()=>{
    for(const body of [page([target(1)],101),page([target(1),target(2)],1)]){
        await mock(async()=>json(body),async()=>{await assert.rejects(listActiveCashOutAllocations(),e=>e.code==='INVALID_RESPONSE');});
    }
});
test('Malformed JSON and network failures do not retry catalog reads automatically',async()=>{
    let calls=0;await mock(async()=>{calls++;throw new TypeError('network');},async()=>{await assert.rejects(listActiveCashOutAllocations(),TypeError);});assert.equal(calls,1);
    await mock(async()=>new Response('{',{status:200,headers:{'Content-Type':'application/json'}}),async()=>{await assert.rejects(listActiveCashOutAllocations(),e=>e.code==='INVALID_RESPONSE');});
});
