import Fastify from 'fastify';

export function createApp({ checkDatabase } = {}) {
    const app = Fastify({
        logger: false
    });

    app.get('/health', async () => {
        return {
            status: 'ok',
            service: 'zhr-finance-v2-api'
        };
    });

    app.get('/ready', async (request, reply) => {
        try {
            if (!checkDatabase) {
                throw new Error('Database checker not configured');
            }

            await checkDatabase();

            return {
                status: 'ok',
                database: 'ready'
            };
        } catch {
            return reply.code(503).send({
                status: 'unavailable',
                database: 'unavailable'
            });
        }
    });

    app.setNotFoundHandler((request, reply) => {
        return reply.code(404).send({
            error: {
                code: 'NOT_FOUND',
                message: 'Resource not found.',
                requestId: request.id
            }
        });
    });

    app.setErrorHandler((error, request, reply) => {
        request.log.error(error);

        const statusCode =
            error.statusCode >= 400 && error.statusCode < 500
                ? error.statusCode
                : 500;

        return reply.code(statusCode).send({
            error: {
                code: statusCode === 500
                    ? 'INTERNAL_SERVER_ERROR'
                    : 'REQUEST_ERROR',
                message: statusCode === 500
                    ? 'Internal server error.'
                    : error.message,
                requestId: request.id
            }
        });
    });

    return app;
}