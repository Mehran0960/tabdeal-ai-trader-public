# Tabdeal Spot execution readiness

Assessment date: 2026-11-30  
Repository: `Mehran0960/tabdeal-ai-trader-public`

## Current production snapshot — 2026-11-30 05:10 UTC

This section supersedes older snapshots below where the same current-state field differs.

### Runtime and deployment

- Main commit: `7fdfb5f4481ea17528a51740d8c6928bac8107b1`; Public Research CI run `46356726716` completed successfully.
- Cloudflare Worker: `tabdeal-mvp-shadow`, one-minute Cron. The latest inspected Worker deployment (2026-11-30 05:02:47 UTC) includes the empty-watchlist schema fix from the merged 2026-11-30 change.
- The production Worker is currently a market-data / Paper service, **not an autonomous live-order runner**. A source audit found no import or invocation of `createTabdealSpotExecutionClient`, no `submitLimitOrder` call and no `POST /api/v1/order` path in the Worker. Its Tabdeal API credentials are used by the signed read-only account diagnostic. The separate execution adapter remains disconnected from this recurring Worker and fail-closed by default.
- No real order, cancellation, transfer or withdrawal was made during this inspection.

### Current Paper ledger

- USDT Paper portfolio last updated 2026-11-30 05:05:07 UTC: no open position, 2 ledger events (one BUY and one stop-loss SELL), cash approximately 99.77501492 USDT from 100 USDT, realized Paper PnL approximately **-0.22498508 USDT**.
- This is one completed losing round trip. It verifies a Paper lifecycle, not profitable expectancy.

### Forward signal evidence — last 24 hours

The following are signal-level 60-minute markouts, not additional filled Paper-ledger trades. Fees are modeled at the account's observed 40 bps per side.

| Symbol | Eligible BUY references | Resolved 60m | Positive 60m | Average gross 60m | Average net at 40 bps/side |
|---|---:|---:|---:|---:|---:|
| BTCUSDT | 7 | 7 | 1 | -19.32 bps | -99.32 bps |
| ETHUSDT | 4 | 3 | 0 | -53.35 bps | -133.35 bps |
| XRPUSDT | 2 | 2 | 0 | -47.31 bps | -127.31 bps |
| **Total / weighted average** | **13** | **12** | **1** | **-32.49 bps** | **-112.49 bps** |

The 12 resolved observations are a small, non-independent sample and cannot establish a stable expectancy. They are nevertheless negative after the confirmed fee assumption; the currently registered signal family is not eligible for live promotion.

### IRT candidate and balance status

- Last 24-hour IRT discovery generated 48 raw BUY candidates: BTCIRT 33 and ETHIRT 15. All were blocked before Paper entry: 38 by spread, 7 by two-sided depth, and 3 by lot/minimum-notional sizing. IRT Paper entries and completed 60-minute markouts remain zero.
- The latest signed account audit returned six rows matching asset code `IRT`: one row showed positive free status and five showed zero. Because the response contains duplicate asset rows, the audit correctly reports the overall balance status as **ambiguous / unverified**. No balance amount was persisted or logged. Do not infer either a usable IRT balance or a zero balance from this response.

### Dynamic market discovery

- The latest published dynamic Tabdeal scan (2026-11-30 03:47 UTC) covered 500 Spot USDT markets, selected 60 book-qualified candidates, and found **0/60** with qualifying recent trade activity. There were zero fetch/parse failures. Rejection reasons were stale last trades, insufficient trade count, or insufficient recent quote turnover.
- The resulting empty watchlist is a genuine no-candidate result, not evidence that the exchange API failed. The merged Worker fix accepts a structurally valid empty result; it does not invent a symbol or weaken spread, depth or trade-freshness gates.
- Until a fresh scan identifies candidates, the Worker continues its core-symbol capture lane; no dynamic symbol is currently approved for Paper or live orders.

