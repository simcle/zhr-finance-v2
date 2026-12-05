# Cash Out revision frontend — CO-05

Implementation and functional verification: 5 December 2026 (WIB). Submitted for CO-05 review. Live-browser visual acceptance remains pending. No CO-06, commit, push, deployment, production access or production writer activation is included.

## Baseline and authority

Branch `main`, HEAD `32e91cc1aa77df055c70485d61c9a07e39f02d6e`. Initial worktree: 55 modified / 26 untracked, 81 pending files, +3,514 / −205 including untracked, nothing staged. Inventory and SHA-256 hashes of all 81 pending files and 479 tracked files were captured before editing.

Authority: [CO-02](cash-out-reversal-correction.md), [CO-03](cash-out-revision-read-compatibility.md), [CO-04](cash-out-revision-posting.md). Existing [Cash In revision frontend](cash-in-revision-frontend.md) supplies the interaction/design reference. Its financial presentation and recovery implementation are not generalized or modified. Actual Cash Out preview/receipt DTOs remain unchanged.

## Frontend architecture and eligibility

`CashOutRevisionActions.vue` is embedded additively in Transaction Detail beside the existing Cash In component. Dedicated Cash Out modules own request/response validation, capability parsing and recovery. Existing Rupiah input, Headless UI Dialog, formatting and authenticated API client are reused. No navigation item, ordinary Cash Out redesign, generic revision framework or client financial planner is introduced.

Actions require authenticated ACTIVE ADMIN, explicit validated Cash Out capability true, valid POSTED CASH_OUT, safe positive amount and owner identities, and unresolved source. Explicit NONE is required for a replacement. Legacy unrelated ordinary Cash Out may omit resolution only without revision relationship/operation fields, consistent with CO-03. Resolved/compensated sources, reversal/other types, malformed source data, FINANCE/VIEWER, unavailable capability and conflicting pending Cash Out intent cannot initiate a new operation. Capability does not imply source eligibility or authorization.

The existing `cashInRevision.available` parsing and component are unchanged. `getFinancialTransaction(..., {includeCapabilities:true})` adds a separate `cashOutRevisionAvailable`; its default transaction-only return remains unchanged. Both disabled, CI-only, CO-only and both-enabled combinations are tested through real mounted Detail and actual HTTP capabilities. One family cannot replay, clear or use the other family's storage. These are independent operation namespaces, not a new application-wide lock on every financial workflow.

## Exact API integration

All requests use the existing relative-path authenticated client with same-origin credentials, no-store and JSON bodies. Four POST paths under `/api/v1/transactions/:id`:

| Path | Exact body |
| --- | --- |
| `/cash-out/reversal/preview` | reason |
| `/cash-out/reversal` | reason, idempotencyKey |
| `/cash-out/correction/preview` | reason, correctedAmount |
| `/cash-out/correction` | reason, correctedAmount, idempotencyKey |

Unknown fields, unsupported operation, invalid IDs/key, non-integer/unsafe/nonpositive amounts and invalid reason types are rejected before dispatch. Reason is trimmed to 1–500 characters. The form also rejects correction equal to the original amount. It sends no owner, balance, sequence, actor, time, policy or distribution override.

Successful envelopes and preview/receipt field sets are validated exactly against CO-04. Preview validates current ACTIVE owner metadata, exactly one LEAF impact, zero-or-positive safe balances, reversal-first movement order, owner matching, original/corrected amount, signed `netChange = A − C`, and exact BigInt transition consistency. These are response-contract checks; every displayed amount comes from the backend. Receipt validates operation/source/intent, IDs, distinct relationships, actor, posting time, resolution, replay boolean and signed amount consistency. Unknown fields or inconsistent financial response data fail closed.

`apiRequest` gains only an opt-in `includeErrorDetails` option, used by this Cash Out service. It preserves an allowlisted public `details.outcome` string and drops other metadata. Default callers retain the previous error shape; credentials, headers, session and transport behavior are unchanged. This is needed because the previous adapter discarded CO-04's authoritative Physical-versus-Allocation error distinction. No backend error contract was changed.

## Forms, preview and confirmation

