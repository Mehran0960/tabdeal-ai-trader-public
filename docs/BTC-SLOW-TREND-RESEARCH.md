# BTC 200-day slow-trend cash-filter experiment

**Status:** exploratory historical research only. It is not a Paper strategy and is not authorized for live execution.

## Fixed rule

- Instrument: BTCUSDT only.
- Research source: completed Binance Spot 4h candles, used as historical context only.
- Long-term regime: completed 4h close above the 1,200-bar SMA (200 days).
- Slope confirmation: the 1,200-bar SMA must be above its value 180 bars earlier (30 days).
- Entry and exit decisions use only completed candles and execute at the next 4h bar open.
- Exit to cash when the completed close is at/below the 200-day SMA or the SMA is no longer rising versus its 30-day prior value.
- One long-only position at a time; no shorting, margin, borrowing or leverage.
- Maximum initial allocation: 20% of research equity; the rest remains in cash.
- Costs: base 40 bps fee and 10 bps slippage per side, plus 50/25 bps and 75/50 bps stress cases.

## Why this experiment exists

The current tournament showed a repeated economic problem: strategies with many round trips lose most of their gross edge to the account's 40 bps per-side commission and additional spread/slippage. One 4h mean-reversion family had a small positive frictionless result but 119 round trips and a deeply negative modeled net result. This candidate deliberately tests a low-turnover, cash-aware regime filter rather than adding more short-horizon entries.

## Research safeguards

- The existing five-family tournament, its FDR correction and its promotion gates remain unchanged.
- The new result is reported separately in `btcSlowTrendResearch`; it cannot change the tournament status or prospective Paper candidate list.
- The current historical period has already been inspected for other families. This new experiment is therefore **not** an untouched independent holdout, even though its exact single-asset rule is newly defined. A positive result is only a reason to consider prospective testing.
- Binance candles are not Tabdeal execution prices. No local order-book replay or actual Tabdeal fills are included.
- The base fee uses the latest read-only account observation; slippage remains an assumption.
- The system explicitly reports whether the strategy is data-ready. It never submits orders, changes Paper balances, or moves funds.

## Promotion requirements

Do not promote this historical screen to Paper or live execution. A future Paper implementation would first require a separate Tabdeal-local 4h candle stream built from verified trade-tape data, a durable position/fee ledger, restart reconciliation, exchange-filter validation, and risk sizing from trusted account state. Then it must pass a meaningful prospective sample with measured local spread, slippage and fees. The owner's standing BUY/SELL mandate does not waive these requirements.
