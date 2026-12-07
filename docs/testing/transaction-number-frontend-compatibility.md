# TN-04 — Frontend transaction number compatibility

Date: 7 December 2026 (Asia/Jakarta).
Status: **READY for TN-05 review only. Not production release-ready.**
Scope: frontend compatibility only; no TN-05 execution, production access,
deployment, staging, commit or push.

## Baseline and exact allowlist

Verified branch main, HEAD `1ace5a80e0622ee07f429c5d7591b4a49b4c3ffb`.
Entry state: 18 modified/16 untracked, 34 pending paths, +5,668/-62.
All 518 tracked content and all 34 pending paths were SHA-256 captured before edits.

Exactly 15 TN-04 files:

| Path | Change |
| --- | --- |
| packages/contracts/src/index.js | Additive portable recognizeTransactionNumber export only |
| apps/web/src/services/book-transfer.js | Short BT validation through approved pure domain; retain exact legacy boundary |
| apps/web/src/services/cash-in-recovery.js | Numbering-only pending retention, localized message and stale guard ownership check |
| apps/web/src/services/cash-out-recovery.js | Same narrow change |
| apps/web/src/services/book-transfer-recovery.js | Same narrow change |
| apps/web/src/services/reallocation-recovery.js | Same narrow change |
| apps/web/src/services/cash-in-revision.js | Localized numbering error message; export same helper for action component |
| apps/web/src/services/cash-out-revision.js | Same; receipt/ledger evidence unchanged |
| apps/web/src/components/transactions/CashInRevisionActions.vue | Script-only: numbering errors do not invalidate revision capability |
| apps/web/src/components/transactions/CashOutRevisionActions.vue | Same script-only exception |
| apps/web/src/services/transaction-number-errors.js | New exact status/code presentation helper |
| apps/web/test/transaction-number-frontend.test.js | New parser and six-workflow recovery unit matrix |
| apps/web/test/transaction-number-frontend-dom.test.js | New mounted real Vue/Headless UI tests |
| apps/api/integration/transaction-number-frontend.integration.mjs | New real frontend service/HTTP/Mongo acceptance |
| docs/testing/transaction-number-frontend-compatibility.md | This record |

The initial allowlist covered 13 paths. Source inspection demonstrated a directly
related defect: revision action components treated almost every 503 as unavailable.
They emitted an event that could hide/disable otherwise valid revision capability
after numbering BUSY/NOT_READY. The two action scripts were added to the allowlist
before editing; exact approved numbering pairs now avoid that invalidation.
Their templates and styles remain byte-identical. Existing genuine writer readiness,
disabled writer and non-numbering 503 behavior is preserved.

No previous test file was amended. No previous acceptance/design evidence was
rewritten. No backend financial source/test implementation, allocator, tooling,
number domain, index, dependency manifest, lockfile, route or navigation source
was changed. The new integration file is test infrastructure only.

## Contract and Book Transfer validation

The approved design and TN-03B/C/D evidence, pure numbering domain, backend public
error mapper and existing frontend posting/read/recovery contracts were reviewed.
FEATURE-001/002 financial and frontend persistence contracts remain authoritative.

Only recognizeTransactionNumber is added to the contracts entrypoint. The pure
domain stays byte-identical. It imports constants and uses browser-standard Date/
Intl APIs; no MongoDB, Node crypto, Buffer or persistence module is exported into
browser code. The successful Vite build verifies this import path.

BT preserves its prior legacy predicate exactly:
`^BT-\\d{8}-[A-F0-9]{32}$`.
It intentionally does not add calendar/type restrictions to previously tolerated
historical text beyond that old boundary. This is backward-tolerant receipt
recognition, not certification of historically malformed calendar metadata.

New short BT references use the approved pure recognizer and must be type-correct,
uppercase BT, supported real calendar date, six ASCII digits and sequence 1–999999.
Wrong type/prefix/date/length/zero/overrange/non-ASCII/trailing text reject with the
existing ambiguous INVALID_RESPONSE. Existing ID/status/timestamp/owner/amount
checks, initial/replay HTTP 200 envelope, output allowlist and request normalization
remain unchanged. No frontend function generates a transaction number or display alias.
ObjectId remains identity.

