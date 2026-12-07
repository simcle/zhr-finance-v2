# TN-03B — counter integration prerequisite evidence and blocking decision

Date: 6 December 2026, Asia/Jakarta. Feature: ZHR-FIN-FEATURE-003.

**Status: BLOCKED for TN-03C review. TN-03B implementation and acceptance are incomplete.**

## 1. Baseline and approved scope

Verified branch main, HEAD `1ace5a80e0622ee07f429c5d7591b4a49b4c3ffb`.
All 518 tracked files matched HEAD before work. The only three pending files were:

| Protected pending file | SHA-256 before work |
| --- | --- |
| `docs/design/transaction-number-standardization.md` | `5075245804e31a5933449918c2e7dcc0b17b975292b610100335164fa688daa3` |
| `packages/contracts/src/transaction-number.js` | `1f4faf2dc90688c013e66dd23311508461cc360ebbf295a2ab89d67b949dd8b8` |
| `packages/contracts/test/transaction-number.test.js` | `4e63d0ca1d97a324b3057ec7c31cb92133bebfab80299b80967ac2f3313c9c03` |

The approved design section7 explicitly distinguishes limit1 from a bound on keys
examined and requires stopping for review if acceptable indexed cost cannot be
demonstrated. TN-03B sectionsG/H require bounded work under supported legacy/mixed
data, with no unbounded namespace scan. The prerequisite experiment was run first
to avoid implementing a repository on an unproven foundation.

No existing file, package export, shared harness, financial writer, route, startup
wiring, domain, test or design document was changed. The approved domain is imported
directly by relative path; no package export amendment was necessary for this
experiment. Only the new explicit integration experiment and this document were
created during TN-03B.

## 2. Decision and root cause

The exact approved query **correctly distinguishes the tested short and legacy
formats**, uses the existing unique transaction-number index, and returns the
correct highest short reference. However, it can scan every qualifying legacy key
in the namespace before finding one short reference or proving absence.

The regex suffix-length test is an index filter, not a separate index interval for
six-character suffixes. A valid legacy reference such as
`CO-20261206-50000000000040008000000000000001` sorts inside the inclusive range
`CO-20261206-000001` through `CO-20261206-999999`, above the first short reference.
The legacy fixtures have 32 uppercase HEX characters and valid UUIDv4
version/variant positions; this is not an invalid-data-only failure.

Observed growth is linear in these in-range legacy keys: 100, 1000, 5000.
`limit(1)` limits accepted results, not rejected index keys. maxTimeMS5000 is a
query timeout, not a fixed keys-examined budget or proof of bounded successful
work. A hinted IXSCAN with no blocking SORT does not satisfy that stronger
acceptance condition by itself.

**Do not implement or certify the allocator using this query as bounded work.**
No integrity rule, index definition or approved query was silently weakened.
Counter allocation, readiness/tooling and synthetic atomic posting experiments
were deferred pending a reviewed resolution of this prerequisite.

## 3. Exact query and actual execution plans

MongoDB server: **8.0.34**. Node driver: repository-declared/resolved MongoDB7.8.0.
Query inputs were generated with the unchanged TN-03A domain functions.

```javascript
find({transactionNo: {
  $gte: 'CO-20261206-000001',
  $lte: 'CO-20261206-999999',
  $regex: '^CO-20261206-[0-9]{6}$'
}}, {
  projection: {_id:1, transactionNo:1, type:1, postedAt:1},
  maxTimeMS:5000
}).hint('uq_financial_transaction_number')
  .sort({transactionNo:-1}).limit(1)
```

Every tested winning plan had this actual shape:

```text
LIMIT(1)
  PROJECTION_SIMPLE(_id, transactionNo, type, postedAt)
    FETCH
      IXSCAN uq_financial_transaction_number
        keyPattern: {transactionNo:1}
        direction: backward
        isUnique: true; isSparse: false; isPartial: false; isMultiKey: false
        indexBounds: ["CO-20261206-999999", "CO-20261206-000001"]
        filter: {transactionNo: {$regex: "^CO-20261206-[0-9]{6}$"}}
```

| Profile | Fixture records | nReturned | Keys examined | Docs examined | COLLSCAN | Blocking SORT |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| Empty | 0 | 0 | 0 | 0 | No | No |
| Short only | 1 | 1 | 1 | 1 | No | No |
| Legacy only100 | 100 | 0 | 100 | 0 | No | No |
| Legacy only1000 | 1000 | 0 | 1000 | 0 | No | No |
| Legacy only5000 | 5000 | 0 | 5000 | 0 | No | No |
| Mixed100 legacy +1 short | 101 | 1 | 101 | 1 | No | No |
| Mixed1000 legacy +1 short | 1001 | 1 | 1001 | 1 | No | No |
| Mixed5000 legacy +1 short | 5001 | 1 | 5001 | 1 | No | No |
| Unrelated5000 +1 short | 5001 | 1 | 1 | 1 | No | No |
| Malformed1000 +1 short | 1001 | 1 | 1001 | 1 | No | No |

The unrelated population uses another type/date. Malformed fixtures have a
ten-digit suffix within the same lexical range. Their exclusion does not prove
global malformed-reference validation: the approved probe intentionally selects
only syntactically matching short references. Existing residual limitations about
lower sequences, historical gaps and coordinated deletion remain unchanged.

Explain was deliberately run **outside a financial transaction** on the owned
isolated collection. It is not presented as an in-transaction execution trace.
The same find query was separately executed using an actual ClientSession with
snapshot/primary/majority options and with Book Transfer's existing
primary/majority options without adding readConcern. Those two read-only queries
returned the same short reference without writes. This does not establish counter
CAS/lock behavior, financial atomicity or snapshot consistency of future posting.

## 4. Bounded diagnostic observations

Concurrency1; exactly3 sequential find samples per profile, after explain.
Numbers below are end-to-end client find durations in milliseconds, rounded here
to three decimal places. Raw durations are retained in private completed.json.
No p95/p99, posting throughput or production acceptance is inferred.

| Profile | Samples | Median ms | Observed upper ms |
| --- | ---: | ---: | ---: |
| Empty | 3 | 1.207 | 1.892 |
| Short only | 3 | 0.868 | 1.405 |
| Legacy only100 | 3 | 0.932 | 1.031 |
| Legacy only1000 | 3 | 2.340 | 2.562 |
| Legacy only5000 | 3 | 6.222 | 6.743 |
| Mixed100 | 3 | 1.629 | 1.697 |
| Mixed1000 | 3 | 2.440 | 2.449 |
| Mixed5000 | 3 | 8.055 | 8.338 |
| Unrelated5000 | 3 | 0.923 | 0.926 |
| Malformed1000 | 3 | 1.891 | 1.915 |

