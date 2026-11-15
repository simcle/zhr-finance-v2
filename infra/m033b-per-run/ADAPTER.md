# Per-run adapter foundation — SOURCE ONLY, NOT PROVISIONING READY

No Docker executable, socket/HTTP client, image resolver, secret generator, start
operation, bootstrap or runnable provisioning entrypoint is supplied. The injected
transport is a trusted future implementation boundary; current tests use memory
only. Missing image pins / approved secret UID evidence / exclusive creator review
block even the adapter inventory path. Mock hashes and IDs are test data ONLY.

## Controller capability and persistence

createRun alone mints an object capability in a private WeakMap. The exported
verifier cannot mint capabilities. It binds UUID, exact names, RESERVED state,
next resource kind, live lock and successful prior manifest publication. Capability
is revoked when creation finishes or fails. Adapter methods require this capability;
no direct mutation method can be called with a forged token. Controller checks
lock before/after adapter work; adapter checks around every transport call and
immediately before/after create. Do not pass capabilities to untrusted modules.
The controller remains the only lifecycle/locking/manifest implementation.

Successful verified receipts retain legacy kind/name/id plus optional evidence:
actual daemon ID, actual resource createdAt and SHA-256 of normalized inspected
identity. Existing manifest snapshots validate and preserve this evidence. The
hash is an integrity record of metadata, NOT independent proof of ownership or
authorization. Evidence omits mount paths, credentials, secret bytes, raw Env and
raw Docker inspect output. Persistence failure revokes readiness and stops further
creation. Identity/transport/receipt/lock ambiguity poisons the adapter: no retry,
adoption, start, deletion or cleanup follows. Controller reports unresolved status.

## Fixed normalized transport contract

Read methods: inspectDaemon(), listResources(), inspectResource(kind,name),
inspectImage(immutableReference). Mutation methods: createNetwork(name,spec),
createVolume(name,spec), createContainer(name,spec). There is no arbitrary command.
Transport must use ONE reviewed daemon endpoint, never default context/env fallback
or connection failover. inspectDaemon returns {id}. listResources MUST completely
list containers INCLUDING stopped ones, networks and volumes with {type,id,name,
labels}; partial inventories cannot be accepted. inspectResource returns null ONLY
for definite absence; all other lookup failures throw. Normalized result is exact
{id,name,createdAt,spec}; it must reflect ACTUAL engine settings, never echo input.
Spec key order is canonical as built by adapter. Unexpected settings must remain
visible and cause rejection, rather than be silently dropped by normalization.
Create returns the actual {id}; no transport-invented fresh=true/created flag.
Container/network IDs are engine IDs; volume ID is its actual returned name.

Docker volume creation is idempotent, so a successful create is NOT fresh ownership.
Under the approved boundary ALL cooperating controllers serialize using the same
host-wide lock, and a trusted exclusive Docker creator principal is required.
Before each create the adapter proves exact name absence and rejects any unexpected
matching project/run/name inventory. Previously verified resources from this same
run are allowed only by exact ID/name. Post-create name, ID, labels, timestamp and
full spec must match. Existing volumes—even matching labels—are never adopted.
This protocol is conditional on the exclusive creator access model. Uncoordinated
same-UID/Docker/host administrators can violate it and remain trusted/out of scope.
A boolean in a config is only the required reviewed approval contract, NOT proof
of deployed access control. Runtime access control evidence must be audited before
any real transport is supplied. Labels or random UUIDs alone do not prove ownership.

## Required runtime gates (not verified in this task)

* Daemon identity comes from independent actual inspection, not fabricated config.
* Images require BOTH expected image ID and repo@sha256 digest; actual image inspect
  must agree before creation. No tags, implicit pull/build or substitution.
* Secret mapping approval binds run UUID, runner UID/GID 1000 and container mode 0400.
  This is a contract only: no actual mapping has been proven/generated. File-backed
  Compose bind mounts cannot be assumed to remap host 0600 owner to UID 1000.
  MongoDB keyfile readability and data/config volume ownership also need explicit
  runtime verification for the reviewed image's mongodb UID. Never relax host file
  permissions, use development credentials, or pass secrets in args/labels/Env.