## Complete consumer audit

| Consumer | Inspected implementation and result |
| --- | --- |
| Ordinary Cash In | cash-in.js normalizePostedCashIn: existing nonempty transactionNo and financial checks retained; accepts short/legacy |
| Ordinary Cash Out | cash-out.js normalizer: same format-tolerant contract, no new strict historical checks |
| Book Transfer | book-transfer.js: the only legacy-only number regex in runtime receipt validation; amended as above |
| Reallocation | reallocation.js: existing nonempty text accepts both historical AR and new RA |
| CI revision | cash-in-revision.js receipt/preview: existing IDs and immutable receipt fields, no new number DTO field |
| CO revision | cash-out-revision.js: same; cashOutRevisionLedgerEvidence still reads exact committed ledgers, never current balances |
| History/Detail | financial-transactions.js retains nonempty numbers and ObjectId links; FinancialTransactionsView/FinancialTransactionDetailView preserve full values |
| Related/resolved/replacement/reversal | Existing ObjectId relationship navigation and eligibility rules retained; no prefix-based identity |
| Dashboard | dashboard.js validates existing nonempty number/type/order contracts; OverviewView preserves exact text |
| Account/Allocation Movement | Corresponding report services keep tolerant text; both views compact only values longer than 32, leaving all 18/19-character short references intact |
| Cash Flow | Aggregate DTO has no transaction-number key to reinterpret; formula/chart mappings unchanged |
| Cash Out Summary | Existing detail rows preserve numbers and ObjectId drill-down links |
| CSV | report-export.js downloads backend Blob bytes; no number parsing, reformatting, financial calculation or schema change |

The runtime frontend search found no additional UUID-specific transaction-number
assumption requiring a change. Generic historical readers were not tightened.
Legacy AR remains distinct from short RA in the shared recognizer, and both are
returned/rendered unchanged.

Transaction Information retains the existing min-w-0 responsive 2/3-column grid,
font-mono/full text, break-all/overflow-wrap behavior and theme styling. Short values
are 18 characters, CIR/COR 19; mounted tests verify the complete text. Legacy full
text remains accessible in Detail and via existing title/aria labels on compact
movement links. Copying the authoritative DOM value is not replaced with an alias.
No copy button, search feature, width or layout redesign was introduced.

This is source/DOM compatibility evidence only. JSDOM does not measure real desktop/
mobile layout, browser overflow, pixel alignment or dark-theme appearance. Actual
visual acceptance remains TN-05 work.

## Exact numbering messages and classification

transaction-number-errors.js accepts only ApiError instances with these exact pairs:

| Status/code | Local UI message |
| --- | --- |
| 409 TRANSACTION_NUMBER_EXHAUSTED | Nomor transaksi untuk hari posting ini telah habis. Periksa Transaction History; jangan buat key baru untuk percobaan yang belum pasti. |
| 503 TRANSACTION_NUMBER_NOT_READY | Layanan penomoran transaksi belum siap. Hubungi pengelola; pertahankan intent dan key jika hasil sebelumnya belum pasti. |
| 503 TRANSACTION_NUMBER_BUSY | Penomoran transaksi sedang sibuk. Pulihkan percobaan yang sama secara eksplisit; jangan membuat key baru. |

Other 409/503/status-code mismatches and lookalike objects are not reclassified.
The helper never displays server error.message, counter state, MongoDB text,
database names, config or stack traces. Existing unrelated validation/error wording
remains intact. A03 budget appears only as the backend's NOT_READY public code.

Four ordinary handlers conservatively preserve pending intent on all three
numbering outcomes, including initial exhaustion. Cleanup removes their dispatch
guard only if the stored canonical payload is still owned by that attempt.
An obsolete numbering response cannot remove a newer pending payload/guard.
This check is numbering-only; unrelated recovery behavior is unchanged.