The small absolute durations are not an acceptance argument: the unsupported
growth and absence of a work budget are the issue. First/existing counter
allocation, same/different-namespace concurrency and two-counter latency were
**not measured**, because the allocator gate failed before their implementation.

## 5. Isolation, ownership, fingerprints and cleanup

- Exact endpoint127.0.0.1:27019, replica set zhr_m033b_test_rs; development27018 and
  all production targets excluded. No MongoDB process/container was started,
  stopped or reconfigured.
- Positive identity was checked with the existing verifyDeployment helper,
  including pinned process identity, actual primary/hosts, session support and
  fingerprint `58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d`.
- Existing dedicated test principal zhr_m033b_test_runner was verified using
  connectionStatus. Test secrets were read privately from owned0600 files; none
  were output or added to repository files. This dedicated test account has broad
  privileges on the isolated deployment; harness scoping is not server-side
  least privilege.
- Fresh namespace: `zhr_tn03b_test_8d4a00d3053b35d683f3b2a3a46d7549`. Database absence
  was verified twice. An exclusive0700 filesystem reservation prevents cooperating
  runs reusing the namespace. Administrator/external-principal interference is
  outside this cooperative ownership guarantee.
- Before synthetic financial/counter setup, an ownership collection/marker was
  established. Catalog names and actual collection UUIDs were pinned and checked
  against the private marker and live deployment identity at later mutation and
  cleanup boundaries. Only ownership, financial_transactions and the empty
  transaction_number_counters collection were allowed.
- The existing unique number index was created **only in that fresh fixture
  database**. No production index declaration or existing database was modified.
- Ten before/after EJSON/SHA256 fingerprints matched around the profile probes,
  including the empty counter collection and ownership marker. Actual
  transactional query fingerprints also matched. Synthetic fixtures were reset
  only inside the owned database; no real financial writer was invoked.
- Cleanup verified live identity, private ownership marker and exact catalog UUIDs
  before dropping **only this exact owned database**. Its absence and unchanged
  unrelated database-name inventory were verified afterwards. Unrelated database
  document contents were not read or claimed independently fingerprinted.
- Private0700 reservation and0600 completed.json were retained intentionally as
  local evidence, not fixture dumps or committed artifacts. completed.json
  SHA256: `70ff111264ddb6974b07137ff7fe5f08b5b297bf5c30e45f1d9e4ef6ee3d1c4f`.

Initial sandboxed read-only preflight could not connect. The same constrained
read-only preflight and explicit synthetic test were then executed with approved
local network access. Live fingerprint verification succeeded before any DB write.

## 6. Reproduction and interpretation

Prerequisites: normal repository npm dependencies and the already documented,
identity-pinned existing isolated MongoDB profile/private test credentials under
infra/m033b/.local. This test never bootstraps Docker, credentials or a deployment.
Missing/unverified prerequisites reject; a previous namespace is never adopted.
See `docs/testing/m033b-existing-integration.md` and `infra/m033b/README.md` for
the existing infrastructure boundaries. No external project dependencies are used.

From repository root, with production/development Mongo environment variables and
NODE_OPTIONS absent:

```sh
TN03B_DATABASE="$(node --input-type=module -e 'import {randomBytes} from "node:crypto"; console.log("zhr_tn03b_test_"+randomBytes(16).toString("hex"))')"
NODE_ENV=test ZHR_TN03B_TEST_DATABASE="$TN03B_DATABASE" \
  ZHR_TN03B_WRITE_APPROVAL="$TN03B_DATABASE" \
  node --test apps/api/integration/transaction-number-standardization.integration.mjs
```

The script is explicitly gated and not discovered by the default npm test suite.
It intentionally reproduces the **current approved query's bounded-work failure**;
its13 passing test cases are not TN-03B acceptance. The final evidence field is
`acceptance: BLOCKED_UNBOUNDED_NAMESPACE_INDEX_SCAN`. The growth assertion must
be revisited when a separately approved query contract replaces this diagnostic;
it must not become a permanent requirement that the corrected allocator scans
legacy history.

## 7. Implementation and verification boundaries

| Requested capability | Actual status |
| --- | --- |
| Approved query, external explain, supported legacy/mixed fixtures | Executed; bounded-work gate FAILED |
| Same query under two existing transaction-option sets | Read-only query executed; no allocator tested |
| Domain | Existing implementation preserved; dedicated regression run separately |
| Repository API / counter allocation / CAS / typed retries | NOT IMPLEMENTED after prerequisite blocker |
| Explicit init/check / collection-index readiness | NOT IMPLEMENTED; fixture setup is not the operator tool |
| BSON counter deserialization/validation | NOT VERIFIED against MongoDB |
| Concurrency, rollback, number-unique rejection | NOT VERIFIED for an allocator |
| Two-counter atomicity | NOT VERIFIED |
| First/existing/concurrent allocation performance | NOT MEASURED |
| HTTP mappings / financial writer integration / application cold start | Out of scope; unchanged |

The intended future repository API still takes trusted type, operationAt and the
caller's compatible active session. It must not start/commit/retry financial
transactions itself. The approved lock-before-tip algorithm, schema, same-session
rules, exhaustion and error categories remain the design baseline, not executed
claims. NOT_READY/BUSY/EXHAUSTED future route mappings remain unwired.

Fresh verification on the unchanged tested source:

| Check | Actual result |
| --- | --- |
| Explicit real-Mongo prerequisite experiment | 13 PASS,0 FAIL,0 SKIPPED; **bounded-work acceptance BLOCKED**, not full counter integration PASS |
| Dedicated repository unit tests | NOT RUN / repository not implemented after prerequisite blocker |
| Unchanged TN-03A domain suite | 226 PASS,0 FAIL,0 SKIPPED |
| Workspace API | 3561 PASS |
| Workspace web | 2135 PASS |
| Workspace mounted DOM | 1 PASS |
| Workspace contracts | 247 PASS, including the226 domain cases |
| Full workspace | **5944 PASS,0 FAIL,0 SKIPPED** |
| Workspace API/web/contracts build | PASS; existing web chunk warning592.41kB |
| New MJS syntax | PASS |
| Tracked/untracked whitespace and git diff --check | PASS |
| Protected files | All518 tracked files and all3 pre-existing pending files retain their captured SHA256 values |

The dedicated226 cases overlap the contracts/full-workspace counts. The13
prerequisite test cases are a separate explicitly gated run and do not establish
the remaining40-point allocator acceptance matrix. No natural failover, retry,
financial rollback, BSON or production-performance evidence is claimed.

