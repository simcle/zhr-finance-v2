# Cash Out revision posting — CO-04

Implementation and verification record, 5 December 2026 (WIB). CO-04 is submitted for review; this document does not approve deployment, production index provisioning, writer activation, or CO-05.

## Authority and baseline

- Branch `main`, HEAD `32e91cc1aa77df055c70485d61c9a07e39f02d6e`.
- Initial pending CO-02/CO-03 scope: 50 modified / 16 untracked, 66 files, +2,518 / −194 including untracked files; nothing staged.
- Financial arithmetic: [CO-02](cash-out-reversal-correction.md), unchanged `cash-out-revision-domain.js`.
- Typed relationship and reporting rules: [CO-03](cash-out-revision-read-compatibility.md), unchanged validators and formulas.
- Existing Cash In revision posting, recovery, indexes, ordinary posting, authentication/session, and hierarchy-fence implementations remain authoritative for their existing contracts.

## Architecture and write gate

Dedicated modules under `apps/api/src/modules/transactions/`:

| Module | Responsibility |
| --- | --- |
| `cash-out-revision-http-contract.js` | Strict requests and canonical operation intent |
| `cash-out-revision-readiness.js` | Independent default-off flag and prerequisite verification |
| `cash-out-revision-repository.js` | Bounded snapshot evidence, prospective graph validation, immutable inserts |
| `cash-out-revision-service.js` | CO-02 planning, transactions, replay, recovery and receipts |
| `cash-out-revision-serialization.js` | Explicit public preview/receipt allowlists |
| `cash-out-revision-routes.js` | Four guarded POST endpoints and sanitized errors |

`CASH_OUT_REVISION_WRITES_ENABLED` accepts exactly `true` or `false`; absence means `false`. Invalid values fail startup. It is independent of `CASH_IN_REVISION_WRITES_ENABLED`. No deployment environment file is changed. The server constructs the disabled Cash Out service so its routes fail closed while existing readers and ordinary posting remain available.

An enabled service must initialize successfully before listen. Readiness verifies a writable replica-set primary, logical sessions, wire version at least 13, exact existing prerequisite indexes, and a valid unexhausted `GLOBAL` hierarchy revision/fence. Every preview/commit rechecks readiness; a failed check clears service readiness. Restoration requires explicit successful initialization/restart, rather than silently reopening the writer.

### Existing indexes only

`CASH_OUT_REVISION_INDEXES` references the unchanged `REVISION_INDEXES` array directly. All indexes below must be unique, with exact keys and partial filters; sparse, hidden, expiring or incompatible collation/specifications fail readiness.

| Collection | Existing index | Key |
| --- | --- | --- |
| financial_transactions | uq_financial_transaction_number | transactionNo:1 |
| financial_transactions | uq_financial_transaction_actor_key | postedBy:1, idempotencyKey:1 |
| physical_account_balances | uq_physical_account_balance_account | accountId:1 |
| physical_account_ledgers | uq_account_ledger_sequence | accountId:1, sequence:1 |
| physical_account_ledgers | uq_transaction_ledger_entry | transactionId:1, entryNo:1 |
| allocation_balances | uq_allocation_balance_allocation | allocationId:1 |
| allocation_ledgers | uq_allocation_ledger_sequence | allocationId:1, sequence:1 |
| allocation_ledgers | uq_allocation_ledger_transaction_entry | transactionId:1, entryNo:1 |
| financial_transactions | uq_cash_in_revision_source | reversesTransactionId:1 |
| financial_transactions | uq_cash_in_revision_replacement | correctionTransactionId:1 |

The last two retain their existing partial filters respectively `{reversesTransactionId: {$type: 'objectId'}}` and `{correctionTransactionId: {$type: 'objectId'}}`. Despite their historical names, they protect both typed revision families globally. No new index, renamed index or startup revision-index provisioning is introduced. Existing ordinary startup index maintenance is unchanged.

DDL is not locked by a readiness check. Operators must prevent concurrent index removal and restrict runtime DDL privileges. Readiness is not a production load acceptance result.

## HTTP contract

All endpoints require existing authenticated cookie/session validation, current ACTIVE ADMIN, exact configured Origin, enabled writer, and readiness. Responses carry `Cache-Control: no-store`.