Revision recovery modules already distinguish initial definitive rejection from
earlier uncertainty. They remain byte-identical. Localized messages are added in
their service error functions. The action components reuse that same helper via
the existing service import, avoiding duplicated classification or new capability
DTOs. They retain pending controls on numbering 503 instead of emitting unavailable.

## Six-workflow recovery matrix

| Workflow | Initial exhaustion 409 | Initial NOT_READY/BUSY 503 | Earlier uncertain then any numbering error | Network/malformed success | Verified explicit replay |
| --- | --- | --- | --- | --- | --- |
| Cash In | Keep frozen payload/key | Keep | Keep | Existing keep behavior | Existing confirmed cleanup/navigation |
| Cash Out | Keep frozen payload/key | Keep | Keep | Existing keep behavior | Existing confirmed cleanup/navigation |
| Book Transfer | Keep frozen payload/key | Keep | Keep | Existing keep behavior | Valid short/legacy receipt; confirmed cleanup/navigation |
| Reallocation | Keep frozen payload/key | Keep | Keep | Existing keep behavior | Existing confirmed cleanup/navigation |
| CI reversal/correction | Existing definitive initial rejection may clear prepared intent | Keep and mark uncertain | Keep even on exhaustion 409 | Keep/mark uncertain | Verify immutable receipt before existing cleanup |
| CO reversal/correction | Existing definitive initial rejection may clear prepared intent | Keep and mark uncertain | Keep even on exhaustion 409 | Keep/mark uncertain | Verify immutable receipt before existing cleanup |

The revision initial 409 release requires previouslyUncertain=false under the
existing contract. Restored dispatching/uncertain attempts cannot use that release.
Ordinary handlers have no new persisted uncertainty phase; conservative retention
avoids a schema migration. Existing definitive 400/403 and unrelated 409 distinctions
are preserved; this phase does not redesign generic recovery.

All six workflows keep existing per-user sessionStorage keys, dispatch/confirmed
guards, frozen financial intent, canonical request data and idempotency keys.
No new key, automatic resubmission, polling, counter read or reservation is added.
Editing remains blocked while pending. CI/CO revision namespaces stay separate.
Stale response ownership and different-actor isolation are tested; no cross-device,
cross-tab coordination or durable server workflow guarantee is invented.
Existing storage failure and confirmed-but-navigation-failed fail-closed behavior
is preserved by unchanged regression tests.

A successful read-only preview remains informational. Numbering can become
unavailable before commit; capability/preview does not reserve a number or funds.
Both writer flags and capability payloads are unchanged and independent. Numbering
errors cannot permanently disable the other workflow or application functionality.

## Mounted acceptance

New real Vue/Headless UI/JSDOM tests exercise:

- BT short receipt and legacy replay through actual frontend parser/recovery;
  explicit retry dispatches once, navigates using ObjectId, then Detail shows
  the entire authoritative number.
- CI and CO correction preview, prior uncertainty, each of the three numbering
  outcomes, frozen persisted intent, no unavailable event and explicit replay.
- All six types in short/legacy Detail, including AR/RA and related ObjectId links.
- Mixed History rows with complete text/title and supplied order.

No source-text-only assertion substitutes for these rendered checks. External
I/O is controlled in the DOM suite; existing monetary/receipt validation remains
real. A separate integration suite below supplies actual HTTP/financial evidence.
No screenshots or automated-browser visual acceptance are claimed.

## Real frontend → HTTP → MongoDB acceptance

Harness: apps/api/integration/transaction-number-frontend.integration.mjs.
It imports actual web service and recovery modules and calls an owned ephemeral
loopback Fastify HTTP server using native fetch, actual auth/session guards and
actual six runtime financial writers backed by MongoDB.

A temporary port reservation selects an available loopback port; a bind conflict
fails rather than adopting/killing another process. Relative frontend API paths,
same-origin credentials and no-store conventions are asserted. The adapter supplies
only the synthetic authenticated cookie/Origin for that exact owned server.
This is not browser CORS/cookie-security or OS-download completion evidence.

