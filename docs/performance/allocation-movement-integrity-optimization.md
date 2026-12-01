# Allocation Movement integrity and metadata optimization — B3.2

Baseline: `main`, `7ce30ff9df922be7f746b67d360a8a1a51b1ae6d`, initially clean. Backend-only implementation; no stage, commit, push, deployment or financial repair.

## Stage 1 — correctness acceptance

**DEFECT FIXED in the read-side implementation; isolated correctness verification PASS.** This statement covers the confirmed immediate-parent defect, not full hierarchy ancestry or complete ledger-chain reconciliation.

Before production edits, the accepted triage harness reproduced source-side JSON/CSV HTTP 200 for a counterpart with a well-formed but nonexistent parent, while financial parent/ledger identity, directions and amounts remained valid. Baseline reproduction passed 31 Node tests (29 scenarios, snapshot probe, parent wrapper); its production source hash matches the repository baseline. Historical evidence is retained in `infra/m033b/.local/zhr_p6d2b1_bench_b33987ae132537e50f85c2f050bfe88a/triage-results.json`.

The Stage 1 source retained the original correlated owner join. Immediate-parent validation was added and verified before implementing equality joins: 114 focused tests and 42 real-Mongo tests passed. The retained Stage 1 source hash and evidence digest are in the companion results JSON. Stage 1 evidence: `infra/m033b/.local/zhr_p6d2b1_bench_ede4901af97a653407d1f8d3db60ac8a/triage-results.json`.

### Exact correction

Only `apps/api/src/modules/reports/allocation-movement-read-repository.js` changes production behavior:

- Selected and counterpart owner metadata must be valid LEAFs with strict ObjectIds and valid domain shapes/statuses.
- Their referenced immediate parents must exist, match the exact reference, be GROUPs, have recognized current statuses and valid normalized GROUP shapes.
- The selected parent's validated document and at most one last different parent are retained only inside this transaction callback. A different uncached counterpart parent is read with the same primary snapshot session, `maxTimeMS`, projection and CSV cancellation/input-budget context. This constant-size reuse resets on callback retry; no cross-request or growing metadata cache was added. Invalid parent shape is rejected before accounting the validated parent against the CSV input budget.
- ACTIVE, INACTIVE and ARCHIVED owners/parents remain readable. Posting-time ACTIVE-only eligibility was not imported into Reporting.
- Null/malformed metadata, ambiguous owner cardinality, invalid owner identities and duplicate logical owner matches fail closed. No financial values are repaired, rounded, replaced or recalculated.

Historical validation remains before month/cutoff/page presentation filtering. Missing financial parents, incorrect owners/types/directions/entry numbers/amounts, missing/duplicate ledger sides and invalid local transitions retain their prior rejection. The monetary accumulation, six metrics, ordering, cursor contract and successful public serializers are unchanged.

### Current errors

| Corruption | Before correction | Corrected contract |
|---|---|---|
| Counterpart parent nonexistent, wrong-kind or invalid status | Source JSON/CSV could return 200 | JSON 500 `ALLOCATION_MOVEMENT_DATA_INVALID`; CSV 500 `EXPORT_DATA_INVALID` |
| Missing/null/malformed parent reference, owner or required metadata | Existing rejection or incomplete shape handling | Same sanitized invalid-data paths |
| Missing/incorrect/duplicate ledger counterpart, invalid parent transaction | Existing rejection | Preserved |
| Valid shared/different GROUP parent, including non-ACTIVE metadata | Valid read | Preserved |

CSV errors produce no attachment or partial successful CSV. No JSON DTO property or CSV column was added. CSV export adapters and error mappers are unchanged.

## Stage 2 — query design and equivalence

The production owner metadata join now uses two type-gated `localField`/`foreignField` equality lookups on existing `allocations._id_`, for source and destination. Each join retains at most two matches: enough to expose ambiguity while bounding malformed-array expansion. The arrays are concatenated, **not deduplicated**, and temporary fields are removed before the existing envelope projection. Strict scalar/distinct owner-ID validation and exact two-owner cardinality are enforced before consuming metadata. Related-ledger, financial-parent and mandatory-entry pipelines are unchanged.

