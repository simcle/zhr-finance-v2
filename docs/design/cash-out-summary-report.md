# Phase 6E.1 — Cash Out Summary domain audit and report design

Baseline inspected: `main`, `b88228746907a80345f0532919b5e270e6be0d40`; working tree clean at audit start. Audit date: 2026-12-02, Asia/Jakarta.

This is a source-based audit and proposed design. No database was accessed, report executed, financial fixture created, dependency installed, or application implementation changed. Section 14 lists the inspected files. All new routes, fields, limits and implementation files below are proposals, not existing public contracts.

## 1. Recommendation and decision boundaries

Build **Cash Out Summary** using existing Allocation identities and the current validated GROUP/LEAF hierarchy. Do not create expense categories. Material, Operasional and Marketing are business examples, not names proven to exist in a database or categories to seed.

Recommended first version:

- Monthly **POSTED CASH_OUT**, using **postedAt in Asia/Jakarta**, matching current Reporting conventions.
- Sum each validated Cash Out once. Validate its persisted Physical Account debit and Allocation LEAF debit; these are two representations of the same money.
- Group by current Allocation IDs/relationships and label metadata as **current**, not posting-time hierarchy.
- Allow all recognized Allocation statuses and ACTIVE/INACTIVE payment accounts on reads.
- Backend-derived totals, ancestor rollups, counts and expense percentages; no financial summation of paginated frontend rows.
- One read snapshot per response; separate summary, drill-down, export and catalog requests can differ.

| Capability | Assessment |
|---|---|
| Monthly posted Cash Out by current GROUP/LEAF | REQUIRES BACKEND; data relationships exist |
| Optional payment-account filter | REQUIRES BACKEND; parent transaction stores accountId |
| Transaction detail navigation | Existing detail route reusable |
| Historical amounts / stored per-entry transitions | Persisted; validate before reporting |
| Posting-time Allocation names, paths and hierarchy revision | NOT reliably supported for Cash Out by the audited contract |
| Accrual expenses, profit, tax, supplier or invoice classification | Not established by these contracts; outside this report |
| Production performance acceptance | Still BLOCKED by Phase 6D.2C; this audit does not supersede it |

Design decisions requiring acceptance before implementation are the postedAt basis, current-hierarchy interpretation, filtered-total percentage denominator, integrity scope in section 7, and operational budgets. Effective-date or historical-hierarchy reporting must not be silently substituted.

## 2. Confirmed authoritative model and posting relationship

