# M03.3B isolated integration preparation

Historical preparation document: the procedures and status descriptions below
record earlier M03.3 phases, not the current execution workflow. The legacy shared
launcher/harness remain retired; historical execution or cleanup instructions must
not be used.

M03.3 acceptance completed **22 real integration scenarios, 22 PASS / 0 FAIL** on
the approved existing test deployment at `127.0.0.1:27019`, replica set
`zhr_m033b_test_rs`. Use the current
[existing-MongoDB workflow](m033b-existing-integration.md)
(`docs/testing/m033b-existing-integration.md`) for scope, approval, ownership and
retained-evidence requirements. Acceptance also recorded 834 focused tests,
1949 workspace regression tests and the API build passing.

The Docker per-run modules are separate source-only foundations. This acceptance
does not establish per-run Docker runtime verification, provisioning or bootstrap
readiness. The development deployment at `127.0.0.1:27018` remains excluded.
Future executions require their own explicit approved scope; do not reuse or clean
retained run databases automatically.

## Configuration and deployment evidence

The example JSON is intentionally invalid until reviewed identities replace its
placeholders. Store the real JSON outside the repository and protect it. No URI,
password or token belongs in that JSON or in source control. The harness never
loads `.env` or reads MONGODB_URI/MONGODB_DATABASE as connection fallbacks.

An operator must first provide a separate, exclusively test-owned MongoDB replica
set, not a different database on the development deployment. Record and approve
its container/VM identity and mapping to the loopback endpoint independently of
the harness. Use a separate test-only authenticated user named
`zhr_m033b_test_<name>` with privileges only on that dedicated test deployment.
Credentials remain in ZHR_M033B_TEST_URI, supplied by a separate secret source.

The minimal supported topology is a single-member replica set on one explicit
127.0.0.1 endpoint. Ports 27017 and 27018 and replica-set names outside the
zhr_m033b_test_ namespace are rejected. There is no discovery/SRV/default URI.

Independently verify and pin the replica-set name, exact advertised hosts, and
primary topologyVersion.processId. Compute the fingerprint using the pure
`deploymentFingerprint({replicaSet, hosts, processId})` export. Never populate an
allowlist automatically from the endpoint about to be tested. A primary restart
changes its process identity and requires separate re-verification/approval;
cleanup then fails closed until the resource is separately reconciled.

At future execution, read-only hello must match the complete pinned identity,
report a writable primary, sessions, and maxWireVersion >= 13. The test account
must be able to list all databases (`authorizedDatabases:false`); lack of that
privilege fails closed instead of hiding possible existing databases. Only the
admin/local/config databases and exact disposable-test database names may exist;
any non-test database rejects open/provision/cleanup without touching its data.

The URI must explicitly authenticate the approved test user, use /admin and only
replicaSet/authSource=admin query parameters. Expected shape (no real secret):
`mongodb://<approved-test-user>:<test-only-secret>@127.0.0.1:27028/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`.

## Execution gate (future authorization only)

First provide ZHR_M033B_TEST_URI from the separate test-only secret source.
Then, only after explicit approval, invoke from repository root:

```sh
env -u MONGODB_URI -u MONGODB_DATABASE -u MONGODB_DB -u NODE_OPTIONS \
  NODE_ENV=test \
  ZHR_M033B_TEST_CONFIG=/absolute/secure/m033b-test.json \
  ZHR_M033B_EXECUTION_APPROVAL=RUN_OWNED_M033B_INTEGRATION \
  npm run test:allocation-admin:isolated --workspace apps/api
```

The normal `npm test --workspaces` does not select `.integration.mjs` files.
The explicit integration entry point also refuses to connect without all gates.
The approval value is an intentional operator gate, not a secret or replacement
for the user's authorization. Nothing in this preparation grants execution.

## Client and deadline contract

