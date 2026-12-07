# FEATURE-003 / TN-05A — final automated acceptance and manual handoff

**TN-06C final status — 7 December 2026 (WIB): FEATURE-003 CLOSED — PRODUCTION
DEPLOYED & DEVELOPER ACCEPTED, with the documented exceptions.** The production
closure addendum at the end supersedes earlier pending deployment/acceptance
statuses. Historical preparation and synthetic acceptance evidence remain intact.


**Current update — TN-05C / TN-06A, 7 December 2026:** TN-05B manual acceptance
is PASS by explicit developer confirmation; TN-05C reconciliation and cleanup are
CLOSED. Fresh release verification is PASS. The addendum below supersedes the
earlier pending/running statuses while preserving the original TN-05A evidence.
Production deployment/initialization remain unexecuted; see the separately prepared
[TN-06B runbook](transaction-number-production-deployment.md).

Date: 7 December 2026, Asia/Jakarta. **READY FOR TN-05B DEVELOPER ACCEPTANCE ONLY.**
Automated acceptance PASS; manual functional/visual acceptance PENDING; TN-05C final
reconciliation/cleanup PENDING. This is not production release approval.

## Baseline, authority and scope freeze

Verified `main`, HEAD `1ace5a80e0622ee07f429c5d7591b4a49b4c3ffb`, nothing staged.
Entry inventory: 28 modified +21 untracked =49 pending files, +6,702/-86.
Captured SHA-256 of all49 pending and all518 tracked files before work. Every
captured file remains byte-identical. Counts overlap; they are not567 unique files.
The complete captured hashes, fresh log hashes and sanitized run identities are in
[the evidence manifest](transaction-number-final-acceptance-evidence.json).

