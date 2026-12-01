# Allocation Movement performance regression acceptance — B3.3

Baseline: `084610bacaceef67cf09929ea44275527d687cfd`, branch `main`.
Client review date: 2026-12-01 (Asia/Jakarta).

**Overall: PASS WITH LIMITATIONS.** All 14 bounded profiles and fresh correctness/regression suites passed. No production correctness defect was found. This is isolated synthetic acceptance, not a production performance certificate. Structured stage/process evidence and provenance hashes are in [allocation-movement-regression-results.json](allocation-movement-regression-results.json).

## Scope and isolation

Only test/benchmark instrumentation, synthetic fixture utilities, tests and evidence change. The production Allocation Movement reader, posting services, DTOs, CSV schema, indexes and dependencies remain unchanged. Every benchmark process checks HEAD and the production reader against the committed baseline.

The deployment must pass the existing pinned replica-set process-ID/host/fingerprint verification and test-user authentication. There is no application `.env` fallback. Two existing, owned, synthetic Profile B index banks are identified from SHA-verified retained B3.2 evidence. Both complete collection/data/index fingerprints must match before any fixture mutation. An additional exact database-name approval and exclusive ownership locks are mandatory. Preparation saves mode-0600 BSON backups under a mode-0700 ignored evidence reservation. No credentials, tokens, fixture documents or database dumps belong in the committed evidence.

Fixture insertion changes only those verified synthetic collections. It never drops a collection, creates an index, changes the index profile or touches a financial posting endpoint. Each profile verifies read-only fingerprints around reporting, restores the original BSON records, and verifies the original complete collection/data/index fingerprint before another profile proceeds. Interrupted runs must use `restore` before `release`; the harness refuses to silently adopt an unrecognized database.

This intentionally requires retained isolated evidence. On a machine without the verified deployment, credentials and owned banks, stop. Do not point it at application databases or provision indexes to make it run.

## Reproduction

Use Node >=24 and the repository's declared dependencies. An authorized operator supplies the private pinned test config and explicit test-only URI through the existing benchmark environment. Never put credentials in command history or documentation. Required environment names are:

- `NODE_ENV=test`
- `ZHR_BENCH_CONFIG`: absolute path to owned mode-0600 pinned test config.
- `ZHR_BENCH_URI`: explicit allowlisted isolated URI; no `MONGODB_*`/`NODE_OPTIONS` overrides.
- `ZHR_BENCH_DATABASE`: fresh `zhr_p6d2b1_bench_<32 lowercase hex>` evidence reservation.
- `ZHR_BENCH_WRITE_APPROVAL`: exact match to that reservation.
- `ZHR_REGRESSION_OPT_IN=RUN_OWNED_ALLOCATION_REGRESSION`.
- `ZHR_REGRESSION_BANK_APPROVAL`: comma-joined exact owned core/scale database names resolved from retained B3.2 evidence, in that order.

From the repository root:

```sh
node --expose-gc apps/api/benchmark/allocation-regression-support.mjs prepare
node --expose-gc apps/api/benchmark/allocation-regression-support.mjs seed base-1k
node --expose-gc apps/api/benchmark/allocation-regression.mjs base-1k
# Repeat seed + run for base-3k, then one bounded dimension profile at a time.
# optional-5k additionally requires successful 3k concurrency and >=64 MiB
# of measured headroom below the 384 MiB warning threshold.
node --expose-gc apps/api/benchmark/allocation-regression-support.mjs restore
node --expose-gc apps/api/benchmark/allocation-regression-support.mjs release
```

`run` restores its owned bank in `finally`, including on assertion failure. If a process is killed before its finalizer, retain the reservation and locks and explicitly run `restore`. Never delete the private backups until restoration is verified. Repeating an already named profile requires retaining/archiving its previous scope/results rather than overwriting evidence.

Default self-tests do not connect to MongoDB or start benchmarks:

```sh
node --test apps/api/test/reporting-benchmark.test.js apps/api/test/reporting-candidate-benchmark.test.js apps/api/test/allocation-regression-benchmark.test.js
```

The pre-existing Movement, counterpart and CSV integration harnesses retain their explicit isolation gates and run against separate new synthetic namespaces; they do not provision indexes.

