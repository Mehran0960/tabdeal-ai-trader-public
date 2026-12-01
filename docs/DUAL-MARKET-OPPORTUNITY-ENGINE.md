
# Dual-market opportunity discovery and shared Paper portfolio

## Purpose

This subsystem is a new, independently testable capability for Tabdeal Spot. It observes native USDT and IRT markets, maps IRT to **Toman** (not Rial), ranks multiple strategy families across six timeframes, and maintains a single virtual portfolio with separate quote-asset wallets and one global position limit.

It does **not** submit, cancel, replace or reconcile exchange orders. Live eligibility is always false. The existing standing mandate does not override the remaining execution and strategy gates.

The Paper scan reads the Worker variable `TABDEAL_DUAL_MARKET_KILL_SWITCH`. Set it to the literal value `true` to block new entries immediately; an existing virtual position continues to be managed by its stop/target/time-exit logic. The default is off. This switch applies to this dual-market Paper engine, not the other independent Paper bots.

## Modules

- `src/dual-market-opportunity-engine.js`: pure functions for symbol/quote normalization, minute and higher-timeframe validation, indicators, strategy discovery, after-cost ranking, FX bridge and depth checks, cross-quote basis observation, and risk-based Paper sizing.
- `src/dual-market-timeframe-aggregation.js`: strict aggregation of native local trade-derived one-minute candles into 1h and 1d candles. It refuses missing minutes, mixed continuity epochs, unclosed rows or all-no-trade windows.
- `src/dual-market-paper-portfolio.js`: common virtual USDT + Toman wallet, one global position, position sizing, depth-walk Paper entry, stop loss, 40/30/30 take-profit ladder, fee/slippage accounting, daily/drawdown breaker and quote-to-USDT-equivalent equity marks.
- `src/dual-market-opportunity-runtime.js`: public market reads, D1 snapshots/signals, forward markouts, persistent Paper state/events and the Worker-facing summary.
- `migrations/0016_tabdeal_dual_market_opportunity_engine.sql`: persistent opportunity records, Paper ledger/events, and local 1h/1d bars.

## Runtime scope

The Worker runs the independent scan every five minutes. It uses the symbols already receiving native local spot-trade capture: the active USDT watchlist (six core symbols plus at most two dynamic symbols) and BTCIRT/ETHIRT. A symbol with no usable local trade tape, a stale order book, incomplete market rules, unverified quote units, excessive spread, insufficient two-sided depth, or an invalid FX bridge cannot produce an executable Paper entry.

A separate existing market-watch workflow observes the much wider Spot universe using public order-book streams. Those book-only observations are discovery context, not trade candles or execution-grade order-book state. This Paper engine deliberately does not pretend that every listed market has continuous native trade history.

## Timeframes and history thresholds

- 1m / 5m / 15m are derived from complete native local one-minute trade candles.
- 1h requires at least 50 contiguous locally aggregated hourly bars.
- 4h requires at least 50 contiguous local four-hour bars.
- 1d requires at least 20 contiguous local daily bars.

The Worker aggregates 1h candles at UTC hourly boundaries and daily candles at UTC midnight. The existing 4h aggregator supplies the four-hour table. No foreign OHLCV is joined to Tabdeal prices. The published Spot API documentation reviewed for this project does not publish a Spot historical kline endpoint; guessed Binance-compatible routes are not used.

At initial launch, higher timeframes will show history_insufficient until local observations accumulate. A scan that sees no daily history must not invent a daily signal.

## Strategy families

The observation engine currently looks for:

- Scalp momentum and short-term momentum alignment.
- Controlled mean-reversion after oversold deviation plus a confirmed short-term turn.
- Volume-confirmed breakout above the prior 20-bar high.
- Volatility expansion with positive direction.
- Multi-hour trend alignment.
- Daily trend above EMA20 with RSI and positive-return confirmation.
- Cross-quote basis opportunities between the same base asset in USDT and IRT markets, observed against the synthetic BTC/ETH matched-pair valuation bridge.

The cross-quote basis is **watch-only**. A profitable-looking basis is not executable arbitrage until both quote wallets, conversion path, fee asset, inventory and the three-leg partial-fill/recovery lifecycle are reconciled. It never opens a Paper position.

