# Cash In reversal/correction — TR-03 read compatibility

Baseline: `main`, `a90cb885d9ddb11f46d2cac51a299b214a96fd70`.
TR-02 planner and its 133 tests are preserved. The reporting terminology amendment
was approved on 2026-12-03. This stage enables reads only, not reversal/correction
creation, preview requests, index provisioning, migration or deployment.

## Authoritative classification

| Persisted record | Financial bucket | Physical / LEAF direction | Expense? |
| --- | --- | --- | --- |
| Ordinary POSTED CASH_IN, no correctionTransactionId | ordinaryCashIn | IN / persisted IN credits | No |
| Replacement POSTED CASH_IN with validated reciprocal correction | replacementCredits | IN / persisted historical-policy credits | No |
| POSTED CASH_IN_REVERSAL | reversalDebits, positive amount | OUT / exact inverse of original persisted credits | No |
| POSTED CASH_OUT | Existing cashOut/externalCashOut | OUT / persisted LEAF OUT | Existing Cash Out classification only |
| BOOK_TRANSFER | Existing transferIn/Out, internal activity | Physical OUT + IN, no Allocation movement | No |
| ALLOCATION_REALLOCATION | Existing reallocationIn/Out, internal activity | Allocation OUT + IN, no Physical movement | No |

`grossCashIn = ordinaryCashIn + replacementCredits` for amounts and counts.
`netCashIn = grossCashIn.amount − reversalDebits.amount` is signed.
Reversal debits are always non-negative bucket values. No reversal is ordinary
Cash Out, HPP, expense, Reallocation or new revenue.

The legacy `cashIn` (Cash Flow / Allocation Movement) and `externalCashIn`
(Account Movement), and Dashboard CASH_IN activity, remain gross credit aliases.
They are not additional money to add to grossCashIn. Reversal is a separate bucket.
The Dashboard primary receipt KPI is **Net Cash In**. All five reporting fields
are additive response fields; old transactions require no migration.

Every bucket is `{ amount: safe integer >= 0, count: safe integer >= 0 }`.
netCashIn is a checked signed safe integer. BigInt is used for combining buckets
and signed totals; unsafe intermediate/output values fail closed. Bucket counts
must agree with zero/nonzero positive amounts. Gross and partition counts must
not be summed together. Existing transactionCount/movementCount count posted
transaction records in their scope, including each adjustment record once, not
unique original receipts or unique correction operations.

Formula mapping:

- Dashboard and Cash Flow: netExternalMovement = netCashIn − cashOut.
- Account Movement: netExternalMovement = netCashIn − externalCashOut;
  netAccountMovement additionally adds transferIn and subtracts transferOut.
- Allocation Movement: netExternalAllocation = netCashIn − cashOut;
  netAllocationMovement additionally adds reallocationIn and subtracts reallocationOut.
- Current Account and Allocation Balance reports continue reading guards. No period
  total is used as a current balance. Non-negative guard validation stays intact.
- Cash Out Summary/detail/export still select POSTED CASH_OUT only and retain
  original GROUP/LEAF rollup and unique transaction definitions. Only shared
  history validation learns the new valid type; correction money never enters expenses.

## Period reconciliation

Posting basis remains postedAt, Asia/Jakarta, inclusive month start and exclusive
next-month/cutoff. No historical dates or policy snapshots are rewritten.

| Period | Ordinary | Replacement | Gross | Reversal | Net Cash In | Correction Cash Out |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| December 2026 | 100,000,000 | 0 | 100,000,000 | 0 | 100,000,000 | 0 |
| January 2027 | 0 | 90,000,000 | 90,000,000 | 100,000,000 | -10,000,000 | 0 |
| Cumulative | 100,000,000 | 90,000,000 | 190,000,000 | 100,000,000 | 90,000,000 | 0 |

Same-period correction includes original 100m + replacement 90m − reversal 100m =
90m. A selected 60% historical LEAF sees January +54m −60m = −6m. These negative
period movements do not authorize negative owner balances. The synthetic current
physical guard and total unique LEAF guards remain positive 90m.