Tested integration source SHA256:
`d762c5b493e33d22c65e72429b291601440172c5ca4ca3e6007d7778f4418acd`.
The initial three pending files remain unchanged; the only additions are
`apps/api/integration/transaction-number-standardization.integration.mjs` and
`docs/testing/transaction-number-counter-integration.md`. Nothing is staged,
committed, pushed or deployed.

## 8. Proposed resolution requiring review

Do not edit the approved TN-02 document or pure domain automatically. Choose and
approve a narrow query/work-budget amendment before resuming TN-03B. Possible
directions, **not implemented or proven here**:

1. A strictly budgeted index walk using the existing number index, with an explicit
   maximum candidate/key-work policy and fail-closed NOT_READY when the highest
   short reference or absence cannot be proven within that budget. It must not
   treat budget exhaustion as an empty namespace. It changes operational
   availability for dense legacy days and requires its own explain/correctness
   evidence; an application result limit alone is not automatically a keys budget.
2. A separately reviewed index/query strategy that distinguishes short references
   efficiently. No additional production index is currently authorized.
3. Explicitly relax the work guarantee to a potentially linear namespace scan with
   timeout. This does not satisfy the current TN-03B contract and must not be
   adopted merely because this tiny experiment was fast.

The first direction is the smallest infrastructure change to investigate, but is
not certified as a solution. No max()+1 reconstruction, UUID fallback, counter
reset, historical renumbering, legacy rejection or weakened financial integrity
is proposed.

After approval: implement repository/readiness/init plus dedicated unit tests;
verify all required BSON, concurrency, CAS, rollback, collision, unknown-outcome,
retry-budget, session ownership, two-counter and performance scenarios in a new
identity-verified owned namespace. Then rerun all required regression/build/hash
checks. TN-03C writer integration remains separately gated.

## 9. TN-03B-R1 / proposed TN-02-A03 — bounded raw-candidate amendment

**R1 prerequisite result: READY for TN-03B allocator implementation review.**
This supersedes only the original probe strategy for the proposed next stage.
The original blocker, original evidence and original TN-02 document above remain
preserved. TN-03B itself is not closed; allocator implementation and TN-03C are
not authorized by this R1 experiment.

R1 baseline: same main/HEAD,518 tracked files,0 tracked modifications,5 pending
files and cumulative+1478/-0. SHA256 captured for every tracked/pending file.
Original integration source SHA256 was
`d762c5b493e33d22c65e72429b291601440172c5ca4ca3e6007d7778f4418acd`;
original evidence-document SHA256 was
`1e76374d0c94f538071cf29f79b0a62fb795404e0aa8452541479a9e52699094`.
Only these two files were extended. Sections1–8 and the original scenario bodies
are preserved; the original private completed.json remains untouched.

### Exact query and range proof

Experimental constants: MAX_INTEGRITY_CANDIDATES128; raw limit129; maxTimeMS5000.
Domain-derived CO/2026-12-06 example:

```javascript
find({transactionNo: {
  $gte: 'CO-20261206-',
  $lt:  'CO-20261206.'
}}, {
  projection: {_id:1, transactionNo:1, type:1, postedAt:1},
  maxTimeMS:5000,
  session // supplied session on actual transactional probes only
}).collation({locale:'simple'})
  .hint('uq_financial_transaction_number')
  .sort({transactionNo:-1})
  .limit(129)
```

The lower bound is the entire exact prefix/date plus separator, inclusive. The
upper bound replaces its final ASCII hyphen with the next character, period,
exclusive. Under simple binary collation, every string beginning with that lower
bound lies below the upper bound. Every valid six-digit short suffix is included;
none can be omitted by amount, type, format, status or regex residual filtering,
because there is no such predicate. Adjacent dates/prefixes are excluded.

The range intentionally also includes empty/malformed suffixes and legacy suffixes
beginning with0–9 orA–F, unlike the original numeric lower/upper suffix bounds.
These must be classified rather than silently filtered out. New RA and historical
AR are distinct prefix ranges: legacy AR is preserved outside the new RA probe;
a32-HEX RA candidate is malformed according to the unchanged domain.

Every actual scalar-compatible plan had
`LIMIT129 → PROJECTION_SIMPLE → FETCH → backward IXSCAN`, using the existing
`uq_financial_transaction_number`, with no residual index filter, COLLSCAN or
blocking SORT. Actual bounds were
`("CO-20261206.", "CO-20261206-"]` for the backward scan.
There was no extra examined boundary key in these fixtures: observed maximum
**129 keys/129 documents**. Experiment assertions allow at most130 keys to expose
at most one possible range-boundary examination, not extra inspected candidates.
That allowance was not consumed and is not a cross-version performance guarantee.

### Required index/metadata prerequisites

Before raw retrieval, check collection type/options and exact index name/key,
unique:true, compatible simple collation, and absence of sparse, partial, hidden
or TTL properties. An explicit simple query collation is mandatory. The current
experiment performs a planner-only explain outside the financial session to
verify IXSCAN isMultiKey:false and empty multiKeyPaths.transactionNo. listIndexes
alone does not certify scalar data; uniqueness alone is insufficient.

Missing/nonunique/wrong-key/sparse/partial/hidden/non-simple indexes all rejected
before an actual find scan. An array transactionNo marked the index multikey and
was rejected; the flag remained after removing that array, and was still rejected.
The index was rebuilt only inside the owned fixture database to restore later
test setup. No production index or index declaration was changed.

The bound applies to the tested scalar, simple, unique, unsharded index/query
shape. Existing compliant writers must continue storing scalar string references.
Concurrent rogue/admin mutation of index characteristics after preflight is not
excluded by a metadata read. Preserve the existing maintenance/DDL exclusion and
trusted-writer boundary; do not claim a lock or arbitrary-corruption guarantee.
Other target MongoDB versions/topologies require new explain/readiness evidence.

### Proof/classification algorithm

1. Fully drain the DB-capped129 result, or reject an interrupted/failed query.
   There is no unbounded query followed by slice. The application stores at most
   129 projected records and inspects at most128.
2. In descending order, validate each inspected projected record's exact four
   own fields, ObjectId, scalar reference, requested persisted type and finite
   supported Date. Require strict descending order for inspected candidates.
3. Use the unchanged recognizeTransactionNumber function. Invalid candidate or
   metadata fails INTEGRITY_PROBE_DATA_INVALID. Skip only positively recognized
   legacy references belonging to the requested type/day. Legacy postedAt may
   differ from the historical number day, because the old clocks were separate.
