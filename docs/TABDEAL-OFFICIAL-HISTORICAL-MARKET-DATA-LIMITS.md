# Tabdeal Spot OHLCV history — official public endpoint

**Last verified:** 2026-12-02  
**Verification:** written response from Tabdeal support plus live, unauthenticated public GET requests.  
**Scope:** Spot market data only. This document does not authorize private account access or orders.

## Verified official interface

Tabdeal support confirmed a public Spot chart-history endpoint:

- `GET https://api-web.tabdeal.org/r/plots/history/`
- Query parameters:
  - `symbol`: `BASE_QUOTE`, for example `SOL_USDT`
  - `from`, `to`: UTC Unix timestamps in **seconds**
  - `resolution`: `1, 5, 15, 30, 60, 120, 180, 240, 360, 480, 720, 1D, 1W, 1M`
- Response shape: `data[]` with `time, open, high, low, close, volume`; the response also exposes `no_data`, `chart_enabled`, and `chart_disable_reason`.

The endpoint is not the documented recent-trades route and must not be confused with market-wide executed-trade streaming.

### Live verification on 2026-12-02

Unauthenticated public GET calls returned HTTP 200 and JSON data for:

| Pair | Resolution | Requested range | Raw returned rows | Observed spacing |
|---|---:|---:|---:|---|
| BTC/USDT | 4h | 200 days | 1,200 | 14,400 seconds, no gaps |
| BTC/IRT (Toman) | 4h | 200 days | 1,200 | 14,400 seconds, no gaps |
| BTC/USDT | 1d | 400 days | 400 | 86,400 seconds, no gaps |
| ETH/USDT | 1h | 200 days | 4,799 | 3,600 seconds between returned rows |

The ranges include the currently forming candle when the request ends during a bar. The collector filters any row for which `time + interval > capture timestamp`; therefore the raw counts above are **not** the final closed-candle counts. A stable offset in the returned bar timestamps was observed, so continuity is tested by relative spacing, not by requiring timestamps to align to the Unix epoch.

These samples verify endpoint accessibility and payload structure for those pairs/ranges only. They do not prove that every market has the same retention, history depth, or chart availability.

## Other public market-data interfaces confirmed by support

1. Recent executed-trades snapshot:
   - `GET https://api1.tabdeal.org/r/api/v1/trades?symbol=SOLUSDT&limit=1000`
   - `symbol` or `tabdealSymbol` and `limit` only; default 50, maximum 1,000.
   - No documented `startTime`, `endTime`, or `fromId`; no pagination or complete older market-wide trade history.
2. Public Spot order-book WebSocket:
   - `wss://api1.tabdeal.org/stream/`
   - Example depth topic: `solusdt@depth@2000ms`.
   - It streams order-book updates, **not executed trades**.
3. Support stated that no public documented Spot executed-trade WebSocket stream is currently available.

Consequently:
- OHLCV history is the long-range price-bar source.
- The recent-trades REST endpoint remains a bounded recent snapshot / local capture input.
- The depth WebSocket remains the order-book input.
- Do not invent a trade WebSocket topic or treat order-book updates as fills.

## Archive and quality policy

The dedicated module `src/tabdeal-official-ohlcv.js` and scheduled workflow `.github/workflows/tabdeal-official-ohlcv.yml` maintain a separate append-only archive under `signal-history:data/tabdeal-official-ohlcv/`, partitioned into one JSONL file per UTC day. Daily partitions keep individual files small, prevent repeatedly rewriting large monthly files, and isolate corrections to the affected candle date. The current research profiles cover 5m (30 days), 15m (90 days), 1h (202 days), 4h (202 days), and 1d (402 days) across the 11-symbol shortlist; unsupported/inactive markets are recorded as unavailable rather than silently omitted.

Mandatory controls:

- Resolve `BASE_QUOTE` only from exact active Spot `exchangeInfo` metadata; do not infer asset splits.
- Preserve IRT as native Toman; never multiply or divide its prices by ten.
- Treat Unix timestamps as seconds; preserve raw decimal tokens from JSON as exact strings and validate OHLC relationships with decimal-safe comparisons.
- Require ascending, unique timestamps; report gaps and never synthesize missing bars.
- Exclude any current, incomplete candle.
- Preserve raw `volume` decimals exactly, but label its denomination `UNVERIFIED` until Tabdeal confirms whether it is base or quote volume.
- Append changed historical bars as explicit revision records; do not overwrite old evidence.
- Keep this archive separate from trade-derived local 1m/4h candles and from the prospective Paper signal ledger.

## Non-promotion boundary

This archive is historical research data. All rows carry `prospectiveValidationEligible: false`; they are not exchange fills, trade-tape observations, or prospective live validation. Backfilled history may be used for exploratory research and candidate discovery, but cannot alone pass a strategy promotion gate.

The existing live slow-trend requirement of 1,200 fresh, contiguous, locally observed 4h candles remains unchanged. Do not feed this archive into the live signal path, bypass local freshness checks, or relax the forward-validation/OOS requirements.

No account endpoint, API key, API secret, order endpoint, cancellation, deposit, withdrawal, or transfer is needed for this collector.

## References

- Tabdeal API documentation: https://docs.tabdeal.org/
- Official Spot exchange metadata / recent trades / depth API base: https://api1.tabdeal.org/r/api/v1
- Official chart-history API: https://api-web.tabdeal.org/plots/history/
