# Reporting CSV exports — schema version 1

These authenticated, read-only endpoints export the complete eligible result of an existing report within the limits below. They do not call the public paginated HTTP APIs or combine pages from different snapshots. Existing JSON reporting endpoints, pagination contracts and financial calculations are unchanged. No files are written to disk.

## Endpoints and filters

All paths below have the prefix `/api/v1/reports/`.

| GET path | Required query parameters | Optional query parameters |
| --- | --- | --- |
| `cash-flow/export.csv` | `month` | none |
| `account-balances/export.csv` | none | `accountId`, `type`, `status` |
| `account-movements/export.csv` | `accountId`, `month` | none |
| `allocations/export.csv` | none | `rootAllocationId` |
| `allocation-movements/export.csv` | `allocationId`, `month` | none |

`month` is `YYYY-MM`, with the existing supported range `1000-01` through `9998-12`. IDs use the existing 24-hex-character contract and are normalized to lowercase. Account types are `BANK`, `CASH`, `MARKETPLACE`; account statuses are `ACTIVE`, `INACTIVE`. Omitted account filters include all types/statuses. Allocation scopes include ACTIVE, INACTIVE and ARCHIVED nodes. Allocation Movement requires one valid LEAF; GROUP targets are rejected. Allocation Balance preserves the existing hierarchy rules, including rejection of unsupported root LEAF structures.

`limit`, `cursor`, authentication tokens in the query, and every other unknown query parameter are rejected. Duplicate parameters producing non-string values fail existing query validation. A missing movement target is 404; a valid Account Balance ID filter with no matching account returns an empty report, as in its JSON contract.

## Authentication and download security

The existing authenticated session and role guards apply: ADMIN/FINANCE are authorized, VIEWER receives 403 and anonymous requests receive 401. A supplied `Origin` must exactly equal the configured allowed origin. A supplied `Sec-Fetch-Site` must be `same-origin`, `same-site` or `none`; cross-site requests are rejected. Authentication is still required when those browser headers are absent. There are no public URLs, URL tokens, temporary files or permissive CORS changes.

Successful responses have:

```http
Content-Type: text/csv; charset=utf-8
Content-Disposition: attachment; filename="zhr-finance-<report>_<validated-scope>_<month-or-current>_<UTC-timestamp>.csv"
Cache-Control: no-store
X-Content-Type-Options: nosniff
```

Filename components use fixed report slugs, validated IDs/enums/months and an ASCII UTC generation timestamp, never account/allocation names. Cash Flow omits the scope component. Errors also use `no-store` and `nosniff`, and never include attachment headers, database documents, query internals, credentials or exception messages.

## Rectangular CSV structure

The file is UTF-8 with exactly one initial BOM (`EF BB BF`), comma delimiters and CRLF record separators. Every cell is double quoted; embedded quotes are doubled. Commas, valid Unicode/Indonesian text and embedded CR/LF inside quoted fields are preserved. Every record has the same fixed column count for its report:

```text
record_type,key,value,<report-specific detail columns>
```

The first record is the column header. Subsequent records have one of three types:

- `METADATA`: `key` and `value` contain report context; all detail columns are empty.
- `SUMMARY`: `key` and `value` contain an authoritative server total/count; all detail columns are empty.
- `DETAIL`: `key` and `value` are empty; detail columns contain the complete report row.

Column order is fixed for `schemaVersion=1`. Consumers should select records by `record_type` and metadata/summary values by `key`; they must not sum arbitrary `value` cells. New incompatible column contracts require a schema version change.

### Detail columns, in exact order

All columns are text unless marked integer. Nullable columns are explicitly identified; null produces an empty quoted field, never the string `null` or a fabricated zero.

