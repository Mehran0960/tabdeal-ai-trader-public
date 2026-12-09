# Standing live-trading authorization

**Status:** Granted; product-scope amendment confirmed by the owner on 2026-12-09  
**Venue:** Tabdeal only  
**Duration:** Remains in force until the owner revokes or replaces it

## Authorization and scope

The owner authorizes autonomous BUY and SELL decisions without routine per-order confirmation, whenever the relevant product is supported by both Tabdeal's official API and the owner's account, and every product-specific readiness, data-quality and risk gate passes.

Authorized discovery and eventual execution scope:

- **Spot:** all active Spot symbols supported by the account, including USDT markets and IRT markets. IRT is denominated in Iranian Toman; never apply a Rial ×10 conversion to Toman-native prices or notionals.
- **Special Margin / Professional Leverage:** all active symbols genuinely supported by both the product API and the account, after all dedicated collateral, leverage, funding, liquidation and order-lifecycle gates pass.
- **Other Tabdeal product families:** included in market discovery and may be added to execution only after official API support, account entitlement, a dedicated adapter and a dedicated risk/cost model are verified.
- **Universe:** dynamic discovery across all active supported symbols; no arbitrary static shortlist. Discovering a market does not itself make it trade-eligible.
- **Venue boundary:** other exchanges may supply public research data only. This mandate does not authorize execution on another exchange.
- **Directions:** BUY and SELL are authorized. Product-native directions such as opening a short position remain blocked until that product's account permission, mechanics and dedicated risk controls are independently verified.

## Capital, order handling and sizing

Use only freely available balances/collateral already present in the relevant Tabdeal product wallet. Do not assume unavailable funds, spend collateral reserved by open orders, or transfer funds between wallets/accounts without a separate explicit instruction.

Sizing is dynamic and based on verified equity, current positions and orders, stop distance, liquidity, exchange filters, fees, slippage and (where applicable) funding and liquidation risk. Prefer price-controlled LIMIT orders. MARKET orders are permissible only when supported and when fresh book-walk, spread, depth, slippage and fee checks pass. An uncertain order submission must be reconciled by its client order ID; never blindly retry a POST.

## Mandatory risk limits

These existing project-wide limits remain unchanged:

- Maximum planned loss per entry: **0.25% of portfolio equity**.
- Maximum gross exposure: **20% of portfolio equity**.
- Daily-loss stop: **2% of portfolio equity**.
- Portfolio drawdown stop: **20%**.

For Special Margin / leveraged products, additional controls apply:

- Leverage must never increase the risk-sized notional; requested leverage cannot exceed the current exchange and account limits.
- All-in entry/exit fees and funding costs must be verified before eligibility.
- Available collateral must cover initial margin plus at least a **10% reserve**.
- Liquidation price must remain at least **100 bps beyond the stop** in the adverse direction.
- The lower 95% confidence bound for calibrated TP-before-SL probability must be at least **70%** and at least **10 percentage points above cost-adjusted break-even**.
- At least **100 independent untouched out-of-sample outcomes** are required for the relevant strategy/market/regime cohort. This is a minimum evidence gate, not a guarantee of profitability.
- Exchange minimums, margin tiers, stop/TP server-side semantics, partial fills, cancel/reconcile behavior and emergency halt must all be verified.

## Explicit exclusions

This mandate does not authorize:

- Deposits, withdrawals, or transfers between product wallets/accounts.
- API permission changes or bypassing exchange/account restrictions.
- Execution on external venues.
- Borrowing outside the exchange's documented mechanics for an authorized product.
- Trading unsupported or unverified product types, symbols, directions, collateral or order types.
- Treating model scores as calibrated probabilities or Paper fills as real exchange fills.

## Activation gate — not currently live

The standing authorization removes routine per-order prompts **only after the autonomous engine is separately activated**. It does not activate the engine now.

**Automatic live execution remains disabled.** The current FAPI audit historically showed zero available USDT collateral despite positive wallet/margin balances; that anomaly must be freshly rechecked and resolved. No strategy has yet passed the required prospective after-cost and untouched out-of-sample gates. The system must remain WAIT / NO TRADE until the relevant product's account entitlement, available collateral, costs, minimums, execution semantics, risk controls, data freshness, Paper lifecycle and strategy qualification all pass.

No order, invalid test order, leverage mutation or wallet transfer may be used to probe permissions or bypass these gates.

## Revocation and audit

The owner may revoke or amend this mandate at any time. Every live decision must log the mandate version, product, strategy version, input timestamps, risk calculation, selected symbol/direction/order type, notional, exchange response, fills, fees/funding and reconciliation result. Never commit credentials, secrets, cookies, account balances or private account payloads to Git.
