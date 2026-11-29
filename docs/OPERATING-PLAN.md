## Verified account and scanner readiness update — 2026-11-29

- Signed read-only Tabdeal Spot account audit completed successfully. Account type is `SPOT`, `canTrade=true`; IRT is listed and the free IRT balance is positive. Free USDT and BTC balances are also positive. Only boolean presence flags are retained; no balance amounts are logged or committed.
- The account-level Maker and Taker schedule is confirmed at 40 bps (0.40%) per side. This makes the fee input known, not the realized execution cost: spread, book reconstruction, partial fills and slippage remain additional costs and must be measured per symbol.
- The broad watcher covers IRT/Toman and USDT markets as separate quote-unit groups. Its latest 3-minute post-merge probe received updates for all 1,017 active Spot symbols (507 IRT, 510 USDT), with no market omitted by the safety cap. The run is a coverage check, not a strategy-profit test.
- The probe remained `warming_up` because repeated 3-minute push probes leave gaps and do not produce 16/61 contiguous one-minute bars. The workflow now runs a 70-minute continuous session after scanner-code changes, enough to build 60-minute windows when updates are continuous. Scheduled sessions remain 335 minutes.
- The report exposes per-quote readiness counts for symbols with 16 and 61 contiguous bars, fresh latest bars, fresh books, complete market rules and a fresh USDTIRT liquidity bridge. This separates data warm-up from lack of market opportunity.
- The IRT balance and quote denomination are verified, but IRT is not yet enabled in the deployed Worker Paper engine. The USDT Paper ledger must never receive IRT/Toman values. Implement and forward-test a separate IRT Paper ledger before any live trade can be promoted.

## Current execution mandate and IRT unit status — 2026-11-29

- Tabdeal Spot market quote asset `IRT` is denominated in Iranian Toman (`TOMAN`), not Rial. Official API examples show BTCIRT order price × executed BTC quantity = cumulative IRT quote notional; the exchange records the trading fee in IRT. Live USDTIRT/BTCIRT books independently corroborate the Toman scale. Do **not** apply the external-UDF Toman→Rial ×10 normalization to native Tabdeal IRT prices, balances, quantities, turnover or order values.
- Keep `USDT`, `BTC` and `IRT/TOMAN` in separate ledgers and signal groups. Only use a fresh, narrow-spread USDTIRT book to normalize an IRT depth threshold into USDT-equivalent liquidity; it does not convert an IRT trade, balance or PnL into USDT.
- Standing owner mandate: automated Spot `BUY` and `SELL` orders are authorized in both USDT-quoted and IRT-quoted pairs without per-order confirmation. This is not authorization for margin, leverage, shorting, withdrawals, transfers or unbounded notional. Live execution remains blocked until strategy promotion, asset-specific balance/settlement, pair filters, applicable fees, executable book/fill semantics, independent risk caps, idempotent order reconciliation and stop-management gates all pass.
- The current deployed Cloudflare Paper portfolio is USDT-denominated only. IRT is included in broad public discovery, but it must first receive an independent IRT-denominated Paper cash/position/fee/PnL ledger and private read-only confirmation of the account's IRT asset availability/settlement. Never mix IRT quantities with USDT cash or use the Rial conversion factor as an order-price adjustment.
- Known public API metadata: IRT pairs are Spot-enabled; account asset availability and account-level restrictions remain a separate private read-only check. The account-level Maker/Taker observation is 40 bps per side; confirm the applicable fee for IRT orders before any live order.

## IRT denomination and liquidity bridge verified — 2026-11-29

- Current live Tabdeal `exchangeInfo` identifies IRT-quoted Spot pairs. Live `USDTIRT` and `BTCIRT` depth snapshots show IRT prices are on the Iranian-Toman scale. Their implied BTC/USDT cross-price was approximately 60,255, close to the simultaneous native BTCUSDT book around 60,035–60,072; independent exchange-data references corroborate Tabdeal IRT as Toman, not Rial.
- Do not multiply/divide native Tabdeal IRT prices, quantities or quote notional by ten. One Toman is ten Rials; use that factor only for user-facing Rial display or comparison with an IRR-denominated source.
- The public scanner now classifies IRT as a verified quote unit but never merges IRT returns into the USDT group. IRT liquidity is normalized using a fresh, narrow-spread `USDTIRT` midpoint, requiring the same minimum USDT-equivalent top-five depth on both sides. A missing/stale/wide FX bridge blocks IRT qualification rather than weakening the depth gate.
- Private account balance denomination and settlement availability still require a read-only account check. No IRT order path or Worker Paper ledger is activated by this change; the current Worker Paper accounting remains USDT-only. All watch candidates remain non-authorized.

---

## Full-market multi-family signal discovery — 2026-11-29

- Extended the public, credential-free Tabdeal Spot watcher from 30 to 120 retained one-minute midpoint bars per symbol (two-hour bounded history).
- Added independent provisional candidate families for cross-sectional momentum, 60m/15m/5m trend continuation, 15-minute midpoint breakouts and volatility expansion. Existing relative-value reversal remains unchanged.
- The new discovery observations include estimated round-trip friction and explicit provenance; the observed-move/cost ratio is historical diagnostic only, never expected return. They require actual Tabdeal trade-tape confirmation and retain `tradeAuthorized=false`.
- IRT is verified as Iranian Toman for public market analysis. IRT remains in its own quote group; a fresh USDTIRT midpoint converts only the minimum depth hurdle into native IRT. The IRT watch candidate still cannot trade, and the USDT-denominated Worker Paper ledger remains separate until an IRT-denominated Paper engine and read-only account-balance check are implemented.
- The wide scanner stays on standard GitHub-hosted runners in this public repository; Cloudflare D1 is reserved for the limited local Paper/market-validation set. Do not expand one-minute D1 polling until account-level reads and writes have materially more headroom.
- First post-deployment signal windows warm up from fresh data. No existing historical holdout was retuned, no strategy was promoted, no Cloudflare Worker or D1 schema was changed, and live execution remains disabled.
- See [Full-market Tabdeal Spot signal discovery](FULL-MARKET-SIGNAL-DISCOVERY.md).

---

## Paper candle continuity and quota follow-up — 2026-11-29

- Fixed a live data-ingestion defect: successful Tabdeal trade polls could leave empty minutes absent from the candle table. Added guarded `no_trade` candle filling only across short (≤90s) successful-poll gaps with a verified contiguous prior candle, matching continuity epoch, and a real prior close. Long gaps, missing anchors, epoch changes, and conflicting rows remain blocked.
- Added regression tests for safe quiet-minute filling and refusal of long-gap/missing-anchor repair. GitHub CI `46249222809` passed.
- Deployed Cloudflare Worker version `25` (`c3477711-5048-4ebf-ab3d-ac115fe9fc18`) at 100% traffic. Verified the D1 binding and all three existing secret bindings were preserved. Previous version `24` remains available for rollback.
- Rebuilt the latest 240 closed 1-minute candles for all seven active local Spot symbols. A post-repair production query confirmed exactly 240 rows for each symbol, with **zero minute gaps and zero continuity-epoch gaps**. No-trade bars carry the last observed real close and zero trade volume; they do not represent fabricated trades.
- Latest BTC Paper evaluation has usable 240-bar data but returned `WAIT` because EMA trend alignment was not confirmed. Several less-active symbols remain ineligible because their actual recent trade count / last-trade freshness gates do not pass. No exchange order, live trade, or funds movement was made.
- The Filo dispatcher's Cron Trigger was corrected to `*/2,3,13,23,33,43,53 * * * *`, preserving every-two-minute OfferChin polling and meeting the Filo branch's `minute % 5 === 3` condition. The next Goushibaaz dispatch completed successfully, but no video was selected because none met the minimum independent sample and measured-velocity gate. This is a content-eligibility decision, not a quota failure.
- Keep the one-minute capture cadence and strict Paper data-quality / strategy gates. This repair improves data continuity; it does not demonstrate profitability or authorize live trading.

---

## Quota-protection follow-up — 2026-11-29

