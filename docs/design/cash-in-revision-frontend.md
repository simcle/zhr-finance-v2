# TR-05 — Cash In revision frontend

Status: implementation and functional verification complete; actual browser visual
acceptance remains pending. No TR-06, commit, push or deployment is included.
Baseline: main / a90cb885d9ddb11f46d2cac51a299b214a96fd70, 50 modified / 21
untracked, 71 pending files, +3,668 / -177. All approved TR-02/TR-03/TR-04 work is
retained. The only backend amendment is the separately approved additive capability
envelope and related wiring/tests. Financial transaction DTOs and all four revision
endpoint contracts are unchanged.

## Capability amendment

Existing `GET /api/v1/transactions/:id` retains `transaction` and adds:

```json
{
  "capabilities": {
    "cashInRevision": { "available": false }
  }
}
```

The boolean is true only for the current authenticated ACTIVE ADMIN when the
injected writer is enabled, initialized and its existing `authorize()` check
succeeds. That method remains the sole authority for its existing readiness/index
checks. No provisioning, financial write, separate endpoint or frontend enable flag
is introduced. Disabled/unready/missing writer and any failed probe return false;
FINANCE/VIEWER return false without invoking a probe. Existing detail reads remain
available on a probe error. Startup enforcement and default-disabled wiring remain
unchanged.

Successful/failed probes are cached for five seconds per route registration, with
concurrent requests sharing one in-flight probe. Disabled/unready state is checked
before using cache and after an awaited probe. This prevents repeated index discovery
on every detail request. It is informational, bounded cached readiness, not a
continuous availability guarantee, authorization grant, fund reservation or promise
that an eventual write will succeed. An administrative index drop or network failure
can occur after observation; every preview and commit independently enforces existing
live authorization/readiness and financial rules. Administrative DDL must remain
separate from financial execution as documented in TR-04.

Frontend capability parsing accepts only an explicit boolean true in valid objects;
missing, null, array, string and numeric alternatives fail closed. The existing
getFinancialTransaction() default return value is unchanged; the detail page opts
into an envelope result. Capability is separate from source eligibility.

Eligibility requires ACTIVE ADMIN, available writer, POSTED CASH_IN and an unresolved
source. Explicit REVERSED/CORRECTED sources and reversal records are excluded.
An unrelated legacy Cash In may omit resolutionState: the approved TR-03 contract
explicitly defines that omission as NONE. It is supported only without revision
relationship/operation fields. A replacement requires its own valid explicit NONE;
missing replacement resolution fails closed. A valid replacement can be revised
again; capability alone cannot make an ineligible source actionable.

## User journeys

Transaction Detail supplies Correct Transaction / Reverse Transaction actions;
there is no new sidebar entry or History redesign. Existing source records remain
immutable and POSTED; derived states, historical reason/policy and full relationship
links remain visible through the approved TR-03 view.

Correction opens a Headless UI dialog showing original transaction number/full ID,
amount, current account identity where available (otherwise original account ID),
and historical policy reference. Only corrected amount and mandatory reason are
editable. Existing AppRupiahInput provides integer digit editing/formatting; safe
positive amount parsing uses BigInt and rejects the original amount. Reasons are
trimmed and validated to the backend's 1–500 character rule. No account, original
business date, policy, distribution or actor is sent by the user.

Full reversal uses the same summary and reason but has no editable amount field.
The explanation states that a compensating transaction is created; the original
is not deleted. Partial reversal is not offered.

Tinjau dampak calls only the corresponding backend preview endpoint. The review
shows positive gross reversal/replacement amounts, signed net adjustment, historical
policy ID/version, snapshot time and each physical/LEAF before, credit, debit and
estimated after value. Values and distribution are returned by the backend; client
BigInt checks validate DTO consistency, not calculate an authoritative allocation.
Full owner IDs are retained; LEAF names are not invented from IDs.