### Historical strategy tournament — 2026-11-30 04:52 UTC

The latest five-family local-track tournament completed successfully but no family passed the promotion gates. Base-cost results:

| Family | Net return | Maximum drawdown |
|---|---:|---:|
| Relative value | -52.07% | 52.44% |
| Momentum | -90.27% | 90.80% |
| Hybrid | -67.17% | 70.33% |
| Donchian breakout | -79.76% | 80.08% |
| Mean-reversion Spot | -79.84% | 80.19% |

All tested local family/cost hypotheses had an FDR q-value of 1.0000. The report also flags retrospective local-liquidity selection bias, so its broad history-only track is discovery evidence only, not a Paper or live qualification.

### Decision and next promotion gates

**Keep automatic live trading disabled.** The current blocker is not the owner's standing BUY/SELL mandate; it is the absence of a demonstrated after-cost strategy edge and the absence of a connected, audited live execution service. Do not lower exchange-integrity or execution-cost gates to create more trades.

Next engineering priorities, in order:

1. Test a pre-registered lower-turnover, longer-horizon Spot family against untouched out-of-sample data and then a meaningful prospective Paper sample, using at least the observed 40 bps-per-side fees plus measured spread/slippage.
2. Resolve the duplicate IRT balance rows from an authoritative account response before any IRT order sizing; keep IRT and USDT ledgers separate.
3. Only after strategy promotion, connect a live runner that derives portfolio risk from trusted account balances, holdings, open orders and reserved funds; validates exact per-pair decimal filters and a fresh execution-grade book; and persists order/position state with restart, partial-fill, cancellation and uncertain-submission recovery.
4. Keep a server-side kill switch and the mandate's loss/exposure limits independent of caller-supplied signal or risk-plan fields.

## Owner mandate and current operating decision

The account owner has granted a standing mandate for autonomous **BUY and SELL** execution on Tabdeal Spot in both USDT-quoted and IRT-quoted pairs. The mandate is recorded in `config/live-trading-mandate.json` and `docs/STANDING-LIVE-TRADING-MANDATE.md`.

- No separate owner confirmation is required for each order after the automated live engine is activated.
- The mandate covers existing free Spot balances only and dynamic risk-based sizing. The historical 1.50 USDT reference is not a project-wide order cap.
- Margin, futures, perpetuals, leverage, short-selling, borrowing, loans, deposits, withdrawals, transfers and external-venue execution remain excluded.
- Current mandate limits: maximum planned loss per entry 0.25% of equity, maximum gross exposure 20% of equity, daily-loss stop 2%, and portfolio drawdown stop 20%.
- This standing permission does **not** activate live trading or waive any strategy, account, market-quality, sizing, reconciliation or kill-switch gate.

**Current decision: Paper/Shadow only.** The configuration intentionally retains `automaticLiveTradingEnabled=false`; the execution client defaults to `liveTradingEnabled=false` and `killSwitch=true`. The account owner reports that real Spot BUY and SELL trades have already been completed using this same API key and permission set. That is accepted as practical confirmation that the previously used signed order path can submit real orders; no further dummy or test order is needed. The automated multi-asset executor in this repository has not yet been activated or independently audited, and no order was submitted by the project's automated executor during the inspections summarized here. No real funds were moved by those inspections.

## Verified account and API facts

The most recent documented signed read-only account audit confirmed:

- `GET /account`: HTTP 200; account type `SPOT`; `canTrade=true`.
- Account Maker and Taker commissions: 40 bps per side (0.40% each).
- `GET /openOrders?symbol=PAXGUSDT`: HTTP 200; zero open orders at the time of that audit.
- `GET /order` with a synthetic client order ID: HTTP 404 with documented Tabdeal error code `1204` (order not found), confirming the authenticated order-lookup route.
- No order creation, cancellation, withdrawal or transfer was performed by those checks. Balance amounts were not extracted into public reports, persisted or logged.