| Report | Columns after `record_type,key,value` |
| --- | --- |
| Cash Flow | `date`, `cashIn.amount` (integer), `cashIn.count` (integer), `cashOut.amount` (integer), `cashOut.count` (integer), `netExternalMovement` (integer) |
| Account Balance | `accountId`, `code`, `name`, `type`, `status`, `balance` (integer) |
| Account Movement | `postedAt`, `postedAtWib`, `transactionId`, `transactionNo`, `type`, `direction`, `amount` (integer), `sequence` (integer), `balanceBefore` (integer), `balanceAfter` (integer), `counterpartyAccountId` (nullable text) |
| Allocation Balance | `allocationId`, `parentId` (nullable text), `depth` (integer), `nodeKind`, `name`, `status`, `leafBalanceRupiah` (nullable integer), `groupRollupRupiah` (nullable integer) |
| Allocation Movement | `postedAt`, `postedAtWib`, `transactionId`, `transactionNo`, `type`, `direction`, `amount` (integer), `sequence` (integer), `balanceBefore` (integer), `balanceAfter` (integer), `counterpartyAllocationId` (nullable text) |

Movement `postedAt` retains the exact UTC ISO timestamp, including milliseconds. `postedAtWib` expresses the same instant as `YYYY-MM-DD HH:mm:ss.sss +07:00`. Before/after values are transaction ledger context, not monthly opening/closing balances. Movement rows retain the existing deterministic descending posting timestamp/transaction-ID ordering. Account rows retain code/ID ordering. Allocation rows retain the validated hierarchy preorder; `depth` is relative to the returned scope, starting at zero. A subtree root's original parent ID is retained, without inventing ancestor rows.

### Metadata

Common keys: `schemaVersion` (`1`), `reportName` (endpoint report slug), `exportGeneratedAt` (UTC ISO timestamp after the authoritative read), `timezone` (`Asia/Jakarta`), `currency` (`IDR`). Generation time is distinct from source read metadata.

| Report | Additional metadata keys |
| --- | --- |
| Cash Flow | `month`, `periodStart`, `periodEndExclusive`, `cutoffExclusive`, `dateBasis`, `status` |
| Account Balance | `snapshotAt`, `metadataBasis=current`, `appliedFilters.accountId`, `appliedFilters.type`, `appliedFilters.status` (omitted filters have empty values) |
| Account Movement | `month`, `periodStart`, `periodEndExclusive`, `cutoffExclusive`, `snapshotAt`, `dateBasis`, `status`, `metadataBasis=current`, `account.accountId`, `account.code`, `account.name`, `account.type`, `account.status` |
| Allocation Balance | `snapshotAt`, `metadataBasis=current`, `scope.kind`, `scope.rootAllocationId` (empty for ALL), `hierarchyRevision` (integer) |
| Allocation Movement | `month`, `periodStart`, `periodEndExclusive`, `cutoffExclusive`, `snapshotAt`, `dateBasis`, `status`, `metadataBasis=current`, `allocation.allocationId`, `allocation.parentId`, `allocation.name`, `allocation.nodeKind`, `allocation.status` |

Cash Flow has no public source `snapshotAt`; the export does not invent one. Current entity names, statuses and hierarchy metadata do not assert historical metadata at the transaction date.

### Summary keys and financial definitions

- Cash Flow: `totals.cashIn.amount/count`, `totals.cashOut.amount/count`, `totals.bookTransfer.amount/count`, `totals.allocationReallocation.amount/count`, `totals.netExternalMovement`, `totals.transactionCount`. The `amount/count` notation means two separate keys ending in `.amount` and `.count`.
- Account Balance: `totalBalance`, `accountCount`, `activeAccountCount`, `inactiveAccountCount` for the complete filtered account set.
- Account Movement: `totals.externalCashIn.amount/count`, `totals.externalCashOut.amount/count`, `totals.transferIn.amount/count`, `totals.transferOut.amount/count`, `totals.netExternalMovement`, `totals.netAccountMovement`, `totals.transactionCount`.
- Allocation Balance: `totalLeafBalance`, `groupCount`, `leafCount` for the requested scope. Only unique LEAF funds contribute to `totalLeafBalance`. LEAF rows populate only `leafBalanceRupiah`; GROUP rows populate only `groupRollupRupiah`. GROUP rollups are not additional money.
- Allocation Movement: `totals.cashIn.amount/count`, `totals.cashOut.amount/count`, `totals.reallocationIn.amount/count`, `totals.reallocationOut.amount/count`, `totals.netExternalAllocation`, `totals.netAllocationMovement`, `totals.movementCount`, `totals.transactionCount`.