Preview does not reserve funds. Changing either raw field invalidates preview and
confirmation immediately. A request generation/session check discards late or
out-of-order responses, closed-dialog responses and old-route/user responses.
Preview success never dispatches a commit. The form remains editable until an
operation is submitted; editing requires another preview. Errors show no speculative
negative-balance eligible preview.

Explicit Konfirmasi correction / Konfirmasi full reversal creates one UUID v4 for
that normalized confirmed intent, persists it before dispatch and sends the existing
exact endpoint payload. Synchronous submission locking prevents duplicate clicks.
Correction is described as one atomic operation, not two independently committed
transactions. No financial action occurs on mount, route/session change, preview
success or response ambiguity.

On a validated receipt the modal closes and the page displays the immutable operation
receipt, original/reversal/optional replacement links, reason, posting time and signed
net effect. A committed event refreshes authoritative detail/ledger/resolution data.
The resolved source cannot be compensated again. Replay is explicitly labelled and
states that it adds no new movement. Linked replacement navigation preserves that
replacement's separate eligibility and state.

## Recovery and session isolation

Uses the existing supported mechanism: per-user **sessionStorage**, canonical frozen
financial intent and a dispatch guard. No localStorage, credentials, IndexedDB,
new cookie or new persistence platform is introduced. Revision uses a distinct key
so it cannot overwrite an ordinary Cash In attempt:

`zhr-finance:pending-cash-in-revision:v1:<authenticated-user-id>` plus `:guard`.

Stored data is limited to actor ownership, phase, exact source/operation/reason/
corrected amount/key and, after success, the validated public receipt. No private
backend metadata, passwords, tokens or preview balance arrays are stored.

The key is generated only on explicit confirmation. Unknown/network/5xx/malformed
success and idempotency-conflict outcomes retain the exact key and normalized
intent. The form and new compensation actions remain locked across source navigation
and component reload; no source or reason change can turn recovery into a new intent.
The banner shows the frozen source, reason, replacement amount where relevant and
operation key. Explicit Retry percobaan yang sama invokes the same POST, not a new
operation. No automatic retry or polling occurs. A retry of an already committed
source is allowed for receipt recovery even though new-action eligibility is now
resolved; backend actor/key replay is authoritative.

A definitive initial 400/403/404 or non-idempotency 409 permits editing after the
rejected attempt is removed. The same error after an earlier uncertain dispatch
cannot prove that earlier operation rolled back: the pending key remains locked.
401 retains recovery while existing auth invalidation/login redirect runs. In-flight
responses from an obsolete session never render or navigate for another user;
confirmation evidence may still be saved only in its original actor namespace.
Another user/VIEWER cannot see or dispatch that ADMIN recovery through this UI.

Dispatch guards make a reload during dispatch uncertain rather than a fresh intent.
Validated saved receipts prevent a fresh operation on the same original. Malformed
storage, identity mismatch or persistence failure blocks new operations. A verified
success remains success if subsequent local storage fails, with a block warning;
it is not converted into a financial rejection. sessionStorage is tab-scoped and
not encrypted security storage; backend RBAC, hashes, unique claims and guards remain
the authority across tabs and devices. Closed-tab/browser-session storage loss is an
existing mechanism limitation; do not reconstruct a new intent/key as recovery.

## Error presentation

Raw backend messages, database/index details and stack traces are not rendered.

| Contract | Indonesian UI behavior |
| --- | --- |
| Invalid/same/unsafe amount | Field error; no preview or commit. |
| Empty/oversized reason | Field error; no preview or commit. |
| 400 VALIDATION_ERROR | Nominal/alasan rejected; preserve editable values after definitive initial rejection. |
| 409 CONFLICT | Source may already be revised, owner ineligible or financial state changed; request refreshed detail/check. |
| 409 INSUFFICIENT_BALANCE | Physical Account or individual Allocation LEAF balance insufficient. |
| 409 IDEMPOTENCY_CONFLICT | Keep intent locked and request History/operator reconciliation. |
| 404 | Source not found or writer disabled; do not guess which when endpoint cannot distinguish. |
| Preview 500/503 | Sanitized original-data/historical-policy/service validation or writer-unavailable guidance. |
| Posting 5xx/network/invalid receipt | Unknown, keep key/intent, offer only explicit same-attempt recovery. |
| 503 COMMIT_OUTCOME_UNKNOWN | Unknown, not an ordinary rejection; keep writer capability separate from this outcome. |
| 401/403 | Existing login/session/role handling; unresolved earlier intent is retained. |

