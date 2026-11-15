# Existing 27019 allocation-admin integration recovery

Writing execution remains gated by live identity, authenticated test account,
exclusive access, exact database scope and explicit execution approval.
Do not run the integration command as part of source verification.

The existing 22 transaction/concurrency scenario bodies remain unchanged. The npm
`test:allocation-admin:isolated` entry now uses a dedicated existing-deployment
harness. The retired createIsolationHarness and old launcher remain disabled. No
Docker transport/controller, production repository or financial contract changes.

## Independent prerequisites

* Existing endpoint exactly 127.0.0.1:27019, replica set zhr_m033b_test_rs. The client
  uses directConnection:true, pinned process ID/fingerprint and finite existing
  transport budgets. URI endpoints/options cannot select another server.
* One reviewed UUID v4 and exactly names(UUID).databases, s01 through s22. No prefix
  permission, caller-supplied alternative database, adoption or reuse is accepted.
* Default RESTRICTED policy: test user authenticated in admin, with effective privileges exactly the existing
  runnerRole(UUID) contract: find, insert, update, createCollection, createIndex,
  listCollections, listIndexes on those 22 databases and cluster listDatabases only.
  No delete/drop/admin/global/other-database privilege. connectionStatus with
  showPrivileges:true is checked before any write and at ownership checkpoints.
  This default remains available for independently restricted accounts. Do not run
  bootstrap or change any account grants automatically.
* Separate reviewed exclusive test-writer access for this deployment/scope. All
  cooperating runs use the SAME canonical private reservationRoot, owned by the
  execution user with mode 0700. The reviewed assertion is a configuration contract,
  not proof against an administrator or malicious same-principal process. Those
  actors remain trusted. If exclusivity cannot be established, execution is NO-GO.
* The directory root exists already. Atomic mkdir(root/UUID,0700) reserves a run
  permanently; existing reservations always reject. No stale takeover, resume or
  automatic removal. Docker resources and existing credentials remain unchanged.

## Explicit execution gate (not authorization to execute now)

Create/review a private configuration separately, using the example under
apps/api/integration-support. The example intentionally cannot validate. Do not
replace unknown facts with synthetic IDs. Config must be a non-symlink 0600 file
owned by the executing user. Keep credentials out of the JSON and all output.

Required runtime environment:

* NODE_ENV=test
* ZHR_M033B_TEST_CONFIG = absolute approved configuration JSON path
* ZHR_M033B_TEST_URI = approved test-only admin-auth URI for 127.0.0.1:27019,
  with only replicaSet=zhr_m033b_test_rs and authSource=admin query options
* ZHR_M033B_EXECUTION_APPROVAL=RUN_EXISTING_M033B_22_SCENARIOS
* ZHR_M033B_DATABASE_APPROVAL = writeScopeDigest(approvedConfig)

The scope digest binds UUID, all 22 databases, daemon process/fingerprint, principal,
reservation root and exclusive-writer review. It is a confirmation value, not proof
of approval. No MONGODB_URI/MONGODB_DATABASE/MONGODB_DB/NODE_OPTIONS fallback.
No .env loading or URI output. After separate explicit write approval only, the
existing npm script is the entrypoint; never run it from the default unit suite.

## Ownership and retention

prepare verifies actual primary identity, authenticated effective privileges and
complete database inventory before reserving the run. Existing approved scenario
DBs or unrelated non-system DBs reject the run. No collection/index writes occur
in prepare. open checks absence again and creates only the next approved namespace.

Fresh creation assumes the independently reviewed exclusive-writer boundary.
MongoDB createCollection alone is not an ownership receipt. Under that boundary,
the harness checks prior absence, captures actual collection UUIDs, inserts a
random private ownership marker, and verifies the exact catalog and marker before
provisioning. Matching existing collections/databases are never adopted. UUID and
marker changes, foreign namespaces, permission changes and reservation replacement
poison the harness, retain resources and block later writes/scenarios. A forged or
cloned public handle cannot provision/verify another scenario.

provision explicitly creates the eight allowed namespaces, calls the existing
AllocationRepository/AllocationPolicyRepository/AllocationAdminRequestRepository
ensureIndexes methods, and asserts request-index readiness. Actual service sessions,
transactions, retries, fences and fault injection remain the existing scenarios.
verify performs read-only ownership checks and retains the database. There is no
cleanup method, destructive database operation or automatic rerun. A partial
failure retains namespaces and the run reservation for operator review.

Failure/finalization uses existing redacted diagnostics with scenario s01-s22.
Raw credentials/URIs/errors are not propagated from harness failures. No real Cash
In/Cash Out is posted; the compatibility scenario exercises existing pure/read
contracts within its scenario database.

## Verification boundary

Unit tests use in-memory clients, catalogs, UUIDs and filesystem reservations only.
Default npm test discovers *.test.js, not this explicit .integration.mjs writer.
Run node --check on the harness/runner and npm test --workspaces for source checks.
Real 22-scenario execution requires a separate GO decision after the prerequisites
above have actual read-only evidence and the exact write scope is approved.

## Approved existing-account exception

The explicit privilegePolicy EXISTING_27019_GLOBAL_TEST_ACCOUNT accepts the existing
zhr_m033b_test_runner account with global privileges on the dedicated test deployment
only. It requires NODE_ENV=test, exact 127.0.0.1:27019, zhr_m033b_test_rs and its
pinned process identity, both execution/scope confirmations, and the actual single
authenticated principal in admin. It requests connectionStatus without full privilege
output. The policy is included in writeScopeDigest; changing policy invalidates
an earlier confirmation. Unknown policies and other usernames reject. Missing
policy still uses RESTRICTED validation. No production authorization changes.

No new user, role or credentials are created. The existing test credential is loaded
privately at execution, never printed or placed in argv. Exact database inventory,
absence, reservation and ownership checks are unchanged. Because this account has
broader server permissions, the approved runner and exclusive-writer host boundary
enforce the intended scope; this exception is not server-side least privilege.
No actual writing scenario is authorized by merely preparing the configuration.

## Exact retained inventory for the approved final run

Only run c8bae372-0a3f-42bc-b24d-3a814d99f7a1 with scope digest
c8cf3c677c720b51eea7fe0364eff09114155a77c540aa1585fce7ce5b0de4b2
may observe the previous run 8e9dc42d-cb20-4006-b6de-624e95495781's exact
s01-s22 databases as RETAINED_READ_ONLY. This is a fixed inventory exception,
not a prefix/wildcard, a historical-run registry or a write capability.

All 22 retained databases must exist with exactly the eight expected collections,
valid collection UUIDs and one exact RUN marker binding previous UUID, database,
scenario and previous approved scope digest. Unknown databases, duplicate inventory,
partial catalogs and invalid markers reject. A private fingerprint detects later
changes to retained markers/catalog UUIDs at subsequent inventory checkpoints.
The new write allowlist and scope digest are unchanged; existing fresh scenario
DBs still reject. Provisioning accepts only private handles for new database names.
The public verifyExistingInventory helper performs reads only and is shared with
final preflight, which separately confirms all fresh databases are absent. No
reservation, collection or index is created by that helper. No retained data is
updated, provisioned, deleted or cleaned. All other run configurations keep the
original strict inventory behavior.
