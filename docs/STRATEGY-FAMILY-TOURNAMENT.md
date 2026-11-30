# Strategy-family tournament — fixed research screen

**Current code set (2026-11-30): six pre-registered families × three cost cases = 18 hypotheses.** The six-family tournament completed successfully in run [46481179958](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46481179958); no family passed all gates. The new `dual_momentum_cash_filter` returned -19.30% base, -20.51% moderate and -22.87% severe after costs, with 23.08% base drawdown and global FDR q≈0.999999. It remains research-only. The historical five-family result later in this document is retained as a dated record, not evidence about the sixth family.

## Purpose

Compare six pre-registered, long-only Spot strategy families on identical synchronized 4h history and identical execution-cost assumptions:

1. Relative-value rotation — selects a relatively weak asset only after its longer trend remains positive and a short-term reversal begins.
2. Cross-sectional momentum — selects the strongest positive-trend asset by volatility-adjusted 60-bar momentum.
3. Hybrid — uses a broad-market risk-on filter, requires positive trend and short-term reversal, and combines momentum rank with a penalty for excessive relative outperformance.
4. Donchian breakout — enters a closed 4h 55-bar upper-channel breakout with ATR confirmation, exits below the prior 20-bar lower channel, and uses a minimum hold for rotation.
5. Spot mean reversion — requires a rising EMA(200) regime, Cutler RSI(2) at or below 5, and a close at least 0.30% below rolling 20-bar VWAP; exits when close recovers to the 5-bar SMA, RSI(2) reaches 70, the long-term regime fails, or the 6-bar maximum hold is reached.
6. Slow dual momentum with a BTC cash filter — requires the BTC benchmark above a rising 200-day SMA and at least 50% of the researched universe in the same regime; a candidate asset must also be above its rising 200-day SMA, with at least +2% 30-day and +5% 90-day momentum. It ranks candidates by 90-day return divided by 30-day volatility, holds at least 30 days before rotating to a materially stronger leader, exits when the market/asset regime fails, and has no fixed maximum holding period. It remains in USDT cash when the global filter or candidate conditions fail.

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
- The 40 bps base fee matches the latest read-only Tabdeal account audit; the base 10 bps slippage is still a modeling assumption. Moderate and severe cases remain stress scenarios.

## Complete per-market evaluation ledger

The selector emits `marketEvaluations` with one explicit row for every valid market symbol in the supplied dynamic manifest. The 20-symbol limit applies only to the synchronized cross-sectional tournament shortlist; it does not cap or erase the per-market ledger. Markets with too little or unavailable/invalid history, missing or stale local books, incomplete market rules, excessive spread, or insufficient depth remain visible with a named status and blocker. A blocker means “not ready for this particular research/execution step,” not “the currency was not evaluated.”

**Scope limitation:** the current historical tournament input manifest is still the 500-market active Tabdeal Spot **USDT** universe. Its long-history feed is Binance Spot 4h history where available, and the synchronized tournament still selects at most 20 symbols. The all-quote-asset Tabdeal live watcher separately evaluates the broader exchangeInfo universe (including IRT and BTC quote groups). This ledger makes coverage gaps explicit inside the 4h tournament; it does not yet create long 4h histories for IRT-only, Tabdeal-only, newly listed, delisted, or non-cross-listed markets. Those markets must remain in the broad live-evaluation ledger while their historical coverage is acquired, and must not be presented as deep-history-tested.

## Validation and promotion gates

- One chronological 70% discovery/warm-up and 30% fixed out-of-sample split.
- Identical history and test bars for all strategies and all cost cases.
- Non-overlapping 30-bar OOS windows compare each strategy with an equal-weight hold benchmark.
- Benjamini-Hochberg correction is applied globally across all 18 strategy/cost hypotheses (six families × three cost cases).
- A family is eligible for a separate prospective Paper review only if all three cost cases independently have: positive net return, positive excess vs equal-weight, max drawdown no greater than 20%, at least six switches, at least 20 OOS windows, at least 60% winning windows, and FDR q no greater than 0.05.
- No family is automatically selected or promoted. Choosing among models is itself model selection; a future prospective forward-Paper period is required even if a historical family passes.

