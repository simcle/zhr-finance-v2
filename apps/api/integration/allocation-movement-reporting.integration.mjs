// Explicit isolated synthetic integration; excluded from default node --test discovery.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { MongoClient, ObjectId, Double, Decimal128, BSON } from 'mongodb';
import { verifyDeployment } from '../integration-support/allocation-admin-isolation.mjs';
import {
    AllocationMovementReadRepository, AllocationMovementDataError,
    AllocationMovementQueryError, AllocationMovementNotFoundError, AllocationMovementTargetError,
    allocationMovementPipeline, allocationMovementMissingPipeline, parseAllocationMovementQuery
} from '../src/modules/reports/allocation-movement-read-repository.js';
import { createApp } from '../src/app.js';

const root = path.resolve(import.meta.dirname, '../../../infra/m033b/.local');
const name = process.env.ZHR_REPORTING_TEST_DATABASE;
if (process.env.NODE_ENV !== 'test' || process.env.ZHR_REPORTING_WRITE_APPROVAL !== name ||
    !/^zhr_p6c4c_alloc_movement_test_[a-f0-9]{32}$/.test(name ?? '') || process.env.NODE_OPTIONS) {
    throw new Error('Explicit isolated Allocation Movement database approval required');
}

test('Real MongoDB synthetic Allocation Movement integration', async t => {
    let client;
    try {
        const configFile = 'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json';
        for (const file of ['test-password', configFile]) {
            const stat = await fs.lstat(path.join(root, file));
            assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o600);
        }
        const config = JSON.parse(await fs.readFile(path.join(root, configFile), 'utf8'));
        assert.deepEqual(config.deployment.hosts, ['127.0.0.1:27019']);
        assert.equal(config.username, 'zhr_m033b_test_runner');
        const password = (await fs.readFile(path.join(root, 'test-password'), 'utf8')).trim();
        client = new MongoClient(`mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`, {
            directConnection: true, serverSelectionTimeoutMS: 3000, monitorCommands: true
        });
        await client.connect();
        await verifyDeployment(client, config);
        const auth = await client.db('admin').command({ connectionStatus: 1 });
        assert.ok(auth.authInfo.authenticatedUsers.some(user => user.user === config.username && user.db === 'admin'));
        const databases = await client.db('admin').admin().listDatabases({ nameOnly: true });
        assert.ok(!databases.databases.some(database => database.name === name));
        // Exclusive local reservation plus database nonexistence: never adopt/reset an existing DB.
        await fs.mkdir(path.join(root, name), { mode: 0o700 });
        const db = client.db(name);
        const collections = {};
        for (const collection of ['allocations','financial_transactions','allocation_ledgers','allocation_balances','allocation_hierarchy_control','allocation_policy_versions','allocation_policy_state']) {
            collections[collection] = await db.createCollection(collection);
        }
        const {allocations, financial_transactions:transactions, allocation_ledgers:ledgers} = collections;
        const oid = index => new ObjectId(index.toString(16).padStart(24, '0'));
        const aid = oid(1),bid = oid(2),gid = oid(3);
        const nodes = [
            {_id:gid,parentId:null,nodeKind:'GROUP',name:'Synthetic root',status:'ACTIVE',secret:'PRIVATE'},
            {_id:aid,parentId:gid,nodeKind:'LEAF',name:'Synthetic A',status:'ACTIVE',secret:'PRIVATE'},
            {_id:bid,parentId:gid,nodeKind:'LEAF',name:'Synthetic B',status:'INACTIVE',secret:'PRIVATE'}
        ];
        const q = {allocationId:aid.toHexString(),month:'2026-11'};
        const cutoff = new Date('2027-03-01T00:00:00Z');
        const commands = [];
        client.on('commandStarted', event => {
            if (event.databaseName === name) commands.push({name:event.commandName,command:event.command});
        });
        const scopedClient = {startSession:() => client.startSession(),db:databaseName => {assert.equal(databaseName,name);return db;}};
        const repository = now => new AllocationMovementReadRepository({client:scopedClient,databaseName:name,now:() => now ?? cutoff});
        const repo = repository();
        function fixture(type, amount, index, date='2026-11-02T00:00:00Z', incoming=false, status='POSTED') {
            const transactionId = oid(index+100),source = incoming ? bid : aid,destination = incoming ? aid : bid;
            const tx = {_id:transactionId,transactionNo:`SYNTHETIC-${index}`,type,amount,status,postedAt:new Date(date),transactionAt:new Date('2000-01-01'),secret:'PRIVATE',
                ...(type==='CASH_OUT' ? {allocationId:aid} : type==='ALLOCATION_REALLOCATION' ? {sourceAllocationId:source,destinationAllocationId:destination} : type==='BOOK_TRANSFER' ? {sourceAccountId:oid(10),destinationAccountId:oid(11)} : {})};
            const owners = type==='BOOK_TRANSFER' ? [] : type==='ALLOCATION_REALLOCATION' ? [[source,'OUT',1],[destination,'IN',2]] : [[aid,type==='CASH_IN' ? 'IN' : 'OUT',1]];
            return {tx,rows:owners.map(([allocationId,direction,entryNo]) => ({_id:new ObjectId(),allocationId,transactionId,transactionType:type,entryNo,direction,amount,
                sequence:direction==='OUT' ? index+1 : index,balanceBefore:direction==='OUT' ? amount : 0,balanceAfter:direction==='IN' ? amount : 0,createdAt:new Date('2001-01-01'),secret:'PRIVATE'}))};
        }
        const cashIn = fixture('CASH_IN',5000,1);
        cashIn.rows[0].amount=1000;cashIn.rows[0].balanceAfter=1000;
        cashIn.rows.push({...cashIn.rows[0],_id:new ObjectId(),allocationId:bid,entryNo:2,amount:4000,balanceAfter:4000});
        const cashOut = fixture('CASH_OUT',300,2);
        Object.assign(cashOut.rows[0],{sequence:2,balanceBefore:1000,balanceAfter:700});
        const incoming = fixture('ALLOCATION_REALLOCATION',200,3,undefined,true);
        Object.assign(incoming.rows[0],{sequence:2,balanceBefore:4000,balanceAfter:3800});
        Object.assign(incoming.rows[1],{sequence:3,balanceBefore:700,balanceAfter:900});
        const outgoing = fixture('ALLOCATION_REALLOCATION',100,4);
        Object.assign(outgoing.rows[0],{sequence:4,balanceBefore:900,balanceAfter:800});
        Object.assign(outgoing.rows[1],{sequence:3,balanceBefore:3800,balanceAfter:3900});
        const voided = fixture('CASH_IN',999,6,undefined,false,'VOIDED');
        Object.assign(voided.rows[0],{sequence:5,balanceBefore:800,balanceAfter:1799});
        const base = [cashIn,cashOut,incoming,outgoing,fixture('BOOK_TRANSFER',50,5),voided];
        async function reset(fixtures=base) {
            // Only the three synthetic collections created by this invocation are reset.
            await allocations.deleteMany({});await transactions.deleteMany({});await ledgers.deleteMany({});
            await allocations.insertMany(nodes);
            if (fixtures.length) await transactions.insertMany(fixtures.map(value => value.tx));
            const entries = fixtures.flatMap(value => value.rows);
            if (entries.length) await ledgers.insertMany(entries);
        }
        await collections.allocation_hierarchy_control.insertOne({_id:'GLOBAL',revision:8,fenceVersion:10,secret:'PRIVATE'});
        const fingerprint = async () => {
            const catalog = (await db.listCollections().toArray()).sort((a,b) => a.name.localeCompare(b.name));
            const records = [];
            for (const item of catalog) {
                const collection = db.collection(item.name);
                records.push({name:item.name,documents:await collection.find().sort({_id:1}).toArray(),indexes:(await collection.listIndexes().toArray()).sort((a,b) => a.name.localeCompare(b.name))});
            }
            return createHash('sha256').update(BSON.EJSON.stringify({catalog,records},null,0,{relaxed:false})).digest('hex');
        };
        let failed = false,passed = 0;
        async function check(label,run) {
            await t.test(label,async () => {try {await run();passed++;} catch (error) {failed=true;throw error;}});
            if (failed) throw new Error('Integration stopped; owned synthetic fixtures retained');
        }
        await reset();
        const report = await repo.read(q);
        for (const [key,amount] of [['cashIn',1000],['cashOut',300],['reallocationIn',200],['reallocationOut',100]]) {
            await check(`Classification ${key}`,async () => assert.deepEqual(report.totals[key],{amount,count:1}));
        }
        await check('Persisted Cash In distribution differs from parent amount and policy is not queried',async () => {
            assert.equal(cashIn.tx.amount,5000);assert.equal(report.rows.find(row => row.type==='CASH_IN').amount,1000);
            commands.length=0;await repo.read(q);
            assert.ok(commands.every(event => !['allocation_policy_versions','allocation_policy_state','allocation_balances'].includes(event.command.find ?? event.command.aggregate)));
        });
        await check('Net External Allocation excludes internal movements',async () => assert.equal(report.totals.netExternalAllocation,700));
        await check('Net Allocation Movement includes both internal directions',async () => assert.equal(report.totals.netAllocationMovement,800));
        await check('Selected LEAF movement and distinct transaction counts, POSTED-only',async () => {
            assert.equal(report.totals.movementCount,4);assert.equal(report.totals.transactionCount,4);assert.equal(report.rows.length,4);
            assert.equal(new Set(report.rows.map(row => row.transactionId)).size,4);
            assert.ok(!report.rows.some(row => ['BOOK_TRANSFER', 'VOIDED'].includes(row.type) || row.transactionId===voided.tx._id.toHexString()));
        });
        await check('Reallocation conserved across source and destination reports',async () => {
            const other = await repo.read({...q,allocationId:bid.toHexString()});
            assert.equal(other.totals.cashIn.amount,4000);assert.equal(other.totals.reallocationIn.amount,report.totals.reallocationOut.amount);
            assert.equal(other.totals.reallocationOut.amount,report.totals.reallocationIn.amount);
            assert.equal(other.totals.netAllocationMovement,3900);
        });
        for (const status of ['ACTIVE','INACTIVE','ARCHIVED']) await check(`${status} selected LEAF remains readable`,async () => {
            await allocations.updateOne({_id:aid},{$set:{status}});assert.equal((await repo.read(q)).allocation.status,status);await reset();
        });
        await check('GROUP selection has clear validation error',async () => await assert.rejects(repo.read({...q,allocationId:gid.toHexString()}),AllocationMovementTargetError));
        await check('Missing selected LEAF is not found',async () => await assert.rejects(repo.read({...q,allocationId:oid(99).toHexString()}),AllocationMovementNotFoundError));
        await check('Empty valid movement month',async () => {
            const result=await repo.read({...q,month:'2025-01'});assert.equal(result.totals.movementCount,0);assert.equal(result.totals.netAllocationMovement,0);assert.deepEqual(result.rows,[]);
        });
        await check('Parent postedAt governs reporting, not transactionAt or ledger createdAt',async () => {
            assert.ok(report.rows.every(row => row.postedAt==='2026-11-02T00:00:00.000Z'));assert.equal((await repo.read({...q,month:'2001-01'})).rows.length,0);
        });
        await check('Inclusive/exclusive WIB month boundaries',async () => {
            await reset([fixture('CASH_IN',1,1,'2026-10-31T16:59:59.999Z'),fixture('CASH_IN',2,2,'2026-10-31T17:00:00Z'),fixture('CASH_IN',4,3,'2026-11-30T16:59:59.999Z'),fixture('CASH_IN',8,4,'2026-11-30T17:00:00Z')]);
            const result=await repo.read(q);assert.equal(result.totals.cashIn.amount,6);assert.equal(result.periodStart,'2026-10-31T17:00:00.000Z');assert.equal(result.periodEndExclusive,'2026-11-30T17:00:00.000Z');await reset();
        });
        await check('December/January boundary',async () => {
            await reset([fixture('CASH_IN',3,1,'2026-12-31T16:59:59.999Z'),fixture('CASH_IN',7,2,'2026-12-31T17:00:00Z')]);
            assert.equal((await repo.read({...q,month:'2026-12'})).totals.cashIn.amount,3);assert.equal((await repo.read({...q,month:'2027-01'})).totals.cashIn.amount,7);await reset();
        });
        await check('Leap-year February includes leap day and excludes March',async () => {
            await reset([fixture('CASH_IN',29,1,'2024-02-28T17:00:00Z'),fixture('CASH_IN',10,2,'2024-02-29T16:59:59.999Z'),fixture('CASH_IN',99,3,'2024-02-29T17:00:00Z')]);
            assert.equal((await repo.read({...q,month:'2024-02'})).totals.cashIn.amount,39);await reset();
        });
        await check('Equal timestamps: deterministic first/middle/final pages, no missing/duplicate rows and complete totals',async () => {
            let cursor;const ids=[];
            do {
                const page=await repo.read({...q,limit:'1',...(cursor?{cursor}:{})});
                assert.deepEqual(page.totals,report.totals);assert.equal(page.rows.length,1);ids.push(page.rows[0].transactionId);
                cursor=page.pagination.nextCursor;assert.equal(page.pagination.hasMore,cursor!==null);
            } while(cursor);
            assert.deepEqual(ids,[outgoing,incoming,cashOut,cashIn].map(value=>value.tx._id.toHexString()));assert.equal(new Set(ids).size,4);
            assert.equal((await repo.read({...q,limit:'4'})).pagination.hasMore,false);
        });
        await check('Invalid and incompatible cursor/filter values rejected',async () => {
            const {pagination:{nextCursor}}=await repo.read({...q,limit:'1'});
            for (const query of [{...q,cursor:'bad'},{...q,limit:'101'},{...q,cursor:nextCursor,month:'2026-12'},{...q,cursor:nextCursor,allocationId:bid.toHexString()}]) await assert.rejects(repo.read(query),AllocationMovementQueryError);
        });
        for (const [label,change] of [
            ['missing parent transaction',()=>transactions.deleteOne({_id:cashIn.tx._id})],
            ['orphan ledger reference',()=>ledgers.insertOne({...cashIn.rows[0],_id:new ObjectId(),transactionId:oid(999)})],
            ['duplicate selected-LEAF movement with distinct entryNo/sequence',()=>ledgers.insertOne({...cashIn.rows[0],_id:new ObjectId(),entryNo:9,sequence:99})],
            ['invalid direction',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{direction:'OUT'}})],
            ['invalid ledger transaction type',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{transactionType:'CASH_OUT'}})],
            ['unknown parent transaction type',()=>transactions.updateOne({_id:cashIn.tx._id},{$set:{type:'UNKNOWN'}})],
            ['incorrect Cash Out LEAF identity',()=>transactions.updateOne({_id:cashOut.tx._id},{$set:{allocationId:bid}})],
            ['missing mandatory Cash Out ledger',()=>ledgers.deleteOne({_id:cashOut.rows[0]._id})],
            ['zero amount',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{amount:0}})],
            ['negative amount',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{amount:-1}})],
            ['fractional amount',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{amount:1.5}})],
            ['unsafe amount',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{amount:new Double(Number.MAX_SAFE_INTEGER+1)}})],
            ['Decimal128 outside persisted integer-number domain',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{amount:Decimal128.fromString('1000')}})],
            ['zero sequence',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{sequence:0}})],
            ['unsafe sequence',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{sequence:new Double(Number.MAX_SAFE_INTEGER+1)}})],
            ['invalid balanceBefore',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{balanceBefore:1}})],
            ['invalid balanceAfter',()=>ledgers.updateOne({_id:cashIn.rows[0]._id},{$set:{balanceAfter:1001}})],
            ['Reallocation missing opposite OUT side',()=>ledgers.deleteOne({_id:incoming.rows[0]._id})],
            ['Reallocation missing opposite IN side',()=>ledgers.deleteOne({_id:outgoing.rows[1]._id})],
            ['Reallocation amount mismatch',()=>ledgers.updateOne({_id:incoming.rows[0]._id},{$set:{amount:199,balanceAfter:3801}})],
            ['Reallocation incorrect source',()=>transactions.updateOne({_id:outgoing.tx._id},{$set:{sourceAllocationId:bid}})],
            ['Reallocation incorrect destination',()=>transactions.updateOne({_id:outgoing.tx._id},{$set:{destinationAllocationId:aid}})],
            ['Reallocation unknown counterparty',()=>allocations.deleteOne({_id:bid})],
            ['Reallocation GROUP counterparty',()=>allocations.updateOne({_id:bid},{$set:{nodeKind:'GROUP'}})],
            ['unexpected Book Transfer allocation ledger',()=>ledgers.insertOne({...cashIn.rows[0],_id:new ObjectId(),transactionId:base[4].tx._id,transactionType:'BOOK_TRANSFER'})]
        ]) await check(`Fail closed: ${label}`,async () => {await change();await assert.rejects(repo.read(q),AllocationMovementDataError);await reset();});
        await check('Integrity validation reads selected-LEAF history beyond selected month',async () => {
            const old=fixture('CASH_IN',17,1,'2025-01-01'),current=fixture('CASH_IN',1000,2);
            Object.assign(current.rows[0],{balanceBefore:17,balanceAfter:1017});await reset([old,current]);
            assert.equal((await repo.read(q)).totals.cashIn.amount,1000);
            await ledgers.updateOne({_id:old.rows[0]._id},{$set:{balanceAfter:18}});await assert.rejects(repo.read(q),AllocationMovementDataError);await reset();
        });
        await check('Exact safe-integer maximum',async () => {
            await reset([fixture('CASH_IN',new Double(Number.MAX_SAFE_INTEGER),1)]);
            assert.equal((await repo.read(q)).totals.cashIn.amount,Number.MAX_SAFE_INTEGER);await reset();
        });
        await check('Aggregate monetary overflow fails closed',async () => {
            await reset([fixture('CASH_IN',new Double(Number.MAX_SAFE_INTEGER),1),fixture('CASH_IN',1,2)]);await assert.rejects(repo.read(q),AllocationMovementDataError);await reset();
        });
        await check('cutoffExclusive excludes equality and later postedAt',async () => {
            await reset([fixture('CASH_IN',10,1,'2026-11-02T00:00:00Z'),fixture('CASH_IN',20,2,'2026-11-15T00:00:00Z'),fixture('CASH_IN',40,3,'2026-11-15T00:00:00.001Z')]);
            assert.equal((await repository(new Date('2026-11-15T00:00:00Z')).read(q)).totals.cashIn.amount,10);await reset();
        });
        await check('Snapshot metadata, parent amounts and joined ledgers survive intervening synthetic commit',async () => {
            const snapshotRepo=repository(),original=snapshotRepo.allocations;
            let committed=false;
            snapshotRepo.allocations={findOne:async(...args) => {
                const value=await original.findOne(...args);
                if (!committed) {
                    committed=true;const writer=client.startSession();
                    try {await writer.withTransaction(async () => {
                        await allocations.updateOne({_id:aid},{$set:{name:'Changed A',status:'ARCHIVED'}},{session:writer});
                        await transactions.updateOne({_id:cashIn.tx._id},{$set:{amount:6000}},{session:writer});
                        await transactions.updateOne({_id:cashOut.tx._id},{$set:{amount:600}},{session:writer});
                        for (const [row,patch] of [[cashIn.rows[0],{amount:2000,balanceAfter:2000}],[cashOut.rows[0],{amount:600,balanceBefore:2000,balanceAfter:1400}],[incoming.rows[1],{balanceBefore:1400,balanceAfter:1600}],[outgoing.rows[0],{balanceBefore:1600,balanceAfter:1500}],[voided.rows[0],{balanceBefore:1500,balanceAfter:2499}]]) await ledgers.updateOne({_id:row._id},{$set:patch},{session:writer});
                    });} finally {await writer.endSession();}
                }
                return value;
            }};
            const before=await snapshotRepo.read(q);assert.deepEqual(before,report);
            const after=await repo.read(q);assert.equal(after.allocation.name,'Changed A');assert.equal(after.allocation.status,'ARCHIVED');assert.equal(after.totals.cashIn.amount,2000);assert.equal(after.totals.cashOut.amount,600);assert.equal(after.totals.netAllocationMovement,1500);assert.equal(after.rows.find(row=>row.type==='CASH_OUT').amount,600);await reset();
        });
        await check('Uncommitted activity invisible; late commit appears on subsequent request with same cutoff',async () => {
            const late=fixture('CASH_IN',33,20,'2026-11-03'),writer=client.startSession();
            Object.assign(late.rows[0],{sequence:6,balanceBefore:1799,balanceAfter:1832});
            try {
                writer.startTransaction();await transactions.insertOne(late.tx,{session:writer});await ledgers.insertMany(late.rows,{session:writer});
                const before=await repo.read(q);assert.equal(before.totals.cashIn.amount,1000);
                await writer.commitTransaction();const after=await repo.read(q);assert.equal(after.cutoffExclusive,before.cutoffExclusive);assert.equal(after.totals.cashIn.amount,1033);
            } finally {if(writer.inTransaction())await writer.abortTransaction();await writer.endSession();}await reset();
        });
        await check('Separate cursor pages have independent response snapshots',async () => {
            commands.length=0;const first=await repo.read({...q,limit:'1'}),firstCommands=[...commands];
            const late=fixture('CASH_IN',33,20);Object.assign(late.rows[0],{sequence:6,balanceBefore:1799,balanceAfter:1832});
            const writer=client.startSession();try {await writer.withTransaction(async()=>{await transactions.insertOne(late.tx,{session:writer});await ledgers.insertMany(late.rows,{session:writer});await allocations.updateOne({_id:aid},{$set:{name:'Later page A'}},{session:writer});});}finally{await writer.endSession();}
            commands.length=0;const second=await repo.read({...q,limit:'1',cursor:first.pagination.nextCursor}),secondCommands=[...commands];
            assert.equal(first.totals.netAllocationMovement,800);assert.equal(second.totals.netAllocationMovement,833);assert.equal(second.allocation.name,'Later page A');assert.equal(second.rows[0].transactionId,incoming.tx._id.toHexString());
            const identity=events=>{const command=events.find(event=>event.command.startTransaction).command;return BSON.EJSON.stringify({lsid:command.lsid,txnNumber:command.txnNumber});};assert.notEqual(identity(firstCommands),identity(secondCommands));
            const historyPipeline=events=>events.find(event=>event.name==='aggregate'&&event.command.aggregate==='allocation_ledgers').command.pipeline;
            assert.deepEqual(historyPipeline(firstCommands),historyPipeline(secondCommands));await reset();
        });
        await check('Actual readConcern snapshot, shared transaction identity, no writes and unchanged fingerprints',async () => {
            const before=await fingerprint();commands.length=0;await repo.read(q);const emitted=[...commands];
            const reads=emitted.filter(event=>['find','aggregate','getMore'].includes(event.name));
            assert.ok(reads[0].command.startTransaction);assert.equal(reads[0].command.readConcern.level,'snapshot');
            const key=command=>BSON.EJSON.stringify({lsid:command.lsid,txnNumber:command.txnNumber});
            assert.ok(reads.every(event=>event.command.autocommit===false&&key(event.command)===key(reads[0].command)));
            assert.ok(emitted.every(event=>['find','aggregate','getMore','commitTransaction','abortTransaction','killCursors'].includes(event.name)));
            for(const event of reads.filter(event=>event.name!=='getMore'))assert.equal(event.command.maxTimeMS,5000);
            for(const event of reads.filter(event=>event.name==='aggregate'))assert.equal(event.command.allowDiskUse,false);
            assert.equal(await fingerprint(),before);assert.equal(await collections.allocation_balances.countDocuments(),0);
            console.log('READ_ONLY_SHA256',before);
        });
        await check('HTTP real repository permissions, public DTO, errors and immutable reads',async () => {
            const actor=new ObjectId(),state={role:'ADMIN'},app=createApp({allocationMovements:repo,auth:{users:{findById:async()=>({_id:actor,role:state.role,status:'ACTIVE'})},sessions:{isActive:async()=>true},authConfig:{jwtSecret:'synthetic-allocation-movement-only',cookieName:'allocation_movement_fixture',allowedOrigin:'http://127.0.0.1:5173'}}});
            try {
                await app.ready();const token=app.jwt.sign({sub:actor.toHexString(),jti:'a'.repeat(64)}),headers={cookie:`allocation_movement_fixture=${token}`};
                const get=(query=q,authenticated=true)=>app.inject({method:'GET',url:'/api/v1/reports/allocation-movements?'+new URLSearchParams(query),headers:authenticated?headers:{}});
                const before=await fingerprint();
                for(const role of ['ADMIN','FINANCE','VIEWER','anonymous']){
                    state.role=role;const response=await get(q,role!=='anonymous');assert.equal(response.statusCode,role==='anonymous'?401:role==='VIEWER'?403:200);assert.equal(response.headers['cache-control'],'no-store');assert.ok(!response.body.includes('PRIVATE'));
                    if(response.statusCode===200){assert.deepEqual(response.json(),report);assert.deepEqual(Object.keys(response.json().rows[0]).sort(),['transactionId','transactionNo','type','postedAt','direction','amount','sequence','balanceBefore','balanceAfter','counterpartyAllocationId'].sort());}
                }
                state.role='ADMIN';assert.equal((await get({...q,allocationId:gid.toHexString()})).statusCode,400);assert.equal((await get({...q,allocationId:oid(99).toHexString()})).statusCode,404);assert.equal((await get({...q,cursor:'bad'})).statusCode,400);assert.equal(await fingerprint(),before);
                await ledgers.insertOne({...cashIn.rows[0],_id:new ObjectId(),transactionId:oid(999)});const corruptBefore=await fingerprint();const broken=await get();assert.equal(broken.statusCode,500);assert.equal(broken.json().error.code,'ALLOCATION_MOVEMENT_DATA_INVALID');assert.ok(!broken.body.includes('PRIVATE'));assert.equal(await fingerprint(),corruptBefore);await reset();
            } finally {await app.close();}
        });
        await check('Explain selected-LEAF full-history join and monthly mandatory-entry probe; no index provisioning',async () => {
            const plans={};
            for(const [label,collection,pipeline] of [['history',ledgers,allocationMovementPipeline(q.allocationId)],['missing',transactions,allocationMovementMissingPipeline(parseAllocationMovementQuery(q),cutoff)]]){
                const plan=await collection.aggregate(pipeline,{maxTimeMS:5000,allowDiskUse:false}).explain('executionStats');plans[label]=plan;assert.ok(JSON.stringify(plan).includes('COLLSCAN'));
                console.log('EXPLAIN',label,JSON.stringify(plan.stages?.map(stage=>stage.$cursor?{stage:'$cursor',plan:stage.$cursor.queryPlanner.winningPlan,stats:stage.$cursor.executionStats}:stage)));
            }
            assert.ok(JSON.stringify(plans.history).includes('$sort'));
            for(const collection of Object.values(collections))assert.deepEqual((await collection.listIndexes().toArray()).map(index=>index.name),['_id_']);
            await fs.writeFile(path.join(root,name,'explain.json'),BSON.EJSON.stringify(plans,null,2,{relaxed:false}),{mode:0o600});
        });
        console.log('INTEGRATION_CASES_PASSED',passed);console.log('ISOLATED_DATABASE',name);
    } finally {await client?.close();}
});
