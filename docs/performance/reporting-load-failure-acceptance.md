# Reporting load and failure acceptance — Phase 6D.2C

Baseline: `ccadfb8d9dd8495cdcbf6b4e64131af5c53856dc`, branch `main`, initially clean.
Client date: 2026-12-02, Asia/Jakarta.

Outcome: **PARTIAL — SAFETY STOP. Production performance acceptance is BLOCKED / NOT ESTABLISHED.** The combined-report 3k CSV worker reached at least **405.17 MiB RSS**, crossing the unchanged 384 MiB warning. Traffic stopped, the original synthetic data/index fingerprints were restored, and ownership locks were released. No more MongoDB workloads were run after that stop. Database-free regressions and builds passed. This is synthetic operational measurement, not production certification.

Structured measurements, source/evidence SHA-256 hashes, deferred jobs and verification results are in [reporting-load-failure-results.json](reporting-load-failure-results.json). This report distinguishes completed measurements from planned probes and retained evidence from earlier phases.

## Scope and isolation

Only benchmark/test utilities and performance documentation change. All five committed JSON repositories, CSV adapters/schema/budgets, posting and financial-domain services, index declarations, API contracts, frontend and dependencies remain unchanged. The API worker imports the real committed implementations and checks protected source hashes against the baseline.

The existing deployment's replica-set hosts, writable primary, process identity and fingerprint must match the pinned private test configuration before database work. The connection URI and test opt-in are explicit; application environment overrides and `.env` fallback are forbidden. Owned synthetic core/scale banks are selected from SHA-verified retained B3.2 evidence. Complete data/collection/index fingerprints must match before preparation. Exclusive ownership locks and private mode-0600 BSON backups protect the original records. No index DDL or collection replacement occurs. Reporting reads use an allowlisted read facade and are fingerprinted before/after. Between profiles the original BSON/data/catalog/index fingerprint is restored; final release verifies both originals and removes owned locks.

Synthetic metadata, guards and ledgers are seeded directly only inside those verified test namespaces. No posting endpoint is called. No production, staging or development financial database is accessed. Raw fixtures, private configuration, tokens, CSV bodies and BSON backups remain outside Git under ignored private reservations. New benchmark scopes cannot silently adopt arbitrary databases.

Authentication uses real JWT verification and the committed auth/RBAC guards, with deterministic in-memory synthetic user/session stores. Auth-store database latency, real session storage and multi-process admission are not measured. Two CSV users are distinct for the committed user-ID admission limit. Revocation is a false return from the synthetic session store; expiry uses a genuinely expired signed JWT. These fixtures do not modify authentication implementation.

## Hardware inventory and safety policy

Inventory precedes fixture writes. The initial read-only check verified MongoDB fingerprint `58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d`.

- Node 24.21.0, MongoDB 8.0.34, Apple M1 arm64, 8 available host CPUs, 16 GiB host RAM.
- MongoDB reports 4 CPUs and 7,837 MiB RAM for its environment; host capacity is not assumed to equal MongoDB capacity.
- Fresh inventory resident memory was approximately 853 MiB (an earlier observation was 855 MiB), so increasing dataset size is gated.
- One benchmark API process at a time; pool max 4 / min 0; driver/monitor pool max 2. Server selection 3 s, socket 6 s and checkout wait 3 s are explicit test-client configuration.
- Existing report command timeout 5 s; existing CSV preparation deadline 10 s; one export per user per process and two exports per API process remain unchanged.
- Node RSS warning 384 MiB, conservative stop 448 MiB, hard stop 512 MiB. No threshold increase.
- MongoDB resident warning 1,024 MiB, conservative stop 1,152 MiB, hard budget 1,280 MiB. Workload generation stops at the warning; it does not kill or reconfigure MongoDB.
- Native MongoDB CPU warning 1.5 cores; stop at 2.5 cores for three consecutive one-second samples. CPU is derived from actual `serverStatus.extra_info.user_time_us` and `system_time_us`, not a host PID for a container-local process.
- MongoDB connection ceiling 24 and open-transaction ceiling 12. Normal observed transaction budget 4 s; the explicitly controlled default-deadline fault permits one idle snapshot to reach its existing 10 s preparation deadline.
- Owned bank storage/index budget 64 MiB each, minimum free host storage 2 GiB, maximum fixture BSON 10 MiB and 30,000 fixture records including the retained 3,000-row write-probe table. Sort estimate stop budget 16 MiB. No write-cost benchmark runs.
- Host available memory must remain at least 15% by macOS memory-pressure reporting. CPU load must remain below twice available host cores. Node/API resource warnings, escalating timeouts, unresponsive MongoDB or cleanup failure stop progression.
- Ten-client probes require earlier five-client headroom; 5k requires successful large concurrency with API peak below 256 MiB, MongoDB resident below 950 MiB and at least 25% available host memory. No 9k profile is scheduled.

