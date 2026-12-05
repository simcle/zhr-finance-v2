# Cash Out reversal/correction — CO-03 read compatibility

Baseline: `main`, `32e91cc1aa77df055c70485d61c9a07e39f02d6e`.
CO-02 was approved with three pending files and 202 focused cases. CO-03 is
reader-before-writer implementation only. No Cash Out revision writer, preview,
commit endpoint, action form, capability, flag, migration or index is introduced.
Existing Cash In revision functionality remains available and unchanged.

## Authority and CO-02-A01

Financial authority remains `docs/design/cash-out-reversal-correction.md` and
`apps/api/src/modules/transactions/cash-out-revision-domain.js`. Both remain
byte-identical. Cash In arithmetic, relationship validation and its immutable
policy attribution remain governed by the existing Cash In design and validator.
This document extends affected reporting contracts for Cash Out adjustments; it
does not amend the Cash In financial model or retrospectively rewrite prior evidence.
Existing Cash Flow, Account/Allocation Movement and Cash Out Summary contracts
retain their periods, filters, permission boundaries and gross field meanings.

CO-02-A01 explicitly authorizes exactly one phase-specific assertion change in
`apps/api/test/cash-out-revision-domain.test.js`, keeping its other assertions,
202 cases, title and financial invariants intact:

```diff
-    assert.ok(!Object.values(TRANSACTION_TYPE).includes(CASH_OUT_REVERSAL_TYPE)); assert.ok(!Object.values(READ_TRANSACTION_TYPE).includes(CASH_OUT_REVERSAL_TYPE));
+    assert.ok(!Object.values(TRANSACTION_TYPE).includes(CASH_OUT_REVERSAL_TYPE)); assert.ok(Object.values(READ_TRANSACTION_TYPE).includes(CASH_OUT_REVERSAL_TYPE));
```

SHA-256 evidence:

| CO-02 file | Original | Current |
| --- | --- | --- |
| Domain | `846ca11172a8151bdf86b10360fdb644a9ac8ab0a7063c86b2aa152acca1042d` | Identical |
| Tests | `96a5e748d2fd072ef29aa07d9bb79f8697eb0e1c7e7fee29c8c0a63a35decef8` | `3e20ff2e260aae840ad0cc52d72c63fa2bb29cb84f40fb5b6ecf8793f4b9a6cb` |
| Design | `15e0d59175e03299f9b581280e805d633a7ecc251393ac48c236d75988291578` | Identical |

Reversing that one assertion edit reproduces the original test hash exactly.
The assertions rejecting ordinary writer and Allocation ledger append support
remain unconditional. Read recognition is not financial authorization.

## Typed architecture and integrity

`transaction-revision-read.js` dispatches explicitly between the unchanged
`cash-in-revision-read.js` and the new `cash-out-revision-read.js`. It is a small
two-type adapter, not a generalized financial revision framework. The internal
`loadCashInRevisionContext` alias minimizes existing reader import changes; the
new explicit alias is `loadTransactionRevisionContext`. Cash In writers continue
importing their original Cash In loader directly. No writer imports the adapter.

Every Cash Out seed, including a linkless legacy original, queries both forward
and reverse relationship references. Complete components are loaded inside the
caller's existing primary snapshot. A replacement marker is never sufficient
proof by itself. Cross-type links are rejected by the respective strict validator.
Mixed batches validate both partitions before any batch row is yielded.

For every participating original, replacement or reversal, require:

- Unique ObjectId identity, correct typed POSTED records and valid actor/times.
- Positive safe integer stored amount; source and reversal have identical account,
  LEAF and amount. Cash Out has no Cash In origin or policy distribution fields.
- One physical and one Allocation ledger, entryNo 1, matching persisted owners,
  amount and type; nonnegative exact balances and positive safe sequences.
- Reversal direction IN in both dimensions. Original/replacement direction OUT.
- Reversal operation/reason are valid, normalized and complete; its business time
  equals operation posting time and does not precede the source posting time.
- Correction has exactly one reciprocal replacement. Replacement preserves account,
  LEAF, description and original business date; its changed positive amount differs
  from the source. Replacement and operation share posting time and actor.
- Reversal follows its source ledger sequence. Replacement immediately follows
  reversal in each affected owner ledger and starts at its credited balance.
