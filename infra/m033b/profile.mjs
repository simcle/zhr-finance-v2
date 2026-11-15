import { readFile, lstat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { deploymentFingerprint } from '../../apps/api/integration-support/allocation-admin-isolation.mjs';

export const LOCAL = fileURLToPath(new URL('./.local/', import.meta.url));
export function profileFromFacts(facts) {
    if (!facts || Object.keys(facts).sort().join(',') !== 'hosts,maxWireVersion,primary,processId,replicaSet,sessionTimeoutMinutes' ||
        facts.replicaSet !== 'zhr_m033b_test_rs' || JSON.stringify(facts.hosts) !== '["127.0.0.1:27019"]' ||
        facts.primary !== true || !/^[a-f0-9]{24}$/.test(facts.processId) || !Number.isInteger(facts.maxWireVersion) || facts.maxWireVersion < 13 || !Number.isInteger(facts.sessionTimeoutMinutes) || facts.sessionTimeoutMinutes < 1) throw new Error('UNVERIFIED_FACTS');
    const deployment = { replicaSet: facts.replicaSet, hosts: [...facts.hosts], processId: facts.processId };
    return { kind: 'zhr-m033b-isolated-v1', environment: 'test', username: 'zhr_m033b_test_runner',
        deployment: { ...deployment, fingerprint: deploymentFingerprint(deployment) } };
}
export async function readPrivate(path) {
    const stat = await lstat(path);
    if (!stat.isFile() || (stat.mode & 0o077) || stat.uid !== process.getuid()) throw new Error('PRIVATE_FILE_REQUIRED');
    return readFile(path, 'utf8');
}
export function connectionEnvironment(base, password, configPath = `${LOCAL}allowlist.json`) {
    if (base.NODE_ENV !== 'test' || ['MONGODB_URI','MONGODB_DATABASE','MONGODB_DB','NODE_OPTIONS'].some(key => base[key]) ||
        !/^[A-Za-z0-9_-]{43}$/.test(password)) throw new Error('TEST_ONLY_ENVIRONMENT_REQUIRED');
    return { ...base, ZHR_M033B_TEST_CONFIG: configPath,
        ZHR_M033B_TEST_URI: `mongodb://zhr_m033b_test_runner:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [factsPath, containerId, flag, confirmation] = process.argv.slice(2);
    try {
        if (!factsPath || !/^[a-f0-9]{64}$/.test(containerId ?? '') || flag !== '--confirm' || confirmation !== 'PIN_REVIEWED_M033B_IDENTITY' || process.argv.length !== 6) throw new Error('REVIEW_CONFIRMATION_REQUIRED');
        const facts = JSON.parse(await readFile(factsPath, 'utf8'));
        const profile = profileFromFacts(facts);
        await writeFile(`${LOCAL}allowlist.json`, JSON.stringify(profile, null, 2), { flag: 'wx', mode: 0o600 });
        await writeFile(`${LOCAL}deployment-evidence.json`, JSON.stringify({ containerId, facts, reviewedAt: new Date().toISOString() }, null, 2), { flag: 'wx', mode: 0o600 });
        process.stdout.write('REVIEWED_TEST_PROFILE_PINNED_PREFLIGHT_REQUIRED\n');
    } catch { process.stderr.write('PROFILE_PINNING_REFUSED_OR_PARTIAL_DO_NOT_OVERWRITE\n'); process.exitCode = 1; }
}