## Measurement method and limitations

Each profile has separate fixture-generation/insertion, request-driver, and API worker processes. Direct query, JSON and CSV each use a fresh API worker. Two warm-ups precede each timed series. HTTP uses real loopback transport and consumes the complete response. Exact JSON/CSV verification occurs before a sample is accepted. Direct queries use the committed history pipeline and a snapshot transaction, consume the entire selected history, and hash canonical rows independently of latency. Their `toArray()` memory is diagnostic query materialization, distinct from the production HTTP streaming reader.

The 1k and 3k references use 100 samples per format. Dimension probes use 20, and concurrency groups use 20 or 25 responses. Following the existing benchmark percentile convention, p95 is **not reported with fewer than 100 samples**. These smaller probes establish behavior, not tail-latency certification. Explain executes separately from timing, preserves individual stage statistics and avoids summing nested counts twice.

Node memory samples every 5 ms, with OS RSS checks for API worker PIDs. The unchanged ceilings are warning 384 MiB, conservative stop 448 MiB and hard stop 512 MiB. CPU is process user/system CPU, not host utilization; event-loop p95 uses 10 ms resolution. Worker lifetime is capped, profiles have a bounded driver lifetime, fixtures stay below 30,000 records including the retained index-write probe, and fixture BSON stays below 10 MiB. Database commands retain 5-second timeouts and `allowDiskUse:false`; CSV keeps its existing row/history/input/output/time/admission budgets.

MongoDB resident/cache readings come from `serverStatus` and include the whole isolated deployment and previously retained synthetic databases. A container-local MongoDB PID cannot be used with host `ps`; those attempted host-PID RSS/CPU fields are invalid and excluded. Native MongoDB CPU is NOT MEASURED. Numeric driver connection IDs are not server addresses; primary/snapshot acceptance uses the existing integration command-address assertions and pinned writable-primary verification. Initial private calibration artifacts are retained but excluded from accepted samples.

A deliberately shortened test-only aggregate `maxTimeMS=1` exercises real MongoDB timeout cleanup without changing the committed 5000 ms setting or query pipeline. It proves the error/cleanup path, not natural timeout behavior at production load. End-to-end time through verified cleanup is an upper bound on cleanup latency; abort-trigger measurements separately begin at the observed abort signal. A zero resource count after a response is not a duration measurement of database cleanup in isolation.

## Accounting and integrity acceptance

The independent fixture oracle checks persisted selected-LEAF Cash In credit (never full parent Cash In amount or current policy shares), Cash Out debit, Reallocation IN/OUT, both net metrics, movement/transaction counts, counterparty identity, balance-before/after and chronological/tie ordering. No GROUP rollup is added as money. CSV complete rows and summary agree with JSON totals; JSON pagination never defines totals. Large fanout affects related-ledger work independently of selected-history size.

The committed counterpart regression suite covers missing/malformed owners and parents, nonexistent or LEAF parents, metadata cardinality, incorrect source/destination/ownership/direction/amount, duplicates, orphan transactions, corrupt historical records outside month/page, and valid INACTIVE/ARCHIVED metadata. Expected corruption remains JSON `500 ALLOCATION_MOVEMENT_DATA_INVALID` and CSV `500 EXPORT_DATA_INVALID`, without a successful partial attachment. The separate Allocation ledger-chain reconciliation contract is not expanded by this benchmark.

Actual integration commands must establish primary `readConcern: snapshot` and one transaction identity for related reads, including counterpart metadata. Intervening synthetic commits, late commits and cutoff-exclusive boundaries are rechecked. Parent-cache reset on transaction callback retry is tested deterministically in the repository unit suite; it is not evidence of a naturally occurring MongoDB retry under load. A JSON callback retried by the driver may observe a newer snapshot; the command-identity traces here sample successful non-retrying requests. The cutoff does not freeze earlier attempts. CSV uses its existing single-attempt preparation transaction. Independent HTTP/cursor requests never share a repeatable snapshot, and cutoff is an accounting-time bound, not a commit visibility freeze.

## Final measurements