- No multiple direct compensation, multiple child, missing endpoint, inconsistent
  reciprocal link, duplicate owner sequence, cyclic lineage or malformed metadata.

An optional reversal description retains the existing nullable/string (up to 500)
public DTO semantics; it is not an extra financial restriction or a new field.
Cash Out does not load Allocation Policy snapshots or redistribute money. This
validator proves connected transaction/ledger ownership and transitions; it does
not replace current hierarchy validation or globally audit unrelated owner history.
Reports retain their existing hierarchy/selected-history integrity checks.
Current metadata may be INACTIVE/ARCHIVED for reads; posting eligibility is not
relaxed. No read acquires a writing fence or initializes a balance guard.

## Deterministic resource contract and proof

| Resource | Cash Out contract |
| --- | --- |
| Connected component | At most **64** transaction records |
| Breadth-first rounds | At most **64**, iterative |
| Stream batch | At most **100** input rows |
| Ledger rows | One per component transaction per dimension; an extra row detects corrupt cardinality |
| Query scope | Explicit `_id`/reverse relationship `$in` queries, bounded cursors |
| JSON input budget | Shared **10 MiB** BSON budget per Cash Out batch |
| Query / cancellation | Existing 5,000 ms maxTimeMS and batch AbortSignal |
| Export context | Existing caller input-byte/deadline/cancellation budgets also apply |

A valid chain with c corrections has `1 + 2c` records. One optional terminal
full reversal adds one. Therefore 31 corrections (63 records), optionally followed
by full reversal (64), are supported; a 32nd correction (65) is rejected. The
CO-02 1,000-record supplied-evidence limit is **not** a permitted chain length.

In the undirected relationship component, a new vertex can be discovered at most
63 edges away from any of 64 anchors. Including the final closure query requires
at most 64 rounds. Each correction has reciprocal typed links; validation detects
fanout and cycles rather than choosing one branch or truncating. The pure/loader
boundary test actually loads the 64-record graph from **all 64 anchors**; real
MongoDB additionally verifies root, reversal, latest replacement and terminal
reversal. The next excessive component fails `REVISION_LIMIT_EXCEEDED`.

Independent components have independent record/round caps: 100 ordinary Cash Out
seeds do not consume a single 64-record component cap. A batch retains at most
6,400 Cash Out component records before its byte/deadline budget can reject it;
there is no request-global growing cache. At most 100 × (64 + 2) Cash Out queries
can occur per batch, including the two ledger reads per related component. This
is a bounded safety ceiling, **not** a latency or throughput acceptance target.

The unchanged Cash In partition retains its existing 1,000 records, 64 rounds,
10,000 ledger rows per collection and standalone 10 MiB limits. Standalone mixed
loads have separate Cash In/Cash Out input budgets (up to 20 MiB combined); exports
share the existing caller context. Report/page budgets are separate from component
readability. A large mixed report may still exceed those budgets and fail as a
whole. No valid-looking partial JSON or successful partial CSV is emitted. A later
batch failing aborts its entire collecting repository/response, not just that batch.

JSON Cash Out component resource errors are sanitized HTTP 409
`REVISION_LIMIT_EXCEEDED`; malformed persisted relationships fail closed through
existing sanitized data-invalid/500 contracts. Export similarly rejects the entire
buffer before attachment, mapping corruption to `EXPORT_DATA_INVALID`; resource
exhaustion is explicit 409. Existing Cash In limit/error behavior is unchanged.

### Mandatory CO-04 precommit requirement

Inside the future write snapshot, under existing fence/CAS and authoritative
uniqueness/readiness requirements, materialize and validate the **complete
prospective component**, including the new R/P pair and reverse claims. Reject
unsupported growth atomically with business conflict `REVISION_LIMIT_EXCEEDED`.
Use the same typed reader projection, cardinality, byte and traversal contract;
check public root/source/reversal/replacement anchors before commit. Do not commit
an approved correction that would exceed the supported component bound. A later
valid operation must never make earlier component anchors structurally unreadable.
This is a deterministic component guarantee, not an exemption from report budgets,
network timeouts or production load. CO-03 implements no precommit/write operation.

## Public read DTOs and frontend

