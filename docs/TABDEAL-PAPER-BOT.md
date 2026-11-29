# Tabdeal forward Paper bot

Last reviewed: 2026-11-28

## Purpose and boundary

This module adds a persistent, single-position, multi-asset forward-Paper portfolio on top of the existing Tabdeal-local one-minute capture and signal monitor. It is an experiment for validating the operational decision/entry/exit loop against fresh Tabdeal Spot books. It is not a live executor, an account manager, or evidence that the strategy is profitable.

- Venue and instruments: Tabdeal Spot USDT markets only; current observation list is BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT, PAXGUSDT and DOGEUSDT.
- Signal input: the existing closed local 1-minute candle engine `ema9-21-50-rsi14-macd-5m-v1`; no external USD quote is used as an execution price.
- Virtual starting capital: 100 USDT. This is a simulation parameter, not the user's exchange balance and not a recommendation to deposit 100 USDT.
- Positioning: at most one open virtual position, long-only, no leverage, no margin, no short selling.
- Fills: walk the current local Tabdeal order book; require full fill within the configured slippage cap. No exchange order is created.
- Persistence: D1 stores one portfolio state row and an idempotent event ledger. A per-portfolio lease prevents overlapping cron ticks from opening duplicate positions.
- Read-only dashboard: `GET /market-data/paper-bot`.

## Registered risk and execution assumptions

| Control | Setting |
|---|---:|
| Risk budget per entry | 0.25% of virtual equity |
| Maximum exposure | 20% of virtual equity |
| Daily-loss kill switch | 2% |
| Maximum peak-to-trough drawdown | 20% |
| Modeled fee | 40 bps per side |
| Latency buffer | 5 bps per side |
| Maximum book-walk slippage | 25 bps |
| Maximum spread | 30 bps |
| Minimum depth | 1,000 USDT on each side inside 0.25% of mid |
| Maximum book age | 8 seconds |
| Maximum signal age | 120 seconds |
| Stop loss | 2 × ATR(14) below simulated entry |
| TP1 | 1R; sell 40% of acquired base asset |
| TP2 | 2R; sell 30% of acquired base asset |
| TP3 | 3R; sell the remaining 30% |
| Stop-limit protection buffer | 50 bps below stop trigger for live OCO planning; not an execution guarantee |
| Ambiguous stop and target in same 1m candle | stop is assumed first |

The fee and latency values are conservative simulation assumptions until the user's actual account fee tier and execution outcomes are independently audited. They are not represented as the user's actual fees.

## Lifecycle

1. Every minute, the Worker completes the per-symbol public trade poll and updates the local candle/signal records.
2. One portfolio tick reads the latest signal/candle per watchlist symbol. It only requests fresh exchange metadata and local depth for a qualified candidate or the currently held symbol.
3. It rejects stale/incomplete signals, invalid or inactive Spot markets, stale/crossed/wide books, insufficient two-sided depth, invalid lot filters, insufficient cash, or an order-book walk that cannot fill the full virtual quantity.
4. It ranks simultaneous candidates deterministically and opens no more than one virtual position.
5. For an open position, it checks the stop, risk limits and trend-alignment exit conditions before take-profit targets. If the stop and one or more targets appear inside the same 1m candle, the simulator assumes the stop came first.
6. TP1/TP2/TP3 are separate partial SELL exits. The Paper bot credits quote proceeds to its USDT cash balance after modeled fees, allocates entry cost proportionally to the amount sold, and retains only the unsold base quantity and its remaining cost basis.
7. A take-profit limit is not marked filled just because the candle high crossed the target. The current Tabdeal bid book must contain enough executable bids at or above the target after the modeled latency buffer. Shared bid depth is consumed once across targets, highest target first; partial fills remain open for later ticks.
8. A full stop/trend/risk exit must be completely fillable under the registered book/slippage limits; otherwise the position remains open and reports `EXIT_PENDING`.
9. It stores portfolio state and virtual fill events in the same D1 batch. Event IDs are stable across retries.

