# Resource budget and quota protection

Audit date: 2026-11-29. This file records verified platform limits, observed project state, and the resource policy for the Tabdeal trader.

## Verified plan limits

The linked Cloudflare account is on the Workers Free plan. Current published limits include:

- Workers: 100,000 requests per day, 10 ms CPU per invocation, and 5 Cron Triggers per account.
- Workers Logs: 200,000 log events per day on Free.
- D1: 5 million rows read per day, 100,000 rows written per day, 500 MB maximum per database on Free, and 5 GB storage across the account.

These are provider limits, not guarantees against platform incidents, upstream exchange throttling, or plan changes. See the [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) pages.

## Observed account and trader state

- The account is confirmed as Workers Free; the Observability usage-limit endpoint reported `status=normal`, a 200,000-event daily limit, and 100% sample rate at audit time.
- The `tabdeal-mvp-shadow` Cron Trigger runs once per minute: 1,440 scheduled invocations per day. Even counting each scheduled run as a request, this is about 1.44% of the 100,000/day Workers request limit before public health requests and other Workers are counted.
- Three Cron Triggers were present at audit time: Tabdeal (every minute), Affilio (every 10 minutes), and Goushibaaz (hourly). Two of the five Free-plan Cron Trigger slots remain available.
- The `tabdeal-mvp-shadow` D1 database was 9,637,888 bytes (about 9.19 MiB) at audit time, against a 500 MiB per-database Free-plan ceiling. A read-only count showed 15,482 one-minute candles, 3,970 local Paper signals, and 199 shadow scans.
- The minute-candle retention was 90 days. At the observed early growth rate, that retention could eventually put this single database near its 500 MiB ceiling. Growth is not linear or guaranteed; this is a capacity-risk estimate, not a forecast.
- GitHub reports 681 workflow runs in the repository. This is not a runner-minute quota issue: standard GitHub-hosted runners are free and unlimited for public repositories. Documentation-only changes are now excluded from the main syntax/test CI to reduce unnecessary workflow noise.

## Changes applied

1. Minute-candle retention is reduced from 90 to 30 days. Paper-signal and shadow-scan retention were already 30 days. This retains a useful rolling validation window while materially lowering the risk of hitting the per-database storage cap.
2. Non-trading Workers retain Observability, but their logs are sampled at 10% and invocation logs are disabled. The Tabdeal trading Worker retains full observability so operational failures and Paper behavior remain easier to investigate.
3. CI continues to run on source, tests, configuration, and workflow changes; Markdown and `docs/**`-only changes skip the main CI job.

## Operating guardrails

- Do not slow or disable the Tabdeal one-minute market-capture Cron Trigger merely to save quota: the minute cadence is part of the local trade-data continuity design.
- Keep the Tabdeal Worker at full observability. Reduce sampling on secondary Workers first if account-wide log events approach 70% of the daily allowance.
- Treat 70% of the D1 daily row-read or row-write allowance as an early-warning threshold; investigate query plans, indexes, and batch opportunities before changing capture cadence.
- Treat 70% of the per-database storage cap as an early-warning threshold. Preserve a rolling 30-day window; export/archive older data before increasing retention.
- If a D1 daily row limit is reached, queries fail until 00:00 UTC. The runtime must fail closed (no live orders) and avoid retry storms. Reaching a quota does not justify bypassing data-quality, risk, or strategy-qualification gates.
- Never relax strategy qualification or risk checks to create a superficial "live" result. Current strategy promotion and strategy-driven live trading stay blocked until forward validation passes.

## Limits of this policy

No configuration can guarantee that quota limits will never be reached. Provider plan changes, other Workers in the account, public traffic, D1 query shapes, exchange API changes, and outages can alter usage. The policy reduces avoidable consumption and keeps a measurable safety margin; it does not promise zero outages or profitable trades.


## Live quota and query-plan recheck — 2026-11-29 09:39 UTC

