# Reporting candidate index comparison — Phase 6D.2B2

Synthetic, isolated measurements only. No production read algorithm, query, API, financial posting, index declaration, dependency or database configuration was changed. Candidate acceptance below means eligibility for an explicitly scoped Phase 6D.2B3 implementation, not production performance certification.

## Environment, isolation and reproduction

Baseline: `main`, `bf2247f8707eaaee09c3ddd0a7768963f396f233`. The prior indexed baseline and separated memory evidence remain in `reporting-indexed-baseline.md` and its aggregate JSON. Comparisons reuse the fingerprint-pinned test replica set, explicit test URI/configuration, owned new namespaces, forbidden application connection overrides, and no `.env` fallback. A new random base is mandatory for each experiment. The existing `zhr_p6d2b1_bench_<32hex>` isolation namespace format is retained for compatibility with its strict guards; each new ownership manifest additionally identifies its B2 experiment and workload. `_a` is Profile **B**, `_b` is Profile **C** in candidate mode; this mapping is explicit and does not change original A/B benchmark mode.

Both databases retain all thirteen relevant source-declared indexes, including all nine unique constraints. C adds exactly one candidate, or the explicitly identified three-index OR group. Metadata C uses the same indexes as B and changes only the test facade's allocation metadata lookup. Nothing invokes application startup or its real `ensureIndexes` paths; index declarations are captured against inert recording stubs. No index is dropped, no existing namespace is adopted, and no automatic database deletion is provided. Synthetic databases and detailed artifacts are retained in their owned ignored reservations.

Use installed repository dependencies, Node >=24 and the original documented explicit `ZHR_BENCH_CONFIG`, private `ZHR_BENCH_URI`, random `ZHR_BENCH_DATABASE` and matching `ZHR_BENCH_WRITE_APPROVAL` gates. The config must pin a trusted test deployment independently of the endpoint; do not regenerate a fingerprint from an untrusted connection. Then:

```sh
export NODE_ENV=test
export ZHR_CANDIDATE_OPT_IN=RUN_ISOLATED_INDEX_COMPARISON
export ZHR_CANDIDATE_ID=related
export ZHR_CANDIDATE_WORKLOAD=core
export ZHR_CANDIDATE_SAMPLES=100
export ZHR_CANDIDATE_HTTP_SAMPLES=100
node apps/api/benchmark/candidate-comparison.mjs
```

Use a fresh base/approval for each case in the measured inventory. Optional `ZHR_CANDIDATE_NEGATIVE` selects an explicit named corruption fixture; those tests do not contribute latency percentiles. Optional `ZHR_CANDIDATE_CUTOFF=2026-11-01T18:00:00.000Z` verifies cutoff-exclusive filtering on a deterministic static fixture. Supported candidate/workload names are strict allowlists. Standard `npm test` runs pure self-tests, not opt-in database workloads. No external project packages, global dependencies, manually copied modules, or credential-bearing fixture files are required in source.

## Workloads and financial validity

The deterministic generator reuses catalog/hierarchy shapes and valid ObjectId/transaction-number/idempotency formats, then independently builds continuous physical and allocation ledgers from the ordered persisted transaction fixtures. Every Cash In is IDR 10,000, distributed exactly across the chosen number of LEAFs; integer remainder is preserved. Cash Out is 100, Book Transfer 100, and Reallocation 50. Transfers and reallocations have conserving sides. Historical transfer/reallocation extensions independently vary selected physical and allocation history. Related-account frequency and transfer direction vary, and equal timestamp groups exercise stable ID tie ordering.

An independent verifier checks IDs/owners, positive exact movements, sequences, before/after continuity, final guards, unique transaction entries, per-transaction conservation, unique LEAF totals and GROUP rollups. Benchmarks fail before writes if valid fixtures exceed 30,000 documents or 10 MiB of BSON input. Resource-bounded non-POSTED decoys have no ledger or guard effects; they exercise reporting status selection and do not model a new financial void workflow. All normal financial expectations are computed from persisted synthetic data, not current allocation policy.

| Workload | Accounts / nodes | Monthly POSTED | Monthly VOIDED | Cash In fanout | Related cycle stride | Extra physical / allocation history | Equal-time cycle group |
|---|---:|---:|---:|---:|---:|---:|---:|
| core | 1,000 / 1,000 | 40 | 0 | 2 | 1 | 0 / 0 | 2 |
| fanout | 1,000 / 1,000 | 80 | 0 | 50 | 2 | 20 / 30 | 8 |
| scale | 3,000 / 3,000 | 80 | 0 | 20 | 4 | 30 / 50 | 4 |
| posted100 | 1,000 / 1,000 | 400 | 0 | 2 | 10 | 20 / 20 | 4 |
| posted10 | 1,000 / 1,000 | 400 | 3,600 | 2 | 10 | 20 / 20 | 4 |

The fanout/scale cases also replace some physical-transfer cycles with additional reallocations. Actual selected history and monthly movement counts are recorded in each evidence entry; the generator's base history setting must not be mislabeled as the realized selected-account history. All metadata statuses remain represented. Unlike the initial sparse guard baseline, fanout creates 20 or 50 nonzero LEAF guards. Larger/dense guard populations are still not certified.