## Safety contract

The module imports only the existing risk calculator, paper order-book simulator and pure Spot take-profit ladder planner. It has no API-key or secret inputs, no authenticated account requests, and no exchange-order POST path. The Worker endpoint is GET-only and reports `liveTradingEnabled=false`, `exchangeOrdersCreated=0`, and `fundsMoved=false`.

## How TP proceeds become USDT

For a `BTCUSDT` position, every take-profit tranche is a **Spot SELL BTCUSDT** order: the bot sells the tranche's BTC quantity and the resulting quote proceeds are credited as USDT, less the actual exchange commission. It does not convert by a separate wallet-transfer operation. The paper ledger records `quoteNotional`, modeled fee, net USDT cash proceeds, realized P&L and remaining BTC quantity separately.

The official Tabdeal Spot API documents both ordinary SELL orders and OCO SELL orders. A live OCO pairs one target-price LIMIT SELL with one STOP_LOSS_LIMIT SELL for the same quantity; execution of one child order cancels the other. The intended live ladder is therefore three independent OCO SELL lists over 40%, 30% and 30% of the bought base asset, each with its own stop protection. The pure planner emits tranche quantities and prices, while the existing API adapter can build an individual OCO request; batch placement, reconciliation and restart-safe order management are **not yet enabled**.

Each OCO tranche must independently satisfy Tabdeal's quantity, step-size, tick-size and minimum-notional filters for both child orders. With a 1 USDT minimum order, a 1.05 USDT position cannot be split into three valid tranches: the smallest 30% tranche is far below the minimum. The bot must reject a three-target entry at that size or use a separately approved single-target profile; it must never pretend that three small orders can be placed. A stop-limit order also cannot guarantee a fill through a fast price gap.

Do not connect this module to the live Spot execution adapter or change these invariants as part of Paper validation. A historical strategy candidate passing its research gates and a forward-Paper bot operating correctly are separate acceptance tests; neither guarantees positive future returns.

## Current limitations and promotion rule

The latest registered strategy tournament documented in the operating plan has not produced a family passing every historical cost, out-of-sample, benchmark, drawdown and multiple-testing gate. The forward-Paper portfolio is therefore an operational validation stage, not promotion to live trading. It must accumulate a meaningful sample of completed entries and exits across all three targets and stop exits, then be evaluated net of actual fees, modeled slippage, missed fills, stale-data blocks, drawdown, and benchmark returns. Do not loosen filters to force more trades.

The Paper portfolio uses a 100 USDT virtual starting balance, not the user's real exchange balance. The current 40/30/30 split is an engineering test profile, not a proven optimal exit strategy or a promise of future returns.
## Quiet-market continuity and stale-trade handling (2026-11-29)

A successful public Trades poll may return a non-empty page containing only already-seen trade IDs. In that case the latest actual trade may be old even though the poll itself is healthy. Worker v26 now invokes the bounded quiet-minute reconciler in this branch as well as the empty-page and new-trade branches.

The reconciler may add a zero-volume no_trade candle only when consecutive polls are no more than 90 seconds apart, the continuity epoch is unchanged, and the previous minute is a closed complete or no_trade candle with a valid positive close. It never fabricates a new actual trade or changes the stored last-actual-trade timestamp. It refuses to bridge longer outages or epoch conflicts.

**Paper eligibility remains strict:** a recently polled but inactive market can now have continuous candle coverage and still be blocked by the independent last-actual-trade, trade-count, coverage-ratio, trend, order-book, and risk gates. A no_trade candle is data continuity, not a buy signal.

## Post-v26 runtime verification (2026-11-29 10:42 UTC)

Worker v26's scheduled execution was confirmed at 10:38 and 10:39 UTC. The bounded no-trade repair added fresh zero-volume candles when a contiguous prior-minute anchor existed. A one-time recent-trade backfill then restored 240 closed, minute-contiguous bars on SOLUSDT, XRPUSDT, PAXGUSDT, DOGEUSDT, and SUIUSDT. Each window has one continuity epoch and zero minute gaps.

