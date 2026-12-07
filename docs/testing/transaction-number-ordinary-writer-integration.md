# TN-03C — Ordinary financial writer integration and acceptance

Date: 6 December 2026 (WIB).
Decision: **READY for TN-03D review only. Not release-ready.**
No TN-03D implementation, frontend change, deployment, commit or push was performed.

## 1. Baseline and authorized inventory

Baseline: branch `main`, HEAD `1ace5a80e0622ee07f429c5d7591b4a49b4c3ffb`.
Before implementation: 518 tracked files, no tracked modifications, eight untracked
files, cumulative pending diff +3,485/-0. Prior 6,023 workspace tests were baseline
evidence; fresh TN-03C results are below.

Seven existing source exceptions were enumerated before editing:

- `apps/api/src/modules/transactions/cash-in-posting-service.js`
- `apps/api/src/modules/transactions/cash-out-posting-service.js`
- `apps/api/src/modules/transactions/book-transfer-posting-service.js`
- `apps/api/src/modules/transactions/allocation-reallocation-posting-service.js`
- `apps/api/src/modules/transactions/financial-transaction-repository.js`
- `apps/api/src/modules/transactions/financial-posting-routes.js`
- `apps/api/src/modules/transactions/transaction-routes.js`

Five new TN-03C files:

- `apps/api/src/modules/transactions/transaction-number-http-contract.js`
- `apps/api/test/transaction-number-http-contract.test.js`
- `apps/api/test/transaction-number-ordinary-writers.test.js`
- `apps/api/integration/transaction-number-ordinary-writers.integration.mjs`
- `docs/testing/transaction-number-ordinary-writer-integration.md` (this document)

There are no changes to app/server composition, initialization tooling, dependency
manifests, financial planners, guard/ledger repositories, policy, hierarchy fence,
authorization, reporting formulas, CSV schemas or frontend. The existing default
service constructors obtain the new repository using the actual MongoClient already
supplied by application composition. No startup database I/O is added by construction.

All 511 tracked files outside the seven exceptions match their captured baseline
SHA-256. In addition, each exported legacy generator in the four modified services
is byte-identical. Their financial movement bodies, the Cash In canonical fingerprint
function and FinancialTransactionRepository index-creation body were compared with
HEAD and remain byte-identical. Other canonical hashing/domain modules are protected
tracked files.

Eight prior pending files also retain their original SHA-256:

| Prior pending file | SHA-256 |
| --- | --- |
| apps/api/integration/transaction-number-standardization.integration.mjs | 188ef245cf149eedc2a80d8e0abf0b28d0007b233e99b91531fa36dcd0744f26 |
| apps/api/scripts/transaction-number-counters.mjs | 0ab0d28c18b1a78362bb38e3f89f44773e17946f921fd4b983392168b87c3f34 |
| apps/api/src/modules/transactions/transaction-number-repository.js | 2059ce24d5576cb83223b36f00740a7fe4fff92158e6643ca80d875d02f19157 |
| apps/api/test/transaction-number-repository.test.js | 519745820047b3e50e4fa3bd9640e3bf716cd329b267fb4ba248b9da9993b0fc |
| docs/design/transaction-number-standardization.md | 5075245804e31a5933449918c2e7dcc0b17b975292b610100335164fa688daa3 |
| docs/testing/transaction-number-counter-integration.md | fd15639f0ee82b84c28f1de845f1b101cbdf200ce77759e4d8cd06c362e9ce3f |
| packages/contracts/src/transaction-number.js | 1f4faf2dc90688c013e66dd23311508461cc360ebbf295a2ab89d67b949dd8b8 |
| packages/contracts/test/transaction-number.test.js | 4e63d0ca1d97a324b3057ec7c31cb92133bebfab80299b80967ac2f3313c9c03 |

## 2. Integration contract

The four ordinary services allocate through
`transactionNumbers.allocate({ transactionType, operationAt, session })`.
Persisted types remain CASH_IN, CASH_OUT, BOOK_TRANSFER and ALLOCATION_REALLOCATION;
their short prefixes are CI, CO, BT and RA. Legacy AR remains a recognized historical
Reallocation format. There is no client-selected prefix or UUID fallback.

