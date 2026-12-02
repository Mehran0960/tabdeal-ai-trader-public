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


## Account-wide priority allocation audit — 2026-11-29 10:28 UTC

The requested priority order is now the operating policy:

1. **Highest: `tabdeal-ai-trader-public`**. Keep the one-minute market-capture trigger, full primary-worker diagnostics, D1 continuity, and scheduled validation. `nobitex-ai-trader` is a private secondary repository within this top-priority group and should only be used when it adds needed exchange coverage or research capacity.
2. **Second: `Goushibaaz` / Filo**. Preserve native Filo dispatch and publication; reduce optional discovery work only if a real account-wide quota warning appears.
3. **Third: `ai_news_bot` / OfferChin**. Preserve due-publication delivery and queue integrity; reduce optional catalog/discovery work before touching delivery.

### GitHub compute allocation

- `tabdeal-ai-trader-public`, `Goushibaaz`, and `ai_news_bot` are public repositories. GitHub's current policy says standard GitHub-hosted runners in public repositories are free and unlimited. Reducing their Actions schedules does **not** transfer included runner minutes to Tabdeal.
- `nobitex-ai-trader` is private. Its standard hosted-runner usage draws from the account's included private-repository compute allowance. At this audit, it had zero in-progress Actions runs and no Cloudflare Cron Trigger. Do not start optional long-running Nobi jobs while the primary Tabdeal work remains the focus.
- GitHub references: [public-repository runner policy](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) and [Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions).

### Cloudflare account allocation snapshot

At 2026-11-29 10:28 UTC:

- Workers Free limits verified against current Cloudflare documentation: 100,000 requests/day, 10 ms CPU per invocation, and 5 Cron Triggers per account. D1 Free limits: 5 million rows read/day and 100,000 rows written/day. Workers Observability: 200,000 events/day.
- Three Cron Triggers are in use: `tabdeal-mvp-shadow` every minute; `affilio-minute-dispatcher` on `*/2,3,13,23,33,43,53 * * * *` (shared OfferChin due-work checks and Filo dispatch); and `goushibaaz-trend-scout` hourly. Two Cron slots remain unused. `nobitex-research-ingest` currently has no Cron schedule.
- Workers invocation analytics since 00:00 UTC showed 624 Tabdeal scheduled invocations, 194 Affilio dispatcher invocations, 21 Goushibaaz scout scheduled invocations, plus 10 OfferChin radar fetches and one Goushibaaz fetch. This is invocation telemetry, not a substitute for the provider's separate billing counter.
- Observability usage was 4,265/200,000 events (2.1%), status `normal`. Breakdown: Tabdeal 3,421; Affilio dispatcher 819; Goushibaaz scout 16; OfferChin radar 9. Secondary Workers were already configured at 10% sampling with invocation logs disabled; Tabdeal remains at 100% sampling and full invocation logs. No reason currently exists to weaken Tabdeal diagnostics or reduce Filo/OfferChin reliability.
- Account D1 insights listed `tabdeal-mvp-shadow` at 2,279,644 rows read and 36,341 rows written (45.6% and 36.3% of the daily limits), and `goushibaaz-trend-db` at 262 rows read and 834 rows written. No other D1 database reported usage in that window. The cumulative Tabdeal figure includes one-off broad diagnostic queries used during this audit; a separate 12-minute post-repair window showed 2,959 rows read and 329 rows written across 653 statements. Continue using the recent operational window to assess recurring load and avoid broad table scans.
- The Tabdeal D1 file measured 9,437,184 bytes after removal of the redundant candle index. The primary key still serves the latest-candle and minute-range queries, confirmed by production `EXPLAIN QUERY PLAN`.
- Do not interpret D1 limits as per-project quotas that can be transferred by stopping GitHub jobs. The meaningful shared Cloudflare resources are account-level; currently the non-primary Workers use very little D1 and Observability. The best low-risk allocation is to preserve Tabdeal's continuous capture and full diagnostics, keep the current Filo/OfferChin dispatcher, and avoid optional broad diagnostics.

### Changes confirmed in production

