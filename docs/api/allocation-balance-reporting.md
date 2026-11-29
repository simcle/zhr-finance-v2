# Current Allocation Balance Report

`GET /api/v1/reports/allocations`

Optional single-string `rootAllocationId=<24hex>` selects one current GROUP or LEAF and all its descendants. Omitted: entire current hierarchy. IDs normalize to lowercase. Unsupported/repeated parameters and malformed IDs return 400 `VALIDATION_ERROR`. A well-formed absent ID returns 404 `NOT_FOUND`, after global integrity validation. ADMIN and FINANCE only; VIEWER 403, anonymous 401. All responses use `Cache-Control: no-store`.

## DTO example

Illustrative synthetic current hierarchy, not live database data:

```json
{
  "snapshotAt": "2026-11-29T00:00:00.000Z",
  "hierarchyRevision": 8,
  "scope": {"kind": "ALL", "rootAllocationId": null},
  "totalLeafBalance": 40000,
  "groupCount": 1,
  "leafCount": 2,
  "nodes": [
    {"allocationId": "000000000000000000000001", "parentId": null, "nodeKind": "GROUP", "name": "Production", "status": "ACTIVE", "balance": 40000},
    {"allocationId": "000000000000000000000002", "parentId": "000000000000000000000001", "nodeKind": "LEAF", "name": "Material", "status": "INACTIVE", "balance": 28000},
    {"allocationId": "000000000000000000000003", "parentId": "000000000000000000000001", "nodeKind": "LEAF", "name": "Supplier", "status": "ARCHIVED", "balance": 12000}
  ]
}
```

`parentId` and `nodeKind` follow existing Allocation DTO naming conventions. Flat `nodes` are ordered parent-first depth-first. Siblings and roots sort by name using binary string comparison, then ObjectId hex as tie-breaker, independently of database order. No pagination splits hierarchy or rollups.

`scope.kind` is ALL or SUBTREE. `totalLeafBalance`, groupCount, leafCount and nodes cover the **selected scope only**. hierarchyRevision is always the authoritative global current revision. Subtree includes the selected node itself. A selected LEAF returns one node and zero GROUP count. A subtree root retains its real parentId even if that parent is outside the returned scope; clients must treat scope.rootAllocationId as the display root, not rewrite its parent relationship.

## Financial definitions

Authoritative inputs: `allocations`, `allocation_balances`, and the GLOBAL record in `allocation_hierarchy_control`. No transaction history, policy state/version, physical balance, or ledger query is used. Current metadata and balances include ACTIVE, INACTIVE and ARCHIVED nodes without posting-eligibility filtering.

A LEAF owns an independent balance. A GROUP's `balance` is a **derived rollup** of descendant LEAF balances, not additional money. `totalLeafBalance` sums each scoped LEAF exactly once, excluding GROUP rollups. This representation is another categorization of funds, not money to add to Physical Account totals.

Existing `deriveAllocationBalanceHierarchy` computes/validates rollups. Its nonnegative safe-integer Rupiah and sequence semantics are preserved, including zero balance for missing valid LEAF guards and rejection of nonzero balance with sequence zero. GROUP and global LEAF sums are checked for safe-integer overflow before scope selection. Subtree requests therefore cannot mask corrupt or overflowing data elsewhere in the hierarchy.

## Integrity and errors

Bounded raw node reads are assembled through the existing `AllocationRepository.listHierarchy` implementation, reusing its root, parent, cycle and disconnected-graph validation. Existing create-node name/kind/parent normalization is used for metadata validation without applying ACTIVE-only posting rules. Explicit duplicate identity checks prevent map overwrites. Existing Allocation balance domain validation rejects unknown identities, duplicate guards, invalid/negative/unsafe balances and sequences, balances referencing GROUP nodes, invalid statuses/kinds, LEAF children and structurally inconsistent hierarchies. Full validation occurs before selecting a subtree or reporting not-found.

