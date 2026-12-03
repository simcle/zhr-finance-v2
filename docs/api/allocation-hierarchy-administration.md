# Allocation hierarchy administration HTTP API (M03.5)

Both endpoints require the existing active ADMIN JWT-cookie session and exact
configured Origin. Responses have Cache-Control: no-store. FINANCE and VIEWER
cannot mutate. Existing hierarchy/policy reads and policy administration remain
unchanged.

## Create: POST /api/v1/allocations/nodes

Returns 201 for both initial success and idempotent replay.

```json
{
  "requestId": "123e4567-e89b-42d3-a456-000000000001",
  "expectedHierarchyRevision": 2,
  "input": {
    "name": "Example GROUP",
    "nodeKind": "GROUP",
    "parentId": null,
    "description": "Optional metadata"
  }
}
```

name and nodeKind are required. parentId and description are optional. LEAF
requires an ACTIVE GROUP parent. IDs use canonical lowercase 24-hex strings.
The existing domain normalizes names/descriptions, validates structure, and
assigns ACTIVE status. Caller-supplied status or other fields are forbidden.
The server constructs CREATE_NODE; creation does not create/activate a policy.

## Metadata: PATCH /api/v1/allocations/nodes/:allocationId/metadata

Returns 200, including idempotent replay. Identity comes exclusively from the URL.

```json
{
  "requestId": "123e4567-e89b-42d3-a456-000000000002",
  "expectedHierarchyRevision": 2,
  "expectedNodeVersion": 1,
  "changes": { "description": "Updated metadata" }
}
```

Only name and description are editable; at least one is required. The server
constructs UPDATE_NODE_METADATA. All expected counters are safe integers below
MAX_SAFE_INTEGER; node version is positive. Name, description and combined metadata
edits preserve hierarchy revision and active-policy compatibility. Actual normalized
changes increment node version and write one metadata audit, within the existing
shared transactional fence. Hierarchy revision tracks structural changes relevant
to policy compatibility; creation still increments it. Move, status changes and
deletion are unavailable.

A new request with no actual normalized changes returns 400 VALIDATION_ERROR after
checking hierarchy/node CAS. The transaction rolls back its fence increment and
request claim: no node/version/timestamp/audit changes are committed. A committed
historical request still replays its original receipt before new preconditions are
evaluated; canonical hashing and unknown-outcome recovery are unchanged.

## Receipt, errors and deployment

The public response is the M03.4 envelope:
`{data:{requestId,operation,replayed,historical,changed,result:{targetId,version,hierarchyRevision,activationRevision}}}`.
It describes the historical operation, not a readback of current node/policy state.
Actor comes only from request.authUser. Command requestId is caller-supplied UUID
v4 and differs from HTTP correlation requestId. Same actor/key/normalized intent
replays; changed intent conflicts. No HTTP retry or post-commit read is added.

Validation maps to 400; authentication/role/Origin to 401/403; missing node to 404;
HIERARCHY_REVISION_CONFLICT, NODE_VERSION_CONFLICT and ADMIN_REQUEST_CONFLICT to
409; ADMIN_OUTCOME_UNKNOWN to 503; corrupt data/unexpected failures to sanitized
500. An unknown outcome does not prove rollback.

These routes reuse the M03.4 initializer and required actor/request unique index.
See [deployment prerequisites](allocation-policy-administration.md). Missing or
unsafe readiness fails closed; no new initializer, automatic provisioning,
migration, transaction framework or financial operation is introduced.

Tests use Fastify injection with the actual M03.3 service and in-memory repository
fixtures. They do not establish live MongoDB transaction/concurrency acceptance;
that requires a separately approved database scope.