- Removed `idx_tabdeal_spot_candles_1m_time`, which duplicated the `(symbol, minute_open_ms)` primary-key index. Production query plans still use the primary-key index for both the latest 240-candle query and bounded minute-range lookup. Migration: `0010_drop_redundant_spot_candle_index.sql`.
- Keep the 70% early-warning threshold for D1 reads, D1 writes, Observability events, and storage. At a warning, first reduce diagnostic scans and optional discovery/research work. Never reduce Tabdeal market-capture cadence or disable required due-publication delivery unless a provider limit forces a fail-safe response.

## Worker v26 quiet-market continuity correction — 2026-11-29 10:37 UTC

- Production root cause: the successful poll branch for a non-empty public trades response containing only already-seen trade IDs (no_new_trades / stale_latest_trade) saved poll state and returned without calling the guarded quiet-minute reconciler. This left the latest closed candle frozen for some low-activity symbols even though the public poll succeeded.
- Fixed in source commit e9a07395b93bed7ad2489f308161fb19de2917e9; regression-test updates 3ffcf8e6ca3eaad4fe11458c227c29e981fdf0ef. Public Research CI run 46253039445 passed.
- Deployed as Worker version 26, ID a3996982-48c3-4d80-a8aa-1f8ca4003e7d, deployment e8d628e5-f8b3-4cbf-9074-e5cff9bfeef4, at 100% traffic.
- Verified after upload: D1 binding DB still points to d97de02c-127c-41f8-b20f-43a7425d794e; secrets TABDEAL_API_KEY, TABDEAL_API_SECRET, and TABDEAL_DIAGNOSTIC_TOKEN remain bound. Observability remains 100% sampling with invocation logs enabled.
- The repair still refuses to fill across a poll gap over 90 seconds, a continuity-epoch change, an absent/non-closed previous candle, or an invalid prior close. It only creates zero-volume no_trade bars from a contiguous prior close. Last actual trade time is unchanged; stale-trade and Paper signal-quality gates remain in force. No exchange orders or fund transfers are enabled.
- The first post-deployment scheduled runtime check is still pending at this snapshot; do not treat successful CI or deployment as proof of profitability or as evidence that low-activity symbols have passed their Paper eligibility gates.

## Post-v26 runtime and guarded backfill verification — 2026-11-29 10:42 UTC

- The 10:38 and 10:39 scheduled invocations ran Worker version 26 (a3996982-48c3-4d80-a8aa-1f8ca4003e7d) with outcome ok. The quiet-minute correction began adding explicit no_trade candles after successful polls with no unseen trade IDs.
- A one-time recent-trade backfill was triggered only for SOL, XRP, PAXG, DOGE, and SUI, after confirming their symbol leases were clear and continuity epochs remained 0. Their latest rolling 240-minute windows now each contain exactly 240 closed bars, one continuity epoch, and zero minute gaps. Respective no_trade bar counts: 185, 168, 213, 197, and 218.
- BTC and ETH currently have 227 bars in their rolling 240-minute windows, with 10 and 8 minute gaps respectively. They remain Paper-blocked until a fresh 240-minute contiguous window forms. Do not fabricate missing candles or weaken the data-quality gate.
- Low-activity symbols may now have complete time coverage while still failing last-actual-trade age, minimum trade-count, or no-trade-ratio rules. Candle continuity is not signal eligibility.
- D1 file size after guarded recovery: 9,506,816 bytes. No live trading was enabled, no exchange order was placed, and no funds were moved.


## Redundant Paper Markout index removed — 2026-11-29 10:55 UTC

- Production `EXPLAIN QUERY PLAN` for both the unresolved 60-minute Markout queue and the prior-observation gate selected the existing `idx_tabdeal_local_paper_pending(symbol,strategy_version,paper_eligible,candle_open_ms DESC)`.
- The partial `idx_tabdeal_local_paper_markout_pending` created in migration 0009 was not selected by either query. It was removed from production to avoid maintaining an unused secondary index on every Paper-signal write.
- Post-drop query plans still select `idx_tabdeal_local_paper_pending` for both queries; the retention index remains present. The production database measured 9,519,104 bytes at recheck. The drop is recorded as migration `0011_drop_unused_paper_markout_index.sql`.
- Account Observability was 4,354 / 200,000 events at the measurement point. Tabdeal remains at 100% log sampling with invocation logs enabled; no secondary-project delivery schedules were changed.


