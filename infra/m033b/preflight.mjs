import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { LOCAL, readPrivate, connectionEnvironment } from './profile.mjs';
import { APPROVAL, createTestClient, verifyDeployment } from '../../apps/api/integration-support/allocation-admin-isolation.mjs';

export async function readOnlyPreflight(config, env, clientFactory = createTestClient) {
    let client;
    try {
        // The shared token here is used only for configuration validation. This
        // function imports no writing suite and calls no harness open/provision/drop.
        client = clientFactory(config, { ...env, ZHR_M033B_EXECUTION_APPROVAL: APPROVAL });
        await client.connect();
        const fingerprint = await verifyDeployment(client, config);
        const admin = client.db('admin');
        const status = await admin.command({ connectionStatus: 1, showPrivileges: false }, { maxTimeMS: 1000 });
        const users = status.authInfo?.authenticatedUsers;
        if (!Array.isArray(users) || users.length !== 1 || users[0].user !== config.username || users[0].db !== 'admin') throw new Error('WRONG_TEST_PRINCIPAL');
        const inventory = await admin.admin().listDatabases({ nameOnly: true, authorizedDatabases: false });
        if (!Array.isArray(inventory.databases) || inventory.databases.some(row => !['admin','config','local'].includes(row.name) && !/^zhr_m033b_test_[a-f0-9]{32}$/.test(row.name))) throw new Error('NONTEST_DATA');
        return { preflight: 'PASS', databaseWrites: 0, endpoint: config.deployment.hosts[0],
            replicaSet: config.deployment.replicaSet, fingerprint, writablePrimary: true, transactionPrerequisites: true };
    } catch { throw new Error('READ_ONLY_TEST_PREFLIGHT_FAILED'); }
    finally { if (client) { try { await client.close(); } catch { throw new Error('READ_ONLY_PREFLIGHT_CLOSE_FAILED'); } } }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        if (process.argv.slice(2).join(' ') !== '--confirm READ_ONLY_M033B_PREFLIGHT') throw new Error('CONFIRMATION_REQUIRED');
        const config = JSON.parse(await readPrivate(`${LOCAL}allowlist.json`));
        const password = (await readPrivate(`${LOCAL}test-password`)).trim();
        const env = connectionEnvironment(process.env, password);
        process.stdout.write(`${JSON.stringify(await readOnlyPreflight(config, env))}\n`);
    } catch { process.stderr.write('READ_ONLY_TEST_PREFLIGHT_FAILED_NO_MUTATION_ATTEMPTED\n'); process.exitCode = 1; }
}