* Mount sources derive only from infra/m033b-per-run/.local/<UUID>/ filenames; runner
  receives runner-password only. Bootstrap/key stay on MongoDB. Exact spec validation
  rejects Docker sockets, dev mounts, arbitrary env, commands, extra networks/ports.
* Internal bridge requires isolated gateway, no IPv6/masquerading. Containers have
  no default external route or host networking; actual settings/route verification
  remains a separate Docker Desktop/Engine gate. No static YAML proof is claimed.
* Runner command is the exact explicit M03.3 suite; read-only rootfs, non-root,
  cap-drop ALL, no-new-privileges and bounded private /tmp. Suite still fails closed
  through the retired harness. Adapting future suite/bootstrap is NOT authorized here.
* Real Docker response normalization, complete inventory, volume freshness under
  exclusive API access, image availability, UID mappings and network behavior all
  require independent adapter audit followed by separately authorized runtime tests.

The old Compose/runner templates are unchanged review artifacts; their mutable
image tags do not satisfy adapter gates. No real digest is supplied by this task.

Outcomes: gate/auth rejection is not-attempted; pre-existing resource is collision;
verified fresh create returns a receipt; a thrown/partial create, missing response,
post-inspection mismatch or lock loss after dispatch is uncertain and preserved.
No result authorizes automatic retry or teardown. Existing 27018/27019 deployments,
credentials and production financial modules are untouched.

## M03.3C.2B.3 dispatch-bound authorization

The former run-wide token is replaced by a fresh private WeakMap lease for EACH
inventory/create dispatch. A lease binds controller object identity, monotonic
generation, operation, exact resource kind/name, run UUID, RESERVED state, live
lock and persistence readiness. Every async verifier checks the entire lease both
before and after the lock await. Synchronous checks immediately before transport
reads prevent resumed stale calls from issuing another read. Each public adapter
invocation claims its lease once, before its first await. Competing/reentrant calls
cannot claim it twice. The adapter is bound to the first controller inventory
instance and rejects leases from another controller, even with the same UUID.

Inventory leases authorize only inventory reads. Create leases authorize only the
single expected resource; the mutation permit is consumed synchronously immediately
before the fixed transport method call, with no await in between. No generic
transport/callback executor is exposed. Claiming and consuming cannot mint a token
or promote inventory to create. Guards continue to allow verification reads after
consumption, but never a second public adapter call/mutation. Each dispatch is
revoked in finally, its generation advances, and all tokens expire on run exit.
The creation dispatch spans receipt verification and manifest publication. While
publication is pending readiness is false; publication uncertainty revokes the
lease and stops creation. No stale generation can resume after a lock-check await.

Sanitized controller reporting retains only explicit primitive code/outcome/phase
allowlists; each untrusted diagnostic property is observed once per extraction.
Raw messages/causes/transport objects are never attached. outcome values remain
not-attempted / collision / uncertain, describing the FAILED operation; the boolean
resourcesMayExist separately records whether this run already reached a mutating
transport call or has verified resource identities. Thus a later preflight failure
can be not-attempted while earlier resources still exist. Consumption prevents an
attempted create from being downgraded to not-attempted. Manifest failure overrides
phase/code with fixed manifest diagnostics and leaves the lifecycle UNRESOLVED.
These records authorize neither retry nor cleanup. Release failure remains a
separate sanitized error, aggregated with any original controller failure.

The injected transport and controller dependencies are trusted implementation/test
seams, NOT a sandbox for malicious in-process JavaScript. A transport that already
has raw Docker access could perform unrelated operations itself; lease enforcement
constrains adapter API use only. The exclusive-creator boundary, complete inventory,
daemon binding and runtime mapping gates remain mandatory and unverified here.

## M03.3C.2B.5 concrete read-only Engine transport