Coverage includes all eight effective creation flows, short receipt validation,
legacy BT replay, source immutability, exact guards/ledger chains and counters.
Committed lost/malformed response scenarios retain frozen keys across all six
workflows. All three subsequent numbering errors are delivered through actual HTTP
using explicitly controlled read-boundary faults, then explicit replay resolves
the original committed record with no further sequence or ledger changes.

Missing counter collection produces actual NOT_READY. Preview remains read-only
where applicable; explicit fixture/operator initialization permits same-key recovery
for a valid unused namespace. Actual exhaustion and A03 candidate-budget rejection
are exercised for ordinary namespace fixtures; RA budget is typed injection because
permitted legacy AR lies outside RA's probe. BUSY uses controlled counter-insert
conflicts; revision rejection classifications use typed injected exhaustion/
budget/BUSY after actual financial planning. These are not claimed as naturally
observed production contention or network failures.

History/Detail/Dashboard consume actual mixed legacy AR/BT and short CI/CO/BT/RA/
CIR/COR. Six frontend CSV requests compare downloaded Blob ArrayBuffers byte-for-byte
with backend responses; no frontend CSV reconstruction or money aggregation.
Four enabled/disabled CI/CO capability combinations remain independent.

Positive fixture reconciliation proves unique committed numbers, contiguous
committed sequences within each fresh short namespace, matching highest counters,
exact ledger before/after/sequence chains and nonnegative physical/LEAF guards.
Failure fingerprints include transactions, counters, physical/allocation guards/
ledgers, hierarchy and policy snapshots.

Legacy fixture conversions/entries are isolated setup only, completed before
immutability checks; runtime never rewrites original or historical records.
Metadata-only exhaustion/budget/corruption fixtures are rejection tests, not valid
financial histories and not evidence for report totals. Tests reset between such
cases and valid reporting/reconciliation scenarios.

## Isolation and reproducibility

Use the existing positively verified test infrastructure documented in the counter
and revision integration records. Requires Node 24+/npm 11+, declared repository
dependencies and the pinned dedicated local MongoDB replica set/principal.

Generate a fresh 32-hex suffix and use the same name for both variables:

```sh
NODE_ENV=test \
ZHR_TN04_TEST_DATABASE=zhr_tn04_test_<fresh32hex> \
ZHR_TN04_WRITE_APPROVAL=zhr_tn04_test_<same32hex> \
node --test apps/api/integration/transaction-number-frontend.integration.mjs
```

The harness rejects ambient MongoDB/Node overrides, verifies private 0600 files/
0700 root, actual authenticated test principal, pinned replica-set/hosts and live
deployment fingerprint before writes. It reserves a fresh local namespace,
verifies DB absence twice, checks ownership token and collection UUID catalog
before resets/destruction, and restricts work to 18 allowed synthetic collections.
Only the owned DB/server are cleaned up. Unrelated database inventory must match.
No real development/production data, credentials, database dumps or environment
files are included in source/evidence documentation.

Unit/DOM commands require no database or external project modules:

```sh
node --test apps/web/test/transaction-number-frontend.test.js
node --test apps/web/test/transaction-number-frontend-dom.test.js
npm test
npm run build
git diff --check
```

No persistent manual acceptance environment is left running. Backend Mongo suites
are rerun sequentially with fresh TN03B/C/D namespaces; do not run inventory-checking
harnesses concurrently on the same isolated deployment.

## Fresh verification and evidence

