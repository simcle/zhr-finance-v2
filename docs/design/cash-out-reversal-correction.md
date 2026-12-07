# ZHR-FIN-FEATURE-002 / CO-02 — Cash Out reversal and correction

Baseline: `main` / `32e91cc1aa77df055c70485d61c9a07e39f02d6e`, clean working
tree at start. CO-01 source audit completed; previous workspace result 5,103 PASS.
CO-02 implements only an isolated pure domain, focused tests and this contract.
No database calls/writes, posting, API, application wiring, shared enums/readers,
reporting, frontend, configuration or index provisioning are introduced.
No commit, push, deployment or production access is included.

## Locked financial contract

A source is a valid POSTED CASH_OUT with exactly one physical OUT entry and
exactly one Allocation LEAF OUT entry. Both are positive safe-integer Rupiah
equal to the original amount. Physical and allocation represent the same money
in different dimensions; never add them into a combined monetary total.
There is no Allocation Policy distribution, rounding or redistribution.

The source and original ledger entries remain immutable and POSTED. Full
reversal credits those exact persisted owners/amounts through a future new
CASH_OUT_REVERSAL record. Amount-only correction credits full reversal first,
then debits a new CASH_OUT replacement. Both dimensions and relationships must
commit in one future transaction. Never replace the two stages with net-only
movements, even to avoid intermediate overflow.

Eligible source: ordinary Cash Out or valid replacement Cash Out, without a
direct compensation. Ineligible: Cash In, either reversal type, Book Transfer,
Reallocation, VOIDED, resolved sources, malformed/missing/cyclic/orphan/cross-type
relationships. A replacement may itself be corrected or fully reversed; each
source has at most one direct compensation globally, not one per actor.

Both operations require an existing ACTIVE Physical Account, ACTIVE Allocation
LEAF and all existing GROUP ancestors ACTIVE. Malformed/missing metadata,
ROOT LEAF, parent LEAF, cycles and inactive/archived owners/ancestors fail closed.
There is no inactive-owner bypass or owner redirection. Ordinary Cash Out
eligibility and existing physical/allocation guards are not changed.

Correction accepts only a positive safe-integer amount different from the source.
Zero is not cancellation; use full reversal. Replacement preserves original
account ID, LEAF ID, exact description (omitted/null becomes null) and business
transactionAt. Its new identity, posting time and actor come from the future
writer. Original actor, description and business date remain unchanged.

## Isolated implementation and command

`apps/api/src/modules/transactions/cash-out-revision-domain.js` exports:

- `CASH_OUT_REVISION_OPERATION`: REVERSE_CASH_OUT and CORRECT_CASH_OUT.
- `CASH_OUT_REVERSAL_TYPE`: CASH_OUT_REVERSAL, domain-only; not in shared enums.
- `CASH_OUT_REVISION_LIMITS`: bounded supplied evidence, described below.
- `CashOutRevisionError`, `normalizeCashOutRevisionCommand`, `planCashOutRevision`.

The command is a plain own-data object with only:

```js
{ operation: 'REVERSE_CASH_OUT', reason: 'Duplicate expense' }
// or
{ operation: 'CORRECT_CASH_OUT', reason: 'Incorrect amount', correctedAmount: 900 }
```

Reason is trimmed, required, 1–500 normalized JavaScript string characters,
consistent with existing reason validation. Invalid types, accessor/hidden/symbol
properties, unknown operations/fields, a correctedAmount property on full reversal,
and invalid correction amounts are rejected. The planner does not accept client
posting timestamps, actors, balances, owner selection, policy or distribution in
this command. UUID is a future writer transport requirement, not planner arithmetic.

## Trusted planner input

```js
planCashOutRevision({
  command,
  original,
  physicalMovements,   // exactly one source physical debit
  allocationMovements,// exactly one source LEAF debit
  account,            // minimum projection: {_id, status}
  physicalGuard,      // {accountId, balance, version}
  allocationNodes,    // selected LEAF plus complete GROUP ancestors only
  allocationGuard,    // {allocationId, balance, sequence}
  lineage,            // root-to-selected-source [{original, reversal}, ...]
  compensation        // authoritative direct-claim lookup: null or record
})
```

