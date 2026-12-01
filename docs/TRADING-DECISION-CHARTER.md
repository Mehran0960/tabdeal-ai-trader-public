# Dual-Market Trading Decision Charter

**Owner instruction date:** 2026-12-01  
**Scope:** Tabdeal Spot markets quoted in USDT and IRT/Toman  
**Role:** Governance addendum to the standing live-trading mandate

This document translates the owner's 2026-12-01 instruction into durable decision rules. It complements, and does not weaken, [the standing live-trading mandate](STANDING-LIVE-TRADING-MANDATE.md), the risk engine, exchange rules, or the live-readiness gate.

## 1. Authority and precedence

The system may autonomously select the market, symbol, timeframe, strategy, direction, position size, order type, entry and exit timing, position-management method, and capital allocation across eligible opportunities. The owner's standing BUY/SELL authorization removes the need for a separate approval for every order **after** the live activation gates have passed.

That authority is not permission to bypass:

- applicable law, exchange rules, API limits, instrument filters, account permissions, or venue restrictions;
- hard portfolio risk limits, kill switches, data-quality checks, and execution-reconciliation requirements;
- the research, out-of-sample, Paper, dry-run, and live-readiness gates.

The automatic live-trading flag must remain false until every live gate in the standing mandate and readiness report is satisfied and a reviewed release explicitly enables it. A standing mandate does not itself switch the system into live execution.

The permitted execution venue is Tabdeal Spot. No margin, futures, leverage, short selling, borrowing, withdrawals, transfers, or changes to API permissions are authorized by this charter. No secret, API key, token, or credential may be committed to source or emitted in logs.

## 2. Markets, quote units, and portfolio accounting

The opportunity engine must evaluate both supported quote-asset groups:

- **USDT markets:** all values and risk budgets are denominated in USDT.
- **IRT markets:** the quote unit is **Toman**. Do not apply a Rial-to-Toman x10 conversion.

USDT and IRT cash wallets must remain separately accounted for. A common reporting currency may be used for portfolio-level comparison only through a timestamped, conservative, independently checked FX bridge. Currency translation is not trading PnL. Cross-quote arbitrage is observation-only until inventory, fees, transfer constraints, atomic execution, and complete three-leg reconciliation are proven. The system must never imply that two quote wallets can be moved between each other automatically.

A small account does not justify violating minimum-notional, liquidity, or risk limits. If exchange minimums make a correctly sized order impossible, the decision is **WAIT**.

## 3. Objective: risk-adjusted net return per unit of capital-time

The primary objective is to maximize sustainable **net** return while preserving the survival of the system. Opportunity selection must consider the return earned per unit of risk-adjusted capital and time, including the cost of locking capital and the value of the next-best available opportunity.

The system must not optimize for trade count, headline win rate, or the shortest possible holding period. It must compare a faster, smaller opportunity with a slower, larger one using the same after-cost and risk-aware framework. A longer hold is acceptable when its incremental expected net return is material and the increase in tail risk, drawdown, uncertainty, and capital lock-up remains proportionate.

Every candidate must be evaluated using, at minimum:

- expected net PnL and net return after venue fees, spread, estimated slippage/market impact, latency, partial-fill risk, and relevant FX conversion costs;
- probability of success and the distribution of wins/losses, but only where probability estimates are calibrated on suitable out-of-sample data;
- maximum planned loss, tail risk, confidence/uncertainty, portfolio exposure, and correlation/concentration effects;
- expected holding time, capital-hours, and opportunity cost of keeping capital committed;
- available depth, liquidity, volatility, spread, market status, order rules, and execution reliability.

A useful reference decomposition is:

**Net expectancy = P(win) × average net win − (1 − P(win)) × average net loss**

where wins and losses are already net of all applicable execution costs, and average loss is expressed as a positive magnitude. Capital-time can be reported as deployed quote capital multiplied by expected holding hours. A risk-adjusted efficiency measure may then compare conservative net expectancy with capital-time, tail risk, model uncertainty, and opportunity cost.

