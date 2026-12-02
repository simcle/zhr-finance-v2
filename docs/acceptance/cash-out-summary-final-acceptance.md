# Cash Out Summary — Phase 6E.6 final acceptance

Date: 2026-12-02 (Asia/Jakarta). **Functional evidence passes within the controlled scopes below; overall feature acceptance is incomplete.** Visual usability remains NOT VERIFIED / PENDING. Production performance readiness remains NOT VERIFIED / BLOCKED under its separate acceptance process. This report does not authorize production deployment or close those gates.

The accepted statuses below apply to the documented controlled API/headless scope. They do not imply completion of the unverified browser workflow.

| Acceptance gate | Status |
|---|---|
| FUNCTIONAL | PASS |
| OPERATIONAL SMOKE | PASS WITH TEST-ENVIRONMENT LIMITATIONS |
| VISUAL | PENDING |
| BROWSER INTERACTIONS | NOT VERIFIED |
| OS DOWNLOAD COMPLETION | NOT VERIFIED |
| PRODUCTION PERFORMANCE | BLOCKED |
| FULL FEATURE CLOSURE | PENDING |

## 1. Baseline and scope

Verified `main`, HEAD `a376218bfae29687261e1c98b1f6975118c36d69`, clean working tree before acceptance. The Phase 6E chain is present:

| Milestone | Commit |
|---|---|
| 6E.1 design | b727368cb70765ed532f69ff9a21a52f98726795 |
| 6E.2 Summary backend | c53670bd33b1dcc38f33e5c899b3f2a06c9e8b8b |
| 6E.3 drill-down backend | fe78865470cc70abbaaa15cd1f45645caca60543 |
| 6E.4 frontend | f69f6ac859081984cc6e6270b7cb3d2332de6499 |
| 6E.5 Summary CSV | a376218bfae29687261e1c98b1f6975118c36d69 |

Authoritative references: [design](../design/cash-out-summary-report.md), [JSON/CSV API contracts](../api/cash-out-summary-reporting.md), [frontend behavior](../frontend/cash-out-summary-report.md). Only this acceptance document is added. No application/test implementation, API DTO, posting logic, hierarchy/policy, index, dependency or financial service was changed. The acceptance verification did not stage, commit or push; its subsequent documentation-only evidence commit is a separate finalization step.

Inspected committed paths:

- `apps/api/src/modules/reports/cash-out-summary-domain.js`: persisted parent/debit validation, integer arithmetic, hierarchy selection, rollups and filtered shares.
- `apps/api/src/modules/reports/cash-out-summary-read-repository.js`: bounded reads, complete validation, shared Summary/detail/export read path and primary snapshots.
- `apps/api/src/modules/reports/cash-out-summary-read-routes.js` and `cash-out-summary-transactions-domain.js`: public allowlists, filters, errors and deterministic cursor contract.
- `apps/api/src/modules/reports/cash-out-summary-export.js`, `report-export-service.js`, `report-export-routes.js`, `report-export-budget.js` and `report-export-csv.js`: schema, authenticated download, admission, budgets, cancellation, cleanup and no partial successful file.
- `apps/api/src/modules/transactions/financial-transaction-read-repository.js` and its read routes: existing Transaction Detail relationship, unchanged.
- `apps/web/src/views/CashOutSummaryReportView.vue`, `services/cash-out-summary-report.js` and `services/report-export.js`: real SFC behavior, authoritative mappings, separate snapshots, cancellation/session guards and download lifecycle.
- `apps/web/src/App.vue`, `router/index.js`, `router/auth-guard.js`, `assets/main.css` and `vite.config.js`: navigation, route registration, style foundation, bundle and SPA entry delivery.
- The focused suites and committed synthetic integration fixtures listed below.

## 2. Exact acceptance environment

