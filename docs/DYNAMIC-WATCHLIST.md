# Dynamic Tabdeal local-liquidity and trade-activity watchlist

This is a discovery feed that bridges the full Tabdeal USDT Spot market universe to the limited forward trade-candle/Paper watchlist.

## Empty-result cache timing correction — 2026-11-30

- The source file's `generatedAt` and `validUntil` are validated against the eight-hour source freshness contract first.
- When the source reports zero qualifying dynamic symbols, the Worker now sets its local D1 cache expiry to **15 minutes after the current successful observation** (bounded by the source `validUntil`), not 15 minutes after the original generation time.
- This matters because the upstream research workflow runs on a much slower schedule than the one-minute Worker. A valid empty scan can therefore be more than 15 minutes old when the Worker reads it. It remains valid only while its source timestamps and safety/quality contract pass; the Worker caches that no-candidate result for another 15 minutes and then fetches again.
- No market-quality threshold, candidate ranking, symbol cap, trade authorization, Paper eligibility or live-order permission changed. An empty scan still produces no dynamic symbols and the Worker remains on its six core symbols.

## Production cache-timing recovery — 2026-11-30

- PR #167 merged after Public Research CI passed.
- Deployed version `1329272c-342f-4826-a060-75d87619c5e2` replaced only `src/tabdeal-dynamic-watchlist.js`; the Worker retained its existing D1 binding, three secrets, compatibility date and one-minute Cron.
- The failed-refresh backoff was reset once so the next scheduled invocation could immediately exercise the fix. At 2026-11-30 09:49 UTC, D1 stored the still-valid upstream empty result successfully: `status=no_market_passed_book_and_activity_gates`, zero symbols, `last_error_code=NULL`, local cache valid for 15 minutes from that observation.
- No candidate was added and no exchange order or funds movement occurred. The scan had no dynamically eligible symbol; the core capture set remains active.

## Inputs and selection

- The existing four-hour Tabdeal-first capture discovers the complete active Tabdeal USDT Spot universe and fetches local Tabdeal REST depth snapshots for up to 500 markets.
- The builder ranks the top 100 additional book candidates by the weaker of local top-five bid/ask USDT depth, discounted by local spread.
- For that bounded candidate pool, the collector makes up to 100 rate-spaced public GET /trades requests directly to Tabdeal. The wider pool searches deeper into the already-qualified local-liquidity ranking; it does not lower spread, depth, freshness, or trade-activity requirements. It measures the number and quote notional of local trades in the last five minutes.
- The final shortlist selects up to two additional Canary symbols only when they have verified Spot/USDT rules, a fresh local book (≤15 minutes), spread ≤35 bps, at least 1,000 USDT top-five depth on both sides, a complete recent-trade window, at least two trades in five minutes, at least 100 USDT local quote turnover in five minutes, and a last trade no older than three minutes **after accounting for the age of the activity snapshot when the watchlist is finally generated**.
- A full 1,000-row trade page whose oldest row remains inside the five-minute window is treated as truncated; the symbol is rejected rather than assuming the unseen trades are irrelevant.
- The six existing core Paper symbols remain in the existing capture lane. IRT is excluded from this USDT shortlist. Binance turnover and external prices are not used in candidate scoring or eligibility.
- A positive list is capped at 20 additional symbols and expires after eight hours. An explicit `no_market_passed_book_and_activity_gates` result is valid empty research output, not a malformed schema; the Worker caches that negative result for at most 15 minutes before checking again. This avoids repeated false schema errors while ensuring an empty opportunity scan is retried promptly.
- The file is stored as `data/dynamic-tabdeal-rotation-universe/latest-watchlist.json` on `signal-history`, with per-symbol evidence and rejection counts.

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


## Wider qualified-liquidity sampling — 2026-12-02

- The activity collector now samples up to **100** top-ranked markets that have already passed the same local Tabdeal book gates, instead of stopping at 60.
- The runtime watchlist validator accepts the corresponding maximum rank of 100. The downstream watchlist still selects at most 20 symbols, and the production Worker still captures at most two dynamic symbols alongside its six core symbols.
- No quality threshold was relaxed: the ≤35 bps spread, ≥1,000 USDT depth on both sides, ≤15-minute book age, complete 5-minute trade window, ≥2 trades, ≥100 USDT turnover, and ≤3-minute effective latest-trade age gates remain unchanged.
- The expected incremental cost is at most 40 additional public GET /trades requests per two-hour collector run, rate-spaced by 100 ms. This affects the GitHub Actions public-data collector, not the Worker’s per-minute D1 polling budget.


## Stale-source publication race recovery — 2026-12-02

- If the Worker receives an upstream watchlist whose source timestamp is stale, it records the stale-source error and retries after **one minute**. This handles the narrow race where a scheduled Worker invocation reads the old raw-file revision just before the market-history collector publishes the new file.
- Network, malformed-schema, safety-contract and other refresh failures keep the existing **15-minute** backoff. The normal cache refresh cadence and all market-quality gates remain unchanged.
- A stale/invalid feed still falls back to the six core symbols. The shorter retry only rechecks the public discovery file; it does not change order authority, Paper eligibility, D1 candle polling cadence, or live-trading state.


## Scheduled feed reactivation — 2026-12-11

The production Worker was repeatedly rejecting the public watchlist because the `signal-history` branch had not received a new capture since 2026-12-02. The source URL was therefore outside the eight-hour runtime freshness contract. The previous scheduled collector workflow had been removed from `main` when GitHub Actions were suspended.

The focused workflow `.github/workflows/tabdeal-dynamic-spot-feed.yml` restores only the unauthenticated, public-market-data collector:

- It runs every two hours (UTC) and supports manual dispatch.
- It discovers the active Tabdeal Spot USDT universe, samples local order books, and checks recent local Tabdeal trades before selecting up to 20 research candidates.
- It persists append-only public history and the current validated watchlist to `signal-history`; the production Worker still admits at most two additional Paper symbols beside its core set.
- It uses no private account endpoints, exchange credentials, order submission, leverage changes, or funds movement.
- All existing spread, two-sided depth, book freshness, recent-trade, turnover, schema and no-order-authority gates remain unchanged. An empty but fresh watchlist is a valid result; the runtime stays on its core capture set rather than weakening filters.

The workflow is a data-collection restoration only. It does not activate the strategy executor or authorize live trading.
