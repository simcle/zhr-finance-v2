# FEATURE-003 — TN-06B production deployment runbook

**TN-06C execution update — 7 December 2026 (WIB): TN-06B SUCCESS; FEATURE-003
CLOSED — PRODUCTION DEPLOYED & DEVELOPER ACCEPTED, with documented exceptions.**
See the operator-reported execution record appended below. Earlier runbook gates
are preserved as historical instructions; this documentation agent did not execute
production commands or independently verify production financial mutations.


Prepared by TN-05C/TN-06A on 7 December 2026 (WIB). **Instructions only; no
production inspection, initialization, backup, deployment or posting was executed.**
TN-06B must separately verify the actual server, maintenance window and release
gates. User-requested deployment does not turn these unexecuted checks into PASS.

Release commit message: `feat(transactions): standardize transaction numbers`.
Obtain its exact full SHA from the TN-06A final report/verified Git commit; do not
substitute an arbitrary future origin/main. Implementation baseline parent:
`1ace5a80e0622ee07f429c5d7591b4a49b4c3ffb`.

## 1. Required decisions and stop conditions

- Confirm the actual production host/service owner, checkout, environment source,
  MongoDB identity/topology and Nginx static root. `/srv/zhr-finance`, service
  `zhr-finance`, localhost API3000 and DB `zhr_finance_v2` are previously reported
  locations, not newly inspected facts. Stop on any mismatch; do not overwrite
  another application, virtual host, service or database configuration.
- Obtain a FEATURE-003-specific backup/restore decision before maintenance. Prefer
  a consistent full financial-database backup and independently verified restore
  into a disposable target; include transactions, all ledgers/guards, policies,
  hierarchy, idempotency relationships and counters. Previous FEATURE-001/002
  waivers do not apply. No backup waiver or restore PASS is recorded for this
  release. Any owner waiver must explicitly identify this release and residual risk.
- Confirm Node24+/npm11+, declared lockfile dependencies and enough memory/disk.
  Production performance remains BLOCKED/unverified; no throughput/SLA certification.
- Plan a maintenance window covering **all** ordinary and revision writers. Stop
  admission of new financial operations, settle in-flight requests, preserve
  pending/uncertain original intents and idempotency keys. Never clear browser
  sessionStorage or generate replacement keys as a routine deployment step.
- Preserve the effective values of both `CASH_IN_REVISION_WRITES_ENABLED` and
  `CASH_OUT_REVISION_WRITES_ENABLED`; this release does not grant new writer
  activation authority. Defaults remain false. Confirm the actual systemd
  environment source privately; never dump environment values/secrets to a report.
- Require operator approval for the exact production counter initialization target.
  No automatic startup/request provisioning, zero seeds, reconstruction, historical
  renumbering, extra numbering index or UUID fallback is permitted.
- No concurrent administrative DDL, collection drop/recreate, index rebuild or
  rogue financial writes while posting is admitted. Metadata preflight is not a
  lock against such changes. Verify the target is the supported unsharded replica
  set; a hello response alone cannot certify every direct-shard topology.

## 2. Read-only server and release preflight

The following commands are for the approved operator on the verified production
host, **not commands run during TN-06A**. Use the existing deploy/runtime account
and existing process manager. Keep shell tracing disabled. Never print `.env`,
MongoDB URI, cookies, JWT secrets or backup credentials.

```sh
cd /srv/zhr-finance
set +x
git branch --show-current
git status --short
git rev-parse HEAD
node --version
npm --version
sudo systemctl is-active zhr-finance
sudo systemctl is-active mongod
sudo systemctl is-active nginx
sudo systemctl show zhr-finance -p User -p Group -p WorkingDirectory -p MainPID
curl -fsS http://127.0.0.1:3000/health
curl -fsS http://127.0.0.1:3000/ready
df -h /srv/zhr-finance
```

Require branch main and clean checkout. Record the full actual PREVIOUS_HEAD and
verified unit/config locations privately. Read-only Git/server evidence is not a
backup or financial acceptance. Do not claim mongod systemd must exist if the
approved deployment actually uses another managed database; resolve that mismatch
before proceeding.

