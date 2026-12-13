# Full-market Tabdeal Spot signal discovery

**Status:** Scheduled, research-only full-market watcher. GitHub Actions runs a 20-minute public WebSocket observation every 30 minutes, subscribes the complete selected active Spot universe (up to 5,000 symbols), and appends the point-in-time market matrix plus rolling minute bars to the separate `signal-history` branch. Every run checks subscription acknowledgements, symbol updates and evidence persistence. The 20-minute window covers the required 16 contiguous one-minute bars for the 15-minute watch, with a short buffer for additional observations. It does not enable Paper promotion or live execution.


## Observation-window and final-snapshot safeguards

- The 15-minute watch requires at least 16 contiguous one-minute bars. A 13-minute scan cannot satisfy that gate; the full-market workflow now observes for 20 minutes every 30 minutes. The scanner rejects shorter continuous windows in code so a future workflow edit cannot silently make the 15-minute gate unreachable.
- At shutdown, the scanner performs one final evaluation against the latest received book state before writing its final checkpoint. Minute-boundary evaluations remain useful for the timeline, but the final report no longer has to reuse a boundary snapshot that may be stale by the time the socket closes.
- The 60-minute strategy family still requires at least 61 contiguous bars. A single 20-minute full-market run cannot qualify that horizon; it remains blocked unless an independent, continuous Tabdeal-local history path supplies the required same-source series. Do not infer 60-minute readiness from the 15-minute scan.
- Book-stream sequence semantics remain unverified. Freshness and depth checks are research filters only, not proof of an execution-grade local order book or permission to place orders.

## Operating model

Use two separate layers rather than choosing between watching every market and focusing on liquid markets:

1. **Broad discovery and complete evaluation:** request the complete public Spot market list from `GET /r/api/v1/exchangeInfo` with no symbol filter. Every valid market row is retained in `evaluationMarkets`, including inactive/non-Spot entries, unknown quote units, incomplete filters, duplicate-symbol metadata and markets not selected for live subscription. Only active, unambiguous Spot markets are subscribed for fresh public depth; the operational capacity is 5,000 symbols. Every non-subscribed or non-tradable row remains in the per-market evaluation output with an explicit blocker. The live exchange inventory inspected on 2026-11-30 returned 512 active Spot pairs across 256 base assets and the USDT/IRT quote groups. Quote groups are kept separate. Tabdeal IRT markets quote prices and notional in Iranian Toman (IRT). The scanner confirms this denomination from the live `USDTIRT` and `BTCIRT` books: their implied BTC/USDT cross-price aligns with `BTCUSDT`. The live `USDTIRT` midpoint is used only to translate the minimum depth threshold into IRT (for example, $500 equivalent); IRT prices and returns are never multiplied/divided by ten or compared with USDT returns. The user's private account balance/settlement asset code remains a separate read-only check.
2. **Focused validation:** use current Tabdeal trades, a fresh local REST order book, verified pair filters, quote units, actual account fees, and depth/spread/slippage gates to decide which discovery candidates deserve forward-Paper observation. Only a small, dynamically selected subset enters the Cloudflare D1 Paper path. Thin or inactive markets remain research-only; they are not promoted just because a price pattern appears.

The official Tabdeal Spot API documents an unfiltered `exchangeInfo` call for market metadata and a public WebSocket depth stream with a 2-second update cadence. The Spot documentation does not publish the same 50-market-per-connection warning that appears in the separate leveraged FAPI WebSocket section; the scanner therefore reports observed acknowledgements and symbol coverage rather than assuming a Spot connection limit.

## Signal families

The watcher retains 120 closed one-minute order-book-midpoint bars per subscribed symbol (up to two hours) and also produces one evaluation record for every exchangeInfo market, including symbols with no usable history or current book. The per-market report lists bar counts, data age, market-rule completeness, quote verification, current book quality, detected signal families and every blocker. Missing bars, stale books, unsupported quote units, incomplete filters, inactive markets and fewer than five cross-sectional peers annotate the row; they do not erase it.