4. For short references, require postedAt's WIB day to match the namespace.
   The first valid short is the highest: all preceding greater candidates were
   validated as permitted legacy, and every remaining key sorts below it. Fixed
   six-digit lexical order equals short-sequence order within this namespace.
5. If no short was found and the complete result contains at most128 records,
   return proven ABSENT in this read scope. If129 were returned, reject with
   INTEGRITY_PROBE_BUDGET_EXCEEDED. Never inspect/promote the sentinel to a129th
   candidate. A getter-trap sentinel test confirms this boundary.

A short at position128 succeeds even when a lower sentinel exists; at position129
it is not inspected and produces budget-exceeded. A corrupt sentinel likewise
produces indeterminate, not a corruption assertion or absence. Corruption below
the proven highest short may remain unexamined; this was explicitly reproduced.
No claim is made about every lower reference, gaps, historical financial amounts,
ledger/status integrity, records outside the namespace, or coordinated deletion.

### Counter comparison and error semantics

The comparison-only experiment reuses the approved counter validator and next
sequence classification without DB writes: absent+no counter is first-eligible;
matching highest+counter is increment-eligible; missing/behind/ahead counter or
counter+no corresponding short rejects; matching999999 produces the existing
TRANSACTION_NUMBER_EXHAUSTED domain failure. A stored zero remains invalid.

Budget exhaustion means **unable to establish integrity within this budget**.
It is not counter corruption, proof of financial mutation, or an unknown commit.
Proposed internal code remains INTEGRITY_PROBE_BUDGET_EXCEEDED; future public
mapping remains HTTP503 TRANSACTION_NUMBER_NOT_READY. No new public code or route
was created. Do not allocate a sequence, retry the same exhausted query endlessly,
fall back to UUID, or replace an uncertain intent/key. Existing unknown/transient
transaction labels are not converted into a fresh successful/absent result.

### Actual MongoDB explain matrix

MongoDB8.0.34 on the same positively fingerprint-verified test deployment. All
38 scalar-data profiles below used the exact bounded query/index/sort/simple
collation above, with no COLLSCAN or blocking SORT. Each row has one external
executionStats explain; it is not a transactional trace.

| Profile | Fixtures | Returned | Keys | Docs | Classification |
| --- | ---: | ---: | ---: | ---: | --- |
| Empty | 0 | 0 | 0 | 0 | ABSENT |
| One short | 1 | 1 | 1 | 1 | HIGHEST1 |
| Multiple short | 3 | 3 | 3 | 3 | HIGHEST999999 |
| Legacy3 | 3 | 3 | 3 | 3 | ABSENT |
| Legacy127 | 127 | 127 | 127 | 127 | ABSENT |
| Legacy128 | 128 | 128 | 128 | 128 | ABSENT |
| Legacy129 | 129 | 129 | 129 | 129 | BUDGET_EXCEEDED |
| Legacy130 | 130 | 129 | 129 | 129 | BUDGET_EXCEEDED |
| Legacy1000 | 1000 | 129 | 129 | 129 | BUDGET_EXCEEDED |
| Legacy5000 | 5000 | 129 | 129 | 129 | BUDGET_EXCEEDED |
| Legacy5000+short1 | 5001 | 129 | 129 | 129 | BUDGET_EXCEEDED |
| Unrelated5000+short1 | 5001 | 1 | 1 | 1 | HIGHEST1 |
| Short-only5000 | 5000 | 129 | 129 | 129 | HIGHEST5000 |
| Short first+legacy5000 | 5001 | 129 | 129 | 129 | HIGHEST900000 |
| Short at128+sentinel | 129 | 129 | 129 | 129 | HIGHEST1,128 inspected |
| Short at129 | 129 | 129 | 129 | 129 | BUDGET_EXCEEDED |
| Shared six suffix characters | 2 | 2 | 2 | 2 | HIGHEST123456 |
| Numeric HEX | 3 | 3 | 3 | 3 | HIGHEST1 |
| Alphabetic HEX | 3 | 3 | 3 | 3 | HIGHEST1 |
| Legacy AR5000+new RA1 | 5001 | 1 | 1 | 1 | HIGHEST1 |
| CIR | 2 | 2 | 2 | 2 | HIGHEST1 |
| COR | 2 | 2 | 2 | 2 | HIGHEST1 |
| Adjacent dates | 3 | 1 | 1 | 1 | HIGHEST1 |
| Adjacent prefixes | 3 | 1 | 1 | 1 | HIGHEST1 |
| Malformed suffix | 1 | 1 | 1 | 1 | DATA_INVALID |
| Zero short | 1 | 1 | 1 | 1 | DATA_INVALID |
| Seven digits | 1 | 1 | 1 | 1 | DATA_INVALID |
| Trailing newline | 1 | 1 | 1 | 1 | DATA_INVALID |
| Lowercase legacy | 1 | 1 | 1 | 1 | DATA_INVALID |
| Wrong type | 1 | 1 | 1 | 1 | DATA_INVALID |
| Missing type | 1 | 1 | 1 | 1 | DATA_INVALID |
| Invalid ObjectId | 1 | 1 | 1 | 1 | DATA_INVALID |
| Invalid postedAt | 1 | 1 | 1 | 1 | DATA_INVALID |
| Short postedAt mismatch | 1 | 1 | 1 | 1 | DATA_INVALID |
| Legacy postedAt different day | 1 | 1 | 1 | 1 | ABSENT,legacy permitted |
| Legacy wrong type | 1 | 1 | 1 | 1 | DATA_INVALID |
| Corruption below highest | 2 | 2 | 2 | 2 | HIGHEST999999; lower row unexamined |
| Corrupt sentinel | 129 | 129 | 129 | 129 | BUDGET_EXCEEDED |

The index/collation/multikey rejection scenarios are prerequisite negatives, not
successful bounded scan plans. Their guarded actual finds did not run. No
production-wide scan or additional production index was used to obtain readiness.

### Actual sessions, read-only behavior and interruption

Four actual transaction scenarios covered highest-success and budget-exceeded
under snapshot/primary/majority and unchanged BT primary/majority options. Command
monitoring verified actual find lsid matched the supplied session, limit129,
exact range-only filter, and exactly one actual find per probe. The snapshot
command carried readConcern:snapshot; BT carried no explicit readConcern. There
were no fallback scans, counter/financial writes, collection/index creation or
unbounded secondary scan. Planner-only metadata explain ran outside that session.
Before/after fingerprints matched. This is query/session evidence, not counter
CAS/lock, financial posting, rollback or full allocator consistency evidence.

