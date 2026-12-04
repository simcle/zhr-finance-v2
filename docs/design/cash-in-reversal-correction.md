# Cash In reversal and correction — TR-02

Status: approved business direction, domain implementation only. TR-03 requires
separate approval. Baseline: `main`, `a90cb885d9ddb11f46d2cac51a299b214a96fd70`.
This document specifies future persistence/API/reporting behavior; none of those
writers, routes, indexes, readers or UI changes are enabled by TR-02.

## Business contract

- Original POSTED transactions and all ledger rows remain immutable. No direct
  edits, deletes, VOIDED status updates, backfills or snapshot rewrites.
- Only POSTED CASH_IN is eligible. CASH_IN_REVERSAL cannot itself be revised.
- Full reversal compensates the entire original credit. Correction changes only
  amount, atomically creating a reversal and a replacement CASH_IN. A corrected
  amount of zero uses reversal; the same amount is a validation error.
- A source has at most one direct successful compensation, across actors and
  operation kinds. A replacement is eligible as a new source; each chain edge
  remains immutable and each predecessor retains its own resolved state.
- Execution and preview are ADMIN-only. Existing normal posting/read permissions
  remain unchanged. Authentication, active session and exact Origin checks apply.
- Reason is trimmed, 1–500 characters. Corrected amount is a positive safe integer
  Number in Rupiah. No decimal strings, rounding or negative-value coercion.
- Preview does not reserve balances or authorize a later commit. Revalidate every
  input and relation in the eventual write transaction.
- All affected physical accounts, LEAFs and referenced ancestor GROUPs must be
  real, structurally valid and ACTIVE. INACTIVE/ARCHIVED blocks; no guard bypass.
- Reversal debits use persisted original ledger credits. The historical snapshot
  is validated and its original distribution checked against those credits, but
  it does not replace them as the source of debit amounts.
- Replacement copies account, origin, business date, description and immutable
  policy ID/version from the source. The existing hierarchical largest-remainder
  algorithm distributes the new amount using that exact historical snapshot.
  Never use current policy, recalculate proportions from rounded original credits,
  or require that historical policy be CURRENT/compatible with current revision.
- Current owner metadata/ancestor validity is still required. Renames are safe;
  added current nodes are not new recipients of the historical policy. Every
  positive affected owner is validated. Zero-to-positive recipients are included.
- Credit-first correction is mandatory. Every intermediate/final balance and
  guard counter must remain valid. Intermediate overflow rejects conservatively,
  even when the eventual net adjustment would fit.

## Existing contracts reused and deliberately unchanged

| Source | Reuse / constraint |
| --- | --- |
| `packages/contracts/src/constants.js` | Four existing public types remain unchanged in TR-02. New type is a local planner constant only. |
| `packages/contracts/src/money.js` | Positive safe integer Rupiah validation. |
| `apps/api/src/modules/balances/balance-domain.js` | Non-negative checked transitions and version/sequence overflow. |
| `apps/api/src/modules/ledger/ledger-domain.js` | Validate original physical ledger shape and balance transition. |
| `apps/api/src/modules/allocations/allocation-balance-domain.js` | Validate persisted original CASH_IN credits and sequences. Existing validators still reject reversal. |
| `apps/api/src/modules/allocations/allocation-policy-domain.js` | Snapshot structure, sibling bps, cycles/coverage and existing BigInt rounding. |
| `apps/api/src/modules/transactions/cash-in-posting-domain.js` | Ordinary Cash In request contract is unchanged. |
| `apps/api/src/modules/transactions/cash-in-posting-service.js` | Ordinary Cash In active-hierarchy revision check, transaction, retry and replay unchanged. Do not invoke this service as a child correction writer. |
| `apps/api/src/modules/transactions/financial-transaction-repository.js` | Existing immutable inserts, actor/key uniqueness and original intent hashing unchanged. |

## Immutable transaction model for TR-03

No relationship collection or new revision counter is needed. IDs below are BSON
ObjectIds in storage and full hex strings in public DTOs.