| Area | Environment / boundary |
|---|---|
| Host/runtime | macOS Darwin arm64; Node v24.21.0; npm 11.19.0; installed repository dependencies only |
| Baseline | Committed application at a376218; no implementation edits during acceptance |
| Backend smoke | Real MongoDB plus real Fastify application/routes, exercised through `app.inject` |
| MongoDB | Existing explicitly pinned local test deployment: 127.0.0.1:27019, replica set zhr_m033b_test_rs, test principal zhr_m033b_test_runner |
| Fresh owned database | `zhr_p6e6_cash_out_test_22a82ffc027ff351371def3328baf28f` |
| Isolation | Existing deployment fingerprint verifier, owner-only configuration, test-only URI, explicit database/write approval, namespace absence check, fresh reservation, owner record and collection UUID verification before seeding |
| Authentication boundary | Synthetic ADMIN/FINANCE/VIEWER actors and session repository adapters; real JWT/cookie authorization guards. Expired JWTs and revoked-session responses are exercised. This is not a live identity/session-store integration. |
| Frontend regression | Real Vue SFC compiled/mounted in jsdom with controlled adapters; shared controls have separate regressions. This is not browser layout/painting or OS download verification. |
| Cross-layer smoke | Actual Mongo-backed JSON enters the committed frontend parsers; actual CSV response bytes pass through the committed frontend download request adapter unchanged. |
| Static route smoke | Temporary loopback-only Vite preview, random port, proxy disabled; GET report entry and emitted JS/CSS only; server closed afterward. No API requests or browser execution. |
| Browser | CUA browser discovery returned `browsers: []` and `The browser access host is unavailable`. No application browser tab was inspected. |

No production, staging or development financial collection was accessed. The fixture writer was confined to the newly owned test namespace; no financial posting endpoint was called. Only implicit MongoDB _id indexes exist. Fixtures/evidence remain private and ignored, not committed as database dumps or credentials.

The smoke harness refused to adopt an existing database and bounded fixture size to fewer than 2,500 rows / 2 MiB BSON. The initial temporary harness namespace was too long for MongoDB and was rejected before fixture seeding; a shorter fresh namespace was used for the successful run. This was test setup, not an application defect.

## 3. Controlled operational fixture

The acceptance harness reuses the existing `cashOutSummaryFixture` metadata from `apps/api/test-support/cash-out-summary-fixture.js`, without renaming categories to resemble production:

```text
Synthetic A (GROUP, ARCHIVED)
  Direct (LEAF, ARCHIVED)
  Nested (GROUP, INACTIVE)
    Leaf A (LEAF, ACTIVE)
    Leaf B (LEAF, INACTIVE)
Synthetic B (GROUP, ACTIVE)
  Leaf C (LEAF, ACTIVE)
```

Sibling display order remains the backend's binary-name/ID order. The existing fixture names, IDs, relationships and statuses are preserved. Material is not seeded and was not invented as an expense category.

Payment accounts are the existing SYNTH-20 (CASH, ACTIVE), SYNTH-21 (BANK, INACTIVE), and SYNTH-22 (MARKETPLACE, ACTIVE), with their existing Synthetic account names. No replacement production identities are used.

Financial fixture definition:

- November 2026, 30 days, exactly 20 POSTED CASH_OUT transactions/day: 600 parents total.
- For zero-based transaction index i=0..599, amount is exactly `1000 + 10*i` Rupiah, account cycles 20/21/22 and LEAF cycles 3/4/5/7. Transaction IDs are synthetic ObjectIds 20000+i.
- postedAt is `Date.UTC(2026,10,1+floor(i/20),5,i%20)`, within the corresponding WIB day. transactionAt equals that instant.
- Three October CASH_IN parents fund each physical account with Rp10,000,000 and persist Rp2,500,000 credits to each of the four LEAFs per parent. Initial account/LEAF balances and subsequent OUT sequences/transitions are consistent synthetic ledger context.
- Two additional CASH_OUT parents are DRAFT/VOIDED and excluded. Total parent documents: 605. Physical ledger documents: 603. Allocation ledger documents: 612. Funding credits are not additional Cash Out.
- Every qualifying expense has exactly one physical OUT and one Allocation LEAF OUT with matching owner and amount. No guard balances or policy documents are needed/created by this smoke.
- Hierarchy revision is 8. The injected server clock is fixed at `2026-12-01T00:00:00.000Z` for repeatable cutoff/snapshot DTO metadata. MongoDB transaction snapshots are actual run-time snapshots; the injected timestamp is not a historical cluster timestamp.
- February 2025 supplies a valid empty reporting month. Existing categories remain in a zero-activity hierarchy; no Other category or fabricated expense is emitted.

The synthetic dataset tests read behavior, not financial posting correctness or policy entitlement reconciliation. Actual account/hierarchy catalog endpoints and the whole browser application are not wired into this one-off API smoke; catalog/UI behavior is covered by the separate mounted and regression suites, with browser integration still pending.

## 4. Independent reconciliation