A permissive early-move layer adds `micro_momentum_1m_5m`, `early_recovery_1m_5m`, `micro_breakout_5m` and `soft_momentum_15m` watches using small positive moves. These are deliberately sensitive, watch-only observations, not expected-return forecasts or permission to trade. The compact top-candidate list remains bounded for readability, but the complete `marketEvaluations` array is recorded in every point-in-time snapshot, so no asset is excluded because of the candidate-list budget.

Signal thresholds for the established strategy families are deliberately broad: 15m momentum ≥60 bps, 60m trend ≥120 bps, 15m breakout ≥5 bps, volatility expansion ≥1.5×, and relative underperformance ≥75 bps with robust z-score ≥1.5. **Spread ≤50 bps and top-five depth ≥$500 equivalent are now recorded as book-quality gates, not discovery exclusions.** A fresh, market-rule-ready symbol can therefore remain visible as a candidate even when its current book is too wide or shallow to trade; each candidate carries explicit spread/depth pass flags and blocker reasons. Such a candidate remains non-executable and cannot enter Paper or live execution until all book, trade-tape, fee and risk gates pass. The 100-item compact discovery-candidate budget is allocated across quote-asset groups before unused slots are refilled by global rank. It is only a display shortlist; the full per-market evaluation matrix is stored separately so the budget cannot remove a currency from evaluation.

- Existing cross-sectional relative-value reversal.
- Cross-sectional momentum continuation.
- Multi-horizon 60m / 15m / 5m trend continuation.
- 15-minute midpoint breakout.
- Short-window volatility expansion with positive momentum.

The new observations are ranked for review using signal strength relative to a provisional round-trip friction estimate. This ratio is explicitly a historical-window diagnostic, **not an expected-return forecast**. Midpoint bars are derived from sampled order-book updates, not executed trades. Every new candidate carries `requiresActualTradeTapeConfirmation=true` and `tradeAuthorized=false`. Missing rolling history and stale books are recorded as readiness blockers; per-market evaluation rows and any computable historical signal remain visible even when the data is not execution-grade. An unavailable/stale/wide `USDTIRT` bridge no longer suppresses IRT price-action discovery: the native IRT return is still calculated, but the candidate is tagged `usdt_irt_bridge_unavailable_or_stale`, its IRT depth-equivalent test fails closed, and it cannot qualify for Paper or live execution. Wide spreads and weak depth are similarly retained as candidates with explicit blockers. IRT candidates remain separated by quote unit and are not routed into the USDT portfolio. A standalone Toman-denominated signal-level forward-Paper canary currently evaluates `BTCIRT` and `ETHIRT` from real trades; it records candidate signals and 5/15/60-minute fee-aware markouts, but is not yet a full cash/position portfolio simulator. The broader IRT watchlist is still a discovery task, not yet dynamically routed into D1.

The first run after deployment needs to warm up the 120-minute history. Shorter-window micro families can become available after six uninterrupted bars; the 15-minute family uses 16 bars and the 60-minute family uses 61. During warm-up, each market still receives a report row with its current blocker list. The readiness report now separates **price-action discovery readiness** from **liquidity qualification readiness**: an IRT symbol with complete fresh candles/books can count as discovery-ready even when the USDTIRT bridge is stale, while its liquidity-qualification counter remains zero until the bridge is usable. Point-in-time universe snapshots and market-watch artifacts retain the coverage, blocker and candidate counts so a partial subscription or incomplete market universe is visible.

## IRT quote denomination and depth normalization

