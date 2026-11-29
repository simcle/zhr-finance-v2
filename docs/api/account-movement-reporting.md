# Account movement reporting

`GET /api/v1/reports/account-movements?accountId=<24hex>&month=YYYY-MM`

Read-only ADMIN/FINANCE access; VIEWER 403, anonymous 401. All responses use `Cache-Control: no-store`. Authentication/session conventions are unchanged. Missing account: 404 `NOT_FOUND`; invalid query: 400 `VALIDATION_ERROR`; invalid financial relationships: 500 `ACCOUNT_MOVEMENT_DATA_INVALID`; unexpected infrastructure errors: sanitized 500 `INTERNAL_ERROR`.

## Query

Required single-string `accountId` (24 hex, normalized lowercase) and `month` (1000-01 through 9998-12). Optional `limit` (1–100, default 50) and opaque `cursor` (max 1024 characters). Unknown or repeated keys are rejected. One account per request. ACTIVE and INACTIVE accounts are included; posting eligibility restrictions do not apply. Account metadata is current, not historical.

## Sources and classification

Sources: `physical_accounts`, `financial_transactions`, `physical_account_ledgers`. No current balance guard is read or changed. Parent transaction `postedAt` is the date basis; ledger `createdAt` and effective `transactionAt` are not used.

| Transaction | Selected account | Direction | Metric |
| --- | --- | --- | --- |
| CASH_IN | accountId | IN | externalCashIn |
| CASH_OUT | accountId | OUT | externalCashOut |
| BOOK_TRANSFER | sourceAccountId | OUT | transferOut |
| BOOK_TRANSFER | destinationAccountId | IN | transferIn |
| ALLOCATION_REALLOCATION | no physical movement | none | excluded |

Only POSTED parent transactions in the WIB month and before cutoffExclusive contribute. Each metric contains exact integer Rupiah `amount` and a count of parent transactions. One valid ledger per selected account/transaction makes that count exact. Book Transfer contributes once per selected account, never to external income or expense. Two account reports show equal transfer-out/in amounts for the same valid transfer.

`netExternalMovement = externalCashIn.amount - externalCashOut.amount`

`netAccountMovement = externalCashIn.amount + transferIn.amount - externalCashOut.amount - transferOut.amount`

Amounts and persisted ledger balances must be nonnegative safe integers; transaction amounts and sequences must be positive. BigInt accumulation and signed net computation fail closed outside the safe-integer range, including overflow of any individual category. No floating-point monetary aggregation occurs.

## Public DTO example

Illustrative synthetic Cash In, not live data:

```json
{
  "account": {"accountId": "000000000000000000000001", "code": "BANK-001", "name": "Synthetic bank", "type": "BANK", "status": "INACTIVE"},
  "metadataBasis": "current",
  "month": "2026-11",
  "timezone": "Asia/Jakarta",
  "periodStart": "2026-10-31T17:00:00.000Z",
  "periodEndExclusive": "2026-11-30T17:00:00.000Z",
  "cutoffExclusive": "2026-12-01T00:00:00.000Z",
  "snapshotAt": "2026-12-01T00:00:00.000Z",
  "dateBasis": "postedAt",
  "status": "POSTED",
  "totals": {
    "externalCashIn": {"amount": 1000, "count": 1},
    "externalCashOut": {"amount": 0, "count": 0},
    "transferIn": {"amount": 0, "count": 0},
    "transferOut": {"amount": 0, "count": 0},
    "netExternalMovement": 1000,
    "netAccountMovement": 1000,
    "transactionCount": 1
  },
  "rows": [{"transactionId": "000000000000000000000001", "transactionNo": "SYNTHETIC-1", "type": "CASH_IN", "postedAt": "2026-11-01T00:00:00.000Z", "direction": "IN", "amount": 1000, "sequence": 1, "balanceBefore": 0, "balanceAfter": 1000, "counterpartyAccountId": null}],
  "pagination": {"limit": 50, "hasMore": false, "nextCursor": null}
}
```

Counterparty is the other persisted account ID for transfers, otherwise null. No historical counterparty name is invented. Public serialization explicitly allowlists nested fields; actor, request fingerprint, guard versions and internal database fields are excluded.

## Integrity and read strategy