## Candidate definitions and rationale

| Identifier | Test-only C addition/change |
|---|---|
| related | Nonunique `allocation_ledgers {transactionId:1, allocationId:1}` |
| metadata | Two type-gated equality lookups on existing `allocations._id_`, followed by a set union; no added index |
| cashflow | `financial_transactions {status:1, postedAt:-1, _id:-1}` |
| account-id | `financial_transactions {accountId:1, status:1, postedAt:-1, _id:-1}` |
| account-source | Same suffix with `sourceAccountId:1` prefix |
| account-destination | Same suffix with `destinationAccountId:1` prefix |
| account-group | The three account candidates together, after separate comparisons |
| probe-id | `financial_transactions {allocationId:1, status:1, type:1, postedAt:-1, _id:-1}` |
| probe-source | Same suffix with `sourceAllocationId:1` prefix |
| probe-destination | Same suffix with `destinationAllocationId:1` prefix |
| probe-group | The three allocation candidates together, after separate comparisons |

Account Movement matches POSTED/month plus an OR of account/source/destination identity, then orders by postedAt and ID descending. The mandatory-entry probe matches POSTED/month plus CASH_OUT allocation identity, or REALLOCATION source/destination identity. Equality keys precede the date range. The groups are justified experiments because all OR branches require coverage; individual indexes are tested first. Existing unique transaction/ledger indexes remain unchanged in every variant.

The metadata rewrite is explicitly a **QUERY REWRITE CANDIDATE**. It retains the parent transaction and related-ledger pipelines, selected-LEAF history, type gate, metadata fields, and two-sided reallocation validation. Set union preserves the original membership behavior for a repeated source/destination identity; it does not fabricate a second owner. Only semantically unordered nested metadata/ledger arrays are normalized for raw-query hashing. Parent row ordering, IDs, financial values, API/CSV ordering and byte hashes remain exact.

The original correlated metadata `$expr/$in` membership predicate does not provide a simple `_id` equality bound in the observed plans. MongoDB's documentation describes index support for specific comparison operators inside correlated `$expr` and for explicit local/foreign equality matches; it does not promise an indexed `$in` membership join. The decisive evidence here is the actual scan/index plan, not index existence. See the [MongoDB 8.0 `$lookup` reference](https://www.mongodb.com/docs/v8.0/reference/operator/aggregation/lookup/).

## Measurement method

Measured environment: Apple M1, 8 available CPUs, 16 GiB RAM, macOS arm64, Node v24.21.0, MongoDB 8.0.34. MongoDB is the fingerprint-verified isolated shared test replica set.

Fixtures/indexes are set up in a separate seed subprocess. Each B/C round has a fresh API/query subprocess; a separate coordinator drives real loopback HTTP and validates bodies. Source/index setup, generic write probes and explains are outside timed request samples. The same Node flags, server, logical fixture, filters, pipelines (except the named metadata rewrite), two warm-up target queries, concurrency=1 and resource ceilings apply to B and C. Order reverses: B/C then C/B. Database target queries are warmed equally after fixture creation. HTTP routing/authentication has no separate warm-up: first-request initialization is included equally in both profiles. This is two serial rounds on a shared laptop, not a controlled production trial.

Direct query time includes one snapshot transaction, aggregation consumption, driver/network and commit, but excludes canonical result hashing and separate explain. It is not pure server CPU. HTTP time includes response transport/body receipt; validation and IPC telemetry wait follow the captured duration. API CPU/memory phase counters include monitoring and raw-query hashing. The B1 app.inject timings are not directly comparable. Per-round p50 plus aggregate p50/p95 and exact sample counts are reported; p95 requires 100 observations, p99 requires 1,000 and is not published here. Brief corroborating HTTP cases intentionally have no p95 claim. Timed query work and total HTTP latency are separate measurements.

Actual executionStats capture winning plans, scan/index names, documents/keys examined, lookup work, OR/merge/dedup operators, blocking sorts, sort estimates and spills. Full raw explains remain in private owned reservations; structured summaries are included in the public aggregate. Node memory is sampled every 5 ms and OS child RSS every 200 ms. Before/after MongoDB resident/cache readings are separate coarse observations, not instantaneous aggregation peak memory. Snapshot read concern is asserted on actual commands. Each response/request has its own snapshot; no repeatable snapshot or late-commit freezing across retries/requests is claimed.

Warning/stop/hard policies remain **384/448/512 MiB**, with host memory/CPU, source timeouts, export row/input/output/admission budgets and bounded experiment durations intact. No 5,000 or 9,000 workload is needed for this targeted comparison; the prior 5,000 warning is not bypassed. Any failed equivalence/resource check stops a run. Data and index fingerprints must match before/after reads, including the test-only write-probe collection.

A separate `_candidate_write_probe` collection uses generic deterministic index-key records, not financial postings. Three batches of 1,000 records per variant measure bounded synthetic insert cost with the relevant B indexes and optional C additions already present. It never feeds reports or changes ledger/balance collections. The probe's key shapes and three samples cannot establish production posting overhead or reliable tail latency. Candidate build time is separately observed on the populated target collection; small-fixture index sizes are not production sizing estimates. Additional index maintenance remains a real operational cost even when noisy probe timings appear faster.