This refines the B2 candidate's set union: valid distinct scalar owners yield identical metadata; duplicates remain visible instead of being silently removed. BSON array/null/object/string/missing owners cannot be converted into valid scalar IDs or a valid empty result. Raw malformed-array cardinality differs between correlated and equality joins, but both corrected readers reject it with the required public errors.

The integration facade compares the **corrected correlated pipeline** with the **corrected optimized pipeline**. `correlatedMetadata` restores only the previous owner join; an offline structural check proved it exactly reconstructs the retained Stage 1 pipeline. Both profiles use the current corrected validator. No comparison uses the old buggy validator as the performance baseline.

Final MongoDB equivalence: 43 PASS / 0 FAIL (41 scenarios, snapshot probe, wrapper). It verifies identical valid JSON/CSV bytes/semantics, owner/parent eligibility, counters, selected metadata, counterparty IDs, chronological ordering, month/page behavior and identical corruption rejection. Missing and malformed references, wrong kind/status/shape, source/destination errors, incorrect direction/amount, duplicate/missing counterparts, orphan/unsupported parents, same-owner transactions, and malformed array/null/object/string/missing source IDs are covered. Unit tests inject duplicate/null metadata envelopes that real `_id_` uniqueness cannot store, and verify rejection rather than row dropping.

Valid counterexamples include shared and different GROUP parents, all three metadata statuses, valid historical records and a valid first page preceding an older Reallocation. The old known-bad HTTP 200 expectations are replaced by 500 expectations; `observedBeforeFix` keeps the reproduction history without preserving it as a contract.

## Snapshot and read-only evidence

All corrected JSON/CSV response reads are monitored for explicit `readConcern: snapshot`, common session/transaction identity and read-only command allowlists. A separate synthetic marker commit is invisible to the earlier snapshot and visible after it; it changes no financial record. Existing Movement/CSV integration suites also exercise actual intervening financial fixture commits, late commits and independent page snapshots.

`cutoffExclusive` remains a postedAt bound, not a commit-visibility token. Separate requests/pages and transaction retries do not provide a repeatable snapshot. `snapshotAt` retains its application observation-time meaning.

Each normal/corrupt triage read phase preserves full data/catalog/index fingerprints across both pipelines, closes tracked sessions/cursors and releases export capacity. Existing Movement, Balance and CSV integration suites pass their read-only checks; no guard initialization, policy creation/activation or index change occurs during report execution. All database writes in verification are controlled synthetic fixture setup or explicitly documented isolated concurrency probes. No production, staging or development financial database is accessed.

## Performance method

Synthetic only: fingerprint-pinned MongoDB 8.0.34, Apple M1/macOS arm64, Node 24.21.0, same isolated server and logical fixture per B/C pair. New owned disposable databases retain only source-declared Profile B indexes in both profiles, including existing unique constraints; no candidate index or production index is added. Index/fixture setup precedes fingerprints and timing. Original B2 evidence remains untouched.

Two bounded workloads: 1,000 accounts/nodes (`core`: 40 monthly transactions, 100 selected-LEAF historical entries, Cash In fanout 2) and 3,000 accounts/nodes (`scale`: 80 monthly transactions, 260 selected-LEAF entries, fanout 20). The 3k workload also changes history/fanout dimensions; cross-size timing is not a pure entity-count scaling experiment. B/C pairs have identical fixtures and filters. No 5k/9k run was performed.

Two fresh API-process rounds reverse order: B/C, then C/B. Each profile gets two target-query warm-ups per round, 100 direct query samples and 100 JSON plus 100 CSV timed responses across the rounds. HTTP initialization is included equally; there is no separate HTTP warm-up. Concurrency is one. Direct time includes snapshot/driver/aggregation consumption and commit, excludes result hashing and separate explain; HTTP includes corrected validation/parent reads and response transport. Separate phase CPU includes instrumentation/hash/explain overhead and is not database CPU. No p99 is justified by these sample counts.

Warning/stop/hard Node RSS policies remain **384/448/512 MiB**, independently for API, driver and fixture generator. Existing host-load, storage, duration, query and export limits are unchanged. MongoDB resident/cache counters are separate coarse shared-server observations. Separate process peaks are not additive simultaneous memory.

