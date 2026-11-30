# Tabdeal long-horizon Spot position research

**Status: research only.** This rule is a pre-registered low-turnover hypothesis. It is not a live-trading instruction and it is not automatically promoted to the Paper wallet.

## Intent

The objective is to let a position remain open while the long-term trend remains intact, rather than forcing exits after a fixed number of hours. The strategy is long-only Spot and uses no leverage, shorting, margin, borrowing or derivatives.

## Fixed entry and exit rule

- Reference timeframe: closed 4-hour candles.
- Universe for the first screen: BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT and DOGEUSDT. These are historical research symbols, not an instruction to trade all five.
- Entry: the completed close breaks above the preceding 55 days' high, is above the 200-day SMA, and the 200-day SMA is higher than it was 30 days earlier.
- Trend exit: after a completed close below the 200-day SMA, or below the preceding 20 days' low, exit at the next 4-hour open.
- Protective exit: an ATR trailing stop at 3 times the 20-day **daily** ATR. Daily OHLC is built only from six consecutive closed 4-hour candles in each UTC day; the current day's ATR is unavailable until its sixth candle closes. ATR uses Wilder smoothing across 20 completed daily true ranges. The stop only tightens; an intrabar touch is filled conservatively using the worse of the current open and stop price, plus modeled slippage.
- **No fixed maximum holding period.** A winning trade can remain open for weeks or months while the trend and stop conditions remain valid. An end-of-test liquidation is only a research accounting boundary, not a time-based trading exit.

## Risk and cost contract

| Control | Setting |
|---|---:|
| Planned loss at initial stop | 0.25% of current equity |
| Maximum gross exposure | 20% of equity |
| Fee, base case | 40 bps per side |
| Slippage, base assumption | 10 bps per side |
| Moderate stress | 50 bps fee + 25 bps slippage per side |
| Severe stress | 75 bps fee + 50 bps slippage per side |
| Leverage / shorting | Disabled |

The 40 bps fee is the latest observed account commission. Slippage remains a modeling assumption until Tabdeal-local fills can be measured. A 20% exposure cap can result in a smaller position than the risk budget allows; the simulator always takes the smaller of the risk-limited, exposure-limited and cash-affordable quantities.

## Research design

- Chronological split: 60% discovery/warm-up, 20% fixed out-of-sample, and the final 20% untouched holdout.
- Indicators use only completed candles. Signal evaluation occurs on a closed bar; modeled entry/exit is at the next 4-hour open. Daily ATR is only refreshed after the full UTC day closes; partial daily ranges do not leak into earlier 4-hour decisions.
- Binance Spot OHLC is historical context only. It is not a Tabdeal executable price or order-book replay.
- The holdout is not to be used for parameter tuning. Any rule change requires a new untouched holdout or, preferably, a prospective Tabdeal-local Paper period.
- The 5-symbol set is not a point-in-time historical universe, so survivorship/selection bias remains possible.
- A handful of trades cannot establish stable expectancy. Report trade count and average hold duration beside net return and drawdown.

## Promotion gates

This screen must not turn on Paper or live orders. Promotion requires all of the following:

1. Positive after-cost return in OOS and untouched holdout under base, moderate and severe cost cases.
2. Meaningful completed round-trip samples and controlled drawdown; no promotion from one or two lucky trades.
3. Prospective Tabdeal-local 4-hour data, fresh execution-grade bid/ask depth, actual fees and measured slippage.
4. A durable portfolio/order ledger, startup reconciliation, partial-fill and uncertain-submit recovery, exchange filter validation, and an independent server-side kill switch.

Until those gates pass, automatic live trading stays disabled.
