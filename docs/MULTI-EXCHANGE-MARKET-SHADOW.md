# Multi-exchange public market shadow

**Status:** deployed as a separate read-only Cloudflare Worker.  
**Worker:** `domestic-exchange-market-shadow`  
**Schedule:** every 5 minutes (`*/5 * * * *`)  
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

Capture timestamp, source timestamp when available, request latency, HTTP status, market status, book status, best bid/ask, spread in bps, quote-denominated depth across the first five levels on each side, recent public-trade count and latest trade timestamp, ticker last when available, and a sanitized error code.

A missing or invalid response is stored as unavailable/unknown rather than being replaced with another venue's data. Crossed books do not receive a valid spread. Recent-trade counts are null when that endpoint fails and zero only when a successful response returns an empty list.

## Public endpoints and request budget

Each five-minute cycle makes 22 unauthenticated public GET requests across the five venues. No API keys, private account endpoints, WebSocket authentication, balances, order endpoints, cancellation, transfers or withdrawals are used.

At this cadence, each Bitpin and Nobitex order-book/trade endpoint is called once every five minutes, below the public route limits documented by their APIs. If a venue starts returning rate limits or access errors, its records remain visible as failures rather than silently switching providers.

## Read-only status routes

- `GET /health`: worker route and stored-row health.
- `GET /summary?hours=24`: venue/pair aggregates over 1–168 hours.

The fetch handler exposes no collection or order-trigger route. Collection runs from the Cloudflare Cron trigger and a rate-limited read-only /collect trigger used by a five-minute GitHub Actions fallback. A D1 atomic cooldown lock permits at most one collection every four minutes, even if both triggers arrive together.

## Interpretation and promotion boundary

The first five-venue preflight snapshot at 2026-12-02 09:27:59 UTC measured a lower visible spread on Bitpin/Nobitex than Tabdeal for the illustrative 0.000033 BTC book walk. It is a single observation, not an arbitrage claim or a recommendation to move funds. It excludes user-specific fees, full execution slippage, queue position, partial fills, account eligibility and withdrawal/network risk.

Do not select a venue from one spread snapshot. Compare prospective distributions of spread, top-of-book depth, trade activity, latency, market uptime and full after-fee execution costs over multiple market regimes. The current Tabdeal account commission remains 40 bps per side from the last read-only account audit; fees at other venues are not yet verified for this account.

This worker does not change any strategy eligibility threshold, risk cap, account permission, secret, balance or live-trading switch.
