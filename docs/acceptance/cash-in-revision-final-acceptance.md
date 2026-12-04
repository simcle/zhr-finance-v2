# TR-06 — Cash In revision financial and operational acceptance

Recorded: 4 December 2026 (Asia/Jakarta). TR-06 financial evidence below is
preserved. The developer subsequently confirmed all manual functional and visual
acceptance scenarios PASS and approved TR-05/TR-06/TR-07 closure, final cleanup,
commit and push. The owner subsequently reported production deployment and
functional acceptance completed on 4 December 2026. **TR-08 and
ZHR-FIN-FEATURE-001 are CLOSED with the documented exceptions below.** The agent
did not access production; production outcomes are attributed to supplied evidence
and developer confirmation. Earlier preparation notes remain historical evidence.

## Decision and baseline

| Area | Result |
| --- | --- |
| Ten required financial scenarios | PASS on isolated synthetic MongoDB |
| Financial reconciliation, immutable records, JSON and CSV | PASS within tested scope |
| Recovery, capability, controlled faults and bounded chain | PASS with limitations below |
| Full workspace regression | 5,103 PASS, zero failures |
| Production builds | PASS; existing large-chunk warning remains |
| Manual functional acceptance | PASS — confirmed by developer |
| Manual visual acceptance | PASS — confirmed by developer; no automated visual evidence claimed |
| Automated browser connector | Unavailable; no screenshots or automated visual PASS fabricated |
| TR-08B production backup/restore | SKIPPED — User Approved; not verified and not represented as PASS |
| Production deployment / writer activation | PASS — owner-supplied production report |
| TR-08D reader compatibility / TR-08G functional acceptance | PASS — developer confirmation |
| Production performance acceptance | UNVERIFIED; prior performance acceptance remains unfulfilled |
| TR-05/TR-06/TR-07 closure | APPROVED by developer; implementation committed and pushed |
| TR-08 / ZHR-FIN-FEATURE-001 | CLOSED with documented exceptions — owner production closure |

Starting branch was `main`, HEAD
`a90cb885d9ddb11f46d2cac51a299b214a96fd70`, nothing staged, 50 modified and
31 untracked files (81 pending files), +4,874/-189 including untracked content.
All 81 starting content hashes matched the preceding tested TR-05 manifest.
The four approved contracts remain authoritative:

- `docs/design/cash-in-reversal-correction.md`
- `docs/design/cash-in-revision-read-compatibility.md`
- `docs/design/cash-in-revision-posting.md`
- `docs/design/cash-in-revision-frontend.md`

Their earlier test counts describe earlier runs; the fresh results below include
TR-06 hardening. No arithmetic planner, public financial DTO, canonical intent
hash, idempotency contract, reporting formula, historical record, or existing
posting-service implementation was changed in TR-06.

## Isolated environment and reproduction

New explicit harness:
`apps/api/integration/cash-in-revision-acceptance.integration.mjs`.
It is intentionally outside automatic `npm test` discovery. It rejects ambient
MongoDB/Node overrides, requires `NODE_ENV=test`, a fresh
`zhr_tr06_test_<32 lowercase hex>` namespace and exact matching write approval.
It verifies private, owner-only configuration files; the pinned authenticated
test identity; loopback port 27019; replica set `zhr_m033b_test_rs`; and the
existing deployment/process fingerprint before writing. It requires the database
and private namespace directory not to exist. A random ownership token is stored
in both the private directory and synthetic database. Reset, inspection and
cleanup require that ownership. The API listens only at `127.0.0.1:4180`.
Credentials and fixture database contents are not included in this report.

The existing fingerprint setup documented by the TR-04/TR-05 contracts is a
prerequisite; this does not silently create or select another MongoDB instance.
Use a **new** namespace for each run, never one listed as consumed below:

```sh
TR06_NAMESPACE="zhr_tr06_test_$(node -e 'process.stdout.write(require("node:crypto").randomBytes(16).toString("hex"))')"
env -u MONGODB_URI -u MONGODB_DATABASE -u MONGODB_DB -u NODE_OPTIONS \
  NODE_ENV=test ZHR_TR06_TEST_DATABASE="$TR06_NAMESPACE" \
  ZHR_TR06_WRITE_APPROVAL="$TR06_NAMESPACE" \
  node --test apps/api/integration/cash-in-revision-acceptance.integration.mjs
```

