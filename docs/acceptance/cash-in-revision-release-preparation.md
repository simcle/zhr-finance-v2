# TR-07 — Cash In revision final review and release preparation

Recorded 4 December 2026 (Asia/Jakarta), updated for final developer acceptance.
**Manual functional acceptance: PASS. Manual visual acceptance: PASS.** The
developer confirmed every manual scenario and approved TR-05/TR-06/TR-07 closure,
cleanup, final verification, commit and push. The automated browser connector
remained unavailable; no screenshots or automated visual evidence are fabricated.
**Production closure update, 4 December 2026: TR-08 and ZHR-FIN-FEATURE-001
are CLOSED with documented exceptions**, based on the owner-supplied production
report and developer confirmation. The agent has not accessed production. The
pre-deployment procedures and evidence below remain historical; the production
closure addendum records the owner-approved backup/restore waiver and outcomes.

## Baseline and review decision

Verified `main`, HEAD `a90cb885d9ddb11f46d2cac51a299b214a96fd70`, nothing staged,
50 modified / 33 untracked, 83 pending files, +5,707/-189 including untracked
content. All 83 hashes exactly match the final tested TR-06 source manifest.
All 83 files belong to the approved TR-02–TR-06 feature, tests or documentation.
No unrelated artifact, environment file, credential, production data, dependency
change, generated build output or database dump belongs in the release inventory.
Test URI construction reads private isolated credentials; it does not embed them.
Public synthetic fixture passwords are test-only, never production credentials.

Review result: **no new blocking implementation defect found**. No source, test
or financial contract was changed during TR-07 or finalization. The final approval
updates only this release-preparation document and the TR-06 acceptance document;
all original financial evidence is preserved. Release scope remains 84 files.
Earlier design documents record their respective stage; the TR-06 hardening
section supersedes their earlier descriptions of persisting confirmed receipts.
The implementation now retains resolved receipts only in memory and migrates
validated legacy confirmed recovery records safely.

| Invariant reviewed | Evidence and result |
| --- | --- |
| Original transactions, ledgers and policy snapshots immutable | Writer inserts new R/P records; never updates originals. TR-06 canonical BSON/EJSON hash and record-presence checks PASS. |
| Exact reversal | Planner validates historical policy, persisted original IN entries, identities, complete coverage and transitions; R debits the exact original owner amounts. |
| Historical correction | Replacement uses original policy ID/version, original account/business date/description; current policy activation or staleness does not substitute its distribution. |
| Credit-first atomicity | `execute()` writes replacement effects before reversal effects within one primary/snapshot transaction, majority commit, hierarchy fence and existing CAS. |
| Nonnegative balances | Existing physical transition rules and dedicated approved allocation reversal OUT path reject insufficient/unsafe balances and intermediate overflow. |
| Existing financial/security modules | 39 protected files remain byte-identical to HEAD, including all four ordinary posting services, physical guard/ledger and auth/session modules. Three already-approved allocation domain/guard/ledger adapters add the dedicated reversal path; ordinary entry points still reject new posting types. |
| Double compensation | Unique partial source/replacement references, reciprocal graph validation, source eligibility and transaction atomicity; same-source races fail or replay. |
| Idempotency and ambiguity | Actor/key root, canonical normalized intent/hash, frozen identities across retry, read-only receipt lookup; no automatic new-key posting after uncertainty. |
| Authorization/defaults/readiness | Revision writes are ACTIVE ADMIN-only. Literal `CASH_IN_REVISION_WRITES_ENABLED` defaults `false`; invalid values fail. Enabled startup requires primary replica set/sessions, hierarchy fence and exact required indexes. |
| Capability | Cached five seconds/single-flight, informational only. Preview/commit independently enforce live authorization/readiness. Disabled/unready/failed/malformed capability fails closed; Detail reads remain available subject to existing startup requirements. |
| Reporting/CSV | ordinary + replacement = gross; gross - positive reversal debits = signed net. Dashboard uses net. Reversal is not ordinary Cash Out. Three affected CSVs use schema version 2; other CSV contracts remain version 1. |
| Backward compatibility | Read-type recognition is separate from ordinary writer types; unrelated legacy Cash In may omit resolution state, and legacy reports without additive metrics still parse. New R/P requires compatible readers. |
| Recovery privacy and races | Only unresolved canonical actor/intent/phase and dispatch marker persist per user. Ownership comparison protects newer slots from late controller responses. No token/cookie/password/preview balances stored there. |
| Bounded readable relationships | Same loader checks ancestor and new replacement inside the write transaction before commit; a resource-limit failure rolls back the entire attempted operation. |

Reviewed paths are listed in the complete inventory below, including untracked
planner, reader, writer, transport/serialization/index code, Vue actions, recovery,
unit/mounted/integration fixtures and all four approved design contracts. No
financial-rule expansion, Cash Out reversal, partial reversal or account/date
correction is included.

## Exact correction-chain bound and user-visible failure

`REVISION_READ_LIMITS` in
`apps/api/src/modules/transactions/cash-in-revision-read.js` limits a loader
execution to **64 traversal rounds**, **1,000 transaction records**,
**10,000 entries per ledger collection**, and **10 MiB BSON input** for the
standalone loader budget; streamed report/export callers also use their existing
shared context budgets. Standalone operations use five-second query/abort bounds.
There is no new stored counter or universal "62 corrections" business rule.

TR-06's isolated two-LEAF, linear chain commits **62 successive corrections**.
Attempt 63 needs more traversal rounds from a public endpoint anchor and fails
before commit. Whole-state fingerprint is unchanged and both original/latest
committed Detail remain readable. A component with more recipients, larger data,
more seeds or less time can fail another bound earlier. Multiple preview/receipt
loaders do not imply a five-second whole-request deadline.

Rationale: receipt loading from a reversal anchor alone can fit while an original
or latest replacement anchor needs another round. Precommit checks reuse the
existing loader and preserve existing caps. No unreadable new operation is
accepted simply because a narrower receipt path succeeded.

The failed commit response is **HTTP 500**, JSON
`error.code = "INTERNAL_ERROR"`, message `"Cash In revision is unavailable."`.
The current UI deliberately treats posting 5xx conservatively and shows:

> Hasil operasi belum dapat dipastikan. Jangan membuat intent baru. Periksa histori atau retry percobaan yang sama.

It appends guidance that intent/key remain locked until confirmed. No specific
"chain limit reached" public error exists. A user must not reset storage or invent
a new key to work around this limit. Failed preview 5xx uses the existing sanitized
preview/data-validation message. A longer-history design or different public
error would need a later approved change; it is not silently introduced here.

## Fresh verification versus carried-forward evidence