Native MongoDB CPU/resident/cache measurements cover the entire isolated deployment, including background work and retained synthetic databases. API, driver and fixture peaks are separate observations and must not be added as a simultaneous total. API peaks include verification/startup instrumentation; timed-phase measurements are also retained. ArrayBuffers overlap external memory.

## Workloads and methodology

The matrix separates account and allocation-node counts, both guard populations, global transaction count, selected account/LEAF histories, month volume, Cash In fanout, reallocation frequency and HTTP clients. Sparse versus dense zero guards represent legitimate missing-guard-zero semantics; extra zero guards have real eligible owners and do not invent funds. Complete ledger continuity, conservation, FK/identity and safe-integer checks validate healthy fixture data before writes. Explicit negative fixtures are derived separately and marked invalid.

Each eligible dataset exercises all five JSON endpoints and all five CSV routes. Medium uses 100 sequential samples per endpoint/format; other dimension probes use 20. One warm-up precedes each measured endpoint series. Explain runs separately from timed samples. Two/five/conditionally ten JSON clients, two CSV exports and mixed JSON+CSV use bounded completed batches. The same authoritative fixture remains unchanged during all requests in a profile.

Latency covers complete HTTP body consumption before oracle validation. CSV preparation is measured inside the API separately from full download latency. Throughput includes driver verification overhead and describes a closed-loop test, not an open-arrival production capacity limit. Exact independent fixture oracles check money, counts, balance transitions, metadata, hierarchy coverage/order and complete CSV rows. No frontend or current-policy recalculation is involved.

Nearest-rank p95 is withheld below 100 homogeneous samples, p99 below 1,000. Provisional targets are medium balance/cash-flow JSON p95 <=500 ms, movement JSON p95 <=1,000 ms, eligible CSV preparation p95 <=3,000 ms and two-export preparation p99 <10,000 ms only with adequate samples. Observed unexpected error/timeout rate should be <=0.1%; zero observed errors in a short synthetic sample is not statistical assurance of the production rate. Financial correctness, successful CSV truncations, financial writes and leaked resources must all be zero.

Account Balance instrumentation records actual global `toArray` source-row counts, heap/RSS, route/serialization lag and pagination/filter effects. It does not count every internal JavaScript heap object. The raw `returned` field counts intercepted `cursor.next` hook visits; buffered MongoDB iteration can bypass that hook. It is **not** a complete row-read counter. Use actual `toArray` cardinalities and explain execution statistics instead. CSV bounded collectors still retain rows and the complete encoded buffer; absence of a `toArray` count is not evidence of no CSV materialization.

The measured harness also failed to initialize `ctx.inputBytes` before adding BSON sizes. That diagnostic becomes NaN/null and its raw group maximum can misleadingly become zero. Public aggregate input-byte maxima are therefore **null / NOT MEASURED**. Encoded CSV body lengths, exact row verification and unchanged production budget enforcement are separate evidence. No fresh input/output rejection acceptance is inferred from this broken counter. The measured source is retained unchanged for provenance; correcting instrumentation and rerunning affected safe probes is follow-up work.

A conservative 30 s initial soak follows hardware inventory and earlier bounded loads, with two JSON lanes plus one CSV lane, a 2,000-request cap, one-second resource samples, three time windows and a three-second post-idle observation. Duration is explicitly configurable within 15–60 s. This short soak cannot establish long-duration leak freedom.

## Failure definitions and timeout interpretation

Planned failure controls cover invalid filters, financial corruption, missing counterpart/parent, duplicates/orphans, JWT expiry, synthetic session revocation, capacity rejection, cursor cancellation, transport disconnect, controlled slow source, actual closed-driver errors and request/preparation deadlines. Dedicated corruption profiles and fresh cap/byte rejection probes were not reached before the stop. Existing pure regression suites and retained earlier integration evidence cover those contracts; they are not fresh MongoDB failure acceptance for this phase.

Actual configured values are separate from injected and naturally observed events:

- `maxTimeMS=5000` remains unchanged in normal production reads. An opt-in test-only `maxTimeMS=1` exercises real MongoDB error 50 and cleanup; this is an injected threshold, not a natural five-second timeout.
- A real unchanged 10 s CSV timer is exercised by pausing the test cursor after a genuine Mongo read. The source stall is simulated; it does not manufacture expensive database work.
- A 250 ms driver gate is a simulated slow-source operation, not a measurement of a naturally slow MongoDB query.
- Closing only the test API client's MongoClient exercises a genuine closed-driver failure without stopping MongoDB or damaging shared infrastructure.
- A reported abort-cleanup error is injected only after a real successful database abort. This safely tests error handling; actual server abort/end-session failure is not certified.
- Natural five-second slow-query enforcement is NOT MEASURED unless normal safe workloads actually reach it. No unsafe `$where`, server sleep, failpoint, index removal or infrastructure disruption is used.