Controlled interruption used AbortSignal after an actual first batch with
batchSize1. The incomplete read failed NOT_READY rather than producing absence;
one find was observed and fingerprints matched. This is client-directed query
interruption, **not natural server maxTimeMS expiration or natural failover**.
Those natural failure modes were not independently demonstrated.

### Operational availability and recovery trade-offs

Transition-day legacy volume can legitimately exhaust128 inspections. In
particular,129 valid higher-sorting legacy candidates can block a first short
issuance or an existing matching counter. The error is indeterminate, not proof
of corrupt financial data. No actual production volumes were inspected/assumed.

New daily namespaces without legacy interference avoid that transition problem.
A5000-record short-only namespace still proves its highest short after one
inspection, while fetching a bounded129 candidates. High-volume same-type data
therefore does not itself trigger exhaustion when the highest short appears early.
The order/volume of legacy references, not just total count, determines availability.

Operator diagnosis must use sanitized internal budget/category information and
an explicitly reviewed read-only check, retaining original keys and unresolved
outcomes. Resolution requires reviewed operational/design decisions. Do not
delete history, reset/reconstruct counters, manufacture a later operationAt,
disable validation or automatically raise the budget. A sticky multikey flag
also requires separate operator integrity/index review; no production repair is
performed by this experiment.

The bounded design satisfies this experiment with that availability trade-off;
an alternative index/schema is not necessary for the observed successful bound.
No partial discriminator index, new transaction metadata or migration is proposed
for implementation here. Such an alternative would require separate completeness
checks for records missing metadata and separate deployment approval.

### Fresh bounded performance comparison

Five sequential samples per variant/profile, concurrency1, alternating comparison
order. Bounded durations include collection/index and planner-only scalar
preflight; original durations are the old find only, so these are total-path
observations, not isolated equivalent-query CPU comparisons. Budget failures are
expected outcomes in the repeated measurement, not automatic posting retries.

| Profile | Fixtures | Old median/upper ms | Bounded median/upper ms |
| --- | ---: | ---: | ---: |
| One short | 1 | 1.596 /2.102 | 3.322 /3.570 |
| Legacy128 | 128 | 2.046 /2.779 | 5.607 /7.128 |
| Mixed5000+1 | 5001 | 6.821 /9.079 | 4.880 /6.743 |
| Short first+legacy5000 | 5001 | 0.791 /1.864 | 4.996 /5.753 |
| Short-only5000 | 5000 | 2.838 /4.273 | 6.699 /7.115 |

The acceptance criterion is bounded work/correct classification, not speedup.
No p95/p99, financial posting throughput or production-performance PASS is claimed.

### R1 isolation, evidence preservation and verification

Fresh owned namespace: `zhr_tn03b_test_30cdde704cec43c680485ca75182d7e0`.
Positive process/deployment fingerprint remained
`58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d`.
The original isolation gates, private test credentials, absent-namespace checks,
marker/catalog UUID checks and exact owned cleanup were reused. All38 R1 profile
fingerprints matched; session, index-negative and measurement fingerprints also
matched around their read-only operations. Only fixture setup/index negatives
mutated the new owned database. Counter allocation was never implemented.

The exact owned database was removed after verified ownership; unrelated database
inventory remained unchanged. The prior namespace/evidence was not reused or
modified. New private completed.json SHA256:
`c81cee9dfc61eabaa9bed0c16e92bb1bb942eca0616ff425413187b82b9caff1`.
It retains original acceptance:BLOCKED_UNBOUNDED_NAMESPACE_INDEX_SCAN separately
from remediation acceptance:READY_FOR_TN03B_ALLOCATOR_REVIEW_ONLY and includes
all winning plans, results, timing observations and fingerprints. No secrets,
fixture dumps or new repository files were added. The reproduction command in
section6 now runs both the preserved original scenarios and R1 scenarios; always
use a fresh random namespace.

R1 fresh verification results are appended after final regression/hash checks.

Fresh R1 verification:

| Check | Actual result |
| --- | --- |
| Combined explicit MongoDB experiment | **71 PASS,0 FAIL,0 SKIPPED** |
| Original blocker reproduction | All12 original subtests re-executed unchanged; the shared parent makes the historical standalone count13 |
| New R1 cases | **58 new subtests**, plus the same shared parent in the combined71; do not double-count parents |
| Explain matrix | 38 scalar profiles; maximum129 keys/129 docs; no COLLSCAN or blocking SORT |
| Index prerequisite negatives | 7 index variants plus array/sticky-multikey rejection PASS |
| Actual transaction sessions | 4 PASS; supplied session, exact bounded query and unchanged options verified |
| Controlled interruption | PASS; natural server timeout/failover not demonstrated |
| Unchanged dedicated domain suite | **226 PASS**,0 FAIL,0 SKIPPED |
| Workspace API/web/DOM/contracts | 3561/2135/1/247 PASS |
| Full workspace | **5944 PASS**,0 FAIL,0 SKIPPED; includes the dedicated domain cases |
| Workspace build | PASS; existing Vite592.41kB chunk warning retained |
| MJS syntax, tracked/untracked whitespace, git diff --check | PASS |
| Protected scope | All518 tracked files and all3 TN-02/TN-03A pending files retain original hashes |

Tested R1 integration source SHA256:
`c0c9700d9b949f4d2bca5077d4908a3a2944146652e6412418931f52d0ee4f06`.
Reconstructing the original script by removing only added imports, monitoring,
remediation invocation and appended helpers yields its original SHA256 above.
The first282 evidence-document lines retain their captured hash. The original
private completed.json still hashes to70ff111264ddb6974b07137ff7fe5f08b5b297bf5c30e45f1d9e4ef6ee3d1c4f.
No original failure was reclassified as PASS or replaced by only R1 results.

Recommendation: **READY for TN-03B allocator implementation review with the A03
work-budget/availability contract above**. Obtain separate implementation approval;
complete repository/init/readiness/concurrency/rollback/unknown-outcome acceptance
before TN-03C. No allocator, writer integration, production schema/index change,
commit, push or deployment was performed or authorized by this experiment.

## 10. TN-03B-R2 — atomic counter repository implementation and acceptance

Date:6 December2026,Asia/Jakarta. **READY for TN-03C review only.** R2 completes
repository-level TN-03B acceptance; it does not authorize TN-03C execution,
financial writer integration, startup/HTTP wiring, deployment or writer activation.
The original blocker and R1 evidence above remain historical, not overwritten.

### Baseline, scope and API

