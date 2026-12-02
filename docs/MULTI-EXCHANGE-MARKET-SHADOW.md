# Multi-exchange public market shadow

**Status:** deployed as a separate read-only Cloudflare Worker.  
**Worker:** `domestic-exchange-market-shadow`  
**Primary schedule:** every 5 minutes (`*/5 * * * *`) via Cloudflare Cron.  
**Fallback:** GitHub Actions every 15 minutes (`*/15 * * * *`).  
**D1 table:** `domestic_exchange_book_snapshots`  
**Retention:** 30 days.

## Purpose

This service gathers prospective public spot-market observations to compare venue execution conditions before any account migration or live-order implementation. It is intentionally separate from `tabdeal-mvp-shadow` and from all order-execution code.

## Markets sampled

| Venue | Symbol | Quote unit |
|---|---|---|
| Exir | BTC-USDT | USDT |
| Wallex | BTCUSDT | USDT |
| Tabdeal | BTCUSDT | USDT |
| Bitpin | BTC_USDT | USDT |
| Bitpin | BTC_IRT | Toman |
| Nobitex | BTCUSDT | USDT |
| Nobitex | BTCIRT | Rial |

Nobitex's `BTCIRT` book is stored in Rial. Divide Rial quote amounts by 10 when normalizing to Toman. Bitpin's `BTC_IRT` pair is reported in Toman. Raw units remain explicit in every stored row; never combine Rial and Toman values without conversion.

## Each snapshot stores

Capture timestamp, source timestamp when available, request latency, HTTP status, market status, book status, best bid/ask, spread in bps, quote-denominated depth across the first five levels on each side, provider-returned recent-trade row count and latest trade timestamp, ticker last when available, and a sanitized error code. Raw row counts remain for audit only because providers cap responses differently; venue summaries report latest-trade freshness instead of comparing those counts.

A missing or invalid response is stored as unavailable/unknown rather than being replaced with another venue's data. Crossed books do not receive a valid spread. Recent-trade counts are the number of rows returned by that venue's recent-trades endpoint (for example, up to 100 for Bitpin or 20 for Nobitex); they are not a normalized five-minute trade count. Counts are null when that endpoint fails and zero only when a successful response returns an empty list. Use latestTradeTime for freshness, not cross-venue activity ranking.

## Public endpoints and request budget

Each five-minute cycle makes 22 unauthenticated public GET requests across the five venues. No API keys, private account endpoints, WebSocket authentication, balances, order endpoints, cancellation, transfers or withdrawals are used.

At this cadence, each Bitpin and Nobitex order-book/trade endpoint is called once every five minutes, below the public route limits documented by their APIs. If a venue starts returning rate limits or access errors, its records remain visible as failures rather than silently switching providers.

## Read-only status routes

- `GET /health`: worker route and stored-row health.
- `GET /summary?hours=24`: venue/pair aggregates over 1–168 hours.

The worker exposes no order, cancellation, or execution route. `GET /collect` is a public, read-only capture trigger used by the GitHub Actions fallback; Cloudflare Cron is the primary scheduler. A D1 atomic cooldown lock permits at most one collection every four minutes, even if multiple callers or both schedulers arrive together.

## Interpretation and promotion boundary

The first five-venue preflight snapshot at 2026-12-02 09:27:59 UTC measured a lower visible spread on Bitpin/Nobitex than Tabdeal for the illustrative 0.000033 BTC book walk. It is a single observation, not an arbitrage claim or a recommendation to move funds. It excludes user-specific fees, full execution slippage, queue position, partial fills, account eligibility and withdrawal/network risk.

Do not select a venue from one spread snapshot. Compare prospective distributions of spread, top-of-book depth, trade activity, latency, market uptime and full after-fee execution costs over multiple market regimes. The current Tabdeal account commission remains 40 bps per side from the last read-only account audit; fees at other venues are not yet verified for this account.

This worker does not change any strategy eligibility threshold, risk cap, account permission, secret, balance or live-trading switch.


## First collector smoke test — 2026-12-02 09:44 UTC

The worker's read-only `/health` endpoint returned HTTP 200 and reported a completed run. Seven market rows were written for one capture at 09:44:09 UTC. A second `/collect` request inside the four-minute cooldown did not add rows; the D1 table remained at 14 rows across two initial capture timestamps (the earlier timestamp predates the cooldown-lock release).

From the Cloudflare Worker egress in this run:
- Bitpin BTC_USDT and BTC_IRT: HTTP 200, active market flags, valid two-sided books.
- Nobitex BTCUSDT: HTTP 200, active flag, valid book.
- Nobitex BTCIRT: HTTP 200 and a valid book, but market metadata flagged it inactive; treat it as non-executable until independently resolved.
- Tabdeal BTCUSDT: HTTP 200, active flag, valid book.
- Exir and Wallex: HTTP 403 from this Worker egress; keep them unavailable in this collector rather than using a fallback price.

This is only two early book snapshots, not a statistically useful venue ranking. The observed spreads moved materially between captures. The user-specific fee schedules outside Tabdeal and realized slippage remain unknown. No trades, balances or private endpoints were accessed.


## Data-quality correction — 2026-12-02

The Nobitex market-status parser now selects `btc-rls` for `BTCIRT` and `btc-usdt` for `BTCUSDT`, using the market's `isClosed` value explicitly. Missing market metadata or a missing `isClosed` flag is reported as `unknown`, never promoted to `active`. This prevents a quote-currency mismatch from incorrectly classifying a Rial market.


The summary endpoint excludes average recent-trade row counts. It reports the latest observed trade timestamp and its age in seconds for each venue/market, avoiding false activity comparisons between APIs with different response caps.
