# Cash Out Summary — JSON reporting

Implements the summary portion of the approved [Phase 6E.1 design](../design/cash-out-summary-report.md), with the exact approved transaction drill-down DTO added in Phase 6E.3 (documented below). The read-only [frontend is implemented in Phase 6E.4](../frontend/cash-out-summary-report.md); Summary CSV export is implemented in Phase 6E.5 (documented below). This is a cash-outflow recap, not an accrual-expense or profit classification. Existing Allocation GROUP/LEAF identities are reused; no expense categories are created.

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

No partial DTO is returned on any error. `/cash-out-summary/export.csv` remains unregistered. The transaction drill-down is available as documented below; it uses the same error codes and sanitized envelopes.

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


## Phase 6E.3 — transaction drill-down

`GET /api/v1/reports/cash-out-summary/transactions?month=YYYY-MM`

The approved detail DTO is preserved exactly. No description, account/Allocation name, GROUP path, scope object, balance, ledger or private database fields are added to rows. Descriptions remain in the existing Transaction Detail feature. Current identity labels/context can later be obtained from Summary or authorized catalogs, with their independent-snapshot limitations. No additional metadata joins for UI convenience are performed.

| Query | Detail contract |
|---|---|
| month | Required; same WIB period and supported bounds as Summary |
| rootAllocationId | Optional; GROUP includes all descendant LEAFs, LEAF includes itself |
| accountId | Optional; same persisted parent payment-account filter as Summary |
| limit | Optional decimal string, default 50, allowed 1–100; no signs, leading zeros, fractions or arrays |
| cursor | Optional canonical base64url version-1 keyset cursor, maximum 1,024 characters |

All filters intersect, and all recognized Allocation statuses and INACTIVE payment accounts remain eligible for reads. Unknown well-formed targets return 404; invalid required financial references return a sanitized integrity error. ADMIN/FINANCE access, VIEWER 403, anonymous/expired/revoked 401 and Cache-Control no-store match Summary.

Rows are ordered by postedAt descending, then canonical transaction ID descending, with one row per parent Cash Out. The cursor contains exactly `{v:1,month,rootAllocationId,accountId,postedAt,id}`; omitted filters are encoded as null. Its scope must match normalized request filters, with a canonical ISO postedAt inside the requested WIB period and a canonical 24-hex transaction ID. Unsupported keys, duplicate HTTP query values, malformed base64url/JSON, wrong version, cross-scope values and out-of-period cursor dates return 400 VALIDATION_ERROR before a session is opened.

The cursor is an unsigned navigation position, not an authorization capability, snapshot token or cryptographic tamper-proof artifact. Changing its position cannot skip required financial validation or change filtered totals. The next page retains rows strictly older than `(postedAt,id)`; page-size changes are permitted without changing filter scope. Limit+1 determines hasMore, and nextCursor is null when no more rows exist. There is no offset scan or total page count. A valid exhausted page can be empty while monthly totals remain nonzero.

The complete whole-month/global/history validation path is shared with Summary, in one primary readConcern snapshot transaction per response. The reader validates every bounded monthly POSTED Cash Out and both raw mandatory ledger joins before optional monetary filters or pagination, rejects duplicate canonical parents and arithmetic overflow, checks global hierarchy/reverse Cash Out identities, selected-LEAF history (including paired Reallocation/counterpart parents) and involved-account identity history. Corruption outside the page still fails the entire response. This is the same advertised integrity scope as Summary, not a new global audit of unrelated histories.

Only validated selected Cash Out amounts contribute once to totals. The page retains at most limit+1 ID-only rows while complete filtered totals use BigInt. For an unchanged synthetic dataset, all pages' unique transaction amounts reconcile to Summary's total. Page amounts alone are not used to derive authoritative monthly totals. CASH_IN, BOOK_TRANSFER, ALLOCATION_REALLOCATION and non-POSTED parents contribute no rows or money.

cutoffExclusive is fixed before transaction retries; retry-local totals/pages reset. snapshotAt remains observation metadata, hierarchyRevision/current-basis flags describe the same response snapshot, and postedAt determines WIB membership rather than transactionAt/ledger createdAt. Later detail pages, Summary requests and retries may see newer data or late commits even with an identical cutoff. No frozen multi-request snapshot or opening/closing balances are represented.

