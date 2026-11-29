# Dynamic Tabdeal local-liquidity and trade-activity watchlist

This is a discovery feed that bridges the full Tabdeal USDT Spot market universe to the limited forward trade-candle/Paper watchlist.

## Inputs and selection

- The existing four-hour Tabdeal-first capture discovers the complete active Tabdeal USDT Spot universe and fetches local Tabdeal REST depth snapshots for up to 500 markets.
- The builder ranks the top 60 additional book candidates by the weaker of local top-five bid/ask USDT depth, discounted by local spread.
- For that bounded candidate pool, the collector makes rate-spaced public `GET /trades` requests directly to Tabdeal. It measures the number and quote notional of local trades in the last five minutes.
- The final shortlist selects up to 20 additional symbols only when they have verified Spot/USDT rules, a fresh local book (≤15 minutes), spread ≤35 bps, at least 1,000 USDT top-five depth on both sides, a complete recent-trade window, at least two trades in five minutes, at least 100 USDT local quote turnover in five minutes, and a last trade no older than three minutes **after accounting for the age of the activity snapshot when the watchlist is finally generated**.
- A full 1,000-row trade page whose oldest row remains inside the five-minute window is treated as truncated; the symbol is rejected rather than assuming the unseen trades are irrelevant.
- The six existing core Paper symbols remain in the existing capture lane. IRT is excluded from this USDT shortlist. Binance turnover and external prices are not used in candidate scoring or eligibility.
- The generated list is capped at 20 additional symbols and expires after eight hours. The file is stored as `data/dynamic-tabdeal-rotation-universe/latest-watchlist.json` on `signal-history`, with per-symbol evidence and rejection counts.

## Runtime boundary

The list is for selecting additional markets to observe and evaluate in forward Paper. It is not a trade signal, does not establish a profitable strategy, and cannot authorize an order. The Worker source has a Paper-only canary consumer that accepts at most two additional symbols, enforces the feed expiry and per-symbol filters, caches the feed for five minutes, and falls back to the six core symbols when the source fails or is stale for more than 15 minutes. Symbol capture is processed in batches of no more than six to respect connection/subrequest limits. If a Paper position is open in a dynamic symbol that is no longer in the newest discovery feed, the held symbol is kept ahead of new candidates so its candle capture and exit monitoring continue until the virtual position is closed.

**The canary has not yet been deployed to Cloudflare.** Production continues to use the six-symbol static list until a deployment preserves existing D1/secrets bindings and the live Worker is verified against the Free-plan CPU/request budgets.

Current Tabdeal order-book sequence semantics are not verified; book snapshots are market-selection evidence, not execution-grade order-book state. A worker must still re-fetch fresh local book data at entry/exit. Live execution remains disabled until its strategy, data, risk and operational gates pass.