```sh
PREVIOUS_HEAD="$(git rev-parse HEAD)"
RELEASE_COMMIT='<paste the full approved TN-06A release commit SHA>'
git fetch origin main
git cat-file -e "$RELEASE_COMMIT^{commit}"
git show -s --format='%H%n%P%n%s' "$RELEASE_COMMIT"
git merge-base --is-ancestor "$PREVIOUS_HEAD" "$RELEASE_COMMIT"
git diff --stat "$PREVIOUS_HEAD" "$RELEASE_COMMIT"
```

Verify release identity and reviewed inventory; a different/diverged production
history is a STOP, not permission to reset/force checkout. Do not deploy unreviewed
future commits merely because they are on remote main.

## 3. Financial admission stop and backup decision

1. Tell the owner/users to stop all new posting/revision actions. Reconcile earlier
   uncertain attempts with the same original keys while the compatible old service
   is still available. Do not infer rollback from a missing response or later
   numbering error. If uncertainty cannot be safely resolved, pause the release.
2. After in-flight work settles, stop only the approved service:

```sh
sudo systemctl stop zhr-finance
sudo systemctl is-active zhr-finance
```

Expected inactive; do not stop MongoDB or Nginx. Verify no alternative writer
process/job can bypass maintenance. Preserve read-only evidence and original
browser recovery storage. Do not perform live application financial smoke tests
while service admission is stopped.

3. Execute and verify the approved backup/restore plan, or record the explicit
   FEATURE-003-specific owner decision. Do not use a naive collection-by-collection
   backup/restore that can separate counters from financial commits. No credentials
   on command lines and no backups/dumps inside Git. Backup commands depend on the
   verified authenticated topology and storage; they require their own approved
   target/permissions rather than a fabricated universal command here.

## 4. Install the exact compatible release with API stopped

```sh
git merge --ff-only "$RELEASE_COMMIT"
test "$(git rev-parse HEAD)" = "$RELEASE_COMMIT"
test -z "$(git status --porcelain)"
npm ci
npm run build
```

Run using the established account, not an improvised root-owned node_modules.
Keep existing environment files, Nginx configuration, service unit, database
configuration and revision flags unchanged. Verify the existing Nginx site serves
the newly built `apps/web/dist` (or publish that output through its existing
approved artifact path) **before** admitting short-number API writes. Do not
overwrite virtual hosts or invent a new deployment path.

Have every authorized user reload the compatible frontend while posting remains
unavailable. New static assets do not replace already-open/cached JavaScript.
Preserve same-tab pending intent storage and keys; do not close/clear tabs blindly.
The older strict Book Transfer client cannot safely interpret short receipts.
If compatible-client assurance fails, keep admission stopped and abort rollout.

## 5. Counter initialization and prerequisite checks

The existing entrypoint supports repository-root `.env`. The operator must first
confirm that this is the **actual** effective environment source for the service.
If it is an existing private EnvironmentFile elsewhere, use that exact path;
do not create/replace a production file to match this example.

```sh
ENV_FILE=/srv/zhr-finance/.env
test -f "$ENV_FILE"
test -r "$ENV_FILE"
```

Ensure no ambient shell `MONGODB_URI`/`MONGODB_DATABASE` overrides the approved
file. Use `env -u` below to make those two target settings resolve from that file.
The approved exact target is `zhr_finance_v2`; a mismatch is a STOP.

Read-only topology/number-index inspection, before initialization:

```sh
env -u MONGODB_URI -u MONGODB_DATABASE node --env-file="$ENV_FILE" --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {MongoClient} from 'mongodb';
const target='zhr_finance_v2';
let client;
try {
  assert.equal(process.env.MONGODB_DATABASE,target);
  assert.ok(process.env.MONGODB_URI);
  client=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:5000,connectTimeoutMS:5000,socketTimeoutMS:10000});
  await client.connect();
  const db=client.db(target),hello=await db.command({hello:1},{maxTimeMS:5000});
  assert.equal(hello.isWritablePrimary,true);
  assert.equal(typeof hello.setName,'string'); assert.notEqual(hello.msg,'isdbgrid');
  const index=(await db.collection('financial_transactions').listIndexes({maxTimeMS:5000}).toArray()).find(i=>i.name==='uq_financial_transaction_number');
  assert.ok(index && JSON.stringify(index.key)==='{"transactionNo":1}' && index.unique===true);
  assert.ok(!index.sparse && !index.hidden && index.partialFilterExpression===undefined && index.expireAfterSeconds===undefined);
  assert.ok(!index.collation || index.collation.locale==='simple');
  console.log(JSON.stringify({target,replicaSet:hello.setName,primary:hello.me,hosts:hello.hosts,uniqueTransactionNumberIndex:true}));
} catch { console.error('NO-GO: target/topology/unique-index preflight failed'); process.exitCode=1; }
finally { await client?.close(); }
JS
```