All existing read/input/history/node ceilings and sanitized errors apply unchanged. The page limit bounds retained output, not monthly joins, global hierarchy work or full-history integrity work. No new indexes are provisioned. The configured per-command 5-second timeout is not an end-to-end deadline or certified load limit; no new transport cancellation guarantee is claimed. Production performance acceptance remains BLOCKED.

### Detail DTO example

Synthetic fixture request:

`?month=2026-11&rootAllocationId=000000000000000000000002&accountId=000000000000000000000015&limit=1`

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
  "totals": {
    "totalCashOut": 300,
    "uniqueTransactionCount": 1,
    "allocationEntryCount": 1
  },
  "rows": [
    {
      "transactionId": "000000000000000000000067",
      "transactionNo": "SYNTHETIC-103",
      "type": "CASH_OUT",
      "status": "POSTED",
      "postedAt": "2026-11-04T00:00:00.000Z",
      "transactionAt": "2000-01-01T00:00:00.000Z",
      "amount": 300,
      "accountId": "000000000000000000000015",
      "allocationId": "000000000000000000000004"
    }
  ],
  "pagination": {
    "limit": 1,
    "hasMore": false,
    "nextCursor": null
  }
}
```

The strict public serializer rejects extra fields, malformed rows, ordering/identity/cursor inconsistencies, wrong filter/period mapping, unsafe values and inconsistent page/totals relationships. Repository validation establishes the GROUP ancestry and financial ledger relationships; the ID-only public DTO does not expose that internal proof. Summary's DTO is unchanged.

### Detail verification commands

```sh
node --test apps/api/test/cash-out-summary-domain.test.js apps/api/test/cash-out-summary-read-*.test.js
node --test apps/api/test/cash-out-summary-transactions*.test.js
node --test apps/api/integration/cash-out-summary-reporting.integration.mjs
node --test apps/api/integration/cash-out-summary-transactions.integration.mjs
```

Both integration commands require the explicit isolated configuration, test-only URI, matching write approval, pinned deployment fingerprint and fresh owned namespace described above. The new detail harness requires `ZHR_REPORTING_TEST_DATABASE=zhr_p6e3_cash_out_detail_test_<32 hex>`; the unchanged Summary harness retains its existing namespace prefix. Each creates only a new synthetic namespace and never adopts existing financial collections. Both retain private results/explain evidence, verify read-only fingerprints and close cursors/sessions. Default workspace tests do not start MongoDB fixtures. Production/staging access, posting endpoints, index provisioning and load fixtures are excluded.


### Verified Phase 6E.3 results

Verified on 2026-12-02 (Asia/Jakarta), main, baseline `c53670bd33b1dcc38f33e5c899b3f2a06c9e8b8b`. No production index/load acceptance is implied.

| Verification | PASS | FAIL |
|---|---:|---:|
| Existing Cash Out Summary focused | 133 | 0 |
| Cash Out transaction detail focused | 146 | 0 |
| Existing Summary real MongoDB integration | 45 | 0 |
| Detail real MongoDB integration | 48 | 0 |
| Existing Cash Out | 80 | 0 |
| Existing five Reporting read suites | 356 | 0 |
| Allocation Reporting | 179 | 0 |
| Existing Export | 119 | 0 |
| API regression | 2,826 | 0 |
| Workspace regression | 4,408 | 0 |

Counts overlap; do not add suites together. Workspace comprises API 2,826, web 1,560, contracts 1 and money 21. No final skips/cancellations were reported. API build and all nine changed/new runtime/test JavaScript/MJS syntax checks passed. Whitespace checks cover tracked and new files.

The real Summary run has 44 child scenarios plus its parent; the real detail run has 47 child scenarios plus its parent. Summary recorded 53 matching before/after read-only fingerprints and detail recorded 92. Both verified primary readConcern snapshot commands, the same response's session/transaction identity, cursor/session closure, sanitized HTTP authorization/errors and an intervening intentional synthetic commit. The old response retained revision 8/total 1,000; the subsequent response saw revision 9/total 1,010 with the same cutoff. That intentional writer is not claimed to preserve fingerprints across its commit.

Detail traversed equal-postedAt fixtures with page sizes 1, 2, 3, 50 and 100 and reconciled all unique row amounts to Summary on unchanged fixtures. Unit tests additionally traverse 105 rows, including 100-row pages. Final/exhausted pages, changing page sizes, scope-invalid cursors, complete-period totals, corruption beyond the cursor and all approved DTO fields were exercised. The shared complete validation path uses the same monthly query and ledger joins as Summary, with no additional UI metadata joins.

The two new owned synthetic databases were:

```text
Summary: zhr_p6e2_cash_out_summary_test_069991bc06a69437d27bf96978c77cc7
Detail:  zhr_p6e3_cash_out_detail_test_972a32fd94ef2ade4ba72daab8ceb12f
```

Private evidence is retained in `infra/m033b/.local/<namespace>/`. Neither database dumps nor credentials are included in this change. The original Phase 6E.2 results/evidence hashes remain untouched. Final evidence SHA-256:

```text
Summary results.json 79a931ee848c08e7a52d7d6519f66ea69389a3f11b93d6d237670f9c76755a8b
Summary explain.json af4b6865883789a899c54752621cf1398a8e3045b3bb11efe8ee8a3a33895dab
Detail  results.json 2c2169259610f7432eac16888452a163e33f4ba31466a79adafe81f04bda7660
Detail  explain.json dfd8c2536627ae493d371587c4991353f2d8fb1eaae5b7bed43bf61be8571aa0
```

Both tiny explain fixtures used implicit _id indexes only. Parent reads observed COLLSCAN/blocking SORT (12 documents/0 keys/4 results); physical and Allocation joins examined 40/48 documents, 0 keys and 4 collection scans each; account validation used _id_. No new indexes were created. Pagination does not reduce these complete validation queries.

Sampled test-process RSS stayed below the existing 384 MiB warning: the final console sample maximum was 156.95 MiB for Summary and 153.80 MiB for detail. These 25 ms samples are not guaranteed lifetime peaks or production memory bounds. MongoDB reported 841 MiB resident before/after each run. Functional runs used tiny fixtures only; the stopped Phase 6D.2C load matrix was not resumed. Production performance acceptance remains BLOCKED; representative index/load/memory/timeout acceptance is still outstanding.

## Phase 6E.5 — Summary CSV export

`GET /api/v1/reports/cash-out-summary/export.csv?month=YYYY-MM`

Required `month`; optional `rootAllocationId` and `accountId`, exactly as Summary. GROUP includes itself and descendants; LEAF includes itself; account and Allocation filters intersect. All recognized Allocation statuses and inactive historical accounts remain readable. Omit optional All IDs; explicit empty IDs, arrays, pagination, collapse state and unknown parameters are invalid. ADMIN/FINANCE only; VIEWER 403, anonymous/expired session 401. Existing same-origin controls apply, with no CORS relaxation. Success and errors have `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.

