# Operational MVP Audit — 2026-12-02

**Reviewed ref:** `main` at `c881000acb6c6e1a659606bcb9d741b0065c7fb1`  
**Operational evidence window:** 2026-12-02 14:15–14:20 UTC  
**Review type:** source review + read-only Cloudflare/D1 inspection + review of the latest strategy tournament artifact  
**Change scope:** documentation only; no Worker deployment, D1 mutation, account permission change, order, cancellation, transfer, or withdrawal

## Executive decision

**Keep the system in Shadow/Paper mode. Do not enable automatic live orders.**

The project is already a live market-observation and forward-Paper system, not merely a prototype. Its scheduled Worker is running, it captures Tabdeal trade-derived data, forms multiple timeframes, classifies market regimes, ranks opportunities, persists Paper state, and exposes read-only status endpoints. A second Worker collects public order-book snapshots across domestic venues.

However, no strategy family has passed the repository's own after-cost research gates. The latest historical tournament is decisively negative, the latest prospective markouts are strongly negative, and the forward dual-market Paper ledger has one closed losing trade. Execution-grade book recovery, a complete live order lifecycle, and a fresh account-balance/market-rule release audit are not complete.

The fastest defensible route is therefore **not to add more indicators or force more trades**. It is to consolidate the existing Paper runtimes, improve point-in-time data and execution-cost evidence, qualify one strategy prospectively, and only then review a separately gated tiny-notional live release.

## What is running

### Cloudflare production state

| Component | Observed state |
|---|---|
| `tabdeal-mvp-shadow` | Deployed; 100% traffic on the observed version; cron `*/1 * * * *` |
| `domestic-exchange-market-shadow` | Deployed; 100% traffic on the observed version; cron `*/5 * * * *` |
| Tabdeal D1 | Bound to the Tabdeal Worker; research and Paper tables exist |
| Tabdeal API secrets | Secret bindings exist for the API key, API secret, and diagnostics token; **values were not read** |
| Worker observability | Enabled; Tabdeal Worker's query-string redaction is enabled |
| Automatic live execution | Disabled; Worker source reports zero exchange orders and zero funds moved |

The Tabdeal Worker performs signed **read-only** account/balance diagnostics. The inspected Worker source does not import or call the standalone Spot order-submission adapter. Its public market-data and opportunity paths explicitly identify themselves as Paper-only. The presence of API secret bindings is not evidence that orders are enabled.

### Current dual-market opportunity snapshot

Latest observed opportunity snapshot: **2026-12-02 14:15:08 UTC**.

| Measure | Observed value |
|---|---:|
| Markets evaluated | 8 (6 USDT, 2 IRT) |
| Ranked candidates | 0 |
| Paper-eligible candidates | 0 |
| 1m / 5m / 15m history ready | 8 / 8 |
| 1h history ready | 1 / 8 |
| 4h history ready | 0 / 8 |
| 1d history ready | 0 / 8 |

The market regime evaluator classified all eight markets, but higher-timeframe alignment was unavailable for most of them. A candidate score is a research ranking, not a calibrated win probability.

The broader rotation-universe research contains 499 candidate markets, but the live opportunity engine currently evaluates the much smaller set with sufficiently recent local trade-derived data. A large discovery universe does **not** mean every symbol is ready for execution.

### Prospective signal evidence

Read-only D1 aggregate at the review time:

| Quote unit | Signals | Resolved 5m markouts | Mean net 5m markout | Positive 5m markouts |
|---|---:|---:|---:|---:|
| USDT | 565 | 482 | -124.38 bps | 0 |
| IRT / Toman | 188 | 187 | -156.99 bps | 2 |

By family, every USDT family had a negative mean 5m net markout and zero positive resolved observations in the inspected aggregate. The two positive IRT observations were in short-term momentum; the remaining IRT families had zero positive outcomes.

These markouts are **future price observations under a modeled friction assumption**, not exchange fills, realized returns, or independent statistical trials. Signals overlap by symbol and time. They are diagnostic evidence against promotion, not a complete PnL backtest.

### Paper ledgers are currently fragmented

Three persistent state/event ledgers exist and must not be reported as one account:

