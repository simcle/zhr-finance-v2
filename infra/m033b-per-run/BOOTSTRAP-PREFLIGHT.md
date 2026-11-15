# M4.4A source-only bootstrap contracts

The existing `bootstrapPreflight` and configuration validation functions are pure
metadata validators, not runtime authority. The B.21 dedicated evidence consumer
below dynamically uses the read-only collector for explicit continuity checks.
Imports and legacy metadata calls perform no external I/O. There is no CLI,
MongoDB client, process runner, secret generator or provisioning function. Existing
audited controllers, permits, manifests and financial code remain unchanged.

## Configuration review versus runtime readiness

`unverifiedBootstrapConfiguration(runId)` derives names and the existing 22 database
allowlist. Actual image references/IDs, architecture, numeric UIDs/GIDs and review
digests are null; provenance is UNVERIFIED. It contains NO sample real pins or
credentials. It cannot pass configuration validation until metadata is supplied.

`validateBootstrapConfiguration(configuration)` checks a JSON-only exact schema.
CONFIGURATION_VALID means a self-consistent proposed contract, not actual image,
file, filesystem, deployment or permission verification. SOURCE_REVIEWED and a
review artifact digest are declared review metadata, not cryptographic attestation
or authorization. Synthetic matching metadata exists only in isolated unit tests.

`bootstrapPreflight(configuration, observations, context)` compares separately
supplied image observations against the expected profile. Observations are never
filled from expectations. Even a full match is MATCHED_UNTRUSTED_METADATA: this
module has no actual trusted evidence collector. Its runtime result is ALWAYS
UNVERIFIED and BLOCKED (or UNRESOLVED when creation was attempted/unknown).
canCreate/canStart/canBootstrap/canRun are always false. It produces no adapter
approval, capability, executable command or credential. The existing create adapter
is not wrapped or modified by this task; callers must not reinterpret this report
as authorization to invoke it. A future reviewed integration gate is not supplied.

Reports contain fixed codes/categories only, never input metadata, passwords,
usernames, URIs, file paths, image raw Env, exceptions or causes. Missing contracts
and unknown identities are CONFIGURATION_INCOMPLETE; contradictory/extra metadata
is SECURITY_VIOLATION. Absent actual runtime evidence, access mappings and bootstrap
capabilities are explicit blockers. Attempted/unknown creation is uncertain with
resourcesMayExist=true; this module never retries, reconciles, resumes or cleans up.

## Images and startup

Both profiles require their exact immutable repository@sha256 reference AND local
image content ID, Linux, an explicit arm64/amd64 architecture matching the Engine
contract, and a source-review artifact digest. No mutable tag or placeholder can
stand in for those identities. Actual pinned-image metadata must later be obtained
through the reviewed read-only transport, on the trusted verified daemon.

Candidate expected metadata is entrypoint docker-entrypoint.sh; MongoDB image Cmd
mongod, image User empty, no executable healthcheck, and declared /data/db plus
/data/configdb volumes. These values are EXPECTATIONS to verify against a future
pinned official image, not observed facts. Different actual metadata blocks.

The runner candidate expects inherited docker-entrypoint.sh, image User node,
no healthcheck/declared volumes, and the current deliberately disabled Dockerfile
Cmd. A regression checks that Cmd against the actual source template. The existing
container-create override remains the exact integration-suite command. Neither a
reviewed Dockerfile nor an overridden command proves a usable/approved runtime
image. Real builds, base image provenance, digest resolution, contents, dependencies
and actual UID/GID remain future gates; no build/pull/registry inspection occurred.

Current MongoDB create uses User mongodb and cap-drop ALL. The official entrypoint's
root-only path can chown the data/config directories then drop privileges using
gosu. That path must NOT be assumed to run under the current non-root override.
A fresh local volume's ownership/writeability must be independently demonstrated
for the pinned mongodb numeric UID/GID. No actual MongoDB UID/GID is assumed here.
The legacy custom shell entrypoint is a review artifact, not selected by the
controlled create profile and not an approved bootstrap path.

## Credentials, _FILE and read access

The existing credentialContract is reused: one run, exactly bootstrap-password,
runner-password and replica-key; host directory 0700, host files 0600, future explicit
generation only. No existing development/production/test credential is reused.
Metadata contains only prescribed paths, owners, modes, recipients and lifetimes.
Secret values, password-bearing URIs, extra Env or arbitrary metadata are rejected.