Environment: Apple M1, 8 available CPUs, 16 GiB host RAM, macOS arm64, Node v24.21.0, MongoDB 8.0.34. Memory availability uses macOS memory pressure, not unallocated RAM alone. Deployment fingerprint: `58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d`.

Completed **14 profiles**, **440 timed direct queries**, **440 sequential JSON responses**, **440 sequential CSV responses**, **170 concurrent responses**, and **144 cursor-page requests**. Warm-ups, RBAC/control requests and the deliberate timeout are excluded from those timed normal-response counts. Normal timed requests had **0 errors / 0 query timeouts**. No 9k profile ran. The optional 5k profile followed successful 3k concurrency and stayed below the unchanged headroom gate.

| Profile | Accounts / nodes | Selected history | Monthly selected movements | Cash In fanout | Equal-time grouping | Max depth | Root GROUPs |
|---|---:|---:|---:|---:|---:|---:|---:|
| base-1k | 1000 / 1000 | 100 | 30 | 2 | 2 | 2 | 1 |
| base-3k | 3000 / 3000 | 260 | 70 | 20 | 4 | 2 | 1 |
| control | 1000 / 1000 | 200 | 60 | 2 | 2 | 2 | 1 |
| month-dense | 1000 / 1000 | 200 | 120 | 2 | 2 | 2 | 1 |
| history-medium | 1000 / 1000 | 500 | 60 | 2 | 2 | 2 | 1 |
| history-large | 1000 / 1000 | 1500 | 60 | 2 | 2 | 2 | 1 |
| history-large-empty | 1000 / 1000 | 1500 | 3 | 2 | 2 | 2 | 1 |
| fanout-single | 1000 / 1000 | 200 | 60 | 1 | 2 | 2 | 1 |
| fanout-large | 1000 / 1000 | 200 | 60 | 50 | 2 | 2 | 1 |
| reallocation-dense | 1000 / 1000 | 210 | 70 | 2 | 2 | 2 | 1 |
| equal-time-dense | 1000 / 1000 | 200 | 60 | 2 | 20 | 2 | 1 |
| hierarchy-deep | 1000 / 1000 | 200 | 60 | 2 | 2 | 8 | 1 |
| hierarchy-wide | 1000 / 1000 | 200 | 60 | 2 | 2 | 2 | 16 |
| optional-5k | 5000 / 5000 | 100 | 30 | 2 | 2 | 2 | 1 |

The 3k reference deliberately reproduces the prior scale workload, with additional related history and reallocation activity; it is not an entity-count-only comparison with the 1k reference. Actual selected history is 260 despite the base history setting of 200. The 5k probe has the same small-history shape as 1k. Maximum fixture record counts and BSON bytes, including the separate retained 3,000-row synthetic index-write probe in record accounting, remain within the declared ceilings. No write-cost benchmark was executed.

| Profile | Samples / format | Direct p50 / p95 ms | JSON p50 / p95 ms | CSV p50 / p95 ms |
|---|---:|---:|---:|---:|
| base-1k | 100 | 40.40 / 45.56 | 48.07 / 53.44 | 53.50 / 63.36 |
| base-3k | 100 | 98.22 / 105.48 | 108.83 / 115.48 | 115.79 / 126.32 |
| control | 20 | 74.97 / not measured | 86.03 / not measured | 91.58 / not measured |
| month-dense | 20 | 76.03 / not measured | 89.04 / not measured | 92.33 / not measured |
| history-medium | 20 | 174.08 / not measured | 187.05 / not measured | 198.58 / not measured |
| history-large | 20 | 545.18 / not measured | 521.50 / not measured | 551.39 / not measured |
| history-large-empty | 20 | 502.17 / not measured | 524.07 / not measured | 541.51 / not measured |
| fanout-single | 20 | 74.95 / not measured | 84.06 / not measured | 90.77 / not measured |
| fanout-large | 20 | 81.78 / not measured | 92.19 / not measured | 97.49 / not measured |
| reallocation-dense | 20 | 80.95 / not measured | 90.08 / not measured | 96.39 / not measured |
| equal-time-dense | 20 | 76.46 / not measured | 87.48 / not measured | 92.04 / not measured |
| hierarchy-deep | 20 | 77.76 / not measured | 88.68 / not measured | 90.65 / not measured |
| hierarchy-wide | 20 | 76.60 / not measured | 87.29 / not measured | 94.84 / not measured |
| optional-5k | 20 | 38.69 / not measured | 47.17 / not measured | 52.33 / not measured |

