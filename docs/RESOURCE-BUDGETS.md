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