No writes intervene after fixture setup during the reconciliation run. Expected totals are independently calculated from qualifying unique synthetic parent transactions, with explicit current-tree membership and account filters. BigInt is used in the oracle. Each Summary node, CSV LEAF value, count and share is checked against that oracle.

| Scope, November 2026 unless stated | Total Rupiah | Unique Cash Out | Allocation OUT entries | CSV LEAF sum |
|---|---:|---:|---:|---:|
| All | 2,397,000 | 600 | 600 | 2,397,000 |
| Synthetic A GROUP | 1,795,500 | 450 | 450 | 1,795,500 |
| Nested GROUP | 1,195,500 | 300 | 300 | 1,195,500 |
| Leaf A | 597,000 | 150 | 150 | 597,000 |
| Inactive BANK account SYNTH-21 | 799,000 | 200 | 200 | 799,000 |
| Nested + SYNTH-21 | 396,500 | 100 | 100 | 396,500 |
| Archived Direct LEAF | 600,000 | 150 | 150 | 600,000 |
| February 2025 empty period | 0 | 0 | 0 | 0 |

Full drill-down traversed 12 cursor pages of 50, yielding exactly 600 unique rows and Rp2,397,000. The combined filter traversed 2 pages, 100 unique rows and Rp396,500. No duplicates/missing rows were observed; every row retained the approved nine fields and descending postedAt/unique-ID order. Re-requesting page one's cursor scope returned identical rows without writes. Mounted tests exercise Next/Previous state and filter/Refresh pagination reset; no total-page count is invented in the UI.

GROUP values/counts overlap descendants and are not added to LEAF values or to a second grand total. For each node with amount A and filtered total T, the returned share was checked as `(A*10000n + T/2n)/T`; T=0 remains null. The denominator is the filtered total, not the unfiltered month or policy sibling shares. The two transaction/entry counts retain distinct definitions; they are equal because Cash Out permits one LEAF debit, not because ledger rows were indiscriminately counted.

Only POSTED CASH_OUT contributes. Existing fresh backend suites additionally cover exclusion of Cash In/Book Transfer/Reallocation/non-POSTED data, mandatory raw ledger cardinality, wrong ownership/amount/direction/transitions, invalid hierarchy, unsafe money, aggregate overflow and integrity outside the selected/page scope. No policy recalculation or combination of physical and Allocation money is introduced.

## 5. Workflow evidence and browser boundary

| Requested workflow | Evidence / result |
|---|---|
| Open report and Reporting navigation | Route registration/current-link/auth regressions pass; built SPA HTML and JS/CSS load with HTTP 200 at `/reports/cash-out-summary`. Actual browser paint/navigation NOT VERIFIED. |
| Select month; display KPIs, donut and hierarchy | Fresh mounted view/service tests pass; real API oracle verifies values/order. Actual filter positioning, chart readability and layout remain visual checks. |
| GROUP / individual LEAF / account / combined filters | Eight real Summary/CSV scopes reconcile above; mounted control events forward correct IDs/month and preserve all statuses. Catalog browser integration remains unverified. |
| Matching drill-down; Next/Previous | Real complete-page traversal and mounted view tests pass; amount/counts and original transaction IDs retained. |
| Existing Transaction Detail | Fresh navigation/detail suites pass, preserving the original `financial-transaction-detail` ID/route and existing view behavior. Actual screen opening through the browser is NOT VERIFIED. |
| Filtered CSV | Real Mongo-backed CSV and committed frontend request adapter preserve byte equality; mounted link/Blob lifecycle tests pass. Actual browser download shelf/filesystem save is NOT VERIFIED. |
| Change month / reset stale detail | Fresh mounted tests verify stale response rejection, old data clearing and page reset; they do not force independent snapshots to agree. |
| Empty month | Real zero Summary/CSV and mounted empty chart/detail states pass; no fabricated positive values or categories. |

This is backend/API, parser and headless functional evidence. It is not a claim that one real browser session completed all 15 operational steps.

## 6. Snapshot, RBAC and CSV acceptance

Actual MongoDB commands verified one transaction/readConcern `snapshot` across each Summary, detail and CSV response. The existing primary snapshot helper is unchanged. 51 successful report responses produced 51 observed transaction commits. There were **21 matching before/after read-only fingerprint comparisons**, plus matching whole-run initial/final fingerprints, and no leaked tracked cursors/sessions/export leases at check boundaries.

