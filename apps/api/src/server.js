import { loadConfig } from './config.js';
import { createDatabase } from './database.js';
import { createApp } from './app.js';

const config = loadConfig();
const database = createDatabase(config);

const app = createApp({
    checkDatabase: () => database.checkReady()
});

let shuttingDown = false;

async function shutdown(signal) {
    if (shuttingDown) {
        return;
    }

    shuttingDown = true;

    app.log.info({ signal }, 'Shutting down API');

    try {
        await app.close();
        await database.close();
        process.exitCode = 0;
    } catch (error) {
        console.error('Shutdown failed:', error);
        process.exitCode = 1;
    }
}

process.on('SIGINT', () => {
    void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
});

try {
    await app.listen({
        host: config.host,
        port: config.port
    });

    console.log(
        `ZHR Finance V2 API listening on http://${config.host}:${config.port}`
    );
} catch (error) {
    console.error('API startup failed:', error);
    await database.close();
    process.exitCode = 1;
}