<!-- CANDIDATE_RESULTS -->
## Measured results

All figures below are from actual isolated runs. Direct time includes aggregation consumption plus its snapshot transaction. HTTP rows show total response duration separately. A dash means the sample count does not support p95; no p99 is reported. Exact definitions, per-round values, plans, CPU/memory/source checkpoints, index sizes and write batches are in the companion aggregate JSON.

| Candidate / workload | Query n B/C | Direct B p50 / p95 ms | Direct C p50 / p95 ms | JSON B / C p50 ms (n each) | CSV B / C p50 ms (n each) |
|---|---:|---:|---:|---:|---:|
| related / core | 100/100 | 71.40 / 75.41 | 71.82 / 74.79 | 78.89 / 78.77 (100) | 81.71 / 81.90 (100) |
| metadata / core | 100/100 | 71.46 / 74.81 | 37.62 / 40.10 | 78.76 / 43.69 (100) | 81.65 / 46.59 (100) |
| related / fanout | 100/100 | 178.02 / 181.54 | 179.10 / 183.91 | 190.45 / 191.50 (20) | 198.62 / 197.75 (20) |
| metadata / fanout | 100/100 | 178.33 / 186.20 | 89.68 / 92.77 | 191.64 / 100.53 (20) | 201.71 / 105.06 (20) |
| related / scale | 100/100 | 405.75 / 412.82 | 406.56 / 414.47 | 421.81 / 423.59 (20) | 430.24 / 428.96 (20) |
| metadata / scale | 100/100 | 406.27 / 424.00 | 91.93 / 95.94 | 423.50 / 102.10 (20) | 430.10 / 106.28 (20) |
| cashflow / posted100 | 100/100 | 4.22 / 6.44 | 4.35 / 6.04 | 6.21 / 6.91 (100) | 6.69 / 6.83 (100) |
| cashflow / posted10 | 100/100 | 6.89 / 8.84 | 4.69 / 6.57 | 8.39 / 6.67 (100) | 8.83 / 6.22 (100) |
| account-id / posted10 | 100/100 | 10.50 / 12.79 | 10.52 / 12.73 | 30.79 / 32.29 (10) | 32.38 / 33.91 (10) |
| account-source / posted10 | 100/100 | 10.35 / 12.74 | 10.61 / 12.56 | 29.81 / 31.92 (10) | 31.93 / 34.10 (10) |
| account-destination / posted10 | 100/100 | 10.44 / 12.86 | 10.26 / 13.17 | 31.49 / 31.91 (10) | 32.22 / 34.57 (10) |
| account-group / posted10 | 100/100 | 10.53 / 13.41 | 6.45 / 7.85 | 30.49 / 26.61 (100) | 35.29 / 31.05 (100) |
| probe-id / posted10 | 100/100 | 18.12 / 20.49 | 18.08 / 20.44 | 395.83 / 402.43 (10) | 413.73 / 416.08 (10) |
| probe-source / posted10 | 100/100 | 18.11 / 21.19 | 18.08 / 19.87 | 400.00 / 399.74 (10) | 413.24 / 415.61 (10) |
| probe-destination / posted10 | 100/100 | 18.12 / 20.22 | 18.20 / 21.08 | 411.49 / 399.53 (10) | 428.46 / 415.66 (10) |
| probe-group / posted10 | 100/100 | 18.04 / 19.61 | 13.42 / 16.95 | 398.47 / 393.32 (100) | 412.48 / 407.81 (100) |
| account-group / scale | 100/100 | 4.65 / 5.80 | 4.69 / 7.54 | 18.45 / 19.30 (20) | 21.03 / 22.25 (20) |
| probe-group / scale | 100/100 | 5.74 / 7.68 | 5.91 / 7.76 | 417.10 / 422.82 (20) | 426.42 / 429.17 (20) |
| metadata / core / cutoff | 100/100 | 71.97 / 74.35 | 37.64 / 39.55 | 78.81 / 43.52 (20) | 81.81 / 46.68 (20) |

### Examined work, actual index use and ordering

Outer cursor work is listed separately from foreign lookups; counts must not be double-counted. The executionStats explanations are separate bounded executions, not profiler totals across timed requests.

