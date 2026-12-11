# Recurring Pattern Research — Tabdeal Adapter

Status: research-only; no live trading authority.

The cross-market research contract and promotion gates are defined in the Mofid repository document:
`docs/RECURRING-PATTERN-RESEARCH.md`.

## Tabdeal-specific implementation

Reuse existing strategy-family tournament, point-in-time candle history, market-intelligence, FAPI market-shadow, flow-intelligence and paper-ledger components. Do not create a second scheduler or duplicate collectors where existing jobs already produce the required data.

### Initial candidate families

- 4h/1h trend pullback and reclaim, volatility compression/expansion, breakout/retest and failed-breakout.
- Cross-sectional relative strength and rotation conditioned on the global risk regime.
- FAPI depth/trade-flow absorption and imbalance, but only after book snapshot/delta recovery, timestamps and trade-tape freshness are verified.
- Professional derivatives patterns: funding/basis dislocation, open-interest/price divergence, crowded positioning and liquidation-risk regimes.

### Critical Professional safeguards

Professional leverage is a distinct product lane, not a spot strategy with a leverage multiplier. Before paper promotion, model the actual contract rules, fee tier, funding schedule, maintenance margin, liquidation price, mark/index price, order types, partial fills and reduce-only behavior. If any required contract/account field is unavailable, that candidate remains observe-only.

### Evaluation rules

- Build features from data available at the signal timestamp; use closed candles for candle patterns.
- Use chronological walk-forward splits, purging/embargo for overlapping outcomes, and a final untouched holdout.
- Record all parameter variants and apply multiple-testing correction.
- Report net expectancy under base, adverse and severe fee/slippage/funding scenarios.
- Break results down by symbol, timeframe and risk regime; compare to no-trade and simple baseline strategies.
- Discovery and research qualification never change `paperEligible` or `liveEligible` automatically.

### Initial implementation order

1. Audit which existing history tables already provide sufficient 1h/4h/1d point-in-time coverage; reuse them.
2. Add a versioned pattern observation/report schema to the existing research pipeline, not a new high-frequency polling loop.
3. Implement deterministic OHLCV pattern features and synthetic-data unit tests first.
4. Add order-flow patterns only after FAPI data-integrity gates pass.
5. Add the Professional paper lane with funding/margin/liquidation economics.
6. Publish candidate reports; keep all execution switches unchanged.

The present opportunity engine's current lack of qualified candidates is a reason to improve evidence, not to relax thresholds.
