
import { ObjectId } from 'mongodb';

import {
    USER_ROLE,
    USER_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

import {
    normalizeUserCreate,
    normalizeUserEmail,
    UserValidationError
} from './user-domain.js';

import { hashPassword } from './password.js';

export class UserConflictError extends Error {
    constructor(message = 'User email already exists') {
        super(message);

        this.name = 'UserConflictError';
        this.code = 'CONFLICT';
    }
}

const PUBLIC_FIELDS = {
    email: 1,
    role: 1,
    status: 1,
    version: 1,
    createdAt: 1,
    updatedAt: 1
};

function assertObjectId(value, fieldName) {
    if (!(value instanceof ObjectId)) {
        throw new UserValidationError(
            `${fieldName} must be a MongoDB ObjectId`
        );
    }
}

function publicUser(user) {
    return {
        _id: user._id,
        email: user.email,
        role: user.role,
        status: user.status,
        version: user.version,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt
    };
}

function auditSnapshot(user) {
    return {
        email: user.email,
        role: user.role,
        status: user.status,
        version: user.version
    };
}

export class UserRepository {
    constructor({ client, databaseName }) {
        if (!client || !databaseName) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        this.client = client;
        this.database = client.db(databaseName);

        this.users = this.database.collection('auth_users');
        this.audits = this.database.collection('auth_user_audits');
    }

    async ensureIndexes() {
        await this.users.createIndex(
            { email: 1 },
            {
                unique: true,
                name: 'uq_auth_users_email'
            }
        );

        await this.users.createIndex(
            { role: 1, status: 1 },
            { name: 'idx_auth_users_role_status' }
        );

        await this.audits.createIndex(
            { userId: 1, at: -1 },
            { name: 'idx_auth_user_audits_user' }
        );
    }

    async create({ input, actorId }) {
        assertObjectId(actorId, 'actorId');

        const normalized = normalizeUserCreate(input);
        const passwordHash = await hashPassword(
            normalized.password
        );

        const now = new Date();

        const user = {
            _id: new ObjectId(),
            email: normalized.email,
            passwordHash,
            role: normalized.role,
            status: normalized.status,
            version: 1,
            createdAt: now,
            createdBy: actorId,
            updatedAt: now,
            updatedBy: actorId
        };

        const session = this.client.startSession();

        try {
            await session.withTransaction(async () => {
                await this.users.insertOne(
                    user,
                    { session }
                );

                await this.audits.insertOne(
                    {
                        userId: user._id,
                        action: 'USER_CREATED',
                        before: null,
                        after: auditSnapshot(user),
                        actorId,
                        at: now
                    },
                    { session }
                );
            });

            return publicUser(user);
        } catch (error) {
            if (error?.code === 11000) {
                throw new UserConflictError();
            }

            throw error;
        } finally {
            await session.endSession();
        }
    }

    async findById(userId) {
        assertObjectId(userId, 'userId');

        return this.users.findOne(
            { _id: userId },
            { projection: PUBLIC_FIELDS }
        );
    }

    // INTERNAL AUTH ONLY.
    // Never return this result directly through an API.
    async findByEmailForAuth(email) {
        const normalizedEmail = normalizeUserEmail(email);

        return this.users.findOne(
            { email: normalizedEmail },
            {
                projection: {
                    email: 1,
                    passwordHash: 1,
                    role: 1,
                    status: 1,
                    version: 1
                }
            }
        );
    }

    async list({
        role,
        status,
        limit = 50,
        skip = 0
    } = {}) {
        if (
            role !== undefined &&
            !isEnumValue(USER_ROLE, role)
        ) {
            throw new UserValidationError(
                'Invalid user role filter'
            );
        }

        if (
            status !== undefined &&
            !isEnumValue(USER_STATUS, status)
        ) {
            throw new UserValidationError(
                'Invalid user status filter'
            );
        }

        if (
            !Number.isInteger(limit) ||
            limit < 1 ||
            limit > 100 ||
            !Number.isSafeInteger(skip) ||
            skip < 0
        ) {
            throw new UserValidationError(
                'Invalid pagination parameters'
            );
        }

        const filter = {};

        if (role !== undefined) {
            filter.role = role;
        }

        if (status !== undefined) {
            filter.status = status;
        }

        return this.users
            .find(filter, {
                projection: PUBLIC_FIELDS
            })
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(limit)
            .toArray();
    }
}