| Fresh check | Result |
| --- | --- |
| TN-03A pure numbering domain | 226 PASS |
| TN-03B counter repository unit | 79 PASS |
| TN-03C ordinary writer/HTTP unit | 67 PASS |
| TN-03D revision numbering unit | 46 PASS |
| Combined preceding backend/domain suites | 418 PASS |
| New frontend unit matrix | 95 PASS |
| New mounted Vue/Headless UI/JSDOM | 21 PASS |
| Combined new frontend suites | 116 PASS |
| Existing ordinary/revision/read/export frontend regressions | 894 PASS |
| Actual frontend/native HTTP/MongoDB | 57 PASS, 56 subtests plus parent; 202 frontend HTTP requests |
| Fresh backend counter MongoDB | 172 PASS |
| Fresh backend ordinary MongoDB/HTTP | 129 PASS |
| Fresh backend revision MongoDB/HTTP | 181 PASS |
| Workspace API | 3753 PASS |
| Workspace frontend | 2251 PASS |
| Existing policy mounted DOM command | 1 PASS |
| Workspace contracts | 247 PASS |
| Full workspace | **6252 PASS, 0 FAIL, 0 SKIPPED** |
| Workspace API/web/contracts builds | PASS |
| All pending JS/MJS syntax | 39 files PASS |
| Both changed SFC scripts/templates | Compiled by mounted suites and production build, PASS |
| Tracked/untracked whitespace and git diff --check | PASS |
| Protected scope | 508 tracked plus 34 baseline pending byte-identical |

The focused suites overlap workspace tests and must not be added as unique counts.
The 21 new DOM cases are included in 2251; the existing policy DOM command is the
separate 1. Explicit Mongo suites are outside default npm test and include parents.
Fresh existing focused command covers cash-in/cash-out/book-transfer/reallocation
services, all four ordinary recoveries, CI/CO revision service/recovery/view suites,
four ordinary views, financial-transactions, transaction-detail-view,
transaction-history and report-export/report-export-view.
No previously reported result is substituted for a fresh result in this table.

Build retains the Vite >500 kB warning: final application chunk 595.24 kB,
gzip 160.40 kB. This phase does not optimize bundles or certify production performance.


Earlier development failures were new-test setup issues: a case-sensitive message
assertion, a navigation stub returning Array.push's truthy result, Vue being imported
through icons before JSDOM globals, and an incorrect CO button label in the new
mounted test. They were corrected without relaxing business assertions. Final
evidence uses the final tested sources. No existing test assertion was weakened,
deleted, skipped or made conditional.

| Final run | Fresh owned namespace | completed.json SHA-256 |
| --- | --- | --- |
| Frontend | zhr_tn04_test_4131d8e38ad89ee34d4ef406791cf4f2 | 5bf108f5dd64bc915b6d654bd7b6092b212d0a2d17f3cb2b4d54dfb512c7dfc8 |
| Counter | zhr_tn03b_test_14b22eca91c66ee325317291865ae42f | d90604b50ae9ae95ffdbbc99819a4ea9a2666c405ba824d054ef76d8955b8065 |
| Ordinary | zhr_tn03c_test_eb4febfd2f121fef021f1318dc8c7647 | cfcf6c617fc456230394659f476c5b261802dcd0f292d86ae5bf6ca1a7b63894 |
| Revision | zhr_tn03d_test_ce570965ec580fb5434446e5afb42853 | 425586f9874980c6f5b60884f271fbd8f6b59fb0d01874b26213bb18ad0496de |

All four final owned databases were removed. All four unrelated database inventory
checks matched. The frontend harness also closed its only HTTP server and restored
the native fetch function. No persistent manual environment remains from TN-04.

Deployment fingerprint: `58913cde489d0f2d71d84ebbe23cb0ffb28ee461e15c42659c219676800c168d`.

Final frontend integration source SHA-256: `3f05ab751663653271a5354240302a87c05d6325ce7b8367be79fc5cf1060de8`.

Counter evidence intentionally retains its original failed unbounded-query
experiment separately from accepted A03/repository remediation. The fresh 172 tests
include all those historical/regression stages; no failed algorithm is relabeled
as accepted. No natural failover, real process crash or production data was used.


## Protected scope, hashes and final Git inventory

All 34 entry pending paths retain the captured hash. 508 of 518 tracked entry
files are unchanged; only the ten runtime/package allowlist exceptions differ.
These counts overlap and are not a count of unique protected files. All backend
financial implementation, pure numbering domain, counter/tooling and earlier
acceptance evidence remain byte-identical to the actual TN-04 entry state.

