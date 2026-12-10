# Tabdeal AI Trader — Public Research Core


## Current canonical handoff — 2026-12-09

The project is in a limited read-only operating phase, not live trading. **Start with [AI-START-HERE.md](AI-START-HERE.md)** before changing code, schedules, runtime resources, account settings or strategy policy. The current operational audit is [here](docs/OPERATIONAL-AUDIT-2026-12-09.md); the phased plan and durable decisions are in [the roadmap and decision register](docs/PROJECT-ROADMAP-AND-DECISION-REGISTER-2026-12-05.md), and all material actions are recorded in the [append-only project action log](docs/PROJECT-ACTION-LOG.md). The FAPI public read-only collector has a five-minute Cloudflare Cron and its first fresh snapshot was verified at 2026-12-09 17:40:58 UTC (123 active USDT markets; 44/44 books valid). The Spot/Paper and domestic cross-venue Workers have no Cron schedules. The other four Cron slots belong to Filo, OfferChin and Mofid and were left unchanged. **Automatic live execution remains disabled; no strategy is qualified.**

> **Professional-leverage FAPI status — 2026-12-03 17:05 UTC:** the read-only Worker captures 44 valid books per five-minute run across a 120-market USDT universe, rotating all markets in about 20 minutes. Point-in-time multi-day research is now deployed; the first seven-day query contains actual captures on only two dates (Dec 2–3), totaling 7,239 accepted snapshots across 112 rotating markets. The forward book markouts remain research observations before FAPI fees/funding, not exchange fills or realized PnL; no strategy has passed promotion gates. The latest authenticated account audit (09:14 UTC) still shows zero available USDT despite positive wallet/margin balances, only 3/120 leverage reads verified, and no account-specific fee samples. **FAPI live execution remains disabled; no orders, leverage changes, or fund movements were made.** FAPI is USDT-only; IRT/Toman remains a separate Spot lane. See [Professional-Leverage FAPI research status](docs/PROFESSIONAL-LEVERAGE-FAPI-RESEARCH-STATUS-2026-12-03.md).

> **Research update — 2026-11-30:** the six-family Spot tournament completed (18 strategy/cost hypotheses; [run 46481179958](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46481179958)). No family passed all gates. The new dual-momentum/BTC cash-filter strategy lost 19.30% after base costs, with 23.08% maximum drawdown and FDR q≈0.999999; it is not promotable. The run used history-only selection without local liquidity qualification, so Paper review is also blocked. Paper promotion and automatic live trading remain disabled.
> **Dual-market MVP status — 2026-12-01 18:57 UTC:** the Shadow Worker is scanning a bounded USDT + IRT/Toman universe and writing to a shared virtual Paper ledger. The last verified snapshot evaluated 8 markets and produced zero Paper-eligible and zero live-eligible candidates; no Paper trades or positions exist. Automatic live trading remains disabled. See the [operational status report](docs/DUAL-MARKET-OPERATIONS-STATUS-2026-12-01.md) and [trading decision charter](docs/TRADING-DECISION-CHARTER.md).
> **Engineering review — 2026-12-01:** see the [MVP readiness assessment](docs/MVP-READINESS-2026-12-01.md) for the architecture inventory, verified blockers and phased implementation plan.

> **Historical lean-MVP research direction — 2026-11-27:** the research scope at that point was reduced to Tabdeal Spot BTCUSDT, 4h closed Binance Spot candles for signal context, and a fresh Tabdeal-local Spot book for execution checks. Broad research is reduced to one daily 4h screen; the 15m/1h/daily research profiles are no longer on the active schedule. The report read 124,639 historical records and selected 95,330 closed Binance Spot USDT candles across BTC/ETH/SOL/XRP/DOGE; 19 of 20 asset/timeframe profiles were research-ready (daily SOL history remains short). Two historically early-closed daily candles were explicitly excluded and their gap preserved. **180 hypotheses produced 171 available OOS results, 32 net-positive cases, and zero candidates passing all gates. Paper promotion and automatic strategy-driven live trading remain disabled.** [Final report](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45884191273) · [JSON artifact](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45884191273/artifacts/15148638461) · [CI 134/134](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45884191277).