Committed HTTP requestTimeout and connectionTimeout are zero; headersTimeout is 60 s and keepAliveTimeout 72 s in the observed API instance. The harness's 12 s request abort is a driver safety bound, not a production HTTP deadline. JSON readers currently do not receive a transport AbortSignal: a disconnected request may finish its database work before cleanup. CSV does propagate cancellation during preparation. Neither behavior is silently changed in this phase.

Slow-client probes distinguish server response completion/lease lifetime from application consumption. A client-aborted partially transmitted response is not a successful truncated CSV. After headers are sent, a network failure cannot generally be replaced with a JSON error. Buffering/backpressure and cleanup observations must be reported with actual received bytes and transport state.

## Reproduction and retained evidence

Use declared repository dependencies, Node >=24 and the existing pinned isolated environment. Required settings are the existing `NODE_ENV=test`, private `ZHR_BENCH_CONFIG`, explicit `ZHR_BENCH_URI`, fresh `ZHR_BENCH_DATABASE=zhr_p6d2b1_bench_<32 hex>`, matching `ZHR_BENCH_WRITE_APPROVAL`, `ZHR_REGRESSION_OPT_IN=RUN_OWNED_ALLOCATION_REGRESSION`, exact source-bank `ZHR_REGRESSION_BANK_APPROVAL`, and additionally `ZHR_LOAD_OPT_IN=RUN_ISOLATED_REPORTING_LOAD`.

Never put credentials into command history or public evidence. Absent private evidence/configuration or a failed fingerprint means STOP. No production fallback or index provisioning is allowed.

```sh
node --test apps/api/test/reporting-load-benchmark.test.js
node --expose-gc apps/api/benchmark/reporting-load.mjs prepare
node --expose-gc apps/api/benchmark/reporting-load.mjs seed small
node --expose-gc apps/api/benchmark/reporting-load.mjs run small json
node --expose-gc apps/api/benchmark/reporting-load.mjs run small csv
node --expose-gc apps/api/benchmark/reporting-load.mjs run small concurrency
node --expose-gc apps/api/benchmark/reporting-load.mjs run small failures
node --expose-gc apps/api/benchmark/reporting-load.mjs restore
# Seed/run/restore one subsequent bounded profile at a time. Stop on any safety event.
# medium additionally supports soak and timeout-fault; explicit negative profiles use integrity.
node --expose-gc apps/api/benchmark/reporting-load.mjs release
```

Each profile name and job is explicit. The root reservation is new but source indexed banks are reused only after exact ownership/fingerprint checks and backup. Public results contain aggregate statistics/hashes, not raw documents, CSVs, cookies or configuration. Raw private files are retained for audit. Benchmark source hashes must match the measured versions; calibration artifacts are excluded from accepted samples.

## Completed profiles and sample accounting

All profiles use the retained **Profile B indexes** from the indexed baseline; candidate indexes are not installed. See [reporting-indexed-baseline.md](reporting-indexed-baseline.md) and the per-query explain summaries in the JSON evidence. Fixtures use a fixed November 2026 reporting month and a deterministic test cutoff, independent of the wall-clock measurement date. No production date semantics change.

Accounts and nodes are separate populations. History columns count selected-entity ledger records across all dates, not monthly output rows. Guard columns include legitimate persisted zero guards.

| Profile | Accounts / nodes | Physical / Allocation guards | Global transactions | Account / LEAF history | Month transactions | Account / LEAF month rows | Cash In fanout |
|---|---:|---:|---:|---:|---:|---:|---:|
| small | 20 / 30 | 2 / 2 | 110 | 100 / 100 | 40 | 30 / 30 | 2 |
| medium | 1000 / 1000 | 1000 / 998 | 650 | 425 / 525 | 200 | 75 / 175 | 10 |
| control | 1000 / 1000 | 2 / 2 | 220 | 200 / 200 | 80 | 60 / 60 | 2 |
| accounts-only | 3000 / 1000 | 2 / 2 | 220 | 200 / 200 | 80 | 60 / 60 | 2 |
| nodes-only | 1000 / 3000 | 2 / 2 | 220 | 200 / 200 | 80 | 60 / 60 | 2 |
| physical-guards | 1000 / 1000 | 1000 / 2 | 220 | 200 / 200 | 80 | 60 / 60 | 2 |
| allocation-guards | 1000 / 1000 | 2 / 998 | 220 | 200 / 200 | 80 | 60 / 60 | 2 |
| global-volume | 1000 / 1000 | 2 / 2 | 1720 | 200 / 200 | 80 | 60 / 60 | 2 |
| account-history | 1000 / 1000 | 2 / 2 | 1220 | 1200 / 200 | 80 | 60 / 60 | 2 |
| allocation-history | 1000 / 1000 | 2 / 2 | 1220 | 200 / 1200 | 80 | 60 / 60 | 2 |
| sparse-history | 1000 / 1000 | 2 / 2 | 2201 | 1200 / 1200 | 4 | 3 / 3 | 2 |
| month-volume | 1000 / 1000 | 2 / 2 | 250 | 200 / 200 | 200 | 150 / 150 | 2 |
| fanout | 1000 / 1000 | 2 / 50 | 220 | 200 / 200 | 80 | 60 / 60 | 50 |
| reallocation | 1000 / 1000 | 2 / 2 | 220 | 190 / 210 | 80 | 50 / 70 | 2 |
| large | 3000 / 3000 | 3000 / 2998 | 1400 | 775 / 1150 | 400 | 75 / 350 | 10 |