Verified main/HEAD1ace5a80e0622ee07f429c5d7591b4a49b4c3ffb,518 unchanged tracked
files,5 pending files and+2138/-0 before R2. Hashes of all523 paths were captured.
The three approved TN-02/TN-03A files remain byte-identical. R1 integration baseline
SHA256 was c0c9700d9b949f4d2bca5077d4908a3a2944146652e6412418931f52d0ee4f06;
R1 evidence-document baseline was
092485131cb0b0640c9f54e10dcff3625dcb475db832ede23070f808a5928a0b.

New files:

- apps/api/src/modules/transactions/transaction-number-repository.js
- apps/api/scripts/transaction-number-counters.mjs
- apps/api/test/transaction-number-repository.test.js

Extended only:

- apps/api/integration/transaction-number-standardization.integration.mjs
- docs/testing/transaction-number-counter-integration.md

No package export amendment was needed: the repository imports the approved pure
module by relative path. All518 existing tracked files, including actual financial
writers, guards, ledgers, policies, routes, startup, frontend and existing tests,
remain unchanged. Runtime writers still generate their existing legacy references.

API:

```javascript
const repository = new TransactionNumberRepository({client,databaseName});
const candidate = await repository.allocate({transactionType,operationAt,session});
```

The client must be a MongoClient; the session must be a genuine ClientSession on
that exact client, active and not ended. The same transaction is rechecked after
awaited boundaries. Supplied timestamp/date/type validation delegates to TN-03A;
namespace/date are captured before asynchronous work so mutation of the supplied
Date cannot change them. No wall-clock timestamp, ObjectId, UUID or intent hash
is generated by the allocator. ObjectId is imported only for record validation.

The allocator does not start, commit, abort or retry the financial transaction.
Returned text is an **uncommitted candidate**. The caller must insert exactly its
matching financial record and retain all financial validations in that transaction.
Namespace calls must be sequential, distinct and sorted by canonical namespace;
a weak per-transaction guard rejects parallel/duplicate/out-of-order requests.
MongoDB7.8 creates a new Transaction object per actual transaction/driver retry;
the guard resets with that object. This version coupling requires regression on a
future driver upgrade. It does not coordinate unrelated financial operations.

### Actual algorithm and A03 probe

R2 sectionH is the latest explicit ordering instruction: metadata preflight,
counter read, bounded probe/comparison, then insert/CAS. The original immutable
TN-02 section8 described write-lock-before-tip. This implementation follows the
newer R2-H order, with the exact-state CAS retained. Actual concurrency below
covers this order under both supplied transaction-option sets; no silent BT
readConcern upgrade was used. The earlier document was not rewritten.

1. Validate active same-client session and pure inputs. Run read-only metadata and
   planner preflight outside the financial session, after the future caller's
   authoritative replay check. Do not call the allocator for committed replay.
2. Read exact counter_id with the supplied session. Validate exact four-field
   schema, namespace/type/day and primitive safe integer range using TN-03A.
3. Read A03 raw range through the supplied session: explicit simple collation,
   number-index hint, descending sort, limit129,maxTimeMS5000, no regex/type filter.
   Inspect at most128; do not inspect the sentinel. Malformed encountered records
   reject. Only positively recognized permitted legacy is skipped; short postedAt
   must match the operation's WIB day. Historical legacy day mismatch remains
   allowed as previously designed.
4. Missing counter+proven absence inserts exactly lastIssued1. Missing counter+tip
   or any behind/ahead/missing-tip mismatch rejects. A valid matching999999 raises
   TRANSACTION_NUMBER_EXHAUSTED before any increment.
5. For an existing matching n, compute n+1 with the approved domain, then use exact
   `{_id,transactionType,postingDateWib,lastIssued:n}` filter and `$inc:{lastIssued:1}`,
   returnDocument:after,includeResultMetadata:false. Validate the returned full
   document and exact increment. A null result is a typed CAS conflict.
6. Validate initial insert acknowledgement/string insertedId. Return the domain
   formatter's result. Later financial/receipt failure must cause caller rollback.
   Never commit a counter-only operation or infer issuance before commit/recovery.

No max()+1 allocation, automatic reconstruction, UUID fallback, zero counter,
TTL, reset, deletion or redundant counter index exists. The probe is a consistency
witness only; it does not prove historical gaplessness or financial entitlement.
All data reads/writes use the supplied session; only preflight metadata/planner
commands are outside that transaction snapshot. Data operations are sequential.

### Actual repository query evidence

Command monitoring verified actual transactional repository calls for all six
prefixes, not merely an equivalent experimental helper: exact range/filter,
limit129,sort,hint,simple collation,maxTimeMS5000 and supplied session.
There was one actual integrity find per successful/rejected attempt and no
unbounded fallback. Driver retries repeat entire definitively aborted callbacks.

External executionStats explain used the repository-exported query specification.
It is not presented as a transactional execution trace. All11 representative plans
used backward uq_financial_transaction_number IXSCAN, with no COLLSCAN or blocking
SORT and no residual format/type predicate:

| Actual repository spec fixture | Returned | Keys | Docs |
| --- | ---: | ---: | ---: |
| First/next records, each of6 types | 2 | 2 | 2 |
| Legacy128 | 128 | 128 | 128 |
| Legacy5000 | 129 | 129 | 129 |
| Mixed5000,short first | 129 | 129 | 129 |
| Mixed5000,short beyond budget | 129 | 129 | 129 |
| Short-only5000 | 129 | 129 | 129 |

Maximum observed129 keys/129 documents agrees with R1. No extra boundary key was
observed. This is evidence for the verified scalar, unsharded MongoDB8.0.34 test
replica set/query/index shape, not production scalability or cross-version proof.

Actual repository tests cover exactly128 legacy candidates,129/5000 legacy,
short at128/129, large short-only data, malformed inspected records and invalid
metadata. Budget failures left exact counter/transaction fingerprints unchanged.
Second-counter budget failure rolled back the already allocated first counter and
its matching synthetic financial record.

### Readiness, initialization and operator commands

`assertTransactionNumberPrerequisites(database)` is read-only and always checks
counter prerequisites; callers cannot bypass them with counters:false. It verifies
primary/session-capable replica-set hello, normal supported collection metadata,
exact existing global unique number index, simple collation and no partial/sparse/
hidden/TTL incompatibilities. A planner-only check verifies scalar/non-multikey
index metadata. Missing/incompatible/sticky-multikey states fail NOT_READY.

Counter collection supports only normal approved options and the single built-in
_id_/{_id:1} index. Its canonical unique semantics are accepted when the catalog
omits unique:true; an actual duplicate_id insert was rejected by MongoDB. Extra
counter indexes/unsupported collection options reject without alteration.