| Verification | Status | Exact result |
| --- | --- | --- |
| `npm test` | Fresh TR-07 | API 3,189; web 1,892; mounted policy DOM 1; contracts 21 = **5,103 PASS**, zero failures |
| `npm run build` | Fresh TR-07 | API/web/contracts PASS |
| `node --check` on all pending JS/MJS | Fresh TR-07 | **71 files PASS** |
| `git diff --check` plus `git diff --no-index --check /dev/null <each untracked file>` | Fresh TR-07 | PASS |
| Byte comparison of protected files against HEAD | Fresh TR-07 | **39/39 identical** |
| Baseline content manifest | Fresh TR-07 | **83/83 match** tested TR-06 contents |
| TR-04 isolated MongoDB posting/concurrency | Carried forward, source unchanged | **67 PASS** |
| TR-05 mounted Vue → real HTTP → MongoDB | Carried forward, source unchanged | **8 PASS** |
| TR-06 actual financial/operational acceptance | Carried forward, source unchanged | **15 PASS**, ten required business scenarios PASS |
| API focused / frontend focused | Carried forward, source unchanged | **295 PASS / 160 PASS** |
| New manual environment identity/HTTP readiness | Fresh TR-07 | Fingerprint verified; health, readiness, page delivery, synthetic login/logout and enabled/disabled capability verified |
| Manual functional/visual scenarios | Final developer confirmation | **PASS**, all manual scenarios confirmed |
| Automated browser screenshots/interactions | Connector unavailable | Not claimed; no fabricated evidence |

Counts overlap and include parent tests where reported; do not sum them as unique
test cases. Opt-in integration suites are not all executed by `npm test`. No
financial code changed and no new defect was found, so expensive integration
scenarios were not unnecessarily repeated. TR-06 evidence hashes, commands,
scenario amounts, stopped-run disclosures and isolated cleanup are recorded in
`docs/acceptance/cash-in-revision-final-acceptance.md` and remain unchanged.

Fresh build: application JS **553.05 kB**, gzip **152.71 kB**. Existing Vite
warning for chunks above 500 kB remains; no bundle optimization was performed.
Production performance remains **BLOCKED**, not inferred from local timing.

## Reproducible local manual browser environment

Use the existing fixture program, not normal API startup against an arbitrary
`.env`. It creates a dedicated ADMIN/VIEWER, accounts, hierarchy and immutable
policy; posts four synthetic Cash Ins and one draining Cash Out; provisions the
required indexes **only in its new owned database**; initializes the revision
writer; starts two loopback APIs and Vite frontends. Production code is not
changed. Writer is enabled only in the isolated 4178 instance; 4179 omits it.

This combines API/frontend/index/fixture/auth preparation into one reviewed
command. Do not start a second normal `npm run dev:api`/`dev:web` beside it:
the ordinary Vite config proxies 5173 to 3000, whereas this owned fixture wires
each Vite instance to its own ephemeral API port. No production configuration or
`CASH_IN_REVISION_WRITES_ENABLED` value is edited by the fixture.

Prerequisites on this machine: Node >=24/npm >=11, existing repository
dependencies, and the already reviewed isolated replica set plus private config
files under `infra/m033b/.local`. Tested Node 24.21.0/npm 11.19.0. Config is
owner-only mode 0600, not a symlink, test identity `zhr_m033b_test_runner`, primary
replica set `zhr_m033b_test_rs` at `127.0.0.1:27019`. Live process fingerprint
must match the pinned file. If the server restarts or these files are missing,
STOP and have the operator re-establish/verify the isolated test environment;
never substitute a development/production URI or silently update the allowlist.

### 1. Verify identity (read-only, before fixture writes)

From the repository root:

```sh
env -u MONGODB_URI -u MONGODB_DATABASE -u MONGODB_DB -u NODE_OPTIONS \
  node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {verifyDeployment,CLIENT_OPTIONS} from './apps/api/integration-support/allocation-admin-isolation.mjs';
let client;
try {
  const local=path.resolve('infra/m033b/.local');
  for(const file of ['existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json','test-password']) {
    const s=await fs.lstat(path.join(local,file));
    assert.ok(s.isFile()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o777)===0o600);
  }
  const c=JSON.parse(await fs.readFile(path.join(local,'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json'),'utf8'));
  assert.equal(c.environment,'test'); assert.equal(c.username,'zhr_m033b_test_runner');
  assert.equal(c.deployment.replicaSet,'zhr_m033b_test_rs');
  assert.deepEqual(c.deployment.hosts,['127.0.0.1:27019']);
  const password=(await fs.readFile(path.join(local,'test-password'),'utf8')).trim();
  client=new MongoClient(`mongodb://${encodeURIComponent(c.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`,{...CLIENT_OPTIONS,directConnection:true});
  await client.connect();
  const fingerprint=await verifyDeployment(client,c);
  assert.deepEqual((await client.db('admin').command({connectionStatus:1})).authInfo.authenticatedUsers,[{user:c.username,db:'admin'}]);
  console.log(JSON.stringify({identityVerified:true,fingerprint,readOnly:true}));
} catch { console.error('Isolated identity verification failed; STOP.'); process.exitCode=1; }
finally { await client?.close(); }
JS
```

Expected: `identityVerified:true`, `readOnly:true`, exact pinned fingerprint.
Current verified fingerprint:
`58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d`.
This is a test deployment fingerprint, not a password or production identity.

### 2. Start API, frontend, explicit isolated indexes and synthetic fixtures

**The accepted manual environment has now been stopped and cleaned up** using
its ownership-verified STOP mechanism. The commands below remain reproduction
instructions. For a later clean run, use a new namespace:

```sh
TR07_NAMESPACE="$(node --input-type=module -e 'import {randomUUID} from "node:crypto"; console.log("zhr_tr05_test_"+randomUUID().replaceAll("-",""));')"
env -u MONGODB_URI -u MONGODB_DATABASE -u MONGODB_DB -u NODE_OPTIONS \
  NODE_ENV=test ZHR_TR05_TEST_DATABASE="$TR07_NAMESPACE" \
  ZHR_TR05_WRITE_APPROVAL="$TR07_NAMESPACE" \
  node apps/api/integration/cash-in-revision-browser.mjs
```

Expected: one JSON `ready:true` line with the new namespace, source IDs and
origins 4178/4179. Leave that terminal/process running. The program checks fresh
DB absence, exclusively reserves a new directory and creates a random DB token
before synthetic writes. It rejects ambient MongoDB/Node overrides and reused
namespaces. The existing `TR05` prefix is the harness contract, not stage reuse.

The **index provisioning command for this local procedure is that same fixture
command**: its scoped `provisionRevisionIndexes(db)` runs only after ownership
and identity checks and before writer initialization. It validates eight existing
unique prerequisites and creates the two unique partial relationship indexes.
Do not copy a production URI into the standalone index CLI for local tests.

The **fixture/auth preparation command is also the same command**: dedicated
`admin@tr05.example.invalid` and `viewer@tr05.example.invalid` are created through
the real user repository. Their public synthetic-only login password is defined
in `apps/api/integration/cash-in-revision-browser.mjs` in the `users.create` calls;
read it locally. No live credential, token, cookie or database password is printed
in this runbook. Browser login uses the real existing `/api/v1/auth/login`.

In a second terminal, set `TR07_NAMESPACE` to the **same printed value**, then:

```sh
curl --fail --silent --show-error http://127.0.0.1:4178/health
curl --fail --silent --show-error http://127.0.0.1:4178/ready
curl --fail --silent --show-error http://127.0.0.1:4179/health
curl --fail --silent --show-error http://127.0.0.1:4179/ready
SOURCE_ID="$(node --input-type=module -e 'import fs from "node:fs"; const m=JSON.parse(fs.readFileSync("infra/m033b/.local/"+process.argv[1]+"/browser.json")); process.stdout.write(m.sources.CORRECT);' "$TR07_NAMESPACE")"
open "http://127.0.0.1:4178/transactions/$SOURCE_ID"
```

`open` is the macOS browser-opening command; alternatively paste that URL into
the browser. Health returns `status:ok` and service `zhr-finance-v2-api`;
readiness returns `status:ok,database:ready`. A redirect to Login is expected
before authentication and retains the intended Detail route.

### Accepted manual environment (now cleaned up)

Consumed namespace: `zhr_tr05_test_c9c5d34af1cb4fd084a158bc098d29d4` (fresh for TR-07, now removed). Do not reuse it.
Enabled app: `http://127.0.0.1:4178`; disabled comparison: `http://127.0.0.1:4179`.
These origins have separate synthetic auth cookies; log in separately.

