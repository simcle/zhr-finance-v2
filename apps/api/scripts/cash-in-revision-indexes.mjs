// Explicit operator tool; never imported by startup. No financial document writes.
import {MongoClient} from 'mongodb';
import {provisionRevisionIndexes,assertRevisionIndexes} from '../src/modules/transactions/cash-in-revision-indexes.js';
const mode=process.argv[2],databaseName=process.env.MONGODB_DATABASE;
if(!['--check','--provision'].includes(mode)||!process.env.MONGODB_URI||!databaseName||process.argv[3]!==databaseName||
    mode==='--provision'&&process.env.CASH_IN_REVISION_INDEX_APPROVAL!==databaseName)throw Error('Explicit database and index provisioning approval required');
let client;
try{
    client=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:5000});await client.connect();
    const database=client.db(databaseName);
    if(mode==='--provision')await provisionRevisionIndexes(database);else await assertRevisionIndexes(database);
    console.log('Cash In revision index readiness verified.');
}catch{console.error('Revision index check/provisioning failed; inspect the reviewed target with the operator.');process.exitCode=1;}
finally{await client?.close();}
