# M03.3 per-run infrastructure — M1–M2 SOURCE ONLY

Read-only and controlled CREATE source modules now exist (see ADAPTER.md); no
executable provisioning/launch command or runtime authorization is shipped here.
Do not execute Compose up/build, bootstrap, or the integration suite. The runner
image deliberately exits 1. The old shared-deployment launcher/harness are retired.
Existing infra/m033b/.local, its MongoDB/relay and development remain untouched.

## Trust and exclusive creation

One trusted host controller principal owns the Docker API and all new private
run directories. All authorized controllers must use the SAME absolute lock
/private/tmp/zhr-m033b-per-run-controller.lock (macOS host-wide, not per-user
os.tmpdir). Atomic mkdir rejects competing controllers. No stale lock recovery.
Only the owner's unchanged empty local lock is released; Docker resources are
never deleted. Docker/host administrators remain trusted and can override this
boundary. A lock is not protection against non-cooperating Docker administrators.

createRun takes injected store/Docker adapters for source-only testing. A future
runtime adapter MUST inventory all exact names AND project labels under the lock,
reject any existing resource even with matching labels, and create only fresh
resources. Compose up is not a fresh-create proof. Volume create is idempotent:
exclusive trusted creator access and initial absence are mandatory. Never invent
IDs or treat inspect output as a successful create receipt. Volume identity uses
its actual returned name; future evidence must also bind daemon, creation metadata
and mount destinations. Network/container IDs must be actual 64-hex create results.
No adapter is authorized for runtime until M3 validates those semantics.

Manifest snapshots are wx/0600, flushed to disk, in newly reserved 0700 directories.
Recorded identities are append-only; changed names/IDs, duplicate UUID, missing
history and illegal state transitions reject. No credentials/tokens/raw causes
are recorded. RESERVED -> CREATED -> BOOTSTRAPPED -> PINNED -> PREFLIGHT_PASS ->
EXECUTING -> PASSED/FAILED; uncertainty -> UNRESOLVED. No deletion transition.
Only creation is orchestrated in M1–M2. Later lifecycle evidence gates are not
implemented; advance is a pure schema transition, NOT runtime authorization.
Partial/ambiguous creation preserves known receipts and attempts an UNRESOLVED
snapshot. If persistence fails, report unresolved separately; never provision,
retry creation, release ownership to another run, or automatically clean resources.

## Network, image and credentials

compose.yaml is a strict-variable REVIEW TEMPLATE. All names must equal names(UUID),
with one internal-only bridge, IPv6 disabled, gateway_mode_ipv4=isolated and no
masquerading. No host ports or relay. Driver connects to mongodb:27017. Docker
Engine >=28 supports isolated gateway mode; the prepared environment used 29.1.3.
M3 must validate actual Docker Desktop behavior and prove no host/protected-network
reachability before execution. No host gateway aliases, Docker socket or dev mounts.
Runner non-root/read-only/cap-drop/no-new-privileges; no image build/pull here.
runner.Dockerfile builds existing locked npm dependencies, no runtime downloads.
Image digest verification and runner entrypoint remain future work.

credentialContract declares only names/modes; it generates NOTHING. Future secrets
must be separately generated per UUID, private directory 0700/files 0600, ignored,
no credentials in args/environment/logs/labels. Only MongoDB receives bootstrap
password and key; only runner receives runner password. Replica/user bootstrap
is explicit future work, never performed by startup. The entrypoint only copies
the key into MongoDB-owned private tmpfs and starts authenticated mongod.
runnerRole grants exact 22 scenario databases and metadata listDatabases only.
No dropDatabase, remove, user/role administration or cross-database writes. M3 must
validate grants against real driver commands, including connectionStatus/hello.
Existing broad shared-deployment roles are not reused.

## Ownership and retention

MongoDB 8 createCollection may succeed for an existing collection with identical
options. Such success is not an ownership claim. Fresh controlled deployment is
the authority; a marker alone is never authority. No shared-deployment claim path
remains executable. M3 must implement fresh scenario inventory and immutable
collection UUID evidence and refuse unexpected namespaces before provisioning.

