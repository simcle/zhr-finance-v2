
import { ObjectId } from 'mongodb';

import {
    USER_ROLE,
    USER_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

function errorResponse(request, code, message) {
    return {
        error: {
            code,
            message,
            requestId: request.id
        }
    };
}

export function createAuthGuards({ users, sessions }) {
    if (
        typeof users?.findById !== 'function' ||
        typeof sessions?.isActive !== 'function'
    ) {
        throw new Error(
            'User and session repositories are required'
        );
    }

    async function requireAuth(request, reply) {
        let payload;

        try {
            payload = await request.jwtVerify({
                onlyCookie: true
            });
        } catch {
            return reply.code(401).send(
                errorResponse(
                    request,
                    'UNAUTHORIZED',
                    'Authentication required.'
                )
            );
        }

        if (
            typeof payload.sub !== 'string' ||
            !/^[a-fA-F0-9]{24}$/.test(payload.sub) ||
            typeof payload.jti !== 'string' ||
            !/^[a-f0-9]{64}$/.test(payload.jti)
        ) {
            return reply.code(401).send(
                errorResponse(
                    request,
                    'UNAUTHORIZED',
                    'Invalid authentication session.'
                )
            );
        }

        const userId = new ObjectId(payload.sub);

        const active = await sessions.isActive({
            jti: payload.jti,
            userId
        });

        if (!active) {
            return reply.code(401).send(
                errorResponse(
                    request,
                    'UNAUTHORIZED',
                    'Authentication session expired or revoked.'
                )
            );
        }

        const user = await users.findById(userId);

        if (
            !user ||
            user.status !== USER_STATUS.ACTIVE
        ) {
            return reply.code(401).send(
                errorResponse(
                    request,
                    'UNAUTHORIZED',
                    'Authentication required.'
                )
            );
        }

        request.authUser = user;
        request.authSessionId = payload.jti;
    }

    function authorizeRoles(...allowedRoles) {
        if (
            allowedRoles.length === 0 ||
            allowedRoles.some(
                (role) => !isEnumValue(USER_ROLE, role)
            )
        ) {
            throw new Error(
                'RBAC requires one or more valid user roles'
            );
        }

        return async function requireRole(request, reply) {
            if (!request.authUser) {
                return reply.code(401).send(
                    errorResponse(
                        request,
                        'UNAUTHORIZED',
                        'Authentication required.'
                    )
                );
            }

            if (
                !isEnumValue(
                    USER_ROLE,
                    request.authUser.role
                ) ||
                !allowedRoles.includes(request.authUser.role)
            ) {
                return reply.code(403).send(
                    errorResponse(
                        request,
                        'FORBIDDEN',
                        'You do not have permission to perform this action.'
                    )
                );
            }
        };
    }

    return {
        requireAuth,
        authorizeRoles
    };
}