The adapter calls `CashOutSummaryReadRepository.readForExport`, using the same hierarchy, monthly parents, raw ledger cardinality, ownership, amounts, transitions, reverse identities and selected-history validation as JSON. It does not fetch paginated HTTP data or reconstruct policy entitlements. Only valid POSTED CASH_OUT contributes amounts; the one physical OUT and one LEAF OUT prove one outflow, not two expenses. Global/whole-month validation still precedes optional scope filtering. JSON Summary and drill-down DTOs remain unchanged.

### CSV schema version 1

Existing rectangular framing: `record_type,key,value` followed by exactly these 11 detail columns, in order:

| Column | Type / meaning |
|---|---|
| allocationId | Text; original node ID |
| parentId | Nullable text; current parent ID, even outside a selected subtree |
| depth | Integer; depth relative to returned scope |
| nodeKind | GROUP or LEAF |
| name | Current node name |
| status | Current node status |
| leafCashOutRupiah | Integer for LEAF, empty for GROUP |
| groupRollupCashOutRupiah | Integer for GROUP, empty for LEAF |
| uniqueTransactionCount | Integer; unique transactions attributed to this node/rollup |
| allocationEntryCount | Integer; attributed debit entries for this node/rollup |
| shareOfFilteredTotalBps | Nullable integer; backend rounded bps of filtered total; empty at zero total |

