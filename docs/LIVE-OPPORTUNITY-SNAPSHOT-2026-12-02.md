# Live Opportunity and Readiness Snapshot — 2026-12-02

**Evidence window:** 2026-12-02 15:30:11–15:32:23 UTC  
**Production Worker:** `tabdeal-mvp-shadow`, version 86, 100% traffic  
**Scope:** Read-only production endpoints; no D1 writes or account/order actions were performed for this review.

## Decision

**Current decision: WAIT. No market is eligible for a new Paper entry, and live execution remains blocked.**

The production opportunity endpoint returned one ranked candidate, but it failed its own execution and strategy gates. A ranked candidate is not an executable opportunity, and the rank score is not a calibrated probability of profit.

## Opportunity scan

At 15:30:11 UTC, the engine evaluated 8 local markets: 6 USDT-quoted markets and 2 IRT-quoted markets (IRT is native Toman).

| Measure | Observed value |
|---|---:|
| Evaluated markets | 8 |
| Ranked candidates | 1 |
| Paper-eligible candidates | 0 |
| Live-eligible candidates | 0 |
| Markets with 1m / 5m / 15m history ready | 8 / 8 |
| Markets with 1h history ready | 1 / 8 |
| Markets with 4h / 1d history ready | 0 / 8 |

Regime summary: 2 markets trending down, 2 ranging, and 4 transitioning. No market was classified as trending up. Higher-timeframe confirmation was unavailable or not applicable for nearly all evaluated markets.

### Highest-ranked candidate: ETHIRT

| Field | Observation |
|---|---:|
| Strategy family | `volatility_expansion` |
| Signal timeframe | 5m |
| Signal context | Transitioning regime, upward direction, high volatility |
| ADX(14) | 19.52 |
| ATR expansion ratio | 1.64 |
| Observed move | +60.79 bps |
| Estimated round-trip friction | 128.35 bps |
| Move less estimated costs | -67.57 bps |
| Observed spread | 33.35 bps |
| Book status | Not ready |
| Paper eligibility | No |
| Strategy qualification | No |
| Live eligibility | No |
| Calibrated success probability | Unavailable (null) |

**Rejection reasons:** the spread exceeded the execution limit; the estimated round-trip friction was larger than the observed move; the strategy family has not passed out-of-sample qualification. The book's snapshot/delta recovery semantics and the durable live-order lifecycle are also not verified.

The score of 47.02 is a heuristic research-priority score only. It must not be interpreted as a 47% success probability. The estimated entry and exit slippage fields were zero in this snapshot; therefore the friction estimate is not proof of actual future execution cost and may be optimistic.

No BUY/SELL order was sent, no Paper entry was opened for this candidate, and no funds were moved.

## Paper portfolio — authoritative dual-market ledger

The read-only portfolio endpoint at 15:32:23 UTC reported:

| Field | Value |
|---|---:|
| Portfolio | `tabdeal-dual-market-paper-v1` |
| Capital type | Virtual simulation only |
| Virtual starting cash | 100 USDT + 30,000,000 Toman |
| Remaining virtual cash | 100 USDT + 29,842,666.43 Toman |
| Realized Paper PnL | -0.52640149 USDT-equivalent |
| Unrealized Paper PnL | 0 |
| Maximum drawdown | 1.295% |
| Daily loss | 0.867% |
| Completed Paper trades | 1 |
| Wins / losses | 0 / 1 |
| Open positions | 0 |
| Halted | No |

The single completed virtual trade was a BTCIRT Paper BUY followed by a stop-loss exit. Its PnL is simulated, not a live account loss or a real exchange fill.

The virtual seed and balances above are **not actual Tabdeal balances**. The portfolio endpoint explicitly reported `actualExchangeBalancesRead: false`; its FX-equivalent figures use a synthetic matched-pair bridge for reporting and must not be treated as tradable arbitrage or withdrawable capital.

