# Transaction Number Standardization — TN-02 numbering domain and contract

Date: 6 December 2026 (Asia/Jakarta). Feature: **ZHR-FIN-FEATURE-003**. Status: **proposed technical contract, READY for TN-03 review; runtime implementation is not approved by this document**.

## 1. Authority, baseline and evidence boundaries

- Approved TN-01 audit and TN-02 business requirements are authoritative for the target format and scope below.
- Verified repository: branch `main`, HEAD `1ace5a80e0622ee07f429c5d7591b4a49b4c3ffb`, initially clean. Reported production application commit remains `42529c220fcea43b37c2228b48281e5454b1e2cf`.
- BUG-001, FEATURE-001 and FEATURE-002 are CLOSED according to their preserved acceptance records. Historical workspace evidence is **5,718 PASS**, not a new TN-02 test run.
- Only this new document is authorized during TN-02. No existing source, test, acceptance/design document, dependency, configuration or fixture is modified. No MongoDB connection, provisioning, production access, implementation, commit, push or deployment is performed.
- **Verified source findings** are identified with repository paths/functions/lines. **Approved business requirements** describe the requested outcome. Algorithms, internal APIs, error additions, rollout choices and amendments below are **proposed technical contracts for approval**, not tested implementation claims.
- Real MongoDB correctness, index plan, concurrency, rollback and retry behavior remain **UNTESTED for this proposed allocator**. Positively isolated integration evidence is mandatory in TN-03B before writer integration approval. Source review and pseudocode do not establish those results.

## 2. Source inspection inventory and verified constraints

Line references refer to the baseline above; paths are repository-relative.

| Source | Verified finding |
| --- | --- |
| `packages/contracts/src/constants.js:2-11` | Ordinary persisted enums are CASH_IN, CASH_OUT, BOOK_TRANSFER, ALLOCATION_REALLOCATION; read enum adds CASH_IN_REVERSAL and CASH_OUT_REVERSAL. Numbering recognition must not broaden ordinary writer eligibility. |
| `apps/api/src/modules/transactions/cash-in-posting-service.js:73,224-287` | `createCashInTransactionNo` uses explicit WIB and UUID v4; `postCashIn` generates once outside callback and performs external actor/key lookup before transaction. |
| `apps/api/src/modules/transactions/cash-out-posting-service.js:83,235-303` | Equivalent CO generator; external replay; transaction acquires hierarchy fence before creating record. |
| `apps/api/src/modules/transactions/book-transfer-posting-service.js:48,129-186,280-287` | Equivalent BT generator/external replay. Options are primary + majority; no explicit readConcern is specified here. |
| `apps/api/src/modules/transactions/allocation-reallocation-posting-service.js:66-102,183-247` | Current prefix is AR; persisted type remains ALLOCATION_REALLOCATION; fence precedes record creation. |
| `apps/api/src/modules/transactions/financial-transaction-repository.js:29-39,186-210,218-447,463-480` | Ordinary write regexes require old 32-HEX suffixes. Four `createPosted*` methods generate ObjectIds and `postedAt: new Date()` inside the transaction. Global number uniqueness and actor/key uniqueness are defined here. |
| `apps/api/src/modules/transactions/cash-in-revision-service.js:24-49,103-153` | Canonical revision hash excludes number; R/P IDs, replacement key, time and numbers are fixed outside callback. Replay precedes fence/planning. Financial correction applies replacement credit before reversal debit. |
| `apps/api/src/modules/transactions/cash-out-revision-service.js:37-65,89-130` | Preview creates temporary numbered descriptors. Execute freezes IDs/key/time/numbers outside callback, checks replay first and applies reversal credit before replacement debit. |
| `apps/api/src/modules/transactions/cash-in-revision-repository.js:50-57`; `cash-out-revision-repository.js:56-60` | Revision records are inserted directly, R then optional P, under an active transaction. They do not use ordinary `createPosted*` as child financial operations. |
| `apps/api/src/modules/transactions/cash-in-revision-indexes.js:4-45`; `cash-out-revision-readiness.js:1-24` | Existing exact ten prerequisite indexes, including number uniqueness and global relationship uniqueness, are shared by revision families. |
| `apps/api/scripts/cash-in-revision-indexes.mjs:1-15`; `apps/api/src/server.js:255-279` | Explicit check/provision convention; existing ordinary startup index maintenance and enabled revision initialization precede listen. New counter collection is not covered by the existing ten-index checker. |
| `apps/api/src/modules/transactions/financial-transaction-read-routes.js:310-334,570-585`; `financial-transaction-read-repository.js:24-31,60-63,359-400` | Read DTO accepts a nonempty reference string; IDs remain ObjectIds; History sorts by postedAt DESC/_id DESC. No dedicated number-search filter exists. Capability calls cached `service.authorize`, independently of transaction eligibility. |
| `apps/api/src/app.js:138-164,401-422` | `/ready` verifies database connectivity, not all financial prerequisites. Global unexpected-error response is sanitized HTTP500 INTERNAL_SERVER_ERROR. |
| `apps/web/src/services/book-transfer.js:29-42` | POST/replay parser currently requires `BT-<8 digits>-<32 HEX>`; malformed success is ambiguous. This parser must become dual-format before short BT responses reach clients. |
| `apps/web/src/services/financial-transactions.js:212-232`; `cash-in.js:214-223`; `cash-out.js:219-227`; `reallocation.js:223-231` | Other inspected transaction-number parsers accept nonempty text and preserve the value. Do not impose a new-format-only global read validator. |
| `apps/web/src/services/book-transfer-recovery.js:74-109`; `cash-in-recovery.js:82-84`; `cash-out-recovery.js:85-87`; `reallocation-recovery.js:85-87` | Ordinary recovery currently releases stored intent on most HTTP409 errors; new exhaustion handling requires the narrow compatibility condition in TN-02-A02/TN-04. |
| `apps/web/src/services/cash-in-revision-recovery.js:70-86`; `cash-out-revision-recovery.js:60-80` | Revision recovery preserves an earlier uncertain intent across later rejection; retain that protection. |
| `apps/web/src/views/FinancialTransactionDetailView.vue:116-123,639-641` | Existing responsive grid and mono text wrap long numbers. No page redesign or copy button is needed by this scope. |
| `apps/api/src/modules/reports/report-export-service.js:14,82` | Movement CSVs preserve transactionNo as text; no new CSV business schema is needed. |
| `apps/api/integration-support/allocation-admin-isolation.mjs:26-65`; `apps/api/integration/cash-out-revision-posting.integration.mjs:16-30` | Existing positive deployment identity, test-only namespace/credentials and ownership patterns are available. Localhost alone is not isolation proof. |
| `package-lock.json:2579` | Locked MongoDB driver version is 7.8.0. Resolved driver `node_modules/mongodb/src/sessions.ts:683-717` uses a 120-second retry horizon and marks withTransaction timeoutMS ineffective. This installed-source observation is not an end-to-end latency guarantee. |

Current ordinary numbering and repository timestamps are separate clock reads. Thus old number-date equality with postedAt is not guaranteed at a midnight/retry boundary. Historical numbers must not be repaired or rejected solely for that old discrepancy.

## 3. Authoritative business number contract

New successful production writes use exactly `PREFIX-YYYYMMDD-NNNNNN`.