Ordinary transactions are posted through the actual existing services. A
test-only adapter assigns a synthetic `postedAt` **before the first insert**;
it never rewrites an existing transaction. Revision operations use their injected
clock. Original business dates intentionally differ from posting dates, proving
the reporting basis. Fixtures use December 2026 and January 2027, with reporting
cutoff 1 February 2027. No production financial posting endpoint or production database
was used. Only synthetic transactions were created in verified disposable DBs.

Final TR-06 namespace: `zhr_tr06_test_eb4bc7e7a1dc46309ca36c1b876b017e`.
Result: 14 subtests plus parent, **15 PASS**, 492 HTTP attempts, 483 observed
HTTP-associated transaction starts, all with `readConcern: snapshot`.
One intentional post-commit TCP response drop is included in attempts, not
reported as an unexpected application failure. Concurrent capability requests
are not assigned misleading individual database-command attribution.
Owned DB cleanup completed successfully. Result SHA-256:
`d84e8f440c1d03e58041e6715f0c89004c8e5159eefaee341a7ffaacca930dc9`.
Private evidence: `infra/m033b/.local/<namespace>/result.json`.

Consumed TR-06 suffixes (never reuse):
`941c5a5b2e664085903cfafc12f6d71c`, `e58901d513104093a24a45dc21940481`,
`c9a5b565e8b94eef91eb930f74a9dd4b`, `87b4d089db9d4b9198b16410d083b803`,
`6fe03fdd7d4e4ec9aca7985cf56e3194`, `a3e57eeacba847be8c8087b77998bfa2`,
`eb4bc7e7a1dc46309ca36c1b876b017e`.
All owned DBs were removed. Earlier stopped runs are disclosed below, not hidden
or counted as successful final runs.

## Required financial matrix

All amounts below are IDR; original Cash In is 100,000,000 in every scenario.

| Scenario | Operation / setup | Cumulative net Cash In | Final physical balance | Result |
| --- | --- | ---: | ---: | --- |
| S1 | Full reversal | 0 | 0 | PASS |
| S2 | Correct to 90,000,000 | 90,000,000 | 90,000,000 | PASS |
| S3 | Correct to 120,000,000 | 120,000,000 | 120,000,000 | PASS |
| S4 | Correct to 90,000,000, then 95,000,000 | 95,000,000 | 95,000,000 | PASS |
| S5 | Cash Out 70,000,000; correct to 90,000,000 | 90,000,000 | 20,000,000 | PASS |
| S6 | Cash Out 70,000,000; attempt 50,000,000 | 100,000,000 | 30,000,000 | Rejected; unchanged fingerprint |
| S7 | Reallocate 57,000,000 from 60m LEAF; attempt 90m correction | 100,000,000 | 100,000,000 | Individual LEAF insufficient; unchanged fingerprint |
| S8 | Activate different 10/90 policy, then make current policy stale | 90,000,000 | 90,000,000 | Replacement still 54m/36m from historical 60/40 |
| S9 | December original; January 90m replacement and 100m reversal | 90,000,000 | 90,000,000 | December +100m; January -10m; ordinary Cash Out 0 |
| S10 | Correct to 90m, then fully reverse eligible replacement | 0 | 0 | PASS; all reciprocal links valid |

S5/S6 use historical 100/0 shares to make every relevant LEAF guard feasible
for S5 and isolate physical insufficiency in S6. S7 isolates LEAF insufficiency
without physical insufficiency. No negative balance bypass or partial reversal
was introduced.

Every scenario reads actual authenticated HTTP Transaction History, every
Transaction Detail and ledger, Dashboard, Cash Flow (including daily totals),
Account Movement, both LEAF Allocation Movements, Account Balance, Allocation
Balance and Cash Out Summary. It parses and reconciles all six CSV report types:
Cash Flow, Account Balance, Account Movement, Allocation Balance, Allocation
Movement and Cash Out Summary. Cash Out Summary remains ordinary Cash Out only.

Per period the harness independently checks persisted records against:

```text
ordinaryCashIn = CASH_IN without correctionTransactionId
replacementCredits = CASH_IN with correctionTransactionId
grossCashIn = ordinaryCashIn + replacementCredits
reversalDebits = positive nominal sum of CASH_IN_REVERSAL
netCashIn = grossCashIn - reversalDebits
netExternalMovement = netCashIn - ordinaryCashOut
```

Dashboard uses signed net Cash In. January negative net values survive JSON and
CSV. No current policy recalculation, GROUP/LEAF double counting, or combining
physical and allocation balances as additional funds occurs.