BTCUSDT and ETHUSDT still show 227/240 bars and 10/8 gaps in the latest rolling window. Paper remains blocked for them; a new contiguous window must form without relaxing the 240-bar requirement. PAXG, DOGE, SUI and any other low-activity assets may also remain blocked by actual-trade freshness or trade-density gates even after candle coverage is restored.

## 2026-11-29 — Worker v27: recover delayed five-minute evaluations

- Paper capture retries after each successful one-minute poll, selects only the most recent five-minute boundary candle after it is closed, and rejects it if more than 120 seconds have elapsed since close.
- The 240-candle analysis window ends at the selected evaluation candle, preventing future-bar leakage. Duplicate evaluation protection remains active.
- The Paper portfolio is invoked when a new evaluation is stored, so a fresh eligible signal does not wait for the next five-minute scheduled tick.
- No live execution was enabled; exchange-order count remains zero by design.


## Worker v28 — verified terminal no-trade candles

- A terminal one-minute `no_trade` candle is now accepted as valid data only if it was created by a successful contiguous poll or complete recent-trade reconstruction. All other quality gates remain unchanged: 240 contiguous bars, same continuity epoch, poll freshness, last actual trade age under five minutes, at least 10 trades/60m, at least 3 trades/15m, and no-trade ratios at or below 75% for both windows.
- Added a regression test confirming a complete window with a verified terminal no-trade candle is usable when the rolling activity and freshness checks pass.
- Worker v28 is active at 100%; CI passed. This does not enable exchange execution.


## Worker v29 — adaptive recovery window

- For routine poll gaps up to one hour, recent-trade reconstruction now tries 60 minutes first and falls back to 240 if the shorter window is not complete.
- New continuity epochs and longer/invalid gaps remain 240-minute-first.
- D1 read savings are targeted at the backfill reconciliation query; signal logic, activity thresholds, risk, and live-trading status are unchanged. CI passed and v29 is live at 100%.


## Delayed forward-Markout observations (2026-11-29)

- The first real-trade closed minute after a 5m, 15m or 60m target may arrive later in a quiet market. The collector now allows up to 15 minutes of observation delay while preserving the exact elapsed time from the virtual entry.
- Observations more than three minutes beyond the target are classified separately in diagnostics: they do not enter the strict-horizon averages or win counts. Their delayed averages and counts remain visible.
- Carry-forward `no_trade` candles are still never used as exit prices. No missing price is fabricated, and an observation later than the 15-minute cap remains unresolved.
- The pending-observation window is 80 minutes so a delayed 60m markout can be captured without allowing a new candidate to overlap an unresolved observation.

## First recovered signal-level Markouts — 2026-11-29

Two historical signal-level references were pending because the first real-trade minute after their 5m/15m targets arrived later than the previous 3-minute allowance. The resolver now accepts up to 15 minutes after each target, records exact elapsed time, and separates observations more than three minutes late from strict-horizon averages. Zero-trade carry-forward candles are still never used as exit prices.

| Signal reference | 5m net, fee 10 bps/side | 15m net, fee 10 bps/side | 60m net, fee 10 bps/side |
|---|---:|---:|---:|
| BTCUSDT, 2026-11-27 18:38 UTC | −48.15 bps (11.96m actual) | −35.16 bps (19.96m actual) | −31.80 bps (60.96m actual) |
| XRPUSDT, 2026-11-27 19:39 UTC | −71.19 bps (10.96m actual) | −76.10 bps (19.96m actual) | −79.24 bps (71.96m actual) |

All figures use the stored signal-time entry reference, the first observed real-trade close within the 15-minute delay cap, half the measured entry spread plus a 5 bps latency buffer on exit, and 10 bps fee per side. The two 5m and two 15m observations are delayed and excluded from strict-horizon averages; the 60m BTC observation is timely under the +3m tolerance, while XRP is delayed. These are six synthetic evaluation marks, not real exchange fills or portfolio trades.

