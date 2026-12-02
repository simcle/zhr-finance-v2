# Cash Out Summary frontend — Phase 6E.4

Implemented against main baseline `fe78865470cc70abbaaa15cd1f45645caca60543`. This is a read-only frontend for the committed [Summary and drill-down contracts](../api/cash-out-summary-reporting.md). The [approved financial definitions](../design/cash-out-summary-report.md) remain unchanged. Phase 6E.5 adds Summary CSV download through the existing Reporting export service, as documented below.

## Route and permissions

`/reports/cash-out-summary`, route name `cash-out-summary-report`, appears after the existing Reporting links. It uses the existing session restore and ADMIN/FINANCE Reporting guard. Anonymous navigation goes to Login with the intended redirect; VIEWER goes to Overview. The page also gates data requests/rendering by the authenticated role. Server authorization remains authoritative.

## Filters and metadata

- AppMonthPicker uses the current Asia/Jakarta month from the existing `currentWibMonth` utility. All controls retain the approved 40px height, 5px control radius and border-only focus.
- Allocation options use the authorized metadata-only `GET /api/v1/allocations/hierarchy`, through the existing hierarchy reader. All GROUP/LEAF statuses are retained, including INACTIVE and ARCHIVED. Summary metadata supplements available labels. Immediate-parent context and real ID suffixes distinguish duplicate names; no replacement categories are invented.
- Payment Accounts use the existing paginated account catalog with type/status ALL; no ACTIVE-only posting selector or balance endpoint is used. “Muat akun berikutnya” exposes later pages. Optional All choices are legitimate empty-value options and are omitted from HTTP queries.
- Catalog errors have contextual Retry actions. A catalog error does not invent zero financial data or erase an otherwise verified report. Missing labels fall back to full IDs. Selected account identity is retained when Refresh's first catalog page omits it; a missing report target surfaces a sanitized error rather than silently switching to an unfiltered report.

The Summary request sends only month and optional rootAllocationId/accountId. Detail sends the same logical financial filters plus limit/cursor. Catalog metadata and financial reports are separate requests and may have different observation times. Summary supplies the hierarchy names actually used in its displayed tree; catalog labels are convenience metadata, not an alternate source of financial totals or historical classification.

## Dashboard and financial presentation

Three KPI cards map directly to totalCashOut, uniqueTransactionCount and allocationEntryCount. The last two remain separately named even though the one-LEAF posting contract makes them equal. Physical and Allocation debits are not presented as two expenses.

The SVG donut uses only chartNodeIds supplied by the backend: disjoint root GROUPs for All, immediate children for a selected GROUP, or the selected LEAF. It does not plot ancestor and descendant values as additive slices. Every returned chart category remains available in the scrollable legend, with its exact Rupiah and backend shareOfFilteredTotalBps. Zero activity shows a compact empty state, not a fabricated slice or Other category. SVG title/description and the legend/table supply a text alternative.

The GROUP/LEAF table preserves backend order, totals, shares and status. Indentation and expand/collapse reuse the existing hierarchy display pattern. Deep levels remain accessible with explicit level text once visual indentation is capped. Collapsing is presentation-only: it never changes filters, sends API requests or changes the chart/KPI values. GROUP amounts are labeled as LEAF rollups, not additional expense. Historical months use current hierarchy metadata; Cash Out is a cash-outflow recap, not accrual-expense/profit classification.

Rupiah formatting reuses formatRupiah and accepts safe integers only. BigInt is used for response consistency validation and fixed-range SVG geometry, not for deriving replacement displayed financial metrics. The chart's cumulative angular positions are scaled to 1,000,000 geometry units before conversion to Number. API amounts and basis points remain unchanged; tiny slices can be visually negligible but their exact amounts remain in the legend/table. Rounded displayed percentages are never redistributed to force 100%.

## Transaction drill-down

Selecting a GROUP/LEAF filter loads that scope's Summary and first detail page. A table's View Transactions action loads details for that node without changing the Summary KPI scope. “Lihat transaksi scope ini” opens the current Summary scope, including All Allocations.

Detail rows consume exactly transactionId, transactionNo, type, status, postedAt, transactionAt, amount, accountId and allocationId. No additional response descriptions, account names or GROUP context are expected. Authorized catalog/Summary labels may be displayed separately, with full copyable payment Account and Allocation IDs always retained. Full transaction numbers remain in the DOM, title and accessible label while CSS keeps long numbers on one line. The Detail action links to the existing `financial-transaction-detail` route with the original transaction ID. Descriptions remain in Transaction Detail.