Historical optimized 3k p95 was 98.51 / 111.82 / 118.39 ms for direct / JSON / CSV. Fresh values are 105.48 / 115.48 / 126.32 ms. These are observations from different runs with instrumentation and host jitter; no fresh paired pre-optimization comparison was performed, so they do not establish a precise improvement or a production regression threshold. The unchanged lookup work and sort estimate are stronger evidence of plan stability. Calibration attempts were excluded after correcting nullable CSV verification, transport-completion resource timing and host/container PID attribution; final accepted samples all match the final measured harness hashes.

### History, fanout and pagination

At the same 1k metadata size and 60 monthly selected movements, JSON median rises from **86.03 ms (200 history)** to **187.05 ms (500)** and **521.50 ms (1,500)**. The nearly empty month has only **3 rows**, yet its median is **524.07 ms**, because all 1,500 historical envelopes still undergo integrity validation. This work is preserved intentionally. Pagination does not reduce it.

With history fixed at 200, increasing monthly movements from 60 to 120 gives JSON medians 86.03 / 89.04 ms. Single / moderate two-LEAF / larger 50-LEAF fanout gives 84.06 / 86.03 / 92.19 ms. Related-ledger documents examined rise **220 / 380 / 8,060**, while owner metadata lookup work stays at **40 total docs and keys**. Selected-LEAF credits, transaction relationships and exact totals remain correct. Larger fanout does not create duplicate selected movements.

Both the 1,500-history profile and dense equal-timestamp profile traverse all 60 monthly movements at limits **1, 7, 50 and 100**: **60, 9, 2 and 1 pages**, respectively. First, middle and final pages preserve exact server order, totals and identities with no missing/duplicate rows on the unchanged fixture. Fresh corruption suites verify records outside the selected page and month still fail closed. Separate pages remain independent snapshots.

### Explain and blocking sort

The selected-history input uses existing `uq_allocation_ledger_sequence`; financial parent joins use `_id_`; related-ledger joins use `uq_allocation_ledger_transaction_entry`; both owner metadata joins retain `_id_`. At 3k, the two owner joins examine **80 + 80 documents and keys**, unchanged from the prior optimized 160 total. Those are owner-join counts, not total metadata work for the entire endpoint. Selected/parent metadata and child-existence checks are separately captured, including `idx_allocations_parent_name`.

The monthly mandatory-entry probe uses `idx_financial_transaction_posted_at`: the 3k fixture examines **80 documents / 80 keys**, with 80 related-ledger documents/keys. Its complete returned invalid-entry set remains empty. This monthly probe does not replace selected-history validation. Individual stage counts are retained in JSON; lookup elapsed estimates are cumulative and must not be summed as independent costs. No measured accepted explain has a collection scan in its input/lookup stages. No index was created to obtain these plans.

Joined-parent sorting remains blocking. Its 3k estimate is **452,340 bytes**, matching the prior optimized measurement and exceeding the historical pre-optimization 212,740-byte estimate. With 1,500 history entries it reaches **2,197,140 bytes**; the sparse month still uses **2,178,957 bytes**. All captured sorts report **usedDisk=false / spills=0**. This confirms bounded behavior for these fixtures, not an absence of sort growth at larger history sizes.

### Memory, CPU and concurrency

Sampled maxima across different profiles (not simultaneous totals):

| Process | Peak RSS MiB | Heap used MiB | External MiB | ArrayBuffers MiB |
|---|---:|---:|---:|---:|
| API workers | 246.83 | 103.57 | 28.10 | 25.26 |
| Request driver | 261.13 | 81.20 | 31.17 | 25.94 |
| Fixture generator/validator/inserter | 228.92 | 108.55 | 30.33 | 27.70 |

