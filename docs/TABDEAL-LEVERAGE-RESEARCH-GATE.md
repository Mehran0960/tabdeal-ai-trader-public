# Tabdeal leverage research gate

## Owner statement and current authorization

On 2026-12-02 the account owner stated willingness to accept leverage risk because achieving real project profit is important. This is permission to investigate leveraged products; it does **not** by itself amend the existing signed-off project mandate.

The canonical mandate remains Spot-only and explicitly excludes Futures, Margin, Perpetuals, leverage, shorting, borrowing, loans, transfers and withdrawals. No leveraged account, product, endpoint, API permission or order path is enabled by this note.

## Product distinction

The official Tabdeal Python SDK exposes a separate `Future` client alongside the `Spot` client. Its Futures implementation includes separate leverage settings, positions, position-risk, forced-order and transfer methods:
- https://github.com/Tabdeal-Exchange/tabdeal-python/blob/master/README.md
- https://github.com/Tabdeal-Exchange/tabdeal-python/blob/master/tabdeal/future.py

The official SDK also exposes a separate Isolated Margin client. Its API includes Spot-to-margin and margin-to-Spot transfers, borrowing quantities, loan/repay details, interest history and forced-liquidation records:
- https://github.com/Tabdeal-Exchange/tabdeal-python/blob/master/tabdeal/isolated_margin.py

These are materially different products and risk engines. Do not treat either as an optional switch on the existing Spot executor.

## Why leverage is blocked now

The initial official Tabdeal OHLCV research screen tested 45 historical strategy/cost cases across five synchronized groups and produced zero qualified candidates. The best base-cost historical case still lost 16.82%; all other group winners lost more. Multiplying an unprofitable or unvalidated edge by leverage increases loss and liquidation risk; it does not create positive expectancy.

## Minimum evidence required before even a paper-only leveraged simulator

1. Obtain current written product and account eligibility from Tabdeal, including Futures versus Isolated Margin availability for this account.
2. Verify per-symbol maximum leverage and risk tiers, maintenance margin, initial margin, mark/index price, liquidation calculation, liquidation fees, funding/interest rates, funding intervals, auto-deleveraging and insurance/close-out rules.
3. Establish whether isolated margin borrowing, interest accrual, collateral transfers and forced liquidation are supported for the specific IRT/USDT symbols intended.
4. Verify all exchange order and position semantics, minimum quantities, tick sizes, reduce-only/close-position behavior and uncertain-submit recovery.
5. Build an independent, unit-tested liquidation/margin simulator that uses historical mark/index prices and actual funding/interest events. OHLCV last price alone is not sufficient to validate liquidation behavior.
6. Obtain strategy evidence with positive net expectancy after fees, slippage, funding/interest and liquidation costs; require untouched OOS and prospective forward-Paper validation.
7. Only then consider a separate written authorization with an exact product, symbols, isolated/cross mode, leverage ceiling, max loss per trade, maximum portfolio loss, daily stop, liquidation buffer, collateral cap and emergency controls.

## API-key security gate

Tabdeal support stated that all active API keys have access to all API features and that there is no IP restriction. Confirm in writing whether withdrawal and transfer permissions can be disabled, whether read-only and trade-only keys can be separated, and whether IP allowlisting is truly unavailable. Until that is clear, keep this project's data collection public-only and do not use exchange secrets.

No leverage or margin activity was executed as part of this research.
