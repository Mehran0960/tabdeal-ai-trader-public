# Project action log — append-only

This file is an append-only record of meaningful project actions. Add a new dated section for each material inspection, change, deployment, test run or decision. Do not rewrite historical entries; correct mistakes in a new entry.

## 2026-12-05 — Repository, Cloudflare and D1 read-only handoff audit

**Scope:** \`Mehran0960/tabdeal-ai-trader-public\`, Cloudflare Workers and production D1 metadata/data timestamps.  
**Repository baseline:** \`main\` at \`17955fc6d03c6cb0d11f95788566c8b1a38f26e3\`.  
**Action type:** Read-only inspection plus documentation addition.  
**Safety:** No exchange API key, Cloudflare secret value, private account balance, order endpoint, funds movement, schedule update or Worker deployment was used.

### GitHub findings

- Confirmed default branch \`main\`.
- Confirmed HEAD \`17955fc6d03c6cb0d11f95788566c8b1a38f26e3\`, commit message \`ops: suspend all GitHub Actions automation for project pause\`, authored 2026-12-04 05:45:53 UTC.
- Confirmed \`.github/workflows/\` on \`main\` contains only \`PAUSED.md\`; workflow YAML definitions have been removed from the default branch.
- Confirmed backup branch \`automation-backup/pre-suspension-2026-12-04\` exists.
- Read the README, pause notice, live-trading mandate/config, Spot executor defaults, capital feasibility module, trading decision charter, MVP readiness report, dual-market operations report, dual-market opportunity-engine documentation and 2026-12-02 strategy-economics report.

### Cloudflare findings

Read-only API inspection found the following Workers and latest listed production deployments:

- \`tabdeal-mvp-shadow\`: deployment \`90196644-ce35-4ff0-94ba-093dc9fbd927\`, version \`535b9199-8892-452a-983e-0774e982a702\`, created 2026-12-02 15:06:52 UTC, version allocation 100%.
- \`domestic-exchange-market-shadow\`: deployment \`289a11c9-27f7-4795-a962-e64e6fbf46dc\`, version \`f80f4d02-4477-4ef3-a6cb-eadbba0f7aa0\`, created 2026-12-02 16:55:26 UTC, version allocation 100%.
- \`tabdeal-fapi-market-shadow\`: deployment \`fff58ae9-3da1-4c0c-bd1a-ec7a30a0462f\`, version \`a4462ab6-2bbc-4569-acd7-acb2a9358eae\`, created 2026-12-03 17:03:42 UTC, version allocation 100%.

The Cron schedule API returned an empty \`schedules\` list for all three Workers. No schedule was modified.

### D1 findings

Read-only SELECTs against the production \`tabdeal-mvp-shadow\` database found 26 application tables and these dataset summaries:

| Dataset | Rows | Latest timestamp (UTC) |
|---|---:|---|
| \`tabdeal_dual_market_opportunity_snapshots\` | 423 | 2026-12-02 20:45:04.353 |
| \`tabdeal_dual_market_paper_state\` | 1 | 2026-12-02 19:10:18.310 |
| \`domestic_exchange_cross_venue_book_snapshots\` | 113 | 2026-12-02 18:50:33.930 |
| \`domestic_exchange_book_sampling_runs\` | 7 | 2026-12-02 18:50:33.930 |
| \`tabdeal_spot_candles_1m\` | 60,046 | 2026-12-02 19:10:11.952 |
| \`tabdeal_spot_trade_state\` | 14 | 2026-12-02 19:10:11.952 |

The D1 API reported \`changed_db: false\` and \`rows_written: 0\` for the data-summary queries. Historical D1 rows are not proof of active collection.

### Evidence and decisions recorded

- Existing owner mandate authorizes conditional autonomous BUY/SELL on Tabdeal Spot, while \`automaticLiveTradingEnabled\` remains false.
- The configured exclusions include margin, futures, leverage, short selling, borrowing, loans, deposits, withdrawals, transfers and external venue execution.
- The executor defaults remain fail-closed: live disabled, kill switch active and automatic POST retry disabled.
- The available 2026-11-30 strategy tournament produced zero qualifying families.
- The 2026-12-02 strategy-economics report records negative average net 5-minute markouts: approximately -125.61 bps for USDT and -160.25 bps for Toman. These are modeled observations, not realized account PnL.
- Decision: preserve the paused state, keep live disabled, restore no schedules, and prioritize workflow/runtime reconciliation followed by CI-only validation.

### Files added in this documentation change

- \`AI-START-HERE.md\` — canonical onboarding and state snapshot for a future AI/developer.
- \`docs/PROJECT-ROADMAP-AND-DECISION-REGISTER-2026-12-05.md\` — phased execution roadmap, durable decisions and blockers.
- \`docs/PROJECT-ACTION-LOG.md\` — this append-only audit log.

### Validation limits

- No local \`npm run check\` or \`npm test\` was run in this audit.
- No GitHub Actions workflow was triggered.
- No backup workflow was restored or changed.
- No Worker code, deployment, binding, secret, Cron schedule, D1 schema or stored D1 data was changed.
- No exchange account balance, open order, trade, deposit or withdrawal was queried or changed.
- No strategy result was recomputed. The cited economic results are from the existing dated repository report.

### Next action

Review the complete pre-suspension workflow set on \`automation-backup/pre-suspension-2026-12-04\`, classify every workflow by risk/permission/schedule, then prepare a CI-only restoration proposal. Do not re-enable Cron or trading workflows as part of that change.



## 2026-12-05 — Documentation publication commit chain

The documentation change was published directly to \`main\` as four sequential commits:

1. \`84831671cfa47b7f622209d0562f988cddc9ac31\` — add \`AI-START-HERE.md\`.
2. \`b257afcf42fcb9f4980bfa06997c8f3c9178963d\` — add \`docs/PROJECT-ROADMAP-AND-DECISION-REGISTER-2026-12-05.md\`.
3. \`d99304e31491f438b612ce74ded6c33f29b683c3\` — add this \`docs/PROJECT-ACTION-LOG.md\` audit record.
4. \`9a8229d618f3204040710cbcb5bf444c7e8d81f1\` — add the canonical handoff pointer to \`README.md\`.

A post-write read confirmed all three documents exist on \`main\`, the README links to them, and \`.github/workflows/\` still contains only \`PAUSED.md\`. No workflow, Cron trigger, Worker deployment, D1 record, code, secret or account setting was changed by these documentation commits.



## 2026-12-09 — Current runtime and schedule verification

**Scope:** GitHub main branch, Cloudflare Worker schedules, FAPI Worker settings and FAPI KV snapshot.  
**Action type:** Read-only inspection plus documentation update.  
**Safety:** No secret values were read; no exchange account balance/order endpoint was queried; no order, cancellation, leverage change, transfer, deposit or withdrawal was attempted. No Worker deployment, secret mutation, D1 write or Cron schedule change was made.

### Findings

- Main HEAD was `c379f70055dabfebd79b557a892501ec460b502e`; the CI-only workflow is present, with no scheduled GitHub Actions workflow.
- Five Cloudflare Cron slots are occupied. The FAPI collector has `*/5 * * * *`; the other four schedules belong to Affilio, Filo and Mofid and were not changed.
- `tabdeal-mvp-shadow` and `domestic-exchange-market-shadow` have no Cron schedules.
- FAPI schedule registration was created at `2026-12-09T17:30:16Z`. The first fresh immutable KV snapshot was captured at `2026-12-09T17:40:58Z`: 123 active USDT markets, 44 selected books, 44 valid books, zero failed books, and a 20-minute full-universe rotation estimate. Median observed spread was 4.9174 bps.
- The snapshot confirms `liveTradingEnabled=false`, `ordersSubmitted=false`, and `fundsMoved=false`. This was market-data collection only; no strategy or Paper trade was generated by this collector.
- FAPI Worker observability/log persistence is disabled. No secret values were read.

### Decisions

- Preserve the FAPI five-minute schedule and verify multiple consecutive runs before calling the collector stable.
- Do not change any Filo, OfferChin or Mofid schedule. No spare Cron slot exists.
- Do not claim the Spot/Paper or domestic cross-venue runtime is continuously operating until its schedule/dispatcher and fresh persisted data are verified.
- Keep live execution disabled. The owner mandate amendment broadens conditional Tabdeal product scope but does not bypass product-specific risk, account, collateral, fee, strategy or execution gates.

### Documentation added/updated

- `docs/OPERATIONAL-AUDIT-2026-12-09.md` — current runtime and schedule snapshot.
- `AI-START-HERE.md` — current operating state and superseding addendum.
- `README.md` — current handoff pointer and runtime status.

### Validation limits

- This is a documentation-only change; no application code or runtime configuration changed.
- No local `npm run check` or `npm test` was run for this documentation-only update.
- No second FAPI five-minute execution or complete 20-minute rotation had been observed at the audit cutoff.


## 2026-12-09 20:34 UTC — BTC trade-capture recovery and production release

**Scope:** Tabdeal Spot market-data/Paper Worker, Cloudflare version/deployment state, FAPI public market-data collector, GitHub validation.  
**Action type:** Bounded market-data parser fix, regression tests, CI, staged Worker version upload, 100% deployment, read-only post-deployment checks.  
**Safety:** No exchange order, cancellation, account balance/position query, leverage change, transfer, deposit, withdrawal, API permission change, or live-trading activation. No secret values were read or changed.

### Code change and validation

- Root cause: a live 1,000-trade BTCUSDT public trade page contained one 4ms timestamp reversal between adjacent increasing trade IDs. Both rows remained inside the same one-minute candle.
- Fix: permit at most 5ms backward timestamp jitter only inside the same one-minute candle; preserve the maximum observed timestamp as the comparison anchor; continue rejecting larger reversals, cross-minute reversals and cumulative jitter.
- Added three regression tests covering the observed jitter and both rejection boundaries.
- PR #287 was merged to `main` as `a189fd689b8aba9f263dc83af2e708a0a1f88c78`.
- CI passed: syntax checks succeeded; all 770 unit tests passed.

### Production deployment and preserved configuration

- Uploaded Worker version 89 and deployed it to 100% of `tabdeal-mvp-shadow` traffic at `2026-12-09T20:32:06Z`.
- Confirmed the version retained the D1 binding, both internal service bindings, and all three existing secret-text bindings.
- Confirmed the existing one-minute Cron remains `* * * * *`; no additional Cron slot was added or moved.
- Auxiliary FAPI collection remains an internal service-binding dispatch on five-minute boundaries; the FAPI Worker itself has no direct Cron.
- Other project schedules were not changed.
- Automatic live trading remains disabled; no order was submitted and no funds were moved.

### Post-deployment observations

- BTCUSDT trade capture recovered: the Worker persisted a fresh poll at `2026-12-09T20:33:13Z` with status `captured` and no parser error. The next poll also completed without the former timestamp-order error.
- FAPI public snapshots remained healthy: at `2026-12-09T20:30:12Z`, 123 active USDT markets had 44/44 selected books valid; at `2026-12-09T20:35:12Z`, the next rotation group had 15/15 books valid and zero failures. Four rotation groups provide an estimated 20-minute full-universe cycle.
- The first post-deployment dual-market scan at `2026-12-09T20:35:25Z` reassessed 8 Spot markets (6 USDT, 2 IRT): zero candidates, zero Paper-eligible entries and zero live-eligible entries. 1m/5m/15m coverage was ready for all 8; 1h/4h/1d coverage remained ready for 0/8. BTCUSDT trade capture was `captured` again at `2026-12-09T20:36:14Z` with no parser error.
- The Paper ledger remains a synthetic research portfolio, not the owner's exchange balance. Its current sample is only two completed trades, both losses; this is not enough evidence to estimate a durable strategy edge.
- Public OHLCV historical backfill remains research-only and is not eligible to substitute for prospective validation or to promote a strategy to live execution.
- Professional Leverage/FAPI currently has public market-data collection only. Account-specific collateral, entitlements, fee/funding schedule, liquidation semantics and live order lifecycle have not been verified in this release.

### Decision

Keep the system in collection/Paper/WAIT. Do not activate real orders or leverage until a strategy passes after-cost prospective and untouched out-of-sample tests, account/product permissions and balances are verified read-only, product-specific execution/risk adapters and order lifecycle tests pass, and the kill switch/monitoring gates pass. Existing risk limits and product-specific requirements remain in force.


## 2026-12-12 — Combined «تبدیل مفید» coordination review

- Reviewed the current Tabdeal and Mofid repository/workflow state and reconciled it against the older Tabdeal onboarding document.
- Identified stale operational statements in `AI-START-HERE.md` that claimed scheduled GitHub Actions were absent; current main contains scheduled read-only discovery/history workflows. Added a dated superseding addendum rather than rewriting historical evidence.
- Recorded the coordinated architecture: shared read-only intelligence/research context, venue-native data and paper ledgers, isolated execution adapters, fail-closed promotion gates.
- Recorded latest relevant run evidence: Tabdeal full-market Spot scan `48876297515` succeeded; Mofid daily opportunity scan `48875082332` succeeded; Mofid historical evaluation `48874577059` was cancelled during evaluation after tests passed. Cancellation cause remains unproven and requires log inspection.
- No Worker/Cron/schedule/secret/database changes; no deployments, live orders, leverage changes, or fund movements.
- Next investigation: inspect the cancelled Mofid job logs and the latest scanner artifacts before changing runtime capacity or strategy policy.


### Additional artifact audit — 2026-12-12

- Downloaded and inspected the full-market Tabdeal artifact from run `48876297515`.
- Observed 1,020 subscribed Spot symbols; 266,947 recognized depth messages; 40,245 parser-invalid messages (~15.1%).
- Final observation was `warming_up`: 8–10 bars per market, only 3 trailing contiguous bars, 861 book-quality blockers, 159 preliminary book-quality passes, and zero final discovery candidates.
- No rolling-state symbols were restored at the beginning of this run; the end checkpoint was persisted to `signal-history`. Next scheduled run must verify restoration and continuity.
- The USDT/IRT bridge was unavailable, blocking all 508 IRT quote markets from liquidity qualification.
- Nominal provisional friction is 40 bps fees + 10 bps slippage per side (100 bps round trip before spread), not an account-verified schedule.
- Decision: preserve all gates; do not lower thresholds. Investigate message semantics, state restoration, bridge freshness and real fee schedule before treating scanner candidates as tradeable.


## 2026-12-13 — Tabdeal full-market watch timing and final-snapshot correction

- Artifact audit of run `49089671918` showed that the workflow observed for 13 minutes but required 16 contiguous one-minute bars for the 15-minute watch; the run ended with 14 bars per symbol and zero 15-minute-ready markets. The former 13-minute window could never satisfy that history gate within a single run.
- The same artifact showed its last regular opportunity evaluation at `2026-12-13T09:08:00Z`, while book messages for all 1,021 symbols continued through approximately `09:08:25Z` and the run ended at `09:08:30Z`. The final checkpoint reused the older evaluation, so books that were fresh at shutdown were marked stale in the persisted final observation.
- Created branch `fix/full-market-watch-final-snapshot-20261213`. The change increases the full-market observation window to 20 minutes, spaces runs every 30 minutes, raises the job timeout to 24 minutes, adds a code-level minimum-window guard, and performs a final evaluation against the latest state before checkpoint persistence.
- Added regression tests for the minimum observation duration and for final evaluation using the freshest book state. Updated the full-market discovery guide and onboarding addendum. These edits do not lower any market-quality or risk thresholds.
- No order, leverage change, account read, transfer, funds movement, Cloudflare Worker/Cron/database/secret mutation, or change to Filo/OfferChin resources was made.
- Pending: run PR CI, review its results, then decide whether to merge. The 60-minute strategy family remains unqualified by the 20-minute full-market job and must continue to fail closed without 61 contiguous same-source bars.
