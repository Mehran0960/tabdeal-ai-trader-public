## Tabdeal-local 4h archive work — 2026-11-30

- Added `tabdeal_spot_candles_4h` as a compact, immutable local OHLCV archive, sourced only from 240 closed consecutive Tabdeal 1m candles per aligned UTC 4h window.
- Mixed continuity epochs, missing minutes, partial rows, malformed zero-trade rows and windows with no real trades are rejected. No synthetic price or external-venue candle is used.
- Production rollout completed 2026-11-30 18:53 UTC: Worker v44 is at 100%, the new D1 archive table and index exist, the one-minute Cron is unchanged, and the D1 plus three Secret bindings and Observability settings were preserved. `GET /market-data/local-4h` returned HTTP 200 with zero 4h bars, `slowTrendReady=false`, and no live-order capability. The first scheduled aggregation attempt is 20:00 UTC for the 16:00–20:00 UTC window; it will be stored only if the 240-minute continuity checks pass.
- This is prospective local data collection, not an instant historical backfill. The current local 1m history is only a few days; the 200-day readiness flag will remain false until sufficient contiguous data actually accrue.
- This change does not alter Paper strategy eligibility, live execution activation, account permissions, balances or the fail-closed kill switch.

## Micro-capital 4h trend-pullback result — 2026-11-30 18:34 UTC

- Research tournament run [46485369184](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46485369184) completed successfully on the corrected main commit. Public Research CI [46485369181](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46485369181) also passed.
- The isolated `trend-pullback-4h-v1` module evaluated 4,405–4,406 contiguous Binance Spot 4h candles for BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT and DOGEUSDT. It simulated 25 USDT per symbol, .25% risk and 20% exposure, with fee/slippage scenarios 40/10, 50/25 and 75/50 bps per side.
- Base-cost net OOS / final-20% returns were negative for every symbol: BTC -0.637% / -2.291%; ETH -0.658% / -0.351%; SOL -0.945% / -0.453%; XRP -1.072% / -1.564%; DOGE -0.661% / -1.135%.
- Holdout completed 15–30 trades per symbol; average holding duration was only about 0.8–1.8 days. Although the rule has no fixed maximum holding time, the observed signals did not produce the multi-week holdings sought by the owner.
- Higher cost assumptions further reduced returns. The test is not a shared portfolio: each symbol was simulated with separate capital, so it does not model capital contention across simultaneous positions.
- The final 20% overlaps historical periods already inspected by prior hypotheses; it is not an independent fresh holdout. Historical Binance prices are not Tabdeal fills, and pair-specific minimum notional, lot/tick filters and live balance feasibility are not modeled.
- **Decision: keep this strategy research-only.** No Paper promotion, live orders, Worker deployment, D1 mutation, account read, transfer, withdrawal or funds movement. Do not tune against this consumed historical holdout. Prospective Tabdeal-local 4h data and measured fills/fees are required before any future review.

## Six-family tournament result — 2026-11-30 18:09 UTC

This is the newest completed historical strategy screen and supersedes the earlier five-family and long-horizon-only research snapshots for the active strategy set.

- Main commit: `da91059fe2647499962bf35c64f2d5a4e993c7a4`. Public Research CI passed on the merged code (the corrected PR validation run `46481000561` passed). Main-branch CI run `46481180057` was triggered by the merge.
- Six pre-registered long-only Spot families were evaluated under three fee/slippage cases (18 strategy/cost hypotheses) in tournament run `46481179958`, which completed successfully.
- Data: 20 synchronized symbols, 4,396 complete 4h bars, 1,319 fixed OOS bars, ending 2026-11-30 16:00 UTC. Historical signal candles are Binance Spot, not Tabdeal fills.
- **No family passed all research gates.** Base-case net returns: relative value +32.79%, momentum -93.16%, hybrid -74.82%, Donchian -98.00%, mean reversion -91.93%, dual momentum/cash filter -19.30%. Relative value failed the maximum-drawdown, cost-stress, consistency and global FDR requirements; its positive base case is not promotable.
- New dual-momentum result: base -19.30% net, moderate -20.51%, severe -22.87%; maximum drawdown was 23.08% in the base case and 25.36% severe. It made one entry, two rotations and one exit, with 53.49% positive excess-return windows and global FDR q≈0.999999. It beat the equal-weight benchmark by 15.81 percentage points, but the strategy itself still lost money and failed the drawdown, turnover/sample, consistency and FDR gates.
- The selected research universe used the history-coverage fallback: 20 historical symbols were selected from 323 eligible histories. Current Tabdeal universe coverage was marked complete, but there were zero local-liquidity-qualified candidates, `localBooksReady=false`, and `retrospectiveSelectionBias=true`. Paper review remained blocked by `retrospective_local_liquidity_selection_bias`.
- The tournament report records public historical data only: no private account read, Worker/D1 mutation, exchange order, cancellation, transfer, withdrawal or funds movement.