The global-volume control adds 1,500 synthetic non-POSTED decoys without ledger effects; it probes exclusion/read selectivity, not additional posted-history growth or a new voiding workflow. Medium, large and the reallocation control use every-second eligible fixture operation as Reallocation; other controls have none. Fanout and selected histories are independent dimensions. Extra account-history and LEAF-history fixtures preserve their respective ledger balance continuity.

Fourteen profiles completed all ten sequential routes. Large completed all five JSON routes and four CSV routes; Allocation Movement CSV was not started after the safety checkpoint. Small and medium concurrency completed; medium soak and timeout controls completed. Large concurrency, 5k, wide-response slow-client and five fresh Mongo corruption profiles were not reached. Medium ten-client JSON was separately withheld by the headroom gate. No 9k profile ran.

| Accepted measurement category | Samples |
|---|---:|
| Sequential JSON | 1900 |
| Sequential CSV | 1880 |
| Concurrent completed responses | 950 |
| Bounded soak responses | 909 |
| Account Balance filter/page controls | 320 |
| Expected failure/control records | 79 |

These are disjoint timed categories, excluding warm-ups, calibration, explain, recovery checks and resource polling. The 79 control records include client-abort outcomes; they are not 79 successful HTTP responses or 79 independent test cases. The stopped large job contributes 80 financially verified CSV responses. Completed timed healthy responses had **zero unexpected errors and zero query timeouts**; this is an observation, not proof of a production error-rate SLO.

## Sequential JSON and CSV results

Medium has 100 samples per route/format. Times are milliseconds; throughput is closed-loop requests/second including oracle overhead. CSV preparation is distinct from full body download. No p99 is published.

| Report | JSON p50 / p95 | JSON req/s | CSV preparation p50 / p95 | CSV download p50 / p95 | CSV req/s | Largest medium CSV bytes |
|---|---:|---:|---:|---:|---:|---:|
| Cash Flow | 5.03 / 7.23 | 128.17 | 4.90 / 6.45 | 5.70 / 7.52 | 124.08 | 2914 |
| Account Balance | 17.77 / 64.72 | 39.97 | 25.54 / 72.04 | 26.35 / 72.99 | 28.54 | 105128 |
| Account Movement | 43.70 / 47.01 | 21.50 | 47.99 / 52.15 | 49.16 / 53.44 | 19.33 | 18291 |
| Allocation Balance | 22.34 / 30.72 | 35.95 | 30.71 / 77.72 | 31.52 / 78.66 | 22.67 | 122276 |
| Allocation Movement | 199.06 / 217.26 | 4.89 | 211.38 / 227.15 | 212.25 / 227.98 | 4.60 | 40284 |

The sampled sequential medium JSON and CSV preparation results meet the provisional latency targets. Memory acceptance and missing failure probes prevent overall acceptance. All other sequential series have 20 samples per endpoint; p95/p99 are withheld. Large JSON medians were 6.25, 36.99, 64.74, 48.34 and 413.97 ms in the table's order. Its completed CSV medians were 6.13, 60.67, 73.85 and 70.10 ms; the fifth CSV series is **NOT MEASURED**. Large Allocation Balance CSV was 364,943 encoded bytes, so a modest encoded body does not demonstrate modest total process memory.

## Account Balance memory and selectivity

Medium all-account JSON materialized **1,000 accounts and 1,000 guards**. A one-account filter, limit 1, limit 100 and combined BANK/INACTIVE filter each materialized the same full populations. Large similarly materialized **3,000 accounts and 3,000 guards** for every control. This preserves global orphan/duplicate/corruption validation and full filtered totals, but page size and selective output do not reduce global reads or materialization.

Medium one-account p50 was 17.57 ms versus all-account 17.77 ms. Large one-account was 35.75 ms versus all-account 36.99 ms. Medium measured serialization/route lag p50 was about 0.03 ms for one account and 0.10 ms for limit 100; these are instrumented elapsed residuals, not a profiler attribution of every serialization allocation. Runtime map/sort/validation objects and CSV buffers add to source rows. Sparse guards correctly resolved missing valid owners to zero; dense guards added no money. No global JSON cap is introduced.

