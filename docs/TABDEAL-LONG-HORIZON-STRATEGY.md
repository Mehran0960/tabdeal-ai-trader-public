## First corrected historical screen — 2026-11-30

**Decision: not promotable. Keep Paper and live trading disabled.**

The initial screen used rolling 4-hour true range as if it were a 20-day daily ATR. That implementation was corrected before this result was accepted. The current stop is based on Wilder ATR(20) calculated from complete UTC daily candles, each built from six consecutive closed 4-hour candles. A daily ATR update is unavailable until that UTC day's sixth 4-hour candle closes. The earlier run from before this correction is superseded and must not be used.

- Tournament run: [46475066430](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46475066430)
- Corrected Worker-free research input: 4,406 gap-free 4-hour bars per symbol for BTC, ETH, SOL and XRP; 4,405 for DOGE, ending 2026-11-30 16:00 UTC.
- Registered split: 60% discovery/warm-up, 20% OOS (2026-02-09/10 to 2026-07-06), final 20% holdout (2026-07-06/07 to 2026-11-30).
- OOS: **zero entries in all five symbols**. This means the strategy did not get a qualifying signal in that segment; it is not evidence that a hypothetical trade would have made money.
- The final holdout produced only three completed trades, all stopped out:
  - BTCUSDT: 23.5 days, net -6.26% of entry cost (about -0.184% of the 1,000 USDT research portfolio).
  - ETHUSDT: 17 days, net -8.35% of entry cost (about -0.181% of portfolio).
  - SOLUSDT: 19.83 days, net -1.89% of entry cost (about -0.037% of portfolio).
  - XRPUSDT and DOGEUSDT: no entry.
- All three holdout trades were negative under all three fee/slippage cases (base 40/10, moderate 50/25, severe 75/50 bps per side). The strategy did allow multi-week holding, but did not yet produce a winning trade.
- Five symbols and three holdout trades are far too small a sample to establish stable expectancy. The final 20% holdout has now been inspected and is **consumed**; it must not be reused to tune this rule or select a nearby ATR multiple.

**Next valid evidence:** prospective Tabdeal-local 4-hour data and Paper fills, with actual spread/slippage and the verified 40 bps per-side commission. Do not tune the strategy against this consumed holdout; a modified rule needs a new future evaluation period.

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