Page size is 50. Next uses the server nextCursor, Previous uses retained prior request cursors, and end-of-list follows hasMore. No offset paging, total-page count or financial summation of loaded pages is introduced. Complete scope totals in the detail response remain independent of its returned page.

Month/account changes preserve valid selected filters, cancel old report requests and reset detail pagination. Allocation changes choose the new GROUP/LEAF scope; clearing that filter closes the old detail panel. Refresh reloads Summary, both catalogs and an open detail scope once, resetting to its first page. Repeated refresh/start/next actions are guarded while busy.

Summary and detail display their own month, hierarchy revision, snapshot and cutoff. Different authoritative values are retained; a revision or same-scope totals difference produces a concise notice. Independent requests/pages are never described as a frozen snapshot. No client adjustment forces a later detail total to equal an older KPI.

## Request lifecycle and UI states

Summary/detail GETs use same-origin credentials, no-store, native AbortSignal cancellation and strict response allowlists. Separate generation counters, captured sessionEpoch, user ID, role and disposal checks reject late responses. The existing catalog clients keep their established transport contracts; their late completions are discarded through generation/session checks and the hierarchy reader's cooperative context.

Filter transitions clear old financial content before loading new data. Loading skeletons, successful zero results, absent labels, independent detail errors, integrity/invalid-response errors, unavailable scopes and network failures remain distinct. Raw backend/database messages are not shown. A current 401 clears state and invalidates the existing session; 403 clears financial/catalog data and displays denial. A stale response cannot invalidate a newer session. Unmount aborts report requests and prevents all pending completions from restoring state.

The page uses a centered 1100px maximum width, compact 8px panels, existing Slate/blue tokens, 40px controls and visible keyboard focus. Filters/chart/KPIs stack on narrow screens. Tables scroll horizontally when their readable full-ID columns require it. No global styles or shared-control contracts changed. No animation, chart dependency, posting control or CSV control was added.

## Verification

Verified on 2026-12-02 (Asia/Jakarta):

| Suite | PASS | FAIL |
|---|---:|---:|
| New Cash Out Summary frontend | 114 | 0 |
| Existing five Reporting frontend suites | 276 | 0 |
| Routing, shell, auth/session | 57 | 0 |
| AppMonthPicker / enterprise controls | 40 | 0 |
| Full frontend, including mounted DOM workflow | 1,676 | 0 |
| Workspace | 4,523 | 0 |

Counts overlap. Frontend comprises 1,675 Node-discovered tests plus the existing mounted-DOM regression. Workspace comprises 2,826 API, 1,675 frontend, 1 mounted-DOM and 21 contracts tests. Final runs had no skips/cancellations. The new tests compile/mount the real page using jsdom and controlled API/catalog adapters; shared controls retain their separately tested behavior. A database-free cross-layer test passes actual committed backend reader outputs and synthetic fixture DTOs through both backend public serializers and frontend parsers.

```sh
node --test apps/web/test/cash-out-summary-report*.test.js
node --test apps/web/test/cash-flow-report*.test.js apps/web/test/account-balance-report*.test.js apps/web/test/account-movement-report*.test.js apps/web/test/allocation-report*.test.js apps/web/test/allocation-movement-report*.test.js
node --test apps/web/test/application-shell.test.js apps/web/test/allocation-settings-view.test.js apps/web/test/auth.test.js apps/web/test/auth-guard.test.js
node --test apps/web/test/app-month-picker.test.js apps/web/test/enterprise-account-controls.test.js
npm test --workspace=@zhr-finance/web
npm test
npm run build --workspace=@zhr-finance/web
```

Production web build passed. Syntax checks, scoped SFC/style compilation and tracked/new-file whitespace checks passed. Tests/builds did not access a real financial database or start MongoDB fixtures.

### Final review: browser availability

**VISUAL REVIEW PENDING.** At final review on 2026-12-02, browser discovery returned “The browser access host is unavailable.” No actual browser screenshot or desktop/narrow-viewport rendering was inspected. The mounted DOM and scoped CSS regressions verify functional/structural behavior, not visual acceptance. Functional acceptance is PASS and may proceed independently under the final-commit instructions. CSV and production performance acceptance remain separate pending/blocked gates.

### Final review: Vite warning comparison