Both modified Vue templates/styles were independently compared with HEAD and
are byte-identical. Normalizers, request/receipt schemas, revision persistence
modules, financial reports and CSV implementation are unchanged. No existing
test assertion was amended.

Entry tracked SHA-256 manifest digest (JSON sorted keys, compact separators):
`4a5e315005f53d94c3c62f1d813445e00b8841e89654720faf7b8d3a8689bb69`.

Complete entry pending inventory and captured/final unchanged hashes:

| Entry pending file | SHA-256 (unchanged) |
| --- | --- |
| apps/api/integration/cash-in-revision-posting.integration.mjs | 69c687a86b435bef6918edd495bda0c395a7c6686bb3c55f4d3d53a773bfeee4 |
| apps/api/integration/cash-out-revision-posting.integration.mjs | 39b95624da63c052d3483f256adb1237709c8af6efe00b72dddb1d493d0d998a |
| apps/api/integration/transaction-number-ordinary-writers.integration.mjs | a09a93bef90c9afd9f07bb845c2666dbf198db81444f4334e4c9f92562d9fccd |
| apps/api/integration/transaction-number-revision-writers.integration.mjs | 2ab80a9c8642887454f01384e3de538633c1e43441171af7cf6ae946d50a90cc |
| apps/api/integration/transaction-number-standardization.integration.mjs | 188ef245cf149eedc2a80d8e0abf0b28d0007b233e99b91531fa36dcd0744f26 |
| apps/api/scripts/transaction-number-counters.mjs | 0ab0d28c18b1a78362bb38e3f89f44773e17946f921fd4b983392168b87c3f34 |
| apps/api/src/modules/transactions/allocation-reallocation-posting-service.js | 697c124514904a9a6f2134809e7c15aa295cd9cc6c97fbcb79410284e7a7c75b |
| apps/api/src/modules/transactions/book-transfer-posting-service.js | b6ecea498d2d9895db33d617a31bc423a10585dc89ead3452f00f5b7f2ab5541 |
| apps/api/src/modules/transactions/cash-in-posting-service.js | 65d3ecf295c9ac8f7e21a41a66a3ea6bcd1940153deaf2bf460d402ad8c1d49f |
| apps/api/src/modules/transactions/cash-in-revision-repository.js | fbdb8a7d2ae66f478998ee2da3d5abeabee087bfc7d419cf15067eaf47398d66 |
| apps/api/src/modules/transactions/cash-in-revision-routes.js | 5ae2675cac9bab57c477afaf7ee3575f04724424486f2e2c5b7b621e6a2800c9 |
| apps/api/src/modules/transactions/cash-in-revision-service.js | 7b8203b7b0ae711b70d1ce78d3dbb58579df682d0701c05e0a44271e94751740 |
| apps/api/src/modules/transactions/cash-out-posting-service.js | b5dfaa5bd3bdeb7098b32e1f59f8b490834003dddcb722ed5899368836751d63 |
| apps/api/src/modules/transactions/cash-out-revision-repository.js | c41ad257f6d00b9306ed56af208f4e598ee372db8a685544c338bfbdee91463f |
| apps/api/src/modules/transactions/cash-out-revision-routes.js | edf71a2171901c535fd2a96c8fedcfda564ea1d8f0d251dd355868e7c58c63eb |
| apps/api/src/modules/transactions/cash-out-revision-service.js | f2d8b886c1800f613c18caeb6ead3af6ada066682261e11ae2fc4775e9ac6746 |
| apps/api/src/modules/transactions/financial-posting-routes.js | 5fc76079045168466897483db47816ae55f82137ec09e100a8b03366469555f6 |
| apps/api/src/modules/transactions/financial-transaction-repository.js | c8a1d986d2664d3efc42daec91664625894b4cc82687e64f75e3fe69db77d7aa |
| apps/api/src/modules/transactions/transaction-number-http-contract.js | eb27eb1c196f31df68513d753bd4b37d6adb0af28ecdc4e462cac24f002ea662 |
| apps/api/src/modules/transactions/transaction-number-repository.js | 2059ce24d5576cb83223b36f00740a7fe4fff92158e6643ca80d875d02f19157 |
| apps/api/src/modules/transactions/transaction-routes.js | 71ece9daae2be9f81b28b3e4bff1b9717f34421575bcfe2b9d2a25cb2c7696a5 |
| apps/api/test/transaction-number-http-contract.test.js | 3c058234de021fa7befd1dc01865d95f13f499c701ca76d0ed3a32a0ffa73cde |
| apps/api/test/transaction-number-ordinary-writers.test.js | b9bdaf584b8c310fd625415d583a2f920100fcd45156f99cac3f6760fe1c7608 |
| apps/api/test/transaction-number-repository.test.js | 519745820047b3e50e4fa3bd9640e3bf716cd329b267fb4ba248b9da9993b0fc |
| apps/api/test/transaction-number-revision-writers.test.js | 9f716feb1a8d2153da0497843b06a730b35e8cf445e0fe5e5f2ead20084eb264 |
| docs/design/cash-in-revision-posting.md | 7d5e8539d1f580c78db0902dae06e97b4a912aa5239571012fc51b12992a8bbc |
| docs/design/cash-out-reversal-correction.md | 907f8fd114bc40911cd0c62b983283a72a17fc891b3942347eeab30930aa91a2 |
| docs/design/cash-out-revision-posting.md | 6318407f10113af7aa0f4646bfb186c207db4de6513179b3130591f51006d4cf |
| docs/design/transaction-number-standardization.md | 5075245804e31a5933449918c2e7dcc0b17b975292b610100335164fa688daa3 |
| docs/testing/transaction-number-counter-integration.md | fd15639f0ee82b84c28f1de845f1b101cbdf200ce77759e4d8cd06c362e9ce3f |
| docs/testing/transaction-number-ordinary-writer-integration.md | ff4a6afddfcb096a3e421e4f582c1f00a6935955e6ed8ad167b304563e6fc303 |
| docs/testing/transaction-number-revision-writer-integration.md | 5b2f59f6756856fc44dbf0841a70ec99be85088ed8edace40f6187bfd00e1dce |
| packages/contracts/src/transaction-number.js | 1f4faf2dc90688c013e66dd23311508461cc360ebbf295a2ab89d67b949dd8b8 |
| packages/contracts/test/transaction-number.test.js | 4e63d0ca1d97a324b3057ec7c31cb92133bebfab80299b80967ac2f3313c9c03 |

