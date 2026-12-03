# Tabdeal FAPI API reconciliation and operating review — 2026-12-03

## Executive conclusion

The published help pages and API examples do not fully match the live public FAPI REST market identifiers. Current public REST endpoints accept the underscore market id (for example BTC_USDT) and reject the compact alias (BTCUSDT) for market metadata and depth. The public documentation and official Postman collection show compact symbols; the WebSocket documentation uses underscore symbols. This is a material documentation/runtime mismatch.

This does not explain the account-specific availableBalance=0 anomaly. The authenticated read-only account audit shows positive wallet/margin/cross-wallet balance status, zero available balance in both account and balance endpoints, no open positions or orders, and confirmed inbound USDT transfers. The cause remains unknown.

The public special-margin product page and live public FAPI exchangeInfo were independently enumerated on 2026-12-03: both expose exactly 120 active USDT markets, with no symbol missing from either list. All six markets with unresolved private leverage reads (ETH, XRP, BNB, SOL, TRX and DOGE) are present in both lists. A previous 118-market audit omitted the one-character base symbols Q and S due to an overly strict local regex; the revised scanner accepts 1–20 character base tickers and preserves the exact symbol published by exchangeInfo.

## Live public REST checks (2026-12-03)

Read-only unauthenticated GET checks against https://api1.tabdeal.org:

| Request | Observed result |
| --- | --- |
| GET /r/fapi/v1/depth?symbol=BTC_USDT&limit=5 | HTTP 200; valid bids and asks |
| GET /r/fapi/v1/depth?symbol=BTCUSDT&limit=5 | HTTP 400; FAPI code 1208, invalid symbol |
| GET /r/fapi/v1/exchangeInfo?symbol=BTC_USDT | HTTP 200; returned BTC_USDT row, TRADING |
| GET /r/fapi/v1/exchangeInfo?symbol=BTCUSDT | HTTP 200; empty symbols array |
| Unfiltered GET /r/fapi/v1/exchangeInfo | Active USDT market identifiers returned in underscore format |

These calls are public and do not use API credentials, private account information, or write-capable methods.

## Documentation and client-library reconciliation

- The official API documentation's REST examples use compact symbols such as BTCUSDT for exchangeInfo, depth, and get_leverage.
- The official Postman collection's FAPI REST examples also use BTCUSDT.
- The official Python SDK Future client builds GET requests under /r/fapi/ and write requests under /fapi/; its get_leverage(symbol), new_order(symbol,...), position_risk(symbol), and get_positions(symbol,...) methods pass the caller's symbol through without normalising it.
- The official WebSocket documentation uses underscore identifiers such as BTC_USDT in subscription topics. Its depth-event payload may show a compact s field. WebSocket topic symbols, event fields, and REST query symbols must not be conflated.
- The current private audit selects a format based on signed GET /r/fapi/v1/leverage probes. BTC and ADA were verified with underscore symbols. ETH, XRP, BNB, SOL, TRX and DOGE remain unresolved: underscore calls returned HTTP 500 / code 1300, and compact retries returned HTTP 400 / code 1208. Do not mark those markets unsupported without an explicit exchange response confirming that.
- The 2026-12-02 audit queried 118 markets because its local regex accidentally excluded one-character tickers Q and S.
- The revised read-only audit now queries leverage for the full public active-USDT universe (capped at 250 markets and batched at concurrency six), while account-specific trade-fee samples remain scoped to the eight core strategy markets. Open orders continue to be checked across the full market universe.
- All six unresolved private leverage reads remain present in both the current public product page and API directory, so "not a supported market" is not a valid explanation based on public market listing.

## Account collateral anomaly

The following observations were obtained using signed GET requests only:

- /r/fapi/v3/account and /r/fapi/v3/balance agree that USDT availableBalance is zero.
- Both report positive wallet/cross-wallet balance status; account also reports positive margin-balance status.
- canTrade=true.
- /r/fapi/v3/positionRisk reports zero open positions.
- All active market open-order queries completed; no open orders were observed.
- Transfer history contains confirmed Spot-to-professional-leverage USDT transfers.

