# TN-03D — Revision writer numbering integration and acceptance

Date: 7 December 2026 (Asia/Jakarta).
Status: **READY for TN-04 review only. Not release-ready.**
Scope: controlled numbering integration only. No TN-04, frontend implementation,
production access, deployment, staging, commit or push.

## Baseline and inventory

Verified main / `1ace5a80e0622ee07f429c5d7591b4a49b4c3ffb`.
Entry state: 518 tracked files, 7 tracked modifications and 13 untracked files;
20 pending paths, cumulative +4,553/-35. All entry content was SHA-256 captured
before edits, including the complete pending inventory and all tracked content.

Authorized TN-03D changes are exactly these 15 paths (11 previously unchanged
tracked files, one existing TN-03C pending test, three new files):

| Path | Narrow change |
| --- | --- |
| apps/api/src/modules/transactions/cash-in-revision-service.js | Transactional CIR/CI allocation and bounded counter-conflict retry; remove runtime legacy generator dependency |
| apps/api/src/modules/transactions/cash-out-revision-service.js | Transactional COR/CO allocation/retry and explicit non-issued preview descriptors |
| apps/api/src/modules/transactions/cash-in-revision-repository.js | Strict short-number/type/date validation before any new revision insert |
| apps/api/src/modules/transactions/cash-out-revision-repository.js | Same strict boundary; preview marker cannot be persisted |
| apps/api/src/modules/transactions/cash-in-revision-routes.js | Reuse approved typed numbering errors and sanitized messages |
| apps/api/src/modules/transactions/cash-out-revision-routes.js | Same, retaining Cash Out integrity envelope |
| apps/api/integration/cash-in-revision-posting.integration.mjs | Exact A01 candidate-only assertion amendment |
| apps/api/integration/cash-out-revision-posting.integration.mjs | Add candidate validation; retain existing identity/key/time equality |
| apps/api/integration/transaction-number-ordinary-writers.integration.mjs | Superseded transitional revision assertions become strict short-number/expected-counter assertions |
| docs/design/cash-in-revision-posting.md | Only A01 number-generation/retry wording |
| docs/design/cash-out-revision-posting.md | Only A01 number-generation/retry wording |
| docs/design/cash-out-reversal-correction.md | Only A01 number-generation/retry wording |
| apps/api/test/transaction-number-revision-writers.test.js | New isolated unit/HTTP-mapping/validation regressions |
| apps/api/integration/transaction-number-revision-writers.integration.mjs | New actual financial services/HTTP/Mongo acceptance |
| docs/testing/transaction-number-revision-writer-integration.md | This evidence document |

No app/server composition edit, new dependency, index declaration, collection reset
job or numbering feature flag. Ordinary runtime sources and tests other than the
explicit existing revision compatibility assertion block remain unchanged.

## Authoritative references and protected financial contract

Reviewed the approved numbering design, counter acceptance/remediation, ordinary
acceptance, pure numbering domain, allocator and HTTP contract; both revision
services/repositories/readiness/routes/serializers; Cash In and Cash Out domain,
posting/read/frontend design and final/release acceptance documentation; existing
revision and ordinary tests and existing reporting/export contracts. Earlier
acceptance records remain historical evidence; their old results are not relabeled
as fresh TN-03D execution.

Both arithmetic planners, distribution/rounding, Physical/Allocation guards and
ledgers, hierarchy fence/BUG-001, policy snapshots, relationship indexes, read graph
validators, canonical intent hashing, authentication/session/capability mechanism,
reporting formulas, CSV schemas and frontend are protected.

The exact financial movement and precommit receipt-validation bodies in both
modified services are byte-identical to the TN-03D entry baseline:

| Body | SHA-256 |
| --- | --- |
| Cash In apply/movements/public-read precommit body | 1cd5ed46af564fc36d17e9edd6aa9be12545df55ed032f41928549dae5c63389 |
| Cash Out apply/final guards/public-read precommit body | 8a46acac2283b1e5a06e93a520d8827896381afcd97978188594468763cfdd35 |

CI correction still credits replacement before reversal debit. CO correction still
credits reversal before replacement debit. Sources and historical policies are
never modified by runtime execution. Reversal transactionAt is operation time;
replacement transactionAt, description, owners and applicable historical policy
remain those of the selected original.

