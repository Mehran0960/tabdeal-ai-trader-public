# Standing live-trading authorization

**Status:** Granted by the account owner  
**Recorded:** 2026-11-29  
**Effective:** Immediately as a standing project authorization  
**Duration:** Remains in force until the owner revokes or replaces it

## Authorization recorded

The owner explicitly authorizes the project to make and execute both **BUY and SELL** decisions on the owner's behalf, without waiting for a separate confirmation for each individual order. The authorization covers continuous monitoring and autonomous order execution whenever a valid opportunity is identified and all project, exchange, data-quality and risk gates pass.

This is standing permission for the automated trading system. It is not an instruction to place an order merely because the system is running, and it does not turn an unvalidated signal into a trade.

## Scope

- **Execution venue:** Tabdeal.
- **Account/market:** Tabdeal Spot only, across both USDT-quoted markets and IRT-quoted markets. Tabdeal IRT is denominated in Iranian Toman; local prices and order notionals must remain in Toman, with no Rial ×10 conversion.
- **Quote-asset scope:** `USDT` and `IRT` (`IRT` means native Toman). The owner has explicitly extended the standing BUY/SELL authorization to IRT Spot markets as well as USDT markets.
- **Sides:** BUY and SELL are both authorized.
- **Order handling:** The engine may select an exchange-supported order type and manage its own orders when necessary for the approved strategy, price protection and recovery. Prefer price-controlled LIMIT orders when feasible; a MARKET order is permissible only when supported by the pair and when book-walk, spread, slippage and fee checks remain within policy.
- **Sizing:** Dynamic, derived from free balances, current holdings/open orders, portfolio exposure, stop distance, approved per-trade risk, fees, spread, slippage, venue filters and liquidity. There is **no project-wide fixed 1.50 USDT per-order ceiling**. That amount is a historical/reference figure only. The legacy BUY script accepts an optional `TABDEAL_ONE_SHOT_QUOTE_AMOUNT` override, but the current GitHub Actions workflow does not expose that input and therefore still uses the 1.50 USDT default. Orders may be smaller or larger when risk sizing and exchange constraints justify it.
- **Capital source:** Existing freely available Spot assets only. The engine may rotate between eligible Spot assets; it may not assume unavailable funds or spend funds reserved by open orders.

## Risk and safety controls that remain mandatory

Standing authorization removes the need for per-order confirmation; it does not remove risk controls. The current project defaults remain:

- Maximum planned loss per entry: **0.25% of portfolio equity**.
- Maximum gross exposure: **20% of portfolio equity**.
- Daily-loss stop: **2% of portfolio equity**.
- Portfolio drawdown stop: **20%**.

The executor must also enforce current exchange trading status and filters, minimum notional/lot/tick sizes, fresh two-sided local order-book data, spread/depth/slippage limits, fee-aware expected edge, idempotent client order IDs, partial-fill handling, open-order reconciliation, and a kill switch. Before the first live IRT order, it must perform a read-only private balance check to confirm the account's actual settlement asset code and available IRT balance, and verify each pair's `quoteOrderQtyMarketAllowed`, order types and lot/tick/min-notional rules. Tested IRT pairs currently report `quoteOrderQtyMarketAllowed=false`, so any MARKET order must use a correctly rounded base-asset quantity rather than quote-order quantity. If an order submission result is uncertain, reconcile by the same client order ID and never blindly retry the POST.

## Explicit exclusions

This authorization does **not** permit:

- Margin, futures, perpetuals, leverage, short-selling, borrowing or loans.
- Deposits, withdrawals, transfers between accounts/wallets, or changing API permissions.
- Using funds outside the existing Tabdeal Spot account or moving assets to another venue.
- Bypassing exchange filters, balance checks, risk limits, source licensing/terms, or uncertainty handling.
- Increasing the risk ceilings above without a separate explicit owner instruction.

## Activation gate — important

The standing authorization is recorded as **granted**, and a per-order owner approval is not required once the autonomous live engine is activated. However, **automatic live execution remains disabled until the project has all activation requirements**: a strategy with prospective after-cost validation and untouched out-of-sample approval; point-in-time market-universe and data-quality controls; verified Tabdeal order-book and execution semantics; a multi-asset portfolio/risk allocator; audited BUY/SELL/partial-fill/recovery paths; and tested kill switches and operational monitoring. For IRT specifically, the account asset code/balance and pair-specific native-Toman order semantics must also be verified read-only.

As of 2026-11-29, the latest five-family out-of-sample tournament had **zero families passing all gates**, and the forward-Paper account had no position or fills. Therefore the correct current action is continued monitoring and validation, not a forced trade. Once the gates pass, this standing authorization is the owner approval; the engine must not ask for routine per-order confirmation.

## Revocation and audit

The owner may revoke or amend this mandate at any time by an explicit instruction. Every live decision must log the mandate version, signal/strategy version, input timestamps, risk calculation, selected symbol/side/order type, requested notional, exchange response, fills, fees and reconciliation result. This document and `config/live-trading-mandate.json` are the canonical project record. No credentials or private account data belong in either file.
