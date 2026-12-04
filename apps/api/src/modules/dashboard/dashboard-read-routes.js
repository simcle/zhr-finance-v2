import { publicCashInReporting } from '../reports/cash-in-reporting-read.js';
import { USER_ROLE } from '@zhr-finance/contracts';
import { parseDashboardQuery, DashboardQueryError, DashboardDataError } from './dashboard-read-repository.js';
// Transport allowlists apply even to injected adapters. Guards and internal metadata never leave this boundary.
export function publicDashboard(result) {
    const allocation = row => ({ allocationId: row.allocationId, parentId: row.parentId, name: row.name, status: row.status, balance: row.balance, path: row.path.map(p => ({ id: p.id, name: p.name })) });
    return { ...publicCashInReporting(result,result.activity.find(row=>row.type==='CASH_IN')), snapshotAt: result.snapshotAt, month: result.month, periodStart: result.periodStart, periodEndExclusive: result.periodEndExclusive, timezone: result.timezone,
        physicalTotal: result.physicalTotal, allocationTotal: result.allocationTotal,
        physicalAccounts: result.physicalAccounts.map(row => ({ accountId: row.accountId, code: row.code, name: row.name, type: row.type, status: row.status, balance: row.balance })),
        allocationLeaves: result.allocationLeaves.map(allocation), allocationGroups: result.allocationGroups.map(allocation),
        activity: result.activity.map(row => ({ type: row.type, count: row.count, amount: row.amount })), netExternalMovement: result.netExternalMovement,
        recentTransactions: result.recentTransactions.map(row => ({ id: row.id, transactionNo: row.transactionNo, type: row.type, status: row.status, amount: row.amount, postedAt: row.postedAt })) };
}
export async function registerDashboardReadRoutes(app, { dashboard, guards }) {
    if (typeof dashboard?.overview !== 'function' || typeof guards?.requireAuth !== 'function' || typeof guards?.authorizeRoles !== 'function') throw new TypeError('Dashboard read repository and authentication guards required.');
    app.get('/overview', { onRequest: async (_request, reply) => { reply.header('Cache-Control', 'no-store'); }, preHandler: [guards.requireAuth, guards.authorizeRoles(USER_ROLE.ADMIN, USER_ROLE.FINANCE)] }, async (request, reply) => {
        try { parseDashboardQuery(request.query); return publicDashboard(await dashboard.overview(request.query)); }
        catch (error) {
            if (!(error instanceof DashboardQueryError) && !(error instanceof DashboardDataError) && error?.code!=='REVISION_DATA_INVALID') throw error;
            return reply.code(error instanceof DashboardQueryError ? 400 : 500).send({ error: { code: error instanceof DashboardQueryError ? 'VALIDATION_ERROR' : 'DASHBOARD_DATA_INVALID', message: error instanceof DashboardQueryError ? error.message : 'Dashboard financial data is unavailable.', requestId: request.id } });
        }
    });
}
