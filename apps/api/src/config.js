export function loadConfig(env = process.env) {
    const nodeEnv = env.NODE_ENV || 'development';
    const host = env.API_HOST || '127.0.0.1';
    const portValue = String(env.API_PORT ?? '3000');
    const mongodbUri = env.MONGODB_URI ||
        'mongodb://127.0.0.1:27017/?replicaSet=rs0';
    const mongodbDatabase = env.MONGODB_DATABASE || 'zhr_finance_v2';

    if (!['development', 'test', 'production'].includes(nodeEnv)) {
        throw new Error('Invalid NODE_ENV');
    }

    if (!/^\d+$/.test(portValue)) {
        throw new Error('Invalid API_PORT');
    }

    const port = Number(portValue);

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('Invalid API_PORT');
    }

    if (!host || !mongodbUri || !mongodbDatabase) {
        throw new Error('Invalid API configuration');
    }

    return {
        nodeEnv,
        host,
        port,
        mongodbUri,
        mongodbDatabase
    };
}