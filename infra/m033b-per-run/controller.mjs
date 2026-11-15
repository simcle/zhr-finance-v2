import { mkdir, lstat, open, rmdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { manifestWriter } from './manifest.mjs';
import { resolve, join } from 'node:path';
import { names, NEXT, validateManifest, fail } from './contracts.mjs';
// One machine-global path, never OS per-user tmpdir. All authorized controllers
// must run as the same dedicated host principal. Docker administrators are trusted.
export const LOCK = '/private/tmp/zhr-m033b-per-run-controller.lock';
export async function acquireLockAt(path) {
    try { await mkdir(path, { mode: 0o700 }); } catch { fail('CONTROLLER_LOCK_UNAVAILABLE_NO_STALE_RECOVERY'); }
    const original = await lstat(path);
    if (!original.isDirectory() || original.isSymbolicLink() || original.uid !== process.getuid() || (original.mode & 0o777) !== 0o700) fail('UNSAFE_CONTROLLER_LOCK');
    const descriptor = await open(path, constants.O_RDONLY);
    let released = false;
    const assert = async () => {
        if (released) fail('LOCK_ALREADY_RELEASED');
        const current = await lstat(path);
        const held = await descriptor.stat();
        if (!current.isDirectory() || current.isSymbolicLink() || current.ino !== original.ino || current.dev !== original.dev ||
            held.ino !== original.ino || current.uid !== original.uid || (current.mode & 0o777) !== 0o700) fail('LOCK_IDENTITY_CHANGED');
    };
    return { assert, async release() {
        try { await assert(); await rmdir(path); released = true; }
        finally { await descriptor.close(); }
    } };
}
export const acquireControllerLock = () => acquireLockAt(LOCK);
export function advance(manifest, state) {
    const copy = validateManifest(manifest);
    if (!NEXT[copy.state].includes(state)) fail('INVALID_LIFECYCLE_TRANSITION');
    copy.state = state;
    return validateManifest(copy);
}
export async function reserveDirectory(root, runId) {
    names(runId);
    const parent = await lstat(root);
    if (!parent.isDirectory() || parent.isSymbolicLink() || parent.uid !== process.getuid() || (parent.mode & 0o777) !== 0o700 || resolve(root) !== root) fail('PRIVATE_ABSOLUTE_RUN_ROOT_REQUIRED');
    const directory = join(root, runId);
    await mkdir(directory, { mode: 0o700 }); // No recursive mkdir, overwrite, resume, or UUID adoption.
    return directory;
}
const writers = new Map();
export async function appendManifest(directory, sequence, manifest) {
    if (!writers.has(directory)) writers.set(directory, manifestWriter(directory));
    await writers.get(directory).append(sequence, manifest);
}
// A token is one private dispatch lease, never a run-wide authority.
const authorities = new WeakMap();
function dispatchLease(token, operation, kind, name) {
    const lease = authorities.get(token), owner = lease?.owner;
    if (!lease || !owner.active || !owner.ready || owner.current !== lease || lease.revoked ||
        owner.generation !== lease.generation || owner.state() !== 'RESERVED' || lease.operation !== operation ||
        lease.kind !== kind || lease.name !== name) fail('CONTROLLER_AUTHORIZATION_REQUIRED');
    return lease;
}
export function assertAdapterDispatch(token, operation, kind, name) {
    dispatchLease(token, operation, kind, name);
}
export async function verifyAdapterAuthority(token, operation, kind, name) {
    const lease = dispatchLease(token, operation, kind, name);
    await lease.owner.held.assert();
    // Revalidate the WHOLE lease after await, not just a ready boolean.
    if (dispatchLease(token, operation, kind, name) !== lease) fail('CONTROLLER_AUTHORIZATION_REVOKED');
    return { runId: lease.owner.runId, names: structuredClone(lease.owner.names), controller: lease.owner.identity };
}
export async function claimAdapterDispatch(token, operation, kind, name) {
    const lease = dispatchLease(token, operation, kind, name);
    if (lease.claimed) fail('DISPATCH_ALREADY_CLAIMED');
    lease.claimed = true; // Synchronous reservation before any await/reentrancy.
    return verifyAdapterAuthority(token, operation, kind, name);
}
export function consumeAdapterMutation(token, kind, name) {
    const lease = dispatchLease(token, 'create', kind, name);
    if (!lease.claimed || lease.consumed) fail('MUTATION_AUTHORIZATION_CONSUMED');
    lease.consumed = true; lease.owner.anyMutation = true;
}
const DIAGNOSTICS = {
    code: new Set(['DOCKER_KNOWN_COLLISION','DOCKER_CREATE_UNCERTAIN_PRESERVED','DOCKER_NOT_ATTEMPTED_BLOCKED']),
    outcome: new Set(['collision','uncertain','not-attempted']),
    phase: new Set(['inventory','preflight','create','verification'])
};
function diagnostic(error, key) {
    try { const value = error?.[key]; return typeof value === 'string' && DIAGNOSTICS[key].has(value) ? value : undefined; }
    catch { return undefined; }
}
// Dependency injection ONLY. No Docker CLI/API adapter is supplied in M1–M2.
// Adapter inventory must enumerate project labels AND exact resource names.
// createFresh must return actual create receipts, never inspect/adopt existing resources.
export async function createRun({ runId, docker, store, lock = acquireControllerLock }) {
    const derived = names(runId), held = await lock();
    let manifest, sequence = 0, reserved = false, failure, result, persistenceFailed = false;
    const guard = () => held.assert();
    const authority = { active: true, ready: false, held, runId, names: derived, identity: Object.freeze({}),
        state: () => manifest?.state, generation: 0, current: undefined, anyMutation: false };
    let attemptedDispatch = false;
    const dispatch = async (operation, kind, name, callback) => {
        if (authority.current || !authority.ready || manifest?.state !== 'RESERVED' ||
            (operation === 'create' && (kind !== ['network','data','config','mongo','runner'][manifest.identities.length] || name !== derived[kind]))) fail('INVALID_CONTROLLER_DISPATCH');
        await guard();
        if (authority.current || !authority.ready || manifest?.state !== 'RESERVED') fail('INVALID_CONTROLLER_DISPATCH');
        const token = Object.freeze({});
        const lease = { owner: authority, generation: ++authority.generation, operation, kind, name, claimed: false, consumed: false, revoked: false };
        authority.current = lease; authorities.set(token, lease);
        try { return await callback(token); }
        finally { attemptedDispatch = lease.consumed; lease.revoked = true; authority.current = undefined; authority.generation++; }
    };
    const persist = async () => {
        authority.ready = false; await guard();
        try { await store.append(sequence, validateManifest(manifest)); }
        catch { persistenceFailed = true; throw new Error('MANIFEST_PUBLICATION_UNCERTAIN'); }
        sequence++;
        await guard(); authority.ready = true;
    };
    try {
        await guard(); await store.reserve(runId); reserved = true; await guard();
        manifest = { schema: 1, runId, names: derived, state: 'RESERVED', identities: [] };
        await persist();
        await guard(); const collisions = await dispatch('inventory', undefined, undefined, token => docker.inventory(derived, token)); await guard();
        if (!Array.isArray(collisions)) throw Object.assign(new Error('DOCKER_NOT_ATTEMPTED_BLOCKED'), {code:'DOCKER_NOT_ATTEMPTED_BLOCKED',outcome:'not-attempted',phase:'inventory'});
        if (collisions.length) throw Object.assign(new Error('DOCKER_KNOWN_COLLISION'), {code:'DOCKER_KNOWN_COLLISION',outcome:'collision',phase:'inventory'});
        for (const kind of ['network','data','config','mongo','runner']) {
            await guard();
            await dispatch('create', kind, derived[kind], async authorization => {
            const receipt = await docker.createFresh(kind, derived[kind], { runId, project: derived.project, assertLock: guard, authorization });
            await guard();
            if (!receipt || receipt.created !== true || !['created,id,kind,name','created,evidence,id,kind,name'].includes(Object.keys(receipt).sort().join(',')) || receipt.kind !== kind || receipt.name !== derived[kind]) fail('AMBIGUOUS_CREATE_RECEIPT');
            const next = structuredClone(manifest);
            next.identities.push({ kind, name: receipt.name, id: receipt.id, ...(receipt.evidence ? { evidence: receipt.evidence } : {}) });
            manifest = validateManifest(next); await persist();
            });
        }
        manifest = advance(manifest, 'CREATED'); await persist();
        result = structuredClone(manifest);
    } catch (error) {
        authority.ready = false;
        failure = new Error(reserved ? 'RUN_UNRESOLVED_RESOURCES_PRESERVED' : 'RUN_RESERVATION_REFUSED');
        failure.state = 'UNRESOLVED'; failure.durableUnresolved = false;
        const code = diagnostic(error, 'code'), outcome = diagnostic(error, 'outcome'), phase = diagnostic(error, 'phase');
        if (code) failure.code = attemptedDispatch && code !== 'DOCKER_CREATE_UNCERTAIN_PRESERVED' ? 'DOCKER_CREATE_UNCERTAIN_PRESERVED' : code;
        failure.outcome = attemptedDispatch ? 'uncertain' : (outcome ?? 'not-attempted');
        failure.phase = persistenceFailed ? 'manifest' : (phase ?? 'controller');
        failure.resourcesMayExist = authority.anyMutation || (manifest?.identities.length ?? 0) > 0;
        if (persistenceFailed) failure.code = 'MANIFEST_PUBLICATION_UNCERTAIN';
        if (manifest && !persistenceFailed) {
            manifest.state = 'UNRESOLVED';
            try { await persist(); failure.durableUnresolved = true; }
            catch { failure.reporting = 'UNRESOLVED_NOT_DURABLY_RECORDED'; }
        }
    } finally {
        authority.active = false; authority.ready = false;
        try { await held.release(); } catch {
            const close = new Error('CONTROLLER_LOCK_RELEASE_FAILED');
            failure = failure ? new AggregateError([failure, close], 'RUN_AND_FINALIZATION_FAILED') : close;
        }
    }
    if (failure) throw failure;
    return result;
}

// File-backed store adapter: filesystem only, no Docker or database operations.
export class FileRunStore {
    constructor(root) { this.root = root; this.directory = undefined; }
    async reserve(runId) {
        if (this.directory) fail('STORE_ALREADY_RESERVED');
        this.directory = await reserveDirectory(this.root, runId);
    }
    async append(sequence, manifest) {
        if (!this.directory) fail('STORE_NOT_RESERVED');
        await appendManifest(this.directory, sequence, manifest);
    }
}