`READ_TRANSACTION_TYPE` adds CASH_OUT_REVERSAL; the four-type ordinary write enum
is unchanged. History filters, ordering, paging and date semantics remain intact.
History/Detail remain readable to existing authorized VIEWER users; reporting
remains ADMIN/FINANCE only. No source is hidden, edited or marked VOIDED.

Existing transaction base fields are preserved. CO reversal uses positive amount,
accountId/allocationId and applicable public fields:

- `reversesTransactionId`, optional `replacementTransactionId`, operation, reason,
  postedBy, operation postedAt/transactionAt.
- Replacement has `correctionTransactionId` and its own derived resolution.
- Related debit sources derive NONE/REVERSED/CORRECTED and optional
  `compensationTransactionId`. Unrelated legacy ordinary Cash Out retains its
  previous shape; absent resolution means no known revision, not a persisted update.
- No Cash Out historicalPolicy object, requestHash, idempotency key, guard counter,
  internal index/configuration or arbitrary database field is serialized.

Movement rows add the existing allowlisted relationship fields, with categories
`ordinaryCashOut`, `replacementDebit`, `cashOutReversal`. Credit/debit directions
remain explicit and stored amounts positive. Dashboard recent Cash Out replacement
rows also expose their validated correctionTransactionId for identification.

Frontend uses a parallel typed two-way parser adapter, preserving the Cash In
parser. Labels, source/replacement/compensation navigation, resolution, audit reason,
positive ledger credits and signed reporting are supported. Cash In action
eligibility explicitly excludes all Cash Out types even if the Cash In capability
is true. No Cash Out capability is exposed as available and no CO action UI exists.
Existing session/request-generation/cancellation guards are unchanged.

## Monetary definitions and report reconciliation

```text
ordinaryCashOut    = ordinary CASH_OUT debit, excluding replacements
replacementDebits = replacement CASH_OUT debit
grossCashOut      = ordinaryCashOut + replacementDebits
reversalCredits   = CASH_OUT_REVERSAL, positive credit amounts
netCashOut        = grossCashOut.amount - reversalCredits.amount
netExternalMovement = netCashIn - netCashOut
```

The first four fields use `{amount,count}` positive-activity/nonnegative buckets;
netCashOut is a signed safe integer. `cashOut`, `externalCashOut`, Dashboard
CASH_OUT activity and `totalCashOut` remain **gross aliases**, never silently net.
Do not add aliases, partitions and gross fields together. BigInt handles checked
combinations/transitions; unsafe intermediate/output money/counts fail closed.
Legacy payloads may omit all five new fields; partial/inconsistent amendments are
rejected. Existing Cash In reporting formulas and balance authorities are
unchanged. Physical and Allocation describe the same money, not additive funds.

| Posting period | Ordinary | Replacement debit | Reversal credit | Gross | Net Cash Out |
| --- | ---: | ---: | ---: | ---: | ---: |
| December | 100 | 0 | 0 | 100 | 100 |
| January | 0 | 90 | 100 | 90 | -10 |
| Cumulative | 100 | 90 | 100 | 190 | 90 |

Cash In remains zero in this synthetic example. Full reversal yields January
-100 and cumulative zero. Repeated correction and reversal of a replacement
preserve separate activity rows and exact cumulative expense. Zero net can have
nonzero gross/credit activity; zero net is not empty.

Dashboard primary expenditure KPI is Net Cash Out, with gross/replacement/credit
context and correct recent labels. Cash Flow monthly/daily buckets and SVG credit
bars keep reversal separate from Cash In. Account net additionally adds transferIn
and subtracts transferOut; Allocation net adds reallocationIn/subtracts
reallocationOut. Book Transfer has no Allocation movement. Reallocation remains
internal. Current balance reports still read guards and have unchanged CSVs.

Movement tests reconcile chronological ledger window opening + credits - debits =
closing in both dimensions. Existing per-row Balance Before/After remains ledger
context; **no new monthly opening/closing balance or historical current-balance
reconstruction claim** is introduced. Current balances remain nonnegative.

Periods retain POSTED/postedAt, WIB inclusive month start/exclusive next-month and
exclusive cutoff. Snapshot validation may inspect a related source or compensation
outside the month/cutoff; it does not restate earlier amounts. One primary snapshot
per response/export; independent requests/pages may differ. cutoffExclusive is not
a late-commit freeze or reusable snapshot token.

