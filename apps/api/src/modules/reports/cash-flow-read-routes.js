import { publicCashOutReporting, publicCashInReporting } from './transaction-reporting-read.js';
import { USER_ROLE } from '@zhr-finance/contracts';
import { parseCashFlowQuery, CashFlowQueryError, CashFlowDataError } from './cash-flow-read-repository.js';
export function publicCashFlow(result) {
    const integer = value => { if (!Number.isSafeInteger(value)) throw new CashFlowDataError(); return value; };
    const nonnegative = value => { if (integer(value) < 0) throw new CashFlowDataError(); return value; };
    const metric = row => ({ amount: nonnegative(row.amount), count: nonnegative(row.count) });
    const period = parseCashFlowQuery({ month: result.month });
    if (result.timezone !== period.timezone || result.periodStart !== period.periodStart.toISOString() || result.periodEndExclusive !== period.periodEndExclusive.toISOString() || result.dateBasis !== 'postedAt' || result.status !== 'POSTED' || typeof result.cutoffExclusive !== 'string' || new Date(result.cutoffExclusive).toISOString() !== result.cutoffExclusive) throw new CashFlowDataError();
    const cashIn=publicCashInReporting(result.totals,result.totals.cashIn),cashOut=publicCashOutReporting(result.totals,result.totals.cashOut);
    if(BigInt(integer(result.totals.netExternalMovement))!==BigInt(cashIn.netCashIn)-BigInt(cashOut.netCashOut))throw new CashFlowDataError();
    return { month: result.month, timezone: result.timezone, periodStart: result.periodStart,
        periodEndExclusive: result.periodEndExclusive, cutoffExclusive: result.cutoffExclusive,
        dateBasis: result.dateBasis, status: result.status,
        totals: { ...cashIn,...cashOut, cashIn: metric(result.totals.cashIn), cashOut: metric(result.totals.cashOut),
            bookTransfer: metric(result.totals.bookTransfer), allocationReallocation: metric(result.totals.allocationReallocation),
            netExternalMovement: integer(result.totals.netExternalMovement), transactionCount: nonnegative(result.totals.transactionCount) },
        daily: result.daily.map((row, index) => {
            const date = new Date(period.periodStart.getTime() + index * 86400000 + 7 * 3600000).toISOString().slice(0, 10);
            if (row.date !== date || !date.startsWith(result.month + '-')) throw new CashFlowDataError();
            const cashIn=publicCashInReporting(row,row.cashIn),cashOut=publicCashOutReporting(row,row.cashOut);
            if(BigInt(integer(row.netExternalMovement))!==BigInt(cashIn.netCashIn)-BigInt(cashOut.netCashOut))throw new CashFlowDataError();
            return { ...cashIn,...cashOut, date: row.date, cashIn: metric(row.cashIn), cashOut: metric(row.cashOut), netExternalMovement: integer(row.netExternalMovement) };
        }) };
}
export async function registerCashFlowReadRoutes(app, { cashFlow, guards }) {
    if (typeof cashFlow?.read !== 'function' || typeof guards?.requireAuth !== 'function' || typeof guards?.authorizeRoles !== 'function') throw new TypeError('Cash flow repository and authentication guards required.');
    app.get('/cash-flow', {
        onRequest: async (_request, reply) => { reply.header('Cache-Control', 'no-store'); },
        preHandler: [guards.requireAuth, guards.authorizeRoles(USER_ROLE.ADMIN, USER_ROLE.FINANCE)]
    }, async (request, reply) => {
        try { const period = parseCashFlowQuery(request.query); const result = await cashFlow.read(request.query); if (result.month !== period.month) throw new CashFlowDataError(); return publicCashFlow(result); }
        catch (error) {
            if(error?.code==='REVISION_LIMIT_EXCEEDED')return reply.code(409).send({error:{code:'REVISION_LIMIT_EXCEEDED',message:'Revision read resource limit exceeded.',requestId:request.id}});
            const validation = error instanceof CashFlowQueryError;
            return reply.code(validation ? 400 : 500).send({ error: {
                code: validation ? 'VALIDATION_ERROR' : error instanceof CashFlowDataError || error?.code==='REVISION_DATA_INVALID' ? 'CASH_FLOW_DATA_INVALID' : 'INTERNAL_ERROR',
                message: validation ? error.message : 'Cash flow report is unavailable.', requestId: request.id
            } });
        }
    });
}
