# Cash Out Summary — JSON reporting

Implements the summary portion of the approved [Phase 6E.1 design](../design/cash-out-summary-report.md). Transaction drill-down, CSV export and frontend UI are not implemented in Phase 6E.2. This is a cash-outflow recap, not an accrual-expense or profit classification. Existing Allocation GROUP/LEAF identities are reused; no expense categories are created.

## Endpoint and access

`GET /api/v1/reports/cash-out-summary?month=YYYY-MM`

Uses existing authenticated cookie sessions and role guards: ADMIN/FINANCE allowed, VIEWER 403, anonymous/expired/revoked session 401. Success and errors use `Cache-Control: no-store`. Report readers have no financial write, guard initialization, hierarchy fence, policy or index-provisioning path.

| Query | Contract |
|---|---|
| month | Required YYYY-MM, 1000-01 through 9998-12 |
| rootAllocationId | Optional canonicalizable 24-hex ID; GROUP selects itself and every descendant; LEAF selects itself |
| accountId | Optional canonicalizable 24-hex Physical Account ID; matches CASH_OUT.accountId |

Filters intersect. Omitted IDs mean all Allocations/payment accounts. Explicit empty strings, repeated values/arrays, unsupported keys, invalid months/IDs, limit and cursor are rejected. Summary has no pagination: it returns the complete bounded hierarchy. Type/status filters are not supported. All recognized Allocation statuses (ACTIVE/INACTIVE/ARCHIVED) and account types (BANK/CASH/MARKETPLACE), including INACTIVE accounts, are readable.

A well-formed unknown requested ID returns 404. A missing/corrupt reference on an actual financial record is an integrity failure, never a zero or invented Other category. Global hierarchy validation precedes subtree selection; a corrupt unrelated hierarchy can reject a scoped request. Whole-month parent validation also precedes optional monetary filters.

## Dates, snapshot and metadata

- `dateBasis: postedAt`; `timezone: Asia/Jakarta`; `status: POSTED`.
- Period starts at the selected month's first WIB instant (inclusive), ending at next month's first WIB instant (exclusive). Qualifying postedAt is also strictly before cutoffExclusive.
- transactionAt and ledger createdAt do not determine the month. Non-POSTED parents contribute no amount/count. Required historical integrity checks are independent of the period/status used for aggregation.
- All hierarchy/control, account metadata, monthly parent/ledger joins and history probes share one primary `readConcern: snapshot` transaction per response. Accumulators and resource budgets reset for a retried callback; cutoffExclusive is captured once outside retries.
- snapshotAt is a server observation time recorded while assembling the result, not MongoDB clusterTime or a reusable snapshot token. A successful retry may read a newer snapshot with the same cutoff. Independent HTTP requests can see newer data, including a transaction committed later with an earlier postedAt.
- hierarchyRevision and all names/statuses/parent relationships are **current metadata**. Cash Out has no posting-time hierarchy snapshot or policy-version linkage. `metadataBasis` and `hierarchyBasis` are both `current`. Metadata changes can change an older month's labels; persisted amounts are not recalculated.
- No current balance, monthly opening/closing balance, historical Allocation entitlement or repeatable cross-request snapshot is claimed.

## Authoritative amount and integrity scope

Canonical source is `financial_transactions` where type=CASH_OUT and status=POSTED within the WIB period/cutoff. Each included transaction must have exactly one matching OUT entry in `physical_account_ledgers` and exactly one matching CASH_OUT OUT entry in `allocation_ledgers`, both entryNo=1, with matching transaction/account/LEAF IDs, positive safe-integer amount and valid persisted balance transitions/sequences. Raw extra/wrong-owner entries are not filtered away before cardinality validation. Ledger identities are ObjectIds. Missing, duplicate, malformed or mismatched mandatory data fails the entire report.

The two debit entries represent the same outflow: the parent amount is added **once**, to its attributed LEAF. CASH_IN, BOOK_TRANSFER, ALLOCATION_REALLOCATION and non-POSTED transactions add no expense. Allocation Policy/current balances are not read to derive expense amounts.