- Observability usage was 4,068 events at the measurement point (about 2.0% of the 200,000/day allowance); status remained `normal`. Breakdown: `tabdeal-mvp-shadow` 3,233, `affilio-minute-dispatcher` 810, `goushibaaz-trend-scout` 16, and `affiliate-deal-radar` 9.
- The Tabdeal D1 database was 9,850,880 bytes (about 9.39 MiB) after adding two indexes. Daily D1 usage at the measurement point was 1,864,038 rows read (37.3% of 5 million) and 25,673 rows written (25.7% of 100,000). This is a material read budget to monitor; it is not evidence that the limit has already been reached.
- The largest observed read families before the index change were the 240-candle window used by Paper evaluation (457,163 rows across 1,904 calls), recent candle-window reconciliation (379,105 rows across 1,579 calls), pending Markout lookup (232,708 rows), and repeated Paper aggregation (216,747 rows).
- Production query plans initially showed a full scan for 30-day Paper retention and a temporary sort when finding unresolved Markouts. The production database now has `idx_tabdeal_local_paper_retention(candle_open_ms)` and the partial `idx_tabdeal_local_paper_markout_pending(symbol,candle_open_ms)` for eligible rows whose 60-minute Markout is unresolved. Post-change `EXPLAIN QUERY PLAN` confirms indexed range searches for both operations, and the Markout query no longer needs a temporary ORDER BY B-tree.
- The existing repository migration `0007_tabdeal_local_paper_retention_index.sql` had not been reflected in the live D1 schema at the time of this check; its retention index was therefore reconciled directly in production. Migration `0009_tabdeal_local_paper_markout_pending_index.sql` records the additional partial index for repeatable deployment.
- Non-trading Workers were already configured with 10% log sampling and invocation logs disabled. The Tabdeal Worker intentionally remains at 100% log sampling and full invocation logs. Do not reduce its diagnostics unless the account approaches the early-warning threshold.
- The Affilio dispatcher now uses `*/2,3,13,23,33,43,53 * * * *`: even-minute polling remains available for OfferChin due-work checks, and the additional minute marks satisfy its Goushibaaz/Filo dispatch condition (`minute % 5 === 3`). This corrects the former every-10-minute schedule, which ran at minute values that never satisfied the Filo condition.



## Post-repair runtime state — 2026-11-29 09:56 UTC

- Cloudflare Observability remained `normal` on the Free plan, with a 200,000-event daily allowance. The primary Tabdeal Worker remains at 100% sampling and full invocation logs; secondary Workers retain 10% sampling and invocation logs disabled.
- The Tabdeal D1 database measured 10,125,312 bytes after production index and candle-history repairs (about 9.66 MiB, still far below the 500 MB per-database ceiling).
- The seven active local Spot symbols each had exactly 240 closed one-minute candles in the rolling Paper window. A targeted production check found zero minute gaps and zero continuity-epoch gaps on every symbol.
- A daily usage snapshot after repairs showed 2,084,994 rows read and 30,298 rows written at the time of measurement (41.7% and 30.3% of the Free daily limits). The audit's broad diagnostic scans contributed materially to measured reads; normal recent Worker poll queries were much smaller. Do not extrapolate the diagnostic burst as normal daily bot usage.
- The repaired BTC Paper evaluation was data-usable and returned `WAIT` because trend alignment was absent. Live execution remains disabled pending the existing prospective strategy and execution gates.



## Final post-repair snapshot — 2026-11-29 10:00 UTC

- Production D1 verification confirmed all seven configured local Spot symbols have exactly 240 closed 1-minute candles with zero minute gaps and zero epoch gaps in the rolling Paper window. The no-trade bars use only a verified prior close and carry zero trade volume.
- D1 database size: 10,125,312 bytes (about 9.66 MiB). Daily D1 usage: 2,203,043 rows read (44.1% of the 5 million allowance) and 32,617 rows written (32.6% of the 100,000 allowance).
- Observability usage: 4,170 events (2.1% of the 200,000 daily allowance); Free-plan status remains `normal`.
- The 09:56/10:00 usage snapshot includes the earlier broad diagnostic scans used to isolate the candle defect; do not model those as recurring bot usage. Continue watching the 70% early-warning threshold rather than reducing the core one-minute market poll cadence.
