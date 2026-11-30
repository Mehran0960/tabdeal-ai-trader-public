# Slow dual momentum with a BTC cash filter

**Added:** 2026-11-30  
**Status:** Historical screen completed; rejected for Paper/live promotion. Not authorized for execution.

## Objective

Test a low-turnover, long-only Spot approach that tries to avoid remaining invested through broad crypto bear regimes. It should trade less often than short-timeframe indicator systems and can hold a valid winner for months. A no-trade/cash result is valid.

## Registered rule

- Signal and execution timeframe: completed 4-hour candles; enter/exit at the next 4-hour open in historical simulation.
- Long-term regime: close above the simple moving average of the prior 1,200 completed 4-hour bars (200 days), with that SMA above its value 180 bars (30 days) earlier.
- Global risk filter: BTCUSDT must satisfy the same rising 200-day regime, and at least 50% of the selected research universe must satisfy its own rising 200-day regime. If BTCUSDT is absent or the filter fails, the portfolio holds USDT cash.
- Asset momentum: positive absolute momentum with at least +2% over 180 bars (30 days) and +5% over 540 bars (90 days), as well as the rising 200-day regime.
- Ranking: select the eligible asset with the strongest 90-day return divided by the standard deviation of its last 180 4-hour log returns, scaled by the square root of the 540-bar horizon.
- Portfolio: at most one long Spot position; otherwise cash. No leverage, margin, short selling, derivatives, borrowing or averaging down.
- Rotation: do not switch leaders before 180 bars (30 days). After that, switch only when another eligible asset's risk-adjusted score is at least 0.20 higher.
- Exit: move to cash when the global BTC regime fails or the held asset loses its long-term regime or minimum momentum conditions. There is no fixed maximum holding period while the registered conditions remain true.

## Cost and risk evaluation

The tournament applies the same three per-order cost cases to this family as to every other family: base 40 bps fee + 10 bps slippage, moderate 50 + 25 bps, and severe 75 + 50 bps. The 40 bps base fee reflects the latest read-only account observation; slippage is still a model assumption until local fills can be measured.

The family is evaluated on the same chronological out-of-sample segment and benchmark as all other families. It is included in the global Benjamini-Hochberg correction across 18 strategy/cost hypotheses. It is not tuned against the current holdout.

## Promotion boundary

Passing this historical screen is not enough. Current-liquidity symbol selection can be retrospective, historical candles are not Tabdeal fills, and a 4-hour research signal is not a complete order-management engine. A future Paper review still requires a point-in-time market universe, prospective Tabdeal-local candles and order-book evidence, measured fills/fees/slippage, durable position and order reconciliation, and a meaningful completed-trade sample.

The strategy must not be used to manufacture trades. A small balance may be unable to meet an exchange's minimum notional without exceeding the risk budget; the allocator must reject such an order rather than round quantity up. No order is placed and no funds are moved by this research module.


## Completed historical screen — 2026-11-30

- Tournament: [run 46481179958](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46481179958).
- Coverage: 20 synchronized symbols, 4,396 complete 4-hour bars and 1,319 fixed OOS bars, using Binance Spot historical candles. This is not a Tabdeal execution-price backtest.
- Dual-momentum net returns: base **-19.30%**, moderate **-20.51%**, severe **-22.87%**. Base maximum drawdown **23.08%**; severe drawdown **25.36%**. It had one entry, two rotations, one exit, and 53.49% positive excess-return windows. Global FDR q≈**0.999999**.
- It outperformed the equal-weight benchmark by 15.81 percentage points, but it still lost money and failed the 20% drawdown, six-switch, 60% consistency and FDR gates. The result is not promotable.
- The final 30% OOS sample has now been consumed. Do not adjust the current thresholds, 30-day hold, or switch advantage against it. Any changed rule requires a new future holdout or prospective Tabdeal-local Paper evidence.
- The market selector used a history-only fallback with no local-liquidity-ready symbols. The tournament did not read private account data or submit orders. Automatic live trading and Paper promotion remain disabled.
