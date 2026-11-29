# Lean Tabdeal Spot MVP

Last reviewed: 2026-11-27

## Decision

Keep the execution universe deliberately narrow and stop using the private Nobitex repository's GitHub Actions runner as a dependency for the Tabdeal MVP. The public market-data/Paper watchlist is a bounded five-symbol extension; PAXGUSDT is an exploratory gold-backed candidate. This does not approve any of these instruments for live trading.

The first operational lane is deliberately narrow:

- Venue: **Tabdeal Spot only**.
- Shadow trend instrument: **BTCUSDT only** (USDT quote; no IRT conversion). The exploratory local forward-Paper watchlist is BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT and PAXGUSDT, each tracked independently. PAXGUSDT is for research/Paper only pending current Tabdeal activity and order-book validation.
- Decision timeframe: **closed 4h candles**.
- Shadow trend context: **Kraken Spot XBT/USD closed 4h OHLC only** (USD reference; never an execution price). The offline/research history screen remains based on Binance Spot USDT candles collected by the public GitHub runner.
- Execution confirmation: **fresh Tabdeal Spot REST order book and current Spot market metadata only**.
- Order type for the first adapter: **LIMIT only**.
- Default mode: **Paper / no order**. The live adapter is fail-closed and is not deployed or enabled by this PR.

Kraken Spot `XBTUSD` is the current Shadow trend-context source because the Cloudflare Worker runtime returned HTTP 451 from `api.binance.com` and HTTP 403 from `data-api.binance.vision`; those Binance hosts are therefore excluded from the Worker runtime. Kraken's official OHLC API returns up to 720 entries and includes the current uncommitted candle; the Worker discards that candle, requires a fresh contiguous 4h series, and treats Kraken's quote as USD. EMA trend ratios are used only as context; the USD price is never compared with or substituted for Tabdeal's USDT price. Nobitex UDF candles remain archived/research-only until pair-level unit, freshness and gap checks are repeated. Do not treat one Tabdeal recent-trades page as historical data: it is capped at 1,000 rows and has no documented historical cursor. The Shadow Worker now polls this endpoint once per minute and builds **forward-only local 1m OHLCV** from unseen trade IDs. Its first poll establishes a baseline rather than pretending to backfill history. A capped page that cannot overlap the previous successful poll, an ID/time reversal, or a stale source resets the continuity epoch; affected intervals are excluded rather than patched. The first complete bars begin only after the baseline, and at least 240 consecutive closed 1m bars are required before a locally derived 4h candle window is considered available.

## Research reduction

The previous 180-hypothesis/four-timeframe report remains useful as a one-time diagnostic, but hourly re-running all horizons is unnecessary. The scheduled screen is reduced to **one daily 4h-only report** (45 fixed rows: 5 registered symbols × 3 existing long-only rules × 3 cost cases). No new indicators, assets, timeframes, social channels or auxiliary API keys are added for the MVP.

A recent 4h screen found no candidate that remained profitable in all three provisional cost cases. In fact, none of the 4h rows was positive in the severe-cost case. This is the reason the MVP must remain Shadow/Paper for now; lowering the thresholds to manufacture a live signal would be a false shortcut. The purpose of the reduced screen is to detect a change, not to keep searching indefinitely.

## Source failure policy

| Source / dataset | MVP treatment | Reason |
|---|---|---|
| Kraken Spot XBTUSD 4h OHLC | Optional Shadow trend context only | Public, no-key; current/open candle is excluded; USD is not converted to USDT |
| Binance Spot BTCUSDT 4h OHLCV | Offline research/history only | The research dataset was captured by public GitHub Actions; direct Worker fetch returned 451/403 and is not used in the live Shadow runtime |
| Tabdeal BTCUSDT Spot /depth | Required local execution check | Must be fetched fresh at decision/submit time; external prices are never executable quotes |
| Tabdeal exchangeInfo | Required local market-rule check | Verify active Spot pair and filters before any Paper/live request |
| Tabdeal `/trades` recent page | Forward-only local 1m candle builder; never used as a historical backfill | One-minute polling; unseen IDs only; cap/continuity checks and fail-closed gap epochs |
| Tabdeal Spot WebSocket depth summaries | Diagnostic only | Snapshot/delta and recovery semantics remain insufficiently specified |
| Nobitex UDF candles | Excluded from active MVP | Historical data is stale and pair-specific unit/freshness checks need refresh |
| Kraken Spot | Optional cross-check only | Different quote currency (USD); not an executable Tabdeal price |
| Telegram channels / paid feeds / CoinGecko / auxiliary feeds | Not in MVP | Not required for the first signal/execution path; rights, latency or incremental value are not established |