Read the complete numbering design, counter evidence (including original blocker,
A03/R1 remediation and R2's superseding read/probe/CAS ordering), ordinary, revision
and frontend acceptance documents. A01 permits only aborted candidate-number
changes; A02 preserves authoritative in-transaction replay; A03 bounds the raw
probe to129 returned/128 inspected. Later approved writer-stage contracts supersede
earlier proposals: missing counters do not globally block application startup or
reads. Revision flags/readiness remain independently enforced.

Reviewed FEATURE-001/002 financial/release records and BUG-001 metadata/policy
compatibility. Prior production closure is attributed to its original developer
evidence. No prior backup waiver is inherited by FEATURE-003. No production access,
runtime implementation change, existing-test change, commit, push or deployment.

Exactly three new TN-05A files, identified before creation:

- `apps/api/integration/transaction-number-manual-environment.mjs`
- `docs/testing/transaction-number-final-acceptance.md`
- `docs/testing/transaction-number-final-acceptance-evidence.json`

Private fixture credentials, STOP markers and completed artifacts remain ignored
under `infra/m033b/.local`; they are not release files or database dumps.

## Fresh automated results

| Check | PASS | FAIL / skipped |
| --- | ---: | --- |
| Pure numbering domain |226|0 /0|
| Counter repository unit |79|0 /0|
| Ordinary numbering + HTTP mappings |67|0 /0|
| Revision numbering unit |46|0 /0|
| Combined numbering |418|0 /0|
| New frontend unit |95|0 /0|
| New real Vue/Headless UI mounted DOM |21|0 /0|
| Existing backend posting/domain/routes/wiring |679|0 /0|
| Existing frontend posting/recovery/read/export |894|0 /0|
| Allocation domain/admin/policy/settings, including BUG-001 |328|0 /0|
| Actual counter MongoDB |172|0 /0|
| Actual ordinary writer MongoDB/HTTP |129|0 /0|
| Actual revision writer MongoDB/HTTP |181|0 /0|
| Actual frontend/native HTTP/MongoDB |57|0 /0|
| Workspace API |3753|0 /0|
| Workspace web |2251|0 /0|
| Workspace existing policy DOM command |1|0 /0|
| Workspace contracts |247|0 /0|
| **Full workspace** |**6252**|**0 /0**|

Focused suites overlap workspace tests; do not sum them as unique cases. Explicit
MongoDB counts include one parent per suite and are outside default `npm test`.
The frontend actual suite made202 real HTTP requests. Fresh evidence includes63
counter rejection/read-only fingerprint checks,64 ordinary rollback pairs and78
revision rollback pairs. This is functional evidence, not load certification.

`npm run build` PASS for API/web/contracts. Vite retains595.24kB application chunk
(gzip160.40kB) warning. All39 original pending JS/MJS pass `node --check`; the new
manual harness also passes syntax and8 gate self-checks. Both changed Vue SFCs
compile with the actual compiler (script + template), mounted DOM and production
build. Full-file tracked/untracked trailing-whitespace review and `git diff --check`
PASS. No existing assertion was weakened, skipped or deleted.

Reproduction commands from repository root, Node24+/npm11+, declared dependencies:

```sh
node --test packages/contracts/test/transaction-number.test.js
node --test apps/api/test/transaction-number-repository.test.js
node --test apps/api/test/transaction-number-http-contract.test.js apps/api/test/transaction-number-ordinary-writers.test.js
node --test apps/api/test/transaction-number-revision-writers.test.js
node --test apps/web/test/transaction-number-frontend.test.js apps/web/test/transaction-number-frontend-dom.test.js
node --test apps/api/test/{cash-in-posting-domain,cash-out-posting-domain,transaction-domain,allocation-reallocation-posting-domain,cash-in-revision-domain,cash-out-revision-domain,cash-in-revision-posting,cash-out-revision-posting,financial-posting-error-map,financial-posting-routes,financial-posting-app-wiring,transaction-routes}.test.js
node --test apps/api/test/{allocation-domain,allocation-admin,allocation-policy-domain,allocation-policy-admin-mutations,allocation-settings-read-repository}.test.js
node --test apps/web/test/{cash-in,cash-out,book-transfer,reallocation,cash-in-recovery,cash-out-recovery,book-transfer-recovery,reallocation-recovery,cash-in-revision,cash-out-revision,cash-in-revision-recovery,cash-out-revision-recovery,cash-in-revision-view,cash-out-revision-view,cash-in-view,cash-out-view,book-transfer-view,reallocation-view,financial-transactions,transaction-detail-view,transaction-history,report-export,report-export-view}.test.js
npm test
npm run build
git diff --check
node apps/api/integration/transaction-number-manual-environment.mjs --self-check
```

Actual MongoDB reproduction uses each existing harness's documented fresh random
namespace + identical WRITE_APPROVAL and NODE_ENV=test, sequentially. See the
counter/ordinary/revision/frontend acceptance documents for the commands and
private identity-pinned infrastructure requirements. Never reuse the names below.

## Isolated integration evidence and financial reconciliation

Deployment: MongoDB8.0.34, repository driver7.8.0, dedicated test replica set
`zhr_m033b_test_rs` at127.0.0.1:27019; positive deployment/process fingerprint
`58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d`.
Private0700 directory/0600 config, authenticated test principal, twice-verified
absence, exclusive reservation, random ownership token and collection UUID catalog
were checked. Production/development Mongo environment overrides are rejected.

| Run | Fresh namespace | Owned DB removed / unrelated inventory unchanged |
| --- | --- | --- |
| Counter |zhr_tn03b_test_ce0e9451c4e111d36a7fe8d63aac6c46|Yes /Yes|
| Ordinary |zhr_tn03c_test_90fa8fca9af588b91420f43a7d9c4735|Yes /Yes|
| Revision |zhr_tn03d_test_d852932e76bf27d95d6c7717fcb6ee97|Yes /Yes|
| Frontend |zhr_tn04_test_7906168bb0d0ecb8f93d91c0cd207d15|Yes /Yes; HTTP closed|

Completed-artifact SHA-256 values are in the evidence JSON. The counter artifact
preserves the original unbounded-query blocker separately from accepted A03/R2
results; the old algorithm is not relabeled PASS. Only owned synthetic databases
were dropped. Unrelated document contents were not read/fingerprinted.

All eight flows were exercised by actual writers: ordinary CI/CO/BT/RA, full CI/CO
reversal and CI/CO correction. Exact guard balances and ledger sequence/before/after
chains reconcile; Physical and Allocation balances are independently conserved,
not added as extra money. CI correction retains replacement-credit-before-reversal;
CO retains reversal-credit-before-replacement. Historical policy distribution,
rounding, hierarchy fence, owners, lifecycle, actor/key hashes and original records
remain protected. Rollback fingerprints cover financial records, counters, both
guard/ledger families, hierarchy state and immutable policies. No partial correction,
duplicate financial movement or sequence consumption survives an aborted attempt.
Read-only previews/readers/CSV do not mutate those fingerprints.

All six persisted types map to CI/CO/BT/RA/CIR/COR. Six ASCII sequence digits cover
1..999999; date is the trusted postedAt in WIB. Namespace independence, WIB midnight,
December/January, backdated effective dates, retry-stable operationAt and committed
immutability pass. Full reversal allocates only its reversal number; correction
allocates exactly R and P. Replacement uses ordinary CI/CO counters. There is no
runtime UUID fallback, frontend number generation or historical renumbering.

Known-complete positive synthetic fixtures prove matching highest committed short
references/counters, no unexpected missing counters, duplicate references or gaps.
The runtime tip probe is not a universal historical continuity/entitlement audit.
Intentionally corrupt metadata-only negative fixtures establish rejection only;
they are not valid financial/reporting histories.

Six frontend recovery workflows pass legacy/short replay, same actor/key/intent,
changed-intent and cross-writer conflict, reconstruction/later-day replay, lost or
malformed committed response, numbering error during explicit recovery, frozen
pending intent, actor isolation and stale-response ownership. No automatic repost,
new-key replacement or duplicate counter consumption. Lost-result, BUSY and some
budget classifications use labeled controlled injection; actual missing prerequisites,
counter exhaustion, contention and A03 probes also have actual MongoDB evidence.
Natural network failure/failover/crash durability are not claimed.

Exact public errors remain409 EXHAUSTED,503 NOT_READY and503 BUSY; A03 budget maps
to NOT_READY. Sanitized integrity and unknown-commit precedence stay intact.
Numbering failures do not disable unrelated revision capability or erase earlier
uncertain intent; preview/capability is not a funds/number reservation.

Mixed legacy and short History/Detail/relationships, Dashboard, Cash Flow, Cash Out
Summary, Account/Allocation Movement and all six CSV schemas pass. Backend CSV
Blob bytes match frontend bytes. Legacy AR and new RA remain exact strings;
navigation remains ObjectId-based; History order remains postedAt DESC/_id DESC.

## Standalone legacy harness review — not freshly executed

No obsolete harness was adapted or its isolation guards bypassed.

| Exact path under apps/api/integration | Reason / replacement / residual gap |
| --- | --- |
| cash-in-posting.integration.mjs |Hardcoded27018 localhost-only safety, no counter setup; legacy/clock assumptions. New129 ordinary +181 revision +57 frontend actual suites replace relevant posting/replay/financial coverage. Old policy/failure combinations are not an identical rerun.|
| cash-out-posting.integration.mjs |Same27018/no counter preparation; unchanged old fixture contracts. Replaced applicable coverage by129/181/57; exact old path combinations unexecuted.|
| book-transfer-posting.integration.mjs |27018-only and legacy number expectations/no counter initialization. New129/172 exercise unchanged BT transaction options and actual financial conservation.|
| allocation-reallocation-posting.integration.mjs |27018-only, old numbering/clock/setup. New129/57 exercise RA, legacy AR, guards and conservation.|
| cash-in-revision-posting.integration.mjs |Scoped fake client at fixture composition, absent counters/fingerprints and patched ordinary clocks. A01 candidate-only assertion amendment reviewed, but not executed here. New181 exercises actual CI financial ordering, retries, lost replies and bounded chains.|
| cash-out-revision-posting.integration.mjs |Scoped fake client, absent counter resources and patched ordinary timestamps. Existing IDs/key/time equality preserved; added candidate checks reviewed. New181 covers CO31-correction/terminal64-record graph boundary and rollback.|
| cash-in-revision-acceptance.integration.mjs |Scoped fake client incompatible with genuine allocator client; old clock/setup assumptions. New57 +21 mounted +894 existing frontend cover relevant UI/recovery/read behavior; not the identical old end-to-end matrix.|
| cash-out-revision-acceptance.integration.mjs |Same fake client and missing counter setup, timestamp patching. New57/181 and mounted suites replace applicable coverage; exact old matrix unexecuted.|
| cash-out-revision-frontend.integration.mjs |Scoped fake client and ordinary writer dependency. New21 real-mounted and57 actual HTTP/frontend supplement existing focused tests; not every historical UI timing permutation.|
| cash-in-revision-browser.mjs |Old browser host uses fake scoped client and no counter preparation. Replaced by the new retained real-client environment; developer browser acceptance remains pending.|
| allocation-metadata-policy.integration.mjs |Scoped fake client used by ordinary CI writer, no numbering setup. BUG-001 covered by328 fresh domain/admin/policy/settings cases and unchanged implementation; exact prior Mongo rename/concurrency harness not rerun.|

These limitations do not block preparing TN-05B: required fresh actual suites all
pass with genuine clients and valid counters. They are residual coverage limits,
not an assertion that every prior harness passed or that full release acceptance
is complete. Any legacy harness adaptation needs separate approval and explicit
scope; final TN-05C review must retain this disclosure. CI's existing generic
chain-limit error remains backlog; no new financial limit or fix is introduced.

## Retained manual environment and credentials

Prepared after automated checks passed. **Intentionally running for TN-05B**:

- Frontend: <http://127.0.0.1:4178>
- Actual API: <http://127.0.0.1:3188>
- Isolated DB: `zhr_tn05a_test_9d0cbff3c164c920b3960c7eeffeb684`
- API and frontend PID:50792, one dedicated harness process owns both actual
  Fastify and Vite servers. Launcher parent50791; it creates no additional server.
- Both listeners verified loopback-only and unoccupied before startup; no unrelated
  process was killed. Existing shared test mongod is not owned by this harness.
- `/health`:200 `{"status":"ok","service":"zhr-finance-v2-api"}`.
- `/ready`:200 `{"status":"ok","database":"ready"}`.
- Counter prerequisite assertion PASS; collection explicitly initialized in owned
  fixture setup. The production operator CLI/TTY rule was not changed or bypassed.
- Both revision services explicitly enabled/initialized only in this synthetic
  host; both Detail capabilities true. Production/default flags remain untouched.
- Synthetic ADMIN is ACTIVE and actual HTTP login succeeded. Session lasts8h;
  log in again after expiry. Never substitute real credentials.

Private manifest (0600 inside0700 ignored folder):
`infra/m033b/.local/zhr_tn05a_test_9d0cbff3c164c920b3960c7eeffeb684/manual.json`.
Retrieve synthetic login locally (do not paste the manifest into a release):

```sh
node --input-type=module -e 'import fs from "node:fs"; const m=JSON.parse(fs.readFileSync("infra/m033b/.local/zhr_tn05a_test_9d0cbff3c164c920b3960c7eeffeb684/manual.json")); console.log(m.login)'
```

Fresh reproducible host command, only after all automated checks and verified
infrastructure are available; never reuse an existing name or run while4178/3188
are occupied:

```sh
TN05A_DATABASE="$(node --input-type=module -e 'import {randomBytes} from "node:crypto"; console.log("zhr_tn05a_test_"+randomBytes(16).toString("hex"))')"
NODE_ENV=test ZHR_TN05A_TEST_DATABASE="$TN05A_DATABASE" ZHR_TN05A_WRITE_APPROVAL="$TN05A_DATABASE" \
  node apps/api/integration/transaction-number-manual-environment.mjs
```

Ambient Mongo variables/NODE_OPTIONS must be absent. No default financial DB is
used. The tool positively verifies deployment, principal, ownership/catalog UUIDs
and exact namespace before fixture work and cleanup. The test principal has broad
rights on this isolated deployment; ownership checks are cooperative harness
controls, not server-side least-privilege certification.

One initial new-tool setup attempt failed because ensureIndexes had already
installed GLOBAL documents. Only the new fixture setup was corrected to replace
its owned initial control/state rows before seeding. Failed namespace
`zhr_tn05a_test_5b0ed06e569f50c0fb531f4d609c168a` was removed after ownership checks;
its completed.json confirms unchanged unrelated inventory. No runtime defect/fix,
reused namespace or failed run represented as PASS.

A final actual-HTTP readiness check returned200/canCommit:true for all four
independent source previews and200 for all six reports. Financial/counter/guard/
ledger/hierarchy/policy fingerprint stayed exactly
`a6267a84c37aeb7bcd0cbe39f009e6a9b86d0a30983b5a56e7657e101840cdef`
before and after. Authentication sessions are intentionally outside that financial
fingerprint. No source was compensated during preparation.

## Synthetic manifest and deterministic manual actions

Opening handoff:15 transactions (11 legacy,4 short), all readable via actual Detail.
Historical fixture starts with CI1500/CO1000 and balance500, funds1,000,000, moves
BT10,000/AR5,000 and contains historical CI/CO correction pairs. Real writers built
the setup; Dec03 references were converted to legacy only in the fresh owned
fixture, and that fully converted setup day's counters removed before freezing
source/policy immutability. This is not a runtime rewrite/fallback. All live writes
are short-only. Historical snapshots remain immutable. Active compatible policy
v1 distributes100% to source LEAF,0% to other LEAF; hierarchy revision1.

| Owner | Synthetic ID | Opening balance |
| --- | --- | ---: |
| Physical A: CO04-CASH-A / Synthetic cash A |000000000000000000000190|Rp1,021,600|
| Physical B: CO04-CASH-B / Synthetic cash B |000000000000000000000191|Rp10,000|
| LEAF A: Synthetic source leaf |000000000000000000000320|Rp1,026,600|
| LEAF B: Synthetic other leaf |000000000000000000000321|Rp5,000|

Physical total and unique-LEAF total each1,031,600; do not sum the two totals.
Opening current WIB day counters: CI2/CO2; BT/RA/CIR/COR absent (not stored zero).

Four independent unresolved sources (each source/ledger stays immutable):

| Scenario / Detail path | Source reference | Source → corrected | Physical A / LEAF A delta | New namespaces / derived resolution |
| --- | --- | --- | --- | --- |
| CI reverse: /transactions/6b16123a45459bdb7f475f2a |CI-20261207-000001|10,000 →0|-10,000 each|CIR+1; original REVERSED|
| CI correct: /transactions/6b16123a45459bdb7f475f2d |CI-20261207-000002|20,000 →15,000|-5,000 each|CI+1,CIR+1; original CORRECTED, new P current|
| CO reverse: /transactions/6b16123a45459bdb7f475f30 |CO-20261207-000001|3,000 →0|+3,000 each|COR+1; original REVERSED|
| CO correct: /transactions/6b16123a45459bdb7f475f33 |CO-20261207-000002|4,000 →2,500|+1,500 each|CO+1,COR+1; original CORRECTED, new P current|

Use reason `TN05B synthetic acceptance` and verify Preview before explicit Confirm.
No scenario should use another scenario's source or a generated replacement.
Physical B/LEAF B are unchanged by these four actions. No current-policy replay.

### Group A — ordinary, execute in this order

1. Login; record opening balances/counters and History count15.
2. Cash In1,000 to Physical A, then another1,000 to A. Verify100% source LEAF
   credit and same-namespace increment; each only after Review/Confirm.
3. Cash Out500 from A/source LEAF. Verify both debit500 once.
4. Book Transfer200 A→B. Verify Physical A-200/B+200, Allocation unchanged.
5. Reallocation100 source LEAF→other LEAF. Verify LEAF A-100/B+100, Physical unchanged.
6. Expected balances after A: Physical A1,022,900/B10,200; LEAF A1,028,000/B5,100.
   Counts20, counters CI4/CO3/BT1/RA1. No CIR/COR yet.

These exact sequences apply only on the same WIB posting day as setup, in this
order, with no extra posts. A later WIB day starts independent counters. Backdating
transaction date does not select a number namespace. If any extra action occurs,
use manifest baseline plus actual committed deltas; do not force/reset a sequence.

### Group B — revision, after A

1. Open CI_REVERSE Detail above, full reverse10,000. Preview must write nothing;
   Confirm creates one CIR, no new CI. Follow related ObjectId links.
2. CI_CORRECT20,000→15,000 creates R20,000/P15,000; financial P credit precedes R
   debit. Shared CI counter advances once and CIR once.
3. CO_REVERSE3,000 creates one COR credit, no CO replacement.
4. CO_CORRECT4,000→2,500 creates R4,000/P2,500, reversal credit precedes replacement
   debit. Shared CO counter advances once and COR once.
5. Reopen each source; reference/amount/original ledger immutable, derived resolution
   and reciprocal links correct. Explicit same-key recovery returns the committed
   operation, never another R/P or number. A new-key attempt on resolved source rejects.
6. After A+B:26 records; Physical A1,012,400/B10,200; LEAF A1,017,500/B5,100.
   Separate totals1,022,600. Counters CI5/CO4/BT1/RA1/CIR2/COR2 if same day/order.

### Group C — readers and six CSV downloads

1. History mixed legacy/short, sorted postedAt DESC then ID DESC; open legacy funding,
   legacy CO, legacy BT, legacy AR and historical CIR/COR/R/P links from manifest.
2. Open each new Detail and related source/replacement/reversal; compare entire text
   with authoritative manifest/History. Navigation uses ID, not number.
3. Inspect Dashboard and all six Reporting pages for December2026, account A and
   source LEAF where required. Negative net values remain supported. No engineering
   reinterpretation or Physical+Allocation double counting.
4. Export Cash Flow, Account Balance, Account Movement, Allocation Balance,
   Allocation Movement and Cash Out Summary CSV. Verify exact legacy/short text and
   existing schemas/amounts, filename and one download per click. Actual OS download
   completion and browser interaction are developer checks, still PENDING here.

### Group D — developer visual evidence, still PENDING

Repeat History, Detail, ordinary receipts, revision preview/confirmation, related
navigation and representative reporting/CSV controls in desktop light, desktop
dark, mobile light and mobile dark. Check full18/19-character short references,
full accessible legacy references via existing title/Detail, keyboard/focus,
wrapping and no page-level horizontal overflow. Table-local overflow is intentional.
Record viewport/theme and actual observations; do not infer pixels from JSDOM.

### Group E — controlled frontend errors and recovery, after A+B

Server-side errors, budgets and rollback already have real Mongo/HTTP evidence.
For developer UI inspection only, use an isolated temporary browser tab on this
synthetic host. This optional client-only override never changes a server route,
DB/counter or primary fixture. It blocks the one ordinary CI request before network
dispatch and returns labeled synthetic responses. It is not natural failure or
backend error evidence. Do not run on any other origin.

Before preparing a new Cash In11 to Physical A, paste into that tab's console:

```js
if (location.origin !== 'http://127.0.0.1:4178' || window.tn05Fault) throw Error('Wrong host or already installed');
window.tn05Fault = {native: window.fetch, code: 'TRANSACTION_NUMBER_NOT_READY', blocked: 0};
window.fetch = async function(input, options = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href);
  const f = window.tn05Fault;
  if (url.origin === location.origin && url.pathname === '/api/v1/transactions/cash-in' && options.method === 'POST') {
    f.blocked++;
    return new Response(JSON.stringify({error: {code: f.code, message: 'Controlled TN05B client-only fixture'}}),
      {status: f.code === 'TRANSACTION_NUMBER_EXHAUSTED' ? 409 : 503, headers: {'content-type': 'application/json'}});
  }
  return f.native.call(window, input, options);
};
```

1. Explicitly Confirm CI11: NOT_READY message; pending amount/account/key frozen,
   no network POST/financial change. No automatic retry.
2. Set `tn05Fault.code = 'TRANSACTION_NUMBER_BUSY'`; explicitly retry the existing
   pending intent. BUSY message, same frozen intent, no network post.
3. Set `tn05Fault.code = 'TRANSACTION_NUMBER_EXHAUSTED'`; retry existing intent.
   EXHAUSTED must retain prior uncertain intent. No new key or disabled unrelated actions.
4. Restore with `window.fetch = tn05Fault.native; delete window.tn05Fault` **before**
   explicit same-key recovery. It now posts CI11 once; verify one number/credit,
   confirmed cleanup and ObjectId navigation. Physical A and LEAF A each+11; CI+1;
   after A+B+E:27 records, A1,012,411, LEAF A1,017,511; B balances unchanged.
5. Reloading the same tab removes the override but retains sessionStorage intent;
   never clear storage or create a replacement key to recover. Do not leave the
   override installed. Repeat UI variants only with newly documented independent
   synthetic sources and adjusted outcomes, not the already resolved B sources.

The six-workflow mounted21 and native frontend/HTTP57 suites are the reproducible
controlled-fault coverage for all workflows, including revision capability and
earlier committed/lost-result cases. They require no unsafe HTTP debug endpoint.
Do not corrupt live primary manual counters to mimic exhaustion/not-ready. Any
additional server-side fault visual host requires its own fresh owned fixture;
use existing automated fault harnesses instead of changing runtime source.

## Ownership-verified cleanup — defer until TN-05C

All four automated test DBs are already removed. The single successful manual DB
and its local server process are deliberately retained. Final cleanup is **not**
claimed complete. Stop only via this exact harness-owned marker after developer
testing and TN-05C authorization:

```sh
touch infra/m033b/.local/zhr_tn05a_test_9d0cbff3c164c920b3960c7eeffeb684/STOP
cat infra/m033b/.local/zhr_tn05a_test_9d0cbff3c164c920b3960c7eeffeb684/completed.json
```

Wait for completed.json, then verify closed/ownedDatabaseRemoved and unchanged
unrelated inventory, initial source/policy hashes and final guard/ledger/counter
reconciliation. The harness closes only its API/Vite handles, verifies live Mongo
fingerprint, ownership marker/catalog UUIDs and inventory, then drops only its own
DB. If reconciliation/ownership/inventory fails it retains data and writes
cleanup-blocked.json: inspect rather than rm/kill/drop manually. Never stop shared
mongod, delete other databases or remove private evidence. STOP does not kill the
parent launcher directly; it exits when its owned child finishes.

## Remaining gates and recommendation

TN-05B actual developer functional/desktop/mobile/dark/browser acceptance and
TN-05C final reconciliation/cleanup remain pending. No screenshots or browser
visual PASS are fabricated. This environment handoff is not manual acceptance.

TN-06 requires maintenance approval, release-specific backup/restore decision,
explicit exact-target counter initialization approval, read-only transition-day
namespace assessment under A03, compatible frontend rollout and cached-tab/pending-
intent controls, separately approved production deployment and reader-compatible
recovery. No production mutations are prepared/executed here. Dense higher-sorting
legacy data may legitimately block A03; no automatic budget increase/repair.

Production performance remains BLOCKED/unverified; natural failover/crash durability,
interactive production operator CLI use, old standalone integration permutations
and CI chain-limit generic error behavior remain disclosed limitations. The Vite
warning is retained without unrelated optimization. Existing financial release
exceptions are preserved, not silently waived for this feature.

**Recommendation: READY FOR TN-05B DEVELOPER ACCEPTANCE. TN-05B/TN-05C and production
release readiness are not closed. No commit, push, deployment or production access.**

Final TN-05A Git scope:28 modified/24 untracked,52 pending paths, nothing staged.
Only the three enumerated TN-05A additions differ from the entry inventory; all49
prior pending files and all518 tracked content retain their captured hashes.


## TN-05C / TN-06A closure and release addendum — 7 December 2026

**TN-05B: PASS — DEVELOPER CONFIRMED ALL MANUAL SCENARIOS.** The developer explicitly
confirmed functional and visual acceptance and requested production deployment.
That confirmation is authoritative manual acceptance, not independently captured
browser automation. No screenshots, OS-download capture, individual scenario
journal or automated browser visual evidence were supplied or fabricated.
TN-05A's earlier illustrative action order/outcomes remain historical test guidance,
not a claim that every listed operation was committed in the retained database.

**TN-05C: CLOSED.** Independently available retained-database evidence is as follows.
The exact owned process, loopback listeners, private manifest, test principal and
positive deployment/process fingerprint were verified before database reads.
A read-only primary snapshot transaction reconciled all persisted records, guards,
ledger chains and revision graphs. Source/policy immutability was compared with
its captured TN-05A hash before cleanup.

| Actual retained state | Verified result |
| --- | --- |
| Financial transactions |17: CI6, CO6, BT1, RA1, CIR1, COR2|
| Physical / Allocation ledger entries |17 /17; owner coverage, sequence, before/after, direction and amount reconcile|
| Initial immutable records |All15 original fixture records +their ledgers +policy snapshots unchanged|
| Original immutable SHA-256 |cfff9abe4201940eea35e6caf3314facd08bc3ee88be590dd82362335a084f57; final equal|
| Physical A /B |Rp1,022,600 /Rp10,000; versions16 /1|
| Source LEAF /other LEAF |Rp1,027,600 /Rp5,000; sequences16 /1|
| Separate Physical and unique-LEAF totals |Each Rp1,032,600; never added together as extra money|
| Hierarchy |revision1, fenceVersion12; active policy v1 /activeHierarchyRevision1|
| Short uniqueness /counter continuity |PASS in this known-complete owned synthetic fixture|
| Revision relationships |Existing CI and CO graph validators PASS; reciprocal links, amounts and ledger ordering retained|

Actual Cash Out correction (read from persisted data, not predicted numbers):

| Role | ID | Reference | Amount |
| --- | --- | --- | ---: |
| Original |6b16123a45459bdb7f475f33|CO-20261207-000002|Rp4,000|
| Reversal |6b162b0d45459bdb7f475f3c|COR-20261207-000001|Rp4,000 credit|
| Replacement |6b162b0d45459bdb7f475f3d|CO-20261207-000003|Rp3,000 debit|

Net adjustment **+Rp1,000** to Physical A and source LEAF. This agrees exactly
with the reported final balances above. Original derived resolution is CORRECTED;
its persisted original amount/reference/ledger are unchanged. These two R/P records
are the only transactions added after the15-record handoff. Other manual scenarios
remain developer-confirmed, rather than individually proven by retained commits.

Current WIB day2026-12-07 counters: CASH_IN2, CASH_OUT3,
CASH_OUT_REVERSAL1. The CO replacement shares and advances the ordinary CO namespace
from2 to3; COR is its independent first namespace. No stored zero or unnecessary
replacement namespace. Other current-day namespaces are absent because their
corresponding committed fixture records remain legacy. Historical legacy records
do not require retroactive counters. The complete synthetic short sequences match
highest counters and have no duplicate/missing references. This is not a universal
historical gap or entitlement audit. Manual failed-operation attempts have no
retained request journal; individual failures/rollback/zero consumption are proven
by the fresh automated rejection/fingerprint suites, not invented manual traces.

Financial reconciliation fingerprint:
`ed6c031ae83b9adaf23b911587de449ab3ad33373691eeb04f497933fb6405d0`.
The ephemeral read-only checker initially assumed entryNo1 for both sides of BT/RA;
its verification-only expectation was corrected to the existing destination
entryNo2 contract. No runtime, fixture data, existing test or business invariant
changed. The final full reconciliation passed.

### Cleanup evidence

After reconciliation, executed only the approved STOP marker for the owned manual
host. The harness rechecked marker, live deployment identity, catalog UUIDs,
immutable originals, final ledger/counter state and unrelated inventory before
removing its database. Completed at2026-12-07T03:48:22.458Z (10:48:22 WIB).

- completed.json: closed=true, ownedDatabaseRemoved=true,
  unrelatedInventoryUnchanged=true, immutableOriginalsUnchanged=true.
- completed.json SHA-256:
  `5c8c024aa3e9ded0749ab1b517dd2fb72f365c007c89d5655249d096bc292a1c`.
- Independent follow-up confirmed DB absence and exact unrelated database-name
  inventory equality with the pre-cleanup inventory minus this owned DB.
- Owner PID50792 and launcher50791 exited normally;4178/3188 have no listeners.
  No unrelated process, shared test mongod, database or configuration was stopped.
- Ignored private evidence is retained; no credentials, manifest, STOP/local runtime
  file, database dump or generated asset is included in the release.

### Fresh final release checks

| Fresh check | Result |
| --- | --- |
| Workspace API /web /policy DOM /contracts |3753 /2251 /1 /247 PASS|
| **Full workspace** |**6252 PASS,0 FAIL,0 SKIPPED**|
| Actual counter MongoDB |172 PASS|
| Actual ordinary writer MongoDB/HTTP |129 PASS|
| Actual revision writer MongoDB/HTTP |181 PASS|
| Actual frontend/HTTP/MongoDB |57 PASS;202 requests|
| Workspace API/web/contracts build |PASS; Vite595.24kB/gzip160.40kB warning retained|
| All pending JS/MJS |40 syntax PASS|
| Changed Vue scripts/templates |2 SFCs compile PASS|
| Runbook embedded Node snippets |2 syntax PASS|
| Documented read-only operator recipes |9 isolated checks PASS; fingerprint equality|
| Full tracked/untracked whitespace; git diff --check |PASS|
| Protected runtime/source/test scope |All518 tracked content unchanged;44 of52 entry paths byte-identical; six test/doc files differ only by one terminal blank line; acceptance MD/JSON updated|

Focused historical counts above are preserved as historical; fresh workspace totals
are not combined with overlapping suites. All four integration runs used new names
and were cleaned sequentially, without reusing the manual DB or older namespaces.

| Final fresh suite | Owned namespace | completed.json SHA-256 |
| --- | --- | --- |
|counter|zhr_tn03b_test_c5c7a0929efaaebdea8b25fb530fd0c7|57780e87095b8bdc80851dbe77b21e4de746eeab2441b17e7fe2a1c6a5334d9e|
|ordinary|zhr_tn03c_test_e2485a59918aefb82b3bbef0bbcdb652|235f59c67e255ec415d87ad4c9984defcc39ad569a53dc246bceb10ae0db1cc2|
|revision|zhr_tn03d_test_a572aab315ad393da3f3fcab8937d07b|8d8f40219e98f828786cc9ff0d2ab37066f22032c43de7952ca78b49ab90b761|
|frontend|zhr_tn04_test_41bc6d7e8f3d1ebbe9b16599f028b0b6|3ff648e71099397ccc8b5cb164463ee411ce2203ae43add66011e3b9024e6020|

The following two affected suites were rerun after EOF-only cleanup, superseding
only their pre-cleanup run identities/hashes above:

| Suite | Final owned namespace | completed.json SHA-256 |
| --- | --- | --- |
|revision|zhr_tn03d_test_8ad451962e6e9c1a10a5719a6797a758|99a0195bb1d4805171c0e6b061d09cf8ae06d6d6d10dcf8f0e9619f2ae0ae777|
|frontend|zhr_tn04_test_483daddd83860ee9916be9c0e6489d9b|82180ab8f1bc12627e1d96aaab3a624071680f059079b36eaa87fac4de6e6303|

All four final completed artifacts confirm exact owned DB removal and unchanged unrelated
inventory; frontend confirms HTTP server closed. The separately owned runbook
verification DB was also removed, with unchanged unrelated inventory. Nine checks
covered unique-index preflight; empty and six-valid namespace eligibility; and
NO-GO for counter-ahead, terminal exhaustion,129 higher legacy candidates, missing
counter with issued short, wrong type and short postedAt-day mismatch. These were
probe-only synthetic metadata fixtures, not valid financial posting histories.
No production execution/performance is inferred. The documentation recipes were
extracted and executed unchanged except the explicitly substituted isolated target;
no financial writes occurred during the recipes themselves.

Full entry52-file and518-tracked hashes were captured before release work. Of the original
49 pending files,43 remain byte-identical; six non-runtime test/documentation files
received only the terminal-blank-line cleanup described below. Both acceptance artifacts retain
the original evidence and append closure facts; no protected implementation changed.
The evidence JSON contains the fresh log hashes, cleanup/reconciliation results,
exact release inventory and prior captured hashes. No dependency, new production
index, startup flag, API/CSV schema, posting arithmetic, ledger/guard, policy,
hierarchy, auth or recovery-contract change was introduced during finalization.

### Staged whitespace correction and affected verification

The first `git diff --cached --check` detected one new blank line at EOF in six
previously untracked test/doc files. Earlier `git diff --check` did not inspect
untracked content, and the separate trailing-spaces check did not detect this EOF
case. This was a formatting defect in release inputs, not a material financial
acceptance failure. Final cleanup removed exactly one terminal empty line from:

- apps/api/integration/transaction-number-frontend.integration.mjs
- apps/api/integration/transaction-number-revision-writers.integration.mjs
- apps/api/test/transaction-number-revision-writers.test.js
- apps/web/test/transaction-number-frontend-dom.test.js
- apps/web/test/transaction-number-frontend.test.js
- docs/testing/transaction-number-ordinary-writer-integration.md

All nonblank bytes/assertions are unchanged; before/after hashes are in the evidence
JSON. No runtime implementation or tracked file was edited. The affected46 revision
unit +95 frontend unit +21 mounted DOM cases (162 combined), full6252 workspace,
and affected181 revision/57 frontend actual MongoDB suites were rerun on the final
bytes using new owned namespaces. Unchanged172 counter/129 ordinary results and
build still correspond exactly to their frozen implementation inputs. Staged
whitespace acceptance is based on the corrected full53-file index, not the earlier
failed staged check. No test was weakened/deleted/skipped and no runtime fix occurred.

### Final release inventory and TN-06A boundary

Exactly53 release files: the approved52-file FEATURE-003 entry inventory plus the
requested production deployment runbook. Finalization updates this acceptance document and its evidence JSON, adds the
runbook and removes one terminal empty line in six non-runtime test/doc files.
All runtime implementation remains byte-identical to the approved entry. Aside
from the six disclosed terminal blank lines, other test/documentation content is
also unchanged.

- `apps/api/integration/cash-in-revision-posting.integration.mjs`
- `apps/api/integration/cash-out-revision-posting.integration.mjs`
- `apps/api/integration/transaction-number-frontend.integration.mjs`
- `apps/api/integration/transaction-number-manual-environment.mjs`
- `apps/api/integration/transaction-number-ordinary-writers.integration.mjs`
- `apps/api/integration/transaction-number-revision-writers.integration.mjs`
- `apps/api/integration/transaction-number-standardization.integration.mjs`
- `apps/api/scripts/transaction-number-counters.mjs`
- `apps/api/src/modules/transactions/allocation-reallocation-posting-service.js`
- `apps/api/src/modules/transactions/book-transfer-posting-service.js`
- `apps/api/src/modules/transactions/cash-in-posting-service.js`
- `apps/api/src/modules/transactions/cash-in-revision-repository.js`
- `apps/api/src/modules/transactions/cash-in-revision-routes.js`
- `apps/api/src/modules/transactions/cash-in-revision-service.js`
- `apps/api/src/modules/transactions/cash-out-posting-service.js`
- `apps/api/src/modules/transactions/cash-out-revision-repository.js`
- `apps/api/src/modules/transactions/cash-out-revision-routes.js`
- `apps/api/src/modules/transactions/cash-out-revision-service.js`
- `apps/api/src/modules/transactions/financial-posting-routes.js`
- `apps/api/src/modules/transactions/financial-transaction-repository.js`
- `apps/api/src/modules/transactions/transaction-number-http-contract.js`
- `apps/api/src/modules/transactions/transaction-number-repository.js`
- `apps/api/src/modules/transactions/transaction-routes.js`
- `apps/api/test/transaction-number-http-contract.test.js`
- `apps/api/test/transaction-number-ordinary-writers.test.js`
- `apps/api/test/transaction-number-repository.test.js`
- `apps/api/test/transaction-number-revision-writers.test.js`
- `apps/web/src/components/transactions/CashInRevisionActions.vue`
- `apps/web/src/components/transactions/CashOutRevisionActions.vue`
- `apps/web/src/services/book-transfer-recovery.js`
- `apps/web/src/services/book-transfer.js`
- `apps/web/src/services/cash-in-recovery.js`
- `apps/web/src/services/cash-in-revision.js`
- `apps/web/src/services/cash-out-recovery.js`
- `apps/web/src/services/cash-out-revision.js`
- `apps/web/src/services/reallocation-recovery.js`
- `apps/web/src/services/transaction-number-errors.js`
- `apps/web/test/transaction-number-frontend-dom.test.js`
- `apps/web/test/transaction-number-frontend.test.js`
- `docs/design/cash-in-revision-posting.md`
- `docs/design/cash-out-reversal-correction.md`
- `docs/design/cash-out-revision-posting.md`
- `docs/design/transaction-number-standardization.md`
- `docs/testing/transaction-number-counter-integration.md`
- `docs/testing/transaction-number-final-acceptance-evidence.json`
- `docs/testing/transaction-number-final-acceptance.md`
- `docs/testing/transaction-number-frontend-compatibility.md`
- `docs/testing/transaction-number-ordinary-writer-integration.md`
- `docs/testing/transaction-number-production-deployment.md`
- `docs/testing/transaction-number-revision-writer-integration.md`
- `packages/contracts/src/index.js`
- `packages/contracts/src/transaction-number.js`
- `packages/contracts/test/transaction-number.test.js`

Release commit message: `feat(transactions): standardize transaction numbers`.
The authoritative commit SHA, parent, staged/committed statistics and safe-fast-
forward push result are recorded by the final Git command/report, not a fabricated
self-referential commit hash in this document. Origin was verified as
`https://github.com/simcle/zhr-finance-v2.git`; actual remote main initially matched
`1ace5a80e0622ee07f429c5d7591b4a49b4c3ffb`. Recheck immediately before push and use
normal non-force update; stop for unexpected remote work. No amend or production
operation is authorized by this release commit.

### Remaining limitations and TN-06B gates

Developer-confirmed TN-05B PASS and verified TN-05C closure supersede their earlier
pending status. Keep the complete standalone legacy-harness limitations above;
those paths were not silently rerun/adapted or relabeled PASS. Required new actual
suites and preserved financial regressions pass. Production performance remains
BLOCKED/unverified; natural failover/crash durability, generic CI chain-limit error
handling and Vite chunk warning remain unresolved prior limitations.

[The production runbook](transaction-number-production-deployment.md) supplies exact
preflight/counter commands, actual-WIB-day bounded read-only namespace assessment,
ordered maintenance/backup/frontend/init/start/smoke procedure and abort boundaries.
A release-specific backup/restore decision is still required; no prior waiver is
inherited. Production host/DB/config identity, explicit initialization approval,
transition-day conditions, cached-tab/frontend/pending-intent assurance, production
deployment and legitimate smoke acceptance have not been executed by this agent.
Once short numbers commit, incompatible legacy writers/frontends are not rollback
options. Do not reset/reconstruct counters or renumber history.

**TN-05 ACCEPTANCE CLOSED with developer-confirmed manual evidence and documented
limitations. TN-06A is limited to release documentation/commit/push. READY FOR
TN-06B PRODUCTION DEPLOYMENT, subject to its explicit operational gates. No production
access, initialization, deployment, writer activation or production recovery here.**


## TN-06C — production acceptance and final feature closure

Closure date: **7 December 2026, WIB**. Final status:
**ZHR-FIN-FEATURE-003 — CLOSED — PRODUCTION DEPLOYED & DEVELOPER ACCEPTED**,
with the backup, security, performance, durability and coverage exceptions below.
TN-01 through TN-05C and TN-06A are CLOSED; TN-06B is SUCCESS based on the supplied
operator deployment evidence; TN-06C is CLOSED based on developer-confirmed PASS.
This addendum supersedes earlier pending production gates without rewriting their
historical evidence or converting remaining unverified conditions into PASS.

### Evidence attribution and verified documentation baseline

The developer explicitly supplied production deployment results and confirmed all
10 production acceptance items PASS. Deployment facts below are **OPERATOR-REPORTED**;
checklist results are **DEVELOPER-CONFIRMED**. The documentation agent verified only
local Git, actual origin/main, documentation scope and protected file hashes.
It did not access the production host, application URL, MongoDB, live logs or
production financial records, run posting, initialize counters or deploy.

Verified local baseline: main, clean working tree, HEAD and actual remote main
`428b660f7e7bec23931a52e0702a77de9db51edd`, message
`feat(transactions): standardize transaction numbers`.
All 543 tracked-file SHA-256 hashes were captured before this documentation task.
Only the two authorized Markdown documents may change; the other 541 tracked
files, including all implementation, tests, dependencies, configuration and prior
structured acceptance evidence, remain byte-identical.

### Operator-reported production deployment

| Item | Supplied production result |
| --- | --- |
| Deployment date |7 December 2026, WIB|
| Host / checkout |ZHRLEATHER / `/srv/zhr-finance`|
| Application URL |https://finance.zhrleather.com|
| Systemd service |`zhr-finance`|
| Runtime user and group |`zahirkulitgarut`|
| Node.js / npm |v24.23.0 / 11.21.3|
| Database / replica set / primary |`zhr_finance_v2` / `rs0` / `localhost:27017`|
| Existing unique transaction-number index |Verified; no additional financial transaction index created|
| Available storage before startup |Approximately 52 GB; not a capacity/performance certification|
| Previous application release |`42529c220fcea43b37c2228b48281e5454b1e2cf`|
| New deployed application release |`428b660f7e7bec23931a52e0702a77de9db51edd`|
| Git update / working tree |Fast-forward pull / clean|
| Installation and build |`npm ci` and workspace build PASS|
| Service stopped |2026-12-07 16:43:59 WIB|
| Service started |2026-12-07 16:51:44 WIB|
| API listening |2026-12-07 16:51:45 WIB|
| Stop-to-start interval |7 minutes 45 seconds; not a measured end-user availability SLA|
| API PID at startup |22498; point-in-time reported identity|

Reported compatible frontend assets:
`assets/index-CFe9PkIO.js` and `assets/index-Dydemlhn.css`.
Localhost `/health`, localhost `/ready`, HTTPS `/health` and HTTPS `/ready` all
passed according to the submitted evidence. Observed response bodies were:

```json
{"status":"ok","service":"zhr-finance-v2-api"}
```

```json
{"status":"ok","database":"ready"}
```

The submitted startup log excerpt showed successful API listening with no startup
error observed. This is not independent log inspection, proof of sustained health,
all-namespace readiness, load acceptance or crash durability.

### FEATURE-003-specific backup decision

**SKIPPED — OWNER EXPLICITLY APPROVED FOR FEATURE-003.** The owner approved skipping
the database backup for this release. No backup or restore acceptance, backup hash,
verified recovery point or successful restore is claimed. Previous feature waivers
are not the basis of this decision, and this waiver must not carry into future
releases. Backup/restore verification remains backlog. Operating without a verified
release backup retains recovery/data-loss risk; a future restore must preserve a
consistent financial-plus-counter recovery point and reconcile later legitimate
commits, never restore counters separately or blindly overwrite newer activity.

### Interactive counter initialization and actual-day assessment

Operator reports successful interactive initialization against the exact approved
DB `zhr_finance_v2`, including typing the required exact database confirmation.
Both initialization and subsequent read-only prerequisite check returned:

```text
Transaction number counter prerequisites verified.
```

No historical renumbering or migration was performed. No additional financial
transaction index was created. This records operator execution of the existing
explicit tool; no request/startup auto-provisioning or counter reconstruction is
introduced, and the documentation agent did not run production initialization.

Read-only transition-day assessment:

- Actual assessment timestamp: **2026-12-07T09:49:45.141Z**
  (16:49:45.141 WIB, inside the reported service stop/start window).
- Actual WIB posting day: **2026-12-07**.
- Result: **ELIGIBLE_IN_THIS_READ_SCOPE_ONLY**.

| Transaction namespace | State | Returned | Inspected | Inspected legacy |
| --- | --- | ---: | ---: | ---: |
| CASH_IN |FIRST_ELIGIBLE|0|0|0|
| CASH_OUT |FIRST_ELIGIBLE|0|0|0|
| BOOK_TRANSFER |FIRST_ELIGIBLE|0|0|0|
| ALLOCATION_REALLOCATION |FIRST_ELIGIBLE|0|0|0|
| CASH_IN_REVERSAL |FIRST_ELIGIBLE|0|0|0|
| CASH_OUT_REVERSAL |FIRST_ELIGIBLE|0|0|0|

These are operator-reported bounded read-scope observations, not a complete audit
of historical references or financial data, a financial reservation, or a promise
of continued issuance. In particular, a new RA namespace does not audit historical
AR references outside that probe range. No production transaction numbers, amounts
or post-commit fingerprints were supplied separately to extend these observations.

### Production checklist — 10/10 DEVELOPER-CONFIRMED PASS

| Item | Acceptance |
| --- | --- |
| 1. Compatible frontend reload |DEVELOPER-CONFIRMED PASS|
| 2. Login and Dashboard |DEVELOPER-CONFIRMED PASS|
| 3. Physical and Allocation balance verification |DEVELOPER-CONFIRMED PASS|
| 4. Transaction History |DEVELOPER-CONFIRMED PASS|
| 5. Legacy Transaction Detail |DEVELOPER-CONFIRMED PASS|
| 6. Cash In Revision capability |DEVELOPER-CONFIRMED PASS|
| 7. Cash Out Revision capability |DEVELOPER-CONFIRMED PASS|
| 8. Legitimate financial posting |DEVELOPER-CONFIRMED PASS|
| 9. New transaction number format |DEVELOPER-CONFIRMED PASS|
| 10. Balance and ledger verification after posting |DEVELOPER-CONFIRMED PASS|

Exact committed production references, financial amounts, screenshots and
post-commit DB fingerprints were not separately supplied. No independent production
mutation verification is claimed. Synthetic transaction IDs/references and ledger
reconciliation earlier in this document remain local synthetic evidence and must
not be presented as production posting evidence. No additional production access
was used to manufacture missing evidence.

### Final numbering contract and preserved acceptance

Implemented format: **PREFIX-YYYYMMDD-NNNNNN**; supported prefixes
**CI, CO, BT, RA, CIR, COR**. Daily independent WIB namespaces, sequence
**000001–999999**, atomic counter allocation and global transaction-number
uniqueness remain authoritative. Ordinary/replacement CI share the CI counter;
ordinary/replacement CO share CO. Full reversal consumes one number; correction
consumes exactly two. Committed references remain immutable. No historical
renumbering, UUID fallback, new-key recovery or financial formula change.
Same-key recovery and the approved amendments remain intact:

- A01: only definitively aborted candidate numbers may change; stable identities,
  internal key/time and committed references remain protected.
- A02: authoritative same-actor/key replay precedes fresh allocation within the
  transaction; no duplicate financial posting or new sequence for committed replay.
- A03: approved bounded raw-candidate probe and fail-closed indeterminate result,
  not an unbounded historical scan or automatic repair.

Release verification remains the existing **6,252 workspace PASS** and
**539 actual MongoDB/HTTP PASS across four suites: 172/129/181/57**. Suites may
exercise overlapping scenarios; explicit integration totals include parent tests.
These are prior release acceptance results, not fresh tests or production tests
run during this documentation-only closure. Builds, financial integrity evidence,
manual acceptance attribution, EOF-only cleanup disclosures, protected hashes and
standalone-harness limitations above remain preserved. No application regression,
build, integration setup, dependency installation or npm audit fix was run here.

### Remaining backlog and recovery boundary

- **cross-spawn dependency security update:** the production npm audit reportedly
  found one critical cross-spawn vulnerability covering three Windows-specific
  advisories: `GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh` and
  `GHSA-w3gc-668g-rf8f`. The deployment review treated them as non-blocking for the
  Linux production host. This is attributed review evidence, not independent
  advisory validation, a patched-dependency claim or overall security certification.
  No dependency/lockfile change or `npm audit fix` occurred.
- Vite application chunk warning **595.24 kB** remains; no bundle optimization.
- Cash In chain-limit generic error handling remains backlog.
- Backup and restore verification remains unverified despite the release-specific
  waiver; no acceptance is inferred.
- Production performance benchmark/acceptance remains **BLOCKED / UNVERIFIED**.
- Natural failover and crash durability remain unverified.
- Previously documented standalone legacy harness limitations remain; those
  unexecuted paths are not relabeled PASS by production closure.

Short-number posting is now enabled in production according to developer
confirmation. Preserve the counter collection and compatible frontend/backend,
including the dual-format Book Transfer parser and compatible revision readers.
Do not roll back to an incompatible legacy financial writer/client, reset counters,
renumber history, discard unresolved idempotency keys or infer rollback from a
lost response. Prefer separately reviewed forward fixes; consistent recovery must
retain financial/counter integrity and legitimate later commits.

### Documentation-only Git closure

Only `docs/testing/transaction-number-final-acceptance.md` and
`docs/testing/transaction-number-production-deployment.md` are changed. Historical
preparation content is retained, with current-status notes and appended evidence.
Fresh verification is limited to documentation diff review, `git diff --check`,
exact two-file scope and SHA-256 equality for all other 541 tracked files.
Commit message: `docs(transactions): record transaction number production closure`.
The actual documentation commit SHA and safe non-force push/remote identity are
reported after Git completion; no self-referential commit SHA is invented here.

**TN-06C CLOSED; FEATURE-003 CLOSED — PRODUCTION DEPLOYED & DEVELOPER ACCEPTED,
with the explicit exceptions above.** Production stays on application release
**428b660f7e7bec23931a52e0702a77de9db51edd**. This documentation commit does not
change deployed application code and requires no production redeployment.