METADATA keys: schemaVersion, reportName (`cash-out-summary`), exportGeneratedAt, timezone (`Asia/Jakarta`), currency (`IDR`), month, periodStart, periodEndExclusive, cutoffExclusive, snapshotAt, dateBasis (`postedAt`), status (`POSTED`), metadataBasis and hierarchyBasis (`current`), hierarchyRevision, appliedFilters.rootAllocationId, appliedFilters.accountId, scope.kind and scope.rootAllocationId. Nullable IDs are empty quoted cells.

SUMMARY keys are exactly `totals.totalCashOut`, `totals.uniqueTransactionCount` and `totals.allocationEntryCount`, once each. DETAIL rows preserve Summary hierarchy ordering. **Only LEAF monetary rows reconcile to totalCashOut.** GROUP rollups, their counts and their percentages overlap descendants and must not be summed with LEAF values. An empty period still exports the complete eligible scope with zero amounts/counts and empty shares; an empty hierarchy exports metadata/summary with no invented rows. This file is a Summary hierarchy export, not a transaction register.

BigInt accumulation and checked safe-integer output conversion are inherited from Summary; unsafe input and total overflow fail closed. Money is serialized as exact integer digits, without Rp, grouping separators, decimals or floating-point recalculation. UTF-8 BOM, CRLF, fully quoted cells, doubled embedded quotes, multiline text and text-only formula defense reuse the existing encoder unchanged. A leading tab protects formula-like text; numeric cells remain numeric. Filenames use only validated report/filter IDs and generated timestamps, never free-text names.

### Snapshot and operational limits

One primary `readConcern: snapshot` transaction per export. Export uses the existing **single-attempt** transaction helper, not JSON's automatic callback retry loop. Every financial read in this export shares its session/transaction. A fixed exclusive cutoff bounds postedAt, not commit time. `snapshotAt` is an assembly observation time, not a reusable token. Summary, drill-down and CSV are separate requests and can observe different snapshots; late commits with older postedAt can appear in a later export with the same cutoff. Historical months retain current hierarchy classification. No historical opening/closing balance or accrual-expense claim is added.

No limits were raised. Generic export controls remain 10 seconds preparation, 5 seconds configured maxTimeMS per command, 10 MiB input and 10 MiB encoded output, 10,000 generic rows, one active export/user/process and two/API process. Cash Out's stricter existing limits also apply: 1,000 global nodes, 10,000 monthly parents, 10,000 combined history rows, 10 MiB input and 2 MiB assembled Summary JSON. Cursor batches remain 25 with allowDiskUse false. A smaller active limit wins; scope selection does not bypass global integrity or caps. Admission is process-local, not distributed across API instances.

All validation/encoding completes before attachment headers or bytes are sent. Query errors: 400 VALIDATION_ERROR; unknown requested target: 404 NOT_FOUND; integrity/unsafe/overflow: 500 EXPORT_DATA_INVALID; size/cap rejection: 503 EXPORT_TOO_LARGE; preparation deadline: 503 EXPORT_TIMEOUT; cancellation: 499 EXPORT_CANCELLED; same-user busy: 429 EXPORT_USER_BUSY; process capacity: 503 EXPORT_CAPACITY_BUSY. Unexpected errors are sanitized as 500 INTERNAL_ERROR. Error responses are JSON with requestId and no successful CSV attachment. Cursors/sessions close on failure/cancellation; capacity remains leased until response completion/close. The driver's commit operation must settle before session cleanup, so a deadline is a rejection boundary, not a guaranteed instant transport shutdown. Disconnect after headers may not be convertible to JSON; a truncated transfer is never classified as successful.

### Reproducible verification

```sh
node --test apps/api/test/cash-out-summary-export.test.js
node --test apps/api/test/report-export*.test.js
node --test apps/api/test/cash-out-summary-domain.test.js apps/api/test/cash-out-summary-read-*.test.js
node --test apps/api/test/cash-out-summary-transactions*.test.js
node --test apps/api/integration/cash-out-summary-export.integration.mjs
```

