
import {
    ACCOUNT_TYPE,
    ACCOUNT_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

import {
    apiRequest,
    ApiError
} from './api.js';

export const ACCOUNT_PAGE_SIZE = 20;
const FETCH_LIMIT = ACCOUNT_PAGE_SIZE + 1;

function validateFilter(value, enumValues, name) {
    if (
        value !== 'ALL' &&
        !isEnumValue(enumValues, value)
    ) {
        throw new TypeError(`Invalid ${name} filter`);
    }
}

function isValidAccount(account) {
    return (
        account !== null &&
        typeof account === 'object' &&
        typeof account.id === 'string' &&
        /^[a-f0-9]{24}$/i.test(account.id) &&
        typeof account.code === 'string' &&
        typeof account.name === 'string' &&
        isEnumValue(ACCOUNT_TYPE, account.type) &&
        isEnumValue(ACCOUNT_STATUS, account.status) &&
        Number.isSafeInteger(account.version) &&
        typeof account.updatedAt === 'string'
    );
}

export async function listPhysicalAccounts({
    type = 'ALL',
    status = 'ALL',
    page = 0
} = {}) {
    validateFilter(type, ACCOUNT_TYPE, 'type');
    validateFilter(status, ACCOUNT_STATUS, 'status');

    const skip = page * ACCOUNT_PAGE_SIZE;

    if (
        !Number.isSafeInteger(page) ||
        page < 0 ||
        !Number.isSafeInteger(skip)
    ) {
        throw new RangeError('Invalid account page');
    }

    const params = new URLSearchParams({
        limit: String(FETCH_LIMIT),
        skip: String(skip)
    });

    if (type !== 'ALL') {
        params.set('type', type);
    }

    if (status !== 'ALL') {
        params.set('status', status);
    }

    const data = await apiRequest(
        `/api/v1/accounts?${params.toString()}`
    );

    if (
        !Array.isArray(data?.items) ||
        data.items.length > FETCH_LIMIT ||
        !data.items.every(isValidAccount)
    ) {
        throw new ApiError(
            502,
            'INVALID_RESPONSE',
            'Respons daftar akun tidak valid.'
        );
    }

    return {
        items: data.items.slice(0, ACCOUNT_PAGE_SIZE),
        hasNext: data.items.length > ACCOUNT_PAGE_SIZE
    };
}
