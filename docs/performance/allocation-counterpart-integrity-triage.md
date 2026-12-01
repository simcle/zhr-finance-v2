# Allocation counterpart-parent integrity triage — Phase 6D.2B3.1

Historical triage baseline: `main`, `a6ae92f3fd13de2c4fdc18cf3f2e6c17f2eb2516`, initially clean. The observations and counts below describe B3.1 before its correction. **B3.2 update: the immediate-parent defect is fixed in the current read-side implementation and verified in isolated correctness tests; no production deployment or financial repair was performed.** See [B3.2 implementation and verification](allocation-movement-integrity-optimization.md) for corrected behavior and separate optimization evidence. Historical buggy-success observations below are retained for provenance, not as the current contract.

The reproduced defect is a missing **current hierarchy-parent validation**, not a mismatched financial parent transaction. A Reallocation counterpart LEAF with a well-formed but unresolved `parentId` is accepted when reporting the other LEAF. Both JSON and CSV succeed, although selecting the corrupt LEAF itself and requesting the global Allocation Balance report fail. The reproduced monetary totals and ledger transitions remain correct; no financial loss, incorrect balances or exploit through a supported write API was demonstrated.

Severity assessment: **Medium — financial-report integrity and inconsistent availability**, with high implementation priority and a correctness gate before B3.2 production optimization. Corrupt persisted metadata is a prerequisite; the affected routes remain authenticated ADMIN/FINANCE reads. A successful report cannot be treated as evidence that the counterpart hierarchy relationship is valid. Neither numerical equivalence nor the absence of observed financial loss makes this harmless.

## Reproduction, isolation and evidence

A read-only preflight verified the existing test replica set fingerprint `58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d` and MongoDB 8.0.34 before fixture creation. Each scenario uses a previously nonexistent owned database, an exclusive local reservation, and at most 25 synthetic documents. No existing database is adopted, reset or dropped. No `ensureIndexes`/`createIndex` call is made; new collections have MongoDB's implicit `_id_` indexes only. No posting endpoint/service is invoked.

Reproduction code:

- [Minimal fixtures and explicit current/expected outcomes](../../apps/api/integration-support/allocation-counterpart-triage-fixtures.mjs).
- [Real MongoDB JSON/CSV reproduction and snapshot checks](../../apps/api/integration/allocation-counterpart-integrity-triage.integration.mjs).
- [Pure fixture/validator tests](../../apps/api/test/allocation-counterpart-triage.test.js).

With the same explicit private test deployment configuration/URI gates documented in the B2 comparison, provide a **fresh** owned `ZHR_BENCH_DATABASE` and matching `ZHR_BENCH_WRITE_APPROVAL`, then run:

```sh
export NODE_ENV=test
export ZHR_TRIAGE_OPT_IN=RUN_ISOLATED_COUNTERPART_TRIAGE
node --test apps/api/integration/allocation-counterpart-integrity-triage.integration.mjs
```

`ZHR_BENCH_CONFIG` must be an absolute, owned, nonsymlink, mode-0600 configuration with the independently pinned test deployment fingerprint. `ZHR_BENCH_URI` must be explicit; there is no application `.env` fallback. Application MongoDB environment overrides and `NODE_OPTIONS` are rejected by the reused safety preflight. The new namespace must match `zhr_p6d2b1_bench_<32hex>`; child database names are checked against MongoDB's length limit before writes. The reused prefix is an isolation format, not a performance workload. Default `npm test` runs the pure tests and never runs the opt-in database reproduction.

Final retained evidence: `infra/m033b/.local/zhr_p6d2b1_bench_cb057302983a8b95cb23e3ea4690930b/triage-results.json` (owned, ignored, mode 0600). It records source hashes, exact statuses, sanitized errors, response hashes, totals, row counts, lookup cardinalities, unchanged fingerprints and snapshot-marker observations. It contains no credentials, JWTs, CSV bodies or database dumps. The evidence digest is recorded below after final checks.

