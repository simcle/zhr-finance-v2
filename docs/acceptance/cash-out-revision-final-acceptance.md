# Cash Out revision — CO-06 final functional acceptance

**Production closure update — 6 December 2026 (WIB): CO-01 through CO-08 CLOSED; ZHR-FIN-FEATURE-002 CLOSED / DEPLOYED / PRODUCTION ACCEPTED, with documented exceptions.** Based on operator-supplied evidence and developer confirmation of 15/15 grouped production checks. Backup/restore: **SKIPPED — USER APPROVED** for FEATURE-002, not PASS. The agent did not access production. Earlier stage-local pending statuses and runbooks below are preserved as historical records; the [production closure addendum](#production-closure--co-08-and-zhr-fin-feature-002-closed) records the final outcome. Production remains deployed at `42529c220fcea43b37c2228b48281e5454b1e2cf`; this documentation-only change requires no deployment.

## Final developer acceptance and release verification — 5 December 2026 (WIB)

**Manual functional acceptance: PASS. Manual visual acceptance: PASS. Developer-confirmed grouped checks: 20/20 PASS. CO-05, CO-06 and CO-07: CLOSED.** These are the developer's explicit manual acceptance results, not independently automated visual observations. The automated browser connector remained unavailable; no screenshots or automated browser evidence are asserted. The original detailed CO-07 checklist has 25 individual steps; the developer's 20 grouped checks are a separate acceptance grouping, not a rewritten test count.

This final record supersedes the earlier stage-local PENDING/READY status below. Earlier dated preparation records, detailed checklist, financial evidence, approved fixes and limitations remain historical evidence. Commit/push is approved subject to the successful verification recorded here; production access, deployment and writer activation remain **NOT APPROVED**.

### Ownership-verified manual environment cleanup

The actual pre-cleanup runner was verified as PID63475 executing `/tmp/zhr-co07-manual.mjs`, with repository working directory and exactly four owned loopback listeners: frontend4182/4183 and API53400/53432. Its wrapper was PID63474. The approved STOP marker was used for `zhr_co07_test_f78cb25cb8df492dabd020d0c91e01ec`; no broad kill or manual database-drop command was used.

Cleanup completed at **5 December 2026, 20:55:59 WIB** (`2026-12-05T13:55:59.440Z`). The runner reverified the isolated deployment fingerprint and both database ownership markers, checked original transaction/ledger/policy immutability, and successfully reconciled final ledger sequences, before/after transitions, non-negative balances and guard counters for every synthetic owner. Only then did it drop and verify absence of these two owned databases:

- `zhr_co07_test_f78cb25cb8df492dabd020d0c91e01ec_enabled`
- `zhr_co07_test_f78cb25cb8df492dabd020d0c91e01ec_disabled`

`completed.json` reports `closed:true`, `productionAccess:false`, and both `originalsUnchanged:true` / `removed:true`; no `cleanup-blocked.json` exists. SHA-256: `f9e9001729cb306edec313423ed33b93c3fc3f7a6fddce9799b060b98ecbc351`. This file is private ignored runtime evidence, not a release artifact. Both runner/wrapper terminated, and all four owned ports no longer listen. Manual URLs/credentials below are retired historical setup references; the environments are **STOPPED and CLEANED**. No unrelated database, process or file was removed. Ignored runtime audit files remain local and are not committed.

### Fresh final verification, separate from prior integrations

| Check | Fresh result |
| --- | --- |
| API node suites | 3,561 PASS |
| Frontend node suites | 2,135 PASS |
| Existing mounted DOM workflow | 1 PASS |
| Contracts | 21 PASS |
| `npm test` full workspace | **5,718 PASS**, zero failures, cancellations or skipped tests |
| `npm run build` API/web/contracts | PASS |
| All pending JS/MJS syntax | 83/83 PASS |
| Tracked/untracked whitespace and `git diff --check` | PASS |
| Protected API against CO-06 combined baseline | 97/97 identical |
| Protected contracts against CO-06 combined baseline | 8/8 identical |

The 17/17 financial categories, CO-07 36 HTTP/report/CSV checks and previous isolated integration results remain **carried-forward** evidence, not fresh final integration runs. No fixtures were recreated for finalization. Suites overlap; counts are not unique scenarios. Existing Vite warning remains **592.41 kB**. Only these two acceptance documents changed during finalization; all95 other approved files match the 97-file CO-07 finalization-entry hash inventory. Source, tests, planner, writer/readers, financial contracts and dependencies were not edited. Exact release scope remains97 files; original entry diff +5,585/−210 changes only by the expected documentation updates.

CO-02-A01 remains the sole phase-specific domain test amendment; A02 was not required. The CO-06 receipt enrichment fix and all prior financial acceptance evidence remain preserved. Both flags are independent; CO writer still defaults to disabled. No production environment, secret, fixture manifest, STOP/completed marker, generated output or database dump is included in the release.

### Remaining production gates

Production performance remains unverified/not accepted; near-limit graph validation can be expensive (prior single synthetic terminal commit about3.77s). Natural failover and actual process-crash durability are unverified. sessionStorage is tab/session scoped. Existing CI chain-limit error handling and Vite bundle warning remain backlog. Fresh production index/readiness verification, FEATURE-002 backup/restore decision and separate deployment/writer activation approval remain required. The earlier FEATURE-001 backup waiver does not carry forward. Retain reader-compatible recovery once COR or linked CO replacements exist; never delete committed entries, rewind guards or blindly restore over later legitimate transactions.

Production configuration must preserve `CASH_IN_REVISION_WRITES_ENABLED=true`; initial reader-compatible deployment must explicitly set `CASH_OUT_REVISION_WRITES_ENABLED=false`. The existing index checker covers all ten shared specifications, including the two historical `uq_cash_in_revision_*` relationship names; no duplicate indexes are required. The exact private-config verification, two-stage rollout, isolated backup/restore verification and emergency CO-only disable procedure remain in the [release runbook](cash-out-revision-release-preparation.md#future-production-operator-runbook--do-not-execute-in-co-07). None was executed during finalization. No production data was accessed or modified.

---

## Original stage record — preserved historical evidence

Date: 5 December 2026 (WIB). **FUNCTIONAL ACCEPTANCE: PASS. VISUAL ACCEPTANCE: PENDING. Recommendation: READY for CO-07 review.** This does not approve CO-07 execution, commit/push, production deployment, writer activation or production performance. No persistent manual environment was started.

## Baseline and evidence scope

Verified branch `main`, HEAD `32e91cc1aa77df055c70485d61c9a07e39f02d6e`. Initial worktree: 58 modified / 35 untracked, 93 pending files, +4,521 / −210 including untracked, nothing staged. Inventory and SHA-256 hashes of all93 pending and all479 tracked files were captured before acceptance. The resubmitted CO-06 attachment was byte-identical; work continued against the original captured baseline.

Authority remains [CO-02](../design/cash-out-reversal-correction.md), [CO-03](../design/cash-out-revision-read-compatibility.md), [CO-04](../design/cash-out-revision-posting.md), [CO-05](../design/cash-out-revision-frontend.md), and existing Cash In revision/posting/reporting contracts. No financial rule, shared DTO, reporting formula, authorization, posting order or recovery contract was amended.

Evidence below distinguishes actual MongoDB/HTTP/mounted behavior, injected faults, unit tests and unavailable browser checks. Suite counts overlap; parent tests are included in integration totals. They are not a count of unique acceptance cases.

## Isolation, ownership and cleanup

Fresh runs used the existing reviewed local synthetic replica set, pinned to `127.0.0.1:27019`, replica set `zhr_m033b_test_rs` and authenticated test runner `zhr_m033b_test_runner`. Before writes each harness verifies the deployment/process fingerprint, authenticated identity, owner-only0600 regular non-symlink configuration/password files, NODE_ENV=test, explicit namespace/write approval and absent target namespace. Production MongoDB URI/database overrides and NODE_OPTIONS are rejected. Loopback alone is not treated as isolation evidence.

Each run generated a new UUID namespace: CO03, CO04, CO05 or CO06 test prefix as appropriate. No previous namespace was reused. Random database ownership markers gate fixture cleanup; CO05/CO06 also reserve private namespace directories. Clients are scoped to the owned database. Only synthetic users, accounts, hierarchy, policy, transactions, guards, ledgers and test indexes were written. No production credentials or real finance data were used.

Final CO-06 namespace: `zhr_co06_test_2e065c0cad1042bc9c45d679763a1dd5`. API listened temporarily on loopback4194 with synthetic frontend Origin4195. There was no Vite/manual server. Actual Vue/Headless UI components and services used real HTTP, actual login/cookies/session validation and MongoDB transactions. The harness recorded **23 passing subtests plus parent = 24 PASS**, with222 mounted frontend requests; setup/login/native report requests are additional and are not included in222.

Private ignored evidence SHA-256:

- `acceptance.json`: `ecf63ff021bd8b2c848633bc464bfc17a21934895111022eb8eb221c30a68592`
- `completed.json`: `8252d893081edc40fb96c677508bc4d44ebe2999f6c957e7bcb5968d2fe7a2b0`

Final fresh CO-05 mounted rerun namespace: `zhr_co05_test_c724ddd68f614d7caefff1a5c827f166`, 12 PASS,106 mounted requests. Evidence hashes:

- `functional.json`: `2c275466df8146c8521973e5db5732a373359701ec778d9bec613864aa0373ec`
- `completed.json`: `d6d4e3e8c3090f9c7b2eb302a5068d203d7abdebd07efd4d26e36691370d523f`

Both final completion records verify immutable originals, owned database removed and productionAccess=false. Mounted apps, HTTP servers and MongoDB clients were closed. The fresh CO03/CO04 harnesses independently verified owned database removal. All three CO06 attempted namespaces, including the earlier harness-assertion failure and superseded successful run, recorded cleanup completed/database removed/originals unchanged. Only ignored evidence/reservation directories remain; no fixture database dumps are included. Existing unrelated MongoDB processes/databases were not stopped or altered.

## Financial scenario matrix

All required categories passed in the fresh CO04 MongoDB writer suite, supplemented by actual HTTP/mounted CO05/CO06 evidence:

| Required scenario | Verified outcome |
| --- | --- |
| 1. Full Cash Out reversal | Exact source debit restored to original Physical and LEAF; original stays POSTED |
| 2. Lower correction | R IN before replacement OUT; net owner balance credit |
| 3. Higher correction | Same ordering; signed negative owner balance effect, nonnegative final guards |
| 4. Reversal from zero current balances | Full persisted debit credited; no requirement to have spent funds still available |
| 5. Correction to zero final balances | Intermediate valid; both final owner balances exactly zero |
| 6. Physical insufficient, Allocation sufficient | Independently rejected; no committed financial/fence change |
| 7. Allocation insufficient, Physical sufficient | Independently rejected; no committed financial/fence change |
| 8. Intermediate overflow despite representable final net | Fail closed; no netting shortcut |
| 9. Sequence/counter exhaustion | First/second-stage limits reject atomically for both guard dimensions |
| 10. Repeated correction | Immutable lineage; new replacement identity per successful correction |
| 11. Replacement reversal | Eligible child compensates exact child amount/owners |
| 12. Same amount | HTTP400 VALIDATION_ERROR; unchanged fingerprints |
| 13. Zero/negative/fractional/unsafe correction | HTTP400/local validation; no financial mutation |
| 14. Already compensated source | New intent rejected; valid same-key receipt replay remains possible |
| 15. Inactive/archived owner | Existing lifecycle restrictions enforced; no compensation bypass |
| 16. Inactive/invalid ancestor | Existing ancestor rules enforced; missing/cyclic ancestry rejected |
| 17. Corrupt original ledger/relationship | Missing/mismatching debits, owners or typed links fail closed |

Successful core financial scenarios compare original transaction/physical ledger/Allocation ledger/policy BSON hashes before/after, verify source POSTED, exact R amount and original owner IDs, preserved replacement description/business date, movement ordering, before/intermediate/after balances, sequences, relationship links and derived resolution. No financial operation mutates policy snapshots or structural hierarchy revision. Rejections compare fingerprints after intentional fixture setup with the state after rejection. Missing guards are never initialized by compensation.

Counter-limit tests use bounded synthetic guard-counter fixtures; they do not fabricate billions of historical ledger records. Complete-history guard/ledger reconciliation is performed on coherent normal/mixed/chain fixtures, separately from those numerical exhaustion fixtures.

## Mounted end-to-end and receipt ledger acceptance

Fresh CO05 actual mounted Detail tests cover action eligibility, immutable source fields, amount-only correction, full reversal without amount input, reason, authoritative balances, R IN→replacement OUT, explicit confirmation, receipt/links, resolved POSTED source, eligible replacement revision, disabled writer, FINANCE/VIEWER, stale-preview rejection and all four writer capability combinations. Fresh CO05 unit/mounted suites also cover invalidation, duplicate clicks/Enter, stale source/route/session work, storage failure, focus trap/Escape/restoration and sanitized errors.

CO06 additionally verifies:

- Reversal followed by another ordinary expense before receipt enrichment: operation ledger after balance Rp1,500 is displayed while current guard is Rp1,493.
- Correction1,000→900 followed by another expense before enrichment: operation after balance Rp600 is displayed while current guard is Rp593.
- Same-key replay after further expense and writer service reconstruction: immutable operation ledger remains Rp600 while current guard is Rp591. This reconstructs the service object, not a crashed OS process.
- Missing/duplicate movement, wrong owner/direction/transaction identity, wrong balance transition/type and unavailable ledger response suppress enrichment safely. The validated financial receipt remains success; explicit ledger retry uses only GET and never repeats posting.
- A failed original Detail refresh after success also leaves the confirmed receipt visible. Read recovery does not repeat the financial request.
- Unavailable sessionStorage blocks the mounted actions before a potentially committing request.

Wrong balance data is never replaced with current balances or stale preview estimates. Receipt DTO remains unchanged. Enrichment uses actual immutable R/P ledger entries from existing endpoints; multiple GETs do not claim a shared repeatable HTTP snapshot.

## Defect found and minimal correction

**Classification:** functional receipt-enrichment validation defect, resolved. No demonstrated monetary posting discrepancy, financial loss or authorization bypass. Backend writer/ledger integrity was unchanged.

**Reproduction:** new `cash-out-revision-acceptance.test.js` injected otherwise valid response shapes with (1) wrong Allocation reversal type, (2) wrong replacement type, (3) wrong optional Physical type, (4) source compensation pointing elsewhere, or (5) source resolution inconsistent with receipt. Before correction,13 cases produced8 PASS/5 FAIL because those contradictions were accepted. Other missing/duplicate/owner/direction/identity/transition checks already rejected.

**Violated contract:** CO05 promises strict receipt enrichment for the relevant committed operation and fail-closed malformed responses. Generic ledger parsing accepted supported enum values without tying their type to this R/P operation; enrichment checked amount/owner/direction but omitted the remaining relationship/type comparisons.

**Minimal fix:** only `apps/web/src/services/cash-out-revision.js` changes. Require source compensation ID and derived resolution to match the receipt; require Allocation ledger type to match CASH_OUT_REVERSAL or CASH_OUT as appropriate; validate optional Physical transactionType if present. Physical DTO may still omit type as its existing contract permits. No fields, endpoints, posting logic, arithmetic planner, auth or reporting semantics change.

**After evidence:** all13 original acceptance assertions pass unchanged;11 additional opt-in shared-error regression cases make24 PASS in that file. CO05 focused188, mounted44, fresh real frontend integration12, and final CO06 integration24 remain PASS. No tests were skipped or weakened.

Service SHA-256:

- Before: `ee25a3243df8fb0eeff9e0cbf6de878a7287950cad57f049cbd3ec4ae147b9cd`
- After: `3ab47f5e1a55cfa96a380262248ece69f666a2631ad955809f2478bf29d7fbfa`

The failing synthetic response proof log SHA-256 is `93ec0f620563ffd2316c65b111e862da4f3bc300196ae09d57cc5487791cc7f2`. Response-corruption/read-failure injections supplement genuine HTTP/MongoDB writes; they are not evidence of corrupt production data.

One early CO06 harness assertion used nonexistent Dashboard `cashOutTotal`; it was corrected to existing `grossCashOut.amount` and legacy CASH_OUT activity. CSV verification reads arrayBuffer bytes to check BOM, rather than relying on Response.text(), which decodes/removes BOM. These are test-harness corrections; application reporting contracts were not changed.

## Idempotency, recovery and coexistence

Fresh CO04 verifies actor/key replay, changed-intent/cross-operation/cross-writer conflicts, competing ADMIN claims, stable callback IDs/keys/time, unknown outcome receipt lookup and no auto-repost when lookup is absent. Actual committed socket-response loss is verified separately from injected driver error labels.

CO06 verifies malformed successful POST after actual commit remains unresolved, then remount/explicit identical-key retry returns replay with one persisted root. Actual logout/login and a different ACTIVE ADMIN preserve actor isolation and do not auto-submit. Same-actor login restores the original intent. Current and stale controllers cannot clear newer stored intent, as covered by fresh recovery regressions.

Both Cash In and Cash Out pending slots were populated by actual committed operations whose HTTP responses were deliberately lost. Mounted Detail displayed independent recovery state, performed no automatic request, recovered Cash Out using its exact key without deleting the Cash In slot, then navigated/recovered Cash In independently. One root per family remained and all affected guards reconciled. No cross-type replay or storage deletion, global recovery coordinator, new business restriction or CI implementation change was introduced.

Operational limits remain: per-user sessionStorage is tab/session scoped, not cross-device durable storage or a global lock across workflows. Lost storage requires History/operator reconciliation rather than a guessed new key. Earlier uncertainty is not released merely by a later definitive-looking error. Backend authorization, readiness, hashes, claims and guards remain authoritative.

## Cross-feature owner reconciliation and policy

The actual mixed HTTP sequence includes ordinary CI, CI correction, CI replacement reversal, ordinary CO, Book Transfer, Reallocation, a synthetic policy v2 activation, metadata rename, CO correction, a new CI using v2 and another CO on the other owners. Policy administration uses its existing repository contract within the owned test database; financial writes use actual HTTP routes. Existing v1 snapshot is checked immutable; financial operations preserve all snapshots. Rename retains hierarchy revision1; posting compensation has no current-policy redistribution dependency.

Final authoritative balances in this fixture:

| Owner dimension | Owner A | Owner B |
| --- | ---: | ---: |
| Physical Account | Rp510 | Rp120 |
| Allocation LEAF | Rp570 | Rp60 |

Every owner is independently reconciled against its own IN/OUT ledger, exact sequence progression, before/after transition and final guard/counter. Physical and Allocation balances are not added together or assumed equal per owner. Legacy equal-total checks in simple CO04 fixtures are fixture-specific; this acceptance introduces no generalized equality invariant across dimensions.

Lifecycle acceptance retains snapshot eligibility: a concurrent Physical metadata deactivation may serialize after a revision that observed ACTIVE; subsequent operations observing INACTIVE fail. No new lifecycle lock or wall-clock-at-commit guarantee is claimed. Existing hierarchy fence, metadata revision fix and structural invalidation remain unchanged.

## Concurrency, atomicity and chain

Fresh CO04 MongoDB73 re-executes competing ADMIN claims and concurrent ordinary CO, CI, CI correction/full reversal, Book Transfer, Reallocation, hierarchy structural change, rename and owner lifecycle. Eleven injected rollback boundaries span both descriptor inserts, R/P Physical guard+ledger, R/P Allocation guard+ledger and validated receipt. No partial correction/fence change survives failure. Driver transient/unknown labels are controlled injection; they are not natural failover evidence.

The fresh writer suite creates31 successful corrections, verifies63 records, rejects correction32 with HTTP409 REVISION_LIMIT_EXCEEDED and unchanged fingerprints, then posts terminal R to64 and reads every valid anchor. The combined boundary test took53,247.66ms including growth, rejections and anchor reads; this is aggregate fixture duration, not individual request latency.

Fresh mounted CO05 verifies the safe frontend limit message. CO06 additionally uses a coherent bounded63-record fixture, verifies over-limit commit leaves no new graph/fence state, previews/posts terminal R and reads public64-record anchors. Preview sends no client key; rejected UI preview does not produce a replacement request/key or automatic retry. In-memory internal ID generation in the unchanged writer is not presented as persistent state. Existing Cash In chain behavior is unchanged.

## JSON, reporting and six CSV schemas

Actual posted records are read through History, Detail, Dashboard, Account Movement, Allocation Movement, Cash Flow, Cash Out Summary/drill-down and all six CSV exports.

Confirmed semantics remain:

`grossCashOut = ordinaryCashOut + replacementDebits`

`netCashOut = grossCashOut − reversalCredits`

`netExternalMovement = netCashIn − netCashOut`

Reversal credits are positive credit metrics, never ordinary Cash In. Legacy totalCashOut/ordinary CASH_OUT activity remain gross. Dashboard primary metric is Net Cash Out.

Mixed January fixture: ordinary CO Rp70 + replacement debits Rp900 = gross Rp970; reversal credits Rp1,000; Net Cash Out **−Rp30**. Net Cash In Rp100; Net External Movement **Rp130**. Gross debit count3, reversal count1, activity count4. Four distinct cursor rows reconcile to−30, with complete totals on every page. Account B filtered gross/net is Rp20 rather than global Rp970/−Rp30. Selected Account A and LEAF A report Net Cash Out−Rp50 independently of transfer/reallocation effects.

GROUP rollup equals unique LEAF gross sum970 without adding parent and child totals twice. Chart frontier is nonoverlapping. Gross-share basis points use the approved exact rounding formula against the filtered denominator. Reversal-only months have gross0, negative net and null shares; same-month full reversal gives net0 with nonzero debit/reversal activity. WIB boundary uses December31 16:59:59.999Z versus17:00:00Z, with January accounting basis postedAt. Correction/reversal does not restate December totals. At cutoff equal to postedAt, rows are excluded; a later cutoff includes them. Cutoff is not a commit-freeze token.

CSV schema versions were verified from actual bytes:

| Export | Version |
| --- | --- |
| Cash Flow | 3 |
| Account Movement | 3 |
| Allocation Movement | 3 |
| Cash Out Summary | 2 |
| Account Balance | 1 |
| Allocation Balance | 1 |

Checks cover BOM, no-store/attachment headers, rectangular rows, all exported financial summary values against JSON, signed movement sums, Cash Flow daily net sum, unique LEAF summary/balance columns and Account Balance row sum. GROUP columns remain nonadditive rollups. Data is quiescent during comparisons; different HTTP requests retain independent snapshots, not a new atomic report/export guarantee. No schema/formula was modified.

## Independent capability and shared-error regression

Actual CI/CO disabled/enabled combinations pass through mounted Detail. Readiness failures fail closed; dropping an exact required index inside the owned test database rejects preview and clears capability without financial writes. Restoring it in that test is explicit, never startup provisioning. Persisted revisions remain JSON/CSV-readable with both writers disabled and current metadata INACTIVE/ARCHIVED. Disabled mutations cannot write.

The11 new shared API tests verify only opt-in callers receive the allowlisted public outcome; defaults preserve previous status/code/message/error shape. Unknown/malformed outcome metadata and private extra fields are discarded. Cash Out UI uses sanitized guidance; existing generic ApiError message semantics are not broadly rewritten. Physical/Allocation insufficiency stays distinguishable, limit guidance forbids automatic retry/bypass, and unknown outcome keeps the key.

## Fresh verification and reproduction

| Fresh suite | Result |
| --- | --- |
| CO02 domain | 202 PASS |
| CO03 core read/reporting/frontend | 84 PASS |
| CO04 writer/HTTP | 113 PASS |
| Combined protected focused | 399 PASS |
| CO05 focused frontend | 188 PASS, including44 mounted |
| CO06 acceptance unit/shared-error | 24 PASS |
| Combined frontend focused | 212 PASS |
| CI revision service/recovery/mounted | 126 PASS |
| Ordinary CO service/form/review/catalog/recovery | 142 PASS |
| CO03 real MongoDB reader | 15 PASS |
| CO04 real MongoDB writer | 73 PASS |
| CO05 mounted frontend/HTTP/MongoDB | 12 PASS |
| CO06 final mounted/HTTP/MongoDB | 24 PASS |
| Workspace API | 3,561 PASS |
| Workspace frontend | 2,135 PASS |
| Existing mounted DOM | 1 PASS |
| Contracts | 21 PASS |
| `npm test` total | **5,718 PASS**, 0 failures/skips |
| `npm run build`: API/web/contracts | PASS |
| Syntax on all pending JS/MJS, including untracked | 83 PASS |
| Tracked/untracked whitespace and content/scope review | PASS |

Focused/workspace counts overlap. Integration totals include one parent per suite (14/72/11/23 subtests). All four isolated suites were rerun fresh in CO06; none of their earlier phase counts are substituted for current runs. Other legacy opt-in integration/load/failover harnesses were intentionally not run; their absence is not a PASS. No production performance or natural failover/crash test was attempted.

Normal repository dependencies and Node24+ are sufficient apart from the already provisioned positively verified isolated MongoDB. Fresh CO06 command:

```sh
node --input-type=module <<'JS'
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const name='zhr_co06_test_'+randomUUID().replaceAll('-','');
const r=spawnSync(process.execPath,
  ['--test','apps/api/integration/cash-out-revision-acceptance.integration.mjs'],
  {env:{...process.env,NODE_ENV:'test',ZHR_CO06_TEST_DATABASE:name,
    ZHR_CO06_WRITE_APPROVAL:name},stdio:'inherit'});
process.exit(r.status??1);
JS
```

No ambient target overrides or CO06 manual-mode flag may be present. Do not reuse a namespace, substitute another database or kill a conflicting listener. CO03/CO04/CO05 use their existing respective guarded commands; CO05 manual mode was explicitly false. A temporary automatic-review service usage failure prevented one proposed run from executing; it was subsequently run through the normal approval gate after service availability returned. No approval bypass or unverified database fallback occurred.

## Bounded performance observations

These are synthetic local functional-run observations, not load tests, SLAs or production certification. Workspace tests/build were also running; samples include authentication, readiness and local scheduling effects. Completed response timings exclude lost responses; no missing latency or percentile is fabricated.

| Observation | Samples | ms |
| --- | ---: | --- |
| Ordinary-source preview HTTP responses | 13 | min21.93 / median82.21 / max178.94 |
| Ordinary-source successful commit/replay HTTP responses | 21 | min16.19 / median105.95 / max356.59 |
| 63-record terminal preview, full service response | 1 | 367.29 |
| 63→64 terminal commit, full service response | 1 | 3,769.76 |
| 64-record public Detail anchors | 3 | 62.25–62.77 |

Ordinary-source commit samples mix new operations/replays and controlled after-commit hooks, so are not a clean standalone writer benchmark. HTTP sample timing is to response headers; explicit near-limit diagnostics await parsed service response. No p95/p99 or throughput target is inferred. The five-second commit option does not bound the whole request. Near-limit validation cost remains an operational consideration. Production performance acceptance remains BLOCKED/unverified; no query/index or Vite optimization occurred. Vite application chunk warning remains592.41kB (>500kB).

## Browser status and future manual procedure

Fresh browser inventory returned no connected browsers and `Browsers: Error: The browser access host is unavailable`. No screenshots or desktop/mobile/dark-theme geometry claims are made. Native app inventory alone did not establish controlled browser access; no production tab/VPS/database was accessed. Keyboard/focus evidence is mounted Headless UI evidence, not native browser visual acceptance.

Visual/manual acceptance remains PENDING for CO07. **Do not start a persistent manual environment without separate approval.** After that approval, follow the owned CO05 manual procedure in [CO05 documentation](../design/cash-out-revision-frontend.md#reproducible-manual-review-for-co-06co-07): new `zhr_co05_test_<UUID>` namespace, matching WRITE_APPROVAL and explicit manual flag, API4192/Vite4193 only after positive isolation checks. Inspect its private `manual.json` and use only the owned loopback origin.

Synthetic source ID is `000000000000000000002710`, Physical Account `000000000000000000000190`, LEAF `000000000000000000000320`, GROUP `0000000000000000000002bc`. Fresh actor IDs come from that run. Synthetic login: `admin@co05.example.invalid` / `Synthetic-CO05-Only-123!`; FINANCE/VIEWER use matching role emails and the same public test-only password. These are fixture credentials, never production credentials.

Review actions, immutable source, lower/higher/full forms, R IN→P OUT preview, reason, explicit confirmation, receipts/links/resolution, disabled/unready/errors, long text/overflow, desktop/mobile/theme tokens, keyboard/Tab/Escape/restoration and controlled recovery. Stop only the owned environment with `touch infra/m033b/.local/<namespace>/STOP`, await completion and verify its matching cleanup record. This procedure is documented only; it was not launched in CO06.

## Protected scope, inventory and remaining gates

Of93 captured pending files, **92 remain byte-identical**. The sole change is the narrowly described frontend ledger-enrichment validator. All479 tracked files remain byte-identical; that service was already untracked in the approved pending feature. All97 backend production modules and all8 contracts-package files remain identical. CO02 planner/tests, CO03 formulas/CSV, CO04 writer/readiness/HTTP/sequence, guards/ledgers, ordinary posting, CI revision backend/frontend/recovery, policy snapshots, auth/session, hierarchy BUG-001 fix, and production configuration remain unchanged.

CO06 touches exactly four paths:

1. `apps/web/src/services/cash-out-revision.js` — minimal response validation fix.
2. `apps/web/test/cash-out-revision-acceptance.test.js` — new strict receipt/shared-error regressions.
3. `apps/api/integration/cash-out-revision-acceptance.integration.mjs` — new isolated acceptance harness/evidence.
4. `docs/acceptance/cash-out-revision-final-acceptance.md` — this record.

No dependency, environment, production index, generated bundle, database dump, production credential or unrelated source change is included. Final syntax, tracked/untracked whitespace/content and scope checks cover the entire pending feature inventory; nothing is staged.

No release-blocking financial integrity or security defect was demonstrated in this acceptance. The identified functional validation defect is corrected and regression-covered. Visual acceptance remains a release gate. Deferred limitations: natural failover/process-crash durability unverified, production performance unaccepted, bounded chain cost, sessionStorage loss/cross-device recovery and existing Vite warning.

CO07 review must complete actual manual visual acceptance, final diff/protected-scope/evidence review and explicit release approval before commit/push. Deployment/writer activation, backup/restore verification, exact existing unique partial index readiness and reader-compatible recovery after new persisted types require their own operational approval. **No CO07 work, commit, push, production access, deployment or production writer activation occurred.**

Final Git: branch main, unchanged baseline HEAD, 58 modified / 38 untracked, 96 pending files including earlier approved phases, nothing staged.

## Production closure — CO-08 and ZHR-FIN-FEATURE-002 CLOSED

**Closure date: 6 December 2026 (WIB). Final feature status: ZHR-FIN-FEATURE-002 — CLOSED / DEPLOYED / PRODUCTION ACCEPTED, with the explicit exceptions below.** The developer confirms successful production deployment, controlled writer activation and all 15 grouped production functional acceptance items. This record attributes terminal observations to the operator-supplied evidence and functional results to developer confirmation. The documentation agent did not access the production VPS, MongoDB, application URL or live logs, execute deployment/activation, or independently verify financial posting.

Earlier design contracts, approved exceptions/fixes, release preparation, detailed checklists and financial evidence above remain historical records. This addendum supersedes their then-pending deployment/index/activation status; it does not rewrite historical evidence or convert unresolved performance/durability/backup verification into PASS. No additional deployment is required for this documentation-only commit.

### Reported production baseline and release identity

- Server: `ZHRLEATHER`; application directory `/srv/zhr-finance`; URL [https://finance.zhrleather.com](https://finance.zhrleather.com).
- Branch `main`; previous deployed HEAD `68a09df8d0bf26233ee2d11381435721fe14cd86`.
- Reported current deployed implementation: **`42529c220fcea43b37c2228b48281e5454b1e2cf`**, working tree clean.
- Systemd application service `zhr-finance`; service user/group `zahirkulitgarut`; MongoDB service `mongod`; database `zhr_finance_v2`; Nginx active.
- Private `.env` permissions `600`; approximately 52 GB available disk space; existing Cash In writer enabled; API health OK/database readiness ready and existing index readiness verified before deployment, per operator evidence.
- Two commits deployed: `32e91cc` (Cash In production-closure documentation) and `42529c2` (Cash Out Reversal & Correction).
- Release `42529c2` message `feat(transactions): add cash out reversal and correction`, parent `32e91cc1aa77df055c70485d61c9a07e39f02d6e`, **97 files, +5,677/−210**.
- Combined deployment from `68a09df` through `42529c2`: **99 files, +5,845/−229**. Local Git history confirms these two diff inventories; production execution itself is supplied evidence.

### CO-08 stage acceptance and evidence classification

| Stage | Recorded status | Evidence and qualification |
| --- | --- | --- |
| CO-08A Pre-deployment Verification | PASS | Operator-supplied terminal evidence; baseline, clean working tree, active services, health/readiness, permissions, disk and index readiness reported above |
| CO-08B Backup and Restore Decision | **SKIPPED — USER APPROVED** | Developer explicitly declined a FEATURE-002 database backup; release-specific waiver, not backup/restore PASS |
| CO-08C Reader-compatible Deployment | PASS | Operator-supplied terminal evidence; deployment 6 December 2026 at 08:56:00 WIB, CI enabled/CO disabled |
| CO-08D Index Readiness and Reader Compatibility | Index/configuration PASS; functional reader compatibility PASS — DEVELOPER CONFIRMED | Exact read-only check output and initial flag configuration supplied; reader compatibility confirmed through final grouped acceptance; separate pre-activation browser evidence was not independently supplied |
| CO-08E Controlled Writer Activation | PASS | Operator-supplied terminal evidence; activation 6 December 2026 at 08:58:45 WIB, both writers enabled |
| CO-08F Production Functional Acceptance | **PASS — DEVELOPER CONFIRMED**, 15/15 grouped items | Manual developer confirmation; no independent transaction-level posting/reconciliation evidence supplied |

**Backup exception:** this is a new, explicit FEATURE-002-specific owner decision, not an automatic carry-over of FEATURE-001's waiver. No verified backup, successful restore, backup hash or recovery point is claimed. The production database is not described as empty. Deployment without a verified database backup retains recovery and data-loss risk; verified backup/restore remains operational backlog. The earlier recommended backup/restore procedure is retained for future separately authorized work.

### Reported reader-compatible deployment — CO-08C

Timestamp **2026-12-06 08:56:00 WIB (UTC+07:00)**. Deployed HEAD `42529c220fcea43b37c2228b48281e5454b1e2cf`; working tree clean; systemd active/running; initial PID **16997**; API listener **127.0.0.1:3000**. Local and public HTTPS health OK and readiness ready. Supplied observations: memory **40.4 MB**, memory peak **53.8 MB**, no startup errors visible in supplied logs.

Initial and post-deployment verified configuration:

```dotenv
CASH_IN_REVISION_WRITES_ENABLED=true
CASH_OUT_REVISION_WRITES_ENABLED=false
```

These are point-in-time supplied startup observations, not independently sampled current health, sustained load, capacity or production performance acceptance. No pre-activation screenshots or automated browser evidence were supplied or fabricated.

### Reported exact index readiness check — CO-08D

The operator reports successful execution on the verified production checkout:

```bash
cd /srv/zhr-finance
sudo -u zahirkulitgarut \
  env -u MONGODB_URI -u MONGODB_DATABASE -u NODE_OPTIONS \
  node --env-file=/srv/zhr-finance/.env \
  apps/api/scripts/cash-in-revision-indexes.mjs \
  --check zhr_finance_v2
```

Actual output supplied by the operator:

```text
Cash In revision index readiness verified.
```

As established in the approved release review, the existing checker covers all ten exact shared index specifications, including `uq_cash_in_revision_source` and `uq_cash_in_revision_replacement`. **No additional index provisioning, renaming or duplicate relationship indexes were required.** This records a completed operator read-only check; the agent did not execute it. Index readiness and verified flag configuration are distinct from final developer-confirmed reader compatibility. A separate pre-activation browser result is not asserted. Source defaults and readiness enforcement remain unchanged.

### Reported controlled writer activation — CO-08E

Timestamp **2026-12-06 08:58:45 WIB (UTC+07:00)**. Operator evidence reports successful systemd restart, new PID **17074**, API listener **127.0.0.1:3000**, active/running service, local and public HTTPS health OK/readiness ready. Supplied memory **54.6 MB**, peak **55.2 MB**; no startup errors visible in supplied logs. No additional build or index provisioning was required for activation.

Final reported production configuration:

```dotenv
CASH_IN_REVISION_WRITES_ENABLED=true
CASH_OUT_REVISION_WRITES_ENABLED=true
```

Production activation is an operator-completed event, not authorization for this agent to toggle either writer or redeploy. Application source defaults still leave the new writer disabled unless explicitly configured; the flags remain independent.

### Developer-confirmed production functional acceptance — CO-08F

**PASS — DEVELOPER CONFIRMED: 15/15 grouped production checklist items.**

1. Login and Dashboard.
2. Transaction History.
3. Cash Out Transaction Detail.
4. Correct Transaction action.
5. Reverse Transaction action.
6. Correction Preview.
7. Reversal Preview.
8. Correction/Reversal posting where a legitimate business transaction required revision.
9. Physical Account Balance.
10. Allocation Balance.
11. Existing Cash In Reversal & Correction.
12. Net Cash In and Net Cash Out.
13. Cash Flow Report.
14. Cash Out Summary.
15. CSV Export.

These were confirmed manually by the developer. Actual production financial posting was conditional on legitimate business need. **No individual committed production transaction IDs, ledger records or financial reconciliation evidence were supplied for independent review.** The grouped confirmation does not establish that an actual production reversal/correction was committed. No transaction details, amounts, screenshots, ledger evidence or automated production browser verification are invented. The prior automated browser connector remained unavailable; no new browser inspection was performed for this documentation-only closure.

### Preserved acceptance evidence — carried forward, not rerun

| Evidence | Previously verified result |
| --- | --- |
| Workspace regression | 5,718 PASS: API 3,561, frontend 2,135, mounted DOM 1, contracts 21; failures/skips 0 |
| Synthetic financial acceptance categories | 17/17 PASS |
| Local developer manual functional and visual acceptance | 20/20 grouped checks PASS; original detailed 25-step checklist retained separately |
| Production manual functional checklist | 15/15 grouped items, developer confirmed |
| Syntax / workspace build | 83/83 PASS / PASS |
| Protected scope against CO-06 baseline | Backend 97/97; contracts 8/8 unchanged |
| CO-07 local HTTP/report/CSV | 36 PASS |
| Owned synthetic environment cleanup and final financial reconciliation | PASS; previous cleanup hashes/results retained above |

Earlier isolated integration evidence and approved CO-02-A01/CO-06 defect-fix evidence remain unchanged. Suites overlap; these counts do not represent unique cases. No application tests, build, fixtures, financial operations or production checks were rerun during this documentation-only task. Only the documentation scope and Git whitespace checks were freshly verified.

### Feature closure matrix

| Phase | Final status |
| --- | --- |
| CO-01 | CLOSED |
| CO-02 | CLOSED |
| CO-03 | CLOSED |
| CO-04 | CLOSED |
| CO-05 | CLOSED |
| CO-06 | CLOSED |
| CO-07 | CLOSED |
| CO-08 | CLOSED, with explicit backup/performance/durability exceptions |

### Unresolved operational limitations and reader-compatible recovery

- Verified production backup and restore remain outstanding; **CO-08B SKIPPED — USER APPROVED**, not PASS.
- Production performance acceptance remains unverified/not accepted. The short reported startup-memory observations are not load evidence.
- Natural MongoDB failover and actual process-crash durability remain unverified.
- Cash Out near-limit graph validation may be expensive: prior single synthetic terminal commit approximately **3.77 seconds**, not a production timing or SLA.
- Existing Cash In chain-limit generic error behavior remains backlog.
- Same-tab/sessionStorage recovery limitations remain; no cross-device durable recovery claim.
- Existing Vite application-chunk warning approximately **592.41 kB**; no bundle optimization here.

Emergency CO-only disable must preserve CI availability:

```dotenv
CASH_IN_REVISION_WRITES_ENABLED=true
CASH_OUT_REVISION_WRITES_ENABLED=false
```

After a separately authorized private configuration change, restart **only** `zhr-finance`, verify local and public health/readiness, and verify independent capability state/continued CI availability. Do not restart unrelated services or weaken readiness enforcement. The earlier detailed operational runbook remains applicable to authorized future recovery; it was not executed by the agent.

Future emergency procedure only, not executed during this closure:

```bash
sudo systemctl restart zhr-finance
sudo systemctl is-active zhr-finance
curl --fail --silent --show-error http://127.0.0.1:3000/health
curl --fail --silent --show-error http://127.0.0.1:3000/ready
curl --fail --silent --show-error https://finance.zhrleather.com/health
curl --fail --silent --show-error https://finance.zhrleather.com/ready
```

Once `CASH_OUT_REVERSAL` or linked Cash Out replacement records exist, recovery must retain compatible readers even with the CO writer disabled. Do not recommend pre-CO incompatible rollback, transaction deletion, manual ledger/balance repair, or blind restoration of stale backups over later legitimate transactions. Preserve append-only financial records, unresolved intent/key identity and separately authorized reconciled recovery.

This closure modifies **only the two approved acceptance documents**. No application, tests, dependencies, infrastructure, production environment configuration or financial data were changed. Production remains reported at implementation commit **`42529c220fcea43b37c2228b48281e5454b1e2cf`**. The subsequent documentation-only commit and push do not advance the deployed application and require no production redeployment. **CO-08 CLOSED; ZHR-FIN-FEATURE-002 CLOSED / DEPLOYED / PRODUCTION ACCEPTED, with documented exceptions.**
