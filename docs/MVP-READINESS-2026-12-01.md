# Tabdeal Spot MVP readiness assessment — 2026-12-01

**Audited branch:** `main`  
**Audited HEAD:** `575630256b1c11b0e0082995f85a5158985b98f4`  
**Decision:** keep the project in Shadow / Paper. Do not enable automatic live execution.

## Executive assessment

The repository is not an empty bot scaffold. It already contains substantial market ingestion, research, portfolio-risk, Paper simulation, and signed Tabdeal API code. Rebuilding those layers or adding more indicators now would increase complexity without addressing the actual blockers.

The current state is best described as **an operational market-observation and research system with partial Paper and execution components**, not yet as a validated autonomous trading system.

The most recent six-family tournament (18 strategy/cost hypotheses, run [46481179958](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46481179958)) had **zero families pass all research gates**. The dual-momentum hypothesis lost 19.30% in its base-cost OOS case and had 23.08% maximum drawdown. The relative-value family had a positive base case but failed drawdown, stress-cost, consistency, and false-discovery gates. No strategy should be promoted on those results.

## Existing architecture inventory

| Layer | Existing implementation | Readiness |
|---|---|---|
| Data ingestion | Tabdeal exchange metadata, public trades, REST depth, WebSocket depth diagnostics, forward-only local 1m candles, local 4h archive, external historical research, optional Kraken context, Alternative.me history | Strong foundation; provenance and per-source continuity are explicit |
| Market universe | Full Spot metadata retention, local book screening, point-in-time snapshots, IRT and USDT quote separation | Observation is broad; execution qualification is narrower |
| Strategy engine | EMA trend, relative value, momentum, hybrid, Donchian breakout, mean reversion, dual momentum, local 1m signals, micro-capital trend-pullback research | Research only; no strategy qualified |
| Risk | `src/risk.js`, `src/live-portfolio-allocator.js`, explicit loss/exposure/drawdown stops, fee/slippage-aware size planning | Useful primitives; allocator is USDT-only and not a durable portfolio service |
| Paper | `src/paper-engine.js`, `src/tabdeal-paper-bot.js`, D1 state/event ledger, leases, local-book fills, 1R/2R/3R partial exits | USDT Paper path exists in source; production/source parity and longer forward sample still need verification |
| IRT Paper | Separate Toman-denominated IRT signal and forward-markout path | Not a complete persistent position/portfolio simulator |
| Execution | Signed Tabdeal request builders, LIMIT/OCO, lookup and cancel helpers, dynamic USDT sizing planner | Building blocks exist; end-to-end autonomous order/position lifecycle is not activated |
| Operations | GitHub Actions, scheduled collectors/research, Worker/D1 capture, artifacts, read-only health endpoints | Operational foundation exists; evidence must stay separated from trade approval |
| Quality | Node 22, `npm run check`, `npm test`, extensive unit/integration tests | CI is active; a passing test run is not a profitability result |

### Important implementation boundaries

- `src/live-portfolio-allocator.js` currently sets `quoteAsset: "USDT"`, sizes only long Spot BUY entries, and permits one concurrent position. Its policy requires strategy qualification, forward-Paper qualification, point-in-time universe proof, licensed data, verified quote units, verified market rules, and a verified local book.
- `src/spot-take-profit-ladder.js` currently builds USDT OCO exit tranches. The persistent forward Paper bot also uses a USDT portfolio ledger. The IRT signal/markout pipeline is deliberately separate and does not yet provide an equivalent Toman portfolio lifecycle.
- `src/tabdeal-spot-execution.js` defaults to live trading disabled, kill switch active, BTCUSDT-only allowlisting, and no automatic POST retry. These are safe defaults. Request builders and unit tests do not amount to a deployed autonomous executor.
- The standing BUY/SELL mandate in `config/live-trading-mandate.json` records owner authorization, but its activation block correctly keeps `automaticLiveTradingEnabled=false`. Authorization is not a strategy qualification.

## Current evidence and blockers