| Record | Required identity / relationship fields |
| --- | --- |
| Original O | Existing CASH_IN fields; remains POSTED; never add a mutable resolution flag. |
| Reversal R | New `_id`, transactionNo, type CASH_IN_REVERSAL, status POSTED, original accountId, positive original amount, original policyId/policyVersion, original origin, `reversesTransactionId: O._id`, operation REVERSE_CASH_IN or CORRECT_CASH_IN, reason, postedBy, postedAt, transactionAt, idempotencyKey, requestHash. |
| Replacement P | Existing CASH_IN fields with new ID/number, new positive amount, original account/origin/description/transactionAt/policyId/policyVersion, `correctionTransactionId: R._id`, server postedBy/postedAt, internal idempotencyKey/requestHash. |

For CORRECT_CASH_IN only, R also has `replacementTransactionId: P._id`.
A full reversal must not have that field. R is the durable operation receipt,
reason/audit record and unique compensation claim. Original descriptions are not
repurposed to store reasons. Store a reason once on R, not on the original.

Derived read state for any CASH_IN source:

- NONE: no R referencing its ID.
- REVERSED: one valid full-reversal R.
- CORRECTED: one valid correction R with reciprocal P.

Invalid/duplicate references are data errors, not NONE. Derived state is not
transaction status and must not cause the original row to disappear from reports.
The planner's `plannedResolutionState` is a prediction, not a committed receipt.

Validate R→O, R→P and P→R reciprocally. O, R, P must be distinct; amount, actor,
operation, account, origin, description, policy reference and timestamp contracts
must agree. New IDs are allocated once outside transaction retry callbacks.
A new child can point only to its new R, never an arbitrary existing record.
Validate complete root-to-source ancestry with distinct IDs before allowing a
replacement to become a new source. A root has no correctionTransactionId.
Reject cycles, incomplete ancestry, multiple children, mismatched original debit
and malformed records. Full ancestry reads must be bounded/deadline-controlled;
exceeding a bound is an error, never permission to silently truncate validation.

The pure planner checks arithmetic and ancestry supplied to it. It does not prove
that a database adapter loaded every row or that a concurrent request is absent.
TR-03 must enforce completeness, persisted record invariants and unique claims.

### Later index / storage constraints (specification only)

Retain all existing transactionNo, actor/idempotencyKey and ledger owner/sequence
and transactionId/entryNo unique indexes.

1. Unique partial `{ reversesTransactionId: 1 }`, applying to documents where the
   field is an ObjectId. This protects against double reversal/correction by
   different actors and distinct idempotency keys.
2. Unique partial `{ correctionTransactionId: 1 }` for ObjectId values. One
   replacement per R. No null sentinel fields on unrelated records.
3. Validate missing, wrong-type or unexpected relationship fields in the writer
   and readers; a partial index alone cannot reject malformed relationships.
4. Reciprocal references and identical posting timestamps are enforced in one
   primary transaction with readConcern snapshot and majority writeConcern.
   A uniqueness race aborts all documents, ledger and guard changes.

Root R uses the client operation key under the existing actor/key uniqueness.
P uses a distinct server UUID generated once per operation, retained across
transaction retries. New operation hashing covers kind, original ID, normalized
reason and corrected amount (correction only); route path and kind cannot alias.
Do not change canonical hashes or replay identity of existing posting commands.
P has its own stable canonical Cash In hash; R binds the complete operation intent.
A retry resolves R by actor/key and compares its hash before eligibility checks,
returning the committed pair even though O is now compensated. Different payload
with same key is IDEMPOTENCY_CONFLICT. Unknown commit outcome requires same-key
lookup/recovery; missing lookup alone is not proof of rollback. No automatic new-key
posting retry or partial successful receipt.

## Pure planner contract

Module: `apps/api/src/modules/transactions/cash-in-revision-domain.js`.
Exports `normalizeCashInRevisionCommand`, `planCashInRevision`, local operation/type
constants and `CashInRevisionError`. No Mongo client/session, clock, randomness,
I/O, actor authorization, hashing or persistence. ObjectId is used only for local
identity validation/copying. Nothing imports this module into production routes.