engine-read-only.mjs uses node:http with an EXPLICIT canonical absolute local
*.sock path, pinned daemon ID, API 1.52, Linux platform and reviewed image pins.
There is no DOCKER_HOST/context/.env fallback, shell command, remote URL, generic
request method, POST/DELETE, create/start/exec/pull/build or teardown API. Nothing
connects on import/construction. Socket ownership/permissions and deployment mapping
still require independent operator verification before any authorized real request.
The operator-supplied socket is a trusted local boundary, not automatically trusted
because it ends in .sock. No runtime verification was performed in this task.

Supported profile is Engine 29.1.x / API 1.52 only. Version/daemon/platform are checked
before and after inspections/inventory; no API negotiation or silent downgrade.
References: https://docs.docker.com/reference/api/engine/ and its version history.
Wire operations are fixed GET /version, /info, /containers/json?all=1, /networks,
/volumes, exact container/network/volume inspection and immutable image inspection,
all version-prefixed. Resource inspection accepts ONLY exact names derived for the
run. Image inspection requires repo@sha256 AND independently pinned image ID and
matching OS/architecture. Pins are NOT supplied/generated by this implementation.

Every request has a total timeout (default 1000ms, max 5000), bounded body (default
1MiB, max 4MiB), bounded HTTP headers, Connection: close, no pooled keepalive, abort
handling and no retry. close() aborts active requests and permanently closes the
client. A multi-read operation has a fixed finite request sequence; the timeout
applies per request, not as one aggregate operation deadline. Error bodies, raw
Engine Env, credentials and connection strings are never logged or attached to
errors. JSON/encoding/content-length/pagination/truncation errors fail closed.

Inventory is unfiltered: stopped containers included, all networks and all volumes.
Missing lists, volume warnings, duplicates, bad identity fields and failed responses
reject the entire result. No partial catalog or authorized-only fallback exists.
Explicit JSON null for Volumes/Warnings represents the Engine's empty-list shape;
missing fields remain errors. A stable daemon identity is not a snapshot of the
Docker resource catalog: exclusive cooperating creator access is STILL required.
Only exact known Engine not-found messages on the expected inspect endpoint plus
HTTP 404 yield null. 401/403/500, generic 404, API errors and timeouts never prove
absence. Image absence is an error, never permission for a pull.

engine-normalize.mjs derives spec/details from raw Engine JSON, not adapter input.
It preserves actual image/labels/user/security/configured mounts, effective mounts,
ports, gateways, network memberships, entrypoint, command and approved image default
environment. Requested mounts must agree with effective mounts. Unsupported modes,
extra devices/DNS/sysctls, missing critical fields, foreign labels/endpoints/volume
consumers and unsafe container profiles reject. Exact image-default environment
and entrypoint are compared against pinned image inspection; environment is not
silently erased to fit an empty expected Env. Only known non-credential default
variable names are supported; other image environments require separate review.

Network details include real IPAM/options/endpoints; only the internal isolated
IPv4 bridge profile is accepted. Volume details contain actual mountpoint and
creation time plus references derived from the complete stopped-container list.
Image results include actual platform/repository digests and image defaults.
Security-critical unsupported options fail closed rather than guessing defaults.
Explicit API null empty collections are normalized where documented in code;
undefined critical fields are rejected. Platform-specific omissions or Docker
Desktop bind-source rewriting may therefore block inspection until reviewed. Never
relax the profile to make a live connection succeed without approval.

Adapter integration accepts additional normalized details and hashes the entire
inspection. Additional details are checked rather than discarded. Semantic object
comparison ignores JSON key order and mount-list ordering but retains every field
and mount value; this avoids incorrectly treating Engine JSON ordering as identity.
Legacy mock DTOs remain supported by the existing foundation tests. Concrete
normalization ALWAYS supplies details and independently validates its runtime
profile. No claim is made that malicious transport code is sandboxed.

The concrete object exposes only inspectDaemon/listResources/inspectImage/
inspectResource/close. Adapter detects missing concrete mutation methods before
consuming a mutation permit, and fails not-attempted. There is no provisioning
entrypoint, and the legacy suite remains disabled. All verification used injected
HTTP responses or fake node:http emitters; no real HTTP or Docker socket request,
image operation, secret read/generation or MongoDB connection was performed.
Real Engine JSON compatibility, socket trust, UID/secret readability, enforced
exclusive creator access and actual network isolation remain separately authorized
runtime audit gates. Metadata configuration checks do not prove connectivity or
absence of host routes.