Reproduction uses the existing explicit pinned test configuration/URI, fresh owned namespace and matching approval gates, plus:

```sh
export NODE_ENV=test
export ZHR_CANDIDATE_OPT_IN=RUN_ISOLATED_INDEX_COMPARISON
export ZHR_METADATA_CORRECTED_COMPARE=COMPARE_CORRECTED_METADATA
export ZHR_CANDIDATE_ID=metadata
export ZHR_CANDIDATE_WORKLOAD=core # repeat separately with scale and a new namespace
export ZHR_CANDIDATE_SAMPLES=100
export ZHR_CANDIDATE_HTTP_SAMPLES=100
node apps/api/benchmark/candidate-comparison.mjs
```

The extra comparison gate is allowlisted and restricted to the metadata candidate. Benchmark-only facades restore the pre-optimization join for B; C executes the optimized production query. Performance setup runs in a separate process. Generic existing index-maintenance probe records do not feed reports and are outside timing. There is no new-index write-cost claim because both profiles use the same indexes.

The first two successful comparison runs exposed repeated reads of the same different GROUP during validation. A constant-size, callback-local last-parent reuse was then added, with explicit repeated-read and retry-reset unit tests. Both final B/C profiles use that same refinement, so the final paired performance difference isolates the owner-join query. The initial two runs are preserved as preliminary evidence and are not mixed with final samples. Repeating the two bounded comparisons was required by this source change, not to increase sample counts.

<!-- MEASURED_RESULTS -->
## Measured final results

**PERFORMANCE OPTIMIZATION VERIFIED for these isolated synthetic workloads.** This is independent of the correctness gate and is not production certification. Final total: 400 direct query samples and 800 timed HTTP responses. Additional all-five-report JSON/CSV controls and RBAC requests are not latency samples. Preliminary runs are retained separately in the aggregate JSON.

| Entities / workload | Direct B p50 / p95 ms | Direct C p50 / p95 ms | JSON B p50 / p95 ms | JSON C p50 / p95 ms | CSV B p50 / p95 ms | CSV C p50 / p95 ms |
|---|---:|---:|---:|---:|---:|---:|
| 1000 / core | 72.95 / 75.16 | 40.09 / 42.45 | 82.24 / 86.22 | 48.23 / 51.45 | 84.92 / 88.15 | 50.50 / 54.48 |
| 3000 / scale | 407.52 / 412.47 | 96.52 / 98.51 | 424.14 / 431.26 | 107.40 / 111.82 | 432.97 / 439.06 | 112.58 / 118.39 |

Each cell is 100 samples, split 50/50 between rounds. Per-round values are in [aggregate evidence](allocation-metadata-optimization-results.json). p95 is nearest rank; p99 is unavailable.

| Workload | Outer history docs/keys B → C | Metadata docs B → C | Metadata keys B → C | Metadata strategy B → C | Sort bytes B / C | Spills B / C |
|---|---:|---:|---:|---|---:|---:|
| core | 100/100 → 100/100 | 100000 → 20 | 0 → 20 | COLLSCAN → _id_ | 80120 / 154770 | 0 / 0 |
| scale | 260/260 → 260/260 | 780000 → 160 | 0 → 160 | COLLSCAN → _id_ | 212740 / 452340 | 0 / 0 |

Both retain the selected-ledger `uq_allocation_ledger_sequence` input index and related-ledger `uq_allocation_ledger_transaction_entry` lookup. Financial-parent `_id_` lookups remain. Only owner metadata scan work is eliminated. Both retain a blocking joined-parent sort; no spill was observed. The optimized sort estimate increased (at 3k, 212,740 to 452,340 bytes), so the owner-join speedup does not imply reduced server sort memory. Larger-history sort/load acceptance remains outstanding. Aggregation explains exclude separate application parent `findOne` checks; HTTP timing includes them. Type-gated valid Reallocation metadata remains exactly two owner rows; invalid BSON cardinality/rejection is covered by the separate integration matrix.