## Number allocation, timestamp and atomicity

| Flow | Actually allocated persisted types | Prefixes |
| --- | --- | --- |
| Cash In full reversal | CASH_IN_REVERSAL only | CIR |
| Cash In correction | CASH_IN then CASH_IN_REVERSAL | CI, CIR |
| Cash Out full reversal | CASH_OUT_REVERSAL only | COR |
| Cash Out correction | CASH_OUT then CASH_OUT_REVERSAL | CO, COR |

Ascending exact namespace-key order is defined in design section 8: ordinary key
before its reversal key for the same WIB day. Both allocations are sequential in
the existing financial session; there is no Promise.all within that transaction.
This metadata order does not change record insertion or financial movement order.
CI/CO replacements share the ordinary CI/CO counters; no correction-specific
namespace or unused replacement allocation is created.

The existing one server-generated operation time and R/P ObjectIds/internal
replacement key remain outside retry callbacks. operationAt passed to both
allocations equals both records' postedAt. It stays fixed over driver/explicit
retries, including midnight/year transition; it is never taken from HTTP fields
or the historical effective transaction date.

Existing authorization/readiness runs first. The existing authoritative actor/key
lookup remains first inside the financial transaction. A committed matching receipt
returns before fences, planning, allocator preflight or counter reads. Changed
intent still conflicts. Fresh work acquires the same existing hierarchy fence,
loads and validates the original financial plan, then allocates numbers before
building/inserting the records. All counter writes, immutable records, relationships,
guards, ledgers and fence changes commit/abort together.

Repository insertion is a narrow protected-scope exception: every new revision R/P
descriptor must have the correct persisted type, approved short prefix/calendar,
six ASCII digits, sequence 1–999999 and postedAt-WIB date equality. All descriptors
are checked before the first insert. Existing legacy sources/relationships remain
readable; no historical record is forced into the new format. There is no legacy
fallback on execution.

Both services lazily construct the approved repository at the new-allocation point,
or accept explicit transactionNumbers injection. This preserves disabled/preview/
replay construction without new database I/O or a numbering prerequisite check.
The actual application supplies a genuine MongoClient. No global startup/readiness
or operator initialization changes were made.

## Preview, capability and flags

CI preview remains its existing read-only financial plan. CO preview supplies
explicit PREVIEW_ONLY_REVERSAL / PREVIEW_ONLY_REPLACEMENT strings only to its
in-memory prospective graph. They are not issued references, are not exposed in
the unchanged public preview DTO, and fail strict insertion validation.

Preview never invokes the allocator, initializes a counter collection, reserves a
sequence or writes a hierarchy fence. A valid read-only preview remains available
with missing/invalid/corrupt/exhausted/budget-blocked numbering. Commit revalidates
numbering independently.

CASH_IN_REVISION_WRITES_ENABLED and CASH_OUT_REVISION_WRITES_ENABLED remain independent
and default false. Existing initialize/authorize readiness and capability DTOs are
unchanged. Informational capability can remain available when financial revision
prerequisites are valid but numbering is not ready: it is not a reservation or
guaranteed commit. Preview can still succeed and commit fail closed. TN-04 must
handle that result without discarding uncertain same-key intent. Existing disabled
writer and authorization restrictions still apply to replay; numbering changes do
not broaden replay authority.

## Retry, errors and uncertainty

The unchanged allocator/A03 implementation is used: 128 inspected candidates, one
sentinel/raw 129, existing number-unique index, explicit simple collation, descending
transactionNo and maxTimeMS 5000. No algorithm, probe, automatic repair or fallback
was added.

The approved three explicit attempts and 120,000 ms monotonic admission helper are
reused. CI's existing guard-init retry and counter-conflict retry share that three
attempt limit. CO gains only typed counter-conflict whole-transaction retry.
MongoDB driver callback/commit retry behavior and both services' original primary/
snapshot/majority/maxCommitTimeMS transaction options remain intact. Three explicit
attempts do not cap driver callback executions; admission horizon is not a hard
HTTP/commit deadline.