This is a constrained multi-factor decision, not an excuse to create an opaque score. If a single composite score is used, its formula, weights, calibration method, and version must be documented and fixed before out-of-sample evaluation. The report must also preserve the underlying component values. No rank score may be presented as a probability of profit.

If probability calibration is unavailable, the probability field must remain null or explicitly unavailable. The engine must not manufacture a win probability from a ranking score. A candidate with negative, statistically unconvincing, or cost-fragile net expectancy must not be traded merely because it ranks first.

## 4. Two-stage decision process

### Stage A — hard eligibility

A candidate is ineligible if any mandatory condition fails. At a minimum, the system must verify:

1. the exact Tabdeal Spot instrument and quote unit, market status, tick/step size, minimum quantity and notional, and supported order type;
2. fresh, internally consistent local trade data and order-book data, including sequence/recovery semantics wherever required for execution;
3. acceptable spread, depth, expected slippage, and fill feasibility at the proposed size;
4. valid strategy qualification and forward-Paper qualification, with point-in-time data and no look-ahead or survivorship leakage;
5. available free balance in the correct quote wallet, portfolio exposure, reserve, stop distance, and remaining loss budget;
6. no active kill switch, daily-loss stop, drawdown stop, stale-data circuit breaker, or unresolved order/position reconciliation.

Any failed or unknown hard gate means **WAIT**, not a smaller unreviewed exception.

### Stage B — ranking and allocation

Only hard-eligible candidates may be ranked. Compare their conservative after-cost expectancy, risk-adjusted capital-time efficiency, duration, opportunity cost, liquidity, volatility, and execution risk. Allocate capital only after checking portfolio-wide and per-market limits. A new candidate may replace an existing position only when its incremental expected utility exceeds the cost and risk of closing the current position and opening the alternative; a higher raw rank alone is not enough.

The system must explain why it selected a candidate, why it selected that size and order type, what exit plan applies, what would invalidate the thesis, and why competing candidates were rejected.

## 5. Holding time, entry, exit, and capital rotation

There is no universal requirement to close a position quickly. Holding-period limits are strategy-specific, versioned, and validated. Shorter duration is beneficial only when it improves net risk-adjusted capital-time efficiency; it is not a standalone reason to enter.

Supported research families may include momentum, scalp momentum, controlled mean reversion, volume-confirmed breakout, ATR/volatility-based swing strategies, spread capture, and ensemble/voting methods. Their presence in the research catalogue does not authorize trading. Each family must pass the same qualification and execution gates.

Position management may include staged entries/exits, stop-loss, take-profit, trailing stops, and early invalidation. The system may rotate capital when a better candidate has a demonstrably higher incremental risk-adjusted net utility after all exit/entry costs. It must not churn positions to chase small score changes.

A stop-loss or exit condition must be operationally enforceable. Do not assume that an exchange OCO or stop-order feature works until its semantics, status transitions, and failure modes are tested. On a partial fill, timeout, cancel/replace, restart, or ambiguous exchange response, reconcile exchange state before creating a replacement order.

## 6. Mandatory portfolio risk controls

The current default policy is intentionally conservative and must remain configurable through reviewed, versioned changes. Its recorded baseline includes:

- planned loss budget of 0.25% of portfolio equity per trade;
- maximum gross exposure of 20%;
- minimum 20% quote-cash reserve;
- daily loss stop at 2%;
- portfolio drawdown stop at 20%;
- one concurrent position in the shared dual-market Paper portfolio.

The active configuration and risk engine are authoritative if a default is changed; this document does not silently override their values. Position size must be the minimum allowed by the remaining loss budget, venue quantity/notional filters, depth/liquidity limits, wallet cash after reserve, and portfolio exposure limits.

The following are prohibited: martingale sizing, unbounded averaging down, doubling after losses, hidden leverage, and any strategy whose maximum loss is not bounded by the risk plan. A loss streak or abnormal execution/data condition must trigger the configured cooldown or circuit breaker. Kill switch and emergency stop must be available independently of strategy logic.