For physical and allocation ledgers, sequence continuity, direction/amount,
before/after arithmetic, nonnegative balances and final guard balance/counter
are reconciled using exact integer arithmetic. Reversal exactly inverts the
persisted original entries. Correction credits replacement before reversal
debits inside one transaction. Each source has at most one successful direct
compensation. Reciprocal references are validated by real readers.

Canonical BSON/EJSON SHA-256 is captured when each financial transaction,
physical ledger entry, allocation ledger entry or policy version first appears,
then checked after operations and reads, including record-presence checks.
Original records and snapshots remain
byte-equivalent under canonical serialization. A broader fingerprint covers
accounts, allocation metadata, policy state, fences, guards, audits and financial
records; preview/report/CSV/rejected operations cannot change it. This proves the
tested records, not an assertion about uninspected production data.

## Defects discovered and narrow corrections

1. **Recovery privacy:** confirmed receipts, including reason and transaction
   information, previously remained in sessionStorage. Persist only unresolved
   `{userId, phase, intent}` and the dispatch marker. Keep successful receipt in
   memory. Clear only after validated authoritative receipt; migrate a validated
   legacy confirmed receipt without retaining it. Do not add TTL cleanup.
2. **Obsolete controller storage race:** a response belonging to an old session
   or controller could clear/overwrite a newer operation in the same user's
   recovery slot. Compare canonical actor/intent ownership before dispatch,
   failure persistence and successful cleanup. Refuse a new prepare while a slot
   or guard already exists. A late success/unknown response cannot touch another
   intent; a late unknown response cannot downgrade legacy confirmed state.
3. **Correction chain public-read boundary:** an operation receipt rooted at a
   reversal fitted the 64-round loader budget while the newest replacement did
   not. Actual MongoDB reproduction committed correction 63 and its replacement
   Detail returned 500. Before committing a **new** operation, reuse the same
   loader inside the same financial transaction from the original ancestor and
   new replacement anchors. Existing caps and financial calculations stay
   unchanged. The final fixture commits 62 corrections; the next fails closed
   with identical whole-state fingerprint. Original and latest committed Detail
   remain readable; 501 immutable records are checked. Replay keeps its existing
   receipt path and does not create another operation.

The chain boundary is a resource/integrity limit, not a promise that 62 is a
universal business allowance: other component limits can fail earlier. Its
sanitized HTTP failure is 500 `INTERNAL_ERROR`; the UI conservatively keeps the
same unresolved key and does not advise a new-key retry. A separate policy for
longer histories would require a future contract/design decision.

TR-06 changes only four previously pending files:

- `apps/api/src/modules/transactions/cash-in-revision-service.js`
- `apps/api/test/cash-in-revision-posting.test.js`
- `apps/web/src/services/cash-in-revision-recovery.js`
- `apps/web/test/cash-in-revision.test.js`

And adds two files: the TR-06 integration harness and this acceptance document.
Final pending scope: **83 files (50 modified / 33 untracked), +5,707/-189**
including all untracked file content; nothing staged. The complete file inventory
is available through `git diff --name-only` plus
`git ls-files --others --exclude-standard`.
The other 77 starting files are unchanged. All 39 protected financial/security
files remain byte-identical to HEAD. The already-approved additive allocation
reversal guard/ledger support from TR-04 is retained, not expanded in TR-06.
The four ordinary posting services, auth/session code, planner, reporting
formulas, hierarchy/policy writes and dependency manifests remain unchanged.

Earlier harness failures: S7 initially assumed a Reallocation had a physical
ledger entry; that test expectation was corrected. A 40-attempt chain probe
failed to reach the actual budget; it was expanded to a bounded 70 attempts.
The subsequent 63-correction failure was a real implementation defect, fixed
as above. Failed owned DBs were inspected/cleaned with verified ownership; no
namespace was reused or failure presented as PASS.

## Recovery, session and capability findings

Unresolved confirmed intent necessarily contains source ID, normalized reason,
operation, exact amount when applicable and UUID. No token, password or cookie
is stored there. Namespaced per authenticated user ID, canonical validation
rejects malformed/cross-user data. Missing/invalid storage or cleanup failure
blocks new operations rather than silently guessing away a dispatch. Unknown
outcomes lock the exact key/payload; explicit retry only, never automatic replay.

Unit/mounted tests cover reload, route navigation, user/session replacement,
late responses, malformed data, storage exceptions, independent tabs and cloned
tab storage. The final real-HTTP test loses a response after commit, logs out
(204), proves the revoked cookie cannot post (401), logs in through the actual
password endpoint, verifies `/auth/me`, retains the identical pending intent and
then explicitly recovers a same-key replay without financial changes. This is
service/DOM evidence, not real-browser logout/login visual acceptance.

