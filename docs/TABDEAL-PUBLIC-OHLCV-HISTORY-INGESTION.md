# Tabdeal public chart OHLCV history ingestion

## Why this source is separate

Tabdeal support confirmed a public Spot chart-history endpoint:

`GET https://api-web.tabdeal.org/r/plots/history/?symbol=BASE_QUOTE&from=UNIX_SECONDS&to=UNIX_SECONDS&resolution=240`

The supported resolutions include 1, 5, 15, 30, 60, 120, 180, 240, 360, 480, 720 minutes, 1D, 1W and 1M. The endpoint returns OHLCV records under `data` with `time`, `open`, `high`, `low`, `close`, and `volume`.

A live read-only check on 2026-12-02 for BTC/USDT over approximately 200 days returned 1,205 rows. All 1,204 adjacent timestamp differences were exactly 14,400 seconds. The rows used a 30-minute phase relative to the Unix 4h boundary. The last row was still forming when fetched and must not enter historical tests.

## Data integrity rules

- Store public chart bars in `tabdeal_public_chart_candles_4h`; never merge them into the trade-derived `tabdeal_spot_candles_4h` archive. The latter is built only from 240 verified closed local one-minute bars on its own UTC grid.
- Preserve the exact source timestamp and its per-symbol alignment phase. Do not round it to UTC midnight or shift it to fit the trade-derived table.
- Validate positive OHLC, non-negative base volume, monotonic unique timestamps and a stable 4h timestamp phase.
- Exclude any row whose 4h close is later than the capture time. Do not synthesize candles for missing intervals; report gaps and break the contiguous-bar count at each gap.
- Persist only closed candles. Upserts preserve `first_captured_at_ms`, while `last_verified_at_ms` tracks later checks.
- Historical bulk imports cannot count as prospective forward-validation evidence. A bar is prospective only when it was first captured within 15 minutes after its close. Even if 1,200 historical candles are present, `slowTrendReady` remains false until 1,200 prospective consecutive closed candles are collected.

## Collection and observability

The Worker imports each approved USDT and IRT watchlist market after the API's observed 4h close phase at :30 UTC. Initial ingestion requests 200 days; later runs overlap the two most recent source candles to reconcile the incremental boundary. This collector only performs public GET requests and D1 research writes.

Read the archive at `/market-data/chart-4h?symbol=BTCUSDT&limit=1200`. The response states the native alignment offset, historical and prospective contiguous counts, staleness, gaps, and explicitly reports `researchOnly=true`, `liveSignalEligible=false`, and `executionEligible=false`.

## Important limitations

The OHLCV endpoint is a research/history feed, not an execution quote. Current executable prices, fees, live order-book synchronization, order lifecycle, balances, and exchange permission remain separate gates. The public recent-trades endpoint still has a maximum 1,000-row unpageable snapshot; the documented public WebSocket sends depth updates, not an executed trade stream. No API key, account endpoint, order endpoint, transfer, withdrawal or live trade is required by this ingestion path.