Strategy parameters live in DUAL_MARKET_OPPORTUNITY_POLICY; signals are separate pure functions and can be individually disabled/adjusted in future tournament work. The initial candidate rank score is a research priority heuristic, not a probability of success. successProbability is deliberately null until a strategy has sufficient untouched out-of-sample and forward samples for calibration.

## Ranking and execution cost model

Candidate ranking considers observed move size, cross-timeframe alignment, book quality, measured depth-walk slippage, trade-tape activity, spread, fee and slippage reserves. The reported “observed move minus estimated costs” is a historical path statistic, not a forecast.

Current conservative Paper assumptions:
- 40 bps fee per side.
- 5 bps entry and exit slippage reserves per side.
- 5 bps latency reserve.
- Maximum spread 30 bps for the underlying market.
- Maximum synthetic FX valuation-bridge spread 100 bps; each source market may have up to 75 bps spread, and BTC/ETH implied rates must agree within 100 bps. The bridge is not an executable conversion market.
- Maximum order-book age 8 seconds.
- Minimum two-sided top-five depth: 1,000 USDT equivalent for USDT markets and 25 USDT equivalent for IRT markets.
- Entry walk is checked against the ask side of the current public REST depth response. A Paper fill is a simulation, not an exchange fill.
- Historical exit triggers are derived from local trade candles; because no time-aligned executable exit book exists for the historical trigger, the Paper engine reserves up to the 30 bps market spread limit plus 5 bps exit slippage. A newer REST book is never applied retroactively to an older candle.
- A failed order-book request does not discard local candles or stop managing an open Paper position. It blocks new entries for the affected market.
- A failed/stale synthetic BTC/ETH bridge does not stop independent market discovery; it blocks new shared-portfolio entries until all required source books recover. An already-open IRT Paper position may still be marked and managed using its last verified conversion rate, explicitly as a stale valuation fallback.

The actual account fee tier may differ. The Paper model is conservative by assumption and must be compared with the real fee schedule before promotion.

## Shared Paper portfolio

Simulation-only starting wallets:
- 100 USDT.
- 30,000,000 Toman (IRT).

These figures are virtual test capital, not the user's exchange balances. The first valid synthetic BTC/ETH matched-pair reference establishes their initial USDT-equivalent equity.

Tabdeal currently has no USDTIRT Spot symbol. The engine therefore derives two independent synthetic Toman-per-USDT references from fresh BTCUSDT/BTCIRT and ETHUSDT/ETHIRT Spot books. For each base, the conservative bid is IRT best bid divided by USDT best ask; the conservative ask is IRT best ask divided by USDT best bid. Both matched pairs must pass freshness, source-spread and two-sided depth checks, and their implied mid-rates must agree within 100 bps. The median bid and ask form the valuation reference. This is not a conversion route or executable FX trade. If either required source pair fails, new shared-portfolio entries stop; an existing position continues to be managed using the last verified rate for portfolio valuation.

The shared portfolio enforces:
- One open position globally across USDT and IRT.
- 20% gross exposure cap against USDT-equivalent virtual equity.
- 20% cash reserve in the quote wallet used for a proposed entry.
- Maximum planned loss per trade: 0.25% of total USDT-equivalent equity.
- Daily loss circuit breaker: 2%.
- Peak-to-trough drawdown breaker: 20%.
- ATR-based stop; stops wider than 2% are rejected.
- 40% / 30% / 30% profit exits at 1R / 2R / 3R.
- 24-hour time stop.
- Three consecutive losing completed trades trigger a six-hour cooldown.
- A kill-switch argument blocks new entries. The execution surface remains Paper-only.

Sizing is performed after quote-unit conversion and uses actual local market LOT_SIZE / MIN_NOTIONAL filters. If an order minimum conflicts with the risk budget, the entry is rejected rather than increasing risk to reach the minimum.

## Forward performance and reporting

Every opportunity signal is persisted with the observed entry reference, modeled round-trip friction, rank score, quote unit and blockers. The forward-markout clock starts at the actual opportunity observation time when that reference was captured; the source candle close is retained separately so movement before the scan cannot leak into the forward return. The runtime later measures 5m, 15m and 60m close-to-close forward markouts from complete native trade-candle closes.

The shared Paper ledger separately records simulated depth-walk BUY and candle-triggered SELL events, quote-denominated fees and realized PnL, and a USDT-equivalent portfolio view. These are modeled Paper results, not exchange fills, audited market impact or real-money PnL.

