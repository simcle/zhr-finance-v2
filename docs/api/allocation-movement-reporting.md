# Allocation Movement Reporting

`GET /api/v1/reports/allocation-movements?allocationId=<24hex>&month=YYYY-MM`

Read-only, backend-authoritative movements for **one Allocation LEAF**. Existing cookie authentication is required. ADMIN and FINANCE receive 200; VIEWER receives 403; anonymous receives 401. Every response, including errors, has `Cache-Control: no-store`. No posting, ledger writes, guard initialization, policy queries, hierarchy writes or index provisioning occur.

## Query and errors

| Parameter | Contract |
| --- | --- |
| allocationId | Required 24 hexadecimal characters, normalized to lowercase. Existing ACTIVE, INACTIVE and ARCHIVED LEAFs are eligible. |
| month | Required `YYYY-MM`, 1000-01 through 9998-12, using existing Reporting month validation. |
| limit | Optional integer string 1–100, default 50. Bounds retained even for empty reports. |
| cursor | Optional opaque canonical base64url cursor issued for the same allocationId/month. |

Unknown parameters, repeated values/arrays, malformed IDs/months/limits/cursors, or incompatible cursors: 400 `VALIDATION_ERROR`. Existing GROUP selection: 400 with a clear “Select one Allocation LEAF” message. Unknown allocation: 404 `NOT_FOUND`. Corrupt persisted data: 500 `ALLOCATION_MOVEMENT_DATA_INVALID`. Other failures, including MongoDB timeout/sort-memory errors: sanitized 500 `INTERNAL_ERROR`. Responses never include query plans, raw documents, stack traces, actor metadata, guard versions or credentials.

## Sources and classification

Sources: `allocations` (current selected LEAF, both Reallocation owners and their immediate GROUP parents), `allocation_ledgers` (persisted movement), `financial_transactions` (parent identity, classification, POSTED status, amount and postedAt). Current balances, paginated transaction APIs, allocation policies and policy shares are not used to calculate activity.

| Parent type | Required selected ledger | Metric |
| --- | --- | --- |
| CASH_IN | IN; positive persisted LEAF credit; amount <= parent amount | cashIn |
| CASH_OUT | OUT; allocationId matches parent; entryNo 1; exact parent amount | cashOut |
| ALLOCATION_REALLOCATION | Source OUT entryNo 1; destination IN entryNo 2; distinct IDs; both equal parent amount | reallocationOut / reallocationIn |
| BOOK_TRANSFER | No allocation ledger permitted | No movement; any selected-LEAF allocation entry is corruption |

Cash In may distribute across several distinct LEAFs. Its per-LEAF ledger amount, not the entire parent amount, is counted. The Cash In parent has no per-LEAF entitlement field; a missing selected-LEAF credit may legitimately mean zero allocation. This report cannot prove that an absent Cash In credit should have existed, nor reconcile the complete Cash In distribution from one LEAF. No historical recalculation from the current policy is attempted.

All metric amounts and counts are safe JSON integers. Persisted monetary fields must satisfy the existing allocation balance domain's positive safe-integer Rupiah contract. Decimal/fractional, negative, unsafe or malformed ledger values fail closed. BigInt accumulation and signed net arithmetic check safe-integer bounds before conversion to public numbers. Aggregate category overflow fails even if another category could offset it.

- `netExternalAllocation = cashIn.amount - cashOut.amount`
- `netAllocationMovement = cashIn.amount + reallocationIn.amount - cashOut.amount - reallocationOut.amount`

Each category's `count` counts selected-LEAF ledger movements. Current posting contracts permit exactly one selected-LEAF movement per transaction. Thus `movementCount` and distinct `transactionCount` are equal for this report; both are returned to make the semantics explicit. Reallocation contributes once to each relevant LEAF report, never to external allocation activity. Do not add physical and allocation money as independent funds.

## Complete response example

Illustrative synthetic data, not an observation of a financial database. A parent Cash In of 5,000 can produce the 1,000 LEAF credit shown here.

