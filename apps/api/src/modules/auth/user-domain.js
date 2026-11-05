
import {
    USER_ROLE,
    USER_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

export class UserValidationError extends Error {
    constructor(message) {
        super(message);

        this.name = 'UserValidationError';
        this.code = 'VALIDATION_ERROR';
    }
}

export function normalizeUserEmail(value) {
    if (typeof value !== 'string') {
        throw new UserValidationError(
            'Email must be a string'
        );
    }

    const email = value.trim().toLowerCase();

    if (
        email.length < 6 ||
        email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
        throw new UserValidationError(
            'Invalid email address'
        );
    }

    return email;
}

export function assertUserPassword(value) {
    if (
        typeof value !== 'string' ||
        value.length < 12 ||
        value.length > 128 ||
        value.trim().length === 0 ||
        value.includes('\0')
    ) {
        throw new UserValidationError(
            'Password must contain 12-128 valid characters'
        );
    }

    return value;
}

export function normalizeUserCreate(input) {
    if (
        input === null ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.getPrototypeOf(input) !== Object.prototype
    ) {
        throw new UserValidationError(
            'User payload must be an object'
        );
    }

    const allowedFields = [
        'email',
        'password',
        'role'
    ];

    for (const field of Object.keys(input)) {
        if (!allowedFields.includes(field)) {
            throw new UserValidationError(
                `Field "${field}" is not allowed`
            );
        }
    }

    if (!isEnumValue(USER_ROLE, input.role)) {
        throw new UserValidationError(
            'Invalid user role'
        );
    }

    return {
        email: normalizeUserEmail(input.email),
        password: assertUserPassword(input.password),
        role: input.role,
        status: USER_STATUS.ACTIVE
    };
}