All values come from existing report builders, classifiers and integrity validators. The CSV encoder performs no financial aggregation. External net is Cash In minus Cash Out. Book Transfer and Reallocation remain internal activity. Account Movement excludes Reallocation; Allocation Movement excludes Book Transfer. Allocation Cash In uses persisted LEAF credits, never recalculation under the current policy. Historical entitlement reconciliation remains outside the existing movement report scope.

Cash Flow includes each calendar day of the selected month (including zero-activity days), and only existing external daily metrics. No daily internal activity is invented. Empty valid reports keep metadata and authoritative zero summaries without invented detail records. Missing valid balance guards retain the existing zero semantics; corrupt, duplicate, orphan or unsafe data fail closed even when outside a requested current-balance filter/subtree.

## Exact integers and spreadsheet import

Money is exact integer Rupiah within `±9007199254740991`, with the source report's nonnegative constraints retained for balances and gross amounts. Numeric cells contain plain decimal digits, an optional negative sign and no `Rp`, grouping separators, decimals or scientific notation. Zero is `0`. There is no lossy conversion from unsafe numbers, numeric strings or BigInt into Number in the encoder. Existing database Decimal128 and BigInt arithmetic/overflow checks remain authoritative.

CSV cannot declare spreadsheet cell types. Excel commonly retains only 15 significant numeric digits, while a valid JavaScript safe integer can have 16 digits. Quoting a numeric field does not guarantee precision on automatic opening. Import monetary columns and IDs explicitly as **Text** when exact identity matters; use an exact-integer parser for subsequent calculations. Do not treat a spreadsheet's rounded display as the authoritative export value.

## Excel-oriented text formula mitigation

Every TEXT field, including identifiers and names, is checked independently of trusted numeric fields. After leading Unicode whitespace (including tab/CR/LF), a prefix `=`, `+`, `-`, `@`, `＝`, `＋`, `－` or `＠` causes one tab to be prepended to the original text before CSV quoting. Original content is otherwise retained; the mitigation tab is part of the exported value. A legitimate numeric `-5000` remains the integer `-5000`, without text mitigation.

Unsupported text fails closed: non-string values, malformed UTF-16, C0 controls other than tab/CR/LF, DEL/C1 controls, and embedded U+FEFF are rejected. Rejecting embedded U+FEFF also ensures the file contains exactly one BOM. Null is allowed only for explicitly nullable reference/value positions. Quoting alone is not formula protection.

This policy targets Excel-oriented CSV handling and is application-dependent. It does not guarantee every spreadsheet/importer interprets text identically. Import as Text and retain the source file when round-trip fidelity is required; do not blindly remove mitigation tabs and reopen the result with automatic formula evaluation.

## Snapshot, cutoff and full-data reads

Each export starts one primary MongoDB transaction with `readConcern: {level: 'snapshot'}`. Its complete read and financial integrity validation share that session/attempt. The export path uses a manual single transaction attempt, avoiding `withTransaction`'s potentially long callback retry loop; the driver's internal command/commit retry behavior still applies. Existing JSON reads keep their established transaction behavior.

Period reports use parent transaction `postedAt`, POSTED status and WIB month boundaries: the selected month's first instant inclusive through the next month's first instant exclusive. Their upper accounting bound is the earlier of the month end and `cutoffExclusive`. A cutoff excludes equal/future posting timestamps; it is not a commit-visibility fence. A transaction committed later with an earlier `postedAt` can appear in a later export. No repeatable snapshot is promised across HTTP requests or retries, and `snapshotAt` is not a reusable database snapshot token. Current balances do not represent historical/as-of balances.

All five repositories expose an internal bounded `readForExport` path that reuses the committed calculation builders. Account/Allocation Balance validate global identities and guards before applying scope. Account Movement preserves the selected-account historical integrity probe and monthly physical-ledger validation. Allocation Movement preserves selected-LEAF history validation, parent-side missing-entry detection and both-side Reallocation validation. The full-data collectors override only their internal output row limit, not the public JSON limit. There are no public HTTP page loops.

## Provisional resource limits