The reader performs a fixed number of batched reads, not a separate report request per LEAF:

1. Bounded global hierarchy/control, including every ancestor edge, names/kinds/statuses, duplicate IDs, root GROUP requirement, missing parents, cycles/disconnection and LEAF child restrictions.
2. Optional payment-account metadata, validated without ACTIVE-only posting restrictions.
3. Whole-month POSTED Cash Out parents ordered postedAt/_id descending, with two-entry sentinel joins to both ledger collections and a bounded account-metadata join. All monthly parents are validated before account/subtree monetary filters.
4. Global CASH_OUT Allocation-ledger identity/owner scan without a month bound, including unknown owners and orphan parents that cannot supply a postedAt. This probe does not itself claim global amount reconciliation.
5. Combined selected-LEAF history validation, including transitions outside the requested month, Cash In partial persisted credits, duplicate relationships and both Reallocation sides/counterpart parents. ALL scope includes every known LEAF, even those with no current-month Cash Out. No historical policy entitlement reconstruction is attempted.
6. Physical-ledger all-history identity checks for accounts present in monthly Cash Out or explicitly selected account. This is the existing Account Movement identity scope, not full physical balance reconciliation or a global audit of unrelated account histories.

Parent-first reads detect missing mandatory debits; reverse/history reads detect orphan or inconsistent relationships that parent-only reads could hide. A scoped response still performs global hierarchy/monthly Cash Out validation. It does not globally audit unrelated Cash In/Reallocation histories outside the selected LEAF set. The reader validates persisted transitions; it does not introduce new global sequence-chain/current-guard reconciliation semantics.

## Totals, GROUP rollups and percentages

- totalCashOut: exact sum of selected valid parent amounts.
- uniqueTransactionCount: number of distinct selected parent transactions.
- allocationEntryCount: number of validated selected CASH_OUT Allocation debits.

The counts are conceptually distinct but equal under the existing one-LEAF-per-Cash-Out contract. A duplicate/multi-LEAF Cash Out is rejected, not silently treated as a supported split.

LEAF accumulators retain original attribution. Each GROUP rolls up its immediate children once, iteratively through every ancestor. Report total is the unique LEAF total; never sum GROUP rows plus their descendants. Hierarchy rows have deterministic preorder, siblings sorted by binary name then unique ID. Selected subtree root preserves its actual external parent, depth starts at zero, and scope.ancestorPath provides current context without additive ancestor rows.

Aggregation and count/percentage calculations use BigInt. Public money/counts are non-negative safe integer JSON numbers. Every output aggregate is checked before conversion; unsafe amounts or overflow reject the complete report. No floating-point Rupiah accumulation or coercion of numeric strings/Decimal128 ledger shapes occurs.

shareOfFilteredTotalBps uses the **same filtered total** T, not the global month or sibling policy shares. For node amount A and T>0, half-up basis points are `(A * 10000n + T / 2n) / T`. T=0 returns null. A=0 with T>0 returns 0. Rounding may leave disjoint shares summing slightly above/below 100%; financial amounts and shares are never redistributed to force 100%.

chartNodeIds is a non-overlapping frontier: top-level GROUPs for ALL; immediate children of a selected GROUP; selected LEAF for a LEAF scope. Zero-amount nodes remain in the hierarchy but are absent from the chart. No synthetic Other category is created.

## Public DTO example

The following is synthetic test data, not live financial data. Query:

`?month=2026-11&rootAllocationId=000000000000000000000002&accountId=000000000000000000000015`