sessionStorage can be lost on tab closure, storage deletion, device change or
browser failure. Separate tabs are not a distributed lock; server unique source
claims and idempotency remain authoritative. A cloned pending intent may replay
but cannot compensate twice. No timestamp expiry authorizes a replacement key.
If local data/key is missing or corrupt, stop new compensation, inspect
authorized Transaction History/Detail and reconcile with the operator. A known
actor/key/hash can be checked using the existing internal receipt lookup in a
separately authorized support procedure; absence alone during an unresolved
commit does not prove rollback. No new public recovery endpoint is implied.

Capability remains informational: active authenticated ADMIN, writer enabled
and ready; FINANCE/VIEWER false, anonymous read 401, malformed/missing frontend
capability false. Transaction eligibility is independently checked. Five-second
single-flight readiness cache does not authorize preview/commit. A real isolated
required index removal after positive capability causes preview and execution
503 without financial changes. Concurrent Detail reads perform no provisioning
or financial writes. Startup readiness is unchanged; writer defaults disabled.

## Concurrency and fault evidence

Fresh TR-04 isolated regression: **67 PASS** in namespace
`zhr_tr04_test_914374c36663407783bd756075484ade`, cleaned after success.
Result SHA-256:
`92fee1d9391447f6857380a6ec6e390eb32f726607ebede5b8771b8cf38ca781`.
Includes double reversal, double correction, reversal versus correction,
concurrent Cash Out/Reallocation/Book Transfer/policy/hierarchy/rename,
same-key replay, changed-intent conflict, deterministic failures at write
boundaries, complete rollback, transient retries and unknown commit responses.

TR-06 additionally destroys an actual loopback HTTP response after server commit.
The frontend recovery controller retains the frozen intent and explicitly
recovers the same receipt. A **separate Node process** reinitializes the actual
writer and replays the committed key; monitored financial write commands are
zero. This proves process reconstruction of a known committed receipt, not
crash-at-commit durability, natural WAN failure or replica-set failover.

Fresh TR-05 mounted Vue/Headless UI → real HTTP/auth → real MongoDB regression:
**8 PASS** in namespace `zhr_tr05_test_0c03062157a044a08a3cc74acf23c40d`.
Owned STOP cleanup completed, originals unchanged, physical/allocation totals
both 90,000. `live-dom.json` SHA-256:
`b693de61c95b6f93eb2708d2a1e726092d34ad14e06ff0061a968cb3b4b66aaf`;
`completed.json` SHA-256:
`5648b523d11f2eed9ce96320c6319751bfaa54c27f532d1f4f25a5b4463631d7`.
Use STOP ownership cleanup documented in TR-05, not process signals that could
bypass Vite fixture cleanup.

## Bounded local performance observations

Final TR-06 run, successful sequential ADMIN requests only; command counts include
auth/session reads. Milliseconds are observations from synthetic local fixtures.

| Path | Samples | Median ms | Max ms | Observed find commands |
| --- | ---: | ---: | ---: | --- |
| Detail | 44 | 18.757 | 138.993 | 3–70 |
| Preview | 14 | 28.156 | 60.983 | 13–20 |
| Commit/replay | 77 | 189.919 | 535.933 | 8–293 |
| Reporting JSON | 132 | 21.973 | 51.092 | 3–12 |
| CSV | 132 | 24.154 | 67.955 | 3–13 |

Commit samples include the deep-chain progression, not just ordinary one-edge
operations. Four-edge Detail uses fewer than 30 finds; near-cap traversal grows
significantly. The loader bounds 64 rounds/1,000 records/10,000 ledger entries/
10 MiB with a five-second loader budget; queries also have configured timeouts.
The new precommit checks add bounded loader executions. Per-loader/query/
commit timeouts do not constitute a five-second whole-request guarantee.
Reporting may traverse related history outside the selected month; existing
global balance materialization/full-history costs remain. No new index,
optimization, p99, load capacity or production acceptance claim is made.

## Fresh verification commands

Commands run from repository root unless specified. Counts overlap; do not sum
focused/integration totals with workspace totals as unique test cases.