Only positively typed initialization/CAS counter conflicts after definite abort
get the added retry. Number-unique collisions first reconcile actor/key and then
fail integrity; they do not trigger renumber/repost. Other duplicate/source claims
keep their existing conflict behavior. Last-attempt counter conflict performs
receipt reconciliation before BUSY.

Unknown commit remains the first recovery branch. It looks up the existing committed
receipt; an absent/unavailable/malformed receipt preserves COMMIT_OUTCOME_UNKNOWN.
It never starts another financial callback to resolve uncertainty. Explicit same-key
replay later resolves the original immutable numbers, even after other operations
have consumed sequences.

| Numbering outcome | Public response |
| --- | --- |
| Exhaustion | 409 TRANSACTION_NUMBER_EXHAUSTED |
| Missing/incompatible prerequisites | 503 TRANSACTION_NUMBER_NOT_READY |
| A03 indeterminate budget | 503 TRANSACTION_NUMBER_NOT_READY |
| Contention/admission budget | 503 TRANSACTION_NUMBER_BUSY |
| Integrity failure | Sanitized 500 INTERNAL_ERROR for CI; CASH_OUT_REVISION_DATA_INVALID for CO |

The same typed mapper supplies sanitized numbering messages that preserve prior
same-key uncertainty. Other existing HTTP outcomes, public preview/receipt fields,
request allowlists, RBAC, Origin checks and Cache-Control:no-store remain unchanged.

## Exact A01 and transitional test amendments

CI legacy integration previously captured
[reversalId,replacementId,replacementKey,reversalNo,replacementNo,postedAt] and used
`assert.deepEqual(attempts[0], attempts[1])`.
Only candidate positions 3/4 are now excluded from that equality. The retained
positions 0/1/2/5 are still strictly equal; each attempted number must independently
be a valid short number of the correct type/date. Final persisted numbers must
equal the final attempt. Existing attempt count and financial assertions stay.

CO legacy integration already compared only R/P IDs, key and time. That equality
and final balances remain unchanged; added checks validate both candidate short
numbers and their postedAt-WIB dates. It does not conditionally accept both formats.

The dedicated actual Mongo A01 interleaving for CI and CO:
first attempt allocates/inserts then definitively aborts; another actual ordinary
operation commits the aborted replacement candidate; the original retries with a
different candidate but identical IDs/key/hash/time. Only its final candidate is
committed, and subsequent replay preserves it exactly.

Only the three specified design passages change their prior numbers-outside-retry
wording. Identity/key/time, hash, relationship, immutability, movement and recovery
contracts remain intact. Historical acceptance sections are retained.

TN-03C's eight revision compatibility scenarios originally required legacy R/P
numbers and unchanged counters because revision integration was deferred. TN-03D
supersedes only those expectations: R/P numbers must now be short and exactly the
required reversal/replacement namespaces advance by one. Unrelated counters,
preview read-only fingerprints, source/policy immutability, chains, financial
movement ordering, readers and CSV checks remain strict. The suite still has 129
tests; no test was removed/skipped. Original TN-03C documentation is unchanged.

The older standalone CI/CO integration harnesses are not claimed as freshly executed.
Their scoped fake MongoClient wrappers are incompatible with the new allocator's
genuine-client requirement; they also lack counter setup/fingerprints and retain
ordinary legacy clock/number assumptions. Only the explicitly approved assertions
above were amended. Running them unchanged is not a valid new-number acceptance
environment. The new positively isolated actual-service suite replaces the
applicable financial/chain coverage for this phase; further harness adaptation
requires an explicit narrow test inventory. No isolation guard was bypassed.

## Actual acceptance coverage

The new harness uses actual revision and ordinary services, authenticated Fastify
HTTP routes and MongoDB financial transactions. Its valid historical fixture begins
with two legacy financial transactions, physical/LEAF balance 500, a funding 1500
credit, expense 1000 debit, two physical accounts, one GROUP/two LEAFs and an immutable
historical policy. Additional legacy source fixtures have exact matching persisted
ledger/guard chains; they are synthetic test setup, not runtime legacy writers.

Coverage includes all four flows, source immutability, correct type/date/number,
unchanged receipt allowlist, exact compensation, financial ordering, session/
snapshot command evidence and R/P effective dates. Shared ordinary/replacement
sequence 1/2/3 is proven using actual ordinary writers, and full reversal leaves
the ordinary counter unchanged.

