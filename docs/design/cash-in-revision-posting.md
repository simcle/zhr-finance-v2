# TR-04 — Cash In revision posting

Baseline main / a90cb885d9ddb11f46d2cac51a299b214a96fd70. Preserve all 58
approved pending TR-02/TR-03 files. No frontend execution or deployment.

## Essential support changes (recorded before implementation)

- Add a dedicated Allocation reversal normalizer/transition accepting only
  CASH_IN_REVERSAL OUT. Keep the old posting normalizer's three-type allowlist.
- Reuse the same non-negative balance, safe-integer, sequence and ACTIVE LEAF
  checks. Add a dedicated guard method using the existing conditional update/CAS.
- Add dedicated Allocation Ledger append for reversal. Existing append still
  rejects reversal. Both appends require an active transaction and exact matching
  guard after-balance and sequence. No new ledger or balance collection.
- Reuse the TR-03 snapshot loader with an optional internal component return for
  ancestry validation; default reader DTOs are unchanged.

The new writer is disabled by default, with explicit readiness/index verification.
No production indexes are provisioned by server startup or by this task. Explicit
index provisioning is a separate opt-in operator action. Existing normal financial
posting services and their canonical hashes are unchanged.

## Execution and API contract

This implements TR-04 only. The approved TR-02 planner and its tests are unchanged;
TR-03 reporting definitions and public readers remain authoritative. No frontend
execution workflow, TR-05 work, deployment, commit or push is included.

All four routes require an ACTIVE ADMIN through existing cookie/JWT/session guards
and an exact configured Origin. Every response uses `Cache-Control: no-store`:

| POST route suffix after `/api/v1/transactions/:id` | Body |
| --- | --- |
| `/reversal/preview` | `{ "reason": "Duplicate receipt" }` |
| `/reversal` | `{ "reason": "Duplicate receipt", "idempotencyKey": "UUID-v4" }` |
| `/correction/preview` | `{ "reason": "Amount mistyped", "correctedAmount": 90000000 }` |
| `/correction` | `{ "reason": "Amount mistyped", "correctedAmount": 90000000, "idempotencyKey": "UUID-v4" }` |

Reasons are trimmed, required and limited to 500 characters. Corrected amounts
must be positive safe integer Rupiah and differ from the source. IDs must be
24-digit hexadecimal ObjectIds; posting keys must be UUID v4. Unknown body fields,
client actor/policy/distribution/balance and keys on preview are rejected.
Responses use exactly the approved allowlisted preview/receipt DTO in
[cash-in-reversal-correction.md](cash-in-reversal-correction.md). No raw records,
request hashes, guard counters or private user metadata are returned. Approved
400/401/403/404/409/500/503 error envelopes and sanitized messages are retained.
Unavailable writer prerequisites use sanitized 503 INTERNAL_ERROR; disabled routes
are absent (404), rather than available for accidental execution.

Synthetic correction receipt (example only):

```json
{
  "data": {
    "operation": "CORRECT_CASH_IN",
    "originalTransactionId": "000000000000000000000001",
    "reversalTransactionId": "000000000000000000000002",
    "replacementTransactionId": "000000000000000000000003",
    "originalAmount": 100000000,
    "correctedAmount": 90000000,
    "netChange": -10000000,
    "reason": "Amount mistyped",
    "postedBy": "000000000000000000000004",
    "postedAt": "2027-01-10T03:00:00.000Z",
    "resolutionState": "CORRECTED",
    "replayed": false
  }
}
```

Preview runs a read-only primary snapshot transaction. It validates the same
original, historical distribution, hierarchy owners and guards as execution,
but does not acquire/write the fence, claim a source or reserve funds. Its
snapshotAt and canCommit describe only that read; execution must validate again.

TN-02-A01 / TN-03D: execution generates both record identities, posting time and
replacement key once, outside retry callbacks. Candidate transaction numbers are
allocated inside the financial transaction after replay/validation; only aborted
candidates may change across attempts. Committed numbers remain immutable. A primary snapshot / majority-write
transaction then performs:

1. Find the authenticated actor/operation key. Reconstruct an exact committed
   receipt on matching intent; reject changed source, amount, reason or operation.
2. Acquire the existing transactional hierarchy fence without changing revision.
3. Read and validate the source, full bounded correction ancestry, direct existing
   claim, original physical/Allocation entries, historical policy identity,
   distribution/rounding, current owner eligibility, balances and counters.
4. Insert immutable R as unique source claim **and mandatory audit evidence**
   (operation, reason, actor, source, key/hash, time, replacement reference).
   For correction insert immutable P with reciprocal correctionTransactionId.
5. Apply P physical and LEAF credits first, appending each matching guard result;
   then apply exact original R physical/LEAF debits and matching ledger appends.
6. Validate the actual persisted component and ledger sequence adjacency inside
   the same transaction before commit. No source or historical policy updates.

The normal physical guard and ledger are reused unchanged. Allocation reversal
methods accept only the new OUT type and reuse existing CAS, amount, sequence,
non-negative balance and eligibility rules. A guard or append failure aborts the
claim, audit record, pair, fence increment and all financial effects together.
There is no separate audit collection or separately committed postCashIn call.

R uses operation time for transactionAt. P retains the original account, origin,
business transactionAt, description and immutable policy ID/version; R and P share
postedAt. Historical policy distribution uses the existing integer rounding
algorithm, with zero movements omitted. Current policy activation/staleness does
not independently select or block historical distribution. Inactive affected
owners/ancestors, malformed relationships and missing original evidence still
fail closed. Non-negative current balances remain mandatory; period Net Cash In
may be negative. Reporting stays based on postedAt in WIB.

## Index provisioning and disabled-by-default activation

`CASH_IN_REVISION_WRITES_ENABLED` defaults to `false`. Only literal `true` and
`false` are accepted. False means server wiring exposes none of these four routes.
A disabled/uninitialized service cannot perform financial reads or writes through
its preview/execute methods. Existing ordinary posting routes remain unchanged.

Activation requires a writable replica-set primary, sessions, supported wire
version, valid existing GLOBAL hierarchy counters and all ten exact unique index
specifications in `cash-in-revision-indexes.js`. This includes existing transaction
number, actor/key, owner guard, ledger entry and owner sequence uniqueness. The two
new unique partial indexes are:

- `uq_cash_in_revision_source`: reversesTransactionId, scalar ObjectId documents.
- `uq_cash_in_revision_replacement`: correctionTransactionId, scalar ObjectId documents.

Readiness rejects missing, non-unique, sparse, hidden, expiring, differently keyed,
non-simple-collation or differently partial indexes. Required index definitions
are checked at initialization and before each preview/execute. MongoDB itself
enforces uniqueness at claim insertion. Administrative DDL must not run concurrently
with financial operations; the preflight is not a lock against an index drop after
its check. Use separate index-administration and runtime roles operationally.

Explicit operator tool, never called by startup (do not execute on production as
part of this implementation review):

```sh
node apps/api/scripts/cash-in-revision-indexes.mjs --check "$MONGODB_DATABASE"
# Separately reviewed provisioning approval must exactly equal the explicit DB name:
CASH_IN_REVISION_INDEX_APPROVAL="$MONGODB_DATABASE" \
  node apps/api/scripts/cash-in-revision-indexes.mjs --provision "$MONGODB_DATABASE"
```

Both modes require explicit MONGODB_URI and MONGODB_DATABASE, with matching command
argument; no development or production defaults are supplied. Provisioning first
verifies existing unique prerequisites, rejects malformed scalar relationship
fields and duplicate claims, creates only the two new indexes, then verifies all
specifications. It never repairs financial documents. Startup never provisions
these new indexes; enabling the flag with missing prerequisites fails before listen.
No new dependency or generic flag/workflow system is introduced.

## Idempotency, retries and uncertain outcomes