1. **Strategy qualification: FAIL.** The 30 November six-family/18-hypothesis tournament returned zero qualified families. The broad history-only universe had retrospective selection bias and zero local-liquidity-qualified symbols, so it cannot be used to promote Paper candidates.
2. **Local 4h archive: warming, with first production bars now collected.** A read-only D1 query at 2026-12-01 00:17 UTC found 15 closed 4h candles across 10 symbols. The latest stored window opened at 20:00 UTC on 30 November and was written at 00:00 UTC on 1 December. This is progress from the initial zero-bar readiness check, but remains far below the 1,200 consecutive bars needed by the slow-trend readiness gate. All history must accumulate prospectively; it cannot be manufactured by backfill.
3. **Order-book semantics: not execution-grade.** WebSocket depth is currently diagnostic. Snapshot/delta synchronization and recovery semantics have not been independently proven. A fresh-looking stream message is not enough to authorize an order.
4. **Watch signals are not trade candidates.** The latest long market-watch run evaluated 1,014 metadata rows and flagged 397 watch signals. Its own report says these derive from one-minute order-book midpoint bars, not executed trades, and require fresh Tabdeal trade-tape confirmation plus execution-grade local-book reconciliation. The run is a discovery feed, not 397 buy opportunities.
5. **Fee hurdle is material.** The read-only account audit confirmed 40 bps Maker and 40 bps Taker per filled order at audit time. A round trip therefore starts at about 80 bps in commission alone, before spread, slippage, latency, market impact, and missed/partial fills.
6. **IRT capital path is incomplete.** IRT quotes are treated as native Toman and are not converted by a Rial ×10 factor. The existing IRT canary checks signal/markouts and ticket feasibility, but the complete IRT position ledger, Toman-native portfolio risk allocator, and positive free-IRT balance confirmation are still prerequisites.
7. **Autonomous execution lifecycle is incomplete.** Durable server-side state for submitted orders, uncertain POST outcomes, partial fills, OCO replacement/cancellation, stop lifecycle, restart recovery, and reconciliation must be complete before enabling live orders. Do not trust caller-supplied risk flags as a substitute for server-side evidence.

## MVP architecture and execution order

Keep the existing modular architecture. Do not add more strategy families until the data and Paper loop provide decision-quality evidence.

### Phase 1 — Operational Shadow/Paper MVP

- Keep Tabdeal Spot as the only execution venue; no margin, futures, leverage, shorting, borrowing, transfers, or withdrawals.
- Keep source-specific ledgers separate: USDT in USDT and IRT in Toman. Never combine raw balances, prices, notionals, PnL, or drawdown across quote currencies without an explicit, timestamped conversion policy.
- Use only closed, trade-derived local candles for signal validation. Keep order-book midpoint signals as discovery-only.
- Verify that the deployed Worker version and D1 schema match the current source for the Paper portfolio, TP1/TP2/TP3 partial exits, stop handling, idempotent event writes, and lease/restart recovery.
- Add a complete IRT/Toman Paper position lifecycle as a separate ledger, reusing strategy/risk interfaces but not USDT numeric balances.
- Surface a concise, machine-readable readiness report with each blocker and the latest evidence timestamp. A missing or stale prerequisite must resolve to WAIT.

**Exit criteria:** repeatable scheduled Paper ticks, persistent positions and events, correct fee/cost accounting, conservative target/stop fills, restart recovery, no duplicate events, and separate USDT/IRT reconciliation.

### Phase 2 — Prospective strategy qualification

- Freeze each strategy version and entry/exit parameters before observing the validation window.
- Use a new prospective Tabdeal-local dataset and executable local quotes; do not re-tune against the already-consumed Binance OOS samples.
- Pre-register the minimum sample size and evaluation horizon. Evaluate after fees, spread, slippage, latency, missed fills, and partial fills.
- Require positive net expectancy, controlled drawdown, consistency across independent windows, comparison against a cash/benchmark baseline, walk-forward stability, and multiple-testing correction.
- Keep a strategy in observation/Paper when evidence is insufficient. WAIT is a valid result.