| POST path under `/api/v1/transactions/:id` | Strict JSON body |
| --- | --- |
| `/cash-out/reversal/preview` | `reason` |
| `/cash-out/reversal` | `reason`, `idempotencyKey` |
| `/cash-out/correction/preview` | `reason`, `correctedAmount` |
| `/cash-out/correction` | `reason`, `correctedAmount`, `idempotencyKey` |

`:id` must be 24 hex characters. Reason trims to 1–500 characters. `correctedAmount` must be a positive safe integer Rupiah value different from the source amount. Commit key is UUID v4, normalized to lowercase. Unknown fields, symbols/accessors in programmatic input, owner overrides, timestamps, actor IDs, balances, sequence values, distributions and policies are rejected. Full reversal never accepts `correctedAmount`; preview never accepts an idempotency key.

Example correction commit body (synthetic identifiers only):

```json
{"reason":"Correct amount","correctedAmount":900,"idempotencyKey":"c42afec1-f078-43d2-83fd-2cd01ad179d0"}
```

### Preview

One primary snapshot reads source, its exact ledgers, account/guard, LEAF/guard, all ancestors, and typed relationship component. The unchanged CO-02 planner and CO-03 prospective validator must both succeed. No fence acquisition, financial write, guard initialization, ledger append or idempotency record occurs. Generated prospective identities exist only in memory.

Successful response example for source amount 1,000, current balances 500, corrected amount 900:

```json
{
  "data": {
    "operation": "CORRECT_CASH_OUT",
    "originalTransactionId": "000000000000000000002710",
    "reason": "Correct amount",
    "originalAmount": 1000,
    "correctedAmount": 900,
    "netChange": 100,
    "movementOrder": ["REVERSAL", "REPLACEMENT"],
    "snapshotAt": "2027-01-10T03:00:00.000Z",
    "account": {"accountId":"000000000000000000000190","code":"CO04-CASH-A","name":"Synthetic cash A","type":"CASH","status":"ACTIVE"},
    "allocation": {"allocationId":"000000000000000000000320","parentId":"0000000000000000000002bc","name":"Synthetic source leaf","nodeKind":"LEAF","status":"ACTIVE"},
    "accountImpact": {"accountId":"000000000000000000000190","balanceBefore":500,"intermediateBalance":1500,"reversalCredit":1000,"replacementDebit":900,"balanceAfter":600,"netChange":100},
    "allocationImpacts": [{"allocationId":"000000000000000000000320","balanceBefore":500,"intermediateBalance":1500,"reversalCredit":1000,"replacementDebit":900,"balanceAfter":600,"netChange":100}],
    "canCommit": true
  }
}
```

Full reversal uses `correctedAmount: null`, `replacementDebit: 0`, and `movementOrder: ["REVERSAL"]`. `canCommit` describes this snapshot only, never authorization, fund reservation or a commit guarantee. `snapshotAt` is server observation time, not a reusable MongoDB snapshot token.

### Receipt

Successful commit/replay returns HTTP 200 with this exact allowlist:

```json
{
  "data": {
    "operation": "CORRECT_CASH_OUT",
    "originalTransactionId": "000000000000000000002710",
    "reason": "Correct amount",
    "originalAmount": 1000,
    "correctedAmount": 900,
    "netChange": 100,
    "reversalTransactionId": "000000000000000000009001",
    "replacementTransactionId": "000000000000000000009002",
    "postedBy": "0000000000000000000001f4",
    "postedAt": "2027-01-10T03:00:00.000Z",
    "resolutionState": "CORRECTED",
    "replayed": false
  }
}
```

Full reversal has null corrected/replacement fields and `resolutionState: "REVERSED"`. `netChange = A − C` is the signed owner balance effect (C=0 for reversal), not net expense. Original record resolution is derived by readers; the original persisted transaction is not updated. Private hashes, idempotency keys, guards and database errors are not serialized.

### Error contract

Envelope: `{"error":{"code":"…","message":"…","requestId":"…"}}`; only rows specifying an outcome add `details: {outcome: "…"}`. Messages are sanitized. Existing auth middleware retains its existing unauthorized/session error envelope.