The local depth gate requires at least 1,000 USDT of quoted depth within 0.25% of mid-price **on each side independently**; strong bids cannot compensate for a thin ask book, and vice versa. Both sides must pass.

If Kraken retrieval is unavailable or the returned candle series is stale/gapped, mark external trend context UNKNOWN; continue independent Tabdeal market capture and local Paper processing. The separate research-qualification gate still requires **WAIT** until a strategy is validated. Do not silently convert Kraken USD to USDT or treat it as a Tabdeal price. If the Tabdeal book is stale, crossed, too wide or has insufficient depth, output **WAIT**. A missing source is a veto, not a reason to fabricate or blend prices.

## Minimal operating flow

1. Poll Tabdeal BTCUSDT Spot trades once per minute; deduplicate through the last accepted trade ID, build local 1m OHLCV, and expose capture freshness/continuity. Do not infer unobserved trades or fill missing minutes.\n2. Read closed Kraken XBTUSD 4h candles; validate time ordering, closure, duplicates and the latest contiguous segment. Keep the data labelled USD and use only percentage-based trend context.
3. Calculate the fixed EMA20/EMA50 trend rule already implemented in the shared research core. No parameter search.
4. Fetch current Tabdeal BTCUSDT Spot exchangeInfo and /depth; verify quote asset, active Spot status, spread, depth, order filters and local timestamp.
5. Apply the deterministic portfolio risk plan. Existing project defaults are 0.25% risk per trade, 20% maximum gross exposure, 2% daily-loss stop and 20% portfolio drawdown stop; no leverage or shorting.
6. Until forward Paper is separately enabled and reconciled, report the signal and local execution feasibility only. Never create a live order from the research workflow.

## Exploratory local 1m forward-paper monitor

The local five-symbol watchlist is evaluated independently with the same fixed, pre-registered diagnostic rule: 1m EMA(9/21/50) alignment, Wilder RSI(14) in 50–68, positive MACD(12/26/9) histogram, and 5m EMA(12) above EMA(26), with bounded ATR and minimum recent trade activity. This experiment is intentionally not a replacement for the 4h historical strategy or its OOS/FDR gate.

The Worker records every evaluable closed minute, and only marks a BUY_CANDIDATE as paper-eligible when a public Spot book is valid, spread is no more than 30 bps, and both sides have at least 1,000 USDT depth within 0.25%. It uses a fixed 50 USDT virtual reference notional and records forward mark-outs at 5, 15 and 60 minutes measured from the actual virtual-entry observation. It uses the first real-trade closed 1m candle at/after each target within a maximum 3-minute delay; carry-forward no-trade bars are excluded and actual elapsed time is stored. Round-trip fee sensitivity is shown at 10/20/40 bps per side. The current account-level Maker and Taker rate was confirmed as 40 bps each by a signed read-only account audit; 10/20 bps remain optimistic sensitivity cases. Entry uses the observed ask plus a 5 bps buffer; exit modelling discounts the future candle close by half the entry spread plus 5 bps.

This is a forward predictive mark-out study, not a complete simulated wallet with stop/target exits, and not a real order. It is not eligible for live trading. The monitor uses public market data only, never calls private account endpoints, never uses API credentials, and cannot create exchange orders. Data gaps, stale captures, inadequate activity, or inadequate book liquidity result in WAIT/no paper entry. Paper observations are deduplicated and retained for 30 days. `/market-data/watchlist` reports the four independent capture and Paper summaries; `/market-data/local-paper?symbol=ETHUSDT` and `/market-data/health?symbol=ETHUSDT` expose one symbol at a time.