Each invocation captures one trusted server Date before retries. It supplies the
same operationAt to namespace selection and record creation. Repository validation
clones the Date and persists it as postedAt. postedAt means authoritative operation
time, not physical commit time. Existing effective transactionAt remains unchanged,
including backdated input. No HTTP operationAt/transactionNo field is accepted.

New ordinary writes require the approved short format, correct persisted type,
valid supported date, exactly six ASCII digits, sequence 1–999999 and a number date
matching postedAt in WIB. Tests reject zero, overlong/nondecimal suffixes, wrong
prefix/day, impossible calendar dates and legacy values on the new path.

The optional operationAt repository argument is a narrow shared-file compatibility
exception: omitting it preserves the original legacy validator and timestamp behavior
for existing direct callers/fixtures. It does not accept short values through that
omission. Every actual ordinary service now passes operationAt. Existing revision
repository methods and source remain unchanged.

A01 permits a candidate number to change only between definitively aborted attempts;
committed numbers remain immutable. A02 adds the actor/key lookup as the first data
operation in each financial transaction, before fences/policy validation/allocator
readiness. The external fast path remains. Matching intent returns the existing
record; changed intent retains IDEMPOTENCY_CONFLICT. Existing cross-writer uniqueness,
canonical hashes, status codes and DTO shapes are preserved.

A03 is used unchanged: indexed raw namespace range, simple collation, descending
transactionNo, maximum 128 inspected candidates plus one sentinel, raw limit 129,
maxTimeMS 5000, no unbounded fallback or automatic repair. Preflight metadata/planner
commands intentionally run without the financial session; the actual counter and
financial data operations use the same active transaction/session.

## 3. Financial and transaction boundaries

| Writer | Preserved financial behavior | Verified transaction options |
| --- | --- | --- |
| Cash In | Physical credit, immutable policy distribution, allocation credits, rounding, hierarchy fence and ledger order | Existing primary/snapshot/majority options |
| Cash Out | Physical debit, LEAF debit, lifecycle validation, hierarchy fence and guard/ledger order | Existing primary/snapshot/majority options |
| Book Transfer | Physical source debit/destination credit and fund conservation | Existing primary/majority; no explicit snapshot readConcern added |
| Reallocation | Allocation source debit/destination credit, lifecycle/fence and conservation | Existing primary/snapshot/majority options |

Command monitoring verifies a shared session for actor/key lookup, number allocation
and financial data commands. The first data read establishes the existing snapshot
where configured. No independent counter commit/abort is introduced. Counter changes,
record insertion, balances and ledgers commit/abort together. No posting arithmetic,
policy compatibility rule or financial-domain lifecycle rule is changed.

Retry integration shares a maximum of three explicit attempts with existing
guard-initialization retries, rather than nesting a second three-attempt loop.
The unchanged helper provides a 120,000ms monotonic admission horizon, not a hard
HTTP/commit deadline. Only typed initialization/CAS counter conflicts following a
definite abort get the added retry. Driver-labelled transaction failures are retained
for the driver's existing callback retries. Financial guard errors and arbitrary
duplicate-key errors are not reclassified as counter conflicts.

On the last counter-conflict attempt, a final actor/key reconciliation can still
return a committed winner before BUSY. Unknown commit handling stays ahead of new
retry logic: recover a known committed result or retain the writer-specific uncertain
outcome; never initiate another financial operation to resolve uncertainty.

FinancialTransactionRepository preserves transient/unknown labels rather than
wrapping them. A narrow internal transactionNo key-pattern discriminator distinguishes
a global number collision from actor/key and existing guard conflicts. After
same-key reconciliation, an unrelated transactionNo collision fails integrity and
does not silently allocate another number.

## 4. Public errors and runtime readiness