The approved backend deliberately uses shared codes for physical vs Allocation
insufficiency, owner-vs-resolution conflicts and original-data-vs-historical-policy
failures. UI messages identify those supported alternatives without fabricating the
specific owner or internal cause. No response/error contract was expanded for labels.

## UI, accessibility and actual browser status

The dialog reuses Headless UI focus trapping, Escape/outside cancellation and focus
restoration. Dismissal is blocked during in-flight submission. Pending operations
remain persisted when navigation/unmount occurs. Labels, errors, table caption,
scrollable impact region, live status and linked full IDs are provided. Controls
use 40px height, 5px radius and border-only input focus; panel radius8px and max85vh,
width up to920px. The body/table scroll independently and stack on narrow screens.
Colors use existing semantic tokens, preserving theme compatibility without a new
design system. The current repository does not provide a global dark theme switch
or dark palette; this task does not invent one.

**Actual browser visual status: NOT VERIFIED.** Browser inventory reported no
connected browsers and `The browser access host is unavailable`. Native Chrome was
available for inspection, but navigation/actions repeatedly encountered external
window changes; no reliable isolated application journey or screenshot was captured.
Existing production Finance tabs were not selected, production was not accessed,
and no visual PASS is claimed. Desktop/mobile pixel layout, browser overflow and
actual light/dark rendering remain pending.

The mounted DOM tests exercise real Vue/Headless UI behavior and accessible focus;
CSS breakpoint/token assertions are structural tests, not screenshot/geometry proof.
The isolated mounted-to-real-HTTP tests below are functional integration, not a
real-browser substitute.

## Isolated real-backend evidence and reproduction

Only explicit opt-in test programs are added; neither is run by npm test or normal
startup. The fixture harness verifies the pinned test replica set/process fingerprint,
private owner-checked0600 config, authenticated test identity, fresh namespace
absence, exclusive filesystem reservation and random DB ownership marker before
financial fixture writes. It uses actual existing services to create synthetic
Cash In/Cash Out, policy/account data and test ADMIN/VIEWER sessions. Loopback alone
is not accepted as isolation evidence. No ambient production URI or production
configuration is read. Both Vite proxies target only the harness-owned APIs.

A disabled-writer instance serves port4179; the enabled isolated instance serves
port4178. A test-only wrapper simulates lost response **after actual MongoDB commit**
for the UNKNOWN fixture. This simulation is never added to production service code.
No original financial posting services, financial guards or actual revision endpoints
are modified by this harness.

On the already provisioned/pinned local test environment, with Node24+ and normal
repository dependencies:

```sh
TR05_NAMESPACE="$(node --input-type=module -e \
  "import {randomUUID} from 'node:crypto'; console.log('zhr_tr05_test_'+randomUUID().replaceAll('-',''));")"
env -u MONGODB_URI -u MONGODB_DATABASE -u MONGODB_DB -u NODE_OPTIONS \
  NODE_ENV=test ZHR_TR05_TEST_DATABASE="$TR05_NAMESPACE" \
  ZHR_TR05_WRITE_APPROVAL="$TR05_NAMESPACE" \
  node apps/api/integration/cash-in-revision-browser.mjs
# In another terminal, same newly created namespace (not a new fixture process):
env -u MONGODB_URI -u MONGODB_DATABASE -u MONGODB_DB -u NODE_OPTIONS \
  NODE_ENV=test ZHR_TR05_TEST_DATABASE="$TR05_NAMESPACE" \
  ZHR_TR05_WRITE_APPROVAL="$TR05_NAMESPACE" \
  node --test apps/web/test-support/cash-in-revision-live-dom.mjs
# Deterministic awaited cleanup after verification:
touch "infra/m033b/.local/$TR05_NAMESPACE/STOP"
```