**Exit criteria:** all existing strategy, data-quality, local-liquidity, out-of-sample, forward-Paper, and false-discovery gates pass on a fresh, untouched validation period.

### Phase 3 — Restricted live execution

Only after Phases 1 and 2 pass:

- Build the production orchestrator around a durable server-side portfolio/order ledger; the allocator must consume trusted account, position, open-order, exchange-filter, fee, and local-book snapshots.
- Reconcile every client order ID before retrying an uncertain submission. Never blindly retry an order POST.
- Test LIMIT entry, OCO exits, cancel/replace, partial fills, stop gaps, process restarts, stale data, rate limits, clock skew, and kill-switch behavior.
- Start with one position, low gross exposure, and the existing risk caps. Never enlarge an order merely to satisfy an exchange minimum; reject it when risk-based size is below the minimum.
- Keep live activation false until the complete end-to-end test and monitoring evidence is reviewed.


## Live read-only runtime snapshot — 2026-12-01 00:17 UTC

The connected Cloudflare account was inspected using read-only API calls. No Worker settings, schedules, secrets, database rows or exchange settings were changed.

- `tabdeal-mvp-shadow` is deployed with 100% traffic on the latest deployment observed at 2026-11-30 18:53:33 UTC. Its Cron is `* * * * *` (once per minute).
- The Worker has its D1 binding and three secret bindings by name. Secret values were neither requested nor exposed.
- D1 contains the USDT Paper state/event tables, separate IRT signal table, 1m trade-candle table and 4h aggregate table.
- The USDT Paper ledger has one portfolio state row, updated at 00:15:08 UTC; it reports no open position and is not halted. Its event ledger contains two events total: one virtual BUY and one virtual SELL. The latest event was 2026-11-29 11:55:08 UTC. This is evidence that the Paper ledger exists and has operated, not a meaningful profitability sample.
- The signal tables contain 5,610 USDT rows (45 BUY_CANDIDATE and 19 marked Paper-eligible) and 545 IRT rows (88 BUY_CANDIDATE and 4 marked Paper-eligible). These are signal/eligibility records, not executed or completed trades.
- D1 held 37,275 local 1m candles across 12 symbols. In the latest 240 closed minutes, trade-bearing minute counts were BTCUSDT 84, BTCIRT 143, ETHUSDT 34, ETHIRT 72, SOLUSDT 23, XRPUSDT 31, DOGEUSDT 23 and PAXGUSDT 12. Several symbols therefore have sparse real-trade coverage even when closed minute rows exist; a row with no trade is not a real trade observation.

The runtime is active enough to gather prospective evidence, but the Paper event count and sparse trade-minute distribution do not support strategy promotion. The required next step remains improving execution-quality data and building a statistically useful forward-Paper sample, not relaxing thresholds.

## Validation snapshot

- Public Research CI run [46488609065](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46488609065): successful on the latest code commit before the documentation-only main update.
- Six-family tournament run [46481179958](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46481179958): completed successfully as a research job; zero qualified strategies.
- Continuous market-watch run [46488608993](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46488608993): completed; 1,014 markets evaluated; watch signals are discovery-only.
- One-shot order monitor run [46531951633](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46531951633): completed successfully in read-only mode and reported the monitor as already complete. This is not evidence that the autonomous portfolio executor is active.

**No new live order, cancellation, account transfer, or funds movement is part of this assessment.** The next engineering priority is Paper lifecycle and ledger parity (including IRT), not relaxing strategy thresholds or forcing a first trade.


## Read-only readiness endpoint

The `GET /market-data/readiness` endpoint returns a sanitized readiness snapshot from the deployed Shadow Worker. It keeps USDT and native-Toman IRT evidence separate, reports the latest recorded research qualification result, the 200-day local 4h history gate, and the known Paper/execution blockers. It performs D1 reads only and does not access private balances, create/cancel orders, move funds, or change any live-trading setting.