| Condition | Public response |
| --- | --- |
| Sequence exhausted | 409 TRANSACTION_NUMBER_EXHAUSTED |
| Missing/unsupported prerequisites | 503 TRANSACTION_NUMBER_NOT_READY |
| A03 probe inspection budget exhausted | 503 TRANSACTION_NUMBER_NOT_READY |
| Explicit contention/admission budget exhausted | 503 TRANSACTION_NUMBER_BUSY |
| Numbering integrity failure | Existing sanitized 500 INTERNAL_ERROR; Book Transfer INTERNAL_SERVER_ERROR |
| Unknown commit unresolved | Existing COMMIT_OUTCOME_UNKNOWN; Book Transfer POSTING_OUTCOME_UNKNOWN |

Mappings require genuine domain/repository error instances; generic objects with a
matching code are not accepted. Messages disclose no database/configuration/counter
content. They explicitly preserve same-key uncertainty; a numbering failure does
not prove an earlier request was rolled back.

Cold-start acceptance follows the current TN-03C requirement, superseding any earlier
proposal to fail the entire application for missing counters: constructors and
existing ensureIndexes do not provision or demand counters. A reconstructed app with
the counter collection absent serves health, readiness, History, Detail and Cash
Flow reads and permits both existing revision previews. New ordinary posting fails
closed. Existing committed replay still succeeds. Explicit preparation through the
unchanged approved initializer enables new posting for a valid unused namespace.
If a short record already exists without its matching counter, initialization alone
does not repair it: posting fails integrity.

The operator CLI remains unchanged with exact database confirmation and manual TTY
confirmation. No daily reset, implicit request/startup provisioning or new feature
flag was added. Neither existing revision writer flag was changed or activated in
production.

## 5. Actual MongoDB/HTTP acceptance

Latest ordinary suite: **129 PASS, 0 FAIL, 0 SKIPPED** (128 subtests plus one parent).
Uses the actual financial services, real authenticated HTTP via app.inject, real
MongoDB transactions, existing fixture/index contracts and existing readers.

For each writer the suite verifies first 000001/second 000002, correct number type/date,
matching committed counter, expected integer financial effects, exact public field
allowlists, original legacy record coexistence, ledger sequence/before/after chains
and nonnegative balances. HTTP ADMIN/FINANCE success, VIEWER/anonymous denial,
cross-origin denial and forged operationAt/number rejection remain intact.

Financial fingerprints cover transactions, counters, physical and allocation
guards/ledgers, relevant hierarchy and immutable policy data. Exact equality is
asserted following injected failures immediately after allocation, after record
insertion, before commit dispatch, before and after every applicable guard/ledger
write, unique number collision, exhausted/readiness/corrupt/budget failures, and
insufficient balance/lifecycle/stale policy rejection. Valid success fixtures are
reconciled through actual ledger chains.

Real Mongo concurrency covers first and existing namespaces, same-key/same-intent,
different actors sharing a key, independent types and dates, existing hierarchy and
owner-guard contention. Cross-writer same-key changed intent fails. Replays after
service reconstruction/later day return the original immutable number without a
sequence, even with exhausted/missing/corrupt old namespace state. A forced external
lookup miss proves the in-transaction replay wins before readiness when the actual
counter collection is absent.

A controlled TransientTransactionError exercises driver callback retry across WIB
midnight with fixed operationAt; backdated transactionAt stays unchanged. Separate
actual posts cover December31/January1 in WIB. Controlled counter conflicts and a
guard-init collision demonstrate the shared three-attempt limit. Actual unique index
enforcement is exercised by deliberately returning an existing transaction number.

Unknown-result simulations distinguish an actual committed receipt followed by an
injected lost response from an injected unresolved outcome without commit. The former
returns one receipt; the latter returns the existing uncertain HTTP code without
another callback/post. These are controlled injections, not natural network failover
or crash-durability evidence.

Budget scenarios intentionally insert synthetic metadata-only legacy candidate rows
to exercise the allocator rejection; they are not valid financial-history fixtures
and no reporting reconciliation is claimed for those rows. Permitted legacy AR lies
outside the new RA range, so RA budget error/replay classification uses explicitly
recorded typed fault injection. It is not claimed to be a naturally valid RA legacy
budget-blockage scenario.

