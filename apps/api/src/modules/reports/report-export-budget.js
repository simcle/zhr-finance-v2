import { BSON } from 'mongodb';

export const EXPORT_MAX_ROWS = 10000;
export const EXPORT_MAX_BYTES = 10 * 1024 * 1024;
export const EXPORT_TIMEOUT_MS = 10000;
export class ReportExportError extends Error {
    constructor(code, status = 503) { super(code); this.code = code; this.status = status; }
}
export const exportLimit = () => { throw new ReportExportError('EXPORT_TOO_LARGE'); };

// Lifetime is preparation plus transport: the route releases this lease after reply completion.
export class ExportCapacity {
    constructor() { this.users = new Set(); }
    acquire(userId) {
        if (this.users.has(userId)) throw new ReportExportError('EXPORT_USER_BUSY', 429);
        if (this.users.size >= 2) throw new ReportExportError('EXPORT_CAPACITY_BUSY');
        this.users.add(userId);
        let released = false;
        return () => { if (!released) { released = true; this.users.delete(userId); } };
    }
}
// Fastify's reply thenable may resolve at writableEnded, before transport finish.
// Call after preparation cleanup; a slow response must still occupy its lease.
export function releaseOnResponseCompletion(response, release) {
    if (response.writableFinished || response.destroyed) { release(); return; }
    const complete = () => {
        response.removeListener('finish', complete);
        response.removeListener('close', complete);
        release();
    };
    response.once('finish', complete);
    response.once('close', complete);
}
export function createExportContext({signal, timeoutMS = EXPORT_TIMEOUT_MS, clock = () => performance.now()} = {}) {
    if (!Number.isFinite(timeoutMS) || timeoutMS <= 0 || timeoutMS > EXPORT_TIMEOUT_MS) {
        throw new TypeError('Export timeout must be positive and at most 10000 milliseconds.');
    }
    const controller = new AbortController(), deadline = clock() + timeoutMS;
    const cancel = () => controller.abort(new ReportExportError('EXPORT_CANCELLED', 499));
    if (signal?.aborted) cancel(); else signal?.addEventListener('abort', cancel, {once:true});
    const timer = setTimeout(() => controller.abort(new ReportExportError('EXPORT_TIMEOUT')), timeoutMS);
    let inputBytes = 0;
    const context = {
        signal:controller.signal,
        check() {
            if (!controller.signal.aborted && clock() >= deadline) controller.abort(new ReportExportError('EXPORT_TIMEOUT'));
            if (controller.signal.aborted) throw controller.signal.reason;
        },
        options(session) { this.check(); return {session,maxTimeMS:5000,signal:controller.signal}; },
        async wait(promise) {
            promise=Promise.resolve(promise);promise.catch(()=>{});
            let abort;
            try {
                this.check();
                return await Promise.race([promise, new Promise((_,reject) => {
                    abort = () => reject(controller.signal.reason);
                    controller.signal.addEventListener('abort',abort,{once:true});
                })]);
            } finally { controller.signal.removeEventListener('abort',abort); }
        },
        input(row) { this.check(); inputBytes += BSON.calculateObjectSize(row); if (inputBytes > EXPORT_MAX_BYTES) exportLimit(); },
        dispose() { clearTimeout(timer); signal?.removeEventListener('abort',cancel); }
    };
    return context;
}
export const reportWait = (context, promise) => context ? context.wait(promise) : promise;
export async function boundedRead(cursor, context, cap = EXPORT_MAX_ROWS, retain = true) {
    const rows = []; let count = 0;
    try {
        const iterator = cursor[Symbol.asyncIterator]();
        while (true) {
            const next = await context.wait(iterator.next()); context.check();
            if (next.done) break;
            if (++count > cap) exportLimit();
            context.input(next.value); if (retain) rows.push(next.value);
        }
        return rows;
    } finally { await cursor.close(); }
}
export async function* exportRows(cursor, context, cap = EXPORT_MAX_ROWS) {
    const iterator = cursor[Symbol.asyncIterator](); let count = 0;
    while (true) {
        const next = await context.wait(iterator.next()); context.check();
        if (next.done) return;
        if (++count > cap) exportLimit();
        context.input(next.value); yield next.value;
    }
}
export async function reportSnapshot(client, context, callback) {
    const session = client.startSession();
    const options = {readPreference:'primary',readConcern:{level:'snapshot'}};
    try {
        if (!context) return await session.withTransaction(() => callback(session),options);
        context.check();
        // Export uses one attempt, without the driver's potentially long transaction retry loop.
        session.startTransaction({...options,maxCommitTimeMS:5000});
        try {
            const result = await callback(session); context.check();
            // The driver's commit API does not accept AbortSignal. Await its settlement
            // before abort/endSession rather than run concurrent operations on a session.
            // Deadline expiry still rejects the export before any CSV can be returned.
            await session.commitTransaction(); context.check();
            return result;
        } catch (error) {
            if (session.inTransaction()) { try { await session.abortTransaction(); } catch {} }
            throw error;
        }
    } finally { await session.endSession(); }
}