No Sharpe, Sortino, win probability, profit factor or backtest profitability claim should be presented until a statistically adequate set of completed, independent out-of-sample trades exists. The current module does not claim that threshold has been met.

## API

New Worker read-only endpoint:

GET /market-data/opportunities

It reports current ranked candidates, timeframe coverage, quote groups, FX bridge quality, family-level forward markouts, recent signals and the shared virtual portfolio.

The existing readiness endpoint remains authoritative for live activation. This subsystem must not set automaticLiveTradingEnabled, exchangeOrdersAllowed, private-account access or transfers to true.

## Release procedure

1. Run npm test and npm run check.
2. Apply migration 0016 to the intended D1 database.
3. Deploy the Worker module graph while preserving the existing D1 and secret bindings.
4. Verify /market-data/opportunities and inspect the first D1 snapshot.
5. Verify the Paper portfolio starts with only virtual wallets and has zero exchange orders.
6. Continue forward Paper observations and out-of-sample research. Do not promote strategies based only on the heuristic rank score.

## Known blockers and risks

- Tabdeal Spot public documentation does not define a sequence-verified snapshot/delta order-book recovery contract. The current REST snapshot supports bounded Paper depth-walk estimates only.
- Public Spot recent-trades polling is bounded; gaps or sparse trading cause candidates to be rejected.
- The 1h, 4h and daily histories need time to accumulate locally; there is no verified public native Spot kline endpoint to backfill them.
- FX bridge conversion is only a synthetic comparison and sizing estimate; it is not an executable conversion route and cross-quote execution remains disabled.
- The strategy rank score is not calibrated; no positive net strategy is asserted.
- The live order lifecycle, private free-balance read and venue-specific fee/permission reconciliation remain separate gates.
- GitHub Actions scheduled workflows are best-effort; the Worker Cron is the primary five-minute runtime for this selected symbol set, not a claim that every market has a 24/7 native trade feed.

**Current operating mode: forward Paper only. No live order, private account read or funds movement is performed by this subsystem.**

## Verified operational snapshot — 2026-12-01 05:35 UTC

The independent dual-market Paper scanner is deployed and its first successful dual-quote valuation snapshot is persisted.

- Git commit: 5e39dfae0ccf570b3610431e25beeaf36016f245 (PR #188).
- Cloudflare Worker: tabdeal-mvp-shadow version 52, 100% traffic; deployment 95dd2533-4ad8-479c-bd9f-c8ff5e8f0714.
- Cron: every minute; the dual-market opportunity scan runs on a five-minute cadence.
- D1 migration 0016 is applied to the bound tabdeal-mvp-shadow database.
- Read-only status endpoint: /market-data/opportunities.

### First verified dual-market snapshot

- 8 markets evaluated: 6 USDT and 2 IRT.
- Synthetic BTC/ETH valuation bridge: usable; 298,773.105 Toman per USDT mid; 49.676 bps synthetic spread; BTC/ETH source-rate disagreement 25.087 bps.
- Timeframes ready: 1m, 5m and 15m for all 8 scanned markets. 1h, 4h and 1d remain unavailable pending more contiguous local history.
- At 05:35:04 UTC the scanner found 0 new candidates and 0 Paper-eligible entries. The prior 05:30 snapshot contained two candidates, both rejected by execution/data-quality gates.
- Shared Paper portfolio initialized successfully with virtual cash of 100 USDT and 30,000,000 Toman. Initial USDT-equivalent equity was 200.41064427 USDT. Cash is unchanged; 0 positions, 0 completed trades, 0 realized PnL and 0 unrealized PnL.
- The 100 USDT and 30,000,000 Toman amounts are simulation seeds, not account balances.

### What this result does not prove

- No historical backtest has been completed for this new engine. Sharpe, Sortino, expectancy and profit factor are therefore not reported.
- The current forward-markout sample is too small to qualify any strategy; success probability remains null.
- The 18 prior research hypotheses still have 0 qualified strategies.
- No private account API was called, no exchange order was submitted, and no funds were moved.
- Live trading remains blocked by five readiness gates: strategy qualification, sufficient slow-trend history, execution-grade order-book synchronization/recovery, durable live order lifecycle, and verified free quote balance.

The Paper portfolio being initialized is an operational milestone, not evidence of profitability or permission to enable live execution. A candidate must pass forward Paper evaluation and independent risk review before any live release.
