# Cash Out revision — CO-07 release preparation

**Production closure update — 6 December 2026 (WIB): CO-01 through CO-08 CLOSED; ZHR-FIN-FEATURE-002 CLOSED / DEPLOYED / PRODUCTION ACCEPTED, with documented exceptions.** Based on operator-supplied evidence and developer confirmation of 15/15 grouped production checks. Backup/restore: **SKIPPED — USER APPROVED** for FEATURE-002, not PASS. The agent did not access production. Earlier stage-local pending statuses and runbooks below are preserved as historical records; the [production closure addendum](#production-closure--co-08-and-zhr-fin-feature-002-closed) records the final outcome. Production remains deployed at `42529c220fcea43b37c2228b48281e5454b1e2cf`; this documentation-only change requires no deployment.

## Final developer acceptance and release verification — 5 December 2026 (WIB)

**Manual functional acceptance: PASS. Manual visual acceptance: PASS. Developer-confirmed grouped checks: 20/20 PASS. CO-05, CO-06 and CO-07: CLOSED.** These are the developer's explicit manual acceptance results, not independently automated visual observations. The automated browser connector remained unavailable; no screenshots or automated browser evidence are asserted. The original detailed CO-07 checklist has 25 individual steps; the developer's 20 grouped checks are a separate acceptance grouping, not a rewritten test count.

This final record supersedes the earlier stage-local PENDING/READY status below. Earlier dated preparation records, detailed checklist, financial evidence, approved fixes and limitations remain historical evidence. Commit/push is approved subject to the successful verification recorded here; production access, deployment and writer activation remain **NOT APPROVED**.

### Ownership-verified manual environment cleanup

The actual pre-cleanup runner was verified as PID63475 executing `/tmp/zhr-co07-manual.mjs`, with repository working directory and exactly four owned loopback listeners: frontend4182/4183 and API53400/53432. Its wrapper was PID63474. The approved STOP marker was used for `zhr_co07_test_f78cb25cb8df492dabd020d0c91e01ec`; no broad kill or manual database-drop command was used.

Cleanup completed at **5 December 2026, 20:55:59 WIB** (`2026-12-05T13:55:59.440Z`). The runner reverified the isolated deployment fingerprint and both database ownership markers, checked original transaction/ledger/policy immutability, and successfully reconciled final ledger sequences, before/after transitions, non-negative balances and guard counters for every synthetic owner. Only then did it drop and verify absence of these two owned databases:

- `zhr_co07_test_f78cb25cb8df492dabd020d0c91e01ec_enabled`
- `zhr_co07_test_f78cb25cb8df492dabd020d0c91e01ec_disabled`

`completed.json` reports `closed:true`, `productionAccess:false`, and both `originalsUnchanged:true` / `removed:true`; no `cleanup-blocked.json` exists. SHA-256: `f9e9001729cb306edec313423ed33b93c3fc3f7a6fddce9799b060b98ecbc351`. This file is private ignored runtime evidence, not a release artifact. Both runner/wrapper terminated, and all four owned ports no longer listen. Manual URLs/credentials below are retired historical setup references; the environments are **STOPPED and CLEANED**. No unrelated database, process or file was removed. Ignored runtime audit files remain local and are not committed.

### Fresh final verification, separate from prior integrations

| Check | Fresh result |
| --- | --- |
| API node suites | 3,561 PASS |
| Frontend node suites | 2,135 PASS |
| Existing mounted DOM workflow | 1 PASS |
| Contracts | 21 PASS |
| `npm test` full workspace | **5,718 PASS**, zero failures, cancellations or skipped tests |
| `npm run build` API/web/contracts | PASS |
| All pending JS/MJS syntax | 83/83 PASS |
| Tracked/untracked whitespace and `git diff --check` | PASS |
| Protected API against CO-06 combined baseline | 97/97 identical |
| Protected contracts against CO-06 combined baseline | 8/8 identical |

The 17/17 financial categories, CO-07 36 HTTP/report/CSV checks and previous isolated integration results remain **carried-forward** evidence, not fresh final integration runs. No fixtures were recreated for finalization. Suites overlap; counts are not unique scenarios. Existing Vite warning remains **592.41 kB**. Only these two acceptance documents changed during finalization; all95 other approved files match the 97-file CO-07 finalization-entry hash inventory. Source, tests, planner, writer/readers, financial contracts and dependencies were not edited. Exact release scope remains97 files; original entry diff +5,585/−210 changes only by the expected documentation updates.

CO-02-A01 remains the sole phase-specific domain test amendment; A02 was not required. The CO-06 receipt enrichment fix and all prior financial acceptance evidence remain preserved. Both flags are independent; CO writer still defaults to disabled. No production environment, secret, fixture manifest, STOP/completed marker, generated output or database dump is included in the release.

### Remaining production gates

Production performance remains unverified/not accepted; near-limit graph validation can be expensive (prior single synthetic terminal commit about3.77s). Natural failover and actual process-crash durability are unverified. sessionStorage is tab/session scoped. Existing CI chain-limit error handling and Vite bundle warning remain backlog. Fresh production index/readiness verification, FEATURE-002 backup/restore decision and separate deployment/writer activation approval remain required. The earlier FEATURE-001 backup waiver does not carry forward. Retain reader-compatible recovery once COR or linked CO replacements exist; never delete committed entries, rewind guards or blindly restore over later legitimate transactions.

Production configuration must preserve `CASH_IN_REVISION_WRITES_ENABLED=true`; initial reader-compatible deployment must explicitly set `CASH_OUT_REVISION_WRITES_ENABLED=false`. The existing index checker covers all ten shared specifications, including the two historical `uq_cash_in_revision_*` relationship names; no duplicate indexes are required. The exact private-config verification, two-stage rollout, isolated backup/restore verification and emergency CO-only disable procedure remain in the [release runbook](cash-out-revision-release-preparation.md#future-production-operator-runbook--do-not-execute-in-co-07). None was executed during finalization. No production data was accessed or modified.

---

## Original stage record — preserved historical evidence

Recorded 5 December 2026 (WIB). **READY for developer manual acceptance; visual acceptance PENDING.** CO-05/CO-06 are functionally approved. This record does not close visual acceptance or authorize commit, push, deployment, production access or production writer activation. No application or approved test implementation changed during CO-07.

## Baseline, scope and evidence identity

- Actual branch `main`; HEAD `32e91cc1aa77df055c70485d61c9a07e39f02d6e`.
- Entry: 58 modified / 38 untracked, 96 files, nothing staged. Complete diff including untracked: **+5,114 / −210** (tracked +388/−210; untracked +4,726).
- All 96 entry hashes and all 479 tracked working-file hashes still match the CO-07 capture. These are comparisons against the **entry working tree**, not a claim that approved pending changes match Git HEAD.
- CO-07 adds only this documentation file: final 58 modified / 39 untracked, 97 pending, nothing staged. The 96-file SHA-256 inventory is appended below. This document intentionally excludes its own self-referential hash.
- Local review evidence: `/tmp/co07-complete-release.diff`, `/tmp/co07-pending-baseline.json`, `/tmp/co07-tracked-baseline.json`, `/tmp/co07-verification.json`, `/tmp/co07-workspace.log`, `/tmp/co07-build.log`, `/tmp/co07-http-evidence.json`. These are ephemeral operator evidence, not shipped artifacts. Inventory hashes below preserve source identity without depending on those files remaining available.

Authoritative contracts: [CO-02](../design/cash-out-reversal-correction.md), [CO-03](../design/cash-out-revision-read-compatibility.md), [CO-04](../design/cash-out-revision-posting.md), [CO-05](../design/cash-out-revision-frontend.md), [CO-06 financial acceptance](cash-out-revision-final-acceptance.md). Earlier dated stage statements remain stage evidence, not new approval restrictions or current production observations.

Complete scope review covers typed reader dispatch, relationship validation, public serializers, gross/net reporting, six CSVs, dedicated writer and readiness/routes, the three narrow Allocation extensions, frontend recovery/receipt enrichment and associated tests/docs. Untracked files were included explicitly, not treated as implicitly approved merely because untracked. No dependency/lockfile, deployment/environment configuration, production index declaration, generated bundle, database dump or unrelated refactor is pending. Four scanner hits in integration tests are URI **templates** using local synthetic credentials loaded from protected ignored files, not embedded passwords or production addresses. The local runtime runner/manifests are ignored under `infra/m033b/.local/`; they are not release files.

### Financial and read-side review

- CO-02 planner performs exact persisted original debit inversion, reversal IN before replacement OUT, BigInt arithmetic and intermediate/final safe bounds. Source and historical policies remain immutable. Physical and Allocation are separate dimensions of the same money.
- Ordinary writers still reject `CASH_OUT_REVERSAL`. Only the new dedicated Allocation IN methods accept that type; existing CI reversal OUT and ordinary Allocation behavior remain intact.
- CO-04 uses primary snapshot transactions, majority commit, existing fence/CAS, actor/key replay, global source/replacement uniqueness, rollback and explicit uncertain-outcome recovery. Authoritative readiness/ACTIVE ADMIN/exact Origin are enforced independently of informational capabilities and preview.
- Prospective components are checked before inserts; persisted component and every public anchor are checked before commit. CO supports 31 corrections and terminal full reversal within 64 records, failing closed beyond supported budgets. Existing CI bounds are not rewritten.
- CO-03: ordinaryCashOut + replacementDebits = grossCashOut; netCashOut = grossCashOut − positive reversalCredits. Negative net is valid; guards remain non-negative. COR is not ordinary CI. Legacy gross fields retain their meanings; strict additive contracts reject malformed partial metrics. No current-policy recalculation. Cash Flow/Account Movement/Allocation Movement CSV v3, Cash Out Summary v2, two balance CSVs v1.
- Frontend only exposes eligible actions for ACTIVE ADMIN with matching independent capability. Preview is not a reservation. Frozen intent/key, explicit confirmation, session generation, same-key manual recovery and independent CI/CO slots remain authoritative. Receipt balances come from posted ledgers, never stale preview/current balance substitution.
- CO-06 enrichment correction remains: validate source compensation/resolution and exact R/P Allocation type plus optional Physical type. No backend/receipt DTO change. Before 8/13 PASS and 5 failures; corrected 13/13, plus 11 adapter regressions = 24 PASS. Service SHA-256 `3ab47f5e1a55cfa96a380262248ece69f666a2631ad955809f2478bf29d7fbfa`.

## Protected-scope results and authorized exceptions

| Comparison baseline | Result | Authorized differences |
| --- | --- | --- |
| CO-07 entry pending files | 96/96 identical | None |
| CO-07 entry tracked working files | 479/479 identical | None |
| CO-06 entry tracked working files | 479/479 identical | None |
| CO-06 entry pending files | 92/93 identical | Only frontend `cash-out-revision.js` enrichment fix |
| CO-06 combined production inventory | API 97/97; contracts 8/8 identical | None |
| CO-05 entry pending files | 79/81 identical | `financial-transactions.js` capability parsing; Detail view mounting |
| CO-05 entry tracked working files | 474/479 identical | Previous two; `api.js` opt-in allowlisted error outcome; two legacy CI/Detail mounted import maps |
| CO-04 entry pending files | 63/66 identical | Detail read route capability; subsequent two frontend files above |
| CO-04 entry tracked working files | 468/479 identical | Six backend wiring/extensions and five frontend/test exceptions below |
| CO-03 protected manifest | 48/53 identical | app.js, server.js and three dedicated Allocation extension files |

The six CO-04 backend exceptions are `apps/api/src/app.js`, `server.js`, `modules/transactions/financial-transaction-read-routes.js`, and `modules/allocations/{allocation-balance-domain,allocation-balance-guard-repository,allocation-ledger-repository}.js`. Five later tracked frontend/test exceptions are `apps/web/src/services/{api,financial-transactions}.js`, `src/views/FinancialTransactionDetailView.vue`, `test-support/cash-in-revision-live-dom.mjs`, and `test/transaction-detail-view.test.js`. These are reviewed approved changes, **not** byte-identical-to-HEAD claims. Read/report/CSV changes against HEAD belong to CO-03; their unchanged stage content is covered by the entry manifests.

CI revision planner/service/readers/recovery/component, ordinary CI/CO, Book Transfer, Reallocation, Physical guard/ledger, Allocation Policy, auth/session and BUG-001 hierarchy metadata revision fix remain preserved. The narrow dedicated Allocation additions do not broaden ordinary posting permission. No revision counter, hashing contract or policy snapshot rewrite is added.

**CO-02-A01 only:** original test SHA-256 `96a5e748d2fd072ef29aa07d9bb79f8697eb0e1c7e7fee29c8c0a63a35decef8`; current `3e20ff2e260aae840ad0cc52d72c63fa2bb29cb84f40fb5b6ecf8793f4b9a6cb`. Restoring the original negated read-enum assertion reproduces exactly the original hash. All other assertions remain unchanged. CO-02 domain `846ca11172a8151bdf86b10360fdb644a9ac8ab0a7063c86b2aa152acca1042d`; design `15e0d59175e03299f9b581280e805d633a7ecc251393ac48c236d75988291578`, both unchanged. CO-02-A02 is unnecessary: no ordinary Allocation writer is authorized to write COR.

## Fresh CO-07 verification

| Verification | Result |
| --- | --- |
| `npm test` API | 3,561 PASS |
| Frontend node suites | 2,135 PASS |
| Existing mounted DOM workflow | 1 PASS |
| Contracts | 21 PASS |
| Full workspace total | **5,718 PASS**, zero failures/cancellations/skips |
| `npm run build` API/web/contracts | PASS |
| `node --check` all pending JS/MJS, including untracked | **83/83 PASS** |
| `git diff --check` and tracked/untracked whitespace/conflict-marker review | PASS |
| Entry hash/protected-scope comparisons | PASS, authorized exceptions above |
| Two local environments: health/readiness, actual user login/capabilities, reporting JSON and all six CSVs | **36 checks PASS** |

The 36 HTTP checks include both variants, all three roles' Detail capabilities, VIEWER report denial, ADMIN six report JSON and six CSV responses in each environment. Login itself is additionally asserted for all six users; CSV BOM bytes are verified. They do not replace browser interaction or OS download completion. Vite build emits existing **592.41 kB** application-chunk warning (gzip 159.41 kB); no bundle optimization is included.

### Carried-forward isolated evidence — not rerun or claimed fresh in CO-07

CO-02 focused 202; CO-03 core 84 and real Mongo reader 15; CO-04 writer/HTTP 113 and real Mongo 73; CO-05 frontend 188 (44 mounted) and mounted/HTTP/Mongo 12; CO-06 acceptance/shared-error 24 and mounted/HTTP/Mongo 24. Financial acceptance categories **17/17 PASS** are retained from CO-06. Suites overlap; totals are not unique scenario counts. Existing CI regression 126 and ordinary CO 142 are retained; their workspace tests run again within fresh 5,718.

CO-06 acceptance evidence SHA-256 `ecf63ff021bd8b2c848633bc464bfc17a21934895111022eb8eb221c30a68592`; cleanup `8252d893081edc40fb96c677508bc4d44ebe2999f6c957e7bcb5968d2fe7a2b0`. Its prior isolated namespace was cleaned and was not reused. CO-07 uses a newly generated namespace below.

## Running local manual acceptance environment

**Historical setup: synthetic only; it was left RUNNING for developer review and is now STOPPED/CLEANED as recorded above.** Actual Vite frontend, HTTP backend and fingerprint-verified isolated test replica set; no mocks for financial services. No real application environment file changed. Both ADMIN accounts are ACTIVE; actual login and capability reads succeeded.

| Variant | Browser origin | API listener | CI writer | CO writer |
| --- | --- | --- | --- | --- |
| Enabled | http://127.0.0.1:4182 | 127.0.0.1:53400 | true | true |
| Disabled | http://127.0.0.1:4183 | 127.0.0.1:53432 | true | false |

Retired synthetic users (the password is intentionally omitted from the finalized release record):

- ADMIN: `admin@co07.example.invalid`
- FINANCE: `finance@co07.example.invalid`
- VIEWER: `viewer@co07.example.invalid`

These were disposable synthetic users, not production accounts. Both databases have now been removed; previous logins are no longer usable. Cookie names are separate by environment so simultaneous localhost tabs do not replace the other environment's login. Authentication secrets are random in memory, not in this document.

Ownership ID: `zhr_co07_test_f78cb25cb8df492dabd020d0c91e01ec`; runner PID `63475`. The transient ownership token is omitted from this finalized release record. Deployment fingerprint `58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d`; pinned local test host 127.0.0.1:27019 and replica set `zhr_m033b_test_rs`. Databases are exactly ownership ID + `_enabled` / `_disabled`, confirmed absent before seeding and marked with matching private ownership records. Startup verifies private file owner/mode/non-symlink, live deployment identity and exact test principal before writing. No ambient Mongo URI/database or NODE_OPTIONS is accepted. Listeners bind only 127.0.0.1. Vite denies private fixture/config paths.

Runtime folder: `infra/m033b/.local/zhr_co07_test_f78cb25cb8df492dabd020d0c91e01ec/`; `browser.json` (0600) contains credentials, all fixture IDs, initial immutable hashes and totals. `manual-runner.mjs` is the retained local ephemeral runner (0600), outside release scope. It uses declared repository dependencies and existing identity checker; it is not a new supported production command. Test Mongo credentials remain private in the pre-existing local harness configuration. Do not publish/copy that directory. It is ignored by Git.

### Independent fixture operations

Each case has its own Physical Account, GROUP and source LEAF. **P/L means Physical/Allocation, not their sum.** Values below are Rupiah. Initial balances are measured, not inferred only from planned arithmetic. Use each operation on its named fixture; successful posting consumes eligibility. Cancelled previews do not consume it. Do not change hierarchy/status/policy while validating these scenarios. For CI, the final active fixture policy targets the independent CASH_IN_REVERSE LEAF; correction/reversal uses persisted entries, not that current policy.

| Enabled fixture | Source amount | Initial P/L | Suggested operation | Expected final P/L |
| --- | ---: | --- | --- | --- |
| ORDINARY | 100,000 | 50,000 / 50,000 | Inspect both actions; preview/cancel | unchanged |
| LOWER | 100,000 | 50,000 / 50,000 | Correct to 90,000 | 60,000 / 60,000 |
| HIGHER | 100,000 | 50,000 / 50,000 | Correct to 110,000 | 40,000 / 40,000 |
| REVERSE | 100,000 | 50,000 / 50,000 | Full reversal | 150,000 / 150,000 |
| INSUFFICIENT_PHYSICAL | 100,000 | 10,000 / 50,000 | Correct to 140,000 | reject Physical insufficiency; unchanged |
| INSUFFICIENT_ALLOCATION | 100,000 | 50,000 / 10,000 | Correct to 140,000 | reject Allocation insufficiency; unchanged |
| CORRECTED source | 100,000 | 60,000 / 60,000 | Source actions hidden, inspect linked R/P | unchanged |
| CORRECTED replacement | 90,000 | 60,000 / 60,000 | Full reversal of replacement | 150,000 / 150,000 |
| REVERSED source | 100,000 | 150,000 / 150,000 | Actions hidden | unchanged |
| CASH_IN_CORRECT | 100,000 | 100,000 / 100,000 | Existing CI correction to 90,000 | 90,000 / 90,000 |
| CASH_IN_REVERSE | 100,000 | 100,000 / 100,000 | Existing CI full reversal | 0 / 0 |

Correction preview on LOWER/HIGHER shows reversal-first intermediate 150,000 in each dimension. Physical-insufficiency case would reach 110,000 Physical /150,000 Allocation before proposed debit140,000; Allocation-insufficiency reaches150,000 Physical /110,000 Allocation. Thus each rejection is independent. Neither preview commits a partial credit. Replacement full reversal above is an alternative to correcting it to85,000 (which would leave65,000/65,000); do not expect both on the same already consumed replacement. CI corrections must be positive and different from source; original balances remain immutable ledger history.

Disabled environment has its own identical starting amounts/balances and historical correction/reversal records seeded **before** exposing the disabled HTTP writer. Its CO actions must be absent even on eligible ORDINARY/replacement; CI actions remain available. It does not share funds or records with the enabled variant.

Before manual writes, each environment has23 transactions, ten immutable historical funding policies, hierarchy revision21, active policy10. December2026 expected report metrics: ordinaryCO800,000 (8), replacement90,000 (1), grossCO890,000 (9), reversalCredits200,000 (2), **netCO690,000**, activity11; gross/netCI1,400,000, netExternal710,000; internal BT40,000 and Reallocation40,000 separate. Legacy totalCashOut remains gross890,000. After each accepted synthetic write refresh reports; initial totals then intentionally change. Current balances reconcile independently per owner with ledger sequence/counter. Initial immutable transaction/ledger/policy hashes: enabled `bb55a8396b811f464469ed8447ca62a439c51921bc278856f2c51f5bed09b6dc`; disabled `1d20a7c410a0492553318cdc4ca66cf00fd878abc9d2c2c11a5c4acbb2d63bc0`.

### Exact fixture links

| Variant / fixture | Transaction Detail |
| --- | --- |
| enabled / ORDINARY | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2b5f |
| enabled / LOWER | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2b69 |
| enabled / HIGHER | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2b73 |
| enabled / REVERSE | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2b7d |
| enabled / INSUFFICIENT_PHYSICAL | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2b87 |
| enabled / INSUFFICIENT_ALLOCATION | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2b91 |
| enabled / CORRECTED | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2b9b |
| enabled / eligible replacement | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2b9f |
| enabled / CORRECTED compensation | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2b9e |
| enabled / REVERSED | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2bab |
| enabled / REVERSED compensation | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2bae |
| enabled / CASH_IN_CORRECT | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2bb5 |
| enabled / CASH_IN_REVERSE | http://127.0.0.1:4182/transactions/6b14117c7efeb4797eac2bbc |
| disabled / ORDINARY | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c15 |
| disabled / LOWER | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c1f |
| disabled / HIGHER | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c29 |
| disabled / REVERSE | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c33 |
| disabled / INSUFFICIENT_PHYSICAL | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c3d |
| disabled / INSUFFICIENT_ALLOCATION | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c47 |
| disabled / CORRECTED | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c51 |
| disabled / eligible replacement | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c55 |
| disabled / CORRECTED compensation | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c54 |
| disabled / REVERSED | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c61 |
| disabled / REVERSED compensation | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c64 |
| disabled / CASH_IN_CORRECT | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c6b |
| disabled / CASH_IN_REVERSE | http://127.0.0.1:4183/transactions/6b14117e7efeb4797eac2c72 |

### Manual checklist — developer confirmation pending

1. Login as synthetic ADMIN; also inspect FINANCE/VIEWER restrictions without posting.
2. Open History; check ordinary CO, COR and Replacement Cash Out labels.
3. Open ORDINARY Detail; both eligible revision actions appear only in enabled variant.
4. Open Correct Transaction; unchanged account/LEAF/business date/description are readable.
5. Cancel; open Reverse Transaction; no replacement amount field.
6. On LOWER enter90,000 and reason; validate empty/same/malformed amounts locally.
7. On REVERSE enter reason; no mutation before explicit confirmation.
8. Preview authoritative P/L balance impacts; source50,000, credit100,000, intermediate150,000.
9. Correction order is reversal IN then replacement OUT; finalLOWER60,000/HIGHER40,000.
10. Explicitly confirm once; disabled/loading prevents duplicate dispatch.
11. Verify successful correction receipt and actual posted ledger balances; original remainsPOSTED/CORRECTED.
12. Verify REVERSE receipt and final150,000 per owner; originalPOSTED/REVERSED.
13. Navigate original/reversal/replacement links; IDs and amounts remain consistent.
14. Resolved CORRECTED and REVERSED source actions are hidden after refresh.
15. Existing CORRECTED replacement90,000 remains eligible; reverse once to150,000.
16. Physical-only140,000 correction rejects with Physical guidance, no change.
17. Allocation-only140,000 correction rejects with Allocation guidance, no change.
18. Disabled origin ORDINARY/replacement exposes no CO actions; reads/reports remain usable.
19. CI correction/reversal actions work independently in both variants, using own CI fixtures.
20. Overview uses Net Cash Out690,000 initially; COR is adjustment IN, not Cash In.
21. Inspect Cash Out Summary, Cash Flow, balance/movement reports and six CSV downloads; reconcile after each operation.
22. Desktop: controls, dialogs, receipt and long identifiers remain readable without page overflow.
23. Mobile/narrow viewport: scrollable tables/modal content and fixed action access work.
24. Dark theme: text, error, focus, badges and contrast are usable.
25. Keyboard: Tab focus trap, visible focus, Escape/cancel, focus restoration and table overflow; browser refresh/session recovery must not auto-post.

Actual browser connector inventory again returned `Browsers: Error: The browser access host is unavailable`; native application inventory alone is not controlled browser evidence. **No screenshots, browser interaction PASS, OS download completion or manual visual PASS are claimed.** Mounted/HTTP tests are not substitutes. Record developer acceptance separately after review.

### Safe STOP and cleanup verification — only after manual review

Run from repository root; do not kill shared MongoDB, delete arbitrary directories, run broad pkill, or drop a database manually:

```bash
touch infra/m033b/.local/zhr_co07_test_f78cb25cb8df492dabd020d0c91e01ec/STOP
```

The runner closes only its two Vite and two API servers, re-verifies deployment and each ownership marker, checks original transaction/ledger/policy immutability and all owner ledger/guard reconciliations, then drops **only** its two owned synthetic databases. Failed evidence/ownership checks fail closed and retain data for investigation; do not bypass `cleanup-blocked.json`.

After completion (not executed now):

```bash
node --input-type=module - <<'JS'
import fs from 'node:fs'; import assert from 'node:assert/strict';
const name='zhr_co07_test_f78cb25cb8df492dabd020d0c91e01ec';
const folder='infra/m033b/.local/'+name;
assert.ok(!fs.existsSync(folder+'/cleanup-blocked.json'));
const result=JSON.parse(fs.readFileSync(folder+'/completed.json','utf8'));
assert.equal(result.name,name); assert.equal(result.closed,true);
assert.equal(result.productionAccess,false);
assert.deepEqual(result.cleaned.map(x=>x.databaseName).sort(),[name+'_disabled',name+'_enabled']);
assert.ok(result.cleaned.every(x=>x.removed===true&&x.originalsUnchanged===true));
console.log('Owned synthetic databases removed; original evidence preserved.');
JS
```

`completed.json` is created only after authenticated absence verification and Mongo client close. Local private runtime manifests are retained for audit; no unrelated files/processes/databases are deleted. Confirm all four exact localhost ports no longer listen, using `lsof -nP -iTCP:4182 -iTCP:4183 -iTCP:53400 -iTCP:53432 -sTCP:LISTEN`. No cleanup PASS is claimed while the environment is intentionally running.

## Future production operator runbook — DO NOT EXECUTE IN CO-07

All commands in this section are instructions for an approved future operator, not operations performed by this task. The following are **owner-reported historical** facts: `/srv/zhr-finance`, HTTPS `https://finance.zhrleather.com`, systemd `zhr-finance`, MongoDB service `mongod`, database `zhr_finance_v2`, code commit `68a09df8d0bf26233ee2d11381435721fe14cd86`, CI writertrue. Repository HEAD32e91… also contains earlier production-closure documentation. Current VPS state, environment-file path, process user, Node binary, ExecStart, database URI and backup topology have **not** been freshly observed.

### 0. Gates and private configuration discovery

Require completed developer visual acceptance, reviewed commit/push approval, separately approved deployment window/release SHA and recovery owner. Do not deploy the pending tree. Production performance remains unaccepted; owner must explicitly resolve that release gate without rewriting it as a measured PASS.

```bash
cd /srv/zhr-finance
git branch --show-current
git rev-parse HEAD
git status --short
sudo systemctl show zhr-finance -p User -p Group -p WorkingDirectory -p EnvironmentFiles -p FragmentPath --no-pager
sudo systemctl is-active zhr-finance mongod nginx
curl --fail --silent --show-error http://127.0.0.1:3000/health
curl --fail --silent --show-error http://127.0.0.1:3000/ready
node --version
npm --version
```

STOP on dirty/non-main/unexpected deployed commit, unhealthy service, unsupported Node(<24)/npm(<11), unreviewed topology or unresolved gates. Record rollback reader-compatible release SHA privately. Inspect ExecStart/EnvironmentFile precedence privately; never paste secret-bearing unit content or use `systemctl show -p Environment`, shell tracing, `printenv` or URI argv. Identify `SERVICE_ENV_FILE` and `SERVICE_USER` from **actual** service configuration; these names below are required operator inputs, not assumed paths. If systemd/Node env-file syntaxes or overrides differ, stop and establish an equivalent private loader rather than source untrusted shell text. Preserve AUTH_JWT_SECRET/cookie/origin/session settings and all unrelated values; verify target URI privately and explicit `MONGODB_DATABASE=zhr_finance_v2`. Do not use a production URI in local tests. Existing Nginx/static/SPA delivery stays intact.

### 1. Backup and restore gate — PENDING

No verified backup is claimed. FEATURE-001's previous owner waiver **does not extend to FEATURE-002**. Obtain an explicit deployment-stage backup/restore decision. Preferred bounded personal-app procedure below requires a maintenance window and **verified absence of every writer**, including other tools/API processes. If that cannot be guaranteed, STOP and obtain a topology-appropriate consistent backup plan; do not take a concurrent per-collection dump and call it atomic.

1. Verify installed `mongodump --version` / `mongorestore --version`, server compatibility, private disk/off-host capacity and restrictive operator-owned backup destination. No tools are installed by CO-07.
2. Prepare separate0600 MongoDB Database Tools config files: `DUMP_CONFIG` points to the verified production replica-set source with backup-only privileges; `RESTORE_CONFIG` points to a **different, positively verified isolated empty restore replica set**. No live/staging/development financial target. Review URI database/CLI option consistency privately. Never put passwords in command arguments/logs or the repository.
3. Drain requests, reconcile any uncertain financial intents using their original keys, record the stable recovery point, stop `zhr-finance` in the approved maintenance window, and independently prevent every other write client. Verify no in-flight commits remain. Preserve CItrue/COfalse intended flags for subsequent restart; do not alter financial data.
4. Execute only after all gates/variables are verified:

```bash
umask 077
: "${DUMP_CONFIG:?verified private source config required}"
: "${RESTORE_CONFIG:?verified isolated restore config required}"
: "${BACKUP_DIR:?new private backup directory required}"
sudo systemctl stop zhr-finance
mongodump --config="$DUMP_CONFIG" --db=zhr_finance_v2 --out="$BACKUP_DIR"
# Destination has already been independently verified isolated and empty.
# Never use --drop or a production restore connection here.
mongorestore --config="$RESTORE_CONFIG" --nsInclude='zhr_finance_v2.*' "$BACKUP_DIR"
```

5. Verify successful exit, private per-file SHA-256 manifest, encrypted/off-host copy and retrieval checksum. On the isolated restore, verify collection counts, exact financial transaction and ledger content, sequences/guards, immutable policies, hierarchy/fence, all ten indexes and same-snapshot read/report/six-CSV consistency. Keep restored sessions isolated; do not send real email or run production posting. Compare read-only recovery-point fingerprints on both frozen source and restore. Record actual commands, target identity, hashes, elapsed time and restore findings privately. A dump exit alone is not restore acceptance.
6. Retain backup securely; allow deployment/restart only after owner accepts restore evidence or explicitly decides on the documented risk. Do not blindly restore it later over legitimate newer transactions. A live replica-set full dump with oplog replay is a different approved procedure; do not mix partial namespace restore with oplog replay.

Command references: [MongoDB mongodump](https://www.mongodb.com/docs/database-tools/mongodump/) and [MongoDB mongorestore](https://www.mongodb.com/docs/database-tools/mongorestore/). Actual tooling, topology and restore verification remain pending.

### 2. Stage 1 — reader-compatible release, CO OFF / CI ON

Privately edit the verified effective environment with `sudoedit "$SERVICE_ENV_FILE"`, setting exactly `CASH_OUT_REVISION_WRITES_ENABLED=false` and preserving `CASH_IN_REVISION_WRITES_ENABLED=true`. Resolve duplicate/inline override precedence; do not write a competing env file or rotate auth secrets. Default-off behavior is not a substitute for explicit production COfalse.

After approved commit exists, set the operator-provided full40-hex `RELEASE_SHA`; do not substitute pending workspace files. Fetching/install/build/restart below are **future deployment**, not authorized now:

```bash
cd /srv/zhr-finance
: "${RELEASE_SHA:?approved feature release SHA required}"
printf '%s\n' "$RELEASE_SHA" | grep -Eq '^[0-9a-f]{40}$' || exit 1
test "$(git branch --show-current)" = main || exit 1
test -z "$(git status --porcelain)" || exit 1
git fetch origin main
git cat-file -e "$RELEASE_SHA^{commit}" || exit 1
git merge-base --is-ancestor HEAD "$RELEASE_SHA" || exit 1
git merge-base --is-ancestor "$RELEASE_SHA" origin/main || exit 1
# Verify the approved commit inventory/parent against release acceptance before merge.
git show --stat --oneline "$RELEASE_SHA"
git merge --ff-only "$RELEASE_SHA"
npm ci
npm run build
# Run section 3 read-only index verification now; STOP on failure.
# Confirm effective CI=true and CO=false before the restart.
sudo systemctl restart zhr-finance
sudo systemctl is-active zhr-finance mongod nginx
curl --fail --silent --show-error http://127.0.0.1:3000/health
curl --fail --silent --show-error http://127.0.0.1:3000/ready
curl --fail --silent --show-error https://finance.zhrleather.com/health
curl --fail --silent --show-error https://finance.zhrleather.com/ready
```

Run the existing read-only index check below before restart while CI remains enabled; missing existing CI prerequisites must not be bypassed to start. If install/build fails, retain maintenance/disable state and use the approved recovery plan, not force-reset. The existing static delivery must serve new `apps/web/dist` and history fallback; privately verify Nginx routing rather than overwrite virtual hosts. Public health URLs require the existing proxy mappings; absence is an operational blocker, not permission to invent configuration.

Verify sanitized startup logs (`journalctl -u zhr-finance --since '<actual restart time>' --no-pager`, review privately), no errors, authenticated ACTIVE ADMIN Detail capabilities CItrue/COfalse, FINANCE/VIEWER bothfalse, historical CI/R/P and ordinary CO Detail/ledger, History, Dashboard, all six JSON/CSV reports, auth/session navigation. Preserve ordinary CO functionality and existing CI actions. Read-only inspection alone is not proof of a fresh financial post; any actual financial smoke requires separately authorized controlled business acceptance. CO routes must remain disabled, and no automatic posting/retry is permitted.

### 3. Exact existing production index verification — read only

Existing tool is sufficient: `cash-in-revision-indexes.mjs --check` calls `assertRevisionIndexes`; CO's `CASH_OUT_REVISION_INDEXES` is the same `REVISION_INDEXES` reference and `assertCashOutRevisionIndexes` delegates to that checker. No new checker, renamed/duplicate index or automatic provisioning is necessary. Operator verifies the private config target **before** connecting. Env-file must be compatible with Node and represent effective service values. Clear ambient URI/database/NODE_OPTIONS overrides; use actual verified runtime user/Node executable:

```bash
cd /srv/zhr-finance
: "${SERVICE_ENV_FILE:?verified effective private Node-compatible env file required}"
: "${SERVICE_USER:?verified service user required}"
sudo -u "$SERVICE_USER" env -u MONGODB_URI -u MONGODB_DATABASE -u NODE_OPTIONS \
  node --env-file="$SERVICE_ENV_FILE" apps/api/scripts/cash-in-revision-indexes.mjs \
  --check zhr_finance_v2
```

If the runtime user cannot read the existing file, use the authorized private operator context; do not loosen its permissions. The command must exit0; its historical success string says Cash In but all10 shared specs are checked. Every row requires unique=true, exact ordered keys/partial filter, non-sparse, non-hidden, no TTL, absent/simple collation. No partial filter unless specified:

| Collection | Exact existing name | Ordered key | Partial filter |
| --- | --- | --- | --- |
| financial_transactions | uq_financial_transaction_number | transactionNo:1 | none |
| financial_transactions | uq_financial_transaction_actor_key | postedBy:1, idempotencyKey:1 | none |
| physical_account_balances | uq_physical_account_balance_account | accountId:1 | none |
| physical_account_ledgers | uq_account_ledger_sequence | accountId:1, sequence:1 | none |
| physical_account_ledgers | uq_transaction_ledger_entry | transactionId:1, entryNo:1 | none |
| allocation_balances | uq_allocation_balance_allocation | allocationId:1 | none |
| allocation_ledgers | uq_allocation_ledger_sequence | allocationId:1, sequence:1 | none |
| allocation_ledgers | uq_allocation_ledger_transaction_entry | transactionId:1, entryNo:1 | none |
| financial_transactions | uq_cash_in_revision_source | reversesTransactionId:1 | reversesTransactionId: {$type:'objectId'} |
| financial_transactions | uq_cash_in_revision_replacement | correctionTransactionId:1 | correctionTransactionId: {$type:'objectId'} |

Readiness additionally requires writable replica-set primary, logical sessions, wire version>=13 and existing safe/unexhausted GLOBAL hierarchy revision/fence. The writer initialization and every preview/commit reuse `assertCashOutRevisionReadiness`. A separate read-only operator invocation of the **existing function** (no new tooling) can verify those prerequisites after checking the private target:

```bash
sudo -u "$SERVICE_USER" env -u MONGODB_URI -u MONGODB_DATABASE -u NODE_OPTIONS \
  node --env-file="$SERVICE_ENV_FILE" --input-type=module - <<'JS'
import {MongoClient} from 'mongodb';
import {assertCashOutRevisionReadiness} from './apps/api/src/modules/transactions/cash-out-revision-readiness.js';
if(process.env.MONGODB_DATABASE!=='zhr_finance_v2'||!process.env.MONGODB_URI)throw Error('Verified target required');
const client=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:5000});
try{await client.connect();await assertCashOutRevisionReadiness(client.db('zhr_finance_v2'));console.log('Shared index and CO prerequisites verified.');}
catch{console.error('Prerequisites unavailable; stop activation.');process.exitCode=1;}
finally{await client.close();}
JS
```

Missing specs/readiness stop activation. Obtain separate provisioning approval if needed; do not run `--provision`, set provisioning-approval env, create/rename/drop indexes as part of CO-07 or automatic startup. Check success does not freeze DDL; operators must prevent concurrent index removal and restrict runtime DDL permissions. No production check was performed here.

### 4. Stage 2 — separately approved controlled CO activation

Require developer acceptance, approved deployed reader-compatible release, backup decision/restore evidence, fresh exact10-index/full-readiness PASS, healthy API, preserved CI availability, unresolved-intent reconciliation and explicit owner **writer activation approval**. Record production performance as unverified/blocked unless separately accepted. In verified effective private env set `CASH_OUT_REVISION_WRITES_ENABLED=true`, keep CItrue; restart `zhr-finance`. Re-run Stage1 health/readiness/log checks and independent capabilities (ADMIN CItrue/COtrue; othersfalse). Then owner-approved controlled correction/reversal/receipt/report/CSV reconciliation must demonstrate original immutable records, both owner balances, no duplicate roots and read-only consumers. Capture actual IDs/results privately; never fabricate production posting evidence. Stop activation on any unexpected error.

### 5. Emergency CO disable and reader-compatible recovery

Privately set CO flagfalse and CItrue in the verified effective env, then:

```bash
sudo systemctl restart zhr-finance
sudo systemctl is-active zhr-finance
curl --fail --silent --show-error http://127.0.0.1:3000/health
curl --fail --silent --show-error http://127.0.0.1:3000/ready
```

Check authenticated ADMIN CItrue/COfalse, sanitized logs, existing R/P Detail/History/reports/CSV. Do not silently disable CI. If CI readiness itself fails, stop and resolve that independent issue rather than weaken enforcement. Pending CO intent/key stays intact; disabled writer does not resolve uncertain commits. Reconcile History/receipt using original actor/key after authorized readiness restoration; no auto-retry/new key.

Once any `CASH_OUT_REVERSAL` or linked CO replacement is persisted, **never roll back to pre-CO readers**. Even if CO is disabled, keep compatible readers and shared indexes; prefer forward fix or an explicitly verified compatible release. Preserve append-only transactions/ledgers and exact guard history. Never delete committed operations, manually rewind guards, recompute policies, or blindly restore an old backup over newer legitimate business transactions. Before any rollback, separately verify persisted type/link presence through an authorized private read and validate candidate reader compatibility. This task performs neither recovery nor deployment.

## Remaining gates and recommendation

- Developer manual functional/desktop/mobile/dark/keyboard visual acceptance: **PENDING**, environments ready.
- Automated browser connector: **UNAVAILABLE**, no fabricated screenshot or visual PASS.
- Commit/push: separate approval required; proposed future message `feat(transactions): add cash out reversal and correction`.
- Production deployment and CO activation: **NOT AUTHORIZED**; no production access occurred.
- Backup/restore: **PENDING**, previous CI waiver not inherited. Exact production readiness/index verification: **PENDING**.
- Production performance: **NOT ACCEPTED / BLOCKED**. Near-bound CO 63-record preview367.29ms and terminal commit3,769.76ms were single prior synthetic observations, not load/SLA evidence. CI existing chain-limit INTERNAL_ERROR behavior remains documented backlog; CO structured limits are separate.
- Natural failover and real process-crash durability: not independently verified. Injected/response-loss tests do not prove them.
- sessionStorage is same-tab/session scoped; no cross-device durable coordination. Lost storage needs authoritative reconciliation, not guessed new keys. Concurrent CI/CO can still contend for shared owners; the database, not UI capability/preview, controls correctness.
- Existing Vite592.41kB warning retained; no unrelated optimization.

**Recommendation: READY for developer manual acceptance only.** No new release-blocking implementation issue was identified in this release-preparation review. Financial approval does not waive the separate visual or production gates. The running local environments intentionally remain available.

## Complete 96-file entry inventory and SHA-256

`M` means modified tracked file against HEAD; `?` means untracked release source/test/document. Hashes identify the reviewed pending contents, not committed Git objects.

| State | Path | SHA-256 |
| --- | --- | --- |
| ? | `apps/api/integration/cash-out-revision-acceptance.integration.mjs` | `0b9f8306d0c2fe7b4082ff12c6d06aaa180cf3e73408a2189eee43148806f8fb` |
| ? | `apps/api/integration/cash-out-revision-frontend.integration.mjs` | `48fb6d840c90fc269e54fb0ab9acf6dfaccec256121a1ca87cf5a1898dcd3db0` |
| ? | `apps/api/integration/cash-out-revision-posting.integration.mjs` | `45f7f3adec00a46ea557b949259e3618d8a32df1ee421382e108a09fa4c9551f` |
| ? | `apps/api/integration/cash-out-revision-read.integration.mjs` | `44a2e19bbe739ce2a7a8df79f242889c4461407c85ef276fecf37ea45c905985` |
| M | `apps/api/src/app.js` | `d19f000f659896009d925345e0d2606d89efa925b2f2f43573aa9838a7f1431b` |
| M | `apps/api/src/modules/allocations/allocation-balance-domain.js` | `72e202dbadf451241e4fbef125c716aeb9849240aa7ca07bf42f7c420ab6fe37` |
| M | `apps/api/src/modules/allocations/allocation-balance-guard-repository.js` | `26ff1c274041ff115bbbbd6408a7ba62395e750d641bc8f16b5edb8fe855e69d` |
| M | `apps/api/src/modules/allocations/allocation-ledger-repository.js` | `d927b0ae4c616eaca7f883c2a2e74f1abc18ca4a3de919960764a4abde8a3a62` |
| M | `apps/api/src/modules/dashboard/dashboard-read-repository.js` | `ef305d4441b3ed56bf3e68959952a4d0997b39cdaccd44686646070b03ffe658` |
| M | `apps/api/src/modules/dashboard/dashboard-read-routes.js` | `17e17756d0050143724fc5b79008efa95f139b133b839949fe09afde270b7122` |
| M | `apps/api/src/modules/reports/account-movement-read-repository.js` | `9a6547451acf785915a27d90745f3c3fa402e9074adddb9e4f2716083807fb08` |
| M | `apps/api/src/modules/reports/account-movement-read-routes.js` | `b32b93de9f20d0b24059c8ef18db28908d4969b8733628995ed1b652c66cf4cb` |
| M | `apps/api/src/modules/reports/allocation-movement-read-repository.js` | `3b138da2b0c4c686dd12e77654ffa1d3508c7b983d1a6e1e13d27c357eb32918` |
| M | `apps/api/src/modules/reports/allocation-movement-read-routes.js` | `041d06925444817b3e57a28d8c5580ec9f3ab0e74645e9f15e9a1339a3a0f840` |
| M | `apps/api/src/modules/reports/cash-flow-read-repository.js` | `a18ef16fc8061e22f9de8509c70fe16d03def6587a5caff2b600e1261a59fcdf` |
| M | `apps/api/src/modules/reports/cash-flow-read-routes.js` | `efc16a574e94c33dbad95b0a262b1f5744c229e56ac1c6ebd8fac8e243784cbf` |
| ? | `apps/api/src/modules/reports/cash-out-reporting-read.js` | `a7e4a4e5eb7a3534cf476af5aa0776723a6ff0965371fcd927d93d4fc37ab4a7` |
| M | `apps/api/src/modules/reports/cash-out-summary-domain.js` | `30d3033c80994aefed0d1f60063c7e8192fabbafb8997290f425ac0cda2c9589` |
| M | `apps/api/src/modules/reports/cash-out-summary-export.js` | `eb4dca40dbffea12f36175fbeb99659e79978bc2c9b56bd527ee20c270304135` |
| M | `apps/api/src/modules/reports/cash-out-summary-read-repository.js` | `1eba24bb375f2cc4ff1dbc3e034a1b50a81403e2f17666be557855981c1f5766` |
| M | `apps/api/src/modules/reports/cash-out-summary-read-routes.js` | `203fdf80025fec9ae6b0fcdb5be5e3bfae0b4c4d9299660749399c8629dea067` |
| M | `apps/api/src/modules/reports/cash-out-summary-transactions-domain.js` | `705c3e45497b6365cc8c736c2ca2343276b8a1404307134edac226fac32b46e8` |
| M | `apps/api/src/modules/reports/cash-out-summary-transactions-routes.js` | `40b82c3542c8dcb29f0aee3943fa3c3be23eb722265323a6e669184d2b40b50a` |
| M | `apps/api/src/modules/reports/report-export-routes.js` | `2a263878cfae0635d54db6c4e3e9936f2d308cf379967824611930f01f570471` |
| M | `apps/api/src/modules/reports/report-export-service.js` | `42303db5458866a4aeff65a761ce026cc5269e84b65b7d9575b6e9d759138322` |
| ? | `apps/api/src/modules/reports/transaction-reporting-read.js` | `188535795d875ce25f286ea167a5f7265cb6cef0fbd5181e0f806d2b2792392f` |
| ? | `apps/api/src/modules/transactions/cash-out-revision-domain.js` | `846ca11172a8151bdf86b10360fdb644a9ac8ab0a7063c86b2aa152acca1042d` |
| ? | `apps/api/src/modules/transactions/cash-out-revision-http-contract.js` | `bc25165efc3cabd6d8e07cd21eaae7bec9df903d55760a4c3901352b138f8cfd` |
| ? | `apps/api/src/modules/transactions/cash-out-revision-read.js` | `17a2403b97e899540b0130d18477f1a30804a0a8497abfdfd323ff90c6828e1e` |
| ? | `apps/api/src/modules/transactions/cash-out-revision-readiness.js` | `d8ec4b8a8141fefcb07ee3f7bcf70a1d9a0101c6ac0e32541064d0df5afdb521` |
| ? | `apps/api/src/modules/transactions/cash-out-revision-repository.js` | `7579212b7744b581168da06547556bd6704f25f6459455c150cfbc3110fbf7ce` |
| ? | `apps/api/src/modules/transactions/cash-out-revision-routes.js` | `83dfbdc0cce3b56ae9df4ea7c8cf37b1cf26eef82f107dd1089dbc2c781724b5` |
| ? | `apps/api/src/modules/transactions/cash-out-revision-serialization.js` | `9871f7739d7e3f063dce776cb199b3460cb388e7ec4d5766ae55d5959eac3505` |
| ? | `apps/api/src/modules/transactions/cash-out-revision-service.js` | `11167560b98db8bea0083fbbb538daeb615d7fb00e2c7eb428e4cb38b0ab3e32` |
| M | `apps/api/src/modules/transactions/financial-transaction-read-repository.js` | `7df05bd3b6489b91cc524a40a008418d419f3e9181e0cb3994646a4127102798` |
| M | `apps/api/src/modules/transactions/financial-transaction-read-routes.js` | `38acae0f680a1d22f5cc7e32e2647b98b1c45ccbe7c9558f58a2071c856f0a2d` |
| ? | `apps/api/src/modules/transactions/transaction-revision-read.js` | `e694687d65b502e6469e00538538dbdb6f0326109119eecec06b17a5d48da9ac` |
| M | `apps/api/src/server.js` | `c00f4ef9138cc7de9792739a7c938cceb506848ac6d61bf6e2e77442f06902bf` |
| ? | `apps/api/test-support/cash-out-revision-fixtures.js` | `2d1926205aeca4ba924a1a9e14b82bbb5ac614db81262531e6d670a2c3c0d889` |
| ? | `apps/api/test-support/cash-out-revision-posting-fixtures.js` | `747997dde56ec67f190236b79fb1395a9a0189978936540a0e6881aa2fabc0fa` |
| M | `apps/api/test-support/cash-out-summary-fixture.js` | `8bbce5ef427de4e927423c715e9dec88cb073e2f4bd731b42d6f65be317d5787` |
| M | `apps/api/test-support/report-export-fixture.js` | `89241d1d721759c8a127f8b0e64030f25e9cfc5619173e59d3fe4b35005cc4b1` |
| M | `apps/api/test/cash-flow-read-repository.test.js` | `6846afd26d0c59ccf2f1805891da91bdd2454057136edd8ca8e5d06d957df791` |
| M | `apps/api/test/cash-in-revision-reporting.test.js` | `3299f5631d5da3377d46fe6a350d9336e7594d37606756c4166208f10b7c830b` |
| ? | `apps/api/test/cash-out-revision-domain.test.js` | `3e20ff2e260aae840ad0cc52d72c63fa2bb29cb84f40fb5b6ecf8793f4b9a6cb` |
| ? | `apps/api/test/cash-out-revision-posting.test.js` | `715905398a892875c4523dc6d151442206880b00444f588c46ecbc1edbafe13a` |
| ? | `apps/api/test/cash-out-revision-read.test.js` | `9988d3be1c41022a6f55c26783fbabd6671a4b08c38e9a77478d5df55d22face` |
| ? | `apps/api/test/cash-out-revision-reporting.test.js` | `f43d2f9b86857810d46395baf56aac3241cfd74db2f7cd07ab73dfb86d722d26` |
| M | `apps/api/test/cash-out-summary-domain.test.js` | `4c66822c998429af67e1f04656c6bcb0c66a374e272eac1ef20265310937e282` |
| M | `apps/api/test/cash-out-summary-export.test.js` | `24dcc514581f4ccc504b4cf17b2c958321ecf346479f4babb8d5689615f5512c` |
| M | `apps/api/test/cash-out-summary-read-repository.test.js` | `9ac24e9b6fd1362b87db0da60d7584402d2d15359c586d8eed00fa13df6b94ba` |
| M | `apps/api/test/cash-out-summary-transactions.test.js` | `dcf0ed2237e06a15de43c2fb32db6ce1ef790a69b2b59a5245db34029beb72fa` |
| M | `apps/api/test/dashboard-read-repository.test.js` | `a4b1ace2e904c8176e5e4dcd28df485ac14f955b52a1bf6183ba5cbbecc53348` |
| M | `apps/api/test/report-export-service.test.js` | `1680706e3c4c1a5e172232ec7aec4ad40803c3cf91d21a52c7eb2bac639d48c9` |
| ? | `apps/web/src/components/transactions/CashOutRevisionActions.vue` | `6f7eb193266a0f874d4a0477542bf13b756c5723a4e1be16c5ad8731ddc93a98` |
| M | `apps/web/src/services/account-movement-report.js` | `16339e0df4013e0877fe028a3d069efa0ed3429f8bed4d8d3fa46b5658053943` |
| M | `apps/web/src/services/allocation-movement-report.js` | `88a0263d4f15dd13cf1d3dc68d8e072760aeeba56230d955193ab9dd1bf99ff5` |
| M | `apps/web/src/services/api.js` | `b742346d5ebadcaad4316c04edf3e7fb87ee38adfcea20ea46976155cf14d691` |
| M | `apps/web/src/services/cash-flow-report.js` | `58cbd3876ae506392f606bf91c17409c96c535926224052ee70694a9a0322340` |
| ? | `apps/web/src/services/cash-out-read-contract.js` | `19eb5b27e4755bfe1e456dbbc7e46af568f52e6ac8d6d31caee3b3520a95cb0d` |
| ? | `apps/web/src/services/cash-out-revision-capability.js` | `d1684a0f19b69e16b79fc4b638e4338b64179e1031ad4cf0677a76afe52a4ba4` |
| ? | `apps/web/src/services/cash-out-revision-recovery.js` | `7e05dd96a8a094d7b5007236aa3b640bf927d05e70e8ba9948415e174a70749f` |
| ? | `apps/web/src/services/cash-out-revision.js` | `3ab47f5e1a55cfa96a380262248ece69f666a2631ad955809f2478bf29d7fbfa` |
| M | `apps/web/src/services/cash-out-summary-report.js` | `e2b10874f829f05354e3bc68ed51c44f0c20630df3f5b55d0eedb4592562a538` |
| M | `apps/web/src/services/dashboard.js` | `6403bd84435f2be5a42abafd5100ea70da0b2eb14be40a74f2557a5cc0437f88` |
| M | `apps/web/src/services/financial-transactions.js` | `885bf40f55360134ca6b05e62f6bea8c702adb2baed2e4fffbb7340ed001357d` |
| ? | `apps/web/src/services/transaction-read-contract.js` | `77b0e1802d9d68f928d492072b6fbf366f1af7ba4cb406d59a1df4faa81bca63` |
| M | `apps/web/src/utils/transaction-detail.js` | `6d1675f1a8370c21f522a920b8ac27fc897b70bb7e87bc45d45d5de0a8ea51e6` |
| M | `apps/web/src/utils/transaction-history.js` | `995baac1843b7973ad06dcca162ec4bd0e4cc70bcc52fc0597e7e2d8b85e4ded` |
| M | `apps/web/src/views/AccountMovementReportView.vue` | `238d73eccc5cfdfc63c1fc3d37b1ffc4b753962b21728731ad001b7785ee6f88` |
| M | `apps/web/src/views/AllocationMovementReportView.vue` | `7ae213cd2f12622d2c82792ee9aeebd445ff4780a4d32ca98520d9bda186f7bc` |
| M | `apps/web/src/views/CashFlowReportView.vue` | `93e8eb565b07da8b67fbd35d4b7b398007df2df1865bfe39d98c6a1606bdddca` |
| M | `apps/web/src/views/CashOutSummaryReportView.vue` | `4c8604db3e659e73140530705a8841ccde1e9af220700e3569a5908af5cd7d10` |
| M | `apps/web/src/views/FinancialTransactionDetailView.vue` | `59aaff222f959b2dcb3a3f75051f007d57c1e184e1e79f42e45749c9d9303b03` |
| M | `apps/web/src/views/FinancialTransactionsView.vue` | `af497391d944e1ef6c5620c9deb79991d0e968a80c0cce1c07accb08bc4aa3e6` |
| M | `apps/web/src/views/OverviewView.vue` | `06f24b66df3803b5153c8a3bf758df282f3018b9cf07162168626a84a50537d3` |
| M | `apps/web/test-support/cash-in-revision-live-dom.mjs` | `7074fc992752a2ff9e46aa9f262b3a49b3bf489e179ab0d02a96c91b63b8ba50` |
| ? | `apps/web/test-support/cash-out-revision-fixture.js` | `0293a1427a83f37669743cbf489e22763c2c33214fbaf7d90168888b8ad91617` |
| M | `apps/web/test/account-movement-report-view.test.js` | `deb2501b8edc8e7cc84f354df1314a0205c3f92f526cc0ffa523049130b23fec` |
| M | `apps/web/test/allocation-movement-report-view.test.js` | `42328ec7a611df5ae9e31d02601df05b7d3c1792b94df70111f129c49ab736bb` |
| M | `apps/web/test/cash-flow-report-view.test.js` | `108c500c562f2178a5f62cc8fcc96f3a0c8183e98ef7f560ccdf55ad6b5cd0c7` |
| ? | `apps/web/test/cash-out-revision-acceptance.test.js` | `2f7280cb22d49fa01655f71ecc80f9945b33aea64295f5e51c2975702592abf6` |
| ? | `apps/web/test/cash-out-revision-read.test.js` | `93367732e29ff8086a40237ea908751ffc857f395fd79d6798175e0abb9ff871` |
| ? | `apps/web/test/cash-out-revision-view.test.js` | `9564f425802282d93257e43dfdbe32d269edaa3862465fd414b60fe5a50033fc` |
| ? | `apps/web/test/cash-out-revision.test.js` | `412385d7b14b4cd0088149f25377261c91f0a60fbb439ab16f898e064ffb9d4e` |
| M | `apps/web/test/cash-out-summary-report-view.test.js` | `4ac2ef9ada801dc36cedc5f28fde00d1474ee4bcfe75c3610ea09f7a1147bcc2` |
| M | `apps/web/test/cash-out-summary-report.test.js` | `f661c187d6277a454c2db24e004ea5f71c3228d7a8e07ab07a7d353936b08af5` |
| M | `apps/web/test/transaction-detail-view.test.js` | `cf0385550477799f9435b6c116bd49c9cd87e014a011387b42b7dfbee9a93f9a` |
| ? | `docs/acceptance/cash-out-revision-final-acceptance.md` | `761c1da290c815ec247159c5ce400074900a485d9ee149177c74c6c5f0a43bbf` |
| ? | `docs/design/cash-out-reversal-correction.md` | `15e0d59175e03299f9b581280e805d633a7ecc251393ac48c236d75988291578` |
| ? | `docs/design/cash-out-revision-frontend.md` | `c30e84a7389a0e8e9cfe059a185700850f0739f80abd0bd1ca9dc99365d6ce7b` |
| ? | `docs/design/cash-out-revision-posting.md` | `0aca21b2e8416135619deea814c3ea0de44845fe971abb42a5aae6039968e8fa` |
| ? | `docs/design/cash-out-revision-read-compatibility.md` | `d3c9992f707b753066bdb6daabf4c46bad82fbe361c6a931d643a6f4a3b25e11` |
| ? | `packages/contracts/src/cash-out-reporting.js` | `9da231724378355e8bcee54f2397e6309b7a51377ba51926c2f6d9a261d564f5` |
| M | `packages/contracts/src/constants.js` | `dac13f36e565226a24b53c009b89b37ee39665a8d50ab7bc14419b9d44ea7dc2` |
| M | `packages/contracts/src/index.js` | `5c8b29a01fc31b61ce7ac89473edd1a1a19c790729f75eb454f9ffcd0885a6fa` |

Inventory manifest SHA-256: `d63e5e5ca88d2408221ed3c894a6b612b6f38d5b72af014d10cd287b23992f7e`. Local runtime runner SHA-256: `7cc24f71635cdc62fbb9f01adf17e46b08e03caa43b72dfddfd5ed70c04d2ac7`. HTTP check evidence SHA-256: `1feb15381be89e2cc6dab9efe3bc22039bb59226b6dc2adad37cac8355fb5e76`.

## Production closure — CO-08 and ZHR-FIN-FEATURE-002 CLOSED

**Closure date: 6 December 2026 (WIB). Final feature status: ZHR-FIN-FEATURE-002 — CLOSED / DEPLOYED / PRODUCTION ACCEPTED, with the explicit exceptions below.** The developer confirms successful production deployment, controlled writer activation and all 15 grouped production functional acceptance items. This record attributes terminal observations to the operator-supplied evidence and functional results to developer confirmation. The documentation agent did not access the production VPS, MongoDB, application URL or live logs, execute deployment/activation, or independently verify financial posting.

Earlier design contracts, approved exceptions/fixes, release preparation, detailed checklists and financial evidence above remain historical records. This addendum supersedes their then-pending deployment/index/activation status; it does not rewrite historical evidence or convert unresolved performance/durability/backup verification into PASS. No additional deployment is required for this documentation-only commit.

### Reported production baseline and release identity

- Server: `ZHRLEATHER`; application directory `/srv/zhr-finance`; URL [https://finance.zhrleather.com](https://finance.zhrleather.com).
- Branch `main`; previous deployed HEAD `68a09df8d0bf26233ee2d11381435721fe14cd86`.
- Reported current deployed implementation: **`42529c220fcea43b37c2228b48281e5454b1e2cf`**, working tree clean.
- Systemd application service `zhr-finance`; service user/group `zahirkulitgarut`; MongoDB service `mongod`; database `zhr_finance_v2`; Nginx active.
- Private `.env` permissions `600`; approximately 52 GB available disk space; existing Cash In writer enabled; API health OK/database readiness ready and existing index readiness verified before deployment, per operator evidence.
- Two commits deployed: `32e91cc` (Cash In production-closure documentation) and `42529c2` (Cash Out Reversal & Correction).
- Release `42529c2` message `feat(transactions): add cash out reversal and correction`, parent `32e91cc1aa77df055c70485d61c9a07e39f02d6e`, **97 files, +5,677/−210**.
- Combined deployment from `68a09df` through `42529c2`: **99 files, +5,845/−229**. Local Git history confirms these two diff inventories; production execution itself is supplied evidence.

### CO-08 stage acceptance and evidence classification

| Stage | Recorded status | Evidence and qualification |
| --- | --- | --- |
| CO-08A Pre-deployment Verification | PASS | Operator-supplied terminal evidence; baseline, clean working tree, active services, health/readiness, permissions, disk and index readiness reported above |
| CO-08B Backup and Restore Decision | **SKIPPED — USER APPROVED** | Developer explicitly declined a FEATURE-002 database backup; release-specific waiver, not backup/restore PASS |
| CO-08C Reader-compatible Deployment | PASS | Operator-supplied terminal evidence; deployment 6 December 2026 at 08:56:00 WIB, CI enabled/CO disabled |
| CO-08D Index Readiness and Reader Compatibility | Index/configuration PASS; functional reader compatibility PASS — DEVELOPER CONFIRMED | Exact read-only check output and initial flag configuration supplied; reader compatibility confirmed through final grouped acceptance; separate pre-activation browser evidence was not independently supplied |
| CO-08E Controlled Writer Activation | PASS | Operator-supplied terminal evidence; activation 6 December 2026 at 08:58:45 WIB, both writers enabled |
| CO-08F Production Functional Acceptance | **PASS — DEVELOPER CONFIRMED**, 15/15 grouped items | Manual developer confirmation; no independent transaction-level posting/reconciliation evidence supplied |

**Backup exception:** this is a new, explicit FEATURE-002-specific owner decision, not an automatic carry-over of FEATURE-001's waiver. No verified backup, successful restore, backup hash or recovery point is claimed. The production database is not described as empty. Deployment without a verified database backup retains recovery and data-loss risk; verified backup/restore remains operational backlog. The earlier recommended backup/restore procedure is retained for future separately authorized work.

### Reported reader-compatible deployment — CO-08C

Timestamp **2026-12-06 08:56:00 WIB (UTC+07:00)**. Deployed HEAD `42529c220fcea43b37c2228b48281e5454b1e2cf`; working tree clean; systemd active/running; initial PID **16997**; API listener **127.0.0.1:3000**. Local and public HTTPS health OK and readiness ready. Supplied observations: memory **40.4 MB**, memory peak **53.8 MB**, no startup errors visible in supplied logs.

Initial and post-deployment verified configuration:

```dotenv
CASH_IN_REVISION_WRITES_ENABLED=true
CASH_OUT_REVISION_WRITES_ENABLED=false
```

These are point-in-time supplied startup observations, not independently sampled current health, sustained load, capacity or production performance acceptance. No pre-activation screenshots or automated browser evidence were supplied or fabricated.

### Reported exact index readiness check — CO-08D

The operator reports successful execution on the verified production checkout:

```bash
cd /srv/zhr-finance
sudo -u zahirkulitgarut \
  env -u MONGODB_URI -u MONGODB_DATABASE -u NODE_OPTIONS \
  node --env-file=/srv/zhr-finance/.env \
  apps/api/scripts/cash-in-revision-indexes.mjs \
  --check zhr_finance_v2
```

Actual output supplied by the operator:

```text
Cash In revision index readiness verified.
```

As established in the approved release review, the existing checker covers all ten exact shared index specifications, including `uq_cash_in_revision_source` and `uq_cash_in_revision_replacement`. **No additional index provisioning, renaming or duplicate relationship indexes were required.** This records a completed operator read-only check; the agent did not execute it. Index readiness and verified flag configuration are distinct from final developer-confirmed reader compatibility. A separate pre-activation browser result is not asserted. Source defaults and readiness enforcement remain unchanged.

### Reported controlled writer activation — CO-08E

Timestamp **2026-12-06 08:58:45 WIB (UTC+07:00)**. Operator evidence reports successful systemd restart, new PID **17074**, API listener **127.0.0.1:3000**, active/running service, local and public HTTPS health OK/readiness ready. Supplied memory **54.6 MB**, peak **55.2 MB**; no startup errors visible in supplied logs. No additional build or index provisioning was required for activation.

Final reported production configuration:

```dotenv
CASH_IN_REVISION_WRITES_ENABLED=true
CASH_OUT_REVISION_WRITES_ENABLED=true
```

Production activation is an operator-completed event, not authorization for this agent to toggle either writer or redeploy. Application source defaults still leave the new writer disabled unless explicitly configured; the flags remain independent.

### Developer-confirmed production functional acceptance — CO-08F

**PASS — DEVELOPER CONFIRMED: 15/15 grouped production checklist items.**

1. Login and Dashboard.
2. Transaction History.
3. Cash Out Transaction Detail.
4. Correct Transaction action.
5. Reverse Transaction action.
6. Correction Preview.
7. Reversal Preview.
8. Correction/Reversal posting where a legitimate business transaction required revision.
9. Physical Account Balance.
10. Allocation Balance.
11. Existing Cash In Reversal & Correction.
12. Net Cash In and Net Cash Out.
13. Cash Flow Report.
14. Cash Out Summary.
15. CSV Export.

These were confirmed manually by the developer. Actual production financial posting was conditional on legitimate business need. **No individual committed production transaction IDs, ledger records or financial reconciliation evidence were supplied for independent review.** The grouped confirmation does not establish that an actual production reversal/correction was committed. No transaction details, amounts, screenshots, ledger evidence or automated production browser verification are invented. The prior automated browser connector remained unavailable; no new browser inspection was performed for this documentation-only closure.

### Preserved acceptance evidence — carried forward, not rerun

| Evidence | Previously verified result |
| --- | --- |
| Workspace regression | 5,718 PASS: API 3,561, frontend 2,135, mounted DOM 1, contracts 21; failures/skips 0 |
| Synthetic financial acceptance categories | 17/17 PASS |
| Local developer manual functional and visual acceptance | 20/20 grouped checks PASS; original detailed 25-step checklist retained separately |
| Production manual functional checklist | 15/15 grouped items, developer confirmed |
| Syntax / workspace build | 83/83 PASS / PASS |
| Protected scope against CO-06 baseline | Backend 97/97; contracts 8/8 unchanged |
| CO-07 local HTTP/report/CSV | 36 PASS |
| Owned synthetic environment cleanup and final financial reconciliation | PASS; previous cleanup hashes/results retained above |

Earlier isolated integration evidence and approved CO-02-A01/CO-06 defect-fix evidence remain unchanged. Suites overlap; these counts do not represent unique cases. No application tests, build, fixtures, financial operations or production checks were rerun during this documentation-only task. Only the documentation scope and Git whitespace checks were freshly verified.

### Feature closure matrix

| Phase | Final status |
| --- | --- |
| CO-01 | CLOSED |
| CO-02 | CLOSED |
| CO-03 | CLOSED |
| CO-04 | CLOSED |
| CO-05 | CLOSED |
| CO-06 | CLOSED |
| CO-07 | CLOSED |
| CO-08 | CLOSED, with explicit backup/performance/durability exceptions |

### Unresolved operational limitations and reader-compatible recovery

- Verified production backup and restore remain outstanding; **CO-08B SKIPPED — USER APPROVED**, not PASS.
- Production performance acceptance remains unverified/not accepted. The short reported startup-memory observations are not load evidence.
- Natural MongoDB failover and actual process-crash durability remain unverified.
- Cash Out near-limit graph validation may be expensive: prior single synthetic terminal commit approximately **3.77 seconds**, not a production timing or SLA.
- Existing Cash In chain-limit generic error behavior remains backlog.
- Same-tab/sessionStorage recovery limitations remain; no cross-device durable recovery claim.
- Existing Vite application-chunk warning approximately **592.41 kB**; no bundle optimization here.

Emergency CO-only disable must preserve CI availability:

```dotenv
CASH_IN_REVISION_WRITES_ENABLED=true
CASH_OUT_REVISION_WRITES_ENABLED=false
```

After a separately authorized private configuration change, restart **only** `zhr-finance`, verify local and public health/readiness, and verify independent capability state/continued CI availability. Do not restart unrelated services or weaken readiness enforcement. The earlier detailed operational runbook remains applicable to authorized future recovery; it was not executed by the agent.

Future emergency procedure only, not executed during this closure:

```bash
sudo systemctl restart zhr-finance
sudo systemctl is-active zhr-finance
curl --fail --silent --show-error http://127.0.0.1:3000/health
curl --fail --silent --show-error http://127.0.0.1:3000/ready
curl --fail --silent --show-error https://finance.zhrleather.com/health
curl --fail --silent --show-error https://finance.zhrleather.com/ready
```

Once `CASH_OUT_REVERSAL` or linked Cash Out replacement records exist, recovery must retain compatible readers even with the CO writer disabled. Do not recommend pre-CO incompatible rollback, transaction deletion, manual ledger/balance repair, or blind restoration of stale backups over later legitimate transactions. Preserve append-only financial records, unresolved intent/key identity and separately authorized reconciled recovery.

This closure modifies **only the two approved acceptance documents**. No application, tests, dependencies, infrastructure, production environment configuration or financial data were changed. Production remains reported at implementation commit **`42529c220fcea43b37c2228b48281e5454b1e2cf`**. The subsequent documentation-only commit and push do not advance the deployed application and require no production redeployment. **CO-08 CLOSED; ZHR-FIN-FEATURE-002 CLOSED / DEPLOYED / PRODUCTION ACCEPTED, with documented exceptions.**