This sample is only two entries and is not sufficient to estimate a win rate or a durable edge. Both references were negative after the base assumed fees. The persistent virtual portfolio still has 100 USDT cash, no position, and zero fills/events. Live trading remains disabled.


## Stop execution and open-position monitoring hardening — 2026-11-29

- An open Paper position is now re-evaluated on every one-minute Worker invocation. Flat-state candidate entries and strategy evaluations remain on the existing five-minute cadence.
- A stop can be triggered by either a fresh quality-valid candle low or the fresh executable best bid after the modeled latency buffer. This prevents a quiet/no-trade candle from masking a crossed sell-side stop.
- If signal/indicator data is stale or degraded, that must not suppress a safety stop check using a fresh book. Trend exits and candle-high take-profit fills still require fresh, quality-valid analysis; TP fills still require executable bids.
- New entries are rejected when the modeled executable best bid, after latency buffer, is already at or below the proposed post-fill stop.
- Stop exits are fill-tested against current actual bid depth, with the existing maximum-slippage, quantity and market-notional checks. If full liquidation cannot be modeled, the position remains `EXIT_PENDING`; the simulator does not fabricate a fill.
- These changes affect Paper only. Live trading remains disabled and no exchange orders are created.


## First end-to-end live Paper position cycle — 2026-11-29 11:45–11:55 UTC

A fresh BTCUSDT MTF-momentum signal passed the data-quality and public order-book entry gates. The forward Paper portfolio bought 0.000338 BTC at a modeled average 59,145.107775 USDT, with 19.99104643 USDT notional and 0.07996419 USDT entry fee. The position carried a 59,062.66 USDT model stop.

At 11:55:08 UTC, after Worker v31 deployment, the fresh executable Bid (after latency buffer) crossed the stop while the low-trade closed candle itself had not reliably reflected that move. The minute-level Paper manager sold the full 0.000338 BTC at modeled average 58,951.859325 USDT, 19.92572845 USDT notional, and 0.07970291 USDT exit fee. Realized Paper PnL was **−0.22498508 USDT**; virtual cash returned to **99.77501492 USDT**. The portfolio now has no open position and two ledger events (BUY and stop-loss SELL).

This verifies one full forward Paper lifecycle including market-book execution estimates, stop trigger, exit fill accounting and persisted PnL. It is not a real exchange trade or evidence of durable strategy profitability; it is one losing sample. Both event records explicitly say PAPER_ONLY_LOCAL_TABDEAL_ORDERBOOK and exchangeOrderCreated=false. No actual exchange order or funds movement occurred.


## Confirmed-fee target-ladder feasibility gate — 2026-11-29

- The signed, read-only Tabdeal account audit confirmed Maker and Taker fees of 40 bps per side. The Paper entry planner now requires the weighted gross proceeds across its three target tranches to cover 80 bps round-trip fees, a separate 5 bps target-exit latency buffer, and at least 20 bps net cushion.
- Candidates whose current ATR-based target ladder cannot clear this arithmetic floor are rejected before a virtual position is opened. Rejection diagnostics record the modeled gross target return, round-trip fee, exit buffer and net result.
- This is only a necessary economic feasibility check: it does not prove positive expectancy, fill probability or durable returns. Live trading remains disabled.


## Confirmed-fee Paper entry economics — v32 — 2026-11-29

The v32 entry planner checks the whole three-tranche take-profit ladder using the fill quantity and tick-rounded target prices. It refuses to open a virtual position unless weighted target proceeds exceed:
- 80 bps round-trip account fees (40 bps Maker/Taker per side),
- 5 bps additional exit-latency margin,
- 20 bps minimum weighted net cushion after those costs.

The rule is a necessary cost-feasibility test, not a prediction of realized returns or fill probability. It cannot replace prospective Paper performance, OOS testing or realistic execution validation. The 470-test CI suite passed; v32 was deployed at 100% with live trading still disabled.