Eight actual unchanged revision scenarios pass: Cash In/Cash Out, each with
legacy/short original, each reverse/correct. Originals, original ledgers, policy
snapshots and transaction numbers remain immutable; previews are read-only. Cash In
correction credits replacement before reversal debit; Cash Out credits reversal
before replacement debit. Relationships resolve through ObjectId, Detail and Cash
Flow remain readable and CSV retains exact transaction numbers as text. Reader/CSV
fingerprints do not change. Revision counters are not allocated.

Revision legacy reversal/replacement numbering is retained intentionally in this
intermediate development stage. Revision services and exported helpers were not
edited to standardize them. This is not full numbering release acceptance.

## 6. Reproduction and isolation

Use the repository's existing identity-verified MongoDB test setup documented in
[the counter acceptance record](transaction-number-counter-integration.md).
Node 24+/npm 11+, declared mongodb driver, dedicated local replica set and its private
test principal/profile are required. Do not substitute a production/development
financial database or disable the verification guards.

Generate a fresh 32-hex suffix for every run, then execute (replace the example
suffix; never reuse an evidence namespace):

```sh
NODE_ENV=test \
ZHR_TN03C_TEST_DATABASE=zhr_tn03c_test_<fresh32hex> \
ZHR_TN03C_WRITE_APPROVAL=zhr_tn03c_test_<same32hex> \
node --test apps/api/integration/transaction-number-ordinary-writers.integration.mjs
```

The unchanged counter suite runs separately, with its documented fresh
ZHR_TN03B_TEST_DATABASE / ZHR_TN03B_WRITE_APPROVAL pair. Do not run concurrently
against the same deployment while verifying unrelated database inventory.

Both harnesses require the exact local test identity/principal, positive deployment
fingerprint, private 0600 configuration and 0700 local directory; production connection
environment overrides are rejected. The new harness verifies namespace absence,
creates an exclusive local reservation and ownership marker, checks collection UUIDs
before fixture resets/destruction, and drops only its owned database. Synthetic users
and secrets exist only inside owned/private fixtures; no credentials or database
dumps are included in source or this document.

MongoDB 8.0.34 test replica set identity:
`58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d`.

Latest evidence (private ignored artifacts, not source files):

| Run | Fresh owned namespace | completed.json SHA-256 |
| --- | --- | --- |
| Ordinary acceptance | zhr_tn03c_test_2a926455743e4c176725ff0428bf7737 | 4a166d4a81a980b6ca2fdeb3a6423f946ab5bdb3980b3946986ee32f25b58536 |
| Counter recheck | zhr_tn03b_test_c67f828a70de93ebb69b3df147ea0a6a | ad9e697aa163d876d8b3c326d6bd0acafb6b89e5b3bf0c409bb336b933bcf2a3 |

Both completed records confirm ownedDatabaseRemoved=true and
unrelatedInventoryUnchanged=true. Ordinary harness source SHA-256:
`c389cd0b38252aba2817ccd6e4623836ca6a1372f8170399a970e220e5ef7604`.

The preserved counter evidence retains the original failed unbounded-query experiment
at top-level acceptance=BLOCKED_UNBOUNDED_NAMESPACE_INDEX_SCAN; that is historical
evidence, not a failure of the approved remediation. Its remediation.acceptance is
READY_FOR_TN03B_ALLOCATOR_REVIEW_ONLY and repository.acceptance is
READY_FOR_TN03C_REVIEW_ONLY. The fresh 172-case run executes all three stages.

## 7. Fresh verification and test discipline