R owns the client UUID under existing unique postedBy/idempotencyKey. A dedicated
SHA-256 intent hash includes operation, source ID, corrected amount when relevant,
and normalized reason. Existing ordinary posting canonical hashes are unchanged.
P uses a separate server-generated UUID. R/P IDs, key and posting time stay
fixed across driver transaction callback retries and bounded first-guard collision
retries. TN-02-A01 permits only uncommitted candidate numbers to change after a
definitive abort; replay retains the exact committed numbers. Different actors/keys cannot compensate the same source twice.

Replay reads a fresh snapshot, validates the committed relationship component,
reconstructs the immutable operation receipt and returns replayed true. This works
after process/service restart and subsequent revisions of the replacement. Mutable
current balances never replace the immutable receipt amounts.

The driver owns transient transaction retries and commit-result retries. After an
UnknownTransactionCommitResult escapes, the service attempts a separate snapshot
receipt lookup. A verified committed operation returns its receipt; absence or
failed lookup returns 503 COMMIT_OUTCOME_UNKNOWN, never proof of rollback. This
catch does not issue another posting callback. Retain the original key/intent and
retry that exact operation for resolution. Do not manufacture a new key. The same
unique actor/key and source claim are inserted before any funds, so a second
request cannot create an additional compensation while an earlier claim is still
uncommitted/unresolved. No PENDING workflow or reusable read-snapshot token exists.
Do not interpret a later read's absence as evidence that an in-flight commit cannot
subsequently become visible.

## Isolated MongoDB evidence

Harness: `apps/api/integration/cash-in-revision-posting.integration.mjs` (explicit
opt-in, not part of npm test). Uses only repository dependencies. Before any write:

- Requires NODE_ENV=test, an explicit never-used `zhr_tr04_test_<32 hex>` namespace
  and matching ZHR_TR04_WRITE_APPROVAL; rejects ambient MongoDB/Node overrides.
- Reads existing private 0600, owner-checked, non-symlink isolated configuration.
- Verifies pinned replica-set name/hosts/primary/process fingerprint and actual
  authenticated test identity. Localhost alone is not the isolation proof.
- Confirms DB name is absent, reserves an exclusive local namespace directory,
  creates a random ownership token, and checks it before fixture resets/cleanup.
- Uses synthetic fixtures and actual existing normal posting services; no real
  accounts, financial data, production connections or production tunnels.

Reproduction on the same provisioned/pinned integration environment:

```sh
TR04_NAMESPACE="$(node --input-type=module -e \
  "import {randomUUID} from 'node:crypto'; console.log('zhr_tr04_test_'+randomUUID().replaceAll('-',''));")"
env -u MONGODB_URI -u MONGODB_DATABASE -u MONGODB_DB -u NODE_OPTIONS \
  NODE_ENV=test ZHR_TR04_TEST_DATABASE="$TR04_NAMESPACE" \
  ZHR_TR04_WRITE_APPROVAL="$TR04_NAMESPACE" \
  node --test apps/api/integration/cash-in-revision-posting.integration.mjs
```

The private deployment configuration is intentionally not committed. A different
machine needs its own positively verified isolated test replica set and reviewed
configuration, not a production URI substituted into this command. Namespace
reservations are retained forever; never adopt/reuse a failed or completed name.
On success the harness drops only its freshly reserved, owned synthetic DB, retaining
private result evidence. Failure stops subsequent scenarios and retains its owned
fixture for inspection; it never adopts a pre-existing database.

Final run: `zhr_tr04_test_06e403e8b2bb460087db30f0a0d3568f`, **67 PASS**
(66 scenario subtests plus parent), zero failures/skips. Final private result hash:
`cc8a0924306e308af3d0d5f417878f892190fc4c8ca7e0399698ea3a8cda6a28`.
534 transaction-start commands were observed across fixtures and scenarios; the
explicit writer command assertion verifies actual snapshot readConcern. A single
response/transaction is consistent; independent requests/replays do not share a
repeatable snapshot.