Authorized runtime/package exceptions, entry/final hashes:

| Path | Entry SHA-256 | Final SHA-256 |
| --- | --- | --- |
| apps/web/src/components/transactions/CashInRevisionActions.vue | 1bbca18db07ddeffd8e9e4b98e8637011b19b4dd2dd85603dd6340610650b5c7 | 903a0c11bea12c67a0897e5d00bbbd672a4945909d211d10d714b31b04d686f6 |
| apps/web/src/components/transactions/CashOutRevisionActions.vue | 6f7eb193266a0f874d4a0477542bf13b756c5723a4e1be16c5ad8731ddc93a98 | 38c07335e3dd3ab15b4e93776937d84321e29788fb12db612f039fd6c7c58513 |
| apps/web/src/services/book-transfer-recovery.js | d0fe97247f17a5aed8aa72b39c290324cfda920015102e8403a5c26d880bc316 | fbc88677593f68f6de70c8983919c0398cf4a8250677a3c208734f2cce5cbc4c |
| apps/web/src/services/book-transfer.js | 117861f84e7ca647bac0522010aac37d76f0bfe1293023d0d4f47ccd57a00974 | 90c28227450fd3197919495a9a4ee94b5157ae55444f9a8546cf0359362b80ea |
| apps/web/src/services/cash-in-recovery.js | 8c11a284ee1c70391655d51ac48b502acbd1cb92c8cfa84ad2795f024d3159c2 | b2e0a2569a8dca49cbc40a5de2c593d67c71fa62bc9b8b857e7aa931d7612d9f |
| apps/web/src/services/cash-in-revision.js | 3242100cdbe689eb7c007e6d2b770ad7f19158354f6efdd9b4a0c1e01aa0e7ef | a0a91121c7150bf1ff69e0cf6888fb6f8c7918ee83ae6bf81e58543f34c905d2 |
| apps/web/src/services/cash-out-recovery.js | 29001b580581d86760280476b83e934c9cda9509420c9fb5e9b72e9791ca68b5 | f90bf8333376e96e1cec846c8f8a6c58445a07c48a0750723a15fb894a81cac4 |
| apps/web/src/services/cash-out-revision.js | 3ab47f5e1a55cfa96a380262248ece69f666a2631ad955809f2478bf29d7fbfa | 594ceb609d97095315f917276f36b8db6c114c07ad9e9e0a63147a2ab0441c0a |
| apps/web/src/services/reallocation-recovery.js | 733901c4e0e2ae78a55263424a3520d7ef46bcc9a6be32d4b892254c6bfcedb5 | 1d57438e11efb5ee7c0ff887caeb5e9950a2bd5de5b5b6caf8b408b1b14530ad |
| packages/contracts/src/index.js | 5c8b29a01fc31b61ce7ac89473edd1a1a19c790729f75eb454f9ffcd0885a6fa | 1955a2f45fdc37235a0bee6d5c82502f79f060c1078479b7e33bd62b51c16b1f |


