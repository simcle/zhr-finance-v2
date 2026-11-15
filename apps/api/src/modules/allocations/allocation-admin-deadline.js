import { performance } from 'node:perf_hooks';
import { adminError } from './allocation-admin-domain.js';

// Cooperative admission/continuation budgets, NOT a strict wall-clock return
// guarantee. commitTransaction/abortTransaction/endSession cannot accept a
// signal in this driver. Finite transport limits + maxCommitTimeMS bound their
// attempts, but in-flight acknowledgement/cleanup may overrun the 15s cutoff.
export const ADMIN_BUDGETS = Object.freeze({ overallMS: 15000, transactionMS: 8000, commitMS: 4000, reconciliationMS: 3000, attempts: 3, commitAttempts: 2 });
export class AdminDeadlineError extends Error {
    constructor(phase) { super('Administrative operation budget expired'); this.name = 'AdminDeadlineError'; this.code = 'ADMIN_OUTCOME_UNKNOWN'; this.phase = phase; }
}
export function assertAdminTransport(client) {
    // These supported driver transport settings bound uninterruptible commit /
    // abort I/O. timeoutMS and CSOT are disabled in the installed driver.
    const options = client.options;
    if (!options || ['socketTimeoutMS', 'serverSelectionTimeoutMS', 'waitQueueTimeoutMS', 'connectTimeoutMS'].some(key =>
        !Number.isSafeInteger(options[key]) || options[key] < 1 || options[key] > 1000) ||
        options.maxAdaptiveRetries !== 0 || options.retryReads !== false || options.retryWrites !== false) throw adminError('ADMIN_DATA_INVALID');
}
export class AdminDeadline {
    constructor({ now = () => performance.now(), schedule = setTimeout, cancel = clearTimeout } = {}) {
        this.now = now; this.schedule = schedule; this.cancel = cancel;
        this.end = now() + ADMIN_BUDGETS.overallMS; this.deadlines = {};
        this.enter('transaction');
    }
    enter(phase) {
        this.cancel(this.timer);
        this.phase = phase;
        this.deadlines[phase] ??= Math.min(this.end, this.now() + ADMIN_BUDGETS[`${phase}MS`]);
        this.controller = new AbortController();
        const remaining = Math.max(0, this.deadlines[phase] - this.now());
        if (!remaining) this.controller.abort(new AdminDeadlineError(phase));
        else { this.timer = this.schedule(() => this.controller.abort(new AdminDeadlineError(phase)), remaining); this.timer?.unref?.(); }
    }
    remaining() { return Math.max(0, Math.min(this.end, this.deadlines[this.phase]) - this.now()); }
    check() { if (this.controller.signal.aborted || !this.remaining()) throw new AdminDeadlineError(this.phase); }
    options(options = {}) { this.check(); return { ...options, signal: this.controller.signal, maxTimeMS: Math.max(1, Math.floor(this.remaining())) }; }
    close() { this.cancel(this.timer); }
}

// Per-command facades leave shared repositories/client options untouched. Every
// collection await checks the budget; cursors inherit supported AbortSignal and
// server maxTimeMS. No Promise.race implies rollback or I/O cancellation.
export function deadlineCollection(collection, budget, name, onDuplicate) {
    return new Proxy(collection, { get(target, property) {
        const method = target[property];
        if (typeof method !== 'function') return method;
        return (...args) => {
            const optionIndex = ['find', 'findOne', 'countDocuments', 'insertOne'].includes(property) ? 1 : property === 'listIndexes' ? 0 : 2;
            args[optionIndex] = budget.options(args[optionIndex]);
            const result = method.apply(target, args);
            if (result?.then) return result.catch(error => { if (error?.code === 11000) onDuplicate(error, name, property); throw error; });
            if (result?.toArray) {
                const cursor = result;
                const toArray = cursor.toArray.bind(cursor);
                cursor.toArray = async () => { budget.check(); return toArray(); };
            }
            return result;
        };
    } });
}

export async function runAdminTransaction(session, budget, callback, diagnostic) {
    const transient = error => error?.hasErrorLabel?.('TransientTransactionError') === true;
    const unknown = error => error?.hasErrorLabel?.('UnknownTransactionCommitResult') === true;
    async function abort() {
        if (session.inTransaction()) {
            try { await session.abortTransaction(); }
            catch { diagnostic('ADMIN_ABORT_FAILED'); }
        }
    }
    for (let attempt = 0; attempt < ADMIN_BUDGETS.attempts; attempt++) {
        budget.enter('transaction'); budget.check();
        session.startTransaction({ readPreference: 'primary', readConcern: { level: 'snapshot' },
            writeConcern: { w: 'majority' }, maxCommitTimeMS: Math.min(ADMIN_BUDGETS.commitMS, Math.floor(budget.remaining())) });
        let value;
        try { value = await callback(); budget.check(); }
        catch (error) {
            await abort();
            if (!transient(error) || attempt + 1 === ADMIN_BUDGETS.attempts) throw error;
            budget.check(); continue;
        }
        budget.enter('commit');
        let restart = false;
        for (let commit = 0; commit < ADMIN_BUDGETS.commitAttempts; commit++) {
            try {
                budget.check();
                await session.commitTransaction();
                // Acknowledged success remains success even if acknowledgement
                // arrived after the cooperative deadline.
                return value;
            } catch (error) {
                if (unknown(error)) {
                    if (commit + 1 === ADMIN_BUDGETS.commitAttempts) throw error;
                    budget.check(); continue; // Retry commit of SAME transaction only.
                }
                if (transient(error) && attempt + 1 < ADMIN_BUDGETS.attempts) { await abort(); restart = true; break; }
                throw error;
            }
        }
        if (!restart) throw new AdminDeadlineError('commit');
    }
    throw new AdminDeadlineError('transaction');
}