- Rechecked Cloudflare Workers Free quota state: 4,068 Observability events (2.0% of daily limit), status normal; Tabdeal D1 was at 1,864,038 rows read (37.3%) and 25,673 rows written (25.7%) at the measurement point.
- Added and production-verified D1 indexes for 30-day Paper retention and unresolved forward-Paper Markout selection. Query plans now use indexed range searches; the Markout lookup avoids a temporary sort. No trading logic, signals, entry criteria, or order permissions changed.
- Kept the one-minute public trade capture and five-minute Paper evaluation cadence intact. Full Tabdeal Worker observability remains enabled; secondary Workers retain 10% log sampling.
- Corrected the Affilio dispatcher's Cron Trigger so it preserves even-minute OfferChin checks while also hitting the minute % 5 == 3 condition required by the Filo dispatch branch.
- This reduces avoidable quota pressure but cannot guarantee immunity from provider limits, D1 growth, exchange throttling, or outages. Live trading remains gated by the existing statistical, data-quality, portfolio-risk, and execution-readiness checks.

---

## Mean-reversion research family added — 2026-11-29

- Added a fifth, long-only Spot research family: rising EMA(200), Cutler RSI(2) ≤ 5, and a close at least 0.30% below rolling 20-bar VWAP. Exit on recovery to SMA(5), RSI(2) ≥ 70, loss of the rising EMA(200) regime, or six 4h bars maximum hold.
- This family is evaluated with the same three costs, identical OOS windows, global FDR correction (now 15 hypotheses), and unchanged drawdown/consistency gates. It is not a recommendation or a live signal.
- Feature values use completed candles; simulated orders execute at the next 4h open. Historical results cannot promote directly to live; prospective Paper validation remains separate.

## Standing trading authorization and dynamic sizing — 2026-11-29

- The owner has granted standing authorization for both BUY and SELL execution. No separate owner confirmation is required for each order once the autonomous live engine is activated and all gates pass. The mandate is stored in [STANDING-LIVE-TRADING-MANDATE.md](STANDING-LIVE-TRADING-MANDATE.md) and `config/live-trading-mandate.json`.
- **1.50 USDT is not the project-wide order-size policy.** Future autonomous sizing must be dynamic and risk-based; an order may be below or above this reference amount when the portfolio risk budget, available balances, current positions, open orders, stop distance, fees and local book justify it.
- **Implementation gap:** the BUY script accepts `TABDEAL_ONE_SHOT_QUOTE_AMOUNT`, but the current GitHub Actions workflow does not expose a quote-budget input and therefore still runs with the 1.50 USDT default. The workflow also retains manual per-run confirmation. This legacy helper is not the autonomous multi-asset engine; the standing mandate does not bypass its current behavior.
- Regardless of authorization, the future engine must enforce current free balances, venue MIN_NOTIONAL/LOT_SIZE/PRICE_FILTER rules, market status, fresh local depth/spread/slippage, fees, open-order reconciliation, idempotency, partial fills and kill switches.
- On 2026-11-29, the latest five-family tournament had no hypothesis passing all 15 strategy/cost FDR and risk gates. The forward-Paper portfolio had no open position or fill events. Therefore automatic strategy-driven live trading remains disabled until prospective validation and audited execution gates pass. WAIT/no-trade remains valid.
- No trade is justified solely to demonstrate activity. Do not trade when signals are stale, incomplete, unlicensed, statistically unqualified, or when local spread/depth/fees erase the expected edge.


## Latest four-family tournament outcome — 2026-11-28

- Four families (relative value, momentum, hybrid, Donchian 55/20) were compared across the same fixed OOS window, 5 local-liquidity-qualified symbols and a separate 20-symbol history-only track. All 12 local strategy/cost hypotheses failed; every q-value was approximately 0.9999.
- The broad relative-value base case returned +31.58% but had 34.82% max drawdown, -43.32% severe-cost return and q≈0.9999. It remains research-only and cannot be promoted.
- The complete results, order turnover and frictionless diagnostics are archived in [the four-family report](research/2026-11-28-four-family-strategy-screen.md).
- The account Maker/Taker rates were verified via signed read-only GET at 40 bps each. No live order or funds movement was attempted.

## Independent Donchian breakout family — 2026-11-29

- Added a fourth pre-registered long-only Spot strategy family, 55/20 Donchian channel breakout, to diversify the logic beyond the three existing EMA-trend-conditioned relative/momentum families.
- Entry: closed 4h close exceeds the highest high of the prior 55 closed bars by at least 0.10 ATR(20). Exit: closed 4h close falls to or below the lowest low of the prior 20 bars. Rotation to a different fresh breakout requires a six-bar minimum hold and at least 0.50 ATR stronger breakout strength.
- Channel bounds use only prior bars; ATR includes the current completed bar. Signals execute at the next bar open under the same fee/slippage model as other families. No intrabar forward-looking fill is introduced.
- The family is evaluated across base/moderate/severe costs, with the global Benjamini-Hochberg correction expanded to all 12 strategy/cost hypotheses. Existing drawdown, net-return, equal-weight, minimum-trade, window-consistency and FDR gates are unchanged.
- These are fixed research parameters, not a claim that the strategy is profitable. No parameter tuning is performed against the inspected OOS holdout. Paper promotion remains blocked pending all gates and a separate point-in-time / prospective validation.

## Dual-track research — 2026-11-29

- The tournament runs a primary shortlist using Tabdeal-local two-sided liquidity and a second independent history-coverage shortlist (up to 20 symbols) when it adds symbols beyond the local shortlist.
- The local track is the only one with current local-book qualification; the broad track is explicitly discovery-only and remains Paper-blocked because its universe is selected retrospectively from currently available history.
- The two reports are stored separately in `historyCoverageResearch`; broad results never replace or alter the primary local-track status, candidate list or promotion gate.
- If the local track has fewer than three qualified symbols, the primary switches to the existing `degraded_history_only` mode; the broad track is not run twice. If fewer than three history-qualified series exist, the tournament reports `data_not_ready`.

## Research-history fault isolation — 2026-11-29

- A malformed candle, symbol/base mismatch, or conflicting duplicate quarantines only that instrument's entire history series for the current tournament. Clean symbols continue through the shared aligned-history screen.
- Valid early-closed or currently open candles are excluded without being forward-filled; their gaps remain visible. No synthetic bar is created.
- Malformed JSONL lines and non-object records are skipped with bounded file/line diagnostics in the tournament artifact; they no longer abort unrelated history analysis.
- After quarantine, at least three clean, sufficiently aligned symbols are still required. If fewer remain, the report is `data_not_ready`; thresholds are not relaxed.
- The report includes invalid-record counts, quarantined symbols and reason codes so a degraded result is visible rather than silently presented as complete.

## Independent components and failure domains — 2026-11-29

- Every collector, provider adapter, market-universe builder, research engine, strategy tournament, sentiment feed, Paper ledger and reporting job is an independently scheduled/failable component. No provider outage may cancel unrelated collection or evaluation jobs.
- Shared contracts are versioned and explicit: provider, venue, instrument, base/quote units, interval, event/capture timestamps, completeness/freshness, provenance, rights status and schema version. Persist source-specific data before any cross-source join.
- Missing optional sources degrade only the dependent feature and must be reported as unavailable; they must never be silently imputed, forward-filled or treated as agreement. Required local execution evidence (Tabdeal market rules and fresh local order book) remains mandatory for any execution assessment.
- Kraken is non-blocking context for the Shadow monitor. Its outage leaves trend context UNKNOWN, while Tabdeal local market capture remains usable. Research qualification remains a separate mandatory promotion gate.
- Binance is optional history enrichment; Alternative.me is optional daily sentiment context; Bitycle is pending written technical, rights and pricing confirmation. No one provider is a global prerequisite.
- GitHub Actions jobs must not depend on unrelated workflow success except for true data lineage. Failure of a downstream consumer must not prevent upstream collectors or sibling consumers. Use isolated concurrency groups and bounded retries.
- No change in this resilience work authorizes live orders, weakens strategy gates, or changes the one-minute local capture cadence.
# Read-only account fee verification — 2026-11-28

- Signed GET `/account` returned HTTP 200, account type `SPOT`, and `canTrade=true`.
- Account-level commission fields returned `makerCommission=40` and `takerCommission=40`, normalized as **40 bps (0.40%) per filled order**. This confirms the current account's Maker and Taker rates at the audit time; it does not prove a future tier cannot change.
- GET `/openOrders?symbol=PAXGUSDT` succeeded and returned zero open orders.
- GET `/order` used only the fixed synthetic client ID and returned documented API code 1204 (order not found), as expected.
- Audit run: [46194026207](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46194026207). Only signed GET requests were sent; no POST, cancellation, transfer, withdrawal or funds movement occurred. Balance values, order details and credentials were not extracted or logged.
- The tournament base fee is now aligned with the observed 40 bps account rate. Slippage remains a conservative model assumption and must still be measured from actual local fills before any live promotion.

