# Dedicated M03.3 MongoDB test infrastructure

Historical deployment record: the startup, networking and bootstrap descriptions
below document earlier M03.3 phases. Their original status statements are not a
current runtime inventory or authorization to repeat setup operations.

M03.3 acceptance successfully completed **22 real integration scenarios,
22 PASS / 0 FAIL**, using the existing test deployment at `127.0.0.1:27019`, replica
set `zhr_m033b_test_rs`. The current procedure is the
[existing-MongoDB workflow](../../docs/testing/m033b-existing-integration.md)
(`docs/testing/m033b-existing-integration.md`), with explicit execution scope,
ownership checks and retained evidence. Acceptance used the existing test account
and deployment; it did not provision a new per-run Docker deployment.

The separate `infra/m033b-per-run` Docker modules remain source-only foundations.
Neither their runtime verification nor provisioning/bootstrap readiness is implied
by the successful existing-MongoDB acceptance. Do not repeat historical setup,
bootstrap or cleanup operations without separate authorization. The development
MongoDB at `127.0.0.1:27018` / `zhr_finance_v2` remains protected.

## Topology and boundaries

- Separate Compose project: zhr-m033b-isolated.
- Database container: zhr-m033b-mongodb, mongo:8.0 (compatible development major).
- Credential-free TCP relay: zhr-m033b-mongo-access, alpine/socat:1.8.1.3.
- Host endpoint: 127.0.0.1:27019 on mongo-access; relay target mongodb:27019.
- Replica set: zhr_m033b_test_rs, one member, advertised 127.0.0.1:27019.
- Persistent volumes: zhr-m033b-isolated_data and zhr-m033b-isolated_config.
- MongoDB stays ONLY on internal zhr-m033b-isolated_network, with no default gateway.
- Only the relay also joins dedicated zhr-m033b-isolated_host_access bridge.
- Neither network/volume is shared with development or another application.
- Files under .local are ignored; secret files 0600, directory 0700. No .env loading.
- Keyfile is copied to a private tmpfs directory with mongodb ownership and 0400.
- Authentication is enabled from first startup. Replica/user initialization is
  explicit, not an automatic container-start action.

The single-member loopback profile uses disableSplitHorizonIPCheck=true because
MongoDB 5+ otherwise rejects IP-only replica member configurations. This is a
local-test exception, not a production topology. MongoDB localhost exception is
used only inside the container to initiate the replica and create the FIRST
bootstrap user; subsequent tests use a distinct authenticated account.

References:
- https://www.mongodb.com/docs/v8.0/reference/parameters/#mongodb-parameter-param.disableSplitHorizonIPCheck
- https://www.mongodb.com/docs/manual/core/localhost-exception/
- https://www.mongodb.com/docs/v8.0/tutorial/deploy-replica-set-with-keyfile-access-control/
- https://github.com/docker-library/mongo/blob/master/8.0/Dockerfile

## Common read-only checks (safe; do not start anything)

From repository root:

```sh
docker compose --env-file /dev/null -p zhr-m033b-isolated -f infra/m033b/compose.yaml config --quiet
docker ps -a --format '{{.ID}} {{.Names}} {{.Ports}}'
docker network ls --format '{{.ID}} {{.Name}}'
docker volume ls --format '{{.Name}}'
lsof -nP -iTCP:27019 -sTCP:LISTEN
```

The original database container/network/volumes now exist from M03.3C.1C. Do
not treat them as an unrelated collision and do not overwrite their secrets.
Verify their previously recorded IDs, project/scope labels and mount ownership.
The NEW relay container and host_access network must be absent before first
creation; recheck their names immediately before the separately approved action. A container, network, volume or listener with any
proposed name already present must be reconciled against independent ownership
records; STOP rather than replacing, deleting or adopting it. Existing development
and unrelated Docker resources must remain unchanged. Do not inspect Config.Env
or dump secret files. Never run compose down -v, volume prune, or wildcard cleanup.

Define the helper only for the commands below (does not start anything):

```sh
dc() { docker compose --env-file /dev/null -p zhr-m033b-isolated -f infra/m033b/compose.yaml "$@"; }
```

## A — Local secrets and startup (WRITES; future approval required)

For a FRESH deployment only, after resource-absence review and explicit
authorization (do NOT rerun secret generation on the existing deployment):

```sh
node infra/m033b/prepare-local.mjs --confirm PREPARE_M033B_LOCAL_SECRETS
dc up -d --no-build mongodb mongo-access
```

The first command creates three local test secrets, never prints them, and refuses
any existing .local directory. Partial preparation requires private reconciliation,
not overwrite. Startup creates ONLY the separately named resources and MongoDB
storage files. It does not initialize the replica or create users. No development
.env, MONGO_INITDB_ROOT_PASSWORD environment, or existing data volume is used.
An uninitialized replica is expected until the next authorized step.

