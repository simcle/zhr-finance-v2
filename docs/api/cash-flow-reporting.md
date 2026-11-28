# Cash Flow reporting API

`GET /api/v1/reports/cash-flow?month=YYYY-MM`

Requires the existing authenticated session and ADMIN or FINANCE role. VIEWER
receives 403; anonymous requests receive 401. Responses use `Cache-Control: no-store`.
Only `month` is accepted, and is required. Supported months are 1000-01 through
9998-12, matching the existing Dashboard date utility. Invalid, repeated or
unsupported query fields return 400 `VALIDATION_ERROR`. Future months are allowed;
values reflect only records visible before the cutoff, not a forecast.

## Scope and consistency

- Basis: persisted `financial_transactions.postedAt`, never `transactionAt`.
- Status: POSTED only.
- Timezone: Asia/Jakarta (WIB). Boundaries and daily buckets both use the
  fixed +07:00 WIB convention of the existing Dashboard date utility.
- Period: selected WIB month start inclusive, next month start exclusive.
- `cutoffExclusive`: application clock timestamp captured once before starting
  the read transaction, retained across driver callback retries. The effective
  upper bound is the earlier of period end and cutoff; equality is excluded.
- One MongoDB primary snapshot transaction contains one database aggregation.
  Monthly totals and daily values are derived from that same bounded result.
  `cutoffExclusive` is a postedAt eligibility bound, **not** MongoDB cluster time
  and not a guarantee that every write committed before that clock time is visible.
- A later request may include a late-committed record whose postedAt precedes the
  prior cutoff. Retries may use a new snapshot while retaining the cutoff. No
  repeatable export token or cross-API consistency is claimed.

## Public DTO

```json
{
  "month": "2026-11",
  "timezone": "Asia/Jakarta",
  "periodStart": "2026-10-31T17:00:00.000Z",
  "periodEndExclusive": "2026-11-30T17:00:00.000Z",
  "cutoffExclusive": "2026-11-28T03:00:00.000Z",
  "dateBasis": "postedAt",
  "status": "POSTED",
  "totals": {
    "cashIn": {
      "amount": 100000,
      "count": 1
    },
    "cashOut": {
      "amount": 30000,
      "count": 1
    },
    "bookTransfer": {
      "amount": 5000,
      "count": 1
    },
    "allocationReallocation": {
      "amount": 2000,
      "count": 1
    },
    "netExternalMovement": 70000,
    "transactionCount": 4
  },
  "daily": [
    {
      "date": "2026-11-01",
      "cashIn": {
        "amount": 100000,
        "count": 1
      },
      "cashOut": {
        "amount": 30000,
        "count": 1
      },
      "netExternalMovement": 70000
    },
    {
      "date": "2026-11-02",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-03",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-04",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-05",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-06",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-07",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-08",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-09",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-10",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-11",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-12",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-13",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-14",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-15",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-16",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-17",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-18",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-19",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-20",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-21",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-22",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-23",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-24",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-25",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-26",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-27",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-28",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-29",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    },
    {
      "date": "2026-11-30",
      "cashIn": {
        "amount": 0,
        "count": 0
      },
      "cashOut": {
        "amount": 0,
        "count": 0
      },
      "netExternalMovement": 0
    }
  ]
}
```

The complete example contains every date of the month in ascending WIB order,
including zero-activity days, matching the actual response contract. Future days
are zero as of the cutoff; they are not predictions. Example figures are
illustrative fixtures, not observed financial results.

Each metric counts transaction documents once. CASH_IN is external inflow;
CASH_OUT is external outflow. Net external movement is cashIn minus cashOut and
may be negative. BOOK_TRANSFER and ALLOCATION_REALLOCATION are separate internal
activity totals, excluded from external net. No balances, ledgers, current
hierarchy, or policy are read, and no historical distribution is recalculated.

## Arithmetic and query limits

