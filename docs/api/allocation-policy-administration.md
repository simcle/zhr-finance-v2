# Allocation policy administration HTTP startup

M03.4C exposes ADMIN-only policy version creation and activation, alongside
M03.4B context and preview. Every POST requires the configured exact Origin.
Command requestId is supplied by the caller and is distinct from HTTP correlation
requestId. The response is a historical operation receipt, including on replay;
it does not assert the currently active policy. Preview is read-only and does
not reserve a later mutation.

## Operational prerequisite

Before deploying mutation routes, explicitly provision the existing
`AllocationAdminRequestRepository.ensureIndexes()` unique actorId/requestId index
using the approved database administration workflow. Existing allocation and
policy repository initialization/index prerequisites must already be satisfied.
Do not invoke policy initialization as an index-only repair: it also initializes
state. No migration, backfill, index repair or provisioning command is executed
by this HTTP implementation.

Startup uses a separate MongoClient with the existing M03.3 bounded transport
requirements. The route onReady hook validates the request index with the
existing assertReady() method through the existing deadline collection facade.
A missing, sparse, partial, non-unique or expiring request ledger fails startup
before listening. The service also rechecks readiness on each execute; neither
startup validation nor requests create indexes. Reads and preview never perform
index provisioning. The dedicated client is closed on graceful shutdown and
startup failure. Existing financial transport settings remain unchanged.

Create returns 201 for initial success and replay; activation returns 200,
including a no-op. The adapter never retries HTTP mutations, reads back current
state to embellish a receipt, or substitutes a fresh command identity after an
unknown outcome. Reconciliation must retain the original command requestId.

Verification in M03.4C is source-only; no live database provisioning or mutation
is authorized by the implementation task.

## Metadata and structural compatibility — ZHR-FIN-BUG-001

Hierarchy revision identifies structural changes relevant to policy compatibility,
not label edits. Metadata updates keep the shared transactional fence and node CAS;
actual name/description changes increment node version and record their audit only.
Creation continues incrementing hierarchy revision and invalidates older active
policy revisions. Cash In's activeHierarchyRevision check remains unchanged.

Activation and CURRENT policy reads share a pure structural comparison. Both
snapshots are domain-validated; IDs, parents, node kinds, active eligibility,
complete coverage and basis points must remain compatible. Historical entry names
remain valid required metadata, but need not equal current hierarchy labels.
Snapshots are never rewritten; the Active Policy tree retains historical labels,
while the hierarchy shows current labels. Revision alone is not a label-cache token.

The fix does not repair an already STALE production policy. An administrator must
refresh and verify the original snapshot IDs/shares against today's hierarchy,
preview, create a new immutable version, then explicitly review and activate it
using fresh existing CAS preconditions. A different structure/eligibility must be
resolved explicitly; do not silently replace shares. Same-active-version activation
still rejects a stale hierarchy revision. Never modify revision counters directly,
backfill snapshots or replay an uncertain financial request with a new identity.

### Regression execution

The BUG001 MongoDB suite is explicit (not part of default `npm test`):
`apps/api/integration/allocation-metadata-policy.integration.mjs`. It requires the
existing owner-only pinned test configuration and test credential files under
`infra/m033b/.local`, the exact test replica set on port 27019, authenticated test
identity, and live process fingerprint verification before any fixture write.
Localhost alone is not accepted. It refuses application database/URI overrides,
existing database names and existing local reservations. It creates synthetic data
only in one fresh `zhr_bug001_test_<32hex>` namespace and retains fixtures; no
production connection, deployment, automatic database adoption or drop is present.

From the repository root, choose a fresh random name and run:

```sh
NODE_ENV=test ZHR_BUG001_TEST_DATABASE=zhr_bug001_test_<fresh32hex> ZHR_BUG001_WRITE_APPROVAL=zhr_bug001_test_<fresh32hex> node --test apps/api/integration/allocation-metadata-policy.integration.mjs
```

Replace both `<fresh32hex>` tokens with the same freshly generated 32 hexadecimal
characters (the angle brackets are placeholders, not shell input). Missing private
configuration or failed live fingerprint verification stops before fixture writes.
Do not substitute a production URI or run legacy localhost-only suites through a
production tunnel. Those legacy suites require a separately verified isolated
scope; their scenario updates alone do not establish executed MongoDB acceptance.

The concurrent scenario preserves existing bounded retry behavior: an
ADMIN_OUTCOME_UNKNOWN is reconciled by explicit retry of the exact original
requestId/intent after contenders settle. It does not require or introduce
unbounded production retries. The suite checks one committed metadata effect and
one receipt per intent, immutable snapshots, and real synthetic Cash In before and
after rename (Rp101 apportioned 34/33/34; three postings conserve Rp303).

BUG001 verification on 2026-12-03 (Asia/Jakarta), baseline
`ec0dda43158c4eedc79e8132d281f0e6a3017800`: focused backend/API 514 PASS,
frontend 1,736 PASS (1,735 Node + 1 mounted DOM), workspace 4,670 PASS
(API 2,913 + frontend 1,736 + contracts 21), isolated MongoDB 31 PASS
(30 scenarios plus the parent suite). All final failures/skips/cancellations are
zero; suites overlap. API/web/contracts builds and changed JS/MJS syntax pass.
Vite retains the pre-existing >500 kB warning (application chunk 522.61 kB).

The final successful isolated command used
`ZHR_BUG001_TEST_DATABASE=zhr_bug001_test_f4be4ae89d3442cabde60c66a5784ccb`
and the identical `ZHR_BUG001_WRITE_APPROVAL`, with `NODE_ENV=test` and the file
above. That namespace is retained and must not be reused. The first sandboxed
attempt was blocked before connection; an earlier isolated concurrent probe
incorrectly required every bounded admin retry to succeed immediately. Its
fixtures were retained; the corrected probe checks explicit original-intent
reconciliation and uniqueness, without production retry changes. The legacy
27018 suites and the fixed 22-database admin harness were not executed or
reprovisioned; relevant obsolete assertions were revised and syntax checked.
No production data, snapshots, posting service, ledger/guard, transaction runner,
canonical hash or public DTO implementation was changed. Existing stale production
state remains stale pending a separately approved application-level recovery.