| Ledger | Last observed state | Interpretation |
|---|---|---|
| Legacy USDT Paper bot | Realized PnL approximately -0.224985 USDT; no open position | Separate virtual ledger; event count reflects its own lifecycle |
| Legacy IRT Paper portfolio | 1 completed trade; realized PnL +191.6169 Toman; no open position | Separate virtual 1,000,000-Toman seed; legacy policy |
| Dual-market Paper portfolio | 1 completed trade; 0 wins / 1 loss; realized PnL -0.52640149 USDT-equivalent; no open position | Separate virtual portfolio seeded with 100 USDT and 30,000,000 Toman |

These seed amounts are simulation balances, **not the owner's exchange balances**. The positive legacy IRT result cannot offset or validate the negative dual-market result. Do not combine their raw PnL: they use different virtual ledgers and quote units.

The Worker still invokes legacy USDT and IRT Paper paths alongside the dual-market opportunity/Paper path. The legacy IRT manager is called with new entries disabled, but its state and events remain present. This increases operational ambiguity and complicates any claim about one unified portfolio.

### Domestic exchange shadow collector

The collector is live and read-only. At **14:15:30 UTC**, it had 56 captures per tracked pair and its most recent run completed successfully. Last-observed pair status:

| Venue / pair | Mean spread in observed captures | Mean request latency | Latest HTTP |
|---|---:|---:|---:|
| Bitpin BTC/IRT (Toman) | 7.12 bps | 775 ms | 200 |
| Bitpin BTC/USDT | 9.02 bps | 769 ms | 200 |
| Nobitex BTC/IRT (Rial quote in source) | 10.37 bps | 548 ms | 200 |
| Nobitex BTC/USDT | 11.84 bps | 479 ms | 200 |
| Tabdeal BTC/USDT | 11.67 bps | 650 ms | 200 |
| Exir BTC/USDT | unavailable | 20 ms | 403 |
| Wallex BTC/USDT | unavailable | 741 ms | 403 |

This is a small infrastructure sample, not a venue ranking or arbitrage proof. Account-specific fees are unverified for several venues. The collector does not authorize private account access, order routing, or transfers on those exchanges. Rial and Toman must remain separate until an explicit, timestamped conversion policy is used.

## Strategy research: latest tournament result

Latest tournament artifact: workflow run [46867440143](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46867440143), generated **2026-12-02 11:04:11 UTC**.

The run completed successfully as a research computation, with status `no_family_passed_all_gates`.

- 5 synchronized symbols: BTC, ETH, SOL, XRP, DOGE.
- 4,414 aligned closed 4h bars; fixed 70% discovery / 30% out-of-sample split; 1,325 OOS bars.
- Historical candles were Binance Spot data, not executable Tabdeal order-book/fill data.
- The current dynamic universe has 499 eligible markets, but selection using current local liquidity creates retrospective selection bias. The artifact correctly produced **zero prospective Paper candidates** and kept Paper promotion disabled.
- Six strategy families × three cost scenarios = 18 evaluated cases.
- Every strategy/cost case lost money.

Base-cost total returns:

| Strategy family | Net return | Maximum drawdown | Sharpe |
|---|---:|---:|---:|
| Relative-value rotation | -23.77% | 26.58% | -1.70 |
| Momentum | -49.39% | 52.11% | -2.63 |
| Hybrid | -64.83% | 64.91% | -5.73 |
| Donchian breakout | -38.54% | 45.06% | -1.76 |
| Spot mean reversion | -60.76% | 60.76% | -7.23 |
| Dual momentum + cash filter | -8.64% | 16.45% | -0.83 |

Dual momentum + cash filter was the least negative base-cost result, not a qualified strategy. It also lost in moderate and severe cost scenarios (-10.90% and -15.26%). The multiple-testing adjusted FDR q-value was 0.99937 against a maximum permitted value of 0.05. All six families were marked `research_only_no_promotion`.

The BTC 200-day slow-trend screen is also not a candidate for promotion: its base-cost result was -1.13%, with only one completed round trip, zero wins, and an average holding period of 62.5 days. It does not satisfy the user's short-hold preference and does not demonstrate a positive net return.