Browser fixture login: admin@tr05.example.invalid / Synthetic-TR05-Only-123!;
VIEWER uses viewer@tr05.example.invalid with the same **public synthetic test-only**
password. These are not production credentials. Source URLs and process/ownership
information are written into private `.local/<namespace>/browser.json`. Only those
loopback origins and generated source IDs belong to the test. Reserved namespace
directories remain after cleanup and are never reused. A different machine requires
its own reviewed/pinned isolated test setup; never substitute a production URI.

Final namespace: `zhr_tr05_test_318783f873854a43b820b922d0e98bb3`.
Mounted-to-real-backend result: **8 PASS** (seven scenarios plus parent), 46 recorded
application API requests. Scenarios cover original Detail/preview/correction,
replacement navigation/full reversal, independent full reversal, insufficient funds
without commit, lost committed response/remount/same-key replay, disabled writer
preserving reads and actual authenticated VIEWER exclusion.

Original records, original physical/Allocation ledgers and immutable policy snapshots
have matching before/after BSON hashes. Four distinct reversal roots were persisted;
final physical total and unique LEAF total are each Rp90,000, counted separately.
Final STOP cleanup reverified ownership/deployment, checked immutability, dropped
only the owned disposable database and exited0 before writing completed evidence.

Private evidence SHA-256 (no credentials or fixture dumps committed):

- browser.json: `6b5957480e874f09aeef88510626ec6df4cf8877e216e7f4a9a819ebe1166f41`
- live-dom.json: `a26865c23302ebad1be5fb6454b8fb07c3563193613c79d4758d5d3f9604d572`
- completed.json: `55d0e6718b28278d6698eae0cb59d09f0f6fc4388421474a34ae2fefc9641611`

Development findings were corrected before final acceptance: legacy implicit NONE
was initially treated as unavailable; real-backend verification exposed that UI
assumption and a regression now covers it. The live test wrapper now stops at the
first failing subtest and writes successful evidence only after all scenarios pass.
Vite signal handlers initially bypassed asynchronous fixture cleanup; those three
owned namespaces were independently fingerprint/manifest/fixture-identity verified
and removed. The final harness uses an explicit STOP file and verified awaited
cleanup. Every fixture process used a never-used namespace. Earlier failed evidence
is not represented as final PASS, and no production access occurred.

## Modified/new files and verification

Six existing pending files are extended; the other65 approved pending files remain
byte-identical to the TR-04 starting manifest. TR-05 adds ten files, for16 touched
files in this phase:

| File | Purpose |
| --- | --- |
| apps/api/src/app.js | Pass existing optional writer to existing read registration. |
| apps/api/src/modules/transactions/financial-transaction-read-routes.js | Add capability envelope and cached existing-authority probe. |
| apps/api/test/financial-transaction-read-routes.test.js | Capability authorization/cache/failure and compatibility regressions. |
| apps/web/src/services/financial-transactions.js | Opt-in capability read with unchanged default transaction return. |
| apps/web/src/views/FinancialTransactionDetailView.vue | Embed actions, capability and authoritative refresh/session-generation handling. |
| apps/web/test/transaction-detail-view.test.js | Preserve old reader tests with separately tested action component import. |
| apps/web/src/components/transactions/CashInRevisionActions.vue | Forms, preview, confirmation, receipt, navigation and recovery UI. |
| apps/web/src/services/cash-in-revision.js | Strict exact request/response, eligibility, amount and error adapter. |
| apps/web/src/services/cash-in-revision-recovery.js | Actor-scoped frozen intent/key and recovery state. |
| apps/web/test/cash-in-revision.test.js | Service/eligibility/storage/idempotency regression. |
| apps/web/test/cash-in-revision-view.test.js | Mounted real Vue/Headless UI workflow/focus regression. |
| apps/web/test-support/cash-in-revision-fixture.js | Synthetic test DTOs and in-memory test storage. |
| apps/web/test-support/cash-in-revision-dom.mjs | Shared mounted SFC/JSDOM compiler setup. |
| apps/web/test-support/cash-in-revision-live-dom.mjs | Explicit mounted frontend to real owned HTTP/MongoDB verification. |
| apps/api/integration/cash-in-revision-browser.mjs | Positively isolated disposable fixture/API/Vite server and cleanup. |
| docs/design/cash-in-revision-frontend.md | Approved capability amendment, implementation and acceptance evidence. |