MongoDB reaches **818 MiB resident** and **303.62 MiB WiredTiger cache** for the shared isolated deployment. Native MongoDB CPU is NOT MEASURED; invalid host-PID readings from calibration are excluded. API peaks include startup/fingerprint/explain work; timed phases are provided separately. ArrayBuffers are included in external memory and must not be added to it. None of the observed Node peaks reaches the 384 MiB warning. These short runs do not diagnose retained RSS as a leak or establish soak stability.

3k JSON sequential API CPU: **19.35 ms per timed response**, event-loop p95 **12.26 ms** at 10 ms monitor resolution. 3k CSV sequential API CPU: **24.96 ms per timed response**, event-loop p95 **12.32 ms** at 10 ms monitor resolution. Direct-query phase CPU includes the final explain in addition to its timed queries; direct latency excludes that explain. Driver/fixture CPU and all timed-phase RSS/heap/external/buffer peaks are separately recorded in JSON.

| Fixture | Pattern | Samples | p50 ms | p95 | Responses/s | Max transaction ms |
|---|---|---:|---:|---|---:|---:|
| base-3k | 2-json | 20 | 148.86 | not measured | 12.86 | 188.83 |
| base-3k | 5-json | 25 | 279.59 | not measured | 13.98 | 408.77 |
| base-3k | json-csv | 20 | 153.14 | not measured | 12.63 | 189.74 |
| base-3k | 2-csv | 20 | 160.46 | not measured | 12.35 | 170.14 |
| history-large | 2-json | 20 | 842.62 | not measured | 2.12 | 1405.37 |
| history-large | 5-json | 25 | 1621.41 | not measured | 2.47 | 2145.02 |
| history-large | json-csv | 20 | 766.16 | not measured | 2.57 | 830.60 |
| history-large | 2-csv | 20 | 787.87 | not measured | 2.13 | 1469.03 |

All concurrency groups have zero errors/timeouts. The five HTTP JSON clients share a four-connection Mongo pool; both simultaneous CSV exports use different users and retain the existing process limit of two. Observed maxima are **5 sessions / 5 cursors / 2 export leases**, returning to zero after each batch and worker. Maximum measured transaction/cursor lifetimes are **2145.02 / 2127.74 ms**. Throughput includes test-driver verification overhead; no sustained capacity target was certified.

### Failure cleanup and financial integrity

The CSV integration suite now exercises cancellation, preparation deadline and real TCP disconnect on **both Account Balance and Allocation Movement's genuine history cursor**, after a real Mongo read establishes the snapshot. It retains all previous assertions and checks a subsequent successful retry without automatic financial posting.

| Failure case | Observed cleanup evidence |
|---|---|
| Preparation deadline | 4.34 ms abort signal to zero-resource proof; 306.55 ms entire operation |
| Abort during preparation | 1.61 ms abort signal to zero-resource proof; 117.49 ms entire operation |
| Actual TCP disconnect | 6.25 ms abort signal to zero-resource proof; 107.84 ms entire operation |
| Actual MongoDB query timeout | Code 50 on monthly mandatory probe at injected maxTimeMS=1; HTTP 500 INTERNAL_ERROR, no attachment; 20.60 ms operation through cleanup proof |
| CSV input size rejection | 119.31 ms operation through zero-resource proof |
| CSV output size rejection | 357.26 ms operation through zero-resource proof |
| Per-user/process capacity rejection | 17.64 ms operation through zero-resource proof |

The timeout initially observes one transport-owned lease at onResponse; a bounded explicit poll proves it is zero **0.14 ms** after the complete response. This was a harness observation-boundary issue, not a retained lease. All failure paths prove closed cursors, ended sessions, released export slots and unchanged fixture fingerprints. Actual disconnect produces no response bytes. Corrupt financial records return the required sanitized JSON/CSV 500 codes and no partial successful attachment. The timeout injection exercises the real MongoDB code-50 path but does not prove natural enforcement under a five-second production load.

Counterpart integration verifies all required malformed/missing immediate-parent, ownership, direction, amount, duplicate, orphan, outside-month/page and valid non-ACTIVE cases. Both selected/counterpart metadata remain inside one verified primary snapshot; intervening synthetic commits and later-request visibility are checked. Unit tests verify retry-local parent-cache reset; no naturally occurring retry under concurrent load was induced. No current policy is read/reapplied, physical money is not added to allocation money, and financial totals, counts, balance transitions and ordering remain exact across successful JSON/CSV profiles.