## Read contracts versus write eligibility

`TRANSACTION_TYPE` deliberately remains the four existing posting types.
`READ_TRANSACTION_TYPE` adds CASH_IN_REVERSAL for History/Detail and filters.
Normal posting parsers, services, hashes, routes, Balance Guards and allocation
posting validator remain unchanged and reject unsupported reversal intents.
No new POST endpoint or action button is registered.

Allocation ledger reconciliation has a read-only branch that validates reversal
OUT transitions with the same non-negative, integer, entry and sequence rules.
Its complete-history sequence/guard reconciliation remains in place. append()
retains its original validator and continues rejecting reversal. The reconciliation
method retains its prior sequence/balance scope; transaction relationship integrity
is checked by transaction/report readers, not asserted by that mathematical audit.

## Snapshot relationship loader

`cash-in-revision-read.js` batches connected source/reversal/replacement records.
It reads `financial_transactions`, `allocation_policy_versions`,
`physical_account_ledgers` and `allocation_ledgers`; never guards or active policy
pointers for recalculating attribution. All queries use the caller's read session.

- At most 100 input rows per stream batch.
- At most 1,000 connected transaction records per batch/component expansion.
- At most 64 breadth-first query rounds; no recursive traversal.
- At most 10,000 ledger rows per collection per component load, reading one extra
  to detect excess. Excess records fail closed; nothing is silently truncated.
- JSON component input is capped at 10 MiB, with 25-document driver batches;
  exports retain their existing shared input-byte budget.
- Database query maxTimeMS remains 5,000. JSON component reads also share a
  five-second AbortSignal; exports share their existing deadline/cancellation.
- Export input is charged to the existing byte budget; source streams and graph
  queries remain bounded. A monthly Cash Flow preflight streams Cash In and
  relationship-bearing records in bounded batches, so malformed incoming links
  outside the month cannot masquerade as an ordinary credit. Financial totals
  still use database aggregation; no application-memory monthly sum is used.
  Export source reads share the existing 10,000-row / 10 MiB / deadline budgets.
  This added validation can make an export hit its read budget sooner than before.

A History page uses one batch expansion, not one lookup per row. Five hundred
legacy sources use five stream batches/queries in the deterministic test. Extra
rounds depend on chain depth, not repeated per-row requests. No request-global
cache or reusable snapshot token is introduced. Limits are explicit read budgets;
large components/pages can fail instead of producing partial valid-looking data.

Validation rejects orphan/malformed references, duplicate claims/children/IDs,
inconsistent reciprocal links, non-POSTED revision participants, invalid reasons,
wrong actor/timestamps/account/origin/description/policy, same-amount corrections,
cycles, invalid policy structure and incorrect persisted ledger transitions.
Physical credit/debit cardinality and complete historical allocation attribution
are checked. Reversal LEAF debits match the original persisted credits exactly;
replacement credits match the original immutable snapshot and rounding algorithm.
Current policy and current labels never redistribute historical money. Repeated
correction chains and a replacement later fully reversed are supported.

Credit-first ledger ordering is checked for affected owners with both replacement
and reversal movements. Duplicate owner sequences, missing/zero/extra movements,
wrong directions/owners and unsafe/negative values fail. This loader validates
connected revision components, not every unrelated financial ledger in the system.

History list, Detail and ledger requests each own one primary snapshot transaction.
Reports retain their existing primary snapshot conventions. Export continues to
use its existing single-attempt read snapshot and all-or-error buffering. Session
resources/cursors close on errors. No reader acquires a writing hierarchy fence.

Independent HTTP requests and cursor pages can see different snapshots. Relationship
metadata describes the visible connected component, even when its compensation is
outside the financial reporting period. This never drops or restates the original
POSTED amount. Account Movement retains its existing all-history identity probe
and monthly full movement checks; Allocation Movement and Cash Out Summary retain
their existing wider selected-history checks. cutoffExclusive does not freeze
late-committed transactions. No new global historical reconciliation claim is made.