## B — Initiate replica (WRITES replica config; future approval required)

```sh
dc exec -T mongodb mongosh --host 127.0.0.1 --port 27019 --quiet --file /opt/m033b/init-replica.js
```

This refuses an already initialized replica and never reconfigures it. It uses the
localhost exception through container-local execution. Wait for writable primary;
do not automatically retry a failed/ambiguous initialization.

## C — Preliminary primary check (READ ONLY)

```sh
dc exec -T mongodb mongosh --host 127.0.0.1 --port 27019 --quiet --eval 'const h=db.adminCommand({hello:1}); print(JSON.stringify({setName:h.setName,me:h.me,primary:h.isWritablePrimary,hosts:h.hosts}));'
```

Require exactly zhr_m033b_test_rs, 127.0.0.1:27019 and primary=true. Do not assume
readiness from a running container alone. Full authenticated identity verification
happens after D.

## D — Create isolated credentials (WRITES users; future approval required)

```sh
dc exec -T mongodb mongosh --host 127.0.0.1 --port 27019 --quiet --file /opt/m033b/bootstrap-users.js
```

This first creates zhr_m033b_bootstrap via localhost exception, authenticates it
using the bootstrap secret FILE, then creates zhr_m033b_test_runner using a
separate secret FILE. It never resets an existing user/password. If partially
successful or uncertain, STOP and reconcile using the private bootstrap secret;
do not delete/reset the volume or repeat bootstrap blindly.

The bootstrap root account is not accepted by the integration URI validator.
The runner has readWriteAnyDatabase/dbAdminAnyDatabase/clusterMonitor only on
this EXCLUSIVE test deployment; these broad roles must never be issued on a
shared, development or production server. They support positively listing all
DBs and creating/dropping owned test DBs. No credential values appear in command
arguments, Docker environment, committed files, test reports or scripts.

## C continued — Independently verify and pin identity (READ ONLY + local file writes)

First independently verify Docker ownership (do not dump environment/secrets):

```sh
docker inspect zhr-m033b-mongodb --format '{{.Id}} {{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.zhr.scope"}} {{.Config.Image}}'
docker inspect zhr-m033b-mongodb --format '{{json .Mounts}} {{json .NetworkSettings.Ports}} {{json .NetworkSettings.Networks}}'
docker volume inspect zhr-m033b-isolated_data zhr-m033b-isolated_config --format '{{.Name}} {{json .Labels}}'
docker network inspect zhr-m033b-isolated_network --format '{{.Name}} {{.Internal}} {{json .Labels}}'
dc exec -T mongodb mongosh --host 127.0.0.1 --port 27019 --quiet --file /opt/m033b/inspect-identity.js > infra/m033b/.local/reviewed-facts.json
```

Compare project, container ID, image, labels, loopback-only binding, network and
BOTH source volume names with this reviewed profile. No mount may reference
zhr-finance-v2_mongodb_data or another application volume. Check facts separately:
exact set/host, writable primary, sessions, wire version >=13, real process ID.
Review the generated nonsensitive facts before pinning. Do not auto-trust an
endpoint just because it returned hello. No fingerprint/process ID is fabricated
by the example profile.

Then explicitly pin the REVIEWED facts and the 64-hex Docker container ID:

```sh
node infra/m033b/profile.mjs infra/m033b/.local/reviewed-facts.json <VERIFIED_CONTAINER_ID> --confirm PIN_REVIEWED_M033B_IDENTITY
```

Also verify `docker port zhr-m033b-mongo-access` reports exactly
`27019/tcp -> 127.0.0.1:27019`; MongoDB itself must have no published host port.

This writes private allowlist.json and deployment-evidence.json with wx semantics;
existing files are not overwritten. A process/container restart invalidates the
pin and requires independent re-verification; do not automatically refresh it.
The tracked allowlist.example.json remains intentionally non-executable.

## E — Read-only integration preflight (READ ONLY; NO DB creation/indexes/drop)

```sh
env -u MONGODB_URI -u MONGODB_DATABASE -u MONGODB_DB -u NODE_OPTIONS \
  NODE_ENV=test node infra/m033b/preflight.mjs --confirm READ_ONLY_M033B_PREFLIGHT
```

This privately reads the pinned profile and runner password, authenticates only
the runner, verifies hello/fingerprint/primary/session support, connectionStatus,
and full database inventory. Any non-test DB fails closed. It prints sanitized
readiness facts only. It calls no harness open/provision/cleanup operation.
Transaction prerequisites are verified; actual transaction behavior is not proven
until the separately approved writing integration phase.

## F — Run 22 prepared scenarios (WRITES TEST DBs; separate approval required)

Only after A-E and explicit authorization for integration execution:

```sh
env -u MONGODB_URI -u MONGODB_DATABASE -u MONGODB_DB -u NODE_OPTIONS \
  NODE_ENV=test node infra/m033b/launch-integration.mjs --confirm RUN_APPROVED_M033B_INTEGRATION
```

