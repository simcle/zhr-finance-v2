import { USER_ROLE, ACCOUNT_TYPE, ACCOUNT_STATUS } from '@zhr-finance/contracts';
import { AccountBalanceQueryError, AccountBalanceDataError, parseAccountBalanceQuery } from './account-balance-read-repository.js';

export function publicAccountBalanceReport(result) {
    const integer = value => { if (!Number.isSafeInteger(value) || value < 0) throw new AccountBalanceDataError(); return value; };
    if (typeof result.snapshotAt !== 'string' || new Date(result.snapshotAt).toISOString() !== result.snapshotAt) throw new AccountBalanceDataError();
    const invalid = () => { throw new AccountBalanceDataError(); };
    const string = value => typeof value === 'string' && value.trim().length > 0 ? value : invalid();
    const id = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value) ? value : invalid();
    const enumValue = (values, value) => Object.values(values).includes(value) ? value : invalid();
    if (!Array.isArray(result.rows) || result.rows.length > 100 || !Number.isInteger(result.pagination.limit) || result.pagination.limit < 1 || result.pagination.limit > 100 || result.rows.length > result.pagination.limit || typeof result.pagination.hasMore !== 'boolean' || (result.pagination.hasMore ? typeof result.pagination.nextCursor !== 'string' : result.pagination.nextCursor !== null)) invalid();
    if (result.accountCount !== result.activeAccountCount + result.inactiveAccountCount || result.rows.length > result.accountCount) invalid();
    if (result.appliedFilters.accountId !== null) id(result.appliedFilters.accountId);
    if (result.appliedFilters.type !== null) enumValue(ACCOUNT_TYPE, result.appliedFilters.type);
    if (result.appliedFilters.status !== null) enumValue(ACCOUNT_STATUS, result.appliedFilters.status);
    return { snapshotAt: result.snapshotAt,
        appliedFilters: { accountId: result.appliedFilters.accountId, type: result.appliedFilters.type, status: result.appliedFilters.status },
        totalBalance: integer(result.totalBalance), accountCount: integer(result.accountCount), activeAccountCount: integer(result.activeAccountCount), inactiveAccountCount: integer(result.inactiveAccountCount),
        rows: result.rows.map(row => ({ accountId: id(row.accountId), code: string(row.code), name: string(row.name), type: enumValue(ACCOUNT_TYPE, row.type), status: enumValue(ACCOUNT_STATUS, row.status), balance: integer(row.balance) })),
        pagination: { limit: result.pagination.limit, hasMore: result.pagination.hasMore, nextCursor: result.pagination.nextCursor } };
}
export async function registerAccountBalanceReportRoutes(app, { accountBalanceReport, guards }) {
    app.get('/account-balances', {
        onRequest: async (_request, reply) => { reply.header('Cache-Control', 'no-store'); },
        preHandler: [guards.requireAuth, guards.authorizeRoles(USER_ROLE.ADMIN, USER_ROLE.FINANCE)]
    }, async (request, reply) => {
        try {
            parseAccountBalanceQuery(request.query);
            return publicAccountBalanceReport(await accountBalanceReport.read(request.query));
        } catch (error) {
            const validation = error instanceof AccountBalanceQueryError;
            return reply.code(validation ? 400 : 500).send({ error: {
                code: validation ? 'VALIDATION_ERROR' : error instanceof AccountBalanceDataError ? 'ACCOUNT_BALANCE_DATA_INVALID' : 'INTERNAL_ERROR',
                message: validation ? error.message : 'Account balance report is unavailable.', requestId: request.id
            } });
        }
    });
}