`initializeTransactionNumberCounters(database)` first checks financial prerequisites
and any existing counter metadata, explicitly creates only an absent empty counter
collection, then rechecks. It creates no financial index or daily/zero documents.
Repeated initialization preserves data; incompatible existing metadata rejects.
Readiness does not scan/audit every counter document or authorize/reserve a number.

Operator commands, for a separately approved target only:

```text
node --env-file=<approved-private-env-file> apps/api/scripts/transaction-number-counters.mjs --check <exact-database-name>
node --env-file=<approved-private-env-file> apps/api/scripts/transaction-number-counters.mjs --init <exact-database-name>
```

The positional target must exactly match existing MONGODB_DATABASE; existing
MONGODB_URI supplies authentication. No new persistent environment variable or
feature flag was added. Init requires real stdin/stdout TTY and typing the exact
target name. Noninteractive/missing/wrong confirmation rejects before connection.
No credentials are output. The module performs no I/O merely by being imported.
Unit tests cover CLI argument/confirmation/lifecycle behavior; actual init/check
utilities and command core were exercised against the verified database through
a fixed test-client adapter. Interactive operator terminal use was not manually
performed; no production command was run.

Missing collection/index and unsupported metadata fail before any counter write.
A running allocation request does not recreate a missing collection. Explicit init
followed by allocation succeeded. Full application startup/read/replay behavior is
still unwired/unverified: existing global readiness and startup remain unchanged.

Metadata preflight is not a lock against administrative DDL or arbitrary rogue
writes. Stop posting admission before maintenance/drop/recreate/rename/index work.
The deployment must be independently verified as unsharded; hello rejection of
mongos is not certification of every possible direct-shard connection. Do not
claim current test evidence covers unsupported topologies. Callers must not race
session commit/abort/end against an in-flight driver operation. Boundary guards
reject observable session end/replacement, not arbitrary client misuse.

### BSON and scoped integrity

Actual MongoDB/default-driver reads yielded:

| Persisted fixture | Deserialized | Result |
| --- | --- | --- |
| Number1,Int32(1),Long(1),Double(1) | primitive Number | Accepted; advanced to2 |
| Digit string | string | Rejected |
| Fraction,NaN,Infinity,zero,negative | primitive Number | Rejected |
| Long9007199254740992,unsafe Double | primitive Number in this driver run | Rejected by strict integer/range validation |
| Decimal128("1") | Decimal128 object | Rejected without conversion |
| Null/missing/extra fields | corresponding value/shape | Rejected |
| Wrong persisted type/date/_id | mismatch/missing exact namespace | Rejected with issued-tip consistency evidence |

No repository boundary coercion or domain amendment was needed. Non-default BSON
promotion settings must fail closed if wrappers/bigints violate the approved
Number contract. The allocator looks up only the deterministic exact namespace_id.
A malformed different_id is not adopted; with an issued short tip it fails as
missing counter. This is not a global orphan-counter audit when no short reference
exists. No unbounded metadata fallback or global history materialization was added.

### Concurrency, retry and uncertainty

Actual synchronized concurrency4 proved first initialization and existing increment
for snapshot and unchanged BT options. Each run had four unique committed results,
one counter and correct final record/count state. MongoDB returned natural
WriteConflict112 with TransientTransactionError; driver callbacks retried, while
explicit outer attempt count stayed1. The four synchronized runs had callback
counts1–3 per operation. Across the full final run, commandFailed captured44
WriteConflict112 events, including later performance groups. This is not an
ordinary-request error rate or production load claim.

Private initialization conflict classification requires code11000 at the exact
counter insert boundary, exact {_id:1} keyPattern and matching namespace keyValue.
Other duplicate constraints remain unclassified/non-retryable. Transient/unknown
labels retain driver handling. A CAS-null result is independently typed.
`canRetryTransactionNumberConflict` accepts only typed INITIALIZATION/CAS after a
real aborted ClientSession transaction. It rejects active, ended, unrelated and
unknown-outcome cases. No failed statement is retried inside its aborted transaction.

`createTransactionNumberRetryBudget` admits at most3 explicit attempts total and
checks a120000ms monotonic retry-admission horizon, including callback admission.
It does not start/abort/commit/retry a transaction itself. Future writer integration
must share existing attempt budgets, not nest3×3 loops, and call assertAdmission
at retry callback/allocation boundaries. This is not a hard HTTP/commit deadline:
existing driver commit reconciliation/in-flight work may finish after admission
closes. No tighter maximum latency is claimed.

Separate deterministic faults proved: one typed initial duplicate retry; three
initial conflicts ending BUSY without writes; a deliberately nonmatching real CAS
ending null followed by a fresh successful transaction; and a lost commit result
injected after a real commit. In the last case the driver retried commit only:
financial callback count1,commit calls2,one matching record,counter1. Natural
failover/crash durability remain unverified. Controlled AbortSignal after the
actual first probe batch produced NOT_READY with unchanged fingerprints.

### Atomicity, error classifications and caller obligations

Actual transactions proved first/existing counter+record commit and rollback at
immediate-after-allocation,after-record-insert,before-commit and real unique-number
violation boundaries. There was no committed sequence consumption on failure.
CIR+CI and COR+CO each covered new/new,existing/existing,mixed successful commits;
second exhaustion/integrity/budget failures; failures after first/both allocations;
and duplicate record rejection. Both counters and both records rolled back together.
Canonical counter order is independent of actual financial movement order; no
financial revision service was touched or claimed accepted here.

Private classifications and future mapping:

| Repository/domain code | Future interpretation |
| --- | --- |
| TRANSACTION_NUMBER_EXHAUSTED |409 TRANSACTION_NUMBER_EXHAUSTED |
| TRANSACTION_NUMBER_NOT_READY |503 TRANSACTION_NUMBER_NOT_READY |
| INTEGRITY_PROBE_BUDGET_EXCEEDED |503 TRANSACTION_NUMBER_NOT_READY; indeterminate,not proven corruption |
| TRANSACTION_NUMBER_BUSY |503 TRANSACTION_NUMBER_BUSY |
| TRANSACTION_NUMBER_DATA_INVALID | Existing writer-specific sanitized integrity mapping |
| TRANSACTION_NUMBER_COUNTER_CONFLICT | Internal typed retry only after definite abort |
| TRANSACTION_NUMBER_TRANSACTION_REQUIRED | Internal caller/session contract violation,never successful posting |
| Driver transient/unknown labels | Preserve existing transaction/recovery behavior |

No new HTTP mapping/DTO was implemented. Safe repository messages contain no DB
names, raw counter contents or attempted numbers. Raw unrelated driver errors stay
private for established caller handling; they are not public response envelopes.
Readiness/integrity rejection of one attempt cannot resolve a previous uncertain
financial request. Future authoritative replay must precede allocator/readiness.