## Worker v27 and observed Cloudflare usage — 2026-11-29 10:59 UTC

- Production Worker v27 is deployed at 100% traffic (version `c0f646ff-9f04-445f-a0e0-e66e4ff3ab6c`, deployment `5a3b9428-fd65-44ac-8967-0ee421f87e73`); CI run `46254805338` passed syntax checks and unit tests.
- Paper-capture checks now run after every successful symbol poll, but only the exact closed one-minute candle that closes on the latest five-minute boundary can be evaluated. Evaluation is limited to 120 seconds after that close, duplicate evaluations remain blocked, and the 240-bar indicator window is capped at the evaluation candle to avoid look-ahead data.
- The forward-Paper portfolio engine is also invoked immediately after a new local evaluation is recorded, in addition to its regular five-minute tick. Live trading remains disabled.
- Verified that the D1 binding and all three existing `secret_text` bindings were preserved. Worker Observability remains at 100% sampling with invocation logs enabled; traces remain disabled. Cron remains `* * * * *`.
- Account-level D1 insights for 2026-11-29 at the measurement point: Tabdeal `2,296,552` rows read / `5,000,000` and `39,505` rows written / `100,000`; Goushibaaz D1 `262` rows read and `834` written. No Filo or OfferChin schedules or resource settings were reduced.


## Worker v28 and targeted candle recovery — 2026-11-29 11:06 UTC

- Worker v28 `c72d219b-4000-4b74-af35-2ee9b1314ddd` is active at 100% traffic (deployment `c0bbbaa4-f560-4760-8654-2c2094d90d79`). CI run `46255454981` passed Syntax Checks and Unit Tests.
- The existing D1/three `secret_text` bindings, 100% Observability sampling, invocation logs, disabled traces, and `* * * * *` Cron were rechecked after upload.
- Targeted recent-trade reconstruction for BTCUSDT and ETHUSDT completed through the normal Worker recovery path: both `recent_backfill_epoch` markers returned to epoch 0 and each has 240/240 closed one-minute bars with no epoch mismatch. No guessed trade bars were inserted.
- Official D1 insights at 11:02 UTC: Tabdeal 2,302,742 rows read / 5M (46.1%) and 39,918 written / 100k (39.9%); Goushibaaz D1 262 read / 834 written. Observability 4,414 / 200k (2.2%). D1 file size 9,547,776 bytes.
- No resource reduction or schedule change was required for Goushibaaz or OfferChin.


## Worker v29 — D1 recovery read reduction — 2026-11-29 11:10 UTC

- Worker v29 (`c72d219b-4000-4b74-af35-2ee9b1314ddd`) is active at 100% traffic, deployment `c0bbbaa4-f560-4760-8654-2c2094d90d79`; CI run `46255767398` passed.
- Routine recovery after a poll gap up to 60 minutes now tries a 60-minute recent-trade reconstruction first; if that window is incomplete it automatically falls back to 240 minutes. New continuity epochs, invalid/negative clock gaps, and gaps over one hour remain 240-minute-first. This targets the former 240-row existing-candle scan repeated for short recoveries.
- D1 binding, three secret bindings, 100% log sampling, invocation logs, disabled traces, and the per-minute Cron were rechecked after deployment. No lower-priority project schedule or resource was changed.
- Latest recorded D1 budget snapshot (11:06 UTC): Tabdeal approximately 46.2% rows-read and 41.0% rows-written; Observability 2.2%. Goushibaaz D1 remained negligible.


## Full account resource recheck and Worker v30 — 2026-11-29 11:36 UTC