| Cause | HTTP | Public code | details.outcome |
| --- | --- | --- | --- |
| Invalid ID/body/reason/key/amount, same-amount correction | 400 | VALIDATION_ERROR | absent |
| Missing/invalid/inactive session | 401 | existing auth contract | absent |
| Non-ADMIN or wrong/missing Origin; service principal rejected | 403 | FORBIDDEN | absent |
| Missing source | 404 | NOT_FOUND | absent |
| Valid proposed graph exceeds reader bound | 409 | REVISION_LIMIT_EXCEEDED | absent |
| Actor/key reused with different/cross-writer intent | 409 | IDEMPOTENCY_CONFLICT | absent |
| Physical funds insufficient | 409 | INSUFFICIENT_BALANCE | INSUFFICIENT_PHYSICAL_BALANCE |
| Allocation funds insufficient | 409 | INSUFFICIENT_BALANCE | INSUFFICIENT_ALLOCATION_BALANCE |
| Existing repository insufficient-balance fallback | 409 | INSUFFICIENT_BALANCE | absent |
| Ineligible type/status/owner, direct compensation | 409 | CONFLICT | NOT_ELIGIBLE or ALREADY_COMPENSATED |
| Intermediate/final overflow or exhausted sequence | 409 | CONFLICT | BALANCE_OVERFLOW or COUNTER_OVERFLOW |
| Conditional owner/claim conflict | 409 | CONFLICT | ACCOUNT_UNAVAILABLE or CONFLICT |
| Disabled writer | 503 | CASH_OUT_REVISION_DISABLED | absent |
| Readiness unavailable/failed | 503 | REVISION_NOT_READY | absent |
| Commit uncertain without authoritative recovered receipt | 503 | COMMIT_OUTCOME_UNKNOWN | absent |
| Invalid source/ledger/guard/relationships; already-excessive persisted graph | 500 | CASH_OUT_REVISION_DATA_INVALID | absent |
| Unexpected internal/serialization failure | 500 | INTERNAL_ERROR | absent |

## Financial transaction and movement ordering

Commit options: primary read preference, `readConcern: {level: 'snapshot'}`, `writeConcern: {w: 'majority'}`, `maxCommitTimeMS: 5000`. No nontransactional fallback.

Within one transaction:

1. Lookup actor/key first. Matching receipt replays before current source eligibility; mismatched intent conflicts.
2. Acquire existing hierarchy fence. Fence version advances only on committed operations; structural revision does not change.
3. Load complete source evidence and current eligible owners; run CO-02 planner.
4. Validate prospective CO-03 graph, exact original debit inversion and traversal bound before financial inserts.
5. Insert immutable reversal descriptor and optional replacement descriptor. Descriptor insertion before movements supports the existing ledger repository requirements; rollback covers both inserts.
6. Reversal: Physical IN guard update → matching Physical ledger append → Allocation IN guard update → matching Allocation ledger append.
7. Correction only: replacement Physical OUT guard update → ledger append → Allocation OUT guard update → ledger append.
8. Compare each persisted transition and final guard/counter against the plan. Revalidate persisted typed component and every public anchor before returning the receipt/committing.

Each transaction has exactly one entry per owner dimension (`entryNo: 1`), independent monotonically increasing Physical/Allocation sequences and exact before/after values. Physical and Allocation balances are two dimensions of the same money, never summed as extra funds. `B + A` must be safe before subtracting C; netting cannot bypass intermediate overflow. Full reversal permits B=0; correction can end at zero but never negative. Missing guards fail closed and are not initialized by this writer.

R is positive `CASH_OUT_REVERSAL`, same exact source account/LEAF/amount, `reversesTransactionId`, operation, normalized reason, server actor/time and optional replacement pointer. Its transaction time equals operation posting time. Replacement is ordinary `CASH_OUT` with reciprocal correction pointer; it preserves source account/LEAF, description and business `transactionAt`, receives new identity/internal key/actor/posting time. R and replacement share operation `postedAt`. Neither source transaction nor original ledgers nor historical policy snapshots are modified. No current-policy distribution is read or recomputed.

### Narrow Allocation extensions