The endpoint is intentionally fail-closed: its decision remains `WAIT`, and the report always returns `automaticLiveTradingEnabled=false` and `exchangeOrdersAllowed=false`. A clean report would only mean "ready for manual activation review", not permission to trade. Strategy evidence is timestamped and becomes stale after seven days; missing data or failed reads remain blockers.

Example:

```bash
curl https://<deployed-worker-host>/market-data/readiness
```


## Live Worker release and first operational snapshot — 2026-12-01 00:55 UTC

- Main commit: `fe2d8b2232a2d3c223040eba63248d74f2430d6f` (`feat: add fail-closed MVP readiness endpoint`).
- Cloudflare Worker: `tabdeal-mvp-shadow`, version `45`, deployment `1971d8a1-ac3c-4bbe-b8d1-8b543d2c8640`, 100% traffic. Version ID: `3f15b18c-7f48-4958-9c9a-48731e6db5c8`.
- The deployment retained the existing D1 `DB` binding and `TABDEAL_API_KEY`, `TABDEAL_API_SECRET`, `TABDEAL_DIAGNOSTIC_TOKEN` secret bindings. Secret values were not read or changed.
- `GET /market-data/readiness` was checked against the live Worker and returned HTTP 200. It returned `overallStatus=blocked`, `decision=WAIT`, `automaticLiveTradingEnabled=false`, and `exchangeOrdersAllowed=false`.
- At the readiness snapshot, the USDT Paper ledger was running, had no open position, and had 2 ledger events (one BUY and one SELL). The single completed BTCUSDT round trip realized `-0.2249850756 USDT`; cash was `99.7750149244 USDT` from a virtual initial balance of `100 USDT`. The ledger was not halted. This is a tiny sample, not a strategy-performance estimate.
- IRT remains signal/markout-only: BTCIRT had 3 eligible forward observations / 3 completed 60-minute markouts, average net markout `-142.85 bps` at 40 bps per side and 0 wins; ETHIRT had 1 / 1, average `-32.58 bps` and 0 wins. These are signal markouts, not realized PnL or a position ledger.
- `/health` returned HTTP 200. The latest stored shadow scan was `2026-12-01T00:45:13Z`, still within the configured 30-minute freshness window when checked; the trade-capture poll was at `00:54:03Z`, with no continuity gaps and 240 consecutive closed minutes.
- The release changed code visibility only: no order was submitted or cancelled, no private account balance was read, and no funds were moved.

### Remaining release blockers

The live readiness endpoint currently reports five blockers: no qualified strategy; only one contiguous local 4h candle versus the 1,200-bar slow-trend requirement; order-book synchronization/recovery not yet execution-grade; durable order submission/partial-fill/cancel-replace/restart recovery not verified; and free quote balance not verified for allocation.

Do not interpret the running Paper worker as permission to trade live. Its next job is to continue collecting forward evidence while keeping `WAIT` for strategy promotion.


## IRT/Toman persistent Paper portfolio — deployed 2026-12-01

PR #181 introduced the isolated D1 portfolio ledger for native IRT spot pairs and was merged to `main` as commit `35ed68f6bddd3db584c64ab9efd96a3a814465f1`. The account unit is explicitly **Toman**; it does not reuse USDT-labelled state or PnL fields.

- Virtual initial balance: 1,000,000 Toman (simulation capital only).
- One open position across BTCIRT/ETHIRT; a new position is rejected while another is open.
- Risk controls: max 0.5% modeled equity risk per entry, 20% position exposure, 2% daily loss halt, 10% peak-to-trough drawdown halt, 3-loss cooldown, and a 93,750-Toman ticket cap.
- Execution assumptions: 40 bps fee per side, spread/latency allowance, and one-minute real-trade candle fills only. No-trade carry-forward candles may mark continuity but never create fills.
- Exit lifecycle: stop loss, 40%/30%/30% targets at 1R/2R/3R, fee-adjusted stop movement after TP1, and 24-hour time stop.
- Persistence: single-portfolio lease, atomic state/event batch, deterministic event IDs, and a restart cursor using the last processed closed minute.
- New read-only endpoint: `/market-data/irt-portfolio`.
- The Worker manages an existing IRT position on every minute tick, independently of the five-minute signal cadence.