| Candidate / workload | Outer docs B → C | Outer keys B → C | Relevant foreign docs B → C | C indexes actually used / merge | Blocking sort B/C |
|---|---:|---:|---:|---|---|
| related / core | 100 → 100 | 100 → 100 | allocation_ledgers: 190 → 190 | uq_allocation_ledger_sequence, _id_, uq_allocation_ledger_transaction_entry | true/true |
| metadata / core | 100 → 100 | 100 → 100 | allocations: 100000 → 20 | uq_allocation_ledger_sequence, _id_, uq_allocation_ledger_transaction_entry | true/true |
| related / fanout | 240 → 240 | 240 → 240 | allocation_ledgers: 8140 → 8140 | uq_allocation_ledger_sequence, _id_, uq_allocation_ledger_transaction_entry | true/true |
| metadata / fanout | 240 → 240 | 240 → 240 | allocations: 240000 → 120 | uq_allocation_ledger_sequence, _id_, uq_allocation_ledger_transaction_entry | true/true |
| related / scale | 260 → 260 | 260 → 260 | allocation_ledgers: 3380 → 3380 | uq_allocation_ledger_sequence, _id_, uq_allocation_ledger_transaction_entry | true/true |
| metadata / scale | 260 → 260 | 260 → 260 | allocations: 780000 → 160 | uq_allocation_ledger_sequence, _id_, uq_allocation_ledger_transaction_entry | true/true |
| cashflow / posted100 | 400 → 400 | 400 → 400 | — | bench_status_posted_at | true/true |
| cashflow / posted10 | 4000 → 400 | 4000 → 400 | — | bench_status_posted_at | true/true |
| account-id / posted10 | 4000 → 4000 | 4000 → 4000 | — | idx_financial_transaction_posted_at, uq_transaction_ledger_entry | false/false |
| account-source / posted10 | 4000 → 4000 | 4000 → 4000 | — | idx_financial_transaction_posted_at, uq_transaction_ledger_entry | false/false |
| account-destination / posted10 | 4000 → 4000 | 4000 → 4000 | — | idx_financial_transaction_posted_at, uq_transaction_ledger_entry | false/false |
| account-group / posted10 | 4000 → 30 | 4000 → 30 | — | bench_account_accountId, bench_account_sourceAccountId, bench_account_destinationAccountId, uq_transaction_ledger_entry; SORT_MERGE | false/false |
| probe-id / posted10 | 4000 → 4000 | 4000 → 4000 | — | idx_financial_transaction_posted_at, uq_allocation_ledger_transaction_entry | false/false |
| probe-source / posted10 | 4000 → 4000 | 4000 → 4000 | — | idx_financial_transaction_posted_at, uq_allocation_ledger_transaction_entry | false/false |
| probe-destination / posted10 | 4000 → 4000 | 4000 → 4000 | — | idx_financial_transaction_posted_at, uq_allocation_ledger_transaction_entry | false/false |
| probe-group / posted10 | 4000 → 0 | 4000 → 200 | — | bench_allocation_allocationId, bench_allocation_sourceAllocationId, bench_allocation_destinationAllocationId, uq_allocation_ledger_transaction_entry | false/false |
| account-group / scale | 80 → 15 | 80 → 15 | — | bench_account_accountId, bench_account_sourceAccountId, bench_account_destinationAccountId, uq_transaction_ledger_entry; SORT_MERGE | false/false |
| probe-group / scale | 80 → 0 | 80 → 50 | — | bench_allocation_allocationId, bench_allocation_sourceAllocationId, bench_allocation_destinationAllocationId, uq_allocation_ledger_transaction_entry | false/false |
| metadata / core / cutoff | 100 → 100 | 100 → 100 | allocations: 100000 → 20 | uq_allocation_ledger_sequence, _id_, uq_allocation_ledger_transaction_entry | true/true |

For Account Movement, B already gets date/ID order from its date index; the combined C group introduces a streaming SORT_MERGE, not elimination of a pre-existing blocking SORT. Valid fixture branches do not overlap identities; dedup counters tested rows and dropped zero. Equal postedAt ordering and complete API/CSV identity hashes remained unchanged. Cash Flow still sorts computed daily buckets after grouping. Allocation Movement retains its joined-parent SORT. No disk spill was observed.

### Cash Flow selectivity and period cases

| Workload / month | B n / p50 / p95 | C n / p50 / p95 | Outer docs B → C | Keys B → C |
|---|---:|---:|---:|---:|
| posted100 / 2026-11 | 100 / 4.22 / 6.44 | 100 / 4.35 / 6.04 | 400 → 400 | 400 → 400 |
| posted100 / 2026-10 | 100 / 4.43 / 5.67 | 100 / 4.62 / 5.93 | 240 → 240 | 240 → 240 |
| posted100 / 2026-08 | 100 / 3.29 / 5.06 | 100 / 3.39 / 4.95 | 0 → 0 | 0 → 0 |
| posted10 / 2026-11 | 100 / 6.89 / 8.84 | 100 / 4.69 / 6.57 | 4000 → 400 | 4000 → 400 |
| posted10 / 2026-10 | 100 / 2.99 / 4.00 | 100 / 4.38 / 5.63 | 240 → 240 | 240 → 240 |
| posted10 / 2026-08 | 100 / 2.51 / 3.80 | 100 / 2.85 / 4.09 | 0 → 0 | 0 → 0 |

August is empty; October contains historical transactions; November is the dense monthly scope. POSTED selectivity is varied only through non-posting VOIDED decoys, with authoritative balances and POSTED money unchanged. The 10% case is a synthetic sensitivity test, not evidence that real production financial rows have that distribution.

### Process resource and index/write costs