| Resource | Export limit |
| --- | --- |
| Cash Flow | 31 daily DETAIL records; existing 155 aggregation-bucket bound retained |
| Account Balance | 10,000 accounts globally; 10,000 guards globally; 10,000 filtered DETAIL rows |
| Account Movement | 10,000 selected-account ledger history records across all dates, even for an empty month; 10,000 monthly DETAIL rows |
| Allocation Balance | Existing 10,000 global nodes and 10,000 guards; no subtree bypass |
| Allocation Movement | 10,000 selected-LEAF ledger history records across all dates; 10,000 monthly DETAIL rows |
| Projected input | Additional cumulative 10 MiB BSON-size budget for records consumed by export collectors, including history probes and joined envelopes; repeat reads count again |
| Complete encoded CSV | 10 MiB including BOM, headers, quoting/escaping, delimiters and CRLF |
| Active exports | One per authenticated user and two per enforcing API process |
| Preparation | 10,000 ms monotonic execution deadline; request parameters cannot extend/disable it |
| Database operations | Existing `maxTimeMS: 5000`, `allowDiskUse: false` for aggregations; export `maxCommitTimeMS: 5000` |

Cap-plus-one probes detect excess rather than silently truncating. Cursors enforce counts while iterating, before unbounded application materialization. Selected-history eligibility probes run before expensive movement aggregations. Passing the history cap does not imply the query scans only 10,000 database documents: joins, sorts, collection scans and parent-side integrity probes can do additional database work. A small requested subtree does not reduce global hierarchy validation.

The input-byte budget can reject a report below its record/output limits. These are separate ceilings, not a promise that every 10,000-row report is exportable. Bounded projected documents, report objects, encoded chunks, final Buffer, driver batches and transport buffers may coexist; 10 MiB is not a total process heap/RSS guarantee.

The service checks its deadline during collection and encoding, sends AbortSignal to database reads and cancels pending cursor waits on timeout/disconnect. All cursors and sessions are closed before preparation returns; failed exports abort their transaction. No attachment header or CSV bytes are sent until the entire buffer passes integrity, typing and size checks. The route holds its capacity lease through response completion/close and releases it on every exit path.

The deadline rejects expired work before successful CSV output. Synchronous JavaScript, MongoDB server-selection/network latency and driver cleanup cannot be forcibly preempted at an exact wall-clock instant. In particular, this driver's commit API does not accept AbortSignal: the implementation awaits an in-flight commit's settlement before ending its session, then rejects an expired/cancelled export. Cleanup may extend elapsed HTTP time beyond 10 seconds; no strict end-to-end network/cleanup latency SLA is claimed. A slow download holds its capacity lease until transport completes or closes. Multi-process/replica deployments have independent limits, with no cluster-wide admission control.

## Failure responses

Errors use the existing JSON envelope `{error: {code, message, requestId}}` with sanitized messages; no partial successful CSV is produced.

| HTTP | Code / condition |
| --- | --- |
| 400 | `VALIDATION_ERROR`: invalid/unknown filters, pagination parameters or unsupported target kind |
| 401 / 403 | Existing auth/role denial; 403 for foreign origin/cross-site requests |
| 404 | `NOT_FOUND`: required report target does not exist |
| 429 | `EXPORT_USER_BUSY`: user already has an active export; `Retry-After: 1` |
| 503 | `EXPORT_CAPACITY_BUSY`: two active process slots; `Retry-After: 1` |
| 503 | `EXPORT_TOO_LARGE`: record/input/output limit exceeded; no file produced |
| 503 | `EXPORT_TIMEOUT`: preparation deadline exceeded |
| 499 | `EXPORT_CANCELLED` if cancellation is still response-writable; disconnected clients receive no response |
| 500 | `EXPORT_DATA_INVALID`: financial integrity, unsafe values, or unsupported cell text; otherwise `INTERNAL_ERROR` |

## Verification and remaining acceptance

Run from the repository root with declared repository dependencies:

```sh
node --test apps/api/test/report-export-*.test.js
node --test apps/api/test/cash-flow-read-*.test.js apps/api/test/account-balance-read-*.test.js apps/api/test/account-movement-read-*.test.js apps/api/test/allocation-report-read-*.test.js apps/api/test/allocation-movement-read-*.test.js
npm test --workspace=@zhr-finance/api
npm test
npm run build --workspace=@zhr-finance/api
git diff --check
```

