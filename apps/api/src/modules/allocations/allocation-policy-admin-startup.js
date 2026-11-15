import { MongoClient } from 'mongodb';
import { AllocationAdminService } from './allocation-admin-service.js';
import { AdminDeadline, assertAdminTransport, deadlineCollection } from './allocation-admin-deadline.js';

// Dedicated transport preserves the existing financial client configuration.
export function createPolicyAdministration({ uri, databaseName, Client = MongoClient }) {
    const client = new Client(uri, {
        socketTimeoutMS: 1000, serverSelectionTimeoutMS: 1000, waitQueueTimeoutMS: 1000,
        connectTimeoutMS: 1000, maxAdaptiveRetries: 0, retryReads: false, retryWrites: false
    });
    const service = new AllocationAdminService({ client, databaseName });
    service.ready = async () => {
        assertAdminTransport(client);
        const budget = new AdminDeadline();
        try {
            const requests = Object.create(service.requests);
            requests.requests = deadlineCollection(service.requests.requests, budget, 'allocation_admin_requests', () => {});
            // Provision explicitly with the repository's ensureIndexes() before
            // deployment. Startup validates only; it never repairs data/indexes.
            await requests.assertReady();
            budget.check();
        } finally { budget.close(); }
    };
    return { service, close: () => client.close() };
}