Both corrections exercise all four absent/existing counter combinations and
second-counter exhaustion, corruption, readiness and A03 budget rejection. Exact
fingerprints prove rollback after first/both allocations, record insertion, before
commit, and before/after every relevant guard/ledger boundary. Fingerprints include
counters, financial records/relationships, physical/allocation guards/ledgers,
hierarchy state and immutable policies.

Real concurrency exercises first/existing reversal and correction namespaces,
ordinary/revision shared-counter posting, independent CI/CO operations, same-source
competition, same actor/key intent and cross-writer conflict. There are no duplicate
compensations, numbers or ledger effects; surviving chains/counters reconcile.

Replay is tested after service reconstruction/on a later day with missing/invalid/
corrupt/exhausted/budget numbering. Missing counter collection remains absent after
preview/replay; no implicit initialization occurs. Correct explicit initialization
permits fresh writes, subject to counter/tip integrity.

Controlled unknown-result tests simulate actual commit followed by lost response
and successful reconciliation, and unresolved outcomes without automatic posting.
Further cases commit successfully but inject missing/unavailable/malformed receipt
recovery: HTTP 503 remains uncertain; later explicit replay recovers the single
committed operation without consuming another sequence.

Actual mixed chains cover legacy source to short reversal/replacement, short source
to short revision, historical legacy replacement to later short revision, repeated
replacement correction/reversal and ineligible resolved sources. A historical
replacement is constructed as an isolated legacy fixture; this is not runtime
rewriting of committed production data.

CI's existing bounded traversal rejection and CO's 31 corrections/63-record boundary,
rejected next correction and successful terminal full reversal/64-record component
are exercised without changing read limits, planners or graph validation.

History order remains postedAt DESC/_id DESC. Detail and relationships use ObjectId.
Dashboard, Cash Flow, Cash Out Summary, Account/Allocation Movement and balance
readers plus six CSV schemas read mixed numbers without mutation. A valid shared
fixture asserts netCashIn 1590, netCashOut 900, netExternalMovement 690 and physical/
unique-LEAF balances 690, separately rather than double-counting them.

Synthetic metadata-only rows for budget/exhaustion/integrity-negative cases are
deliberately not valid financial histories. They test rejection only; no reporting/
reconciliation acceptance is inferred from those corrupt fixtures. Controlled
counter/receipt/transient faults are identified separately from real contention.
No natural failover, actual process crash or production durability is certified.

## Reproduction, isolation and cleanup

Use the existing positively verified local replica-set setup described in
[the counter acceptance](transaction-number-counter-integration.md). Node 24+/npm 11+
and repository-declared dependencies are used; no packages were installed.

Each invocation requires NODE_ENV=test, a fresh `zhr_tn03d_test_<32hex>` namespace
and identical ZHR_TN03D_WRITE_APPROVAL. Ambient MongoDB/Node connection overrides
are rejected. The harness checks private 0600 config/test-principal files and 0700
local root, exact authenticated test principal, pinned local replica set/hosts and
actual deployment/process identity before any writes. Localhost alone is not proof.

Example, with a newly generated suffix, never a previously used name:

```sh
NODE_ENV=test \
ZHR_TN03D_TEST_DATABASE=zhr_tn03d_test_<fresh32hex> \
ZHR_TN03D_WRITE_APPROVAL=zhr_tn03d_test_<same32hex> \
node --test apps/api/integration/transaction-number-revision-writers.integration.mjs
```

Namespace absence is verified twice; an exclusive local reservation and random DB
ownership marker are created. Fixture/reset/cleanup checks verify token, collection
UUID catalog and deployment identity. Only 18 allowed collections are touched,
including counters/auth fixtures. Only the owned DB is dropped, and unrelated
database inventory must match before/after. Private evidence remains ignored; no
credentials, fixture dumps or environment files are included.

The ordinary 129 and counter 172 suites run separately with fresh namespaces and
their existing explicit approvals. Do not run these inventory-checking suites
concurrently on the same test deployment.

