# Dual-Market Market-Regime and Pattern-Analysis Charter

**Scope:** Tabdeal Spot markets quoted in USDT and IRT/Toman  
**Status:** Diagnostic implementation and research contract  
**Precedence:** Complements `TRADING-DECISION-CHARTER.md`, the standing live-trading mandate, and the risk engine. It does not weaken any hard eligibility or release gate.

## 1. Objective

Classify the observable market state from closed, native Tabdeal trade-derived candles; describe trend direction and volatility; and record whether a strategy family is contextually compatible with the regime at its own signal timeframe.

The classifier is a **research/diagnostic input**, not a prediction of future returns, a success probability, a strategy qualification, or permission to place an order. An unknown or unavailable regime must stay unknown. The system must never manufacture a state to keep the scanner active.

## 2. Data and timeframe contract

- Signal analysis uses contiguous, closed, native Tabdeal Spot trade-derived candles.
- Supported timeframes are 1m, 5m, 15m, 1h, 4h, and 1d. Higher timeframes must be built from complete local history or verified local aggregation; missing intervals remain gaps.
- Order-book midpoint activity is discovery context only. It is not a substitute for executed trade tape or a completed candle.
- USDT quantities/prices remain USDT-denominated. IRT quote values are native Toman; no Rial-to-Toman x10 conversion is permitted.
- Any external market history used for exploratory research must be labelled by source and must not silently replace native Tabdeal history in execution or Paper eligibility.

## 3. Current regime diagnostic

The current implementation calculates the following on each available timeframe:

- Wilder ADX(14) from directional movement and true range. A minimum of 28 bars is required before a numeric ADX value is emitted.
- EMA(20) and EMA(50), RSI(14), ATR(14), and ATR expansion relative to a rolling median of recent ATR observations.
- Bollinger Bands (20-period, two standard deviations), including band width in basis points and the latest close's normalized position within the bands.
- Existing return, volume, and prior-20-bar high/low breakout statistics.

Current classification thresholds are versioned in `DUAL_MARKET_OPPORTUNITY_POLICY.regimeClassification`:

| Diagnostic | Rule |
|---|---|
| Range-like | ADX below 18 |
| Directional trend | ADX at or above 25, plus directional price/EMA confirmation |
| Transition | ADX from 18 to below 25, or strong ADX without a valid direction |
| High volatility | ATR expansion ratio at or above 1.50 |
| Compressed volatility | ATR expansion ratio at or below 0.75 |
| Normal volatility | ATR expansion ratio between 0.75 and 1.50 |
| Unknown | Required history or ATR baseline is unavailable |

A directional uptrend requires price/EMA alignment. Where EMA(50) is not yet available, the provisional short-history direction check requires price above EMA(20) and a positive six-bar return. The corresponding downtrend check is symmetric. This fallback is descriptive and remains subject to prospective validation.

The primary diagnostic timeframe is selected in this order: 15m, 5m, 1m, 1h, 4h, 1d, selecting the first timeframe with adequate history and ADX. Higher-timeframe alignment is calculated only from timeframes strictly longer than the reference timeframe. A missing higher timeframe is not interpreted as confirmation.

The strategy-regime fit label is calculated from the strategy's **own signal timeframe**. It is one of: compatible, conditional, conflict, neutral, unclassified, or unavailable. It is not a calibrated probability and does not change candidate eligibility.

## 4. Strategy families and intended context

The existing research engine contains momentum/scalp momentum, controlled mean reversion, volume-confirmed breakout, volatility expansion, multi-hour trend, and daily trend signal families. Their presence does not mean they have passed statistical qualification.

Research hypotheses should be tested by regime, symbol, quote asset, timeframe, and holding horizon:

- Trend-following and momentum: test only with directional context, liquidity and trade-tape confirmation.
- Controlled mean reversion: test in range/oversold contexts with recovery confirmation; never average down without a hard risk bound.
- Breakout: require a closed-candle level break, volume expansion, fresh local trade tape, and executable depth; separately measure false breakouts.
- Volatility expansion: distinguish directional expansion from disorderly/high-spread volatility.
- Cross-quote basis: observation-only until a real conversion path, inventory controls, fee-aware edge, and three-leg partial-fill/recovery semantics are proven.
- Scalping: require the expected move to exceed round-trip fees, spread, slippage, latency, and market impact with a conservative margin.

The regime-to-strategy map is currently diagnostic. It must not be used as an automatic routing or entry rule until a frozen version passes prospective out-of-sample and Paper qualification.

## 5. Market structure: required research, not yet a certified feature

The following are planned extensions and must not be presented as already implemented merely because the project calculates EMAs or prior-bar highs/lows:

- Swing highs/lows and higher-high / higher-low or lower-high / lower-low structure.
- Confirmed break of structure and change of character, using closed candles and explicit lookback/confirmation rules.
- Support/resistance and supply/demand zones with touch count, distance, age, volume, and invalidation.
- Breakout retest, failed-breakout, liquidity sweep, and volume/volatility confirmation.
- Multi-timeframe structure conflicts and regime transition detection.

Each detector must be deterministic, parameterized, unit-tested, and logged with its source candles and confirmation time. No look-ahead: a swing or zone cannot be used before its confirmation is observable.

## 6. Opportunity economics and holding horizon

A candidate may be ranked only after hard eligibility. Its economic comparison must include conservative net expectancy, execution uncertainty, liquidity, risk, capital allocation, and expected holding duration. The decision objective is net risk-adjusted return per unit of capital-time, not raw price movement or an arbitrary rank score.

The repository's existing rank score is a heuristic research-priority score, not a probability of success. Keep `successProbability` null until a calibration method is frozen and evaluated on untouched out-of-sample data.

Forward markouts at 5m, 15m, and 60m, including net basis points per actual elapsed hour, are diagnostics. They can overlap and are not exchange fills, completed Paper trades, realized PnL, independent statistical trials, trade win rate, or calibrated expectancy.

At the current configured fee assumption of 40 bps per side, commission alone is approximately 80 bps round trip before spread, slippage, latency, impact, and failed/partial fills. Never reduce cost assumptions merely to make a strategy appear eligible. Reverify actual account fees and realized fills before any live release.

## 7. Risk and release invariants

- Preserve separate USDT and Toman wallets and risk accounting.
- Preserve hard position-risk, exposure, cash-reserve, daily-loss, drawdown, stop-distance, cooldown, and kill-switch limits.
- No martingale, unbounded averaging down, hidden leverage, borrowing, margin, futures, transfers, or withdrawals.
- Stale data, insufficient history, low trade density, poor depth, uncertain quote units, unresolved orders, or unavailable balance evidence must fail closed.
- Do not promote a strategy on in-sample performance alone. Freeze parameters before validation; use walk-forward and untouched out-of-sample testing, realistic costs, regime sensitivity, uncertainty estimates, and multiple-testing controls.
- The required sequence remains backtest/research, Shadow, persistent Paper, dry-run with read-only balance and venue-rule evidence, then a separately reviewed restricted live release.

## 8. Current implementation boundary

Implemented in the current diagnostic change:

- ADX(14) and Bollinger width/position features.
- Per-timeframe trend/range/transition and ATR-relative volatility labels.
- Primary timeframe selection, higher-timeframe alignment/conflict, and per-market diagnostic output.
- A non-binding strategy/regime fit label tied to the signal timeframe.

Not established by this change:

- Statistical profitability or a calibrated probability of success.
- Automated regime-based strategy switching or dynamic allocation.
- Certified market-structure, supply/demand, liquidity-sweep, or false-breakout models.
- Full-universe scanning, complete higher-timeframe history, or execution-grade order-book synchronization.
- Live order lifecycle, live account-balance integration, or permission to trade real funds.

**Operating rule: when evidence is incomplete or after-cost edge is negative, the correct decision is WAIT.**
