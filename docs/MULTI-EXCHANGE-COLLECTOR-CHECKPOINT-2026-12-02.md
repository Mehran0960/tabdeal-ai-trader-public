# Multi-exchange collector checkpoint — 2026-12-02

## Current runtime verification

Checked the production D1 database and Cloudflare Worker schedule at 2026-12-02 10:22 UTC.

- Worker: `domestic-exchange-market-shadow`
- Cloudflare Cron: `*/5 * * * *` (confirmed in Cloudflare schedule API)
- GitHub Actions fallback: every 15 minutes
- Latest stored capture: 2026-12-02 10:20:30 UTC
- Stored rows: 63 across 9 distinct captures (7 markets per capture)
- Latest run: completed; no collector-level error
- Data retention: 30 days
- Collection is public unauthenticated GET only. No account keys, private endpoints, balances, orders, cancellations, transfers or withdrawals.

## Six-hour aggregate observed so far

Only nine captures have accumulated; this is infrastructure validation, not a statistically meaningful venue ranking.

| Venue / pair | Captures | Valid books | Mean spread | Mean book-request latency |
|---|---:|---:|---:|---:|
| Bitpin BTC/IRT (Toman) | 9 | 9 | 8.39 bps | 799 ms |
| Bitpin BTC/USDT | 9 | 9 | 8.78 bps | 798 ms |
| Nobitex BTC/IRT (Rial) | 9 | 9 | 11.94 bps | 623 ms |
| Nobitex BTC/USDT | 9 | 9 | 14.16 bps | 477 ms |
| Tabdeal BTC/USDT | 9 | 9 | 9.97 bps | 374 ms |
| Exir BTC/USDT | 9 | 0 | unavailable (HTTP 403) | 27 ms |
| Wallex BTC/USDT | 9 | 0 | unavailable (HTTP 403) | 654 ms |

Latest simultaneous sample at 10:20:30 UTC:

| Venue / pair | Market | Book | Spread | Bid depth top 5 | Ask depth top 5 | Latest trade age |
|---|---|---|---:|---:|---:|---:|
| Bitpin BTC/IRT | Active | Ready | 6.43 bps | 1,089,530,335.68 Toman | 149,284,474.59 Toman | 32 sec |
| Bitpin BTC/USDT | Active | Ready | 15.08 bps | 1,483.63 USDT | 25,101.09 USDT | 16 sec |
| Nobitex BTC/IRT | Active | Ready | 21.42 bps | 14,134,813,399.48 Rial | 2,496,110,839.16 Rial | 10 sec |
| Nobitex BTC/USDT | Active | Ready | 18.16 bps | 6,419.69 USDT | 1,028.12 USDT | 28 sec |
| Tabdeal BTC/USDT | Active | Ready | 9.12 bps | 32,523.33 USDT | 500,206.82 USDT | 175 sec |
| Exir BTC/USDT | Unknown | Unavailable | — | — | — | — |
| Wallex BTC/USDT | Unknown | Unavailable | — | — | — | — |

Depth is quote-denominated and pair-specific. Rial and Toman must not be mixed; convert Rial to Toman only with an explicit factor of 10. A narrow spread alone is not enough: depth asymmetry, freshness, fees, slippage and fill probability matter. The latest Tabdeal trade timestamp was 175 seconds old, so even a valid book can coexist with a stale trade tape.

## Fee verification path — no assumptions substituted for account fees

- **Tabdeal:** prior private read-only account audit showed 40 bps per side (80 bps round trip) for the account. Refresh before any execution release.
- **Nobitex:** official pricing is tiered by 30-day volume and differs between Toman and USDT markets. Entry-tier public schedule has been documented as 25 bps per side for Toman and 10 bps maker / 13 bps taker for USDT; account tier must be confirmed.
  - https://nobitex.company/pricing/
- **Exir:** its official flat-fee market announcement lists BTC/USDT at 9 bps maker / 12 bps taker. Confirm that the account and market remain covered before routing.
  - https://www.exir.io/announcement/flat-fee-markets/
- **Bitpin:** official SDK exposes `fetchTradingFee(symbol)` / `fetchTradingFees()` for account-specific market fees; requires API credentials. Public spread data is not enough to authorize routing.
  - https://bitpin-dev.github.io/bitpin-sdk/market-data/
- **Wallex:** official API documents `GET /v1/account/fee` as a per-market maker/taker fee lookup requiring authenticated account access. Do not treat the sample response as this user's fee.
  - https://api-docs.wallex.ir/

Maker pricing is not guaranteed by placing a limit order; the order must actually rest and receive a maker fill. The execution model must include both sides' fees, spread, book-walk slippage, latency, partial fills and failed/canceled orders.

## Strategy status remains unchanged

The strategy economics report still shows no promoted strategy family. Historical and forward markouts have not established positive after-cost expectancy. The multi-exchange collector does not change strategy eligibility, authorize transfers, or enable live trading.

- No exchange migration or capital transfer.
- No live order execution.
- Keep the collector read-only until enough temporally distributed samples exist.
- Do not use the nine-snapshot averages to rank venues or claim arbitrage.

## Next engineering gates

1. Accumulate at least several days of five-minute snapshots across different volatility and liquidity regimes.
2. Add/verify account-specific fee retrieval only after a venue's API key is explicitly authorized for read-only access; never request withdrawal permission.
3. Investigate Exir/Wallex 403 from Cloudflare egress separately from their GitHub-runner public API reachability.
4. Build venue-specific cost models and compare executable book-walk costs at the bot's intended notional, not just quoted spread.
5. Keep strategy promotion blocked until prospective, untouched out-of-sample Paper evidence is positive after realistic costs and execution failure assumptions.
