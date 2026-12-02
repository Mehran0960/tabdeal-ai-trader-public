# Strategy economics and execution readiness — 2026-12-02

## Executive decision

**Remain in shadow/Paper mode. Do not enable live orders or move capital between exchanges.** The current evidence does not show a positive after-cost strategy edge. The public multi-exchange collector is operating, but five snapshots are only an infrastructure smoke test, not a statistically useful venue ranking.

## Current collection status

- Separate Cloudflare Worker: `domestic-exchange-market-shadow`
- Cloudflare Cron: every 5 minutes (`*/5 * * * *`)
- GitHub Actions fallback: every 15 minutes
- Seven spot books: Tabdeal BTC/USDT; Bitpin BTC/USDT and BTC/IRT; Nobitex BTC/USDT and BTC/IRT; Exir BTC/USDT; Wallex BTC/USDT
- Latest checked D1 state: 35 rows across 5 capture timestamps; latest capture 2026-12-02 10:00:30 UTC.
- D1 retention policy: 30 days.
- Collection is public GET only. No account credentials, private endpoints, balances, orders, cancellations, transfers, or withdrawals are used.

### Latest simultaneous book snapshot

All spread values are basis points (bps); quote depth is denominated in the pair's quote unit.

| Venue / pair | Status | Spread | Bid depth, top 5 | Ask depth, top 5 | Latency |
|---|---:|---:|---:|---:|---:|
| Bitpin BTC/USDT | Active / ready | 1.98 bps | 4,028.94 USDT | 6,014.54 USDT | 407 ms |
| Bitpin BTC/IRT | Active / ready | 8.03 bps | 47,397,500 Toman | 33,149,460 Toman | 404 ms |
| Nobitex BTC/USDT | Active / ready | 14.18 bps | 11,790.02 USDT | 4,458.61 USDT | 196 ms |
| Nobitex BTC/IRT | Active / ready | 10.02 bps | 7,566,840,068 Rial | 5,004,150,669 Rial | 178 ms |
| Tabdeal BTC/USDT | Active / ready | 13.50 bps | 124,175.13 USDT | 1,101.89 USDT | 289 ms |
| Exir BTC/USDT | Unknown / unavailable | — | — | — | HTTP 403 |
| Wallex BTC/USDT | Unknown / unavailable | — | — | — | HTTP 403 |

Important interpretation:
- This is one synchronized sample, not a venue ranking or arbitrage opportunity.
- The Bitpin spread was narrow in this snapshot, but its account-specific fee was not verified and depth is finite.
- Tabdeal's ask-side top-five depth was only about 1,102 USDT in this sample; spread alone would be misleading.
- Exir and Wallex public API requests succeeded from a GitHub Actions runner in a one-time preflight but received HTTP 403 from Cloudflare Worker egress. This points to an egress-specific access issue, not proof that the APIs are down.
- Nobitex BTC/IRT was previously mislabeled inactive because the collector read the USDT stats key. PR #225 fixed quote-specific market status and changed unknown states to fail closed. The 10:00:30 UTC snapshot now classifies BTC/IRT as active. PR #226 also fixed its ticker key.

## Fee hurdle — not account-routing authorization

Fee data must be interpreted per account, market and tier.

| Venue / market | Verified or indicative fee per side | Round-trip fee hurdle | Evidence status |
|---|---:|---:|---|
| Tabdeal account | 40 bps | 80 bps | Previous read-only account audit |
| Nobitex USDT, entry tier | Maker 10 bps / Taker 13 bps | 20 / 26 bps | Official public schedule; tiers depend on 30-day volume |
| Nobitex Toman, entry tier | Maker/Taker 25 bps | 50 bps | Official public schedule; tiers depend on 30-day volume |
| Exir BTC/USDT flat-fee group | Maker 9 bps / Taker 12 bps | 18 / 24 bps | Official published flat-fee notice |
| Bitpin | Not verified for this account | Unknown | Read the authenticated fee API / account schedule before any route decision |
| Wallex | Not verified for this account | Unknown | Official API documentation exposes account-specific maker/taker fee lookup; do not substitute third-party estimates |

The minimum expected gross move must exceed round-trip commissions, spread, slippage/latency, partial-fill and any venue-specific execution costs with a safety margin. Maker fees only apply when an order actually rests and fills as maker; a limit price by itself does not guarantee maker treatment. Exir documents a `post_only` option, which is a research candidate only until order lifecycle and fill behavior are safely validated.

Public references:
- Nobitex fees: https://nobitex.company/pricing/
- Exir flat-fee market notice: https://www.exir.io/announcement/flat-fee-markets/
- Exir API documentation: https://apidocs.exir.io/
- Wallex API docs: https://docs.wallex.ir/
- Bitpin API/SDK: https://github.com/bitpin-dev/bitpin-sdk