```json
{
  "month": "2026-11",
  "timezone": "Asia/Jakarta",
  "dateBasis": "postedAt",
  "status": "POSTED",
  "periodStart": "2026-10-31T17:00:00.000Z",
  "periodEndExclusive": "2026-11-30T17:00:00.000Z",
  "cutoffExclusive": "2026-12-01T00:00:00.000Z",
  "snapshotAt": "2026-12-01T00:00:00.000Z",
  "metadataBasis": "current",
  "hierarchyBasis": "current",
  "hierarchyRevision": 8,
  "appliedFilters": {
    "rootAllocationId": "000000000000000000000002",
    "accountId": "000000000000000000000015"
  },
  "scope": {
    "kind": "SUBTREE",
    "rootAllocationId": "000000000000000000000002",
    "ancestorPath": [{"allocationId":"000000000000000000000001","name":"Synthetic A","nodeKind":"GROUP","status":"ARCHIVED"}]
  },
  "paymentAccount": {"accountId":"000000000000000000000015","code":"SYNTH-21","name":"Synthetic account 21","type":"BANK","status":"INACTIVE"},
  "totals": {"totalCashOut":300,"uniqueTransactionCount":1,"allocationEntryCount":1},
  "nodes": [
    {"allocationId":"000000000000000000000002","parentId":"000000000000000000000001","name":"Nested","nodeKind":"GROUP","status":"INACTIVE","depth":0,"totalCashOut":300,"uniqueTransactionCount":1,"allocationEntryCount":1,"shareOfFilteredTotalBps":10000},
    {"allocationId":"000000000000000000000003","parentId":"000000000000000000000002","name":"Leaf A","nodeKind":"LEAF","status":"ACTIVE","depth":1,"totalCashOut":0,"uniqueTransactionCount":0,"allocationEntryCount":0,"shareOfFilteredTotalBps":0},
    {"allocationId":"000000000000000000000004","parentId":"000000000000000000000002","name":"Leaf B","nodeKind":"LEAF","status":"INACTIVE","depth":1,"totalCashOut":300,"uniqueTransactionCount":1,"allocationEntryCount":1,"shareOfFilteredTotalBps":10000}
  ],
  "chartNodeIds": ["000000000000000000000004"]
}
```

The response has an exact allowlist at every level; injected private fields or inconsistent rollups/counts/shares/order/frontier fail closed. Internal actor/idempotency/hash fields, guard/fence versions, policy and database implementation data are excluded. With no account filter paymentAccount is null; ALL scope has null rootAllocationId and empty ancestorPath. A valid zero month returns zero totals, all selected nodes at zero, null percentages and empty chartNodeIds. A valid empty global hierarchy returns empty nodes. Errors are never represented as fabricated zero reports.

## Errors

All errors use `{ "error": { "code", "message", "requestId" } }`; data/driver messages are sanitized.

| Status | Code | Meaning |
|---|---|---|
| 400 | VALIDATION_ERROR | Invalid/unsupported query |
| 401 | UNAUTHORIZED | Missing/expired/revoked session |
| 403 | FORBIDDEN | Role not allowed |
| 404 | NOT_FOUND | Requested ID does not exist in otherwise valid metadata |
| 500 | CASH_OUT_SUMMARY_DATA_INVALID | Corrupt required data, inconsistent public DTO or arithmetic overflow |
| 503 | CASH_OUT_SUMMARY_TOO_LARGE | Explicit whole-response work/input/output budget exceeded |
| 500 | INTERNAL_ERROR | Unexpected driver/runtime failure |

No partial DTO is returned on any error. `/cash-out-summary/transactions` and `/cash-out-summary/export.csv` remain unregistered in this phase.

## Initial bounded-read policy and resource limitations

These are new-report **read safety ceilings**, not financial posting/domain limits or demonstrated production capacity. They cannot be raised through HTTP. Trusted constructor overrides can only lower them for deterministic safety tests.

| Budget | Initial ceiling | Accounting |
|---|---:|---|
| Global Allocation nodes | 1,000 | Raw cap+1 detection before retaining a complete tree or selecting scope |
| Whole-month POSTED Cash Out parents | 10,000 | Before monetary filters; no truncated aggregation |
| Combined history source envelopes | 10,000 | Shared across global Cash Out identity, selected-LEAF history and physical identity reads; repeated visits count as work |
| Projected input BSON | 10 MiB | Combined control, hierarchy, account metadata and joined envelopes before application retention/aggregation |
| Encoded JSON output | 2 MiB | Complete response, also enforced by public serializer |
| Per Mongo command | maxTimeMS 5,000 | Initial commands, existing Reporting convention; not an end-to-end guarantee |
| Aggregation | allowDiskUse false, batchSize 25 | Bounded join arrays; no arbitrary-depth truncation |