| Command | Result |
| --- | --- |
| `node --test apps/api/test/cash-in-revision-domain.test.js apps/api/test/cash-in-revision-read.test.js apps/api/test/cash-in-revision-reporting.test.js apps/api/test/cash-in-revision-posting.test.js apps/api/test/financial-transaction-read-routes.test.js` | 295 PASS: TR-02 133, TR-03 65, TR-04 65, Detail/capability 32 |
| `node --test apps/web/test/cash-in-revision.test.js apps/web/test/cash-in-revision-view.test.js apps/web/test/transaction-history-view.test.js apps/web/test/transaction-detail-view.test.js` | 160 PASS: revision 126 (98 unit + 28 mounted), History/Detail 34 |
| `NODE_ENV=test ZHR_TR04_TEST_DATABASE=<fresh> ZHR_TR04_WRITE_APPROVAL=<same> node --test apps/api/integration/cash-in-revision-posting.integration.mjs` with ambient overrides unset | 67 PASS |
| TR-05 fixture plus `node --test apps/web/test-support/cash-in-revision-live-dom.mjs`, with explicit same owned namespace/approval | 8 PASS |
| TR-06 command above | 15 PASS |
| `npm test` | API 3,189; web 1,892; policy mounted DOM 1; contracts 21 = 5,103 PASS; zero failures |
| `npm run build` | API, web, contracts PASS |
| `node --check` on every pending `.js`/`.mjs` | PASS |
| `git diff --check` and equivalent untracked-file whitespace checks | PASS |
| Protected file byte comparison to HEAD | 39/39 unchanged |

Final build application JS: **553.05 kB**, gzip **152.71 kB**. Vite warns about
chunks above 500 kB. No bundle optimization or dependency changes were made.
The final harness logout/login and immutable-record-presence assertions were
verified by a new complete TR-06 run; production/unit source was unchanged
after the workspace/build runs.

Legacy integration files requiring other database setups were not all executed
in TR-06. Full `npm test` is not a claim that every opt-in `.integration.mjs`
suite ran. Actual crash recovery, multi-node failover, natural timeout/slow-client
load, production topology/index performance and real-browser interaction remain
unexecuted. Existing ordinary flows are covered by workspace regression and the
explicit isolated TR-04 concurrent/financial scenarios described above.

## Automated browser blocker and developer-confirmed manual acceptance

The developer has now confirmed all manual functional and visual acceptance
scenarios PASS. This confirmation is the manual acceptance evidence; no screenshot
files, viewport measurements or automated browser results were supplied or invented.
The following connector failure and checklist describe the earlier verification.

Retried browser inventory and attempted an isolated loopback application tab.
Both returned **“The browser access host is unavailable”**. No rendered browser
screenshots or visual PASS are claimed. Mounted DOM verifies interaction/focus
contracts but cannot establish pixels, native focus visibility or overflow.
No production browser/application was used.

The developer confirmed completion of the manual review checklist, covering desktop (e.g. 1440×900) and
mobile (e.g. 390×844), with light and any supported dark configuration:

- History → eligible Detail; Correct/Reverse only for permitted ready ADMIN;
  viewer, disabled writer and ineligible source have no actionable controls.
- Amount formatting, large safe Rupiah, reason validation, long references,
  preview impacts, explicit confirmation and no duplicate submission.
- Full reversal has no correction amount; successful receipt and Original/
  Reversal/Replacement links navigate correctly and refresh authoritative data.
- Insufficient physical/LEAF balance; readiness lost after load; unknown outcome
  locks exact intent; reload/navigation/logout/login preserve safe explicit retry.
- Keyboard traversal, modal focus trap/Escape/restoration, no accidental outside
  confirmation, table-only horizontal scrolling, mobile footer visibility.
- Separate and cloned tabs do not invite new-key recovery. No automatic submit.

There is no global dark-theme switch/palette in the inspected baseline. New
controls use existing semantic color tokens. Verify supported theme rendering
when available; do not claim a dark-mode feature or add one during acceptance.

## Historical prepared release, backup, activation and rollback procedure

This section preserves the pre-deployment plan. Its backup/restore activation
gate was subsequently waived explicitly by the owner for this release (TR-08B);
verification was skipped, not passed. Other reported production outcomes are
recorded in the closure addendum. The agent executed none of these production
steps. Repository inspection does not establish actual VPS service names, paths, process manager, topology,
backup tooling or restore readiness; the authorized operator must verify them.

1. **Verify target:** exact release commit/artifact hashes, VPS host identity,
   runtime user, service/release paths, Node >=24/npm >=11, MongoDB replica-set
   identity/database and all API instances. Read secrets through the existing
   protected mechanism, never logs/chat. Inspect current transaction types and
   R/P relationships read-only; do not assume no revisions exist.