One primary transaction with `readConcern: snapshot` encompasses account metadata, the selected-account integrity probe, and the monthly transaction/ledger join. This establishes one response snapshot; transaction retries may obtain a different snapshot and only the successful attempt is returned.

The integrity probe checks selected-account ledger parent existence, valid parent posting-date type, compatible physical transaction type and account membership. Orphans/mismatches are not silently discarded by an inner join. This probe covers the selected account's ledger history, not unrelated accounts. Monthly transactions are then joined to up to three physical ledger entries: CASH_IN/OUT require exactly one; BOOK_TRANSFER requires exactly two (entryNo 1 OUT source, entryNo 2 IN destination). Account IDs, parent IDs, amount, direction, sequence and arithmetic before/after are validated. Both transfer sides are validated even when only one account is reported. Missing monthly ledgers, duplicate sides and malformed relationships fail before a report is returned. Non-POSTED transactions do not contribute metrics; valid out-of-period transactions are not materialized in application memory.

Monthly results are streamed in bounded driver batches; only limit+1 public rows, aggregate counters and the preceding sort key are retained. Totals still consume every matching monthly transaction, including rows before/after the requested cursor. No frontend page summation, ledger writes, balance initialization, index provisioning or posting calls occur.

## Dates, cutoff and pagination

Month start is inclusive at WIB midnight; next-month start exclusive. The database upper bound is min(periodEndExclusive, cutoffExclusive). Cutoff is captured once before the snapshot transaction and reused across retries within that request. It filters postedAt, not commit time: a late-committed transaction carrying an earlier postedAt may appear on a later request with the same cutoff. No repeatable snapshot across requests or retries is promised.

`snapshotAt` is an application observation time during report construction, not a MongoDB cluster time, reusable snapshot token or historical as-of query. Metadata is current in the snapshot. Detail balanceBefore/After values are persisted ledger movement context, **not opening or closing balances or historical month-end balances**. No such balance report is provided.

Order: postedAt DESC, transaction ObjectId DESC. A valid physical movement has exactly one selected-account ledger per parent, so the unique transaction ID resolves equal timestamps. Cursor is versioned, canonical base64url and bound to accountId/month; it carries the last postedAt/ID. Subsequent rows have a strictly smaller composite key. `hasMore` uses limit+1, nextCursor is null at the end. No offset or invented total page count. Different page requests may see changed metadata, totals, rows and cutoffs. Cursors do not freeze data or authorize access.

## Index/performance limitations

Existing transaction index: `{postedAt:-1,_id:-1}`; ledger indexes: unique `{accountId:1,sequence:1}` and `{transactionId:1,entryNo:1}`. The date index may support monthly range/order and transactionId prefix may support ledger lookup. Account association uses an OR and may scan additional monthly transactions. Integrity probe uses the accountId prefix and parent `_id` lookup but can examine the selected account's complete ledger history. No indexes are added or hinted.

Cursor filtering is applied while streaming after monthly aggregation: it reduces retained detail rows, not monthly total-query database work. `$lookup` outputs are bounded to detect unexpected cardinality. Application memory remains bounded by batch and row size rather than historical row count; MongoDB sort/join execution still needs separate assessment. `allowDiskUse:false`, batchSize 100 and maxTimeMS 5000 are configured. This is not a proven end-to-end deadline or production throughput guarantee. Snapshot transactions may be long for high activity accounts.

Explain plans, realistic cardinality, indexes, memory, concurrency and timeout/load acceptance remain outstanding. Real MongoDB synthetic execution is verified below; source fixtures and the small integration dataset do not establish production performance. No MongoDB operations are required by default tests.

## Tests

`node --test apps/api/test/account-movement-read-*.test.js`

Focused tests cover classification, arithmetic, bounds, filters/cursors, ledger relationships, read-only interfaces, shared snapshot/session options, stream cleanup, real Fastify injection RBAC and serialization. Real MongoDB synthetic acceptance is recorded below.


## Isolated MongoDB integration acceptance

`apps/api/integration/account-movement-reporting.integration.mjs` reuses the existing test-only deployment verification harness. It checks owner-only private configuration/credential files, exact host 127.0.0.1:27019, authenticated test identity, replica-set process fingerprint, and absence of the requested database before creating synthetic collections. It never targets development port 27018, calls posting endpoints, creates indexes or cleans existing databases. Existing database names and filesystem reservations are not adopted. Configuration remains private under `infra/m033b/.local` and is not shipped in source.