| Fixture | Enabled Detail URL | Intended use |
| --- | --- | --- |
| CORRECT | http://127.0.0.1:4178/transactions/6b1261d87052bf32c40c6443 | Preview/correct 100,000 to 90,000; follow replacement and optionally reverse it |
| REVERSE | http://127.0.0.1:4178/transactions/6b1261d87052bf32c40c6449 | Independent full reversal |
| INSUFFICIENT | http://127.0.0.1:4178/transactions/6b1261d87052bf32c40c644e | Source account drained; reject correction to 50,000/full reversal without effects |
| UNKNOWN | http://127.0.0.1:4178/transactions/6b1261d87052bf32c40c6456 | First confirmed operation commits then test wrapper emits unknown outcome; explicit same-key retry resolves receipt |

History: `http://127.0.0.1:4178/transactions`. For disabled behavior use the same
Detail path at port 4179. The fixture intentionally exposes auth, account reads,
Transaction History/Detail/ledgers and revision routes, not every Dashboard or
Reporting API. Navigate directly to these links; unrelated navigation may show
unavailable data. This is a focused browser acceptance environment, not a full
production-topology rehearsal. Backend/report/CSV integration evidence remains
the approved TR-06 evidence.

The agent performed HTTP checks only; subsequent manual browser functional and
visual acceptance was confirmed PASS by the developer. Agent HTTP checks: both health/readiness and HTML paths 200,
synthetic ADMIN login/logout worked, eligible Detail capability true at 4178 and
false at 4179. Inspection sessions were logged out; no revision operation was
submitted by the agent during readiness checks. The developer subsequently
performed manual acceptance; no screenshot or automated-click evidence is claimed.
Private metadata is at `infra/m033b/.local/<namespace>/browser.json` and
`manual-ready.json`, ignored by Git. API ports are deliberately ephemeral and
reachable through their own Vite proxies; no normal API env file is loaded.

### 3. Safe stop and ownership-verified cleanup

After developer acceptance, from the repository root in another terminal:

```sh
TR07_NAMESPACE=zhr_tr05_test_c9c5d34af1cb4fd084a158bc098d29d4
touch "infra/m033b/.local/$TR07_NAMESPACE/STOP"
```

For a later run use its own namespace, never this consumed one. The running
harness closes both frontends/APIs, reverifies deployment identity and its random
DB ownership token, compares original transaction/ledger/policy hashes, then drops
**only that owned synthetic database**. Wait for exit 0 and verify:

```sh
node --input-type=module -e 'import fs from "node:fs"; import assert from "node:assert/strict"; const p="infra/m033b/.local/"+process.argv[1]+"/completed.json"; const r=JSON.parse(fs.readFileSync(p)); assert.equal(r.name,process.argv[1]); assert.equal(r.closed,true); assert.equal(r.originalsUnchanged,true); assert.equal(r.productionAccess,false); console.log("Owned synthetic cleanup PASS");' "$TR07_NAMESPACE"
```

No separate `dropDatabase` command is needed or recommended. Keep private result
files/namespace reservation as evidence; do not reuse their directory. Prefer the
STOP mechanism over Ctrl-C/kill: Vite also handles signals and can exit before
awaited cleanup. If the process crashes, completed evidence is missing, ownership
fails or immutable checks fail, STOP further work and perform separately reviewed
owned-fixture recovery. Do not delete guessed databases or bypass its checks.

## Manual browser checklist — PASS confirmed by developer

The developer confirmed all manual scenarios PASS. No screenshots or exact
viewport measurements were supplied; none are invented here. For future repeat
checks use desktop 1440×900 and mobile 390×844 (or record actual sizes). Source/DOM
assertions are not pixel evidence.
`R` = read-only/preview with respect to financial state; `W` = explicitly confirmed
**synthetic-only** posting; `A` = test authentication/session actions, no financial
posting. Each W changes the fixture; repeat with a fresh namespace when needed.

| Mode | Check and expected result |
| --- | --- |
| A/R | Login ADMIN, History and Detail show original IDs/numbers, amounts, POSTED and account identity. Viewer reads have no revision actions or prior ADMIN intent. |
| R | Correct Transaction opens amount/reason form; Reverse Transaction has reason but no editable amount/account/date. |
| R | Empty/same/zero/unsafe amount and missing/oversized reason prevent preview/confirm. Rupiah grouping, caret, max safe input and long references remain readable; typing never posts. |
| R | Preview shows historical policy and account/LEAF impact from server, nonnegative estimates, correct gross and signed net; changing amount/reason invalidates confirmation. Preview reserves nothing. |
| W | CORRECT → 90,000, explicit confirm once. Receipt says atomic reversal/replacement; linked Original/Reversal/Replacement navigate; original shows CORRECTED and cannot be revised again. |
| W | REVERSE → reason → preview → explicit full confirm. Successful receipt, source REVERSED, no second compensation. Optionally full-reverse eligible replacement from prior row. |
| R/W rejected | INSUFFICIENT → full reversal or correction 50,000. Clear rejection, no misleading success or changed balance. Preview may reject before a commit is offered; direct POST rejection is already covered by integration. |
| W/recovery | UNKNOWN → confirm correction once. Unknown outcome locks exact UUID/payload. Reload, navigate away/back, logout/login same user: no automatic submit. Explicit same-key retry returns replay without another movement. |
| A/R | Different user/session cannot submit prior ADMIN pending intent. Observe independent/cloned tabs without new-key retry; no storage deletion to force progress. |
| R | Port 4179 login, History/Detail remain readable, capability false and no revision actions; direct execution route absent. Read already-created R/P here as well. |
| R | Reopen resolved originals/replacements and inspect exact relationships, balances, reason and historical policy; no editable historic data. |
| R | Light styling, desktop/mobile dimensions, long transaction references, large Rupiah input/preview values, body/footer/table overflow and no clipped confirm/recovery controls. A large valid correction can be previewed without posting; confirming it requires a W case/fresh fixture. |
| R | Keyboard Tab/Shift-Tab, focused controls, modal trap, Escape/cancel/restoration and outside interaction: no unintended commit, accessible errors and status. |
| R | Dark-theme status: baseline has semantic tokens but no global dark palette or switch. Record **NOT AVAILABLE in baseline**, not visual PASS; inspect an existing supported dark configuration only if available. Do not add a theme as release preparation. |