**Interpretation:** Adding more strategy families or tuning parameters to this same sample is not a rational next step. It risks multiple-testing and overfitting. The current edge is not established.

## Architecture inventory

The existing architecture is substantially modular:

1. **Market ingestion:** Tabdeal public exchange metadata, trades, depth, and local trade-capture polling.
2. **Normalization and storage:** canonical symbols, explicit USDT vs IRT/Toman quote units, D1 persistence, capture timestamps, continuity epochs, and duplicate-safe rows.
3. **Candle construction:** closed trade-derived 1m candles, then 5m/15m aggregates and independently built 1h/4h/1d history.
4. **Market state:** ATR/ADX-based trend and volatility regime classification, with higher-timeframe alignment checks.
5. **Opportunity engine:** strategy-family signals, spread/depth/trade-activity/freshness gates, ranking, and friction estimation.
6. **Risk and Paper:** isolated quote-asset wallets, depth-walk Paper entry assumptions, fee/slippage reserves, stop/partial take-profit/time exits, leases, and persisted events.
7. **Research:** historical family tournament, OOS windows, FDR adjustment, dynamic-universe research, and markout aggregation.
8. **Operational surface:** scheduled Workers, D1, readiness endpoint, Paper summaries, and logs.
9. **Execution adapter:** separate signed Tabdeal Spot request builders for order/lookup/cancel/OCO. The adapter defaults to live disabled, kill switch on, and a narrow BTCUSDT allowlist. It is not the active Worker execution path.

### Target MVP flow

```text
Venue public data
    ↓
Normalized market + quote-unit ledger
    ↓
Fresh trade tape / synchronized book / closed candles
    ↓
1m → 5m/15m/1h/4h/1d + data-quality gates
    ↓
Trend, volatility regime, recurring-pattern features
    ↓
Opportunity rank + strategy eligibility
    ↓
Unified portfolio risk allocator
    ↓
Forward Paper fill simulation + immutable event ledger
    ↓
Readiness report / WAIT decision
    ↓
[separate release gate — live execution remains disabled]
    ↓
Tabdeal Spot adapter
```

The separation between strategy decision and exchange transport should be preserved. The missing work is mainly evidence, consistency, and execution lifecycle—not another indicator library.

## Critical blockers

1. **No qualified strategy:** all six tournament families fail; live prospective markouts are negative.
2. **Insufficient local higher-timeframe history:** current 1m data spans only several days; the latest live evaluator has 1h ready for only 1 of 8 markets and no 4h/1d readiness. The slow-trend path requires 1,200 fresh contiguous local 4h bars.
3. **Data is not yet execution-grade:** book snapshot/delta synchronization, stale/gap handling, and recovery semantics are not proven end-to-end.
4. **Paper fragmentation:** legacy USDT, legacy IRT, and dual-market ledgers coexist. Their seed capital, risk policies, and results must not be conflated.
5. **Risk-policy consistency:** the dual-market policy uses 0.25% planned equity risk per entry, 20% gross exposure, 2% daily loss stop, 20% drawdown stop, one concurrent position, and a 20% cash reserve. The legacy IRT module has a different policy (0.5% trade risk and 10% drawdown stop) and is retained for position management. A single authoritative portfolio/risk policy and explicit ledger ownership are required.
6. **Live order lifecycle absent:** no durable end-to-end proof for submit acknowledgement, partial fills, cancel/replace, timeout/unknown outcome reconciliation, restart recovery, and idempotent client order IDs.
7. **Account readiness incomplete:** a read-only account/balance diagnostic exists, but live allocation still requires fresh verified free balances and exchange market filters for each selected pair.
8. **Venue evidence incomplete:** external-venue observations are shadow-only; account-specific fees and execution behavior are not verified for all venues. Current mandate/configuration restricts actual execution to Tabdeal Spot.
9. **Strategy cost model needs venue-specific calibration:** the current dual-market engine applies a 40 bps/side Tabdeal-oriented fee assumption. Do not reuse it as a verified fee for Bitpin, Nobitex, Exir, or Wallex.

## Recommended implementation order

### P0 — Preserve the current safe operating state