| Candidate / workload | API RSS B/C MiB | API heap B/C MiB | Driver / generator RSS MiB | Added main index bytes | Candidate build ms | Probe insert batch median B/C ms |
|---|---:|---:|---:|---:|---:|---:|
| related / core | 180.2/179.8 | 63.3/63.2 | 140.4/166.4 | 20480 | 117.81 | 26.87/30.09 |
| metadata / core | 179.7/193.4 | 63.3/78.2 | 144.1/161.4 | 0 | 0.00 | 27.12/38.76 |
| related / fanout | 176.9/176.5 | 63.6/63.6 | 124.8/257.6 | 102400 | 128.43 | 23.61/24.52 |
| metadata / fanout | 177.1/216.7 | 63.6/77.9 | 125.6/255.3 | 0 | 0.00 | 28.00/32.24 |
| related / scale | 216.0/226.3 | 85.1/93.4 | 130.4/174.5 | 53248 | 118.23 | 27.83/28.75 |
| metadata / scale | 257.0/267.7 | 109.1/87.2 | 141.3/180.9 | 0 | 0.00 | 30.50/29.09 |
| cashflow / posted100 | 168.8/168.5 | 61.7/61.7 | 147.2/168.8 | 24576 | 114.92 | 27.01/30.02 |
| cashflow / posted10 | 169.0/168.6 | 61.7/61.7 | 149.0/262.2 | 57344 | 127.49 | 28.58/26.54 |
| account-id / posted10 | 170.0/169.4 | 60.7/60.7 | 130.7/261.6 | 57344 | 127.21 | 28.52/25.95 |
| account-source / posted10 | 169.9/169.0 | 60.7/60.5 | 130.8/261.5 | 57344 | 124.77 | 21.39/26.22 |
| account-destination / posted10 | 169.0/169.8 | 60.7/60.7 | 130.9/261.5 | 57344 | 127.19 | 28.45/30.57 |
| account-group / posted10 | 197.3/198.2 | 74.2/74.2 | 149.1/263.2 | 172032 | 376.79 | 27.06/29.25 |
| probe-id / posted10 | 164.7/165.1 | 52.9/53.4 | 130.0/262.6 | 57344 | 129.08 | 30.41/24.66 |
| probe-source / posted10 | 164.6/165.2 | 53.4/53.4 | 130.6/262.1 | 57344 | 129.99 | 31.24/27.66 |
| probe-destination / posted10 | 165.5/164.8 | 53.4/52.9 | 135.4/262.6 | 57344 | 129.39 | 31.64/25.32 |
| probe-group / posted10 | 230.2/228.1 | 81.0/78.2 | 126.8/260.1 | 172032 | 386.62 | 33.18/26.05 |
| account-group / scale | 194.4/193.2 | 71.7/71.7 | 149.7/180.5 | 61440 | 340.49 | 27.75/33.91 |
| probe-group / scale | 187.2/186.4 | 66.7/66.6 | 147.6/182.0 | 61440 | 345.06 | 23.25/33.19 |
| metadata / core / cutoff | 159.8/159.9 | 57.5/57.4 | 131.2/146.6 | 0 | 0.00 | 27.02/30.14 |

No Node actor crossed the unchanged 384/448/512 MiB sampled policies. These are per-Node policies, consistent with the approved separated-process diagnostic; MongoDB resident/cache readings are separate shared-test-server observations. All completed normal cases had zero unexpected HTTP errors and query timeouts. MongoDB resident/cache readings are observed separately in the evidence. Exact heapTotal/external/ArrayBuffer, query/HTTP phase CPU, event-loop delay, transaction/cursor lifetimes and source projection/batch observations are retained per round; life-cycle RSS includes setup/control requests and must not be attributed solely to index choice. Three generic write batches are too weak for write-tail or production-throughput claims. Every added non-sparse index needs maintenance for new transaction/ledger records; a three-index group has cumulative cost even when one small batch looks faster due to noise.

## Financial equivalence and negative tests

Every normal variant passes all five JSON reports and all five CSV controls against independent persisted-data expectations, plus exact B/C API/CSV byte hashes. Raw target-query results use canonical hashes that retain parent/row order and normalize only unordered nested ledger/metadata arrays. Both round orders agree. This covers external/internal flow separation, persisted Cash In LEAF credit, reallocation conservation, account balances, unique LEAF totals/GROUP rollups, no current-policy recalculation, full monthly totals independent of page size and complete CSV details. Snapshot read concern is asserted on actual commands; the cutoff-exclusive case has transactions exactly at the boundary, and no late-commit freezing is claimed.

| Candidate | Deliberate negative fixture | B/C outcome | Read-only / cleanup |
|---|---|---|---|
| metadata | missing-counterpart | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| metadata | corrupt-reference | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| metadata | duplicate-allocation-entry | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| metadata | orphan-history | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| metadata | invalid-selected-parent | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| metadata | invalid-counterpart-root | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| metadata | unknown-counterpart-parent | Both retain existing success; equivalent | PASS |
| metadata | missing-mandatory | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| metadata | unsafe-credit | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| metadata | same-reallocation-owner | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| related | duplicate-allocation-entry | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| related | orphan-history | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| probe-group | missing-mandatory | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| probe-group | duplicate-allocation-entry | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| account-group | duplicate-physical-entry | ACCOUNT_MOVEMENT_DATA_INVALID; equivalent | PASS |
| cashflow | unsafe-parent | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |
| cashflow | invalid-transaction-type | ALLOCATION_MOVEMENT_DATA_INVALID; equivalent | PASS |

