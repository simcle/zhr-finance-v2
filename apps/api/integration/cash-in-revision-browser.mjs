// Explicit TR05 browser fixture server. Synthetic owned DB only; never npm test/start.
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {MongoClient,ObjectId,BSON} from 'mongodb';
import {createServer} from 'vite';
import {verifyDeployment,CLIENT_OPTIONS} from '../integration-support/allocation-admin-isolation.mjs';
import {createApp} from '../src/app.js';
import {CashInPostingService} from '../src/modules/transactions/cash-in-posting-service.js';
import {CashOutPostingService} from '../src/modules/transactions/cash-out-posting-service.js';
import {CashInRevisionService} from '../src/modules/transactions/cash-in-revision-service.js';
import {provisionRevisionIndexes} from '../src/modules/transactions/cash-in-revision-indexes.js';
import {FinancialTransactionReadRepository} from '../src/modules/transactions/financial-transaction-read-repository.js';
import {AccountRepository} from '../src/modules/accounts/account-repository.js';
import {UserRepository} from '../src/modules/auth/user-repository.js';
import {AuthSessionRepository} from '../src/modules/auth/auth-session-repository.js';
const name=process.env.ZHR_TR05_TEST_DATABASE,local=path.resolve(import.meta.dirname,'../../../infra/m033b/.local');
if(process.env.NODE_ENV!=='test'||!/^zhr_tr05_test_[a-f0-9]{32}$/.test(name??'')||process.env.ZHR_TR05_WRITE_APPROVAL!==name||['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key=>process.env[key]))throw Error('Explicit fresh TR05 isolated namespace approval required');
let client,db,config,owned=false,closing=false,originalHash,originalIds=[];const servers=[];const token=randomUUID();
async function immutableHash(){
    const parts=[];
    for(const [collection,filter] of [['financial_transactions',{_id:{$in:originalIds}}],['physical_account_ledgers',{transactionId:{$in:originalIds}}],['allocation_ledgers',{transactionId:{$in:originalIds}}],['allocation_policy_versions',{}]])parts.push([collection,await db.collection(collection).find(filter).sort({_id:1}).toArray()]);
    return createHash('sha256').update(BSON.EJSON.stringify(parts,null,0,{relaxed:false})).digest('hex');
}
async function close(){
    if(closing)return;closing=true;
    for(const server of servers.reverse())await server.close();
    if(owned){await verifyDeployment(client,config);if((await db.collection('_tr05_ownership').findOne({_id:'OWNED'}))?.token!==token)throw Error('Ownership lost');
        const originalsUnchanged=originalHash?originalHash===await immutableHash():null;
        if(originalsUnchanged===false)throw Error('Synthetic immutable source changed');
        const physical=await db.collection('physical_account_balances').find().toArray(),allocations=await db.collection('allocation_balances').find().toArray();
        const transactions=await db.collection('financial_transactions').find({type:'CASH_IN_REVERSAL'},{projection:{_id:1,reversesTransactionId:1,operation:1}}).toArray();
        await db.dropDatabase();
        await fs.writeFile(path.join(local,name,'completed.json'),JSON.stringify({name,productionAccess:false,transactions,originalsUnchanged,physicalTotal:String(physical.reduce((sum,row)=>sum+BigInt(row.balance),0n)),allocationTotal:String(allocations.reduce((sum,row)=>sum+BigInt(row.balance),0n)),closed:true},null,2),{mode:0o600});
    }
    await client?.close();
}
try{
    for(const file of ['existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json','test-password']){const stat=await fs.lstat(path.join(local,file));if(!stat.isFile()||stat.isSymbolicLink()||stat.uid!==process.getuid()||(stat.mode&0o777)!==0o600)throw Error('Private test configuration required');}
    config=JSON.parse(await fs.readFile(path.join(local,'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json'),'utf8'));
    if(config.environment!=='test'||config.username!=='zhr_m033b_test_runner'||config.deployment.replicaSet!=='zhr_m033b_test_rs'||JSON.stringify(config.deployment.hosts)!=='["127.0.0.1:27019"]')throw Error('Wrong isolated deployment');
    const password=(await fs.readFile(path.join(local,'test-password'),'utf8')).trim();
    client=new MongoClient(`mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`,{...CLIENT_OPTIONS,directConnection:true});
    await client.connect();const fingerprint=await verifyDeployment(client,config);
    const auth=await client.db('admin').command({connectionStatus:1});
    if(JSON.stringify(auth.authInfo.authenticatedUsers)!==JSON.stringify([{user:config.username,db:'admin'}]))throw Error('Wrong test identity');
    if((await client.db('admin').admin().listDatabases({nameOnly:true})).databases.some(row=>row.name===name))throw Error('Consumed namespace');
    await fs.mkdir(path.join(local,name),{mode:0o700});db=client.db(name);
    await db.collection('_tr05_ownership').insertOne({_id:'OWNED',token,kind:'synthetic-browser-test'});owned=true;
    const scoped={options:client.options,startSession:()=>client.startSession(),db:n=>{if(n!==name)throw Error('Wrong test DB');return db;}};
    const args={client:scoped,databaseName:name},users=new UserRepository(args),sessions=new AuthSessionRepository(args),accounts=new AccountRepository(args);
    await users.ensureIndexes();await sessions.ensureIndexes();await accounts.ensureIndexes();
    const admin=await users.create({input:{email:'admin@tr05.example.invalid',password:'Synthetic-TR05-Only-123!',role:'ADMIN'},actorId:new ObjectId()});
    await users.create({input:{email:'viewer@tr05.example.invalid',password:'Synthetic-TR05-Only-123!',role:'VIEWER'},actorId:admin._id});
    const cashIn=new CashInPostingService(args),cashOut=new CashOutPostingService(args);await cashIn.ensureIndexes();await cashOut.ensureIndexes();await provisionRevisionIndexes(db);
    const group=await cashIn.policies.hierarchy.create({input:{name:'TR05 Synthetic GROUP',nodeKind:'GROUP'},actorId:admin._id});
    const leaf=await cashIn.policies.hierarchy.create({input:{name:'TR05 Synthetic LEAF',nodeKind:'LEAF',parentId:group._id},actorId:admin._id});
    await cashIn.policies.createVersion({input:{name:'TR05 Historical Policy',shares:[{allocationId:group._id,basisPoints:10000},{allocationId:leaf._id,basisPoints:10000}]},actorId:admin._id});
    await cashIn.policies.activateVersion({version:1,actorId:admin._id});
    const sources={};
    for(const kind of ['CORRECT','REVERSE','INSUFFICIENT','UNKNOWN']){
        const account=await accounts.create({input:{code:'TR05-'+kind,name:'Synthetic '+kind,type:'CASH'},actorId:admin._id});
        const original=await cashIn.postCashIn({actorId:admin._id,input:{accountId:account._id,amount:100000,origin:'MANUAL',transactionAt:new Date(),description:'TR05 '+kind+' synthetic fixture only',idempotencyKey:randomUUID()}});
        sources[kind]=String(original._id);originalIds.push(original._id);
        if(kind==='INSUFFICIENT')await cashOut.postCashOut({actorId:admin._id,input:{accountId:account._id,allocationId:leaf._id,amount:100000,transactionAt:new Date(),description:'Synthetic drained source',idempotencyKey:randomUUID()}});
    }
    originalHash=await immutableHash();
    const writer=new CashInRevisionService({...args,enabled:true});await writer.initialize();const lost=new Set();
    const guarded={get enabled(){return writer.enabled;},get ready(){return writer.ready;},authorize:user=>writer.authorize(user),preview:input=>writer.preview(input),execute:async input=>{
        const result=await writer.execute(input);
        if(String(input.sourceId)===sources.UNKNOWN&&!lost.has(input.input.idempotencyKey)){
            lost.add(input.input.idempotencyKey);const error=Error('Synthetic response loss after actual commit');error.code='COMMIT_OUTCOME_UNKNOWN';throw error;
        }
        return result;
    }};
    for(const [port,enabled] of [[4178,true],[4179,false]]){
        const origin=`http://127.0.0.1:${port}`;
        const api=createApp({accounts,financialReads:new FinancialTransactionReadRepository(args),...(enabled?{cashInRevisions:guarded}:{}),auth:{users,sessions,authConfig:{jwtSecret:randomUUID()+randomUUID(),cookieName:'zhr_tr05_'+port,allowedOrigin:origin,sessionSeconds:3600,secureCookie:false}},checkDatabase:()=>db.command({ping:1})});
        await api.listen({host:'127.0.0.1',port:0});servers.push(api);
        const target=`http://127.0.0.1:${api.server.address().port}`;
        const web=await createServer({root:path.resolve(import.meta.dirname,'../../web'),server:{host:'127.0.0.1',port,strictPort:true,proxy:Object.fromEntries(['/api','/health','/ready'].map(prefix=>[prefix,{target,changeOrigin:false}]))}});
        await web.listen();servers.push(web);
    }
    await fs.writeFile(path.join(local,name,'browser.json'),JSON.stringify({name,pid:process.pid,ownershipToken:token,originalHash,fingerprint,sources,origins:['http://127.0.0.1:4178','http://127.0.0.1:4179'],productionAccess:false},null,2),{mode:0o600});
    console.log(JSON.stringify({ready:true,name,sources,origins:['http://127.0.0.1:4178','http://127.0.0.1:4179']}));
    // Vite installs its own signal exit handlers. Use the owned STOP file for
    // deterministic awaited cleanup instead of relying solely on process signals.
    setInterval(async()=>{
        if(closing)return;
        try{await fs.access(path.join(local,name,'STOP'));}catch{return;}
        try{await close();process.exit(0);}catch{process.exit(1);}
    },200);
    for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>void close().then(()=>process.exit(0),()=>process.exit(1)));
}catch(error){console.error('TR05 isolated browser setup failed:',error.name,error.code??'setup');await close();process.exitCode=1;}