New explicit `normalizeAllocationCashOutReversalMovement` / `applyAllocationCashOutReversalMovement`, `AllocationBalanceGuardRepository.applyCashOutReversalMovement`, and `AllocationLedgerRepository.appendCashOutReversal` accept only validated `CASH_OUT_REVERSAL / IN`, entry 1, existing guard and ACTIVE LEAF. They reuse existing safe arithmetic, counter validation, active-session requirement and guard CAS. Ledger reconciliation recognizes that IN direction.

Ordinary Allocation `append`/`applyMovement` still reject reversal types. Existing Cash In dedicated reversal methods continue accepting only `CASH_IN_REVERSAL / OUT`. Physical guard and ledger infrastructure are reused byte-identically. No new generic revision framework.

## Idempotency, concurrency and recovery

- Canonical SHA-256 intent contains typed operation, source ID, normalized reason and correction amount only where applicable. It excludes client key. CO vocabulary prevents replay as a CI operation.
- R stores client actor/key/hash; replacement receives an independently generated internal ordinary-posting key/hash. Actor/key and global source/replacement uniqueness indexes protect competing requests.
- TN-02-A01 / TN-03D: R/P identities, internal key and server time are generated once per service call outside the driver's retry callback. MongoDB transient callback retries reuse these identities. Candidate numbers are allocated transactionally after replay/validation and may change only after a definitive abort; committed numbers remain immutable. Across a new HTTP call, existing committed actor/key receipt remains authoritative.
- Same intent returns the same receipt, including after source resolution or owner lifecycle change, subject to current auth/writer readiness. New-key compensation of a resolved source fails. Different actor/key competitors cannot both compensate one source.
- Driver transaction retries are retained. Unknown commit outcome triggers a separate primary snapshot receipt lookup. Found valid receipt is replayed; absence/unavailable recovery remains `COMMIT_OUTCOME_UNKNOWN`. There is no automatic repost or newly generated client operation key. A later explicit same-key request may recover/complete the operation after uncertainty resolves.
- Eleven injected rollback points cover both descriptors, R/P Physical guard+ledger, R/P Allocation guard+ledger, and validated receipt. The transaction rolls back the fence and all financial changes.
- Financial guard contention and hierarchy changes serialize through existing guards/fence. Metadata rename retains BUG-001 revision behavior. Structural change still increments hierarchy revision; revision compensation does not depend on an active compatible policy.
- Owner eligibility is evaluated in the transaction snapshot and rechecked by existing guard repositories. Concurrent Physical metadata deactivation is modeled by a synthetic metadata transaction because the existing account administration API has no status-update method. A request observing ACTIVE may serialize before a concurrent deactivation and commit; subsequent requests observing INACTIVE fail. No new lifecycle lock or wall-clock-at-commit eligibility guarantee is claimed.
- Snapshot applies per transaction attempt. Preview, commit, recovery and separate requests do not share a repeatable snapshot. Fault injection is not natural failover or process-crash durability evidence.

## Bounded reader compatibility

CO-03 allows 64 records per component: root + 31 × (R + replacement) + terminal R. A valid 63-record chain rejects the 32nd correction before insert with HTTP 409 `REVISION_LIMIT_EXCEEDED`; terminal reversal produces 64 readable records. Already-invalid persisted graphs fail as data corruption. No silent truncation or limit relaxation. Cash In chain behavior is unchanged.

Before commit every prospective anchor uses the same typed reader rules. This deliberately repeats bounded component reads; the near-boundary writer is not performance-certified. Ancestor evidence is capped at the unchanged CO-02 1,000-node bound. Existing read/query timeouts remain; the five-second commit timeout is not a five-second end-to-end guarantee.

Real committed records were read through History, Detail, Dashboard, Cash Flow, Account Movement, Allocation Movement, Cash Out Summary/drill-down, balance reports and all six CSV routes. Legacy gross fields retain their CO-03 meanings. `ordinaryCashOut + replacementDebits = grossCashOut`; reversal credits remain positive separate values; `netCashOut = grossCashOut − reversalCredits`, including negative/zero periods. Reversal is never ordinary Cash In. Existing Cash In reporting formulas remain unchanged.