# Forward-Paper portfolio bot — 2026-11-28

## Historical strategy universe selection — 2026-11-29

- The strategy-family tournament does not use alphabetic ordering to choose its limited 20-symbol research sample.
- Eligible symbols must have at least 2,000 valid closed Tabdeal-paired Binance Spot USDT 4h history bars, active Tabdeal market metadata with complete order rules, and at least two fresh successful Tabdeal order-book snapshots spanning two hours within the preceding 12 hours.
- The ranking is based only on Tabdeal local median spread and the weaker of bid/ask top-five depth, with a balance adjustment. Binance quote volume, Binance trade count, and external-venue rankings are never used as local liquidity proxies.
- A market can remain in the full observation universe while being excluded from order-ready tournament selection. This preserves discovery coverage without treating missing filters or weak liquidity as executable.
- The shortlist uses current local liquidity to select symbols for a retrospective backtest. It is not a point-in-time historical universe and therefore has survivorship/look-ahead bias. Even if a strategy passes the historical statistics, this shortlist cannot promote it to Paper. Point-in-time universe reconstruction and independent prospective validation are mandatory before Paper review.
- If fewer than three symbols satisfy the local-book requirements, historical research continues using up to 20 currently listed Tabdeal symbols with at least 2,000 complete closed 4h history bars. The report marks `degraded_history_only`, `fallbackUsed=true`, `localBooksReady=false` and keeps Paper promotion blocked. This fallback does not fabricate or substitute local liquidity evidence. If fewer than three history-qualified symbols exist, the tournament reports `data_not_ready`.

## Market-universe architecture correction — 2026-11-28

- Tabdeal active Spot metadata is the sole authority for the local USDT Spot observation universe. Markets with incomplete order filters remain visible for observation but are flagged not order-ready. The collector no longer requires a Binance listing, Binance 24h turnover, or Binance trade count for a Tabdeal market to be included.
- Binance is optional historical-candle enrichment only, capped separately at 400 symbols. If Binance is unavailable, the collector still records the Tabdeal market universe and local books; those symbols simply have no external 4h history and cannot enter history-dependent tournament tests.
- The local observation cap is 1,200 markets and reports incomplete coverage if exceeded. Market ordering is deterministic by symbol, not by external exchange volume. Local book liquidity remains the only venue-specific liquidity evidence.
- IRT and other non-USDT quote markets remain separate; IRT is observation-only until its denomination and settlement semantics are verified.
- This removes Binance as a prerequisite for local market discovery and local book capture. It does not make Binance a trading venue and does not authorize orders.

- GitHub Actions quota guard: the strategy-family tournament is triggered by successful dynamic-history completion, so its separate four-hour cron was removed to prevent duplicate runs. Sanitized research artifacts now retain for 7 days; append-only signal-history remains the durable record.

- Quota guard: the Worker keeps its one-minute public-trade capture cadence, but the persistent portfolio evaluator is gated to five-minute UTC boundaries. This cuts its repeated D1 state/signal reads by approximately 80% without weakening the one-minute candle continuity collector. The quarter-hour shadow scan remains separately gated.

- Added `src/tabdeal-paper-bot.js` as a persistent single-position, long-only virtual portfolio engine. It reuses the established risk calculator and paper order-book walker; it does not read account credentials or submit exchange orders.
- The deployed `tabdeal-mvp-shadow` Worker now has a source change to run one serialized Paper portfolio tick after its per-symbol data/signal jobs. D1 persistence is defined in migration `0006_tabdeal_paper_bot.sql`; the status route is `GET /market-data/paper-bot`.
- Registered virtual seed: 100 USDT; risk 0.25% per entry; max exposure 20%; daily-loss stop 2%; maximum drawdown stop 20%; account-verified Maker/Taker commission 40 bps per filled order; latency buffer 5 bps; max slippage 25 bps; max spread 30 bps; min two-sided depth 1,000 USDT within 0.25%; stop 2 ATR; target 3R.
- Risk, capital, slippage and spread values are Paper assumptions, not the user's exchange balance or risk settings. The 40 bps per-order commission is verified against the current account-level Maker/Taker fields by a signed read-only audit. At most one virtual long position is held. Exits that cannot be fully filled in the local book stay pending; no simulated fill is fabricated.
- **Not promoted to live:** previous historical strategy screening has zero candidates that pass all research gates. The new Paper portfolio tests the operational loop and will require completed forward trades and net-of-cost evaluation before any separate strategy review. Do not loosen gates to manufacture trades.
- Safety invariant: `liveTradingEnabled=false`, zero exchange orders, no private account requests, no credentials, and no movement of funds.

# Operating plan

## Production verification — 2026-11-27 07:00 UTC

