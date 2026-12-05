import { USER_ROLE } from '@zhr-finance/contracts';
import { CashOutSummaryQueryError, CashOutSummaryDataError, CashOutSummaryNotFoundError, CashOutSummaryLimitError } from './cash-out-summary-domain.js';
import { parseCashOutTransactionsQuery, publicCashOutTransactions } from './cash-out-summary-transactions-domain.js';

export async function registerCashOutTransactionsRoutes(app, { cashOutSummary, guards }) {
    app.get('/cash-out-summary/transactions', {
        onRequest: async (_request, reply) => { reply.header('Cache-Control', 'no-store'); },
        preHandler: [guards.requireAuth, guards.authorizeRoles(USER_ROLE.ADMIN, USER_ROLE.FINANCE)]
    }, async (request, reply) => {
        try {
            parseCashOutTransactionsQuery(request.query);
            return publicCashOutTransactions(await cashOutSummary.readTransactions(request.query), request.query);
        } catch (error) {
            if(error?.code==='REVISION_LIMIT_EXCEEDED')return reply.code(409).send({error:{code:'REVISION_LIMIT_EXCEEDED',message:'Revision read resource limit exceeded.',requestId:request.id}});
            const invalid = error instanceof CashOutSummaryQueryError, missing = error instanceof CashOutSummaryNotFoundError;
            const large = error instanceof CashOutSummaryLimitError, corrupt = error instanceof CashOutSummaryDataError || error?.code==='REVISION_DATA_INVALID';
            return reply.code(invalid ? 400 : missing ? 404 : large ? 503 : 500).send({ error: {
                code: invalid ? 'VALIDATION_ERROR' : missing ? 'NOT_FOUND' : large ? 'CASH_OUT_SUMMARY_TOO_LARGE' : corrupt ? 'CASH_OUT_SUMMARY_DATA_INVALID' : 'INTERNAL_ERROR',
                message: invalid ? error.message : missing ? 'Report target not found.' : large ? 'Cash Out Summary exceeds the supported read scope; no partial report was produced.' : 'Cash Out Summary is unavailable.',
                requestId: request.id
            } });
        }
    });
}