Stored amounts must be positive safe integers. Invalid numeric records or unknown
types in scope fail closed. Database sums convert through int64 to Decimal128 to
avoid double-to-decimal precision loss. Counts use Decimal128 too. Group results
are converted to JSON numbers only after exact integer and safe-range checks.
Unsafe category totals or counts return 500 `CASH_FLOW_DATA_INVALID`; no rounding,
truncation of accepted financial values, partial report, or fabricated zero is used.
Unexpected database failures return sanitized 500 `INTERNAL_ERROR`.

The first stage filters status and the bounded postedAt range. Grouping returns
at most 155 day/type buckets, including invalid-type buckets, rather than loading
transaction history into application memory. Aggregation has `maxTimeMS: 5000`
and `allowDiskUse: false`. A heavily populated month may time out and fails as an
unavailable report, without returning partial totals.

Existing `{ postedAt: -1, _id: -1 }` index is a candidate for time-range access;
its actual selection and production adequacy have not been verified. Status
still requires filtering. No index is created by this feature. Explain plans and
a possible `{ status: 1, postedAt: 1 }` index need separate operational review.
The Reporting endpoint performs no provisioning. The separate isolated MongoDB
fixture setup and explain findings are recorded below.

## Verification

Source-only tests cover grouping/output, exact arithmetic and overflow, date and
cutoff bounds, retry behavior, session closure, RBAC, malformed queries, public
allowlists, sanitization and application registration. Repository tests use
aggregation/session fixtures; they do not establish real-engine aggregation
performance or concurrent MongoDB behavior. Real-engine synthetic verification is recorded below; representative indexed
query-plan/load verification remains a separate approval step.

## Real MongoDB verification (2026-11-28)

The explicit `apps/api/integration/cash-flow-reporting.integration.mjs` runner
was executed once against the pinned existing test deployment at 127.0.0.1:27019,
replica set `zhr_m033b_test_rs`, using one fresh synthetic-only database:
`zhr_p6a_cash_flow_test_558ce951670147d4b93275c3bea0ef90`.

All 19 scenarios passed (Node reports 20 passing tests including the parent).
Real aggregation verified all four categories, POSTED filtering, postedAt/WIB
boundaries, December/January, leap/non-leap February, complete daily reconciliation,
empty periods, exact Decimal128 sums at MAX_SAFE_INTEGER, rejected unsafe/fractional
amounts, exclusive cutoff, and real-repository HTTP injection with in-memory auth.
A synthetic transaction held open during a report was invisible until commit;
a subsequent request with the same cutoff included it, confirming the documented
late-commit limitation. This does not establish identical snapshots across retries.

No indexes were provisioned. The fresh collection had only MongoDB's automatic
`_id_` index. Explain used COLLSCAN with PROJECTION_SIMPLE, followed by `$group`
and `$sort`: 24 documents examined, 0 keys examined, 6 documents emitted by the
cursor. These tiny-fixture results are not a production benchmark and do not
verify the existing postedAt index's execution path or adequacy. An indexed explain
requires a separately authorized fixture index setup or an appropriate existing
isolated indexed collection. maxTimeMS 5000 and allowDiskUse false were accepted;
no artificial timeout/load test was performed. Representative indexed-query and
load/performance acceptance is required before production use.

Fixture data and private local result evidence are retained; no cleanup/drop is
implemented. The runner never calls financial posting APIs. It verifies test
identity and absent database before writing, reserves the exact namespace locally,
checks collection UUID ownership, and restricts repository reads to that database.
The general M03.3 22-database writer is not reused because its exact scope does not
permit a Reporting namespace; its existing deployment verifier is reused.

For a separate explicitly authorized run, use a NEW database name with the exact
prefix and a fresh 32-character UUID hex suffix, then run from the repository root:

```sh
NODE_ENV=test \
ZHR_REPORTING_TEST_DATABASE=zhr_p6a_cash_flow_test_NEW_UUID_HEX \
ZHR_REPORTING_WRITE_APPROVAL=zhr_p6a_cash_flow_test_NEW_UUID_HEX \
node --test apps/api/integration/cash-flow-reporting.integration.mjs
```

The command intentionally requires an actual UUID hex suffix. Existing database
or reservation reuse rejects execution. Private identity configuration and test-only
credential files from the existing reviewed deployment must already be present
with mode 0600. No credentials are accepted from development `.env` configuration.
