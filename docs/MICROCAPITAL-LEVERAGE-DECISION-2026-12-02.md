# Microcapital leveraged-trading decision — 2026-12-02

## Owner-reported balances (not independently verified)

- Tabdeal Spot USDT: approximately 2 USDT.
- Tabdeal Spot IRT/Toman: approximately 100,000 Toman.
- These are owner-reported approximate balances. They are not read from exchange private APIs and must not be conflated with any Paper seed balances.
- Do not aggregate USDT and Toman into a single executable margin balance. The Toman balance is not assumed to be eligible FAPI collateral or automatically convertible.

## Decision

**Keep Tabdeal as the primary venue candidate for a separately gated leveraged-market research track. Keep all live leveraged execution disabled.**

Reasons:
1. The repository already has Tabdeal market-data, account-diagnostic and operational infrastructure.
2. Tabdeal publishes an official FAPI interface with public market metadata and order-book endpoints, authenticated order and leverage endpoints, account/balance and position-risk endpoints, transfer history, user trades/income, liquidation history, position close, and position SL/TP operations.
3. This establishes API surface availability, not account activation, minimum-order feasibility, fee economics, market liquidity, legal eligibility, or permission to place orders.

Nobitex remains a secondary research candidate, not an approved migration target:
- The supplied support-ticket screenshot says that false in crypto_trade and rial_trade means no user-level trading restriction is applied. The screenshot does not establish that an API key has trade scope, that the user's margin/position product is enabled, or that a specific margin market and side are enabled.
- Nobitex's public API documentation describes margin markets, account-specific leverage/delegation limits, and order placement. It says the long side is in beta and its examples show market- and side-specific availability. Its margin order API may reject small orders and insufficient collateral.
- Nobitex's published fee/help material describes position renewal charges and a share of profit on extended profitable positions. These costs need live account/market-specific confirmation before any economic comparison.
- No second support-ticket response was supplied in this review; do not infer its contents.

## Why the current balance does not support a live release

The current authoritative risk policy is preserved:
- Planned loss per entry: 0.25% of equity.
- Gross exposure cap: 20% of equity.
- Daily loss stop: 2%.
- Portfolio drawdown stop: 20%.

On the reported 2 USDT balance alone, 0.25% planned risk is approximately 0.005 USDT per entry. A hypothetical 2x position backed by 2 USDT margin has approximately 4 USDT notional; a 1% adverse move is approximately 0.04 USDT loss before fees, spread, slippage, funding/borrowing or liquidation effects. This is roughly eight times the existing planned-loss budget. A stop narrow enough to fit the budget would be about 0.125% before costs, which is not assumed executable or robust.

The 100,000 Toman balance cannot be used to increase this FAPI budget until the exact eligible collateral asset, market, conversion route, transfer cost and live filters are verified. No conversion or transfer is authorized by this decision.

Therefore:
- No live leveraged orders.
- No leverage setting changes on the exchange.
- No transfer from Spot to a leveraged wallet.
- No change to account API permissions or secrets.
- No increase to the existing per-entry risk limit.
- Do not open a new exchange account or move funds to Nobitex based only on the supplied screenshot.

## Research and pre-live gates

1. Read-only call to Tabdeal FAPI exchangeInfo; enumerate active symbols and all returned filters. Reject symbols if actual minimum quantity/notional, step size, tick size or status cannot be established.
2. Read-only collection of FAPI order books and trade tape; estimate spread, executable book-walk cost, depth, freshness and slippage for the user's actual intended notional.
3. Obtain account-specific FAPI trade fee/commission evidence and any financing/interest/funding charges from the official account endpoints or exchange support. Public documentation alone is not enough.
4. Verify the FAPI account's canTrade, available balance, collateral asset, margin mode, leverage limits and position-risk/liquidation calculations through read-only authenticated calls. Do not query or expose API secrets in logs.
5. Confirm that server-side stop-loss / take-profit and position-close workflows are reliable. The documented FAPI new-order endpoint supports only LIMIT and MARKET; reduceOnly is documented as unsupported there. Position SL/TP and close endpoints must be tested separately in a non-live test or reviewed simulation.
6. Build a separate FAPI Paper ledger with explicit collateral, leverage, notional, entry/exit fees, spread, book-walk slippage, financing/funding, maintenance margin, liquidation and partial-fill/uncertain-order assumptions. Do not mix it with Spot Paper ledgers.
7. Require prospective, untouched out-of-sample, after-cost evidence and fault-injection tests before any separately reviewed live release.

## Source and implementation notes

- Tabdeal official API docs: https://docs.tabdeal.org/
  - FAPI market information: GET /r/fapi/v1/exchangeInfo
  - FAPI depth: GET /r/fapi/v1/depth
  - FAPI order: POST /fapi/v1/order
  - Leverage: GET/POST /fapi/v1/leverage
  - Account/balance: GET /r/fapi/v3/account, GET /r/fapi/v3/balance
  - Position close and position SL/TP are separate documented operations.
  - The public exchangeInfo example documents price/quantity precision but does not, in that example, establish a universal minimum notional. Runtime market filters must be inspected.
- Tabdeal official SDK: https://github.com/Tabdeal-Exchange/tabdeal-python
- Nobitex official API documentation: https://github.com/nobitex/docs-api/blob/master/source/includes/_position.md
- Nobitex fee/help material: https://nobitx.com/help/discover/position/how-are-fees-and-pool-share-of-commitment-position-profits-calculated/

## Configuration outcome

No changes are made to config/live-trading-mandate.json. Its exclusions of MARGIN, FUTURES, PERPETUALS and LEVERAGE remain in force for live execution, and automatic live trading remains disabled. This document authorizes research-only design and read-only validation; it does not authorize an order, leverage change, transfer, deposit, withdrawal, API permission change or venue migration.