- The lightweight Tabdeal BTCUSDT Shadow Worker is deployed as `tabdeal-mvp-shadow`, with its D1 binding present, observability enabled, and a 15-minute Cron. Its read-only health endpoint is `GET /health`.
- First observed post-hardening scan: **2026-11-27T07:00:33.294Z**. Kraken XBTUSD supplied 720 contiguous closed 4h candles (no detected gaps); the local Tabdeal BTCUSDT book was fetched in 699 ms. The snapshot reported a 13.485 bps spread, 11,075.31 USDT bid depth and 124,233.21 USDT ask depth within 0.25% of mid. Both sides independently passed the 1,000 USDT minimum.
- The observed market regime was `SIDEWAYS`; the worker correctly returned `WAIT` because no research-qualified strategy exists. The report showed `fresh=true`, no source errors, no private credentials used, no account read, no order attempt, zero exchange orders and no funds movement.
- PR [#38](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/38) fixed the Shadow gate so bid and ask depth are checked independently; the fix was deployed to the Worker and the subsequent scheduled scan passed.
- PR [#39](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/39) mirrored the two-sided depth requirement into the shared Paper entry engine. Its CI passed **161/161 tests**, and the post-merge main CI passed. The matching private-core PR [#52](https://github.com/Mehran0960/nobitex-ai-trader/pull/52) remains open because that repository's CI reported failure; its job log could not be retrieved, so it has not been represented as passing or merged.
- The historical research gate remains unchanged: 180 tested hypotheses, 171 available OOS results and **zero candidates passing all promotion gates**. The Shadow monitor is operational, but Paper promotion and live trading remain disabled. Do not loosen the research thresholds to manufacture trades.
- PR [#41](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/41) added the guarded Tabdeal Spot SELL OCO protective-exit adapter (submit, lookup and cancel); CI run [45957154554](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45957154554) passed **169/169 tests**. It validates three unique client IDs, stop/limit price ordering, approved risk plans and owner/live gates, and never repeats an uncertain OCO POST. The adapter is code-only: it is not connected to the Shadow Worker, the live gate remains closed, and no OCO/order was sent.
- Latest observed Shadow health check returned HTTP 200 and fresh=true; scan 2026-11-27T07:15:33.211Z. Local BTCUSDT spread was 9.082 bps; bid and ask depth independently passed. The decision remained WAIT, with zero qualified strategy candidates, zero credentials/account reads and zero orders.
- Official Tabdeal Spot market docs currently list /trades as a public recent-trades endpoint with a maximum limit of 1,000 and no time-range pagination parameters; the documented Spot public WebSocket market topic is @depth@2000ms (order book). The same docs do not list a Spot Kline/OHLC endpoint. Therefore capped recent trades must not be treated as complete 4h history. A Tabdeal-local forward-Paper candle ledger must fail closed on coverage gaps until the exchange confirms a supported OHLCV or public trade-stream/history interface. See https://docs.tabdeal.org/.
- Next gate: verify the private Tabdeal account read path and account-specific fee/permission data without exposing balances in logs; then design a Tabdeal-local forward-Paper ledger. No live execution is permitted until a strategy passes validation and the Paper ledger demonstrates stable net performance.


## Project boundary

**Lean MVP (2026-11-27):** Tabdeal Spot BTCUSDT only; closed Binance Spot BTCUSDT 4h candles for signal context; fresh Tabdeal Spot REST depth and exchange metadata for local execution checks; fixed EMA20/EMA50 long-only rule; one daily 4h research screen. See [Lean MVP](LEAN-MVP.md).

Tabdeal Spot is the only intended execution venue. International public market data is the signal-discovery input. These roles must stay separate: a Binance/Kraken/CoinGecko observation is not an executable Tabdeal quote or an order instruction.

The shared research, risk, price-unit and paper-simulation core is maintained in coordination with the private nobitex-ai-trader repository. See [Repository relationship and shared components](REPOSITORY-RELATIONSHIP.md). Do not duplicate or silently fork shared logic.

## Verified current state — 2026-11-26

- **International sources:** Binance Spot and Kraken Spot public GET probes work from GitHub Actions. Kraken's DOGE/USD pair uses the XDGUSD alias; no USD/USDT price conversion is inferred. CoinGecko remains optional.
- **History capture:** configured every 15 minutes at minute 05/20/35/50. The 3,650-day backfill [run 45882198498](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45882198498) completed with 94,988 Binance closed candles, 14,400 Kraken candles, 5/5 Tabdeal USDT books, 14,400 cross-venue comparisons and zero source/series errors. It appended 22,828 records and recognized 100,965 duplicates. A separate `event=schedule` incremental capture [run 45882707895](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45882707895) also succeeded with zero source errors; scheduled history delivery is now independently observed.
- **Research cadence (historical, superseded):** the prior four-horizon diagnostic was configured hourly. The lean MVP PR changes the active workflow to one daily 4h-only screen. The final four-horizon report [run 45884191273](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45884191273) completed successfully at 2026-11-26 19:33 UTC and read 124,639 historical records. A separate `event=schedule` research run [45884697969](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45884697969) also completed successfully with the same no-candidate outcome; scheduled hourly research is now independently observed.
- **Research coverage:** 95,330 selected closed Binance Spot USDT candles across BTC/ETH/SOL/XRP/DOGE and four intervals: 14,660 (15m), 43,860 (1h), 21,909 (4h), 14,901 (1d). Nineteen of 20 asset/timeframe profiles were research-ready and fresh; all five symbols were ready intraday, while daily SOL remained short of the pre-registered minimum.
- **Strategy screen (historical diagnostic, not the active schedule):** 180 fixed hypotheses (5 assets × 4 timeframes × 3 long-only strategies × 3 cost scenarios), one global Benjamini-Hochberg correction across the entire family, exact sign tests, 60 sequential non-overlapping OOS windows per eligible symbol/profile, and an 80/20 discovery/untouched-holdout split. All 180 hypotheses were represented; 171 had enough OOS history, while 9 daily SOL hypotheses were `data_not_ready`. **Zero candidates passed.**
- **Daily history and integrity:** the 3,650-day backfill completed in [run 45882198498](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45882198498), collecting 94,988 Binance closed candles, 14,400 Kraken candles, 5/5 Tabdeal USDT books, 14,400 cross-venue comparisons and zero source/series errors. It appended 22,828 records and recognized 100,965 duplicates. BTC/ETH/XRP/DOGE each had enough daily history for the 250-bar train plus 60 non-overlapping 30-bar OOS windows; SOL had 2,298 daily candles, below the approximately 2,563-bar requirement, so its nine daily hypotheses stayed untested. Two daily candles on 2018-02-08 (BTC and ETH) closed before the full 24-hour interval; they were excluded explicitly and the resulting gap was preserved. The final report records two exclusions. No missing bar was synthesized.
- **Net-positive OOS results:** 15m 0/45; 1h 1/45; 4h 4/45; daily 27/36 available (9 daily SOL hypotheses had insufficient history). Overall, 32 of 171 available OOS results were net-positive, but **none passed the complete research gates**. Best daily raw return was DOGE EMA base +19.162%, but global q=0.484, only 52.38% of OOS windows beat the benchmark, worst-window drawdown was 3.057%, and the untouched holdout returned -1.118%. This is a clear example of why an attractive backtest return is not sufficient. The strongest 4h XRP Donchian base returned +2.445%, but q=0.1143 (>0.05) and benchmark-outperformance window rate was 57.41% (<60%). The 4h XRP moderate case returned +0.910% with q=0.0152, but its untouched holdout returned -0.137%. The 1h XRP Donchian base case returned +0.569%, but worst-window drawdown was 1.595% (>1%) and holdout -1.319%. All cost inputs remain provisional assumptions, not verified Tabdeal fees.
- **Decision:** forward Paper for Tabdeal remains **blocked**: zero candidates passed, actual account maker/taker fees and permissions have not been retrieved via the private read-only account workflow, IRT denomination remains unverified, and local book sequence/fill semantics are incomplete. Do not force a Paper trade or loosen gates to create activity. Live execution is not implemented and remains disabled; exchange orders remain zero.
- **Human signal-source triage:** the named leads are documented for manual review only. The current Shayan public sample is 25x SHORT/futures with an exchange-referral promotion; Cheragh's public page shows futures examples and referral-gated VIP access; Khaneh Mali's public evidence is mostly promotion/copy-trading; Behrooz is macro commentary; Bitycle is more promising as a local market-data API vendor than as a signal feed. None is qualified for order generation. See [Social signal discovery](SOCIAL-SIGNAL-DISCOVERY.md).
- **Telegram compliance:** no bulk scraping, indexing, archiving or automated ingestion of Telegram public-channel content for AI/ML research. Use only provider-authorized feeds/exports with explicit rights; public visibility is not permission.
- **Tabdeal signal-page freshness:** the latest observed scheduled run [45784659336](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45784659336) succeeded operationally but its source page was ~18h 55m old and only 10/14 rows were returned; it was correctly marked stale and excluded from trading research. This source is not a social-channel feed.
- **Auxiliary data shortlist:** corrected runner probe [45866076255](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45866076255) passed one-off endpoint/schema checks for Coin Metrics Community, DefiLlama and Alternative.me Fear & Greed. Coin Metrics Community and DefiLlama remain excluded from recurring calls and model features because current terms do not clear this automated trading-research use absent written permission. Alternative.me explicitly permits commercial use with attribution. Its collector was merged in PR #20; initial push-triggered run [45867859878](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45867859878) succeeded on 2026-11-26, returning 3,217 daily observations through 2026-11-26 and appending all 3,217 into 106 monthly JSONL partitions. The daily cron is configured for 06:10 UTC; a scheduled event has not yet been independently observed. A 24-hour historical availability lag is enforced. CoinGecko's full Demo market-data API was not tested; CoinGecko Demo and FRED full data require registered API keys; CoinGlass API is paid. No paid provider is approved. See [AUXILIARY-DATA-SOURCES.md](AUXILIARY-DATA-SOURCES.md).
- **Latest evidence:** [final 180-hypothesis report](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45884191273) · [report artifact](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45884191273/artifacts/15148638461) · [3,650-day backfill](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45882198498) · [scheduled incremental history capture](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45882707895) · [CI 134/134](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45884191277).

## Stage 1 — international source discovery (initial reachability complete; ongoing quality monitoring)

Build a read-only source matrix and probe the sources from the actual GitHub Actions runtime:

1. **Binance Spot public market data** — already integrated as the primary external OHLCV research source and market-structure input. Keep this lane unauthenticated and Spot-only.
2. **Kraken Spot public REST/WebSocket** — already integrated as the independent OHLC, trade and order-book cross-check. Keep quote currencies distinct; do not infer USD/USDT conversions.
3. **Tabdeal local Spot** — remains the only execution venue and the only source of executable local quotes, order-book depth, pair rules and eventual order eligibility. The IRT unit and book sequence/snapshot semantics are still unresolved.
4. **Alternative.me Fear & Greed** — the only new auxiliary source cleared for recurring context collection. PR #20 is merged; initial push-triggered history capture succeeded with 3,217 daily records. Daily schedule delivery still needs to be independently observed. Use only as BTC-focused context, with attribution and a full 24-hour historical lag; never as a stand-alone entry signal.
5. **CoinGecko Demo / CoinMarketCap Basic / FRED** — optional later sources requiring registered API keys. Do not add them without a measured coverage gap and a separate key/terms review.
6. **Bitycle Cap Business API** — a promising vendor lead for Iranian-exchange metadata and OHLCV, including Toman pairs; API-key access is required and pricing, Tabdeal coverage and data-retention rights remain unverified. Request a free sandbox/quote before any integration.
7. **Social/Telegram sources** — named channels are human-review leads only. Do not scrape, bulk collect or archive Telegram messages for AI/ML research absent Telegram-required permissions/consents. Only consider direct provider-authorized feeds/exports with explicit rights. See [Social signal discovery policy](SOCIAL-SIGNAL-DISCOVERY.md).
8. **Coin Metrics Community and DefiLlama** — one-off response-shape probes passed, but their current terms do not clear this automated trading-research use. Exclude from recurring workflows and model features unless written rights are secured. See [Auxiliary data sources](AUXILIARY-DATA-SOURCES.md).

For each provider, record official documentation, terms, rate limits, authentication requirements, symbol coverage, quote currency, timestamp units, historical depth, pagination, data freshness, GitHub Actions reachability, failure modes and fallback behaviour. The core discovery path uses no-key Binance Spot Market Data Only and Kraken public Spot market-data endpoints. CoinGecko is optional; its current free Demo access requires a Demo API key, so defer it unless a concrete research need justifies it. No paid API, account, transfer or private exchange secret is required for the initial path. Network reachability must be demonstrated in the real workflow runtime; do not assume that browser access or local access proves runner access.

## Stage 2 — normalize and cross-check against Tabdeal (partially complete)

Persist timestamped source observations with immutable provenance and explicit units. Validate candle close times, OHLCV invariants, gaps, duplicates, out-of-order rows, pagination completeness, reconnect behaviour and source freshness. Never fill missing bars merely to make a continuous chart.

Map only the same underlying asset and quote currency when comparing venues. Keep USDT, USD, IRT, RIAL and TOMAN distinct. Where quote currencies differ, require a separately verified conversion/reference and measure the local basis; otherwise mark the comparison unusable. Use external feeds to discover candidates, then confirm the candidate on Tabdeal with a fresh local Spot book, spread, depth, fees, minimum notional/lot size and verified price units. An external price must never be passed to the Tabdeal executor as if it were local.

Continue collecting Tabdeal public Spot order-book observations for local validation. Current depth-stream diagnostics remain provisional until Tabdeal confirms snapshot/delta and sequence semantics. The currently tested Binance-style Spot @trade/@aggTrade topic names were rejected; do not guess undocumented Tabdeal topics or substitute a leveraged/FAPI stream.

## Stage 3 — pre-registered strategy research (original 135-hypothesis intraday screen completed; daily profile now registered)

Evaluate deterministic hypotheses on sufficiently complete, timestamp-aligned multi-source history. Compare against simple trend/momentum and matched naive baselines. Use chronological train/validation/untouched holdout splits, walk-forward evaluation, multiple-testing correction, and realistic fees, spread, slippage, latency, partial fills and liquidity constraints. The new `1d` profile uses 250 train bars, 30-bar non-overlapping tests, 60 OOS windows and a global Benjamini-Hochberg correction across all four horizons. It is not eligible until each series has at least 2,563 closed daily bars; insufficient history must remain unavailable rather than reduce the sample floor. Order Block/SMC concepts remain optional unproven hypotheses; they are not a predetermined strategy or a reason to relax evidence requirements.

## Stage 4 — forward paper trading (lean MVP; experimental only, not live-authorized)

Only promote independently validated candidates. Run a continuous forward Paper ledger using Tabdeal-local prices and order-book evidence, with restart/reconciliation, stale-data, duplicate-order, daily-loss, drawdown and kill-switch tests. Report net return, drawdown, trade count, exposure, costs and comparison to suitable benchmarks. A no-trade result is valid.

## Stage 5 — capped live pilot (adapter foundation in this public PR; not deployed, enabled or authorized)

Requires all data and strategy gates to pass, written verification of Tabdeal account/API permissions and terms, a separately audited fail-closed execution adapter, independent reconciliation, hard risk limits and the standing owner authorization recorded in [STANDING-LIVE-TRADING-MANDATE.md](STANDING-LIVE-TRADING-MANDATE.md). No per-order confirmation is required after the autonomous engine is activated. Never enable leverage, shorting, margin, transfers or withdrawals as part of this Spot project.


## Relative-asset rotation implementation — 2026-11-27

- PR [#77](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/77) was merged to the main branch as f9fa14d39e9e214e9de29f7a6e76b52569909f62. CI run [46044884624](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46044884624) passed **286/286 tests** and syntax checks.
- Added a scheduled, research-only relative-asset rotation workflow: [run 46044997958](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46044997958). It evaluates BTC, ETH, SOL, XRP and DOGE against one synchronized 4h history; it uses Binance candles for signals and Tabdeal-local books for execution-context/Paper fills. It does not read account balances or submit exchange orders.
- The initial pre-registered strategy did **not** pass its promotion gate. Untouched holdout results: base -20.39% net return / 20.94% max drawdown; moderate -20.75% / 20.90%; severe -21.08% / 21.08%. It did outperform equal-weight buy-and-hold in all three cost cases, but remained loss-making and exceeded the 20% drawdown limit. Forward Paper was therefore not promoted, no virtual orders were created, and no Paper capital was allocated.
- At the first run, all five Tabdeal books were older than the 30-minute Paper limit because the rotation workflow and history collector started concurrently. The collector then succeeded in [run 46044997960](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46044997960), appending fresh books with five bid/ask levels for each of the five symbols, valid Spot filters, and no source errors. Subsequent 4h runs will consume these fresh local book observations.
- Latest closed 4h candle in the initial report: 2026-11-27 08:00 UTC. No asset currently passed both the relative-value entry and absolute-trend confirmation filters, so there was no current signal either.
- **Decision:** retain the strict no-promotion gate. Do not tune against the already inspected holdout or loosen the drawdown/return requirements to force activity. The scheduled job continues to report research results; a separately pre-registered candidate family and a fresh forward validation period are needed before any Paper promotion can be considered. Live trading remains disabled and exchange orders remain zero.


## Expanded full-universe live-watch verification — 2026-11-27

- PR [#80](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/80) merged to main as d95970325f61ef7a723369db77335b25efd7c25b. The merge CI run [46049594480](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46049594480) passed **300/300 tests**.
- The new watcher now includes both quote groups independently: USDT markets are compared with USDT markets; IRT markets are compared only with IRT markets. IRT is explicitly quote-unit-unverified and observation-only. The market cap is 1,200.
- Expanded live probe [run 46049725106](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46049725106) discovered and subscribed to **1,017/1,017 active Spot markets** (510 USDT, 507 IRT). It received 80,766 valid WebSocket depth messages over 182.3 seconds; all symbols emitted at least one valid message, 41 subscription batches were acknowledged, and there were zero rejected subscriptions, invalid messages, ignored messages, reconnects or symbols without updates. Mean event lag was 139.6 ms; maximum was 709 ms.
- The final snapshot showed 87/510 USDT markets meeting the provisional spread <=35 bps and top-five depth >=1,000 USDT on both sides. In the IRT group, 32/507 met the spread <=35 bps filter; IRT depth is evaluated in IRT quote units against each market's minimum notional, never converted to USDT.
- No recognized sequence/update-ID field was exposed for any of the 1,017 markets. Snapshot/delta semantics remain unverified; this data is not execution-grade.
- The 3-minute probe did not warm the 16-minute contiguous history required for an opportunity scan, so the latest status was warming_up and no candidate was reported. No real orders, virtual orders, account reads or fund movements occurred. Rolling state for all 1,017 markets was checkpointed successfully.
- The watcher is scheduled every 5 minutes, with a 335-minute maximum observation session per GitHub-hosted run. This is near-continuous best-effort monitoring, not a guaranteed 24/7 real-time daemon; GitHub limits hosted jobs to six hours and documents that scheduled runs can be delayed or dropped. See the [GitHub Actions limits](https://docs.github.com/en/actions/reference/limits) and [workflow schedule syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
- **Decision:** data coverage is now operational across the current full Spot universe, but the system is still a watcher, not an auto-trader. Live swaps remain disabled until order-book synchronization semantics, quote-unit definitions, verified fees, profitable out-of-sample/forward evidence, the two-leg SELL/BUY executor, and failure reconciliation are all proven.



## Continuous full-universe market watch — 2026-11-27

- The initial self-triggering `workflow_run` experiment was rejected by GitHub Actions before any job started; it was removed rather than left deployed.
- The active design uses a five-hour cron cadence for 335-minute observation sessions. Because the concurrency group permits one running and one pending run, the next session waits for the current one to finish instead of creating a backlog of many stale 335-minute runs. A push to watcher code still starts a short probe; manual `workflow_dispatch` remains available.
- Concurrency remains serialized and rolling market history is checkpointed to `signal-history`. The current cap remains 1,200 active Spot markets; the latest verified probe covered 1,017/1,017.
- This is best-effort near-continuous monitoring, not a guaranteed 24/7 daemon: scheduled-run delays/drops, runner startup, hosted-runner limits and exchange disconnects can still create gaps. The watcher is observation-only; no account balances are read and no exchange orders or funds movements are performed.
- **Next gates before any automated swap:** confirm Tabdeal order-book snapshot/delta and sequence semantics; verify quote-unit settlement and fee schedule; establish a fresh profitable forward-Paper record after costs; then separately implement and audit balance-aware two-leg execution, partial-fill recovery, idempotency and hard risk controls. The 20% drawdown limit is not relaxed.

## Five-family OOS screen — 2026-11-29

Run: https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46216933072

- The updated tournament ran five pre-registered long-only Spot families across three cost cases (15 hypotheses) on 20 synchronized 4h markets, with 2,529 aligned closed bars and 759 fixed OOS bars.
- No family passed all gates. FDR q-values were approximately 0.99992. The current-liquidity universe was selected retrospectively from today's book samples, so Paper review was additionally blocked by `retrospective_local_liquidity_selection_bias`.
- Mean-reversion Spot (rising EMA(200), Cutler RSI(2) ≤ 5, close ≥0.30% below rolling VWAP(20), exit on SMA(5)/RSI(2)/trend/6-bar maximum hold) returned -52.75% in the base cost case, -75.48% moderate, and -93.41% severe. Base-case max drawdown was 54.02%; OOS outperformance windows 36%; FDR q≈0.99992. It is rejected for now.
- All four existing families also returned negative net results in all three cost cases. Do not select or tune a family based on this OOS sample; a fresh pre-registered hypothesis and an untouched validation period would be required.
- The tournament used public history only: no private account data, no Paper execution, no exchange order, and no movement of funds.



## Standing BUY/SELL authorization — 2026-11-29

- The owner has granted standing authorization for both BUY and SELL decisions/orders, without waiting for separate confirmation for each order. It remains in force until explicitly revoked or replaced.
- Scope is Tabdeal Spot using existing free assets. Margin, futures, perpetuals, leverage, shorting, borrowing, loans, deposits, withdrawals, transfers, API permission changes and external-venue execution remain excluded.
- The project-wide order-size policy is dynamic portfolio-risk sizing; 1.50 USDT is only a historical reference. The legacy BUY script supports an environment override, but the current workflow leaves it at the 1.50 USDT default and retains manual confirmation.
- Existing project risk defaults remain 0.25% planned loss per entry, 20% maximum gross exposure, 2% daily-loss stop and 20% portfolio drawdown stop.
- Standing permission removes the per-order approval wait only after the autonomous engine is activated. It does not bypass strategy, data, execution, liquidity, balance, idempotency, reconciliation, kill-switch or loss-limit gates.
- The latest 2026-11-29 five-family OOS screen had zero passing families and the forward-Paper ledger had no fills. Automatic live execution therefore remains disabled until the full activation checklist in the standing mandate passes.


## Full-coverage opportunity radar — 2026-11-29

- The full Spot watcher covers the current supported active-market universe and now preserves **all** fresh, market-rule-ready asset observations in its report rather than truncating the asset table to 20 rows.
- Within each quote-unit group, it now emits every asset that passes the pre-registered provisional relative-value/reversal/liquidity criteria, not only the single most underperforming target. The legacy `candidate` property remains the highest-ranked candidate for backwards compatibility; `candidates` and each `quoteGroups[].candidates` carry the full qualifying set.
- This is a market-discovery/observation improvement only. All candidates retain `tradeAuthorized:false`; the depth stream still lacks verified snapshot/delta sequence semantics, and the historical five-family tournament had no strategy passing all OOS/FDR/risk gates. It does not activate or authorize orders.
- The new tests assert that multiple qualifying targets are retained and that valid assets beyond row 20 remain visible. The monitor continues to label recent relative-price gaps as historical observations, not forecasts of future profit.


## Dynamic live Spot portfolio allocator — 2026-11-29

- Added `src/live-portfolio-allocator.js`, a pure sizing and eligibility layer. It does not place or cancel orders and is not connected to the live executor.
- It ranks only explicitly qualified candidates and sizes from the 0.25% per-entry planned-loss limit, 20% total gross exposure, free USDT after entry fees, stop distance and current venue lot/notional/tick filters. It has no project-wide fixed 1.50 USDT cap.
- It checks freshness, local book semantics, quote-unit verification, data rights, point-in-time universe, exchange Spot rules, spread, signal age, fee/slippage-adjusted edge and open-order state. It rounds quantities down and blocks rather than rounding up below MIN_NOTIONAL.
- The standing BUY authorization is consumed without per-order confirmation, but the mandate's `automaticLiveTradingEnabled` flag remains required. It remains false until the strategy and execution activation gates pass.
- The module returns a sizing proposal only. It has no network access and makes no live exchange order. Its tests are included in CI. See [Dynamic live portfolio allocator](DYNAMIC-LIVE-PORTFOLIO-ALLOCATOR.md).


## Point-in-time Tabdeal market-universe history — 2026-11-29

- The continuous full-Spot watcher now builds one timestamped snapshot at each configured rolling-state checkpoint (the workflow currently configures 60 minutes) and at the end of each run.
- Daily JSONL files are stored under `data/tabdeal-market-universe/YYYY-MM-DD.jsonl` on `signal-history`, alongside but separate from the rolling candle state.
- Every snapshot preserves the contemporaneous supported active Spot universe, quote units, trading and Spot permissions, venue lot/minimum/tick rules, current spread/depth evidence, per-symbol update counts, book freshness, observed sequence fields and provisional candidate summary. Missing/stale book values remain missing/stale.
- Capture IDs make append writes idempotent. Daily file size is bounded to 96 snapshots; corrupt history, conflicting duplicate IDs and path traversal fail closed. Shared-branch publication uses pull/rebase/retry and never force-pushes.
- All rows are explicitly non-execution-grade because book snapshot/delta semantics remain unverified. IRT remains unverified/observation-only. Snapshots do not contain private account data or credentials and do not place orders.
- This is prospective-only. It does not repair the retrospective market-universe bias in the already-run tournaments. The new point-in-time dataset must accumulate before a future OOS re-run can claim time-correct universe selection. See [Point-in-time Tabdeal market history](POINT-IN-TIME-MARKET-HISTORY.md).


## Dynamic Tabdeal local-liquidity watchlist — 2026-11-29

- The four-hour Tabdeal-first history capture now derives a separate shortlist from the same complete point-in-time snapshot of all 500 active USDT Spot markets and their local order books.
- Core Paper symbols are left in the existing capture lane. Up to 20 additional symbols are ranked by the weaker of bid/ask top-five USDT depth, discounted by local spread.
- A market only qualifies with a complete universe, active Tabdeal Spot status, verified quote unit and order filters, a book no older than 15 minutes, spread ≤35 bps, and at least 1,000 USDT top-five depth on **each** side. The output expires after eight hours.
- Binance turnover and external prices are not used in the ranking. IRT is excluded from this USDT shortlist. Missing/stale/illiquid books are rejected and counted explicitly.
- The collector writes `data/dynamic-tabdeal-rotation-universe/latest-watchlist.json` on `signal-history`. It is a discovery/Paper watchlist only; the deployed Worker still uses its existing six-symbol candle/Paper allowlist until a separately tested and deployed rotation/coverage consumer is added.
- No live order path, account endpoint, credential or Cloudflare deployment was added. Existing strategy promotion gates and the standing owner authorization remain unchanged.


## Dynamic Tabdeal local liquidity plus actual trade activity — 2026-11-29

- The discovery shortlist first ranks a complete point-in-time set of active Tabdeal USDT Spot markets using only local REST book snapshots: minimum of top-five bid/ask depth, discounted by spread.
- For the top 60 book-qualified candidates, the collector makes spaced public Tabdeal `GET /trades` requests. A final market must have a fresh last trade (≤3 minutes), at least two trades and at least 100 USDT local quote turnover in the last five minutes.
- The latest-trade page is unpaginated and capped at 1,000 records. If it is full and the oldest returned trade is still inside the five-minute window, that window is marked incomplete and the market is rejected.
- Up to 20 active markets are written to `data/dynamic-tabdeal-rotation-universe/latest-watchlist.json` on `signal-history`. The output is discovery/Paper-only and expires after eight hours. Missing/stale activity, non-USDT denomination, incomplete market coverage or insufficient local book depth vetoes the symbol.
- The Worker integration is implemented on branch `codex/dynamic-watchlist-worker-integration-2026-11-29`, pending CI review, D1 migration `0008_tabdeal_dynamic_watchlist_state.sql` and deployment. The Worker validates the schema, expiry, local market/book/activity thresholds and explicit no-trade-authority flags before caching the public shortlist in D1; it refreshes at most once per 15 minutes, selects at most two additional Canary symbols, prioritizes any open Paper position, and falls back to the six core symbols on invalid, expired or unavailable data.
- After deployment, the scheduled capture combines the six core symbols with up to two additional Canary symbols, evaluates forward Paper signals and keeps an open Paper position in the polling set even if a later shortlist removes it. This implementation expands only local data capture and Paper; it does not add an order-submission route or change the live-trading activation flag. Worker CPU/subrequest and D1 usage must still be measured against the actual Cloudflare plan before production rollout.
- This is market coverage improvement, not a strategy signal or proof of profitability. No live orders, private account reads or fund movements are added.


## Production dynamic-watchlist canary deployed — 2026-11-29

- PR [#137](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/137) merged after successful CI. D1 migration 0008 is applied and verified.
- Cloudflare Worker `tabdeal-mvp-shadow` deployed version `42fe7824-982a-4054-8468-770bda49b4b4` at 100%; existing one-minute Cron, D1 DB binding and three Secret bindings were preserved.
- Runtime canary is capped at six core + at most two dynamic symbols; the validated snapshot currently adds only SUIUSDT. Initial SUI poll: `baseline_started`; no signal, Paper fill, live order or funds movement.
- Reduced D1 row reads by making 240-minute backfill recovery-only (new continuity epoch or poll gap >90s) and evaluating Paper only every five-minute boundary with duplicate-candle suppression.
- D1 Free daily row-read exhaustion was observed in production on 2026-11-28. New code directly addresses redundant reads, but full-day consumption must be measured after rollout before declaring the resource issue resolved.
- Live execution remains disabled because no strategy has passed historical/out-of-sample and prospective Paper promotion gates. Standing BUY/SELL mandate does not override those gates.


## Final post-repair verification — 2026-11-29 10:00 UTC

- All seven local USDT Spot Paper symbols now have a continuous 240-minute candle window: zero minute gaps and zero continuity-epoch gaps. The live Worker is v25 and the repair is running under the existing strict freshness/activity gates.
- The latest BTC evaluation is `WAIT` (`trend_alignment_not_confirmed`) with data quality `usable`; this is an expected no-trade outcome, not a pipeline error. Other low-activity symbols remain blocked when real trade freshness/activity is insufficient.
- D1 usage is 44.1% of daily reads and 32.6% of daily writes; Observability is 2.1% of its daily event allowance. Quota protection remains below its 70% warning threshold.


## Paper Markout index audit — 2026-11-29

- Audited the production query plans for both the unresolved Markout queue and the 60-minute pending-observation gate. Both use the existing composite index `idx_tabdeal_local_paper_pending`; the partial `idx_tabdeal_local_paper_markout_pending` was not selected.
- Removed the unused partial index in production and recorded the reproducible change in migration `0011_drop_unused_paper_markout_index.sql`. Rechecked both plans after removal; they continue to use the composite index with bounded indexed searches.
- No signal, fee, data-quality, risk, poll-cadence, or order-execution logic changed. Live trading remains disabled; the forward-Paper portfolio has no events or open position at this check.


## Worker v27 — delayed Paper evaluation recovery — 2026-11-29

- Fixed a scheduling race where a symbol that had not exposed its final closed minute bar by the first five-minute Cron boundary could miss that evaluation until the next boundary.
- Each successful poll now retries the exact latest five-minute evaluation candle; it must exist as a closed one-minute candle and be no more than 120 seconds past its close. Indicator input is bounded at that candle, so future candles cannot leak into the signal.
- The persistent Paper portfolio is run immediately after a new symbol evaluation is recorded, in addition to the normal five-minute cadence. Existing data-quality, fee, spread, depth, signal-age and risk gates are unchanged.
- Production Worker v27 is active at 100%; CI passed. D1 and three secret bindings, 100% observability sampling, invocation logs, and the every-minute Cron were verified after upload. Live trading remains disabled.
- Cloudflare D1 usage and other projects' schedules were audited; current consumption did not justify reducing Goushibaaz or OfferChin resources.


## Worker v28 and restored BTC/ETH coverage — 2026-11-29

- Recovered 13 missing minute bars in the recent 240-minute windows of BTCUSDT and ETHUSDT through the existing recent-trade backfill, using exchange trade history; both windows now have 240 closed bars and a single continuity epoch.
- Kept the 5-minute Paper evaluation window bounded by the most recent eligible closed candle, with a 120-second maximum delay.
- Updated data-quality classification so a verified terminal `no_trade` candle is acceptable only when the full 240-minute window is continuous, the last actual trade is fresh, the 60-minute and 15-minute trade-count thresholds pass, and the 60/240-minute no-trade ratios remain within 75%.
- Added a unit test for a verified terminal no-trade bar. CI passed. Worker v28 is active at 100% traffic with DB/secrets, 100% logs, and per-minute Cron preserved.
- Paper only; no live orders, balances, or account permissions were changed.


## Worker v29 — D1 backfill optimization — 2026-11-29

- Routine poll recovery now prefers a 60-minute recent-trade window for poll gaps up to one hour. If the exchange response cannot prove complete 60-minute coverage, it retries using the original 240-minute window.
- New epochs, gaps longer than one hour, and invalid/negative poll-clock gaps continue to use 240 minutes first. This reduces repeated D1 reads without weakening recovery coverage.
- CI passed; Worker v29 is deployed at 100%. Live-trading remains disabled. No changes were made to Filo or OfferChin.
- At the first post-v28 evaluation (11:10 UTC), BTC, ETH and XRP were data-quality usable but remained WAIT because trend alignment was not confirmed. No Paper position or trade was opened.


## Forward-Paper Markout latency correction — 2026-11-29

- Historical D1 review found two eligible signal references (BTCUSDT and XRPUSDT) whose 5m/15m/60m price observations remained null because the first real-trade close arrived more than three minutes after the target.
- The Paper Markout resolver now accepts the first real-trade closed minute up to 15 minutes after each target, stores actual elapsed milliseconds, and retains an 80-minute pending/entry-exclusion window.
- Diagnostics now report timely and delayed counts/averages separately; observations delayed by more than three minutes are excluded from strict target-horizon averages and win rates. Valid `no_trade` carry-forward bars remain ineligible as exit prices.
- Unit coverage exercises delayed actual-trade resolution, the elapsed-time field, the wider pending window, and the 15-minute hard cap. This changes measurement only: no strategy threshold, exchange order, live-trading flag or portfolio risk limit is changed.

## OOS evidence, full-universe watch and Markout findings — 2026-11-29

- The latest five-family 4h tournament used 2,530 synchronized closed candles across 20 USDT symbols, with 759 OOS bars and 25 non-overlapping windows. No family passed promotion gates. At base cost assumptions, total OOS returns / maximum drawdowns were: relative value −36.72% / 37.54%; momentum −78.56% / 79.67%; hybrid −43.02% / 43.85%; Donchian 55/20 −78.51% / 81.08%; and Spot mean reversion −39.17% / 45.30%. Moderate and severe cost cases were worse. These are historical research results, not Tabdeal fill results: the candle source is Binance, fees/slippage are provisional, and symbol selection by current local liquidity creates retrospective selection bias.
- The continuous public Spot watcher covered all 1,016 active exchange markets (510 USDT and 506 IRT), with no rejected subscriptions, all 1,016 receiving updates, about 108 ms mean event lag, and 30 one-minute bars retained per symbol. Its final observation found no provisional relative-value candidate. IRT quote denomination is unverified and IRT candidates remain observation-only; local depth snapshot/delta and sequence semantics remain an execution blocker.
- The forward local EMA Paper signal engine remains observation-only: the current portfolio has 100 USDT virtual cash, no position, zero portfolio fills/events, and live trading disabled. Two older signal-level references (BTCUSDT and XRPUSDT) passed the signal/book gates; all six delayed actual-trade markouts were negative under the base assumed costs. This small sample is a warning, not a statistically conclusive performance estimate. No strategy is approved for live execution.
- Worker v30 improves delayed Markout collection without changing signals or execution. The next work is a new prospective, Tabdeal-local validation period, point-in-time market selection, verified quote/fee and order-book semantics, and more robust cost/latency/fill modelling. No candidate can be promoted by tuning against the already inspected holdout.


## Transaction-cost sensitivity discovered in the five-family tournament — 2026-11-29

- The frictionless-only diagnostic showed mean reversion at +130.51% gross return, +137.94 percentage points versus equal-weight, and 14.94% maximum drawdown; hybrid was +1.86% gross. These diagnostics are explicitly excluded from FDR and promotion gates and are not executable performance estimates.
- With the base assumed costs, mean reversion fell to −39.17% total return and 45.30% maximum drawdown; hybrid fell to −43.02% and 43.85% drawdown. Moderate and severe cost cases deteriorated further.
- This identifies turnover and execution friction as a major failure mode. The correct next hypothesis is a separately pre-registered lower-turnover design with Tabdeal-native spread/depth, actual fee tier, and prospective forward observations. Do not retrofit parameters against this already-consumed OOS set.


## Open-position stop monitoring — 2026-11-29

A real-time operational review of the first virtual BTC position found that its stored best Bid was already below the model stop, while the closed-trade candle low had not reflected that move. The previous manager only checked candle low and was scheduled primarily every five minutes. This was not acceptable for an automated execution path.

The Paper manager now:
1. Runs every minute while a virtual position is open (flat-state candidate creation remains on the existing 5-minute boundary).
2. Checks a fresh executable best Bid after latency buffer against the stop, independently of stale/degraded indicators.
3. Requires fresh valid analytical data for trend/target decisions, but does not let stale analytics suppress stop monitoring.
4. Refuses new Paper entries when the modeled executable Bid is already below the post-fill stop.
5. Fill-tests a stop against fresh bid depth, slippage and exchange quantity/notional rules; insufficient executable liquidity leaves the position explicitly pending rather than inventing a fill.

This was discovered and corrected in the virtual Paper environment. It did not create an exchange order or move user funds. Live trading remains disabled.


## First forward Paper lifecycle and v31 stop-monitor proof — 2026-11-29

- A BTCUSDT forward Paper entry at 11:45:09 UTC was closed at 11:55:08 UTC by the v31 executable-Bid stop monitor. Full 0.000338 BTC exit was estimated using current bid depth: average 58,951.859325 USDT. Net realized Paper PnL −0.22498508 USDT; virtual cash after close 99.77501492 USDT. Portfolio is flat again, and the ledger contains the corresponding BUY and SELL events.
- This is a verified end-to-end Paper execution and risk-management cycle only. It is one losing sample and is not grounds for enabling live trading.
- The first post-v31 scheduled Worker invocation (11:55 UTC bucket) succeeded: 1 request, 9 subrequests, 100,509 microseconds CPU, zero runtime errors.


## Confirmed Tabdeal fee floor and entry rejection — 2026-11-29

The signed read-only account audit confirmed Maker/Taker commissions are both 40 bps per side. The Paper entry manager now evaluates the entire weighted TP ladder against those real account costs before opening any new virtual position:
- 80 bps round-trip fees (40 bps on entry + 40 bps on exit),
- 5 bps additional modeled exit-latency buffer,
- at least 20 bps net weighted target return after those costs.

This invariant-based filter is deliberately applied to the complete weighted ladder, not to an arbitrary signal indicator. It prevents entries whose target structure cannot mathematically cover costs. It is not a forecast of the realized exit or an expectancy guarantee. Existing open-position management is unchanged; all of this remains Paper-only, and no exchange orders are submitted.


## Confirmed-cost gate and refreshed dynamic-market evidence — 2026-11-29

- Account Maker/Taker commissions are both 40 bps per side. The Paper entry planner now requires weighted TP-ladder proceeds to cover 80 bps round-trip fees, 5 bps exit-latency margin and at least 20 bps further net cushion. This rejects economically infeasible orders before a virtual position is opened.
- Main CI: 470 tests passed, including explicit under-cost rejection and viable-ladder acceptance tests. Worker v32 deployed at 100% at 12:12:37 UTC; all bindings and 1-minute schedule verified.
- Dynamic Spot rotation history refreshed from the exchange-local universe: 500 USDT Spot markets and 500 order books inspected; 60 activity candidates sampled; one symbol (MINAUSDT) passed the dynamic five-minute activity filter. Its 33.3976 bps spread exceeds the Paper engine's stricter 30 bps cap; do not lower that cap to force a candidate.
- D1 usage at 12:14 UTC was 2,466,252 reads (49.33%), 43,711 writes (43.71%), 9,715,712 bytes. Read growth over the preceding three minutes was 1,893 rows. Continue monitoring; do not reduce market polling or 100% Tabdeal audit telemetry without evidence of approaching the actual daily cap.


## Dynamic-watchlist rank contract bug — 2026-11-29

The refreshed public snapshot correctly ranks up to 60 order-book candidates, but the Worker runtime validator incorrectly compared each selected row's rank against the maximum *output list length* (20). As a result, a qualified symbol ranked 21–60 could be rejected even when the final shortlist contained fewer than 20 rows. The validator now separates the 20-symbol output ceiling from the 60-book-candidate rank ceiling. A regression test reproduces the actual MINAUSDT rank-50 record and verifies that rank 61 is still rejected.

This does not loosen liquidity, activity, quote, freshness, spread, safety or execution gates. It only fixes the rank's meaning. Paper's separate 30 bps spread limit remains stricter than the dynamic shortlist's 35 bps discovery limit.


## Runtime watchlist validator repair and v33 deployment — 2026-11-29 13:58 UTC

- Compared the deployed Worker v32 commit with tested `main`. The runtime validator still used the older candidate-rank ceiling, while the latest dynamic shortlist selected `MINAUSDT` at rank 50 of the 60-book shortlist. That candidate was rejected despite passing the published spread, depth, trade-count, quote-volume, and market-rule checks. The already-tested main fix accepts selected candidates ranked anywhere within the 60-book shortlist.
- Uploaded the seven-module Worker bundle from `main` as Worker v33 (version/deployment ID `2c92776e-be28-47f2-8d2c-713f08a3604a`), annotated with commit `a013b932d9e9ceb4cbbc1e76f85769e317641f85`. The upload preserved D1 `DB`, `TABDEAL_API_KEY`, `TABDEAL_API_SECRET`, `TABDEAL_DIAGNOSTIC_TOKEN`, full primary Worker observability, persisted invocation logs, disabled traces, and the existing every-minute Cron schedule.
- Immediate post-upload configuration verification succeeded. The D1 watchlist state had not yet been refreshed by a post-v33 scheduled invocation at the time of verification; runtime acceptance of the rank-50 candidate remains pending the next scheduled check.
- Live Paper snapshot: virtual portfolio has no open position, two fill events / one completed round trip, realized P&L `-0.2249850756 USDT`, and drawdown `0.225%`. Only a handful of local 60-minute markouts are complete and the current observed averages are negative (BTC -57.60 bps, ETH -50.81 bps, XRP -66.29 bps under the modeled 10-bps/side fee scenario). These are early observations, not a statistically valid performance estimate; they do not justify live trading.
- Account resource check at 13:58 UTC: Observability 5,170 / 200,000 events (2.59%); Tabdeal D1 2,511,837 / 5,000,000 rows read (50.24%) and 47,193 / 100,000 rows written (47.19%); database file approximately 9.96 MB. No secondary project schedule or resource was removed because current account usage does not warrant it.
- No exchange order, cancellation, transfer, or real-funds movement was performed.