GLOBAL revision and fenceVersion must be present, nonnegative safe integers, matching existing Allocation Settings read conventions; a missing control record is an error even for an empty hierarchy. No control or guard is initialized. Only revision is exposed, not fenceVersion or guard sequence. Empty valid hierarchy with existing control returns nodes [], counts zero and totalLeafBalance zero.

Corrupt data returns sanitized 500 `ALLOCATION_REPORT_DATA_INVALID`; unexpected infrastructure failures return sanitized 500 `INTERNAL_ERROR`. No private fields, guard records, internal versions, audit/actor data or raw database errors are serialized.

## Snapshot semantics

GLOBAL revision, projected metadata and all projected balance guards are read sequentially in one primary transaction with `readConcern: snapshot`. The implementation uses the established snapshot transaction options and shares the same session across all reads. A successful response's revision, nodes, rollups, counts and totals use that snapshot. Driver retries may use a different snapshot and return only the successful attempt.

`snapshotAt` is an application observation timestamp after the collection reads. It is not MongoDB cluster time, a historical as-of selector or a reusable snapshot token. Separate HTTP requests do not share a repeatable snapshot. This endpoint provides current balances only; no historical balances or current-policy recalculation of posted allocations is implied. Actual snapshot behavior was verified against the isolated MongoDB deployment as recorded below; source-only tests additionally verify option/session wiring.

## Bounds and performance

Complete hierarchy output is appropriate because GROUP rollups require full descendants. This initial report supports up to **10,000 nodes and 10,000 balance guard records globally**. Projected reads use limit 10,001 to detect excess without returning a partial hierarchy, including for subtree requests. Exceeding either cap returns sanitized 503 `ALLOCATION_REPORT_TOO_LARGE`. This is an endpoint read-safety ceiling, not a new hierarchy creation/domain constraint. No partial sums, pagination or silent truncation are returned.

Valid public names use the existing 1–120 character domain constraint. Output is bounded by node count and public field lengths; raw BSON field size, JSON encoding, server response limits and corrupted oversized documents still require operational review. The endpoint does not claim byte-level memory enforcement. Reads materialize projected metadata/guards in application memory; no full histories or policy versions are loaded. Memory is O(nodes + guards), assembly/validation and rollups are O(nodes + guards), sibling sorting worst-case O(nodes log nodes). Assembly, domain rollups and report traversal are iterative, avoiding a recursion-depth dependency. Source tests include 1,000 nested nodes.

Existing hierarchy indexes include `{parentId:1,name:1,_id:1}` and `{status:1,parentId:1}`. Balance guards have a unique allocationId index; control lookup uses GLOBAL `_id`. Full collection scans may still be selected because no status/parent filter limits global integrity reads. A subtree reduces output, not the global reads or validation cost. Each read sets maxTimeMS 5000; this is not a proven end-to-end deadline or production SLA.

No indexes are created or hinted. Realistic hierarchy cardinality/depth, explain plans, response size, transaction duration, memory, concurrent reads/writes and production load/timeout acceptance remain outstanding. Small source fixtures do not establish production scalability. No new dependencies are introduced.

## Verification

```sh
node --test apps/api/test/allocation-report-read-*.test.js
```

Tests use existing repository hierarchy assembly and Allocation domain validation with synthetic in-memory data, plus actual Fastify injection authentication/role guards. Database interfaces expose read methods only. The default source test workflow performs no MongoDB provisioning, writes, policy calculations or posting.


## Isolated MongoDB acceptance

The explicit integration harness is `apps/api/integration/allocation-balance-reporting.integration.mjs`. It reuses repository-supported MongoDB/Node dependencies and deployment fingerprint verification. Before creating synthetic collections it verifies the owner-only private test files, exact isolated host 127.0.0.1:27019, authenticated test identity, replica-set process fingerprint and absence of the requested database. Private configuration/credentials remain under `infra/m033b/.local`, outside version control. No development, production or staging financial database is targeted.

Choose a fresh 32-character lowercase hex suffix and replace FRESH32HEX in both variables:

```sh
NODE_ENV=test \
ZHR_REPORTING_TEST_DATABASE=zhr_p6c4a_alloc_test_FRESH32HEX \
ZHR_REPORTING_WRITE_APPROVAL=zhr_p6c4a_alloc_test_FRESH32HEX \
node --test apps/api/integration/allocation-balance-reporting.integration.mjs
```

Existing databases/reservations are rejected. This explicit command writes synthetic fixtures only in the fresh isolated test database, never through posting endpoints. It does not provision indexes or perform automatic cleanup. The fixtures and private explain evidence are retained. Default `npm test` excludes this gated integration file.

Acceptance: **35 PASS / 0 FAIL**, comprising 34 scenarios and one parent test. Actual BSON reads verified empty/single/nested/multi-root hierarchies, complete and scoped rollups/counts, INACTIVE/ARCHIVED nodes, missing/zero guards, strict HTTP serialization and RBAC. Standalone root LEAF is unsupported and fails closed. Negative/fractional/unsafe/Decimal128 balances, duplicate/orphan/GROUP guards, invalid parents, disconnected cycles and malformed nodes were rejected. MongoDB's implicit unique `_id` index rejected duplicate node insertion; the reporting duplicate-identity check is separately covered by source fixtures. Overflow within a GROUP and across separate roots failed even when a valid unrelated subtree was selected. No reporting source correction was required.

### Read-cap boundary evidence

The actual subtree request emitted full projected metadata/guard finds with `limit:10001`, not a root-filtered partial read. Explain also showed LIMIT 10001 for both collection scans. Equivalent deterministic boundary tests avoid populating MongoDB with 10,000 test records:

- Exactly 10,000 valid nodes, including 9,999 zero-guard LEAFs: all nodes returned, no truncation.
- 10,001 nodes: capacity error before balance reads or subtree output.
- Exactly 10,000 guards containing duplicates: below/exact cap proceeds to domain validation and rejects corrupt data, rather than truncating/ignoring it.
- 10,001 guards: capacity error, including for subtree requests.
- Route tests verify sanitized HTTP 503 `ALLOCATION_REPORT_TOO_LARGE` without internal error details.

The 10,000-boundary checks are in-memory/repository fixtures, not a MongoDB scale benchmark. Combined with the actual wire limit and small real-MongoDB reads, they establish the cap implementation and fail-closed behavior without a large disposable dataset.

### Snapshot and no-write evidence

Wire monitoring captured `startTransaction:true` and `readConcern: snapshot`. After the report read GLOBAL control, an independent synthetic transaction atomically incremented hierarchy revision, renamed/reparented a LEAF, and changed its balance/sequence. The in-flight report retained revision 8, original relationships/metadata and total 40000; a subsequent request saw revision 9, the moved LEAF and total 43000. This does not create a repeatable snapshot across independent requests.

A separate report-only read emitted read/transaction commands and left all documents, collection identities and indexes unchanged. No guard/control initialization occurred. Fixture resets and the intentional synthetic concurrent writer are excluded from the report-only no-write assertion. No policy, ledger, transaction or physical balance collections were created or touched.

### Explain findings

Only implicit `_id_` indexes were present; no indexes were provisioned.

| Read | Documents examined | Keys examined | Observed plan |
| --- | ---: | ---: | --- |
| Hierarchy metadata | 6 | 0 | LIMIT 10001 → PROJECTION_SIMPLE → COLLSCAN |
| Allocation guards | 2 | 0 | LIMIT 10001 → PROJECTION_SIMPLE → COLLSCAN |
| GLOBAL revision | 1 | 1 | EXPRESS_IXSCAN on `_id_` |

No database SORT was used; sibling ordering and iterative rollups occur in application memory. rootAllocationId changes only output selection, not the two global reads or integrity/rollup work. Source tests include 1,000 nested nodes, but real-MongoDB fixtures are intentionally small. Full materialization, corrupted oversized field risk, response bytes, deep/wide hierarchy behavior under load, transaction duration, index selection in a production-sized database, timeout enforcement and concurrent load acceptance remain outstanding. No production scalability or latency claim follows from these fixtures.