This is a forward-Paper implementation, not evidence of profitability. The portfolio seed is not the user's exchange balance. The strategy qualification gate remains failed (0 of 18 hypotheses qualified). The 1,200-bar local 4h slow-trend history gate, order-book recovery semantics, durable **live** order lifecycle, and read-only free-balance verification remain separate release blockers.

Migration `0015_tabdeal_irt_paper_portfolio.sql` was applied to the production D1 database and verified. Worker version 46 (`aafc5fdb-f965-4aa3-9a9e-b48da55ff1f3`) is deployed at 100% traffic under deployment `43f0c2c5-7d4b-449e-aa64-d943750dbc47`. The active version was verified to retain the `DB` binding and all three existing secret bindings; secret values were not read or changed.

### Live operational snapshot — 2026-12-01 01:08 UTC

- `GET /market-data/irt-portfolio`: HTTP 200; portfolio status `running`; virtual capital, cash and equity each 1,000,000 Toman; no open position, no completed trades, and 0 realized/unrealized PnL. This is simulation capital, not the user's exchange balance.
- `GET /market-data/readiness`: HTTP 200; IRT ledger gate `passed` and lifecycle schema verified; overall decision remains `WAIT` and overall status remains `blocked` because five independent release gates are still blocked.
- Strategy qualification remains 0 of 18 hypotheses. Slow-trend history is 1 of 1,200 required contiguous local 4h bars. Order-book synchronization/recovery, durable live order lifecycle, and read-only free quote balance remain unverified.
- IRT forward markouts remain negative at 40 bps per side: BTCIRT -142.85 bps (3 completed 60m observations) and ETHIRT -32.58 bps (1 observation). Latest BTC signal was not paper-entered because the 76.35 bps spread exceeded the 30 bps gate; latest ETH signal was `WAIT`.
- USDT Paper still has one completed round trip with realized PnL -0.224985 USDT and no open position. No live exchange order was created, no private account data was read, and no funds were moved.

The Worker remains Paper-only: automatic live trading, exchange orders, account writes and transfers are all disabled. Passing the IRT ledger gate verifies persistence and lifecycle plumbing, not strategy profitability.

### Historical OHLCV source verification — 2026-12-01

