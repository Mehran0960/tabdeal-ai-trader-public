# Dual-market opportunity engine — independent MVP design

**Status:** Phase 0 design and pure decision-core implementation. Paper-only. No exchange order API is called.

## Scope and safety boundary

This module independently normalizes Tabdeal Spot USDT and IRT markets, evaluates closed candles across 1m/5m/15m/1h/4h/1d, calculates strategy votes, estimates executable round-trip friction from a fresh local book, applies quote-native risk sizing, and ranks candidates.

- USDT equity, prices, notional, fees and PnL remain denominated in USDT.
- IRT quote prices, notional, fees and PnL remain denominated in Toman. No ×10 conversion is applied.
- Balances and risk budgets are never added together. Cross-market ranking uses dimensionless basis points.
- Probability of profit remains null until calibrated against prospective out-of-sample observations.
- Candidate output is paper-only. There is no live order function in this module.

## Architecture

1. Venue adapter and symbol registry: verify Tabdeal Spot, symbol base/quote suffix, status and denomination.
2. Event normalizer: preserve exchange timestamps, closed-candle status, continuity and provenance.
3. Multi-timeframe feature engine: EMA momentum, RSI mean reversion, volume-confirmed breakout and ATR volatility filter.
4. Ensemble: count independent strategy-family and timeframe votes. Confidence is a ranking heuristic, not a probability.
5. Execution-cost model: walk both sides of the current order book for the proposed quote notional; add two-side fees and latency allowance.
6. Risk governor: enforce daily loss, drawdown, reserve, per-market exposure and per-entry stop-risk budget in native quote units.
7. Paper order manager: next phase; persistent idempotent order/position ledger, stop/targets, recovery and kill switch.
8. Live adapter: not part of MVP activation; blocked pending strategy qualification, synchronized order book, free-balance reconciliation and durable order lifecycle.

## Strategy families

- Momentum: EMA(9/21) trend alignment.
- Mean reversion: oversold RSI with a positive reversal candle.
- Breakout: 20-bar high break with volume at least 1.5× its trailing average.
- Volatility: ATR% admissibility filter and stop-distance sizing.

Values are fixed discovery hypotheses, not optimized claims. Each strategy must be frozen and tested walk-forward with fees, spreads, slippage, partial fills and untouched holdout data.

## Opportunity score

Gross edge proxy = ATR% × target ATR multiple. Friction = simulated book-walk round-trip price impact + two-side fees + two-side latency allowance. Net edge = gross edge proxy − friction. Position size is bounded by stop-risk budget and exposure caps. Ranking score multiplies net edge by a multi-family/timeframe confidence heuristic and adjusts for stop distance.

This is a screening proxy, not a calibrated expected return. A candidate is not a trade recommendation.

## Initial risk defaults

| Control | Default |
|---|---:|
| Risk per entry | 0.25% of quote-native equity |
| Max per-market exposure | 20% |
| Cash reserve | 20% |
| Daily loss circuit breaker | 2% |
| Drawdown breaker | 10% |
| Max spread | 35 bps |
| Minimum net-edge proxy | 20 bps |
| Fee assumption | 40 bps per side |
| Latency allowance | 5 bps per side |
| Leverage / short / martingale | Prohibited |

## MVP roadmap

### Phase A — Discovery core (this change)
Independent pure module and tests; strict quote-unit normalization; multi-timeframe votes, book walk and risk sizing; ranked candidates with explicit blockers.

### Phase B — Continuous Shadow integration
Read existing Tabdeal public metadata, trade-derived closed candles and local books. Evaluate all eligible USDT and IRT symbols on each event/minute tick. Persist ranked opportunities, rejections and provenance to D1; add a read-only endpoint. Stale/gapped candles and midpoint-only signals cannot enter Paper.

### Phase C — Dual-market Paper execution
Durable separate USDT and Toman ledgers, idempotent events, leases, stop/target management, restart recovery and kill switch. Report Sharpe, Sortino, expectancy, profit factor, win rate and drawdown only when sample size supports them.

### Phase D — Restricted live readiness
Verify order-book sequence/reconnect/resync, free balance, market filters, fees and order lifecycle. Pass prospective OOS and forward-Paper qualification, then independent review and failure-injection tests. Live activation remains false until every gate passes. Never blindly retry order POST.

## Limitations

- At least 30 contiguous closed candles are required per evaluated timeframe; the module does not fabricate history.
- The first signal rules are simple, interpretable and not statistically qualified.
- The book walk assumes a coherent snapshot; production must not pass unsynchronized depth deltas.
- IRT and USDT are ranked by basis points, but portfolios are not merged. Cross-quote arbitrage is excluded until a fresh executable USDT/IRT bridge, conversion costs, settlement risk and atomic two-leg execution are proven.
- No network, persistence, scheduler or exchange execution is included yet.

## Tests

Requires Node.js 22+:

```
node --test tests/dual-market-opportunity-engine.test.js
```
