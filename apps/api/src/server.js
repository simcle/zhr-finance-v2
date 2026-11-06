
import { loadConfig } from './config.js';
import { createDatabase } from './database.js';
import { createApp } from './app.js';

import {
    loadAuthConfig
} from './modules/auth/auth-config.js';

import {
    UserRepository
} from './modules/auth/user-repository.js';

import {
    AuthSessionRepository
} from './modules/auth/auth-session-repository.js';

import {
    AccountRepository
} from './modules/accounts/account-repository.js';

import {
    BookTransferPostingService
} from './modules/transactions/book-transfer-posting-service.js';

const config = loadConfig();
const authConfig = loadAuthConfig(config.nodeEnv);

const database = createDatabase(config);

if (!database.client) {
    throw new Error(
        'Database adapter must expose its MongoClient'
    );
}

const users = new UserRepository({
    client: database.client,
    databaseName: config.mongodbDatabase
});

const sessions = new AuthSessionRepository({
    client: database.client,
    databaseName: config.mongodbDatabase
});

const accounts = new AccountRepository({
    client: database.client,
    databaseName: config.mongodbDatabase
});

const bookTransfers = new BookTransferPostingService({
    client: database.client,
    databaseName: config.mongodbDatabase
});

const app = createApp({
    checkDatabase: () => database.checkReady(),
    auth: {
        users,
        sessions,
        authConfig
    },
    accounts,
    bookTransfers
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
     await users.ensureIndexes();
    await sessions.ensureIndexes();
    await accounts.ensureIndexes();
    await bookTransfers.ensureIndexes();
    
    await app.listen({
        host: config.host,
        port: config.port
    });

    console.log(
        `ZHR Finance V2 API listening on http://${config.host}:${config.port}`
    );
} catch (error) {
    console.error('API startup failed:', error);

    await app.close();
    await database.close();

    process.exitCode = 1;
}