- Tabdeal Worker v30 is deployed at 100% traffic. Its minute Cron, D1 binding, three existing secrets, 100% Observability sampling, persisted invocation logs and disabled traces were verified unchanged. First post-release scheduled invocation at 11:35 UTC succeeded with zero errors, seven subrequests and approximately 80.8 ms CPU time.
- Latest account D1 usage snapshot at 11:32 UTC: Tabdeal 2,406,916 / 5,000,000 rows read (48.1%) and 42,098 / 100,000 rows written (42.1%); database file size 9,625,600 bytes. Goushibaaz D1 was 304 rows read / 834 written; Nobitex D1 234 rows read / 0 written; affiliate-deal-radar D1 40 rows read / 0 written.
- Observability at 11:36 UTC: 4,567 / 200,000 daily events (2.28%); Tabdeal 3,710, Affilio dispatcher 832, Goushibaaz 16, affiliate radar 9. Tabdeal retains 100% sampling because these logs are required to audit automated execution; secondary Workers remain at 10%.
- The Nobitex database is about 30 MB and remains bound to its two research Workers despite no current Cron trigger. Preserve it: inactivity of a schedule does not prove stored research data is disposable. No Filo, OfferChin or Nobitex resource was deleted or throttled.
- No current quota reading justifies reducing useful secondary-project schedules. Continue alerting before 70% D1 daily read/write usage and 10% Observability usage; do not lower Tabdeal telemetry or market polling to make the dashboard look cheaper.


## Quota snapshot after v31 stop-monitor release — 2026-11-29 11:56 UTC

- Tabdeal D1 usage: 2,442,916 rows read (48.86% of 5M), 43,008 rows written (43.01% of 100k), database file 9,687,040 bytes.
- Workers Observability: 4,655 / 200,000 daily events (2.33%). Tabdeal retains 100% sample/persisted logs; secondary Workers remain at 10%.
- First post-v31 scheduled Worker invocation: 1 request, 9 subrequests, 100,509 μs CPU, zero errors.
- Nobitex D1 usage remained 234 reads / 0 writes; Goushibaaz D1 304 reads / 834 writes; affiliate-deal-radar D1 40 reads / 0 writes. No secondary project schedule or resource was removed.
- Read consumption is near 49% around the day midpoint. Current v30/v31 query patterns are small and indexed, but keep a daily headroom alert and avoid broad diagnostic reads. No emergency sampling reduction is justified at this point.


## v32 cost floor and dynamic universe refresh — 2026-11-29 12:14 UTC

- Worker v32 deployed at 100%: release 12993a4e-f57a-45d9-8ff9-e207a8ca299e, version 1ecd091e-80f8-498a-8314-85989ff7ecc5. Minute Cron, D1, all three API/diagnostic secrets, 100% Observability sampling, persisted invocation logs and disabled traces were verified preserved.
- CI on main completed successfully: 470 tests passed, zero failed.
- New dynamic universe source snapshot was generated at 12:03:46 UTC. It inspected all 500 active USDT Spot markets and 500 local order books; 60 book candidates were checked for five-minute trade activity, and only MINAUSDT passed the dynamic activity filter. Its spread was 33.3976 bps, above the stricter 30 bps Paper execution limit, so it remains market-data discovery only and cannot generate a Paper entry.
- Tabdeal D1 at 12:14 UTC: 2,466,252 rows read (49.33% of 5M), 43,711 written (43.71% of 100k), file size 9,715,712 bytes. Between 12:11 and 12:14, cumulative reads increased by only 1,893 rows; no resource quota was reduced and no secondary-project schedule was altered.


## Post-v33 account-wide resource and runtime audit — 2026-11-29 13:58 UTC