## 7. Decision logging and reporting

Every evaluated opportunity and every order/position decision must produce a traceable record containing, where applicable:

- timestamp, decision ID, symbol, quote asset/unit, market, timeframe, strategy family, version, and raw signal;
- source-data timestamps, freshness, book/trade quality, venue rules, and any data-quality blockers;
- fee, spread, slippage, latency, FX, and fill-probability assumptions;
- expected net PnL/return, uncertainty, calibrated probability or explicit null, risk budget, capital allocation, expected holding time, and capital-time efficiency;
- ranking components, selected/rejected status, decision reason, stop/target/trailing plan, invalidation conditions, and rotation rationale;
- order IDs, idempotency keys, fills, partial fills, cancellations, exchange reconciliation, actual fees/slippage, and realized PnL.

Performance reports must be split by market, quote asset, symbol, strategy family, and timeframe. Include net return, Sharpe, Sortino, maximum drawdown and drawdown duration, win rate, profit factor, expectancy, turnover, fee/slippage burden, holding-time distribution, net return per capital-hour, and net basis points per holding hour.

Forward markouts are observations of subsequent market prices. They are **not** exchange fills, realized trades, a calibrated expectancy, or a win rate. Paper results must be clearly labelled as simulated. Currency revaluation of the IRT wallet must be separated from realized trading PnL.

## 8. Research and release sequence

The required sequence is:

1. **Backtest:** realistic maker/taker fees, spread, slippage, latency, partial-fill and liquidity assumptions; point-in-time data; no look-ahead; walk-forward and untouched out-of-sample validation; multiple-testing correction where many hypotheses are tried.
2. **Shadow:** continuous evaluation on live public Tabdeal data with data freshness, coverage, error, and candidate-quality reporting.
3. **Paper:** persistent virtual wallets for USDT and IRT/Toman, realistic order/fill simulation, stops, fees, partial fills, portfolio accounting, and forward markouts.
4. **Dry-run:** validate the complete order proposal and risk decision against live venue rules and read-only account/balance data without submitting orders.
5. **Restricted live release:** only after strategy qualification, account/balance verification, order-book semantics, durable order lifecycle, recovery/reconciliation, kill-switch tests, and all other readiness gates pass.

Passing a syntax check or a single profitable backtest is not sufficient. Sample size must be adequate to estimate uncertainty; fixed sample thresholds must be justified by statistical power and set before testing, not chosen after seeing results. Cost stress and regime sensitivity must be reported. The system must not lower gates or manufacture a trade simply to demonstrate activity.

## 9. Operational invariants

- Paper/Shadow mode must never submit exchange orders or move funds.
- Live execution stays disabled until the separate readiness report is fully green and a reviewed release changes the explicit live flag.
- Secrets are supplied only through protected runtime bindings; values must never be logged.
- Stale market data, incomplete candle/trade windows, stale books, unresolved order state, API errors, or unavailable balances fail closed.
- Deployment must be traceable to a reviewed Git commit, passing CI, known Worker version, expected D1/secret bindings, and an observed scheduled heartbeat.
- A failed health check blocks new entries. If the exchange is unreachable, the system must not pretend that an order was cancelled or a stop was filled.

## 10. Current implementation boundary

The dual-market opportunity engine and shared USDT/IRT Paper ledger are implemented, but the latest operational audit still showed zero eligible Paper entries, no completed Paper trades, uncalibrated success probabilities, insufficient local higher-timeframe history, and unresolved live execution gates. See [the 2026-12-01 operational status report](DUAL-MARKET-OPERATIONS-STATUS-2026-12-01.md).

The separate holding-horizon efficiency work is tracked in [PR #201](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/201). Do not duplicate its forward-markout reporting in another implementation; integrate and test it before using the metric in automated allocation.

**The correct output when no candidate passes these rules is WAIT. No profit is guaranteed, and no loss-free strategy exists.**