Manual acceptance status is PASS based on the explicit developer confirmation.
The connector remained unavailable; automated browser acceptance is not claimed.
No new dark-theme feature was added to the existing baseline.

## Production configuration and index contract (commands not executed)

Actual configuration names from `config.js`, `auth-config.js`, server wiring and
the explicit index script:

| Name / mechanism | Required meaning |
| --- | --- |
| `NODE_ENV` | `production`; existing secure HttpOnly `__Host-zhr_session`, SameSite strict, HTTPS origin enforcement |
| `API_HOST`, `API_PORT` | Operator-verified bind address/port behind the existing proxy; do not assume local fixture ports apply |
| `MONGODB_URI`, `MONGODB_DATABASE` | Verified production replica-set target and DB; inject securely, never print URI/credentials |
| `AUTH_JWT_SECRET` | Existing valid 64-hex secret; no speculative rotation as part of this feature |
| `AUTH_ALLOWED_ORIGIN` | Exact existing HTTPS application origin |
| `CASH_IN_REVISION_WRITES_ENABLED` | Literal `false` by default/Stage 1; literal `true` only after separately approved activation; any other value rejected |
| `CASH_IN_REVISION_INDEX_APPROVAL` | Explicit standalone provisioning gate, must equal the exact DB name; not a runtime writer flag |

No frontend enable env variable exists. Enabled readiness verifies writable primary,
replica-set identity availability, sessions, wire version >=13, valid non-exhausted
hierarchy revision/fence and all ten exact unique indexes. Readiness does not
provision. Capability caches a probe for five seconds, cannot authorize writes,
and does not make a transaction eligible. `/ready` only pings the database and
does not by itself certify writer financial/index readiness.

Two additional `financial_transactions` indexes are required, both unique:

```text
uq_cash_in_revision_source
  key: {reversesTransactionId: 1}
  partialFilterExpression: {reversesTransactionId: {$type: "objectId"}}
uq_cash_in_revision_replacement
  key: {correctionTransactionId: 1}
  partialFilterExpression: {correctionTransactionId: {$type: "objectId"}}
```

Existing prerequisites: transactionNo uniqueness; postedBy/idempotencyKey uniqueness;
physical account guard owner uniqueness; physical ledger account/sequence and
transaction/entry uniqueness; allocation guard owner uniqueness; allocation ledger
owner/sequence and transaction/entry uniqueness. All ten exact names/keys are in
`REVISION_INDEXES`; checker rejects sparse, hidden, TTL, incompatible collation,
different uniqueness/key or partial predicate. No existing index is dropped.

With secrets injected by the operator's established mechanism, in the verified
release directory, the actual existing script commands are:

```sh
node apps/api/scripts/cash-in-revision-indexes.mjs --check "$MONGODB_DATABASE"
# Stage 2 ONLY, after separate target/provisioning approval:
CASH_IN_REVISION_INDEX_APPROVAL="$MONGODB_DATABASE" \
  node apps/api/scripts/cash-in-revision-indexes.mjs --provision "$MONGODB_DATABASE"
node apps/api/scripts/cash-in-revision-indexes.mjs --check "$MONGODB_DATABASE"
```

Success prints `Cash In revision index readiness verified.` and exits 0.
Missing/mismatched/malformed/duplicate prerequisites fail closed; failed
check/provision prints the sanitized failure message and exits nonzero. Before
the new indexes exist, Stage-1 `--check` may fail: document that and keep writer
disabled, not a reason to skip prerequisites during Stage 2. Never auto-delete
duplicate financial data or weaken uniqueness to make provisioning pass.

## Original production backup and restore gate (owner-waived for this release)

At release preparation, no production target was inspected by the agent and no
backup/restore command was executed. The owner later explicitly waived this gate
for this release: **TR-08B SKIPPED — User Approved**. The procedure below is
preserved; it is not evidence of a successful backup or restore. At preparation,
an actual VPS service name, release path, backup utility/version, MongoDB topology,
retention, storage target and restart mechanism are not established by repository
code. Their verified operator values/commands are **required runbook inputs**;
do not invent `systemctl`, PM2, container or backup flags. Restore verification
remains unperformed technical backlog despite the explicit release-specific waiver.

1. Verify authorized host identity, current production commit/clean working tree,
   API instances, runtime user, database name/replica set and whether any R/P
   relationship already exists. Record identity evidence without secrets.
2. Use the established supported consistent-backup method for that exact topology.
   Include financial transactions, both ledgers and guards, accounts/audits,
   hierarchy/control/audits/admin requests, immutable policy versions/state/audits,
   users/sessions, collection/index definitions and matching release/configuration
   inventory. Do not copy development finance data into production.
3. Encrypt, hash and retain the backup with an off-host copy, timestamp and recovery
   owner. Protect secrets outside public artifacts. A successful backup command
   alone does not satisfy this gate.
4. Restore onto a separately verified isolated target, never overwrite the live DB
   as a test. Verify restore completion, data counts/hashes/record presence, exact
   unique indexes, R/P graph and historical snapshots, ledger continuity and all
   physical/LEAF guard balances/counters. Verify compatible readers/report/CSV and
   auth/config handling; record recovery time and acceptable data-loss window.
5. Retain the actual operator commands, tool versions, backup hash/location,
   isolated target identity and signed-off results before writer activation.

## Historical two-stage production release procedure — not executed by the agent

### Stage 1: reader-compatible build with disabled writer

1. Obtain separate release/commit/push/deployment approval; review exact artifact
   and source hashes. Confirm host, current production commit and clean tree. On
   the **verified production checkout only**, the existing read-only Git commands
   are `git branch --show-current`, `git rev-parse HEAD`, `git status --short`.
   Do not reset/discard unexpected work. No production commands ran in TR-07.
2. Complete the backup/isolated restore gate above and record known R/P state.
3. Deploy reviewed compatible TR-03+ backend readers, additive DTOs, frontend and
   CSV together with writer code but explicit flag `false`. All instances must
   be compatible before any writer is allowed. Retain previous compatible
   artifact and reviewed environment; build requirements are Node >=24/npm >=11.
4. Use the existing verified deployment/process-manager command. Repository startup
   is `npm run start --workspace=@zhr-finance/api` (loads the existing root `.env`
   if present); frontend artifact is `apps/web/dist` from
   `npm run build --workspace=@zhr-finance/web`. These are implemented commands,
   **not** an invented live restart/deployment procedure. Do not start another API
   beside a managed process. Actual restart/proxy/artifact switch commands must
   be supplied and verified by the operator before deployment approval.
5. Verify existing `/health`, `/ready`, authentication/session/RBAC, History,
   Detail/ledger for old and any existing new types, Dashboard/reports and six
   CSVs with approved read-only requests. Do not interpret independent report
   requests as one repeatable snapshot. Check Vite chunk warning remains known.
6. Confirm eligible Detail capability false and execution unavailable: production
   disabled wiring omits all four revision routes (404); reads must remain
   available. Do not send a production financial test operation as this check.