Focused tests exercise actual repository calculations and Fastify injection using synthetic read-only database/session/cursor doubles. They verify complete datasets beyond 100 rows, strict CSV/public mappings, precision/security, boundaries, capacity, cancellation, cleanup and unchanged fixture data. They are not evidence of actual MongoDB query execution or production throughput.

Phase 6D.1B provisioned no indexes, installed no dependencies, performed no database operations and changed no financial posting/ledger/guard/hierarchy/policy write paths. Phase 6D.1C's isolated MongoDB acceptance is recorded below. Production index/load, primary failover/network partition, memory and sustained timeout/transport acceptance remain outstanding. Existing per-report API documentation remains the source for detailed domain and production performance limitations.

## Phase 6D.1C — actual MongoDB acceptance

Verified on 30 November 2026 (Asia/Jakarta) using `apps/api/integration/reporting-export.integration.mjs`, repository-declared MongoDB dependencies, the real five reporting repositories and real CSV routes. Fastify injection uses in-memory users/sessions with the existing authentication guards. A separate loopback HTTP test disconnects an actual TCP client while an export has an open MongoDB cursor. No real financial posting endpoints are invoked.

Final results:

| Check | PASS | FAIL |
| --- | ---: | ---: |
| MongoDB CSV export integration | 115 | 0 |
| Export-focused tests | 119 | 0 |
| Five existing Reporting suites | 344 | 0 |
| API regression | 2403 | 0 |
| Workspace regression, including frontend DOM and contracts | 3845 | 0 |

The integration count is **114 scenarios plus one parent test**. Integration is intentionally excluded from normal test discovery. API build, syntax and whitespace checks also pass. These are acceptance fixtures, not production performance certification.

### Isolation, execution and retained evidence

The harness reuses the pinned existing test configuration at `infra/m033b/.local/existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json` and its separate private `test-password` file. Both must be regular, non-symlink, current-user-owned files with mode 0600. The endpoint is strictly `127.0.0.1:27019`, the configured test-only user is `zhr_m033b_test_runner`, and the expected replica set is `zhr_m033b_test_rs`. Before any writes, the existing `verifyDeployment` check must match the pinned process ID, host membership, fingerprint and primary/session capabilities. Authentication and the test database inventory are verified independently.

The development port 27018 is never used. Application connection overrides and `NODE_OPTIONS` are refused. No credentials or exported CSV data are printed. The only writable database is a new, positively absent `zhr_p6d1c_export_test_<32hex>` namespace, explicitly approved by the environment gate and reserved in a new private local directory. Collection access is restricted to the harness's explicit allowlist. No existing database is adopted, reset or dropped. The harness creates only ordinary fixture collections with their implicit `_id_` indexes; it never provisions secondary indexes.

With the already established, independently pinned test environment available, run from repository root:

```sh
zhr_export_test_db="zhr_p6d1c_export_test_$(node --input-type=module -e "import {randomUUID} from 'node:crypto';process.stdout.write(randomUUID().replaceAll('-',''))")"
env -u MONGODB_URI -u MONGODB_DATABASE -u MONGODB_DB -u NODE_OPTIONS \
  NODE_ENV=test \
  ZHR_REPORTING_TEST_DATABASE="$zhr_export_test_db" \
  ZHR_REPORTING_WRITE_APPROVAL="$zhr_export_test_db" \
  node --test apps/api/integration/reporting-export.integration.mjs
```

If the pinned environment or private configuration is unavailable or mismatched, the harness stops before fixture writes. It does not start MongoDB/Docker, install dependencies, update the allowlist from a discovered server, or fall back to application credentials.

The final accepted run retains database `zhr_p6d1c_export_test_6a7dc4406d1a4b3f93421532a7bb395e`. Its private evidence directory under `infra/m033b/.local/` contains `scope.json`, `explain.json`, `explain-summary.json` and `acceptance.json`. All fixture databases from earlier runs are also retained. There is **no automatic cleanup capability** in this harness.

### Financial reconciliation and complete datasets

The primary synthetic fixture has 152 accounts, 153 parent transactions, 153 physical-ledger entries, 303 allocation-ledger entries, six hierarchy nodes and two guards for each balance domain. Extra accounts and the extra LEAF have missing guards and correctly export zero. All account types and both statuses, and all three allocation statuses, are exercised.

