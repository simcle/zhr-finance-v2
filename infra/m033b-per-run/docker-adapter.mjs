import { validateInspectionDetails } from './engine-normalize.mjs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { names, fail } from './contracts.mjs';
import { verifyAdapterAuthority, claimAdapterDispatch, consumeAdapterMutation, assertAdapterDispatch } from './controller.mjs';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
const same = (a,b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const sameSpec = (a,b) => same({...a,mounts:a.mounts?.slice().sort((x,y)=>x.target.localeCompare(y.target))}, {...b,mounts:b.mounts?.slice().sort((x,y)=>x.target.localeCompare(y.target))});
const id = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const imageId = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const SUITE = '/work/apps/api/integration/allocation-admin-isolated.integration.mjs';
const PRIVATE = fileURLToPath(new URL('./.local/', import.meta.url));
// This is a normalized, secret-free transport contract, NOT a Docker CLI/HTTP
// implementation. Imports and construction perform no external operations.
export function createDockerAdapter({ runId, transport, approval } = {}) {
    const n = names(runId), config = structuredClone(approval ?? {});
    const completed = new Map(); let busy = false, poisoned = false, controller;
    const labels = kind => ({ 'com.zhr.run': runId, 'com.docker.compose.project': n.project, 'com.zhr.kind': kind });
    function gates() {
        if (!/^[A-Za-z0-9:-]{1,128}$/.test(config.daemonId ?? '') || config.exclusiveCreator !== true ||
            config.secretMapping?.runId !== runId || config.secretMapping?.uid !== 1000 || config.secretMapping?.gid !== 1000 ||
            config.secretMapping?.mode !== 0o400 || config.secretMapping?.method !== 'REVIEWED_FILE_MAPPING') fail('RUNTIME_GATES_UNVERIFIED');
        for (const [kind, repository] of [['mongo','mongo'],['runner','zhr-m033b-runner']]) {
            const pin = config.images?.[kind];
            if (!imageId(pin?.id) || typeof pin?.reference !== 'string' || !new RegExp(`^${repository}@sha256:[a-f0-9]{64}$`).test(pin.reference)) fail('IMMUTABLE_IMAGE_PIN_REQUIRED');
        }
    }
    async function authorize(token, operation, kind, name) {
        if (poisoned) fail('ADAPTER_UNRESOLVED_NO_RETRY');
        const authority = await verifyAdapterAuthority(token, operation, kind, name);
        if (authority.runId !== runId || !same(authority.names,n)) fail('WRONG_CONTROLLER_RUN');
        if (!controller || authority.controller !== controller) fail('WRONG_CONTROLLER_INSTANCE');
        gates();
    }
    async function read(token, operation, kind, name, method, ...args) {
        await authorize(token,operation,kind,name);
        assertAdapterDispatch(token,operation,kind,name);
        const value = await transport[method](...args);
        await authorize(token,operation,kind,name);
        assertAdapterDispatch(token,operation,kind,name);
        return value;
    }
    async function daemon(token, operation, kind, name) {
        const d = await read(token,operation,kind,name,'inspectDaemon');
        if (!d || d.id !== config.daemonId) fail('DOCKER_DAEMON_IDENTITY_MISMATCH');
    }
    async function collisions(token, operation, kind, name) {
        const rows = await read(token,operation,kind,name,'listResources');
        if (!Array.isArray(rows) || rows.some(r => !r || !['container','network','volume'].includes(r.type) || typeof r.name !== 'string' || !r.labels || typeof r.labels !== 'object')) fail('INVENTORY_UNVERIFIED');
        return rows.filter(r => [n.mongo,n.runner,n.network,n.data,n.config].includes(r.name) || r.labels['com.docker.compose.project'] === n.project || r.labels['com.zhr.run'] === runId);
    }
    function spec(kind) {
        if (kind === 'network') return { internal:true, ipv6:false, driver:'bridge', options:{ gateway_mode_ipv4:'isolated', enable_ip_masquerade:false }, labels:labels(kind) };
        if (['data','config'].includes(kind)) return { driver:'local', options:{}, labels:labels(kind) };
        const network = completed.get('network')?.id;
        if (!network || !completed.has('data') || !completed.has('config')) fail('DEPENDENCIES_UNVERIFIED');
        const base = { image:config.images[kind].reference, imageId:config.images[kind].id, labels:labels(kind),
            networks:[network], ports:[], defaultRoute:false, hostNetwork:false, privileged:false, capAdd:[], restart:'no', extraHosts:[], env:[], writable:[], mounts:[] };
        if (kind === 'runner') return { ...base, user:'1000:1000', readOnly:true, capDrop:['ALL'], securityOpt:['no-new-privileges:true'],
            command:['node','--test',SUITE], writable:[{path:'/tmp',type:'tmpfs',size:67108864,mode:0o700,uid:1000,gid:1000}],
            mounts:[{type:'bind',source:`${PRIVATE}${runId}/runner-password`,target:'/run/secrets/runner_password',readOnly:true}] };
        return { ...base, user:'mongodb', readOnly:false, capDrop:['ALL'], securityOpt:['no-new-privileges:true'],
            command:['mongod','--replSet',n.replicaSet,'--auth','--keyFile','/run/secrets/replica_key','--bind_ip_all','--port','27017'],
            mounts:[{type:'volume',source:completed.get('data').id,target:'/data/db',readOnly:false},
                {type:'volume',source:completed.get('config').id,target:'/data/configdb',readOnly:false},
                {type:'bind',source:`${PRIVATE}${runId}/replica-key`,target:'/run/secrets/replica_key',readOnly:true},
                {type:'bind',source:`${PRIVATE}${runId}/bootstrap-password`,target:'/run/secrets/bootstrap_password',readOnly:true}] };
    }
    const api = {
        async inventory(derived, token) {
            const authority = await claimAdapterDispatch(token,'inventory');
            if (controller && controller !== authority.controller) fail('WRONG_CONTROLLER_INSTANCE');
            controller = authority.controller;
            try {
                await authorize(token,'inventory');
                if (!same(derived,n)) fail('UNEXPECTED_RESOURCE_NAMES');
                await daemon(token,'inventory');
                return structuredClone(await collisions(token,'inventory'));
            } catch {
                poisoned = true;
                throw Object.assign(new Error('DOCKER_NOT_ATTEMPTED_BLOCKED'), {code:'DOCKER_NOT_ATTEMPTED_BLOCKED',outcome:'not-attempted',phase:'inventory'});
            }
        },
        async createFresh(kind, name, options = {}) {
            const token = options.authorization; let attempted = false, collision = false, phase = 'preflight';
            await claimAdapterDispatch(token,'create',kind,name);
            await authorize(token,'create',kind,name);
            if (busy || completed.has(kind)) fail('OPERATION_ALREADY_ATTEMPTED');
            busy = true;
            try {
                await daemon(token,'create',kind,name);
                const rows = await collisions(token,'create',kind,name);
                // Previously verified resources are expected; reject every other
                // exact-name/project/run match, even matching labels.
                if (rows.some(r => ![...completed.values()].some(c => c.id === r.id && c.name === r.name))) { collision = true; fail('KNOWN_RESOURCE_COLLISION'); }
                const existing = await read(token,'create',kind,name,'inspectResource',kind,name);
                if (existing !== null) { collision = true; fail('KNOWN_RESOURCE_COLLISION'); }
                const expected = spec(kind);
                let inspectedImage;
                if (['mongo','runner'].includes(kind)) {
                    const image = await read(token,'create',kind,name,'inspectImage',expected.image);
                    inspectedImage = image;
                    if(image?.defaults) {
                        if(!Array.isArray(image.defaults.env)||image.defaults.env.some(x=>typeof x!=='string')||!Array.isArray(image.defaults.entrypoint)||image.defaults.entrypoint.some(x=>typeof x!=='string'))fail('IMAGE_DEFAULTS_UNVERIFIED');
                        expected.env = [...image.defaults.env];
                    }
                    if (!image || image.id !== expected.imageId || !Array.isArray(image.repoDigests) || !image.repoDigests.includes(expected.image)) fail('IMAGE_SUBSTITUTION');
                }
                await authorize(token,'create',kind,name);
                // Fixed operations only. No arbitrary command, pull, build,
                // start, removal or cleanup method is exposed.
                const method = kind === 'network' ? 'createNetwork' : ['data','config'].includes(kind) ? 'createVolume' : 'createContainer';
                if(typeof transport[method] !== 'function') fail('CONCRETE_MUTATION_UNAVAILABLE');
                // Final synchronous lease validation/consumption and invocation:
                // no await or callback dispatch can intervene between these.
                consumeAdapterMutation(token,kind,name);
                attempted = true; phase = 'create';
                const receipt = await transport[method](name, structuredClone(expected));
                await authorize(token,'create',kind,name);
                phase = 'verification';
                const actualId = receipt?.id;
                if (['data','config'].includes(kind) ? actualId !== name : !id(actualId)) fail('AMBIGUOUS_CREATE_RESPONSE');
                const observed = await read(token,'create',kind,name,'inspectResource',kind,name);
                if (!observed || !['createdAt,id,name,spec','createdAt,details,id,name,spec'].includes(Object.keys(observed).sort().join(',')) || observed.id !== actualId || observed.name !== name ||
                    typeof observed.createdAt !== 'string' || !Number.isFinite(Date.parse(observed.createdAt)) || !sameSpec(observed.spec,expected)) fail('POST_CREATE_IDENTITY_MISMATCH');
                if(observed.details) validateInspectionDetails(kind,observed,inspectedImage,[...completed.values()].filter(r=>['mongo','runner'].includes(r.kind)).map(r=>r.id),n,config.daemonId);
                await daemon(token,'create',kind,name);
                const verified = { created:true,kind,name,id:actualId,evidence:{daemonId:config.daemonId,createdAt:observed.createdAt,verificationHash:hash(observed)} };
                if(observed.details){
                    verified.evidence.labels=structuredClone(observed.spec.labels);
                    if(['mongo','runner'].includes(kind))verified.evidence.image={id:observed.spec.imageId,reference:observed.spec.image};
                }
                assertAdapterDispatch(token,'create',kind,name);
                completed.set(kind,verified);
                return structuredClone(verified);
            } catch {
                poisoned = true;
                const knownCollision = !attempted && collision;
                throw Object.assign(new Error(knownCollision ? 'DOCKER_KNOWN_COLLISION' : attempted ? 'DOCKER_CREATE_UNCERTAIN_PRESERVED' : 'DOCKER_NOT_ATTEMPTED_BLOCKED'),
                    { code:knownCollision?'DOCKER_KNOWN_COLLISION':attempted?'DOCKER_CREATE_UNCERTAIN_PRESERVED':'DOCKER_NOT_ATTEMPTED_BLOCKED', outcome:knownCollision?'collision':attempted?'uncertain':'not-attempted', phase });
            } finally { busy = false; }
        }
    };
    return Object.freeze(api);
}
