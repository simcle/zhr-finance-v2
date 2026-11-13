// Run from the repository root with explicit development configuration in .env:
// node --env-file=.env apps/api/scripts/cash-in-e2e-setup.mjs PLAN --database zhr_finance_v2 --actor <ADMIN_OBJECT_ID>
// node --env-file=.env apps/api/scripts/cash-in-e2e-setup.mjs APPLY --database zhr_finance_v2 --actor <ADMIN_OBJECT_ID> --confirm CREATE_CASH_IN_E2E_SETUP
// PLAN never initializes indexes or data. Review PLAN before separately authorizing APPLY.
import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';
import { loadConfig } from '../src/config.js';
import { AllocationRepository } from '../src/modules/allocations/allocation-repository.js';
import { AllocationPolicyRepository } from '../src/modules/allocations/allocation-policy-repository.js';
import { parseArguments, runSetup, validateOptions, SetupError } from './cash-in-e2e-setup-core.mjs';

// Bind existing repositories to the outer transaction. Their transaction wrappers
// become nested callbacks; every collection operation still uses the same session.
export function bindClient(client, session) {
    const methods = new Set(['find', 'findOne', 'countDocuments', 'insertOne', 'updateOne', 'findOneAndUpdate']);
    return {
        startSession: () => ({ withTransaction: async callback => callback(), endSession: async () => {} }),
        db: name => ({ collection: nameOfCollection => {
            const collection = client.db(name).collection(nameOfCollection);
            return new Proxy(collection, { get(target, property) {
                if (methods.has(property)) return (...args) => {
                    const index = ['updateOne', 'findOneAndUpdate'].includes(property) ? 2 : 1;
                    args[index] = { ...args[index], session };
                    return target[property](...args);
                };
                throw new SetupError('Unsupported setup collection operation.');
            } });
        } })
    };
}

export function createDependencies(client, databaseName) {
    return {
        async checkReady() {
            await client.db(databaseName).command({ ping: 1 });
            const hello = await client.db('admin').command({ hello: 1 });
            if ((!hello.setName && hello.msg !== 'isdbgrid') || !hello.isWritablePrimary || !hello.logicalSessionTimeoutMinutes) {
                throw new SetupError('A writable transaction-capable MongoDB topology is required.');
            }
            const indexes = await client.db(databaseName).collection('allocation_policy_versions').listIndexes().toArray();
            if (!indexes.some(i => i.unique === true && JSON.stringify(i.key) === '{"version":1}')) {
                throw new SetupError('Required policy version index is missing; initialize separately.');
            }
        },
        async withSnapshot(write, callback) {
            const session = client.startSession();
            try {
                return await session.withTransaction(async () => {
                    const bound = bindClient(client, session);
                    const db = bound.db(databaseName);
                    const allocations = new AllocationRepository({ client: bound, databaseName });
                    const policies = new AllocationPolicyRepository({ client: bound, databaseName, allocations });
                    return callback({
                        session, allocations, policies,
                        readActor: id => db.collection('auth_users').findOne({ _id: id }, { projection: { _id: 1, role: 1, status: 1 } }),
                        readFence: () => db.collection('allocation_hierarchy_control').findOne({ _id: 'GLOBAL' }),
                        countSetupAudits: async () => (await db.collection('allocation_audits').countDocuments({})) +
                            (await db.collection('allocation_policy_audits').countDocuments({}))
                    });
                }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
            } catch (error) {
                if (error instanceof SetupError) throw error;
                // Commit acknowledgement can be ambiguous. Never automatically rerun
                // the utility or print driver errors that could contain connection data.
                throw new SetupError(write ? 'APPLY did not complete with a verified acknowledgement. Inspect hierarchy, policy and audits read-only before any further action; do not retry blindly.' : 'PLAN failed; no setup writes were requested. Verify initialization and database access.');
            } finally { await session.endSession(); }
        }
    };
}

export async function main(args = process.argv.slice(2), env = process.env) {
    let client;
    try {
        const options = parseArguments(args);
        const config = loadConfig(env);
        // Require an explicitly configured environment, URI and database; defaults
        // from normal application startup are insufficient for this utility.
        if (env.NODE_ENV !== 'development' || !env.MONGODB_URI || env.MONGODB_DATABASE !== 'zhr_finance_v2') {
            throw new SetupError('Explicit NODE_ENV=development, MONGODB_URI and MONGODB_DATABASE=zhr_finance_v2 are required.');
        }
        validateOptions(options, config);
        client = new MongoClient(config.mongodbUri, { serverSelectionTimeoutMS: 5000 });
        await client.connect();
        const result = await runSetup(options, config, createDependencies(client, config.mongodbDatabase));
        console.log(JSON.stringify(result, null, 2));
        return 0;
    } catch (error) {
        // Only locally authored errors are safe to display; driver errors may carry secrets.
        console.error(error instanceof SetupError ? error.message : 'Setup refused: database connection or repository operation failed. No automatic retry; inspect state read-only.');
        return 1;
    } finally { if (client) await client.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exitCode = await main();
}