Choose a fresh 32-character lowercase hex suffix, substitute it for FRESH32HEX in both names below, and run only when the existing isolated deployment is available:

```sh
NODE_ENV=test \
ZHR_REPORTING_TEST_DATABASE=zhr_p6c3a_movement_test_FRESH32HEX \
ZHR_REPORTING_WRITE_APPROVAL=zhr_p6c3a_movement_test_FRESH32HEX \
node --test apps/api/integration/account-movement-reporting.integration.mjs
```

Names use the shorter prefix to remain within MongoDB's 63-byte database-name limit. The initial harness attempt used an overlong name and stopped at collection creation before inserting fixtures; no reporting implementation correction was needed. The corrected run passed 33 scenarios plus one parent test: **34 PASS / 0 FAIL**. Test fixtures and private explain evidence are retained; no automatic cleanup occurs. Default `npm test` does not run this explicitly gated integration file.

Actual BSON joins verified Cash In, Cash Out, both Book Transfer directions, Reallocation exclusion, parent postedAt basis, POSTED filtering, complete totals over paginated details, equal timestamps, WIB month edges, year transition, leap day, inactive metadata and zero-activity periods. Corrupt/missing/duplicate ledger relationships and unsafe/fractional/Decimal128 stored numbers were rejected; safe maximum values and overflow behavior matched the number-based domain contract.

### Cursor uniqueness

The storage indexes do not independently express uniqueness of (accountId, transactionId): they constrain (accountId, sequence) and (transactionId, entryNo). Additional malformed entries can therefore exist if those keys differ. Reporting does not silently assume uniqueness. It validates exactly one selected-account ledger for each Cash In/Out and exactly one side per account for a two-account transfer, rejecting duplicate sides before returning any totals or details. The real MongoDB duplicate-row scenario failed closed. For valid supported transactions there is one report row per parent, so postedAt plus unique parent transaction ID is sufficient; a ledger ID tie-breaker is unnecessary under this enforced reporting contract. Introducing a legitimate multi-entry-per-account transaction type would require a new contract review.

### Snapshot and cutoff evidence

Command monitoring captured actual `startTransaction: true` and `readConcern: snapshot`. A synthetic writer atomically changed selected account metadata, a parent Cash In amount and its physical ledger after the initial account read. The in-flight report retained the original metadata, totals and ledger values; the next request saw all committed changes. An uncommitted backdated synthetic transaction was excluded, then included by a separate request after commit with the same cutoff. These tests establish neither repeatable snapshots across pages nor commit-time filtering.

A report-only read emitted read/transaction commands and left account, transaction and ledger documents, collection identities and indexes unchanged. Fixture insertion/reset and the deliberate synthetic concurrent writer are separate test setup operations, not report writes. No physical balance collection is created or touched.

### Explain evidence and limitations

No indexes were provisioned; fixture collections had only implicit `_id_` indexes.

| Operation | Documents examined | Keys examined | Observed strategy |
| --- | ---: | ---: | --- |
| Monthly transaction input | 6 | 0 | COLLSCAN, projection, blocking SORT on postedAt/_id |
| Monthly physical ledger lookups | 28 total | 0 | 4 collection scans; no lookup index |
| Integrity selected-account ledger input | 7 | 0 | COLLSCAN; 5 selected-account rows |
| Integrity parent lookups | 5 | 5 | `_id_` index; 5 parent lookups |

The monthly query returned four valid parent transactions. The integrity input also included a selected-account ledger under an excluded non-POSTED parent; there is no period match in this probe. It scans account ledger history regardless of requested month, potentially failing closed on malformed historical relationships. At most one integrity error document is returned, but that output limit does not bound documents examined when data is valid.

Cursor comparison occurs after the database query, so every page repeats monthly aggregation/lookup work and the integrity probe. It limits returned/retained detail rows, not database work. The fixture SORT reported totalDataSizeSorted 1081 bytes, usedDisk false and zero spills. The observed blocking sort had a 104857600-byte configured memory limit; this is a server limit, not measured report memory consumption or a production memory guarantee. Application retention is batch-limited plus limit+1 detail rows and counters. Existing production index adequacy, join/sort memory under representative load, transaction duration, five-second timeout behavior under load and concurrency performance remain unverified. Tiny fixture timings are not production acceptance.
