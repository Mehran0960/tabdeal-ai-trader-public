# Dynamic Tabdeal local-liquidity and trade-activity watchlist

This is a discovery feed that bridges the full Tabdeal USDT Spot market universe to the limited forward trade-candle/Paper watchlist.

## Inputs and selection

- The existing four-hour Tabdeal-first capture discovers the complete active Tabdeal USDT Spot universe and fetches local Tabdeal REST depth snapshots for up to 500 markets.
- The builder ranks up to 200 additional book candidates by the weaker of local top-five bid/ask USDT depth, discounted by local spread.
- The collector makes rate-spaced public `GET /trades` requests for all 500 current USDT markets directly to Tabdeal, then joins the activity evidence to the 200-book-candidate pool. It measures the number and quote notional of local trades in the last five minutes.
- The final shortlist selects up to two additional Canary symbols only when they have verified Spot/USDT rules, a fresh local book (≤15 minutes), spread ≤35 bps, at least 1,000 USDT top-five depth on both sides, a complete recent-trade window, at least two trades in five minutes, at least 100 USDT local quote turnover in five minutes, and a last trade no older than three minutes **after accounting for the age of the activity snapshot when the watchlist is finally generated**.
- A full 1,000-row trade page whose oldest row remains inside the five-minute window is treated as truncated; the symbol is rejected rather than assuming the unseen trades are irrelevant.
- The six existing core Paper symbols remain in the existing capture lane. IRT is excluded from this USDT shortlist. Binance turnover and external prices are not used in candidate scoring or eligibility.
- The generated list is capped at 20 additional symbols and expires after eight hours. The file is stored as `data/dynamic-tabdeal-rotation-universe/latest-watchlist.json` on `signal-history`, with per-symbol evidence and rejection counts.

## Worker integration and rollout

The Worker integration was merged in PR [#137](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/137), passed Public Research CI, and was deployed to `tabdeal-mvp-shadow` on 2026-11-29. D1 migration `0008` is applied. The deployed version is `42fe7824-982a-4054-8468-770bda49b4b4` at 100%; the existing one-minute Cron, D1 binding and three existing secret bindings were preserved. Once deployed, the scheduled Worker refreshes the public watchlist no more than once every 15 minutes and persists the validated payload in D1. A refresh is accepted only when the schema, eight-hour expiry, USDT quote unit, market rules, spread, two-sided depth, recent-trade coverage/activity and explicit no-trade-authority safety flags all pass.

The Worker combines the six core symbols with **at most two** accepted dynamic symbols during the initial canary (six core + up to two dynamic, eight total). The upstream research feed can retain up to 20 candidates, but the live Worker deliberately does not ingest all 20 at once. It polls local Tabdeal trades each scheduled minute in groups of no more than six concurrent symbols, evaluates local Paper signals on the five-minute close boundary, and includes the active Paper position even when that symbol drops out of a later shortlist. The five-minute Paper portfolio scan receives the same operational symbol set. A stale, invalid, unavailable or unsafe upstream list falls back to the six core symbols; a D1 storage/read failure also fails closed to the core list. Failed list refreshes are backed off for 15 minutes.

Migration `0008_tabdeal_dynamic_watchlist_state.sql` was applied and verified before the updated Worker deployment. The Worker has no new order-submission path: the new list expands market-data capture and forward Paper only. It does not activate the live executor or relax strategy, account, order-book, risk or operational gates.

## Runtime boundary

The dynamic list is market discovery, not a trade signal, expected-profit forecast or order authorization. The Worker rechecks current local trade activity through its own trade capture and applies the registered Paper signal and book gates. The watchlist's book is only a selection-time sample; it is not an execution-grade synchronized order book.

Current Tabdeal order-book sequence semantics, account-specific fill behavior and verified fee/slippage assumptions remain outstanding. Live execution remains disabled until an untouched out-of-sample strategy passes after-cost profitability and drawdown gates and the complete live preflight is independently verified.

## D1 row-read budget guard

Production telemetry exposed the D1 free-tier daily row-read ceiling. The Worker therefore
keeps one-minute local trade polling, but avoids rescanning the same 240-candle window on
every minute:

- Recent candle backfill runs only for a new continuity epoch or after a poll gap longer
  than 90 seconds; healthy consecutive polls continue incrementally.
- Local indicator/Paper evaluation runs on five-minute schedule boundaries only.
- An already-evaluated five-minute candle is not rescanned.
- The initial dynamic Paper canary remains capped at two extra markets (six core + at most
  two dynamic), with six concurrent poll connections maximum.

This is a row-read reduction, not a relaxation of trade-quality gates. If a poll is delayed
or continuity changes, the recovery backfill remains enabled. Live order execution stays
disabled.


## Production rollout checkpoint — 2026-11-29

- PR #137 was merged after CI success. Migration 0008 was applied to the production D1 database and verified.
- Worker version `42fe7824-982a-4054-8468-770bda49b4b4` is deployed at 100%. The one-minute Cron remains unchanged; existing D1 and secret bindings were retained.
- First post-deploy cycle refreshed and accepted the schema-v2 Tabdeal-local watchlist with no validation error. The current snapshot contributes SUIUSDT, so the active capture set is six core symbols plus one dynamic symbol.
- SUIUSDT began a new local trade-capture baseline. Its first poll returned `baseline_started`; no Paper signal or order was generated. Local indicator eligibility remains subject to 240-minute coverage, 60-/15-minute activity, freshness, and order-book gates.
- The previous Worker had exceeded the D1 free-tier daily row-read limit on 2026-11-28. The new version removes redundant 240-candle reads on healthy one-minute polls and avoids duplicate five-minute signal evaluation. Full-day D1 consumption still needs observation; this is not yet a claim that the daily quota problem is permanently resolved.
- Live trading remains disabled. No exchange order, cancellation, private-account read, transfer, or funds movement was performed by this rollout.


## Full-universe activity sampling — 2026-11-29

- The collector now samples the last-five-minute public Tabdeal trade page for the full current 500-market USDT universe rather than only the top 60 book candidates.
- The API calls are serial and spaced by 200 ms. Each market is evaluated independently; a failed, truncated, stale or incomplete activity window remains ineligible.
- The local-book candidate pool is increased to 200. This is a discovery ceiling, not a relaxation of the 35 bps spread, bilateral depth, market-rule, freshness, trade-count or quote-turnover checks.
- The final published shortlist remains capped at 20, and the deployed Worker remains capped at two dynamic canaries in addition to its core symbols. The additional activity data therefore does not expand minute-by-minute D1 polling.
- The Worker validator's accepted candidate-rank ceiling is 200 to match the expanded source rank. The live order path, risk settings and live-trading activation gate are unchanged.