2. **Backup gate:** use operator-supported version-compatible consistent backup
   tooling for the actual topology. Include all financial transactions, both
   ledgers/guards, accounts, hierarchy/control/audits, policy snapshots/state,
   auth/session state and index definitions. Encrypt and hash the backup; retain
   an off-host copy and matching release/configuration inventory. Restore to a
   separate verified isolated target, verify counts/hashes, unique indexes,
   immutable references and complete ledger-to-guard reconciliation. A backup
   command exiting zero alone is insufficient. Record restore duration and
   recovery decision owner. **No verified backup/restore evidence exists here.**
3. **Indexes:** review `REVISION_INDEXES` and prerequisites, including existing
   eight unique transaction/guard/ledger indexes and these two unique partial
   indexes on `financial_transactions`:
   `uq_cash_in_revision_source {reversesTransactionId:1}` and
   `uq_cash_in_revision_replacement {correctionTransactionId:1}`, each partial
   predicate `$type: objectId` on its respective field. Do not create them through
   startup/Detail/preview. After separately approved target review, the existing
   operator script is the explicit mechanism (secret env injected securely):

   ```sh
   node apps/api/scripts/cash-in-revision-indexes.mjs --check "$MONGODB_DATABASE"
   # Only with separate explicit target/index provisioning approval:
   CASH_IN_REVISION_INDEX_APPROVAL="$MONGODB_DATABASE" \
     node apps/api/scripts/cash-in-revision-indexes.mjs --provision "$MONGODB_DATABASE"
   ```

   Provisioning checks malformed/duplicate relationship references first and
   fails closed. This is not permission to rewrite them or drop uniqueness.
4. **Reader-first release:** deploy the reviewed TR-03-compatible readers/DTOs/
   frontend/CSV together with writer code **disabled**, to every instance before
   any activation. Required environment names include `NODE_ENV`, `API_HOST`,
   `API_PORT`, `MONGODB_URI`, `MONGODB_DATABASE`, `AUTH_JWT_SECRET`,
   `AUTH_ALLOWED_ORIGIN`, `CASH_IN_REVISION_WRITES_ENABLED=false`; retain existing
   cookie/session configuration. Exact production values are not prescribed.
   Verify existing health/readiness and authenticated read/reporting behavior.
   Health alone is not financial writer readiness. Disabled production wiring
   has no revision writer routes (404), Detail reads remain available with
   capability false. Do not turn an ordinary-read smoke test into real posting.
5. **Activation gate:** visual acceptance, backup/restore, reviewed indexes,
   readiness, operational/performance risk acceptance and explicit business
   approval must precede changing the flag to literal `true`. Use the verified
   existing process manager to restart all instances; no invented service name.
   Startup must fail if prerequisites are missing. Verify ADMIN capability true,
   other roles false, origin/auth failures safe, and read-only preview. The first
   production financial operation requires a real separately authorized intent;
   this acceptance task authorizes none. Reconcile its immutable receipt, graph,
   ledgers/guards and reports; never retry with a new key to test availability.
6. **Emergency disable:** set flag false and restart/drain every API instance;
   hide actions via refreshed capability. Disabling does not abort an already
   admitted transaction. Retain unresolved UUID/payloads and reconcile outcomes;
   do not auto-retry, delete records or clear recovery state. Restore only after
   independent prerequisite and business authorization review.
7. **Rollback before R/P:** verify read-only that no new revision/replacement
   types/relationships have persisted and no operation is unresolved; only then
   assess a proven compatible earlier build. A configuration flag alone does not
   establish data compatibility.
8. **After R/P exists:** retain compatible TR-03+ readers/DTO/frontend/CSV with
   writer disabled and forward-fix if necessary. **Do not assume a90cb88 is safe**
   for those records. Never delete compensations, rewind guards/ledger sequences,
   rewrite original transactions/policies or restore an older database over
   committed finances as an application rollback. Disaster restore requires a
   separately authorized complete recovery/reconciliation procedure.

## Pre-deployment recommendation (historical)

Financial and bounded operational evidence is accepted, and manual functional
and visual acceptance is now PASS by developer confirmation. TR-05/TR-06/TR-07
closure and final commit/push are approved. Verified production backup/restore,
target-specific operational readiness and production performance acceptance
remain release gates. The bounded chain failure and sessionStorage loss limits
remain explicit. Production deployment and writer activation are not approved.

## Complete pending file inventory

The following includes approved TR-02–TR-05 work preserved during TR-06.
`M` is tracked modification; `?` is untracked. Nothing is staged.