Both dialogs show immutable original number/full ID, amount, account reference, Allocation reference, description and original WIB business time. Before preview, unavailable Allocation names/paths fall back to the original full ID. The server preview supplies its current LEAF name. Detail DTO does not provide a hierarchy path; no parent/path is invented or extra backend join added. The presentation accepts an authoritative path when a caller actually has one.

Correction edits only AppRupiahInput amount and mandatory reason. Full reversal has no editable amount; authoritative reversal amount comes exclusively from preview. Explanation states that the original stays POSTED, a compensating transaction restores the recorded debit to the same original owners, and ledger compensation is not a bank refund or money transfer by this application.

Tinjau dampak only calls preview. The review displays both owner names/IDs, before/intermediate/final balances, reversal credit, optional replacement debit, signed net balance effect, audit reason and snapshot time. Ordering is **Reversal IN → Replacement OUT**; full reversal omits replacement presentation. It explicitly states that preview reserves no funds and does not guarantee success.

Changes to amount, normalized reason, operation, source/route, relevant transaction state, capability, session/user or lifecycle invalidate preview and confirmation. Whitespace-only reason changes preserving the same normalized intent do not create a different intent. Generation/session/route guards reject late or out-of-order responses. Capability loss closes the dialog; route-only changes invalidate before the next source GET completes. Unmount invalidates outstanding UI work.

Successful preview exposes a separate explicit confirmation button. No commit occurs on mount, preview completion, navigation, login or recovery. Confirmation creates one UUID v4, freezes normalized intent, persists it, then dispatches. Synchronous pending/submission locks prevent repeated clicks, Enter or concurrent events from sending a second operation. A changed form requires another successful preview.

## Error handling and refresh

Only sanitized Indonesian guidance is rendered, never raw backend messages or private metadata.

| Error | Behavior |
| --- | --- |
| 400 validation / local invalid amount or reason | Field/request guidance; no implicit submission |
| 401 | Existing session invalidation and login redirect; unresolved key retained |
| 403 | Permission/session guidance; no UI authorization bypass |
| 404 | Missing source guidance |
| INSUFFICIENT_BALANCE + Physical outcome | Physical Account insufficiency shown explicitly |
| INSUFFICIENT_BALANCE + Allocation outcome | Allocation LEAF insufficiency shown explicitly |
| NOT_ELIGIBLE / ACCOUNT_UNAVAILABLE / ALREADY_COMPENSATED | Source/owner conflict guidance and definitive-conflict source refresh |
| BALANCE_OVERFLOW / COUNTER_OVERFLOW | Safe amount/sequence limit guidance |
| 409 REVISION_LIMIT_EXCEEDED | Supported history limit reached; no automatic retry, new-key advice or persisted-data bypass |
| 409 IDEMPOTENCY_CONFLICT | Intent/key remain locked; History/operator reconciliation |
| CASH_OUT_REVISION_DISABLED / REVISION_NOT_READY | Separate writer availability guidance; preserve unresolved attempt |
| Invalid financial data / malformed preview | Preview fails closed without posting |
| Network / 5xx / COMMIT_OUTCOME_UNKNOWN / malformed possible success | Treat as uncertain and retain exact intent/key |

A definitive initial 400/403/404 or non-idempotency 409 can clear the matching rejected intent. The same response after an earlier uncertain dispatch cannot prove rollback and does not release the key. Initial writer-unavailable 503 is conservatively retained rather than guessed to be a rollback. Preview/commit never automatically retries.

Definitive commit conflict refreshes Detail. A source-scoped notice survives parent loading/reset so the rejection remains visible. A late result from a different route/session cannot render an old rejection or refresh the new route. Confirmed financial success remains success if later Detail/ledger GETs fail; no financial request is repeated to repair a read failure.

## Authoritative receipt and ledger evidence

The validated receipt shows operation, original/reversal/optional replacement links, original/replacement amounts, IN/OUT sequence, signed owner balance effect, posting timestamp, audit actor, derived resolution and replay indicator. It explains that replay adds no new movement and the original remains POSTED. Detail is refreshed, resolved source actions disappear, and a valid linked replacement can be revised separately.

**CO-04 receipt has no final-balance fields.** The frontend does not invent them or reuse stale preview balances as actual results. After confirmed success, it reads existing original Detail plus reversal and optional replacement ledger endpoints. It validates single matching owner entries, direction/amount/transition and consecutive correction sequences, then displays their authoritative `balanceAfter`. These values are operation ledger context, not current balances after subsequent transactions. A failed evidence GET produces a read-only retry button; it never repeats posting or downgrades the receipt to failure.