The narrowly measured complete envelope is the **synthetic medium 1k/1k dense-guard dataset**, one API process, four Mongo pool connections, up to five JSON clients, two distinct-user CSV clients, and the bounded mixed/soak workloads below. This is not a universal safe account limit: histories, fanout, names, simultaneous routes, process longevity and production settings differ. Account-only/node-only 3k controls completed, and combined 3k JSON completed, but **combined 3k CSV did not stay within the warning budget**.

## Movement history and explain findings

Twenty samples per series below; these medians are not tail-latency acceptance.

| Dataset | Account history / month rows | Account Movement JSON / CSV prep p50 | LEAF history / month rows | Allocation Movement JSON / CSV prep p50 |
|---|---:|---:|---:|---:|
| control | 200 / 60 | 26.26 / 28.61 | 200 / 60 | 85.99 / 88.57 |
| account-history | 1200 / 60 | 89.01 / 97.82 | 200 / 60 | 94.59 / 89.35 |
| allocation-history | 200 / 60 | 27.53 / 28.14 | 1200 / 60 | 428.27 / 463.02 |
| sparse-history | 1200 / 3 | 80.33 / 88.34 | 1200 / 3 | 420.63 / 461.66 |

Sparse month output does not eliminate whole-history integrity work. Account history explain examined 1,200 ledger documents/keys and joined 1,200 parent transactions. Allocation history examined 1,200 ledger documents/keys, joined 1,200 parent transactions, 2,380 related ledger records and two metadata lookup stages examining 1,020 documents each. Sparse history still examined 1,200 records in each selected history; Allocation Movement joined 2,399 related ledgers and 1,001 metadata records in each parent-validation stage. Neither reader was rewritten to filter history early.

Medium explain showed:

- Cash Flow used `idx_financial_transaction_posted_at`: 200 documents/keys examined; daily blocking sort estimate 5,920 bytes.
- Account Balance used COLLSCAN for all 1,000 accounts and 1,000 guards. Allocation Balance used COLLSCAN for 1,000 nodes and 998 guards, with `_id_` revision lookup. Subtree/output filtering does not remove the global validation read.
- Account Movement history used `uq_account_ledger_sequence` (425 documents/keys), with `_id_` transaction joins. Its month probe used the posting-date index (200 documents/keys) and `uq_transaction_ledger_entry` joins.
- Allocation Movement history used `uq_allocation_ledger_sequence` (525 documents/keys), `_id_` transaction/metadata lookups and `uq_allocation_ledger_transaction_entry` related-ledger lookup. The medium blocking sort estimate was 926,150 bytes. The largest observed sort estimate across captured plans was **2,689,540 bytes**, below the 16 MiB diagnostic budget; no observed spills or disk sorts.

Explain runs outside timed series, reproducing captured read pipelines without transaction fields. It establishes query work for those fixtures, not concurrent query peak memory or the exact plan of every request. Unchanged Profile B indexes support selective ledger/transaction reads but do not solve global materialization, repeated joins or blocking Allocation Movement sorting. Normal timed transaction/cursor maxima were approximately **1247.96 / 1210.63 ms**; intentional deadline faults are excluded from those normal maxima.

## Concurrency and mixed reporting

Small completed two/five/ten JSON clients, two CSV clients and one-JSON/one-CSV batches for all reports (525 responses; API peak 223.17 MiB). Medium completed two/five JSON clients, two CSV clients and mixed batches (425 responses; API peak 341.23 MiB). Its ten-client gate required API peak below 288 MiB and was not met. Limits remain process-local; no cluster-wide admission claim is made.

| Report | Medium two-JSON p50 | Five-JSON p50 / req/s | Two-CSV download p50 | Mixed JSON p50 | Mixed CSV p50 |
|---|---:|---:|---:|---:|---:|
| Cash Flow | 7.78 | 10.80 / 258.94 | 8.05 | 7.11 | 5.75 |
| Account Balance | 25.20 | 43.78 / 75.42 | 49.22 | 30.94 | 28.83 |
| Account Movement | 60.75 | 104.14 / 37.53 | 68.53 | 56.44 | 56.62 |
| Allocation Balance | 28.54 | 62.56 / 67.03 | 41.73 | 34.96 | 32.30 |
| Allocation Movement | 296.33 | 746.66 / 5.18 | 305.65 | 296.80 | 296.07 |

Each two-client series has 20 responses; five-client has 25; mixed has ten per format. No meaningful concurrent p95/p99 is asserted. Two-CSV preparation p50 values were 5.54, 44.43, 65.23, 39.12 and 303.71 ms; **two-export p99 acceptance is NOT MEASURED**, with fewer than 1,000 homogeneous samples. Mixed CSV visibly contends with JSON: medium Allocation Movement JSON median increased from sequential 199.06 to 296.80 ms; Account Balance from 17.77 to 30.94 ms. These small closed-loop samples are descriptive, not sustained capacity limits.

## Soak and process resources

