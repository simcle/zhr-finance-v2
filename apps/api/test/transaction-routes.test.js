
import test from 'node:test';
import assert from 'node:assert/strict';

import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';

import { ObjectId } from 'mongodb';
import { randomUUID } from 'node:crypto';

import {
    USER_ROLE,
    USER_STATUS,
    TRANSACTION_TYPE,
    TRANSACTION_STATUS
} from '@zhr-finance/contracts';

import {
    createAuthGuards
} from '../src/modules/auth/auth-guards.js';

import {
    registerTransactionRoutes
} from '../src/modules/transactions/transaction-routes.js';

import {
    IdempotencyConflictError
} from '../src/modules/transactions/book-transfer-posting-service.js';

import {
    InsufficientBalanceError,
    BalanceOverflowError
} from '../src/modules/balances/balance-domain.js';

import {
    BalanceAccountUnavailableError
} from '../src/modules/balances/balance-guard-repository.js';

const ORIGIN = 'http://127.0.0.1:5173';
const COOKIE_NAME = 'zhr_test_auth';
const JTI = 'a'.repeat(64);

async function createFixture({
    role = USER_ROLE.ADMIN,
    failure = null
} = {}) {
    const actorId = new ObjectId();
    const calls = [];

    const app = Fastify({
        logger: false
    });

    app.register(cookie);

    app.register(jwt, {
        secret: 'test-secret-'.repeat(6),
        cookie: {
            cookieName: COOKIE_NAME,
            signed: false
        }
    });

    const guards = createAuthGuards({
        users: {
            async findById(id) {
                if (!id.equals(actorId)) return null;

                return {
                    _id: actorId,
                    role,
                    status: USER_STATUS.ACTIVE
                };
            }
        },
        sessions: {
            async isActive({ jti, userId }) {
                return (
                    jti === JTI &&
                    userId.equals(actorId)
                );
            }
        }
    });

    const bookTransfers = {
        async postBookTransfer(args) {
            calls.push(args);

            if (failure) {
                throw failure;
            }

            return {
                _id: new ObjectId(),
                transactionNo:
                    'BT-20261106-' + 'A'.repeat(32),
                type: TRANSACTION_TYPE.BOOK_TRANSFER,
                status: TRANSACTION_STATUS.POSTED,
                sourceAccountId:
                    args.input.sourceAccountId,
                destinationAccountId:
                    args.input.destinationAccountId,
                amount: args.input.amount,
                idempotencyKey:
                    args.input.idempotencyKey,
                requestHash: 'b'.repeat(64),
                postedBy: args.actorId,
                postedAt: new Date(
                    '2026-11-06T03:00:00.000Z'
                )
            };
        }
    };

    app.register(registerTransactionRoutes, {
        prefix: '/api/v1/transactions',
        bookTransfers,
        guards,
        allowedOrigin: ORIGIN
    });

    await app.ready();

    const token = app.jwt.sign({
        sub: actorId.toHexString(),
        jti: JTI
    });

    const body = {
        sourceAccountId:
            new ObjectId().toHexString(),
        destinationAccountId:
            new ObjectId().toHexString(),
        amount: 250000,
        idempotencyKey: randomUUID()
    };

    const authorizedHeaders = {
        origin: ORIGIN,
        cookie: `${COOKIE_NAME}=${token}`
    };

    function send({
        headers = authorizedHeaders,
        payload = body
    } = {}) {
        return app.inject({
            method: 'POST',
            url: '/api/v1/transactions/book-transfers',
            headers,
            payload
        });
    }

    return {
        app,
        actorId,
        calls,
        token,
        body,
        authorizedHeaders,
        send
    };
}

test('ADMIN posts with session actor and sanitized response', async (t) => {
    const f = await createFixture();
    t.after(() => f.app.close());

    const response = await f.send();

    assert.equal(response.statusCode, 200);
    assert.equal(
        response.headers['cache-control'],
        'no-store'
    );

    assert.equal(f.calls.length, 1);

    assert.ok(
        f.calls[0].actorId.equals(f.actorId)
    );

    assert.ok(
        f.calls[0].input.sourceAccountId
            instanceof ObjectId
    );

    const transaction = response.json().transaction;

    assert.equal(
        transaction.type,
        TRANSACTION_TYPE.BOOK_TRANSFER
    );

    assert.equal(
        transaction.status,
        TRANSACTION_STATUS.POSTED
    );

    assert.equal(transaction.amount, 250000);

    assert.equal(
        transaction.sourceAccountId,
        f.body.sourceAccountId
    );

    assert.equal(
        transaction.destinationAccountId,
        f.body.destinationAccountId
    );

    assert.equal(
        transaction.idempotencyKey,
        undefined
    );

    assert.equal(
        transaction.requestHash,
        undefined
    );

    assert.equal(
        transaction.postedBy,
        undefined
    );
});

test('FINANCE is authorized to post Book Transfer', async (t) => {
    const f = await createFixture({
        role: USER_ROLE.FINANCE
    });

    t.after(() => f.app.close());

    const response = await f.send();

    assert.equal(response.statusCode, 200);
    assert.equal(f.calls.length, 1);
});

test('Anonymous request is rejected with 401', async (t) => {
    const f = await createFixture();
    t.after(() => f.app.close());

    const response = await f.send({
        headers: {
            origin: ORIGIN
        }
    });

    assert.equal(response.statusCode, 401);
    assert.equal(
        response.json().error.code,
        'UNAUTHORIZED'
    );
    assert.equal(f.calls.length, 0);
});