## Recovery and ownership

Distinct actor-scoped sessionStorage keys:

`zhr-finance:pending-cash-out-revision:v1:<userId>` and `:guard`.

Only `{userId, phase, intent}` is stored. Intent contains source ID, operation, normalized reason, optional corrected amount and original client UUID. Phase is prepared/uncertain; dispatch guard marks an in-flight request as uncertain on reload. No tokens, credentials, hashes, balance arrays, full responses or resolved receipts are persisted. Receipts remain in memory.

Preparation persists before a potentially committing request. Unknown outcomes retain the exact frozen intent. Same-tab reload restores it without submission. New Cash Out revision operations stay blocked while that user's pending intent exists, even on another source route. Recovery requires an explicit same-attempt button, active ADMIN, available writer and navigation to the pending source. Resolved source eligibility does not block same-key receipt recovery.

Storage is checked for ownership before dispatch/clear/update. Old responses cannot overwrite or remove a newer pending key. Actor changes remove old UI/controller access; another user cannot see or dispatch the previous actor's intent. Relogin as the same eligible user restores the same intent without automatic retry. Storage unavailable, malformed, foreign, noncanonical or inconsistent guard state blocks new operations. Persistence failure before dispatch prevents posting; cleanup failure after a validated receipt preserves success and blocks unsafe new attempts.

Only the matching resolved operation is removed. Cash In revision namespace, controller, service and actions remain unchanged. Cross-tab copies, browser session loss, tab closure and cross-device recovery retain existing platform limitations: no durable backend recovery subsystem is added. Lost storage is not permission to guess a new key; use existing History/operator reconciliation. SessionStorage is not encrypted security storage or a cross-tab financial lock.

## UI and browser status

Existing semantic surface/text/border/primary tokens, 40px controls, 5px control radius, 8px modal radius, bounded 920px/85vh dialog, scrollable body/table and narrow-screen stacking follow the Cash In reference. Headless UI retains focus trap, Escape/cancel and focus restoration; submission cannot be dismissed through cancel. No global CSS/theme token changes occur. The repository currently supplies a light root palette; no dark-theme switch or new palette is invented. Token compatibility is structural evidence, not verified dark-theme pixels.

Actual browser attempt: `cua.getState()` returned an empty browser inventory and **`Browsers: Error: The browser access host is unavailable`**. Native application inventory alone did not establish a controlled isolated browser session. No production tab was selected or accessed. No screenshot or visual PASS is claimed.

**Functional mounted/HTTP acceptance: PASS. Live-browser desktop/mobile/dark-theme/overflow acceptance: PENDING.** Mounted Headless UI focus and CSS tests do not replace actual browser geometry or visual inspection.

## Isolated integration and reproduction

`apps/api/integration/cash-out-revision-frontend.integration.mjs` is opt-in and excluded from normal npm test/startup. It uses actual mounted Transaction Detail, both real Vue revision components, actual frontend services, real cookie/session login, loopback HTTP API and the existing fingerprint-verified local MongoDB replica set. Node24+, repository dependencies and the existing reviewed local test environment are required; no packages or MongoDB server are installed.

Before writes: strict NODE_ENV=test and new `zhr_co05_test_<32 hex>` name plus matching WRITE_APPROVAL; reject ambient MongoDB URI/database overrides and NODE_OPTIONS; require owner-only 0600 regular non-symlink test config/password; pin test identity, replica set, loopback27019 and process fingerprint; verify authenticated identity and absent namespace; reserve a new private directory; create random DB ownership marker. Service clients are scoped to that database. Fixture reset/drop checks ownership. Only synthetic financial records and existing exact indexes are created in the owned database.

Default run starts API only on loopback4192 with the synthetic frontend Origin4193, tests, then closes its mounted app/server/client and drops/verifies absence of only its owned database. Reserved namespace directories and small private evidence files remain ignored and cannot be reused. No unrelated process is stopped.