Missing counterpart metadata, malformed references, duplicate identities with otherwise non-conflicting unique keys, orphan historical parents, invalid selected parents/root LEAF counterparts, missing mandatory entries, unsafe ledger/parent values and unsupported transaction types retain their existing failure behavior. Negative records are introduced only after valid fixture verification and only before initial fingerprints, in their own disposable datasets. All source unique indexes stay enabled. Negative tests are not financial-performance samples and are excluded from latency percentile tables. VIEWER/anonymous remain 403/401 even on corrupt data; FINANCE/ADMIN retain access and the same sanitized data errors. Every completed process closed tracked sessions/cursors and released export slots. Final data/catalog/index fingerprints matched in both databases for every case.

### Open integrity gap: unresolved counterpart parent

**Status: OPEN — not fixed in B2; required correctness follow-up in Phase 6D.2B3.** This is not a harmless metadata discrepancy or evidence of production safety.

Observed scenario: in the valid synthetic `core` fixture, select LEAF `000000000000000000000065` for November 2026. Change only the first November Reallocation destination LEAF's `parentId` to the well-formed ObjectId `dddddddddddddddddddddddd`, for which no hierarchy node exists. Keep the selected LEAF's actual parent, both Reallocation owner IDs, ledger entries, amounts and balances unchanged. The `unknown-counterpart-parent` mutation in `candidate-experiments.mjs` performs this change.

Existing behavior: Profile B and metadata-rewrite Profile C both return HTTP 200 for the Allocation Movement JSON and CSV reports, with identical response hashes. The repository resolves and validates the selected LEAF's actual GROUP parent. For both Reallocation owners it validates each returned LEAF's identity, status, kind and parent-ID shape, but it does not resolve the counterpart's parent. Consequently a syntactically valid reference to an absent parent escapes that check. The global Allocation Balance report's separate hierarchy validation does not make this endpoint fail closed.

**Expected fail-closed behavior for the B3 correctness correction:** an unresolved counterpart parent must reject the Allocation Movement report through the sanitized invalid-data path (`ALLOCATION_MOVEMENT_DATA_INVALID`, HTTP 500), with no successful JSON report or downloadable partial CSV. This is a required follow-up expectation, not a claim about current implementation. Define and test counterpart-parent eligibility and JSON/CSV error consistency explicitly before accepting that correction; do not silently broaden the domain contract as part of the performance rewrite.

Financial correctness implications: a successful response can present a Reallocation involving a LEAF whose hierarchy relationship is invalid. Equal totals, conserved ledger amounts and B/C byte equality do not prove hierarchy integrity. This experiment does not establish erroneous monetary values or actual production corruption, but it also does not establish that the gap is harmless. Candidate equivalence means the rewrite preserved existing behavior, including this defect; it is not correctness closure.

Reproduction reference: aggregate case `metadata-core-unknown-counterpart-parent` in `reporting-index-candidate-results.json`; retained isolated evidence digest `9fd321439768da86f24902cab45dbb45ffb8cb30884e73e4afbbe23bd8de3c9d`. The aggregate records the owned private evidence path, B/C hashes, cleanup and unchanged fingerprints. The benchmark runner deliberately expects the observed success for this named case to record equivalence, not to declare that success desirable.

To reproduce only under the isolation gates documented above, use a **new** owned namespace and matching write approval; never reuse the retained evidence database:

```sh
export ZHR_CANDIDATE_OPT_IN=RUN_ISOLATED_INDEX_COMPARISON
export ZHR_CANDIDATE_ID=metadata
export ZHR_CANDIDATE_WORKLOAD=core
export ZHR_CANDIDATE_NEGATIVE=unknown-counterpart-parent
node apps/api/benchmark/candidate-comparison.mjs
```

This command also requires the explicit pinned test configuration/URI and `NODE_ENV=test`; it is documentation only and was not rerun during commit finalization. No production validation, query or financial-domain behavior was changed. B3 must retain the before-fix reproduction, add an explicit fail-closed regression for the separately reviewed correction, and rerun real-Mongo JSON/CSV, RBAC, snapshot/cutoff and full regression checks. Keep performance-equivalence evidence separate from proof that the integrity gap is closed. Array/object owner references also need API-level negative coverage because equality-join input semantics differ while the current strict ObjectId validator rejects such owners.

## Interrupted setup and instrumentation correction

One Cash Flow setup completed its owned fixture databases/manifests but exited before its >64 KiB manifest IPC was delivered to the parent. It produced zero timed measurements and is not included in comparisons. The worker now drains pending IPC callbacks before disconnecting. Two pure self-tests cover large delivery and error propagation. A fresh retry passed, and an independent read-only verification of the interrupted setup matched its original fingerprints. No data reset, cleanup, resource-limit increase or production-code correction occurred. Source hashes distinguish the first six completed cases from the later IPC-lifecycle revision; no matched B/C case mixes worker versions. Read queries, index definitions and financial validators did not change in that correction.

## Balance-report assessment

