
import {
    ACCOUNT_TYPE,
    ACCOUNT_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

import {
    apiRequest,
    ApiError
} from './api.js';

export class AccountFormValidationError extends Error {
    constructor(field, message) {
        super(message);

        this.name = 'AccountFormValidationError';
        this.field = field;
    }
}

function assertInput(input, allowedFields) {
    if (
        input === null ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.getPrototypeOf(input) !== Object.prototype
    ) {
        throw new AccountFormValidationError(
            'form',
            'Data akun tidak valid.'
        );
    }

    for (const key of Object.keys(input)) {
        if (!allowedFields.includes(key)) {
            throw new AccountFormValidationError(
                'form',
                `Field ${key} tidak dapat diubah.`
            );
        }
    }
}

function normalizeCode(value) {
    if (typeof value !== 'string') {
        throw new AccountFormValidationError(
            'code',
            'Kode akun wajib diisi.'
        );
    }

    const code = value.trim().toUpperCase();

    if (
        code.length < 3 ||
        code.length > 32 ||
        !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(code)
    ) {
        throw new AccountFormValidationError(
            'code',
            'Kode harus 3–32 karakter, menggunakan huruf, angka, atau tanda minus (-).'
        );
    }

    return code;
}

function normalizeName(value) {
    if (typeof value !== 'string') {
        throw new AccountFormValidationError(
            'name',
            'Nama akun wajib diisi.'
        );
    }

    const name = value.trim();

    if (name.length < 1 || name.length > 120) {
        throw new AccountFormValidationError(
            'name',
            'Nama akun wajib 1–120 karakter.'
        );
    }

    return name;
}

function normalizeDescription(value) {
    if (value === null || value === undefined) {
        return null;
    }

    if (typeof value !== 'string') {
        throw new AccountFormValidationError(
            'description',
            'Deskripsi harus berupa teks.'
        );
    }

    const description = value.trim();

    if (description.length > 500) {
        throw new AccountFormValidationError(
            'description',
            'Deskripsi maksimal 500 karakter.'
        );
    }

    return description || null;
}

export function normalizeCreateAccountInput(input) {
    assertInput(input, [
        'code',
        'name',
        'type',
        'description'
    ]);

    const code = normalizeCode(input.code);
    const name = normalizeName(input.name);

    if (!isEnumValue(ACCOUNT_TYPE, input.type)) {
        throw new AccountFormValidationError(
            'type',
            'Pilih jenis akun yang valid.'
        );
    }

    return {
        code,
        name,
        type: input.type,
        description: normalizeDescription(
            input.description
        )
    };
}

export function normalizeEditAccountInput(input) {
    assertInput(input, [
        'name',
        'description'
    ]);

    if (Object.keys(input).length === 0) {
        throw new AccountFormValidationError(
            'form',
            'Tidak ada perubahan metadata.'
        );
    }

    const result = {};

    if (Object.hasOwn(input, 'name')) {
        result.name = normalizeName(input.name);
    }

    if (Object.hasOwn(input, 'description')) {
        result.description = normalizeDescription(
            input.description
        );
    }

    return result;
}

function extractAccount(data) {
    const account = data?.account;

    if (
        !account ||
        typeof account !== 'object' ||
        typeof account.id !== 'string' ||
        !/^[a-f0-9]{24}$/i.test(account.id) ||
        typeof account.code !== 'string' ||
        typeof account.name !== 'string' ||
        !isEnumValue(ACCOUNT_TYPE, account.type) ||
        !isEnumValue(ACCOUNT_STATUS, account.status) ||
        !Number.isSafeInteger(account.version)
    ) {
        throw new ApiError(
            502,
            'INVALID_RESPONSE',
            'Respons penyimpanan akun tidak valid.'
        );
    }

    return account;
}

export async function createPhysicalAccount(input) {
    const payload = normalizeCreateAccountInput(input);

    const data = await apiRequest(
        '/api/v1/accounts',
        {
            method: 'POST',
            body: payload
        }
    );

    return extractAccount(data);
}

export async function updatePhysicalAccount(
    accountId,
    changes
) {
    if (
        typeof accountId !== 'string' ||
        !/^[a-f0-9]{24}$/i.test(accountId)
    ) {
        throw new AccountFormValidationError(
            'form',
            'ID akun tidak valid.'
        );
    }

    const payload = normalizeEditAccountInput(
        changes
    );

    const data = await apiRequest(
        `/api/v1/accounts/${accountId}`,
        {
            method: 'PATCH',
            body: payload
        }
    );

    return extractAccount(data);
}
