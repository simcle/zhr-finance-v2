# Global page spacing — Phase 6F.1

Baseline: `main`, `6c7fdf274015a32049292f46384932aa613e6ce0`; working tree was clean before implementation. Frontend outer-layout work only. Overview is the single reference; its component, global tokens, internal cards/controls and responsive grids are unchanged.

## Reference measurements from source

These are inspected CSS rules and default-font calculations, not browser screenshot measurements. Visual verification remains PENDING.

- [App.vue](../../apps/web/src/App.vue#L226) already supplies the page wrapper: `main.shell-content.p-5`. The shell supplies the only outer padding. Mobile uses existing Tailwind `p-5` (1.25rem, 20px at the application's default 16px root font); the existing desktop rule at min-width 768px uses `padding: var(--space-5)` explicitly.
- [main.css](../../apps/web/src/assets/main.css#L32) defines `--space-5: 20px`, `--sidebar-width: 255px`, and `--navbar-height: 59px`. Below 768px the sidebar width is zero; the shell's existing md sidebar/workspace behavior is preserved.
- [OverviewView.vue](../../apps/web/src/views/OverviewView.vue#L124) uses a grid with `gap: var(--space-5)` and `min-width: 0`. There is **no page max-width, outer margin or outer padding**. It fills the shell content width; 1100px is not the Overview standard.
- Overview's header uses flex wrapping, start alignment, space-between and a 16px internal gap. Subtitle `mt-1` is 4px, optional snapshot `mt-2` is 8px. Those are internal header rules, not an extra outer page gutter, and are unchanged.
- Overview's internal panel/grid breakpoints remain 640px and 1280px, with the small-toolbar branch up to 639px. Its internal card padding is 16px below 640px and 20px from 640px. No attempt is made to copy those values into every form/table/card.

At the default font and scroll position, an authenticated page's first content begins 20px inside the workspace on each horizontal side and 20px after the 59px topbar (79px before accounting for page-specific content such as a breadcrumb). Below 768px the left coordinate is 20px; from 768px it is 255+20=275px. Right gutter stays 20px. Main adds its existing bottom padding after the page; this does not force short content to fill the viewport.

Expected code-based content widths, for later screenshot comparison:

| Viewport width | Sidebar | Shell gutters | Available page width |
|---:|---:|---:|---:|
| 320 | 0 | 20 + 20 | 280 |
| 390 | 0 | 20 + 20 | 350 |
| 640 | 0 | 20 + 20 | 600 |
| 768 | 255 | 20 + 20 | 473 |
| 1024 | 255 | 20 + 20 | 729 |
| 1440 | 255 | 20 + 20 | 1145 |
| 1920 | 255 | 20 + 20 | 1625 |

User font settings and scrollbar dimensions can affect actual rendered coordinates; browser validation must record them. No new breakpoint or responsive gutter value was invented.

## Authoritative route/page inventory and previous differences

The [actual router](../../apps/web/src/router/index.js) registers **15 authenticated pages**, Login, and one catch-all redirect. All authenticated roots now receive `shell-page`. Every row below already had shell padding and zero additional root padding; the differences were page width/margin and grid section rhythm.

| Route | View / native root | Previous max-width and margin | Previous section rhythm | Responsive behavior / retained content |
|---|---|---|---|---|
| `/` | OverviewView / `section.overview` | Unbounded, no outer margin | Grid 20px | Reference; 640/1280 internal grids and small toolbar unchanged |
| `/accounts` | PhysicalAccountsView / `section.accounts-pilot` | Unbounded, no outer margin | `space-y-5`, 20px | Account toolbar 640px internal change; sibling AccountFormDialog is separate |
| `/transactions` | FinancialTransactionsView / `section.history-pilot` | Unbounded, no outer margin | `space-y-5`, 20px | Existing filter wrap/table scroll retained |
| `/transactions/:id` | FinancialTransactionDetailView / `section.detail-pilot` | Unbounded, no outer margin | `space-y-5`, 20px | Existing back-link row precedes heading; ledger tables keep their own scrolling |
| `/cash-in` | CashInView / `section.cash-in-pilot` | 1100px, centered auto margins | `space-y-5`, 20px | Existing 768px form/review layout retained |
| `/cash-out` | CashOutView / `section.cash-out-pilot` | 1100px, centered auto margins | `space-y-5`, 20px | Existing 768px form/balance/review layout retained |
| `/book-transfer` | BookTransferView / `section.book-transfer-pilot` | 1100px, centered auto margins | `space-y-5`, 20px | Existing 768px account/balance/review layout retained |
| `/reallocation` | ReallocationView / `section.reallocation-pilot` | 1100px, centered auto margins | `space-y-5`, 20px | Existing 768px allocation/balance/review layout retained |
| `/allocation-settings` | AllocationSettingsView / `div.allocation-settings-page` | 1100px scoped cap (over Tailwind max-w-6xl), mx-auto | `space-y-5`, 20px | Existing hierarchy/policy layouts and dialogs retained |
| `/reports/cash-flow` | CashFlowReportView / `section.cash-flow-page` | 1100px, centered auto margins | Grid 16px | Existing 767px report rules retained |
| `/reports/account-balances` | AccountBalanceReportView / `section.account-balance-page` | 1100px, centered auto margins | Grid 16px | Existing 767px controls/KPI rules and table scroll retained |
| `/reports/account-movements` | AccountMovementReportView / `section.account-movement-page` | 1100px, centered auto margins | Grid 16px | Existing 767px filter/KPI rules and cursor/table behavior retained |
| `/reports/allocation-balances` | AllocationBalanceReportView / `section.allocation-report-page` | 1100px, centered auto margins | Grid 16px | Existing 767px tree/KPI rules and collapse behavior retained |
| `/reports/allocation-movements` | AllocationMovementReportView / `section.allocation-movement-page` | 1100px, centered auto margins | Grid 16px | Existing 767px filter/KPI rules and cursor/table behavior retained |
| `/reports/cash-out-summary` | CashOutSummaryReportView / `section.cash-out-summary-page` | 1100px, centered auto margins | Grid 16px | Existing 767px report rules; real teleported transaction modal remains independent |

Width/centering was previously inconsistent on eleven pages: the four posting forms, Allocation Settings and six reports. The six reports additionally used a 16px page-section gap rather than Overview's 20px. At typical default-font desktop widths above 1395px, the old 1100px cap introduced extra horizontal offsets; below that available width it did not constrain the page. Overview, Physical Accounts, Transaction History and Transaction Detail already had the reference width/rhythm.

`/login` is unauthenticated and intentionally keeps its own centered login layout outside the shell. `/:pathMatch(.*)*` redirects to Overview; it is not an additional page. No nonexistent route or category was added.

## Shared ownership and implementation

Use the existing App shell (option 1), not a new container component or wrapper. The authenticated RouterView forwards a layout class to its existing view root:

```vue
<main class="shell-content p-5">
    <!-- existing logout error, if any -->
    <RouterView class="shell-page" />
</main>
```

The only new page-layout CSS is in App's scoped stylesheet:

```css
.shell-content > :deep(.shell-page) {
    width: 100%;
    max-width: none;
    min-width: 0;
    margin: 0;
    padding: 0;
    row-gap: var(--space-5);
}
```

It compiles to a scoped `.shell-content[data-v-…] > .shell-page` direct-child selector. Its specificity wins over a view's single-class scoped width fallback and normal Tailwind max-width/margin utilities, independently of CSS asset order. Local 1100px declarations remain standalone-view fallbacks; they do not own authenticated application width. Do not add per-view outer padding or !important/inline dimensions to compete with the shell.

Root block/grid flow is preserved. Block views retain their existing `space-y-5` margins. Grid views take a 20px row gap. The rule does not introduce grid display or stack a new grid gap on top of space-y margins, and it does not reset children's margins/padding. Header-to-next-block spacing therefore follows the existing 20px Overview section rhythm without normalizing internal card/form/filter grids.

Physical Accounts is a Vue fragment: its section and AccountFormDialog are sibling top-level components. It explicitly opts out of automatic attribute fallthrough and binds `$attrs` to the existing page section only. This makes RouterView's class reach the page and avoids passing page layout ownership to its dialog. No wrapper, account field, handler, permission or request contract is changed.

OverviewView.vue and main.css are byte-for-byte unchanged. App's original shell padding, sidebar/topbar dimensions, logout handling and unauthenticated RouterView are unchanged. This work changes outer page dimensions only, not financial formatting/calculations, request parameters, authentication or navigation.

## Overlay, scrolling and intentional exceptions

- The shared rule targets one direct routed root. It has no descendant wildcard, overflow, positioning, height, font, border or control rules.
- Headless dialogs/backdrops, teleported content, dropdowns, tooltips and notifications never receive the routed `shell-page` class. Non-teleported dropdown descendants also fail the direct-child selector. The existing App logout notice is a sibling without this class and keeps its own spacing.
- Cash Out's transaction modal keeps its approved 920px / 85vh panel, body/table scroll regions, focus trap/return, Escape/X/Tutup behavior and scroll locking. A real mounted-Headless regression checks that the modal is outside the shell owner while the page is inside it.
- Scroll wrappers around tables/ledgers retain overflow-x:auto and their existing minimum readable widths. No global overflow:hidden is added to mask clipping.
- Posting form/review columns, filter labels, input widths, balance panels, cards, KPI/chart grids, pagination and CSV actions retain their existing internal styles. Different internal padding/radii are deliberately not standardized by this outer-spacing task.
- Transaction Detail retains its existing breadcrumb/back-link row before the heading. Its first content starts at the reference gutter; the heading is naturally lower because of actual navigation content, not duplicate outer padding. Optional alerts/loading/status rows likewise retain their content-dependent height.
- Inner form/control widths and standalone dialog widths remain page/component responsibilities. This change removes an outer page cap; it does not make every internal element identical.

## Verification methodology

`page-layout.test.js` compiles the real App and all registered Vue pages/child components, executes the actual route declarations with memory history, and SSR-renders each authenticated route using a synthetic initialized ADMIN store. It verifies one directly owned root, exact router coverage, Login exclusion, catch-all redirect, reference token/rhythm rules, safe selector scope and SFC/style compilation. The three pages with immediate read watchers receive controlled empty/404 GET responses through a test fetch adapter; no real HTTP/database request or financial write occurs. SSR validates rendering/ownership, not pixel geometry.

Existing shell tests verify class forwarding, role-specific navigation and logout behavior. The mounted Cash Out tests use real Headless Dialog behavior and verify the portal is outside the page ownership boundary. Existing Reporting, CSV, Overview, account-control, router/session, full frontend and workspace regressions are required; they remain the evidence for page-specific functionality.

### Fresh verification results — 2 December 2026

| Check | Result |
|---|---:|
| Layout + application shell + Overview + account controls | 69 PASS / 0 FAIL |
| Cash Out Summary service/view suites | 153 PASS / 0 FAIL |
| Other five Reporting service/view suites | 276 PASS / 0 FAIL |
| Auth/route guards + Allocation Settings view | 36 PASS / 0 FAIL |
| CSV download service/view suites | 140 PASS / 0 FAIL |
| Frontend regression | 1,735 PASS / 0 FAIL |
| Workspace regression | 4,634 PASS / 0 FAIL |
| Web production build | PASS |
| Changed JavaScript test syntax | PASS |
| Tracked and new-file whitespace checks | PASS |

The focused groups overlap the regressions; these are suite execution counts, not additive unique test cases. Frontend comprises 1,734 Node tests plus the existing mounted DOM regression. Workspace comprises 2,878 API + 1,734 frontend Node + 1 mounted DOM + 21 contracts tests. No tests were skipped or cancelled. The new layout file contributes 19 tests; the shell and Cash Out view suites each add one.

Reproduction commands from the repository root:

```sh
node --test apps/web/test/page-layout.test.js apps/web/test/application-shell.test.js apps/web/test/enterprise-account-controls.test.js apps/web/test/dashboard-view.test.js
node --test apps/web/test/cash-out-summary-report*.test.js
node --test apps/web/test/cash-flow-report*.test.js apps/web/test/account-balance-report*.test.js apps/web/test/account-movement-report*.test.js apps/web/test/allocation-report*.test.js apps/web/test/allocation-movement-report*.test.js
node --test apps/web/test/auth*.test.js apps/web/test/allocation-settings-view.test.js
node --test apps/web/test/report-export*.test.js
npm run test --workspace=@zhr-finance/web
npm test
npm run build --workspace=@zhr-finance/web
node --check apps/web/test/page-layout.test.js
node --check apps/web/test/application-shell.test.js
node --check apps/web/test/cash-out-summary-report-view.test.js
git diff --check
```

New untracked files were also checked individually with `git diff --no-index --check /dev/null <file>`; plain `git diff --check` does not include untracked files.

Vite built 1,904 modules: CSS 127.09 kB (18.64 kB gzip), application JavaScript 522.59 kB (144.88 kB gzip). Its existing over-500 kB application-chunk warning remains; chunk splitting is outside this spacing task. This build verifies compilation, not viewport geometry.

Final implementation inventory: App.vue, PhysicalAccountsView.vue, application-shell.test.js, cash-out-summary-report-view.test.js, new page-layout.test.js and this document. Main remains at the baseline commit with four modified and two untracked files, nothing staged. No commit or push was made.

## Visual verification — PENDING

Browser discovery returned no supported browser tabs and `The browser access host is unavailable`. No genuine screenshot or viewport rendering was captured. Do not infer visual PASS from SSR, CSS compilation or jsdom.

When browser access returns, use the isolated synthetic application setup and compare Overview against **every authenticated route in the inventory** at identical zoom/font/scroll position:

1. Capture Overview at 390px, 640px, 768px, 1024px, 1440px and 1920px widths; record scrollbar and font settings. Include 320px for the smallest supported body width.
2. For each route, compare outer title/subtitle/action/filter/first-card/table-chart left and right edges with Overview. Check first-content top and final-content bottom gutters; account for the existing Transaction Detail back-link and actual status rows.
3. At tablet widths, inspect controls wrapping beside the unchanged 255px sidebar; at mobile widths inspect single-column layouts and horizontal table scroll. Check there is no whole-page overflow, clipped labels, doubled gutters or added scrollbar masking.
4. Open the real Cash Out transaction modal: verify viewport centering, 920px / 85vh limits, body/table scrolling, footer reachability, focus return and background scroll locking. Also inspect Account/Allocation dialogs and picker/select overlays for accidental main-page spacing.
5. Exercise pagination, filter changes, Transaction Detail links and CSV download in the same synthetic session. Record actual desktop/mobile screenshots and defects; do not create real financial data to populate them.

Visual verification and the pre-existing production reporting performance gate remain separate from this frontend spacing change. No dependency, benchmark, index, database, backend or CSV implementation work is included. Nothing is staged, committed or pushed by this task.
