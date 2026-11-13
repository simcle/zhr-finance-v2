
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    ApiError
} from '../src/services/api.js';

import {
    listActiveCashOutAccounts
} from '../src/services/cash-out-accounts.js';

function account(number) {
    return {
        id: number.toString(16).padStart(24, '0'),
        code: `ACCOUNT-${String(number).padStart(3, '0')}`,
        name: `Account ${number}`,
        type: 'BANK',
        status: 'ACTIVE',
        version: 1,
        updatedAt: '2026-11-13T02:00:00.000Z'
    };
}

function jsonResponse(data) {
    return new Response(
        JSON.stringify(data),
        {
            status: 200,
            headers: {
                'Content-Type': 'application/json'
            }
        }
    );
}

async function withMockFetch(mock, run) {
    const original = globalThis.fetch;

    globalThis.fetch = mock;

    try {
        return await run();
    } finally {
        globalThis.fetch = original;
    }
}

test('Cash Out account selector loads all ACTIVE pages', async () => {
    const urls = [];

    await withMockFetch(
        async (url) => {
            urls.push(url);

            const params = new URL(
                url,
                'http://localhost'
            ).searchParams;

            const skip = Number(params.get('skip'));

            if (skip === 0) {
                return jsonResponse({
                    items: Array.from(
                        { length: 21 },
                        (_, index) => account(index + 1)
                    )
                });
            }

            return jsonResponse({
                items: [
                    account(21),
                    account(22)
                ]
            });
        },
        async () => {
            const results =
                await listActiveCashOutAccounts();

            assert.equal(results.length, 22);
            assert.equal(urls.length, 2);

            const first = new URL(
                urls[0],
                'http://localhost'
            );

            const second = new URL(
                urls[1],
                'http://localhost'
            );

            assert.equal(
                first.searchParams.get('status'),
                'ACTIVE'
            );

            assert.equal(
                first.searchParams.get('limit'),
                '21'
            );

            assert.equal(
                first.searchParams.get('skip'),
                '0'
            );

            assert.equal(
                second.searchParams.get('skip'),
                '20'
            );
        }
    );
});

test('Cash Out account selector accepts an empty list', async () => {
    await withMockFetch(
        async () => jsonResponse({
            items: []
        }),
        async () => {
            assert.deepEqual(
                await listActiveCashOutAccounts(),
                []
            );
        }
    );
});

test('Cash Out account selector rejects non-ACTIVE account', async () => {
    await withMockFetch(
        async () => jsonResponse({
            items: [
                {
                    ...account(1),
                    status: 'INACTIVE'
                }
            ]
        }),
        async () => {
            await assert.rejects(
                () => listActiveCashOutAccounts(),
                (error) => {
                    assert.ok(error instanceof ApiError);
                    assert.equal(
                        error.code,
                        'INVALID_RESPONSE'
                    );
                    return true;
                }
            );
        }
    );
});

test('Cash Out account selector rejects duplicate account IDs', async () => {
    await withMockFetch(
        async (url) => {
            const skip = Number(
                new URL(
                    url,
                    'http://localhost'
                ).searchParams.get('skip')
            );

            if (skip === 0) {
                return jsonResponse({
                    items: Array.from(
                        { length: 21 },
                        (_, index) => account(index + 1)
                    )
                });
            }

            return jsonResponse({
                items: [
                    account(1)
                ]
            });
        },
        async () => {
            await assert.rejects(
                () => listActiveCashOutAccounts(),
                (error) => {
                    assert.ok(error instanceof ApiError);
                    assert.equal(
                        error.code,
                        'INVALID_RESPONSE'
                    );
                    return true;
                }
            );
        }
    );
});

test('Cash Out account selector rejects malformed response records',async()=>{
    for(const record of [{...account(1),id:'bad'},{...account(1),name:''},{...account(1),updatedAt:'invalid'},{...account(1),version:0}]){
        await withMockFetch(async()=>jsonResponse({items:[record]}),async()=>{await assert.rejects(listActiveCashOutAccounts());});
    }
});
test('Cash Out account pagination has a finite bound and never returns a partial list',async()=>{
    let calls=0;await withMockFetch(async()=>{
        const start=calls++*20+1;return jsonResponse({items:Array.from({length:21},(_,i)=>account(start+i))});
    },async()=>{await assert.rejects(listActiveCashOutAccounts(),e=>e.code==='ACCOUNT_LIST_INCOMPLETE');});assert.equal(calls,100);
});
