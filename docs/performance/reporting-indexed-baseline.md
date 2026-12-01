# Reporting indexed performance baseline — Phase 6D.2B1

Latest follow-up: see [Near-cap memory diagnostic](#near-cap-memory-diagnostic--completed-2026-12-01). The initial benchmark results and verification are retained below as historical evidence; the follow-up contains the current measurements and verification.

This is a synthetic, isolated baseline, not production performance certification. No production reporting algorithm, HTTP contract, domain index provisioning, or dependency changed. Measurements and limitations below distinguish observations from proposals.

## Reproduce safely

From the repository root, use the installed repository dependencies and Node >=24. No application `.env` is loaded. Ordinary `npm test` runs only the lightweight harness/fixture self-tests, never this runner.

```sh
node --test apps/api/test/reporting-benchmark.test.js

export NODE_ENV=test
export ZHR_BENCH_CONFIG=/absolute/path/to/pinned-test-deployment.json
# Supply a test-only URI privately. Do not put credentials in command history or output.
read -rs 'ZHR_BENCH_URI?Pinned test-only MongoDB URI: '
export ZHR_BENCH_URI
export ZHR_BENCH_DATABASE="zhr_p6d2b1_bench_$(node -e 'process.stdout.write(require("node:crypto").randomBytes(16).toString("hex"))')"
export ZHR_BENCH_WRITE_APPROVAL="$ZHR_BENCH_DATABASE"
export ZHR_BENCH_PROFILE=small
export ZHR_BENCH_SAMPLES=50
export ZHR_BENCH_ROUNDS=2
node apps/api/benchmark/reporting-baseline.mjs
unset ZHR_BENCH_URI ZHR_BENCH_WRITE_APPROVAL
```

`read` above uses the workspace's zsh syntax. Configuration must be a regular, owned, non-symlink 0600 JSON file containing a previously pinned test deployment identity. Existing `zhr-m033b-existing-v1` and minimal `zhr-m033b-isolated-v1` formats are supported. Only identity and test credential allowlists are reused; legacy database reservations/grants are not adopted. `validateConfiguration` validates URI host, forbidden development ports, credentials, auth source, replica set and fingerprint before connecting. `verifyDeployment` then verifies the live process identity, writable primary and replica set. Do not regenerate the allowlist from an untrusted endpoint. No production, staging or development URI is acceptable.

The runner rejects `MONGODB_URI`, `MONGODB_DATABASE`, `MONGODB_DB` and `NODE_OPTIONS`. It checks authenticated identity, deployment database inventory, and absence of both new namespaces. A unique 0700 local reservation precedes writes. Only new `<base>_a` and `<base>_b` databases are created. Fixture writes and index creation are restricted to those databases. No application startup or real posting endpoint is used. Reporting gets read-only collection facades; monitored command allowlists and complete BSON/catalog/index fingerprints check immutability.

Output is private under `infra/m033b/.local/<base>/`: aggregate results, progress, scope and full bounded explain outputs. Database fixtures/evidence are deliberately retained for inspection. There is no automatic database reuse, overwrite, drop, or global cleanup path. Any later fixture removal must identify the exact owned namespaces/reservation and reverify the pinned deployment; never use wildcard cleanup. Cursor, session, timer, HTTP server and export-slot cleanup is performed by the runner. Nothing under `.local` is committed.

## Workloads and correctness

`fixtures.mjs` builds deterministic ObjectIds, equal and distinct posting times, October history and November 2026 monthly transactions, with the report clock fixed at 2026-12-01T00:00:00Z. Month selection is postedAt/WIB. This fixed clock is a reproducibility fixture, not an application time restriction.

| Explicit profile | Accounts | Allocation nodes | Monthly transactions | Selected account / LEAF history |
|---|---:|---:|---:|---:|
| small | 10 | 20 | 100 | 100 each |
| medium | 100 | 100 | 400 | 500 each |
| history | 100 | 100 | 4 | 2,000 each |
| near-cap-1000 | 1,000 | 1,000 | 40 | 100 each |
| near-cap-5000 | 5,000 | 5,000 | 40 | 100 each |
| near-cap | 9,000 | 9,000 | 40 | 100 each |

Never automatically increase size. First run small. Check results and resources, then explicitly select medium. Use `ZHR_BENCH_SAMPLES=5 ZHR_BENCH_ROUNDS=1` for exploratory history/cap steps; these samples support no tail-percentile claims. Progress cap profiles in their listed order. A new random namespace and approval are required each run.

Each four-transaction monthly cycle contains Cash In 1,000 (persisted allocation credits 300/700), Cash Out 100, Book Transfer 100, and Reallocation 50. Historical Cash In supplies additional valid history, independent of monthly volume. Transfers and reallocations have two conserving sides. Current metadata includes BANK/CASH/MARKETPLACE, ACTIVE/INACTIVE accounts, ACTIVE/INACTIVE/ARCHIVED LEAFs and two nested GROUPs. Current inactive metadata does not imply posting-time eligibility. Unused entities have missing guards and zero balances. These are minimal persisted reporting fixtures, not a benchmark of policy entitlement or full posting service serialization.

Before writes, independent checks verify unique identities/entries, foreign keys, nonnegative continuous balances and sequences, final guards and conservation. Every successful measured JSON/CSV response is checked against fixture expectations. All six movement metrics, cash-flow daily/month reconciliation, individual physical balances, unique LEAF totals and both GROUP rollups are checked. CSV SUMMARY and complete DETAIL counts/amounts/ledger transitions must agree; a truncated success fails. JSON pagination intentionally returns only its first page while totals remain complete. Existing regression suites cover pagination traversal and corrupt-data rejection. No integrity path is bypassed for timing.

## Index profiles

A: only implicit `_id_` indexes. This is a diagnostic baseline, not a deployable domain configuration. Fixtures are checked for uniqueness even without secondary constraints.

B: the 13 relevant domain indexes captured by calling existing `ensureIndexes` methods against inert recording stubs. Audits are omitted because no benchmark report reads audit collections. No real repository startup method runs: notably Allocation `ensureIndexes` also initializes hierarchy control and must never be called against the benchmark database. The runner explicitly creates just captured indexes and preserves every existing unique option.

| Collection | Index keys | Unique |
|---|---|---|
| physical_accounts | code:1 | yes |
| physical_accounts | type:1,status:1 | no |
| physical_account_balances | accountId:1 | yes |
| physical_account_ledgers | accountId:1,sequence:1 | yes |
| physical_account_ledgers | transactionId:1,entryNo:1 | yes |
| financial_transactions | transactionNo:1 | yes |
| financial_transactions | postedBy:1,idempotencyKey:1 | yes |
| financial_transactions | postedAt:-1,_id:-1 | no |
| allocations | parentId:1,name:1,_id:1 | no |
| allocations | status:1,parentId:1 | no |
| allocation_ledgers | allocationId:1,sequence:1 | yes |
| allocation_ledgers | transactionId:1,entryNo:1 | yes |
| allocation_balances | allocationId:1 | yes |

Production source requests these via `apps/api/src/server.js` startup repository/service setup. Source declarations do not prove indexes exist on a deployed database. This phase changes no production provisioning and inspects no real financial database.

## Measurement method and limits

Two rounds reverse order: A/B then B/A. Each endpoint has one first-observed request plus 50 warm requests per round/profile. The aggregate has 100 warm observations per endpoint/profile; p50/p95 are empirical nearest-rank values, not confidence bounds. p95 is withheld below 100 successes; p99 below 1,000 successes. True OS/storage-cold measurement is unavailable: inserting fixtures warms caches, and no server restart or OS cache purge is performed. First-observed measurements are labeled accordingly.

Requests exercise real Fastify routes, existing guards/serializers and actual MongoDB snapshot transactions through `app.inject`. Authentication/session storage is synthetic and in memory. Total response timing includes buffered HTTP handling, preparation and serialization, but excludes real network transport and disk download. CSV preparation is measured around the unchanged `ReportExportService.prepare`; projected input usage counts the existing `context.input` calls with BSON sizing, preserving all checks and budgets. Throughput is completed requests divided by batch wall time, including correctness checks. Warm sequential throughput is not a saturation-capacity estimate.

RSS/heap are whole benchmark Node process peaks sampled every 5 ms, with checks at batch endpoints. CPU is process user/system microseconds over each batch. These are not request-isolated allocations or MongoDB CPU measurements, and sub-5-ms transients can be missed. The process retains fixtures/measurement traces, shares a host with other work, and is not GC-reset between A/B. RSS differences must not be attributed causally to indexes. Event-loop delay and sampled export occupancy are retained. Transaction lifetime runs from monitored `startTransaction` to successful commit/abort command completion. Explain is a separate bounded execution, not additive HTTP latency, and not guaranteed to reflect a previously cached request plan.

Default ceilings: 240 seconds per run, 30,000 generated documents per database, 512 MiB Node RSS, four simultaneous clients, 64 MiB allocated database/index storage per database, 1% application error ceiling, four-second observed transaction ceiling, >=10% available host memory and one-minute host load <=2x available CPUs. Any unexpected request failure stops the run, stricter than the configured error-rate allowance. A one-second watchdog closes the client on duration/memory/host-pressure violations; checks also run between samples/batches. The stop is cooperative, not a hard real-time guarantee. macOS availability uses `memory_pressure -Q`, because raw free pages exclude reclaimable memory. Disk headroom must be at least three storage budgets before fixture creation.

All normal export budgets remain enabled: 10,000 rows, 10 MiB projected input/encoded output, 10-second preparation deadline, 5-second source command timeouts, one export per user and two per process. Concurrency uses distinct synthetic users. No global polling, third concurrent export, safety-budget enlargement, query hints, candidate indexes or allowDiskUse changes are used.

## Concurrency and failure cleanup

Per index profile, five repetitions exercise one JSON reader, three simultaneous JSON readers, mixed two JSON plus one CSV, and one/two simultaneous exports for **each** of the five reports. Their small sample counts have no p95/p99 claim. CSV header/record/financial checks run on every success. Session/cursor/export-slot counts must return to zero after each batch.

Cancellation occurs only after a real cursor read. A separate shortened 50-ms deadline scenario tests the unchanged export deadline mechanism; it does not demonstrate enforcement under a real five-second MongoDB overload. Real TCP disconnect uses a loopback ephemeral listener, pauses after a cursor row, destroys the client connection, and checks no attachment/partial response and cleanup within two seconds. Poll granularity is 5 ms, including an initial 10-ms transport wait; observed TCP cleanup times include that wait. Before/after full data/catalog/index fingerprints must match. No timeout is induced by changing production database settings.

## Measured results

Results are generated below from retained synthetic evidence. All amounts are exact integer Rupiah; timings are milliseconds unless specified. See the aggregate companion JSON for sample counts, preparation times, bytes, process resources, concurrency and per-query explain breakdowns. No financial CSV or fixture documents are published.

<!-- MEASURED_RESULTS -->
Measured on Apple M1, 8 available CPUs, 16 GiB RAM, darwin/arm64, Node v24.21.0; MongoDB 8.0.34, wiredTiger, pinned single-member test replica set, WiredTiger configured cache 3571449856 bytes and transaction lifetime parameter 60 seconds. This was a shared laptop, not an isolated CPU allocation.

### small-final: measured synthetic data

Namespace base: `zhr_p6d2b1_bench_36906eedb1df5083dc0c72cc541583bc`. Evidence SHA-256: `f5d56033b94fb826edd997a3bc41d1b3a4efa9990d24033b1f484e34eb15bb63`. Duration 41.37 seconds. Fixture documents per database: 460; BSON bytes: 95275. Available memory 51% → 49%. Data/index storage A: 32768/32768 bytes; B: 32768/299008 bytes.

| JSON endpoint | Warm n A/B | A p50 / p95 | B p50 / p95 | Requests/s A/B | RSS MiB A/B | Errors/timeouts A/B |
|---|---:|---:|---:|---:|---:|---:|
| cash-flow | 100/100 | 4.62 / 6.50 | 4.71 / 6.27 | 206.21/200.06 | 338.8/297.8 | 0,0 / 0,0 |
| account-balances | 100/100 | 4.53 / 6.76 | 4.34 / 8.12 | 207.33/197.16 | 339.5/298.6 | 0,0 / 0,0 |
| account-movements | 100/100 | 23.77 / 27.65 | 21.73 / 26.19 | 41.86/45.75 | 344.6/312.3 | 0,0 / 0,0 |
| allocations | 100/100 | 3.96 / 6.01 | 3.60 / 5.32 | 230.00/268.35 | 345.7/317.6 | 0,0 / 0,0 |
| allocation-movements | 100/100 | 47.90 / 50.31 | 41.12 / 45.42 | 20.90/24.18 | 351.1/325.8 | 0,0 / 0,0 |

| CSV endpoint | Warm n A/B | A total p50 / p95 | B total p50 / p95 | A/B preparation p50 | Encoded / projected input bytes |
|---|---:|---:|---:|---:|---:|
| cash-flow | 100/100 | 4.88 / 6.65 | 5.05 / 6.82 | 4.57/4.75 | 2990 / 6227 |
| account-balances | 100/100 | 4.45 / 7.17 | 4.65 / 6.46 | 4.06/4.10 | 1913 / 1253 |
| account-movements | 100/100 | 25.23 / 28.47 | 23.35 / 26.64 | 24.85/22.96 | 17897 / 34683 |
| allocations | 100/100 | 4.50 / 6.10 | 4.75 / 6.71 | 4.10/4.31 | 3321 / 2447 |
| allocation-movements | 100/100 | 50.57 / 55.01 | 42.95 / 46.63 | 50.11/42.53 | 18106 / 59349 |

| Endpoint | A docs / keys | B docs / keys | Blocking sort A/B | Spills A/B |
|---|---:|---:|---|---:|
| cash-flow.json | 125/0 | 100/100 | true/true | 0/0 |
| account-balances.json | 12/0 | 12/0 | false/false | 0/0 |
| account-movements.json | 9726/101 | 401/401 | true/false | 0/0 |
| allocations.json | 23/1 | 23/1 | false/false | 0/0 |
| allocation-movements.json | 28672/102 | 2552/552 | true/true | 0/0 |
| cash-flow.csv | 125/0 | 100/100 | true/true | 0/0 |
| account-balances.csv | 12/0 | 12/0 | false/false | 0/0 |
| account-movements.csv | 9851/101 | 501/501 | true/false | 0/0 |
| allocations.csv | 23/1 | 23/1 | false/false | 0/0 |
| allocation-movements.csv | 28847/102 | 2652/652 | true/true | 0/0 |

Explain document/key counts above add outer source work and each separately reported foreign lookup once, across the endpoint’s commands. They are separately executed explain observations, not server-profiler counts on every timed request. Full winning plans and stage details are retained in the private explain files; the aggregate JSON includes winning plans, actual scan/index names, sort/spill statistics and lookup counts. No double counting of nested explain totals is performed.

| Profile | Successful checked HTTP responses | RBAC assertions | Max sampled slots | Abort cleanup ms | TCP cleanup ms | Controlled timeout cleanup after first read ms |
|---|---:|---:|---:|---:|---:|---:|
| A | 1150 | 40 | 2 | 1.23 | 11.15 | 50.01 |
| B | 1150 | 40 | 2 | 0.61 | 11.27 | 50.63 |

Data/catalog/index fingerprints matched before/after all reporting work for both profiles. All resources returned to zero, and neither TCP disconnect produced a partial response. No timed request failed or timed out. Concurrency has five repetitions per workload (5 single requests, 10 paired exports, or 15 three-client requests); its p95/p99 are unavailable. Every sequential endpoint has 100 warm observations, plus 2 separately labeled first-observed observations. p99 is unavailable for all measured series. CPU, sampled heap, CSV throughput/preparation p95, transaction lifetimes, first-observed times and full concurrency results are in the companion JSON.

### medium-final: measured synthetic data

Namespace base: `zhr_p6d2b1_bench_ff69bc95bb38467f494b3114c6140871`. Evidence SHA-256: `869b165d1011a822b7c45ccf38caaeef62cfe37314e542b5f6d5ef87d04ae82f`. Duration 202.86 seconds. Fixture documents per database: 2305; BSON bytes: 470956. Available memory 50% → 50%. Data/index storage A: 32768/32768 bytes; B: 32768/331776 bytes.

| JSON endpoint | Warm n A/B | A p50 / p95 | B p50 / p95 | Requests/s A/B | RSS MiB A/B | Errors/timeouts A/B |
|---|---:|---:|---:|---:|---:|---:|
| cash-flow | 100/100 | 7.54 / 9.39 | 6.09 / 9.97 | 129.82/145.94 | 365.8/334.5 | 0,0 / 0,0 |
| account-balances | 100/100 | 5.34 / 11.85 | 4.77 / 7.42 | 162.79/186.02 | 368.6/336.4 | 0,0 / 0,0 |
| account-movements | 100/100 | 131.11 / 141.72 | 75.76 / 84.46 | 7.45/12.96 | 373.5/338.1 | 0,0 / 0,0 |
| allocations | 100/100 | 6.35 / 8.56 | 5.71 / 7.61 | 152.05/170.43 | 367.4/312.2 | 0,0 / 0,0 |
| allocation-movements | 100/100 | 390.46 / 398.23 | 189.20 / 194.43 | 2.56/5.31 | 371.8/321.2 | 0,0 / 0,0 |

| CSV endpoint | Warm n A/B | A total p50 / p95 | B total p50 / p95 | A/B preparation p50 | Encoded / projected input bytes |
|---|---:|---:|---:|---:|---:|
| cash-flow | 100/100 | 7.51 / 10.11 | 7.98 / 9.82 | 7.07/7.68 | 3110 / 12933 |
| account-balances | 100/100 | 6.42 / 9.45 | 6.64 / 9.83 | 5.91/6.15 | 11219 / 11363 |
| account-movements | 100/100 | 144.72 / 148.59 | 82.45 / 89.53 | 144.30/82.02 | 65228 / 140608 |
| allocations | 100/100 | 6.82 / 10.36 | 6.29 / 10.26 | 6.36/5.86 | 13031 / 11593 |
| allocation-movements | 100/100 | 412.24 / 443.54 | 198.78 / 207.29 | 411.72/198.16 | 65534 / 281399 |

| Endpoint | A docs / keys | B docs / keys | Blocking sort A/B | Spills A/B |
|---|---:|---:|---|---:|
| cash-flow.json | 600/0 | 400/400 | true/true | 0/0 |
| account-balances.json | 102/0 | 102/0 | false/false | 0/0 |
| account-movements.json | 181701/501 | 1801/1801 | true/false | 0/0 |
| allocations.json | 103/1 | 103/1 | false/false | 0/0 |
| allocation-movements.json | 682102/502 | 52602/2602 | true/true | 0/0 |
| cash-flow.csv | 600/0 | 400/400 | true/true | 0/0 |
| account-balances.csv | 102/0 | 102/0 | false/false | 0/0 |
| account-movements.csv | 182301/501 | 2301/2301 | true/false | 0/0 |
| allocations.csv | 103/1 | 103/1 | false/false | 0/0 |
| allocation-movements.csv | 683002/502 | 53102/3102 | true/true | 0/0 |

Explain document/key counts above add outer source work and each separately reported foreign lookup once, across the endpoint’s commands. They are separately executed explain observations, not server-profiler counts on every timed request. Full winning plans and stage details are retained in the private explain files; the aggregate JSON includes winning plans, actual scan/index names, sort/spill statistics and lookup counts. No double counting of nested explain totals is performed.

| Profile | Successful checked HTTP responses | RBAC assertions | Max sampled slots | Abort cleanup ms | TCP cleanup ms | Controlled timeout cleanup after first read ms |
|---|---:|---:|---:|---:|---:|---:|
| A | 1150 | 40 | 2 | 1.77 | 11.94 | 49.07 |
| B | 1150 | 40 | 2 | 1.88 | 10.92 | 50.47 |

Data/catalog/index fingerprints matched before/after all reporting work for both profiles. All resources returned to zero, and neither TCP disconnect produced a partial response. No timed request failed or timed out. Concurrency has five repetitions per workload (5 single requests, 10 paired exports, or 15 three-client requests); its p95/p99 are unavailable. Every sequential endpoint has 100 warm observations, plus 2 separately labeled first-observed observations. p99 is unavailable for all measured series. CPU, sampled heap, CSV throughput/preparation p95, transaction lifetimes, first-observed times and full concurrency results are in the companion JSON.

### cap1000: measured synthetic data

Namespace base: `zhr_p6d2b1_bench_c317094601d147f33cd073a70bf74862`. Evidence SHA-256: `b886f99194808b9c52b2af48fff6e9558fcacd86bc787122aa3f25188fcf30d1`. Duration 14.35 seconds. Fixture documents per database: 2415; BSON bytes: 313506. Available memory 52% → 50%. Data/index storage A: 32768/32768 bytes; B: 32768/331776 bytes.

| JSON endpoint | Warm n A/B | A p50 / p95 | B p50 / p95 | Requests/s A/B | RSS MiB A/B | Errors/timeouts A/B |
|---|---:|---:|---:|---:|---:|---:|
| cash-flow | 5/5 | 6.30 / — | 3.48 / — | 150.95/272.76 | 130.8/246.1 | 0,0 / 0,0 |
| account-balances | 5/5 | 55.03 / — | 11.81 / — | 23.78/51.70 | 141.2/246.7 | 0,0 / 0,0 |
| account-movements | 5/5 | 19.30 / — | 14.78 / — | 48.67/68.71 | 141.4/246.8 | 0,0 / 0,0 |
| allocations | 5/5 | 20.04 / — | 13.61 / — | 34.04/67.39 | 173.0/251.6 | 0,0 / 0,0 |
| allocation-movements | 5/5 | 85.35 / — | 75.71 / — | 11.62/13.30 | 175.6/252.1 | 0,0 / 0,0 |

| CSV endpoint | Warm n A/B | A total p50 / p95 | B total p50 / p95 | A/B preparation p50 | Encoded / projected input bytes |
|---|---:|---:|---:|---:|---:|
| cash-flow | 5/5 | 4.21 / — | 2.95 / — | 3.81/2.69 | 2924 / 2395 |
| account-balances | 5/5 | 17.45 / — | 17.34 / — | 16.78/16.87 | 105119 / 113363 |
| account-movements | 5/5 | 19.35 / — | 16.88 / — | 18.86/16.54 | 8610 / 15258 |
| allocations | 5/5 | 22.52 / — | 19.06 / — | 22.01/18.43 | 122228 / 114493 |
| allocation-movements | 5/5 | 88.18 / — | 78.97 / — | 87.51/78.60 | 8795 / 50619 |

| Endpoint | A docs / keys | B docs / keys | Blocking sort A/B | Spills A/B |
|---|---:|---:|---|---:|
| cash-flow.json | 110/0 | 40/40 | true/true | 0/0 |
| account-balances.json | 1002/0 | 1002/0 | false/false | 0/0 |
| account-movements.json | 3621/101 | 281/281 | true/false | 0/0 |
| allocations.json | 1003/1 | 1003/1 | false/false | 0/0 |
| allocation-movements.json | 124202/102 | 100462/462 | true/true | 0/0 |
| cash-flow.csv | 110/0 | 40/40 | true/true | 0/0 |
| account-balances.csv | 1002/0 | 1002/0 | false/false | 0/0 |
| account-movements.csv | 3731/101 | 381/381 | true/false | 0/0 |
| allocations.csv | 1003/1 | 1003/1 | false/false | 0/0 |
| allocation-movements.csv | 124392/102 | 100562/562 | true/true | 0/0 |

Explain document/key counts above add outer source work and each separately reported foreign lookup once, across the endpoint’s commands. They are separately executed explain observations, not server-profiler counts on every timed request. Full winning plans and stage details are retained in the private explain files; the aggregate JSON includes winning plans, actual scan/index names, sort/spill statistics and lookup counts. No double counting of nested explain totals is performed.

| Profile | Successful checked HTTP responses | RBAC assertions | Max sampled slots | Abort cleanup ms | TCP cleanup ms | Controlled timeout cleanup after first read ms |
|---|---:|---:|---:|---:|---:|---:|
| A | 190 | 40 | 2 | 1.15 | 11.72 | 50.15 |
| B | 190 | 40 | 2 | 0.69 | 10.33 | 50.78 |

Data/catalog/index fingerprints matched before/after all reporting work for both profiles. All resources returned to zero, and neither TCP disconnect produced a partial response. No timed request failed or timed out. Concurrency has five repetitions per workload (5 single requests, 10 paired exports, or 15 three-client requests); its p95/p99 are unavailable. Every sequential endpoint has 5 warm observations, plus 1 separately labeled first-observed observations. p99 is unavailable for all measured series. CPU, sampled heap, CSV throughput/preparation p95, transaction lifetimes, first-observed times and full concurrency results are in the companion JSON.

### cap5000: measured synthetic data

Namespace base: `zhr_p6d2b1_bench_16c411dc5930d663d6e89fedb5aa9f9f`. Evidence SHA-256: `4fa7edf6d312d7f8710e6656972ae150a06a805150414f0abd5ec48b54d230d6`. Duration 34.13 seconds. Fixture documents per database: 10415; BSON bytes: 1228171. Available memory 50% → 50%. Data/index storage A: 32768/32768 bytes; B: 32768/532480 bytes.

| JSON endpoint | Warm n A/B | A p50 / p95 | B p50 / p95 | Requests/s A/B | RSS MiB A/B | Errors/timeouts A/B |
|---|---:|---:|---:|---:|---:|---:|
| cash-flow | 5/5 | 5.95 / — | 3.83 / — | 159.90/239.22 | 181.0/322.9 | 0,0 / 0,0 |
| account-balances | 5/5 | 34.73 / — | 35.10 / — | 29.61/29.74 | 238.2/324.3 | 0,0 / 0,0 |
| account-movements | 5/5 | 17.31 / — | 15.32 / — | 56.96/66.08 | 238.8/323.9 | 0,0 / 0,0 |
| allocations | 5/5 | 51.03 / — | 42.34 / — | 18.33/20.78 | 318.6/339.4 | 0,0 / 0,0 |
| allocation-movements | 5/5 | 248.00 / — | 231.57 / — | 4.06/4.28 | 321.1/337.7 | 0,0 / 0,0 |

| CSV endpoint | Warm n A/B | A total p50 / p95 | B total p50 / p95 | A/B preparation p50 | Encoded / projected input bytes |
|---|---:|---:|---:|---:|---:|
| cash-flow | 5/5 | 4.59 / — | 4.78 / — | 4.18/4.23 | 2924 / 2395 |
| account-balances | 5/5 | 48.08 / — | 48.56 / — | 47.31/47.79 | 526452 / 570694 |
| account-movements | 5/5 | 19.70 / — | 19.02 / — | 19.28/18.63 | 8610 / 15258 |
| allocations | 5/5 | 61.52 / — | 57.85 / — | 60.73/57.22 | 607563 / 571827 |
| allocation-movements | 5/5 | 244.33 / — | 240.65 / — | 243.96/240.27 | 8795 / 50619 |

| Endpoint | A docs / keys | B docs / keys | Blocking sort A/B | Spills A/B |
|---|---:|---:|---|---:|
| cash-flow.json | 110/0 | 40/40 | true/true | 0/0 |
| account-balances.json | 5002/0 | 5002/0 | false/false | 0/0 |
| account-movements.json | 3621/101 | 281/281 | true/false | 0/0 |
| allocations.json | 5003/1 | 5003/1 | false/false | 0/0 |
| allocation-movements.json | 528202/102 | 500462/462 | true/true | 0/0 |
| cash-flow.csv | 110/0 | 40/40 | true/true | 0/0 |
| account-balances.csv | 5002/0 | 5002/0 | false/false | 0/0 |
| account-movements.csv | 3731/101 | 381/381 | true/false | 0/0 |
| allocations.csv | 5003/1 | 5003/1 | false/false | 0/0 |
| allocation-movements.csv | 528392/102 | 500562/562 | true/true | 0/0 |

Explain document/key counts above add outer source work and each separately reported foreign lookup once, across the endpoint’s commands. They are separately executed explain observations, not server-profiler counts on every timed request. Full winning plans and stage details are retained in the private explain files; the aggregate JSON includes winning plans, actual scan/index names, sort/spill statistics and lookup counts. No double counting of nested explain totals is performed.

| Profile | Successful checked HTTP responses | RBAC assertions | Max sampled slots | Abort cleanup ms | TCP cleanup ms | Controlled timeout cleanup after first read ms |
|---|---:|---:|---:|---:|---:|---:|
| A | 190 | 40 | 2 | 1.56 | 10.85 | 48.13 |
| B | 190 | 40 | 2 | 1.17 | 11.18 | 50.79 |

Data/catalog/index fingerprints matched before/after all reporting work for both profiles. All resources returned to zero, and neither TCP disconnect produced a partial response. No timed request failed or timed out. Concurrency has five repetitions per workload (5 single requests, 10 paired exports, or 15 three-client requests); its p95/p99 are unavailable. Every sequential endpoint has 5 warm observations, plus 1 separately labeled first-observed observations. p99 is unavailable for all measured series. CPU, sampled heap, CSV throughput/preparation p95, transaction lifetimes, first-observed times and full concurrency results are in the companion JSON.

<!-- END_MEASURED_RESULTS -->

## Safety stop and remaining measurement gaps

The 9,000-account / 9,000-node near-cap attempt was **stopped**, not accepted. Both index profiles completed five sequential warm samples per endpoint; subsequent A-profile RBAC checks reached the configured **536,870,912-byte (512 MiB) Node RSS ceiling**. The original guard assertion identified RSS as the stop condition. It did not retain exact RSS at the failure instant; the prior sequential sampled peaks were 443.8 MiB (A) and 479.2 MiB (B). Neither these peaks nor the threshold should be presented as an exact maximum.

This measures the entire benchmark process, which retains both fixture/measurement state and explain traces. It does not establish that a single production endpoint needs 512 MiB. The ceiling was not increased, and the 2,000-record history workload was not run after this stop. No larger workload was forced. The companion JSON labels the 9,000-entity samples partial/unaccepted, with p95/p99 unavailable; concurrency, final fingerprints and cancellation acceptance were not completed inside that attempt.

A separate **read-only** recheck of both owned failed-run databases verified all 18,415 documents per database against the deterministic fixtures, verified every index definition, and found zero owned operations/cursors and zero open server transactions. No fixture reset or deletion occurred. Namespace: `zhr_p6d2b1_bench_9afa2fe24922f73d2db159f754c67c70`; retained read-only check is `read-only-recheck.json` within its reservation.

A benchmark-only follow-up improved safety-stop diagnostics to record actual observed/configured RSS and write teardown counts after client/server closure. It changes no timed report query, financial calculation or successful-response instrumentation. The full small/medium and exploratory 1,000/5,000 results retain their original harness hashes; a fresh small smoke run of the final diagnostic code passed with zero sessions, cursors and export slots after teardown. Its source hashes and evidence digest are in `followUpSmoke` in the companion JSON.

Additional limitations: all fixture parents are POSTED; status-selectivity, large Cash In allocation fanout, deep hierarchy and concurrent writers are not represented. The history profile is implemented and integrity-tested, but its actual performance is **unmeasured**. No true cold-cache or saturation benchmark, production query-plan verification, MongoDB CPU attribution, production five-second overload enforcement, or 10-MiB boundary throughput claim is made. Existing export budgets remain in place. A next measurement improvement is separate-process near-cap runs with less retained instrumentation, while preserving the same safety ceiling and all correctness checks.

## Ranked bottlenecks and Phase 6D.2B2 procedure

1. Allocation Movement validates and joins selected-LEAF history even when monthly output is tiny. Its counterpart metadata `$expr/$in` join can scan the entire hierarchy per historical row. Test an indexed `_id` equality lookup rewrite separately in a later authorized query phase; preserve both-sided reallocation validation and metadata integrity.
2. Account Movement retains full historical integrity work and monthly aggregation on every cursor page. Existing ledger transaction/sequence indexes are essential; a smaller page is not less source work.
3. Account Balance globally materializes metadata and guards, even with a selective metadata filter. JSON currently lacks export-specific global input caps. Do not push filters in a way that hides global duplicate/orphan corruption.
4. Allocation Balance globally validates/materializes hierarchy and guards before subtree selection. Iterative GROUP rollups are roughly linear, plus sorting; do not describe them as inherently quadratic. A subtree changes output scope, not global reads.
5. CSV preparation and encoding allocate alongside repository/driver data. Row and byte budgets are enforced but are not whole-process RSS or database-work bounds. Process-local capacity is not cluster-wide admission control.

Profile C is **defined, not created or accepted**. Candidates in `indexes.mjs`:

- `financial_transactions {status:1,postedAt:-1,_id:-1}` versus existing posting-date index, varying POSTED selectivity.
- Separate accountId/sourceAccountId/destinationAccountId equality + status + date/ID indexes for account OR branches.
- Separate allocationId/sourceAllocationId/destinationAllocationId + status + type + date/ID indexes for the monthly missing-movement probe.
- Nonunique `allocation_ledgers {transactionId:1,allocationId:1}` for selected-LEAF related-row joins, tested against high Cash In fanout.

In B2, establish a B baseline on identical fixture hashes, add **one** candidate in a fresh isolated C database, record actual listIndexes and explain, reverse measurement order and repeat. Check all ten endpoint outputs, integrity failures, unique constraints, and CSV bytes/semantics before comparing. Quantify index storage and write cost separately; this read-only reporting benchmark cannot measure real posting cost. No blanket acceptance from one small run. Retain existing unique domain constraints and all financial validation. Joined-parent sorting may require a query change rather than an additional base-ledger index.

No production SLO was established. Any proposed latency target needs an agreed hardware/resource budget, representative distribution/history/fanout, cold-cache procedure, concurrent writers and production-authorized index/load acceptance. Broad history, near-cap and saturation results must not be inferred from the small dataset.

## Implementation inventory and fresh verification

Eight new files; no existing tracked file was modified:

| File | Responsibility |
|---|---|
| `apps/api/benchmark/reporting-baseline.mjs` | Explicit opt-in HTTP/MongoDB A/B runner, explain capture, concurrency and cleanup |
| `apps/api/benchmark/fixtures.mjs` | Bounded deterministic datasets and independent financial-integrity checks |
| `apps/api/benchmark/indexes.mjs` | Inert source-index capture; deferred C definitions |
| `apps/api/benchmark/safety.mjs` | Explicit isolation/configuration, host ceilings and read-only fingerprints |
| `apps/api/benchmark/metrics.mjs` | Quantiles, process resource sampling and execution-plan summaries |
| `apps/api/test/reporting-benchmark.test.js` | Default lightweight self-tests; no database connections or heavy benchmarks |
| `docs/performance/reporting-indexed-baseline.md` | Methodology, measured results, stop condition and next-stage plan |
| `docs/performance/reporting-indexed-baseline-results.json` | Aggregate reproducible evidence; no CSV bodies, credentials or fixture documents |

| Fresh verification | PASS | FAIL / skipped / cancelled |
|---|---:|---|
| Harness self-tests (includes six dataset integrity tests) | 32 | 0 / 0 / 0 |
| Existing five Reporting backend suites | 344 | 0 / 0 / 0 |
| Export regression | 119 | 0 / 0 / 0 |
| API regression | 2,435 | 0 / 0 / 0 |
| Workspace regression | 4,017 | 0 / 0 / 0 |

Workspace total: API 2,435 + frontend 1,561 (1,560 Node tests + one mounted DOM suite) + contracts 21. These are test counts, separate from benchmark observations. Four accepted measured datasets × two index profiles checked **5,360 successful HTTP responses** and **320 RBAC assertions**. The final diagnostic smoke adds 380 successful checked HTTP responses and 80 RBAC assertions, with zero post-teardown resources. The incomplete 9,000-entity run is excluded from accepted totals.

`npm run build` passed for API, web production and contracts. `node --check` passed for all six new executable/test modules. `git diff --check` passed; all eight untracked files were additionally checked using `git diff --no-index --check /dev/null <file>` (exit 1 with empty diagnostics denotes the expected new-file difference, not a whitespace failure).

Final baseline remains branch `main`, HEAD `3a7809b08735fb31bf42f4174d49d0a39cf523b8`. Git has zero tracked modifications, eight untracked files and nothing staged. No staging, commit, push, dependency installation, production database access or production index provisioning occurred.

**Recommended next step:** Phase 6D.2B2 should first isolate per-endpoint near-cap memory measurements, then compare C candidates individually against the verified B indexes. Allocation Movement's repeated counterpart metadata scans and history joins are the first query optimization target. Preserve global integrity checks, two-sided Reallocation validation, exact totals and existing budgets. No production-readiness conclusion follows from this baseline.


<!-- MEMORY_DIAGNOSTIC -->

## Near-cap memory diagnostic — completed 2026-12-01

This follow-up preserves all preceding baseline results and the incomplete 9,000-entity evidence. The original 512 MiB assertion checked **the combined benchmark Node process**, which also hosted Fastify, fixtures, request driving, CSV/JSON validation and traces. It did not check MongoDB RSS. The original stop did not retain instantaneous heap/external counters, so a byte-exact attribution of that historical instant is unavailable. These new measurements identify consumers and scaling under separated lifecycles; they do not retroactively prove a particular object caused the old stop.

### Reproduce the diagnostic

Use the original explicit URI/configuration/write-approval gates above, a new random database base for each size, and the repository's declared dependencies. No .env or application startup path is used.

```sh
export ZHR_MEMORY_OPT_IN=RUN_ISOLATED_MEMORY_DIAGNOSTIC
export ZHR_MEMORY_SIZE=1000
export ZHR_MEMORY_SAMPLES=100
node apps/api/benchmark/memory-diagnostic.mjs
```

After reviewing the completed run and host headroom, explicitly choose 3,000, then 5,000 with fresh database bases/approvals. The runner permits only these three sizes; it never automatically escalates or runs 9,000. Existing pure fixture-integrity unit tests remain unchanged and do not create a 9,000-entity database or execute its reporting workload. This diagnostic adds no dependency and is excluded from ordinary unit-test discovery.

### Process and phase separation

The coordinator drives real loopback HTTP, validates response bodies, aggregates small numeric metrics, and samples its own memory. A short-lived seed subprocess separately generates/validates fixtures and inserts data/indexes. A fresh API subprocess is created for **each endpoint and index profile**; it does not generate or retain the catalog fixtures. It reads only a fixed-size ownership/expected-data manifest (under 30 KiB), not the full generated catalog. All financial checks occur outside the measured API process. MongoDB is the existing fingerprint-pinned, shared isolated test deployment. Its reported PID is in its own namespace and must not be treated as a host OS PID.

API stages: module/startup baseline; deployment connection verification; API initialization; three warm-up requests; 100 measured requests; two-second natural idle; one diagnostic GC and 100-ms settling period; RBAC; separate bounded explain; cleanup. Seed stages distinguish generation, independent financial validation, fixture insertion, index setup, reference release and cleanup. Before/after snapshots and CPU/event-loop statistics are retained per stage. A/B use fresh API processes with identical Node flags, pool bounds, data and sampling; JSON runs A then B, CSV B then A. There is one series per endpoint/profile/size, not an independently repeated causal experiment.

Node RSS, heapUsed, heapTotal, external and ArrayBuffer counters are sampled every 5 ms and at lifecycle/source checkpoints. Host OS child RSS is corroborated every 200 ms. The earliest JS snapshot follows initial static module imports; it is not bare-Node memory. Peaks can miss shorter transients. Source checkpoints cover array reads, repository results, CSV source DTOs and encoded Buffer lifetime. Driver command replies record batch rows/bytes, getMore counts and query timeouts. Cursor lifetime is creation through the driver's close event; this can precede consumption of locally buffered documents. Transaction lifetime is first snapshot command through commit/abort acknowledgement.

The optional GC observation is **after** timed samples, never between them. It identifies collectible heap, not a production GC strategy. Latencies now use real buffered loopback transport; the older app.inject timings are not directly comparable. Correctness validation, OS sampling, IPC and the shared laptop also affect throughput/latency. MongoDB resident/cache counters are sampled before/after jobs, not at 5-ms frequency; they cannot measure every transient server aggregation peak. Final evidence-file serialization is outside the parent probe's final cleanup snapshot.

Warning: **384 MiB**; conservative stop: **448 MiB**; unchanged hard-stop policy: **512 MiB**, applied independently to diagnostic Node actors. The OS monitor terminates a child observed at the hard ceiling. These are sampled stop policies, not an OS-enforced instantaneous RSS reservation. Host availability, CPU-load, storage, record, 240-second coordinator, 120-second worker and existing query/export limits remain enabled. No process was allowed a larger RSS budget. Per-process separation improves attribution; its separate process peaks must not be summed as though they occurred simultaneously or claimed as a reduction in total machine memory.

### Completed scales and observed process memory

| Entities (accounts and nodes) | Monthly tx / selected history | Coordinator RSS MiB | Fixture RSS MiB | Maximum API RSS MiB | Mongo observed resident MiB | Seconds | Status |
|---|---:|---:|---:|---:|---:|---:|---|
| 1000 | 40 / 100 | 165.2 | 110.3 | 299.2 | 525 | 130.83 | PASS |
| 3000 | 40 / 100 | 240.2 | 138.4 | 342.8 | 525 | 172.58 | PASS |
| 5000 | 40 / 100 | 249.9 | 174.9 | 388.8 | 525 | 225.21 | PASS |

All three complete profiles contain 100 warm samples per endpoint/index profile (6,000 timed requests in total), plus warm-up, RBAC and bounded concurrency. p95 is the empirical nearest-rank value; p99 is unavailable. No new run was aborted. The 5,000-node Allocation Balance process crossed the 384 MiB warning, while remaining below 448 MiB. Scaling stopped at 5,000. No 9,000-entity database/reporting benchmark was rerun.

Each size has only two nonzero physical guards and two nonzero LEAF guards; remaining valid missing guards resolve to zero. This isolates catalog/hierarchy scaling, **not dense-guard scaling**. All selected histories contain 100 entries, including 30 selected monthly movements, across 40 monthly transactions. Larger selected histories, large Cash In fanout, deeper hierarchies and concurrent writers remain unmeasured. The two index profiles are the unchanged A implicit-index baseline and B thirteen source-declared domain indexes; no C index was created.

### Per-endpoint observed API RSS

MiB, A / B, sampled over the API lifecycle (request-only peaks are separately recorded in each job’s measurement stage).

| Endpoint | 1,000 A/B | 3,000 A/B | 5,000 A/B |
|---|---:|---:|---:|
| account-balances.json | 282.3 / 273.6 | 327.7 / 321.8 | 350.4 / 341.6 |
| account-balances.csv | 284.2 / 282.5 | 315.0 / 321.3 | 340.3 / 347.2 |
| allocation-movements.json | 135.8 / 136.2 | 135.1 / 135.3 | 135.2 / 136.1 |
| allocation-movements.csv | 167.3 / 170.2 | 170.8 / 170.8 | 158.0 / 162.5 |
| account-movements.json | 130.6 / 131.1 | 131.1 / 130.7 | 131.9 / 131.1 |
| account-movements.csv | 168.5 / 169.9 | 167.9 / 169.0 | 168.6 / 168.5 |
| allocations.json | 282.5 / 295.7 | 329.8 / 329.6 | 381.5 / 386.6 |
| allocations.csv | 299.2 / 297.0 | 323.7 / 342.8 | 378.8 / 388.8 |
| cash-flow.json | 126.2 / 125.6 | 126.0 / 126.5 | 126.2 / 125.3 |
| cash-flow.csv | 127.4 / 127.7 | 127.7 / 127.9 | 128.0 / 127.6 |

### 5,000-entity endpoint detail

Memory cells show **heapUsed / heapTotal / external / ArrayBuffers**, MiB. ArrayBuffers are included in external; do not add them together. CPU is API measurement-stage user+system milliseconds; event-loop delay is that stage’s p95 milliseconds.

| Endpoint | Profile | Latency p50 / p95 ms | Memory peaks MiB | CPU ms | Loop p95 ms | Tx / cursor max ms |
|---|---|---:|---:|---:|---:|---:|
| account-balances.json | A | 30.36 / 35.75 | 170.5 / 255.8 / 30.9 / 27.0 | 3032.21 | 22.28 | 41.77 / 21.12 |
| account-balances.json | B | 30.58 / 36.91 | 163.3 / 249.6 / 31.0 / 27.3 | 3010.37 | 22.23 | 38.03 / 20.72 |
| account-balances.csv | A | 55.15 / 59.44 | 176.8 / 247.1 / 32.5 / 29.6 | 4994.91 | 31.60 | 52.54 / 25.13 |
| account-balances.csv | B | 54.38 / 60.41 | 184.8 / 254.3 / 32.6 / 29.7 | 4918.78 | 30.98 | 59.65 / 25.13 |
| allocation-movements.json | A | 242.74 / 255.95 | 40.3 / 59.1 / 22.4 / 19.5 | 1621.37 | 11.42 | 347.46 / 337.37 |
| allocation-movements.json | B | 234.42 / 237.85 | 40.3 / 59.1 / 22.4 / 19.6 | 1587.24 | 11.41 | 248.39 / 241.05 |
| allocation-movements.csv | A | 246.99 / 253.64 | 53.1 / 93.1 / 22.8 / 19.9 | 1872.24 | 11.41 | 281.05 / 270.39 |
| allocation-movements.csv | B | 237.76 / 242.02 | 53.1 / 93.1 / 22.8 / 19.9 | 1863.67 | 11.42 | 244.95 / 234.44 |
| account-movements.json | A | 16.45 / 18.27 | 39.9 / 60.9 / 22.9 / 20.1 | 538.16 | 11.03 | 19.00 / 9.26 |
| account-movements.json | B | 15.44 / 17.63 | 40.0 / 61.4 / 22.9 / 20.1 | 530.40 | 11.41 | 19.83 / 9.16 |
| account-movements.csv | A | 18.07 / 20.87 | 60.7 / 101.4 / 25.1 / 22.2 | 741.80 | 11.01 | 19.65 / 9.27 |
| account-movements.csv | B | 17.21 / 22.73 | 60.5 / 101.6 / 25.1 / 22.2 | 700.16 | 11.30 | 28.35 / 12.00 |
| allocations.json | A | 49.28 / 55.99 | 214.7 / 285.9 / 30.0 / 27.1 | 5020.00 | 20.33 | 53.92 / 24.03 |
| allocations.json | B | 50.64 / 57.41 | 212.2 / 289.1 / 30.0 / 27.1 | 5148.51 | 21.14 | 52.92 / 23.71 |
| allocations.csv | A | 69.48 / 77.06 | 211.8 / 281.7 / 32.4 / 29.5 | 6911.23 | 30.83 | 67.20 / 24.48 |
| allocations.csv | B | 70.80 / 80.30 | 211.9 / 290.1 / 33.6 / 30.7 | 6912.50 | 31.88 | 70.75 / 27.36 |
| cash-flow.json | A | 4.80 / 6.20 | 36.5 / 57.6 / 21.5 / 18.7 | 291.04 | 10.90 | 6.76 / 4.35 |
| cash-flow.json | B | 4.81 / 6.85 | 36.5 / 58.1 / 21.5 / 18.7 | 281.46 | 10.99 | 7.77 / 3.26 |
| cash-flow.csv | A | 5.67 / 7.45 | 37.4 / 58.9 / 22.0 / 19.2 | 339.52 | 10.91 | 10.37 / 5.75 |
| cash-flow.csv | B | 5.73 / 7.14 | 38.0 / 59.1 / 22.0 / 19.2 | 334.77 | 10.75 | 6.78 / 4.23 |

### Idle, collection and memory consumers

| 5,000 endpoint | Profile | Post-natural-idle heap MiB | Post-diagnostic-GC heap MiB | Idle RSS / post-GC RSS MiB | Largest driver batch rows / bytes | Encoded CSV bytes |
|---|---|---:|---:|---:|---:|---:|
| account-balances.json | A | 82.3 | 19.6 | 350.3 / 349.7 | 4899 / 587522 | — |
| account-balances.json | B | 104.1 | 19.5 | 341.2 / 341.0 | 4899 / 587522 | — |
| account-balances.csv | A | 124.7 | 19.9 | 339.7 / 339.2 | 4899 / 587522 | 526452 |
| account-balances.csv | B | 119.8 | 19.9 | 346.7 / 346.3 | 4899 / 587522 | 526452 |
| allocation-movements.json | A | 32.4 | 22.6 | 135.0 / 135.1 | 100 / 48627 | — |
| allocation-movements.json | B | 32.5 | 22.6 | 135.5 / 135.7 | 100 / 48627 | — |
| allocation-movements.csv | A | 37.6 | 22.8 | 157.8 / 157.8 | 100 / 48627 | 8795 |
| allocation-movements.csv | B | 37.6 | 22.8 | 162.2 / 162.3 | 100 / 48627 | 8795 |
| account-movements.json | A | 39.8 | 22.0 | 131.7 / 131.8 | 30 / 13077 | — |
| account-movements.json | B | 39.1 | 22.0 | 130.9 / 131.1 | 30 / 13077 | — |
| account-movements.csv | A | 60.7 | 22.6 | 168.4 / 168.5 | 100 / 13077 | 8610 |
| account-movements.csv | B | 60.5 | 22.6 | 168.1 / 168.3 | 100 / 13077 | 8610 |
| allocations.json | A | 25.3 | 19.9 | 377.8 / 376.1 | 4899 / 588420 | — |
| allocations.json | B | 34.0 | 19.8 | 380.7 / 380.7 | 4899 / 588420 | — |
| allocations.csv | A | 83.6 | 20.1 | 378.2 / 377.0 | 4899 / 588420 | 607563 |
| allocations.csv | B | 106.4 | 20.2 | 387.5 / 386.3 | 4899 / 588420 | 607563 |
| cash-flow.json | A | 35.2 | 21.8 | 125.8 / 125.9 | 20 / 2482 | — |
| cash-flow.json | B | 35.7 | 21.8 | 125.2 / 125.2 | 20 / 2482 | — |
| cash-flow.csv | A | 34.1 | 22.1 | 127.8 / 127.8 | 20 / 2482 | 2924 |
| cash-flow.csv | B | 34.1 | 22.1 | 127.4 / 127.5 | 20 / 2482 | 2924 |

Account Balance reads the entire metadata set and guards before producing its page/CSV. Batch size grows from 899 to 2,899 to 4,899 documents after the initial batch, despite JSON returning only 50 rows. Allocation Balance similarly materializes/validates the complete hierarchy, builds GROUP rollups and serializes a complete node result. Those global paths produce the largest temporary JS heaps. Guard work stays almost constant in this sparse fixture. Existing indexes do not remove those global reads, and memory differences between A/B should not be interpreted as index-caused savings.

Substantial heap disappears after diagnostic GC while RSS/heap capacity often remain high. This supports collectible temporary objects and allocator/V8 page retention in these bounded runs; it is not proof of a leak or proof that longer runs cannot leak. Installed `node_modules/bson/lib/bson.node.mjs:4753` defines a 17 MiB module-level serialization buffer, explaining a fixed portion of external/ArrayBuffer baseline. That is reserved Buffer storage, not 17 MiB of separately additive RSS. CSV DTO/encoding snapshots and exact encoded-byte sizes show additional temporary source objects, strings and Buffers. Numeric source checkpoints are high-water observations across requests; subtracting unrelated maxima cannot identify an exact per-class retained byte count. No heap dump or live-object census was taken.

Allocation Movement JSON RSS remains roughly flat with this fixed 100-entry history, while query work/latency grows with catalog size. The MongoDB join executes on the server and returns bounded matching metadata, not the entire hierarchy to Node. CSV adds source/encoded objects without changing the persisted allocation calculations. Compare all phase snapshots and source checkpoints in the aggregate JSON rather than treating latency as a memory proxy.

### Explain correlation and concurrency

| Scale | Profile | Allocation history outer docs / keys | Metadata lookup docs / keys | Joined sort estimate bytes | Max API RSS JSON / CSV MiB |
|---|---|---:|---:|---:|---:|
| 1000 | A | 190 / 0 | 100000 / 0 | 80120 | 135.8 / 167.3 |
| 1000 | B | 100 / 100 | 100000 / 0 | 80120 | 136.2 / 170.2 |
| 3000 | A | 190 / 0 | 300000 / 0 | 80120 | 135.1 / 170.8 |
| 3000 | B | 100 / 100 | 300000 / 0 | 80120 | 135.3 / 170.8 |
| 5000 | A | 190 / 0 | 500000 / 0 | 80120 | 135.2 / 158.0 |
| 5000 | B | 100 / 100 | 500000 / 0 | 80120 | 136.1 / 162.5 |

A/B explains still show global Account/Allocation Balance collection reads; B helps transaction/ledger lookups but the Allocation Movement counterpart metadata join still scans the catalog per selected history entry. The joined-parent sort remains. No spill was observed. Explain estimates are server execution observations, not Node heap allocations, and full winning plans are retained privately under each reservation in bounded explain JSON files. Source projections/batch statistics and individual lookup work are retained in the aggregate evidence.

Concurrency runs begin only after all single-endpoint jobs have passed. Five repetitions of each pair use two JSON requests, JSON+CSV, or two CSV exports from distinct permitted users. They are ten observations per pair, so no p95/p99 claim. A fresh API process handles these short tests; its lower peak than a 100-request single-endpoint series is **not** evidence that concurrency reduces memory.

| Scale | Profile | Two JSON RSS MiB | JSON+CSV RSS MiB | Two CSV RSS MiB | Cleanup sessions/cursors/slots |
|---|---|---:|---:|---:|---|
| 1000 | A | 132.8 | 170.2 | 182.9 | 0 / 0 / 0 |
| 1000 | B | 133.1 | 161.4 | 184.2 | 0 / 0 / 0 |
| 3000 | A | 173.4 | 239.4 | 265.9 | 0 / 0 / 0 |
| 3000 | B | 173.5 | 220.4 | 274.5 | 0 / 0 / 0 |
| 5000 | A | 204.4 | 271.6 | 304.8 | 0 / 0 / 0 |
| 5000 | B | 209.5 | 291.3 | 294.8 | 0 / 0 / 0 |

Every completed API process closed tracked cursors/sessions and released export capacity. Final full collection/catalog/index fingerprints matched after each scale; MongoDB reported zero open transactions at final observation. No successful partial CSV, application error or query timeout occurred. Every normal response was checked for financial totals, current account balances, LEAF balances and GROUP rollups; complete CSV detail counts/identities/amounts and movement transitions were verified. RBAC remained ADMIN/FINANCE allowed, VIEWER 403, anonymous 401. No real posting, policy/hierarchy mutation, production database access or candidate index provisioning occurred.

### Boundaries and Phase 6D.2B2 recommendation

The largest completed test is **5,000 accounts plus 5,000 allocation nodes**, sparse guards, 100 selected history records, 40 monthly transactions, 100 sequential measurements per endpoint/profile and short two-client concurrency. This is a synthetic tested boundary, not a production-supported maximum. The warning at 5,000 warrants stopping growth; 5,001–9,000, dense guards, larger histories, long soaks and production load remain unaccepted. MongoDB residency is shared with retained isolated fixtures; its before/after maxima do not certify a dedicated database working set.

Keep fixture construction/response validation outside measured API processes, avoid accumulating traces, record lifecycle/GC observations, and use explicit process ceilings/admission control. Do not introduce forced GC into production request handling or change financial validation based on this diagnostic. Account and Allocation Balance global materialization/serialization merit a separate bounded-read design review that preserves global corruption detection and authoritative totals.

Profile C is ready for **bounded experimental comparison**, not acceptance. Begin B2 with the same process-separated A/B baseline, then evaluate candidate indexes one at a time. Prioritize Allocation Movement counterpart metadata access and join work; its existing `$expr/$in` predicate may require a carefully tested query rewrite rather than another index. Keep snapshots, two-sided Reallocation validation, full-history integrity, complete totals, row/byte budgets and all unique constraints. Retest dense guards/history/fanout before increasing scale or certifying performance.


### Diagnostic implementation scope and fresh verification

The five original benchmark modules (`fixtures.mjs`, `indexes.mjs`, `metrics.mjs`, `reporting-baseline.mjs`, `safety.mjs`) still match their original retained source hashes. This task adds only:

- `apps/api/benchmark/memory-diagnostic.mjs`: process coordinator, loopback HTTP client, correctness checks, OS child RSS monitoring and read-only verification.
- `apps/api/benchmark/memory-worker.mjs`: isolated seed/API/verification subprocess lifecycles and query/source memory instrumentation.
- `apps/api/benchmark/memory-support.mjs`: memory probe, bounded size policy, compact expected manifest and financial-response assertions.

It updates `apps/api/test/reporting-benchmark.test.js` and the two existing performance report/evidence files. Existing tests/assertions remain; nine focused diagnostic self-tests were added. All eleven pending files are intentional benchmark/test/documentation files. The aggregate JSON contains numeric measurements and metadata, not database dumps, CSV bodies, cookies, URIs or credentials. Full private measurement/explain artifacts and synthetic databases remain in their owned ignored reservations; no heap dump, temporary data file or dependency was added to the source inventory.

| Fresh diagnostic verification | PASS | FAIL / skipped / cancelled |
|---|---:|---|
| Harness self-tests, including fixture integrity and three diagnostic-size checks | 41 | 0 / 0 / 0 |
| Existing Reporting regression | 344 | 0 / 0 / 0 |
| Export regression | 119 | 0 / 0 / 0 |
| API regression | 2,444 | 0 / 0 / 0 |
| Workspace regression | 4,026 | 0 / 0 / 0 |

Workspace: API 2,444 + frontend 1,561 (1,560 Node + one mounted DOM suite) + contracts 21. All 66 measured API processes (20 endpoint jobs plus two concurrency jobs per size) ended with zero tracked sessions/cursors/export slots. Three additional isolated seed processes and three read-only verification processes completed successfully. Each scale checked 2,200 HTTP responses: 2,160 successful read-only reports and 40 expected RBAC denials, including 80 RBAC assertions. That is 6,600 HTTP responses across the three accepted diagnostic profiles, separate from the earlier small smoke and unit-test counts.

API, web production and contracts builds passed. All nine benchmark/test executable modules passed syntax checks; tracked and all eleven untracked files passed whitespace checks. Production source and dependency manifests remain unchanged.

Final Git: `main`, HEAD `3a7809b08735fb31bf42f4174d49d0a39cf523b8`, zero tracked modifications, eleven untracked benchmark/test/documentation files, nothing staged. No staging, commit or push occurred. No reporting repository, financial calculation, production index, API contract, ledger or balance mutation was introduced.
