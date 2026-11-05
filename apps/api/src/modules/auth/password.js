
import * as argon2 from 'argon2';

import {
    assertUserPassword
} from './user-domain.js';

export async function hashPassword(password) {
    assertUserPassword(password);

    return argon2.hash(password, {
        type: argon2.argon2id,
        memoryCost: 65536,
        timeCost: 3,
        parallelism: 1,
        hashLength: 32
    });
}

export async function verifyPassword(
    passwordHash,
    candidatePassword
) {
    if (
        typeof passwordHash !== 'string' ||
        !passwordHash.startsWith('$argon2id$') ||
        typeof candidatePassword !== 'string'
    ) {
        return false;
    }

    try {
        return await argon2.verify(
            passwordHash,
            candidatePassword
        );
    } catch {
        return false;
    }
}