Verified scenarios include full exact inverse/zero-share omission, increase and
decrease, credit-first success with insufficient debit-first funds, physical and
individual LEAF insufficiency/overflow, historical rounding and a first guard for
a formerly zero recipient, inactive owner/ancestor rejection, original corruption,
original/policy byte preservation, changed/stale current policy, repeated correction,
replacement reversal, replay after restart/later corrections and changed-key intent.

Concurrency executes actual MongoDB transactions for double reversal, double
correction, reversal vs correction, identical-key duplicate requests, Cash Out vs
reversal/correction, Reallocation, Book Transfer, rename, hierarchy creation and
policy activation vs correction. Exactly one direct compensation wins; valid
coexisting operations reconcile. For example original 100 with 60/40 distribution,
correction to 90 gives 54/36; concurrent reallocation 10 gives final 44/46, physical90.

Injected errors occur **after actual database writes** at R/audit insertion,
P/reciprocal insertion, pair insertion, P/R physical guard and ledger steps, and
P/R Allocation guard and ledger steps. Full collection fingerprints including the
fence match before/after aborted operations. Source uniqueness is also exercised
by real racing requests. Driver callback retry preserves generated pair identity.
Lost commit reply after a real commit recovers one operation; simulated unresolved
outcome after real writes/abort returns 503 and executes only one posting callback.
These are controlled error injections around real MongoDB transactions, not proof
of natural network failure, primary failover or crash-durability under host failure.

Actual persisted results reconcile History/Detail, Dashboard, same- and cross-period
Cash Flow, Account Movement, Allocation Movement, Cash Out Summary, physical and
Allocation current balances, ledger reconciliation and all six CSV exports. Exact
signed/current CSV totals are asserted, not just successful generation. Original
100m in one period followed by 90m correction in another yields ordinary0,
replacement90m, reversal100m, net -10m in the correction period and zero Cash Out;
current physical/unique LEAF total90m. Same-period gross190m less reversal100m
produces net90m. No physical+Allocation double counting.

Earlier development runs exposed two orchestration defects: passing the posting
key to the stricter planner and extra fields to the old Cash In hash normalizer.
Both were corrected in the service. Separate test defects used a plain Error
instead of MongoServerError for driver retry injection and scalar assertions for
existing amount/count reporting metrics. These were corrected and fresh namespaces
used for every run. Final suites have no failures.
No previously consumed namespace was reused.

## Changed files and preservation

TR-04 touches these 15 files; the existing 58 pending TR-02/TR-03 files are retained.
56 are byte-identical to their starting SHA-256; only Allocation Ledger support and
the internal snapshot-loader return option are extended as documented above.

| File under repository root | Purpose |
| --- | --- |
| apps/api/src/app.js | Optional authenticated revision route registration. |
| apps/api/src/server.js | Literal default-off flag and fail-closed readiness. |
| apps/api/src/modules/allocations/allocation-balance-domain.js | Dedicated R OUT normalizer, shared unchanged arithmetic. |
| apps/api/src/modules/allocations/allocation-balance-guard-repository.js | Dedicated R guard entrypoint using existing CAS. |
| apps/api/src/modules/allocations/allocation-ledger-repository.js | Dedicated R append with matching guard checks. |
| apps/api/src/modules/transactions/cash-in-revision-read.js | Optional internal complete component return; default DTO unchanged. |
| apps/api/src/modules/transactions/cash-in-revision-indexes.js | Required indexes, readiness and explicit provisioning. |
| apps/api/src/modules/transactions/cash-in-revision-repository.js | Bounded snapshot source/ancestry/owner loading and immutable inserts. |
| apps/api/src/modules/transactions/cash-in-revision-service.js | Preview, atomic orchestration, replay and unknown outcome. |
| apps/api/src/modules/transactions/cash-in-revision-serialization.js | Strict response allowlist and financial consistency validation. |
| apps/api/src/modules/transactions/cash-in-revision-routes.js | Four ADMIN/Origin-protected endpoints. |
| apps/api/scripts/cash-in-revision-indexes.mjs | Explicit operator index check/provision tool. |
| apps/api/test/cash-in-revision-posting.test.js | Flag/index/input/domain/HTTP/security tests. |
| apps/api/integration/cash-in-revision-posting.integration.mjs | Isolated actual persistence/concurrency/rollback/reporting evidence. |
| docs/design/cash-in-revision-posting.md | Support changes, implementation and verification evidence. |