This is **trusted server evidence from one snapshot**, never an HTTP request body.
The future writer acquires the existing hierarchy fence before loading source,
owners and parent chain in the same transaction/session. Follow actual parentId
references to a real GROUP root, preserve raw cardinality, detect duplicate IDs,
missing references/cycles and bound every read. Do not rely on a dropdown or a
stale catalog for eligibility. Preview reads a snapshot but does not acquire a
financial reservation; execute independently reloads/revalidates under the fence.

Source minimum fields: ObjectId `_id`, accountId, allocationId, postedBy; nonempty
transactionNo; CASH_OUT/POSTED; positive safe-integer amount; valid Date
transactionAt/postedAt; optional string description of at most 500 characters.
Cash In origin/policy fields and reversal operation/reason/link fields on a Cash
Out source are invalid. Optional derived resolution is validated; resolved states
or a compensation reference cannot make a source actionable.

Each original debit must match source/owner, OUT direction, amount and entryNo 1.
Sequence is a positive safe integer and both balances are nonnegative safe
integers with exact before-minus-amount equality. Sequence 1 cannot claim an
opening balance that contradicts existing ledger conventions. Allocation
transactionType must be CASH_OUT. Physical ledger has no required transactionType
field in its existing contract; if supplied it must not contradict CASH_OUT.
No source movement is reconstructed from current metadata/policy.

Guards must exist: an original positive debit already required both guards.
No missing-as-zero initialization is appropriate here. Counter must not precede
the original debit; if it equals the source debit sequence, balance must equal
that debit's balanceAfter. A later counter may reflect legitimate intervening
transactions. The planner does not claim to audit every intervening ledger row.

Allocation projection contains only the referenced LEAF and its complete parent
chain; unrelated/disconnected nodes are rejected rather than silently ignored.
Every node requires ObjectId `_id`, valid parentId/null, GROUP/LEAF kind and known
status. Names are current metadata and are not used to recalculate money.

`lineage: []` and `compensation: null` must be explicit for an ordinary unresolved
source. A replacement requires complete root-to-source correction ancestry.
For every pair, validate typed POSTED CASH_OUT/CASH_OUT_REVERSAL, nonempty
transaction numbers, operation,
distinct IDs, reciprocal source/reversal/child links, unchanged account/LEAF/
description/business date, equal original/reversal amount, changed positive child
amount, normalized historic reason, shared operation posting time and child/operation
actor. Reversal transactionAt equals its postedAt and cannot precede source postedAt.
Duplicate identities, cycles and incomplete roots are invalid. A present valid
direct compensation prevents planning; malformed claim evidence fails closed.

A pure function cannot discover an omitted DB record or guarantee concurrent
uniqueness. Future CO-03 must validate complete relationship components and their
historical ledgers. Future writer must query reverse references inside the same
snapshot and rely on unique indexes/CAS, not trust a caller-supplied null alone.

## Planner output and exact arithmetic

Output is a deterministic **descriptor**, not a persisted transaction/public DTO:

```text
operation, normalized reason, correctedAmount (correction only)
originalTransactionId (copied ObjectId)
plannedResolutionState: REVERSED or CORRECTED
movementOrder: [REVERSAL] or [REVERSAL, REPLACEMENT]
reversal: transactionType, reversesTransactionId, same owners, original amount,
          transactionAtBasis=OPERATION_TIME, physical IN, one Allocation IN
replacement: null, or CASH_OUT, corrected amount, same owners/description/date,
             physical OUT, one Allocation OUT
impact.physical / impact.allocations[0]:
  owner ID, balanceBefore, balanceAfter, signed netChange, ordered steps
step: stage, direction, amount, before/after balance,
      counterBefore, counterAfter, sequence
```

All IDs/Dates returned from inputs are copied; mutating output cannot rewrite
input evidence. No random identities, clock, actor, queries, financial mutations,
idempotency hash or posting functions are called. Actual R/P IDs, reciprocal
replacement/correction IDs and shared operation time/actor are assigned by the
future writer, outside retryable callbacks. `transactionAtBasis` is an internal
descriptor, not a new stored/public DTO field.

