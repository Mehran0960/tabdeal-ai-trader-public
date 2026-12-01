# Dual-Market MVP Operating Report — 2026-12-01

## Release

- Repository: `Mehran0960/tabdeal-ai-trader-public`
- Main commit: `00e05d7b26c70792c36d7866350c46e1139d8f71`
- Conservative FX valuation change: PR [#189](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/189), merged after successful PR CI and successful main CI run [#46584455327](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46584455327).
- Cloudflare Worker: `tabdeal-mvp-shadow`
- Active Worker version: `46c81d21-e8b1-4124-8829-cdaaeb97c386` (version 53), 100% traffic.
- D1 migration `0016_tabdeal_dual_market_opportunity_engine.sql` is applied; opportunity, signal, Paper ledger and 1h/1d candle tables are present.
- Existing D1 and secret bindings were preserved. No secret values were read or changed.
- Cron remains every minute; the dual-market discovery scan cadence is five minutes.

## Live operating snapshot

Latest persisted opportunity snapshot observed at **2026-12-01 05:40:04 UTC**:

- 8 markets evaluated: 6 USDT-quoted and 2 IRT-quoted (Toman).
- No markets were excluded from this bounded watchlist.
- 1m, 5m and 15m local trade-derived timeframes were ready for all 8 markets.
- 1h, 4h and 1d histories were not yet sufficient for the configured strategy thresholds.
- Synthetic USDT/Toman valuation bridge was usable, derived from BTCUSDT/BTCIRT and ETHUSDT/ETHIRT books. The conservative ask-side rate was used for IRT-equivalent valuation and sizing. This is a valuation reference, not an executable conversion route.
- 0 ranked candidates and 0 Paper-eligible entries in the latest scan. The engine correctly declined to manufacture a trade when estimated costs and signal conditions did not justify entry.

## Paper portfolio

- Virtual starting wallets: 100 USDT and 30,000,000 Toman.
- Latest stored USDT-equivalent equity: approximately 200.24 USDT, valued using the conservative FX ask.
- Realized PnL: 0; completed trades: 0; open positions: 0.
- The equity difference from earlier snapshots is FX revaluation of the virtual Toman wallet, not realized trading loss.
- Paper entries use order-book depth walking; exits use local trade-candle triggers with conservative cost reserves. They are estimates, not exchange fills.
- The older standalone IRT canary continues to manage and close its pre-existing virtual position, but new entries in that legacy ledger are disabled. New IRT and USDT Paper entries must pass through the shared dual-market portfolio; the legacy IRT signal/markout stream remains research-only.

## Risk controls

- Maximum planned loss per entry: 0.25% of total virtual equity.
- Maximum gross exposure: 20% of equity.
- Quote-wallet cash reserve: 20%.
- Daily loss stop: 2%.
- Peak-to-trough drawdown stop: 20%.
- Maximum concurrent positions: 1.
- ATR-based stops wider than 2% are rejected.
- Profit ladder: 40% / 30% / 30% at 1R / 2R / 3R; maximum holding time 24 hours; three consecutive losing trades trigger a six-hour cooldown.
- Kill switch: Worker variable `TABDEAL_DUAL_MARKET_KILL_SWITCH=true` blocks new entries for this subsystem.

## Live-trading gate

The readiness endpoint remains **BLOCKED / WAIT** with five blockers:

1. No strategy qualified in the latest 18-hypothesis research screen.
2. Slow-trend history is insufficient (2 contiguous local 4h candles versus 1,200 required by the separate slow-trend gate).
3. Exchange order-book snapshot/delta sequencing and recovery are not verified to execution grade.
4. Durable live order lifecycle (idempotency, ambiguous submission recovery, partial fills, cancel/replace and restart reconciliation) is not verified.
5. Fresh read-only free balances are not verified for portfolio allocation.

The dual-market subsystem remains Paper-only: zero exchange orders, no private account API use, and no funds moved. No automatic live-trading, account-write, order or transfer permissions were enabled.

## Scope and known limitations

- This MVP scans a bounded operational watchlist, not every listed Spot market. Current coverage is six core USDT symbols plus BTCIRT and ETHIRT.
- Higher timeframes become eligible only as sufficient native local Tabdeal trade-derived history accumulates. No guessed historical-kline endpoint or foreign OHLCV substitution is used.
- Cross-quote basis is observation-only. It is not treated as executable arbitrage without a real conversion route, inventory controls and three-leg partial-fill/recovery handling.
- The heuristic rank score is not a calibrated success probability. No Sharpe, Sortino, expectancy or profitability claim is made from the current sample.

## Endpoints

- `GET /market-data/opportunities`
- `GET /market-data/readiness`
- `GET /health`

**Operating decision: continue autonomous discovery and forward Paper observation; do not activate live orders.**


## Legacy IRT Paper entry consolidation — 2026-12-01

The standalone `tabdeal-irt-toman-paper-v1` ledger is now a close-only compatibility path. The Worker explicitly disables new entries in that ledger while continuing to process its existing open position through the same local candle, stop, take-profit and time-stop lifecycle. The legacy signal/markout capture remains active for research, but it no longer opens portfolio positions. New Paper entries in either quote asset belong to `tabdeal-dual-market-paper-v1`, which enforces one shared position limit and shared risk sizing. The pure ledger transition remains testable with explicit `allowNewEntries: true`; its production runner defaults to `false`.

This change does not merge or relabel historical balances, events, or PnL between the two ledgers. The old IRT position is allowed to close under its original Toman-denominated assumptions. No actual Tabdeal order or account balance is touched.


## Post-unification production checkpoint — 2026-12-01 05:55 UTC

- PR [#190](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/190) was merged as commit `19d0f9a59c8354a379833f69d4b2b25120a2a64c`. Public Research CI run [46586029785](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46586029785) completed successfully, including syntax checks and the full Node test suite.
- Cloudflare Worker `tabdeal-mvp-shadow` version 56 (`e8a12118-0443-4a3f-8f16-5dede0a669fe`) is deployed at 100% traffic under deployment `f618e692-6351-4b26-9fe5-2bc79f301522`.
- The Worker bundle contains the main entry point and all 13 transitive local modules. Cloudflare confirmed both `fetch` and `scheduled` handlers. The existing D1 binding and all three existing secret-text bindings were preserved; no secret values were read or changed. The one-minute Cron was not changed.
- The standalone legacy IRT portfolio is now close-only in the production Worker. Its existing BTCIRT virtual position continues through its original candle, stop, take-profit and time-stop logic. New entries from that legacy signal path are suppressed; new Paper entries must use the shared USDT/IRT portfolio. Historical ledgers and PnL were not merged or relabelled.
- The first post-deploy scheduled cycle updated the legacy IRT ledger at **05:55:02 UTC** and wrote no new IRT BUY event. BTCIRT's existing 0.00000419 virtual position remained open and unhalted. This confirms lifecycle processing continued; it does not mean the position was closed.
- The shared dual-market engine wrote a new snapshot at **05:55:04 UTC**: 8 markets evaluated (6 USDT, 2 IRT), one ranked candidate, and zero Paper-eligible entries. The candidate was XRPUSDT `volatility_expansion` on 5m: observed move 28.91 bps versus modeled round-trip friction 111.79 bps, additionally blocked by sparse trade-tape evidence. It was correctly not entered.
- The IRT local signal for ETHIRT was `BUY_CANDIDATE`, but failed the spread gate; it was not eligible for Paper entry. No new exchange order, cancellation, private balance read, or funds movement occurred.
- The dynamic USDT watchlist's prior snapshot expired at **2026-12-01 00:08:37 UTC**. The Worker is correctly falling back to the six core USDT symbols rather than trusting stale dynamic entries. The last successful dynamic-history workflow was re-run (attempt 2); at this checkpoint its collector was still running. No additional symbol is considered active until the new report is committed and a fresh Worker read accepts it.

**Operating decision remains Paper / WAIT for live trading.** This deployment consolidates Paper entry authority and corrects production diagnostics; it does not validate strategy profitability or satisfy the five live-trading release gates.


## Forward-markout gross/net decomposition — 2026-12-01

The dual-market summary now exposes, by quote asset and strategy family, the average observed pre-signal move, modeled round-trip friction, and both gross and net forward markouts at 5, 15 and 60 minutes. Recent signal rows expose the corresponding gross/net values individually.

- Gross markout is the move from the recorded entry-side ask to the next eligible local trade-candle close.
- Net markout subtracts the stored modeled round-trip friction.
- These remain forward price observations, not exchange fills, realized PnL, or proof of a tradable edge.
- The diagnostic makes it possible to distinguish weak directional signals from signals whose apparent gross movement is consumed by fees, spread, slippage and latency.

No cost assumption is reduced, no strategy is promoted, and no live-execution flag is changed by this reporting improvement. The current operating decision remains Shadow/Paper and WAIT.


## Fee-aware forward-evidence checkpoint — 2026-12-01 09:38 UTC

### Diagnostic publication
- PR [#191](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/191) merged as `b1a3590f888651279228f3e09da6369c66ed8d80`; PR CI and post-merge main CI both passed (run [46617985631](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46617985631)).
- Worker version 57 (`278b48c8-813a-4220-95f9-a9506d711080)) is deployed at 100% under deployment `95521b2e-3aef-453c-9ef0-267061c0d580`. The 14-module bundle retains `fetch` and `scheduled` handlers, the existing D1 binding, all three secret-text binding references, and the one-minute Cron. No secret values were read or changed.

### Actual forward signal evidence
The production D1 signal table was queried read-only for signals generated since 2026-12-01 00:00 UTC. At the checkpoint it contained 130 signals, with these matured forward markouts:

| Horizon | Matured observations | Mean gross markout | Mean net markout | Net-positive observations |
|---|---:|---:|---:|---:|
| 5 minutes | 110 | -12.99 bps | -126.42 bps | 0 |
| 15 minutes | 108 | -6.96 bps | -120.35 bps | 0 |
| 60 minutes | 57 | -0.53 bps | -113.95 bps | 0 |

Mean modeled friction was 113.80 bps per round trip. Gross-positive counts were 25/110, 43/108 and 31/57 respectively, but **no matured observation was net-positive after modeled costs**. Signals are overlapping and not independent statistical trials; markouts remain candle-close observations rather than actual exchange fills.

This confirms that current failure is not only the fee hurdle: aggregate gross forward direction is also negative or approximately flat. The current short-term entry families must not be promoted.

### Exploratory alternative-entry screen
A research-only, close-to-close screen was run on up to 3,000 recent native 1-minute candles per symbol across the nine monitored markets. It compared trend-pullback reclaim, pullback-and-break-high, short-term momentum and range breakout, with signal throttling and a flat 120 bps round-trip cost stress. Results were in-sample and lacked historical executable bid/ask data.

| Experimental pattern | 4h gross avg (n) | 8h gross avg (n) | 12h gross avg (n) | 24h gross avg (n) |
|---|---:|---:|---:|---:|
| Trend-pullback reclaim | +5.19 bps (36) | -42.82 (38) | -62.39 (35) | -83.20 (32) |
| Pullback then break-high | +6.80 (69) | -29.23 (64) | -52.56 (61) | -37.37 (66) |
| 5m momentum | -0.65 (48) | -19.39 (43) | -40.92 (42) | -23.64 (41) |
| Range breakout | +8.39 (66) | -27.39 (58) | -57.18 (54) | -8.85 (60) |

No tested pattern approached the 120 bps cost hurdle. None is promoted to the trading engine. These exploratory results are not an out-of-sample backtest or profitability estimate.

### Current universe and operating decision
- Dynamic rotation refreshed successfully using Tabdeal-local market metadata, order books and recent trades: 499 active USDT markets scanned, 70 passed initial book checks, but only one non-core symbol (PEPEUSDT) passed the recent-trade activity gate. The fresh watchlist expires at 2026-12-01 15:18:52 UTC.
- Current engine evaluates nine markets (seven USDT and two IRT); 1m/5m/15m are available, while 1h/4h/1d local coverage remains incomplete.
- Shared dual-market Paper portfolio has no open position and zero completed trades. No live orders, private-account calls or funds movement occurred.
- Readiness remains `blocked`, decision `WAIT`: no strategy qualified, 1,200 contiguous local 4h bars not available, order-book synchronization/recovery not execution-grade, durable live order lifecycle not verified, and free quote balance not verified.

**Decision: continue market discovery, prospective Paper evidence and cost-aware research only. Do not loosen the cost model, lower risk gates, or enable live execution to manufacture activity.**