Earlier development failures were test defects: wrong argument order in a new
typed-error unit fixture; a correction-only capture hook accidentally retained for
a subsequent full reversal; an incorrect Dashboard URL in new reader tests; locale-dependent ordering in
the newly amended expected-counter test array. The single-sample timing capture
was also made consistent by capturing elapsed time once for median/upper.
They were corrected without changing financial semantics. Final results below
supersede those development runs, and no failed run is represented as acceptance.

## Fresh results

| Fresh check | Result |
| --- | --- |
| TN-03A pure domain | 226 PASS |
| TN-03B repository unit | 79 PASS |
| TN-03C ordinary writer/HTTP unit | 67 PASS |
| TN-03D new revision numbering unit/HTTP mapping | 46 PASS |
| Combined preceding four suites | 418 PASS |
| Existing relevant posting/revision/domain/routes/wiring | 679 PASS |
| Actual counter MongoDB | 172 PASS |
| Actual ordinary writer MongoDB/HTTP, amended expectations only | 129 PASS |
| Actual revision writer MongoDB/HTTP | 181 PASS (180 subtests plus parent) |
| Workspace API | 3753 PASS |
| Workspace web | 2135 PASS |
| Workspace mounted DOM | 1 PASS |
| Workspace contracts | 247 PASS |
| Full workspace | **6136 PASS, 0 FAIL, 0 SKIPPED** |
| Workspace API/web/contracts build | PASS |
| All pending JS/MJS syntax | 27 files PASS |
| Tracked/untracked whitespace and git diff --check | PASS |
| Protected scope | 507 tracked and 19 prior pending unchanged |

Commands: node --test on the individual suites above; npm test; npm run build;
node --check on all 27 pending JS/MJS; git diff --check and a separate full
tracked/untracked trailing-whitespace check. Fresh existing focused command includes
cash-in-posting-domain, cash-out-posting-domain, transaction-domain,
allocation-reallocation-posting-domain, cash-in-revision-domain,
cash-out-revision-domain, cash-in-revision-posting, cash-out-revision-posting,
financial-posting-error-map, financial-posting-routes, financial-posting-app-wiring
and transaction-routes test files under apps/api/test. No old unit assertion changed.


Suites overlap; focused counts are included in workspace and must not be summed as
unique tests. Explicit Mongo suites are separate from npm test and include parents.
Build retains the existing 592.41 kB Vite application chunk warning.

## Synthetic timings and evidence hashes

| Final run | Fresh owned namespace | completed.json SHA-256 |
| --- | --- | --- |
| Revision | zhr_tn03d_test_7039b2abd899adc40ac267c854e34ae0 | 63a1ac585e41b87bf3c86c0bdc46e1be8df1029e39ba00bfa3941ee1ae3be7c8 |
| Ordinary | zhr_tn03c_test_a35a3a8b64f6b948451362fc566a6621 | a426cb77392d36f44d34fe6bc868306e873e15d1dd449e63faae5f65632eb5cc |
| Counter | zhr_tn03b_test_cb11f15d7ac5abca8b22300edf8bac1f | 1de31832eb1eccb827286f0a2e11cc99e317ce2508bbbec7f58cfe245a64795a |

Both the namespace and artifact are synthetic/private; artifacts are ignored and
not included as fixture dumps. All three owned databases were removed, and all
three unrelated-inventory checks matched. Deployment fingerprint:

`58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d`.

Final revision harness SHA-256: `2ab80a9c8642887454f01384e3de538633c1e43441171af7cf6ae946d50a90cc`.

| Flow (five samples, concurrency 1) | Posting median / observed upper ms | Replay median / observed upper ms |
| --- | --- | --- |
| REVERSE_CASH_IN | 70.33 / 91.25 | 16.53 / 22.02 |
| CORRECT_CASH_IN | 119.21 / 130.61 | 16.71 / 25.77 |
| REVERSE_CASH_OUT | 77.86 / 88.54 | 23.87 / 35.78 |
| CORRECT_CASH_OUT | 153.17 / 188.13 | 27.00 / 31.30 |

Concurrency diagnostics: one batch sample per scope/state, concurrency 2; median
and observed upper are the same single captured duration, not percentiles.