## Cash Out Summary and drilldown

All five Cash Out metrics are exposed on totals and each current-hierarchy node.
Unique LEAF amounts are rolled up through every GROUP ancestor; GROUP and LEAF
rows are not additional money to sum together. Current hierarchy name/path/revision
semantics and non-ACTIVE read eligibility remain unchanged.

- `totalCashOut` remains gross debit.
- Legacy uniqueTransactionCount/allocationEntryCount count debit transactions and
  their single LEAF OUT entry (ordinary + replacement), excluding reversal credits.
- `reversalTransactionCount` counts credit records;
  `activityTransactionCount = uniqueTransactionCount + reversalTransactionCount`.
- Percentages/chart frontier use **gross debit** denominator after filters. They
  are nonnegative; zero gross means null shares and no gross pie slices, even
  when a reversal-only period has nonzero activity and negative net expense.
- Drilldown includes O/P/R activity with type, direction and validated allowlisted
  relationships. Existing nine base fields remain; no description, account/GROUP
  name or UI-only metadata join is added. Description is available in Detail.
- Totals remain independent of cursor page size; ordering/cursor scope is unchanged.
  Signed debit-minus-credit activity reconciles to filtered summary netCashOut;
  gross debits and positive reversal credits reconcile separately. Different HTTP
  snapshots can legitimately differ, and the UI retains that notice.

## CSV schema matrix

| Export | Before | CO-03 | Changes |
| --- | --- | --- | --- |
| Cash Flow | 2 | **3** | Append daily CO partition/gross/credit amount/count and signed net; same summary metrics |
| Account Movement | 2 | **3** | Existing movement columns support CO categories/IN credit/links; additive CO summary metrics |
| Allocation Movement | 2 | **3** | Same CO support, no policy distribution of reversal |
| Cash Out Summary | 1 | **2** | Preserve 11 old columns; append 22 nullable LEAF/GROUP-specific revision columns; additive summary metrics/counts |
| Account Balances | 1 | **1 unchanged** | Authoritative guard balances |
| Allocation Balances | 1 | **1 unchanged** | Authoritative LEAF balances/GROUP rollups |

Summary v2 uses `leaf.*` versus `groupRollup.*` for the four metric amount/count
pairs, signed netCashOut and two new counts. Opposite-kind columns are null.
Only LEAF monetary columns reconcile additively; GROUP rollups are non-additive.
Do not sum legacy gross aliases and new gross fields together. Export remains
backend-generated, deterministic, BOM/CRLF, escaped/injection-protected and buffered
all-or-error. Negative numeric fields remain numeric; reason/name text is protected.
Existing authorization, export limits/cancellation and download-byte preservation
remain unchanged. External CSV consumers must accept the advertised new versions.

## Isolated integration and reproduction

`apps/api/integration/cash-out-revision-read.integration.mjs` is opt-in, not part of
npm test/startup. It uses only repository MongoDB dependencies and the existing
owner-only local test configuration/password files. It never loads application
.env, contacts production, invokes financial posting or provisions indexes.

Before any write: require NODE_ENV=test, a fresh `zhr_co03_test_<32 hex>` name and
matching explicit approval, reject ordinary MongoDB environment overrides, verify
local file ownership/mode/no symlink, pin 127.0.0.1:27019/test runner/replica-set,
verify current server fingerprint and authenticated test identity, and reject an
existing database. Cleanup drops only its fresh database after matching a random
ownership token and kind; absence is checked afterwards. No fixture dump is kept.

From the repository root, on the previously approved pinned isolated test server:

```sh
node --input-type=module -e 'import {randomUUID} from "node:crypto"; import {spawnSync} from "node:child_process"; const name="zhr_co03_test_"+randomUUID().replaceAll("-",""); const result=spawnSync(process.execPath,["--test","apps/api/integration/cash-out-revision-read.integration.mjs"],{env:{...process.env,NODE_ENV:"test",ZHR_CO03_TEST_DATABASE:name,ZHR_CO03_WRITE_APPROVAL:name},stdio:"inherit"});process.exit(result.status??1);'
```

