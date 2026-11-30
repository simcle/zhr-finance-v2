import {reportSnapshot,boundedRead,EXPORT_MAX_ROWS} from './report-export-budget.js';
import { ObjectId } from 'mongodb';
import { ACCOUNT_TYPE, ACCOUNT_STATUS } from '@zhr-finance/contracts';

export class AccountBalanceQueryError extends Error {}
export class AccountBalanceDataError extends Error {}
const fail = () => { throw new AccountBalanceDataError('Account balance data is invalid.'); };
const validId = value => typeof value === 'string' && /^[a-fA-F0-9]{24}$/.test(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.trim().length > 0;
const filtersOf = query => ({ accountId: query.accountId ?? null, type: query.type ?? null, status: query.status ?? null });
const scope = filters => JSON.stringify(filters);
export function parseAccountBalanceQuery(query = {}) {
    const bad = () => { throw new AccountBalanceQueryError('Invalid account balance report query.'); };
    if (Object.keys(query).some(key => !['accountId', 'type', 'status', 'limit', 'cursor'].includes(key))) bad();
    if (query.accountId !== undefined && !validId(query.accountId)) bad();
    for (const [key, values] of [['type', ACCOUNT_TYPE], ['status', ACCOUNT_STATUS]]) {
        if (query[key] !== undefined && !Object.values(values).includes(query[key])) bad();
    }
    if (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9]\d{0,2}$/.test(query.limit) || +query.limit > 100)) bad();
    const filters = filtersOf(query);
    if (filters.accountId) filters.accountId = filters.accountId.toLowerCase();
    let after = null;
    if (query.cursor !== undefined) {
        if (typeof query.cursor !== 'string' || query.cursor.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(query.cursor)) bad();
        try {
            const decoded = Buffer.from(query.cursor, 'base64url');
            if (decoded.toString('base64url') !== query.cursor) bad();
            after = JSON.parse(decoded.toString('utf8'));
            if (!after || Object.keys(after).sort().join(',') !== 'accountId,code,scope,v' || after.v !== 1 || !validId(after.accountId) || after.accountId !== after.accountId.toLowerCase() || !text(after.code) || after.code.length > 32 || after.scope !== scope(filters)) bad();
        } catch { bad(); }
    }
    return { filters, limit: query.limit === undefined ? 50 : +query.limit, after };
}
const compare = (a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0;
export function buildAccountBalanceReport(accounts, guards, parsed, snapshotAt) {
    const map = new Map(), balances = new Map();
    for (const account of accounts) {
        if (!(account._id instanceof ObjectId) || !text(account.code) || account.code.length > 32 || !text(account.name) || !Object.values(ACCOUNT_TYPE).includes(account.type) || !Object.values(ACCOUNT_STATUS).includes(account.status)) fail();
        const accountId = account._id.toHexString();
        if (map.has(accountId)) fail();
        map.set(accountId, account);
    }
    for (const guard of guards) {
        if (!(guard.accountId instanceof ObjectId) || !integer(guard.balance) || !integer(guard.version)) fail();
        const accountId = guard.accountId.toHexString();
        if (!map.has(accountId) || balances.has(accountId)) fail();
        balances.set(accountId, guard.balance);
    }
    let total = 0n, activeAccountCount = 0, inactiveAccountCount = 0;
    const matched = [];
    for (const [accountId, account] of map) {
        if (Object.entries(parsed.filters).some(([key, value]) => value !== null && (key === 'accountId' ? accountId : account[key]) !== value)) continue;
        const balance = balances.get(accountId) ?? 0;
        total += BigInt(balance);
        if (total > BigInt(Number.MAX_SAFE_INTEGER)) fail();
        if (account.status === 'ACTIVE') activeAccountCount++; else inactiveAccountCount++;
        matched.push({ accountId, code: account.code, name: account.name, type: account.type, status: account.status, balance });
    }
    matched.sort(compare);
    const candidates = parsed.after ? matched.filter(row => compare(row, parsed.after) > 0) : matched;
    const rows = candidates.slice(0, parsed.limit), hasMore = candidates.length > rows.length;
    const last = rows.at(-1);
    const nextCursor = hasMore ? Buffer.from(JSON.stringify({ v: 1, code: last.code, accountId: last.accountId, scope: scope(parsed.filters) })).toString('base64url') : null;
    return { snapshotAt, appliedFilters: parsed.filters, totalBalance: Number(total), accountCount: matched.length, activeAccountCount, inactiveAccountCount, rows,
        pagination: { limit: parsed.limit, hasMore, nextCursor } };
}

export class AccountBalanceReadRepository {
    constructor({ client, databaseName, now = () => new Date() }) {
        if (!client || !databaseName) throw new TypeError('MongoDB client and databaseName required.');
        this.client = client; this.now = now;
        const db = client.db(databaseName);
        this.accounts = db.collection('physical_accounts');
        this.balances = db.collection('physical_account_balances');
    }
    readForExport(query,context) { return this.read(query,context); }
    async read(query = {},context) {
        const parsed = parseAccountBalanceQuery(query);
        if(context)parsed.limit=EXPORT_MAX_ROWS; // Internal collector only; public query/DTO caps stay 100.
        return reportSnapshot(this.client,context,async session => {
            const options=context?context.options(session):{session,maxTimeMS:5000};
            // Global validation remains before filters, including duplicate/orphan guards.
            let accountCursor=this.accounts.find({},{...options,projection:{_id:1,code:1,name:1,type:1,status:1}});
            if(context)accountCursor=accountCursor.limit(EXPORT_MAX_ROWS+1);
            const accounts=context?await boundedRead(accountCursor,context):await accountCursor.toArray();
            let guardCursor=this.balances.find({},{...options,projection:{accountId:1,balance:1,version:1}});
            if(context)guardCursor=guardCursor.limit(EXPORT_MAX_ROWS+1);
            const guards=context?await boundedRead(guardCursor,context):await guardCursor.toArray();
            return buildAccountBalanceReport(accounts,guards,parsed,this.now().toISOString());
        });
    }
}
