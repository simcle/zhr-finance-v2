
import {
    ACCOUNT_TYPE,
    ACCOUNT_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

export class AccountValidationError extends Error {
    constructor(message) {
        super(message);

        this.name = 'AccountValidationError';
        this.code = 'VALIDATION_ERROR';
    }
}

function assertAllowedFields(input, allowedFields) {
    if (
        input === null ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.getPrototypeOf(input) !== Object.prototype
    ) {
        throw new AccountValidationError(
            'Account payload must be an object'
        );
    }

    for (const field of Object.keys(input)) {
        if (!allowedFields.includes(field)) {
            throw new AccountValidationError(
                `Field "${field}" is not allowed`
            );
        }
    }
}

function normalizeCode(value) {
    if (typeof value !== 'string') {
        throw new AccountValidationError(
            'Account code must be a string'
        );
    }

    const code = value.trim().toUpperCase();

    if (
        code.length < 3 ||
        code.length > 32 ||
        !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(code)
    ) {
        throw new AccountValidationError(
            'Account code must contain 3-32 letters, numbers or hyphens'
        );
    }

    return code;
}

function normalizeName(value) {
    if (typeof value !== 'string') {
        throw new AccountValidationError(
            'Account name must be a string'
        );
    }

    const name = value.trim();

    if (name.length < 1 || name.length > 120) {
        throw new AccountValidationError(
            'Account name must contain 1-120 characters'
        );
    }

    return name;
}

function normalizeDescription(value) {
    if (value === undefined || value === null) {
        return null;
    }

    if (typeof value !== 'string') {
        throw new AccountValidationError(
            'Description must be a string or null'
        );
    }

    const description = value.trim();

    if (description.length > 500) {
        throw new AccountValidationError(
            'Description must not exceed 500 characters'
        );
    }

    return description || null;
}

export function normalizeAccountCreate(input) {
    assertAllowedFields(
        input,
        ['code', 'name', 'type', 'description']
    );

    if (!isEnumValue(ACCOUNT_TYPE, input.type)) {
        throw new AccountValidationError(
            'Invalid physical account type'
        );
    }

    return {
        code: normalizeCode(input.code),
        name: normalizeName(input.name),
        type: input.type,
        status: ACCOUNT_STATUS.ACTIVE,
        description: normalizeDescription(input.description)
    };
}

export function normalizeAccountMetadataUpdate(input) {
    assertAllowedFields(
        input,
        ['name', 'description']
    );

    const result = {};

    if (Object.hasOwn(input, 'name')) {
        result.name = normalizeName(input.name);
    }

    if (Object.hasOwn(input, 'description')) {
        result.description = normalizeDescription(
            input.description
        );
    }

    if (Object.keys(result).length === 0) {
        throw new AccountValidationError(
            'No metadata fields provided'
        );
    }

    return result;
}
