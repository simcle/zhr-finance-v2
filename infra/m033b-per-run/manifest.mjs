import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { NEXT, validateManifest, fail } from './contracts.mjs';
const filename = n => `manifest-${String(n).padStart(4, '0')}.json`;
async function privateDirectory(directory, io) {
    const s = await io.lstat(directory);
    if (!s.isDirectory() || s.isSymbolicLink() || s.uid !== process.getuid() || (s.mode & 0o777) !== 0o700) fail('PRIVATE_RUN_DIRECTORY_REQUIRED');
    return s;
}
// Read-only crash inspection. Any artifact, gap, invalid file or history mismatch
// is unresolved; inspection NEVER repairs, resumes, adopts or deletes anything.
export async function inspectHistory(directory, io = fs) {
    await privateDirectory(directory, io);
    const entries = (await io.readdir(directory)).sort();
    const finals = entries.filter(n => /^manifest-\d{4,}\.json$/.test(n));
    const temporary = entries.filter(n => /^\.publication-[a-f0-9-]{36}$/.test(n));
    if (finals.length + temporary.length !== entries.length || temporary.length !== finals.length) fail('UNRESOLVED_PUBLICATION_ARTIFACT');
    const snapshots = [], paired = new Set();
    for (let i = 0; i < finals.length; i++) {
        if (finals[i] !== filename(i)) fail('MANIFEST_SEQUENCE_GAP');
        const p = join(directory, finals[i]); const s = await io.lstat(p);
        if (!s.isFile() || s.isSymbolicLink() || s.uid !== process.getuid() || (s.mode & 0o777) !== 0o600 || s.nlink !== 2) fail('UNVERIFIED_MANIFEST_FILE');
        let match;
        for (const name of temporary) {
            const t = await io.lstat(join(directory, name));
            if (t.isFile() && !t.isSymbolicLink() && t.ino === s.ino && t.dev === s.dev) match = name;
        }
        if (!match || paired.has(match)) fail('UNVERIFIED_PUBLICATION_PAIR');
        paired.add(match);
        const snapshot = validateManifest(JSON.parse(await io.readFile(p, 'utf8')));
        if (directory.split('/').at(-1) !== snapshot.runId) fail('WRONG_RUN_HISTORY');
        verifyHistory(snapshots.at(-1), snapshot); snapshots.push(snapshot);
    }
    // A read cannot prove a previous process completed directory fsync. Never
    // authorize resume from these otherwise structurally valid files.
    return { status: 'OPERATOR_REVIEW_REQUIRED_NO_RESUME', snapshots };
}
export function verifyHistory(previous, manifest) {
    if (!previous) {
        if (manifest.state !== 'RESERVED' || manifest.identities.length) fail('INVALID_INITIAL_MANIFEST');
    } else if (previous.runId !== manifest.runId || previous.identities.some((r, i) => JSON.stringify(r) !== JSON.stringify(manifest.identities[i])) ||
        manifest.identities.length < previous.identities.length ||
        (previous.state !== manifest.state && !NEXT[previous.state].includes(manifest.state)) ||
        (previous.state === manifest.state && (previous.state !== 'RESERVED' || manifest.identities.length !== previous.identities.length + 1))) fail('MANIFEST_HISTORY_MISMATCH');
}
// Inject io only for fault tests. A live writer retains process-local durable
// sequence and inode evidence; a newly constructed writer NEVER resumes history.
export function manifestWriter(directory, io = fs) {
    let sequence = 0, previous, poisoned = false;
    const known = new Map(); let directoryIdentity;
    return { async append(n, value) {
        if (poisoned) fail('MANIFEST_WRITER_UNRESOLVED_NO_RETRY');
        let handle, dir;
        try {
            const manifest = validateManifest(value);
            if (n !== sequence || directory.split('/').at(-1) !== manifest.runId) fail('INVALID_MANIFEST_SEQUENCE');
            const metadata = await privateDirectory(directory, io);
            const identity = `${metadata.dev}:${metadata.ino}`;
            if (directoryIdentity && identity !== directoryIdentity) fail('MANIFEST_DIRECTORY_CHANGED');
            directoryIdentity = identity;
            const entries = await io.readdir(directory);
            if (entries.length !== known.size || entries.some(e => !known.has(e))) fail('UNRESOLVED_PUBLICATION_ARTIFACT');
            for (const [name, evidence] of known) {
                const s = await io.lstat(join(directory, name));
                if (!s.isFile() || s.isSymbolicLink() || s.ino !== evidence.ino || s.dev !== evidence.dev || s.nlink !== 2 ||
                    s.uid !== process.getuid() || (s.mode & 0o777) !== 0o600 || await io.readFile(join(directory, name), 'utf8') !== evidence.body) fail('MANIFEST_HISTORY_CHANGED');
            }
            verifyHistory(previous, manifest);
            const body = JSON.stringify(manifest, null, 2);
            const temporary = `.publication-${randomUUID()}`;
            handle = await io.open(join(directory, temporary), 'wx', 0o600);
            await handle.writeFile(body, 'utf8');
            await handle.sync();
            const inode = await handle.stat();
            await handle.close(); handle = undefined;
            // link() is same-filesystem atomic, fails EEXIST, never replaces.
            await io.link(join(directory, temporary), join(directory, filename(n)));
            dir = await io.open(directory, constants.O_RDONLY);
            await dir.sync(); // Unsupported durability is a failure, never ignored.
            await dir.close(); dir = undefined;
            const evidence = { ino: inode.ino, dev: inode.dev, body };
            known.set(temporary, evidence); known.set(filename(n), evidence);
            previous = structuredClone(manifest); sequence++;
        } catch {
            poisoned = true;
            throw new Error('MANIFEST_PUBLICATION_UNCERTAIN_RESOURCES_PRESERVED');
        } finally {
            // Closing descriptors is non-destructive. Keep all publication files.
            if (handle) await handle.close().catch(() => {});
            if (dir) await dir.close().catch(() => {});
        }
    } };
}
