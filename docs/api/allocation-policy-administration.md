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