| Report | Verified primary fixture values |
| --- | --- |
| Cash Flow | Cash In 15000; Cash Out 10; Book Transfer 10; Reallocation 5; net external 14990; 153 transactions; all 30 November days |
| Account Balance | 152 complete rows, 76 ACTIVE / 76 INACTIVE; total balance 14990; type/status/ID and combined filters |
| Account Movement, selected source | 152 complete rows; external In 15000 / Out 10; transfer Out 10 / In 0; net external 14990; net account 14980 |
| Allocation Balance | Three GROUPs / three LEAFs; unique LEAF total 14990; root GROUP rollup 14990; complete nested descendants; GROUP and LEAF money columns mutually exclusive |
| Allocation Movement, selected LEAF | 152 complete rows; persisted Cash In credit 3000 / Out 10; Reallocation Out 5 / In 0; net external 2990; net allocation 2985 |

Each main Cash In parent is 100, while the selected LEAF credit is 20 and the other LEAF receives 80. This verifies persisted LEAF credits rather than parent totals/current-policy calculations. Destination account/LEAF exports verify Book Transfer IN and Reallocation IN. IDs, transaction ordering, sequences and before/after values are compared to the underlying fixture records, with no frontend sums. Nested GROUP and single-LEAF subtrees retain all descendants and relative depths without inventing ancestors.

Period cases verify POSTED-only filtering, exact inclusive/exclusive WIB month boundaries, December/January and leap-year February, empty periods, and cutoff equality exclusion. Separate cases verify negative nets, exact maximum safe integer values in all five CSVs and actual Decimal128 aggregation for Cash Flow. Corrupt selected history outside the month still fails the applicable integrity checks. Invalid guards, global hierarchy corruption outside the requested subtree, stored GROUP guards, late ledger corruption, opposite Reallocation defects, invalid Cash Flow types and aggregate overflow all return sanitized JSON without an attachment or partial successful CSV.

### Snapshot and read-only evidence

Actual command monitoring verifies primary server selection, explicit `readConcern: snapshot` on the first financial read, `autocommit:false`, and a shared `lsid`/`txnNumber` through the export reads and commit. Read commands retain `maxTimeMS:5000`; aggregations retain `allowDiskUse:false`; commit commands carry `maxTimeMS:5000`.

For **each of the five exports**, a controlled test pauses after the first genuine MongoDB read establishes the snapshot. A separate synthetic writer transaction commits a new persisted Cash In, ledgers, current guard changes and metadata/revision changes. The in-progress export retains the old, internally consistent result; a later export observes the new values. Another test verifies uncommitted writes are invisible, then become visible after commit even when the next export has the same cutoff. These tests do not establish cross-request repeatability, failover or commit-ack-loss behavior.

After each fixture setup, the harness hashes the full collection catalog (including collection identity), all documents and every index specification before/after successful and failed export requests. Export command allowlists exclude writes and index provisioning. Cursor-close events/server cursor IDs, session termination and released capacity slots are also checked. Deliberate writer transactions in snapshot tests have separate expected post-writer fingerprints, which exports leave unchanged. Missing guards are not initialized and policy collections remain empty.

The final retained baseline read-only SHA-256 is `ac35eddfa36ab5f4dcd301a744487d91a7459fbf5f7847a339b757d7e59ddfbe`. It identifies this synthetic fixture, not a production database or cross-request snapshot.

An initial test-only cleanup assertion was corrected: this driver's `cursor.closed` also means locally buffered documents have been drained. Early failures instead verify the actual close event and zero/absent server cursor ID, plus session cleanup. **No production export/repository correction was required by integration.**

### CSV security and actual boundary coverage

The actual HTTP CSV bytes are parsed independently and checked for one BOM, fixed headers/version/record types, equal field counts and CRLF. Indonesian/Unicode text, quoted separators, embedded newlines, null references, zero, negatives and safe-integer boundaries round-trip correctly. Names, account codes and transaction numbers exercise ASCII/full-width formula prefixes and leading whitespace/tab/CR/LF. Unsupported C0/DEL controls and embedded BOM text fail closed. Negative NUMERIC values do not receive mitigation tabs. This checks the documented policy, not execution in every spreadsheet application.