```json
{
  "allocation": {
    "allocationId": "000000000000000000000001",
    "parentId": "000000000000000000000003",
    "name": "Synthetic LEAF",
    "nodeKind": "LEAF",
    "status": "ACTIVE"
  },
  "metadataBasis": "current",
  "month": "2026-11",
  "timezone": "Asia/Jakarta",
  "periodStart": "2026-10-31T17:00:00.000Z",
  "periodEndExclusive": "2026-11-30T17:00:00.000Z",
  "cutoffExclusive": "2026-12-01T00:00:00.000Z",
  "snapshotAt": "2026-12-01T00:00:00.000Z",
  "dateBasis": "postedAt",
  "status": "POSTED",
  "totals": {
    "cashIn": { "amount": 1000, "count": 1 },
    "cashOut": { "amount": 300, "count": 1 },
    "reallocationIn": { "amount": 200, "count": 1 },
    "reallocationOut": { "amount": 100, "count": 1 },
    "netExternalAllocation": 700,
    "netAllocationMovement": 800,
    "movementCount": 4,
    "transactionCount": 4
  },
  "rows": [
    {
      "transactionId": "00000000000000000000000e",
      "transactionNo": "SYNTHETIC-4",
      "type": "ALLOCATION_REALLOCATION",
      "postedAt": "2026-11-04T00:00:00.000Z",
      "direction": "OUT",
      "amount": 100,
      "sequence": 4,
      "balanceBefore": 900,
      "balanceAfter": 800,
      "counterpartyAllocationId": "000000000000000000000002"
    },
    {
      "transactionId": "00000000000000000000000d",
      "transactionNo": "SYNTHETIC-3",
      "type": "ALLOCATION_REALLOCATION",
      "postedAt": "2026-11-03T00:00:00.000Z",
      "direction": "IN",
      "amount": 200,
      "sequence": 3,
      "balanceBefore": 700,
      "balanceAfter": 900,
      "counterpartyAllocationId": "000000000000000000000002"
    },
    {
      "transactionId": "00000000000000000000000c",
      "transactionNo": "SYNTHETIC-2",
      "type": "CASH_OUT",
      "postedAt": "2026-11-02T00:00:00.000Z",
      "direction": "OUT",
      "amount": 300,
      "sequence": 2,
      "balanceBefore": 1000,
      "balanceAfter": 700,
      "counterpartyAllocationId": null
    },
    {
      "transactionId": "00000000000000000000000b",
      "transactionNo": "SYNTHETIC-1",
      "type": "CASH_IN",
      "postedAt": "2026-11-01T00:00:00.000Z",
      "direction": "IN",
      "amount": 1000,
      "sequence": 1,
      "balanceBefore": 0,
      "balanceAfter": 1000,
      "counterpartyAllocationId": null
    }
  ],
  "pagination": { "limit": 50, "hasMore": false, "nextCursor": null }
}
```

Only these public fields are serialized, including nested objects and rows. Counterparty is an authoritative ID from the persisted reallocation parent; no historical counterparty name is invented. Metadata is current at the response snapshot, not a posting-time name/path/status snapshot.

## Integrity and scope

The selected node must satisfy existing Allocation metadata validation, be a LEAF with a parent ID, reference an existing valid GROUP parent, and have no children. The same immediate-parent relationship validation also applies to both Reallocation owners. This is local relationship validation, **not a global hierarchy audit** or reconstruction of historical hierarchy.

The selected LEAF's entire persisted ledger history is streamed through parent joins. Missing/orphan parent transactions, invalid parent IDs/dates/statuses/types, unexpected Book Transfer entries, duplicate selected-LEAF/transaction relationships, invalid amounts/directions/entry numbers/sequences, and invalid persisted balance transitions fail the entire request, including corruption outside the selected month. Non-POSTED parents are excluded from totals only after their attached ledger relationships are checked.

For each selected-history transaction, a bounded related-ledger lookup retains at most three entries: selected-LEAF entries for Cash In/Out, and all entries for Reallocation. Two bounded equality lookups use the existing `_id_` index to resolve Reallocation source/destination LEAF metadata. Each retains at most two matches to expose ambiguity while bounding malformed-array expansion; the results are concatenated without silently deduplicating them. Strict scalar ObjectIds, distinct source/destination identities, exactly two metadata rows and one row per owner are required. Missing, malformed, duplicate or GROUP owner metadata fails closed. Both owners must reference real, valid immediate GROUP parents resolved within the same response snapshot. A parent shared with the selected LEAF reuses its already validated document; a different parent is read with the same session and export budget. ACTIVE, INACTIVE and ARCHIVED owner/parent statuses remain eligible. No global metadata cache or all-ancestor reconciliation is introduced. One selected entry is required; Reallocation requires exactly two correct source/destination entries. Duplicate sides and extra entries fail closed; counterpart transitions and conservation are checked as well.