7. Record Stage-1 acceptance. Keep writer disabled while visual, backup/restore,
   operational and outstanding production performance gates remain unresolved.

### Stage 2: explicitly approved controlled activation

1. Reconfirm target identity, all-instance compatible release, backup and isolated
   restore acceptance, current DB state and reviewed performance/risk acceptance.
   Recheck unexpected DDL or in-flight operations. Obtain separate index/writer
   activation approval. No approval is inferred from this document.
2. Run the exact provisioning/check script above against the verified DB. Review
   malformed/duplicate failures; no repair by deletion, history rewrite or index
   weakening. Ensure all ten index specs match the implemented contract.
3. Inject literal flag `true` using the existing protected configuration mechanism
   and restart all appropriate services with their operator-verified command.
   Startup must reject missing indexes/non-primary/session/fence prerequisites.
   Do not bypass startup enforcement or treat `/ready` alone as proof.
4. Verify ACTIVE ADMIN capability true, FINANCE/VIEWER false, expired/anonymous
   denial, correct origin checks, read-only preview and source eligibility.
   A cached positive capability is neither authority nor balance reservation.
5. Controlled functional acceptance may post only a separately approved **real
   business correction/reversal intent**, never fabricated production financial
   data. Record exact UUID and normalized payload before explicit confirmation.
   Reconcile immutable receipt/references, physical/LEAF ledgers/guards and signed
   report/CSV metrics. Unknown outcome retains the same key; no automatic retry.
6. Record operator acceptance, observed errors/resources and rollback readiness.
   Local tests and visual approval are not production load certification.

## Emergency disable, rollback and disaster restoration

**Emergency disable:** set `CASH_IN_REVISION_WRITES_ENABLED=false` in the real
configuration, restart/drain **all** instances with the verified manager, then
check false capability and unavailable revision routes. Retain compatible readers
and keep existing R/P reads working. A previously admitted request may still
commit; flag changes do not cancel an in-flight MongoDB transaction. Preserve
pending keys/payloads and reconcile receipts before any new operation.

**Before new types/relationships exist:** only after a read-only verified scan
establishes no R/P persisted and no unresolved operation can still commit, assess
the earlier build against actual database/contracts. A rollback candidate is not
safe merely because writer was disabled or its SHA is known. Retain data and
indexes unless separately reviewed; do not rewind guards or remove transactions.

**After CASH_IN_REVERSAL or replacements exist:** do not blindly revert to
`a90cb88`. Use a proven reader-compatible build with writer disabled or forward-fix
the reviewed release. Historical reports, movement integrity and CSV need compatible
readers even when new posting is disabled. No deletion/rewrite of R/P, originals,
ledgers, policy snapshots or balance sequences is an application rollback.

**Backup restore is disaster recovery, not routine rollback:** an older backup
can lose subsequent legitimate Cash In/Cash Out/Book Transfer/Reallocation and
administration/session changes. Establish incident scope, halt/drain relevant
traffic under explicit authorization, preserve current evidence, restore first
to an isolated target and reconcile the complete intervening history. Require
business-owner approval of the recovery point and data-loss implications before
any production replacement. Never manually mix older guards with newer ledgers.

For unknown outcome, retry only the same normalized actor/key/intent explicitly.
If storage/key is lost or corrupt, stop and perform authorized read-only History/
Detail reconciliation and existing internal receipt lookup where possible. An
absent receipt during uncertainty is not proof of rollback. No TTL, new recovery
endpoint, new-key bypass or automated production repair is introduced.

## Pre-deployment release gates and commit proposal (historical)

Manual functional/visual acceptance is complete by developer confirmation.
Remaining production gates: operator-verified target identity/process commands;
verified backup/restore; all-instance reader compatibility; explicit two-index
provisioning and activation approval; production performance acceptance (BLOCKED).
Known limits include bounded chain rejection with generic 500, tab-scoped recovery
loss on closure/device change, independent request snapshots, history/materialization
costs, five-second probes and the 553.05-kB Vite warning. Natural network failures,
server crash-at-commit durability and actual replica-set failover are not certified
by deterministic local faults/process reconstruction.

Approved final commit message:

```text
feat(transactions): add cash in reversal and correction
```

The original source/test files remain unchanged. Finalization updates only this
runbook and the TR-06 acceptance document within the same 84-file release scope.
Commit/push are now explicitly authorized, subject to successful fresh checks
and safe fast-forward verification. The owned manual environment is cleaned up.
No production MongoDB/VPS access, deployment or writer activation was performed.

## Complete release inventory and tested hashes

Historical implementation-release inventory at `68a09df8d0bf26233ee2d11381435721fe14cd86`: 5 documentation files, 50 source/operator script files, 28 test/fixture files. The table lists those 83 files; this runbook is file 84. These hashes describe that implementation release. Later production-closure edits affect only the two acceptance documents and intentionally do not rewrite these historical hashes.

