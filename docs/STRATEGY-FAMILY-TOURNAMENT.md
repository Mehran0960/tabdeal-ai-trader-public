# Strategy-family tournament — fixed research screen

## Purpose

Compare three pre-registered, long-only Spot strategy families on identical synchronized 4h history and identical execution-cost assumptions:

1. Relative-value rotation — selects a relatively weak asset only after its longer trend remains positive and a short-term reversal begins.
2. Cross-sectional momentum — selects the strongest positive-trend asset by volatility-adjusted 60-bar momentum.
3. Hybrid — uses a broad-market risk-on filter, requires positive trend and short-term reversal, and combines momentum rank with a penalty for excessive relative outperformance.

All families may hold USDT cash when no eligible asset exists. None uses leverage, shorts, borrow, or derivatives.

## Data and execution assumptions

- Historical signal data: closed Binance Spot USDT 4h candles, with Kraken used only as an independent cross-source reference where supported.
- Local market universe: the latest Tabdeal-authoritative active Spot USDT manifest. Binance listing/volume does not decide whether a Tabdeal market belongs to the local universe.
- Current observed universe (2026-11-28): 500 eligible Tabdeal USDT Spot markets, 344 Binance-cross-listed; up to 400 cross-listed symbols can receive optional Binance history per capture.
- A symbol is research-eligible only when it has at least 2,000 individually stored closed 4h candles. The tournament compares at most 20 symbols on a synchronized, gap-free contiguous segment. Newly listed or incomplete symbols remain excluded until sufficient history exists.
- Simulated historical fills: next 4h candle open after the signal candle closes. The signal candle close is never used as a fill.
- Historical cross-exchange prices are not Tabdeal fills. A separate forward-Paper ledger must use fresh Tabdeal local bid/ask and realistic executable-book simulation.
- Portfolio: long-only, at most 100% in one selected asset, otherwise USDT cash.
- Initial virtual capital: 1,000 USDT.
- Costs charged on every order:
  - Base: 40 bps fee + 10 bps slippage.
  - Moderate: 50 bps fee + 25 bps slippage.
  - Severe: 75 bps fee + 50 bps slippage.
- These costs remain provisional and are not confirmed account-specific Tabdeal fees.

## Validation and promotion gates

- One chronological 70% discovery/warm-up and 30% fixed out-of-sample split.
- Identical history and test bars for all strategies and all cost cases.
- Non-overlapping 30-bar OOS windows compare each strategy with an equal-weight hold benchmark.
- Benjamini-Hochberg correction is applied across the nine strategy/cost hypotheses.
- A family is eligible for a separate prospective Paper review only if all three cost cases independently have: positive net return, positive excess vs equal-weight, max drawdown no greater than 20%, at least six switches, at least 20 OOS windows, at least 60% winning windows, and FDR q no greater than 0.05.
- No family is automatically selected or promoted. Choosing among models is itself model selection; a future prospective forward-Paper period is required even if a historical family passes.

## Known limitations

- Historical research still depends on cross-listed external candles for long lookback. Tabdeal-only markets are observed locally but do not yet have a validated 730-day local OHLCV source.
- The current history cap is 400 symbols. If eligible cross-listed markets exceed it, the history subset is incomplete even when the local Tabdeal discovery universe is complete.
- Historical order-book replay, account-specific fees, fee rebates, partial fills and real execution latency are not fully represented in this tournament.
- Early-closed exchange candles are excluded individually. Their missing interval remains a gap; the engine never pads or forward-fills OHLC candles.
- The model is a research comparison, not a forecast or expected daily return.
- No private account data or credentials are read; no exchange orders are submitted; no funds move; live trading and Paper trading remain disabled by this tournament.
