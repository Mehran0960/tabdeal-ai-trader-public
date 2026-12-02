# Initial Tabdeal official OHLCV research results — 2026-12-02

## Collection evidence

A fresh unauthenticated public GET run completed at `2026-12-02T18:57:45.999Z`.

| Measure | Result |
|---|---:|
| Requested market/resolution series | 55 |
| Active series successfully collected | 50 |
| Inactive/unavailable market | ETHBTC |
| Closed candles collected | 237,370 |
| Continuous active series | 50 |
| Series with timestamp gaps | 0 |
| Missing intervals | 0 |
| Archive records read by the research screen | 237,370 |
| Corrupt JSONL rows | 0 |

Ten active Spot instruments were collected across USDT and IRT/Toman quotes. The five resolutions were 5m, 15m, 1h, 4h and 1d. The research engine intentionally screened only 5m, 15m, 1h and 4h; the 4,010 daily bars were retained but not included in this short-horizon screen.

The run used unauthenticated public GET requests only. No API key, account data, private endpoint, database write endpoint, order, cancellation, transfer, withdrawal or funds movement was used.

## Data alignment results

The engine requires exact common candle timestamps for cross-symbol ranking and synchronized next-bar simulation. It does not shift or interpolate exchange candles.

Available synchronized groups:
- IRT/Toman 1h and 4h: five symbols each.
- USDT 15m, 1h and 4h: five symbols each.

Excluded due to symbol-specific timestamp phases:
- IRT 5m
- IRT 15m
- USDT 5m

For example, the IRT 15m BTC candle series used a phase of 14m38s while the other IRT 15m markets used a phase of 0m. The 5m phases differed by symbol as well. These groups remain excluded from cross-sectional research until an event-time/asynchronous model is independently designed and validated.

## Historical walk-forward screen

Five synchronized quote/timeframe groups were screened. Each group tested three fixed, long-only Spot hypotheses under three friction assumptions, for 45 strategy/cost cases total.

- Discovery portion: first 70% of history.
- Historical OOS portion: final 30%, with next-bar-open entries/exits.
- Costs per order: base 40 bps fee + 10 bps slippage; moderate 50 + 25 bps; severe 75 + 50 bps.
- Signals: EMA trend/momentum; 72h Donchian breakout; RSI(2) pullback within a rising 7-day trend.
- Volume was validated but not used because the source has not confirmed its denomination.
- FDR adjustment was applied across the 45 evaluated cases.

Best base-cost case by group (highest net total return, not a promoted strategy):

| Quote / timeframe | Best hypothesis | Net historical return | Max drawdown | Excess vs equal-weight |
|---|---|---:|---:|---:|
| IRT / 1h | Donchian | -20.71% | 25.82% | +5.75 pp |
| IRT / 4h | RSI(2) trend pullback | -19.60% | 22.85% | +6.50 pp |
| USDT / 15m | Donchian | -16.82% | 16.82% | +5.99 pp |
| USDT / 1h | Donchian | -37.61% | 37.61% | -0.82 pp |
| USDT / 4h | RSI(2) trend pullback | -22.63% | 22.63% | +14.11 pp |

**No one of the 45 strategy/cost cases qualified.** Every best base-cost case lost money in absolute terms. The least-negative result was USDT 15m Donchian at -16.82%, but it also had only three position switches against the six-switch minimum, and deteriorated to -19.69% under moderate friction and -25.13% under severe friction.

## Interpretation and limitations

This is a fixed-parameter historical screen, not proof of future profitability. The 70/30 chronological split is historical OOS, not forward validation; the current-market shortlist may contain survivorship/listing bias. The model uses OHLCV next-open fills and explicit friction assumptions; it does not simulate executable order-book depth, spread at the chosen size, queue position, latency, partial fills, market impact, actual account-specific fees, minimum notional/lot rules or IRT settlement restrictions. The normalized 1,000-quote-unit test account is not an account-balance claim and is not a validated executable allocation.

The result is enough to reject live activation of these hypotheses. It is not a reason to increase leverage or relax risk limits. Historical backfill cannot count as prospective forward-Paper validation.

## Operational state

- Research module tests: 7/7 passed in an isolated Node.js run against immutable source/test commits.
- New research workflow: added on the development branch; it runs after the official-history collector completes successfully, on a six-hour schedule, or by manual dispatch.
- The collector's real data run above was performed in an isolated temporary runtime. That run's archive was not pushed to the persistent `signal-history` branch by this manual invocation.
- Paper trading: disabled.
- Live trading: disabled.
- Leverage, short selling and borrowing: not used.
