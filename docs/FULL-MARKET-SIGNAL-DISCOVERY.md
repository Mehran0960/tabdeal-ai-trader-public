# Full-market Tabdeal Spot signal discovery

**Status:** Implemented as a research-only extension to the public GitHub market watcher. It does not enable Paper promotion or live execution.

## Operating model

Use two separate layers rather than choosing between watching every market and focusing on liquid markets:

1. **Broad discovery:** request the complete public Spot market list from `GET /r/api/v1/exchangeInfo` with no symbol filter, then subscribe to the eligible Spot universe through the public market WebSocket. The current watcher permits up to 1,200 symbols and records the actual universe count, omitted-by-cap count, subscription accept/reject counts, symbols with updates and symbols without updates. Quote groups are kept separate. IRT is never converted into USDT and remains observation-only until its quote-unit/settlement semantics are independently verified.
2. **Focused validation:** use current Tabdeal trades, a fresh local REST order book, verified pair filters, quote units, actual account fees, and depth/spread/slippage gates to decide which discovery candidates deserve forward-Paper observation. Only a small, dynamically selected subset enters the Cloudflare D1 Paper path. Thin or inactive markets remain research-only; they are not promoted just because a price pattern appears.

The official Tabdeal Spot API documents an unfiltered `exchangeInfo` call for market metadata and a public WebSocket depth stream with a 2-second update cadence. The Spot documentation does not publish the same 50-market-per-connection warning that appears in the separate leveraged FAPI WebSocket section; the scanner therefore reports observed acknowledgements and symbol coverage rather than assuming a Spot connection limit.

## Signal families

The watcher retains 120 closed one-minute order-book-midpoint bars per symbol (up to two hours) and creates independent provisional observations for:

- Existing cross-sectional relative-value reversal.
- Cross-sectional momentum continuation.
- Multi-horizon 60m / 15m / 5m trend continuation.
- 15-minute midpoint breakout.
- Short-window volatility expansion with positive momentum.

The new observations are ranked for review using signal strength relative to a provisional round-trip friction estimate. This ratio is explicitly a historical-window diagnostic, **not an expected-return forecast**. Midpoint bars are derived from sampled order-book updates, not executed trades. Every new candidate carries `requiresActualTradeTapeConfirmation=true` and `tradeAuthorized=false`. Missing rolling history, stale books, unverified quote units, weak depth or wide spreads must continue to block promotion.

The first run after deployment needs to warm up the 120-minute history. Shorter-window families can become available earlier; the 60-minute family is withheld until enough uninterrupted bars exist. Point-in-time universe snapshots and market-watch artifacts retain the coverage and candidate counts so a partial subscription or incomplete market universe is visible.

## Resource allocation

- Keep the 335-minute scheduled public market-watch runner and its 60-minute Git checkpoint cadence. The repository is public and the workflow uses a standard GitHub-hosted Ubuntu runner. GitHub documents standard runners in public repositories as free; the broad scan therefore does not consume Cloudflare D1 row quotas.
- Keep Cloudflare D1 for selected-symbol local capture, Paper accounting and execution diagnostics. Do not copy all market bars into D1: its daily free allowance is shared across the user's Cloudflare account and is the constrained resource in the current setup.
- Retain the current core Paper symbols plus a small dynamic shortlist until D1 reads/writes have more headroom. The latest audit showed approximately 2.62 million D1 rows read and 51.5 thousand written in the current UTC day at the measurement point, so expanding the one-minute D1 watchlist now would be reckless.
- A second Cloudflare account is not justified yet. Revisit isolation only if the broad public scanner plus a tightly bounded Paper subset still cannot operate within the existing account's limits after query optimization. A second account does not improve the strategy or exchange API limits by itself.

## Promotion gates

A candidate may move from broad discovery to focused Paper only after:
1. Complete/adequate market coverage is confirmed from the watcher report.
2. A real Tabdeal trade-tape sample confirms activity and the price move.
3. Quote unit, trading status, market filters, and fresh local depth are verified.
4. Actual 40 bps-per-side account commission and measured slippage are included in the cost model.
5. The strategy is pre-registered and validated on untouched or prospective data, with net-return, drawdown, consistency, turnover, and false-discovery controls.
6. Paper entries/exits reconcile against executable local bids/asks and the complete simulated portfolio.

Broad scanning is not a promise that every listed market is tradable. The purpose is to discover patterns across the entire supported universe and then reject the ones whose real activity, costs or liquidity make them unprofitable or unexecutable.
