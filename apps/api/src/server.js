import {CashOutRevisionService} from './modules/transactions/cash-out-revision-service.js';
import {cashOutRevisionWritesEnabled} from './modules/transactions/cash-out-revision-readiness.js';
import {CashInRevisionService} from './modules/transactions/cash-in-revision-service.js';
import {revisionWritesEnabled} from './modules/transactions/cash-in-revision-indexes.js';
import {ReportExportService} from './modules/reports/report-export-service.js';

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

import {
    FinancialTransactionReadRepository
} from './modules/transactions/financial-transaction-read-repository.js';

import { AllocationReportReadRepository } from './modules/reports/allocation-report-read-repository.js';
import { CashOutSummaryReadRepository } from './modules/reports/cash-out-summary-read-repository.js';
import { AllocationMovementReadRepository } from './modules/reports/allocation-movement-read-repository.js';
import { AccountMovementReadRepository } from './modules/reports/account-movement-read-repository.js';
import { AccountBalanceReadRepository } from './modules/reports/account-balance-read-repository.js';
import { CashFlowReadRepository } from './modules/reports/cash-flow-read-repository.js';
import { DashboardReadRepository } from './modules/dashboard/dashboard-read-repository.js';
import { PhysicalBalanceReadRepository } from './modules/accounts/physical-balance-read-repository.js';
import { AllocationBalanceReadRepository } from './modules/allocations/allocation-balance-read-repository.js';
import { CashOutTargetReadRepository } from './modules/allocations/cash-out-target-read-repository.js';

import { createPolicyAdministration } from './modules/allocations/allocation-policy-admin-startup.js';

import { AllocationSettingsReadRepository } from './modules/allocations/allocation-settings-read-repository.js';

const config = loadConfig();
const authConfig = loadAuthConfig(config.nodeEnv);
const enableCashInRevisions=revisionWritesEnabled();
const enableCashOutRevisions=cashOutRevisionWritesEnabled();

const database = createDatabase(config);

if (!database.client) {
    throw new Error(
        'Database adapter must expose its MongoClient'
    );
}

// ============================================================
// AUTHENTICATION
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
// PHYSICAL ACCOUNTS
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
// FINANCIAL POSTING — M02.4D / LOCKED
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

const cashInRevisions=enableCashInRevisions?new CashInRevisionService({client:database.client,databaseName:config.mongodbDatabase,enabled:true}):undefined;

// Construct disabled CO service too: reads remain available; dedicated writes fail closed.
const cashOutRevisions=new CashOutRevisionService({client:database.client,databaseName:config.mongodbDatabase,enabled:enableCashOutRevisions});

const financialPostings = {
    cashIn,
    cashOut,
    reallocation
};

// ============================================================
// FINANCIAL READ — M02.4E2
// ============================================================

const financialReads =
    new FinancialTransactionReadRepository({
        client: database.client,
        databaseName: config.mongodbDatabase
    });

// ============================================================
// FASTIFY APPLICATION
// ============================================================

const cashOutTargets = new CashOutTargetReadRepository({
    client: database.client,
    databaseName: config.mongodbDatabase
});

const allocationReport = new AllocationReportReadRepository({ client: database.client, databaseName: config.mongodbDatabase });
const allocationMovements = new AllocationMovementReadRepository({ client: database.client, databaseName: config.mongodbDatabase });
const accountMovements = new AccountMovementReadRepository({ client: database.client, databaseName: config.mongodbDatabase });
const accountBalanceReport = new AccountBalanceReadRepository({ client: database.client, databaseName: config.mongodbDatabase });
const cashFlow = new CashFlowReadRepository({ client: database.client, databaseName: config.mongodbDatabase });
const cashOutSummary = new CashOutSummaryReadRepository({ client: database.client, databaseName: config.mongodbDatabase });

const reportExports = new ReportExportService({cashFlow,accountBalanceReport,accountMovements,allocationReport,allocationMovements,cashOutSummary});

const dashboard = new DashboardReadRepository({ client: database.client, databaseName: config.mongodbDatabase });

const physicalBalances = new PhysicalBalanceReadRepository({ client: database.client, databaseName: config.mongodbDatabase });

const allocationBalances = new AllocationBalanceReadRepository({ client: database.client, databaseName: config.mongodbDatabase });

const allocationSettings = new AllocationSettingsReadRepository({
    client: database.client, databaseName: config.mongodbDatabase
});

const policyAdministration = createPolicyAdministration({ uri: config.mongodbUri, databaseName: config.mongodbDatabase });

const app = createApp({
    checkDatabase: () => database.checkReady(),

    auth: {
        users,
        sessions,
        authConfig
    },

    accounts,
    bookTransfers,
    financialPostings,
    financialReads,
    cashInRevisions,
    cashOutRevisions,
    cashOutTargets,
    allocationBalances,
    physicalBalances,
    dashboard,
    cashFlow,
    cashOutSummary,
    reportExports,
    accountBalanceReport,
    accountMovements,
    allocationMovements,
    allocationReport,
    allocationSettings,
    allocationPolicyAdministration: allocationSettings,
    allocationPolicyMutations: policyAdministration.service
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
        await policyAdministration.close();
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
// STARTUP
// ============================================================

try {
    await users.ensureIndexes();
    await sessions.ensureIndexes();
    await accounts.ensureIndexes();

    // Existing financial posting indexes.
    await bookTransfers.ensureIndexes();
    await cashIn.ensureIndexes();
    await cashOut.ensureIndexes();
    await reallocation.ensureIndexes();

    // Never provision revision indexes at startup. Opt-in activation requires
    // separately reviewed/provisioned indexes and replica-set readiness.
    await cashInRevisions?.initialize();
    await cashOutRevisions.initialize();

    // FinancialReads is strictly read-only.
    // Existing transaction and ledger indexes are
    // maintained by the posting repositories.
    // No read-side index writes are introduced here.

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
    await policyAdministration.close();
    await database.close();

    process.exitCode = 1;
}
