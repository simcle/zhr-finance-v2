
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

import {
    CashInPostingService
} from './modules/transactions/cash-in-posting-service.js';

import {
    CashOutPostingService
} from './modules/transactions/cash-out-posting-service.js';

import {
    AllocationReallocationPostingService
} from './modules/transactions/allocation-reallocation-posting-service.js';

const config = loadConfig();
const authConfig = loadAuthConfig(config.nodeEnv);

const database = createDatabase(config);

if (!database.client) {
    throw new Error(
        'Database adapter must expose its MongoClient'
    );
}

// ============================================================
// AUTHENTICATION REPOSITORIES
// ============================================================

const users = new UserRepository({
    client: database.client,
    databaseName: config.mongodbDatabase
});

const sessions = new AuthSessionRepository({
    client: database.client,
    databaseName: config.mongodbDatabase
});

// ============================================================
// PHYSICAL ACCOUNT REPOSITORY
// ============================================================

const accounts = new AccountRepository({
    client: database.client,
    databaseName: config.mongodbDatabase
});

// ============================================================
// BOOK TRANSFER — EXISTING / LOCKED
// ============================================================

const bookTransfers = new BookTransferPostingService({
    client: database.client,
    databaseName: config.mongodbDatabase
});

// ============================================================
// M02.4D3 — FINANCIAL POSTING SERVICES
// ============================================================

const cashIn = new CashInPostingService({
    client: database.client,
    databaseName: config.mongodbDatabase
});

const cashOut = new CashOutPostingService({
    client: database.client,
    databaseName: config.mongodbDatabase
});

const reallocation =
    new AllocationReallocationPostingService({
        client: database.client,
        databaseName: config.mongodbDatabase
    });

const financialPostings = {
    cashIn,
    cashOut,
    reallocation
};

// ============================================================
// FASTIFY APPLICATION
// ============================================================

const app = createApp({
    checkDatabase: () => database.checkReady(),

    auth: {
        users,
        sessions,
        authConfig
    },

    accounts,
    bookTransfers,
    financialPostings
});

// ============================================================
// GRACEFUL SHUTDOWN
// ============================================================

let shuttingDown = false;

async function shutdown(signal) {
    if (shuttingDown) {
        return;
    }

    shuttingDown = true;

    app.log.info(
        { signal },
        'Shutting down API'
    );

    try {
        await app.close();
        await database.close();

        process.exitCode = 0;
    } catch (error) {
        console.error(
            'Shutdown failed:',
            error
        );

        process.exitCode = 1;
    }
}

process.on('SIGINT', () => {
    void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
});

// ============================================================
// STARTUP & INDEX INITIALIZATION
// ============================================================

try {
    await users.ensureIndexes();
    await sessions.ensureIndexes();
    await accounts.ensureIndexes();

    // Existing Book Transfer indexes.
    await bookTransfers.ensureIndexes();

    // Financial Posting indexes.
    // Repositories may share financial collections;
    // each service retains its established
    // idempotent ensureIndexes contract.
    await cashIn.ensureIndexes();
    await cashOut.ensureIndexes();
    await reallocation.ensureIndexes();

    await app.listen({
        host: config.host,
        port: config.port
    });

    console.log(
        `ZHR Finance V2 API listening on http://${config.host}:${config.port}`
    );
} catch (error) {
    console.error(
        'API startup failed:',
        error
    );

    await app.close();
    await database.close();

    process.exitCode = 1;
}