Compare identity with the independently approved production deployment; merely
seeing a localhost URI is not verification. Stop on failure. Do not automatically
provision/rebuild the existing financial unique index. Preflight does not certify
every counter, namespace, runtime permission, financial balance or production load.

Only after exact-target approval, run the existing tool from a real interactive
terminal (stdin and stdout TTY). **Type `zhr_finance_v2` at its prompt**; do not pipe
confirmation, remove the TTY check or edit the tool.

```sh
env -u MONGODB_URI -u MONGODB_DATABASE node --env-file="$ENV_FILE" \
  apps/api/scripts/transaction-number-counters.mjs --init zhr_finance_v2
env -u MONGODB_URI -u MONGODB_DATABASE node --env-file="$ENV_FILE" \
  apps/api/scripts/transaction-number-counters.mjs --check zhr_finance_v2
```

Initialization creates only an absent normal empty counter collection and its
built-in `_id_` index, or verifies compatible existing resources. It must not reset
existing data, seed zero counters or create a replacement financial index. It does
not repair a missing counter for an existing short number. `--check` is read-only
metadata/planner readiness, **not** transition-day namespace validation.

## 6. Mandatory read-only transition-day assessment

Execute while **all writers remain stopped**, after initialization/check and before
resuming admission. This procedure derives the actual current WIB day from a
trusted server Date; never substitute a future timestamp to evade legacy density.
It uses the implementation-exported bounded probe specification and pure validators,
not allocate(), max()+1, a full-history scan or reconstruction.

The operator command below is a read-only assessment recipe in documentation,
not a new production runtime component. It was checked on disposable synthetic
fixtures during release preparation; actual production values remain uninspected.

```sh
env -u MONGODB_URI -u MONGODB_DATABASE node --env-file="$ENV_FILE" --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {MongoClient,ObjectId} from 'mongodb';
import {transactionNumberProbeSpec,assertTransactionNumberPrerequisites,MAX_INTEGRITY_CANDIDATES} from './apps/api/src/modules/transactions/transaction-number-repository.js';
import {TRANSACTION_NUMBER_TYPES,recognizeTransactionNumber,wibPostingDate,validatePostingTimestamp,validateTransactionNumberCounter} from './packages/contracts/src/transaction-number.js';
const target='zhr_finance_v2',at=new Date(),day=wibPostingDate(at);
let client,session;
try {
  assert.equal(process.env.MONGODB_DATABASE,target); assert.ok(process.env.MONGODB_URI);
  client=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:5000,connectTimeoutMS:5000,socketTimeoutMS:10000});
  await client.connect(); const db=client.db(target);
  await assertTransactionNumberPrerequisites(db);
  session=client.startSession();
  const results=await session.withTransaction(async()=>{
    const results=[];
    for(const type of TRANSACTION_NUMBER_TYPES) {
      const spec=transactionNumberProbeSpec({transactionType:type,operationAt:at});
      const counter=await db.collection('transaction_number_counters').findOne({_id:spec.scope.namespace},{session,maxTimeMS:5000});
      if(counter!==null)validateTransactionNumberCounter(counter,{transactionType:type,postingDateWib:day});
      const rows=await db.collection('financial_transactions').find(spec.filter,{session,projection:spec.projection,maxTimeMS:spec.maxTimeMS})
        .collation(spec.collation).hint(spec.hint).sort(spec.sort).limit(spec.limit).toArray();
      assert.ok(rows.length<=MAX_INTEGRITY_CANDIDATES+1);
      let highest=null,previous=null,inspected=0,legacy=0;
      for(let i=0;i<Math.min(rows.length,MAX_INTEGRITY_CANDIDATES);i++) {
        const row=rows[i]; inspected++;
        assert.ok(row && Object.getPrototypeOf(row)===Object.prototype);
        assert.equal(JSON.stringify(Object.keys(row).sort()),'["_id","postedAt","transactionNo","type"]');
        assert.ok(row._id instanceof ObjectId); assert.equal(row.type,type);
        assert.equal(typeof row.transactionNo,'string');
        assert.ok(row.transactionNo.startsWith(spec.scope.lower) && row.transactionNo<spec.scope.upper);
        assert.ok(previous===null || previous>row.transactionNo); previous=row.transactionNo;
        validatePostingTimestamp(row.postedAt);
        const value=recognizeTransactionNumber(row.transactionNo,type);
        assert.equal(value.postingDateWib,day);
        if(value.format==='legacy'){legacy++;continue;}
        assert.equal(wibPostingDate(row.postedAt),day); highest=value.sequence; break;
      }
      if(highest===null && rows.length>MAX_INTEGRITY_CANDIDATES)throw Error('A03 indeterminate budget');
      if(counter===null)assert.equal(highest,null,'Issued short reference without counter');
      else {assert.equal(counter.lastIssued,highest,'Counter/tip mismatch');assert.ok(counter.lastIssued<999999,'Exhausted namespace');}
      results.push({type,postingDateWib:day,state:counter===null?'FIRST_ELIGIBLE':'NEXT_ELIGIBLE',returned:rows.length,inspected,inspectedLegacy:legacy});
    }
    return results;
  },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
  assert.equal(wibPostingDate(new Date()),day,'WIB date changed; rerun before admission');
  console.log(JSON.stringify({readOnly:true,assessedAt:at.toISOString(),postingDateWib:day,results,admissionDecision:'ELIGIBLE_IN_THIS_READ_SCOPE_ONLY'},null,2));
} catch {console.error('NO-GO: namespace assessment failed, indeterminate or exhausted; keep writers stopped. No repair performed.');process.exitCode=1;}
finally {await session?.endSession();await client?.close();}
JS
```

