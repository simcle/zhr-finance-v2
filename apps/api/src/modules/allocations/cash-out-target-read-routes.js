import { USER_ROLE } from '@zhr-finance/contracts';
import { CashOutTargetQueryError, CashOutTargetCatalogChangedError, parseCashOutTargetQuery } from './cash-out-target-read-repository.js';

export async function registerCashOutTargetReadRoutes(app, { targets, guards }) {
    if (typeof targets?.list !== 'function' || typeof guards?.requireAuth !== 'function' || typeof guards?.authorizeRoles !== 'function') {
        throw new TypeError('Allocation target repository and authentication guards are required.');
    }
    app.get('/cash-out-targets', {
        onRequest: async (_request, reply) => { reply.header('Cache-Control', 'no-store'); },
        preHandler: [guards.requireAuth, guards.authorizeRoles(USER_ROLE.ADMIN, USER_ROLE.FINANCE)]
    }, async (request, reply) => {
        try {
            parseCashOutTargetQuery(request.query);
            const result = await targets.list(request.query);
            // Explicit transport allowlist, including every hierarchy path segment.
            return {
                items: result.items.map(item => ({
                    id: item.id, name: item.name,
                    path: item.path.map(segment => ({ id: segment.id, name: segment.name }))
                })),
                pagination: {
                    limit: result.pagination.limit, skip: result.pagination.skip,
                    total: result.pagination.total, hasNext: result.pagination.hasNext,
                    nextSkip: result.pagination.nextSkip,
                    catalogVersion: result.pagination.catalogVersion
                }
            };
        } catch (error) {
            const validation = error instanceof CashOutTargetQueryError;
            const changed = error instanceof CashOutTargetCatalogChangedError;
            if (!validation && !changed) throw error;
            return reply.code(validation ? 400 : 409).send({
                error: {
                    code: validation ? 'VALIDATION_ERROR' : 'CATALOG_CHANGED',
                    message: error.message, requestId: request.id
                }
            });
        }
    });
}