| Workload | API RSS B/C MiB | Heap used B/C MiB | External B/C MiB | API query CPU ms/op B/C | API HTTP CPU ms/response B/C | Driver / fixture RSS MiB |
|---|---:|---:|---:|---:|---:|---:|
| core | 185.1/185.5 | 65.8/65.7 | 24.8/24.9 | 13.58/10.44 | 15.27/12.98 | 139.1 / 163.2 |
| scale | 243.9/266.0 | 88.1/88.5 | 27.2/34.5 | 32.68/19.08 | 37.19/22.61 | 140.1 / 182.0 |

RSS is the greater sampled Node/OS peak where available, across the whole API job including controls. Heap/external maxima may occur at different instants. CPU is API user+system phase time divided by its operation count, including instrumentation; it is not MongoDB CPU attribution. Memory did not necessarily fall with latency. No Node warning/stop/hard ceiling was crossed, no query timeout or unexpected HTTP error occurred, and all profiles closed sessions/cursors/export slots. Coarse MongoDB observations, winning-plan/lookup summaries, per-round variance, source hashes and evidence digests are in the aggregate. Generic probe timings are not a production write-cost test.

## Final verification and scope

| Check | PASS | FAIL |
|---|---:|---:|
| Corrected pure triage | 5 | 0 |
| Stage 1 focused correctness | 114 | 0 |
| Stage 1 MongoDB gate | 42 | 0 |
| Final MongoDB triage/equivalence | 43 | 0 |
| Existing Allocation Movement integration | 57 | 0 |
| Allocation Balance integration | 35 | 0 |
| Reporting CSV MongoDB integration | 115 | 0 |
| Allocation Movement focused | 111 | 0 |
| Benchmark self/equivalence tests | 81 | 0 |
| Combined focused | 197 | 0 |
| Existing five Reporting suites | 356 | 0 |
| Export focused | 119 | 0 |
| API regression | 2,501 | 0 |
| Workspace regression | 4,083 | 0 |

Counts overlap; integration counts include their parent test. API/web/contracts builds PASS. Final syntax checks PASS for nine changed JavaScript modules. Tracked and new-file whitespace checks PASS. Final source/evidence digests, public-artifact credential scan and exact 13-file scope checks PASS. There are no unverified skipped required suites. No financial posting, policy recalculation, existing financial record repair, production/staging/development database operation, dependency installation, stage, commit or push occurred.

Production changes are limited to the Allocation Movement reader. Supporting changes cover corrected triage fixtures/tests/integration, focused repository tests, test-only comparison adapters/runner/worker, benchmark equivalence tests, API documentation and these performance artifacts. Historical B2 evidence is unchanged; the B3.1 report now links to this corrected status while retaining its original observations. CSV adapters, public serializers, auth/session logic, posting, balances/guards, ledger storage, hierarchy writes, policies, frontend and index declarations remain unchanged.

Remaining limits: immediate-edge validation does not prove full ancestor-chain/cycle integrity; per-row sequence/transition checks are not complete ledger/guard reconciliation. Mandatory missing-entry discovery remains monthly scoped while selected-ledger history validation spans history. Historical policy entitlement and opening/closing balances are not reconstructed. Full-history joins/sort, shared-host variance, concurrency, longer histories, denser catalogs, production data prevalence and sustained load acceptance remain outstanding. Callback-local parent reuse is constant-size and does not create a reusable snapshot token.

Git remains `main` at the task baseline with pending scoped changes, nothing staged or committed, and no push.

Exact changed files:

- `apps/api/src/modules/reports/allocation-movement-read-repository.js`
- `apps/api/test/allocation-movement-read-repository.test.js`
- `apps/api/test/allocation-counterpart-triage.test.js`
- `apps/api/integration-support/allocation-counterpart-triage-fixtures.mjs`
- `apps/api/integration/allocation-counterpart-integrity-triage.integration.mjs`
- `apps/api/benchmark/candidate-experiments.mjs`
- `apps/api/benchmark/candidate-comparison.mjs`
- `apps/api/benchmark/memory-worker.mjs`
- `apps/api/test/reporting-candidate-benchmark.test.js`
- `docs/api/allocation-movement-reporting.md`
- `docs/performance/allocation-counterpart-integrity-triage.md`
- `docs/performance/allocation-movement-integrity-optimization.md`
- `docs/performance/allocation-metadata-optimization-results.json`