Every invocation uses a new namespace. A missing/mismatched deployment identity
stops before fixture writes; do not repoint this test at a development/production
financial database. Ordinary workspace tests require no database. Synthetic fixture
inserts/deletes are harness setup only; read fingerprints and command monitoring
prove no financial writes by reporting execution.

## CO-04 gates and limitations

- Writer remains absent/disabled: separately approve CO-04, dedicated default-off
  readiness/capability, active ADMIN authorization, existing fence/CAS, eligible
  owners/ancestors, unique source claim and reciprocal child indexes, stable IDs,
  operation time/keys, replay and uncertain-outcome behavior.
- Reuse the approved CO-02 reversal-first plan with complete same-snapshot source,
  ledger, guard and parent evidence. No financial business amendments here.
- Enforce prospective component readability before every commit; do not treat
  the CO-02 evidence cap as a permitted chain length or silently raise reader caps.
- No production performance acceptance: per-component Cash Out lookups, existing
  broad Dashboard reads, selected-history integrity scans and export budgets have
  load/index costs. Tiny synthetic integration is correctness evidence only.
- Natural failover/crash durability, concurrency of the future CO writer and live
  browser visual acceptance are not demonstrated by CO-03 read tests.
- Existing Cash In chain/error behavior, production performance backlog, Vite chunk
  warning and backup/restore/read-compatible rollout requirements remain.
- Deploy compatible readers before future writers; after new types exist, recovery
  or rollback must retain compatible readers. No production deployment is approved.

## Verification and inventory

Final results and exact source inventory are recorded below. Focused suites
overlap workspace tests; do not add their counts as unique cases.

| Fresh check | Result |
| --- | --- |
| Existing CO-02 domain | **202 PASS**, 0 FAIL |
| New CO-03 reader/report/frontend core | **84 PASS**, 0 FAIL |
| Actual isolated MongoDB | **15 PASS**, 0 FAIL; owned database cleanup verified |
| Final API workspace | **3,448 PASS**, 0 FAIL |
| Final frontend workspace | **1,923 PASS**, 0 FAIL |
| Existing mounted policy DOM workflow | **1 PASS** |
| Contracts workspace | **21 PASS** |
| Root `npm test` | **5,393 PASS**, 0 FAIL, 0 skipped |
| Root `npm run build` | API, web and contracts PASS |
| Changed/new JS/MJS syntax | **57 PASS** |
| Tracked + all untracked whitespace | PASS |
| Protected module comparison | **53/53 byte-identical** |

The 84 core cases are 38 backend reader, 19 backend reporting/HTTP/CSV and 27
frontend contract/ledger cases. Four additional CO-03 mounted cases live in
existing view suites. Together the 88 added ordinary-workflow cases account for
5,393 versus the CO-02 baseline 5,305. The 15 opt-in MongoDB cases are separate;
all other focused numbers overlap the workspace. Existing CO-02 remains exactly
202 cases. Existing Cash In focused cases run unchanged except the three affected
CSV schema-version expectations/titles moving from v2 to v3.

The final integration invocation used another fresh namespace after the final
CSV change. Actual aggregation, WIB/cutoff, O/P/R, repeated corrections, terminal
reversal, JSON/detail/CSV reconciliation, cursor traversal, supported/excessive
bounds and corruption rejection were checked. Each synthetic report scenario
compared collection fingerprints before/after. Command monitoring verified snapshot
read concern and absence of insert/update/delete/findAndModify/createIndexes during
the observed reader execution. Fixture setup writes and final owned-database cleanup
are explicitly separate from read-only execution. No production data was accessed.

The build retains the Vite application-chunk warning: **563.28 kB** minified,
154.48 kB gzip. No bundle optimization is included. Mounted Vue rendering,
keyboard/focus regressions in existing suites and source compilation are verified;
no live browser screenshot/pixel-acceptance claim is made.

Reproduction commands from the repository root:

```sh
node --test apps/api/test/cash-out-revision-domain.test.js
node --test apps/api/test/cash-out-revision-read.test.js apps/api/test/cash-out-revision-reporting.test.js apps/web/test/cash-out-revision-read.test.js
npm test
npm run build
git diff --check
# Also node --check every pending JS/MJS path and git diff --no-index --check
# /dev/null <path> for every untracked file. No staging is needed.
```

### Actual pending file inventory