The previously accepted Phase 6E.5 real integration evidence remains applicable to unchanged source: 33 PASS with 33 matching read-only comparisons; its deliberate intervening synthetic commit left the old response at revision 8 / 1,000 and the subsequent response at revision 9 / 1,010 with the same cutoff. That run was not recreated merely for this document. Fresh frontend tests separately retain differing authoritative Summary/detail values and show the snapshot notice. Current hierarchy classification, independent response metadata and the cash-versus-accrual limitation remain visible; neither code nor this report claims posting-time hierarchy reconstruction or a reusable snapshot token.

Real guards allowed ADMIN and FINANCE for Summary/detail/CSV, denied VIEWER with 403 and anonymous, expired JWT and revoked session with 401. Denied responses had no CSV attachment or successful financial body. Fresh auth/session and mounted tests cover session generation, user/role changes, stale success/error suppression, unmount cancellation and data clearing before another session. Persistent production auth/session storage and browser login/logout were not used.

CSV verification:

- Same month/rootAllocationId/accountId filter contract; pagination/collapse/drill-down UI state is excluded. All/empty optional IDs are omitted by the frontend.
- Existing METADATA/SUMMARY/DETAIL rectangular framing with UTF-8 BOM, CRLF, quoted cells and exactly 11 detail columns in approved order: allocationId, parentId, depth, nodeKind, name, status, leafCashOutRupiah, groupRollupCashOutRupiah, uniqueTransactionCount, allocationEntryCount, shareOfFilteredTotalBps.
- Correct CSV content type, attachment filename, no-store/nosniff, exact integer digits, one monetary column per node kind, and backend byte equality through the browser download request adapter.
- Fresh focused regressions verify embedded quotes/newlines/Unicode and text formula protection, corruption/overflow/cap failures before attachment, output-byte ceilings, timeout/cancellation and resource release. A successful partial CSV is not permitted.
- The 600-transaction smoke held the first two export requests deliberately to verify admission: duplicate user 429, third actor 503 EXPORT_CAPACITY_BUSY, first two exports succeed, all slots released. These are expected guard responses, not normal-workload failures.
- Existing one/user and two/process admission, 10-second preparation deadline, 5-second configured command maxTimeMS, 10 MiB input/output budgets and stricter Cash Out read/history/JSON limits remain unchanged. They are not production latency or instantaneous interruption guarantees.
- Fresh existing Export regression: 119 PASS, including all five previous exports. Fresh new CSV regression: 52 PASS. Mounted download tests verify no duplicate click, sanitized errors, filter/session cancellation, temporary link removal and Blob URL revocation. OS/browser download completion remains pending.

## 7. Bounded operational smoke

Result: **22 PASS / 0 FAIL**, comprising 21 child checks plus their parent. 65 Fastify-injected API requests: 51 successful, 3 expected VIEWER denials, 9 expected anonymous/expired/revoked denials, 1 expected duplicate-user 429 and 1 expected export-capacity 503. There were no unexpected request failures.

One user and three concurrent synthetic JSON actors received consistent totals/revision. CSV concurrency respects the lower two-export process limit; three simultaneous exports are not promised. The complete smoke took approximately 54.57 seconds, including fingerprint scans, fixture verification, reconciliation and injected admission gates; this is not an end-user latency measurement.

25 ms sampled Node RSS maximum: **266.81 MiB**, below the unchanged 384 MiB warning. This sampling is not a guaranteed lifetime peak. MongoDB reported 841 MiB resident before/after, below the test preflight's 1,024 MiB guard. No memory warning/safety stop occurred, no workload size/concurrency escalation was attempted, and no warning/stop policy was raised.

The smoke used real MongoDB but in-process HTTP injection, synthetic auth/session adapters and one fixture month. It does not verify real network backpressure, browser traffic scheduling, sustained load, slow clients, persistent live sessions, natural database timeouts, arbitrary history growth or production indexes. The prior Phase 6D.2C safety-stop/load blocker remains unresolved. A modest successful functional workload does not certify production performance.

## 8. Actual visual status and manual screenshot checklist

**VISUAL REVIEW = PENDING / NOT VERIFIED. No screenshots were captured.** Browser discovery returned an unavailable browser access host; native application inventory or jsdom markup is not a rendered application screenshot. No screenshot file or visual PASS is fabricated.