The first attempt completed 29 scenario checks but its snapshot probe used a database name exceeding 63 bytes: 29 PASS / 2 FAIL including the failed parent test. It stopped without database deletion or repair. The suffix was shortened and a pre-write name-length assertion added. A fresh full retry passed. A further fresh run verified consistent historical timestamps/request hashes in the final fixture version. Prior attempts and their owned reservations remain untouched; they are not counted as final acceptance. No heavy performance matrix was run.

## Smallest fixture relationships

The essential movement-reader reproduction has **three allocation nodes, two parent transactions and three Allocation Ledger entries**. Six supporting current-balance/control/physical records make the complete fixture 14 documents. These are minimal read-side fixtures, not a full application/policy-history restoration. The Cash In parent retains policy ID/version fields; no policy documents are queried, created, activated or recalculated, and no historical entitlement claim is made.

| Record | Synthetic identity / relationship | Values |
|---|---|---|
| GROUP G | `000000000000000000000001`, parent null | ACTIVE GROUP |
| Source LEAF A | `000000000000000000000002`, parent G | ACTIVE LEAF |
| Counterpart LEAF B | `000000000000000000000003`, parent G in valid control | ACTIVE LEAF |
| Cash In parent | `000000000000000000000014`, Physical Account `00000000000000000000000a` | POSTED, amount 100, Nov 1 |
| Cash In LEAF credit | `000000000000000000000065`, transaction `...0014`, owner A | IN 100, entry 1, sequence 1, balance 0 → 100 |
| Reallocation parent | `000000000000000000000015` | POSTED, source A, destination B, amount 40, Nov 2 |
| Reallocation source entry | `000000000000000000000066`, transaction `...0015`, owner A | OUT 40, entry 1, sequence 2, balance 100 → 60 |
| Reallocation counterpart entry | `000000000000000000000067`, transaction `...0015`, owner B | IN 40, entry 2, sequence 1, balance 0 → 40 |
| LEAF guards | A / B | 60 at sequence 2 / 40 at sequence 1 |
| Physical account/guard/ledger | One account; Cash In physical credit only | Balance 100; no Reallocation physical movement |
| Hierarchy control | GLOBAL | revision 1, fenceVersion 1 |

The gap fixture changes **only B's `parentId`** to `0000000000000000000003e7` (ObjectId 999); no node with that ID exists. There is no discrepancy in the Reallocation parent ID, transaction type, source/destination owner IDs, directions, entry numbers, amounts or local balance transitions. The broken relationship is `B.parentId → missing GROUP`, not `ledger.transactionId → financial_transaction`.

Observed A report: Cash In 100, Reallocation OUT 40, net external allocation 100, net allocation movement 60, two rows. The counterpart ID is B. Its missing parent is not exposed or rejected. Unique LEAF guards sum to 100 and physical balance is 100. Changing metadata does not change these amounts.

## Exact root cause and current versus corrected behavior

