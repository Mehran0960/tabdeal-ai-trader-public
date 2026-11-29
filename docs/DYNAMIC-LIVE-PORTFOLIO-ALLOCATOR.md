# Dynamic live Spot portfolio allocator

**Status:** Implemented as a pure, order-free risk-sizing module. Not deployed and not connected to the exchange executor.

## Responsibility

`src/live-portfolio-allocator.js` ranks only independently qualified Spot BUY candidates and calculates a proposed position size from the current portfolio. It does not submit, cancel or query exchange orders, read secrets, or move funds.

The allocator has no fixed per-order quote-notional ceiling. It derives the maximum quantity from the smallest of:
- the risk budget implied by 0.25% of current portfolio equity and the actual stop distance;
- remaining headroom under the 20% gross-exposure ceiling;
- currently free USDT after reserving the entry fee;
- the exchange maximum quantity, then rounded **down** to the symbol's LOT_SIZE step.

It next enforces MIN_NOTIONAL, MIN_QTY, PRICE_FILTER tick alignment, current spread, book/signal freshness, market status, quote-unit verification, current fee and slippage assumptions, and positive estimated net edge after round-trip costs.

The output includes the ranked candidates, exact proposed quantity, limit price, quote notional, fee reserve, all-in debit, planned stop loss and post-entry exposure. An order below the exchange minimum is rejected; the allocator never increases quantity to make a trade fit.

## Mandatory independent evidence

Each candidate must explicitly provide positive evidence for:
- strategy qualification after out-of-sample and forward-Paper validation;
- fresh signal and usable local market data;
- point-in-time market-universe reconstruction;
- Tabdeal Spot trading status and verified market filters;
- USDT quote-unit semantics and two-sided local order book;
- verified order-book sequence/snapshot semantics;
- data-source rights and provenance.

Missing or false flags reject the candidate. A watchlist candidate or indicator event alone is not sufficient.

## Portfolio and emergency controls

Current defaults match the standing owner mandate: 0.25% maximum planned loss per entry, 20% maximum gross exposure, 2% daily-loss stop, 20% drawdown stop, one open position during the initial deployment phase, and no new entry while unresolved exchange orders exist.

The allocator requires a fresh account-balance snapshot and honors the project standing BUY authorization without a routine per-order confirmation. However, the global `automaticLiveTradingEnabled` flag must also be true. It is currently false because no strategy passed the latest OOS/FDR/risk gates. When false, the allocator refuses live readiness even if the owner authorization is granted.

## Promotion boundary

The module is a deterministic calculation layer only. It is not yet wired into the Worker, live exchange executor, or a portfolio state machine. Before any activation it still needs:
- prospective after-cost performance qualification on point-in-time local Tabdeal data;
- multi-asset portfolio state, rotation sequencing and per-symbol open-order reconciliation;
- tested partial fills, cancellation/replacement rules, stop/target protection and restart recovery;
- the verified current account fee tier, fresh balances and live venue filters;
- independent monitoring, alerting, kill switch and failure recovery.

A plan that passes the sizing checks is not a forecast or guarantee of profit. The correct result remains no trade when any gate fails.


## Standing authorization in the execution client

The Tabdeal execution client now receives the canonical `authorization` object from `config/live-trading-mandate.json` as `ownerAuthorization`. A new BUY requires `status: "granted"`, the `BUY` scope and `perOrderConfirmationRequired: false`; an OCO Spot exit requires the `SELL` scope. Cancellation uses the same standing mandate because it manages an already authorized order and is risk-reducing. No per-order confirmation boolean is used.

This does **not** make live execution active. The client also requires its separate `liveTradingEnabled: true`, `killSwitch: false`, a passing portfolio risk plan, a per-order notional ceiling calculated by the dynamic allocator, and current symbol allowlisting. Defaults remain live-disabled and kill-switched. The current strategy-qualification flag in the canonical mandate remains false.