## M03.3C.2B.7 normalization hardening

Healthcheck metadata is no longer omitted. normalizeContainer preserves the actual
container declaration; normalizeImage preserves the healthcheck declaration from
verified image Config. Config.Healthcheck absent/null on a container means image
proof is REQUIRED, not that healthchecks are disabled. Missing/null healthcheck on
the authoritative image Config proves no image-defined healthcheck. Present but
empty/inheritable image Test is ambiguous and fails closed when needed for effective
resolution; no parent-image behavior is guessed. Explicit container Test=["NONE"]
disables even an executable image healthcheck. CMD/CMD-SHELL are represented but
NEVER accepted as effective healthchecks for either runner or MongoDB. No MongoDB
exception or new probe command is approved. Missing verified image evidence,
malformed Test/fields and invalid timing reject. Duration zero means inherit;
nonzero durations must be >=1ms (1,000,000 ns), matching API 1.52 HealthConfig.
Reference: https://docs.docker.com/reference/api/engine/version/v1.52.yaml

The approved normalized output records details.healthcheck (declaration) and
 details.effectiveHealthcheck (state/source/test). Effective states may only be
none or disabled. Adapter detail validation independently recomputes resolution
and requires matching effective evidence before recording verified identity. Image
healthcheck metadata may contain executable declarations, but it does not grant
permission to execute them. Raw commands/healthcheck logs never enter diagnostics.

Complete inventory now rejects duplicate IDs AND names within each resource type,
even identical rows, before creating an ID-to-container map. Container names must
have the Engine's canonical single leading slash; conflicting rows are never
silently deduplicated. Network identity is its ID/name; named-volume identity is
its exact name (Docker supplies no independent volume UUID). Canonical consumers
include actual ID/name and run/project/kind labels. Volume references resolve only
through that validated map and exact run ownership labels. Unknown, conflicting or
foreign consumers reject the entire inspection. Empty valid inventory can describe
no current references but is not an ownership/freshness proof. Multi-request reads
remain non-atomic; exclusive creator enforcement is still required.

Daemon SecurityOptions now accepts exact name=no-new-privileges in addition to the
previous explicit forms. No arbitrary prefix/suffix or unknown marker is accepted.
This daemon marker does NOT substitute for required container SecurityOpt or prove
runtime privilege isolation. No controller, lease, lock, lifecycle, manifest,
secret mapping or concrete mutation transport behavior is changed by this patch.


## M03.3C.2B.9 image binding and MountPoint validation

Container inspection keeps Config.Image (the immutable repository reference)
separate from Image (the local content ID). Pinned image inspection validates its
reference, actual Id and platform independently. Both container profile validation
and adapter detail validation require canonical container Image == inspected image
Id, and the matching repository digest, BEFORE reading healthcheck defaults or
assigning effectiveHealthcheck. Config.Image alone is never image identity proof.
The public container inspector therefore rejects contradictory evidence without
relying on the adapter's later sameSpec comparison. This applies to mongo and
runner (the existing public kind names); volumes use data/config, not a new API.

A shared MountPoint validator now covers complete container inventory, effective
container inspection and volume reference extraction. API 1.52 defines bind,
volume, tmpfs, npipe, cluster and image. The approved Linux test profile accepts
only bind/volume/tmpfs; other defined types and unknown types reject the entire
inspection. This is a narrower security profile, not a claim that other types are
invalid Docker API values. All mount rows require a canonical absolute Linux
Destination, boolean RW, supported Mode/Propagation and recognized MountPoint
fields. Duplicate destinations and contradictory read/write declarations reject.
Bind Source must be an absolute canonical path. Volume Name, Source and Driver are
required; local-driver source paths must identify the named volume. Volume
identities must agree across all containers and with the inspected volume's
mountpoint/driver. Repeated consistent use at distinct targets is valid and yields
one consumer ID. Non-volume Name/Driver cannot masquerade as volume identity;
tmpfs Source must be empty/omitted and its writable configuration must match the
existing runner profile. Missing/incomplete mount evidence is an error, never an
empty references result. Unsupported response shapes may block a live Engine
until separately reviewed; no fallback or schema guessing is introduced.

