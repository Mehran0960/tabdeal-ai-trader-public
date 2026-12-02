# Tabdeal FAPI live public scan — 2026-12-02

## Scope and safety

Executed the committed public FAPI scanner against the live public API at 2026-12-02 19:08 UTC.

- Public unauthenticated GET only: ping, exchangeInfo and order-book depth.
- No API key, account endpoint, account balance, leverage setting, order, cancellation, transfer or withdrawal was used.
- This is a market-data snapshot, not an execution approval, strategy signal or profitability test.

## Market universe and rotating scan

- FAPI exchangeInfo returned 120 markets, all status TRADING.
- Every returned market had quoteAsset USDT; no IRT/Toman-quoted FAPI market appeared in the observed directory.
- The scanner selected 44 markets for this run and received 44 valid books (0 failed books).
- Eight core markets remain in every scan; the other 36 depth requests rotate through the remaining 112 markets in four groups.
- At a 15-minute cadence, the configured cycle covers the full 120-market universe in approximately 60 minutes.
- The observed median spread across the 44-book sample was 5.1761 bps.

## Top-of-book snapshot for the eight core markets

| Symbol | Spread (bps) |
|---|---:|
| ETH_USDT | 0.1198 |
| BTC_USDT | 0.1343 |
| XRP_USDT | 0.3198 |
| BNB_USDT | 1.4176 |
| SOL_USDT | 2.2115 |
| TRX_USDT | 2.4034 |
| ADA_USDT | 2.7302 |
| DOGE_USDT | 3.3990 |

The individual eight-book snapshot had a median spread of approximately 1.8145 bps. This is a single timestamped snapshot. It must not be used as a durable liquidity ranking or trading signal.

## Small-notional visible-book check

A second FAPI book sample tested target quote notionals of 0.4, 2, 4 and 10 USDT for each of the eight core pairs. All 32 buy-side and 32 sell-side quote-notional checks were covered by the displayed order-book depth in that snapshot.

The estimated mid-to-best-book execution cost for both sides was approximately:

| Symbol | Mid-to-VWAP cost (bps, one side) |
|---|---:|
| ETH_USDT | 0.0599 |
| BTC_USDT | 0.0672 |
| XRP_USDT | 0.1599 |
| BNB_USDT | 0.7088 |
| SOL_USDT | 1.1057 |
| ADA_USDT | 1.3651 |
| TRX_USDT | 1.2017 |
| DOGE_USDT | 1.6995 |

For the small tested notionals, each side was filled at its displayed best price; the estimate is therefore essentially the half-spread against mid-price. It does not include fees, funding/financing, hidden liquidity, queue position, adverse selection, order latency, partial fills or stop/TP execution. It is not a full lifecycle cost estimate.

## Remaining hard blockers

The live public response to FAPI exchangeInfo exposed price and quantity precision, but not a verified minimum quantity or minimum quote notional. Precision is not a minimum order.

Still unverified:
- FAPI account permission and account-level canTrade.
- Actual available FAPI collateral.
- Account- and symbol-specific maximum leverage.
- Margin mode and maintenance-margin / liquidation schedule.
- Account-specific maker/taker commissions.
- Funding, financing, borrowing or renewal charges.
- Server-side stop/TP behavior under actual account permissions.

The reported 2 USDT Spot balance has not been read from the exchange API and is not proven to be available FAPI collateral. The reported 100,000 Toman remains Spot IRT/Toman and is not counted as FAPI collateral because the observed FAPI universe was entirely USDT-quoted.

## Decision

Continue public FAPI market collection and separate Paper research. Do not send live orders, change leverage, transfer assets or relax the existing risk limits based on this snapshot. No current strategy has yet demonstrated the required calibrated probability of TP before SL after realistic costs.