For original A, replacement C (zero for full reversal), independent balance B:

```text
REVERSAL IN:    intermediate = B + A
REPLACEMENT OUT (correction only): final = intermediate - C
net balance change = A - C
```

Arithmetic uses BigInt for monetary transitions/differences. Check each result
against 0..Number.MAX_SAFE_INTEGER before conversion; the difference of valid
0..MAX operands is within signed safe range. Each movement consumes one counter
increment. Allocation step counter maps to its sequence; physical step counter
maps to its version; step.sequence is the next ledger sequence in either system.
Counter MAX rejects the next movement; MAX-1 can support one reversal but not two
correction movements. Intermediate credit overflow rejects even if net would fit.

## Financial scenario matrix

Illustrative unit amounts are integer Rupiah, not fabricated production evidence.

| Scenario | Expected result |
| --- | --- |
| A=1000, Bp=Bl=500, full reversal | Both final 1500; IN 1000 each |
| Same source, C=900 | Each 500→1500→600, IN 1000 then OUT 900 |
| Same source, C=1100 | Each final 400 |
| A=1000, current balances zero | Full reversal final 1000, not insufficient |
| A=1000, Bp=Bl=500, C=1500 | Both final zero |
| A=1000, Bp=200, Bl=500, C=1300 | Independent physical insufficiency |
| A=1000, Bp=500, Bl=200, C=1300 | Independent LEAF insufficiency |
| B=MAX-500, A=1000, C=900 | Reject intermediate overflow despite representable net |
| Original A=MAX, B=0 | Exact credit MAX |
| A=MAX-1, B=1, C=MAX | Intermediate MAX, final zero, net change -1 |
| Counter MAX / MAX-1 | Reject first / second movement respectively |
| Repeated 100→90→95, then full reverse 95 | Cumulative expense 95 then zero; separate owner balances restored |
| Inactive account/LEAF/ancestor; archived LEAF/ancestor | Reject both operations, no alternate owner |
| Missing/duplicate/wrong owner/type/direction/amount ledger | DATA_INVALID, no plan |
| Valid replacement / already compensated / corrupt lineage | Eligible / rejected / fail closed |

## Domain error classifications

| Code | Meaning / internal context |
| --- | --- |
| VALIDATION_ERROR | Invalid operation/reason/correction, forged fields, same amount |
| NOT_ELIGIBLE | Wrong selected source type/status, non-ACTIVE owner/ancestor or GROUP owner |
| ALREADY_COMPENSATED | Direct compensation or resolved selected source |
| DATA_INVALID | Corrupt/missing ledger, guard, identity, metadata or typed ancestry |
| INSUFFICIENT_PHYSICAL_BALANCE | Physical replacement debit cannot be funded after reversal |
| INSUFFICIENT_ALLOCATION_BALANCE | LEAF replacement debit cannot be funded after reversal |
| BALANCE_OVERFLOW | Unsafe intermediate/final balance; dimension and stage attached |
| COUNTER_OVERFLOW | Exhausted physical version/Allocation sequence; dimension/stage attached |
| REVISION_LIMIT_EXCEEDED | Supplied evidence exceeds bounded domain resources |

Physical and Allocation insufficiency are distinct outcomes. If both are
insufficient, physical is evaluated first; no combined success or partial plan
is returned. These are internal domain codes; no API mapper/DTO is implemented.
Future transport may sanitize balance failures while preserving their identifiable
domain cause. Recommend explicit HTTP 409 business conflict for valid requests
exceeding supported chain/resources; corrupt persisted data must remain a
sanitized fail-closed error. Do not change existing Cash In error behavior.

## Future relationships, idempotency, authorization and API

Future root: CASH_OUT_REVERSAL, POSTED, operation REVERSE_CASH_OUT or
CORRECT_CASH_OUT, reversesTransactionId=source. Correction root references
replacementTransactionId; replacement is CASH_OUT with correctionTransactionId=root.
Original remains POSTED. NONE/REVERSED/CORRECTED are derived source resolution,
not original status mutation. Both correction records have one authoritative
posting actor/time; replacement business date remains original, reversal business
date is operation time. Reason is mandatory audit evidence. History is immutable.