**Current decision: keep automatic live trading disabled and do not promote any family to Paper from this run.** The dual-momentum OOS segment is now consumed; do not tune its thresholds or switch rules against this same sample. Continue prospective Tabdeal-local 4h evidence, measured spreads/fills/fees and a new future evaluation period. A successful CI or tournament workflow means the code/report ran; it does not mean a profitable strategy exists.

Report: https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46481179958

## Strategy research refresh — 2026-11-30 17:36 UTC

This is the newest strategy/research decision and supersedes earlier recommendations for promoting the long-horizon hypothesis.

- Main commit: `27e8cb44a876315c96f0769fef77d50525863dc6`. Public Research CI run `46475066629` passed. Strategy tournament run `46475066430` passed its focused tests and completed its historical report.
- The 4h international Spot strategy screen now uses the observed Tabdeal fee of 40 bps per side in its base case (plus 10 bps/side modeled slippage), with 50/25 and 75/50 bps stress cases. Run `46473908587` completed with **zero research-qualified candidates**.
- The additional position strategy uses a 55-day breakout in a rising 200-day regime, a 20-day channel/200-day regime exit, and a 3×20-day **daily** Wilder ATR trailing stop. It has no fixed maximum holding time. The daily ATR is built from six completed 4h bars per UTC day; partial days do not leak into signal calculations.
- Corrected long-horizon run `46475066430`: OOS (2026-02-09/10 to 2026-07-06) had zero entries in all five test symbols. The final holdout produced only three completed trades, all negative after base costs: BTCUSDT -0.184% portfolio return after 23.5 days, ETHUSDT -0.181% after 17 days, SOLUSDT -0.037% after 19.83 days. XRPUSDT and DOGEUSDT had no entries. Stress costs were also negative.
- The first long-horizon run using a 4h-range proxy for daily ATR is superseded and invalid. The corrected final-20% holdout has now been inspected and is consumed; do not tune the strategy against it.
- Neither the five-family tournament nor the low-turnover position hypothesis justifies Paper/live promotion. Historical Binance prices are not Tabdeal fills; prospective local data and actual execution costs remain necessary.

**Current decision: keep automatic live trading disabled.** The current result does not create an income stream and must not be presented as one. Continue prospective local 4h evidence only; do not force signals or relax spread/depth/risk gates. No Worker deployment, D1 mutation, account read, order, cancellation, transfer or withdrawal was part of these research changes.

## Current verified production and forward evidence — 2026-11-30 10:25 UTC

This block supersedes older snapshots below for current deployment and forward-Paper facts.

### Production deployment and workflow health

- Cloudflare Worker `tabdeal-mvp-shadow` is deployed on version **43** at **100% traffic**. Its live Cron is still `* * * * *` (once per minute).
- A read-only Cloudflare inspection confirmed the deployed source includes the 4h, 12h, 24h and 72h local Paper markout functions. The D1 binding and the three existing secret bindings are present. No redeployment or secret change was needed for this verification.
- The Worker remains a market-data / Paper service, not an autonomous live-order runner. Its source does not call the Spot execution adapter or submit orders. The execution adapter remains fail-closed and disconnected from the recurring Worker.
- Public Research CI passed on the current main-line operations commit (run `46399798133`). The latest continuous public-market watcher (run `46396855661`) was still executing its long observation session at inspection time; its final coverage/opportunity artifact was not yet available.

### Latest D1 forward signal markouts

The production D1 read returned the following eligible BUY_CANDIDATE references for strategy `ema9-21-50-rsi14-macd-5m-v1`. Net markouts below use the observed account-fee scenario of 40 bps per side and the existing spread/latency model. They are signal-level price observations, not actual filled trades or portfolio PnL.

| Quote group | Eligible references | Resolved 60m | Mean net 60m | Resolved 4h | Mean net 4h | Resolved 12h | Mean net 12h | Resolved 24h | Mean net 24h | Resolved 72h |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| USDT (BTC/ETH/XRP) | 15 | 14 | -112.93 bps | 12 | -65.09 bps | 15 | -74.87 bps | 2 | -213.54 bps | 0 |
| IRT (ETHIRT) | 1 | 1 | -32.58 bps | 1 | -210.06 bps | 0 | — | 0 | — | 0 |