test('Bearer token without JWT cookie is rejected', async (t) => {
    const f = await createFixture();
    t.after(() => f.app.close());

    const response = await f.send({
        headers: {
            origin: ORIGIN,
            authorization: `Bearer ${f.token}`
        }
    });

    assert.equal(response.statusCode, 401);
    assert.equal(f.calls.length, 0);
});

test('VIEWER cannot post Book Transfer', async (t) => {
    const f = await createFixture({
        role: USER_ROLE.VIEWER
    });

    t.after(() => f.app.close());

    const response = await f.send();

    assert.equal(response.statusCode, 403);
    assert.equal(
        response.json().error.code,
        'FORBIDDEN'
    );
    assert.equal(f.calls.length, 0);
});

test('Missing and foreign Origin are rejected', async (t) => {
    const f = await createFixture();
    t.after(() => f.app.close());

    for (const headers of [
        {
            cookie: f.authorizedHeaders.cookie
        },
        {
            cookie: f.authorizedHeaders.cookie,
            origin: 'https://example.invalid'
        }
    ]) {
        const response = await f.send({
            headers
        });

        assert.equal(response.statusCode, 403);
        assert.equal(
            response.json().error.code,
            'FORBIDDEN'
        );
    }

    assert.equal(f.calls.length, 0);
});

test('Invalid account IDs are rejected', async (t) => {
    const f = await createFixture();
    t.after(() => f.app.close());

    for (const field of [
        'sourceAccountId',
        'destinationAccountId'
    ]) {
        for (const invalidId of [
            'invalid',
            '',
            null
        ]) {
            const response = await f.send({
                payload: {
                    ...f.body,
                    [field]: invalidId
                }
            });

            assert.equal(response.statusCode, 400);
            assert.equal(
                response.json().error.code,
                'VALIDATION_ERROR'
            );
        }
    }

    assert.equal(f.calls.length, 0);
});

test('Transfer to the same account is rejected', async (t) => {
    const f = await createFixture();
    t.after(() => f.app.close());

    const response = await f.send({
        payload: {
            ...f.body,
            destinationAccountId:
                f.body.sourceAccountId
        }
    });

    assert.equal(response.statusCode, 400);
    assert.equal(f.calls.length, 0);
});

test('Invalid amounts and idempotency keys are rejected', async (t) => {
    const f = await createFixture();
    t.after(() => f.app.close());

    const payloads = [
        { ...f.body, amount: 0 },
        { ...f.body, amount: -1 },
        { ...f.body, amount: 1.5 },
        { ...f.body, amount: '250000' },
        {
            ...f.body,
            amount: Number.MAX_SAFE_INTEGER + 1
        },
        {
            ...f.body,
            idempotencyKey: 'invalid-key'
        },
        {
            ...f.body,
            idempotencyKey: null
        }
    ];

    for (const payload of payloads) {
        const response = await f.send({ payload });

        assert.equal(response.statusCode, 400);
        assert.equal(
            response.json().error.code,
            'VALIDATION_ERROR'
        );
    }

    assert.equal(f.calls.length, 0);
});

test('Forged financial and actor metadata are rejected', async (t) => {
    const f = await createFixture();
    t.after(() => f.app.close());

    for (const field of [
        'actorId',
        'postedBy',
        'status',
        'transactionNo',
        'requestHash',
        'balanceAfter',
        'type'
    ]) {
        const response = await f.send({
            payload: {
                ...f.body,
                [field]: 'FORGED'
            }
        });

        assert.equal(response.statusCode, 400);
    }

    assert.equal(f.calls.length, 0);
});

test('Insufficient balance returns 409', async (t) => {
    const f = await createFixture({
        failure: new InsufficientBalanceError()
    });

    t.after(() => f.app.close());

    const response = await f.send();

    assert.equal(response.statusCode, 409);
    assert.equal(
        response.json().error.code,
        'INSUFFICIENT_BALANCE'
    );
});

test('Idempotency conflict returns distinct 409 code', async (t) => {
    const f = await createFixture({
        failure: new IdempotencyConflictError()
    });

    t.after(() => f.app.close());

    const response = await f.send();

    assert.equal(response.statusCode, 409);
    assert.equal(
        response.json().error.code,
        'IDEMPOTENCY_CONFLICT'
    );
});

test('Unavailable account and overflow return conflict', async (t) => {
    for (const failure of [
        new BalanceAccountUnavailableError(),
        new BalanceOverflowError()
    ]) {
        const f = await createFixture({
            failure
        });

        t.after(() => f.app.close());

        const response = await f.send();

        assert.equal(response.statusCode, 409);
        assert.equal(
            response.json().error.code,
            'CONFLICT'
        );
    }
});

test('Ambiguous commit returns 503 without claiming failure', async (t) => {
    const failure = new Error(
        'Internal MongoDB commit details'
    );

    failure.hasErrorLabel = (label) =>
        label === 'UnknownTransactionCommitResult';

    const f = await createFixture({
        failure
    });

    t.after(() => f.app.close());

    const response = await f.send();

    assert.equal(response.statusCode, 503);

    assert.equal(
        response.json().error.code,
        'POSTING_OUTCOME_UNKNOWN'
    );

    assert.match(
        response.json().error.message,
        /same idempotency key/i
    );

    assert.ok(
        !response.body.includes(
            'Internal MongoDB commit details'
        )
    );
});