## Execution adapter

The project-wide no-per-order-confirmation authorization and its exclusions are documented in [the standing live-trading mandate](STANDING-LIVE-TRADING-MANDATE.md). It does not activate the live adapter or bypass strategy qualification.

src/tabdeal-spot-execution.js adds a small signed Spot LIMIT request adapter based on the exchange's official SDK contract. It supports only:
- submit LIMIT order with caller-supplied unique newClientOrderId;
- query an order by exchange ID or client order ID;
- cancel one order by ID.

It intentionally excludes market orders, futures, margin, withdrawal, deposit, transfers and bulk cancellation. It never retries a POST. If a submit times out or returns an uncertain server response, it queries the same client order ID once and returns unknown_submission_state_halt if it cannot reconcile. The adapter does not read, print or store credentials.

Live submission requires all of the following at runtime: explicit live flag, kill switch off, the standing owner authorization in [STANDING-LIVE-TRADING-MANDATE.md](STANDING-LIVE-TRADING-MANDATE.md), portfolio risk checks passed, a dynamically calculated positive notional within current exposure and loss budgets, and an approved risk plan matching the submitted quantity. A fixed 1.50 USDT ceiling is not part of project-wide policy. Defaults and the strategy-qualification gate keep live submission impossible until separately enabled. Tests use fake credentials and mocked network responses; they do not call Tabdeal.

Official interface references:
- Kraken public Spot OHLC (4h, max 720 entries; last candle uncommitted): https://docs.kraken.com/api-reference/market-data/get-ohlc-data
- https://github.com/Tabdeal-Exchange/tabdeal-python/blob/master/tabdeal/spot.py
- https://github.com/Tabdeal-Exchange/tabdeal-python/blob/master/tabdeal/client.py
- https://github.com/Tabdeal-Exchange/tabdeal-api-postman/blob/master/Tabdeal-API-Postman.postman_collection.json

The official SDK documents Spot order submission at POST /api/v1/order, private order query on the signed read API, and cancellation at DELETE /api/v1/order. No official Spot testnet endpoint has been established in the sources reviewed. Therefore no live order is sent to "test" the adapter.

## Repository and deployment boundary

- This public repository is the source for public market data, reusable strategy/risk code and the sanitized adapter.
- Cloudflare Worker secrets and D1 bindings stay in Cloudflare; none are copied into GitHub source.
- The existing private nobitex-ai-trader repository is now a legacy/private operations and Nobitex archive. It must not be required for routine public-data collection, research or adapter unit tests.
- The Cloudflare `tabdeal-mvp-shadow` Worker runs public Spot trade polls for BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT and exploratory PAXGUSDT each minute, evaluates each symbol's local Paper signal only after that symbol's fresh poll, and runs the existing BTC Shadow trend/book scan every 15 minutes. D1 cursors, candles, signals and markouts remain isolated by symbol. D1 stores compact 1m aggregates plus deduplicated signal evaluations and fixed-horizon mark-outs; the Worker is not an order executor.
- This source change requires the D1 schema migration and a matching Worker deployment/schedule update. Those operational changes remain read-only: no credentials, account access, or live order capability are added.

## Acceptance gates

A positive historical result is not a guarantee. The next acceptance sequence is:
1. Public CI passes the adapter signature/parameter/recovery tests.
2. Read-only Tabdeal account preflight verifies API scope, actual Spot eligibility, pair filters and fee schedule without printing balances or credentials.
3. A forward Shadow/Paper record confirms signals against fresh local Tabdeal books and reconciles simulated fills and fees.
4. A separate deployment review moves the public Worker source to Cloudflare with the API credentials stored only as Worker secrets; live order code remains off.
5. Only after a stable prospective Paper record and all execution/risk gates pass may the live pilot be enabled. The standing owner authorization is already recorded; no separate confirmation is required for each order.

No order, account read, deposit, withdrawal, transfer, D1 write, Worker deployment or schedule change is authorized by this source PR.
