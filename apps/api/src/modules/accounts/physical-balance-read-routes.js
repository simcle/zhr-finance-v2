import { USER_ROLE } from '@zhr-finance/contracts';
import { BalanceAccountUnavailableError } from '../balances/balance-guard-repository.js';
import { PhysicalBalanceQueryError, parsePhysicalBalanceQuery } from './physical-balance-read-repository.js';

export async function registerPhysicalBalanceReadRoutes(app, { balances, guards }) {
    if (typeof balances?.read !== 'function' || typeof guards?.requireAuth !== 'function' || typeof guards?.authorizeRoles !== 'function') throw new TypeError('Physical balance repository and authentication guards are required.');
    app.get('/balances', {
        onRequest: async (_request, reply) => { reply.header('Cache-Control', 'no-store'); },
        preHandler: [guards.requireAuth, guards.authorizeRoles(USER_ROLE.ADMIN, USER_ROLE.FINANCE)]
    }, async (request, reply) => {
        try {
            parsePhysicalBalanceQuery(request.query);
            const result = await balances.read(request.query);
            return { items: result.items.map(row => ({ accountId: row.accountId, balance: row.balance })), snapshotAt: result.snapshotAt };
        } catch (error) {
            const invalid = error instanceof PhysicalBalanceQueryError;
            if (!invalid && !(error instanceof BalanceAccountUnavailableError)) throw error;
            return reply.code(invalid ? 400 : 409).send({ error: {
                code: invalid ? 'VALIDATION_ERROR' : 'ACCOUNT_NOT_ELIGIBLE',
                message: invalid ? error.message : 'Physical Account is missing or no longer ACTIVE.', requestId: request.id
            } });
        }
    });
}