When supported browser access returns, use only an explicitly isolated synthetic application environment. Do not point it at the normal development/production financial API or invent production categories. Preserve committed sources. Prepare complete valid account/hierarchy catalog metadata for that environment; the temporary API-only smoke is not a deployable full-app server. Use the existing fixture names above, record the fixture revision/clock and keep the data unchanged while comparing Summary/detail/CSV. Authenticate through the established test-only setup; do not create real transactions or policies.

Record browser/version, OS, zoom 100%, viewport dimensions and theme per screenshot. Use 1440×900 and 1280×800 desktop; 390×844 and 360×800 mobile. Suggested filenames are evidence targets, not existing files:

| Pending capture | Actions and explicit review criteria |
|---|---|
| `desktop-all-1440x900.png` | Open Reporting → Cash Out Summary, November 2026, All Allocations/All Accounts. Header/Refresh/Download CSV visible; controls aligned at 40px with 5px radius, panels 8px; centered 1100px content; three readable KPIs Rp2.397.000 / 600 / 600; complete disjoint donut legend; current-hierarchy notice and snapshot/cutoff not clipped. |
| `desktop-group-nested.png` | Select Nested GROUP. Total Rp1.195.500 / 300 / 300; descendants maintain indentation; chart uses immediate disjoint children; selected option identity/status correct. Return to All, then collapse/expand Synthetic A/Nested without changing filters/KPIs or issuing report requests. |
| `desktop-leaf-and-account.png` | Select Leaf A with All Accounts (Rp597.000 / 150); reset Allocation to All before selecting inactive SYNTH-21 (Rp799.000 / 200). Clear Account before checking archived Direct (Rp600.000 / 150). Placeholder/real selection/checkmark correct; inactive and archived choices remain available. |
| `desktop-combined-1280x800.png` | Nested + SYNTH-21 gives Rp396.500 / 100 / 100. Percentages use that filtered denominator. Long existing labels wrap without overlaying amounts/buttons; no invented parent/category name. If a max-length label is needed, use a separately approved synthetic metadata fixture and record its definition, never change live metadata. |
| `desktop-drill-page1.png`, `desktop-drill-page2.png` | Open combined scope; two 50-row pages. Check posting WIB, full-number accessible title, account/LEAF labels + copyable IDs, Rp formatting, horizontal table scroll only where necessary, cursor Next/Previous/disabled states and page reset on filter change. No invented total-page count. |
| `desktop-transaction-detail.png` | Follow one original row's Detail link, verify actual existing Transaction Detail loads the same transaction and ledgers, then return, reselect the prior filter scope if the page initializes its defaults, and verify that no stale scope or other actor's data is shown. |
| `desktop-csv-preparing.png` | Download current combined scope; one disabled/busy action, no duplicated request, existing data retained. Inspect saved CSV metadata and LEAF sum Rp396.500, 11 detail columns, exact integer money and encoding; verify one successful download and cleanup. Browser/OS save completion must be observed. |
| `desktop-empty-loading-error.png` | Change to February 2025: old detail values clear/reset, zero KPIs/empty donut, no fake slice; empty export succeeds. Using test-only controlled delayed/error responses, inspect loading, contextual errors/Retry, stale values and export errors without altering financial data. Capture separate frames if needed. |
| `mobile-all-390x844.png` | Header/actions/filters/KPIs stack safely; chart and full legend usable; no whole-page horizontal overflow or clipped control. |
| `mobile-drill-360x800.png` | Scroll table region horizontally, retain readable columns and accessible buttons; pagination, Download and selectors remain reachable; verify full transaction number is accessible. |
| `keyboard-focus.png` | Tab through navigation/selectors/MonthPicker/collapse/Detail/Next/Previous/Download. Visible non-excessive focus, labels, Enter/Space activation, picker Escape/focus restoration; keyboard never activates posting. |
| `session-denied.png` | In isolated test sessions, verify ADMIN/FINANCE access, VIEWER/anonymous denial, expired/revoked session redirect/clearing and late responses after session change. Never display the prior actor's financial data. |

No application dark-theme toggle or theme branch was found in the inspected App/main styles. App dark mode is not a supported acceptance target here; light rendering still requires actual review. Do not add a theme or simulate one for this task. Browser/OS dark preference may be recorded separately without claiming application dark-theme support.

All screenshot rows remain unchecked. Reviewers must record actual findings/defects and retain genuine images before visual signoff. Overall closure must not be inferred from the checklist's existence.

## 9. Bundle and route-delivery assessment