- Keep `automaticLiveTradingEnabled=false`, execution blocked, and all exchange-order paths disconnected from the scheduled Worker.
- Do not relax spread, trade freshness, regime, or history gates to manufacture trades.
- Keep external exchange collection public/read-only. No inter-exchange transfer or routing.

### P1 — Establish one source of truth for Paper state

- Define one authoritative portfolio event model across USDT and IRT while preserving separate quote-currency wallets.
- Give every ledger a clear role: active, migration-only, or retired. Do not silently combine historical balances/events.
- Reconcile old and new Paper states with deterministic event IDs and explicit migration/replay tests.
- Consolidate risk constants into one versioned policy, with any market/strategy override explicitly bounded and tested.
- Ensure all APIs and reports label the ledger ID, quote unit, virtual seed, realized PnL, and whether values are FX-equivalent.

### P2 — Improve data quality before expanding strategies

- Keep native Tabdeal trade-derived candles as the execution-validation source.
- Continue collecting local history; reject incomplete candles, mixed continuity epochs, stale books, stale tape, and missing market metadata.
- Implement/verify snapshot + delta book sequencing, reconnect recovery, crossed-book checks, and freshness thresholds.
- Retain the 499-market discovery scan, but only admit symbols to live opportunity evaluation when local tape, book depth, fee, and market rules are ready.
- Treat Binance/external OHLCV strictly as research context, not as Tabdeal fills.

### P3 — Qualify one strategy prospectively

- Stop expanding the strategy catalogue until the data and Paper loop are trustworthy.
- Reassess only hypotheses with an economic explanation and a pre-registered test.
- Use point-in-time universe membership; do not select historic winners using current liquidity.
- Evaluate after-cost returns with account-specific fee, spread, depth walk, latency and slippage. Report markouts separately from Paper fills.
- Require untouched OOS plus prospective Paper evidence and enough independent completed trades; the existing small sample is not a promotion threshold.
- Optimize net return per capital-time and risk, but reject a strategy with negative expectancy even if its holding time is short.

### P4 — Complete execution readiness (still no live activation)

- Verify exact Tabdeal Spot market rules and fresh free USDT/IRT balances by read-only calls.
- Complete durable order lifecycle tests: submit, acknowledgement, partial fill, cancel/replace, unknown timeout, query by client ID, restart/reconcile, and duplicate prevention.
- Test the kill switch, stale-data veto, daily-loss stop, portfolio drawdown stop, exposure cap, and fail-closed behavior.
- Keep secrets out of source, logs, artifacts, and client responses.
- Keep the order allowlist and notional limits narrow until each symbol's metadata and lifecycle have been verified.

### P5 — Separate live release review

A small-notional live canary is **not** part of the current MVP. It should be considered only after P1–P4 have evidence-backed passes and the strategy has passed prospective after-cost validation. Live activation is a separate reviewed release, not an automatic consequence of code deployment.

## First runnable / observable surface

The already deployed Worker exposes these read-only or Paper status routes:

| Route | Purpose |
|---|---|
| `/health` | Shadow and trade-capture health |
| `/market-data/health` | Per-symbol capture health |
| `/market-data/watchlist` | Core/dynamic Paper watchlist and capture health |
| `/market-data/opportunities` | Dual-market opportunity snapshot and Paper portfolio summary |
| `/market-data/readiness` | Fail-closed release gates; source currently hard-blocks strategy qualification and leaves the book, durable-order-lifecycle, balance, and slow-history gates unpassed |
| `/market-data/paper-bot` | Legacy USDT Paper ledger |
| `/market-data/irt-portfolio` | Legacy Toman Paper ledger |
| `/market-data/local-4h?symbol=BTCUSDT&limit=20` | Local 4h research-history status |

Use the deployed Worker host from the Cloudflare dashboard; this document intentionally does not assume a workers.dev hostname or custom route.

For a local source check, use Node.js 22 or newer:

```bash
node --version
npm run check
npm test
```

The CI workflow runs both `npm run check` and `npm test`. The latest inspected main-branch CI run on 2026-12-02 completed both steps successfully. These commands validate source/tests; they do not activate trading.

## Acceptance gates for the next MVP release

