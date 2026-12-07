// Explicit operator command only; never imported by application startup.
import { MongoClient } from 'mongodb';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { initializeTransactionNumberCounters, assertTransactionNumberPrerequisites }
    from '../src/modules/transactions/transaction-number-repository.js';

export async function runCounterTool({ argv, env, confirm, createClient = uri => new MongoClient(uri, {
    serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000, socketTimeoutMS: 10000
}), log = console.log }) {
    const [mode, target, ...extra] = argv;
    if (!['--check', '--init'].includes(mode) || extra.length || !env.MONGODB_URI ||
        typeof env.MONGODB_DATABASE !== 'string' || !env.MONGODB_DATABASE || target !== env.MONGODB_DATABASE) {
        throw Error('Explicit matching database target and --check/--init mode required.');
    }
    if (mode === '--init' && await confirm?.(target) !== target) throw Error('Exact interactive database confirmation required.');
    let client;
    try {
        client = createClient(env.MONGODB_URI);
        await client.connect();
        const database = client.db(target);
        if (mode === '--init') await initializeTransactionNumberCounters(database);
        else await assertTransactionNumberPrerequisites(database);
        log('Transaction number counter prerequisites verified.');
    } finally { await client?.close(); }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    try {
        await runCounterTool({ argv: process.argv.slice(2), env: process.env, confirm: async target => {
            if (!process.stdin.isTTY || !process.stdout.isTTY) return null;
            const terminal = createInterface({ input: process.stdin, output: process.stdout });
            try { return await terminal.question(`Type the exact target database name (${target}) to initialize counters: `); }
            finally { terminal.close(); }
        } });
    } catch {
        console.error('Counter check/initialization failed. Verify the approved target, confirmation and prerequisites.');
        process.exitCode = 1;
    }
}