## History and Detail DTO additions

Existing required transaction fields, filters, limits, ordering, pagination and
read RBAC (including VIEWER History/Detail access) remain unchanged. New applicable
allowlisted fields use full ID strings:

- R: reversesTransactionId, optional replacementTransactionId (correction only),
  operation, reason, postedBy; existing account/origin/policy reference fields.
- P: correctionTransactionId.
- Related CASH_IN sources: resolutionState NONE/REVERSED/CORRECTED and optional
  compensationTransactionId. A replacement has its own independent resolution.
- Related records: historicalPolicy `{ id, version, name }`, from the immutable
  stored snapshot. Actor ID is shown only for revision-related transaction reads.

Legacy transactions without relationships preserve their old shape; absent
resolutionState on an unrelated legacy Cash In means NONE. It never means VOIDED.
Malformed or absent links are not fabricated into NONE. Original transactions
remain POSTED and linked by their new compensation; originals are never edited.
Movement rows add category/references/reason/operation/resolution when applicable.
Cash In categories are ordinaryCashIn, replacementCredit and cashInReversal;
other legacy movement types retain their existing type/direction fields.
Public serializers never expose requestHash, idempotencyKey, guard versions,
policy entries, session secrets or arbitrary persisted fields.

History/Detail labels and resolution badges are read-only. Replacement credits
are explicitly labeled Replacement Cash In in History, Detail and movement rows. Detail links expose
source, replacement and correction/compensation operation IDs. No Reverse/Correct,
preview or confirmation action exists. Existing route/session/stale-request guards
and Transaction Detail navigation remain unchanged.

## CSV contract additions

Cash Flow, Account Movement and Allocation Movement CSV explicitly advertise
`schemaVersion: 2`; other CSV reports, including Cash Out Summary, retain version 1.
Existing columns are retained in their original order and additions are appended.

Cash Flow adds daily ordinaryCashIn, replacementCredits, grossCashIn and
reversalDebits amount/count columns plus signed netCashIn. The same metrics are
included in summary records. Movement CSV adds nullable category, resolutionState,
reversesTransactionId, replacementTransactionId, correctionTransactionId,
compensationTransactionId, operation and reason. Their summary records expose all
five Cash In fields. Legacy rows have null relationship columns.

All text still uses existing escaping/formula-injection protection. Signed numeric
cells remain numeric, not formula-protected text. Existing BOM/CRLF, date/Rupiah
integer conventions, RBAC, cancellation, row/byte limits, capacity and full-buffer
success behavior remain intact. Invalid relationships map to 500 EXPORT_DATA_INVALID;
no successful attachment is emitted. Schema consumers must not add aliases and
partition/derived totals together.

## Scope, risks and TR-04 prerequisites

No financial writers, API action routes, Balance Guard changes, posting hashes,
ledger appends, original transaction mutations, production indexes, dependency
changes, real database access, deployment, commit or push are part of TR-03.
TR-02 arithmetic planner and its test file remain unchanged. Its approved design
is amended only for the approved reporting terminology.

New relationship queries have no provisioned production indexes in this phase.
They may scan collections without future relationship indexes. Snapshot validation,
connected-component loading, wider historical scans and existing Dashboard/global
balance materialization still have production load risks. No production performance
acceptance is claimed; earlier production acceptance remains BLOCKED.

Unit, mocked repository/HTTP, mounted Vue and CSV tests are the evidence here.
Snapshot options are asserted in mocks, not observed on a live MongoDB server.
No actual MongoDB integration or browser visual review is claimed. Before TR-04
writes are enabled, separately approve and verify isolated real-MongoDB relation
queries/aggregation, unique indexes, concurrent compensation claims, atomic
credit-first guard/ledger pairs, same-key replay/unknown outcomes, rollback and
readable maximum chain growth. No live production credentials or fixtures are used.