- [ ] One authoritative dual-quote Paper ledger, with legacy ledger disposition documented and tested.
- [ ] Single versioned portfolio risk policy with quote-unit isolation.
- [ ] Local closed-candle continuity and higher-timeframe gates pass for each eligible symbol.
- [ ] Execution-grade book snapshot/delta/recovery tests pass.
- [ ] At least one strategy has positive after-cost expectancy, acceptable drawdown, robust OOS results, and prospective Paper confirmation.
- [ ] Account-specific fees, market rules, and fresh free balances verified read-only.
- [ ] Durable live-order lifecycle, restart, timeout, and idempotency tests pass.
- [ ] Kill switch, loss limits, exposure limits, and fail-closed readiness tests pass.
- [ ] Separate live-release review recorded; until then, automatic live execution remains disabled.

## Evidence and interpretation limits

- All Cloudflare/D1 checks for this review were read-only. D1 query metadata showed zero rows written and no database mutation.
- No secret values were read.
- No exchange orders, cancellations, transfers, withdrawals, permission changes, or fund movements were made.
- Paper ledgers are virtual simulations and not the owner's exchange balance.
- Price markouts are not fills or realized trading PnL.
- The tournament's OOS result is a research screen, not proof of future profitability; its market data and retrospective selection limitations are stated above.
- This is an operational snapshot. Re-read the live readiness and Paper routes before any release decision.


---

## Post-deployment addendum — 2026-12-02 14:52 UTC

### Main-branch changes and deployed Worker

The following changes were merged into `main`:

- PR #229: readiness now explicitly gates on the active dual-market Paper ledger.
- PR #228: this operational audit and release roadmap.
- PR #230: the dual-market USDT/Toman Paper ledger is the sole Paper entry authority; legacy USDT and IRT ledgers are monitor-only; a read-only consolidated portfolio endpoint was added.

Main-branch CI for merge commit `f74c13f79dd33e92e377a457c7a8400e5fe02c14` completed successfully. The PR #230 head also passed the full test suite: **637 passed, 0 failed**.

Cloudflare Worker `tabdeal-mvp-shadow` was then deployed as version **85** (`03b1484a-853e-4f7e-b7f1-90ae66049eac`) at **14:45:45 UTC**, with 100% of production traffic assigned to that version.

Post-deployment verification confirmed:

- The one-minute cron remains `*/1 * * * *`.
- D1 binding `DB` still points to `d97de02c-127c-41f8-b20f-43a7425d794e`.
- The three existing Secret bindings remain attached by name and type. Secret values were not read.
- Worker observability, compatibility date, and usage model remain unchanged.
- Four scheduled invocations on version 85 (14:47–14:50 UTC) completed with outcome `ok`.

### New read-only production endpoint

`GET /market-data/portfolio` returned HTTP 200 on the deployed Worker.

The response reports:

- `tabdeal-dual-market-paper-v1` as the active authoritative Paper ledger.
- USDT and TOMAN wallets as separate quote-unit accounts.
- Legacy USDT and IRT ledgers as monitor-only, with new entries disabled.
- No open positions in any of the three ledgers at the time checked.
- `actualExchangeBalancesRead: false`, `liveTradingEnabled: false`, `exchangeOrdersCreated: 0`, and `fundsMoved: false`.

The primary Paper wallet's virtual seed is 100 USDT and 30,000,000 Toman. Its latest observed state had one completed losing Paper trade, no open position, and approximately -0.5264 USDT-equivalent realized PnL. These are simulation values only; they are not the owner's exchange balance or realized live PnL.

### Live readiness remains blocked

The deployed `/market-data/readiness` endpoint still returns `overallStatus: "blocked"` and `decision: "WAIT"`.

Passed gates: persistent legacy USDT Paper state, independent Toman Paper lifecycle, and the fresh dual-market Paper ledger.

Remaining blockers:

1. No strategy family passed the latest after-cost qualification tournament.
2. The slow-trend history gate has only 4 contiguous local 4h candles against the 1,200 required.
3. Order-book snapshot/delta/recovery semantics are not execution-grade.
4. Durable live-order submit/fill/cancel/replace/restart reconciliation is not verified.
5. Fresh free quote balances have not been verified for allocation.