Input:

- command: operation, mandatory reason, correctedAmount only for correction.
- original: persisted POSTED CASH_IN document (including actor/dates/policy).
- policy: exact referenced immutable snapshot, not the active policy pointer.
- physicalMovements: complete original physical ledger array, exactly one credit,
  entryNo 1, same owner/transaction/amount and valid non-negative transition.
- allocationMovements: complete original allocation ledger array, one positive
  CASH_IN/IN row per historically positive LEAF, exact canonical entry numbering,
  unique owners and entryNo, valid sequences and before/after transitions.
- account, physicalGuard: authoritative current account and guard. An original
  persisted credit requires a guard; missing is corruption, not a reconstructed
  balance. Version cannot precede original ledger sequence; if equal, balance
  must match its after-value.
- allocationNodes: current affected LEAF metadata plus all referenced ancestors.
  Distinct IDs; GROUP parents; no cycles/unsupported root LEAF. No comparison of
  current names or policy compatibility. Other unrelated current branches need
  not be eligible for this historical operation.
- allocationGuards: current guard rows. Reject duplicates/invalid amounts/counters.
  Original positive credit owners require an existing guard; a historical zero
  LEAF becoming positive can have no guard (zero/sequence zero, as existing rules).
- lineage: ordered `{ original, reversal }` ancestor pairs, from root to immediate
  predecessor. Empty only for an ordinary root Cash In.
- compensation: explicitly null only when the trusted reader found no existing
  direct claim. Any observed claim blocks planning; undefined is invalid evidence.

Output: copied original ID, normalized command, plannedResolutionState, reversal
amount and persisted-owner debit descriptors, optional replacement distribution
and retained fields, and per-owner impact/ordered steps. It creates no transaction
records. Ledger transaction IDs, actor, timestamps, keys and audit records belong
in the later writer. Steps include before/after, direction, amount and guard
counter transitions. Allocation step version fields represent its sequence
counter, not a new allocation node version.

Sums, differences and checked conversions use BigInt; distribution calls the
existing BigInt multiplication/remainder algorithm. Safe individual amounts are
passed to existing checked balance-transition arithmetic. No combined physical +
allocation money total is produced. Reversal and replacement sum independently
within each owner system. All zero ledger amounts are omitted. Output is stable
under input ordering and does not mutate original documents, snapshots or IDs.

Execution ordering specification: all replacement credits (physical + LEAFs),
then all reversal debits, all inside ONE transaction. Apply each guard movement
and immediately append its matching ledger before touching that owner again:
allocation append verifies the then-current guard after-value/sequence. A failure
rolls back everything; credit-first does not expose intermediate funds externally.
Preview has the same arithmetic order but no guard/fence updates.

Example: O=Rp100m, P=Rp90m, physical current Rp30m => 30+90=120, then 120−100=20.
For original LEAFs 60/40 and replacement 54/36, current LEAFs 3/27 still fail:
3+54−60 is negative. A positive physical aggregate cannot override this failure.
If intermediate credit exceeds MAX_SAFE_INTEGER, reject even if final net fits.

Not a full-history reconciliation engine: validating current guard counters and
original rows does not establish every unrelated historical ledger invariant.
The trusted reader must reject duplicate guards, incomplete fetches and corrupt
relationships rather than supplying a convenient partial input.

## Future API contracts — not implemented in TR-02

All four routes: authenticated ADMIN, exact Origin, Cache-Control no-store,
strict body allowlist, original ID as validated 24-hex route parameter.

| POST route | JSON body |
| --- | --- |
| `/api/v1/transactions/:id/reversal/preview` | `{ "reason": "Duplicate receipt" }` |
| `/api/v1/transactions/:id/reversal` | `{ "reason": "Duplicate receipt", "idempotencyKey": "UUID-v4" }` |
| `/api/v1/transactions/:id/correction/preview` | `{ "reason": "Amount mistyped", "correctedAmount": 90000000 }` |
| `/api/v1/transactions/:id/correction` | Same correction fields plus `idempotencyKey: UUID-v4`. |