The baseline commit `fe78865470cc70abbaaa15cd1f45645caca60543` was archived into a temporary directory and built using the same installed Node/Vite/dependencies, with no dependency installation, database access or tracked-source changes. The reviewed implementation was compared with its verified production build:

| Build | JavaScript chunk, minified | Gzip | CSS | >500 kB warning |
|---|---:|---:|---:|---|
| Baseline | 490.80 kB | 136.39 kB | 116.48 kB | No |
| Phase 6E.4 | 520.34 kB | 144.25 kB | 125.08 kB | Yes |

The JavaScript increase is approximately 29.54 kB (6.0%), or 7.86 kB compressed. Both builds pass. The eagerly imported Cash Out page/service and route wiring add to the existing application chunk (1,901 to 1,904 transformed modules) and newly cross the default warning threshold. There are no manifest/lockfile or dependency changes. This is a local build-size comparison, not a runtime performance measurement or production certification. The warning remains documented; no speculative code-splitting, bundling configuration change or unrelated refactor is included in finalization.

## Remaining limitations

- Production reporting performance acceptance remains BLOCKED; this frontend does not certify database indexes, load, memory, natural timeouts or history capacity.
- Each report/page/catalog is a fresh request; no cross-request snapshot guarantee exists. Historical labels/hierarchy are current metadata, not posting-time snapshots.
- Labels may be absent or differ between metadata requests; full IDs and authoritative report values remain available. Catalog transport cancellation is cooperative, with late results discarded.
- Many donut categories can reuse palette colors; the complete labeled legend/table remains authoritative. Very small amounts may not form a visible slice, and rounded percentages need not sum to exactly 100%.
- Frontend visual acceptance and CSV remain pending. No backend, API, financial posting, hierarchy/policy mutation, dependency or index changes were made.

## Phase 6E.5 — Download CSV

A compact **Download CSV** button sits beside Refresh and uses the existing `report-export.js` workspace. It sends exactly the currently selected Summary month and optional Allocation/payment Account IDs to `/api/v1/reports/cash-out-summary/export.csv`. All choices omit empty IDs. Drill-down scope/cursor/page and tree collapse state are never forwarded; opening/collapsing transaction details does not cancel or alter a Summary export.

Download is available to authenticated ADMIN/FINANCE only after a valid matching Summary response, including a successful zero report. Loading, invalid filters, Summary failure, forbidden state and an already preparing export disable it. Export loading/errors remain independent of displayed financial data; export failure does not clear or replace valid KPIs with zero. The download is a fresh backend snapshot and can differ from the earlier displayed Summary; the button tooltip makes this explicit.

The authenticated same-origin GET retains no-store, redirect rejection, strict filter allowlist and native AbortSignal. Month, Allocation, Account, Refresh, session/user/role change and unmount cancel pending export work and reject late files. A repeated click while preparing is ignored. 401 invalidates the session and redirects to Login with this report's route; 403 disables export. Backend/network errors use the existing sanitized user messages.

CSV bytes are opaque backend data: the browser never aggregates transactions, recalculates policy shares or rebuilds CSV. It validates the CSV response/attachment, sanitizes the filename, creates a temporary hidden download link and Blob URL, then removes the link and revokes the URL, including save failures. Safe integer amounts, zero values, GROUP/LEAF distinctions and text protection remain the backend's responsibility. The three Summary metrics and nine drill-down row fields are unchanged.

Mounted page tests exercise filter forwarding, no pagination/collapse leakage, valid zero export, duplicate protection, all cancellation transitions, independent errors, role/session rejection and the real fetch → Blob → temporary link lifecycle with byte equality. Existing shared export regressions remain required. Visual review of the new control is **PENDING**; mounted DOM/CSS assertions are not a browser screenshot. No new dependency, frontend financial calculation or production-performance acceptance is introduced. See the [CSV backend schema, limits and verification](../api/cash-out-summary-reporting.md#phase-6e5--summary-csv-export).

Fresh Phase 6E.5 verification (2026-12-02): Cash Out frontend 134 PASS / 0 FAIL, including 46 mounted view cases; full frontend 1,696 PASS / 0 FAIL, including the existing mounted DOM helper. Full workspace 4,595 PASS / 0 FAIL; production builds and syntax passed. Web output is 521.74 kB minified JS / 144.46 kB gzip, retaining the pre-existing >500 kB warning. The initial concurrent run's existing timer-sensitive export cleanup assertion passed unchanged in the standalone frontend rerun and sequential workspace regression. No actual rendered browser visual acceptance is claimed.