All four original posting services, financial transaction repository/canonical
hashes, physical guard/ledger, hierarchy mutation/fence implementation, policy
repositories, authentication and session modules are byte-identical to HEAD.
39 existing financial/security/domain module files were explicitly compared against
HEAD. No frontend, shared contract, package manifest, lockfile, index declarations
outside the new opt-in module, or previously approved test is edited by TR-04.
No original transaction, original ledger or historical policy is updated by the
writer. Production/staging data and existing stale production policy are untouched.

## Regression and release prerequisites

Verified commands (suite counts overlap):

| Command | Result |
| --- | --- |
| `node --test apps/api/test/cash-in-revision-domain.test.js` | 133 PASS (unchanged planner tests). |
| `node --test apps/api/test/cash-in-revision-posting.test.js` | 60 PASS. |
| `node --test apps/api/test/cash-in-revision-read.test.js apps/api/test/cash-in-revision-reporting.test.js` | 65 PASS. |
| `node --test apps/api/test/cash-in-revision-domain.test.js apps/api/test/cash-in-revision-posting.test.js apps/api/test/cash-in-revision-read.test.js apps/api/test/cash-in-revision-reporting.test.js` | 258 PASS. |
| Explicit isolated MongoDB command above | 67 PASS. |
| `npm test` | 4,965 PASS: API3,177; web1,766; mounted DOM1; contracts21. |
| `npm run build` | API, web and contracts PASS. |
| `node --check` for every pending JS/MJS | PASS. |
| `git diff --check` plus untracked-file whitespace checks | PASS. |

Existing Vite application-chunk warning: 531.43 kB (>500 kB). No bundle optimization
or production performance certification. Legacy external integration suites,
real primary failover, socket loss, production load, live browser execution and
frontend compensation UX have not been executed. New isolated scenarios exercise
all four ordinary posting services against the new writer, but do not replace every
legacy integration suite. No claim of production performance acceptance is made.

Before any separately approved release: review the complete TR-02/TR-03/TR-04 diff,
backup and verify restore, deploy compatible readers/CSV/frontend read contracts,
verify target MongoDB replica-set/session/majority capability and global fence,
review and explicitly provision the two unique indexes, verify readiness and existing
data integrity, establish unknown-outcome support/runbook, then deliberately enable
the flag after acceptance. Natural failover/crash tests and operational performance
acceptance remain outstanding. This task does not perform these production actions.

Disabling the writer flag stops new execution but does not remove already-persisted
R/P data. Rollback must retain TR-03-compatible readers/reporting/reconciliation.
Pre-TR-03 binaries cannot be treated as safe rollback targets after R/P exists.
Never delete compensation records, rewind guards, alter historical policies or
rewrite original transactions as rollback/recovery.

Recommended TR-05 (not implemented): ADMIN-only Detail actions with mandatory reason,
amount-only correction, server preview and explicit confirmation; same UUID/normalized
intent retained through all uncertain outcomes/restart recovery; no automatic retry
with a new key; preserve session-generation and stale-request guards; show immutable
receipts and links, signed Net Cash In separately from non-negative current balances.
Test keyboard/focus, double click, stale preview, forbidden sessions, unknown outcome,
replay and repeated correction. A preview never reserves funds or guarantees commit.

Final Git review: branch main, HEAD unchanged at the baseline; 50 modified /
21 untracked (71 pending files including preserved TR-02/TR-03), nothing staged.
Complete pending diff including untracked files: +3668 / -177 lines.
No commit, push, production access or deployment was performed.