TR-04 should retain the existing hierarchy fence/CAS, use historical policy instead
of the active pointer only for this dedicated operation, require current ACTIVE
owners, revalidate preview inputs in its write transaction, and enforce one unique
compensation claim plus reciprocal child links. Preserve old posting services and
canonical hashes. New IDs/keys/timestamps must be stable across transaction retries.
Do not enable writes until all deployed consumers understand this read contract;
rollback must retain compatible readers after any new-type data exists.

## Change inventory

| File | Reason |
| --- | --- |
| `apps/api/src/modules/allocations/allocation-ledger-repository.js` | Read-only reversal reconciliation; append and index methods remain unchanged. |
| `apps/api/src/modules/dashboard/dashboard-read-repository.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/dashboard/dashboard-read-routes.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/account-movement-read-repository.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/account-movement-read-routes.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/allocation-movement-read-repository.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/allocation-movement-read-routes.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/cash-flow-read-repository.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/cash-flow-read-routes.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/cash-out-summary-domain.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/cash-out-summary-read-repository.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/cash-out-summary-read-routes.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/cash-out-summary-transactions-routes.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/report-export-routes.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/reports/report-export-service.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/transactions/financial-transaction-read-repository.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/transactions/financial-transaction-read-routes.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/test-support/cash-out-summary-fixture.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/account-movement-read-repository.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/allocation-movement-read-repository.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/cash-flow-read-repository.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/cash-out-summary-read-repository.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/cash-out-summary-transactions.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/dashboard-read-repository.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/financial-posting-routes.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/financial-transaction-read-routes.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/report-export-service.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/web/src/services/account-movement-report.js` | Strict frontend read DTO validation; request/session behavior retained. |
| `apps/web/src/services/allocation-movement-report.js` | Strict frontend read DTO validation; request/session behavior retained. |
| `apps/web/src/services/cash-flow-report.js` | Strict frontend read DTO validation; request/session behavior retained. |
| `apps/web/src/services/dashboard.js` | Strict frontend read DTO validation; request/session behavior retained. |
| `apps/web/src/services/financial-transactions.js` | Strict frontend read DTO validation; request/session behavior retained. |
| `apps/web/src/utils/transaction-detail.js` | Reversal read labels and account/policy references. |
| `apps/web/src/utils/transaction-history.js` | Reversal read labels and account/policy references. |
| `apps/web/src/views/AccountMovementReportView.vue` | Minimal read-only labels, relationships, signed values and reversal display. |
| `apps/web/src/views/AllocationMovementReportView.vue` | Minimal read-only labels, relationships, signed values and reversal display. |
| `apps/web/src/views/CashFlowReportView.vue` | Minimal read-only labels, relationships, signed values and reversal display. |
| `apps/web/src/views/FinancialTransactionDetailView.vue` | Minimal read-only labels, relationships, signed values and reversal display. |
| `apps/web/src/views/FinancialTransactionsView.vue` | Minimal read-only labels, relationships, signed values and reversal display. |
| `apps/web/src/views/OverviewView.vue` | Minimal read-only labels, relationships, signed values and reversal display. |
| `apps/web/test/cash-flow-report-view.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/web/test/dashboard-view.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/web/test/transaction-detail-view.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/web/test/transaction-history-view.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `packages/contracts/src/constants.js` | Separate read enum and exact Cash In metric validation; posting enum unchanged. |
| `packages/contracts/src/index.js` | Separate read enum and exact Cash In metric validation; posting enum unchanged. |
| `apps/api/src/modules/reports/cash-in-reporting-read.js` | Backend reader/report classification, public allowlists or CSV compatibility. |
| `apps/api/src/modules/transactions/cash-in-revision-domain.js` | Approved TR-02 file retained unchanged. |
| `apps/api/src/modules/transactions/cash-in-revision-read.js` | Bounded same-snapshot relationships and immutable financial attribution validation. |
| `apps/api/test-support/cash-in-revision-fixtures.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/cash-in-revision-domain.test.js` | Approved TR-02 file retained unchanged. |
| `apps/api/test/cash-in-revision-read.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/api/test/cash-in-revision-reporting.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `apps/web/src/services/cash-in-read-contract.js` | Strict frontend read DTO validation; request/session behavior retained. |
| `apps/web/test/cash-in-revision-read.test.js` | Synthetic reader/report/HTTP/CSV/frontend tests or snapshot-aware mock fixtures. |
| `docs/design/cash-in-reversal-correction.md` | Approved reporting terminology amendment; planner unchanged. |
| `docs/design/cash-in-revision-read-compatibility.md` | TR-03 contracts, inventory, verification and release limitations. |
| `packages/contracts/src/cash-in-reporting.js` | Separate read enum and exact Cash In metric validation; posting enum unchanged. |