MongoDB driver 7.8.0 is used without new dependencies. The test client sets
socketTimeoutMS, serverSelectionTimeoutMS, waitQueueTimeoutMS and connectTimeoutMS
to 1000; maxAdaptiveRetries=0, retryReads=false and retryWrites=false.
The production client setup is unchanged. No ineffective timeoutMS/CSOT is used.
The foundation's 15-second continuation cutoff is not a hard return deadline:
in-flight commit/abort/cleanup can overrun it. Integration measures actual timeout
behavior separately from controlled-clock tests. Signals or test timeouts do not
prove rollback; inspect authoritative receipts and retry only the original key.

## Owned database lifecycle and indexes

For each scenario, verify deployment, generate a full cryptographic run UUID,
then positively list databases and prove `zhr_m033b_test_<32hexUUID>` is absent.
Only then create a private OS-temporary run registry (0600 file in mkdtemp), with
run/database/deployment identity and a random ownership token. The registry is
not created by import, configuration loading, or current preparation work.

Create `_m033b_ownership` explicitly (no upsert claiming existing namespaces),
insert the marker with majority acknowledgement, and verify it is the only
collection and sole marker before any provisioning. Initial absence, in-memory
handle capability, registry and marker must agree. A failure retains the registry
and reports only a non-sensitive database/run/path resource descriptor.

Only after verified ownership, explicitly call existing ensureIndexes methods:

- AllocationRepository: allocation parent/name, status/parent, audit history;
  hierarchy GLOBAL control initialization.
- AllocationPolicyRepository: unique version, createdAt, audit history;
  policy GLOBAL state initialization.
- AllocationAdminRequestRepository: unique (actorId, requestId), no TTL, no
  partial/sparse identity index. assertReady verifies its safety contract.

Only eight namespaces are permitted: ownership plus allocations,
allocation_audits, allocation_hierarchy_control, allocation_policy_versions,
allocation_policy_state, allocation_policy_audits and allocation_admin_requests.
No financial collections, users, balances or ledgers are provisioned.

Cleanup re-verifies deployment, exact process-local run handle, exact database,
private registry, marker/token and sole marker count, initial baseline proof and
collection allowlist. No prefix/wildcard cleanup exists. Any mismatch refuses
drop and reports retained resource identifiers. Drop acknowledgment ambiguity
retains the registry; it is never treated as permission for a blind retry.
After proven drop, remove only that run's registry file. A process crash loses
its in-memory cleanup capability: registry-based manual reconciliation requires
separate approval; this harness does not adopt arbitrary old registries.

The dedicated deployment must remain exclusive to this test run/account. MongoDB
has no atomic conditional-drop operation: prevent external actors from modifying
an owned DB between final ownership checks and drop. Never reuse these cleanup
rules for shared development or production deployments.

## Prepared scenarios and proof boundaries

The explicit suite prepares 22 scenarios covering concurrent create/update/
version/activation intents, stale CAS, initial/legacy/no-op activation, ABA,
same-key contention/replay/conflict, unique request index, mutation/audit/receipt
rollback, transient callback retry, found/missing receipts after simulated lost
acknowledgement, a real held-fence transport timeout, controlled-clock deadline,
actual duplicate-version corruption, immutable snapshots and financial guard
compatibility. It does not call Cash In/Cash Out posting methods.

Commit-ack loss and transient callback tests inject errors around real MongoDB
transactions; they do not prove network partition or primary failover behavior.
Dedicated failpoint/network-fault testing would need a separately approved plan.
Unit tests exercise harness safety with fake database and in-memory registry only;
they do not create live ownership markers, registries, indexes or databases.

## M03.3C.2A.3 supersedes the shared-deployment execution procedure

The execution/ownership/drop procedures above are historical and MUST NOT be run.
The shared launcher and createIsolationHarness now fail closed. No current M03.3
execution path automatically drops a database or deletes Docker resources.
See infra/m033b-per-run/README.md for the M1–M2 replacement contract: one fresh
access-controlled deployment per run, exact per-scenario privileges, append-only
private manifests, retained resources, sanitized dual-error reporting, and separate
future teardown approval. Existing 27018/27019 deployments remain untouched.
MongoDB createCollection success with matching existing options proves no ownership.
Mocks model that success; retired execution still performs zero ownership writes.
M1–M2 is source-only and is NOT authorization or readiness for integration execution.