Live trading, account writes, and transfers remain disabled.

### Current opportunity scan

The 14:50 UTC dual-market scan evaluated 8 markets, found 0 ranked candidates and 0 Paper-eligible entries, and updated 3 forward markouts. It did not create an order or move funds. The existing Paper ledger continues to wait rather than manufacture a trade.

### Outstanding market-universe freshness issue

The dynamic Tabdeal watchlist was generated at 06:10:17 UTC and expired at 14:10:17 UTC. The latest Worker refresh attempts returned `tabdeal_dynamic_watchlist_stale_or_invalid_time`, so the runtime safely fell back to the six core symbols.

The collector's latest successful GitHub Actions run was `46821929205` at 06:05–06:10 UTC. No later successful dynamic-universe refresh was observed during this review. The strict stale-data gate was not relaxed. Restoring fresh broad-universe discovery is the next operational task; until then the runtime must not claim that the full 499-market universe is being actively evaluated for Paper entries.


---

## Post-deployment addendum — Worker v86 and dynamic universe recovery (2026-12-02 15:09 UTC)

### Cache-bypass correction

PR #233 was merged after CI passed **637 tests, 0 failures**. The dynamic watchlist's public raw-GitHub request now uses `cache: "no-store"`; its worker test asserts that option. The strict source timestamp, market-quality and safety validator was not relaxed.

Cloudflare Worker **version 86** (`535b9199-8892-452a-983e-0774e982a702`) was deployed at **15:06:52 UTC** with 100% traffic. The active multipart Worker source contains the no-store fetch option. D1 binding, three Secret bindings (names/types only), compatibility date, observability and one-minute cron remain unchanged.

The first observed scheduled invocation on version 86 was **15:08:05 UTC**, outcome `ok`, cron `*/1 * * * *`. It logged `TABDEAL_DYNAMIC_WATCHLIST` as `cached_no_candidates`, with `dynamicSymbolCount: 0` and `lastErrorCode: null`.

### Fresh 501-market capture

GitHub Actions run [46908572669](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46908572669) completed successfully at **15:02:41 UTC** and committed updated data to `signal-history`.

The sanitized capture report for **15:01:05 UTC** recorded:

| Measure | Result |
|---|---:|
| Eligible Tabdeal Spot USDT markets discovered | 501 |
| Local Tabdeal order books fetched successfully | 501 / 501 |
| Book candidates after local liquidity/spread checks | 57 |
| Recent-trade activity windows completed | 57 / 57 |
| New symbols qualifying all activity gates | 0 |
| New 4h Binance history candles | 6,492 across 347 symbols |
| Symbols with local-only coverage | 154 |
| Source/parse errors | 0 |
| Append-only history records added | 6,993 |
| Duplicate history records | 0 |

Activity rejections among the 57 book candidates: 54 had a latest trade older than the 3-minute freshness limit, 2 had insufficient trade count, and 1 had insufficient 5-minute quote turnover. Therefore the newly published watchlist correctly has status `no_market_passed_book_and_activity_gates`, zero dynamic symbols, and a source validity window through **2026-12-02 23:01:53 UTC**.

This is not a scanner failure: the 501-market public-data universe and books were captured completely, but no additional symbol passed the live activity gates. The runtime correctly remains on the six core symbols and does not fabricate fresh activity.

### Latest operational snapshot

At **15:09 UTC**, the production `/market-data/portfolio`, `/market-data/readiness`, and `/market-data/opportunities` endpoints all returned HTTP 200.

- The dual-market Paper ledger remained the single authority; no position was open.
- It still had one completed losing virtual trade and approximately -0.5264 USDT-equivalent realized Paper PnL.
- Legacy USDT and IRT ledgers remained monitor-only; no new legacy entries were permitted.
- Readiness remained `blocked` / `WAIT`: no qualified strategy, insufficient 4h history, unverified execution-grade order-book recovery, incomplete durable live-order lifecycle, and unverified free balances.
- Live trading remained disabled; no exchange orders were created and no funds were moved.

The no-store change repairs stale-source recovery, not trading economics. The zero-symbol dynamic result is retained as a strict quality outcome; no freshness threshold or strategy gate was loosened.
