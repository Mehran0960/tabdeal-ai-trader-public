# Four-family Tabdeal Spot strategy screen — 2026-11-28

## Decision

**No strategy is approved for Paper promotion or live trading.** All 12 strategy/cost hypotheses failed at least one hard gate. Every FDR-adjusted q-value was approximately 0.9999, far above the unchanged 0.05 threshold. The historical results are not a profit claim.

Tournament run: [46193774665](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46193774665)

## Data and selection

- Primary local-liquidity track: 5 Tabdeal Spot USDT markets — SOLUSDT, XRPUSDT, DOGEUSDT, ETHUSDT and BTCUSDT.
- Primary history: 4,394 aligned contiguous closed 4h bars; 1,319 fixed out-of-sample bars after the 70% discovery / 30% OOS split.
- Broad history-only track: 20 currently listed Tabdeal symbols, 4,385 aligned contiguous closed 4h bars. There were 323 history-qualified symbols before the 20-symbol cap.
- The primary shortlist is selected using recent Tabdeal-local book liquidity. That is retrospective selection and creates look-ahead/survivorship bias. The broad history-only track has no local-book qualification. **Neither track is currently eligible for Paper promotion** until point-in-time universe reconstruction and prospective validation exist.

## Cost model

A signed read-only account audit confirmed the account-level Maker and Taker rates as **40 bps (0.40%) per filled order**. See [audit run 46194026207](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46194026207). The tournament base case therefore uses 40 bps commission per order plus 10 bps slippage per order. Moderate and severe stress cases use 50/25 and 75/50 bps respectively. Slippage remains a model assumption, not a measured personal fill statistic.

The account audit used only signed GET requests. It confirmed `accountType=SPOT`, `canTrade=true`, both commission fields, zero open PAXGUSDT orders at the audit time, and the expected 1204 “order not found” result for a fixed synthetic client ID. It did not submit/cancel orders, move funds, or extract/log balances.

## Primary local-liquidity track

| Strategy family | Net return: base | Moderate | Severe | Base max drawdown | Orders | Switches |
|---|---:|---:|---:|---:|---:|---:|
| Relative-value rotation | -25.23% | -38.50% | -58.41% | 26.58% | 78 | 8 |
| Cross-sectional momentum | -49.57% | -66.89% | -85.74% | 51.40% | 168 | 33 |
| Trend/relative-value hybrid | -62.75% | -74.54% | -88.12% | 63.37% | 152 | 17 |
| Donchian 55/20 breakout | -36.39% | -45.27% | -59.49% | 44.13% | 60 | 19 |

All four families were net-negative in every cost case on the locally liquid shortlist. The Donchian family's frictionless diagnostic was also negative (-14.10%, max drawdown 35.89%), so its failure is not explained by fees alone.

## Broad history-only track (discovery only)

| Strategy family | Net return: base | Moderate | Severe | Base max drawdown | Orders | Switches |
|---|---:|---:|---:|---:|---:|---:|
| Relative-value rotation | +31.58% | -0.60% | -43.32% | 34.82% | 112 | 19 |
| Cross-sectional momentum | -88.33% | -95.40% | -99.29% | 94.01% | 372 | 143 |
| Trend/relative-value hybrid | -64.18% | -78.40% | -92.16% | 77.29% | 202 | 45 |
| Donchian 55/20 breakout | -96.82% | -97.89% | -99.07% | 97.00% | 164 | 68 |

The broad relative-value base case is not a qualifying edge: its 34.82% drawdown exceeds the 20% hard limit, severe-cost return is -43.32%, its FDR q-value is approximately 0.9999, and the selected universe is retrospective and lacks local-book qualification. It must not be interpreted as a tradable signal.

## Frictionless diagnostics — primary universe only

| Family | Gross return | Max drawdown | Orders |
|---|---:|---:|---:|
| Relative-value rotation | +10.50% | 12.69% | 78 |
| Cross-sectional momentum | +16.98% | 25.04% | 168 |
| Trend/relative-value hybrid | -20.25% | 28.20% | 152 |
| Donchian 55/20 breakout | -14.10% | 35.89% | 60 |

These zero-cost diagnostics are excluded from FDR and promotion decisions. They show that frequent order turnover materially erodes some gross returns, but reducing turnover by tuning against this already inspected OOS window would contaminate the holdout.

## Next research policy

1. Do not retune the 2026-11-28 OOS holdout or loosen thresholds to manufacture a passing family.
2. Keep the 40 bps verified commission in the base cost model; continue stress-testing slippage separately.
3. Add future evidence prospectively: local Tabdeal fill/book observations with explicit timestamp, quote-unit, depth and completeness contracts.
4. Any new strategy family must be pre-registered and evaluated on a new untouched holdout or prospective forward-paper period.
5. Keep all execution disabled until a strategy clears the net-return, drawdown, benchmark, turnover/window-consistency, FDR, local-book and point-in-time-universe gates.

**Safety outcome:** this screen was historical research only. No live order, cancellation, transfer, withdrawal or funds movement was attempted.
