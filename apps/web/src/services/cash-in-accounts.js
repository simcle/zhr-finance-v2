import {
    ACCOUNT_STATUS
} from '@zhr-finance/contracts';

import {
    ApiError
} from './api.js';

import {
    listPhysicalAccounts
} from './accounts.js';

const MAX_PAGES = 100;

export async function listActiveCashInAccounts() {
    const accounts = [];
    const seen = new Set();

    for (let page = 0; page < MAX_PAGES; page++) {
        const result = await listPhysicalAccounts({
            status: ACCOUNT_STATUS.ACTIVE,
            page
        });

        for (const account of result.items) {
            if (
                account.status !== ACCOUNT_STATUS.ACTIVE ||
                seen.has(account.id)
            ) {
                throw new ApiError(
                    502,
                    'INVALID_RESPONSE',
                    'Data rekening aktif tidak konsisten.'
                );
            }

            seen.add(account.id);
            accounts.push(account);
        }

        if (!result.hasNext) {
            return accounts.sort((a, b) =>
                a.code.localeCompare(b.code)
            );
        }
    }

    // Fail closed: never silently omit eligible accounts.
    throw new ApiError(
        502,
        'ACCOUNT_LIST_INCOMPLETE',
        'Jumlah rekening melebihi batas pemuatan form.'
    );
}