Profile B financial controls continue to pass Account Balance and Allocation Balance at both catalog sizes, including all metadata statuses and authoritative totals. The retained B1 Profile B executionStats show global account/guard/hierarchy reads; current source still uses unfiltered global materialization for integrity validation before presentation filtering. Additional identity/status indexes cannot remove the need to read the full globally validated set. Account Balance JSON remains uncapped at this global-read level; Allocation Balance retains its 10,000 node/guard cap. No balance-report index is recommended from this evidence. Materialization, copying and serialization are a separate B3 design issue; do not push down filters or cursor limits in a way that hides orphan/duplicate guards or changes totals. This assessment uses current B2 correctness controls plus retained B1 explains, not an unnecessary new full balance latency matrix.

## Decisions and Phase 6D.2B3 plan

| Candidate | Class | Decision | Reason |
|---|---|---|---|
| related | INDEX CANDIDATE | REJECT | Existing transactionId/entryNo prefix performs the lookup; the additional index did not reduce ledger reads across fanout/scale and adds maintenance/storage. |
| metadata | QUERY REWRITE CANDIDATE | ACCEPT FOR IMPLEMENTATION | Repeatable metadata scan reduction using existing _id_ equality, lower direct and HTTP latency, unchanged normal/error responses and no new index cost. Implementation reserved for B3. |
| cashflow | INDEX CANDIDATE | REQUIRES FURTHER TESTING | Strong pruning at 10% POSTED; no scanned-work benefit at 100% POSTED. Real status distribution and production posting cost unverified. |
| account-group | INDEX CANDIDATE | REQUIRES FURTHER TESTING | All three branches prune strongly and use SORT_MERGE; three added indexes impose cumulative write/storage cost and do not remove historical integrity work. |
| probe-group | INDEX CANDIDATE | REQUIRES FURTHER TESTING | Selective OR access lowers probe input work; total allocation-report latency is dominated by unchanged history/metadata work, while three indexes add maintenance. |
| account-id | INDEX CANDIDATE | REJECT | Individual branch index not selected for identity-selective OR; unchanged examined work with extra write/storage cost. |
| account-source | INDEX CANDIDATE | REJECT | Individual branch index not selected for identity-selective OR; unchanged examined work with extra write/storage cost. |
| account-destination | INDEX CANDIDATE | REJECT | Individual branch index not selected for identity-selective OR; unchanged examined work with extra write/storage cost. |
| probe-id | INDEX CANDIDATE | REJECT | Individual branch index not selected for identity-selective OR; unchanged examined work with extra write/storage cost. |
| probe-source | INDEX CANDIDATE | REJECT | Individual branch index not selected for identity-selective OR; unchanged examined work with extra write/storage cost. |
| probe-destination | INDEX CANDIDATE | REJECT | Individual branch index not selected for identity-selective OR; unchanged examined work with extra write/storage cost. |

1. Implement the metadata equality lookup first in a narrowly scoped B3 proposal, using existing `_id_` indexes. Preserve parent/ledger pipelines, metadata allowlists, row ordering, both-sided reallocation checks, snapshot/cutoff behavior, API/CSV bytes and all negative error outcomes. Run focused/real-Mongo equivalence, explain, end-to-end, memory and full regression checks before acceptance. No new index is needed for this change.
2. Keep the transactionId/entryNo unique index; reject the redundant related-owner addition for the unchanged predicate. Do not install isolated individual OR indexes.
3. For status-leading and combined OR groups, first establish a business-representative status/account/month distribution and sustained posting/index-maintenance budget under explicit authorization. Re-run bounded B/C comparisons after the metadata rewrite so mandatory-probe gains are not hidden by metadata scan cost. Treat each three-index group as one operational decision. No production provisioning is authorized here.
4. Review global balance materialization and the separately identified counterpart-parent validation boundary without weakening financial integrity or claiming historical balances. Larger histories, denser guards, fanout beyond 50, more node levels, concurrent writers and production load remain unaccepted.