No actor, balances, policy, distribution, account, dates or replacement IDs accepted
from the client. Route defines operation, not a user-controlled posting type.

Successful preview HTTP 200, existing `{ data: ... }` envelope:

```json
{
  "data": {
    "operation": "CORRECT_CASH_IN",
    "originalTransactionId": "000000000000000000000001",
    "reason": "Amount mistyped",
    "originalAmount": 100000000,
    "correctedAmount": 90000000,
    "netChange": -10000000,
    "policyId": "000000000000000000000004",
    "policyVersion": 1,
    "snapshotAt": "2026-12-03T03:00:00.000Z",
    "accountImpact": {
      "accountId": "000000000000000000000002",
      "balanceBefore": 30000000,
      "replacementCredit": 90000000,
      "reversalDebit": 100000000,
      "balanceAfter": 20000000
    },
    "allocationImpacts": [
      { "allocationId": "000000000000000000000006", "balanceBefore": 18000000, "replacementCredit": 54000000, "reversalDebit": 60000000, "balanceAfter": 12000000 },
      { "allocationId": "000000000000000000000007", "balanceBefore": 12000000, "replacementCredit": 36000000, "reversalDebit": 40000000, "balanceAfter": 8000000 }
    ],
    "canCommit": true
  }
}
```

Full reversal preview has correctedAmount null and replacementCredit zero. Impacts
include only positive old/new owners. No requestHash, idempotency keys, guard/node
versions, private metadata or database errors in any public DTO.

Successful commit/replay HTTP 200 `{ data: { operation, originalTransactionId,
reversalTransactionId, replacementTransactionId, originalAmount, correctedAmount,
netChange, reason, postedBy, postedAt, resolutionState, replayed } }`. Replacement
ID/amount are null for reversal. Public IDs/dates are strings, money safe integers,
replayed boolean. postedBy exposes only authenticated actor ID, no user private
metadata. ResolutionState is REVERSED/CORRECTED. Receipt amounts/links/reason derive
from the committed operation; do not return mutable current balances on replay.
Transaction Detail retains responsibility for full transaction read data.

Errors use existing `{ error: { code, message } }` envelope and sanitized messages:

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | VALIDATION_ERROR | Invalid ID/body/reason/amount, same amount, unsupported field. |
| 401 / 403 | UNAUTHORIZED / FORBIDDEN | Anonymous / non-ADMIN or rejected Origin. |
| 404 | NOT_FOUND | Well-formed source ID not found. |
| 409 | CONFLICT | Already compensated, unsupported source/status, inactive owner, counter or conservative overflow conflict. |
| 409 | INSUFFICIENT_BALANCE | Physical or any LEAF cannot cover ordered debit. |
| 409 | IDEMPOTENCY_CONFLICT | Same actor/key, different normalized intent. |
| 500 | INTERNAL_ERROR | Corrupt persisted transaction/ledger/policy/relationships or unexpected infrastructure failure. |
| 503 | COMMIT_OUTCOME_UNKNOWN | Durable result cannot yet be determined; preserve key and recovery intent. |

Planner DATA_INVALID maps to sanitized 500, NOT_ELIGIBLE/ALREADY_COMPENSATED and
BALANCE_OVERFLOW to 409. Existing transition classes retain their own codes.
Preview failures use these errors and do not show a speculative negative final
balance as an eligible preview. snapshotAt describes a single response read,
not a reusable reservation or token. No automatic creation on preview.

## Dates and reporting compatibility for TR-03

Original dates remain untouched. Operation timestamp is server-derived once and
retained across transaction retries. Reversal transactionAt equals operation
postedAt. Replacement copies original transactionAt; both new records share the
same operation postedAt. Do not allow client-backdated adjustments. Posting period
is postedAt in Asia/Jakarta, start inclusive and next month/cutoff exclusive.
Independent requests are not repeatable snapshots; cutoff does not freeze late
commits. Negative period net values are valid; owner balances still never negative.

