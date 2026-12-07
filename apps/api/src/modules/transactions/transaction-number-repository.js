import { ClientSession, MongoClient, ObjectId } from 'mongodb';
import { performance } from 'node:perf_hooks';
import {
    transactionNumberPrefix, validatePostingTimestamp, wibPostingDate, transactionNumberNamespace,
    validateTransactionNumberCounter, formatTransactionNumber, recognizeTransactionNumber,
    nextTransactionNumberSequence
} from '../../../../../packages/contracts/src/transaction-number.js';

export const MAX_INTEGRITY_CANDIDATES = 128;
const NUMBER_INDEX = 'uq_financial_transaction_number';
const COUNTERS = 'transaction_number_counters';
const DEADLINE_MS = 5000;
const transactionScopes = new WeakMap();

// Private repository classifications. Route mapping is deliberately not implemented here.
export class TransactionNumberRepositoryError extends Error {
    constructor(code, message, kind = code) {
        super(message);
        this.name = 'TransactionNumberRepositoryError';
        this.code = code;
        this.kind = kind;
    }
}
const failure = (code, message, kind) => { throw new TransactionNumberRepositoryError(code, message, kind); };
const invalid = () => failure('TRANSACTION_NUMBER_DATA_INVALID', 'Transaction numbering data is inconsistent.');
const unavailable = () => failure('TRANSACTION_NUMBER_NOT_READY', 'Transaction numbering prerequisites are unavailable.');
const labelled = error => error?.hasErrorLabel?.('UnknownTransactionCommitResult') ||
    error?.hasErrorLabel?.('TransientTransactionError');

export function transactionNumberProbeSpec({ transactionType, operationAt }) {
    const at = validatePostingTimestamp(operationAt), postingDateWib = wibPostingDate(at);
    const namespace = transactionNumberNamespace(transactionType, postingDateWib);
    const head = `${transactionNumberPrefix(transactionType)}-${postingDateWib.replaceAll('-', '')}`;
    return {
        scope: { transactionType, postingDateWib, namespace, lower: head + '-', upper: head + '.' },
        filter: { transactionNo: { $gte: head + '-', $lt: head + '.' } },
        projection: { _id: 1, transactionNo: 1, type: 1, postedAt: 1 },
        sort: { transactionNo: -1 }, collation: { locale: 'simple' },
        hint: NUMBER_INDEX, limit: MAX_INTEGRITY_CANDIDATES + 1, maxTimeMS: DEADLINE_MS
    };
}
function probeCursor(collection, spec, options = {}) {
    return collection.find(spec.filter, {
        projection: spec.projection, maxTimeMS: spec.maxTimeMS,
        comment: 'transaction-number-integrity', ...options
    }).collation(spec.collation).hint(spec.hint).sort(spec.sort).limit(spec.limit);
}
function ixscan(plan) {
    if (!plan || typeof plan !== 'object') return null;
    if (plan.stage === 'IXSCAN') return plan;
    for (const value of Object.values(plan)) {
        const found = ixscan(value);
        if (found) return found;
    }
    return null;
}
const incompatibleIndex = index => index.sparse === true || index.hidden === true ||
    index.partialFilterExpression !== undefined || index.expireAfterSeconds !== undefined ||
    index.collation && index.collation.locale !== 'simple';