Persisted transitions reuse `normalizeAllocationBalanceMovement` and `applyAllocationBalanceMovement`, following the same validation pattern as `AllocationLedgerRepository`: positive sequence, valid previous sequence, nonnegative safe balances, sequence-one zero-origin and exact IN/OUT before/after. A synthetic ACTIVE LEAF models posting-time eligibility for this pure validation; it does not exclude currently INACTIVE/ARCHIVED LEAFs. This does not replay postings, reconcile the entire sequence chain against current guards, or establish monthly opening/closing balances.

A separate parent-first query checks monthly POSTED Cash Out/Reallocation parents referencing the selected LEAF and fails if their mandatory selected entry is absent or duplicated. It returns at most one violation. Missing mandatory entries outside that period are not independently discovered by that query. Cash In absence has the limitation explained above. This is a selected-LEAF movement report, not a global ledger/policy reconciliation service.

## Dates, snapshot, cutoff and pagination

Reporting date is **parent postedAt**, never ledger createdAt or effective transaction date/time. WIB month start is inclusive, next WIB month start exclusive. A row contributes only when parent status is POSTED and `periodStart <= postedAt < min(periodEndExclusive, cutoffExclusive)`.

The repository uses one primary MongoDB transaction with explicit `readConcern: { level: 'snapshot' }`, sharing its session across metadata, missing-entry probe and ledger/parent/related-entry reads. Totals and rows are built together from the same response snapshot. Snapshot support requires the existing transaction-capable deployment; no fallback to independent reads is provided.

`cutoffExclusive` is captured once before starting the transaction and reused for callback retries. It limits **postedAt**, not commit visibility. A late commit with earlier postedAt may appear on a subsequent request even for an identical cutoff. Transaction retries can use another snapshot; only the successful callback's result is returned. There is no repeatable snapshot guarantee across requests, retries or cursor pages.

`snapshotAt` is application observation time during construction of the successful response, not an exact MongoDB cluster timestamp, historical as-of query, reservation or reusable snapshot token. Period totals may change between requests. Persisted row balanceBefore/After is movement context, **not monthly opening/closing balance**.

Order: parent postedAt DESC, parent transaction ObjectId DESC. One selected-LEAF movement per valid parent is explicitly checked, not assumed from storage indexes. Parent ID therefore uniquely resolves equal timestamps. Cursor version 1 binds allocationId/month and the last postedAt/transaction ID; a subsequent page uses strictly smaller composite keys. Page size 1–100; `hasMore` comes from limit+1 retained rows; nextCursor is null at the end. No invented total page count or offset. Complete monthly totals do not depend on limit/cursor.

## Query, memory and production limitations

Existing ledger indexes declared by the repository: unique `{allocationId:1,sequence:1}` and `{transactionId:1,entryNo:1}`. Neither alone guarantees uniqueness of `(allocationId,transactionId)`. Prefixes may support the initial selected-LEAF scan and related-entry lookups; parent `_id` joins use the normal identity index. Existing transaction `{postedAt:-1,_id:-1}` may assist the parent-first monthly probe, but its type/allocation OR predicates need actual plan review. No indexes are created or hinted by this feature.

Every request examines selected-LEAF ledger history beyond the month, joins parents, bounded related entries and reallocation LEAF metadata, then sorts by joined parent postedAt/ID. The ordering may require a blocking MongoDB sort rather than index order. Filtering a cursor changes returned rows, **not history read volume, integrity work or full-month totals work**. Old valid records are checked but not counted. Application memory retains only a driver batch (100 envelopes, each with bounded related-entry and metadata lists), transient immediate-parent metadata, limit+1 result rows, four counters and one previous key. It does not materialize all historical transactions. Server-side sort/join work remains proportional to examined history and can hit MongoDB memory/time limits.

All operations set `maxTimeMS: 5000`; aggregates use `allowDiskUse: false`. The timeout is per command, not a proven five-second whole-HTTP-request SLA. The streaming getMore/session lifetime, sort memory, full-history scan, concurrency and transaction retry behavior require operational load acceptance. Errors fail closed instead of returning partial totals. No production explain plan, index adequacy, throughput, latency or load enforcement is claimed from unit fixtures.

