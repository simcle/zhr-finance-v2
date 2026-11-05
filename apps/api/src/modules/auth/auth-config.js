
export function loadAuthConfig(
    nodeEnv = 'development',
    env = process.env
) {
    const jwtSecret = env.AUTH_JWT_SECRET;

    if (
        typeof jwtSecret !== 'string' ||
        !/^[a-fA-F0-9]{64}$/.test(jwtSecret)
    ) {
        throw new Error(
            'AUTH_JWT_SECRET must contain 64 hexadecimal characters'
        );
    }

    const allowedOrigin = env.AUTH_ALLOWED_ORIGIN ||
        (nodeEnv === 'production'
            ? null
            : 'http://127.0.0.1:5173');

    if (!allowedOrigin) {
        throw new Error('AUTH_ALLOWED_ORIGIN is required');
    }

    let url;

    try {
        url = new URL(allowedOrigin);
    } catch {
        throw new Error('Invalid AUTH_ALLOWED_ORIGIN');
    }

    if (
        url.origin !== allowedOrigin ||
        !['http:', 'https:'].includes(url.protocol)
    ) {
        throw new Error('Invalid AUTH_ALLOWED_ORIGIN');
    }

    if (
        nodeEnv === 'production' &&
        url.protocol !== 'https:'
    ) {
        throw new Error(
            'Production authentication requires HTTPS origin'
        );
    }

    return {
        jwtSecret,
        allowedOrigin,
        cookieName: nodeEnv === 'production'
            ? '__Host-zhr_session'
            : 'zhr_session',
        secureCookie: nodeEnv === 'production',
        sessionSeconds: 8 * 60 * 60
    };
}