BSON replaces an unpaired JavaScript surrogate with U+FFFD while storing it; the integration explicitly verifies that behavior and exports the resulting valid stored string. The focused encoder tests separately reject malformed Unicode presented directly to the encoder. Integration does not claim malformed UTF-16 survived BSON unchanged.

| Limit/failure | Actual exercised coverage |
| --- | --- |
| Account global row cap | 10000 valid accounts exported completely; 10001 rejected even with a filter matching no account |
| Allocation global node cap | 10000 valid hierarchy nodes exported; 10001 rejected even when selecting a small valid subtree |
| Global guard caps | 10001 account guards and 10001 allocation guards rejected before validation/scope could hide excess |
| Selected history caps | 10001 physical/account or allocation/LEAF history records rejected while requesting an empty month, before movement aggregates |
| Monthly row collector | Real Mongo cursor with 10000 rows accepted and 10001 rejected by the shared bounded collector, separately from history probes |
| Complete valid movement exports | 152 actual monthly rows per selected source account/LEAF; a valid end-to-end 10000-movement fixture was not constructed |
| Cash Flow | Actual 28/29/30/31-day outputs; existing 155-bucket bound preserved, not a separately constructed 155-bucket Mongo fixture |
| Projected input | A synthetic stored BSON document exceeds the cumulative 10 MiB input budget and fails before attachment |
| Encoded output | Valid bounded Mongo input containing five MiB of quotes exceeds 10 MiB after escaping and fails after the read commits, before attachment; exact 10 MiB acceptance is covered by focused encoder tests |
| Admission | Real route requests enforce one active user/two active process exports; a subsequent request succeeds after release |
| Deadline/cancel | A shortened 50 ms test deadline and controlled request abort close genuine Mongo cursors/sessions, release slots and permit retry; the production constant remains 10000 ms |
| Actual disconnect | A loopback TCP client disconnects after a genuine cursor read, before any CSV response; cursor/session/slot cleanup and retry succeed |

No test exhausts the machine or provisions indexes. Late failures after prior internal reads/validation are checked for unchanged fingerprints, JSON status/content type, absence of attachment headers, and released resources. Slow writable transport lease lifetime and exact output byte-boundary arithmetic are additionally exercised by focused tests. The process-local nature of admission limits remains unchanged.

### Explain findings and production prerequisites

Only the implicit `_id_` indexes exist in these fixtures. Main scans examined zero index keys. Observed diagnostics:

| Export | Main reads / blocking work |
| --- | --- |
| Cash Flow | COLLSCAN examined 153 parent documents; aggregation grouping/sorting; no spill observed |
| Account Balance | COLLSCAN of 152 accounts and two guards; complete filtered totals and ordering still require application materialization |
| Account Movement | History eligibility/integrity scans each examine 153 physical-ledger documents; monthly parent scan examines 153 with blocking SORT; physical-ledger joins examine 23256 documents across 152 collection scans; parent integrity joins use `_id_` |
| Allocation Balance | COLLSCAN of six hierarchy nodes and two guards; full global validation/rollups in application memory precede subtree selection |
| Allocation Movement | Selected-history cap/history pipeline each examine 303 ledger documents; blocking hierarchy-history SORT; history joins examine 46056 allocation-ledger documents and 912 allocation metadata documents; parent joins use `_id_`; monthly missing-entry parent probe examines 153 transactions plus 606 joined ledger documents |

Explain reports no disk spill for these small fixtures; that is not a bound on production memory. Bounded application input/output, driver batches, intermediate objects and encoded buffers can coexist. Selected-history caps do not eliminate parent collection scans, joins, sorting or history work. Subtree response filtering does not reduce global hierarchy reads. No index adequacy or acceptable throughput is inferred from these unindexed fixtures.

Before production acceptance: evaluate the actual deployed indexes and explain plans; representative history/cardinality/concurrency and RSS load; database timeout enforcement under load; slow-network/backpressure behavior; commit/abort/network cleanup latency and primary-failure cases; and capacity policy across multiple API processes. The five-second command settings were observed, not certified under sustained load. Snapshot tests cover controlled synthetic commits, not arbitrary production failure modes. No production/staging/development financial database was queried or mutated by this acceptance.