There are **50 tracked modifications / 16 untracked files**, nothing staged.
This includes the three original CO-02 pending files: the domain and design are
unchanged; only the explicitly approved A01 assertion changes in its test file.
Thus CO-03 touches 64 paths; two other pending CO-02 paths remain protected.
All 429 other baseline tracked files remain byte-identical, including production
infrastructure, manifests/lockfile, ordinary writers, guards and ledger writers.

#### Tracked modifications

- `apps/api/src/modules/dashboard/dashboard-read-repository.js`
- `apps/api/src/modules/dashboard/dashboard-read-routes.js`
- `apps/api/src/modules/reports/account-movement-read-repository.js`
- `apps/api/src/modules/reports/account-movement-read-routes.js`
- `apps/api/src/modules/reports/allocation-movement-read-repository.js`
- `apps/api/src/modules/reports/allocation-movement-read-routes.js`
- `apps/api/src/modules/reports/cash-flow-read-repository.js`
- `apps/api/src/modules/reports/cash-flow-read-routes.js`
- `apps/api/src/modules/reports/cash-out-summary-domain.js`
- `apps/api/src/modules/reports/cash-out-summary-export.js`
- `apps/api/src/modules/reports/cash-out-summary-read-repository.js`
- `apps/api/src/modules/reports/cash-out-summary-read-routes.js`
- `apps/api/src/modules/reports/cash-out-summary-transactions-domain.js`
- `apps/api/src/modules/reports/cash-out-summary-transactions-routes.js`
- `apps/api/src/modules/reports/report-export-routes.js`
- `apps/api/src/modules/reports/report-export-service.js`
- `apps/api/src/modules/transactions/financial-transaction-read-repository.js`
- `apps/api/src/modules/transactions/financial-transaction-read-routes.js`
- `apps/api/test-support/cash-out-summary-fixture.js`
- `apps/api/test-support/report-export-fixture.js`
- `apps/api/test/cash-flow-read-repository.test.js`
- `apps/api/test/cash-in-revision-reporting.test.js`
- `apps/api/test/cash-out-summary-domain.test.js`
- `apps/api/test/cash-out-summary-export.test.js`
- `apps/api/test/cash-out-summary-read-repository.test.js`
- `apps/api/test/cash-out-summary-transactions.test.js`
- `apps/api/test/dashboard-read-repository.test.js`
- `apps/api/test/report-export-service.test.js`
- `apps/web/src/services/account-movement-report.js`
- `apps/web/src/services/allocation-movement-report.js`
- `apps/web/src/services/cash-flow-report.js`
- `apps/web/src/services/cash-out-summary-report.js`
- `apps/web/src/services/dashboard.js`
- `apps/web/src/services/financial-transactions.js`
- `apps/web/src/utils/transaction-detail.js`
- `apps/web/src/utils/transaction-history.js`
- `apps/web/src/views/AccountMovementReportView.vue`
- `apps/web/src/views/AllocationMovementReportView.vue`
- `apps/web/src/views/CashFlowReportView.vue`
- `apps/web/src/views/CashOutSummaryReportView.vue`
- `apps/web/src/views/FinancialTransactionDetailView.vue`
- `apps/web/src/views/FinancialTransactionsView.vue`
- `apps/web/src/views/OverviewView.vue`
- `apps/web/test/account-movement-report-view.test.js`
- `apps/web/test/allocation-movement-report-view.test.js`
- `apps/web/test/cash-flow-report-view.test.js`
- `apps/web/test/cash-out-summary-report-view.test.js`
- `apps/web/test/cash-out-summary-report.test.js`
- `packages/contracts/src/constants.js`
- `packages/contracts/src/index.js`

#### Untracked files (including preserved CO-02 work)

- `apps/api/integration/cash-out-revision-read.integration.mjs`
- `apps/api/src/modules/reports/cash-out-reporting-read.js`
- `apps/api/src/modules/reports/transaction-reporting-read.js`
- `apps/api/src/modules/transactions/cash-out-revision-domain.js`
- `apps/api/src/modules/transactions/cash-out-revision-read.js`
- `apps/api/src/modules/transactions/transaction-revision-read.js`
- `apps/api/test-support/cash-out-revision-fixtures.js`
- `apps/api/test/cash-out-revision-domain.test.js`
- `apps/api/test/cash-out-revision-read.test.js`
- `apps/api/test/cash-out-revision-reporting.test.js`
- `apps/web/src/services/cash-out-read-contract.js`
- `apps/web/src/services/transaction-read-contract.js`
- `apps/web/test/cash-out-revision-read.test.js`
- `docs/design/cash-out-reversal-correction.md`
- `docs/design/cash-out-revision-read-compatibility.md`
- `packages/contracts/src/cash-out-reporting.js`

