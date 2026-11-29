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

## Dynamic market Paper canary — 2026-11-29

The Worker source now includes a fail-closed consumer for the dynamic Tabdeal local-liquidity and actual-trade watchlist. It can add at most two additional Spot USDT symbols to the existing six-symbol Paper list. The consumer requires a fresh, unexpired schema-v2 Tabdeal feed, current per-symbol activity/book gates, and explicit research-only safety flags. It uses a five-minute cache with a 15-minute maximum stale-cache fallback and batches concurrent polling in groups of six. Any currently held Paper position in a dynamic symbol is prioritized in the two-symbol extra allowance, so dropping out of the discovery feed does not strand a Paper position without fresh exit monitoring.

The latest actual collector run selected only SUIUSDT from 60 book-qualified candidates (8 local trades in the last five minutes, 389.18 USDT turnover, 12.30 bps spread, ~62,070 USDT two-sided top-five depth). A selected watchlist symbol is not automatically a BUY signal; local candles, strategy indicators, Paper validation and current local-book execution diagnostics remain mandatory.

**Deployment status:** source-level canary only; it is not deployed to Cloudflare yet. The active production Worker still uses the six-symbol static watchlist. Live trading remains disabled and no real order is submitted by this canary.