| Scope | Existing counters | Batch elapsed ms |
| --- | --- | --- |
| CI-same-reversals | False | 111.05 |
| CI-same-reversals | True | 190.37 |
| CI-same-corrections | False | 238.37 |
| CI-same-corrections | True | 259.56 |
| CI-ordinary-correction | False | 178.04 |
| CI-ordinary-correction | True | 179.58 |
| CO-same-reversals | False | 280.07 |
| CO-same-reversals | True | 211.81 |
| CO-same-corrections | False | 364.06 |
| CO-same-corrections | True | 240.13 |
| CO-ordinary-correction | False | 161.79 |
| CO-ordinary-correction | True | 131.10 |

| Near-bound diagnostic (one sample, concurrency 1) | Committed corrections before rejection | Whole diagnostic elapsed ms |
| --- | --- | --- |
| CI-chain-boundary | 62 | 19346.94 |
| CO-chain-boundary | 31 | 53530.11 |

CI 62 is a result of this fixture and current read budgets, not a new universal
business limit; its rejected next operation remains the existing generic internal
error. CO 31 corrections produce a 63-record component; the next correction conflicts
with REVISION_LIMIT_EXCEEDED and a terminal reversal completes 64 records.

The counter evidence preserves its original failed-unbounded-query top-level
acceptance separately from the successful A03 remediation and repository acceptance.
The unchanged 172-case suite reruns all stages; it does not reclassify the original
query as accepted. Final repository.acceptance is READY_FOR_TN03C_REVIEW_ONLY.


Observations are local synthetic samples, not production performance acceptance,
p95/p99 or natural failover evidence. No equivalent matched baseline-writer timing
was collected, so no speedup/slowdown claim is made. Near-bound chain elapsed time
includes the whole bounded diagnostic, not a per-operation percentile.

## Protected hashes and final scope

507 of the 518 entry tracked files remain byte-identical; the 11 exceptions are
listed above. Of the 20 initial pending files, 19 remain byte-identical. Only the
ordinary integration compatibility assertion block changes, as explained above.
All eight TN-03B/earlier pending files and all ordinary runtime implementations
remain byte-identical. No staging or commit has occurred.

Entry tracked SHA-256 manifest digest (JSON sorted keys, compact separators):
`8467792d5ebeae5ffcbf8738c9613237512f273b4b1573d9d064641ca88a2a0f`.

Complete 20-file entry pending inventory and captured hashes:

| Entry pending path | SHA-256 at entry |
| --- | --- |
| apps/api/integration/transaction-number-ordinary-writers.integration.mjs | c389cd0b38252aba2817ccd6e4623836ca6a1372f8170399a970e220e5ef7604 |
| apps/api/integration/transaction-number-standardization.integration.mjs | 188ef245cf149eedc2a80d8e0abf0b28d0007b233e99b91531fa36dcd0744f26 |
| apps/api/scripts/transaction-number-counters.mjs | 0ab0d28c18b1a78362bb38e3f89f44773e17946f921fd4b983392168b87c3f34 |
| apps/api/src/modules/transactions/allocation-reallocation-posting-service.js | 697c124514904a9a6f2134809e7c15aa295cd9cc6c97fbcb79410284e7a7c75b |
| apps/api/src/modules/transactions/book-transfer-posting-service.js | b6ecea498d2d9895db33d617a31bc423a10585dc89ead3452f00f5b7f2ab5541 |
| apps/api/src/modules/transactions/cash-in-posting-service.js | 65d3ecf295c9ac8f7e21a41a66a3ea6bcd1940153deaf2bf460d402ad8c1d49f |
| apps/api/src/modules/transactions/cash-out-posting-service.js | b5dfaa5bd3bdeb7098b32e1f59f8b490834003dddcb722ed5899368836751d63 |
| apps/api/src/modules/transactions/financial-posting-routes.js | 5fc76079045168466897483db47816ae55f82137ec09e100a8b03366469555f6 |
| apps/api/src/modules/transactions/financial-transaction-repository.js | c8a1d986d2664d3efc42daec91664625894b4cc82687e64f75e3fe69db77d7aa |
| apps/api/src/modules/transactions/transaction-number-http-contract.js | eb27eb1c196f31df68513d753bd4b37d6adb0af28ecdc4e462cac24f002ea662 |
| apps/api/src/modules/transactions/transaction-number-repository.js | 2059ce24d5576cb83223b36f00740a7fe4fff92158e6643ca80d875d02f19157 |
| apps/api/src/modules/transactions/transaction-routes.js | 71ece9daae2be9f81b28b3e4bff1b9717f34421575bcfe2b9d2a25cb2c7696a5 |
| apps/api/test/transaction-number-http-contract.test.js | 3c058234de021fa7befd1dc01865d95f13f499c701ca76d0ed3a32a0ffa73cde |
| apps/api/test/transaction-number-ordinary-writers.test.js | b9bdaf584b8c310fd625415d583a2f920100fcd45156f99cac3f6760fe1c7608 |
| apps/api/test/transaction-number-repository.test.js | 519745820047b3e50e4fa3bd9640e3bf716cd329b267fb4ba248b9da9993b0fc |
| docs/design/transaction-number-standardization.md | 5075245804e31a5933449918c2e7dcc0b17b975292b610100335164fa688daa3 |
| docs/testing/transaction-number-counter-integration.md | fd15639f0ee82b84c28f1de845f1b101cbdf200ce77759e4d8cd06c362e9ce3f |
| docs/testing/transaction-number-ordinary-writer-integration.md | ff4a6afddfcb096a3e421e4f582c1f00a6935955e6ed8ad167b304563e6fc303 |
| packages/contracts/src/transaction-number.js | 1f4faf2dc90688c013e66dd23311508461cc360ebbf295a2ab89d67b949dd8b8 |
| packages/contracts/test/transaction-number.test.js | 4e63d0ca1d97a324b3057ec7c31cb92133bebfab80299b80967ac2f3313c9c03 |