Fixtures now carry actual MountPoint identity fields rather than only Type/Name.
The effective-healthcheck test also mutates state/source/test values independently,
checks missing evidence, and preserves the legitimate positive case. These changes
do not make multi-request inventory atomic or alter controller capabilities,
mutation contracts, locks, manifests, financial contracts or runtime approvals.
Reference: https://github.com/moby/moby/blob/master/api/docs/v1.52.yaml


## M03.3C.2B.11 actual MongoDB mount integrity

Concrete container DTOs now retain `details.mountPoints`, a detached copy of every
actual Engine MountPoint, including Type/Name/Driver/Source/Destination/RW/Mode/
Propagation when present. The legacy `spec.mounts[].source` remains a LOGICAL volume
name (or bind source) for the existing create-spec contract; it is not an actual
volume source path. Full actual Source and Driver are retained, not replaced by
expected values. Detail validation re-projects actual MountPoints and rejects any
disagreement with that logical summary before the adapter can record a receipt.

Public MongoDB inspection reads both exact data/config volumes through the same
read-only transport. Each volume inspection validates its actual identity, local
driver, empty options, dedicated run/project/kind labels and complete consumer
inventory. The container's actual volume Name/Driver/Source are bound to those
independent volume DTOs by exact identity, approved local driver, and exact Source
== inspected Volume.Mountpoint. A matching suffix alone is NOT this binding.
MountPoints and complete `details.volumeInspections` remain in the returned DTO and
receipt verification hash. Missing evidence, a plugin driver, another volume, or a
different source path blocks the entire MongoDB inspection. No mapping is invented
between a macOS host path and daemon-internal Linux volume paths: both compared
paths come from the same configured Engine. Incompatible actual shapes fail closed.

Actual daemon observations are checked around every read. Resource details carry
the observed daemon ID; all retained volume proofs must agree with the container's
observed daemon and the adapter's configured daemon. The adapter repeats mount,
source, driver, label and daemon proof checks; volume references must be from the
current container or previously verified container IDs. This does not turn multiple
HTTP requests into an atomic snapshot. Exclusive creator enforcement and separate
runtime verification remain mandatory.

Destination uniqueness uses one shared POSIX lexical identity: trailing slash,
internal repeated separators and `.` aliases normalize before duplicate detection.
Non-absolute paths, leading `//`, backslashes, control characters and any `..`
component are unsupported and rejected. The raw Destination is preserved; standalone
aliases do not broaden the exact MongoDB/runner mount destination profile. Lexical
canonicalization does not resolve filesystem symlinks or prove filesystem identity.
Source fields retain strict source syntax and exact volume binding independently.

Source-conflict regressions now use two individually valid-looking sources, then
assert identity-map conflict detection separately from malformed-source rejection.
Tests also drive public MongoDB/volume/inventory paths and the actual adapter receipt
validation using memory-only dependencies. No controller capability, one-shot
mutation permit, lifecycle, lock, manifest, secret or financial contract is changed.
Reference: https://github.com/moby/moby/blob/master/api/docs/v1.52.yaml

## M03.3C.2B.13 controlled CREATE transport — source only

`engine-create.mjs` exports only `createControlledDockerAdapter({runId, approval,
engine})`. Construction performs zero I/O and returns the existing frozen
inventory/createFresh adapter interface. The concrete POST transport, request
builders, cached observations and mutator functions are closure-private. There is
no raw transport getter, generic HTTP executor, standalone mutation API or CLI.
The ONLY caller of the private mutators is the audited adapter, synchronously
after consumeAdapterMutation. Forged, inventory, consumed, stale, wrong-resource
and wrong-controller leases are handled by the SAME existing controller/adapter
checks. There is no second capability authority or lock/manifest implementation.
Injected HTTP functions are trusted test seams, not a JavaScript security sandbox.