function normalCollection(metadata) {
    return metadata?.type === 'collection' && !metadata.options?.capped && !metadata.options?.timeseries &&
        !metadata.options?.clusteredIndex && (!metadata.options?.collation || metadata.options.collation.locale === 'simple');
}
async function prerequisites(database, { counters = true, spec } = {}) {
    try {
        const hello = await database.command({ hello: 1 }, { maxTimeMS: DEADLINE_MS });
        if (hello.isWritablePrimary !== true || typeof hello.setName !== 'string' || hello.msg === 'isdbgrid' ||
            !Number.isInteger(hello.logicalSessionTimeoutMinutes) || hello.logicalSessionTimeoutMinutes < 1) unavailable();
        const metadata = await database.listCollections({ name: { $in: [COUNTERS, 'financial_transactions'] } },
            { nameOnly: false, maxTimeMS: DEADLINE_MS }).toArray();
        const physical = metadata.find(row => row.name === 'financial_transactions');
        if (!normalCollection(physical)) unavailable();
        const financial = database.collection('financial_transactions');
        const number = (await financial.listIndexes({ maxTimeMS: DEADLINE_MS }).toArray()).find(row => row.name === NUMBER_INDEX);
        if (!number || JSON.stringify(number.key) !== '{"transactionNo":1}' || number.unique !== true || incompatibleIndex(number)) unavailable();
        const checkSpec = spec ?? transactionNumberProbeSpec({ transactionType: 'CASH_IN', operationAt: new Date('2000-01-01T00:00:00Z') });
        // Planner-only metadata check: no session, no data execution, no financial read snapshot claim.
        const plan = await probeCursor(financial, checkSpec).explain('queryPlanner');
        const index = ixscan(plan.queryPlanner?.winningPlan);
        if (!index || index.indexName !== NUMBER_INDEX || index.isMultiKey !== false ||
            !Array.isArray(index.multiKeyPaths?.transactionNo) || index.multiKeyPaths.transactionNo.length !== 0) unavailable();
        const counter = metadata.find(row => row.name === COUNTERS);
        if (counter) {
            if (!normalCollection(counter) || Object.keys(counter.options ?? {}).some(key => key !== 'collation')) unavailable();
            const indexes = await database.collection(COUNTERS).listIndexes({ maxTimeMS: DEADLINE_MS }).toArray();
            const primary = indexes[0];
            // The built-in _id_ catalog legitimately omits unique:true on normal collections.
            if (indexes.length !== 1 || primary.name !== '_id_' || JSON.stringify(primary.key) !== '{"_id":1}' ||
                primary.unique === false || incompatibleIndex(primary)) unavailable();
        } else if (counters) unavailable();
        return { counterExists: Boolean(counter) };
    } catch (error) {
        if (error instanceof TransactionNumberRepositoryError || labelled(error)) throw error;
        unavailable();
    }
}
export async function assertTransactionNumberPrerequisites(database, { spec } = {}) {
    await prerequisites(database, { spec });
}
export async function initializeTransactionNumberCounters(database) {
    const existing = await prerequisites(database, { counters: false });
    if (!existing.counterExists) {
        try { await database.createCollection(COUNTERS); }
        catch (error) { if (error.code !== 48) unavailable(); }
    }
    await assertTransactionNumberPrerequisites(database);
}
function activeSession(session, client) {
    if (!(session instanceof ClientSession) || session.client !== client || session.hasEnded || !session.inTransaction()) {
        failure('TRANSACTION_NUMBER_TRANSACTION_REQUIRED', 'An active transaction on the intended client is required.');
    }
}
function validateCounter(record, scope) {
    try { return validateTransactionNumberCounter(record, { transactionType: scope.transactionType, postingDateWib: scope.postingDateWib }); }
    catch { invalid(); }
}
function classify(rows, scope) {
    if (rows.length > MAX_INTEGRITY_CANDIDATES + 1) invalid();
    let previous = null;
    for (let i = 0; i < Math.min(rows.length, MAX_INTEGRITY_CANDIDATES); i++) {
        const row = rows[i];
        if (!row || Object.getPrototypeOf(row) !== Object.prototype ||
            JSON.stringify(Object.keys(row).sort()) !== '["_id","postedAt","transactionNo","type"]' ||
            !(row._id instanceof ObjectId) || row.type !== scope.transactionType || typeof row.transactionNo !== 'string' ||
            !row.transactionNo.startsWith(scope.lower) || row.transactionNo >= scope.upper ||
            previous !== null && previous <= row.transactionNo) invalid();
        let value;
        try {
            value = recognizeTransactionNumber(row.transactionNo, scope.transactionType);
            validatePostingTimestamp(row.postedAt);
        } catch { invalid(); }
        if (value.postingDateWib !== scope.postingDateWib) invalid();
        previous = row.transactionNo;
        if (value.format === 'legacy') continue;
        if (wibPostingDate(row.postedAt) !== scope.postingDateWib) invalid();
        return value.sequence;
    }
    if (rows.length > MAX_INTEGRITY_CANDIDATES) {
        failure('INTEGRITY_PROBE_BUDGET_EXCEEDED', 'Numbering integrity could not be established within the inspection budget.');
    }
    return null;
}