| Kind | File | SHA-256 |
| --- | --- | --- |
| Tests / fixtures | `apps/api/integration/cash-in-revision-acceptance.integration.mjs` | `67ebde14328e6bdf74d80d790592e50fe878b807ecdbc77b23341f1b1f10dda3` |
| Tests / fixtures | `apps/api/integration/cash-in-revision-browser.mjs` | `8af5b037e458c40e8b1ce50af921edb0707965aa7c14b72b6bb6917416b48db0` |
| Tests / fixtures | `apps/api/integration/cash-in-revision-posting.integration.mjs` | `879e33f2ce398db82122d4ff7ec24623c8f1ea119f066ea760482abd5df289ec` |
| Source / operator script | `apps/api/scripts/cash-in-revision-indexes.mjs` | `e53c1d83f31ede86d1c66062a7a3de580ef95b3a6f8933f9e0843d5394ae11d0` |
| Source / operator script | `apps/api/src/app.js` | `024e99d8f3ec2688aeec565ba6029039a585cb6b499df9a95d78cb2a435d3526` |
| Source / operator script | `apps/api/src/modules/allocations/allocation-balance-domain.js` | `97dd8874f360c923d85e5b4ed3ed0d40dc978d10eeb5934c8e6e4b4eba50e8df` |
| Source / operator script | `apps/api/src/modules/allocations/allocation-balance-guard-repository.js` | `f3c515601cbb32e9df264a6a0dd6f8ac6ed935b735dc75e2757c5074c2110e99` |
| Source / operator script | `apps/api/src/modules/allocations/allocation-ledger-repository.js` | `edd20055ca9b2789e5efe041ef1117ae0c0d97f8ec8c90eb54fc81858f4cd51d` |
| Source / operator script | `apps/api/src/modules/dashboard/dashboard-read-repository.js` | `52f3a54586408c7d3844242e9011c64c54c61d02104086d1d741f2f60383c33f` |
| Source / operator script | `apps/api/src/modules/dashboard/dashboard-read-routes.js` | `e694dadc2c55d2b226a8a0c20fac1d3bf0764f68a8e7dedec39d1b5ffa70adc4` |
| Source / operator script | `apps/api/src/modules/reports/account-movement-read-repository.js` | `f10026085ebd3330c3875e48b1882b863ec77cf161a56977f9a41db9d4fd0449` |
| Source / operator script | `apps/api/src/modules/reports/account-movement-read-routes.js` | `50c22852355854baeca7fa59795fb32094a5d66fbad72f11cd5cf2e6d48bdc60` |
| Source / operator script | `apps/api/src/modules/reports/allocation-movement-read-repository.js` | `8f5898e095c24d3c1103759b84884f5e9085d3146f36d5a95a44165e86c5cb52` |
| Source / operator script | `apps/api/src/modules/reports/allocation-movement-read-routes.js` | `8977f0d8f31c990b6235bf00b82577f8aaf69acb2f9d571d071252497c9aa53f` |
| Source / operator script | `apps/api/src/modules/reports/cash-flow-read-repository.js` | `726c8d28a1f1e3f4f31253ee20adc4d255b55b2923e6ea68ba9999e4ecddf794` |
| Source / operator script | `apps/api/src/modules/reports/cash-flow-read-routes.js` | `9ecdd953988b1c34092e738a46df7a374caaa855768b731b8b552aa93fc49402` |
| Source / operator script | `apps/api/src/modules/reports/cash-in-reporting-read.js` | `cffd8b80f4ae216b89a2e2c7667cddaa939ecd1c88404bf46513f207951d2838` |
| Source / operator script | `apps/api/src/modules/reports/cash-out-summary-domain.js` | `c57d78dc4d9a6887ff217a270d6528aaf0b837740c94f0d5e49456cd2b21777e` |
| Source / operator script | `apps/api/src/modules/reports/cash-out-summary-read-repository.js` | `a1920afbd357a4b609e55e8ff4defb2a2f1014df5a3753fe03309a0e38f7fb15` |
| Source / operator script | `apps/api/src/modules/reports/cash-out-summary-read-routes.js` | `2ccbfea5680c26f50e11b319c3ee5c184d9c520e771a5c9025a18fc4fce9a526` |
| Source / operator script | `apps/api/src/modules/reports/cash-out-summary-transactions-routes.js` | `8f39601d5c68d74f7ee8250d8b0d376e5e9c41e4194d73a6079117dd7e7036be` |
| Source / operator script | `apps/api/src/modules/reports/report-export-routes.js` | `1a3ea0c3646b3bc2ca3a117ed4fb140f408b2803f9608158aea793824d7565a1` |
| Source / operator script | `apps/api/src/modules/reports/report-export-service.js` | `ef0c50398223664f9e493efc052e185b5b94946ad7ba6fcb08bd7d042d8bb4a1` |
| Source / operator script | `apps/api/src/modules/transactions/cash-in-revision-domain.js` | `275ce0f2c7c6a4244a179448a52d4a30c0c7023331a20c68bf90a0a38889f7fc` |
| Source / operator script | `apps/api/src/modules/transactions/cash-in-revision-indexes.js` | `572bfb7ceaca397f27ad86a0f05f6662e81ace0add04f9f84e881984e1656065` |
| Source / operator script | `apps/api/src/modules/transactions/cash-in-revision-read.js` | `83b912dbd4460e5a20784a6faa1c1722733c65b0a56a686d1236b24dea284eba` |
| Source / operator script | `apps/api/src/modules/transactions/cash-in-revision-repository.js` | `c9c14352ffb9fd27fd9bcacfa135a01f64577683167e59bfd6269a565f62edd4` |
| Source / operator script | `apps/api/src/modules/transactions/cash-in-revision-routes.js` | `01d4d34e1f153f34684bfdacc728a33f647f45edb6081fcc3d2d5046ec17119b` |
| Source / operator script | `apps/api/src/modules/transactions/cash-in-revision-serialization.js` | `af46213a767205d586be905ad0d5aa1c0f512fb1b87b20c295c60158bd532b08` |
| Source / operator script | `apps/api/src/modules/transactions/cash-in-revision-service.js` | `103fa48cd5f96bfb1d5be0f866164dc31a094a53a1e0721c04b82e6365d73890` |
| Source / operator script | `apps/api/src/modules/transactions/financial-transaction-read-repository.js` | `0eb7ea9c85e5fda564c9992440324fa2e8330529fa49df291c68448620aef546` |
| Source / operator script | `apps/api/src/modules/transactions/financial-transaction-read-routes.js` | `3ec3b396f346d0a39247eaa482f1529d2086d06a6fe3c6aa634785dc7cacc85b` |
| Source / operator script | `apps/api/src/server.js` | `a22df16b352e7ca47bf3f49657dc388670240971f87d86c267f7f8a236fe99df` |
| Tests / fixtures | `apps/api/test-support/cash-in-revision-fixtures.js` | `86d974a83035cb5625949de254dc10a85f23c9d2f545f6d0d05d474e8e5b38af` |
| Tests / fixtures | `apps/api/test-support/cash-out-summary-fixture.js` | `f0cb1edaf8a135cc4b8d1eb9feeb70797130d6dc38e4783bbb7c7d725e936f23` |
| Tests / fixtures | `apps/api/test/account-movement-read-repository.test.js` | `b16bfd36ae363c5b4dc12c15c45ac697ff4f695371426a80088d46eb66dd675f` |
| Tests / fixtures | `apps/api/test/allocation-movement-read-repository.test.js` | `b0a812730d7ab7da7dfe25f8ab505f1b76329362ee148b9f6421310db97d75a8` |
| Tests / fixtures | `apps/api/test/cash-flow-read-repository.test.js` | `561ee74a5f7d37d8e5fb11dc4cdc4badf2cd86d8e5a67f419923719795cb6848` |
| Tests / fixtures | `apps/api/test/cash-in-revision-domain.test.js` | `36d91ddf03075830a119c787f6603389a051d83dc8b9a0af42b85b5385f8eb3c` |
| Tests / fixtures | `apps/api/test/cash-in-revision-posting.test.js` | `851564efc6e970458aad0d3da66f2024106ad0fc5f973b14ff10eb506155b9f0` |
| Tests / fixtures | `apps/api/test/cash-in-revision-read.test.js` | `155a1c7c9db2efeac97c80d0c090d539b07071ecd22681a09995758d5a0b01f8` |
| Tests / fixtures | `apps/api/test/cash-in-revision-reporting.test.js` | `5f39d8756d9031a8198130dec71716da64b72b2e112fc67b1930607bd0561b46` |
| Tests / fixtures | `apps/api/test/cash-out-summary-read-repository.test.js` | `e2eda80b9f6da138efa01304dbe7f0637a2e20a18545452a00c22128b9e6abf7` |
| Tests / fixtures | `apps/api/test/cash-out-summary-transactions.test.js` | `5aa4f00a6cef0ce6dd1136cc39d121df99306b713f702b08ae10ebdb26ee8e04` |
| Tests / fixtures | `apps/api/test/dashboard-read-repository.test.js` | `39db0faf2080dadaed830f1830f4e968c2b66aba14f5dbeba0a268fd737cd682` |
| Tests / fixtures | `apps/api/test/financial-posting-routes.test.js` | `5ac8e732730d9d62020e7c7a618003b7b82f0a9c9f680a914b42758b64a9883f` |
| Tests / fixtures | `apps/api/test/financial-transaction-read-routes.test.js` | `b0f4bbbe766062ada962f22c32cc83b2b238068d4212628ebcf7196e834ec53e` |
| Tests / fixtures | `apps/api/test/report-export-service.test.js` | `f31692c17b7620f243281eaf317548058a3fb99ce3de76c7d5fa4cc62aa0e1bc` |
| Source / operator script | `apps/web/src/components/transactions/CashInRevisionActions.vue` | `1bbca18db07ddeffd8e9e4b98e8637011b19b4dd2dd85603dd6340610650b5c7` |
| Source / operator script | `apps/web/src/services/account-movement-report.js` | `e1390074ec96eb0cb69ea54e02c9d0fd3749f351db6e4979d3869eadf6cafce5` |
| Source / operator script | `apps/web/src/services/allocation-movement-report.js` | `7592f7b7be798212a8d9d829f5f6bad5f012e3240c8ac653ad4ddcd2265039c9` |
| Source / operator script | `apps/web/src/services/cash-flow-report.js` | `59301b446a90aa5941787435764ec8ec10f5c14a114c28d734f58fe0c923b9b8` |
| Source / operator script | `apps/web/src/services/cash-in-read-contract.js` | `5292bfeacf949a9677b8102a09a5a93027cfd0c7ae7e5c441b8cab568bf40005` |
| Source / operator script | `apps/web/src/services/cash-in-revision-recovery.js` | `f133a4922038553352d3c0dc67a0a7bc9fe2303f08fb10e4eb0b1674ba7d9f0b` |
| Source / operator script | `apps/web/src/services/cash-in-revision.js` | `3242100cdbe689eb7c007e6d2b770ad7f19158354f6efdd9b4a0c1e01aa0e7ef` |
| Source / operator script | `apps/web/src/services/dashboard.js` | `6d1f639c2cdeebe0259cf316416d3cc77f0a54c079c2a7b7f501a6df20900a38` |
| Source / operator script | `apps/web/src/services/financial-transactions.js` | `1c21818e913073444fb49540b29c08b7583a5f40fb0b3f23474cee4e1fa53389` |
| Source / operator script | `apps/web/src/utils/transaction-detail.js` | `244e329afe425404ff0df8a70d99ef95936cd306620bf76e4b92b7b14a1a402c` |
| Source / operator script | `apps/web/src/utils/transaction-history.js` | `48f76a8f28f2d371d926423e00d863629813104ae62df6bf36e3f31eaba01326` |
| Source / operator script | `apps/web/src/views/AccountMovementReportView.vue` | `492246bc6dc19ac5d701aaf84b56d83064dd6c199217e766d70fbde05ffb1066` |
| Source / operator script | `apps/web/src/views/AllocationMovementReportView.vue` | `2d2650f594e05dbb2cc11147fc85ad5090d908af6fad5ce5f555be7a63a303ae` |
| Source / operator script | `apps/web/src/views/CashFlowReportView.vue` | `e2f4cf89822887b1ba7625b6ddacb0630f8298b39ab6354e984d73f6d17d52b9` |
| Source / operator script | `apps/web/src/views/FinancialTransactionDetailView.vue` | `ea8a7b319b0364b370af3a453d6f4a24b7d16c628c072aae13efd62c1fc742d7` |
| Source / operator script | `apps/web/src/views/FinancialTransactionsView.vue` | `d6f8b80fd7df216c1c1f21d0d788901e050cb6fb42bd576a079ab8825320f0ad` |
| Source / operator script | `apps/web/src/views/OverviewView.vue` | `946f439743c798f74d4eef836024b75edf998ca59026fc612ed2d458371012fb` |
| Tests / fixtures | `apps/web/test-support/cash-in-revision-dom.mjs` | `53d78bb22a812ba5139ff7891ea77a8ba8a1c159d170e866820c56d6b350bf91` |
| Tests / fixtures | `apps/web/test-support/cash-in-revision-fixture.js` | `d532af91b8f2d753dd4f5d17a7b563b79e148cc4e4b077f53246f53d80a6b4a0` |
| Tests / fixtures | `apps/web/test-support/cash-in-revision-live-dom.mjs` | `d46cdd065dcf8cea3c0e6eb381397d50924cad1ddba617a2b48992968f535cab` |
| Tests / fixtures | `apps/web/test/cash-flow-report-view.test.js` | `3907d1dd3001960d5ebfd29759424a66a94233dfcb1f8815c105551abfd711ec` |
| Tests / fixtures | `apps/web/test/cash-in-revision-read.test.js` | `4d2785ab55938a164c96a514ee542db9916a0605f38227f1abcd2b96f53bd912` |
| Tests / fixtures | `apps/web/test/cash-in-revision-view.test.js` | `dc5b32b5b5e49b8c49f4882438d37ba5e5a8c3e0cc6e01982755fd4f2f37e404` |
| Tests / fixtures | `apps/web/test/cash-in-revision.test.js` | `be3635792383e0ad5bd51f77dedfd0ac3a8369147660e2225c18666b49d00a3b` |
| Tests / fixtures | `apps/web/test/dashboard-view.test.js` | `cdf116b94379dc215061c4facadb9b719ad839e079420f823c50c14db582f310` |
| Tests / fixtures | `apps/web/test/transaction-detail-view.test.js` | `be57ad6dd80e633c7c3d104fd0c237fa6529165b7d539fddf009129b4b34e9f4` |
| Tests / fixtures | `apps/web/test/transaction-history-view.test.js` | `53156f3e2b47eec9ff7de51c1d33f9a27dbbf4c7b132d3f7a7494c99a2374c14` |
| Documentation | `docs/acceptance/cash-in-revision-final-acceptance.md` | `03b3f8b28686cd3f2d64672a72b6fda70effda618de042b5d266ed3753bc1701` |
| Documentation | `docs/design/cash-in-reversal-correction.md` | `748872796ca983b6a06e4e6b341671aad509b0f7e1163d616b8900da330f0e5a` |
| Documentation | `docs/design/cash-in-revision-frontend.md` | `76f47e7264880df3c556ed0f555af4d11f89bcaf47f104fac3cb8cd45113c5fb` |
| Documentation | `docs/design/cash-in-revision-posting.md` | `fd775b3a9ff51f07ed87330c005fc17c51b2e9f244c266f6ca3a5f9c1860203a` |
| Documentation | `docs/design/cash-in-revision-read-compatibility.md` | `7439d900faf963c3422028ce3e105d7b182cf2f1570676e9edfc8d58e5311013` |
| Source / operator script | `packages/contracts/src/cash-in-reporting.js` | `43cabff2344e0afe853e45c6269601b0f133cf9b77c684c79d3840516c5990e5` |
| Source / operator script | `packages/contracts/src/constants.js` | `070b36a44a507d268988d916d0fe758db964f74f3340c0c44fc34cf528530df3` |
| Source / operator script | `packages/contracts/src/index.js` | `d1916f7ad3d343c17fe1a97cce9b778ec63a758a920f78e046316abea72d77f2` |