Reporting terminology amendment approved for TR-03 on 2026-12-03.
Explicit classification, in every period and daily breakdown:

- ordinaryCashIn: positive ordinary CASH_IN without correctionTransactionId.
- replacementCredits: positive CASH_IN with a valid correctionTransactionId.
- reversalDebits: positive CASH_IN_REVERSAL amounts, counted once.
- grossCashIn = ordinaryCashIn + replacementCredits (amount and count).
- netCashIn = grossCashIn − reversalDebits (signed).
- netExternalMovement = netCashIn − ordinary CASH_OUT.

Never drop original POSTED rows when deriving resolution. Example: January ordinary
100, February correction 90 => January gross 100 unchanged; February replacement
90, reversal 100, net Cash In −10; cumulative net Cash In 90. This is cash-record
correction, not evidence of an actual new bank receipt, ordinary expense, profit
or an accrual expense classification. No retrospective restatement in Phase 1.

Required coordinated readers/DTO work (approved TR-03 read-side scope):

| Consumer | Required handling |
| --- | --- |
| History / Detail | Recognize new type, preserve original POSTED and new rows, derive resolution and expose reciprocal links/reason. Current read RBAC unchanged. |
| Dashboard | Keep current balances from guards; use signed Net Cash In as the primary receipt KPI; add ordinary/gross/replacement/reversal metrics and use signed netCashIn in external net. Do not add allocation money to physical totals. |
| Cash Flow JSON/daily/chart | Add non-negative ordinaryCashIn/grossCashIn/replacementCredits/reversalDebits metrics, signed netCashIn, redefine legacy cashIn explicitly as grossCashIn (ordinaryCashIn + replacementCredits), and netExternalMovement as above. Each amount/count bucket must be documented; do not silently keep legacy subtraction. |
| Account Movement | Include reversal physical OUT in a dedicated cashInReversal category, replacement physical IN as replacementCredit. Existing gross cashIn can include ordinary + replacement credits, but netExternalMovement and netPhysicalMovement subtract reversal once. Reversal is not cashOut or Book Transfer. |
| Allocation Movement | Use persisted reversal OUT, replacement persisted IN, dedicated categories and signed nets. Preserve two-sided Reallocation integrity and Book Transfer exclusion. |
| Cash Out Summary + drill-down | CASH_OUT totals/counts/percentages remain unchanged. Shared allocation-history classifiers must accept and validate the new legitimate reversal relationships; do not misclassify as expense or fail every unrelated Cash Out Summary read. |
| Current Account/Allocation Balance | Authoritative guards remain source; no transaction re-summing and no historical opening/closing balance claims. |
| CSV | Match corresponding new metrics/categories, signed values and links; add explicit schema columns only in a coordinated export-contract release. Preserve escaping, injection protection, row/byte limits and all-or-error buffering. |

Future DTO additions: public transaction links/reason/operation/derived resolution;
new cashIn category metrics above; distinct movement category values. Counts count
records in their named bucket, never sum originals + reversals + replacements as
unique source events. Any original-source/correction-operation count must be named
separately. Group rollups count unique persisted LEAF movement once at each
ancestor; GROUP totals and LEAF totals are alternate views, not additive money.
BigInt intermediate arithmetic and checked signed output apply to all net fields.
A negative netCashIn may require signed chart support, not negative guard balances.

Existing readers have strict four-type and direction validation. Extending the
shared enum now would change dashboard enumeration and reader behavior before
those changes are ready. TR-02 intentionally keeps the type local and leaves all
existing public response shapes, classifiers, CSV schemas and posting untouched.

## Release, rollback, implementation and acceptance