- Rechecked Cloudflare through the connected account; no reconnect was needed. Account Observability usage was 5,170 / 200,000 daily events (2.59%), status remained normal. Tabdeal D1 usage through the latest provider-reported window was 2,511,837 / 5,000,000 rows read (50.24%) and 47,193 / 100,000 rows written (47.19%); database file size was approximately 9.96 MB. The other D1 databases remained negligible: Goushibaaz 304 reads / 834 writes, Nobitex 234 reads / 0 writes, and affiliate-deal-radar 40 reads / 0 writes.
- The three active account Cron Triggers remain Tabdeal every minute, Affilio shared dispatch, and Goushibaaz hourly. Two of five account Cron slots remain free. No lower-priority Worker, database, schedule, or delivery path was deleted or throttled: current measurements do not justify reducing them, and GitHub public-runner minutes are not transferable to the primary repository.
- Deployed Cloudflare Worker v33 from tested main commit `a013b932d9e9ceb4cbbc1e76f85769e317641f85` to fix the runtime watchlist validator's candidate-rank ceiling (selected candidates may be ranked anywhere within the 60-book shortlist). Deployment/version ID: `2c92776e-be28-47f2-8d2c-713f08a3604a`. Verified after upload that the D1 binding, all three secret bindings, 100% primary observability, persisted invocation logs, disabled traces, and the `* * * * *` Cron schedule were preserved. The first post-v33 scheduled watchlist refresh was still pending at the time of this audit; do not mark the dynamic-watchlist repair runtime-verified until its next invocation succeeds.
- Forward-Paper state at the audit: 100 USDT virtual starting equity, no open position, two virtual fill events (one completed round trip), realized P&L `-0.2249850756 USDT`, and peak-to-trough drawdown approximately 0.225%. The sample is far too small to infer strategy performance. Local 60-minute net markout averages were negative for the few completed observations (BTC -57.60 bps, ETH -50.81 bps, XRP -66.29 bps at the 10-bps/side modeled fee scenario). This is an explicit reason to keep live trading disabled and continue strategy research/forward Paper validation.
- No exchange order, cancellation, transfer, or real-funds movement was made. Do not equate the successful Worker deployment or healthy capture with profitability.


## Live D1 quota audit and safe cadence adjustment — 2026-12-02

Cloudflare D1 Insights for `tabdeal-mvp-shadow` reported **5,581,885 rows read** and **66,192 rows written** over the 24-hour window ending 2026-12-01 21:36:31 UTC. The read figure exceeded the Free allowance of 5,000,000 rows/day; writes were 66.2% of their 100,000/day allowance. This is measured usage, not an extrapolation.

The dominant read was the historical 4h recovery query: 299 executions accounted for **2,574,894 rows read** (about 46% of all observed reads). It grouped the seven-day 1m candle history to find missing 4h archive windows, even though only up to two windows per symbol could be written. Repeating that broad historical query every 15 minutes was disproportionate to its archival purpose.

### Change applied to the runtime policy

- Keep the one-minute Worker Cron and real trade-tape / 1m candle capture cadence unchanged.
- Keep the exact 4h-boundary archive aggregation unchanged.
- Keep 15-minute Shadow scans, five-minute Paper evaluations, active-position management, and risk gates unchanged.
- Run the broad seven-day historical 4h repair once daily at 00:15 UTC (with a bounded 15-minute delivery tolerance). It remains historical-only and cannot create prospective validation evidence or trading signals.
- If the daily repair misses its time window, it waits until the next day; the prospective one-minute capture and live 4h aggregation continue independently.

Based on the measured window, replacing roughly 96 historical scans/day with one should remove most of the dominant 2.57-million-row read family. A simple same-workload estimate puts daily reads near **3.1 million** (about 62% of the Free allowance), before future usage changes or unusual diagnostics. This is an estimate, not a guarantee. Keep a 70% early-warning threshold and recheck Cloudflare D1 Insights after the next full UTC day.

### Operational fallback

Do not disable or slow one-minute capture to save D1. Do not retry quota failures in a tight loop, bypass D1-backed leases or data-quality checks, or allow live orders when required state cannot be read. If usage approaches 70%, suppress historical repair and broad diagnostics first; preserve the real-time capture and fail closed for any action that cannot be safely reconciled. No paid upgrade is enabled by this policy.


## Microcapital feasibility diagnostic — 2026-12-02

The bearer-protected read-only balance diagnostic now also compares verified Spot free quote balances with the current active Tabdeal Spot `MIN_NOTIONAL` filters. This is a lower bound only: the symbol's minimum lot quantity multiplied by its live price can raise the actual order minimum. It keeps USDT and native IRT/Toman separate, does not add Funding-wallet readings, and applies the current 20% gross-exposure cap plus an explicitly labeled 40 bps/side fee assumption for the cash-affordability estimate. The assessment is capital-only: it does not authorize an order and does not replace strategy qualification, current order-book checks, durable order reconciliation, or execution-readiness gates.

If the public `exchangeInfo` request fails, private balances can still be returned through the protected route while the capital-feasibility section is marked unavailable. This check is read-only and performs no D1 queries, orders, cancellations, transfers, or withdrawals. No personal balance values are written to repository files or logs.