| Persisted transaction type | New prefix | Legacy prefix | Example |
| --- | --- | --- | --- |
| CASH_IN | CI | CI | CI-20261206-000001 |
| CASH_OUT | CO | CO | CO-20261206-000001 |
| BOOK_TRANSFER | BT | BT | BT-20261206-000001 |
| ALLOCATION_REALLOCATION | RA | AR | RA-20261206-000001 |
| CASH_IN_REVERSAL | CIR | CIR | CIR-20261206-000001 |
| CASH_OUT_REVERSAL | COR | COR | COR-20261206-000001 |

- Sequence is a numeric integer **1..999999 inclusive**, padded to exactly six decimal digits. `000000`, signs, decimal points, whitespace, seven digits and numeric-string counter coercion are invalid.
- The sequence namespace is the exact persisted type plus posting date in WIB. It is not per user, account, Allocation, operation reason or correction role.
- Ordinary/replacement CI share CASH_IN; ordinary/replacement CO share CASH_OUT. There is no persisted CASH_IN_REPLACEMENT or CASH_OUT_REPLACEMENT numbering type.
- New Reallocation uses RA without renaming ALLOCATION_REALLOCATION. All historical AR references remain unchanged/readable.
- Numbers are backend generated, unique globally and immutable after commit. ObjectIds, keys, reciprocal links, source records and snapshots remain unchanged.
- No historical renumbering, data migration, automatic counter reconstruction, UUID fallback or max()+1 allocator is permitted.
- Sequence order is not global chronology, commit timestamp order, a financial ledger sequence, or an accounting gaplessness certification. Failed transactions must not leave committed counter increments; aborted candidates are not issued references.

## 4. Shared pure domain contract

Use the existing contracts workspace for one portable, dependency-free pure module: proposed `packages/contracts/src/transaction-number.js`, exported by `packages/contracts/src/index.js`. This replaces the earlier TN-01 candidate API-only location so backend and mandatory BT compatibility can reuse calendar/recognition rules without copying them. No persisted enum or financial formula changes.

Proposed responsibilities and interfaces (names are implementation targets, not existing exports):

| Function | Contract |
| --- | --- |
| `transactionNumberPrefix(transactionType)` | Exact six-type allowlist above; reject unknown type/case/aliases. Does not authorize that type for ordinary posting. |
| `wibPostingDate(postedAt)` | Accept only a finite Date from trusted server code; explicit Asia/Jakarta formatter; return canonical YYYY-MM-DD. |
| `validatePostingDateWib(value)` | Require exact Gregorian calendar date, supported years1000..9999; validate month/day/leap year by round-trip, not permissive Date.parse normalization. Reject year10000 produced by WIB conversion as well. |
| `transactionNumberNamespace(type,date)` | Exact string `${type}:${date}`; no whitespace, timezone suffix, prefix alias or locale-dependent ordering. |
| `validateTransactionNumberCounter(record,expected)` | Exact four-field persisted schema below; validate all metadata and numeric range against expected type/date/key; return validated state without mutation/coercion. |
| `formatTransactionNumber(type,date,sequence)` | Validate all three inputs; join mapped prefix, compact calendar date and six digits; deterministic and side-effect free. |
| `recognizeTransactionNumber(value,type)` | Return tagged legacy/short recognition where explicitly needed; reject wrong prefix, impossible date or invalid short sequence. Never globally restrict historical read DTOs to this recognizer. |

Pure functions do not read time implicitly, connect to MongoDB, allocate a number, mutate inputs or access environment variables. Stored counter zero is **invalid**; do not persist an unnecessary zero state. Preview may use an internal in-memory formatter but cannot call a repository allocator.

Recognition distinguishes:

- Short: exact mapped new prefix and six digits, nonzero, real calendar day.
- Legacy: CI/CO/BT/AR/CIR/COR as mapped, real eight-digit calendar day and exactly32 uppercase HEX characters. Do not add UUID-v4-bit constraints: previous repository regexes did not enforce those bits and fixtures need not contain randomUUID output.
- Existing generic read DTOs/fixtures may contain other nonempty historical/synthetic references already accepted by their contracts. Preserve that read tolerance; new writes are always strict short format.

## 5. Counter schema, initialization and permissions

Collection: **`transaction_number_counters`**. Exact logical schema:

```json
{
  "_id": "CASH_OUT:2026-12-06",
  "transactionType": "CASH_OUT",
  "postingDateWib": "2026-12-06",
  "lastIssued": 15
}
```

The record must have exactly these own data fields; no accessors, arrays, unknown metadata, nulls or silent coercion. `_id`, type and date must match each other and the requested namespace exactly. `lastIssued` must be a primitive safe integer Number in1..999999. Unsafe/negative/fractional/nonnumeric values fail closed. Driver BSON promotion behavior must be tested; do not accept arbitrary Long/Decimal wrapper objects by converting them silently.

Use a normal unsharded collection with simple binary collation and the built-in **unique `_id_` index, key `{_id:1}`**. No redundant compound unique index, TTL, capped/time-series lifecycle or scheduled daily reset. Different day means a new document, not mutation of the previous day's key/metadata. Historical counter documents are retained indefinitely with the financial records.

Readiness must recognize built-in index semantics rather than blindly reuse the custom-index `unique:true` check: a normal collection's canonical `_id_` index can be listed without a `unique:true` property. Require the normal collection/options and exact `_id_`/`{_id:1}` specification, reject incompatible options, and prove duplicate `_id` enforcement in isolated tests. Do not try to recreate `_id_` or add an extra index merely because that catalog property is omitted. See [MongoDB unique indexes](https://www.mongodb.com/docs/manual/core/index-unique/) and the [getIndexes output example](https://www.mongodb.com/docs/manual/reference/method/db.collection.getIndexes/). These references do not replace verification against the actual target MongoDB version.

The existing `financial_transactions.uq_financial_transaction_number` unique `{transactionNo:1}` index remains the final authority against duplicate business references. Existing actor/key and relationship indexes remain unchanged.

Explicit operator initialization creates the empty counter collection and its built-in index only; it does not preseed every day/type or insert financial/counter-zero documents. Proposed tool `apps/api/scripts/transaction-number-counters.mjs` follows the existing strict database-target/env convention, with separate `--init` and read-only `--check`; `--init` requires explicit target-matching approval. No tool is created/executed during TN-02. Init must reject incompatible existing collection options rather than modifying them silently.

Runtime needs `find`, `insert`, `update` on this collection, existing financial-transaction read/write permissions, and the metadata read privileges (`listCollections`, `listIndexes`) needed for readiness. It does not need new delete/drop/reset/provisioning rights for numbering. An operator may need createCollection privileges for explicit init. Existing ordinary startup DDL behavior elsewhere is unchanged; this is not a claim that all existing runtime DDL has been removed.

An insert into an absent collection can implicitly create it; omitting an explicit createCollection call is not enough. After authoritative replay and before any fresh allocation, perform a read-only collection/options/index prerequisite check through the normal database metadata interface, outside the financial session/transaction. Do not assume listCollections/listIndexes are supported inside the financial transaction. Missing/incompatible/unreadable prerequisites reject with NOT_READY before counter insertion. All actual counter reads/writes and the tip probe still use the financial session. Preview and committed replay do not run this new check.

Metadata preflight is not a lock against administrative DDL. **Operational prerequisite:** no concurrent drop/recreate/rename/index modification of these collections while financial posting is admitted; maintenance must quiesce writers first. Runtime credentials must not gain those DDL rights for numbering. A preflight alone cannot guarantee safety against an administrator dropping a collection between check and insert; do not claim it can. If that exclusion cannot be enforced, stop release approval and design a separately reviewed stronger mechanism rather than relying on automatic collection recreation. Isolated integration must prove a collection absent before a request is rejected without recreation; concurrently destructive administrator activity is outside this allocator's guarantee.

