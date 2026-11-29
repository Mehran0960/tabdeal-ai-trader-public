# Dynamic Tabdeal local-liquidity watchlist

This is a discovery feed that bridges the full Tabdeal USDT Spot market universe to the limited forward trade-candle/Paper watchlist.

## Inputs and selection

- The existing four-hour dynamic capture discovers the active Tabdeal USDT Spot universe and fetches local Tabdeal REST depth snapshots for up to 500 markets.
- `src/tabdeal-live-watchlist.js` ranks only those local snapshots. It requires active Spot metadata, verified market filters, USDT quote units, a fresh order book, spread no greater than 35 bps, and at least 1,000 USDT of top-five depth on both bid and ask.
- Ranking uses the weaker of bid/ask top-five depth, discounted by spread. It does not use Binance volume, Binance prices, IRT books, or a token's historical prominence.
- The six existing core Paper symbols are excluded from the additional list. The generated list is capped at 20 additional symbols and expires after eight hours. A stale/missing list is not eligible for execution.
- The collector writes `data/dynamic-tabdeal-rotation-universe/latest-watchlist.json` on the `signal-history` branch. It includes per-symbol evidence, timestamp, rejection counts and explicit research-only safety flags.

## Runtime boundary

The list is for selecting additional markets to observe and evaluate in forward Paper. It is not a trade signal, does not establish a profitable strategy, and cannot authorize an order. The runtime still has to build complete local trade-candle continuity, confirm fresh order-book liquidity, calculate expected net edge after fees/slippage, and pass the portfolio risk engine.

Current Tabdeal order-book sequence semantics are not verified; these snapshots are therefore market-selection evidence, not execution-grade order-book state. The live executor remains disabled until its full strategy, data, risk and operational gates pass.