Fresh production build passed with one emitted application JS chunk: **521.74 kB minified / 144.46 kB gzip**, CSS 125.31 kB / 18.35 kB gzip. The documented pre-Phase-6E.4 baseline was 490.80 kB JS; Phase 6E.4 was 520.34 kB. The current increase over that pre-page baseline is 30.94 kB (approximately 6.3%). The Vite >500 kB warning remains unresolved.

The current router eagerly imports CashOutSummaryReportView and the other report views. No dynamic route-component import/lazy loading is present in `router/index.js`. Main installs the existing auth guard and mounts App normally. A temporary loopback preview returned HTTP 200 for the report URL's SPA entry and both emitted JS/CSS assets, with **zero API requests**. This establishes static delivery/fallback, not successful browser JS execution, financial requests or visual page loading. Deployment proxy/history fallback and cold-load UX still require the real environment check.

A later isolated change to lazy-load this route component while preserving its auth guard is a reasonable candidate to measure. The guard/service and shared dependencies may remain eager, so neither falling below 500 kB nor improved runtime behavior is guaranteed. Assess emitted chunk graph, route entry, auth redirects, loading failure behavior and existing navigation tests before accepting such a change. No code splitting, bundler setting, warning threshold or unrelated performance refactor was performed here.

## 10. Fresh regression evidence

| Verification | PASS | FAIL |
|---|---:|---:|
| Summary backend domain/repository/routes | 133 | 0 |
| Drill-down backend | 146 | 0 |
| New CSV export | 52 | 0 |
| Existing five Export regression | 119 | 0 |
| Combined new/existing CSV Export run | 171 | 0 |
| Cash Out frontend service/mounted view | 134 | 0 |
| Existing five Reporting frontend suites | 276 | 0 |
| API/web auth/session suites | 22 | 0 |
| Navigation, shell, auth and Transaction Detail suites | 82 | 0 |
| New real MongoDB bounded operational smoke | 22 | 0 |
| Static production route/assets smoke | 1 | 0 |
| API regression | 2,878 | 0 |
| Frontend regression including mounted DOM helper | 1,696 | 0 |
| Workspace regression | 4,595 | 0 |

Counts overlap; do not add suites together. Workspace comprises API 2,878 + frontend Node 1,695 + mounted DOM 1 + shared money 21. Final runs have zero skips/cancellations. API/web/contracts builds all PASS. All 10 Phase-6E.5 JS/MJS runtime/test files passed fresh syntax checks; SFC/style compilation passed via frontend tests and the production build. The saved Phase 6E.5 integration's 33 PASS is prior accepted evidence, not included as a newly executed 6E.6 suite.

Reproducible repository checks, without a database setup:

```sh
node --test apps/api/test/cash-out-summary-domain.test.js apps/api/test/cash-out-summary-read-*.test.js
node --test apps/api/test/cash-out-summary-transactions*.test.js
node --test apps/api/test/cash-out-summary-export.test.js apps/api/test/report-export*.test.js
node --test apps/web/test/cash-out-summary-report*.test.js
node --test apps/web/test/cash-flow-report*.test.js apps/web/test/account-balance-report*.test.js apps/web/test/account-movement-report*.test.js apps/web/test/allocation-report*.test.js apps/web/test/allocation-movement-report*.test.js
node --test apps/api/test/auth*.test.js apps/web/test/auth*.test.js
node --test apps/web/test/transaction-detail*.test.js apps/web/test/application-shell.test.js apps/web/test/allocation-settings-view.test.js apps/web/test/auth*.test.js
npm run test --workspace=@zhr-finance/api
npm run test --workspace=@zhr-finance/web
npm test
npm run build --workspaces --if-present
```

The one-off real MongoDB smoke is retained privately in the owned evidence directory as `acceptance-harness.mjs`, run with Node's test runner and existing repository dependencies. It requires NODE_ENV=test, owner-only absolute `ZHR_REPORTING_TEST_CONFIG`, explicit pinned test URI, a new `zhr_p6e6_cash_out_test_<32 hex>` database and matching `ZHR_REPORTING_WRITE_APPROVAL`; it never adopts the recorded database for mutation. Its fixture generator is defined in section 3. Do not copy credentials into commands/docs or rerun the seed against an existing namespace. The static smoke is retained as `static-route-smoke.mjs` and closes its ephemeral server. Neither temporary harness changes application source or constitutes a new supported production service.

## 11. Evidence retention