```sh
node --input-type=module <<'JS'
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const name='zhr_co05_test_'+randomUUID().replaceAll('-','');
const r=spawnSync(process.execPath,
  ['--test','apps/api/integration/cash-out-revision-frontend.integration.mjs'],
  {env:{...process.env,NODE_ENV:'test',ZHR_CO05_TEST_DATABASE:name,
    ZHR_CO05_WRITE_APPROVAL:name},stdio:'inherit'});
process.exit(r.status??1);
JS
```

Ambient forbidden target variables must be absent; the harness rejects them rather than silently selecting another database. Do not substitute a production URI or reuse a prior namespace. Ports must be free; the harness does not kill other listeners.

Fresh successful final namespace: `zhr_co05_test_c31f6e57675d4ff798ffb14558f494fc`. Result: **12 PASS (11 subtests + parent)**, **105 mounted application requests** (not a total including native setup/login/probe requests). Scenarios: full reversal, lower correction, linked replacement reversal, higher correction, preview read-only fingerprints, stale preview rejection, actual lost success HTTP response/remount/explicit same-key replay, disabled writer, all four capability combinations, FINANCE/VIEWER isolation, and real 31-correction limit conflict without financial changes. Original records/ledgers/policies remain unchanged; actual owner guards reconcile independently with their ledger sequences and report net values. Lost-response hook destroys the socket after actual commit; it is test-only.

Final private evidence hashes:

- `functional.json`: `935f235f6e088a09c6ff09c95e9ee087f4065a3fa8a917137620268ca22a8631`
- `completed.json`: `318d76d191721e54a88785d9bce8909cae47f11466a2a89c88b1523f59de2b06`

Completion records owned database removed, servers/client closed, immutable originals matching and productionAccess=false. Earlier attempts are not final acceptance: real integration exposed the disappearing rejection notice, now covered by a mounted regression; a later chain fixture reused a funding ledger `_id` and failed during intentional fixture reconstruction. That attempt recorded originalsUnchanged=false during partial setup and still removed its owned database. Fixture IDs were corrected and the final run passed all invariants in a new namespace. No production source or financial posting contract was changed to accommodate these findings.

### Reproducible manual review for CO-06/CO-07

With separate approval for the next acceptance stage, use a fresh namespace and the command above with `ZHR_CO05_MANUAL_REVIEW:'true'` added to the child environment. After functional tests it resets a fresh synthetic source, starts repository Vite on loopback4193 and waits for an owned STOP marker. Read private `.local/<namespace>/manual.json` for the owned source URL. Synthetic login is `admin@co05.example.invalid` / `Synthetic-CO05-Only-123!`; FINANCE/VIEWER use the matching role email and same public test-only password. These are disposable test credentials, never production credentials.

1. Open only the owned loopback origin. Inspect Detail actions and immutable source fields.
2. Inspect lower/higher correction, full reversal with no amount input, reason validation and cancellation.
3. Review both owners' exact before/intermediate/final values, IN→OUT order and no-reservation warning; confirm only an intended synthetic operation.
4. Inspect receipt, read-only ledger evidence, replay label and related Detail navigation. Verify resolved source remains POSTED and replacement has independent eligibility.
5. Inspect mobile widths, light styling/token-compatible dark environment if one is provided, horizontal overflow, keyboard focus/trap/Tab/Escape and restoration. Do not claim a dark theme exists where it does not.
6. Exercise controlled session/reload/recovery and failure scenarios using only reviewed test hooks; never modify production or guess a new key. The automated suite's response-loss/disabled/chain scenarios are functional evidence, not automatically reproduced by the single reset manual source.
7. Stop using `touch infra/m033b/.local/<owned-namespace>/STOP`; await test process completion and verify its matching `completed.json`. Do not reuse the namespace or kill unrelated listeners. No manual review environment was left running by this CO-05 task.

## Fresh verification