### Bounded synthetic performance

Five samples per row, isolated MongoDB; medians/upper observed values below include
actual repository preflight, synthetic record insertion and commit/abort. Concurrent
rows measure whole4-operation groups, not per-request latency. Fixture preparation
and verification were outside the measured interval. No p95/p99 is inferred.

| Scenario | Initial fixture records | Concurrency | Median ms | Observed upper ms |
| --- | ---: | ---: | ---: | ---: |
| First allocation |0|1|14.063|15.520|
| Existing increment |1|1|16.237|18.046|
| Mixed legacy probe/allocation |32|1|19.282|20.096|
| Same namespace |0|4|66.695|72.027|
| Different namespaces |0|4|12.545|16.705|
| Two counters |0|1|15.290|16.611|
| Budget-exceeded rejection |5000|1|12.512|13.814|

Actual repository query/explain bound agrees with the R1 prerequisite experiment.
Repository timings include metadata/counter writes and synthetic commit, unlike
R1 query-only timings; no direct speedup claim is made. Production performance
acceptance remains outstanding. Transition-day legacy density can still block
otherwise legitimate posting; never increase the budget or change operationAt to
bypass the namespace automatically.

### Fresh verification, isolation and evidence

Final source run: MongoDB8.0.34, namespace
`zhr_tn03b_test_e31f14a2af0ff0afd9ddc926ae465477`, pinned deployment fingerprint
58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d.
Positive identity/principal, fresh absence/reservation, owned marker/catalog UUIDs
and exact cleanup checks remained enforced.63 repository rejection/rollback
fingerprint pairs matched, including counter resources. Original/R1 fingerprints
and read-only checks also passed. Only owned synthetic resources were mutated.

Final cleanup removed exactly that owned database and confirmed unchanged unrelated
database-name inventory. Private completed.json SHA256:
647f11f06ec5afe55f6e437408aca70241b59f4f9488f1f0f22fa6fd7f32e670.
All old original/R1 evidence remains retained. Three distinct development runs were
also cleaned:384877f5244c38fe6403d5cb143ba801 failed a Map-vs-object monitoring
assertion;f1f1647c27b03189abbd2136c6eaa8a4 passed the intermediate166 cases;
b2c13d5d1472f62472617227218ac12f exposed driver double-abort when the test ended a
session owned by withTransaction. The final fixture tests manual caller-owned
session end directly and retains all normal driver-owned transaction tests. No
driver or financial posting behavior was changed to hide that lifecycle misuse.
Each run used a distinct namespace; none was resumed/reused or left as a live DB.

| Fresh check | Actual result |
| --- | --- |
| Combined actual MongoDB experiment/acceptance | **172 PASS,0 FAIL,0 SKIPPED** |
| Preserved prerequisite/R1 coverage |71 including the shared parent,unchanged scenario bodies |
| New actual repository cases |101 subtests; combined172 does not add another parent |
| Dedicated repository unit tests | **79 PASS**,0 FAIL,0 SKIPPED |
| Unchanged dedicated domain suite | **226 PASS**,0 FAIL,0 SKIPPED |
| Workspace API/web/DOM/contracts |3640/2135/1/247 PASS |
| Full workspace | **6023 PASS,0 FAIL,0 SKIPPED** |
| Workspace build |PASS; existing Vite592.41kB chunk warning |

Dedicated unit/domain counts overlap full-workspace counts. The172 explicit MongoDB
cases are not part of default npm test and do not establish actual financial writer
integration. No browser, production operation, natural timeout/failover or production
performance acceptance is fabricated. Operator interactive TTY use remains manual.

### Remaining TN-03C and release gates

TN-03C requires separate approval. Integrate only after reviewing this exact code
and its latest R2-H ordering: authoritative replay-before-allocation(A02), trusted
postedAt binding, strict new-write validators, shared retry-admission budget and
numbering-specific sanitized error mapping. Preserve all financial guards/ledgers,
policies,fences,canonical hashes,IDs,auth and existing transaction options. Unknown
outcome/replay cannot consume new sequences. No package export or startup change
is authorized by this R2 task. Revision integration(A01) remains TN-03D; mandatory
BT parser/recovery compatibility precedes any short-reference deployment.

**Future TN-06 read-only transition-day namespace gate:** on the separately approved,
verified target, before posting admission resumes, assess the actual intended WIB
posting day for every affected type: relevant legacy-volume/budget classification,
actual bounded probe result, retained counter/tip consistency, index/topology
readiness and unresolved intents. Reuse the approved probe implementation in a
separately reviewed read-only assessment tool; do not invoke allocate to assess or
reserve a number. Metadata-only --check is not that namespace assessment. Report
indeterminate/budget results as no-go. Do not assume production volume or empty
namespaces, reset counters, delete legacy data, alter timestamps, automatically
raise budget or bypass integrity. Keep consistent financial+counter backup/restore,
reader-compatible rollback/client gates and explicit release approvals.

Production is untouched. No runtime financial writer integration, startup/HTTP
wiring, frontend change, new production index/dependency, commit,push or deployment
was performed. Final syntax/whitespace/protected-hash and file-inventory results
are recorded after the last verification below.

Final scope verification: all518 tracked files and the three protected pending
files retain their captured SHA256 values. Reconstructing the R1 script by removing
only R2 imports/invocation/appended acceptance yields its original c0c9700d... hash;
the first579 evidence lines retain09248513... . No original/R1 scenario body was
changed. All6 pending JS/MJS files pass node --check. All8 pending files and tracked
changes pass whitespace checks; git diff --check passes; nothing is staged.

Final tested-source SHA256 inventory:

| File | SHA256 |
| --- | --- |
| transaction-number-repository.js |2059ce24d5576cb83223b36f00740a7fe4fff92158e6643ca80d875d02f19157|
| transaction-number-counters.mjs |0ab0d28c18b1a78362bb38e3f89f44773e17946f921fd4b983392168b87c3f34|
| transaction-number-repository.test.js |519745820047b3e50e4fa3bd9640e3bf716cd329b267fb4ba248b9da9993b0fc|
| transaction-number-standardization.integration.mjs |188ef245cf149eedc2a80d8e0abf0b28d0007b233e99b91531fa36dcd0744f26|

Final pending inventory is exactly the5 original pending paths plus the3 new
repository/tool/unit-test paths above:0 tracked modifications,8 untracked files,
no staged changes. No generated fixture files, credentials, environment files or
production artifacts are included. The isolated run reservations/completed evidence
remain under the existing ignored private .local directory, not committed files.
