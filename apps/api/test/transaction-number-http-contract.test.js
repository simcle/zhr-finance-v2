import test from 'node:test';
import assert from 'node:assert/strict';
import { TransactionNumberRepositoryError } from '../src/modules/transactions/transaction-number-repository.js';
import { nextTransactionNumberSequence } from '../../../packages/contracts/src/transaction-number.js';
import { mapTransactionNumberError } from '../src/modules/transactions/transaction-number-http-contract.js';
import { mapFinancialPostingError } from '../src/modules/transactions/financial-posting-routes.js';
for (const [internal, status, code] of [
    ['TRANSACTION_NUMBER_NOT_READY', 503, 'TRANSACTION_NUMBER_NOT_READY'],
    ['INTEGRITY_PROBE_BUDGET_EXCEEDED', 503, 'TRANSACTION_NUMBER_NOT_READY'],
    ['TRANSACTION_NUMBER_BUSY', 503, 'TRANSACTION_NUMBER_BUSY'],
    ['TRANSACTION_NUMBER_DATA_INVALID', 500, 'INTERNAL_ERROR'],
    ['TRANSACTION_NUMBER_COUNTER_CONFLICT', 500, 'INTERNAL_ERROR'],
    ['TRANSACTION_NUMBER_TRANSACTION_REQUIRED', 500, 'INTERNAL_ERROR']
]) test('Ordinary numbering mapping ' + internal, () => {
    const error = new TransactionNumberRepositoryError(internal, 'secret fixture database details');
    const mapped = mapTransactionNumberError(error);
    assert.equal(mapped.statusCode, status); assert.equal(mapped.code, code);
    assert.ok(!mapped.message.includes('secret')); assert.deepEqual(Object.keys(mapped), ['statusCode', 'code', 'message']);
    const route = mapFinancialPostingError(error);
    assert.equal(route.statusCode, status); assert.equal(route.body.error.code, code);
    if (status === 500) assert.equal(mapTransactionNumberError(error, 'INTERNAL_SERVER_ERROR').code, 'INTERNAL_SERVER_ERROR');
});
test('Exhaustion uses typed domain409 and retains uncertainty guidance', () => {
    let error; try { nextTransactionNumberSequence(999999); } catch (e) { error = e; }
    assert.equal(mapTransactionNumberError(error).statusCode, 409);
    assert.equal(mapFinancialPostingError(error).body.error.code, 'TRANSACTION_NUMBER_EXHAUSTED');
    assert.match(mapTransactionNumberError(error).message, /same idempotency key/);
});
test('Unknown financial commit always takes precedence', () => {
    const error = new TransactionNumberRepositoryError('TRANSACTION_NUMBER_NOT_READY', 'private');
    error.hasErrorLabel = label => label === 'UnknownTransactionCommitResult';
    assert.equal(mapTransactionNumberError(error), null);
    assert.equal(mapFinancialPostingError(error).body.error.code, 'COMMIT_OUTCOME_UNKNOWN');
});
test('Untyped lookalike and raw Mongo errors cannot become trusted numbering responses', () => {
    assert.equal(mapTransactionNumberError({ code: 'TRANSACTION_NUMBER_EXHAUSTED' }), null);
    assert.equal(mapTransactionNumberError({ code: 11000, message: 'private' }), null);
    assert.equal(mapFinancialPostingError({ code: 11000, message: 'private' }).body.error.code, 'INTERNAL_ERROR');
});