```text
M apps/api/src/app.js
M apps/api/src/modules/allocations/allocation-balance-domain.js
M apps/api/src/modules/allocations/allocation-balance-guard-repository.js
M apps/api/src/modules/allocations/allocation-ledger-repository.js
M apps/api/src/modules/dashboard/dashboard-read-repository.js
M apps/api/src/modules/dashboard/dashboard-read-routes.js
M apps/api/src/modules/reports/account-movement-read-repository.js
M apps/api/src/modules/reports/account-movement-read-routes.js
M apps/api/src/modules/reports/allocation-movement-read-repository.js
M apps/api/src/modules/reports/allocation-movement-read-routes.js
M apps/api/src/modules/reports/cash-flow-read-repository.js
M apps/api/src/modules/reports/cash-flow-read-routes.js
M apps/api/src/modules/reports/cash-out-summary-domain.js
M apps/api/src/modules/reports/cash-out-summary-read-repository.js
M apps/api/src/modules/reports/cash-out-summary-read-routes.js
M apps/api/src/modules/reports/cash-out-summary-transactions-routes.js
M apps/api/src/modules/reports/report-export-routes.js
M apps/api/src/modules/reports/report-export-service.js
M apps/api/src/modules/transactions/financial-transaction-read-repository.js
M apps/api/src/modules/transactions/financial-transaction-read-routes.js
M apps/api/src/server.js
M apps/api/test-support/cash-out-summary-fixture.js
M apps/api/test/account-movement-read-repository.test.js
M apps/api/test/allocation-movement-read-repository.test.js
M apps/api/test/cash-flow-read-repository.test.js
M apps/api/test/cash-out-summary-read-repository.test.js
M apps/api/test/cash-out-summary-transactions.test.js
M apps/api/test/dashboard-read-repository.test.js
M apps/api/test/financial-posting-routes.test.js
M apps/api/test/financial-transaction-read-routes.test.js
M apps/api/test/report-export-service.test.js
M apps/web/src/services/account-movement-report.js
M apps/web/src/services/allocation-movement-report.js
M apps/web/src/services/cash-flow-report.js
M apps/web/src/services/dashboard.js
M apps/web/src/services/financial-transactions.js
M apps/web/src/utils/transaction-detail.js
M apps/web/src/utils/transaction-history.js
M apps/web/src/views/AccountMovementReportView.vue
M apps/web/src/views/AllocationMovementReportView.vue
M apps/web/src/views/CashFlowReportView.vue
M apps/web/src/views/FinancialTransactionDetailView.vue
M apps/web/src/views/FinancialTransactionsView.vue
M apps/web/src/views/OverviewView.vue
M apps/web/test/cash-flow-report-view.test.js
M apps/web/test/dashboard-view.test.js
M apps/web/test/transaction-detail-view.test.js
M apps/web/test/transaction-history-view.test.js
M packages/contracts/src/constants.js
M packages/contracts/src/index.js
? apps/api/integration/cash-in-revision-acceptance.integration.mjs
? apps/api/integration/cash-in-revision-browser.mjs
? apps/api/integration/cash-in-revision-posting.integration.mjs
? apps/api/scripts/cash-in-revision-indexes.mjs
? apps/api/src/modules/reports/cash-in-reporting-read.js
? apps/api/src/modules/transactions/cash-in-revision-domain.js
? apps/api/src/modules/transactions/cash-in-revision-indexes.js
? apps/api/src/modules/transactions/cash-in-revision-read.js
? apps/api/src/modules/transactions/cash-in-revision-repository.js
? apps/api/src/modules/transactions/cash-in-revision-routes.js
? apps/api/src/modules/transactions/cash-in-revision-serialization.js
? apps/api/src/modules/transactions/cash-in-revision-service.js
? apps/api/test-support/cash-in-revision-fixtures.js
? apps/api/test/cash-in-revision-domain.test.js
? apps/api/test/cash-in-revision-posting.test.js
? apps/api/test/cash-in-revision-read.test.js
? apps/api/test/cash-in-revision-reporting.test.js
? apps/web/src/components/transactions/CashInRevisionActions.vue
? apps/web/src/services/cash-in-read-contract.js
? apps/web/src/services/cash-in-revision-recovery.js
? apps/web/src/services/cash-in-revision.js
? apps/web/test-support/cash-in-revision-dom.mjs
? apps/web/test-support/cash-in-revision-fixture.js
? apps/web/test-support/cash-in-revision-live-dom.mjs
? apps/web/test/cash-in-revision-read.test.js
? apps/web/test/cash-in-revision-view.test.js
? apps/web/test/cash-in-revision.test.js
? docs/acceptance/cash-in-revision-final-acceptance.md
? docs/design/cash-in-reversal-correction.md
? docs/design/cash-in-revision-frontend.md
? docs/design/cash-in-revision-posting.md
? docs/design/cash-in-revision-read-compatibility.md
? packages/contracts/src/cash-in-reporting.js
```