The 30,000 ms medium soak actually ran **30,142.72 ms**, two JSON lanes plus one CSV lane, completing **909** responses. Three ten-second windows contained 299, 312 and 295 responses (29.9, 31.2, 29.5 requests/s); three trailing completions fell outside those fixed windows. There were zero accumulated unexpected errors or query timeouts. Mixed-window p50 was 30.84 / 26.98 / 32.04 ms and p95 368.47 / 358.89 / 384.91 ms; the changing endpoint mixture makes these trend summaries, not per-report SLOs. Per-endpoint samples are retained separately in JSON.

Soak API RSS grew from 179.17 MiB before the timed phase to 335.73 MiB after it, peaking at **348.23 MiB**. Heap used went from 61.58 to 108.74 MiB, peaking at 170.08 MiB. After three seconds idle, RSS was **335.56 MiB** and heap used 109.82 MiB. No forced GC was used to manufacture a lower peak. CPU user+system time was 11.50 seconds over 30.14 seconds (about 0.38 CPU cores); event-loop p95 was 12.64 ms. MongoDB native CPU peak was 2.44 cores in this soak. Resource counts returned to zero for sessions/cursors/transactions/export slots; the pool had three idle connections before API shutdown and zero after client close. These observations do not prove long-term leak freedom.

| Observation | Measured value |
|---|---:|
| Completed API-worker RSS peak | 348.23 MiB |
| Completed API heap-used / external / ArrayBuffer peaks | 170.08 / 46.06 / 43.21 MiB |
| Failed large CSV retained RSS checkpoint | **at least 405.17 MiB** |
| Failed checkpoint heap used / external / ArrayBuffer | 235.18 / 36.83 / 33.98 MiB |
| Driver RSS peak | 218.42 MiB |
| Separate fixture-process RSS peak | 267.64 MiB |
| Workload MongoDB resident / connection peaks | 849 MiB / 9 |
| Native MongoDB CPU peak | 3.22 cores |
| Longest CPU run above 2.5 cores | two one-second samples; three-sample stop not reached |

Peak values are independent maxima, not simultaneous totals; ArrayBuffers overlap external memory. MongoDB resident peak during workloads was below its 853 MiB idle observation, reflecting deployment-wide memory variation, not negative report memory use. Medium sequential JSON API CPU averaged approximately 0.30 / 0.53 / 0.17 / 0.59 / 0.13 cores in report order, with event-loop p95 10.90 / 12.49 / 11.95 / 14.39 / 11.49 ms. The JSON evidence records CPU microseconds, wall time, sampled heap/external memory and per-phase resources for every completed worker.

No explicit OS per-process memory limit or production container/process sizing was established. The enforced values here are benchmark safety budgets. `apps/api/src/database.js` explicitly configures server selection at 3 seconds but otherwise relies on driver defaults; the benchmark's pool/socket/checkout settings must not be mistaken for production configuration. Multi-process scaling, real auth-store costs and external ingress limits remain unmeasured.

## Failure and timeout acceptance coverage

| Case | Fresh observed result / limitation |
|---|---|
| Invalid filters | 400 on all ten routes |
| ADMIN / FINANCE | Healthy exact 200 responses; real JWT/guard execution, synthetic auth stores |
| VIEWER / anonymous | 403 / 401 on all ten routes |
| Expired / revoked session | 401 on all ten routes; actual expired JWT / synthetic inactive session |
| Invalid financial record | Fresh Mongo negative fixture NOT RUN after stop; pure regressions pass |
| Missing counterpart / invalid parent | Fresh Mongo negative fixtures NOT RUN; pure integrity/export regressions pass |
| Duplicate / orphan ledger | Fresh Mongo negative fixtures NOT RUN; pure regressions pass |
| CSV cancellation during preparation | All five routes aborted, no successful CSV; resource-zero proof in 5.52–8.48 ms |
| JSON TCP disconnect | All five readers continued held database work until explicit release; resource-zero proof 108.26–116.46 ms after abort including an intentional 100 ms hold |
| Slow HTTP consumption / after-header disconnect | NOT MEASURED; wide-response profile not reached |
| Slow Mongo operation | 250 ms driver gate, Account Balance CSV 200 in 268.64 ms; simulated source delay only |
| Closed test MongoClient | Actual client error: JSON/CSV 500 INTERNAL_ERROR, 2.36 / 2.01 ms; no server outage induced |
| CSV user / process capacity | 429 EXPORT_USER_BUSY / 503 EXPORT_CAPACITY_BUSY while two exports held; no automatic retry |
| CSV input-byte / output-byte / history rejection | Fresh Mongo boundary probes NOT RUN; pure Export 119 PASS and retained earlier integration evidence only |
| Configured CSV deadline | Real unchanged 10 s timer with simulated stalled cursor: 503 EXPORT_TIMEOUT in 10010.04 ms; held-to-resource-zero proof 10005.53 ms; no attachment |
| MongoDB timeout | Injected maxTimeMS=1 produced real MongoDB code 50: JSON 500 in 25.00 ms, CSV 500 in 18.23 ms; operation-through-cleanup 27.93 / 20.73 ms |
| Natural maxTimeMS=5000 enforcement | NOT MEASURED: healthy queries did not reach it, no unsafe query manufactured |
| Application HTTP request deadline | Observed requestTimeout=0 and connectionTimeout=0; 12 s harness abort is not a production deadline |
| Transaction cleanup error | Injected reporting exception after a real successful abort: 500, one cleanup-fault record, zero remaining resources; real server cleanup failure NOT MEASURED |