No fixture database, private `.local` login/ownership evidence, build output, environment file or dependency manifest is part of this inventory.

## TR-07 preparation evidence

The exact read-only identity shell snippet above was executed successfully. All six runbook shell blocks passed `bash -n`; all 83 inventory/source paths exist. The new owned environment performed 12 successful HTTP checks (two origins × health/readiness/HTML/login/Detail/logout), with no revision submission. Manual-ready JSON SHA-256: `902d66b06a8c07f60e47fd66f03678911b1f94ecee1d9718cd2a36a21155b094`.

Historical TR-07 preparation checkpoint: original 83-file inventory aggregate SHA-256 (UTF-8 sorted compact JSON mapping path to SHA-256): `f8320ff5c44e3211c7a1d02c6e8b5b674330cb72a5a9c5b5fe08d9eda171c32f`. At that checkpoint every original file matched that manifest. Checkpoint Git was `main` / `a90cb885d9ddb11f46d2cac51a299b214a96fd70`, 50 modified / 34 untracked (84 files), +6,307/-189 including untracked contents; nothing staged. The one additional file is this runbook.

## Final developer acceptance, cleanup and release verification

The developer confirmed all manual functional and visual scenarios PASS and
approved TR-05/TR-06/TR-07 closure. The automated browser connector remained
unavailable. No screenshots or automated visual results are invented; acceptance
is explicitly attributed to developer confirmation.