### Protected comparison inventory

- `apps/api/src/app.js`
- `apps/api/src/config.js`
- `apps/api/src/modules/allocations/allocation-admin-deadline.js`
- `apps/api/src/modules/allocations/allocation-admin-domain.js`
- `apps/api/src/modules/allocations/allocation-admin-request-repository.js`
- `apps/api/src/modules/allocations/allocation-admin-service.js`
- `apps/api/src/modules/allocations/allocation-balance-domain.js`
- `apps/api/src/modules/allocations/allocation-balance-guard-repository.js`
- `apps/api/src/modules/allocations/allocation-balance-read-repository.js`
- `apps/api/src/modules/allocations/allocation-balance-read-routes.js`
- `apps/api/src/modules/allocations/allocation-domain.js`
- `apps/api/src/modules/allocations/allocation-ledger-repository.js`
- `apps/api/src/modules/allocations/allocation-policy-admin-http-contract.js`
- `apps/api/src/modules/allocations/allocation-policy-admin-routes.js`
- `apps/api/src/modules/allocations/allocation-policy-admin-startup.js`
- `apps/api/src/modules/allocations/allocation-policy-domain.js`
- `apps/api/src/modules/allocations/allocation-policy-repository.js`
- `apps/api/src/modules/allocations/allocation-repository.js`
- `apps/api/src/modules/auth/auth-config.js`
- `apps/api/src/modules/auth/auth-guards.js`
- `apps/api/src/modules/auth/auth-routes.js`
- `apps/api/src/modules/auth/auth-session-repository.js`
- `apps/api/src/modules/auth/bootstrap-admin.js`
- `apps/api/src/modules/auth/password.js`
- `apps/api/src/modules/auth/user-domain.js`
- `apps/api/src/modules/auth/user-repository.js`
- `apps/api/src/modules/balances/balance-domain.js`
- `apps/api/src/modules/balances/balance-guard-repository.js`
- `apps/api/src/modules/ledger/ledger-domain.js`
- `apps/api/src/modules/ledger/ledger-repository.js`
- `apps/api/src/modules/transactions/allocation-reallocation-posting-domain.js`
- `apps/api/src/modules/transactions/allocation-reallocation-posting-service.js`
- `apps/api/src/modules/transactions/book-transfer-posting-service.js`
- `apps/api/src/modules/transactions/cash-in-posting-domain.js`
- `apps/api/src/modules/transactions/cash-in-posting-service.js`
- `apps/api/src/modules/transactions/cash-in-revision-domain.js`
- `apps/api/src/modules/transactions/cash-in-revision-indexes.js`
- `apps/api/src/modules/transactions/cash-in-revision-read.js`
- `apps/api/src/modules/transactions/cash-in-revision-repository.js`
- `apps/api/src/modules/transactions/cash-in-revision-routes.js`
- `apps/api/src/modules/transactions/cash-in-revision-serialization.js`
- `apps/api/src/modules/transactions/cash-in-revision-service.js`
- `apps/api/src/modules/transactions/cash-out-posting-domain.js`
- `apps/api/src/modules/transactions/cash-out-posting-service.js`
- `apps/api/src/modules/transactions/financial-posting-http-contract.js`
- `apps/api/src/modules/transactions/financial-posting-routes.js`
- `apps/api/src/server.js`
- `apps/web/src/router/auth-guard.js`
- `apps/web/src/router/index.js`
- `apps/web/src/services/cash-in-revision-recovery.js`
- `apps/web/src/services/cash-in-revision.js`
- `apps/web/src/stores/auth.js`
- `packages/contracts/src/cash-in-reporting.js`

No financial posting, Cash Out revision endpoints/forms, production access, index
provisioning, dependency changes, staging, commit, push or deployment occurred.
CO-04 remains unimplemented and requires separate approval.
