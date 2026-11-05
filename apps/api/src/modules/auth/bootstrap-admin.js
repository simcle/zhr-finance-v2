
import { ObjectId } from 'mongodb';

import {
    USER_ROLE
} from '@zhr-finance/contracts';

import {
    normalizeUserCreate
} from './user-domain.js';

import {
    hashPassword
} from './password.js';

import {
    UserRepository
} from './user-repository.js';

const BOOTSTRAP_ID = 'INITIAL_ADMIN';

export class AdminBootstrapBlockedError extends Error {
    constructor() {
        super(
            'Initial ADMIN bootstrap is no longer available'
        );

        this.name = 'AdminBootstrapBlockedError';
        this.code = 'CONFLICT';
    }
}

export async function bootstrapInitialAdmin({
    client,
    databaseName,
    email,
    password
}) {
    if (!client || !databaseName) {
        throw new Error(
            'MongoDB client and databaseName are required'
        );
    }

    const normalized = normalizeUserCreate({
        email,
        password,
        role: USER_ROLE.ADMIN
    });

    const passwordHash = await hashPassword(
        normalized.password
    );

    const database = client.db(databaseName);

    const repository = new UserRepository({
        client,
        databaseName
    });

    await repository.ensureIndexes();

    const bootstraps = database.collection(
        'auth_bootstrap'
    );

    // Ensure the collection exists before beginning a transaction.
    await bootstraps.createIndex(
        { completedAt: 1 },
        { name: 'idx_auth_bootstrap_completed_at' }
    );

    const now = new Date();
    const userId = new ObjectId();

    const user = {
        _id: userId,
        email: normalized.email,
        passwordHash,
        role: normalized.role,
        status: normalized.status,
        version: 1,
        createdAt: now,
        updatedAt: now,
        createdBy: null,
        updatedBy: null,
        createdByType: 'SYSTEM_BOOTSTRAP'
    };

    const session = client.startSession();

    try {
        await session.withTransaction(async () => {
            const existingUser = await repository.users.findOne(
                {},
                {
                    session,
                    projection: { _id: 1 }
                }
            );

            const completed = await bootstraps.findOne(
                { _id: BOOTSTRAP_ID },
                { session }
            );

            if (existingUser || completed) {
                throw new AdminBootstrapBlockedError();
            }

            // _id is unique: competing bootstrap attempts
            // cannot both complete successfully.
            await bootstraps.insertOne(
                {
                    _id: BOOTSTRAP_ID,
                    userId,
                    completedAt: now
                },
                { session }
            );

            await repository.users.insertOne(
                user,
                { session }
            );

            await repository.audits.insertOne(
                {
                    userId,
                    action: 'INITIAL_ADMIN_BOOTSTRAPPED',
                    before: null,
                    after: {
                        email: user.email,
                        role: user.role,
                        status: user.status,
                        version: user.version
                    },
                    actorId: null,
                    actorType: 'SYSTEM_BOOTSTRAP',
                    at: now
                },
                { session }
            );
        });

        return {
            id: String(userId),
            email: user.email,
            role: user.role,
            status: user.status
        };
    } catch (error) {
        if (error?.code === 11000) {
            throw new AdminBootstrapBlockedError();
        }

        throw error;
    } finally {
        await session.endSession();
    }
}