Ceilings are provisional defensive guards selected below/equal to existing Reporting/export references; the 1k hierarchy bound avoids adopting the prior 3k/10k envelope as safe. They are documented explicitly rather than silently returning incomplete totals. A small filtered month may still return 503 when global metadata/month work or accumulated history exceeds a limit. At approximately 20 business transactions/day, history can eventually exceed this budget; throughput, safe retention duration and production support are not certified by the target usage estimate.

The implementation retains a bounded tree, node accumulators, selected LEAF IDs, monthly account IDs and monthly transaction IDs for duplicate rejection, not all transaction/history rows. Joined envelopes are processed as a stream, then discarded. Hierarchy ordering/rollup is iterative. No per-LEAF application query loop is used. BSON caps bound processed projected payload, not driver/native allocation or every byte examined by MongoDB. cap+1 and batch sizing do not prove a hard process-RSS limit.

Global hierarchy validation and global Cash Out ledger identities remain work for every scope. Cursor/output size does not eliminate scans/joins; history limits count repeated source visits and do not bound every server-side document examined. Existing declared indexes are reused but not provisioned. The isolated integration fixture has only implicit _id indexes; explain evidence records collection scans/blocking sorting, not production index adequacy.

Snapshot callbacks use the existing driver transaction retry conventions. There is no new end-to-end HTTP deadline or transport AbortSignal propagation for this JSON reader. maxTimeMS is configured, but natural timeout/load enforcement and slow-client behavior were not certified. Resource/time acceptance remains separate from financial functional correctness.

Phase 6D.2C production performance acceptance remains BLOCKED. Its stopped large CSV workload is not rerun or reclassified by this small functional integration. Memory attribution, operational budget decisions, index/explain acceptance, representative load and longer safe soak are prerequisites for production use.

## Verification and reproduction

Database-free focused tests:

```sh
node --test apps/api/test/cash-out-summary-*.test.js
```

The real MongoDB test is explicit and excluded from default discovery:

```sh
node --test apps/api/integration/cash-out-summary-reporting.integration.mjs
```

It requires NODE_ENV=test, an owned 0600 `ZHR_REPORTING_TEST_CONFIG`, explicit test-only `ZHR_REPORTING_TEST_URI`, a fresh `ZHR_REPORTING_TEST_DATABASE=zhr_p6e2_cash_out_summary_test_<32 hex>`, and matching `ZHR_REPORTING_WRITE_APPROVAL`. No application .env/URI/database/NODE_OPTIONS fallback is permitted. Credentials stay private and must never be put in command history or committed.

Before fixture writes the harness validates the exact test endpoint/principal, pinned process/replica-set fingerprint, database absence, memory guard and exclusive private reservation. Collection UUIDs plus an ownership marker are checked before every reset. It never adopts an existing namespace, calls posting endpoints, creates indexes or touches production/staging/development financial data. Only new owned synthetic fixtures are inserted/reset. Tests retain the synthetic namespace/private results for audit; no drop/cleanup or benchmark restart is automatic. A failure stops later scenarios.

Functional scenarios cover real joins/cardinality, exact amounts, exclusions, all statuses/filters, current hierarchy, WIB boundaries, safe limits/overflow, corruption before filters/outside month, paired Reallocation history, snapshot command read concern, an intervening atomic synthetic commit, late-commit limitations, public HTTP/RBAC/errors, resource cleanup and matching before/after read-only fingerprints. Fresh results are recorded below; small fixtures are not load certification.


### Verified Phase 6E.2 results

Verified on 2026-12-02 (Asia/Jakarta), branch main, baseline `b727368cb70765ed532f69ff9a21a52f98726795`.

