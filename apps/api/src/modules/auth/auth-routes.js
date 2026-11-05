
import {
    USER_STATUS
} from '@zhr-finance/contracts';

import {
    normalizeUserEmail
} from './user-domain.js';

import {
    verifyPassword
} from './password.js';

import {
    generateSessionId
} from './auth-session-repository.js';

function errorResponse(request, code, message) {
    return {
        error: {
            code,
            message,
            requestId: request.id
        }
    };
}

function safeUser(user) {
    return {
        id: String(user._id),
        email: user.email,
        role: user.role,
        status: user.status
    };
}

export async function registerAuthRoutes(app, options) {
    const {
        users,
        sessions,
        authConfig,
        guards
    } = options;

    const { requireAuth } = guards;

    const cookieOptions = {
        path: '/',
        httpOnly: true,
        secure: authConfig.secureCookie,
        sameSite: 'strict',
        maxAge: authConfig.sessionSeconds
    };

    async function checkOrigin(request, reply) {
        const origin = request.headers.origin;

        if (
            origin !== undefined &&
            origin !== authConfig.allowedOrigin
        ) {
            return reply.code(403).send(
                errorResponse(
                    request,
                    'FORBIDDEN',
                    'Request origin is not allowed.'
                )
            );
        }
    }

    app.post('/login', {
        config: {
            rateLimit: {
                max: 5,
                timeWindow: '1 minute'
            }
        },
        preHandler: checkOrigin
    }, async (request, reply) => {
        reply.header('Cache-Control', 'no-store');

        const body = request.body;

        if (
            !body ||
            typeof body !== 'object' ||
            Array.isArray(body) ||
            typeof body.email !== 'string' ||
            typeof body.password !== 'string' ||
            body.password.length > 128
        ) {
            return reply.code(400).send(
                errorResponse(
                    request,
                    'VALIDATION_ERROR',
                    'Email and password are required.'
                )
            );
        }

        let email;

        try {
            email = normalizeUserEmail(body.email);
        } catch {
            return reply.code(401).send(
                errorResponse(
                    request,
                    'UNAUTHORIZED',
                    'Invalid email or password.'
                )
            );
        }

        const user = await users.findByEmailForAuth(email);

        if (
            !user ||
            user.status !== USER_STATUS.ACTIVE ||
            !await verifyPassword(
                user.passwordHash,
                body.password
            )
        ) {
            return reply.code(401).send(
                errorResponse(
                    request,
                    'UNAUTHORIZED',
                    'Invalid email or password.'
                )
            );
        }

        const jti = generateSessionId();

        const token = await reply.jwtSign({
            sub: String(user._id),
            jti
        });

        const expiresAt = new Date(
            Date.now() +
            authConfig.sessionSeconds * 1000
        );

        await sessions.create({
            jti,
            userId: user._id,
            expiresAt
        });

        reply.setCookie(
            authConfig.cookieName,
            token,
            cookieOptions
        );

        return {
            user: safeUser(user)
        };
    });

    app.get('/me', {
        preHandler: requireAuth
    }, async (request, reply) => {
        reply.header('Cache-Control', 'no-store');

        return {
            user: safeUser(request.authUser)
        };
    });

    app.post('/logout', {
        preHandler: [
            checkOrigin,
            requireAuth
        ]
    }, async (request, reply) => {
        await sessions.revoke({
            jti: request.authSessionId,
            userId: request.authUser._id
        });

        reply.clearCookie(
            authConfig.cookieName,
            {
                path: '/',
                secure: authConfig.secureCookie,
                sameSite: 'strict'
            }
        );

        reply.header('Cache-Control', 'no-store');

        return reply.code(204).send();
    });
}