## 6. Trusted posting timestamp

Capture one finite server-generated `operationAt` per service invocation after normalizing/authorizing the operation, outside retry callbacks. Preserve current revision IDs, internal key and operation time behavior. For ordinary posting, a narrow trusted repository parameter supplies a cloned Date; every `createPosted*` must persist that same operationAt as postedAt instead of taking a separate clock reading.

Never add operationAt/postedAt/transactionNo to HTTP command fields or canonical business hashes. Existing transactionAt/effective-date handling remains untouched. A server timestamp outside the supported calendar range is an internal failure, not a new restriction on historical business dates.

| Case | Required behavior |
| --- | --- |
| `2026-12-05T16:59:59.999Z` | WIB2026-12-05; suffix date20261205 |
| `2026-12-05T17:00:00.000Z` | WIB2026-12-06; suffix date20261206 |
| Definitively aborted callback retry crosses WIB midnight | Reuse operationAt; derive the same date/namespace, although sequence candidate may change |
| Backdated effective transaction | Number date follows new postedAt, not transactionAt |
| Historical correction | R/P have one new operationAt; P retains original effective transactionAt |
| Same key replay next day/restart | Return original committed record/receipt; no current-day allocation |
| Month/year boundary and leap day | Real WIB calendar boundary; independent new namespace |
| New HTTP invocation after definitely failed attempt | New server operationAt is allowed; no earlier candidate was issued |
| Unknown earlier outcome followed by explicit retry | Replay lookup and uncertainty rules take precedence; never assume the old operation failed merely because today's namespace differs |

OperationAt is logical persisted posting time, not a physical commit-clock guarantee. Do not rewrite historical postedAt to make old number dates agree.

## 7. Runtime namespace integrity strategy

Use one indexed highest-short-reference probe for each namespace allocated, not a full transaction-history materialization or a max()+1 allocator. Construct all regex/range inputs internally from validated prefix/date. Do **not** filter by transaction type in this probe: a wrong-type document claiming a number in the namespace must be detected, not hidden.

Illustrative query for CASH_OUT /2026-12-06:

```javascript
// Read-only probe; not executable implementation added by TN-02.
find({transactionNo: {
  $gte: 'CO-20261206-000001',
  $lte: 'CO-20261206-999999',
  $regex: '^CO-20261206-[0-9]{6}$'
}}, {session, projection: {_id:1, transactionNo:1, type:1, postedAt:1}, maxTimeMS:5000})
  .hint('uq_financial_transaction_number')
  .sort({transactionNo:-1})
  .limit(1)
```

Fixed six digits make descending lexical order equal descending sequence **within this namespace only**. Legacy 32-HEX records must be excluded by exact length/regex even when their lexical values fall inside the numeric range. Validate a returned tip's ObjectId, expected persisted type, short-format day/sequence and postedAt-WIB day. Do not perform ledger/amount revalidation in the numbering module.

The tip is used solely as an integrity witness: the counter decides the next sequence. Never set counter = tip+1 or repair from transaction history.

| Counter / tip state before successful allocation | Result |
| --- | --- |
| No counter and no short reference | First namespace may issue1 |
| No counter but a short reference exists | Internal integrity error; no initialization |
| Valid counter n and highest short reference n | May attempt n+1 |
| Counter below highest issued short reference | Integrity error; rollback any provisional mutation |
| Counter above highest issued short reference, or no matching reference | Integrity error; no gap filling/reset |
| Counter metadata/type/day/key mismatch | Integrity error before increment |
| Corrupt tip metadata/date/type | Integrity error; do not ignore it |
| Counter999999 with matching valid tip | HTTP409 exhaustion; no increment |

For below-cap existing records, acquire the namespace write lock through the conditional increment **before** checking the previous tip, as specified next. Compliant writers cannot publish another record for that namespace while this transaction holds its counter write. A stale counter read must cause CAS failure/write conflict and a whole-transaction retry, not an inconsistent successful report. This lock/CAS design must be proven with actual Book Transfer transaction options; do not assume its read concern was changed to snapshot. At the terminal counter value, no compliant next allocation exists; perform the matching tip validation read-only before exhaustion rejection.

**Bounds and residual limitations:** the probe returns at most one document and has maxTimeMS5000, but limit1 is not a bound on keys/documents examined. Mixed legacy rows may require extra index filtering; no index-only or production-performance claim is made. TN-03B must run explain on isolated mixed-format data and verify ordered IXSCAN behavior without silently accepting a missing/incompatible index. If acceptable cost cannot be demonstrated, stop and seek a separately reviewed strategy; do not add indexes automatically.

This is not global entitlement/financial reconciliation or proof of a gapless historical sequence. It cannot detect a coordinated deletion/rewind of both counter and references, arbitrary lower-number gaps/wrong-type rows beneath a valid tip, or dishonest DDL/admin activity. Existing immutability, least privilege, unique indexes and release-specific backup/restore remain necessary. An explicit operator check may traverse selected namespaces in bounded batches, compare counts/continuity/type/date, and report inconsistencies read-only; it must never reset, repair or renumber. Runtime posting must not scan all dates or materialize all financial records.

## 8. Exact proposed atomic allocation algorithm

The allocator receives `{transactionType, operationAt, session}` from a trusted writer. It must reject a missing/inactive transaction; it never creates its own financial transaction or session. All DB statements are awaited sequentially.

Preconditions: normal authorization, writer-enabled/existing readiness rules, strict intent hash and authoritative actor/key replay check have already succeeded with no matching committed result. Existing fence/source/policy/eligibility checks remain in their established positions. New collection/index prerequisites are explicitly provisioned before startup and checked read-only after replay as described in section5; no allocation path performs DDL or relies on implicit collection creation. Administrative DDL exclusion remains mandatory.

For each required namespace, exactly once per supported financial operation:

1. Derive and validate type, WIB date, deterministic key and prefix. Disallow duplicate namespace requests within one operation. The eight supported flows create at most one new record in each namespace; generic same-type batch posting is outside this contract.
2. Read the exact counter document using the same session; validate the complete schema/metadata/range if present.
3. **Missing namespace:** insert exactly `{_id:key,transactionType,postingDateWib,lastIssued:1}` in this transaction, acquiring the unique-key claim. Then run the short-reference tip probe; it must return no prior short number. If a prior reference exists, throw integrity error and abort, rolling back the provisional inserted counter. A competing first insert may throw only a specifically identified counter `_id_` collision; let the whole transaction abort before considering bounded retry.
4. **Existing namespace below999999:** save validated n; `findOneAndUpdate` with exact `_id`, type, date and `lastIssued:n`, update `$inc:{lastIssued:1}`, same session, returnDocument after and includeResultMetadata false. Validate the returned four-field document and exact n+1 result. A null result or stale-write conflict cannot be treated as success. After the write lock is held, probe the highest short reference; it must be valid and sequence n. Any mismatch aborts and rolls back this increment.
5. **Existing namespace at999999:** validate its matching tip; reject exhaustion without attempting an increment/upsert. A mismatch is integrity failure, not ordinary exhaustion.
6. Format the candidate using the allocated sequence, validated type and same WIB operation date. The result is internal/provisional, not a committed receipt.
7. Return the candidate to the caller. The caller inserts exactly the planned financial record bearing it, performs all unchanged guard/ledger/relationship validations, and commits everything together. Do not allow an allocator-only transaction to commit an issued counter without its financial record.
8. Any later validation/financial/receipt failure aborts the counter mutations, descriptor records, fences and financial movements together. No preview, email/log success notice, public DTO or client response may present the candidate as committed before successful/recovered commit.

