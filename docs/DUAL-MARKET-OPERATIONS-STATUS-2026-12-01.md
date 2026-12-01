# Dual-Market MVP — Operational Status

**Audit date:** 2026-12-01  
**Runtime:** Cloudflare Worker `tabdeal-mvp-shadow` + D1  
**Scope:** Tabdeal Spot USDT and IRT/Toman  
**Mode:** Shadow discovery + forward Paper; live execution disabled

## Executive result

The dual-market opportunity engine and shared virtual portfolio are deployed and producing snapshots. The last inspected snapshot was generated at **2026-12-01 18:55:04 UTC** and evaluated **8 markets**: 6 USDT and 2 IRT. The engine found candidates, but **zero were Paper-eligible and zero were live-eligible**. The Paper ledger contains no entries, no completed trades, and no open position.

This is a functioning discovery-and-decision pipeline, not evidence of profitable trading. The correct current decision is **WAIT**. No real exchange order has been created and no funds have been moved.

## Runtime and data freshness

- Worker version 64 is deployed at 100% traffic. Its scheduled handler is present.
- The deployed Worker entrypoint, dual-market runtime, and opportunity-engine files were hash-checked against the corresponding GitHub main files and matched.
- The Worker has the expected D1 binding and protected secret-binding names. Secret values were not read or exposed.
- The Cron schedule was recorded as `*/1 * * * *` at 18:55:38 UTC. A scheduled invocation from the active version was subsequently observed at 18:57:06 UTC.
- D1 contained **150 opportunity snapshots** at the audit query. The latest stored snapshot and Paper-state update were 18:55:04 UTC.
- An earlier observability query showed a gap in its returned logs after 18:49 UTC even though D1 had advanced to 18:55 UTC. This was not a confirmed Worker outage; subsequent logs showed scheduled invocations again. Continue to judge health using both scheduled-event telemetry and advancing D1 timestamps.

The opportunity engine runs on a bounded local-market universe; this is not yet a claim that every Tabdeal Spot pair is scanned on every cycle.

## Latest opportunity snapshot

| Measure | Observed value |
|---|---:|
| Markets evaluated | 8 |
| USDT markets / candidates | 6 / 6 |
| IRT markets / candidates | 2 / 0 |
| Paper-eligible candidates | 0 |
| Live-eligible candidates | 0 |
| 1m, 5m, 15m coverage | 8 of 8 markets ready |
| 1h, 4h, 1d coverage | 0 of 8 markets ready |

The synthetic USDT/Toman valuation bridge was usable for reporting, but its observed spread was about **35.8 bps** and its two-source disagreement about **41.5 bps**. Cross-quote arbitrage therefore remains watch-only; no cross-quote execution is enabled.

The top-ranked snapshot candidate was XRPUSDT. Its observed short-term move was about **73.8 bps**, while estimated round-trip friction was about **102.2 bps**, producing an estimated historical move after costs of roughly **-28.4 bps**. The candidate was also blocked by sparse and stale recent trade-tape data. Its success-probability field was null because no calibrated out-of-sample probability model exists.

The engine's configured fee assumption in this run was 40 bps per side. Actual costs must be re-verified from account fee status and realized fills before any live release; fee assumptions must never be lowered merely to make a candidate appear profitable.

## Forward markout observations

The following are D1 aggregates available at audit time. Values are mean **net forward markout basis points** at each horizon. They are overlapping price observations, not exchange fills, completed Paper trades, realized PnL, calibrated expectancy, or win rate.

| Quote | Strategy family | Timeframe | Signals | 5m mean (n) | 15m mean (n) | 60m mean (n) |
|---|---|---:|---:|---:|---:|---:|
| USDT | Short-term momentum | 5m | 131 | -125.9 (114) | -129.6 (100) | -131.6 (98) |
| USDT | Volatility expansion | 5m | 62 | -133.8 (57) | -136.5 (55) | -134.3 (54) |
| USDT | Scalp momentum | 1m | 55 | -123.5 (47) | -127.7 (46) | -129.5 (43) |
| IRT | Short-term momentum | 5m | 40 | -142.9 (37) | -142.0 (35) | -152.8 (34) |
| USDT | Volume-confirmed breakout | 5m | 24 | -129.1 (20) | -136.0 (19) | -133.3 (19) |
| IRT | Scalp momentum | 1m | 22 | -144.4 (22) | -129.7 (20) | -149.5 (19) |
| IRT | Volatility expansion | 5m | 6 | -170.5 (6) | -182.9 (6) | -144.1 (6) |
| IRT | Volume-confirmed breakout | 5m | 2 | -133.7 (2) | -153.7 (2) | -110.9 (2) |

All listed family/timeframe groups had zero Paper-eligible entries in this snapshot. These observations are consistently negative after modeled costs; they are a reason to block entries and improve the edge/cost model, not to loosen gates.

## Paper portfolio and execution safety

The shared virtual portfolio is denominated in separate quote wallets:

- Initial virtual cash: **100 USDT** and **30,000,000 Toman**.
- No open position; no completed Paper trades; no wins/losses.
- Realized and unrealized Paper trading PnL: **zero**.
- The displayed USDT-equivalent equity changed with the conservative FX valuation. That difference is currency revaluation, not trading profit.
- The Paper ledger reports no Paper events.

At the latest snapshot:

- Paper-only mode: true.
- Automatic live trading: false.
- Live trading: false.
- Exchange orders created: 0.
- Private account API used by this opportunity scan: false.
- Funds moved: false.
- Kill switch: not active; entries remain blocked by eligibility gates, not by the kill switch.

The current live blockers include: no OOS-qualified strategy family, unverified local order-book snapshot/delta recovery semantics, no durable multi-market order lifecycle, and no free-balance integration in the opportunity engine.

## Data-quality blockers

The latest Worker logs and D1 checks exposed these recurring constraints:

1. Some local Paper evaluations were skipped because a complete, valid minute candle could not be formed (minute-candle gap or order error).
2. Several candidates failed trade-tape density/freshness checks. A good-looking book snapshot is not sufficient proof of executable liquidity.
3. Local 4h history remains short: the inspected symbols had only 2–21 complete bars each. No 1h/4h/1d markets were ready in the latest opportunity report.
4. Strategy success probabilities are not calibrated and must stay null.
5. The configured round-trip cost burden currently dominates the observed moves.

## MVP roadmap and acceptance gates

### Phase 1 — reliable discovery and heartbeat (in progress)

- Keep the one-minute scheduled heartbeat and verify that D1 snapshots, Paper state, and health timestamps advance.
- Repair minute-candle gaps and recent-trade capture; record coverage and stale-data reasons per symbol.
- Keep USDT and IRT/Toman units isolated and audit the FX bridge on every cycle.
- Do not use order-book-only activity as a substitute for confirmed trade tape.

### Phase 2 — strategy qualification (not passed)

- Complete realistic net-of-fee/slippage backtests with walk-forward and untouched out-of-sample periods.
- Include cost stress, liquidity, trade density, regime sensitivity, drawdown, and multiple-testing correction.
- Report markouts by holding horizon and net return per capital-hour; distinguish every forward markout from a fill.
- Promote no family until the preregistered gates are passed.

The holding-horizon efficiency report was merged in [PR #201](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/201).

### Phase 3 — persistent Paper qualification (not passed)

- Require a persistent and restart-safe dual-quote Paper lifecycle with entries, partial exits, stop/target handling, fees, and reconciliation.
- Observe enough independent completed Paper trades to estimate uncertainty; set sample requirements before evaluation rather than selecting them after seeing results.
- Validate portfolio limits, circuit breakers, kill switch, and stale-data behaviour under failure tests.

### Phase 4 — dry-run and live-readiness (blocked)

- Verify read-only free balances, market filters, and quote-unit mapping.
- Prove order-book sequence/recovery semantics and a durable order state machine, including idempotency, partial fills, cancel/replace, timeout, restart recovery, and reconciliation.
- Pass all checks in the standing mandate and readiness report. Only then may a reviewed release change the explicit live flag.

## Current decision

**Remain in Shadow + Paper. Do not submit live orders. Do not force a Paper trade.**

The next engineering priority is reliable local trade-tape/candle capture and an auditable cost model. Strategy expansion, faster turnover, or live execution will not repair a negative after-cost edge or stale market data.


## Post-deployment verification — 2026-12-01 19:55:07 UTC

The owner's dual-market decision charter was merged in [PR #202](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/202). Multi-timeframe regime diagnostics were merged in [PR #203](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/203) and deployed to the existing Shadow Worker at **19:54:28 UTC**.

### Deployment integrity

- The existing 14-module Worker bundle was preserved; only `src/dual-market-opportunity-engine.js` and `src/dual-market-opportunity-runtime.js` were updated.
- Both deployed modules were read back and matched the corresponding `main` source exactly.
- The existing D1 binding and three protected Secret bindings remained attached. Secret values were not read or changed.
- The Worker remains on its one-minute scheduled trigger. The deployed version receives 100% of Worker traffic.
- This release adds diagnostics only. It does not change candidate eligibility, ranking, Paper sizing, order execution, or live-trading flags.

### First post-deployment scheduled snapshot

The first verified snapshot after deployment was recorded at **19:55:07 UTC**:

| Measure | Observed value |
|---|---:|
| Markets evaluated by the dual-market engine | 8 |
| Markets with a classified primary regime | 8 |
| Ranked candidates | 0 |
| Paper-eligible candidates | 0 |
| 1m / 5m / 15m histories ready | 8 / 8 / 8 |
| 1h / 4h / 1d histories ready | 0 / 0 / 0 |
| Exchange orders created | 0 |
| Funds moved | 0 |

Regime distribution across the eight evaluated markets:

- Trend: 1 trending up, 1 trending down, 2 range, 4 transition.
- Volatility: 4 normal, 3 low, 1 unknown; none classified high.
- Higher-timeframe alignment: 6 not applicable and 2 unavailable; no aligned or conflicting higher-timeframe confirmation was reported.

These are descriptive diagnostics, not calibrated forecasts. The primary regime may fall back to a short timeframe while longer local histories are still warming up. The diagnostic release does not make a strategy eligible to trade.

### Current decision

**Remain in Shadow + Paper and WAIT.** The dual-market scan produced no candidate in this snapshot; the Paper ledger still has no executed Paper events. Live trading remains disabled, with zero exchange orders and zero funds movement.

The dual-market opportunity engine's eight-market scan is still a bounded local trading universe, not proof that every Tabdeal Spot market is evaluated on each one-minute cycle. Continue improving trade-tape coverage and fee/slippage realism before expanding strategy eligibility or considering live execution.