| Suite | Result |
| --- | --- |
| CO-02 domain | 202 PASS |
| CO-03 core read/reporting/frontend | 84 PASS |
| CO-04 writer/HTTP | 113 PASS |
| Combined protected focused command | 399 PASS |
| CO-05 service/eligibility/recovery/ledger | 144 PASS |
| CO-05 mounted real Vue/Headless UI | 44 PASS |
| CO-05 focused total | 188 PASS |
| Cash In revision service/recovery/mounted regression | 126 PASS |
| Ordinary Cash Out service/form/review/catalog/recovery regression | 142 PASS |
| Actual mounted frontend → HTTP → MongoDB | 12 PASS |
| Workspace API | 3,561 PASS |
| Workspace frontend | 2,111 PASS |
| Workspace existing mounted DOM | 1 PASS |
| Workspace contracts | 21 PASS |
| Workspace total (`npm test`) | 5,694 PASS, 0 failures/skips |
| API/web/contracts (`npm run build`) | PASS |
| `node --check` on all pending JS/MJS, including untracked | 81 PASS |
| Tracked and untracked whitespace checks | PASS |

Focused suites overlap workspace totals. Opt-in MongoDB integration is separate. CO-04 MongoDB73 and CO-03 MongoDB15 are previously approved evidence, **not rerun or represented as fresh CO-05 results**. Legacy Cash In opt-in live harness was not rerun; its import map only registers the new independently tested Cash Out sibling as a stub in that CI-only test. No existing assertions were removed or weakened. Fresh CO-05 real integration mounts both actual components and exercises their independent capabilities; existing CI financial posting is protected unchanged.

Existing Vite application chunk warning remains, now 592.21kB (>500kB). No bundle/performance optimization was performed. Syntax and tracked/untracked whitespace review are part of final verification; no generated bundles are added to Git.

## Changed files and protected scope

Five existing files:

- `apps/web/src/services/api.js` — opt-in public error outcome allowlist, default behavior unchanged.
- `apps/web/src/services/financial-transactions.js` — additive independent capability result only.
- `apps/web/src/views/FinancialTransactionDetailView.vue` — Cash Out sibling and separate availability/refresh wiring.
- `apps/web/test/transaction-detail-view.test.js` — register new sibling in the existing isolated Detail compiler; assertions unchanged.
- `apps/web/test-support/cash-in-revision-live-dom.mjs` — same minimal import-map update for legacy CI-only harness; assertions unchanged.

Nine new files:

- `apps/web/src/components/transactions/CashOutRevisionActions.vue`
- `apps/web/src/services/cash-out-revision.js`
- `apps/web/src/services/cash-out-revision-capability.js`
- `apps/web/src/services/cash-out-revision-recovery.js`
- `apps/web/test-support/cash-out-revision-fixture.js`
- `apps/web/test/cash-out-revision.test.js`
- `apps/web/test/cash-out-revision-view.test.js`
- `apps/api/integration/cash-out-revision-frontend.integration.mjs`
- `docs/design/cash-out-revision-frontend.md`

Of the initial81 pending files, **79 remain byte-identical**. Only the already-pending frontend financial-transactions service and Detail view receive the additive wiring above. Of479 tracked baseline files, **474 remain byte-identical**; the other three changed tracked files are the API client and two test import maps. All97 backend production source files and all8 existing contracts-package files remain byte-identical. CO-02 planner/tests/design, CO-03 formulas/CSV contracts, CO-04 writer/repository/routes/DTOs/readiness/sequences, financial guards/ledgers, CI posting/revision backend, policy/snapshots, hierarchy BUG-001 fix, auth/session and production configuration remain unchanged. Existing CI frontend service, recovery and action component are byte-identical. No dependencies, environment files, production credentials, fixture dumps or generated assets are included.

## Limitations and CO-06 requirements

CO-05 functional implementation is ready for review; actual browser visual acceptance is pending the unavailable browser connector. No screenshots, real mobile/dark geometry, natural network partition/failover, process-crash durability or production load acceptance are claimed. Mounted reload/session tests are not native browser-session evidence. Production performance remains unaccepted, and sessionStorage loss requires History/operator reconciliation.

CO-06 requires separate approval: actual controlled browser acceptance and complete financial/integrity end-to-end review, storage/session edge cases, readiness transitions and uncertain-outcome recovery, authoritative balance/report/CSV reconciliation, safe cleanup, and source/protected-scope review. Existing deployment, backup/restore, exact unique partial indexes, reader-compatible recovery and separately approved writer activation requirements remain. No CO-06, production access, deployment, commit or push is authorized by this document.

Final worktree: branch main, unchanged baseline HEAD, 58 modified / 35 untracked (93 pending files including prior approved work), nothing staged. No commit or push occurred.