1. TR-02: this contract, pure planner and unit tests only. No database/index action.
2. TR-03 approval: implement complete same-snapshot loaders, new relation-aware
   classifiers/serializers/report metrics and CSV contracts with tests first.
   Enforce complete scoped ledger fetches, historical snapshot validation and
   current owner guards. No silent read caps/truncated lineage.
3. Implement ADMIN-only preview and atomic writer after readers are compatible:
   retain existing hierarchy fence/CAS; revalidate after fence acquisition; unique
   claim, new records, credit-first guard/ledger pairs in one snapshot transaction.
   Never call ordinary postCashIn inside a transaction it does not own.
4. Provision reviewed partial unique indexes as a separate explicit release step
   after preflight duplicate/type checks. Do not create indexes in TR-02 or as a
   side effect of preview. No new dependency or generic reversal framework.
5. Add focused UI with reason, exact preview, explicit confirmation and same-key
   uncertain-outcome recovery. Reuse existing History/Detail/session patterns.
6. Isolated MongoDB race/rollback/integrity tests, report/CSV reconciliation and
   browser acceptance before enabling writes. Never run against production.

TR-03 expected files: new revision snapshot reader/service/routes and their tests;
financial transaction repository/read serializers and shared enum; allocation
balance/ledger type-direction validation; affected Dashboard/reporting repositories,
export serializers/docs and frontend strict DTO parsers. No rewriting existing
Cash In/Cash Out/Book Transfer/Reallocation posting services or weakening guards.
Exact file inventory must be reviewed before that separately approved stage.

Before the first new-type write, all JSON readers, CSV, dashboards, frontend
parsers and operational reconciliations must be compatible. Rollback after writes
must retain readers for CASH_IN_REVERSAL/relationships. Do not deploy an older
four-type binary against newly written reversal data, delete adjustments or
"recover" by editing originals. Disable new writes while preserving compatible
reads if rollback is needed. Existing stale-policy recovery stays outside this
feature and is never automatic. Historical snapshots require no migration.

Focused tests cover exact reversal, increasing/decreasing correction, credit-first
success, individual insufficiency, overflow/counters, corrupted input transitions,
wrong owners/policy/shares, small rounding/zero omission, chain eligibility and
cycles, no-op/invalid commands, deterministic immutable inputs and isolated enums.
Full workspace regression verifies existing behavior remains unchanged. TR-02
unit tests cannot prove concurrency, MongoDB atomicity or read completeness.

TR-03 must additionally prove: two competing operations yield one winner; retries
return the same complete pair; mismatched key fails; unknown commit recovers
without new-key retry; failure after any write leaves no partial effects; all
credits/debits remain non-negative at every step; new/old-period report and CSV
nets reconcile; history links resolve; parent corruption fails closed; policy
changes/renames do not alter immutable historical attribution; ADMIN-only controls,
CSRF/session protection and preview read-only fingerprints hold.

Production performance remains BLOCKED under earlier reporting acceptance; this
feature does not certify load, remove caps or optimize production queries.
No production recovery, deployment, database access, posting or index provisioning
is authorized by TR-02. Remaining release risk is coordinated reader compatibility
and future isolated transactional verification, not a reason to bypass guards.

## TR-02 verification evidence

Local verification on 2026-12-03 (Asia/Jakarta), with repository-declared dependencies:

- `node --test apps/api/test/cash-in-revision-domain.test.js`: 133 PASS, 0 FAIL.
- `npm test`: API 3,046; web Node 1,735; web mounted DOM 1; contracts 21 —
  total 4,803 PASS, 0 FAIL, 0 skipped. Focused 133 is included in API totals.
- `npm run build`: API, web and contracts PASS. Existing web chunk warning remains
  522.61 kB; no bundle-size work in this scope.
- `node --check` for the new domain and test files: PASS.
- `git diff --check`, plus whitespace checks of all three untracked files: PASS.
- All baseline-tracked files remain byte-identical to HEAD; exactly three new
  files, nothing staged. No MongoDB/integration fixtures or production access.

These are domain/regression checks, not proof of future MongoDB write atomicity,
concurrency safety, production performance or deployed feature readiness.