- The USDT group consisted of BTCUSDT (8 references), ETHUSDT (4) and XRPUSDT (3). Every resolved aggregate horizon was negative after costs. The 24-hour mean has only two observations; there are no 72-hour observations yet.
- IRT has only one eligible ETHIRT reference. Its gross 60-minute markout was positive (+47.42 bps), but its modeled net was -32.58 bps; the 4-hour markout was -210.06 bps. This is not a usable sample.
- The combined sample is small and observations are not statistically independent. It is an adverse early warning, not a statistically conclusive estimate of future expectancy. Do not tune the strategy to these observations or lower the data/liquidity gates to force more entries.

### Forward Paper portfolio

- The USDT virtual portfolio remains at 100 USDT initial capital, 99.77501492 USDT cash, no open position, two events (one BUY and one stop-loss SELL), and realized Paper PnL of **-0.22498508 USDT**.
- This is one completed losing round trip. It verifies the Paper entry/stop lifecycle only; it does not demonstrate a profitable strategy.
- The recent local Tabdeal 1-minute data remains a short forward-only sample (BTCUSDT capture began 2026-11-27). It cannot validate a 200-day regime filter or replace a long, independent local execution history.

### Historical research decision remains unchanged

- Latest five-family tournament: run `46392092321`, five local-liquidity symbols, 4,402 synchronized 4h bars and 1,321 fixed OOS bars. Base-cost net returns were relative value -23.77%, momentum -49.56%, hybrid -63.37%, Donchian -36.39% and mean reversion -60.97%. All families also failed the moderate/severe cost and full promotion gates; local-hypothesis FDR q was approximately 0.9982.
- The broad history-only relative-value result (+34.15% base return) had 34.82% drawdown, only 51.2% positive excess-return windows and FDR q≈1.0; it remains retrospective research only.
- The fixed 200-day BTC slow-trend screen completed only one OOS round trip and returned -1.13% net at base cost (-1.23% moderate, -1.41% severe). It reduced loss versus the 20%-allocated BTC hold comparator (-4.61%) but did not make money and is not an untouched independent holdout.

### Current operating decision

**Keep automatic live trading disabled.** The current after-cost forward signal sample and every latest historical family screen are negative or insufficient. A working Worker, successful CI, API permissions, or a previous manually authorized filled order do not establish positive strategy expectancy. Do not activate live orders, loosen thresholds, or increase risk to create activity. Continue collecting prospective local data and require a new pre-registered strategy, an untouched holdout and a meaningful Tabdeal-local Paper sample with measured fills and full cost accounting before reconsidering promotion.

# Tabdeal Spot execution readiness

Assessment date: 2026-11-30  
Repository: `Mehran0960/tabdeal-ai-trader-public`

## Current production snapshot — 2026-11-30 09:36 UTC

This section supersedes earlier snapshots below where the same current-state field differs.

### Runtime and deployment

- Main commit: `ff8bc0f0d8e8318fd243548ea352a3156c468382`; the merged research branch passed Public Research CI (508 tests) and the main-branch Strategy Family Tournament completed successfully as run `46392092321`.
- Cloudflare Worker: `tabdeal-mvp-shadow`, one-minute Cron. It remains a market-data / Paper service, **not an autonomous live-order runner**. A source audit found no import or invocation of `createTabdealSpotExecutionClient`, no `submitLimitOrder` call and no `POST /api/v1/order` path in the Worker. Its Tabdeal API credentials are used by the signed read-only diagnostic. The separate execution adapter remains disconnected and fail-closed by default.
- No live order, cancellation, transfer or withdrawal was made during this inspection.

### Current Paper ledger

- The USDT Paper portfolio was last verified at 2026-11-30 09:49:22 UTC (state last changed 09:45:11 UTC): no open position, 2 ledger events (one BUY and one stop-loss SELL), cash approximately 99.77501492 USDT from 100 USDT, realized Paper PnL approximately **-0.22498508 USDT**.
- This remains one completed losing round trip. It verifies one Paper execution/stop lifecycle, not positive expectancy.

### Forward signal evidence

The last separately inspected 24-hour signal-level markout sample (not additional Paper-ledger fills) had 12 resolved 60-minute observations from 13 eligible BUY references. At the observed 40 bps fee per side, the weighted mean net markout was approximately **-112.49 bps**; only one resolved observation was positive. The sample is small and non-independent but does not support live promotion.

### IRT candidate and balance status

- The last 24-hour discovery snapshot generated 48 raw BUY candidates: BTCIRT 33 and ETHIRT 15. None reached IRT Paper entry: 38 were blocked by spread, 7 by two-sided depth and 3 by lot/minimum-notional sizing. IRT Paper entries and completed 60-minute markouts remain zero.
- The latest signed account audit returned six rows matching asset code `IRT`: one positive free-status row and five zero rows. The aggregate remains **ambiguous / unverified**; do not infer usable IRT balance or zero balance. No balance amount was persisted or logged.

### Dynamic market discovery and local data