The official [MongoDB 8.0 OR-index behavior reference](https://www.mongodb.com/docs/v8.0/reference/operator/query/or/) supports testing full branch coverage; the actual compound/merge choices in this report come from measured plans. Two serial rounds and three write batches cannot certify long-run variance, production memory, write throughput or index rollout. No production latency SLO is established.

## Sample inventory, throughput and CPU interpretation

The 19 completed normal cases contain **4,600 direct query samples** and **3,200 timed HTTP responses**. Each query/period/profile has 100 samples, split 50/50 across reversed rounds. Cash Flow has three separately reported periods in each of its two workloads. Each format/profile has 100, 20 or 10 HTTP samples as listed above. In addition there are 792 normal financial-control HTTP responses and 456 normal RBAC requests. The 17 negative cases contribute 68 corruption-control responses and 204 RBAC requests; they are excluded from performance percentiles. The interrupted setup contributes zero measured requests.

The aggregate records both `1000 / mean latency` and the observed serial phase operation rate. The latter includes IPC/validation/monitoring, and query phases include result hashing and a separate explain per round. These are bounded concurrency-one work rates, not capacity or production throughput. CPU is API process user+system time; MongoDB query CPU was not attributed.

| Candidate / workload | Query phase ops/s B/C | HTTP phase responses/s B/C | API query CPU ms/op B/C | API HTTP CPU ms/response B/C |
|---|---:|---:|---:|---:|
| related / core | 13.21/13.11 | 12.36/12.35 | 11.98/12.40 | 13.01/13.06 |
| metadata / core | 13.18/24.56 | 12.31/21.87 | 12.20/10.28 | 12.69/10.34 |
| related / fanout | 5.31/5.28 | 5.06/5.10 | 23.59/24.31 | 28.70/29.94 |
| metadata / fanout | 5.29/10.45 | 5.04/9.57 | 23.40/16.85 | 29.63/22.10 |
| related / scale | 2.37/2.37 | 2.33/2.34 | 30.28/29.09 | 37.20/37.63 |
| metadata / scale | 2.36/10.14 | 2.33/9.43 | 29.81/17.96 | 38.10/22.41 |
| cashflow / posted100 | 213.97/208.33 | 139.43/133.49 | 2.28/2.46 | 3.32/3.62 |
| cashflow / posted10 | 206.86/219.04 | 107.99/144.10 | 2.27/2.05 | 3.14/3.43 |
| account-id / posted10 | 84.78/85.00 | 29.16/28.23 | 4.82/4.71 | 11.18/13.64 |
| account-source / posted10 | 85.22/84.26 | 29.31/28.53 | 4.78/4.72 | 11.03/13.63 |
| account-destination / posted10 | 80.61/86.40 | 28.64/28.87 | 4.86/4.53 | 12.05/12.72 |
| account-group / posted10 | 83.81/135.23 | 29.80/34.14 | 4.88/4.10 | 9.54/9.11 |
| probe-id / posted10 | 51.41/51.58 | 2.44/2.44 | 3.83/4.07 | 74.19/74.79 |
| probe-source / posted10 | 51.33/51.87 | 2.43/2.43 | 4.03/3.76 | 74.31/73.50 |
| probe-destination / posted10 | 51.72/51.40 | 2.36/2.44 | 3.91/3.89 | 75.25/72.33 |
| probe-group / posted10 | 51.98/68.08 | 2.46/2.49 | 3.89/3.84 | 56.04/54.84 |
| account-group / scale | 185.05/176.23 | 46.52/44.65 | 3.52/3.57 | 6.88/7.62 |
| probe-group / scale | 160.50/154.45 | 2.36/2.34 | 2.14/2.42 | 44.78/45.89 |
| metadata / core / cutoff | 13.13/24.50 | 12.25/21.90 | 13.26/10.64 | 16.42/13.93 |

Largest observed normal API RSS: 267.7 MiB; coordinator: 149.7 MiB; fixture generator: 263.2 MiB. These separate peaks are not additive simultaneous memory. MongoDB coarse resident observations ranged from 511 to 591 MiB across the retained shared test deployment; this is not isolated per-query peak attribution or a production working-set claim. Largest reported blocking-sort estimate was 452,340 bytes; no reported spill occurred.

The Cash Flow unsafe-parent/unsupported-type corruption fixtures also exercise Allocation Movement’s persisted-parent validator; their table errors are that validator’s sanitized outcomes, not a claim that Cash Flow itself performs ledger-integrity validation. Existing Cash Flow unit/export suites separately cover its own invalid-data behavior.

## Final verification and changed scope

| Check | PASS | FAIL |
|---|---:|---:|
| Candidate fixture/harness tests | 38 | 0 |
| Existing benchmark self-tests | 41 | 0 |
| Combined benchmark self-tests | 79 | 0 |
| Existing Reporting tests | 344 | 0 |
| Export tests | 119 | 0 |
| API regression | 2,482 | 0 |
| Frontend regression within workspace | 1,561 | 0 |
| Contracts within workspace | 21 | 0 |
| Workspace total | 4,064 | 0 |

API, web production and contracts builds PASS. Syntax checks PASS for all 13 benchmark/self-test modules. Tracked and all six untracked file whitespace checks PASS. Aggregate evidence/hash consistency and sensitive-field checks PASS. Counts overlap by design; focused suites are subsets of API/workspace totals. No heavy matrix was repeated merely for regression counts.

Changed files (two modified, six new):

- `apps/api/benchmark/memory-support.mjs` — fixture expectation support for GROUP balances and month lengths.
- `apps/api/benchmark/memory-worker.mjs` — gated candidate mode, isolated fixtures/indexes, query telemetry and reliable IPC completion.
- `apps/api/benchmark/candidate-comparison.mjs` — reversed B/C rounds, direct/HTTP comparisons, controls and fingerprint verification.
- `apps/api/benchmark/candidate-experiments.mjs` — exact candidates, test-only metadata rewrite, corruption and generic write probes.
- `apps/api/benchmark/candidate-workloads.mjs` — bounded deterministic synthetic workloads and independent integrity validation.
- `apps/api/test/reporting-candidate-benchmark.test.js` — 38 fixture/candidate/IPC self-tests.
- `docs/performance/reporting-index-candidate-comparison.md` — comparison report.
- `docs/performance/reporting-index-candidate-results.json` — aggregate measured evidence, raw-evidence digests and classifications.

At comparison verification, before the separately authorized final commit, Git was `main` at `bf2247f8707eaaee09c3ddd0a7768963f396f233`, with nothing staged, committed or pushed. Production API/frontend/index declarations, dependency manifests and lockfile are unchanged. No real financial data or production/staging/development financial database was accessed. No performance candidate is production-certified.