- Tabdeal's `exchangeInfo` identifies `IRT` as the quote asset, while live `USDTIRT` and `BTCIRT` order-book prices establish the Iranian-Toman scale. The derived `BTCIRT / USDTIRT` mid-price was approximately 60,255 USDT per BTC, versus a simultaneous `BTCUSDT` best bid/ask around 59,998–60,073 (midpoint about 60,035); the roughly 0.37% difference sits within the wide contemporaneous BTCIRT spread. Independent exchange-data references also identify Tabdeal IRT as Toman, not Rial.
- Inside Tabdeal IRT markets, do not apply the 10:1 Rial/Toman conversion to prices, quantities or quote notional. One IRT is one Toman; one Toman is ten Rials. Only translate to Rial for a human-facing display or when reconciling with an IRR-denominated external source.
- To avoid treating shallow IRT books as liquid, require both sides' top-five depth to equal at least the configured USDT depth threshold converted using a fresh `USDTIRT` midpoint. If that FX bridge is absent/stale/wide, exclude IRT markets from liquidity-qualified candidates while retaining the broad public watch.
- Quote-unit verification does not prove which asset code is currently credited to the user's account or how deposits/withdrawals settle. Verify that through a read-only private balance call before any IRT live order path.

## Resource allocation

- Keep the 335-minute scheduled public market-watch runner and its 60-minute Git checkpoint cadence. The repository is public and the workflow uses a standard GitHub-hosted Ubuntu runner. GitHub documents standard runners in public repositories as free; the broad scan therefore does not consume Cloudflare D1 row quotas.
- Keep Cloudflare D1 for selected-symbol local capture, Paper accounting and execution diagnostics. Do not copy all market bars into D1: its daily free allowance is shared across the user's Cloudflare account and is the constrained resource in the current setup. The current IRT D1 canary is intentionally limited to `BTCIRT` and `ETHIRT`; additional IRT symbols should be chosen from quote-balanced discovery candidates only after local trade-tape and book checks, with an explicit small cap.
- Retain the current core Paper symbols plus a small dynamic shortlist until D1 reads/writes have more headroom. The latest audit showed approximately 2.62 million D1 rows read and 51.5 thousand written in the current UTC day at the measurement point, so expanding the one-minute D1 watchlist now would be reckless.
- A second Cloudflare account is not justified yet. Revisit isolation only if the broad public scanner plus a tightly bounded Paper subset still cannot operate within the existing account's limits after query optimization. A second account does not improve the strategy or exchange API limits by itself.

## Promotion gates

A candidate may move from broad discovery to focused Paper only after:
1. Complete/adequate market coverage is confirmed from the watcher report.
2. A real Tabdeal trade-tape sample confirms activity and the price move.
3. Quote unit, trading status, market filters, a fresh local book, two-sided depth and spread are verified. A candidate with a failed market-quality flag stays visible but cannot be promoted.
4. Actual 40 bps-per-side account commission and measured slippage are included in the cost model.
5. The strategy is pre-registered and validated on untouched or prospective data, with net-return, drawdown, consistency, turnover, and false-discovery controls.
6. Paper entries/exits reconcile against executable local bids/asks and the complete simulated portfolio.

Broad evaluation is not a promise that every listed market is tradable. The purpose is to discover patterns across the entire supported universe and then reject the ones whose real activity, costs or liquidity make them unprofitable or unexecutable.


## Scheduled coverage contract

- Workflow: `.github/workflows/tabdeal-full-market-watch.yml` (every 15 minutes, 13-minute capture).
- The operational ceiling is 5,000 active Spot markets. The report distinguishes the complete exchangeInfo inventory, selected markets, acknowledged subscriptions, symbols that actually produced updates, and persistence status. A run with missing acknowledgements or no persisted point-in-time snapshot fails its coverage gate; an artifact is still retained for diagnosis.
- This is near-continuous sampling, not an absolute guarantee that every exchange event is captured. WebSocket disconnects, exchange limits, GitHub runner delays, and markets with no updates remain visible as coverage gaps.
- The separate FAPI Professional perpetual collector requests up to 48 depth books per five-minute invocation (two additional public requests are reserved for ping and exchangeInfo). With the current 123 active contracts this produces three rotating batches and a 15-minute full-universe cycle. The 48-book cap is deliberate: the deployed Worker currently hits Cloudflare's 50 external-subrequest invocation budget. Its depth books are discovery evidence only; they are not forecast probabilities, orders or verified trade opportunities.
