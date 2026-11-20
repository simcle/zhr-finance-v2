import { USER_ROLE } from '@zhr-finance/contracts';
import { AllocationBalanceQueryError, AllocationBalanceTargetError, parseAllocationBalanceQuery } from './allocation-balance-read-repository.js';

export async function registerAllocationBalanceReadRoutes(app, { balances, guards }) {
    if (typeof balances?.read !== 'function' || typeof guards?.requireAuth !== 'function' || typeof guards?.authorizeRoles !== 'function') throw new TypeError('Balance repository and authentication guards are required.');
    app.get('/balances', {
        onRequest: async (_request, reply) => { reply.header('Cache-Control', 'no-store'); },
        preHandler: [guards.requireAuth, guards.authorizeRoles(USER_ROLE.ADMIN, USER_ROLE.FINANCE)]
    }, async (request, reply) => {
        try {
            parseAllocationBalanceQuery(request.query);
            const result = await balances.read(request.query);
            return { items: result.items.map(row => ({ allocationId: row.allocationId, balance: row.balance })), snapshotAt: result.snapshotAt };
        } catch (error) {
            const invalid = error instanceof AllocationBalanceQueryError;
            if (!invalid && !(error instanceof AllocationBalanceTargetError)) throw error;
            return reply.code(invalid ? 400 : 409).send({ error: {
                code: invalid ? 'VALIDATION_ERROR' : 'ALLOCATION_NOT_ELIGIBLE',
                message: error.message, requestId: request.id
            } });
        }
    });
}