The opt-in MongoDB command requires NODE_ENV=test, absolute owner-only `ZHR_REPORTING_TEST_CONFIG`, an explicitly pinned test-only `ZHR_REPORTING_TEST_URI`, and a fresh `ZHR_REPORTING_TEST_DATABASE=zhr_p6e5_cash_out_csv_test_<32 hex>` with matching `ZHR_REPORTING_WRITE_APPROVAL`. It uses the existing repository isolation verifier, rejects common live-database environment overrides, verifies deployment fingerprint/principal and namespace absence before writing, then reserves/owns collection UUIDs and owner record. Only tiny synthetic fixtures in that new namespace may be reset. No financial posting endpoints, production/staging collections, new indexes or dependencies. Private results/explain evidence stays in the ignored owner-only namespace directory, never committed as database dumps or credentials. Default tests do not launch MongoDB.

Focused tests cover the public CSV allowlist, reconciliation, filters/statuses, exact amounts, WIB/cutoff boundaries, corrupt financial/hierarchy references, read/history/input/output caps, encoder byte ceiling, formula/escaping, deadlines, cancellation, shared capacity and authorization. Tiny real fixtures verify actual snapshot commands, read-only fingerprints, cleanup and a deliberately intervening synthetic commit. Output-byte overflow and simultaneous admission are deterministic focused tests; they are not claimed to be natural load failures. Functional success does not certify production performance, sustained concurrency, slow-client behavior or natural database timeout enforcement. Existing full-history validation/materialization costs remain, fixture explain uses COLLSCAN/blocking SORT, and production performance acceptance remains **BLOCKED separately**. Browser visual acceptance is a separate gate.

### Phase 6E.5 verified results

Fresh verification on 2026-12-02 (Asia/Jakarta), `main` baseline `f69f6ac859081984cc6e6270b7cb3d2332de6499`:

| Check | PASS | FAIL |
|---|---:|---:|
| New Cash Out Summary CSV focused | 52 | 0 |
| CSV real MongoDB integration | 33 | 0 |
| Existing Summary focused | 133 | 0 |
| Existing drill-down focused | 146 | 0 |
| Existing five Reporting read suites | 356 | 0 |
| Existing Export regression | 119 | 0 |
| Combined new/existing API Export | 171 | 0 |
| Frontend Cash Out Summary service + mounted view | 134 | 0 |
| API regression | 2,878 | 0 |
| Frontend regression, including mounted DOM helper | 1,696 | 0 |
| Workspace regression | 4,595 | 0 |

Counts overlap. Integration comprises 32 child scenarios plus the parent. Workspace is API 2,878 + frontend Node 1,695 + mounted DOM 1 + shared money 21. Final runs report zero skips/cancellations. API, web and contracts builds passed; syntax checks passed for all 10 changed/new JS/MJS files. Web's existing >500 kB chunk warning remains (521.74 kB minified, 144.46 kB gzip); no chunk/dependency redesign was attempted. One initial concurrent regression run hit the existing Cash Flow mounted export test's timer-sensitive URL-revocation assertion. The subsequent standalone frontend and sequential workspace runs passed unchanged; this is not represented as a financial or MongoDB failure.

The verified owned namespace was `zhr_p6e5_cash_out_csv_test_449f4cada98a5f20c69a65471c9f6c46`. It recorded 33 matching before/after read-only fingerprints and no leaked sessions/cursors. The deliberately intervening synthetic commit is tested separately: the first CSV retained revision 8 / total 1,000, and the next request saw revision 9 / total 1,010 at the same cutoff. No repeatable cross-request snapshot is implied. Command monitoring includes transaction completion commands on MongoDB's admin database as well as reads against the owned fixture database.

Private evidence SHA-256, retained under `infra/m033b/.local/<namespace>/`:

```text
results.json 222dafaa2b011f37c72b4f2524743ef12b68f9fb30c81cf271aaeab50d3489e8
explain.json 59dc5057495a4652d5433f7c23994916321cb08d9feac13bf769317e2a1e62ff
```

The 25 ms sampled Node RSS maximum was 149.62 MiB, not a guaranteed lifetime peak; isolated Mongo resident memory reported 841 MiB before/after. No load escalation occurred. Fixture explain retained COLLSCAN/blocking SORT and implicit _id indexes only. The first attempted harness run stopped on a command-monitor assertion that excluded admin-database commit commands; the monitor was corrected and the full successful run used a fresh namespace, retaining earlier synthetic evidence. The sandbox initially blocked local TCP before fixture creation; the authorized isolated run then used the verified test deployment. No live/development financial collections were accessed. These functional results do not change the separate production performance blocker.