Raw range is exact prefix/day plus `-` inclusive through the corresponding `.`
exclusive, simple collation, existing number-index hint, descending transactionNo,
maxTimeMS5000, at most129 fetched/128 inspected. No regex/type residual filter,
no unbounded fallback; positively validated legacy entries alone are skipped.
The sentinel is not inspected. Highest short/date/type/counter must agree;
proven absence plus missing counter is first-eligible. Dense higher-sorting legacy
candidates may legitimately produce indeterminate NOT_READY. Corrupt/mismatched
metadata and terminal999999 are NO-GO. Do not delete history, reset/reconstruct
counters, raise the budget or alter timestamps to bypass a failure.

`inspectedLegacy` is a bounded sample classification, **not** total legacy volume.
The tip probe does not audit every lower gap, every historical namespace or every
financial entitlement. Simple scalar index/topology and admin-DDL exclusion remain
required. The snapshot is confined to that assessment execution, not a reusable
token or reservation. Rerun if the WIB date changes or writes/DDL occur before
admission. An old pending server operation using an earlier frozen operationAt
must be reconciled separately, not assumed covered by today's namespace check.

## 7. Start and operational acceptance

Only after all earlier gates pass and compatible clients are confirmed:

```sh
sudo systemctl start zhr-finance
sudo systemctl is-active zhr-finance
curl -fsS http://127.0.0.1:3000/health
curl -fsS http://127.0.0.1:3000/ready
sudo journalctl -u zhr-finance --since '10 minutes ago' --no-pager
git rev-parse HEAD
git status --short
```

Review logs privately and redact before sharing. `/ready` proves existing DB
connectivity only; it is not proof every financial namespace can allocate.
Check HTTPS, correct frontend asset fingerprint, authenticated mixed legacy/short
History/Detail, ObjectId links, authorized reporting/CSV, no reader writes, and
both unchanged revision capability/flag states. Confirm no unexpected startup DDL,
errors or exposure. Existing financial/revision readiness checks must remain intact.

Owner-approved legitimate posting smoke may then verify applicable CI/CO/BT/RA and
revision receipts/replay, six-digit prefixes, WIB postedAt date, shared replacement
counters, unchanged financial balances/ledgers/policy and same-key recovery. Do not
create fake production money or use test fixture credentials/data. If no legitimate
business operation is available, record mutation smoke as pending; do not invent
transaction IDs, screenshots or PASS. Record actual numbers/results and compare
authoritative records; do not assume illustrative sequences.