The launcher repeats read-only preflight, passes the credential through child
ENVIRONMENT only, then runs the explicit .integration.mjs suite. No plaintext URI
is typed or printed. No live Cash In/Cash Out posting is performed. Generic npm
test continues to run source/unit tests only. The literal confirmation is an
operator gate, not a substitute for the user's separate authorization.

## G — Inspect and cleanup owned test resources

Harness cleanup is in-process and conditional: unique UUID DB, proved initial
absence, exclusive marker, private registry, process-local handle, exact pinned
deployment and collection allowlist must all agree. A mismatch refuses drop and
retains registry/resource descriptors. No prefix-only cleanup exists. Do not cat
private registries (they contain ownership tokens), dump URI/passwords, or adopt
an old registry as cleanup authorization. A crash or changed fingerprint requires
separate human review/approval before any manual cleanup.

After a completed approved run, the following STOP command is non-destructive to
the persistent volumes but still a Docker state change requiring authorization:

```sh
dc stop mongo-access mongodb
```

No volume deletion command is provided. Do not remove infrastructure volumes
until their ownership and retained test resources are independently reconciled.
Network fault/primary-failover testing remains outside this single-node profile.

## M03.3C.1D publishing diagnosis and SOURCE-ONLY correction

Observed on Docker Engine 29.1.3: original HostConfig.PortBindings correctly asks
for 127.0.0.1:27019, ExposedPorts includes 27019/tcp, but NetworkSettings.Ports is
empty for that port. The sole bridge is Internal=true and its container endpoint
Gateway is empty. Thus there is no external gateway endpoint to program NAT
publishing. This is not a missing Compose ports entry or a MongoDB port error.

Matching engine source:
- https://github.com/moby/moby/blob/docker-v29.1.3/daemon/libnetwork/drivers/bridge/bridge_linux.go#L1335-L1342
- https://github.com/moby/moby/blob/docker-v29.1.3/daemon/libnetwork/drivers/bridge/bridge_linux.go#L1434-L1467
- https://github.com/moby/moby/blob/docker-v29.1.3/daemon/libnetwork/default_gateway.go#L107-L137

Removing internal=true would give MongoDB an external route. That simpler flag
change is deliberately avoided to preserve database egress isolation. Instead,
move the unchanged loopback publication to one minimal TCP relay on a NEW,
project-private non-internal bridge. Retain the existing internal network unchanged.
MongoDB itself gains neither a new network nor a default route.

The relay adds an image/process and a non-internal network attack surface. It
has no secrets, credentials, volumes, Docker socket or privileged capabilities;
it runs non-root with read-only rootfs, no-new-privileges, bounded process count,
and kernel IP forwarding disabled. Its only configured operation is TCP relay to
mongodb:27019. The access bridge has masquerading and inter-container connectivity
disabled, and default host binding is loopback in addition to explicit ports.
These options do not prove a universal firewall/egress-deny policy for a compromised
relay; the database still has the original internal-only isolation. Do not attach
other workloads to either test network. Authentication/keyfile and ownership/
cleanup rules are unchanged. No host networking, routed/unprotected gateway,
0.0.0.0 binding or development resource reuse is introduced.

### Exact next runtime action — NOT EXECUTED; separate approval required

Review the relay image/version and independently verify existing MongoDB/test
volume ownership plus the absence of the new relay/access-network names. Preserve
.local and BOTH named volumes. Do not regenerate secrets, use down, remove any
network/volume, or initialize the replica/users.

Then the separately authorized action would be:

```sh
docker compose --env-file /dev/null -p zhr-m033b-isolated \
  -f infra/m033b/compose.yaml up -d --no-build --force-recreate mongodb mongo-access
```

Recreation is required to remove the old MongoDB port mapping. This command
retains the explicit named volumes and secret files; it does not use -V or down.
The existing internal network is retained; only host_access and the relay are new.
If the relay image is not local, Docker may pull that version as part of this
future approved action; no image pull has been performed during preparation.

Afterwards inspect BOTH container IDs, running/restart state, project labels,
image IDs, mount names and actual NetworkSettings.Ports. Require only the relay
host binding 127.0.0.1:27019, MongoDB on internal network only, and no public IPv6
or 0.0.0.0 binding. Runtime connectivity is NOT proven by static Compose validation.
Verify development container start time, mounts, network/volume IDs and 27018 are
unchanged. Stop on any mismatch. Replica/user bootstrap remains a separate task.

## M03.3C.2A.3 execution retirement

The shared-deployment integration launcher and ownership harness are disabled.
Do not execute stage F or the old npm isolated command. Existing resources and
private profiles are retained. The per-run replacement is SOURCE ONLY under
infra/m033b-per-run; it has no runtime adapter or authorized execution entrypoint.