### Fresh verification

| Check | PASS | FAIL |
|---|---:|---:|
| Benchmark harness self-tests | 100 | 0 |
| Allocation Movement focused | 111 | 0 |
| Pure counterpart tests | 5 | 0 |
| Counterpart Mongo integration | 43 | 0 |
| Allocation Movement Mongo integration | 57 | 0 |
| Reporting CSV Mongo integration | 118 | 0 |
| Existing Reporting suites | 356 | 0 |
| Export-focused suites | 119 | 0 |
| API regression | 2520 | 0 |
| Workspace regression | 4102 | 0 |

The combined Movement/counterpart focused command also passes 116 tests; overlapping suites are not additive. Workspace consists of API 2,520 + web 1,560 + mounted DOM 1 + contracts 21 = **4,102**. API/web/contracts builds pass, all eight changed JavaScript modules pass syntax checks, and tracked/new-file whitespace checks pass. Evidence/log SHA-256 references are retained in the JSON and private ignored reservation.

### Acceptance classifications

| Area | Classification |
|---|---|
| Exact financial equivalence, corruption fail-closed, stable-data pagination, per-response snapshots/cutoff, existing metadata indexes, zero spills, tested Node memory | PASS |
| Short bounded concurrency, cleanup timing, synthetic performance envelope | PASS WITH LIMITATIONS |
| Fresh paired pre-optimization performance improvement, production performance/SLOs, Mongo native CPU, natural 5-second deadline under load, sustained load/soak | NOT MEASURED |
| Retained financial correctness failures | None observed |

The original core/scale collection/data/index fingerprints match retained B3.2 evidence after every completed profile and at final release; ownership locks are removed. Separate newly reserved integration fixtures/evidence remain retained under their existing test-only harness conventions. No real financial database, posting endpoint or production index operation was used.

### Files changed and Git state

- `apps/api/benchmark/candidate-workloads.mjs`: expose the existing deterministic builder for independent dimensions; original named fixture hashes remain unchanged.
- `apps/api/benchmark/memory-support.mjs`: verify nullable counterparty CSV cells as empty, with regression coverage.
- `apps/api/benchmark/memory-worker.mjs`: opt-in committed-reader mode, actual snapshot/explain/resource traces and test-only query-timeout fault.
- `apps/api/benchmark/allocation-regression-fixtures.mjs`: bounded independent history/month/fanout/reallocation/timestamp/depth/width profiles and exact page oracle.
- `apps/api/benchmark/allocation-regression-support.mjs`: ownership gates, private BSON backup, no-index fixture seed/restore and fingerprint release.
- `apps/api/benchmark/allocation-regression.mjs`: progressive bounded per-profile direct/HTTP/concurrency runner and evidence.
- `apps/api/integration/reporting-export.integration.mjs`: cleanup timing and targeted Allocation Movement cancellation/disconnect assertions.
- `apps/api/test/allocation-regression-benchmark.test.js`: 19 new pure verification tests, no database access.
- `docs/performance/allocation-movement-regression-acceptance.md`.
- `docs/performance/allocation-movement-regression-results.json`.

Branch remains `main` at the specified baseline. Verified final worktree: **4 modified / 6 untracked**, nothing staged. No commit or push. Production source, APIs, ledgers, balances, policy and dependencies are unchanged.

## Phase 6D.2C recommendation

Keep the committed integrity checks and equality joins. Establish realistic production-shaped distributions and explicit latency/throughput/error SLOs before full load/failure acceptance. Independently vary selected full history and reporting-month cardinality; sparse months still require full-history integrity work. Test slow clients, transport backpressure, transaction retries, sustained concurrency, server resource attribution and the configured 5-second deadline under representative load. Inspect monthly mandatory probes and joined-parent blocking-sort memory before considering further indexes or query changes. Any such change needs separate authorization, financial equivalence, integrity and write-cost evaluation.

No production/staging performance, sustained-load, leak/soak, natural 5-second timeout or deployment readiness claim is made here.