## Verification

Run from repository root using declared dependencies:

```sh
node --test apps/api/test/allocation-movement-read-repository.test.js apps/api/test/allocation-movement-read-routes.test.js
node --test apps/api/test/allocation-report-read-repository.test.js apps/api/test/allocation-report-read-routes.test.js apps/api/test/account-movement-read-repository.test.js apps/api/test/account-movement-read-routes.test.js apps/api/test/cash-flow-read-repository.test.js apps/api/test/cash-flow-read-routes.test.js
npm test --workspace=@zhr-finance/api
npm test
npm run build --workspace=@zhr-finance/api
git diff --check
```

Focused tests use pure domain fixtures, read-only repository doubles and real Fastify injection with in-memory authentication. They assert explicit primary/snapshot options, session sharing, bounded cursor interfaces, cleanup, cutoff stability and serialization/RBAC behavior. They do **not** prove actual MongoDB execution plans or concurrent snapshot behavior. Actual MongoDB synthetic integration acceptance is recorded below. No MongoDB operations or fixture writes are part of these default tests.


## Real MongoDB integration acceptance

`apps/api/integration/allocation-movement-reporting.integration.mjs` uses only declared repository dependencies and the established private isolated-deployment harness. Before any fixture writes it verifies owner-only regular configuration/credential files, exact host `127.0.0.1:27019`, replica-set process fingerprint, writable primary/session support and the authenticated test-only identity. It requires an explicit test environment, matching write-approval/database variables and a fresh `zhr_p6c4c_alloc_movement_test_<32hex>` database name. Existing database names and local reservations are rejected; it never adopts another database. Development port 27018, production and staging financial collections are not accessed. Credentials and local evidence remain outside tracked source.

Reproduce from the repository root with the existing private test environment available:

```sh
node --input-type=module - <<'JS'
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const testDatabase = 'zhr_p6c4c_alloc_movement_test_' + randomUUID().replaceAll('-', '');
const result = spawnSync(process.execPath, ['--test', 'apps/api/integration/allocation-movement-reporting.integration.mjs'], {
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'test', ZHR_REPORTING_TEST_DATABASE: testDatabase, ZHR_REPORTING_WRITE_APPROVAL: testDatabase }
});
process.exit(result.status ?? 1);
JS
```

The harness writes synthetic fixtures directly, never through financial posting endpoints. Mutations and intervening writer commits are confined to its newly created test database. Report calls themselves are read-only. It creates no application indexes and performs no database cleanup; synthetic databases/evidence are retained. This integration is deliberately excluded from the default workspace test discovery.

Acceptance: **56 scenario checks passed / 0 failed (57 Node tests including the enclosing suite)**. Coverage includes:

- Cash In parent amount 5,000 with persisted selected-LEAF amount 1,000 and another LEAF credit 4,000; no current policy or balance query is used. Selected totals are Cash In 1,000, Cash Out 300, Reallocation In 200, Reallocation Out 100, net external allocation 700, net allocation movement 800. There are four selected movements and four distinct transactions. Book Transfer and VOIDED activity do not contribute.
- Reallocation counterpart reports conserve the same 200/100 amounts. Missing/incorrect sides, wrong identities/types/directions, duplicate selected relationships with distinct entryNo/sequence, missing parents, orphan references, invalid amounts/sequences/transitions, unknown/GROUP counterparties and aggregate overflow fail closed.
- ACTIVE/INACTIVE/ARCHIVED LEAF reads, GROUP rejection, missing target, parent postedAt rather than effective/ledger timestamps, WIB inclusive/exclusive boundaries, December/January transition, leap day and empty periods.
- Equal postedAt ordering, first/middle/final cursor pages, exact hasMore/nextCursor, stable-dataset traversal without missing/duplicate rows, filter/cursor rejection and complete page-independent totals. The duplicate test does not rely on a unique selected-LEAF/transaction index: the fixture intentionally has only `_id_` indexes.
- Actual command monitoring observed `startTransaction: true`, `readConcern: {level: "snapshot"}`, shared lsid/txnNumber and `autocommit: false` for report reads. Metadata was read before a separate writer transaction changed its name/status and parent/ledger amounts. The in-flight report retained all prior values; a later request observed the committed values together.
- Cutoff equality/later postedAt is excluded. An uncommitted synthetic parent/ledger pair is invisible, then appears on the next request after commit with the same fixed cutoff. Cursor-page requests use distinct transaction identities, and a later page can see newer metadata/totals. Their history aggregation pipelines remain identical: cursor pagination does not reduce database read work or establish a shared snapshot.
- SHA-256 fingerprints of every synthetic collection's identity, documents and index definitions matched before/after report execution. Only find/aggregate/getMore/transaction completion/cursor-close commands were emitted. Empty allocation guards stayed empty; hierarchy revision and empty policy collections were unchanged. HTTP injection confirmed ADMIN/FINANCE 200, VIEWER 403, anonymous 401, no-store, actual public DTO and sanitized errors. Failed corruption reads also preserved their pre-read fingerprint.

