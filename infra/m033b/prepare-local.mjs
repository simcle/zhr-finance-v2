// FUTURE LOCAL FILE WRITES ONLY. Not executed during infrastructure preparation.
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

if (process.argv.slice(2).join(' ') !== '--confirm PREPARE_M033B_LOCAL_SECRETS') {
    process.stderr.write('Explicit local-secret preparation confirmation required.\n'); process.exitCode = 1;
} else {
    const directory = fileURLToPath(new URL('./.local/', import.meta.url));
    try {
        // No recursive mkdir: existing/partial configuration is never overwritten.
        await mkdir(directory, { mode: 0o700 });
        for (const name of ['bootstrap-password', 'test-password']) {
            await writeFile(`${directory}${name}`, `${randomBytes(32).toString('base64url')}\n`, { flag: 'wx', mode: 0o600 });
        }
        await writeFile(`${directory}repl-key`, `${randomBytes(512).toString('base64')}\n`, { flag: 'wx', mode: 0o600 });
        process.stdout.write('Test-only secret files prepared; no database or Docker operations performed.\n');
    } catch { process.stderr.write('Local-secret preparation refused or partial; inspect privately, do not overwrite.\n'); process.exitCode = 1; }
}
