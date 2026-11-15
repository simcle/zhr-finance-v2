import { createHash } from 'node:crypto';
export const fail = code => { throw new Error(code); };
export function names(runId) {
    if (typeof runId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(runId)) fail('INVALID_RUN_UUID');
    const id = runId.replaceAll('-', '');
    return { project: `zhr-m033b-run-${id}`, mongo: `zhr-m033b-${id}-mongodb`, runner: `zhr-m033b-${id}-runner`,
        network: `zhr-m033b-${id}-internal`, data: `zhr-m033b-${id}-data`, config: `zhr-m033b-${id}-config`,
        replicaSet: `zhr_m033b_rs_${id}`, databases: Array.from({ length: 22 }, (_, i) => `zhr_m033b_test_${id}_s${String(i + 1).padStart(2, '0')}`) };
}
const transitions = { RESERVED: ['CREATED','UNRESOLVED'], CREATED: ['BOOTSTRAPPED','UNRESOLVED'],
    BOOTSTRAPPED: ['PINNED','UNRESOLVED'], PINNED: ['PREFLIGHT_PASS','UNRESOLVED'],
    PREFLIGHT_PASS: ['EXECUTING','UNRESOLVED'], EXECUTING: ['PASSED','FAILED','UNRESOLVED'], PASSED: [], FAILED: [], UNRESOLVED: [] };
export const NEXT = Object.freeze(Object.fromEntries(Object.entries(transitions).map(([state, next]) => [state, Object.freeze(next)])));
export function fingerprint(identity) {
    if (!identity || Object.keys(identity).sort().join(',') !== 'hosts,processId,replicaSet' ||
        !/^zhr_m033b_rs_[a-f0-9]{32}$/.test(identity.replicaSet) || JSON.stringify(identity.hosts) !== '["mongodb:27017"]' ||
        !/^[a-f0-9]{24}$/.test(identity.processId)) fail('UNVERIFIED_DEPLOYMENT_IDENTITY');
    return createHash('sha256').update(JSON.stringify({ replicaSet: identity.replicaSet, hosts: identity.hosts, processId: identity.processId })).digest('hex');
}
export function runnerRole(runId) {
    return { role: `m033b_runner_${runId.replaceAll('-', '')}`, privileges: names(runId).databases.map(db => ({
        resource: { db, collection: '' }, actions: ['find','insert','update','createCollection','createIndex','listCollections','listIndexes']
    })).concat([{ resource: { cluster: true }, actions: ['listDatabases'] }]), roles: [] };
}
export function credentialContract(runId) {
    names(runId);
    return { directoryMode: 0o700, fileMode: 0o600, generation: 'EXPLICIT_FUTURE_AUTHORIZATION_ONLY',
        files: ['bootstrap-password','runner-password','replica-key'], distinctPerRun: true, transport: 'read-only secret files', runnerRole: runnerRole(runId) };
}
export function validateManifest(m) {
    if (!m || Object.keys(m).sort().join(',') !== 'identities,names,runId,schema,state' || m.schema !== 1 ||
        !Object.hasOwn(NEXT, m.state) || JSON.stringify(m.names) !== JSON.stringify(names(m.runId)) || !Array.isArray(m.identities)) fail('INVALID_MANIFEST');
    const seen = new Set();
    for (const row of m.identities) {
        if (!row || !['id,kind,name','evidence,id,kind,name'].includes(Object.keys(row).sort().join(',')) || !['network','data','config','mongo','runner'].includes(row.kind) ||
            row.name !== m.names[row.kind] || typeof row.id !== 'string' || !row.id || seen.has(row.kind) ||
            (['mongo','runner','network'].includes(row.kind) && !/^[a-f0-9]{64}$/.test(row.id)) ||
            (['data','config'].includes(row.kind) && row.id !== row.name)) fail('INVALID_RESOURCE_IDENTITY');
        if (row.evidence && (!['createdAt,daemonId,verificationHash','createdAt,daemonId,labels,verificationHash','createdAt,daemonId,image,labels,verificationHash'].includes(Object.keys(row.evidence).sort().join(',')) ||
            !/^[A-Za-z0-9:-]{1,128}$/.test(row.evidence.daemonId) || typeof row.evidence.createdAt !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}T/.test(row.evidence.createdAt) || !Number.isFinite(Date.parse(row.evidence.createdAt)) ||
            !/^[a-f0-9]{64}$/.test(row.evidence.verificationHash))) fail('INVALID_RUNTIME_EVIDENCE');
        if(row.evidence&&Object.hasOwn(row.evidence,'labels')){
            const l=row.evidence.labels;
            if(!l||typeof l!=='object'||Array.isArray(l)||(['mongo','runner'].includes(row.kind)&&!Object.hasOwn(row.evidence,'image')))fail('INVALID_RUNTIME_EVIDENCE');
            if(Object.keys(l).sort().join(',')!=='com.docker.compose.project,com.zhr.kind,com.zhr.run'||l['com.zhr.run']!==m.runId||l['com.zhr.kind']!==row.kind||l['com.docker.compose.project']!==m.names.project)fail('INVALID_RUNTIME_EVIDENCE');
        }
        if(row.evidence&&Object.hasOwn(row.evidence,'image')){const i=row.evidence.image;
            if(!i||typeof i!=='object'||Array.isArray(i))fail('INVALID_RUNTIME_EVIDENCE');
            if(!['mongo','runner'].includes(row.kind)||Object.keys(i).sort().join(',')!=='id,reference'||!/^sha256:[a-f0-9]{64}$/.test(i.id)||!new RegExp(`^${row.kind==='mongo'?'mongo':'zhr-m033b-runner'}@sha256:[a-f0-9]{64}$`).test(i.reference))fail('INVALID_RUNTIME_EVIDENCE');
        }
        seen.add(row.kind);
    }
    if (!['RESERVED','UNRESOLVED'].includes(m.state) && seen.size !== 5) fail('INCOMPLETE_RESOURCE_IDENTITIES');
    return structuredClone(m);
}