A01 and transitional test hashes (original / updated):

| Path | Original SHA-256 | Updated SHA-256 |
| --- | --- | --- |
| apps/api/integration/cash-in-revision-posting.integration.mjs | 879e33f2ce398db82122d4ff7ec24623c8f1ea119f066ea760482abd5df289ec | 69c687a86b435bef6918edd495bda0c395a7c6686bb3c55f4d3d53a773bfeee4 |
| apps/api/integration/cash-out-revision-posting.integration.mjs | 45f7f3adec00a46ea557b949259e3618d8a32df1ee421382e108a09fa4c9551f | 39b95624da63c052d3483f256adb1237709c8af6efe00b72dddb1d493d0d998a |
| apps/api/integration/transaction-number-ordinary-writers.integration.mjs | c389cd0b38252aba2817ccd6e4623836ca6a1372f8170399a970e220e5ef7604 | a09a93bef90c9afd9f07bb845c2666dbf198db81444f4334e4c9f92562d9fccd |

The final inventory remains unstaged on the unchanged main baseline. Cumulative
pending scope includes earlier approved phases; TN-03D does not claim ownership
of all earlier changes. Final line statistics are reported with Git inventory.


## Remaining release gates

1. TN-04 Book Transfer dual-format parser and full frontend dual-format compatibility.
2. TN-04 numbering errors/same-key recovery: exhaustion/NOT_READY/BUSY do not prove
   an earlier uncertain operation rolled back. Capability/preview does not guarantee
   numbering availability. No new automatic key/retry.
3. TN-05 full functional/financial/visual acceptance; no TN-03D browser claim.
4. TN-06 read-only transition-day namespace assessment under A03. Dense legacy
   candidates can block issuance; no budget increase, fallback or repair.
5. Explicit counter collection preparation with the approved exact-database/TTY
   operator tool; administrative DDL exclusion while writers run.
6. Separate deployment approval and a release-specific backup/restore decision;
   previous FEATURE-001/002 waivers do not automatically cover this release.
7. Production performance, natural failover/crash durability and existing CI generic
   chain-limit error backlog remain outstanding. Broad standalone legacy harness
   adaptation/acceptance remains explicitly unexecuted here.

Final recommendation: **READY for TN-04 review only** after the completed checks above. No TN-04 implementation,
commit, push, deployment, production access or writer activation is authorized here.


Final Git scope: TN-03D: 15 paths, +1119/-31; cumulative: 34 pending paths, +5668/-62; 18 modified/16 untracked; nothing staged.