Each host path is exactly infra/m033b-per-run/.local/<UUID>/<approved-file>.
Recipients/targets match the locked create profile: MongoDB gets bootstrap_password
and replica_key; runner gets runner_password only. Mounts are standalone read-only
binds. Allowed readers are the controller and the designated recipient. Container
contract mode is 0400 with the recipient's proposed numeric UID/GID, bound to that
image ID. Host ownership belongs to the proposed controller principal.

A read-only bind DOES NOT remap ownership. Host 0600 files are not automatically
readable by container UID 1000 or mongodb. Docker Desktop mapping, native Linux
mapping, keyfile permissions, real readers, symlinks and file identity need a
separately reviewed mechanism and actual evidence. A REVIEWED_FILE_MAPPING metadata
string is not that evidence; preflight still blocks. Do not relax host permissions
to compensate. No files are read, generated, copied, chowned or chmodded here.

Swarm secret injection is distinct from standalone file binds. Compose's secrets
syntax is not proof of a Swarm secret or of UID/GID remapping. Application-managed
private files retain an explicit owner and lifetime. Retain them privately until
verified reconciliation and separately approved retirement; no automatic deletion
or credential retrieval via controller results is introduced.

Official MongoDB entrypoint supports MONGO_INITDB_ROOT_USERNAME_FILE and
MONGO_INITDB_ROOT_PASSWORD_FILE through file_env; direct and _FILE values for the
same variable are mutually exclusive. _FILE avoids placing the password value in
Docker's creation Env metadata, but the entrypoint loads it into its process
memory/environment. Logs and child processes still require review. The official
initialization creates a root identity in admin on a fresh data directory; it is
not the least-privilege runner workflow. These behaviors are source references,
not proof of the future pinned image. No _FILE Env is added to the locked profile.

## Roles and bootstrap identity

Runner privileges are EXACTLY runnerRole(runId), including the existing cluster
listDatabases metadata privilege and actions on the 22 fixed scenario databases.
No inherited roles, admin access, dropDatabase, remove or additional database scope
is permitted. This task does not alter the previously approved role contract.

The bootstrap identity is separate, temporary and confined to the dedicated fresh
deployment. Its proposed custom role contains cluster replSetConfigure and
replSetGetStatus, plus admin createRole/createUser/grantRole/viewRole/viewUser.
It receives no financial read/write or dropDatabase privilege. This is a proposed
minimal command surface, not a provisioned/verified MongoDB role. Role/user
administration can allow escalation; the bootstrap actor remains a trusted setup
principal and its credentials must never reach the runner. Actual grant checks,
first-user establishment, authentication mechanism and retirement/rotation require
independent review before any bootstrap capability is implemented. Do not use the
existing deployment's root account or treat official root init as approved here.

## Sequence and missing capabilities

The 15 declared stages are: trusted controller; exclusive creator; actual image
verification; secret readiness; fresh namespace; network/volumes; controller create;
separately approved start; replica initialization; per-run authentication; runner
role; database allowlist; PRIMARY readiness; isolation; runner authority.

The exact existing replica-set name and databases are derived from names(runId).
The proposed member list remains mongodb:27017, matching the existing fingerprint
contract. Current controlled create supplies per-run container aliases; a verified
mapping to that member hostname is not implemented and is an explicit blocker.
Do not silently change either contract or fall back to 127.0.0.1:27018/27019,
zhr_finance_v2, a .env URI, or an existing deployment.

Start authorization, a constrained authenticated/bootstrap channel, replica/user
initialization, real file access/volume ownership checks, PRIMARY checks, DNS/member
mapping, no-development-connectivity proof and runner execution authority remain
UNIMPLEMENTED/UNVERIFIED. There is no unrestricted shell, Docker exec, new lifecycle
controller or permission bypass. The plan cannot advance an actual manifest state.

## Sources reviewed (documentation only)

- https://github.com/docker-library/mongo/blob/master/8.0/docker-entrypoint.sh
- https://github.com/docker-library/docs/blob/master/mongo/content.md

These mutable source references describe upstream behavior. Their contents must be
bound to the actual approved image before runtime use. No real image, registry,
Docker daemon, MongoDB deployment or existing secret was contacted/read.

## B.21 evidence collector foundation — source-only

`engine-evidence.mjs` adds an explicit, one-shot read-only collector. Constructors
and imports perform no I/O. There is no CLI or automatic collection. No actual
socket, daemon, image, UID/GID, network or runtime has been verified by this work.
The production factory accepts only configuration, an explicit canonical Unix
socket path, expected daemon ID and reviewed socket ownership/permission policy.
It accepts no HTTP/filesystem/clock injection, environment fallback or discovery.
Approval is an operator/process trust prerequisite; JSON configuration cannot
prove that an operator independently approved the selected daemon or image pins.