Future endpoints (not registered in CO-02):

```text
POST /api/v1/transactions/:id/cash-out/reversal/preview
POST /api/v1/transactions/:id/cash-out/reversal
POST /api/v1/transactions/:id/cash-out/correction/preview
POST /api/v1/transactions/:id/cash-out/correction
```

ACTIVE ADMIN-only for revision; ordinary Cash Out ADMIN/FINANCE unchanged.
Separate default-disabled `CASH_OUT_REVISION_WRITES_ENABLED=false` and additive
`capabilities.cashOutRevision.available`, independent of source eligibility.
Preserve Cash In endpoints/flag/capability and startup readiness. Capability is
informational, not authority or fund reservation; preview/commit independently
enforce role, readiness, source/owner integrity and funds. No configuration is
introduced into runtime in this stage.

Future client payload is normalized reason, optional correctedAmount, UUID v4
operation key for commit. Authoritative actor/time/balance/owners are not client
fields. Canonical financial intent should include operation, source ID, reason,
and correctedAmount only when correcting; keep client key separate from hash.
Use actor/key uniqueness and verify exact same intent on replay. Changed intent
conflicts. Global unique source claim protects against other actors as well.

TN-02-A01 / TN-03D: generate R/P identities, operation time and a separate
stable internal replacement key once outside retry callbacks. Allocate candidate
transaction numbers inside the financial transaction after replay/validation.
Only uncommitted candidates may change after definitive abort; committed numbers
remain immutable. Replay returns the
authoritative committed receipt; never rerun unrelated ordinary posting methods
as separately committed reversal/replacement. Unknown commit or temporary missing
receipt is not proof of rollback. No automatic new-key retry, TTL-based discard
or rewrite of historical records. Cash In idempotency implementation is unchanged.

Existing unique partial indexes in `cash-in-revision-indexes.js` apply to ObjectId
reversesTransactionId and correctionTransactionId across transaction types. Reuse
their exact specs if future readiness verifies them, without renaming/duplicating
them. Keep existing actor/key and guard/ledger uniqueness. No provisioning here.

## CO-03 reporting contract (documentation only)

```text
ordinaryCashOut = Cash Out debits excluding replacements
replacementDebits = replacement Cash Out debits
grossCashOut = ordinaryCashOut + replacementDebits
reversalCredits = positive Cash Out reversal amounts
netCashOut = grossCashOut - reversalCredits
netExternalMovement = netCashIn - netCashOut
```

Dashboard primary Cash Out uses netCashOut; legacy totalCashOut retains **gross**
semantics. CASH_OUT_REVERSAL is not ordinary Cash In and cannot change Cash In
revision metrics. Use distinct Cash In/Cash Out metric namespaces so the meanings
of existing reversalDebits/replacementCredits never change.

Use postedAt, WIB month inclusive start / exclusive next-month boundary and
exclusive cutoff. Do not restate older periods. December original debit 100,
January reversal credit 100/replacement debit 90 means net Cash Out December 100,
January -10, cumulative 90; January external movement receives the +10 adjustment
without inventing ordinary Cash In. Current physical/LEAF balances remain nonnegative.

Counts are nonnegative activity counts, not signed money. Distinguish original
debit/replacement debit/reversal credit and unique transaction IDs. Zero net can
have activity; preserve valid empty versus offsetting activity states. A Cash Out
has one LEAF entry, but report transaction count, ledger-entry count and activity
categories must not be confused or doubled across physical/allocation dimensions.

GROUP rollups derive from unique LEAF totals. Preserve current metadata/hierarchy
revision semantics; no posting-time hierarchy snapshot exists for ordinary Cash
Out. Gross debit-based percentages stay nonnegative; zero gross denominator uses
`null`, matching existing summaryShare(). Do not use signed net as a pie/chart
percentage denominator. Version affected CSVs as required; unaffected balance
schemas stay unchanged. CO-02 does not edit readers, DTOs, reports, CSVs or UI.