1. [Selected-target validation](../../apps/api/src/modules/reports/allocation-movement-read-repository.js#L150) resolves A, normalizes its LEAF shape, fetches A's actual parent, requires a recognized-status GROUP, normalizes that GROUP's shape, and checks that A has no children.
2. The [history pipeline](../../apps/api/src/modules/reports/allocation-movement-read-repository.js#L40) discovers each selected ledger's parent transaction, related ledger entries and Reallocation owner metadata.
3. The [owner-validation loop](../../apps/api/src/modules/reports/allocation-movement-read-repository.js#L167) requires exactly two metadata owners, resolves each by the transaction's source/destination ID, and calls `validateAllocationMovementLeaf`.
4. That [shape validator](../../apps/api/src/modules/reports/allocation-movement-read-repository.js#L74) calls `normalizeCreateAllocationNode`, which requires a non-null ObjectId parent for a LEAF. It does **not** query whether that parent exists or is a GROUP. No subsequent counterpart-parent lookup closes this gap.
5. Amount/ledger validation completes successfully, and filtering/serialization returns a valid-looking report. Switching the selected target to B executes step 1 for B and correctly rejects its absent parent.

| Scenario | Current real MongoDB JSON / CSV | Proposed corrected JSON / CSV |
|---|---|---|
| Valid A → B | 200 / 200 | 200 / 200 |
| B references unknown parent | 200 / 200 | 500 / 500 |
| B references a LEAF parent (independent C) | 200 / 200 | 500 / 500 |
| B references a GROUP with invalid status | 200 / 200 | 500 / 500 |
| B has null parent / missing B metadata / missing counterpart ledger | 500 / 500 | Preserve rejection |
| A's selected parent missing | 500 / 500 | Preserve rejection |
| B or valid parent is INACTIVE / ARCHIVED | 200 / 200 | Preserve read eligibility |
| Unknown B parent on historical October Reallocation; November selected | 200 / 200, empty November | 500 / 500 |
| Unknown B parent on Reallocation outside first JSON page | 200 / 200 | 500 / 500 |
| Wrong counterpart amount outside month or page | 500 / 500 | Preserve rejection |
| Invalid parent on an unrelated LEAF not involved in selected history | 200 / 200 | Preserve local scope; global Allocation Balance still validates globally |

Expected corrected error contracts are **JSON `ALLOCATION_MOVEMENT_DATA_INVALID` / HTTP 500** and **CSV `EXPORT_DATA_INVALID` / HTTP 500**, with no downloadable partial CSV. The [existing export error mapper](../../apps/api/src/modules/reports/report-export-routes.js#L12) deliberately maps reader corruption to the export-specific code. This refines the B2 gap note's generic error-path description; do not change public contracts to make CSV use the JSON code.

## Required financial invariants versus unsupported assumptions

| Invariant | Established implementation and observed behavior |
|---|---|
| Distinct source/destination ObjectIds, positive safe integer Rupiah | [Reallocation command](../../apps/api/src/modules/transactions/allocation-reallocation-posting-domain.js#L145); wrong owners and malformed source arrays rejected by report tests |
| Same financial parent identity and type | Report `validateLedger` checks transaction ID/type; missing/orphan parent and unsupported type reject |
| Exactly two Reallocation movements | [Posting plan](../../apps/api/src/modules/transactions/allocation-reallocation-posting-domain.js#L255): source OUT entry 1; destination IN entry 2; same transaction and amount |
| Counterpart ownership, direction, entry number, amount | [Classifier](../../apps/api/src/modules/reports/allocation-movement-read-repository.js#L92) checks both sides; wrong source, destination, owner, direction, amount, missing/duplicate counterpart all rejected |
| Safe sequence and local balance transition | [Movement domain](../../apps/api/src/modules/allocations/allocation-balance-domain.js#L222) reused by report for each row; invalid before/after transition rejects |
| Continuous complete per-LEAF sequence and guard equality | [Ledger reconciliation](../../apps/api/src/modules/allocations/allocation-ledger-repository.js#L230) checks complete sequence continuity from zero and final guard; this is stronger than the report's local row validation |
| Current parent existence and GROUP eligibility | Selected-target reader and global hierarchy assembly enforce it; counterpart loop omits resolution of that parent |
| Historical Cash In credit | Report uses persisted selected-LEAF ledger amount, not current policy or full parent Cash In amount |
| No physical movement for Reallocation | Posting plan/service touches allocation sides only; fixture and other reporting controls preserve that distinction |

An additional boundary was verified deliberately: changing B's counterpart sequence from 1 to 5 while retaining a locally valid 0 → 40 transition still yields successful movement JSON/CSV, while per-LEAF reconciliation rejects the sequence/guard gap. Do **not** describe movement reporting as full ledger-chain reconciliation. This is separate from the parent-resolution defect and is not silently included in the proposed minimal correction.

The report validates selected-LEAF history before applying period/cutoff/page presentation filters. The monthly parent-side mandatory-entry probe has a narrower monthly scope; it is not a complete global history audit. Neither reporting nor per-LEAF reconciliation establishes historical policy entitlement, full unrelated hierarchy integrity, or the historical hierarchy at posting time.

## Impact assessment

| Path | Evidence / impact |
|---|---|
| `GET /api/v1/reports/allocation-movements` | Reproduced 200 from A with invalid B parent; 500 when B itself is selected. Successful response hides invalid counterpart relationship; no incorrect monetary totals demonstrated. |
| `GET /api/v1/reports/allocation-movements/export.csv` | Reproduced same success/failure as JSON. [readForExport](../../apps/api/src/modules/reports/allocation-movement-read-repository.js#L149) shares `read`; encoding does not validate hierarchy relationships. |
| `GET /api/v1/reports/allocations` and `/export.csv` | Reproduced rejection: `ALLOCATION_REPORT_DATA_INVALID` / `EXPORT_DATA_INVALID`. Global [assembly](../../apps/api/src/modules/reports/allocation-report-read-repository.js#L20) and [listHierarchy](../../apps/api/src/modules/allocations/allocation-repository.js#L268) detect the missing parent. Affected by invalid input availability, but this gap does not bypass their checks. |
| Cash Flow, Account Balance, Account Movement | Real JSON control requests succeed and retain Cash In/account values of 100. These sources do not promise to validate Allocation hierarchy. No numerical impact from the metadata-only corruption observed. Their CSV paths share their respective readers; CSV controls for these three paths were not newly repeated in this triage. |
| Dashboard / allocation balance previews / hierarchy reads | Source inspection: paths using full `listHierarchy` reject invalid parent links; no new endpoint-level reproduction or exact error-code claim made for these paths. |
| Transaction History / Transaction Detail ledger reads | Source inspection: transaction/ledger serializers do not resolve counterpart hierarchy parents; they are read-only historical views, not this integrity validator. No live endpoint reproduction performed here. |
| Per-LEAF historical reconciliation | Destination reconciliation was exercised directly and passed in the parent-gap case. The source chain is arithmetically continuous in the fixture; source reconciliation was not separately invoked. It reads ledger/guard, not hierarchy. No dedicated global two-sided Reallocation reconciliation service was identified. |
| Posting / replay | Source-only assessment, no posting called: atomic service creates parent and two sides in one primary snapshot transaction, with hierarchy fence, ACTIVE LEAF, safe arithmetic/guard updates and append validation. Replay checks request hash. None is changed here. |

A corrupted hierarchy can therefore produce inconsistent availability between related reports and can escape expected read-side fail-closed behavior. It does not change the selected ledger identity, direction or amount in the reproduced case, and it is not evidence of a posting loss or balance mutation.

## Read-side versus financial-domain classification

**Recommend Option 1: a Reporting read-side validation correction.** Resolve each Reallocation owner's current immediate parent in the **same response snapshot**, require its existence, exact ObjectId match, GROUP kind, recognized current status and valid normalized GROUP shape, and preserve non-ACTIVE read eligibility. Reuse the already validated selected parent when applicable. Route both JSON and CSV through the same corrected reader and existing error mappings. Keep the related-ledger and metadata pipelines unchanged in that correctness change.

Validate the selected and counterpart owner metadata and each resolved parent before using them: require strict identities and unambiguous matches, and reject malformed or duplicate metadata rather than silently filtering or dropping it. Preserve valid financial totals and existing public DTO fields; no new public properties are needed. These are requirements for the future correction, not behavior implemented by this triage commit.

This is sufficient to close the reproduced missing/wrong-kind/invalid-status immediate-parent defect without changing posted values, balances, posting payloads, policy calculations, storage or DTOs. It is not a proposal for a global hierarchy audit on every movement request or for validating all ancestors/cycles. Existing selected-parent behavior is also local to the immediate edge; stronger ancestry guarantees require a separately defined contract.

Option 2 (changing shared financial invariants or reconciliation) is unnecessary for this immediate read-side fix and would change other callers' guarantees. Option 3 (posting/storage changes) is not established as necessary by this reproduction. The normal [create path](../../apps/api/src/modules/allocations/allocation-repository.js#L154) validates an ACTIVE GROUP parent, and [metadata updates](../../apps/api/src/modules/allocations/allocation-domain.js#L147) allow name/description, not reparenting. No supported hierarchy mutation was shown to create this defect.

There is nevertheless a source-level dependency worth recording: `AllocationBalanceGuardRepository.applyMovement` loads the LEAF and guard, and `assertPostingNode` checks LEAF identity/kind/ACTIVE status, not the parent's existence. The hierarchy fence synchronizes a revision; it is not a global hierarchy validation scan. Posting or replay safety on a database already externally corrupted is **not verified by this triage**. Any stronger posting, repair, reconciliation or storage protection is a separate financial-domain task requiring explicit scope and tests; do not infer it from successful read-side triage.

## Metadata equality-lookup interaction

The [B2 test-only rewrite](../../apps/api/benchmark/candidate-experiments.mjs#L26) replaces the owner metadata membership lookup with two type-gated `_id` equality joins and set union. It does not resolve hierarchy parents. It does not change parent-transaction discovery, related ledger selection, amount/direction validation, or mandatory-entry probes.

All 29 triage scenarios produced identical public JSON/CSV outcomes under the original and test-only rewritten lookup. Normal and unknown-parent Reallocation metadata cardinalities were 2/2 (original/rewrite). **A malformed source array produced metadata cardinality 1/2**, because equality joins match array elements while the original membership predicate sees a nested array; both public readers still rejected it through strict owner-ID validation. Thus public failure equivalence is proven for this case, but raw query cardinality equivalence for arbitrary corrupt BSON is false. Do not claim otherwise.

Missing metadata and duplicate counterpart ledgers remain rejected in the measured scenarios. `_id` uniqueness prevents duplicate metadata documents with the same `_id`; set union changes unordered nested array order, not valid public movement ordering. Null/missing/object/string owner forms, same-owner cases and unknown transaction types need explicit production-rewrite regression coverage; B2 provides some additional cases, but these were not exhaustively rerun here. The parent-validation correction must be accepted independently before the performance rewrite, with both lookups then retested against corrected fail-closed expectations.

## Required B3 regression strategy

| Case | Required corrected acceptance |
|---|---|
| 1. Valid Reallocation counterpart | Both sides and amounts unchanged; JSON/CSV agree. |
| 2. Missing counterpart metadata or ledger | Existing invalid-data failure; no partial CSV. |
| 3. Incorrect parent reference | Absent parent, LEAF parent, invalid GROUP status/shape reject for either owner; shared valid parent and different valid parents work. |
| 4–5. Incorrect source / destination | Ledger ownership matches actual parent transaction, distinct ObjectIds; preserve rejection. |
| 6. Incorrect direction | Source OUT / entry 1 and destination IN / entry 2; preserve rejection. |
| 7. Incorrect amount | Both equal parent amount and conserve; safe integer/overflow behavior preserved. |
| 8. Duplicate counterpart | Third related entry or duplicate owner rejected, including otherwise distinct unique keys. |
| 9. Orphan financial parent | Selected historical ledger without exactly one financial parent rejected. |
| 10. Invalid parent transaction type | Unsupported type / ledger type mismatch rejected; no Book Transfer allocation movements introduced. |
| 11. Outside month/cutoff | Corrupt counterpart parent in selected-LEAF historical envelopes must fail before presentation filters. |
| 12. Outside page | Limit/cursor cannot hide a bad counterpart in selected history; monthly totals remain complete. |
| 13. JSON/CSV equivalence | Same valid financial scope, consistent failure, existing distinct error codes, no file/disposition on failure. |
| 14. Valid historical records | INACTIVE/ARCHIVED LEAFs and valid non-ACTIVE GROUP parents remain readable; metadata remains current. No policy recalculation. |
| 15. Snapshot | Actual snapshot read concern; added parent reads share transaction/session and export timeout/cancellation context. No independent lookup outside snapshot; no cross-request snapshot claim. |
| 16. Read-only | No writes/index changes; unchanged records/catalog/index fingerprints, closed sessions/cursors, released export slots. |
| Rewrite-specific | Valid cardinality/order, same-owner dedup, missing/null/string/object/array references, duplicate relationships and public fail-closed outcomes under both pipelines. |

Tests in this triage explicitly assert **current observed behavior**, including known-bad successes, so the suite passes without pretending the production defect is fixed. When implementing the correction, replace those observed-success expectations with fail-closed assertions after separately retaining the pre-fix evidence. Do not merely keep a passing observed-success test as the regression for the fix.

## B3 implementation order and remaining uncertainties

1. **B3.2 correctness first:** approve the immediate-parent validation scope and implement only that read-side correction; preserve all public contracts, current-status eligibility, historical scope, monetary computations and error mappings. Carry CSV context input accounting, cancellation/timeouts and same-snapshot options through any added parent reads. Avoid an unbounded global metadata materialization or a cross-request cache.
2. Run the corrected regression cases above against real isolated MongoDB, both target directions, JSON/CSV, historical/page boundaries, RBAC and cleanup. Keep per-row versus full-chain reconciliation guarantees explicit. Obtain functional acceptance independently of performance.
3. Implement the metadata equality rewrite separately. Re-run corruption/cardinality equivalence against the corrected validator, bounded explain/memory measurements, exports and full regression. B2 performance acceptance alone does not close this integrity gate.
4. Keep any full-ancestry, sequence-chain, existing-corrupt-data posting, repair or policy-entitlement audit separate. No financial-domain expansion, production index rollout or record repair is authorized here.

B3.2 has **no unresolved reproduction/environment blocker**. Its prerequisite is review of this exact read-side contract and acceptance tests. Remaining unverified matters include real-data prevalence (no real data accessed), how historical or external corruption might arise, posting behavior on already corrupted storage, full ancestor-chain correctness, and exhaustive malformed-BSON rewrite equivalence. No production performance/capacity acceptance is implied.

## Verification and Git scope

Final results (suite counts include the parent Node test where applicable; overlapping focused suites are not additive):

| Check | PASS | FAIL |
|---|---:|---:|
| Pure triage fixture/current-validator tests | 5 | 0 |
| Real MongoDB triage: 29 scenarios + snapshot probe + wrapper | 31 | 0 |
| Existing Allocation Movement MongoDB integration | 57 | 0 |
| Existing Allocation Balance MongoDB integration | 35 | 0 |
| Allocation Movement source tests | 99 | 0 |
| Allocation Balance Reporting source tests | 68 | 0 |
| Combined focused source suite, including 5 triage tests | 172 | 0 |
| Export tests | 119 | 0 |
| API regression | 2,487 | 0 |
| Workspace regression | 4,069 | 0 |

API/web/contracts builds PASS. Final syntax, source/evidence digest and whitespace results are recorded below. No dependency installation, real financial database access, posting, ledger repair, balance update, application hierarchy/policy mutation, production index provisioning or production query rewrite was performed. Synthetic corruption was constructed in memory before one-time insertion into new owned test databases; the snapshot concurrency probe wrote only a nonfinancial marker. Existing integration suites made their normal bounded synthetic fixture changes inside their independently verified disposable databases.

Only four new triage/test/documentation files are intended. Existing application, benchmark and dependency files remain unchanged. At triage verification, before the separately authorized final commit, the branch was `main` at the baseline with nothing staged, committed or pushed.

Final evidence SHA-256: `57013a1bc7c69750065831f3ac4179394531dc575ba68da55b2ee30e1eb9a114`. Final syntax checks PASS for all three new JavaScript modules. Tracked and all four new-file whitespace checks PASS. Final evidence source hashes match the tested files; all 29 case fingerprints are unchanged across original/rewrite read phases. No credentials, response bodies or database dumps are included in the documentation/evidence. Production source, existing benchmark modules, dependency manifests and lockfile are unchanged. Git recorded at triage verification: `main` at the baseline, zero modified tracked files, four untracked triage files, nothing staged.
