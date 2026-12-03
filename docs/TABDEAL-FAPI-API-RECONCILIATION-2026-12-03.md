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


## Follow-up authenticated audit after full-universe expansion and income-limit correction — 2026-12-03 04:53 UTC

The post-merge read-only audit ran against main commit `461ed438fa9279829ca5b89dab883de18dc1ef76` and completed successfully. Its sanitized artifact is GitHub Actions run 47038478339.

### Verified account facts

- Account and balance reads both returned HTTP 200; account reports `canTrade=true`, `canDeposit=true`, and `canWithdraw=true`.
- USDT is present in the FAPI account asset list. In both account and balance responses, `availableBalance` is zero while wallet balance is positive. The account response also shows positive margin balance and cross-wallet balance.
- Position-risk read returned zero open positions.
- All 120 active public USDT markets were queried for open orders; 120/120 reads succeeded and zero open orders were observed.
- Position history for the last 30 days returned zero records.
- Force-order history returned zero records.
- Transfer history returned three records, including two confirmed USDT transfers into professional leverage; the latest confirmed inbound transfer timestamp was 2026-12-02 22:31:50.680 UTC.
- The eight core-market `userTrades` reads all returned HTTP 200, but each returned zero records. Therefore there is still no account-specific commission sample.

### Leverage endpoint result

The revised scanner queried every active market in the public directory:

| Measure | Result |
| --- | ---: |
| Active public FAPI USDT markets | 120 |
| Leverage reads attempted | 120 |
| Leverage reads verified | 3 |
| Leverage reads unresolved | 117 |
| Core strategy symbols verified | No |

The three verified settings were BTC_USDT = 100x, ADA_USDT = 10x, and SHIB_USDT = 100x. For most unresolved symbols, the preferred underscore request returned HTTP 500 / API code 1300, while the compact fallback returned HTTP 400 / code 1208. This pattern is not proof that the markets are unsupported: the same symbols exist in the current market directory, and the private open-order endpoint successfully read all 120 markets.

### Income-history endpoint after request correction

The income-history request was corrected from `limit=1000` to `limit=100`, matching the official documented maximum. The post-correction request still returned HTTP 500 / API code 1000. The request-size bug is fixed; the remaining failure is now an exchange-side response or another undocumented endpoint constraint, not the previous limit overflow.

### Decision

The account-level zero available collateral remains unexplained. No position, open order, 30-day position-history record, force-order-history record, or missing inbound transfer was found that accounts for it. FAPI live execution must remain disabled.

### Updated support escalation questions

1. Reconcile the account's zero `availableBalance` with its positive wallet/margin/cross-wallet balances, `canTrade=true`, zero open positions, zero open orders, and two confirmed inbound Spot-to-professional-leverage transfers.
2. Explain why signed `GET /r/fapi/v1/leverage` verifies only BTC_USDT, ADA_USDT and SHIB_USDT, but returns HTTP 500/code 1300 for 117 other active public USDT markets; compact aliases return 1208. Please confirm the current supported symbol format for this private endpoint.
3. Explain why `GET /r/fapi/v1/income?startTime=...&endTime=...&limit=100` still returns HTTP 500/code 1000 although 100 is within the documented 1–100 limit.
4. Confirm whether the account/API key has permission to create and manage professional-leverage orders and position TP/SL, and whether a separate activation or risk-approval state is required. Please verify this server-side without asking us to submit an order.
5. Provide the account's exact professional-leverage maker/taker commission schedule and current promotional fee unit, plus current minimum notional/quantity and maintenance-margin/liquidation tiers.


## Live market-shadow and Paper-research review — 2026-12-03 05:16 UTC

### Deployed Cloudflare Worker verification

The deployed Cloudflare Worker `tabdeal-fapi-market-shadow` was inspected through its authenticated Cloudflare control-plane API (read-only GETs). The active deployment is version 4, with 100% traffic on version `04ab1639-6e1e-48cd-8f91-dce566fdc485`. The deployed source contains `MAX_DEPTH_MARKETS = 44`, depth concurrency 6, and a five-minute Cron Trigger. Its public health endpoint reported no recent error and a successful latest capture at 2026-12-03 05:15:44 UTC: 120 active markets, 12 valid books in the current rotation slot.

The 12-book latest sample is expected, not a deployment mismatch: the selector retains eight core markets on every cycle and rotates 112 other markets across four groups. Three rotation groups have 36 additional markets (44 total each); the final group has four additional markets (12 total). The daily KV aggregation independently confirms this: after 64 five-minute collection runs on 2026-12-03, all eight core markets had 64 snapshots each and all 112 rotating markets had 16 each. The complete 120-market universe was captured; no Worker code or schedule change is needed.

### Market-quality screen

The 2026-12-03 aggregate contained 120 markets and 64 collection runs. Average observed spread counts:

| Average spread threshold | Markets at or below threshold |
| --- | ---: |
| 1 bps | 3 |
| 2 bps | 5 |
| 3 bps | 19 |
| 5 bps | 38 |
| 7.5 bps | 80 |
| 10 bps | 100 |

Core-market average spreads were BTC 0.265 bps, ETH 0.233 bps, XRP 0.264 bps, BNB 2.032 bps, SOL 2.192 bps, TRX 2.428 bps, ADA 2.794 bps, and DOGE 3.455 bps. Among the rotating markets, ZEC, XAUT, HYPE, PAXG, AAVE and PEPE had the lowest observed average spreads in this early sample. These spread observations are only a preliminary liquidity screen; they do not prove executable size, fees, profitability, or market continuity.

### Existing FAPI Paper evidence

The only located GitHub Actions FAPI Book Paper run so far is run 46981239087, which evaluated 248 snapshots across the eight core markets over approximately 2 hours 20 minutes (31 snapshots per symbol). The run is a short initial sample, not a validated walk-forward holdout.

| Strategy family | 5m mean after visible book walk | 5m win rate | 15m mean after visible book walk | 15m win rate |
| --- | ---: | ---: | ---: | ---: |
| Book imbalance | -1.36 bps | 32.14% | -9.08 bps | 22.22% |
| Price momentum | +3.10 bps | 55.56% | +6.99 bps | 56.41% |
| Imbalance + momentum | +3.49 bps | 40.00% | -5.19 bps | 40.00% |

These results are before FAPI commissions and financing/funding costs; they are forward book markouts, not fills or realized Paper PnL. The price-momentum edge is small relative to the still-unverified FAPI fee schedule; it is not tradeable evidence. All promotion gates remain false, including the requirement for at least 100 independent out-of-sample outcomes and calibrated probability.

The paper GitHub workflow declares a 30-minute schedule, but only one run was located in the current Actions history as of 05:16 UTC. The Cloudflare five-minute capture Worker is demonstrably active; the GitHub Paper summary cadence needs separate verification/follow-through. The raw Worker data is currently available for all markets on a 20-minute cadence for the rotating 112 and a five-minute cadence for the eight core symbols.

### Next research iteration

- Preserve the five-minute Worker capture and the 20-minute full-universe rotation; do not raise request volume without a specific need.
- Keep the current eight-core five-minute Paper series.
- Add a separate broad-universe 20-minute Paper/markout cohort for the 112 rotating markets, using their actual 20-minute sampling interval rather than interpolating them into five-minute bars.
- Evaluate one-hour/four-hour public FAPI candle strategies for lower-turnover setups, with realistic commissions, funding and book-walk costs. Do not promote short-horizon price momentum on the current evidence.
- Keep all FAPI live orders disabled until the account collateral, all relevant leverage reads, actual fee schedule, order permissions, minimum size, liquidation tiers and server-side stop semantics are verified.

