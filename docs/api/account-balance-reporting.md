# Account balance reporting

`GET /api/v1/reports/account-balances`

Authenticated ADMIN and FINANCE only. VIEWER receives 403; anonymous requests receive 401. Responses use `Cache-Control: no-store`. This endpoint never posts transactions, initializes guards, provisions indexes, or writes financial records.

## Query

All parameters are optional, single string values. Unknown/repeated parameters are rejected with 400 `VALIDATION_ERROR`.

| Parameter | Contract |
| --- | --- |
| accountId | 24 hexadecimal ObjectId; normalized lowercase; nonexistent identity yields an empty report |
| type | BANK, CASH, MARKETPLACE |
| status | ACTIVE, INACTIVE |
| limit | Integer 1–100, default 50 |
| cursor | Opaque nextCursor from the preceding response, maximum 1024 characters |

Filters intersect and apply to account metadata. Default includes all types and both statuses, unlike ACTIVE-only posting eligibility. No date filter or historical balance is implied. Cursors are versioned, canonical base64url JSON, validated and bound to the accountId/type/status filter scope. Page size may change between requests. Cursors are navigation data, not authorization credentials.

## Public DTO example

Illustrative fixture, not live database evidence:

```json
{
  "snapshotAt": "2026-11-29T00:00:00.000Z",
  "appliedFilters": {"accountId": null, "type": null, "status": null},
  "totalBalance": 5000,
  "accountCount": 1,
  "activeAccountCount": 1,
  "inactiveAccountCount": 0,
  "rows": [{"accountId": "000000000000000000000001", "code": "BANK-001", "name": "Example bank", "type": "BANK", "status": "ACTIVE", "balance": 5000}],
  "pagination": {"limit": 50, "hasMore": false, "nextCursor": null}
}
```

Amounts are exact nonnegative safe-integer Rupiah numbers. Total uses BigInt addition and fails closed above Number.MAX_SAFE_INTEGER. Internal guard versions and private account metadata are excluded. Summary counts and total cover the complete filtered set, independently of cursor and page size.

## Authoritative sources and integrity

Account identity comes from `physical_accounts`; current balance comes from `physical_account_balances` keyed by accountId. Missing guard means zero. Stored balance and internal version must both be nonnegative safe integers, matching existing Dashboard guard semantics. Negative, malformed, unsafe, duplicate, or orphan guards fail the entire report, including when outside the requested filter/page. Invalid account identities/metadata also fail. No historical ledger summation or current-policy recalculation occurs.

Errors are sanitized: invalid stored financial data returns 500 `ACCOUNT_BALANCE_DATA_INVALID`; unexpected read failures return 500 `INTERNAL_ERROR`. No database documents or exception details are exposed.

## Snapshot and pagination

Both projected collection reads run sequentially within one primary MongoDB transaction with read concern `snapshot`. Metadata, guards, totals, counts and rows in a successful response use that transaction's snapshot. The driver may retry the entire transaction; only the successful attempt's result is returned. `snapshotAt` is the application observation timestamp after reads, not a MongoDB cluster timestamp or historical as-of selector.

Ordering is code ascending, then unique account ID ascending, with binary string comparisons. The next page selects keys strictly greater than the last emitted key; no offset is used. Stable datasets yield no duplicate/skipped rows. There is no repeatable snapshot across requests: concurrent posting or metadata changes can change totals and page contents. Cursor pagination is not a frozen export.

## Performance and acceptance limitations

This minimum implementation reuses Dashboard's complete-dataset validation approach: projected account and guard collections are materialized and validated in application memory, then filtered, summed and ordered. It does not scan transaction history or sum frontend pages. Memory and sorting costs grow with the number of accounts/guards; page size bounds public rows, not internal scan size. Full integrity validation intentionally covers records outside the filter.

Existing indexes include unique account code, account type/status, and unique guard accountId. No indexes are created here. The current full scans cannot be assumed to benefit from those indexes; filtered-query optimization must preserve global orphan/duplicate detection. Production acceptance requires realistic cardinality, explain plans for both reads, memory/latency measurements and transaction-duration review. Each find sets maxTimeMS 5000, which is not an end-to-end response deadline or proven load SLA. MongoDB transaction/snapshot support is required. Real MongoDB synthetic integration is verified as described below; production performance is not established.

## Verification

`node --test apps/api/test/account-balance-read-*.test.js`

Fixtures exercise domain validation, exact arithmetic, filters, pagination, shared session/read concern, sanitized DTOs and real Fastify authentication guards. They perform no MongoDB operations.


## Isolated MongoDB integration acceptance

Run the explicit integration file (not discovered by default source-only tests) against the existing fingerprint-verified isolated replica set at 127.0.0.1:27019. The harness reuses the private deployment configuration and test credentials under `infra/m033b/.local`, with owner-only file checks. Missing configuration or a changed deployment identity fails closed. No credentials are included in this document or test source. Ports 27017/27018 and application databases are not targets.

Choose a fresh database suffix (32 lowercase hexadecimal characters) and set the same full name for both approval variables:

```sh
NODE_ENV=test \
ZHR_REPORTING_TEST_DATABASE=zhr_p6c1_account_balance_test_<fresh32hex> \
ZHR_REPORTING_WRITE_APPROVAL=zhr_p6c1_account_balance_test_<fresh32hex> \
node --test apps/api/integration/account-balance-reporting.integration.mjs
```

Replace `<fresh32hex>` before execution; existing database names/reservations are rejected. This command intentionally creates and changes synthetic fixtures only within that new disposable test database. It never invokes posting endpoints, provisions indexes, adopts existing databases, or cleans up automatically. Fixture data and private explain evidence are retained. Running it requires the existing isolated test deployment; default `npm test` does not require MongoDB.

Acceptance: 26 scenarios plus one parent test passed (27 Node tests, zero failures). Coverage includes real BSON numeric handling, missing/corrupt/duplicate/orphan guards, all metadata filters, equal-code ID tie-breaking, complete totals across pages, overflow rejection, HTTP RBAC and public serialization. Decimal128 guard values are deliberately rejected, preserving existing number-based guard semantics; totals use BigInt after validating each decoded number.

The snapshot test committed a synthetic metadata/status and guard change after the account read but before the guard read. The response retained the original name, active count, balance and total; a separate later request saw the committed changes. Command monitoring also confirmed `readConcern: snapshot` and `startTransaction: true` on the actual read. `snapshotAt` remains an application observation timestamp, not a reusable snapshot token.

A separate unmodified report read emitted only read/transaction commands and left documents, collection identities and indexes unchanged. Fixture preparation and the intentional concurrent writer are excluded from this read-only assertion.

Explain results for the tiny fixture: account read examined 4 documents / 0 keys; guard read examined 3 documents / 0 keys. Both used PROJECTION_SIMPLE over COLLSCAN, with only implicit `_id_` indexes present. No database SORT stage is used: ordering/filtering/cursor comparison run in application memory. Cursor pagination therefore does **not** reduce database documents read or full-collection materialization. Memory is O(accounts + guards), sorting is O(filtered accounts × log(filtered accounts)); these are implementation characteristics, not production load measurements. Production index adequacy, memory limits, concurrency load, and timeout enforcement remain unverified.
