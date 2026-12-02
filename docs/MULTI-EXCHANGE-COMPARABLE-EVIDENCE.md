# Multi-exchange comparable market evidence

**Status:** read-only research endpoint; not an execution router.

## Endpoint

`GET /comparison?hours=168`

The endpoint reads the public market-shadow snapshots and groups matching base assets by comparable quote unit. It is intentionally separate from the Tabdeal opportunity and Paper engines.

## Unit policy

- USDT-denominated markets are compared only with USDT-denominated markets.
- Bitpin IRT observations are stored in Toman and remain Toman.
- Nobitex IRT observations are stored in Rial. For comparison only, quote-denominated depth is normalized to Toman by dividing Rial values by 10.
- Raw quote unit and the applied conversion factor are retained in every venue row. Spread in basis points is dimensionless and is not converted.
- Unknown quote units are not normalized and must not be mixed into another group.

## Research-evidence gate

A venue row is eligible for a *research comparison* only when all of the following hold:

1. At least 166 hours between its first and latest captures.
2. At least 1,815 snapshots (90% of a 5-minute seven-day schedule).
3. At least 95% of snapshots have a valid two-sided order book.
4. The latest stored market status is explicitly active.

This is a screening threshold, not proof of executable liquidity, statistical stability, or profitable arbitrage. A group is marked comparison-ready only if at least two venues in that same normalized market independently pass the gate. The endpoint does not create a best-venue ranking.

## What is and is not compared

The response reports observed average spread, average top-five bid/ask depth, request latency, sample count, sample-window length and latest trade age. It keeps both raw and normalized quote-depth fields.

It does not include account-specific commissions, full order-book walking at a chosen order size, queue position, fill probability, partial-fill risk, cancellation costs, transfer/rebalancing costs, or legal/custody constraints. Account fees are marked unverified; execution eligibility and live routing are always false.

A narrow average spread is not a net-cost estimate. Do not route capital, open accounts, enable private API permissions, or place orders from this endpoint.

## Safety boundary

The route makes no external exchange requests of its own; it reads the collector's D1 history only. The collector remains public GET-only. No API credentials, private endpoints, balances, order/cancel methods, transfers or withdrawals are introduced.


## Production deployment and smoke test — 2026-12-02

The read-only comparison endpoint was merged and deployed to the existing `domestic-exchange-market-shadow` Worker.

- Repository merge commit: `7e9def3ff046e0b0f5cd4e8297f0a6e4160f8484` (PR #236).
- Worker version: `d0aba59d-ad6d-4b15-be7e-83d9226c2d7b`.
- Deployment: `3eb3cb35-7ce4-4ffe-ade3-35d3c89993f8`, serving 100% of traffic.
- Existing D1 binding, compatibility date, standard usage model, observability settings and `*/5 * * * *` schedule were retained.
- Read-only D1 validation query passed before deployment.
- GitHub Actions CI run #692 passed syntax checks and the complete Node.js unit-test suite: https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46920559587

Live smoke checks completed at approximately 16:03 UTC:
- `/health`: HTTP response reported `status=ok`, 539 stored snapshots, and a completed collector run.
- `/summary?hours=168`: returned seven configured BTC venue/pair rows, 77 snapshots per row at the time of the check.
- `/comparison?hours=168`: returned separate `BTC/TOMAN` and `BTC/USDT` groups. Nobitex Rial depth was divided by 10 for the Toman comparison while raw Rial values remained available.
- The observed sample window was 6.28 hours, far below the 166-hour / 1,815-snapshot research gate. Accordingly, zero venues qualified and the decision remained `WAIT_FOR_MORE_COMPARABLE_MARKET_EVIDENCE`.
- Exir and Wallex still had zero valid books in this Worker egress at the time of the check; their market status remained unknown.

No credentials or private endpoints were used. No account balances were read, and no order, cancellation, transfer, withdrawal or live-trading action occurred. This deployment only adds a read-only comparison route.


## Independent GitHub Actions egress probe — 2026-12-02 16:06 UTC

The existing unauthenticated public API probe ran successfully on a GitHub-hosted Ubuntu runner (run #46922457564). It made 23 public GET requests; no API keys, private endpoints, orders, cancellations, account reads, transfers or withdrawals were used.

The probe demonstrates that Exir and Wallex public market-data endpoints were reachable from the GitHub runner even though the Cloudflare Worker egress had recorded HTTP 403 for those venues.

| Venue / market | Public API result | Observed best-book spread | Notes |
|---|---|---:|---|
| Exir BTC/USDT | Health, constants, ticker, order book and trades usable; market active | 21.30 bps | Minimum base amount 0.00001 BTC; public book covered the illustrative 0.000033 BTC quantity |
| Wallex BTC/USDT | Markets, depth, trades and OTC-markets endpoint reachable; spot market listed | 12.84 bps | Spot minimum quantity 0.00000001 BTC and minimum notional 1 USDT; public book covered the illustrative quantity |
| Tabdeal BTC/USDT | Exchange info and depth usable; market active | 16.92 bps | Public metadata reported 0.000001 BTC minimum quantity and 1 USDT minimum notional |
| Bitpin BTC/USDT | Markets, tickers, book and trades usable | 6.78 bps | Normalized minimum-order rule was not available from this public response |
| Bitpin BTC/IRT (Toman quote) | Markets, tickers, book and trades usable | 0.66 bps | Quote amounts are Toman; minimum-order rule remains unverified |
| Nobitex BTC/USDT | Stats, book and trades usable; market active | 9.21 bps | Minimum-order rule not established by this public probe |
| Nobitex BTC/IRT (Rial quote) | Stats, book and trades usable; market active | 17.15 bps | Rial values require division by 10 for Toman-denominated depth comparisons |

These are single-probe top-of-book observations from a short asynchronous public-data request, not synchronized executable prices. The observed spreads exclude commissions, slippage at the chosen order size, queue position, partial fills and latency risk. They must not be used to select a live venue or infer an arbitrage opportunity.

The reference quantity `0.000033 BTC` is an illustrative probe parameter retained from an earlier read-only preflight; it is not a current account balance or authorization to trade. Bitpin and Nobitex minimum-order constraints remain unverified. Wallex's OTC response did not normalize into a usable pair quote; no OTC execution quote was obtained.

**Engineering implication:** keep Exir and Wallex on the public-data-only list. A future continuous collector should use an explicitly reviewed, authenticated ingestion path from the GitHub runner (or another approved egress) into the existing research store. Do not expose an unauthenticated D1 write endpoint or silently bypass exchange egress restrictions.