Legacy USDT and IRT ledgers remain monitor-only and are not added to the authoritative dual-market portfolio.

## Readiness gates

The production readiness endpoint returned `overallStatus: blocked`, mode `shadow_paper_only`, and decision `WAIT`.

Passed:
- Persistent USDT Paper state is available.
- Independent IRT/Toman Paper lifecycle is verified.
- The authoritative dual-market Paper ledger is fresh and correctly quote-unit-separated.

Blocked:
1. **Strategy qualification:** the latest six-family, 18-hypothesis tournament qualified zero strategies.
2. **Local slow-trend history:** 20 local 4h candles were present, but only 4 were consecutive; the current slow-trend gate requires 1,200 fresh contiguous local 4h bars.
3. **Order-book execution semantics:** snapshot/delta synchronization and reconnect/recovery behavior are not execution-grade.
4. **Durable order lifecycle:** submit acknowledgement, partial-fill handling, cancel/replace, uncertain POST reconciliation, idempotency, and restart recovery have not been verified end to end.
5. **Account allocation:** fresh, verified free USDT/IRT balances are not yet attached to the opportunity allocator.

The endpoint explicitly reports:
- `automaticLiveTradingEnabled: false`
- `exchangeOrdersAllowed: false`
- `accountApiWritesAllowed: false`
- `transfersAllowed: false`
- `requiresSeparateReviewedRelease: true`

## Market-universe collection

The latest completed collector evidence at 15:01:05 UTC found 501 eligible Tabdeal Spot USDT markets and fetched 501/501 order books. Fifty-seven passed the initial local book screen and all 57 received recent-trade checks; zero new symbols passed all freshness/activity gates. The runtime correctly kept its six-symbol core watchlist rather than weakening filters.

Worker v86 includes the dynamic-watchlist cache-bypass fix. Its first observed scheduled invocation completed with outcome `ok`; the dynamic result remained zero additional symbols. This indicates a data-quality/market-activity outcome, not a reason to synthesize candidates.

## Research and promotion boundary

The latest historical tournament (run `46867440143`, generated 2026-12-02 11:04:11 UTC) evaluated six strategy families under three cost scenarios, for 18 cases. All six families lost in the base-cost out-of-sample results; the best (least negative) was dual momentum plus cash filter at -8.64%, with 16.45% maximum drawdown. Its false-discovery adjusted q-value was 0.99937 against a maximum permitted value of 0.05. It is not a qualified strategy.

Historical tournament candles were Binance Spot research data, not Tabdeal fills. Forward markouts are future price observations after modeled friction, not exchange fills, independent trials, or realized PnL.

## Next implementation order

1. Preserve `WAIT`, Paper-only execution, market freshness checks, spread limits, and the existing risk ceilings.
2. Continue point-in-time local market capture; promote a newly discovered symbol only after local trade activity, book quality, and exact Tabdeal market rules pass.
3. Complete and test order-book snapshot/delta sequencing, reconnect, gap detection, crossed-book rejection, and recovery.
4. Validate one pre-registered strategy prospectively with account-specific fees, local book-walk costs, slippage/latency reserves, enough independent samples, and untouched OOS evidence.
5. Complete read-only free-balance and per-symbol order-rule verification, then build durable submit/fill/cancel/reconcile/restart state handling with idempotent client order IDs and kill-switch coverage.
6. Only after every gate passes, request a separate reviewed live release. The standing BUY/SELL mandate does not override these activation gates.

## Evidence endpoints

- `GET /market-data/opportunities`
- `GET /market-data/readiness`
- `GET /market-data/portfolio`

These endpoints are read-only/Paper status surfaces. Recheck their current timestamps and contents before any future release decision.

## Safety record

This snapshot was produced from read-only production endpoints and public GitHub documentation. No secrets were read, no account balances were queried, no D1 rows were written, no code or Worker configuration was changed, no exchange orders were sent or cancelled, and no funds were transferred.