### Additive capability

Transaction Detail adds `capabilities.cashOutRevision.available` alongside unchanged `cashInRevision.available`. It reuses a separate instance of the existing five-second, coalesced readiness cache. ACTIVE ADMIN + enabled + initialized/verified readiness are required; disabled, missing or failed readiness returns false without removing existing Detail data. CI and CO cached state are independent. Repeated Detail reads do not perform index discovery every time. Capability may be stale within its bounded interval and never grants authorization, source eligibility, reserved funds or permission to bypass commit checks. No frontend action forms are implemented.

## Verification environment and commands

The new opt-in harness is `apps/api/integration/cash-out-revision-posting.integration.mjs`; it is excluded from normal `npm test`. It requires the existing local test-only MongoDB replica set provisioned for repository integration work. It does not install MongoDB or provision production resources.

Safety gates before fixture writes: NODE_ENV=test; a new `zhr_co04_test_<32 hex>` namespace and exactly matching `ZHR_CO04_WRITE_APPROVAL`; rejection of ambient MongoDB target variables and NODE_OPTIONS; owner-only regular 0600 non-symlink configuration/credential files; pinned loopback 27019, replica-set identity and authenticated test runner; existing deployment/process fingerprint; absent namespace. An unguessable ownership marker gates reset/drop; service DB access is namespace-scoped. Password/JWT material exists only in memory and is not logged or committed. Finally, the harness closes its HTTP server, verifies ownership, drops only its synthetic database, verifies absence and closes its client. No unrelated process or deployment is stopped.

Run only after verifying that existing local isolated environment; no production URI or override is accepted:

```bash
node --input-type=module <<'JS'
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const name = 'zhr_co04_test_' + randomUUID().replaceAll('-', '');
const result = spawnSync(process.execPath,
  ['--test', 'apps/api/integration/cash-out-revision-posting.integration.mjs'],
  {env: {...process.env, NODE_ENV: 'test', ZHR_CO04_TEST_DATABASE: name,
    ZHR_CO04_WRITE_APPROVAL: name}, stdio: 'inherit'});
process.exit(result.status ?? 1);
JS
```

The CO-03 read integration uses its original independently guarded `zhr_co03_test_<32 hex>` namespace and matching CO03 variables, also freshly generated for this run. No previous namespace was reused. Test fixtures call actual isolated posting services; they never call production. Ordinary-service fixture clocks set `postedAt` on initial synthetic inserts only. Financial write injections and response-loss hooks are test-only.

### Fresh results

| Command / suite | Result |
| --- | --- |
| `node --test apps/api/test/cash-out-revision-domain.test.js` | 202 PASS |
| CO-03 read + reporting + frontend read test files | 84 PASS |
| `node --test apps/api/test/cash-out-revision-posting.test.js` | 113 PASS |
| CO-04 actual isolated MongoDB writer integration | 73 PASS (72 subtests + parent) |
| CO-03 actual isolated MongoDB read integration | 15 PASS (14 subtests + parent) |
| `npm test`: API | 3,561 PASS |
| `npm test`: frontend | 1,923 PASS |
| `npm test`: mounted DOM | 1 PASS |
| `npm test`: contracts | 21 PASS |
| `npm test`: total | 5,506 PASS, 0 failures/skips |
| `npm run build`: API, web, contracts | PASS |
| `node --check` on all pending JavaScript/MJS files, including untracked | 71 PASS |
| `git diff --check` and untracked `git diff --no-index --check` | PASS |

Focused suites overlap workspace counts. Opt-in MongoDB suites are separate and not included in 5,506. Other legacy opt-in integration harnesses were not rerun; ordinary CI/CO/Book Transfer/Reallocation and CI reversal/correction coexistence were exercised within the fresh CO-04 MongoDB harness. No browser or CO-05 mutation-UI evidence is claimed. Existing Vite warning remains: application chunk 563.28 kB (>500 kB); no bundle optimization performed.