## TN-06 compatibility rollout requirements (not executed)

1. Obtain separate release/deployment approval, release-specific backup/restore
   decision and rollback owner. Earlier feature waivers do not automatically apply.
2. Schedule maintenance and stop admission of all financial posting before switching
   numbering behavior; preserve read-only recovery/inspection where supported.
3. Inspect unresolved/pending intents without clearing storage or changing keys.
   Coordinate any still-dispatched/unknown operations before resuming posting.
4. Make the compatible frontend build available before admitting short-number writes.
   Uploaded assets do not update already-open/cached tabs. Require operator/user
   reload of the compatible build while preserving sessionStorage recovery data;
   do not recommend routine storage clearing.
5. Explicitly initialize/check the counter collection through the approved exact-
   database/TTY operator tool; no request/startup auto-provisioning, daily reset,
   repair or new numbering flag.
6. Perform separately authorized read-only transition-day assessment of all required
   namespaces under A03. Dense legacy candidates can block issuance. A missing or
   mismatched counter for existing short records is an integrity stop, not permission
   to raise budgets or reconstruct counters automatically.
7. Preserve both effective revision writer flags; verify all four capability states,
   health/readiness, existing financial intent and compatible reader/frontend versions.
8. Resume posting only after compatibility gates and owner approval. Once short
   records exist, retain compatible frontend/readers and same-key recovery; do not
   blindly roll back to the strict legacy BT client or reset financial/counter data.

## Remaining limitations and next gate

- TN-05 developer functional/financial/desktop/mobile/dark-theme/browser acceptance
  is still required. Mounted DOM/Node HTTP tests are not visual screenshots.
- TN-06 transition-day/initialization, cached-tab rollout, backup decision and
  separately approved production deployment remain unexecuted.
- Production performance remains BLOCKED/unverified. Natural failover/crash
  durability and existing CI generic chain-limit behavior remain prior limitations.
- Existing Vite chunk warning remains; no bundle optimization attempted.
- Legacy standalone integration harness limitations recorded by TN-03D remain;
  no claim that every historical harness was rerun or adapted.

Recommendation: **READY for TN-05 review only**, with the release gates above. Do not implement
TN-05, commit, push, deploy, access production or activate any production writer.


Final Git inventory: TN-04: 15 files, +1034/-24; cumulative 49 pending files, +6702/-86; 28 modified/21 untracked; nothing staged; main/HEAD unchanged.
