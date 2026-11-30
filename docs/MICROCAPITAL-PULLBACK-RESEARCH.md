# Micro-capital strategy research and execution economics

**Status: exploratory research only. No Paper or live promotion is authorized by this profile.**

## Why this work exists

The account's verified Tabdeal Maker and Taker commission is 40 basis points per side. A complete buy/sell cycle therefore consumes at least 80 bps before spread, slippage, latency and market impact. Repeated small trades can lose money even when the signal is directionally correct. Scalping, fee-blind grids and averaging-down/martingale logic are not suitable shortcuts for a small Spot account.

The project now records a separate 4-hour trend-pullback hypothesis. It is intentionally not added to the existing six-family tournament or its false-discovery correction, and it cannot approve itself for Paper or live execution.

## Registered rule

- Venue and product: Tabdeal Spot only; long-only; no margin, futures, leverage, shorting or borrowing.
- Signal timeframe: closed 4-hour candles.
- Trend regime: close above EMA(200), EMA(50) above EMA(200), and EMA(200) rising over the prior 30 completed bars.
- Entry: after a pullback touches or approaches EMA(20) within the prior six completed bars, the current completed close reclaims EMA(20) and closes above the previous close. Model entry is at the next 4-hour open.
- Exit: next 4-hour open after a completed close below EMA(50), or a conservative 3× ATR(20) trailing stop. Initial stop is 2.5× ATR(20).
- Holding period: no fixed maximum. The position remains open while the registered trend and stop conditions remain valid.
- Sizing: 0.25% planned equity risk at the initial stop; no more than 20% gross exposure. The research profile uses 25 USDT starting capital to stress a smaller account and compounds from simulated equity.
- Portfolio scope: each symbol is simulated independently. The report is not a shared five-asset portfolio and does not model simultaneous capital contention across symbols.

## Cost contract

| Scenario | Fee per side | Slippage per side |
|---|---:|---:|
| Base | 40 bps | 10 bps |
| Moderate | 50 bps | 25 bps |
| Severe | 75 bps | 50 bps |

The live allocator also requires a minimum 25 bps of estimated net edge after its modeled round-trip fees, spread, slippage and limit-price deviation. This is a conservative execution margin, not proof that the upstream expected-edge estimate is calibrated.

## Data and execution limitations

- Historical screens use Binance Spot candles for research only; they are not Tabdeal fills.
- The final 20% historical segment overlaps periods inspected by other project hypotheses and is not an independent fresh holdout. Do not tune the rule against it.
- Tabdeal pair-specific minimum notional, lot-size, tick-size, current account balance, order-book impact and actual fills are not simulated by this diagnostic.
- Small-account feasibility must be recalculated from the actual free balance and the exact market filters before any Paper/live candidate could be considered.
- A 25 USDT simulation is a research stress case, not an instruction to deposit or a statement of the user's account balance.

## Recorded corrected result — 2026-11-30

The corrected main-branch run is [tournament run 46485369184](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46485369184). The same-bar initial-stop regression fix is included and Public Research CI passed.

Base-cost net OOS / final-20% returns were negative for all five symbols:

| Symbol | OOS | Final 20% |
|---|---:|---:|
| BTCUSDT | -0.637% | -2.291% |
| ETHUSDT | -0.658% | -0.351% |
| SOLUSDT | -0.945% | -0.453% |
| XRPUSDT | -1.072% | -1.564% |
| DOGEUSDT | -0.661% | -1.135% |

The final period generated 15–30 trades per symbol, with average holds roughly 0.8–1.8 days. Higher fee/slippage cases further weakened returns. It remains research-only: the holdout is not a fresh independent period, the historical data are Binance rather than Tabdeal fills, and the per-market minimum-notional/lot/tick constraints were not simulated. Do not tune the strategy against this consumed period.

## Promotion requirements

This profile remains research-only regardless of its historical return. Before it can be considered for Paper, it must have a new future evaluation period and prospective Tabdeal-local 4-hour evidence with measured spreads, fills, fees, slippage, order-filter feasibility and sufficient completed round trips. Any Paper promotion must still pass the existing risk, drawdown, multiple-testing and operational-recovery gates.

The output explicitly keeps `paperAllowed=false`, `liveTradingAllowed=false`, `exchangeOrdersPlaced=0` and `fundsMoved=false`.
