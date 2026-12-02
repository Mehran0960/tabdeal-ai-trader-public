# Tabdeal AI Trader — operations checkpoint (2026-12-02)

## Executive status

The dual-market Spot observation and research runtime is deployed and collecting data. The system is **not approved for live execution**. No strategy passed all research gates, and no exchange orders, cancellations, transfers, or withdrawals were performed during this checkpoint.

## Production deployment

- Worker: `tabdeal-mvp-shadow`
- Deployed version: `3fe58873-11d1-4cb0-aa36-d5ec242cd255`
- Deployment: `6fc463bf-e2f3-4d12-92e4-5e2c484a12ce`
- Traffic allocation: 100%
- Cron: `*/1 * * * *`
- Existing D1 binding and the three secret bindings were preserved.
- Two Worker modules were updated from the reviewed `main` branch: the dynamic watchlist validator (rank cap 100) and one-minute retry for stale public watchlist source timestamps. Other 13 Worker modules were preserved byte-for-byte.

## Repository changes merged

- PR [#200](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/200): duplicate USDT/IRT balance row schema diagnostics, exposing field names only.
- PR [#210](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/210): expand public local-liquidity trade-activity discovery from 60 to 100 book-qualified candidates, without relaxing quality gates.
- PR [#211](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/211): retry only stale dynamic-watchlist source failures after one minute; other refresh failures retain the 15-minute backoff.
- Public Research CI passed after each merge.

## Dynamic market discovery

The successful history capture on 2026-12-02 recorded:

- 499 active Tabdeal Spot USDT markets discovered; universe coverage complete.
- 499 local Tabdeal order-book snapshots valid.
- 81 markets passed the existing local book gates and were checked for recent local trades.
- One market passed the complete recent-activity gates: `PEPEUSDT`, rank 24.
- The accepted watchlist contains one dynamic symbol. It remains a data-capture and forward-Paper discovery candidate only; it is **not** a buy signal or an order authorization.
- The deployed Worker accepted this new list and captured fresh PEPE trades. Its trade continuity epoch remained 0 with no recorded gap.

The first live capture was not enough to qualify PEPE for opportunity Paper. At the 2026-12-02 05:03 UTC read-only audit, only 11 of the latest 61 one-minute candles contained trades and 50 were no-trade minutes. The resulting no-trade ratio (~82%) exceeded the opportunity engine's 75% ceiling. Its stored opportunity signals remained Paper-ineligible.

## Dual-market opportunity scan

The latest inspected production snapshot at 2026-12-02 05:05:20 UTC showed:

- 9 markets evaluated (6 core USDT markets, 1 dynamic USDT market, 2 IRT markets).
- 3 ranked candidates.
- 0 Paper-eligible candidates.
- 1m, 5m and 15m local history were ready for all 9 markets; 1h, 4h and 1d were still warming for all 9.
- The top candidates were blocked by stale trade tape or excessive spread. Estimated round-trip friction was still greater than the observed short-horizon move.
- No dual-market Paper trades were completed and no position was open.

The separate IRT Paper canary contains one completed virtual BTCIRT trade (+191.6169 Toman realized) and one rejected entry; a single virtual trade is not a profitability sample. The legacy USDT Paper ledger contains only two virtual trades and is not sufficient evidence for strategy promotion.

## Prospective Tabdeal-local forward markout audit (05:18 UTC)

A read-only D1 aggregate of the persisted dual-market opportunity signals provides an early forward check using subsequent closed local Tabdeal 1m trade candles. It is not a fill simulation: the reference entry is the observed best ask, the exit is a future trade-candle close, and net markout subtracts the engine's estimated round-trip friction.

- 520 ranked signal records were stored: 387 USDT-quoted and 133 IRT-quoted.
- 476 records had a completed 5-minute forward markout at the audit time: 346 USDT and 130 IRT; 44 were still unmarked.
- USDT: average 5m gross markout -12.67 bps, average estimated friction 112.88 bps, average net markout -125.39 bps; 0 of 346 marked outcomes were net-positive.
- IRT: average 5m gross markout -26.06 bps, average estimated friction 135.00 bps, average net markout -160.63 bps; 0 of 130 marked outcomes were net-positive.
- No signal in this aggregate was Paper-eligible at capture time. The results are an adverse interim signal-quality/cost diagnostic, not realized PnL or a statistically mature strategy verdict.

The observed move that generated a signal is not a forecast of the next five minutes. These forward markouts currently show that the short-horizon momentum, scalp and volatility-expansion candidates have not demonstrated post-signal edge after modeled friction. Do not promote or live-enable them from this dataset.

## Historical strategy validation

The latest strategy-family tournament run [#46814057382](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46814057382) completed successfully but reported `no_family_passed_all_gates`.

- 4,405 synchronized 4h bars were available for the 20-symbol historical screen.
- The relative-value family had a positive base-cost historical return (+35.39%) but a 34.82% maximum drawdown; its moderate-cost return was +3.30% with 45.71% maximum drawdown, and severe-cost return was -39.90%. It failed the risk/consistency/false-discovery promotion gates.
- Momentum, hybrid, Donchian breakout and mean-reversion families lost heavily after modeled costs.
- The separate BTC 200-day trend/cash screen returned -1.13% in its base-cost out-of-sample segment and contained only one completed round trip.
- The separate 4h trend-pullback microcapital research remained research-only. All five symbols had negative base-cost out-of-sample and untouched holdout returns; for example BTCUSDT was -0.64% OOS and -2.29% in holdout.
- These historical screens use Binance reference candles, not Tabdeal fills. They do not prove executable profitability.

## Why the local-liquidity tournament shortlist is still warming

The 2026-12-02 05:01 UTC tournament artifact shows 323 markets with sufficient historical bars but zero markets yet qualified for the local-liquidity shortlist. The book snapshots are present in append-only history; they are not missing.

The blocker is temporal coverage: several core markets had three fresh samples spanning approximately 1 hour 54 minutes, just short of the registered 2-hour minimum. Many non-core markets had two recent samples only about five minutes apart because two collector runs occurred close together. The selector correctly rejects these samples rather than treating two near-simultaneous books as independent temporal evidence.

Keep the existing thresholds unchanged:
- at least two valid local book snapshots;
- at least two hours between the earliest and latest selected samples;
- latest book no older than 12 hours;
- median spread no greater than 35 bps;
- median two-sided top-five depth at least 1,000 USDT per side;
- at least 2,000 closed 4h history bars.

The normal two-hour collector cadence should add the missing temporal separation in subsequent snapshots. Do not lower this gate simply to make the tournament report appear ready.

## Fresh local-book selection and dynamic candidate refresh (05:23 UTC)

A repeat public-data capture completed successfully at 2026-12-02 05:21:46 UTC:

- All 499 active Tabdeal Spot USDT markets were re-discovered; all 499 local order books were valid, with zero failed depth requests.
- 80 locally book-qualified markets had complete recent-trade windows; there were zero activity fetch/parse failures.
- One non-core market passed the activity rules: `BNBUSDT` (rank 20), with a 17.92 bps spread, about 45,299 USDT two-sided top-five depth, two recent trades and about 171.71 USDT of quote volume in the five-minute window. This is a data-capture candidate only.
- The newly published watchlist in the `signal-history` branch therefore changed from the earlier `PEPEUSDT` candidate to `BNBUSDT`. The Worker cache still held the earlier source at the last audit before its normal 15-minute refresh interval elapsed; no refresh error was recorded. Do not treat the new symbol as captured by the Worker until its D1 watchlist state and trade-state table confirm adoption.
- The capture appended 499 local order-book records to the private-safe history branch; no new Binance 4h candles were needed, and no private endpoints, account data, API secrets, or orders were used.

The automatic strategy tournament run [#46816694362](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46816694362) ran against the refreshed local-book history at 05:23:23 UTC:

- The local-liquidity selector is now ready without fallback and selected the five core markets: BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT and DOGEUSDT.
- Across all 499 manifest markets, 5 qualified for the liquidity-ranked tournament shortlist, 318 still await adequate local-book sampling, and 176 still await sufficient historical candles.
- The five selected core markets had four valid local books each, with sample spans above two hours. The previous temporal-coverage blocker is therefore resolved for the core five.
- The selector still sets `retrospectiveSelectionBias=true` because current liquidity rankings are being applied to the historical period. Consequently the tournament explicitly blocks Paper review with `retrospective_local_liquidity_selection_bias`. Do not remove this block by relabeling the backtest.

### Updated historical strategy results

All six strategy families still failed every cost scenario and the multiple-testing gate. Base-cost out-of-sample results:

| Strategy family | Return | Maximum drawdown | OOS windows outperforming benchmark |
|---|---:|---:|---:|
| Relative-value rotation | -23.77% | 26.58% | 52.3% |
| Cross-sectional momentum | -49.39% | 52.11% | 40.9% |
| Trend + relative-value hybrid | -64.83% | 64.91% | 34.1% |
| Donchian breakout | -38.54% | 45.06% | 45.5% |
| Mean reversion | -60.76% | 60.76% | 38.6% |
| Slow dual momentum with BTC cash filter | -8.64% | 16.45% | 56.8% |

All six families had an FDR-adjusted q-value of approximately 0.9994, far above the registered 0.05 gate. Even the least-bad slow dual-momentum model had negative absolute OOS return, only one switch, and did not meet the minimum switch/window-outperformance requirements.

The separate BTC slow-trend screen remained negative (-1.13% OOS) with one completed round trip. The five-symbol 4h trend-pullback screen remained negative in both OOS and untouched holdout under base costs for all five symbols. These results do not support promoting any current strategy to live or Paper execution.

The next research step is point-in-time universe validation using timestamped local liquidity snapshots, rather than backtesting only the most recently liquid symbols. Keep all current execution, Paper-promotion, and risk gates unchanged.

## Worker adoption and live BNB trade-tape check (05:34 UTC)

The Worker subsequently fetched and accepted the published BNBUSDT watchlist entry:

- Watchlist source timestamp: 2026-12-02 05:22:42.763 UTC.
- Worker cache now references that source, selects `BNBUSDT`, and has no refresh error.
- The BNB trade poll completed at 2026-12-02 05:34:04.730 UTC. The latest actual trade returned by the endpoint was timestamped 05:26:08.931 UTC; the poll result was `stale_latest_trade`. Continuity epoch and gap count remained zero. The public endpoint is reachable, but the latest trade is no longer recent enough for entry eligibility.
- The recent local one-minute window contained 59 candles: 6 trade-active minutes, 53 explicit no-trade minutes and 9 trades in total. The no-trade ratio was approximately 89.8%, above the opportunity engine's 75% ceiling. BNB remains data capture only.
- The most recent dual-market opportunity snapshot visible at 05:34 UTC was generated at 05:30:14.266 UTC, before the BNB Worker poll. It evaluated 9 markets, ranked one DOGEUSDT candidate blocked by `trade_tape_too_sparse`, and had zero Paper-eligible candidates. Do not claim that this snapshot evaluates BNB.
- The dual-market Paper portfolio still had zero completed trades and no open position. Its recorded maximum drawdown was 0.4333% on virtual equity; this is a paper-state metric, not a result from live funds.

The dynamic watchlist refresh was expedited only by resetting its cached `last_attempt_at_ms` timestamp after verifying the source generation and absence of a refresh error. It caused the next scheduled Worker execution to fetch the newly published public list; it did not alter candidate thresholds, trading permissions, risk limits, balances, or orders.

## Account and execution boundary

The read-only account audit confirmed that signed Spot account access works, `canTrade=true`, and Maker/Taker commissions are each 40 bps per side. It also found duplicate USDT and IRT balance rows with no account/wallet discriminator fields. The balances therefore remain ambiguous and must not be summed or selected heuristically.

Live execution remains disabled. No market-order POST, order cancellation, transfers, withdrawals, or fund movement were performed. Do not activate live orders until:
1. a strategy passes untouched out-of-sample and prospective Tabdeal-local Paper gates after realistic costs;
2. local book sequencing and recovery are execution-grade;
3. USDT and IRT balances/quote units are unambiguous and separately reconciled;
4. durable order submission, partial-fill, cancellation, uncertain-outcome and restart-recovery lifecycle tests pass.

## Next engineering priorities

1. Preserve the current local book and trade capture cadence until the two-hour sampling window is met; rerun the liquidity-ranked tournament using the newly separated samples.
2. Continue prospective local 1m/5m/15m trade-derived capture and allow 1h/4h/1d history to warm naturally. No fabricated backfill or external-venue prices as Tabdeal fills.
3. Investigate the 40 bps-per-side cost hurdle and only retest strategy variants with pre-registered parameters and a fresh untouched validation window.
4. Keep the Worker in Shadow/Paper and retain the current risk limits and all fail-closed gates.


## Live Shadow/Paper follow-up (05:42 UTC)

A fresh read-only production check confirms that the Worker remains scheduled every minute (cron: */1 * * * *) and continues to poll local trade data. The opportunity engine's latest stored scan at 05:40:08 UTC evaluated 9 markets (7 USDT, 2 IRT), ranked 2 candidates and admitted **0** candidates to Paper. The 1m, 5m and 15m candles were ready for all 9 markets; 1h, 4h and 1d were still waiting for all 9.

### Candidate economics and blockers

| Candidate | Signal family | Observed move | Estimated round-trip friction | Move less friction | Paper result |
|---|---|---:|---:|---:|---|
| DOGEUSDT | Short-term momentum | +27.59 bps | 117.25 bps | -89.66 bps | Rejected |
| BNBUSDT | Volatility expansion | +14.83 bps | 112.51 bps | -97.68 bps | Rejected |

The friction estimate includes the account's 40 bps fee per side plus the current spread/latency assumptions. Both observed moves are far below modeled round-trip costs. DOGE and BNB also failed recent trade-tape quality checks at the 05:40 snapshot. BNB's later Worker poll did succeed at 05:42:05 UTC and captured a new trade timestamped 05:41:44 UTC, but this does not retroactively change the 05:40 opportunity snapshot or qualify the strategy.

The IRT markets remained blocked by spread_above_execution_limit. The engine reports successProbability as null because no strategy probability model has been calibrated; rank scores are research priorities, not win probabilities.

### Recent local trade activity

The latest available 60 one-minute candles per core/dynamic market showed the following activity. A no-trade minute is an explicit observed minute with no recorded local trade; it is not missing data.

| Market | Trade-active minutes | No-trade minutes | Trades |
|---|---:|---:|---:|
| BTCUSDT | 27/60 | 33/60 | 37 |
| BNBUSDT | 7/60 | 53/60 | 11 |
| DOGEUSDT | 2/60 | 58/60 | 2 |
| ETHUSDT | 3/60 | 57/60 | 3 |
| SOLUSDT | 4/60 | 56/60 | 4 |
| XRPUSDT | 5/60 | 55/60 | 5 |

The dual-market Paper portfolio still has zero completed trades, no open position, and zero realized PnL. The latest stored Paper decision was no_eligible_paper_candidate; there were no Paper events to reconcile.

### Execution boundary and next gate

The latest candidates remain explicitly blocked from live execution by unqualified strategy families, unverified local book delta/recovery semantics, missing durable multi-market order lifecycle, and the absence of reconciled read-only account balances inside the opportunity engine. No live orders, cancellations, transfers, withdrawals, balance mutations, or permission changes were made in this follow-up.

**Decision:** keep Shadow/Paper running with all thresholds unchanged. Do not force an entry, lower activity/spread gates, or enable live trading to manufacture an operational trade. Continue collecting prospective local data until the higher timeframes warm, then rerun point-in-time and untouched out-of-sample validation. A Paper trade should occur only after every existing eligibility gate passes; a live trade additionally requires all execution blockers to be closed.


## Prospective data quality follow-up (06:02 UTC)

### Signal markout update

A read-only D1 aggregate at approximately 05:52 UTC contained 535 opportunity signal rows. Across the resolved forward price-observation horizons, there were zero net-positive observations at 5m, 15m or 60m. The aggregate mean net markouts were approximately -135.66 bps (5m), -136.81 bps (15m) and -135.27 bps (60m). These are not exchange fills, realized PnL or independent statistical observations; signals may overlap in time and symbol. They nevertheless provide no support for promoting the current short-horizon families.

### Reconstructing missing ETHUSDT 1h context from local data

The runtime had persisted 1m Tabdeal-local trade-derived candles but only a short 1h table history. A bounded historical repair was performed for ETHUSDT only, using the existing local 1m D1 rows:

- Source: 4,602 persisted Tabdeal-local 1m rows covering 2026-11-29 00:00 UTC through the last fully closed hour at 2026-12-02 06:00 UTC.
- Validation: each reconstructed hour required exactly 60 closed consecutive minutes, aligned to the UTC hour, one continuity epoch, valid OHLC ranges, explicit complete/no-trade minute semantics, positive traded-minute and total trade counts, positive summed base/quote volumes, and valid source update timestamps.
- Outcome: 72 consecutive valid 1h candles from 2026-11-29 06:00 UTC through 2026-12-02 06:00 UTC; 53 missing rows inserted, 2 incomplete hour windows rejected, 0 invalid complete groups, and 0 all-no-trade groups.
- Each reconstructed row's created_at_ms is the maximum updated_at_ms across its 60 source minutes, preserving the conservative time at which its source data became available. No external-venue prices, fabricated candles or account data were used.
- The repair affected only the ETHUSDT 1h research-history table. It did not alter 1m sources, 4h/1d history, opportunity thresholds, paper risk, trading permissions, account balances or Worker code.

This reconstruction is current-regime/history context only. Because some original 1m rows were captured after their minute close, reconstructed 1h rows must not be used as if they were all available at their historical candle close in backtests or point-in-time strategy validation. The separate prospective local validation clock remains governed by actual source update timestamps.

The latest opportunity snapshot available at 06:00:23 UTC preceded this repair and therefore still reported 0/9 markets ready on 1h; it must not be cited as evidence that the repair failed. The next scheduled opportunity scan is the first valid check of runtime adoption. Paper promotion and live trading remain blocked independently by after-cost strategy results and execution-readiness gates.

### Execution boundary

The dual-market Paper portfolio remained at zero completed trades, zero realized/unrealized PnL and no open position at the last inspected snapshot. No exchange order, cancellation, transfer, withdrawal or fund movement occurred. Keep live execution disabled and all entry-quality thresholds unchanged.


## Spot fee and maker-only execution feasibility (06:03 UTC)

The official Tabdeal Spot API documentation currently lists Spot order types as LIMIT, MARKET and STOP_LOSS_LIMIT. The Spot order parameter table documents side, type, quantity, timestamp, signature, symbol/tabdealSymbol, client order ID, price and stopPrice; it does not document postOnly or Spot timeInForce. The timeInForce parameter shown elsewhere in the documentation belongs to the separate FAPI endpoint, not Spot.

The most recent read-only account audit recorded Maker and Taker commissions at 40 bps per side. Therefore:
- A Spot LIMIT order does not reduce the account's modeled commission rate by itself.
- A passive-looking LIMIT order cannot be assumed to be maker-only or guaranteed not to cross the book from the documented Spot contract.
- Any future execution-cost model must include the same 40 bps fee per side unless a fresh signed account audit proves a changed commission.
- Do not implement or backtest a maker-only edge based on undocumented postOnly behavior. Any maker experiment requires explicit exchange confirmation or a safe, separately reviewed capability test, plus measured local fills and cancellation/partial-fill behavior.

References: official Tabdeal API documentation, Spot order submission / parameter schema and Spot account information example. The account audit result is specific to this account and is separate from the documentation's illustrative account response.

This finding does not change order code, order permissions, risk limits, or the live-trading kill switch.


## Runtime confirmation after ETHUSDT 1h repair (06:05 UTC)

The first scheduled dual-market scan after the strict 1h repair consumed the reconstructed history successfully:

- Snapshot: `dual-market-v1:5987305`, generated 2026-12-02 06:05:19.768 UTC.
- 9 markets evaluated; 0 ranked candidates; 0 Paper-eligible candidates.
- 1h coverage improved to 1 ready market of 9. ETHUSDT was `ready` with 72 consecutive bars against the 50-bar requirement; its 1h regime was `transition` / neutral, not directional confirmation.
- 4h and 1d remained insufficient for all 9 markets. Their history requirements were not relaxed.
- The dual-market Paper state updated with this snapshot: 0 completed trades, 0 realized/unrealized PnL, no open position, and `no_eligible_paper_candidate`.
- Execution remained Paper-only: live trading disabled, automatic live trading disabled, zero exchange orders and no funds moved.

This confirms the local repair reached the production opportunity evaluator. It improves the quality of current ETHUSDT regime context; it does not create a strategy edge, backtest result, eligible entry or live authorization.

### Forward markout update

A later read-only aggregate contained 538 opportunity signal records. It had 489 resolved 5m markouts, 455 resolved 15m markouts and 439 resolved 60m markouts. There were zero net-positive outcomes in each resolved horizon; average net markouts were -135.66 bps (5m), -136.89 bps (15m) and -136.02 bps (60m). Signals may overlap in time and symbol, and markouts are future price observations rather than fills or realized PnL. Treat these as adverse diagnostic evidence, not an independent-trade statistical sample.
