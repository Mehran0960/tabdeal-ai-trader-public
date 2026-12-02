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