Private WeakMaps bind an opaque handle to collector/session object identities,
run UUID, immutable approved configuration, schema 1, observed daemon, socket
identity, actual image metadata and monotonic timestamps. JSON/DTO flags cannot
register provenance. A session collects once, then consumes once and closes.
Concurrent claims are synchronous. Close/abort/failure revokes pending work and
all handles. Collection has a 10-second total deadline and existing per-GET limits;
evidence expires at 30 seconds, including consumption revalidation. No retries,
renewal, resume, persistent token or mutation capability are provided.

The synthetic factory uses injected HTTP/filesystem/time fixtures and always
emits SYNTHETIC_TEST_EVIDENCE. Its lifecycle exercise method cannot produce a
production trust level. The dedicated `bootstrapPreflightWithEngineEvidence`
rejects synthetic, copied, foreign, replayed, expired and closed-session handles.
Existing caller observations remain MATCHED_UNTRUSTED_METADATA. Successful trusted
consumption means IMAGE_METADATA_VERIFIED only: all four authorization flags stay
false and runtime compatibility/bootstrap remain unverified/not authorized.

Socket checks reject symlinks, noncanonical paths, non-sockets, unsupported stat
metadata, foreign owners, parent group/other write access and special directory
bits. Every ancestor must be root/controller owned. The socket must match reviewed
UID/GID and exactly 0600 or 0660; approved group membership is an operator trust
assumption. Device/inode/owner/mode continuity and realpath equality are checked
around every GET and again during consumption. Docker Desktop paths receive no
automatic exception. Node requests use the exact configured Unix socket, GET,
agent=false and no redirects; expected daemon identity is checked repeatedly.
Path inspection does not cryptographically attest the connected daemon. Portable
Node APIs cannot eliminate socket replacement TOCTOU or defend against a malicious
same-UID/root/Docker administrator. Trusted host, process, built-ins and filesystem
permission semantics are required; any observed ambiguity fails closed.

Image normalization additionally preserves actual User, Cmd and declaration
presence/null states, without replacing missing fields with expectations. Missing
User/Cmd is unverified; empty User is legitimate. Null Cmd remains null. Evidence
retains actual identities, platform, entrypoint/command/user, declared volumes and
healthcheck privately, excluding Env. Public summaries expose fixed classifications
only, with no raw values, paths, errors, commands, credentials or inspect bodies.
An exact image-endpoint 404 message `No such image: <approved-reference>` establishes
absence only; generic HTTP/JSON/permission/timeout failures do not. Missing pins
block construction before any Engine request. No pull, build or registry access.

Trust levels: CALLER_METADATA, SYNTHETIC_TEST_EVIDENCE, LOCAL_ENGINE_OBSERVATION,
VERIFIED_LOCAL_IMAGE_METADATA, and reserved RUNTIME_COMPATIBILITY_VERIFIED. The
last is never emitted. Local image identity is not publisher provenance, effective
UID/GID proof, volume-write proof, network isolation or bootstrap readiness.
Source-only tests intercept built-in I/O in their isolated test process to exercise
production wiring; their results are not live Engine evidence. No host socket is
inspected. Controller/dispatch/lock/manifest/create protocols remain unchanged.

## B.23 publication and configuration snapshot hardening

Revocation synchronously advances a private session generation and enters CLOSED.
Awaiting helpers and their callers validate phase/generation; checking only inside
an async helper is insufficient because its caller resumes in another microtask.
Collection checks COLLECTING, generation, collector/session identity, absence of a
previous record and monotonic deadline immediately before private registration
and AVAILABLE publication. That commit has no intervening await. Consumption
claims once synchronously, then checks CONSUMING, generation, registry membership,
record/claim identity, revocation and 30-second freshness immediately before the
verified-result commit. No awaiting continuation can move CLOSED back to an active
phase. Failure cannot overwrite CLOSED with FAILED or renew a consumed handle.
Successful consumption commits once before its terminal finally-close; the returned
summary records that completed observation and is never a reusable capability.

Trusted preflight captures a private deep-frozen configuration clone before its
first await, rejecting unsupported object shapes/accessors before cloning. The
same snapshot supplies classification and all run/config/evidence comparisons.
Invalid snapshots return unverified without consumption; caller repairs or nested
mutations after capture cannot change the classified configuration. Legacy caller
metadata semantics, transport/normalization and authorization flags are unchanged.
Deterministic regressions control the final filesystem Promise and microtask
ordering, exercise two AVAILABLE sessions, and corrupt both image profiles. These
are source-only mocked observations, not actual Docker runtime verification.