## Verification

Final full workspace after the final source/test changes:

| Check | Result |
| --- | --- |
| API `node --test` | 3,117 PASS |
| Web `node --test` | 1,766 PASS |
| Web mounted DOM regression | 1 PASS |
| Contracts `node --test` | 21 PASS |
| Root `npm test` total | 4,905 PASS; 0 FAIL; 0 skipped |
| Root `npm run build` | API / web / contracts PASS |
| Syntax for changed/new JavaScript files | 50 PASS |
| Tracked and untracked whitespace | PASS |

There are 102 added TR-03 test cases over the approved TR-02 workspace total
4,803: 65 in new backend reader/report files, 26 in the new frontend read-contract
file, and 11 additions in existing HTTP/mounted-view suites. The approved 133
TR-02 planner cases remain unchanged. Focused commands below overlap the full
workspace; do not add their counts to 4,905.

```sh
node --test apps/api/test/cash-in-revision-domain.test.js
# 133 PASS (also included in the final workspace)
node --test apps/api/test/cash-in-revision-read.test.js apps/api/test/cash-in-revision-reporting.test.js
# 65 PASS
node --test apps/web/test/cash-in-revision-read.test.js
# 26 PASS
node --test apps/api/test/report-export-csv.test.js apps/api/test/report-export-service.test.js apps/api/test/report-export-routes.test.js apps/api/test/cash-out-summary-export.test.js
# 171 PASS; overlapping CSV regression suites
npm test
npm run build
git diff --check
```

Additional focused verification executed during implementation:

```sh
node --test apps/api/test/cash-in-revision-domain.test.js apps/api/test/financial-transaction-read-repository.test.js apps/api/test/financial-transaction-read-routes.test.js apps/api/test/financial-posting-http-contract.test.js apps/api/test/financial-posting-routes.test.js apps/api/test/allocation-policy-domain.test.js apps/api/test/allocation-admin.test.js apps/api/test/allocation-policy-admin-mutations.test.js
# 465 PASS; includes TR-02 and BUG-001 coverage
node --test apps/web/test/transaction-history-view.test.js apps/web/test/transaction-detail-view.test.js apps/web/test/account-movement-report-view.test.js apps/web/test/allocation-movement-report-view.test.js
# 73 PASS; read-only labels, links and existing page interactions
```

The final workspace rerun includes every focused suite above after all changes.
Syntax verification runs `node --check` for every pending JS/MJS file; the
production build compiles the six changed Vue views. Untracked whitespace is
checked with `git diff --no-index --check /dev/null <path>` without staging.

The existing Vite warning remains: application chunk 531.43 kB (>500 kB).
No bundle optimization or production performance acceptance is included.

Protected-source verification: 34 baseline financial/security/domain files are
byte-identical to HEAD. Allocation ledger append and ensureIndexes methods are
also byte-identical. SHA-256 of preserved TR-02 files:

- Planner: `275ce0f2c7c6a4244a179448a52d4a30c0c7023331a20c68bf90a0a38889f7fc`.
- Tests: `36d91ddf03075830a119c787f6603389a051d83dc8b9a0af42b85b5385f8eb3c`.

Actual MongoDB integration, production/staging access, live browser visual review,
deployment, index provisioning and financial posting were not executed. No
production state or data was inspected or altered. No files were staged, committed
or pushed. TR-04 remains subject to separate approval.