## Strategy evidence from D1

The opportunity engine has stored 636 signals: 473 USDT-quoted and 163 Toman-quoted. A total of 572 have a resolved 5-minute markout. These are price markouts under the configured friction model, **not actual exchange fills or realized trading PnL**.

The `observedMoveBps` field is a measured move at signal formation, not a calibrated forecast or success probability. The markout uses the best ask recorded at signal time as its reference entry and the first qualifying complete local minute-candle close at or after the 5/15/60-minute target as its reference exit. Net markout is gross price change minus estimated friction; it is not an order-book replay or a simulated fill.

The current friction formula is:
`2 × 40 bps configured fee-per-side + observed spread + estimated entry slippage + estimated exit slippage + 2 × 5 bps slippage reserve-per-side + 5 bps latency reserve`.
That 40 bps-per-side setting is a fixed Tabdeal-oriented research assumption. It is applied by the current opportunity engine to both quote units and is **not** a verified fee schedule for Nobitex, Exir, Bitpin, Wallex, or another account. Venue evaluation must replace it with each account's actual market-specific fee and execution behavior before comparing net edge.

| Quote unit | Signals | Paper-eligible | Resolved 5m | Mean expected move | Mean estimated friction | Mean gross 5m markout | Mean net 5m markout |
|---|---:|---:|---:|---:|---:|---:|---:|
| USDT | 473 | 0 | 410 | 32.75 bps observed signal move | 113.41 bps | -12.22 bps | -125.61 bps |
| Toman | 163 | 2 | 162 | 34.93 bps observed signal move | 134.80 bps | -25.52 bps | -160.25 bps |

By strategy family (net 5-minute markout):

| Quote | Family | Signals | Paper-eligible | Resolved | Mean net 5m |
|---|---|---:|---:|---:|---:|
| Toman | Short-term momentum | 89 | 0 | 88 | -154.88 bps |
| Toman | Scalp momentum | 44 | 0 | 44 | -161.28 bps |
| Toman | Volatility expansion | 24 | 1 | 24 | -174.24 bps |
| Toman | Volume-confirmed breakout | 6 | 1 | 6 | -175.35 bps |
| USDT | Short-term momentum | 211 | 0 | 189 | -123.71 bps |
| USDT | Volatility expansion | 143 | 0 | 113 | -130.57 bps |
| USDT | Scalp momentum | 74 | 0 | 68 | -122.61 bps |
| USDT | Volume-confirmed breakout | 45 | 0 | 40 | -125.71 bps |

No family is eligible for strategy promotion. The signal sample has not demonstrated positive gross predictive value, before considering the substantial cost hurdle. Do not invert these signals or tune thresholds to this sample; that would be another unvalidated hypothesis and risks overfitting.

## Forward Paper ledgers

These are simulated using local market data and assumed fees; they are not actual exchange fills.

- USDT forward Paper: one completed BUY→SELL round trip, realized net PnL **-0.224985 USDT** on a hypothetical 100 USDT initial ledger; no open position. The state field `tradeCount=2` counts events, not two completed round trips.
- Toman Paper: one completed trade, realized net PnL **+191.6169 Toman** on a hypothetical 1,000,000 Toman initial ledger; no open position. Its partial take-profit and stop-loss exits are parts of one position lifecycle. One trade is not evidence of an edge.
- No exchange orders were created and no funds were moved.

## Execution gates still required

1. Fresh out-of-sample, after-cost evidence for at least one strategy family, with enough independent trades and no look-ahead or multiple-testing leakage.
2. Reliable order-book and trade-tape freshness, including recovery/gap semantics.
3. Account-specific maker/taker fees per venue and exact market.
4. Durable order lifecycle tests: submit, post-only rejection, acknowledgement, partial fill, cancel/replace, timeout, restart/reconciliation.
5. Read-only free-balance and market-rule verification for the exact account.
6. Small-notional Paper-to-live review as a separate manually approved release; live trading stays disabled before that review.

## Decisions for the next iteration

- Keep Tabdeal as the current primary Paper environment; do not transfer funds.
- Keep the multi-exchange collector read-only while accumulating more snapshots.
- Prioritize verified account fee schedules for Nobitex, Exir, Bitpin and Wallex before venue selection.
- Investigate a compliant alternate egress for Exir/Wallex public reads; do not introduce an opaque third-party proxy.
- Do not widen the strategy universe or relax data-quality gates merely to force trades.
- Continue Paper execution validation, but label price markouts and executed Paper round trips separately in all reports.