The posting command accepts accountId, allocationId, positive safe-integer amount, transactionAt, idempotencyKey and optional description. It does not accept a policy choice, stored balances or client-generated ledger transitions. [Posting domain](../../apps/api/src/modules/transactions/cash-out-posting-domain.js#L110).

| Persisted collection | Relevant established fields | Role in the report |
|---|---|---|
| financial_transactions | _id, transactionNo, type, status, accountId, allocationId, amount, transactionAt, description, postedAt | Canonical transaction identity, monthly posted amount, payment account and selected LEAF |
| physical_account_ledgers | _id, transactionId, accountId, entryNo, sequence, direction, amount, balanceBefore, balanceAfter, createdAt | Validate exactly one matching physical OUT debit; never add it as another expense |
| allocation_ledgers | _id, transactionId, allocationId, transactionType, entryNo, sequence, direction, amount, balanceBefore, balanceAfter, createdAt | Persisted LEAF expense attribution and transition validation |
| allocations | _id, parentId, nodeKind, name, description, status, version, hierarchyVersion, createdAt, updatedAt | Current category identities, hierarchy and labels; not a transaction-time snapshot |
| allocation_hierarchy_control | _id=GLOBAL, revision, fenceVersion | Same-snapshot current hierarchy revision; do not expose the internal fence version |
| physical_accounts | _id, code, name, type, status | Current payment-account identity and filter labels |
| allocation_policy_versions | _id, version, name, entries, createdAt | Not a source for Cash Out amounts or hierarchy attribution |

Cash Out storage is explicit in [createPostedCashOut](../../apps/api/src/modules/transactions/financial-transaction-repository.js#L332): status POSTED, one accountId, one allocationId, amount, separate transactionAt and server-generated postedAt. There is no Cash Out policyId, policyVersion, hierarchy revision, ancestor path or historical Allocation name on this record.

```mermaid
flowchart LR
  T[POSTED CASH_OUT transaction] --> P[One Physical Account OUT debit]
  T --> L[One Allocation LEAF OUT debit]
  L --> G[Immediate GROUP]
  G --> A[Ancestor GROUPs]
```

Both debits and both ledger appends occur in one posting transaction with primary snapshot reads and majority writes. A hierarchy fence protects posting eligibility. The same persisted transaction is returned on valid idempotent replay; it is not another Cash Out. See [service transaction options](../../apps/api/src/modules/transactions/cash-out-posting-service.js#L54), [posting writes](../../apps/api/src/modules/transactions/cash-out-posting-service.js#L281), and [posting plan](../../apps/api/src/modules/transactions/cash-out-posting-domain.js#L233).

For every valid Cash Out, the established relationship is:

`transaction.amount = physical OUT amount = allocation OUT amount`, with entryNo 1 in each separate ledger collection. The Allocation entry also has transactionType CASH_OUT. Sequence and before/after balances are persisted. Unique indexes cover account/allocation sequence and transactionId+entryNo **within each ledger**, not a global proof that every transaction has exactly the required entries. Reads must still check cardinality and ownership. See [physical ledger](../../apps/api/src/modules/ledger/ledger-repository.js#L56) and [Allocation ledger](../../apps/api/src/modules/allocations/allocation-ledger-repository.js#L129).

The repositories expose append/create rather than update/delete for these records. That application convention is not a claim of tamper-proof storage or an independent database immutability constraint.

## 3. Financial definitions and arithmetic

Confirmed classification: CASH_OUT is an external cash outflow in [Cash Flow Reporting](../../apps/api/src/modules/reports/cash-flow-read-repository.js#L46). The code does not establish whether every outflow is an accrual expense: inventory, capital expenditure, loan principal, tax or refunds are not separate classifications here. Product wording should say **Total Cash Out** / **Rekap pengeluaran kas**, not accounting expense/profit certification.

Proposed reporting set: valid transactions with type CASH_OUT, status POSTED and postedAt in `[periodStart, min(periodEndExclusive, cutoffExclusive))`, intersected with the requested Allocation subtree and optional accountId after required integrity validation. CASH_IN, BOOK_TRANSFER, ALLOCATION_REALLOCATION and all non-POSTED parents contribute no amount or transaction count. VOIDED exists in the status enum; the audit does not infer a reversal/refund workflow from that enum. Draft UI state is not a posted transaction.

Three distinct metrics must be retained:

| Metric | Definition |
|---|---|
| totalCashOut | Sum of canonical transaction amounts once per validated transaction ID in filtered scope |
| uniqueTransactionCount | Number of distinct canonical Cash Out transaction IDs in that scope |
| allocationEntryCount | Number of validated CASH_OUT Allocation OUT entries in that scope |

Under today's one-LEAF-per-Cash-Out contract, the last two counts must be equal. They remain separately named so transactions are never confused with ledger rows. A duplicate or future multi-LEAF Cash Out is invalid under this design, not silently accepted by summing extra entries. Do not count the physical and Allocation entry as two transactions.

Use BigInt for monetary/count accumulation, comparisons, rollups and percentage arithmetic. Persisted amounts and transitions must satisfy existing positive/non-negative safe-integer domains. Before serializing a JSON number or typed CSV integer, require the complete value to fit Number.MAX_SAFE_INTEGER; overflow fails closed, with no partial totals. Cash Flow's Decimal128 aggregation is useful precedent, but it does not make Decimal128/string/fractional values valid Cash Out ledger values: posting/movement validators use safe integer numbers. Do not silently coerce unsupported storage shapes. [Allocation movement validation](../../apps/api/src/modules/reports/allocation-movement-read-repository.js#L94), [physical movement validation](../../apps/api/src/modules/reports/account-movement-read-repository.js#L48).

## 4. GROUP/LEAF rollup and historical interpretation

Verified hierarchy rules:

- Root nodes are GROUPs with parentId null. A standalone root LEAF is unsupported.
- GROUP may contain GROUP or LEAF children; every non-root parent must resolve to a real GROUP.
- LEAF has no children. Duplicate IDs, cycles, disconnected nodes and unknown/wrong-kind parents are invalid.
- Reads recognize ACTIVE, INACTIVE and ARCHIVED nodes. Posting-time ACTIVE restrictions must not hide historical activity after a node becomes non-ACTIVE.
- The audited public create operation fixes nodeKind and parentId. Metadata update permits name/description only, not reparenting or kind changes. Arbitrary supported depth is not fixed at two levels.

Sources: [domain fields and parent rules](../../apps/api/src/modules/allocations/allocation-domain.js#L13), [hierarchy assembly](../../apps/api/src/modules/allocations/allocation-repository.js#L268), [structural/status validation](../../apps/api/src/modules/allocations/allocation-balance-domain.js#L268), [metadata update](../../apps/api/src/modules/allocations/allocation-repository.js#L359).

Proposed rollup: initialize one accumulator per valid LEAF, add each eligible transaction once to its referenced LEAF, then process the validated tree iteratively in reverse traversal order. Each GROUP sums its **immediate children** once. Global/filtered total is the sum of unique eligible LEAF amounts, never the sum of all GROUP and LEAF rows. GROUP counts are subtree distinct transactions; because each transaction belongs to one LEAF, sibling counts are disjoint. Reconcile total with root rollups and with LEAF totals independently. Multiple roots remain separate existing GROUPs.

A rootAllocationId filter includes that GROUP and all descendants, or just that LEAF. Validate the global hierarchy before selecting a subtree; corrupt unrelated hierarchy must not be hidden by a valid-looking subtree. Preserve the real parent ID of a selected subtree root, with a validated ancestor breadcrumb. Compute depth relative to returned scope; ancestor breadcrumb is context, not additional additive rows. Use deterministic preorder, siblings by binary name then unique Allocation ID; duplicate names never merge IDs. Do not recurse on untrusted depth or construct unbounded repeated full paths.

Historical limitation: the current APIs do not reparent nodes, but renames are allowed and new nodes can appear. Stored/read statuses include non-ACTIVE values, although these create/edit commands do not provide status-transition operations. Neither current revision nor metadata timestamps reconstruct a complete posting-time hierarchy. Metadata audit records contain before/after name/description, not a Cash Out-bound hierarchy snapshot. Immutable policy entries contain a version's hierarchy/names, but Cash Out has no link to the applicable version. Selecting the current policy, or guessing the latest version before postedAt, would fabricate attribution.

Therefore return `metadataBasis: "current"`, `hierarchyBasis: "current"` and current hierarchyRevision. Historical month amounts remain persisted amounts; labels/paths are current. Missing referenced metadata must fail closed rather than create an Other/Unknown category or drop the expense. Posting-time hierarchy/name reporting would require a separately approved, versioned historical contract and migration/backfill strategy; it is not part of this report. [Policy snapshot creation](../../apps/api/src/modules/allocations/allocation-policy-repository.js#L192).

## 5. Proposed JSON endpoints and filters

| Proposed endpoint | Query | Purpose |
|---|---|---|
| GET /api/v1/reports/cash-out-summary | required month; optional rootAllocationId, accountId | Complete bounded summary hierarchy, counts, totals, chart frontier |
| GET /api/v1/reports/cash-out-summary/transactions | same filters; optional limit, cursor | Cursor-paginated Cash Out transactions for GROUP/LEAF drill-down |
| GET /api/v1/reports/cash-out-summary/export.csv | same summary filters only | Complete bounded summary export; never frontend page summation |

Reuse existing cookie authentication and ADMIN/FINANCE Reporting authorization. VIEWER 403, anonymous/expired/revoked session 401, Cache-Control no-store on every route/error. Existing transaction detail VIEWER access is unchanged; it must not broaden this new report. [Reporting guards](../../apps/api/src/modules/reports/allocation-movement-read-routes.js#L59), [auth/session guards](../../apps/api/src/modules/auth/auth-guards.js#L30).

Filters are conjunctive. Omitted Allocation means All Allocations; omitted account means All Payment Accounts. Accept one real GROUP or LEAF ID, not an array, name match or invented category ID. accountId maps to Cash Out parent accountId; all BANK/CASH/MARKETPLACE types and ACTIVE/INACTIVE accounts are eligible for historical reads. Current metadata is validated inside the report snapshot. Well-formed unknown requested entity returns 404; a transaction referencing absent/corrupt metadata returns a sanitized data-integrity error, not 404/zero.

Reuse parseCashFlowQuery for month semantics by passing only `{month}` after validating the new route allowlist. YYYY-MM is required, supported 1000-01 through 9998-12; first WIB instant inclusive, next month's first instant exclusive. postedAt, transactionAt and ledger createdAt are separate: transactionAt can be shown in details but does not determine this report period. Future periods naturally have zero qualifying rows; do not invent a new temporal restriction. [Period parser](../../apps/api/src/modules/dashboard/dashboard-read-repository.js#L17).

Reject unsupported keys, malformed ObjectIds, duplicate query values/arrays, invalid months and cursor scope mismatches with 400 VALIDATION_ERROR. Empty-string UI All choices are omitted from the HTTP query; they are legitimate All selector choices, not synthetic placeholder options for a required ID.

New JSON error proposal: 500 CASH_OUT_SUMMARY_DATA_INVALID for corrupt referenced data/overflow; 503 CASH_OUT_SUMMARY_TOO_LARGE for a deliberate read/output cap; 500 INTERNAL_ERROR for unexpected driver faults. Reuse the `{error:{code,message,requestId}}` pattern and sanitized messages. No internal query, record dump, requestHash, actor/session, idempotency key, guard version or fenceVersion enters the public DTO.

## 6. Proposed response DTOs and percentage rules

Summary shape (schema notation, not an observed report):

```text
{
  month, timezone: "Asia/Jakarta", dateBasis: "postedAt", status: "POSTED",
  periodStart, periodEndExclusive, cutoffExclusive, snapshotAt,
  metadataBasis: "current", hierarchyBasis: "current", hierarchyRevision,
  appliedFilters: {rootAllocationId: ID|null, accountId: ID|null},
  scope: {
    kind: "ALL"|"SUBTREE", rootAllocationId: ID|null,
    ancestorPath: [{allocationId, name, nodeKind: "GROUP", status}]
  },
  paymentAccount: {accountId, code, name, type, status}|null,
  totals: {totalCashOut, uniqueTransactionCount, allocationEntryCount},
  nodes: [
    {
      allocationId, parentId: ID|null, name, nodeKind: "GROUP"|"LEAF", status,
      depth, totalCashOut, uniqueTransactionCount, allocationEntryCount,
      shareOfFilteredTotalBps: integer|null
    }
  ],
  chartNodeIds: [ID]
}
```

All IDs are canonical 24-hex strings, dates canonical UTC ISO strings and money/counts non-negative safe integers. hierarchyRevision is a safe counter, not a reusable snapshot token. `nodes` covers the complete selected hierarchy including zero-activity nodes, in deterministic preorder; its GROUP monetary values are non-additive rollups. With a valid empty hierarchy and no referenced Cash Out, nodes/chartNodeIds are empty. With existing nodes but no Cash Out, amounts/counts are zero, percentages null, chart empty. Empty is 200, not an unavailable/error placeholder.

Percentage denominator is **totalCashOut after both filters**, not an all-company month total or a sibling policy share. For positive denominator T and node amount A, proposed rounded display basis points are `(A * 10000n + T / 2n) / T`, with exact integers. Divide the resulting basis points by 100 for display using string formatting; zero denominator returns null and UI “—”. These are expense-share percentages, unrelated to persisted Allocation Policy basisPoints. Rounded disjoint percentages can sum to 99.99% or 100.01%; disclose rounding and never redistribute money or shares to force 100%.

Chart frontier must be non-overlapping: all roots for ALL, immediate children for a GROUP subtree, selected LEAF for a LEAF subtree. Exclude zero-amount entries from the chart; retain them in the hierarchy. Each frontier's amounts must reconcile to the filtered total. Never plot a parent and its descendants together as additive categories. chartNodeIds are supplied/validated by the backend, with no hidden synthetic Other category.

Transaction drill-down DTO:

```text
{
  month, timezone, dateBasis, status, periodStart, periodEndExclusive,
  cutoffExclusive, snapshotAt, metadataBasis, hierarchyBasis, hierarchyRevision,
  appliedFilters: {rootAllocationId, accountId},
  totals: {totalCashOut, uniqueTransactionCount, allocationEntryCount},
  rows: [{
    transactionId, transactionNo, type: "CASH_OUT", status: "POSTED",
    postedAt, transactionAt, amount, accountId, allocationId
  }],
  pagination: {limit, hasMore, nextCursor: string|null}
}
```

Rows retain exact IDs and full transaction number. The summary/current catalogs provide labels; if a drill-down is rendered independently of a matching hierarchy revision, fetch/validate current metadata or refresh the summary rather than fabricate a path. The transaction detail route supplies optional description and full ledgers. Before/after balances, if later added to the drill-down, must be separately named physical/allocation ledger context, never opening/closing balances. Do not add them to the initial summary DTO unnecessarily.

Public serializers must construct every object explicitly, validate reconciliation and reject additional injected repository fields. The frontend may validate consistency defensively with BigInt, as existing services do, but all displayed financial metrics originate from the backend.

## 7. Proposed query and integrity strategy

Use one primary readConcern snapshot transaction for each summary or drill-down response, including hierarchy revision, current metadata, history probes, monthly parents and both ledger collections. Reuse reportSnapshot, but share the session directly with queries; do not call other public HTTP reports or repository read methods that start independent snapshots. Capture cutoff once outside any retryable transaction callback. Reset callback-local accumulators/caches on retry. snapshotAt is server observation metadata, not the MongoDB cluster timestamp or an exact commit-freeze token. [Snapshot helper](../../apps/api/src/modules/reports/report-export-budget.js#L89).

Proposed execution:

1. Read bounded global hierarchy/control, preserve raw IDs/cardinality, validate names/kinds/statuses and every ancestor edge, including cycle/disconnection checks. Validate before subtree selection. Structural validation can reuse domain rules without reading current balance guards or calculating balances. Do not initialize guards or acquire a write fence.
2. Resolve requested subtree and payment account in the same snapshot. Build a bounded node index and validated preorder/postorder. Fetch payment-account metadata as needed, retaining duplicates/malformed owners as errors rather than silently overwriting/dropping them.
3. Stream the **whole month's POSTED Cash Out parent set** from financial_transactions, bounded by postedAt/cutoff. Validate each parent before applying optional account/subtree monetary filters, so an invalid monthly Cash Out cannot be hidden by filter pushdown. Retain no array of all transactions. Proposed JSON and export work caps must reject excess, not truncate.
4. Join both ledger collections by transactionId with a sentinel limit of 2 per collection: Cash Out requires exactly 1, and the second row proves corruption. Do not match selected owner/direction before detecting extra entries, or duplicates/other-owner rows may disappear. Assert parent/ledger IDs, OUT direction, entryNo 1, Allocation transactionType CASH_OUT, equal positive amounts, positive safe sequence and exact non-negative before/after transitions. Sequence 1 must start at zero where required by existing validators.
5. Resolve the parent allocation as a LEAF in the global valid tree and the payment account as a valid existing account. Accept non-ACTIVE current metadata; ACTIVE modeling in a pure persisted-transition validator represents posting-time eligibility, not a current read filter.
6. Preserve historical read-side validation independently of monthly aggregation: batched selected-LEAF history validation and selected-account identity probes must not be narrowed by month/page before validation. Reuse Allocation Movement classification rules for persisted Cash In/Out/Reallocation transitions, paired Reallocation entries and both counterpart parents; excluded movement types still add no expense. No current-policy entitlement recalculation or full historical balance reconstruction is claimed.
7. Parent-first monthly joins detect missing mandatory debits. Reverse Cash Out ledger identity/owner probes are also required: an orphan parent has no usable postedAt and cannot be made valid by a month filter. Proposed scope is a global CASH_OUT Allocation-ledger identity/owner probe (including unknown owners), plus physical-ledger identity probes for the accounts involved in monthly Cash Out or explicitly selected account. Existing all-history relationship checks must fail on invalid witnesses. These are integrity probes, not expense sums; report the scope rather than claiming a global physical-ledger audit. For ALL Allocation scope, selected-LEAF validation covers all known LEAFs, not only those with monthly activity. A scoped report still performs global hierarchy and monthly Cash Out validation, but is not a global audit of unrelated Cash In/Reallocation histories.
8. Only validated selected transactions increment each LEAF and the distinct-transaction metrics. Stream with deterministic parent order; reject duplicate transaction envelopes instead of deduplicating them silently. Roll up the tree once, reconcile total/count identities and chart frontier, serialize safe numbers only after overflow checks. Detail pagination retains limit+1 output rows but never limits monthly totals or required validation.

This scope intentionally distinguishes a valid reporting set from a global accounting reconciliation. Existing Allocation Movement validates each persisted transition and related-entry cardinality across selected history; it does not prove every Cash In entitlement or reconstruct all monthly balances. Do not replace that behavior with an unverified sequence-chain or current-guard reconciliation rule. See [history pipeline and mandatory-entry probe](../../apps/api/src/modules/reports/allocation-movement-read-repository.js#L40), [build/validation ordering](../../apps/api/src/modules/reports/allocation-movement-read-repository.js#L134), [physical identity probe](../../apps/api/src/modules/reports/account-movement-read-repository.js#L41).

Integrity coverage and bounded execution need implementation proof. Parent-first joins alone are insufficient: they miss orphan ledgers. Ledger-first aggregation alone is insufficient: it misses a parent whose debit is absent. Plain inner joins, permissive unwind, per-LEAF paginated HTTP requests and summing separate report responses are rejected designs.

### Work budgets and indexes

Do not materialize global transactions/history or unbounded joined ledger arrays. Use streaming, small batches, bounded node maps, request-local caches and close cursors/sessions on every path. Implement batched history/probe queries, not one independent HTTP/report snapshot per LEAF. Check raw row/byte budgets before application retention; use cap+1 detection and fail the whole response. Counting output rows alone does not bound lookup fanout, server scan work or memory.

Existing declared indexes include financial postedAt/_id, ledger transactionId/entryNo, account/Allocation sequence, Allocation parentId/name/_id and account code/type/status. They are declared, not verified against a production deployment by this audit. They may support month scans and joins, but a new month/type/group report is not proven efficient. Global hierarchy/probes and selected histories remain work even for a small page or subtree.

Proposal: retain maxTimeMS 5000 and allowDiskUse false; use explicit finite JSON input/history/node/output-byte budgets rather than inherit the unbounded Account Balance JSON pattern. Existing Allocation/CSV 10,000-record and CSV 10 MiB ceilings are **upper compatibility references, not safe operating limits** for this new report. Choose actual equal-or-lower new-report budgets after memory attribution/controlled measurements; do not copy 10k as a production-safe hierarchy size. Specify a combined request history budget rather than multiplying a per-LEAF allowance across every LEAF. No arbitrary depth limit may silently discard ancestors; detect excessive work and reject.

An integrity witness query returning at most one row can still examine a large history. A cursor/output cap does not bound database documents examined; command timeouts, explain and representative load acceptance remain necessary. Phase 6D.2C did not measure natural 5 s timeout enforcement, so no five-second end-to-end guarantee is claimed. Its 3k CSV memory warning also prohibits assuming this summary is safe at 3k/10k or rerunning load during this audit. Production index/load acceptance remains separate; no index provisioning is proposed as part of this task.

## 8. Pagination, scope changes and empty states

Summary returns a complete **bounded** hierarchy and authoritative totals; no server pagination of GROUP/LEAF aggregates initially. Arbitrarily paging a tree would hide coverage and confuse ancestor rollups. Presentation-only collapse/expand or zero-row hiding cannot change totals, percentage denominator, CSV scope or API requests.

Detail ordering is postedAt descending then transactionId descending, one row per unique parent Cash Out. Default limit 50, allowed 1–100. Use validated canonical base64url cursor version 1, bound to month, rootAllocationId, accountId, last postedAt and transaction ID. Enforce a strict field set/size and period bounds. Use the same stable comparison with limit+1 for hasMore; no invented page count. Do not use unbounded skip or ledger ID as the transaction identity. Filter changes/Refresh reset cursor history. UI Previous uses saved cursor history; it is not a shared database snapshot.

Empty valid period returns zero totals/counts, zero node amounts, null percentages and no chart bars. An empty detail page is different from zero period totals. Unknown targets, corrupt data, timeouts and scope-too-large conditions are errors, never replaced by zero financial data. Selecting an existing empty GROUP returns that valid scope with zero totals.

Summary, details, catalogs, CSV and later cursor pages use separate snapshots; data/labels/counts can change between requests and late commits can enter an older posting month even with the same cutoff. There is no reusable snapshot token. For an immediate drill-down, display its own snapshot/cutoff and refresh the parent summary if metadata revision changes. Do not promise that a later drill-down/export exactly reproduces an earlier displayed KPI.

## 9. Frontend layout proposal — no UI implemented

Route proposal `/reports/cash-out-summary`, menu label **Cash Out Summary**, same ADMIN/FINANCE route guard and Reporting navigation policy. Preserve existing pages and shell. Follow current scoped Reporting styles rather than changing global radius tokens (main.css still contains older 12px/8px defaults).

Desktop composition:

```text
Cash Out Summary                         [Refresh] [Export CSV]
Rekap pengeluaran kas berdasarkan posting WIB

[Allocation GROUP / LEAF] [Payment Account: All] [MonthPicker]

[Total Cash Out] [Unique Transactions] [Allocation Entries]
Metadata: month / postedAt WIB / current hierarchy / snapshot + cutoff

[Expense distribution: disjoint GROUP/LEAF horizontal bars]

[GROUP summary table, expandable child GROUPs and LEAFs]
  Allocation / Kind / Status / Cash Out / Transactions / % of filtered total

[Selected GROUP/LEAF Cash Out transactions: Previous / Next]
  Posting WIB / Transaction / Payment Account / Allocation / Amount
```

Centered max-width 1100px; panels 8px; controls/buttons 5px, 40px height; compact Slate/blue typography, 4px badges, subtle separators, minimal shadow. Border-only 2px focus with stable dimensions on controls; visible keyboard focus remains on navigation and tree toggles. Use AppMonthPicker unchanged, AppSelect with real options and valid All choices, formatRupiah, formatWibDateTime (already appends WIB), and the existing exact chart-scaling approach for geometry only. No chart dependencies or fabricated bar data. Horizontal bars are preferable to a crowded pie for long existing GROUP names; scroll/access all categories rather than invent Other or hide an undisclosed top-N remainder. Exact Rupiah amounts and accessible table/text alternatives remain available.

Reuse Allocation Balance's iterative hierarchy display, GROUP/LEAF badges, deep-level indication and aria-expanded toggles. Reuse Allocation Movement's full-number title/accessible label and Transaction Detail route. Do not clone its LEAF-only scope restrictions into a GROUP-capable summary. No posting/replay/recovery buttons belong on this read-only page.

Catalogs: metadata-only `/api/v1/allocations/hierarchy` already permits ADMIN/FINANCE and includes the hierarchy; prefer this over fetching current balances merely to populate labels. For accounts reuse the all-status paginated account catalog pattern (type ALL/status ALL in its frontend adapter, omitted filters at HTTP). Do not reuse Cash Out's ACTIVE-only LEAF eligibility catalog. Preserve selected account identity across a first-page refresh; resolve `GET /api/v1/accounts/:id` before clearing a selected account missing from the first page. Catalogs are convenience data from independent snapshots, never the authority for backend rollups or eligibility. Long labels wrap, IDs remain internal/copyable via details, and duplicate names use hierarchy context.

Month/scope/account changes load fresh summary and reset drill-down page; expanding a GROUP must not issue a request unless the user explicitly opens transactions for that scope. Refresh reloads catalog and report once. Keep report/export loading states independent; cancellation, generation counters, auth.sessionEpoch/user/role guards, unmount cleanup, sanitized errors and 401/403 behavior follow existing workspaces. Reject stale data instead of applying a previous scope's numbers. State errors are visible and never presented as current zero totals.

Sources: [Cash Flow view](../../apps/web/src/views/CashFlowReportView.vue#L18), [Allocation hierarchy UI](../../apps/web/src/views/AllocationBalanceReportView.vue#L15), [movement/session workspace](../../apps/web/src/services/allocation-movement-report.js#L49), [all-status account catalog](../../apps/web/src/services/account-movement-report.js#L51).

## 10. CSV export proposal

Extend the existing backend CSV infrastructure for the new report; do not change the five existing schemas/contracts. Same filters as summary, no limit/cursor/expanded-node IDs, same-snapshot read/validation and complete eligible hierarchy within approved bounds. Export is a fresh read, not a browser reconstruction or concatenation of paginated APIs.

Use existing METADATA/SUMMARY/DETAIL framing, UTF-8 BOM, CRLF, quoted cells, safe filename, integer Rupiah without thousands separators, and typed text formula protection. Include metadata for schema/report name, IDR/WIB, applied filters, current hierarchy basis/revision, month/bounds, postedAt, cutoffExclusive, snapshotAt and exportGeneratedAt. Summary contains totalCashOut and both distinct counts once.

Proposed detail columns: allocationId, nullable parentId, depth, nodeKind, name, status, nullable leafCashOutRupiah, nullable groupRollupCashOutRupiah, uniqueTransactionCount, allocationEntryCount, nullable shareOfFilteredTotalBps. Populate exactly one monetary column for each node kind, as existing Allocation Balance CSV does. GROUP/count/percentage rows overlap descendants and are explicitly rollups, not extra expenses. CSV totals must reconcile from LEAF monetary rows only. Do not serialize a mixed flat amount column whose GROUP and LEAF values look additive.

Reuse input/output byte accounting, row/history caps, 10 s preparation deadline, maxTimeMS, cancellation, one export/user/process, two exports/API-process, and response-completion lease cleanup. Preparation must validate everything before attachment headers/body are sent: corruption -> 500 EXPORT_DATA_INVALID; excessive scope -> 503 EXPORT_TOO_LARGE; no successful partial CSV. Network disconnect after headers is not a successful truncated file and may not be convertible to JSON. Preserve process-local rather than cluster-wide admission semantics.

The frontend report-export registry needs one explicit new report/filter entry, with the existing same-origin authenticated download, safe filename, unchanged bytes, temporary-link/blob cleanup, duplicate-click protection and filter/session cancellation. Do not make the existing five-reader constructor/tests require a sixth reader in contexts where the new report is not configured. Transaction-detail CSV can be a later separately specified export; the initial summary CSV is not mislabeled as a full transaction register. [Export implementation](../../apps/api/src/modules/reports/report-export-service.js#L12), [budgets](../../apps/api/src/modules/reports/report-export-budget.js#L3), [route cleanup](../../apps/api/src/modules/reports/report-export-routes.js#L23), [download helper](../../apps/web/src/services/report-export.js#L58).

## 11. Financial integrity, edge cases and required tests

Tests below are requirements for later implementation, **not tests run by this audit**.

1. One valid posted Cash Out agrees across parent/physical/Allocation entries; exact total once, transactionCount=allocationEntryCount=1. Multiple transactions on one LEAF and siblings reconcile; idempotent replay does not add another transaction.
2. Exclude Cash In/Book Transfer/Reallocation/non-POSTED records from amount and both counts. Reallocation remains internal and policy changes do not change expense amounts. No refund/profit/opening-balance semantics invented.
3. Root/nested/multiple GROUPs, direct LEAF children alongside nested GROUPs, zero-activity GROUPs, empty hierarchy, 1000-level iterative fixture, sibling duplicate names and deterministic ID ties. Root LEAF, children of LEAF, missing/duplicate/cyclic/disconnected/malformed nodes fail closed, including corruption outside a requested subtree.
4. ACTIVE/INACTIVE/ARCHIVED LEAFs and GROUPs; ACTIVE/INACTIVE accounts of all three types. Renaming metadata preserves transaction attribution/amount and changes current labels only. Missing metadata is an error, never an invented Other category.
5. Root/LEAF/account/intersection filters, unknown versus corrupt references, invalid formats/arrays/unsupported keys; Account ID maps to parent accountId. Filtered percentages reconcile against the filtered denominator, not global totals or policy shares.
6. Exact first/last WIB instants, December/January, leap day, UTC/WIB date differences, postedAt distinct from transactionAt and ledger createdAt, cutoff exclusive, future/empty month, late-commit limitation and separate-request changes.
7. Missing debit in either ledger; extra/duplicate/wrong-owner/wrong-transaction entries; wrong direction/type/entryNo; zero/negative/fraction/NaN/unsafe amounts, sequence and balances; mismatching before/after and first-sequence nonzero-before. Sentinel joins must retain the invalid witness. Malformed array owners must not become multiple valid scalar joins.
8. Reverse orphan/missing-parent/unknown-owner witnesses with no usable postedAt; corruption outside month/page in selected history; valid unrelated subtree cannot bypass global hierarchy/month validation. Preserve paired Reallocation/counterpart-parent validation while excluding its money. Verify exact advertised integrity scope, not an unsupported global entitlement claim.
9. Maximum safe integer amounts, exact multi-row/ancestor sums, aggregate overflow, and an individually unsafe monthly Cash Out even when excluded by the requested filter. Aggregate safe-range checks apply to the monetary totals actually produced, not an invented company-wide metric. No floating-point sums; percentage half cases, tiny shares, zero denominator, maximum amounts and rounding not forced to 100%. Public allowlist rejects private fields and inconsistent totals/frontier.
10. Summary, unique LEAF sums and disjoint chart frontier agree. Do not sum GROUP+LEAF. Separate physical and Allocation balances are never additional money. CSV preserves integers and distinct rollup columns; empty export is valid, no silent row loss.
11. Equal postedAt with different transaction IDs, cursor scope binding/size/version/date validation, complete totals independent of limit, stable traversal on unchanged data, changed data across pages documented; no fabricated page count.
12. Same primary snapshot/session for hierarchy/control/current metadata/parents/both ledgers/probes; intervening synthetic commit invisible within response and visible to later response; retry resets accumulators and pins cutoff. Failure/cancellation closes every cursor/session/export slot; no guard/fence/index/financial writes. Read-only collection fingerprints before/after in an explicitly verified isolated harness.
13. Record/byte/history/output cap exact boundaries and cap+1 detection; compound joins/history costs bounded or fail; natural versus injected deadlines distinguished; concurrent routes, CSV admission, slow client/after-header disconnect, memory and longer safe soak after the Phase 6D.2C blocker is addressed. No performance claim from tiny fixtures.
14. ADMIN/FINANCE 200, VIEWER 403, anonymous/expired/revoked 401 for JSON/detail/export; no-store and sanitized errors. Existing detail RBAC and all five reports/exports unchanged.
15. Frontend parser/public field mapping; current-metadata notice; month/account/GROUP/LEAF selection, keyboard focus, expand/collapse, full transaction-number accessibility, detail links, loading/error/empty states, pagination reset, preserved selected account across catalog refresh, stale/session/unmount guards, no duplicate requests or financial aggregation.
16. CSV frontend filter allowlist excludes pagination/collapse, exact blob bytes, negative values in existing exports unaffected, valid empty file, filename safety, cancellation and link/blob cleanup. Run existing Reporting/Export/navigation/session regressions plus workspace builds/diff checks when implementation lands.

Existing test sources for reuse include cash-out-posting-domain.test.js, allocation-movement-read-repository.test.js, allocation-report-read-repository.test.js and report-export-service.test.js. The legacy cash-out-posting integration file uses a local-port guard and real posting services; do not run/copy it blindly for a new read-only reporting test. Follow the newer fingerprint-verified isolated integration conventions, seed synthetic records directly only when separately authorized, and never use production/staging/development financial databases. No integration setup or benchmark is executed in this audit.

## 12. Proposed implementation file inventory

These are future files/edits, not current changes. Keep posting, guard, ledger, Allocation/Policy mutation, auth and existing public financial contracts untouched.

| Milestone | New files | Narrow existing edits |
|---|---|---|
| Backend summary + detail | apps/api/src/modules/reports/cash-out-summary-domain.js; apps/api/src/modules/reports/cash-out-summary-read-repository.js; apps/api/src/modules/reports/cash-out-summary-read-routes.js | apps/api/src/app.js and apps/api/src/server.js for dependency wiring/registration only |
| Backend tests/docs | apps/api/test/cash-out-summary-domain.test.js; apps/api/test/cash-out-summary-read-repository.test.js; apps/api/test/cash-out-summary-read-routes.test.js; apps/api/integration/cash-out-summary-reporting.integration.mjs; docs/api/cash-out-summary-reporting.md | Reuse declared dependencies and isolated safety helpers; no fixture dumps/credentials |
| Backend CSV | No separate CSV encoder needed | apps/api/src/modules/reports/report-export-service.js report/schema/adapter registry and optional repository; apps/api/src/modules/reports/report-export-routes.js route/error mapping; apps/api/test/report-export-service.test.js; apps/api/test/report-export-routes.test.js; docs/api/reporting-export.md. Preserve the existing CSV encoder and budget behavior unless a demonstrated new-format requirement demands a separately reviewed change |
| Frontend | apps/web/src/services/cash-out-summary-report.js; apps/web/src/views/CashOutSummaryReportView.vue; apps/web/test-support/cash-out-summary-fixture.js; apps/web/test/cash-out-summary-report.test.js; apps/web/test/cash-out-summary-report-view.test.js | apps/web/src/router/index.js; apps/web/src/App.vue navigation; apps/web/src/services/report-export.js registry; apps/web/test/report-export.test.js; apps/web/test/report-export-view.test.js; apps/web/test/application-shell.test.js; apps/web/test/allocation-settings-view.test.js if its route allowlist requires it |
| Acceptance | Targeted future synthetic workload/test artifacts only if approved | No new production indexes without separate explain/load decision; no changes to frozen Phase 6D.2C evidence |

Prefer a small pure report-domain module to hold new exact rollup/count/percentage logic; do not refactor unrelated domains merely to share code. Existing AppSelect, MonthPicker, money/date helpers and main.css should remain unchanged; scope new page enterprise dimensions as existing reports do.

## 13. Milestones and acceptance gates

1. **6E.1 design review:** approve the month/metadata/percentage/integrity semantics and distinguish Cash Out recap from accounting expenses. Confirm no new category system or historical classification promise.
2. **6E.2 backend JSON:** implement pure validators/rollups plus summary/detail readers and strict serializers, bounded request work, ADMIN/FINANCE routes, focused tests and API docs. No frontend, schema/index provisioning or posting changes. Budgets and errors must be explicit before exposing the route.
3. **6E.3 isolated correctness verification:** verify real Mongo joins/sentinel cardinality, snapshot/cutoff and cursor behavior using only a separately authorized fingerprint-verified synthetic environment. Explain indexes/work and assess memory without repeating the stopped load matrix. Production remains blocked pending accepted capacity decisions.
4. **6E.4 frontend:** implement approved compact page and drill-down with real API values, keyboard access and parser/session guards; visual review and full frontend/workspace regressions.
5. **6E.5 CSV/finalization:** implement the new report adapter/download without changing existing five exports, verify exact full-scope data and cancellation/budgets, regress all routes and documents. JSON/CSV functional acceptance is separate from production operational acceptance.

No implementation or production launch is authorized by this audit artifact. Historical as-of hierarchy and accrual-expense semantics need a separate domain design if required. Phase 6D.2C memory attribution, instrumentation repair, deferred failures and load acceptance remain unresolved; this report adds neither a performance certificate nor permission to resume unsafe workloads.

## 14. Exact inspected source inventory

Inspection used declarations and relevant source/test excerpts, not runtime database contents. References point to the baseline; no application source was modified.

```text
packages/contracts/src/constants.js
apps/api/src/app.js
apps/api/src/server.js
apps/api/src/modules/auth/auth-guards.js
apps/api/src/modules/accounts/account-repository.js
apps/api/src/modules/accounts/account-routes.js
apps/api/src/modules/transactions/cash-out-posting-domain.js
apps/api/src/modules/transactions/cash-out-posting-service.js
apps/api/src/modules/transactions/financial-transaction-repository.js
apps/api/src/modules/transactions/financial-transaction-read-repository.js
apps/api/src/modules/transactions/financial-transaction-read-routes.js
apps/api/src/modules/transactions/financial-posting-routes.js
apps/api/src/modules/ledger/ledger-domain.js
apps/api/src/modules/ledger/ledger-repository.js
apps/api/src/modules/allocations/allocation-domain.js
apps/api/src/modules/allocations/allocation-admin-domain.js
apps/api/src/modules/allocations/allocation-repository.js
apps/api/src/modules/allocations/allocation-balance-domain.js
apps/api/src/modules/allocations/allocation-ledger-repository.js
apps/api/src/modules/allocations/allocation-policy-domain.js
apps/api/src/modules/allocations/allocation-policy-repository.js
apps/api/src/modules/allocations/allocation-settings-read-repository.js
apps/api/src/modules/allocations/allocation-settings-read-routes.js
apps/api/src/modules/allocations/cash-out-target-read-repository.js
apps/api/src/modules/dashboard/dashboard-read-repository.js
apps/api/src/modules/reports/cash-flow-read-repository.js
apps/api/src/modules/reports/account-balance-read-repository.js
apps/api/src/modules/reports/account-movement-read-repository.js
apps/api/src/modules/reports/allocation-report-read-repository.js
apps/api/src/modules/reports/allocation-movement-read-repository.js
apps/api/src/modules/reports/allocation-movement-read-routes.js
apps/api/src/modules/reports/report-export-budget.js
apps/api/src/modules/reports/report-export-service.js
apps/api/src/modules/reports/report-export-routes.js
apps/api/src/modules/reports/report-export-csv.js
apps/web/src/App.vue
apps/web/src/router/index.js
apps/web/src/assets/main.css
apps/web/src/components/ui/AppSelect.vue
apps/web/src/components/ui/AppMonthPicker.vue
apps/web/src/services/cash-flow-report.js
apps/web/src/services/account-movement-report.js
apps/web/src/services/allocation-movement-report.js
apps/web/src/services/report-export.js
apps/web/src/utils/money.js
apps/web/src/utils/transaction-history.js
apps/web/src/views/CashFlowReportView.vue
apps/web/src/views/AllocationBalanceReportView.vue
apps/web/src/views/AllocationMovementReportView.vue
apps/api/test/cash-out-posting-domain.test.js
apps/api/test/allocation-movement-read-repository.test.js
apps/api/test/allocation-report-read-repository.test.js
apps/api/test/report-export-service.test.js
apps/api/integration/cash-out-posting.integration.mjs
```

Supporting documentation inspected: docs/api/allocation-movement-reporting.md, docs/api/reporting-export.md, and docs/performance/reporting-load-failure-acceptance.md. File discovery/search results alone are not treated as evidence of financial data or full runtime verification.

Audit verification: expected branch/HEAD and initially clean working tree confirmed; source references checked against existing files. No application tests/builds or database checks were run because this stage changes design documentation only. Final Git scope for that audit was this new document alone, untracked and unstaged; no stage, commit or push occurred during the audit.

## Phase 6E.2 implementation progress

The summary-only JSON backend is implemented against baseline `b727368cb70765ed532f69ff9a21a52f98726795`; see [API contract and explicit initial read ceilings](../api/cash-out-summary-reporting.md). The approved financial definitions, current-hierarchy interpretation, filtered denominator, exact DTO and integrity scope above are preserved. Read-ceiling rejection produces no partial totals. Production capacity remains unaccepted.

Summary validators/rollups, repository, route wiring, unit/HTTP tests and an explicitly gated synthetic MongoDB integration harness are in scope. Transaction drill-down, CSV, frontend/navigation and production indexes remain future milestones. Functional implementation/integration does not close the separate Phase 6D.2C performance blocker.


## Phase 6E.3 implementation progress

The transaction drill-down JSON endpoint is implemented against baseline `c53670bd33b1dcc38f33e5c899b3f2a06c9e8b8b`, using the exact detail DTO in section 6. The explicit contract clarification preserves ID-only rows; descriptions remain in Transaction Detail and current entity labels/context remain in Summary/authorized catalogs. No approved DTO or financial design rule is changed.

Summary and detail share the existing bounded financial validation/snapshot path. Detail uses the section 8 limit and scope-bound keyset cursor, retains limit+1 rows and preserves complete filtered totals and integrity work outside the returned page. See [the API contract](../api/cash-out-summary-reporting.md#phase-6e3--transaction-drill-down) for pagination, errors, limitations and verification. Frontend, CSV and production performance acceptance remain future/separate work.

## Phase 6E.4 implementation progress

The read-only frontend is implemented at `/reports/cash-out-summary`, using the committed Summary and exact ID-only detail APIs, against baseline `fe78865470cc70abbaaa15cd1f45645caca60543`. It reuses the Reporting role/session conventions, MonthPicker, AppSelect, metadata-only hierarchy/all-status account catalogs and money/WIB formatters. KPI and hierarchy values remain backend-authoritative; a compact accessible donut follows the explicit Phase 6E.4 UI request and uses only the backend's non-overlapping chart frontier.

The page includes filters, three KPIs, GROUP/LEAF hierarchy, transaction drill-down, cursor history, independent snapshot metadata, sanitized UI states and stale/session/unmount protection. See [frontend behavior and verification](../frontend/cash-out-summary-report.md). No approved backend DTO or financial rule was changed. Browser/user visual review, CSV and production performance acceptance remain pending/separate gates.

## Phase 6E.5 implementation record — Summary CSV

Implemented on baseline `f69f6ac859081984cc6e6270b7cb3d2332de6499`, preserving the financial definitions and approved 11 detail columns in section 10. `cash-out-summary-export.js` is a sixth optional adapter in the existing exporter; the original five schemas and optional-constructor compatibility remain intact. Summary's bounded reader adds export context/deadline/cancellation and a single primary snapshot attempt; no posting, ledger, hierarchy, balance, policy, index or JSON DTO change is required.

The authenticated CSV route uses Summary's exact month/rootAllocationId/accountId filters and strict public serializer, checked integer monetary values, metadata for current hierarchy and snapshot/cutoff, one authoritative total/count pair set and separate LEAF attribution/GROUP rollup columns. No financial recalculation occurs in the encoder or frontend. The compact Download CSV control exports the Summary filter scope, independent of drill-down pagination/collapse, using the established lifecycle and session guards.

The [API implementation contract](../api/cash-out-summary-reporting.md#phase-6e5--summary-csv-export) documents exact CSV framing/metadata/schema, errors, single-attempt snapshot limitations, unchanged generic and stricter Summary limits, reproducible isolated-test gates and known performance limitations. The [frontend addition](../frontend/cash-out-summary-report.md#phase-6e5--download-csv) documents download/filter/cancellation behavior. Existing historical-hierarchy, cash-versus-accrual and separate-request limitations remain unchanged. Browser visual review is separate and production performance acceptance remains BLOCKED; this correctness-focused feature does not resume the deferred load matrix or raise safety thresholds.
