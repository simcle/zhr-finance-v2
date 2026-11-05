
import {
    createHash,
    randomBytes
} from 'node:crypto';

import { ObjectId } from 'mongodb';

function hashSessionId(jti) {
    return createHash('sha256')
        .update(jti)
        .digest('hex');
}

export function generateSessionId() {
    return randomBytes(32).toString('hex');
}

export class AuthSessionRepository {
    constructor({ client, databaseName }) {
        if (!client || !databaseName) {
            throw new Error(
                'MongoDB client and databaseName are required'
            );
        }

        this.sessions = client
            .db(databaseName)
            .collection('auth_sessions');
    }

    async ensureIndexes() {
        await this.sessions.createIndex(
            { expiresAt: 1 },
            {
                name: 'idx_auth_sessions_expiry',
                expireAfterSeconds: 0
            }
        );

        await this.sessions.createIndex(
            { userId: 1, revokedAt: 1 },
            { name: 'idx_auth_sessions_user' }
        );
    }

    async create({ jti, userId, expiresAt }) {
        if (
            typeof jti !== 'string' ||
            !/^[a-f0-9]{64}$/.test(jti) ||
            !(userId instanceof ObjectId) ||
            !(expiresAt instanceof Date) ||
            !Number.isFinite(expiresAt.getTime()) ||
            expiresAt.getTime() <= Date.now()
        ) {
            throw new TypeError(
                'Invalid authentication session'
            );
        }

        await this.sessions.insertOne({
            _id: hashSessionId(jti),
            userId,
            createdAt: new Date(),
            expiresAt,
            revokedAt: null
        });
    }

    async isActive({ jti, userId }) {
        if (
            typeof jti !== 'string' ||
            !/^[a-f0-9]{64}$/.test(jti) ||
            !(userId instanceof ObjectId)
        ) {
            return false;
        }

        const session = await this.sessions.findOne({
            _id: hashSessionId(jti),
            userId,
            revokedAt: null,
            expiresAt: {
                $gt: new Date()
            }
        });

        return session !== null;
    }

    async revoke({ jti, userId }) {
        if (
            typeof jti !== 'string' ||
            !/^[a-f0-9]{64}$/.test(jti) ||
            !(userId instanceof ObjectId)
        ) {
            return false;
        }

        const result = await this.sessions.updateOne(
            {
                _id: hashSessionId(jti),
                userId,
                revokedAt: null
            },
            {
                $set: {
                    revokedAt: new Date()
                }
            }
        );

        return result.modifiedCount === 1;
    }
}