Private ignored directory: `infra/m033b/.local/zhr_p6e6_cash_out_test_22a82ffc027ff351371def3328baf28f/`.

| Artifact | SHA-256 |
|---|---|
| acceptance-results.json | 2f38ec73ff32d6bc55758f294098c79a34acd8c9990ba62f2b640b2c9f3730d5 |
| acceptance-harness.mjs | d1d20264fc010a52b03e32316bfdb1cbb9c50105c1db6db72186f54b06856b3d |
| frontend-fixture.json (synthetic Summary/CSV result only) | 8179ed6171708de8911b3a4ef2bf5e6a4352e5c87ef8a251d51774827e5051a7 |
| verification-manifest.json | 5c6590892319f2dcd49d1ff20af8eaf4e070fd592cda7fb4b96f0218a169b2dd |

The manifest hashes all 14 committed Phase 6E.5 files, fresh verification logs and private smoke/static artifacts. Source and test content remained unchanged. Results record all 65 response statuses/timings, independent monetary checks, 21 fingerprints, command names and sampled resources. Original Phase 6E.5 evidence/hashes were not overwritten. No screenshots, credentials, deployment secrets, fixture database dumps or generated build assets are added to Git.

## 12. Acceptance matrix and closure recommendation

| Area | Classification | Evidence / remaining boundary |
|---|---|---|
| Financial correctness | PASS | Exact parent/LEAF/GROUP/count/share reconciliation, immutable ledger validation and fail-closed regressions in the controlled scope; not a global entitlement audit. |
| Summary/filter behavior | PASS | All/GROUP/LEAF/account/combined/empty API and mounted scenarios; exact authoritative mappings. |
| Transaction drill-down | PASS WITH LIMITATIONS | Complete real cursor traversal, mounted Next/Previous, original ID/link and existing Detail suites pass; actual browser transition/screen unverified. |
| CSV download | PASS WITH LIMITATIONS | Real backend bytes/schema/totals, frontend adapter and mounted cleanup/admission/error checks pass; browser/OS file-save completion unverified. |
| RBAC/session safety | PASS WITH LIMITATIONS | Real guards with synthetic actor/session adapters and fresh lifecycle tests pass; live identity persistence and browser login/logout not exercised. |
| Snapshot semantics | PASS | Fresh command-level readConcern verification and read-only fingerprints; accepted intervening-commit evidence and fresh mismatch UI tests; no cross-request snapshot promise. |
| Frontend functional behavior | PASS WITH LIMITATIONS | Fresh real-SFC headless tests and Mongo-backed parser/CSV adapter checks; static route/assets delivered; full browser/catalog application workflow unverified. |
| Visual usability | NOT VERIFIED | Browser access host unavailable. Manual desktop/mobile/keyboard checklist prepared; visual review PENDING; no genuine screenshots. |
| Operational smoke | PASS WITH LIMITATIONS | 600 posted expenses, 20/day, 1–3 synthetic users, 65 in-process HTTP requests, resource checks below warnings. No sustained/network/browser/load certification. |
| Production performance readiness | NOT VERIFIED | BLOCKED separately: unresolved prior load/memory acceptance, production index/load verification, full-history/materialization costs, slow clients and natural timeouts. |

No product correctness defect was reproduced in these checks; none was silently fixed. Open acceptance issues are actual visual usability, complete browser/catalog/Transaction Detail/download workflow, and the separate production performance gate. The existing bundle warning and possible future route lazy-loading are recorded, not resolved.

Recommendation: retain the passing functional evidence, complete the genuine screenshot/workflow checklist in an isolated full application environment, document and reproduce any discovered defect without widening scope, then seek visual/functional closure separately. Do **not** mark the whole feature fully accepted now, and do **not** relabel production performance readiness as PASS because the bounded smoke succeeded.

Repository state at completion of acceptance verification, before evidence finalization: only `docs/acceptance/cash-out-summary-final-acceptance.md` was untracked, with no tracked modifications or staged files. Branch/HEAD matched the baseline. Whitespace checks covered the new document. Evidence finalization may commit this document alone; it does not change the audited application baseline or close the pending visual/browser/performance gates. No push is authorized.


## Phase 6E.6V.1 workflow addendum — modal review pending

The preceding fixture, monetary, smoke, source hashes and test counts describe the original acceptance baseline a376218 and are retained as historical evidence. The present frontend UX task starts from `main` / `047b48a219ecd3f77caccd62dabe1a768894221b`. It changes the transaction presentation and request lifecycle only; backend/financial/API/CSV implementations remain unchanged. The 600-transaction MongoDB smoke and its private artifacts were not recreated for this UX change. Historical frontend hashes must not be represented as hashes of the modified modal implementation.