| Verification | PASS | FAIL |
|---|---:|---:|
| Cash Out Summary domain/repository/HTTP | 133 | 0 |
| Real MongoDB integration | 45 | 0 |
| Existing Cash Out domain/target reads | 80 | 0 |
| Existing five Reporting read suites | 356 | 0 |
| Allocation Balance + Movement read suites | 179 | 0 |
| Existing CSV Export suites | 119 | 0 |
| API regression | 2,680 | 0 |
| Workspace regression | 4,262 | 0 |

Suites overlap; these counts must not be added together. Workspace comprises API 2,680, web 1,560, contracts 1 and money 21. The integration count includes 44 child scenarios and the parent test. No skipped/cancelled tests were reported. API build and syntax checks for all ten affected JavaScript/MJS runtime/test files passed. Tracked and untracked whitespace checks passed.

The existing Cash Out group deliberately excludes new Summary tests:

```sh
node --test apps/api/test/cash-out-posting-domain.test.js apps/api/test/cash-out-target-read-repository.test.js apps/api/test/cash-out-target-read-routes.test.js
node --test apps/api/test/cash-flow-read-*.test.js apps/api/test/account-balance-read-*.test.js apps/api/test/account-movement-read-*.test.js apps/api/test/allocation-report-read-*.test.js apps/api/test/allocation-movement-read-*.test.js
node --test apps/api/test/allocation-report-read-*.test.js apps/api/test/allocation-movement-read-*.test.js
node --test apps/api/test/report-export-*.test.js
npm test --workspace=@zhr-finance/api
npm test
npm run build --workspace=@zhr-finance/api
```

The final functional integration used a newly reserved synthetic namespace, `zhr_p6e2_cash_out_summary_test_096f0366171642a426ad5058e0fb6842`. Private evidence is retained under `infra/m033b/.local/<that namespace>/`; credentials and fixture dumps are not part of this change.

- 53 report reads matched before/after collection, metadata and index fingerprints; tracked cursors/sessions closed. The deliberately intervening synthetic writer was tested separately: the active response retained revision 8/total 1,000; a subsequent response observed revision 9/total 1,010 with the same cutoff. Its intentional writes are not claimed to preserve a fingerprint across that commit.
- Actual MongoDB commands verified readConcern snapshot, one transaction/session per response, and configured 5,000 ms commands. Natural timeouts under load were not tested.
- The results-file RSS sample maximum was 156.53 MiB; a later console sample reached 156.97 MiB. Sampling was every 25 ms; neither value is a guaranteed lifetime/process peak or production memory bound. The isolated MongoDB server reported 841 MiB resident before and after. The complete parent test took approximately 4.84 seconds; this includes fixture setup/validation and is not an endpoint latency SLO.
- With implicit _id indexes only, the monthly parent cursor examined 12 documents/0 keys and returned 4 rows through COLLSCAN and blocking SORT. The physical/Allocation joins examined 40/48 documents and 0 keys (4 collection scans each); payment metadata used _id_ (4 documents/4 keys). No spill was observed in this tiny fixture. This is not a production index/load assessment.
- Maximum-safe integer, aggregate overflow, sentinel cardinalities, outside-period integrity, paired Reallocation validation, cap/input/output rejection, empty data, filtering, all recognized statuses and sanitized HTTP/RBAC failures were exercised. Repeated canonical transaction identities fail closed rather than being deduplicated or double-counted, including an adversarial changed-timestamp envelope in the domain regression.

Retained evidence SHA-256 values:

```text
results.json  dac103ac2d0cad9dd47ff8901cf033004369d21782533419e99de17d0ba661d5
explain.json  f483bec5690bf74f18a02680fcd73a27016c7046b6e2f09094491ad650e315eb
integration log (/tmp/zhr-cash-out-summary-integration.log)
              630235095acdb4f8be9d98b56e54cd8cc7cb1063a8687238c43a5603c5c10fc0
```

Only this new owned test namespace received synthetic fixture writes. No real financial database, posting endpoint, guard initialization, production index provisioning, CSV implementation or frontend implementation was used. Production performance acceptance remains BLOCKED independently of these functional results.