## 8. Safe abort and rollback boundaries

- Before counter init/new short commits: keep writers stopped on any unmet gate.
  Revert code/assets only through a separately approved verified compatible release;
  preserve private environment and all pending intents. Do not reset data/history.
- Empty explicit counter initialization does not authorize dropping/resetting that
  collection on abort. Retain compatible verified resources and record what ran.
- **After any short-number financial commit:** do not roll back to an incompatible
  legacy financial writer or strict legacy BT frontend. Preserve all counters,
  records and reader compatibility, both revision transaction families and same-key
  recovery. Prefer a separately reviewed forward fix. Stop admission and investigate
  instead of UUID fallback, counter deletion or new-key repost.
- Backup recovery must restore a consistent financial+counter recovery point under
  separate approval, reconcile later legitimate activity and retain compatible
  readers. Never restore counters independently or blindly overwrite later commits.
- Unknown outcomes remain unresolved until authoritative same-key recovery; a
  timeout/error/restart is not evidence of rollback. No automatic retries/repair.

## 9. Remaining production gates

TN-05B is developer-confirmed PASS; TN-05C synthetic reconciliation/cleanup and
TN-06A release commit/push are documented separately. This runbook is preparation,
not TN-06B execution. Production identity/configuration, release-specific backup
decision, explicit initialization approval, actual-day namespace assessment,
compatible-client/pending-intent assurance, deployment and operational smoke remain
unexecuted. Production performance, natural failover/crash durability, CI chain-limit
generic error handling and Vite595.24kB warning remain prior limitations. Do not
inherit historical feature backup waivers or claim production certification.


## 10. TN-06B execution record and TN-06C final production closure

