# FAPI leverage: risk sizing and high-confidence TP gate — 2026-12-02

## Owner intent and boundary

The owner asked that the strategy not have an arbitrary hard-coded leverage ceiling when a proposed trade has strong evidence of reaching take-profit (TP). This document translates "high confidence" into an auditable, conservative gate. It does not interpret confidence as certainty and does not authorize live trading.

## No fixed software leverage cap does not mean unlimited exchange leverage

There is no arbitrary application-level leverage ceiling in the research sizing function. The actual leverage must still be no greater than both the exchange's current market limit and the account-specific limit. Unknown limits block eligibility.

Leverage does not create an edge and does not increase profit on a fixed notional. It reduces initial margin needed for that notional. The notional is sized first from the loss budget and gross-exposure cap; leverage is applied afterward to calculate initial margin. Raising leverage must never increase the risk-sized notional.

## High-confidence TP-before-SL standard

A strategy may only become Paper-eligible when all of the following are true:

1. TP-before-SL probability is calibrated on untouched out-of-sample data; no heuristic signal score may substitute for probability.
2. The supplied probability is its lower 95% confidence bound, not a point estimate.
3. At least 100 independent out-of-sample trade outcomes have been recorded for the specific strategy/market/regime cohort. Overlapping signals must not be counted as independent.
4. Lower confidence bound is at least 70% and at least 10 percentage points above the cost-adjusted break-even TP-first probability.
5. The net expectancy remains positive after entry/exit commissions, spread, expected book-walk slippage, financing/funding/renewal costs, and realistic stop/TP execution assumptions.
6. No look-ahead bias, data leakage, retrospective universe-selection bias or unreported parameter search remains.
7. The actual stop loss, minimum order, account/API permission, margin mode, collateral, liquidation distance, exchange leverage maximum, and server-side stop operation are all verified.

These are proposed research release thresholds, not a claim that the current strategy achieves 70% TP-first probability. Current strategy research has not produced such a validated probability; therefore no current strategy may pass this gate.

## Position sizing math

Let E be verified FAPI collateral equity; r the existing maximum planned loss per entry (0.25%); g the existing maximum gross exposure (20%); S the stop distance in basis points; C the all-in round-trip costs in basis points; T the TP distance in basis points; and p the lower 95% confidence bound for TP before SL.

- Risk budget = E × r.
- Worst-case stop loss rate = (S + C) / 10,000.
- Risk-limited notional = risk budget / worst-case stop loss rate.
- Risk-sized notional = min(risk-limited notional, E × g).
- Net TP = T − C; if this is not positive, reject.
- Net SL = S + C.
- Cost-adjusted break-even probability = net SL / (net TP + net SL).
- Minimum evidence probability = max(70%, break-even probability + 10 percentage points).
- Initial margin = risk-sized notional / requested leverage.

The initial-margin requirement must be covered by verified available collateral plus a 10% reserve. The account's liquidation price must remain at least 100 bps beyond the stop in the adverse direction; any larger venue-specific safety buffer takes precedence. If the exchange minimum order exceeds the risk-sized notional, reject instead of increasing notional or changing risk policy.

## Current user-reported capital feasibility

- About 2 USDT in Tabdeal Spot USDT.
- About 100,000 Toman in Tabdeal Spot IRT.
- The FAPI market directory observed on 2026-12-02 contained 120 active markets and all returned quote asset USDT. The Toman Spot amount is not assumed to be eligible FAPI collateral.
- Using only 2 USDT as a provisional equity illustration, the existing 0.25% entry-loss budget is 0.005 USDT and the 20% gross-exposure cap is 0.4 USDT. These figures are not a verified margin balance or trade authorization.
- FAPI exchangeInfo returned price/quantity precision but did not expose a minimum notional filter in the inspected response. Therefore exchange minimum feasibility is unknown and blocks live trade sizing.

## Current release decision

- Public FAPI market discovery and public books: research only.
- Private FAPI account/balance/fees/leverage/position risk: not queried in this review; values unverified.
- Live FAPI orders, leverage change, Spot-to-FAPI transfers and permission changes: prohibited.
- The existing Spot live-trading mandate and risk policy are not silently rewritten by this research change.
- The separate FAPI Paper engine and its confidence gate may be built and tested, but current strategy eligibility remains blocked until prospective evidence satisfies every gate.

## Test and implementation

src/leveraged-risk-gates.js implements loss-budget-first sizing and the TP-before-SL gate. It has no fixed software leverage ceiling and never enables live execution. tests/leveraged-risk-gates.test.mjs verifies invariance of notional across leverage, confidence calibration requirements, risk caps, account maximum leverage, minimum-order feasibility, collateral buffer and liquidation-distance blocking.