## Final acceptance and manual environment cleanup

The final developer approval confirms all manual functional and visual scenarios
PASS and approves TR-05/TR-06/TR-07 closure. The automated browser connector
remained unavailable; no screenshots or automated visual acceptance are claimed.
Financial scenario evidence, hashes and test results above are preserved.

The documented STOP mechanism completed cleanup for the exact owned namespace
`zhr_tr05_test_c9c5d34af1cb4fd084a158bc098d29d4`. Its owner-only
`completed.json` records `closed:true`, `originalsUnchanged:true`,
`productionAccess:false`, one synthetic reversal root and separate physical /
allocation totals of 230,000 each. These are observed cleanup values, not an
invented reconstruction of every developer browser interaction. Loopback ports
4178/4179 stopped listening. No unrelated database, process or file was deleted.
Cleanup evidence SHA-256:
`bc65e3d569caf99b4683fee4021c8474fd0477f4b7670279c1b033ffe3d55573`.
The final release-preparation document records fresh verification and remaining
production gates. Earlier stage inventory/test counts remain historical records.

## Production closure — TR-08 and ZHR-FIN-FEATURE-001 CLOSED

On **4 December 2026**, the owner reported production deployment and functional
acceptance complete and instructed closure with explicit exceptions. Deployed
implementation: `main` / `68a09df8d0bf26233ee2d11381435721fe14cd86`, production
working tree reported clean, deployment directory `/srv/zhr-finance`, application
URL [https://finance.zhrleather.com](https://finance.zhrleather.com).

| Stage | Recorded result | Evidence basis |
| --- | --- | --- |
| TR-08A Pre-deployment Verification | PASS | Owner-supplied production report |
| TR-08B Backup & Restore | **SKIPPED — User Approved** | Explicit owner waiver; no verified restore evidence |
| TR-08C Reader-compatible Deployment | PASS | Owner-supplied production report |
| TR-08D Reader Compatibility | PASS | Developer confirmation |
| TR-08E Index Provisioning | PASS | Owner reports successful provisioning and post-provision readiness check |
| TR-08F Controlled Writer Activation | PASS | Owner-supplied production report |
| TR-08G Production Functional Acceptance | PASS | Developer confirmation; no independently verified posting results claimed |

The owner reports `CASH_IN_REVISION_WRITES_ENABLED=true`, database target
`zhr_finance_v2`, active systemd service, API health OK and database readiness
ready. Writer activation restart: **4 December 2026, 14:54:32 WIB**; process ID
**9680**; memory **51.9 MB** after activation. No startup errors were observed in
logs according to the supplied report. These are point-in-time supplied facts,
not independently inspected live process/log or load-performance measurements.

All previous synthetic financial integrity evidence remains unchanged. No
production transaction IDs, amounts, ledger reconciliations, screenshots or
independent posting proof were supplied or invented for this closure. The
previous automated browser connector remained unavailable; prior manual visual
acceptance is attributed to developer confirmation.

Closure exceptions and remaining technical backlog:

- Backup/restore verification explicitly waived by the owner for this release;
  skipped does not establish a usable backup, restore result or recovery point.
- Production performance acceptance remains unverified; local timing and the
  supplied 51.9-MB process memory observation are not production certification.
- Natural failover and crash durability remain unverified.
- Correction-chain limit error handling remains backlog: 64 traversal rounds;
  the tested linear fixture permits 62 corrections, then fails atomically with
  the existing HTTP 500 `INTERNAL_ERROR` behavior. No new business limit is added.
- Vite bundle optimization remains backlog; prior build warning **553.05 kB**.
- Reader-compatible recovery after new transaction types persist remains required;
  never blindly revert to `a90cb88` or overwrite subsequent legitimate financial
  transactions using an older backup.

This production-closure change is documentation only. It does not redeploy the
application, toggle the writer, provision indexes or access production. Production
remains reported as deployed at implementation commit `68a09df8d0bf26233ee2d11381435721fe14cd86`;
a later documentation commit does not imply a new production deployment. Detailed
release/rollback instructions and the matching closure record are preserved in
`docs/acceptance/cash-in-revision-release-preparation.md`.