The new daily read-only audit checks the exact `IRT` asset code in the account's `balances[]` and reports free-balance status only, never the numerical amount. The latest response contains six matching rows (one positive, five zero), so the overall status is **ambiguous / unverified** until the duplicate-row semantics are resolved.

The owner-confirmed successful real BUY and SELL transactions supersede the earlier uncertainty about generic Spot `POST /order` permission for the order path already used. No live test order should be placed merely to reconfirm that fact. This does not independently prove every IRT pair-specific request mapping or order-type rule; those remain governed by the documented `tabdealSymbol=BASE_IRT` format, current `exchangeInfo` filters, available IRT balance and pair-specific execution checks.

## IRT denomination and order-symbol boundary

- Tabdeal Spot `exchangeInfo` identifies IRT-quoted markets with `quoteAsset=IRT`. The project's verified native denomination is **Iranian Toman**.
- Do not apply a Rial ×10 conversion to Tabdeal IRT prices, quantities, quote notionals, order-book depth, balances or PnL. The ×10 conversion in `src/price-units.js` is for external Toman-denominated UDF candle sources normalized into canonical Rials; it must not be used on native Tabdeal IRT data.
- Public market-data symbols use compact names such as `BTCIRT`. The documented private Spot order interface uses `tabdealSymbol=BTC_IRT`; the signed adapter translates at the API boundary.
- Tested IRT market metadata reports `quoteOrderQtyMarketAllowed=false`. A supported IRT MARKET request must use a correctly rounded **base-asset quantity**, not a quote-order-quantity amount.
- The `USDTIRT` book is only a fresh conversion bridge for translating a USDT-equivalent liquidity threshold into native IRT depth. It does not convert an IRT trade, balance or PnL into USDT.
- IRT signal and Paper observations remain in the separate `tabdeal_irt_local_paper_signals` table and must never be written into a USDT-labelled cash or PnL ledger.

The IRT unit and pair-format ambiguity is resolved for market data and documented request construction. The latest signed account audit returned duplicate IRT rows (one positive free-status row and five zero rows), so the aggregate balance is ambiguous. This does not block IRT market discovery or Paper observation; it blocks IRT live BUY sizing until the exchange's duplicate-row semantics and usable free balance are independently verified. The generic Spot BUY/SELL permission is already practically confirmed by the owner's prior real transactions; do not send a real IRT order merely to test the endpoint before IRT is funded.

## Execution adapter defaults and controls

The execution adapter remains fail-closed by default:

- `liveTradingEnabled=false`
- `killSwitch=true`
- `ownerAuthorization=null` unless the standing mandate is explicitly supplied by the trusted caller
- `automaticPostRetry=false`
- Default adapter symbol allowlist: `BTCUSDT` (the IRT mandate does not automatically expand this runtime allowlist)
- Order lookup uses exact client order IDs before submission. An ambiguous POST is reconciled by the same ID; it is never blindly retried.
- The current adapter has deterministic IRT symbol normalization and request-parameter tests.
- The current executor still accepts caller-supplied risk-plan and portfolio-risk inputs. Those are not sufficient as the only live authorization boundary; the values must be derived from trusted server-side portfolio state.

## Remaining blockers before any live order