CSV prep cancellation aborts the read context; JSON has no source AbortSignal and may continue read work after disconnect. The JSON timings above include a deliberately held cursor and do not establish a bound for naturally slow disconnected requests. Returning resource counts to zero does not prove active server-command interruption in every transport scenario.

No successful, financially verified CSV was truncated. Cancellation during preparation returned no successful attachment. **No claim is made about slow clients, post-header partial network delivery, backpressure or export-slot lifetime during a long download**; those probes were blocked by the safety stop. A disconnected partial network response cannot be equated with a successful truncated CSV or universally replaced with a JSON error.

## Financial, snapshot and read-only evidence

Healthy JSON and entire CSV results matched independent fixture expectations for exact integers, signed net flows, external versus internal movement, balances, GROUP rollups, unique LEAF totals, persisted Cash In credits, Cash Out debits and two-sided Reallocation conservation. Metadata, deterministic order, complete eligible CSV rows and transaction references were verified. Current policy was not used to reconstruct historical allocation. No correctness defect or successful partial CSV was observed in completed scenarios; deferred corruption cases are not certified by those successes.

Captured command traces verified `readConcern: snapshot`, one transaction identity for each captured response and the pinned primary. Explain is diagnostic and is not itself a concurrent snapshot test. The unchanged snapshot implementation plus existing regression suites remain the source of cross-collection consistency behavior. Independently requested JSON/CSV responses and cursor pages do not share a reusable snapshot; cutoff timestamps do not freeze late commits. No new concurrent-posting or cross-request repeatability guarantee is asserted.

All successful run jobs retained matching pre/post fixture fingerprints. The failed large CSV job did **not** retain its final post-read fingerprint before restoration; its read-only facade/command allowlist and source guards remained active. The runner also did not retain the stopped worker's final done metrics. Its 405.17 MiB checkpoint is therefore a **lower bound**, not a precise lifetime peak. This evidence-finalization gap is recorded, not filled by assumption.

Final restoration verified the original complete data/index fingerprints:

- Core bank: `4b795c4154180515883feac2d48450fdbf18c6c33ce9ce6c0747f1f2e867ef7c`.
- Scale bank: `bead41c4db50e67e501e7f34c5d152bd5a245c28f05904b78f287a52dd0a26a5`.

Owned locks were released. Final retained MongoDB sample showed 839 MiB resident, two monitoring connections, zero open/active transactions and 0.14 CPU cores. This is retained cleanup evidence, not an instruction to reconnect. Private restore/release evidence paths and hashes are in JSON; no more database probes were run after the stop.

## Safety stop and acceptance decision

`NODE_WARNING_APPROACHED` fired in the large CSV worker after twenty completed Allocation Balance CSV responses, following three other report series in that same process. The last retained checkpoint was **424,853,504 RSS bytes (405.17 MiB)**, above 384 MiB and below the 448/512 MiB conservative/hard thresholds at that checkpoint. Heap used was 246,608,104 bytes. Sessions, cursors, transactions and export slots were zero at the completed-group checkpoint. The next Allocation Movement CSV warm-up was prevented. The driver stopped load generation and restored/released the owned fixtures; no retry, ceiling increase, additional Mongo workload or production change followed.

This is a combined-process memory budget failure. It does not identify Allocation Balance CSV alone as the allocation owner and does not establish a memory leak. Large CSV/concurrency, conditional 5k, medium ten-client load, slow clients and fresh corruption/cap probes cannot be accepted from incomplete results.

| Criterion | Decision |
|---|---|
| Medium sampled sequential latency targets | PASS for the measured synthetic series |
| Completed financial correctness / CSV completeness | PASS |
| Successful-job read-only fingerprints / final original restoration | PASS; failed-job post-read hash unavailable |
| Completed session/cursor/transaction/export-slot cleanup | PASS at observed checkpoints; failed worker final metrics unavailable |
| Medium 30 s soak | PASS WITH LIMITATIONS |
| 3k combined-report CSV memory budget | FAIL / BLOCKED |
| Two-export preparation p99 | NOT MEASURED |
| Natural 5 s Mongo timeout / slow HTTP clients | NOT MEASURED |
| Fresh Mongo corruption/cap/byte matrix | INCOMPLETE |
| Production performance acceptance | **BLOCKED / NOT ESTABLISHED** |