Supported POST endpoints (API 1.52 only):
- /v1.52/networks/create
- /v1.52/volumes/create
- /v1.52/containers/create?name=<exact-run-name>&platform=linux%2F<approved-arch>

Bodies are built from fixed profiles, names(UUID), copied approval pins and actual
normalized image/dependency observations. The arbitrary spec argument of an
injected adapter transport is NOT used as request input. Image Env/Entrypoint are
verified pinned-image defaults, Healthcheck is explicitly NONE, and all named
volume declarations from image Config.Volumes must be covered by already verified
MongoDB mounts. Runner images may declare no volumes. No image acquisition is
attempted; a missing image remains an error. Bind Mounts use the API's non-creating
bind-source semantics; no CreateMountpoint option is enabled. Required data/config
volumes and network are re-inspected before the adapter's final authority/lock
check. A missing, replaced, relabeled or changed prerequisite blocks container
creation. All authorized creators must still obey the exclusive host-wide lock.

POST uses the explicit canonical local socket, fixed method/paths, no redirects or
fallback, no agent reuse, Connection: close, bounded headers, 64KiB request bodies,
bounded responses (same configured max as GET), abort and total request timeout.
No raw Engine errors, request bodies, Env or secrets enter reported errors. Only
201 plus a canonical expected resource identity is a candidate receipt; warnings,
malformed JSON, truncated/oversized/encoded responses and unexpected statuses fail.
After POST, actual read-only security inspection and complete inventory comparison
must show exactly the expected new resource and no other catalog change. Unexpected
anonymous volumes or other resources cause an uncertain preserved outcome. Existing
resources are never adopted and the old shared deployment is never used.

HTTP 201 is NOT freshness proof for a named volume: initial exact absence, complete
inventory, lock/dispatch checks, approved exclusive creator access and actual
post-inspection remain mandatory. Volume names have no immutable independent UUID;
non-cooperating privileged Docker administrators can invalidate the trust model.
Multi-request inspection remains non-atomic. No runtime isolation claim is made.

Existing diagnostic semantics are preserved. Rejection before permit consumption
is not-attempted (or a known collision); once consumption/invocation occurs, a
connection error, timeout before/after possible transmission, non-201, malformed
receipt, inspection/lock loss or catalog discrepancy is conservatively uncertain.
The code does not infer transmission or successful creation from req.end or HTTP
status alone. A candidate response becomes verified only after the adapter's
checks. Manifest ambiguity stops subsequent creates and remains UNRESOLVED. No
retry, start, exec, deletion, resource adoption or teardown follows any failure.

Concrete receipts additionally persist verified labels and container image
{id,reference} in evidence. contracts.mjs validates these optional additive fields;
legacy memory-only receipts remain compatible. Run UUID, resource kind/name/ID,
daemon ID, actual createdAt, verificationHash and lifecycle sequence continue through
ONLY the existing controller and atomic manifest protocol. Raw mount paths/Env are
hashed as part of verification, not persisted in diagnostic metadata.

All tests use injected GET responses and fake node:http event emitters, plus memory
stores/locks. No Docker CLI/socket, image operation, MongoDB connection, provisioning,
secret generation or integration execution was performed. Independent create-
transport audit is required before any separately authorized runtime gate review.
References: https://github.com/moby/moby/blob/master/api/docs/v1.52.yaml

## B.21 read-only evidence boundary

The separate `engine-evidence.mjs` collector binds in-process evidence origin with
private object identities, one-shot sessions and socket/daemon continuity checks.
Synthetic fixture evidence cannot enter trusted preflight consumption. Its reports
are never adapter approval or controller dispatch capabilities, and all creation,
start, bootstrap and run flags remain false. No controller, lease, lock, manifest
or concrete create protocol is changed. This is source-only foundation; real Engine
collection and runtime compatibility verification require separate authorization.

B.23 adds terminal generation checks and synchronous evidence publication commits,
plus one private immutable trusted-preflight configuration snapshot. These changes
do not mint dispatch leases or change controller/create/lock/manifest protocols.
All four runtime authorization flags remain false, including verified metadata.