## Bounded resources and unresolved reader compatibility

Inspected existing `cash-in-revision-read.js`: 64 traversal rounds, 1,000 transaction
records, 10,000 entries **per ledger collection**, batch 100, standalone 10 MiB
BSON budget and five-second query/abort bounds. Export/report context has its own
shared limits. Cash In's tested linear chain committed 62 corrections and rejected
the next atomically with existing INTERNAL_ERROR; that is not a universal numeric
business bound and is not changed here.

The isolated CO-02 domain limits supplied transaction ancestry evidence to
`2 * lineage.length + 1 <= 1000` (499 pairs / 999 records), and supplied owner
projection to 1,000 nodes. These are input materialization/loop bounds, not a
permission to commit 499 corrections or a compatible shared-reader guarantee.
They reuse the existing transaction evidence scale without importing/modifying
the Cash In validator. Oversize input fails explicitly REVISION_LIMIT_EXCEEDED.

**Unresolved for CO-03:** exact permitted Cash Out correction depth/traversal budget,
typed component loading, report/export batch effects and public resource-conflict
mapping. Do not expose the CO-02 evidence bound as a supported business chain
length. Before writer implementation, prove root/latest replacement/reversal and
other supported public anchors can read every proposed committed component under
real reader budgets. Reuse those typed validators inside the same future write
transaction before commit. If readability cannot be proved, fail atomically with
an explicit supported-limit conflict; never raise caps or bypass corrupt data.

Current Cash In graph/serializer reject Cash Out relationships and shared ordinary
Allocation movement/reversal validators reject CASH_OUT_REVERSAL IN. CO-02 tests
preserve those exclusions. CO-03 must add narrowly typed compatibility without
weakening Cash In validation; **no Cash Out writer can be enabled first**.

## Scope, verification and next gate

Only three new files:

- `apps/api/src/modules/transactions/cash-out-revision-domain.js`
- `apps/api/test/cash-out-revision-domain.test.js`
- `docs/design/cash-out-reversal-correction.md`

All tracked files remain byte-identical to baseline, including ordinary posting,
Cash In revision, Book Transfer, Reallocation, physical and allocation guards/
ledgers, policy, auth/session, startup/config, readers/reports and frontend. No
generalized revision framework, dependency, index, financial mutation or runtime
feature flag change. Future source/owner/lineage completeness, atomic uniqueness
and historical whole-component ledger verification remain reader/writer duties,
not guarantees supplied by a pure arithmetic plan.

Verification commands from repository root:

```sh
node --test apps/api/test/cash-out-revision-domain.test.js
npm test
node --check apps/api/src/modules/transactions/cash-out-revision-domain.js
node --check apps/api/test/cash-out-revision-domain.test.js
git diff --check
# Also inspect/check all three untracked paths; tracked diff alone omits them.
```

Fresh verification results:

| Check | Result |
| --- | --- |
| Focused Cash Out revision domain | **202 PASS**, zero failures |
| API workspace | **3,391 PASS**, zero failures |
| Frontend workspace | **1,892 PASS**, zero failures |
| Existing policy mounted DOM | **1 PASS** |
| Contracts workspace | **21 PASS** |
| Full workspace (`npm test`) | **5,305 PASS**, zero failures |
| Syntax, both new JS files | PASS |
| Tracked diff and all three untracked whitespace checks | PASS |
| All existing tracked content versus baseline | **479 files byte-identical** |
| Final scope | Exactly three new files; no tracked modifications; nothing staged |

Focused tests are part of the workspace count, not additional unique test cases.
They cover exact movements, independent owner funds and guards, BigInt oracle
cases, intermediate/terminal boundaries, typed ancestry, ACTIVE owners/ancestors,
corruption, resource envelopes, deterministic immutable inputs and shared
production paths remaining disabled for the new domain type. No MongoDB
integration test, production connection or financial posting was run in CO-02.

CO-02 stops at review. Do not proceed to CO-03, commit, push or deploy. No business
rule outside the approved CO-02 contract is added; the numeric reader-compatible
chain bound and transport mapping remain explicitly deferred as requested.