- The last published dynamic Tabdeal scan (2026-11-30 03:47 UTC) covered 500 Spot USDT markets, selected 60 book-qualified candidates and found **0/60** with qualifying recent trade activity; it recorded zero fetch/parse failures.
- The empty-result cache-expiry defect was corrected in PR #167 and deployed to the existing Worker at 100% on 2026-11-30 09:45:39 UTC (version `1329272c-342f-4826-a060-75d87619c5e2`). Only `src/tabdeal-dynamic-watchlist.js` was replaced; D1, all three Secret bindings, compatibility date and the one-minute Cron were preserved.
- After clearing the failed-refresh backoff, the first scheduled read at 09:49 UTC accepted the current upstream empty result. D1 now records source generation 2026-11-30 03:47 UTC, status `no_market_passed_book_and_activity_gates`, zero selected symbols, local expiry 09:49–10:04 UTC and `last_error_code=NULL`. The six core symbols remain the active Paper capture set; no dynamic market was added and no order was placed.
- This fixes cache freshness, not market opportunity: the upstream scan still found 0/60 book-qualified markets with enough recent local trading activity.
- Current D1 BTCUSDT local trade-derived one-minute candle coverage begins at 2026-11-27 04:19 UTC; it is only about three days old. BTCIRT and ETHIRT coverage begins on 2026-11-29. This is not enough local history to validate a 200-day regime filter or other long-horizon strategy.

### Latest five-family tournament — 2026-11-30 09:36 UTC

The latest local-liquidity track had five selected symbols, 4,402 synchronized 4h bars and 1,321 fixed out-of-sample bars. No strategy passed all promotion gates. Base-cost results:

| Family | Net return | Maximum drawdown | Order count |
|---|---:|---:|---:|
| Relative value | -23.77% | 26.58% | 76 |
| Momentum | -49.56% | 51.40% | 168 |
| Hybrid | -63.37% | 63.44% | 152 |
| Donchian breakout | -36.39% | 44.13% | 60 |
| Mean-reversion Spot | -60.97% | 60.97% | 174 |

All five families failed the base, moderate and severe cost promotion conditions; the reported FDR q-value for the local hypotheses was approximately 0.9982. The report's `paperReviewBlockReason` remains `retrospective_local_liquidity_selection_bias`, so even a future historical pass on this currently selected shortlist cannot directly promote to Paper.

The separate broad history-only track produced +34.15% base return for relative value, but also 34.82% maximum drawdown, only 51.2% positive excess-return windows, 110 orders and FDR q=1.0000. It is explicitly selected with retrospective history coverage and is **research-only**, not a Paper candidate.

### New BTC 200-day low-turnover screen

- A separate 200-day SMA / rising-30-day-slope BTCUSDT filter was added to the tournament report as `btcSlowTrendResearch`. It uses completed Binance Spot 4h candles, 20% exposure, next-bar execution and 40 bps/side fees plus 10 bps/side modeled slippage in the base case.
- The fixed OOS window was 2026-04-24 to 2026-11-30 (1,321 bars). The base case made one round trip, held 62.5 days, returned **-1.13% net**, and had 3.43% modeled maximum drawdown. Moderate and severe cases returned -1.23% and -1.41%. The same 20%-allocated BTC buy-and-hold comparator returned -4.61%, so the filter lost less but did not make money.
- This is not an untouched independent holdout: the common historical period had already been inspected for the earlier strategy research. It also uses Binance historical candles, not Tabdeal executable prices or local fill replay. It is not approved for Paper or live trading.

### Decision and next gates

**Keep automatic live trading disabled.** Neither the existing five families nor the new slow-trend filter has demonstrated positive, statistically credible, after-cost performance. The latest local forward signal sample is also negative after the confirmed commission rate. The live executor is not connected to the recurring Worker, and local Tabdeal 4h history is only a few days old.

1. Keep the 1-minute Tabdeal local trade capture healthy and verify that the two-hour history collector publishes a fresh dynamic watchlist; do not relax spread, depth, trade-freshness or continuity gates to force entries.
2. Continue testing pre-registered low-turnover hypotheses, but require a new independent holdout and a meaningful prospective Tabdeal-local Paper sample with measured fills, spread, slippage and the real 40 bps/side fee.
3. Keep IRT order sizing blocked until duplicate IRT balance rows are resolved by an authoritative response; keep IRT and USDT books, cash and PnL separate.
4. Only after strategy promotion, connect a live runner that derives risk from trusted balances, holdings, open orders and reserved funds; validates exact pair filters and execution-grade books; and persists order/position state with restart, partial-fill, cancellation and uncertain-submission recovery.
5. Keep the server-side kill switch and mandate loss/exposure limits independent of caller-supplied signal or risk-plan fields.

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
