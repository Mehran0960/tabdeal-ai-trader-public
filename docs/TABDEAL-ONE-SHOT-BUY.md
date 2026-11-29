# Tabdeal one-shot Spot BUY — legacy BTCUSDT helper

This is a legacy, single-order BTCUSDT Spot BUY utility. It is not the autonomous multi-asset trading engine and does not establish that the current strategy is qualified for live trading.

## Current implementation and sizing

- Venue/account: Tabdeal Spot only.
- Pair/side: `BTCUSDT` BUY only.
- The script accepts an optional `TABDEAL_ONE_SHOT_QUOTE_AMOUNT` environment variable. If it is not supplied, the default is `1.50000000 USDT`.
- **The current GitHub Actions workflow does not expose a quote-budget input**, so its normal workflow-dispatch path still uses the 1.50 USDT default. The script's environment override is not yet wired to a workflow input.
- 1.50 USDT is not the project-wide sizing policy or a target to spend on every signal. The future portfolio engine must derive each order dynamically from free balances, holdings, open orders, stop distance, exposure and loss budgets, fees, spread, depth, slippage and exchange filters.
- The current runner checks free USDT, account Maker/Taker commissions, order-book depth/spread, exchange minimum notional, LOT_SIZE, PRICE_FILTER and all-in debit. LIMIT quantity is rounded down; it is never rounded up to force an order through.
- Any real exchange restriction, insufficient free balance/fee reserve, minimum notional, lot/tick constraint, invalid quote budget, stale/illiquid/crossed book or conflicting open order may block an order.

## Safety and recovery

- The runner verifies Spot account permissions, current symbol rules, live balances, commissions and open orders before submission.
- Each workflow run uses a unique client order ID and a permanent execution lock derived from the GitHub Actions run ID.
- The runner sends at most one order POST. A 4xx rejection is not retried. A timeout/network error/5xx is reconciled once using the same client order ID; an unresolved outcome halts without resending the POST.
- This legacy workflow still requires a manual per-run confirmation. That is a property of this one-shot utility, not the standing authorization for the future autonomous engine.
- Credentials remain in GitHub Actions secrets only.

## Strategy status

As of 2026-11-29, none of the five tested long-only Spot strategy families passed the complete out-of-sample, false-discovery and risk gates. The forward-Paper ledger had no live-equivalent fills. This helper must not be used to manufacture trades when no qualified strategy signal exists. See [the standing mandate](STANDING-LIVE-TRADING-MANDATE.md) and [the operating plan](OPERATING-PLAN.md).
