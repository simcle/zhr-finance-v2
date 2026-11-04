import test from 'node:test';
import assert from 'node:assert/strict';

import {
    normalizeAccountCreate,
    normalizeAccountMetadataUpdate,
    AccountValidationError
} from '../src/modules/accounts/account-domain.js';

test('Creates a valid BANK account', () => {
    const result = normalizeAccountCreate({
        code: 'bank-001',
        name: '  Bank BCA  ',
        type: 'BANK'
    });

    assert.deepEqual(result, {
        code: 'BANK-001',
        name: 'Bank BCA',
        type: 'BANK',
        status: 'ACTIVE',
        description: null
    });
});

test('Accepts CASH account', () => {
    const result = normalizeAccountCreate({
        code: 'CASH-001',
        name: 'Kas Toko',
        type: 'CASH'
    });

    assert.equal(result.type, 'CASH');
});

test('Accepts MARKETPLACE account', () => {
    const result = normalizeAccountCreate({
        code: 'MARKET-001',
        name: 'Shopee',
        type: 'MARKETPLACE'
    });

    assert.equal(result.type, 'MARKETPLACE');
});

test('Rejects unsupported account type', () => {
    assert.throws(
        () => normalizeAccountCreate({
            code: 'CRYPTO-001',
            name: 'Crypto',
            type: 'CRYPTO'
        }),
        AccountValidationError
    );
});

test('Rejects invalid account code', () => {
    assert.throws(
        () => normalizeAccountCreate({
            code: 'BANK 001',
            name: 'BCA',
            type: 'BANK'
        }),
        AccountValidationError
    );
});

test('Rejects manual initial balance', () => {
    assert.throws(
        () => normalizeAccountCreate({
            code: 'BANK-001',
            name: 'BCA',
            type: 'BANK',
            balance: 1000000
        }),
        AccountValidationError
    );
});

test('Rejects manual initial status', () => {
    assert.throws(
        () => normalizeAccountCreate({
            code: 'BANK-001',
            name: 'BCA',
            type: 'BANK',
            status: 'INACTIVE'
        }),
        AccountValidationError
    );
});

test('Allows updating name and description', () => {
    const result = normalizeAccountMetadataUpdate({
        name: '  Bank BRI  ',
        description: '  Rekening operasional  '
    });

    assert.deepEqual(result, {
        name: 'Bank BRI',
        description: 'Rekening operasional'
    });
});

test('Rejects modifying account type', () => {
    assert.throws(
        () => normalizeAccountMetadataUpdate({
            type: 'CASH'
        }),
        AccountValidationError
    );
});

test('Rejects modifying account code', () => {
    assert.throws(
        () => normalizeAccountMetadataUpdate({
            code: 'BANK-999'
        }),
        AccountValidationError
    );
});

test('Rejects direct balance modification', () => {
    assert.throws(
        () => normalizeAccountMetadataUpdate({
            balance: 5000000
        }),
        AccountValidationError
    );
});

test('Rejects empty metadata update', () => {
    assert.throws(
        () => normalizeAccountMetadataUpdate({}),
        AccountValidationError
    );
});