## Known limitations

- Historical research still depends on cross-listed external candles for long lookback. Tabdeal-only markets are observed locally but do not yet have a validated 730-day local OHLCV source.
- The current history cap is 400 symbols. If eligible cross-listed markets exceed it, the history subset is incomplete even when the local Tabdeal discovery universe is complete.
- Historical order-book replay, account-specific fees, fee rebates, partial fills and real execution latency are not fully represented in this tournament.
- Early-closed exchange candles are excluded individually. Their missing interval remains a gap; the engine never pads or forward-fills OHLC candles.
- The model is a research comparison, not a forecast or expected daily return.
- The mean-reversion family is a pre-registered research hypothesis, not a copied external signal or a live recommendation. Its RSI/VWAP indicators use completed candles only and backtest execution occurs at the next bar open.
- No private account data or credentials are read; no exchange orders are submitted; no funds move; live trading and Paper trading remain disabled by this tournament.

## Latest six-family OOS result — 2026-11-30

- Run: [46481179958](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46481179958). Twenty synchronized symbols, 4,396 aligned 4h bars and 1,319 fixed OOS bars; 18 strategy/cost hypotheses.
- No family passed all cost, drawdown, consistency, turnover/sample and FDR gates. Base net returns: relative value +32.79%, momentum -93.16%, hybrid -74.82%, Donchian -98.00%, mean reversion -91.93%, dual momentum -19.30%.
- Dual momentum beat the equal-weight benchmark by 15.81 percentage points but still lost 19.30% after base costs. It had 23.08% maximum drawdown, two switches, 53.49% positive excess-return windows and global FDR q≈0.999999. Moderate/severe net returns were -20.51%/-22.87%.
- The research-universe selector used history-only fallback with no local-liquidity-ready markets and retrospective selection bias. Paper review was blocked; no private data or exchange orders were used. Keep Paper and live trading disabled.

## Historical five-family OOS result — 2026-11-29

- Tournament run: https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46216933072
- The updated tournament ran five pre-registered long-only Spot families across three cost cases (15 hypotheses) on 20 synchronized 4h markets, with 2,529 aligned closed bars and 759 fixed OOS bars.
- No family passed all gates. FDR q-values were approximately 0.99992. The current-liquidity universe was selected retrospectively from today's book samples, so Paper review was additionally blocked by `retrospective_local_liquidity_selection_bias`.
- Mean-reversion Spot (rising EMA(200), Cutler RSI(2) ≤ 5, close ≥0.30% below rolling VWAP(20), exit on SMA(5)/RSI(2)/trend/6-bar maximum hold) returned -52.75% in the base cost case, -75.48% moderate, and -93.41% severe. Base-case max drawdown was 54.02%; OOS outperformance windows 36%; FDR q≈0.99992. It is rejected for now.
- All four existing families also returned negative net results in all three cost cases. Do not select or tune a family based on this OOS sample; a fresh pre-registered hypothesis and an untouched validation period would be required.
- The tournament used public history only: no private account data, no Paper execution, no exchange order, and no movement of funds.

## Sixth-family research record — 2026-11-30

The `dual_momentum_cash_filter` implementation is pre-registered in code and covered by deterministic unit tests. It has not yet been evaluated against the current append-only market-history dataset as of this document revision. The next strategy tournament must report it alongside all existing families and correct the global false-discovery calculation across all 18 strategy/cost hypotheses. A passing historical screen would still not authorize Paper or live trading: the current-liquidity retrospective universe, external historical candles, Tabdeal-local execution costs, and a prospective local Paper sample remain separate promotion requirements.

