import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { MongoClient } from 'mongodb';
import { AllocationRepository } from '../src/modules/allocations/allocation-repository.js';
import { AllocationPolicyRepository } from '../src/modules/allocations/allocation-policy-repository.js';
import { AllocationAdminRequestRepository } from '../src/modules/allocations/allocation-admin-request-repository.js';
import { AllocationAdminService } from '../src/modules/allocations/allocation-admin-service.js';
import { assertAdminTransport } from '../src/modules/allocations/allocation-admin-deadline.js';

export const APPROVAL = 'RUN_OWNED_M033B_INTEGRATION';
export const CLIENT_OPTIONS = Object.freeze({ socketTimeoutMS: 1000, serverSelectionTimeoutMS: 1000,
    waitQueueTimeoutMS: 1000, connectTimeoutMS: 1000, maxAdaptiveRetries: 0, retryReads: false, retryWrites: false });
export const COLLECTIONS = Object.freeze(['_m033b_ownership', 'allocations', 'allocation_audits', 'allocation_hierarchy_control',
    'allocation_policy_versions', 'allocation_policy_state', 'allocation_policy_audits', 'allocation_admin_requests']);
export class IsolationError extends Error {
    constructor(code, resource) { super(code); this.name = 'IsolationError'; this.code = code; if (resource) this.resource = resource; }
}
const fail = code => { throw new IsolationError(code); };
function exact(value, keys) {
    if (!value || Object.getPrototypeOf(value) !== Object.prototype || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail('INVALID_TEST_CONFIGURATION');
}
export function deploymentFingerprint(identity) {
    return createHash('sha256').update(JSON.stringify({ replicaSet: identity.replicaSet, hosts: [...identity.hosts].sort(), processId: identity.processId })).digest('hex');
}
export function validateConfiguration(config, env) {
    if (env.NODE_ENV !== 'test' || env.ZHR_M033B_EXECUTION_APPROVAL !== APPROVAL ||
        !isAbsolute(env.ZHR_M033B_TEST_CONFIG ?? '') || !env.ZHR_M033B_TEST_CONFIG.endsWith('.json') ||
        ['MONGODB_URI', 'MONGODB_DATABASE', 'MONGODB_DB', 'NODE_OPTIONS'].some(key => env[key])) fail('EXPLICIT_TEST_GATE_REQUIRED');
    exact(config, ['kind', 'environment', 'username', 'deployment']);
    exact(config.deployment, ['replicaSet', 'hosts', 'processId', 'fingerprint']);
    const d = config.deployment;
    if (config.kind !== 'zhr-m033b-isolated-v1' || config.environment !== 'test' ||
        !/^zhr_m033b_test_[a-z0-9_]+$/.test(config.username) || !/^zhr_m033b_test_[a-z0-9_]+$/.test(d.replicaSet) ||
        !Array.isArray(d.hosts) || d.hosts.length !== 1 || !/^127\.0\.0\.1:\d+$/.test(d.hosts[0]) ||
        !/^[a-f0-9]{24}$/.test(d.processId) || !/^[a-f0-9]{64}$/.test(d.fingerprint) || deploymentFingerprint(d) !== d.fingerprint) fail('INVALID_DEPLOYMENT_ALLOWLIST');
    const port = Number(d.hosts[0].split(':')[1]);
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || [27017,27018].includes(port)) fail('DEVELOPMENT_DEPLOYMENT_FORBIDDEN');
    let uri;
    try { uri = new URL(env.ZHR_M033B_TEST_URI); } catch { fail('TEST_ONLY_CREDENTIALS_REQUIRED'); }
    if (uri.protocol !== 'mongodb:' || uri.host !== d.hosts[0] || uri.username !== encodeURIComponent(config.username) || !uri.password ||
        uri.pathname !== '/admin' || uri.hash || uri.searchParams.get('replicaSet') !== d.replicaSet || uri.searchParams.get('authSource') !== 'admin' ||
        [...uri.searchParams.keys()].some(key => !['replicaSet','authSource'].includes(key)) || [...uri.searchParams].length !== 2) fail('TEST_ONLY_URI_REJECTED');
    return structuredClone(config);
}
export function createTestClient(config, env) {
    validateConfiguration(config, env);
    let client;
    try { client = new MongoClient(env.ZHR_M033B_TEST_URI, CLIENT_OPTIONS); }
    catch { fail('TEST_ONLY_URI_REJECTED'); }
    assertAdminTransport(client);
    return client; // No connect or provisioning on import/construction.
}
export async function verifyDeployment(client, config) {
    let hello;
    try { hello = await client.db('admin').command({ hello: 1 }, { maxTimeMS: 1000 }); }
    catch { fail('DEPLOYMENT_UNVERIFIED'); }
    if (!hello || typeof hello !== 'object') fail('DEPLOYMENT_UNVERIFIED');
    const d = config.deployment;
    const identity = { replicaSet: hello.setName, hosts: hello.hosts, processId: hello.topologyVersion?.processId?.toHexString?.() };
    if (hello.isWritablePrimary !== true || hello.me !== d.hosts[0] || !Array.isArray(identity.hosts) ||
        identity.replicaSet !== d.replicaSet || identity.processId !== d.processId ||
        JSON.stringify([...identity.hosts].sort()) !== JSON.stringify([...d.hosts].sort()) ||
        !Number.isInteger(hello.logicalSessionTimeoutMinutes) || hello.logicalSessionTimeoutMinutes < 1 || hello.maxWireVersion < 13 ||
        deploymentFingerprint(identity) !== d.fingerprint) fail('DEPLOYMENT_UNVERIFIED');
    return d.fingerprint;
}

// Legacy shared-deployment ownership is retired. No mutation or cleanup capability.
export function createIsolationHarness() {
    throw new IsolationError('LEGACY_SHARED_DEPLOYMENT_EXECUTION_DISABLED');
}

export async function loadExplicitConfiguration(env) {
    if (!isAbsolute(env.ZHR_M033B_TEST_CONFIG ?? '') || !env.ZHR_M033B_TEST_CONFIG.endsWith('.json')) fail('EXPLICIT_TEST_GATE_REQUIRED');
    try { return validateConfiguration(JSON.parse(await readFile(env.ZHR_M033B_TEST_CONFIG, 'utf8')), env); }
    catch (error) { if (error instanceof IsolationError) throw error; fail('INVALID_TEST_CONFIGURATION'); }
}