Current workflow supersedes the inline-detail instructions in sections 5 and 8: choose the Summary filters, then explicitly open View Transactions on a GROUP/LEAF or “Lihat transaksi scope ini”. A centered Transaksi Cash Out dialog displays that clicked scope (or the global root), the active month, backend totals and the existing 50-row cursor table. Row actions preserve month/account without changing the main root filter. Global filter changes close the dialog and invalidate its old data; they no longer open detail automatically. Modal closing preserves the main report filters and CSV scope.

Headless UI supplies focus trap/return, initial X focus, accessible title/description, Escape/outside-close, background inertness and scroll locking. Header/footer are stable within a 920px / 85vh responsive panel; body/table have separate safe scrolling. X and footer Tutup remain available while loading or on error. Closing, session reset or unmount aborts/invalidate detail work so late results cannot reopen the dialog. The exact detail DTO, identities, authoritative money/counts and separate-snapshot limitations remain unchanged.

The browser access host is still unavailable. **VISUAL = PENDING; BROWSER INTERACTIONS = NOT VERIFIED; OS DOWNLOAD COMPLETION = NOT VERIFIED; FULL FEATURE CLOSURE = PENDING; PRODUCTION PERFORMANCE = BLOCKED.** Real Headless components are mounted in jsdom tests, which establish accessibility/lifecycle semantics and do not establish visual geometry or a successful browser workflow.

Additional genuine screenshot/interaction targets, not captured files:

- `modal-group-desktop.png`: at 1440×900, open Nested/Material (whichever actually exists in the isolated fixture); confirm its real label/month, backend totals, all descendant LEAF rows, centered width, 85vh containment and fixed header/footer. Do not invent or rename categories.
- `modal-leaf-combined.png`: select a real account/month, open one LEAF row, verify the clicked ID rather than the global GROUP is requested. Close with X, Tutup and Escape; each should return keyboard focus to its original opener without changing filters.
- `modal-pagination.png`: navigate Next/Previous on a populated scope, verify first-page reset after close/reopen, stable controls during loading, complete backend totals and unchanged Transaction Detail targets. Keep all labels/IDs accessible at narrow widths.
- `modal-mobile-390x844.png` and `modal-mobile-360x800.png`: verify viewport fit, body vertical/table horizontal scrolling, readable amounts, reachable pagination/close and background scroll lock.
- `modal-keyboard-and-errors.png`: Tab/Shift+Tab stay inside the modal; no extra outer focus ring; Escape closes. Controlled delayed/error/empty responses must not show old rows. Filter/session changes close/cancel old modal data; late responses must not reappear. Main KPI/chart and CSV scope remain unchanged.

Do not replace the old screenshots with mock markup or erase the original financial evidence. Recheck the full genuine browser/catalog/Transaction Detail/download workflow after the modal visual review; this addendum does not close the outstanding acceptance gates.


Fresh verification on 2026-12-02 (Asia/Jakarta), baseline 047b48a: Cash Out Summary 152 PASS / 0 FAIL (88 service + 64 mounted view); existing Reporting frontend 276 PASS; router/session 57 PASS; existing CSV download suites 140 PASS; full frontend 1,714 PASS (1,713 Node + 1 mounted DOM helper); workspace 4,613 PASS (API 2,878 + frontend 1,714 + shared money 21). Suites overlap; all final failures/skips/cancellations are zero. Three changed JS files passed syntax checks; Vue SFC/scoped styles compile in tests and the production build. Web build PASS with existing large-chunk warning: 522.53 kB minified JS / 144.83 kB gzip; CSS 126.96 kB / 18.60 kB gzip. Whitespace checks PASS. Browser visual/interaction review remains PENDING. No database operations or backend/CSV-contract changes were made for this modal task.


Final modal review status (functional evidence only):

| Gate | Status |
|---|---|
| MODAL FUNCTIONAL | PASS |
| VISUAL INTERACTION | PENDING |
| BROWSER DOWNLOAD | Not newly verified |
| Production performance | BLOCKED separately |

The existing Vite application-chunk warning remains 522.53 kB. No screenshots or actual browser interaction evidence were captured, and this modal commit does not close the outstanding visual/browser acceptance gates.