Reviewed the official [Tabdeal API documentation](https://docs.tabdeal.org/) and the official [Tabdeal API Postman collection](https://github.com/Tabdeal-Exchange/tabdeal-api-postman). The documented Spot market endpoints include depth/order book, recent trades, exchange market metadata, ping and server time; the market WebSocket documents the `@depth@2000ms` order-book stream. The published Spot API navigation does not document a historical kline/candlestick endpoint.

Therefore the bot does **not** assume Binance-compatible `/klines` routes or ingest guessed/undocumented OHLCV endpoints for research backfill. Local 4h bars continue to be aggregated only from contiguous, closed, native Tabdeal trade-derived 1m candles. Without a verified historical source, the 1,200-bar/200-day regime remains blocked until sufficient valid local history accumulates or Tabdeal supplies a supported historical feed.


## Updated live forward-evidence — 2026-12-01 09:38 UTC

A read-only aggregation of production D1 signals generated since 00:00 UTC found 130 observations. Matured mean gross/net markouts were -12.99/-126.42 bps at 5m (110 observations), -6.96/-120.35 bps at 15m (108), and -0.53/-113.95 bps at 60m (57). Mean modeled round-trip friction was 113.80 bps. There were zero net-positive matured markouts at all three horizons. These records overlap in time and are not independent trials; close-based markouts are not fills.

A separate in-sample screen of four alternative entry patterns over recent native 1m candles also failed to approach a 120 bps round-trip cost hurdle, including 4h, 8h, 12h and 24h holding horizons. It used no historical executable bid/ask data and is not an out-of-sample qualification result. No alternative family was promoted.

The dynamic Tabdeal-local watchlist refreshed: 499 active USDT markets scanned, 70 passed initial book checks and one non-core symbol (PEPEUSDT) passed the recent-trade activity gate. Current monitoring remains nine markets in total (seven USDT and two IRT).

The current release decision remains **blocked / WAIT**. Strategy qualification is still 0 of 18; the 1,200-bar local 4h history, execution-grade order-book recovery, durable live order lifecycle and fresh read-only free-balance gates remain unresolved. No live exchange order or funds movement is permitted by the current deployment.

## Dual-market forward-horizon efficiency report — 2026-12-01 18:48 UTC

PR [#201](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/201) was merged to `main` as `ed3def1a60f7e1720edd5c542a91ddc0a0845a59`. It adds quote-asset / strategy-family / timeframe reporting for the 5m, 15m and 60m forward markouts: average gross and net bps, actual elapsed time, average net bps per elapsed hour, and net-positive markout rate. The report explicitly labels these as overlapping observations, not realized fills, calibrated expectancy, or trade win rate.

The matching Worker module was uploaded to `tabdeal-mvp-shadow` at 2026-12-01 18:47:56 UTC. The upload included all 14 existing modules and replaced only `src/dual-market-opportunity-runtime.js`. Cloudflare created deployment `93a014ff-c7d5-41aa-9a37-e85c9d10c933`, version `28efe505-4300-4364-bdd1-79e275fd4ec6`, with 100% traffic. The existing `* * * * *` Cron schedule remained configured. The three Secret bindings (`TABDEAL_API_KEY`, `TABDEAL_API_SECRET`, `TABDEAL_DIAGNOSTIC_TOKEN`) remained present; secret values were not read or changed. A subsequent scheduled IRT Paper state write at 18:49:03 UTC confirmed that the runtime and its D1 write path continued operating after upload.

### Live dual-market evidence at 18:45–18:49 UTC

- Latest stored dual-market snapshot at 18:45:10 UTC: 8 markets evaluated (6 USDT, 2 IRT), 10 discovery candidates and **0 Paper-eligible candidates**. The 1m / 5m / 15m local history was ready for all eight markets; the 1h / 4h / 1d horizons were still warming.
- The dual-market Paper portfolio had no open position and zero Paper trade events; its decision remained `no_eligible_paper_candidate`. Its virtual quote wallets remained 100 USDT and 30,000,000 Toman. These are simulation balances, not account balances.
- Matured forward net markouts remained negative in both quote groups, with zero positive observations: IRT — 63 / 61 / 61 marks at 5m / 15m / 60m and mean net returns -147.04 / -143.68 / -149.51 bps; USDT — 227 / 219 / 209 marks and mean net returns -128.71 / -131.82 / -133.03 bps. Samples overlap and are not independent.
- The separate IRT/Toman Paper ledger retained one completed virtual trade, with cumulative realized PnL +191.6169 Toman on 1,000,000 Toman virtual starting capital, across three ledger events (BUY, partial TP1, final stop). This is one tiny simulation sample, not evidence of a repeatable edge.
- No strategy thresholds, paper-entry gates, risk limits, balances, API permissions, or exchange order behavior changed in PR #201 or this Worker upload. Automatic live trading and exchange orders remain disabled.

Sharpe, Sortino, profit factor, and portfolio expectancy must not be inferred from these overlapping signal markouts. They require a sufficiently long, timestamped, non-overlapping portfolio equity / realized-trade return series with consistent costs. Until then, these fields remain unavailable for strategy promotion rather than being estimated from unsuitable observations.

### Post-deployment scheduled scan — 2026-12-01 18:50 UTC

The deployed Worker module was read back from Cloudflare and matched the merged GitHub source exactly. Its first subsequent dual-market scheduled scan completed at 18:50:04 UTC: 8 markets evaluated, 11 discovery candidates (9 USDT / 2 IRT), and 0 Paper-eligible candidates. All 8 markets had ready 1m / 5m / 15m histories; 1h / 4h / 1d data remained in warm-up. The snapshot reports `liveTradingEnabled=false`, `exchangeOrdersCreated=0`, and `fundsMoved=false`.
