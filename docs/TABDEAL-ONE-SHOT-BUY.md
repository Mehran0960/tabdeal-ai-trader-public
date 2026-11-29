# Tabdeal one-shot Spot buy — 1.5 USDT maximum quote input

This is an isolated, user-authorized, one-time execution path. It is not the automatic trading strategy and does not change the main live-trading defaults.

## Fixed scope

- Venue/account: Tabdeal Spot only.
- Pair: `BTCUSDT` only.
- Side: BUY only.
- Maximum quote notional per order: `1.50000000 USDT`; the exchange commission is reserved separately.
- The exchange API's Spot LIMIT order requires a base-asset `quantity` and `price`, not the UI's quote-amount field. The runner converts the 1.5 USDT cap into BTC quantity at the current limit price and rounds the quantity **down** to the venue's `LOT_SIZE.stepSize`.
- The resulting LIMIT notional can be slightly below 1.5 USDT. It must still meet the exchange minimum; otherwise the order is blocked. The quote notional can never exceed 1.5 USDT.
- Estimated commission is reserved separately using the higher of the account's Maker/Taker rates. Free USDT must cover the 1.5 USDT quote cap plus this fee reserve.
- The limit price is capped at no more than 5 bps above the current best ask, rounded down to `PRICE_FILTER.tickSize`. The current spread must be no more than 30 bps.
- The runner requires current `MIN_NOTIONAL`, `LOT_SIZE`, `PRICE_FILTER`, account Spot trading permission, current free USDT, commission values, zero existing BTCUSDT open orders and sufficient visible ask depth.
- If the 1.5 USDT quote cap plus estimated commission cannot be covered by free USDT, no order is submitted. If rounding down makes the LIMIT notional smaller than MIN_NOTIONAL, no order is submitted.
- Each workflow run receives a unique client order ID and permanent execution lock derived from its GitHub Actions run ID. A replay of the same run is blocked.
- Credentials remain in GitHub Actions secrets only.

## Pre-submit hard stops

Before any order POST, the runner fetches public exchange metadata and the live book, then performs signed Spot account, open-order and previous-order reads. It stops before POST if any information is missing, malformed, contradictory or outside limits.

The one-shot lock is claimed only after all preflight checks pass and immediately before the single order POST. The calculated order amount is then constrained by the exact venue tick/lot filters and the live free balance.

## Order submission and recovery

- BTCUSDT currently reports `quoteOrderQtyMarketAllowed=false`, so the runner uses a price-capped LIMIT order, not a quantity-based MARKET fallback.
- The runner sends one signed `POST /api/v1/order` at most.
- A 4xx rejection is reported without retry.
- A timeout, network failure or 5xx triggers one read-only lookup using the same stable client order ID. If the result remains ambiguous, the runner halts and does not repeat the POST.
- The permanent one-shot lock is fail-closed. Once claimed, it cannot be automatically reset.
- The result report includes the exchange order ID/status, executed BTC amount, cumulative quote amount and exchange-reported fills when returned. A successful HTTP response alone is not treated as proof of a fill.

## Limit order monitoring

A separate GitHub Actions workflow checks the same order ID every five minutes using signed GET only. It stops polling after the exchange reports a terminal state or a documented order-not-found result. Monitoring never sends a new order, cancellation, sell, withdrawal or transfer.

Tabdeal's documented Spot LIMIT order interface defaults to the exchange's GTC behavior when no time-in-force is supplied. Therefore an order may remain open if it is not immediately matched. It is not silently cancelled or repriced.

## Strategy context

The strategy research has not produced a candidate that passed all out-of-sample and risk gates. This manual one-shot buy path is not a strategy-approved entry, does not create an automatic signal loop, and is not evidence of profitability. No return is guaranteed.