## Fresh database-free verification and Git scope

All following checks ran after workload termination without recreating fixtures:

| Check | PASS | FAIL |
|---|---:|---:|
| Benchmark/harness self-tests (existing + load) | 127 | 0 |
| Reporting suites | 356 | 0 |
| Export suites | 119 | 0 |
| Allocation Movement / counterpart integrity suites | 116 | 0 |
| API regression | 2547 | 0 |
| Workspace regression | 4129 | 0 |

These suites overlap; counts must not be added as unique tests. Workspace groups were API 2547, web 1560, contracts 1 and remaining workspace 21. API/web/contracts builds, six changed JavaScript module syntax checks and `git diff --check` passed. Logs and SHA-256 hashes are retained in the private run's `verification-logs` directory and recorded publicly by reference. Prior B3.3 CSV/JSON Mongo integrity results are retained references, not fresh 6D.2C integration counts.

Database-free verification can be reproduced from the repository:

```sh
node --test apps/api/test/*benchmark.test.js
node --test apps/api/test/{cash-flow,account-balance,account-movement,allocation-report,allocation-movement}-read-*.test.js
node --test apps/api/test/report-export-*.test.js
node --test apps/api/test/allocation-movement-read-*.test.js apps/api/test/allocation-counterpart-triage.test.js
npm run test --workspace=@zhr-finance/api
npm test
npm run build
git diff --check
```

The benchmark/test globs run pure tests, not opt-in Mongo integration executables. Individual JavaScript syntax checks use `node --check <file>`. Historical private benchmark evidence requires the explicit isolated setup described above; it cannot be reconstructed from the public aggregate alone, and the mandatory safety stop must not be bypassed to reproduce unfinished profiles.

Final intended scope is one modified file and seven new files, nothing staged:

1. `apps/api/benchmark/allocation-regression-support.mjs`: explicit load-baseline opt-in and fixture factory injection; original behavior remains the default.
2. `apps/api/benchmark/reporting-load-fixtures.mjs`: independent deterministic workload dimensions and exact output oracles.
3. `apps/api/benchmark/reporting-load-policy.mjs`: unchanged Node ceilings, separate Mongo budgets and bounded escalation rules.
4. `apps/api/benchmark/reporting-load-worker.mjs`: real API subprocess, test-only fault gates and resource/command instrumentation.
5. `apps/api/benchmark/reporting-load.mjs`: opt-in owned-fixture runner, bounded loads and cleanup controls.
6. `apps/api/test/reporting-load-benchmark.test.js`: pure fixture/safety/auth self-tests.
7. `docs/performance/reporting-load-failure-acceptance.md`.
8. `docs/performance/reporting-load-failure-results.json`.

No production source, frontend, dependency, index declaration, API/CSV contract or posting implementation changed. No staging, commit or push occurred. The measured benchmark sources remain hash-identical to the retained run artifacts; documentation flags the instrumentation gaps instead of retroactively changing measured code.

## Phase 6D.2D decision framework

Separate proposed targets, measured results and a narrowly accepted synthetic operating envelope. Production readiness requires representative data/history distributions, real authentication/storage/network costs, explicit SLOs, deployment sizing, application/multi-process admission decisions, timeout/cancellation policy and sustained load acceptance.

In particular, JSON Account Balance has no global export-style cap and validates/materializes all accounts and guards before filters/pagination. Selective output cannot be assumed to reduce database work. Any unacceptable envelope requires an explicit cap/query/architecture decision in Phase 6D.2D; no cap or query rewrite is introduced here. Movement history probes and blocking sorts also remain; pagination does not remove integrity work. Performance observations never authorize dropping financial validation.

Recommended decisions, in order:

1. Hold production performance approval. Attribute per-report versus combined long-lived-process heap/native memory under the unchanged ceilings. Decide acceptable dataset/history/process budgets; do not hide this failure by raising limits or forcing GC.
2. Before more measurements, harden failure evidence retention, initialize CSV input-byte counters and replace incomplete driver row-count instrumentation. Preserve this phase's measured source hashes and evidence; rerun only bounded affected probes after the safety decision.
3. Decide whether JSON Account Balance needs explicit bounded global scope or a different read architecture while preserving global integrity, exact complete filtered totals and snapshot behavior. Evaluate Allocation Balance materialization and movement joins/sorts separately.
4. Establish actual production process/pool/auth-store sizing and JSON request/cancellation policy. Decide CSV transport/backpressure/slot lifetime budgets and external ingress deadlines without weakening preparation, record, byte or admission limits.
5. Complete deferred corruption/cap/byte, after-header slow-client and safe timeout probes in an approved scope, then longer bounded soak with representative distribution and homogeneous tail samples. Real failover/server cleanup and production index/load acceptance remain separate work.