Scenario coverage: full reversal, lower/higher correction, zero before/after, exact MAX_SAFE_INTEGER, missing guards, independently insufficient funds, intermediate overflow, exhausted/near-exhausted counters, inactive/archived owners/ancestors, corrupt/missing ledgers/ancestry, immutable originals/policies, repeated correction and replacement reversal, invalid source types, same-amount no-op, concurrent same-key and cross-actor claims, changed/cross-operation/cross-writer key conflicts, concurrent ordinary posting/CI reversal/correction/transfer/reallocation/hierarchy/rename/owner lifecycle, all rollback boundaries, stable transient retries, unknown result with/without receipt, actual HTTP response loss, chain boundary, disabled/unready gates, real cookie/session/Origin/RBAC, capability independence, stale preview revalidation and snapshot/majority command evidence. Read-only fingerprints cover preview/replay/rejected operations and reporting; valid writes necessarily change owned synthetic balances/ledgers.

## Protected scope and change inventory

Initial 66-file hashes were captured before implementation. 65 remain byte-identical; the only changed initial pending file is `financial-transaction-read-routes.js`, for the separately approved Cash Out capability wiring. CO-03 formulas, DTO financial fields, validators, frontend and CSV code remain identical to the CO-04 starting worktree.

Of the existing 53 protected-file hashes, 48 remain identical. The five authorized exceptions are `app.js`, `server.js`, `allocation-balance-domain.js`, `allocation-balance-guard-repository.js`, and `allocation-ledger-repository.js`, exactly the application wiring and dedicated Allocation credit extensions described above. Of all 479 tracked baseline files, 473 remain identical; the sixth changed tracked file is the Detail capability file. Physical guard/ledger, all ordinary posting services, CI domain/planner/service/recovery, policy/snapshots, hierarchy administration and auth/session implementations remain identical.

CO-02-A02 was **not needed**: ordinary and dedicated writer paths are separated. The CO-02 test file has no CO-04 diff; all unrelated assertions and 202 cases remain intact. SHA-256 before/after CO-04:

| File | Identical SHA-256 |
| --- | --- |
| cash-out-revision-domain.js | `846ca11172a8151bdf86b10360fdb644a9ac8ab0a7063c86b2aa152acca1042d` |
| cash-out-revision-domain.test.js (approved A01 state) | `3e20ff2e260aae840ad0cc52d72c63fa2bb29cb84f40fb5b6ecf8793f4b9a6cb` |
| cash-out-reversal-correction.md | `15e0d59175e03299f9b581280e805d633a7ecc251393ac48c236d75988291578` |

CO-04 adds 10 files: the six writer modules above, `apps/api/test/cash-out-revision-posting.test.js`, `apps/api/test-support/cash-out-revision-posting-fixtures.js`, `apps/api/integration/cash-out-revision-posting.integration.mjs`, and this document. It modifies the six tracked files listed above. No dependencies, environment files, fixture database dumps, credentials, generated assets or frontend files are added by CO-04. Earlier approved CO-02/CO-03 pending files remain uncommitted.

## Limitations and next-stage gates

- Writer remains disabled by default; enabling it locally in a verified synthetic test does not activate any deployed writer.
- No production access, index provisioning, recovery, deployment, commit or push occurred. No real financial data was read or mutated.
- Natural replica-set failover and process-crash durability are not independently verified. Injected driver errors, atomic rollback and TCP response loss are narrower evidence.
- Production index/load/performance acceptance remains outstanding. Full component checks at every anchor are bounded but can be costly; the 31-correction fixture tests correctness, not latency acceptance. No production query optimization was introduced.
- Concurrent lifecycle and DDL limitations above remain explicit; readiness and capability are not locks or reservations.
- No historical balance or policy entitlement reconstruction is added. Existing independent-report snapshot/cutoff limitations remain.
- Before production activation: separately approve deployment, verify backup/restore, provision/verify exact existing unique partial indexes with an authorized operator, establish reader-compatible rollback/recovery after new types persist, and complete operational acceptance. No deployment config was edited here.
- CO-05 requires separate approval for frontend actions: fail-closed capability parsing plus transaction eligibility, explicit read-only preview and confirmation, integer-safe amounts, reason validation, same-key uncertain-outcome recovery, independent loading/duplicate-submit protection, stale/session/unmount guards, browser and accessibility acceptance. No CO-05 work is authorized by this implementation.