MongoDB documentation also distinguishes duplicate-key retry behavior within multi-document transactions; verify the target version rather than assuming automatic upsert retry ([transaction documentation](https://www.mongodb.com/docs/manual/core/transactions/)). All statements within one session are sequential ([Node transaction guidance](https://www.mongodb.com/docs/drivers/node/current/crud/transactions/)).

No `upsert` with an exhaustion predicate is used: it could turn an exhausted/malformed existing namespace into a confusing duplicate-key insert. No read-then-unconditional-set update, external reservation, per-process counter, Redis, external service or block reservation is needed.

For corrections, acquire requested counters in **ascending deterministic namespace-key order**. Thus CASH_IN before CASH_IN_REVERSAL, CASH_OUT before CASH_OUT_REVERSAL. This metadata lock order does not dictate descriptor insertion order or financial movement order. Financial R/P identity and type determine which candidate is attached to which record. Same operationAt means both keys have the same day. Both counters commit/rollback together.

## 9. Concurrency and bounded retry contract

Existing `withTransaction` retry behavior and transaction options remain authoritative. Single-document counter contention is expected, not evidence of financial corruption. Retain unique indexes as the final defense.

- Driver-labelled TransientTransactionError/write conflicts are propagated to withTransaction; do not swallow or relabel them as domain corruption.
- A first-counter insert duplicate must be identified at that exact counter insert boundary, with expected namespace `_id_` evidence. A CAS-null allocation conflict may use the same safe retry policy only after definite abort. Do not infer this class from every raw11000.
- Let withTransaction abort/settle the failed attempt. Never repeat a failed statement inside the same aborted session transaction.
- Reuse the existing maximum of **three explicit outer transaction attempts total** for ordinary writers and CI revision, sharing that budget with their existing first-guard collision handling; do not nest three new attempts inside each existing attempt. CO revision may add at most three explicit attempts for the narrowly typed counter-initialization conflict only. Its unrelated unique-claim handling is unchanged.
- Capture a monotonic **120,000ms retry-admission horizon** at invocation start. Additional explicit attempts, and numbering allocation entered by a driver retry, cannot begin after it expires. A callback-side check throws a non-transient numbering-busy error when the numbering retry admission budget is exhausted; normal abort follows. This does not change stable operationAt or writer transaction options.
- The locked/resolved MongoDB7.8 driver has its own retry horizon; `withTransaction({timeoutMS:...})` must not be assumed to enforce a new limit. Three explicit attempts is **not** three maximum callback executions. Preserve driver commit retries. The admission horizon is not a hard HTTP/socket/commit deadline; an admitted in-flight attempt or commit reconciliation may finish later. No max-latency guarantee is claimed.
- New explicit attempts always re-enter authoritative replay checks and all financial validation. They never reuse an aborted cached sequence, mutate a previously committed record, or generate a new client key.
- UnknownTransactionCommitResult and writer-specific uncertainty take priority over numbering-busy/exhaustion/integrity mapping. No additional financial callback is started merely because the receipt lookup is absent, times out or errors. Preserve current same-key recovery.
- No broad retry of transaction-number unique collisions, actor/key conflicts, relationship claims, corrupt counters or exhaustion. Number-unique collision must abort, check for an already committed matching actor/key result under the existing recovery rules, otherwise fail integrity and require investigation.

Independent namespaces do not share a numbering document. Same namespace serializes on its counter; correction touches two. Existing owner guards and GLOBAL hierarchy fence still cause contention across otherwise independent namespaces. No production throughput/latency acceptance follows from this design.

## 10. TN-02-A01 — proposed retry-number stability amendment

**Proposed, not applied.** Only uncommitted candidate number equality may change. R/P ObjectIds, internal replacement UUID, canonical request hash, reason/amount intent, operation timestamp, reciprocal relationships, financial transitions and committed results remain locked.

Exact baseline statements needing narrow later edits:

| Existing assertion/document | Proposed amendment boundary |
| --- | --- |
| `apps/api/integration/cash-in-revision-posting.integration.mjs:219-234` | `attempts` currently includes both transactionNo values at223 and deep-equals the whole arrays at233. Compare IDs/key/time unchanged; separately validate each candidate's format/type/date and final persisted number. Do not delete/skip the test. |
| `docs/design/cash-in-revision-posting.md:76-78,155-157` | Remove only the requirement that uncommitted numbers are generated outside/fixed across callbacks; retain stable IDs/key/time and all financial guarantees. |
| `docs/design/cash-out-revision-posting.md:176` | Same narrow wording change; preserve all other idempotency/recovery guarantees. |
| `docs/design/cash-out-reversal-correction.md:254-255` | Same numbers-only exception; existing identity/time/internal-key requirements remain. |
| `apps/api/integration/cash-out-revision-posting.integration.mjs:207-211` | Existing assertion already compares IDs/key/time only; preserve it unchanged and add separate candidate/committed-number checks. No unnecessary relaxation. |

Before: `attemptA.{IDs,key,time,numbers} === attemptB.{IDs,key,time,numbers}`.

After: `attemptA.{IDs,key,time} === attemptB.{IDs,key,time}`; each attempted candidate is valid for its type and stable operation day; only the final committed candidate is issued and every replay resolves to that exact persisted result. A simple retry may produce the same candidate; do not require either equality or inequality in all cases. Add an interleaved definitively aborted attempt in which another transaction consumes the next number, proving that candidate change is supported without changed identity or duplicate money.

Revision receipts currently carry IDs, not R/P transaction numbers. Preserve the receipt DTO exactly; prove number stability by following its IDs through existing Detail/ledger reads. Existing design documents/tests are untouched in TN-02; this amendment requires explicit approval before TN-03D editing.

## 11. TN-02-A02 — proposed minimal ordinary replay integration

**Proposed, not applied.** The existing outside lookup may remain an immutable committed-record fast path. It must compare the same canonical requestHash as today. New trusted operationAt, numbers and counter metadata must not enter business hashes.

Inside each ordinary withTransaction callback, before fence/counter allocation and new record insertion, invoke existing `FinancialTransactionRepository.findByActorAndKey({actorId,idempotencyKey,session})`. Matching hash returns the original record immediately. Different intent/type/source under a globally shared actor/key conflicts as it does today; do not turn a cross-writer collision into replay. Do not introduce a new idempotency collection, TTL or generic posting coordinator.

Authorized proposed insertion points:

| Service / baseline location | In-transaction check |
| --- | --- |
| CashInPostingService.postCashIn, callback at263-270 | Before readLockedActivePolicy/fence and before allocator |
| CashOutPostingService.postCashOut, callback at281-292 | Before acquireHierarchyFence and allocator |
| BookTransferPostingService.postBookTransfer, callback at177-186 | Before counter/record and any balance initialization |
| AllocationReallocationPostingService.postAllocationReallocation, callback at228-247 | Before hierarchy fence and allocator |

This in-transaction lookup closes the outer-fast-path race. Concurrent same-key calls may attempt provisional work before one wins, but a losing aborted attempt cannot leave a committed counter increment. Driver retry must find the winner and return it before any new allocation. Different actors remain separate actor/key namespaces while sharing the type/day number counter. Ordinary and revision writers continue sharing the existing global actor/key uniqueness contract.

Committed replay next day, after restart, or at an exhausted/unavailable counter must not consult/increment that counter or require its namespace to be usable. Put new numbering-specific per-write checks **after** authoritative replay lookup. Existing authentication, role/Origin, writer flag and original revision readiness rules remain mandatory; this is not permission to bypass a disabled/unready revision writer. If the database/financial record itself cannot be read, recovery cannot promise a result. A cold process blocked by missing startup prerequisites cannot serve replay until the operational prerequisite is restored or a separately approved compatible reader is used.

### New error/recovery compatibility boundary

Source-verified ordinary recovery handlers release most HTTP409 intents (`book-transfer-recovery.js:86-88`, `cash-in-recovery.js:82-84`, `cash-out-recovery.js:85-87`, `reallocation-recovery.js:85-87`). The new409 exhaustion code must not discard an earlier uncertain same-key attempt, especially after a retry on another WIB day. An internal500 integrity error already remains non-definitive in these handlers and must stay so.

Minimal proposed TN-04 extension for the **new numbering code only**: preserve stored intent/key on TRANSACTION_NUMBER_EXHAUSTED as well as503/500, including restored pending attempts. No new key or automatic retry. Distinguish rejection of this attempt from resolution of all earlier attempts in the message. Conservatively retaining an intent on an initial exhaustion is acceptable; it can be retried explicitly with the same key after operator reconciliation or on another day. Do not add a new cancellation/repair workflow, storage schema migration or generic recovery redesign. Existing revision `previouslyUncertain` protections remain unchanged. Tests must cover fresh, same-tab retry and remount/restored pending cases. This is an explicit numbering-only proposed integration exception requiring TN-04 approval, not an application change authorized by TN-02.

## 12. Exact writer integration matrix

All four ordinary `createPosted*` validators move to strict **new short-format writes bound to trusted postedAt and persisted type**. Reads/replay/legacy fixtures remain separate. The six services retain existing authorization, balances, ledgers, policies, hashing, ObjectId behavior and transaction options.

| Effective flow | Allocation insertion point after authoritative replay | Required namespaces | Preserved financial order/options |
| --- | --- | --- | --- |
| Ordinary CI | After existing locked active policy/distribution validation, before createPostedCashIn at279 | CASH_IN | Record; Physical IN/ledger; nonzero Allocation IN/ledgers. Primary/snapshot/majority unchanged. |
| Ordinary CO | After existing fence and before createPostedCashOut at296 | CASH_OUT | Record; Physical OUT/ledger; Allocation OUT/ledger. Primary/snapshot/majority unchanged. |
| Book Transfer | After new in-transaction replay, before createPostedBookTransfer at179 | BOOK_TRANSFER | Record; source/destination guards; two Physical ledger entries. Primary/majority unchanged, **no silent readConcern addition**. |
| Reallocation | After existing fence and before createPostedAllocationReallocation at240 | ALLOCATION_REALLOCATION | Record; source Allocation OUT/ledger; destination IN/ledger. Primary/snapshot/majority unchanged. |
| CI full reversal | After existing planning/validation at115, before descriptor insertion | CASH_IN_REVERSAL only | R insert; unchanged reversal OUT movements. Existing snapshot/majority/maxCommitTimeMS5000. |
| CI correction | Same boundary, both allocations before R/P insertion | CASH_IN then CASH_IN_REVERSAL | Descriptors R then P; financial **P credit before R debit**, including original immutable policy distribution/rounding. |
| CO full reversal | After planning at100, before final numbered descriptors/prospective validation/insertion | CASH_OUT_REVERSAL only | R insert; Physical/Allocation IN; precommit readability checks unchanged. Existing snapshot/majority/maxCommitTimeMS5000. |
| CO correction | Same boundary, both allocations before final numbered descriptors | CASH_OUT then CASH_OUT_REVERSAL | Descriptors R then P; financial **R credit before P debit**; final guard checks unchanged. |

Replacement belongs to the same atomic revision operation, never a separately committed call to ordinary posting. Existing stable revision IDs/key/time remain outside retries. Ordinary ObjectId creation can remain in its existing repository callback position; historical IDs are never changed and committed replay returns the stored ID. Add operationAt as an explicit internal repository parameter, never a client input field.

Allocation before a later ordinary owner validation is provisional: its failure must abort the counter too. Do not move or weaken financial validations to avoid a counter rollback. Canonical lock order remains existing hierarchy fence first where used, then sorted counter keys, then existing owner/movement order. No new global hierarchy fence is added to Book Transfer.

## 13. Preview and reader isolation

Cash In preview remains unchanged/read-only. Cash Out preview must separate temporary prospective descriptors from final commit descriptors. Keep its existing in-memory UUID-style temporary references (or another validator-compatible private placeholder), with no allocator dependency and no issued-number claim. Existing prospective graph checks use transactionNo as nonempty metadata, not a sequence reservation; do not weaken financial/relationship checks.

Execute obtains final short candidates in-session, builds final descriptors using the stable R/P identities and operationAt, then performs existing prospective and persisted readability validations. No public preview/receipt field addition is required. Preview must not insert a counter, initialize collection/indexes, mutate fence/guards, or reserve/expose a future business number.

History/Detail/Dashboard/reports/CSV have no allocator dependency. Reader requests perform no numbering writes and remain usable in a running process even if a namespace is exhausted or invalid, subject to their existing financial integrity contracts. Readiness/metadata checks are read-only. Do not add a global HTTP hook that blocks all reads because one numbering namespace fails.

## 14. Sanitized error contract proposed for approval

All new codes use the existing error-envelope shape, no counter DTO, database name, URI, index details, attempted number or raw Mongo error. Existing Cache-Control/session/RBAC rules remain. Internal typed errors must be distinguished before existing generic11000 handling; route maps are explicit, not a global handler change.

| Condition | Proposed public result | Recovery meaning |
| --- | --- | --- |
| Valid matching counter/tip at999999 | **409 TRANSACTION_NUMBER_EXHAUSTED** | This attempt cannot issue another number; preserve prior uncertain intent/key as above |
| Counter missing with issued short reference | Existing sanitized500 integrity mapping by writer | Never repair or declare all earlier attempts rolled back |
| Invalid counter number/schema or namespace metadata | Existing sanitized500 integrity mapping by writer | No raw state; no coercion |
| Behind/ahead counter, corrupt tip, or unresolved business-number unique collision | Existing sanitized500 integrity mapping by writer | Abort; no gap filling, reset or UUID fallback |
| Collection/index readiness or namespace probe unavailable/timed out | **503 TRANSACTION_NUMBER_NOT_READY** | No financial success claim; retain intent/key |
| Safe initialization/CAS retry budget exhausted | **503 TRANSACTION_NUMBER_BUSY** | Explicit same-key recovery/retry only; no automatic repost |
| Unknown financial commit outcome | Existing writer-specific503 uncertainty response | Takes precedence over all new numbering classifications |

Existing500 mappings to preserve for numbering integrity: ordinary CI/CO/RA HTTP500 `INTERNAL_ERROR`; BT HTTP500 `INTERNAL_SERVER_ERROR` (current global handler); CI revision HTTP500 `INTERNAL_ERROR`; CO revision HTTP500 `CASH_OUT_REVISION_DATA_INVALID`. No new public counter-corruption fields. The three new named numbering codes above are proposed additions for review, not currently implemented responses.

Private collision classification is a required numbering integration detail: baseline `financial-transaction-repository.js:247-255,312-320,363-371,434-442` collapses raw duplicate-key information into FinancialTransactionConflictError. Preserve a narrow private discriminator for the existing number-index constraint before that information is lost; do not expose raw error text/key values or change actor/key/source-claim semantics. Ordinary service catches must first run the existing matching actor/key recovery, then classify an unrecovered verified number collision as integrity failure. Revision direct inserts retain raw duplicate context, but their existing generic11000 branch likewise needs this number-only distinction after receipt lookup. Actor/key and relationship collisions keep existing handling; unknown/unclassified database constraints do not become initialization retries. This does not authorize a generic financial repository refactor.

Existing uncertainty codes differ: ordinary CI/CO/RA routes use `COMMIT_OUTCOME_UNKNOWN`, Book Transfer uses `POSTING_OUTCOME_UNKNOWN`, revisions use `COMMIT_OUTCOME_UNKNOWN`. Keep them distinct and preserve their existing envelope details. Do not downgrade an unknown error label to a fresh409 or claim an integrity error proves rollback. Counter errors thrown before commit must still complete abort of this attempt before a definitive response is emitted. Earlier unresolved invocations remain separate.

The current generic global handler does not pass through arbitrary503 errors; the four existing route families need narrow typed-numbering mapping for the new409/503 codes. Proposed shared mapper is specific to numbering, not a new financial API/framework. Existing financial/idempotency/authorization error mappings stay unchanged.

## 15. Backward and frontend compatibility

Historical CI/CO/BT/AR/CIR/COR and new CI/CO/BT/RA/CIR/COR coexist. New reversal/correction can reference legacy originals/replacements by ObjectId. No current-policy recalculation, number-based relationship matching, prefix-derived type mutation or historical timestamp repair.

Generic readers continue their current nonempty-string contract; do not introduce a new-format-only check in History, Detail, graph readers, reporting or CSV. Future ordinary writes cannot accept legacy format as fallback. Pure-domain/reader fixtures may retain old references; actual posting fixtures that call newly integrated writers must use the new allocator. New short production-style fixture insertion that participates in allocator tests must seed matching counters atomically/under owned setup, or deliberately expect integrity failure.

### Mandatory Book Transfer parser

`apps/web/src/services/book-transfer.js:29-42` must preserve HTTP200 `{transaction:...}`, ObjectId/amount/owner/type/status/postedAt matching and ambiguous-success behavior. Only reference recognition expands:

| Response reference | Result |
| --- | --- |
| Legacy `BT-YYYYMMDD-<32 uppercase HEX>`, real supported calendar day | Accept with all existing receipt checks; do not require date=postedAt day because old generation used separate clocks |
| Short `BT-YYYYMMDD-NNNNNN`, sequence1..999999 | Accept only with real supported day and day matching response postedAt in WIB |
| Wrong prefix/type, malformed date, zero/wrong-length/nondecimal short suffix | INVALID_RESPONSE; treat malformed success as ambiguous, retain original key |
| Valid number but wrong amount/account/ID/status/timestamp | Existing malformed-receipt rejection remains |
| Replay returning either valid legacy or short format | Accept the original persisted result without counter access |

Do not add UUID-v4-bit validation or normalize the returned number's case/value. New short date validation is recognition of the server contract, not a client-controlled posting-date field. Additional frontend consumers are currently format-tolerant (source table above), but mixed-format regression remains mandatory. Narrow new error/recovery compatibility in section11 is part of TN-04 review.

Transaction Information retains full authoritative value, current grid/wrapping and existing monetary fields. Assess desktop, mobile, dark theme and keyboard behavior in TN-05. No new copy button, page redesign or truncated stored alias. Dedicated number search does not currently exist and is explicitly out of scope. History ordering remains postedAt DESC/_id DESC; cursor identities and report/CSV field names/formulas remain unchanged.

## 16. Operational readiness, startup and rollout

### Minimal prerequisites and failure behavior

One new collection, built-in `_id_`, existing unique number index, explicit operator init/check. No historical migration, extra numbering index, dependency, Redis, external service, scheduled reset, new environment variable or numbering activation flag is required by the chosen small-application rollout.

Proposed operator commands, **not created or run in TN-02**:

```text
node apps/api/scripts/transaction-number-counters.mjs --check <verified-database-name>
node apps/api/scripts/transaction-number-counters.mjs --init <verified-database-name>
```

Tool loads existing private configured MongoDB URI/database and requires the explicit database argument to match. `--init` additionally requires an explicit reviewed approval mechanism following the existing index tool convention; use an interactive exact-target approval rather than adding a persistent application environment setting. It creates only the absent standard collection and automatic `_id_`, with no seed/reset/migration. `--check` verifies collection options, `_id_`, existing exact number uniqueness and required topology without provisioning. Never print credentials. A namespace consistency audit is separately explicit, bounded and read-only; readiness is not an automatic global repair/audit.

After explicit initialization, startup performs a read-only numbering-prerequisite check before app.listen. Existing ordinary index maintenance and enabled revision readiness remain unchanged; no new automatic counter DDL. **Chosen consequence:** missing/incompatible counter collection/index at cold start fails startup, so this single-process application cannot serve unrelated reads either until the operator restores prerequisites or uses an approved compatible release. This operational dependency is deliberate and must not be hidden as reader-specific failure. Initialize/check before deploying the writer release.

In a running process, reads and already committed replay do not consult allocator namespace state. New posting checks occur after replay and fail closed on unavailable/corrupt/exhausted namespace. The numbering metadata preflight in section5 must catch an absent collection before insertion; it neither provisions resources nor guarantees exclusion of concurrent administrator DDL. `/ready` remains its existing database connectivity contract, not a guarantee every namespace can issue a number. Existing informational revision capabilities are not reservations; no new DTO/capability endpoint is introduced. Numbering failures must not turn a disabled writer on, weaken original startup enforcement or prevent committed replay merely to discover an exhausted new namespace.

### Practical reader-compatible deployment

TN-03/TN-04 development order is not permission to deploy short-number writers before client compatibility. All runtime stages require separate approval.

1. Resolve release-specific backup/restore and production acceptance decisions; previous feature waivers do not carry forward. Backups/restores must include both counter collection and financial records from a consistent recovery point.
2. Build/test the TN-04-compatible client and all writers locally. Confirm the BT dual parser and new-error intent retention before any production short response can occur.
3. For the small known-user application, coordinate a maintenance window. Reconcile all unresolved posting intents using original keys **before** closing/reloading tabs; sessionStorage may be lost when a tab closes. Stop admission of new financial operations and settle in-flight work. Do not erase sessions/storage or guess a replacement key.
4. Stop the application service in that separately approved window. Explicitly initialize/check the counter collection and existing indexes on the verified production target; no financial mutation/renumbering. Use locked dependencies and approved artifacts.
5. Publish the compatible frontend first while API posting is unavailable. All authorized clients must hard reload/load the verified new fingerprinted bundle; uploading assets alone does not update open tabs or cached JavaScript. Preserve existing auth/cookie/route behavior.
6. Build/restart the approved writer-capable backend only after prerequisites and compatible-client assurance are satisfied. Keep actual CI/CO revision flags at their existing approved values; numbering is not permission to activate/deactivate a revision writer.
7. Verify existing reads, mixed legacy/short references, BT receipt/recovery and owner-approved legitimate financial acceptance. Report actual evidence only. Stop rollout if any old client remains or pending intent cannot be reconciled.

If a maintenance window and complete compatible-client assurance are not practical, use a separately reviewed **compatibility-only preparation release** that keeps backend UUID generation, followed by confirmed client refresh and a later writer release. That release alone still does not refresh old tabs automatically. If clients cannot be bounded/verified, defer activation and seek a separately approved gating solution; do not silently add a new flag now.

### Recovery

Preserve all committed short numbers and counter documents. Never delete/reset counters on rollback, repair ledger/balance state, renumber originals, or restore counters separately from the financial database. Keep the existing reader-compatible constraints for CI/CO revision types. A pre-TN BT frontend cannot accept short successful responses; rollback must retain the compatible client/readers. Prefer an approved forward fix; a compatibility-only backend that resumes UUID generation could be evaluated separately without resetting counters, but is not an automatic fallback or certified rollback target. A later numbering writer must resume validated retained counters. Disaster restore requires a separately authorized consistent recovery and reconciliation, not blind overwrite of newer legitimate transactions.

## 17. Detailed required test matrix

All rows are planned acceptance, **not executed TN-02 evidence**. M denotes real identity-verified isolated MongoDB replica-set integration, U pure/unit, H HTTP, F frontend/mounted or manual as indicated.

| ID | Layer | Required assertion |
| --- | --- | --- |
| N01 | U | Exact six persisted-type/prefix mappings; unknown aliases/types rejected; ordinary writer enum stays four types |
| N02 | U | All six examples, six decimal digits,1/999999 accepted;0/000000/seven-digit/fractional/negative/unsafe/nonnumeric rejected |
| N03 | U/F | Legacy AR and new RA coexist; no persisted enum rename; legacy32-HEX recognition without new UUID-bit assumptions |
| N04 | U | Exact key/schema/type/day match; zero state, accessors, arrays, extra fields and metadata mismatches rejected without coercion |
| N05 | U | Real calendar validation including leap day, invalid Feb31, supported year bounds and WIB conversion outside range |
| N06 | M | First allocation creates1 and exactly one matching posted financial record, not persistent zero |
| N07 | M | Next day starts1 in a new document; yesterday unchanged; all six type/day namespaces independent |
| N08 | M | Ordinary/replacement CI share one counter; ordinary/replacement CO share one counter |
| N09 | M/H | All four ordinary and four revision effective flows produce correct record count, short prefix/day and unchanged financial effects |
| N10 | M/H | CI reversal allocates CIR only; CO reversal COR only; no unused replacement increments |
| N11 | M | CI correction two counters atomically; P credit before R debit preserved |
| N12 | M | CO correction two counters atomically; R credit before P debit preserved |
| N13 | U/M | WIB midnight, month-end, year-end, backdated transactionAt and historical correction use trusted postedAt |
| N14 | M | Definitively aborted retry crossing midnight retains operationAt/IDs/key; candidates can change under interleaving |
| N15 | M | Concurrent first namespace: one `_id` document; unique committed references; safe bounded retries on real first-insert race |
| N16 | M | Concurrent existing counter increments and stale CAS/write conflicts yield unique references and correct final counter |
| N17 | M/H | Concurrent same actor/key/intent yields one operation; loser/replay leaves no extra committed increment |
| N18 | M/H | Changed intent, cross-writer actor/key and competing source claims reject without broad duplicate retry or financial side effects |
| N19 | M/H | Different actors may share key but not business number; retained actor/key semantics |
| N20 | M/H | Replay after restart/next day/exhausted counter/unavailable namespace returns original persisted result without allocation |
| N21 | M | Missing counter+no short tip initializes; missing counter+existing short tip fails; legacy-only day still starts1 |
| N22 | U/M | Counter behind tip, ahead of tip, tip missing, wrong-type/day tip and corrupt state all fail closed; no auto repair |
| N23 | M |999998→999999 succeeds; next fresh posting409 EXHAUSTED; already committed replay still succeeds |
| N24 | M | Rollback immediately after each counter allocation restores counters and original fingerprints |
| N25 | M | Failure after record insert, each financial guard/ledger boundary and precommit receipt check rolls back counters and money together |
| N26 | M/H | Two-counter failure at second namespace/exhaustion rolls back the first; deterministic access ordering under concurrency |
| N27 | M/H | Existing global number unique collision rolls back; matching actor/key recovery only; no broad retry/reset/fallback |
| N28 | M/H | Lost commit response with actual committed record recovers exact same reference; missing/unreadable receipt preserves uncertainty and never auto-posts |
| N29 | M/H | Preview, History, Detail, Dashboard, all reports/CSV and committed replay make no counter/DDL/financial writes |
| N30 | M | Explain with mixed legacy/short namespace data verifies chosen index/sort strategy; record keys/docs examined and timeout behavior without production claims |
| N31 | M/H | Missing/incompatible initialization prerequisites fail cold start as documented; running read paths remain independent of exhausted/corrupt namespace |
| N32 | H | Exact sanitized409/503 and existing500/unknown mappings for all four route families; no counter/DB/secrets leak |
| N33 | F | BT accepts valid legacy/short200 receipt, rejects wrong prefix/day/sequence and other forged receipt fields, preserves ambiguous-success recovery |
| N34 | F | New numbering409/503/500 after earlier unknown result, after remount and across WIB days cannot discard stored intent/key or auto-submit |
| N35 | M/F | Mixed-format originals/replacements/revision chains, History/Detail/navigation, movement reports and CSV preserve exact identifiers/values/order |
| N36 | F/manual | Detail desktop/mobile/dark/keyboard/overflow; full legacy reference accessible; no fabricated visual PASS |
| N37 | M | Book Transfer counter lock/tip/CAS integrity under its unchanged actual transaction options, with monitored commands; no assumed snapshot upgrade |
| N38 | M | New collection/index setup occurs only in owned fixture/operator setup, never imported/startup financial allocation/preview; verify required rights and that an absent running-process collection is rejected before implicit recreation; metadata checks stay outside the financial transaction |
| N39 | M | Counter documents included in before/after fingerprints, ownership cleanup and immutable original transaction/policy/ledger evidence |
| N40 | U/M/F | Existing financial arithmetic, rounding, balances, BT conservation, RA, BUG-001, auth/RBAC, flags, net reporting and CSV reconciliation remain unchanged |

Future regression includes focused numbering, all posting/revision/read/report/export suites, frontend recovery/BT suites, full workspace tests/builds, syntax and tracked/untracked whitespace. Do not reuse a previous fixture namespace, production URI or localhost-only isolation assumption. Reuse the existing positive deployment/process fingerprint and explicit ownership pattern, extend fixture collection allowlists/fingerprints/cleanup for counters, and retain sanitized command/explain evidence. No database tests are authorized or run in TN-02.

## 18. Protected scope and proposed implementation inventory

Protected by default: financial arithmetic; CI distribution/rounding; CO validation; BT conservation; RA semantics; Physical/Allocation ledgers and guards; Allocation Policy/snapshots; hierarchy fence and BUG-001; FEATURE-001/002 planner/financial contracts; authorization; canonical hashing; immutable transactions; reporting formulas; CSV business schemas; existing relationship index definitions. Do not treat numbering as approval to rewrite those modules.

Exact proposed new runtime/operational files (require later stage approval):

1. `packages/contracts/src/transaction-number.js` — portable pure contract only.
2. `apps/api/src/modules/transactions/transaction-number-repository.js` — allocator, scoped integrity/readiness, typed internal failures and numbering-specific retry admission helpers.
3. `apps/api/src/modules/transactions/transaction-number-http-contract.js` — small typed-error mapping for existing envelopes; no endpoint or financial coordinator.
4. `apps/api/scripts/transaction-number-counters.mjs` — explicit init/check, no automatic repair.

Exact existing integration files proposed for review:

- `packages/contracts/src/index.js` — additive pure exports; `constants.js`, money and reporting formula modules remain unchanged.
- `apps/api/src/modules/transactions/financial-transaction-repository.js` — strict short write validation/trusted operationAt and private number-collision discriminator; actor/key/hash/identity semantics otherwise unchanged.
- `apps/api/src/modules/transactions/cash-in-posting-service.js`
- `apps/api/src/modules/transactions/cash-out-posting-service.js`
- `apps/api/src/modules/transactions/book-transfer-posting-service.js`
- `apps/api/src/modules/transactions/allocation-reallocation-posting-service.js`
- `apps/api/src/modules/transactions/cash-in-revision-service.js`
- `apps/api/src/modules/transactions/cash-out-revision-service.js`
- `apps/api/src/modules/transactions/financial-posting-routes.js`
- `apps/api/src/modules/transactions/transaction-routes.js`
- `apps/api/src/modules/transactions/cash-in-revision-routes.js`
- `apps/api/src/modules/transactions/cash-out-revision-routes.js`
- `apps/api/src/server.js` — read-only shared prerequisite check before listen.
- `apps/web/src/services/book-transfer.js` — dual response compatibility.
- `apps/web/src/services/book-transfer-recovery.js`
- `apps/web/src/services/cash-in-recovery.js`
- `apps/web/src/services/cash-out-recovery.js`
- `apps/web/src/services/reallocation-recovery.js` — last four: only new-numbering-code intent retention/presentation from TN-02-A02, subject to explicit TN-04 scope approval; no storage schema/global recovery redesign.

Revision repository insertion methods need no architectural change if services pass final numbered descriptors; they remain protected unless a specific implementation need is reviewed. No required change to transaction read DTOs, public preview/receipts, revision recovery storage, route names, App.vue, router, global CSS or report/CSV modules.

Proposed new tests:

- `packages/contracts/test/transaction-number.test.js`
- `apps/api/test/transaction-number-repository.test.js`
- `apps/api/test/transaction-number-http-contract.test.js`
- `apps/api/integration/transaction-number-standardization.integration.mjs`

Existing affected test/fixture paths to review, not blanket edit:

- `apps/api/integration/{cash-in-posting,cash-out-posting,book-transfer-posting,allocation-reallocation-posting,cash-in-revision-posting,cash-out-revision-posting}.integration.mjs`
- `apps/api/test/{financial-posting-error-map,financial-posting-routes,financial-posting-app-wiring,transaction-routes,cash-in-revision-posting,cash-out-revision-posting}.test.js`
- `apps/api/test-support/cash-out-revision-posting-fixtures.js` and any service mock that needs an explicitly injected numbering adapter; retain legacy read-only fixtures and financial assertions.
- `apps/web/test/{book-transfer,book-transfer-recovery,cash-in-recovery,cash-out-recovery,reallocation-recovery,financial-transactions,transaction-detail-view}.test.js`, after checking actual existing filenames and exact scope at stage entry.

Later documentation edits are limited to TN-02-A01's exact prior statements and numbering operational/acceptance records. No earlier test, domain or design document is edited now. No package manifest/lockfile change is required.

## 19. Controlled implementation roadmap and approval gates

| Stage | Dependency and scope | Required approval / exit gate |
| --- | --- | --- |
| TN-03A Pure numbering domain | Approve this contract; add portable pure module/exports/tests only; no DB integration | Separate execution approval; mappings/calendar/recognition/range/schema tests PASS; protected financial modules unchanged |
| TN-03B Atomic repository/init | Depends on03A; owned isolated counter implementation/tool/tests only, no production writer integration | Explicit isolated-write approval and fresh positive identity; **actual MongoDB proof** of first-init contention, CAS/tip algorithm, limits, rollback, indexes, BT options and no unbounded materialization before03C/03D approval |
| TN-03C Ordinary writer integration | Depends on03B evidence; approve A02 plus trusted timestamp integration, route maps/startup changes | All four flows, global actor/key races, timestamps, unknown outcomes, full financial rollback and unchanged writer options PASS; no production deployment |
| TN-03D Revision integration | Depends on03B and reviewed03C; explicit **TN-02-A01** approval before test/doc exception | Stable IDs/key/time, conditional record counts, preview zero writes, two-counter atomicity, unchanged CI/CO financial order and immutable source/policy PASS |
| TN-04 Frontend/read compatibility | May develop compat-only parser/error support after03A in parallel with later backend work; deployment must precede short responses | Separate approval of BT parser and narrowly scoped A02 ordinary recovery handling; mixed-format/read/report/CSV/recovery acceptance; no search/redesign |
| TN-05 End-to-end acceptance |03C/03D/04 complete | Fresh regression/build, actual isolated concurrency/integrity/unknown/cutoff evidence, protected hashes and real desktop/mobile/dark manual acceptance; no invented screenshots |
| TN-06 Release/deployment/closure | All acceptance gates approved | Separate commit/push, release-specific backup/restore decision, init/readiness, old-client/pending-intent controls, deployment and production acceptance approval; no implied activation authority |

No row is executed by TN-02. A pure domain review is not approval to connect to MongoDB or change writers. If actual integration disproves lock/tip consistency, retry classification, first-init safety, response compatibility or query cost, stop the affected stage and revise the design for approval rather than weakening tests or financial protections.

## 20. Decisions, residual risks and TN-02 verification

Technical choices selected for review: one dedicated collection; deterministic type/day `_id`; no zero documents/TTL; built-in uniqueness plus existing number index; lock-before-tip integrity check for below-cap counters; same trusted operationAt; sorted metadata lock order; bounded additional retries; exact three public numbering codes; reader-compatible controlled maintenance rollout without a new flag; shared pure contracts module; no new search/UI redesign.

Outstanding **approval/evidence gates**, not hidden implementation decisions:

1. Approve TN-02-A01's candidate-number-only amendment and exact prior test/doc scope.
2. Approve TN-02-A02's four ordinary in-transaction checks and the explicitly proposed new-error-only frontend recovery exception at TN-04.
3. Approve the proposed409/503 numbering codes, runtime tip strategy, retry-admission policy and documented cold-start read availability consequence before integration.
4. Obtain TN-03B actual isolated MongoDB results/explain evidence; no correctness/performance PASS is claimed for this unimplemented design.
5. Verify deployed MongoDB/tooling/permissions and client refresh strategy in a separately approved release stage; no production access here.
6. Make FEATURE-003-specific backup/restore and operational acceptance decisions. Prior feature waivers are not inherited.

Residual limits include mixed legacy index-scan cost, same-namespace contention plus existing fence/owner locks, no global historical corruption proof from a tip probe, uncertain earlier HTTP attempts across dates, driver retry horizon versus actual latency, and manual assurance that old browser tabs are no longer using the strict BT parser. These must be measured/tested or explicitly controlled; they do not justify adding infrastructure, weakening integrity, silently changing transaction options or fabricating acceptance.

TN-02 verification is documentation-only: initial tracked-file hashes captured for518 files; all must remain byte-identical, sole new path must be `docs/design/transaction-number-standardization.md`, no staged files, valid relative source references and whitespace review. No npm test/build or MongoDB tests are needed/run for this design-only change. Historical5,718 PASS and previous acceptance evidence remain unchanged. The final task report records the actual Git/whitespace/hash verification result.

**Recommendation: READY FOR TN-03 DESIGN/EXECUTION-SCOPE REVIEW, subject to the explicit approvals and evidence gates above. No TN-03 implementation, database provisioning, commit, push, deployment or production access is authorized or performed by TN-02.**