| Check | Result |
| --- | --- |
| TN-03A pure domain | 226 PASS |
| TN-03B repository unit | 79 PASS |
| New ordinary-writer/HTTP mapper unit | 67 PASS |
| Combined preceding three suites | 372 PASS |
| Existing relevant posting/revision/domain/route/wiring units | 679 PASS |
| Unchanged actual counter Mongo suite | 172 PASS |
| New actual ordinary financial/HTTP Mongo suite | 129 PASS, including parent |
| Workspace API | 3707 PASS |
| Workspace web | 2135 PASS |
| Workspace mounted DOM | 1 PASS |
| Workspace contracts | 247 PASS |
| Full workspace | **6090 PASS, 0 FAIL, 0 SKIPPED** |
| Workspace API/web/contracts build | PASS |
| All pending JS/MJS syntax | PASS, 17 files |
| Tracked and untracked whitespace, git diff --check | PASS |
| Protected hashes | 511 tracked plus 8 prior pending unchanged |

Focused suites overlap workspace tests; these numbers must not be summed as unique
test cases. Explicit Mongo suites are separate from default npm test and include
their parent tests. No previous PASS is substituted for a fresh result above.

No existing test file was amended. The old assertions were not weakened, skipped or
made dual-conditional. Existing standalone ordinary/revision Mongo harnesses were
not all rerun: some still have scoped fake-client wrappers, patched-clock/legacy
ordinary-number assumptions or no explicit counter setup. They remain untouched.
Fresh existing unit regressions and the new actual eight-scenario revision matrix
provide the executed coverage; this is not a claim that every legacy Mongo harness
was executed. Before broader release acceptance, adapt/review those harnesses within
an authorized inventory rather than interpreting their unexecuted paths as PASS.

Reproducible non-database verification:

```sh
node --test packages/contracts/test/transaction-number.test.js
node --test apps/api/test/transaction-number-repository.test.js
node --test apps/api/test/transaction-number-http-contract.test.js apps/api/test/transaction-number-ordinary-writers.test.js
npm test
npm run build
git diff --check
```

Existing relevant units cover Cash In/Cash Out posting domains, Book Transfer through
transaction-domain/routes, Reallocation domain, both revision domain/posting suites,
financial-posting routes/error mapping/application wiring and transaction routes.
Build retains the existing 592.41 kB Vite application chunk warning; no unrelated
bundle optimization was attempted.

## 8. Bounded synthetic timing

Milliseconds, five observations per row, local synthetic fixtures. Observed upper is
the largest sample, not p95/p99 or a performance guarantee.

| Operation | Concurrency | Posting median / upper | Replay median / upper |
| --- | --- | --- | --- |
| Cash In | 1 | 33.57 /82.75 | 1.45 /6.12 |
| Cash Out | 1 | 32.85 /54.09 | 1.90 /2.45 |
| Book Transfer | 1 | 48.21 /51.02 | 1.63 /3.16 |
| Reallocation | 1 | 44.62 /51.89 | 1.68 /2.69 |
| Same namespace batch | 4 | 156.40 /264.07 per batch | — |
| Independent namespaces batch | 4 | 114.36 /467.09 per batch | — |

There was no equivalent baseline-writer timing under matching fixture conditions,
so no comparative speedup/slowdown claim is supported. Actual financial contention
and metadata preflight costs are included. Production performance remains unverified.

## 9. Remaining gates

- TN-03D: integrate numbering into both revision writers using the approved namespace
  ordering and same-transaction rules; preserve reversal/correction arithmetic,
  lifecycle, relationships, idempotency and unknown-outcome recovery. Review
  revision-specific A01 retry candidate-number assertions only in that phase.
- TN-04: mandatory dual-format frontend compatibility, especially the strict old
  Book Transfer parser. Preserve pending intent/same-key uncertainty on new 409
  exhaustion and 503 numbering responses; do not treat them as proof of prior abort.
  No browser/full visual acceptance is claimed in TN-03C.
- TN-06: explicit read-only transition-day namespace assessment under A03 before
  rollout. Dense legacy data can make integrity indeterminate; do not raise budget,
  bypass probes or fabricate/repair counters automatically. Existing short numbers
  without matching counters fail closed.
- Explicit operator preparation remains required. No production tooling was run.
  Natural failover/crash durability, broad legacy harness acceptance and production
  performance are not proven by these tests.

Recommendation: **READY for TN-03D review**, with the above transition/release gates.
Stop here; this document grants no authority to implement TN-03D or deploy.