This repository is becoming the canonical public source for credential-free Tabdeal Spot MVP code, including the fail-closed execution adapter.

**Shared market-intelligence brain:** Tabdeal does not duplicate the global macro/news engine. The existing `mofid-cross-asset-watch` Worker is the common research source for both Mofid and Tabdeal; the Tabdeal FAPI/Shadow Workers consume it through their internal service binding. Venue-local quotes, order books, account rules, fees, risk and order execution remain separate. See [the shared market-intelligence contract](docs/SHARED-MARKET-INTELLIGENCE.md). Private credentials and Cloudflare bindings remain outside GitHub source. See [Lean MVP](docs/LEAN-MVP.md). The owner's current decision rules are recorded in the [dual-market trading decision charter](docs/TRADING-DECISION-CHARTER.md), and the live Shadow/Paper state is tracked in the [operational status report](docs/DUAL-MARKET-OPERATIONS-STATUS-2026-12-01.md).


## Relationship to the private core project

The private [nobitex-ai-trader](https://github.com/Mehran0960/nobitex-ai-trader) repository is retained as a legacy/private Nobitex and Cloudflare operations archive. It still contains the previously deployed private Worker and D1 configuration, so that runtime is not automatically migrated by this PR. However, its GitHub Actions runner is no longer a prerequisite for the Tabdeal MVP's public CI, research or adapter unit tests. Cloudflare secrets and D1 bindings remain outside this repository. The audited code relationship and security boundary are documented in [Repository relationship and shared components](docs/REPOSITORY-RELATIONSHIP.md).

Some venue-neutral research and risk modules remain mirrored for compatibility. Shared files must be synchronized deliberately; the Tabdeal execution adapter in this repository is new and is not copied from the private repository.

## Tabdeal is the market universe; external venues are optional data sources

Tabdeal active Spot metadata defines which local markets are monitored. Incomplete order filters do not erase a market from observation; they only block order readiness for that instrument. Binance is not an execution venue and is no longer required for a Tabdeal market to enter the local USDT Spot observation universe. When available, Binance closed 4h candles may enrich historical research for cross-listed symbols only; a Tabdeal-only market remains monitored with Tabdeal-local books even without Binance history. Binance volume, trade count, listing status and prices do not determine local market eligibility or execution liquidity. Kraken may provide independent market-regime context in the Shadow monitor, but its outage does not stop Tabdeal market capture or local Paper evaluation. Every executable quote, book, pair rule and order belongs to Tabdeal.

## Historical four-family strategy-screen decision (2026-11-28)

The 2026-11-28 tournament tested relative-value, momentum, hybrid and Donchian 55/20 across five locally liquid markets and a separate 20-symbol history-only universe. No family passed the unchanged return, drawdown, consistency and FDR gates. The 20-symbol relative-value base case was positive but had 34.82% drawdown, -43.32% severe-cost return and q≈0.9999; it is not tradable. The account-level Maker/Taker commission was subsequently verified read-only at 40 bps each. Full numbers and the no-promotion decision are archived in [the four-family strategy-screen report](docs/research/2026-11-28-four-family-strategy-screen.md).

## Two independent historical research tracks

When at least three symbols pass Tabdeal's local liquidity checks, the tournament runs its primary local-liquidity track and a separate broader history-coverage track covering up to 20 currently listed symbols with sufficient valid closed 4h history. The broad track is discovery-only: it has no local-book qualification and cannot be Paper-promoted. Results are reported separately so a promising broad-market pattern cannot be mistaken for an executable local opportunity. If the local track is not ready, the history-only fallback remains the primary track and no duplicate broad run is needed.

## Historical-data fault isolation

A bad candle or conflicting duplicate quarantines only its symbol; malformed JSONL lines are skipped and counted in the report. Healthy symbol histories continue independently. Current open and early-closed candles are excluded without filling gaps. At least three clean, aligned symbol series are required or the tournament reports `data_not_ready`.

## Historical tournament uses Tabdeal local liquidity evidence

The strategy tournament now pre-registers six long-only Spot families: relative-value rotation, cross-sectional momentum, a trend/relative-value hybrid, a 55/20 Donchian channel breakout, bull-regime RSI(2)/VWAP mean reversion, and slow dual momentum with a BTC cash filter. The sixth family is research-only until the full 18-hypothesis tournament and subsequent prospective Tabdeal-local validation complete. The Donchian family enters only after a closed 4h close breaks the previous 55-bar high by at least 0.10 ATR(20), exits on a close at or below the previous 20-bar low, and requires a 0.50 ATR stronger competing breakout after a six-bar minimum hold to rotate. Every family uses next-bar-open fills, three cost scenarios and one global Benjamini-Hochberg correction across all 12 strategy/cost hypotheses. Parameters are fixed research hypotheses, not optimized claims of profitability.

The dynamic strategy tournament no longer takes the first 20 symbols alphabetically. It first requires at least 2,000 complete closed 4h history bars, verified Tabdeal Spot order rules, and at least two fresh Tabdeal-local book snapshots spanning two hours inside the latest 12-hour window. It ranks the remaining symbols using median two-sided top-five depth and median local spread. Binance volume and trade count are not ranking inputs. When fewer than three symbols pass the local-book gate, the tournament degrades to a history-coverage-only sample instead of stopping unrelated historical research. That fallback is explicitly labeled non-executable and remains blocked from Paper promotion. Both current-liquidity and history-coverage selections are retrospective; point-in-time historical universe reconstruction and prospective validation are still required.

## Signal discovery is international; execution remains Tabdeal Spot

The active Shadow runtime treats Kraken Spot XBTUSD closed 4h candles as optional USD trend context, plus fresh Tabdeal-local books for execution checks. Kraken failure marks that context unavailable but does not stop local Tabdeal capture; the independent research-qualification gate still blocks promotion. Binance is optional offline historical research enrichment only; direct Cloudflare Worker requests to Binance returned 451/403 and are excluded from the runtime. Kraken USD is never converted to USDT or used as a Tabdeal execution price. Tabdeal Spot quoteAsset=IRT is handled as native Toman: keep its market prices, notional, depth and PnL in IRT/Toman with no ×10 conversion; only convert a quote-denominated liquidity threshold through a fresh USDTIRT bridge. Do not merge IRT and USDT returns or balances. The source reachability/terms/rate-limit matrix must be tested from the actual GitHub Actions runtime. See [Lean MVP](docs/LEAN-MVP.md), [Operating plan](docs/OPERATING-PLAN.md) and [Issue #10](https://github.com/Mehran0960/tabdeal-ai-trader-public/issues/10). Social-channel names are human-review leads only. Telegram bulk scraping/aggregation for AI/ML research is blocked by Telegram's current terms absent the explicit permissions/consents they require; use only licensed provider APIs/feeds or other data sources with explicit rights. See [Social signal discovery policy](docs/SOCIAL-SIGNAL-DISCOVERY.md). Alternative.me daily Bitcoin Fear & Greed is the only new auxiliary feed cleared for scheduled capture; its collector has completed an initial history load and applies attribution plus a conservative 24-hour lag. Coin Metrics Community and DefiLlama passed narrow technical probes but remain excluded from recurring collection and strategy use pending written data-use rights. See [Auxiliary data sources](docs/AUXILIARY-DATA-SOURCES.md).

## Scope

- Read-only access to Tabdeal public Spot market endpoints.
- Market-structure summaries (order book and recent-trade snapshots).
- One-minute, public Spot recent-trade polling for BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT and exploratory PAXGUSDT; each symbol has an independent cursor, OHLCV history and forward-paper ledger; no account key is used.\n- Short, unauthenticated Spot order-book WebSocket sampling for spread and liquidity diagnostics.
- Read-only capture of public Tabdeal market-event signals, with explicit first-page coverage and freshness metadata.
- Research and risk-analysis functions.
- Backtest helpers and a paper-simulation engine.
- Automated syntax checks and tests on public GitHub Actions.
- Scheduled public market-history capture every 15 minutes; the active strategy screen is reduced to one daily 4h-only run.

**Standing BUY/SELL authorization has been granted and recorded** in [the standing trading mandate](docs/STANDING-LIVE-TRADING-MANDATE.md): once the autonomous engine passes its activation gates, it does not need a separate owner confirmation for each order. Automatic strategy-driven live trading remains fail-closed today because no strategy has passed the latest out-of-sample/forward validation gates. The 1.50 USDT figure is not the project-wide sizing rule; order sizes in the future portfolio engine must be dynamic and derived from free balances, open orders, stop distance, exposure/risk limits, market depth, spread, fees and venue filters. The legacy BTCUSDT one-shot BUY script accepts an optional quote-amount environment override, but its current GitHub Actions workflow does not expose that input and therefore still uses the 1.50 USDT default; it also retains manual per-run confirmation. The legacy full-free-balance SELL tool is also a one-shot utility, not a validated multi-asset strategy. See [BUY runbook](docs/TABDEAL-ONE-SHOT-BUY.md), [SELL runbook](docs/TABDEAL-BTC-SELL-RUNBOOK.md), [standing mandate](docs/STANDING-LIVE-TRADING-MANDATE.md) and [operating plan](docs/OPERATING-PLAN.md). No account key or secret is stored in repository source; credentials are injected from GitHub Actions Secrets at runtime. The scanner uses public GET endpoints only and requires no API key. Daily Bitcoin Fear & Greed history from Alternative.me is captured separately with explicit attribution and a one-day conservative historical availability lag; it is context only, not an entry signal.

## Tabdeal FAPI API reconciliation (2026-12-03)

A live public REST check found that current FAPI market metadata and depth endpoints accept underscore symbols such as BTC_USDT, while published REST examples and the official Postman collection use compact identifiers such as BTCUSDT. The special-margin product page and live exchangeInfo each list 120 identical active USDT markets. The read-only audit now covers this complete universe, including one-character tickers Q and S, with user-trade fee samples restricted to the eight core strategy markets. The current account audit continues to show zero FAPI available balance despite positive wallet/margin status, confirmed inbound transfers, and no observed open positions or orders. FAPI live execution remains disabled. See [FAPI API reconciliation and operating review](docs/TABDEAL-FAPI-API-RECONCILIATION-2026-12-03.md).

## Important data limitations

- The public trades endpoint still has no historical cursor and returns at most 1,000 recent records. The Shadow Worker polls BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT and exploratory PAXGUSDT every minute and stores deduplicated 1m OHLCV aggregates independently per symbol. It may bootstrap the latest 240 minutes only when the returned page includes a real trade before the window start and at least one actual trade inside the requested rolling window; quiet minutes after that trade remain explicitly marked `no_trade`, while the signal engine independently rejects old last-trade timestamps; minutes with no trades are explicitly marked `no_trade` and carry forward the prior close with zero volume. Quote volume is derived from execution price × base quantity rather than the inconsistent raw `quoteQty` field. This is a bounded recent-window backfill, not arbitrary historical access.
- A single recent-trades page or order-book snapshot is not a validated candle history. The scanner does not fabricate OHLC candles; the separate forward collector builds bars only from captured Spot trades. The public Spot WebSocket documentation lists order-book updates only. A passive probe of the Binance-style `@trade` and `@aggTrade` topics on 2026-11-25 returned `INVALID_FORMAT` for both; these are not usable Spot streams. The depth feed is used for provisional liquidity/spread diagnostics, not trade signals; the docs do not fully specify snapshot-vs-delta synchronization, so these metrics are not execution-grade yet.
- Tabdeal Spot market metadata identifies IRT-quoted pairs, and the project consistently models those native IRT quote prices/notionals as Toman (without ×10 scaling). IRT Paper observations remain separate from USDT ledgers. The private account's actual IRT balance row and available free balance are a distinct read-only verification; the new audit reports only asset-code presence and positive/zero status, never the amount. A positive IRT balance and a documented BTC_IRT order symbol do not by themselves enable live trading.
- Alternative.me Fear & Greed is a daily Bitcoin-oriented composite index, not an altcoin-specific trade signal. Historical observations are conservatively treated as unavailable until 24 hours after their source timestamp, and any displayed use retains the required `Data from Alternative.me` attribution.
- The public signal page is parsed as an HTML/Nuxt payload, not a stable official API. Only the first returned page is captured when pagination is incomplete; rows are candidate-discovery metadata, not entry signals. The latest observed scheduled capture ([run 45784659336](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45784659336)) found the source page about 18h 55m old and returned only 10/14 rows; it was correctly marked stale and ineligible for trade research. This workflow does not collect Telegram signals.
- TDEX is a separate decentralized swap path and is excluded from the automatic Spot executor.
- No strategy in this project is currently certified profitable. The latest 180-hypothesis four-horizon screen produced zero research candidates after global false-discovery, out-of-sample, drawdown and untouched-holdout gates. Paper/backtest results are hypotheses, not a promise of future returns.

## Run locally

Requires Node.js 22 or later. No third-party npm dependencies are required.

```bash
npm run check
npm test
npm run market:scan
npm run signals:scan
npm run ws:spot-depth
npm run international:research
npm run sentiment:collect
```

The market scan writes a timestamped JSON file beneath `artifacts/tabdeal-market-data/`. The signal scan writes `artifacts/tabdeal-signal-events/latest.json`. The Shadow Worker stores only one-minute OHLCV aggregates in D1 and reports capture continuity at `/market-data/health`; the first poll establishes a baseline, and at least 240 consecutive closed minutes are required for a local 4h candle window. The scheduled signal workflow stores prospective, deduplicated observations in the separate `signal-history` branch. The Spot depth sampler listens to the official 2-second order-book stream for one minute per run and stores only aggregate microstructure summaries; it does not retain raw messages.

## Local Tabdeal indicators and forward-paper signal validation

The one-minute trade-candle streams now feed a separate, explicitly exploratory five-symbol Spot signal monitor (BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT and PAXGUSDT). PAXGUSDT is a gold-backed, low-BTC-correlation research candidate only; it remains subject to the same activity, freshness, spread and two-sided-depth gates and is not approved for live execution. On each new closed minute it validates a continuous 240-bar local window, calculates 1m EMA(9/21/50), Wilder RSI(14), ATR(14), MACD(12/26/9), and aligned 5m EMA(12/26), then records a pre-registered long-only signal or WAIT. Explicit `no_trade` bars remain in the time series with zero volume; missing or mixed-epoch bars block the evaluation.

A `BUY_CANDIDATE` is eligible for a forward-paper observation only if a contemporaneous public Tabdeal Spot order book also passes the existing conservative spread (≤30 bps) and two-sided depth (≥1,000 USDT per side within 0.25%) gates. The reference paper size is 50 USDT, not user capital. Each eligible signal is marked out 5, 15 and 60 minutes after the actual virtual-entry observation time. The first real-trade closed 1m candle at or after each horizon is used, with at most 3 minutes of measurement delay; no-trade carry-forward bars are excluded, and actual elapsed time is stored. Exit costs include the entry spread proxy and a 5 bps latency buffer; round-trip commission sensitivity is reported at 10, 20 and 40 bps per side; the signed read-only account audit confirmed 40 bps for both Maker and Taker, while 10/20 bps remain optimistic sensitivity cases.

This is **fixed-horizon forward signal validation**, not a full stop/target position simulator and not the historical 4h strategy. It is deliberately separated from the existing historical OOS/FDR promotion gate. It does not read private account data, use API credentials, submit orders, move funds, or enable live trading. A positive short sample cannot qualify a strategy; the 1m experiment must build a sufficiently large prospective sample and then undergo separate holdout, costs, drawdown and risk validation.

The Worker exposes the recorded monitor at `/market-data/local-paper`. Records are deduplicated by symbol, strategy version and closed candle time and retained for 30 days.

## Tabdeal-local four-hour candle archive

The strict 4h archive is now deployed in production, built only from 240 closed, contiguous Tabdeal-local 1m candles. The additive D1 migration and Worker v44 are active; the one-minute Cron and all existing bindings were preserved. The endpoint is live, but the archive begins empty and records only newly completed local 4h windows. A gap, partial minute, mixed continuity epoch, invalid no-trade row or window without real trades blocks the 4h candle. Aggregates use decimal volume arithmetic and are immutable/idempotent. The archive is separate from the rolling 30-day 1m table and is not included in its retention sweep.

A slow 200-day regime screen requires 1,200 consecutive completed local 4h bars. This is prospective collection; recent one-minute data cannot be extrapolated to invent older candles. The read-only status endpoint is `GET /market-data/local-4h?symbol=BTCUSDT&limit=20`. Data readiness alone never qualifies a strategy for Paper or live trading. See [Tabdeal-local 4h archive](docs/TABDEAL-LOCAL-4H-ARCHIVE.md).

## Research and execution gates

Do not treat a strategy as eligible for real-money use until it has:
1. Timestamped, sufficiently complete market history with duplicate/gap/out-of-order controls.
2. Verified quote units, exchange fees, minimum order sizes, and execution constraints.
3. Pre-registered strategy rules and an untouched out-of-sample holdout.
4. Walk-forward and multiple-testing controls, with realistic fees, spread, slippage, partial fills, and latency.
5. A sustained forward paper record with independent reconciliation and drawdown/kill-switch tests.
6. A separately audited fail-closed execution adapter that consumes the standing owner authorization, applies dynamic risk sizing and keeps per-order confirmation disabled after activation.

The preferred result may be **no trade**. No return is guaranteed. Third-party social-channel recommendations are not executable instructions; they remain research-only until the full policy in [Social signal discovery](docs/SOCIAL-SIGNAL-DISCOVERY.md) is satisfied.

## Public/private separation

Never place API keys, account data, private logs, Cloudflare account identifiers, database IDs, Worker URLs, or personal contact details in this repository. The private operations repository remains the canonical location for credentials and infrastructure-specific configuration.

## Forward Paper portfolio bot (2026-11-28)

A persistent, single-position, long-only forward-Paper portfolio now runs as part of the `tabdeal-mvp-shadow` Worker's once-per-minute scheduled cycle. It uses only fresh Tabdeal Spot USDT books and the existing closed local 1m signal stream. Virtual seed capital is 100 USDT; risk is capped at 0.25% per entry, 20% exposure, 2% daily loss and 20% maximum drawdown. It models fees, book-walk slippage, 2-ATR stop loss and 3R take profit. D1 stores the virtual portfolio and deduplicated fill events. The status endpoint is `GET /market-data/paper-bot`.

**Paper only:** no private account endpoint, API credential, live-order request, exchange order or funds movement is used. This is an execution-loop validation experiment, not evidence of profitability. The prior strategy tournament had zero candidates pass all research gates; do not promote to live or lower research gates merely to force activity. See [Tabdeal forward Paper bot](docs/TABDEAL-PAPER-BOT.md).

## Dynamic local-market discovery

The existing 500-market Tabdeal USDT Spot snapshot now produces up to 20 additional research/Paper watchlist symbols. Ranking uses the weaker of local top-five bid/ask quote depth, discounted by local spread. Each book-qualified market is then checked against its own public Tabdeal recent-trades page: at least two trades and 100 USDT turnover in the complete last-five-minute window, with the newest trade no older than three minutes after accounting for capture-to-publication delay. A full 1,000-row page that may have truncated the window is rejected. Binance turnover and external prices are not used. The output is stored on the `signal-history` branch and is not yet consumed by the deployed Shadow Worker; the active candle/Paper watchlist remains six symbols until a separately tested Worker integration is deployed. See [Dynamic Tabdeal watchlist](docs/DYNAMIC-WATCHLIST.md).