### Observed fixture explain plan

The fixture contained 3 allocation nodes, 6 parent transactions and 8 allocation ledger rows, with `_id_` indexes only. Counts below are actual explain execution statistics for that tiny fixture, **not production acceptance**.

| Operation | Observed strategy | Documents examined | Keys examined |
| --- | --- | ---: | ---: |
| Selected-LEAF history input | COLLSCAN; 5 selected entries returned | 8 | 0 |
| Parent transaction lookup | `_id_` lookup, across 5 entries | 5 | 5 |
| Related/opposite-side allocation ledger lookup | 5 collection scans | 40 | 0 |
| Reallocation LEAF metadata lookup | 5 collection scans | 15 | 0 |
| Monthly mandatory-entry probe input | COLLSCAN; 3 parents matched | 6 | 0 |
| Probe selected-entry lookup | 3 collection scans | 24 | 0 |

The optimizer moved a **blocking sort** after the parent lookup and before the related-ledger/metadata lookups. It sorted 5 rows; `totalDataSizeSortedBytesEstimate` was 3,982, `usedDisk` was false, and spills were zero. This optimization/measurement does not bound sort input as history grows. The history pipeline contains no month/cursor database bound; full selected-LEAF history is validated, including invalid transitions outside the requested month. The parent-first mandatory-entry probe is month/cutoff bounded and returns at most one violation.

Command monitoring verified `maxTimeMS: 5000` on initial reads/aggregations and `allowDiskUse: false` on aggregations. Neither timeout enforcement under load nor a five-second end-to-end response guarantee was proven. Application retention remains a bounded driver batch, bounded join arrays and limit+1 result rows; server sort/join work can grow with full history. The fixture did not provision the existing domain's compound indexes, so their actual selection/adequacy remains unverified. Production explain, realistic history/cardinality, memory, concurrency and load acceptance are outstanding.

This endpoint reports validated persisted activity for one LEAF. It does not establish missing historical Cash In entitlement, globally reconcile distribution/policy data or reconstruct monthly opening/closing balances. Snapshot/cutoff and cross-request limitations above remain unchanged.

## B3.2 integrity correction and metadata optimization

The previously accepted counterpart-parent gap is corrected in the read repository: a counterpart with an absent, malformed, wrong-kind or invalid immediate GROUP parent now fails the entire report, including selected-history corruption outside the requested month or page. Parent-transaction identity, ledger ownership/directions/amounts, persisted transitions and monetary calculations are unchanged. Successful JSON properties and CSV schema are unchanged.

JSON corruption remains HTTP 500 `ALLOCATION_MOVEMENT_DATA_INVALID`; CSV corruption is HTTP 500 `EXPORT_DATA_INVALID`, with no successful attachment or partial CSV. Added parent reads share primary `readConcern: snapshot`, session/transaction identity, per-command limits and CSV cancellation/input accounting. Separate requests/pages still have independent snapshots; cutoffExclusive does not freeze late commits.

The optimized owner join uses type-gated localField/foreignField equality on existing `_id_`, without new index declarations. It replaces the correlated `$expr/$in` owner join; related-ledger and mandatory-entry pipelines are unchanged. Raw nested cardinality can differ for malformed array owners, but strict owner-ID validation rejects them under both pipelines. See [B3.2 correctness and performance evidence](../performance/allocation-movement-integrity-optimization.md). Earlier integration/explain measurements above are historical evidence for the pre-optimization implementation, not current production acceptance.