Fresh results (suites overlap; not counts of unique tests):

| Verification | Result |
| --- | --- |
| `node --test apps/web/test/cash-in-revision.test.js apps/web/test/cash-in-revision-view.test.js` | 116 PASS (includes28 mounted DOM cases). |
| `node --test apps/web/test/transaction-history-view.test.js apps/web/test/transaction-detail-view.test.js` | 34 PASS. |
| `node --test apps/web/test/cash-in-recovery.test.js apps/web/test/cash-out-recovery.test.js apps/web/test/book-transfer-recovery.test.js apps/web/test/reallocation-recovery.test.js` | 130 PASS. |
| `node --test apps/api/test/cash-in-revision-domain.test.js apps/api/test/cash-in-revision-posting.test.js apps/api/test/cash-in-revision-read.test.js apps/api/test/cash-in-revision-reporting.test.js apps/api/test/financial-transaction-read-routes.test.js` | 290 PASS. |
| Isolated live mounted command above | 8 PASS. |
| `npm test` | 5,088 PASS: API3,184; web1,882; existing mounted DOM1; contracts21. |
| `npm run build` | API, web, contracts PASS. |
| `node --check` on every pending JS/MJS and tracked/untracked whitespace checks | PASS. |

The TR-04 writer, four revision routes/DTOs, planner, all posting services, financial
ledgers/guards, historical policy, idempotency hashing and reporting formulas are
byte-identical to the approved TR-04 manifest. 39 existing protected domain/security
modules also remain byte-identical to HEAD. No package/lockfile, dependency, sidebar,
reporting calculation or production flag is modified. Existing Vite chunk warning
remains; current application chunk552.70kB (>500kB). No optimization or production
performance certification is claimed.

## Remaining acceptance and TR-06 recommendation

Functional implementation is ready for review; actual browser visual acceptance
remains blocked by unavailable reliable browser access. No screenshots, real mobile
geometry, complete browser History journey, actual dark palette or native browser
reload/logout interactions are claimed. Mounted session/reload/focus and real HTTP
session/authentication evidence are documented separately above. Natural network
partition, primary failover, tab-loss recovery and production load are not proven.
SessionStorage loss requires existing History/operator reconciliation, not a new-key
compensation guess. TR-04 deployment/index/readiness and compatible-reader rollback
prerequisites still apply; production performance acceptance remains outstanding.

Proposed TR-06, requiring separate approval: reconnect controlled browser access;
run the isolated full History→Detail→preview→confirmation→receipt→replacement journey;
inspect desktop/mobile/light/dark rendering and overflow; exercise outside click,
keyboard/focus, reload/navigation/logout-login, disabled/readiness changes and explicit
same-key recovery; verify no duplicate movements and balances through authoritative
readers/CSV. Review the complete pending diff and operational rollback/recovery plan
before separately approved release. Do not activate production writer or deploy as
part of TR-05.

Final Git review: branch main; HEAD remains
`a90cb885d9ddb11f46d2cac51a299b214a96fd70`; 50 modified / 31 untracked, 81
pending files including preserved prior phases. Nothing staged. Complete pending
diff including untracked files: +4874 / -189 lines. No commit, push,
deployment, production access or production writer activation was performed.