Execution date: **7 December 2026, WIB**. **TN-06B SUCCESS;
ZHR-FIN-FEATURE-003 CLOSED — PRODUCTION DEPLOYED & DEVELOPER ACCEPTED**, with the
exceptions below. The earlier sections remain the original preparation/runbook;
this operator-reported execution record supersedes their then-pending status.
The documentation agent performed no production access or command execution.
See [the final acceptance addendum](transaction-number-final-acceptance.md#tn-06c--production-acceptance-and-final-feature-closure)
for the complete checklist, evidence attribution and preserved financial contracts.

### Reported release and execution timeline

- Host ZHRLEATHER; checkout `/srv/zhr-finance`; URL https://finance.zhrleather.com.
- Service `zhr-finance`; runtime user/group `zahirkulitgarut`.
- Production Node.js v24.23.0 and npm 11.21.3.
- DB `zhr_finance_v2`, replica set `rs0`, primary `localhost:27017`.
- Previous application release `42529c220fcea43b37c2228b48281e5454b1e2cf`;
  new deployed application release `428b660f7e7bec23931a52e0702a77de9db51edd`.
- Git pull fast-forward; working tree clean; `npm ci` and workspace build PASS.
- Approximately 52 GB available before startup; no load/capacity certification.
- Stop 16:43:59 WIB; start 16:51:44 WIB; API listening 16:51:45 WIB on 7 December 2026.
  Stop-to-start 7 minutes 45 seconds. API PID 22498 at startup, not a current PID claim.
- Existing unique transaction-number index verified. No additional financial
  transaction index, historical migration or renumbering was performed.

### Actual backup and initialization decisions

**Backup SKIPPED — EXPLICIT OWNER APPROVAL FOR FEATURE-003 ONLY.** No backup,
restore acceptance, recovery point or successful restore is claimed. This decision
does not inherit an earlier waiver or waive any future release. Recovery/data-loss
risk from the unverified backup/restore remains; consistent financial-plus-counter
recovery and reconciliation of later legitimate commits are still required.

Operator reports exact-target interactive initialization of `zhr_finance_v2`, with
the exact database name entered at the confirmation prompt. Both initialization
and the subsequent read-only prerequisite check returned:

```text
Transaction number counter prerequisites verified.
```

This is reported execution of the existing tool, not a new automatic initialization
path. The documentation agent did not execute production tooling or change any
counter, financial index, environment, revision flag or configuration.

### Actual read-only transition-day result

Timestamp **2026-12-07T09:49:45.141Z** / 16:49:45.141 WIB; actual posting date
**2026-12-07**; result **ELIGIBLE_IN_THIS_READ_SCOPE_ONLY**.

| Namespace | Result | Returned /inspected /inspectedLegacy |
| --- | --- | --- |
| CASH_IN |FIRST_ELIGIBLE|0 /0 /0|
| CASH_OUT |FIRST_ELIGIBLE|0 /0 /0|
| BOOK_TRANSFER |FIRST_ELIGIBLE|0 /0 /0|
| ALLOCATION_REALLOCATION |FIRST_ELIGIBLE|0 /0 /0|
| CASH_IN_REVERSAL |FIRST_ELIGIBLE|0 /0 /0|
| CASH_OUT_REVERSAL |FIRST_ELIGIBLE|0 /0 /0|

The assessment was read-only and bounded to the approved query/read scope. It is
not proof of all historical number integrity, absence of older/AR records, global
financial reconciliation or future namespace availability. The A03 limits and
fail-closed semantics remain unchanged; no production volumes are inferred.

### Frontend, health and production acceptance

Operator-reported compatible frontend assets are `assets/index-CFe9PkIO.js` and
`assets/index-Dydemlhn.css`. All four localhost/HTTPS health/readiness checks passed:
localhost `/health`, localhost `/ready`, HTTPS `/health`, HTTPS `/ready`.
Observed responses:

```json
{"status":"ok","service":"zhr-finance-v2-api"}
```

```json
{"status":"ok","database":"ready"}
```

Submitted logs showed successful API listening and no observed startup error in
that excerpt. These point-in-time reports do not prove sustained health or load.
Developer explicitly confirmed **10/10 PASS**: compatible frontend reload;
login/Dashboard; Physical/Allocation balances; History; legacy Detail; CI Revision
capability; CO Revision capability; legitimate financial posting; new number
format; post-posting balance/ledger verification. These are **DEVELOPER-CONFIRMED**,
not independently observed financial mutations. Exact production references,
amounts, screenshots and post-commit fingerprints were not separately supplied
and are not invented. No live production inspection was used to fill those gaps.

### Final contract, exceptions and subsequent release safety

`PREFIX-YYYYMMDD-NNNNNN`, CI/CO/BT/RA/CIR/COR, daily WIB range 000001–999999,
atomic counters/global uniqueness, shared ordinary/replacement CI/CO counters,
one number per full reversal/two per correction, immutable committed references,
no historical renumbering/UUID fallback and same-key recovery remain in force.
Approved A01/A02/A03 and existing financial invariants remain unchanged.
Prior accepted 6,252 workspace and 539 actual integration PASS (172/129/181/57) remain
release evidence; no application tests/build/integration fixtures were rerun in
this documentation task. Counts are not a claim of unique non-overlapping cases.

Remaining backlog: cross-spawn security update; Vite 595.24 kB chunk warning; CI
chain-limit generic error handling; verified backup/restore; production performance
benchmark (acceptance BLOCKED/unverified); natural failover/crash durability; and
previous standalone legacy-harness coverage limitations. Operator reported one
critical cross-spawn vulnerability covering Windows-specific
`GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh`, `GHSA-w3gc-668g-rf8f`.
Deployment review treated these as non-blocking on the Linux host. No patch,
independent advisory assessment or overall security certification is claimed;
no dependency update or npm audit fix was performed.

Short-number production posting is enabled per developer confirmation. Preserve
counters, compatible backend/frontend/Book Transfer parser and reader contracts.
No incompatible legacy writer/client rollback, counter reset, historical renumber,
discarded uncertain key or automatic new-key repost. Prefer separately reviewed
forward fixes and consistent authorized recovery, preserving later legitimate
financial activity. The earlier abort/rollback safety boundaries still apply.

This closure changes only the two approved documentation files, using documentation
review, whitespace and protected hashes. No production/source/test/dependency/config
change. TN-01–TN-05C and TN-06A CLOSED; TN-06B SUCCESS; TN-06C CLOSED.
**Production application release remains `428b660f7e7bec23931a52e0702a77de9db51edd`.
No redeployment is needed for the documentation-only closure commit.**