The official professional-leverage guide says this product uses a separate USDT wallet and that assets can be moved between the main and professional-leverage wallets. A failure to transfer at all is therefore not a sufficient explanation for the current state.

The official FAPI error table says code 1207 can indicate that professional leverage is disabled (with an endpoint-specific time-range caveat), code 1208 means invalid symbol/asset, and code 1209 covers collateral, quantity, or price constraints including insufficient balance. None of these facts determines why the account's free balance is zero when wallet and margin balances are positive and there are no observed positions or orders.

## Fee and risk findings

- The professional-leverage help page says fees follow the user's Spot fee tier and are applied to the full position notional.
- The public commissions page also displays a professional-leverage rate of 0.001, but the unit and applicability of the promotion are not sufficiently explicit to safely convert it into basis points. Do not hard-code this number as a verified fee rate.
- There is still no account-specific FAPI trade commission sample in the audit. Until a trade sample or an explicit support answer is available, all-in round-trip fees remain unverified.
- Public FAPI exchangeInfo returns price/quantity precision but no verified minimum quantity or minimum notional filter in the observed schema. Precision must not be mistaken for an exchange minimum.
- The public FAPI market directory observed on 2026-12-03 is USDT-quoted; the user's Spot IRT/Toman balance is not treated as FAPI collateral.
- A leverage multiplier changes required initial margin; it does not create positive expectancy or justify increasing notional. Existing loss-budget, gross-exposure, liquidation-buffer, and calibrated out-of-sample gates remain in force.

## Operational and safety decisions

- Keep FAPI execution disabled. Do not submit a valid or invalid FAPI order to test POST permission.
- Do not change leverage, move funds, or change API permissions while the zero-available-balance cause is unresolved.
- The existing live-trading mandate is Spot-only and explicitly excludes leverage; this review does not modify it.
- The current negative-payload permission probe is a Spot API probe, not proof of FAPI POST permission.
- Keep public FAPI market-data capture and separate Paper research running. Do not treat forward markouts as fills or a validated strategy win rate.
- The private panel route redirects to login when accessed without an authenticated user session. Public help pages and public API endpoints have been inspected; authenticated account settings and private UI controls cannot be independently reviewed without an active user session.

## Follow-up questions for Tabdeal support

1. Why are both FAPI account and balance availableBalance values zero when wallet, margin and cross-wallet balances are positive, no positions or open orders are present, and Spot-to-FAPI transfers are confirmed?
2. Which exact REST symbol format does the current FAPI REST API expect? Why do the live public endpoints accept BTC_USDT but reject BTCUSDT, while the REST docs and official Postman collection use BTCUSDT?
3. Why do signed private GET /r/fapi/v1/leverage calls return 1300 for six active symbols while private open-order queries succeed for the same market universe?
4. Is there a separate account/API permission for FAPI write operations? If so, where is it enabled and how can support verify its current status without placing an order?
5. What is the unit and exact account applicability of the published 0.001 professional-leverage fee, and does it apply to both maker and taker executions on entry and exit?
6. Where are the current FAPI minimum quantity/notional filters, maintenance-margin tiers, and server-side stop/TP execution semantics published?

## Source references

- Official API documentation: https://docs.tabdeal.org/
- Official API key settings help: https://tabdeal.org/help/guide-to-api-settings
- Official professional leverage help: https://tabdeal.org/help/guide-to-special-margin
- Official commissions page: https://tabdeal.org/commissions
- Official Postman collection: https://github.com/Tabdeal-Exchange/tabdeal-api-postman
- Official Python SDK: https://github.com/Tabdeal-Exchange/tabdeal-python
- Live public FAPI market metadata: https://api1.tabdeal.org/r/fapi/v1/exchangeInfo