export class TransactionNumberRepository {
    constructor({ client, databaseName }) {
        if (!(client instanceof MongoClient) || typeof databaseName !== 'string' || !databaseName.trim()) {
            throw new TypeError('An intended MongoDB client and database name are required');
        }
        this.client = client;
        this.database = client.db(databaseName);
        this.counters = this.database.collection(COUNTERS);
        this.transactions = this.database.collection('financial_transactions');
    }
    async allocate({ transactionType, operationAt, session }) {
        activeSession(session, this.client);
        const transaction = session.transaction;
        const requireSameTransaction = () => {
            activeSession(session, this.client);
            if (session.transaction !== transaction) {
                failure('TRANSACTION_NUMBER_TRANSACTION_REQUIRED', 'The supplied transaction changed during allocation.');
            }
        };
        const spec = transactionNumberProbeSpec({ transactionType, operationAt }), scope = spec.scope;
        // MongoDB7.8 creates a new Transaction object for each startTransaction/driver retry.
        let state = transactionScopes.get(session.transaction);
        if (!state) { state = { lastKey: null, busy: false, failed: false }; transactionScopes.set(session.transaction, state); }
        if (state.busy || state.failed || state.lastKey !== null && scope.namespace <= state.lastKey) {
            failure('TRANSACTION_NUMBER_TRANSACTION_REQUIRED', 'Allocate distinct namespaces sequentially in canonical order.');
        }
        state.busy = true;
        try {
            // New-write preflight only. Caller must perform authoritative replay BEFORE invoking us.
            // Metadata/planner calls intentionally have no financial session; all data operations below do.
            await assertTransactionNumberPrerequisites(this.database, { spec });
            requireSameTransaction();
            const record = await this.counters.findOne({ _id: scope.namespace }, { session, maxTimeMS: DEADLINE_MS });
            const counter = record === null ? null : validateCounter(record, scope);
            requireSameTransaction();
            let rows;
            try { rows = await probeCursor(this.transactions, spec, { session }).toArray(); }
            catch (error) { if (labelled(error)) throw error; unavailable(); }
            const highest = classify(rows, scope);
            requireSameTransaction();
            let sequence;
            if (counter === null) {
                if (highest !== null) invalid();
                sequence = 1;
                const initial = { _id: scope.namespace, transactionType, postingDateWib: scope.postingDateWib, lastIssued: sequence };
                let result;
                try { result = await this.counters.insertOne(initial, { session }); }
                catch (error) {
                    if (labelled(error)) throw error;
                    if (error.code === 11000 && JSON.stringify(error.keyPattern) === '{"_id":1}' &&
                        error.keyValue?._id === scope.namespace) {
                        failure('TRANSACTION_NUMBER_COUNTER_CONFLICT', 'Counter initialization conflicted.', 'INITIALIZATION');
                    }
                    throw error;
                }
                if (result.acknowledged !== true || result.insertedId !== scope.namespace) invalid();
            } else {
                if (highest === null || counter.lastIssued !== highest) invalid();
                sequence = nextTransactionNumberSequence(counter.lastIssued);
                const updated = await this.counters.findOneAndUpdate({ _id: scope.namespace, transactionType,
                    postingDateWib: scope.postingDateWib, lastIssued: counter.lastIssued }, { $inc: { lastIssued: 1 } },
                { session, returnDocument: 'after', includeResultMetadata: false, maxTimeMS: DEADLINE_MS });
                if (updated === null) failure('TRANSACTION_NUMBER_COUNTER_CONFLICT', 'Counter compare-and-update conflicted.', 'CAS');
                if (validateCounter(updated, scope).lastIssued !== sequence) invalid();
            }
            requireSameTransaction();
            state.lastKey = scope.namespace;
            return formatTransactionNumber(transactionType, scope.postingDateWib, sequence);
        } catch (error) { state.failed = true; throw error; }
        finally { state.busy = false; }
    }
}

// Admission helper only: it never opens, aborts, commits or replays a transaction.
export function createTransactionNumberRetryBudget({ now = () => performance.now() } = {}) {
    const started = now();
    if (!Number.isFinite(started)) throw new TypeError('A finite monotonic clock is required');
    let attempts = 0;
    const assertAdmission = () => {
        const current = now();
        if (!Number.isFinite(current) || current < started || current - started >= 120000) {
            failure('TRANSACTION_NUMBER_BUSY', 'Transaction numbering retry admission expired.');
        }
    };
    return Object.freeze({ assertAdmission, beginAttempt() {
        assertAdmission();
        if (attempts >= 3) failure('TRANSACTION_NUMBER_BUSY', 'Transaction numbering retry attempts exhausted.');
        return ++attempts;
    } });
}
export function canRetryTransactionNumberConflict(error, session) {
    return error instanceof TransactionNumberRepositoryError && error.code === 'TRANSACTION_NUMBER_COUNTER_CONFLICT' &&
        ['INITIALIZATION', 'CAS'].includes(error.kind) && !labelled(error) &&
        session instanceof ClientSession && !session.hasEnded && !session.inTransaction() &&
        session.transaction.state === 'TRANSACTION_ABORTED';
}