No automatic database drop, Docker down, volume removal or ownership registry
removal exists in this lifecycle. Successful, failed, timed-out and ambiguous runs
all retain their resources. Foreign writes invalidate execution; no deletion is
attempted. Exclusive deployment access is necessary; labels/UUID randomness cannot
replace it. Cleanup TOCTOU is avoided by having no destructive execution cleanup.
Teardown is out of scope and needs exact inventory, identity checks and separate
operator authorization. Crash/uncertainty preserves private manifests for manual
investigation; never adopt or overwrite partial runs.

Finalization closes sessions/clients or reads verification only. The helper reports
both scenario and finalization failures via sanitized AggregateError entries with
no raw error cause or secret text. Failure is never reported as success.

## Verification boundaries

Unit tests use in-memory Docker/store adapters or temporary local filesystem files.
They do not invoke Docker/MongoDB. Generic npm test selects *.test.js, not the
explicit .integration.mjs suite. Legacy launcher exits before imports/connection;
the legacy harness throws before mutation. All 22 scenario assertions remain in
place, but execution is deliberately blocked until M3 runtime adapter, topology,
credentials, identity pinning and independent review are complete.

## M03.3C.2A.5 hardening and recovery contract

Transition arrays as well as the transition object are frozen. Scenario results
use an explicit failed boolean, so throwing undefined/null/false/0/empty string
cannot become success. Diagnostics retain only approved codes, phase, scenario
s01–s22 and assertion category. Raw messages, causes and driver payloads are not
retained. Scenario and finalization failures remain separate AggregateError entries.

Manifest publication now uses a new same-directory wx/0600 temporary file, complete
write, file fsync, close, atomic hard link to a new final name, and directory fsync.
No rename replacement is used. The original temporary hard link is deliberately
retained even on success: no automatic removal or repair. Subsequent snapshots
verify both links, exact inode identities and complete contents of prior records.
Sequence advances only after directory sync/close succeeds. A writer becomes
permanently poisoned on any error and never retries, repairs or resumes publication.
The controller stops all subsequent external creation on persistence uncertainty;
it does not attempt another snapshot after a failed publication or claim durable
UNRESOLVED status when persistence failed. Partial create evidence may exist only
in the external runtime; manual investigation is mandatory.

Failure before temporary creation leaves no new artifact; during write/flush it may
leave an incomplete private temporary file. Failure before link leaves that file.
Failure during link may or may not have published a complete final snapshot.
Failure after link but before/during directory sync or close is ambiguous, even if
the final file can be read. After confirmed directory sync/close the writer commits
its process-local sequence. Unsupported hard links or directory fsync fail closed.
A process crash at any boundary cannot authorize automatic retry or adoption.
inspectHistory only reads and validates pairs/history; it ALWAYS requires operator
review and never proves that another process completed fsync. Unexpected artifacts,
gaps, corrupt snapshots and conflicts reject inspection. No recovery mutation is
provided. Flush behavior is validated in isolated temporary directories on this
host; power-loss guarantees remain dependent on the filesystem/storage platform.

The lock holds an open directory descriptor and validates inode/device/owner/mode
and non-symlink type before every store/external operation and after each create
result. The adapter is given assertLock and MUST recheck before every underlying
Docker side effect in its future implementation. There is no runtime adapter in
M1–M2, so its compliance is not yet proven. Removed/replaced locks stop creation;
release never deliberately removes a mismatching replacement. The local rmdir
release still has a check/use window: filesystem checks cannot defeat same-UID
non-cooperating processes or trusted Docker/host administrators. All legitimate
controllers must use the fixed machine-global path and trusted principal. Test
locks use isolated temporary paths only. No stale-lock takeover or automatic resume.

## M03.3C.2B.1 adapter foundation

See ADAPTER.md for the controller-capability integration, injected normalized
transport, immutable image/UID gates, volume freshness trust boundary and receipt
evidence. No concrete Docker transport or provisioning CLI is implemented. Runtime
remains blocked pending independent adapter audit and separately approved evidence.