The documented STOP was applied to the exact owned synthetic namespace
`zhr_tr05_test_c9c5d34af1cb4fd084a158bc098d29d4`. `completed.json` records
`closed:true`, `originalsUnchanged:true`, `productionAccess:false`; ports 4178/4179
are no longer listening. A fingerprint-verified read-only recheck confirmed the
exact synthetic database is absent. The harness rechecks deployment and ownership,
verifies original hashes and drops only that owned database. Observed cleanup:
one synthetic reversal root; physical total 230,000 and unique LEAF total 230,000,
recorded separately. No unrelated fixtures/processes/files were removed.
Cleanup record SHA-256:
`bc65e3d569caf99b4683fee4021c8474fd0477f4b7670279c1b033ffe3d55573`.

Fresh final `npm test`: 5,103 PASS (API 3,189; web 1,892; policy DOM 1; contracts
21), zero failures. `npm run build`: API/web/contracts PASS. Syntax/whitespace
checks, including untracked files: PASS. All 39 protected modules remain
byte-identical to baseline. No source/test/dependency changes after TR-06.
Existing integration evidence is carried forward without unnecessary fixture reruns.

Before staging, Git baseline and actual GitHub origin main both matched
`a90cb885d9ddb11f46d2cac51a299b214a96fd70`. Final staging/commit/push must preserve
exactly 84 approved paths and use safe non-force fast-forward only. The Git commit
and remote verification, rather than a self-referential hash in this document,
record the final release revision. Production performance remains BLOCKED;
backup/restore acceptance and all production activation/deployment gates above
remain mandatory.

## TR-08 production closure — ZHR-FIN-FEATURE-001 CLOSED with exceptions

**Closure date: 4 December 2026 (WIB).** The owner reports production deployment
and functional acceptance completed and explicitly requests TR-08 and the feature
be marked CLOSED. This record uses supplied evidence and developer confirmation;
no production VPS, MongoDB, application URL or logs were accessed by the agent
for this documentation task. No production transaction evidence or screenshots
are fabricated, and no independently verified financial posting is claimed.

### Reported deployed baseline

- Application: ZHR Finance V2.
- Branch: `main`; deployed commit `68a09df8d0bf26233ee2d11381435721fe14cd86`.
- Production working tree: clean (reported).
- Deployment directory: `/srv/zhr-finance`.
- Production URL: [https://finance.zhrleather.com](https://finance.zhrleather.com).
- Database target: `zhr_finance_v2`.
- Runtime flag: `CASH_IN_REVISION_WRITES_ENABLED=true` (reported production
  configuration); the application source default remains disabled and is unchanged.

### Reported stage acceptance

| Stage | Status | Qualification |
| --- | --- | --- |
| TR-08A Pre-deployment Verification | PASS | Owner-supplied production report |
| TR-08B Backup & Restore | **SKIPPED — User Approved** | Owner explicitly waived verification; not PASS |
| TR-08C Reader-compatible Deployment | PASS | Owner-supplied production report |
| TR-08D Reader Compatibility | PASS | Based on developer confirmation |
| TR-08E Index Provisioning | PASS | Provisioning and post-provision index readiness check reported successful |
| TR-08F Controlled Writer Activation | PASS | Owner-supplied production report |
| TR-08G Production Functional Acceptance | PASS | Based on developer confirmation, not independent posting evidence |

Owner-supplied operational evidence: systemd service active, API health OK,
database readiness ready; writer activation restart **4 December 2026,
14:54:32 WIB**, process ID **9680**, memory usage **51.9 MB** after activation.
The owner reports no startup errors observed in the supplied logs. These are
point-in-time reported observations, not current independent health checks,
continuous monitoring, load acceptance or a durability result.

The two required unique partial indexes and all exact readiness specifications
remain documented above. Their production provisioning/check is recorded PASS
on supplied evidence; no new provisioning was run as part of this closure.
Reader deployment, activation and functional acceptance are recorded as completed
by the owner/developer, not actions performed by this documentation agent.

### Explicit closure exceptions and technical backlog

1. **Backup/restore:** TR-08B was explicitly waived by the owner. Verification was
   skipped; no backup hash, restore result or independently demonstrated recovery
   point is claimed. The original recommended procedure remains above for future
   recovery preparation. The waiver does not remove restore data-loss risks.
2. **Production performance:** acceptance remains unverified (the earlier
   performance-acceptance blocker is not reclassified as PASS by feature closure).
   A 51.9-MB startup process observation is not peak-load or capacity evidence.
3. **Natural failover/crash durability:** not independently verified.
4. **Correction-chain error handling:** existing 64-round traversal bound and
   generic HTTP 500 `INTERNAL_ERROR` behavior remain; tested linear boundary is
   62 successful corrections then atomic rejection. No new UI/error fix here.
5. **Vite bundle optimization:** remains backlog; existing build warning 553.05 kB
   (gzip 152.71 kB). No bundle/dependency change in this closure.

Emergency disable and reader-compatible recovery rules remain in force after R/P
records exist. Do not blindly revert to `a90cb88`, delete compensations, rewind
balances/ledgers or restore an older backup over subsequent legitimate financial
transactions as ordinary rollback. Preserve compatible readers with writer disabled
or use a reviewed forward fix; disaster restore remains a separate reconciled,
explicitly authorized recovery operation.

**Final status: TR-08 CLOSED; ZHR-FIN-FEATURE-001 CLOSED, with the exceptions
above.** Previous automated/unit/integration results and immutable financial
acceptance evidence are preserved as historical results, not rerun or relabelled
as production tests. The automated browser connector remained unavailable; prior
manual functional/visual acceptance and current production acceptance are explicitly
attributed to the developer/owner.

The current task changes documentation only and requires no additional production
deployment. Production remains reported at implementation commit
`68a09df8d0bf26233ee2d11381435721fe14cd86`; committing/pushing this closure record
does not imply the production checkout has advanced. No source, business logic,
test, dependency, runtime/database configuration or financial data is changed.