1. **Strategy qualification:** no strategy family has passed the latest five-family untouched out-of-sample promotion gates. The forward record is too small to establish positive after-cost expectancy or controlled drawdown.
2. **Prospective Paper sample:** the USDT Paper portfolio has completed only one observed round trip. It was stopped out, with net realized Paper PnL of approximately -0.224985 USDT from a 100 USDT virtual starting balance. This is a useful end-to-end stop-management test, not evidence of profitability.
3. **IRT position lifecycle:** the deployed IRT canary records signal candidates and forward markouts only. It is not yet a full IRT-denominated virtual cash/position ledger with tested stop/target, partial-exit, fee and restart/reconciliation behavior.
4. **IRT balance status:** the latest read-only audit returned six duplicate `IRT` rows (one positive and five zero free-status rows), so the aggregate is ambiguous. IRT live BUY sizing stays closed until duplicate-row semantics and the exact usable free balance are verified.
5. **Exchange filters and sizing:** the final live order path must fetch fresh per-symbol metadata and enforce Spot status, `LOT_SIZE`, `PRICE_FILTER`, `MIN_NOTIONAL/NOTIONAL`, quantity step, price tick and available balance using exact decimal arithmetic.
6. **Execution-grade book:** the live order intent must bind to a fresh local two-sided book, with executable depth, spread, fee, slippage and latency checks. The public depth WebSocket's snapshot/delta and sequence semantics remain unverified; its data is discovery evidence, not execution-grade state.
7. **Trusted portfolio risk and recovery:** risk sizing must be calculated from trusted balances, holdings, open orders, reserved assets, current positions and stop distance. A durable order/position ledger, startup reconciliation, partial-fill recovery, cancellation recovery, uncertain-POST recovery and tested kill switch are required.
8. **Pair allowlists:** IRT symbols must be individually qualified and explicitly added to the execution allowlist only after all pair-specific gates pass. A standing mandate is not a blanket instruction to trade every listed market.

## Current production/Paper snapshot — 2026-11-29

### Cloudflare runtime

- Worker: `tabdeal-mvp-shadow`.
- Cron: `* * * * *` (one-minute cadence).
- The existing D1 `DB` binding is attached; the independent IRT Paper table exists in the deployed database.
- The latest inspected deployment was annotated: “Activate CI-tested BTCIRT and ETHIRT Toman Paper canaries; no live orders”.
- The Worker continues to collect public market data and make Paper evaluations; the IRT canary does not create, amend or cancel exchange orders.

### IRT forward-Paper observations

The latest read-only D1 snapshot showed:

| Symbol / strategy | Evaluations | BUY candidates | Paper entries | Completed 60m markouts |
|---|---:|---:|---:|---:|
| BTCIRT / v2 recovery | 6 | 3 | 0 | 0 |
| ETHIRT / v2 recovery | 10 | 3 | 0 | 0 |
| ETHIRT / older v1 | 1 | 0 | 0 | 0 |

The BTCIRT v2 signal is already broader than a strict EMA-stack-only entry: it accepts either trend continuation or a recovery/momentum condition. Several raw candidates were retained, but none became Paper-eligible. Two candidates were rejected by the IRT book spread gate (observed spreads approximately 44.5 and 53.4 bps, above the 30 bps canary cap); one earlier candidate also failed exchange-minimum sizing. The latest candidate had 240/240 usable one-minute bars, so this was not simply an absence of signal or a candle-data gap.

There are no completed IRT markouts yet. Therefore neither the raw candidates nor the current IRT canary demonstrate positive net expectancy.

### USDT forward-Paper execution

The virtual USDT portfolio has completed one BTCUSDT round trip:

- BUY: 2026-11-29 11:45:09 UTC; 0.000338 BTC; approximately 19.9910 USDT quote notional.
- SELL: 2026-11-29 11:55:08 UTC; exit reason `stop_loss`; approximately 19.9257 USDT quote notional.
- Net realized Paper PnL: `-0.2249850756 USDT`; virtual cash after close: approximately `99.77501492 USDT`.
- The portfolio was flat after the stop. This confirms one tested virtual BUY→SELL/stop cycle. It is a single losing observation, not a statistically meaningful strategy sample.

### Updated forward signal-level cost evidence — 2026-11-29 19:07 UTC

The production D1 database was queried read-only after the full-market-discovery change was merged. Keep these **signal-level local Paper observations** separate from the full position-ledger round trip above:

| Symbol | Evaluations | BUY candidates | Signal-level Paper entries |
|---|---:|---:|---:|
| BTCUSDT | 1,217 | 26 | 7 |
| ETHUSDT | 754 | 5 | 3 |
| XRPUSDT | 790 | 4 | 3 |

Across those 13 eligible signal references, nine had a timely, resolved 60-minute real-trade markout (the remainder were still pending or outside the strict timing window). The nine resolved observations produced:

| 60-minute measure | Average |
|---|---:|
| Gross markout | -12.65 bps |
| Net at 10 bps fee per side | -32.65 bps |
| Net at 20 bps fee per side | -52.65 bps |
| Net at the observed 40 bps fee per side | -92.65 bps |

Only one of the nine timely 60-minute observations was positive under each fee scenario. Per-symbol averages at 40 bps per side were BTCUSDT -85.27 bps (6 observations), ETHUSDT -104.46 bps (2), and XRPUSDT -113.34 bps (1).

**Decision:** do not enable live automation for this v1 signal family. This small, non-independent sample is not a robust estimate of future returns, but it is clearly not a basis for live promotion. Relaxing entry filters or increasing turnover would magnify fees and spread on a strategy whose observed gross markout is already negative. The next strategy work should test a lower-turnover, longer-horizon entry/exit family with a larger expected move, preserve a prospective holdout, and compare the same local trade-tape observations against the actual 40-bps-per-side cost baseline. A strategy may be promoted only after net-of-cost forward evidence and risk gates pass.

### Updated IRT forward-Paper snapshot — 2026-11-29 19:07 UTC

The latest IRT v2 recovery-strategy read showed:

| Symbol | Evaluations | BUY candidates | Paper entries | Completed 60m markouts |
|---|---:|---:|---:|---:|
| BTCIRT | 11 | 5 | 0 | 0 |
| ETHIRT | 15 | 5 | 0 | 0 |

At 19:00 UTC, BTCIRT and ETHIRT both generated BUY candidates but were blocked by spreads of approximately 67.10 and 59.52 bps respectively, above the 30-bps IRT Paper cap. At 19:05 UTC both had reverted to WAIT. The IRT balance is currently absent by owner confirmation, so no IRT live BUY sizing is possible until a later top-up is read-only verified. Continue broad IRT discovery and the separate local Paper canary; do not lower spread/depth requirements or mix IRT values into the USDT ledger.

## Full-market discovery and simpler-filter policy

The full-market Spot watcher includes separate IRT and USDT quote groups. The latest documented coverage probe received updates for all 1,017 active Spot symbols (507 IRT and 510 USDT). Candidate allocation is shared fairly across quote groups, so the larger USDT group cannot crowd all IRT watch candidates out. This is broad **discovery**, not an execution allowlist: the watcher still requires actual trade-tape confirmation and its book stream synchronization semantics are not yet verified.

The sensible simplification is to reduce unnecessary **alpha-filter stacking**, not to remove market-integrity and execution protections:

- Keep the IRT v2 OR logic (trend continuation **or** recovery/momentum) rather than requiring every indicator to align simultaneously.
- Keep signal candidates visible even when the book makes them non-executable; record the exact blocker instead of dropping the opportunity.
- Keep data freshness, candle continuity, exchange filters, balance, two-sided depth, fees, slippage, stop placement and risk limits mandatory.
- Do not raise the IRT 30 bps Paper spread cap merely to create more entries. At the currently observed 40 bps fee per side, round-trip fees alone are 80 bps before spread and slippage. A 45–53 bps spread can consume a large part of a short-horizon move before any trade begins.
- Treat a stop loss as a normal outcome. Judge a strategy by net expectancy, drawdown and consistency over a meaningful prospective sample—not by whether it avoids every losing trade.

The right architecture is therefore **broad signal discovery → cost-aware Paper qualification → fully reconciled, risk-sized live execution**. A candidate may be recorded without being allowed to trade. No live order should be forced just to demonstrate activity.
