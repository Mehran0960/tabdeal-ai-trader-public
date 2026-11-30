# Tabdeal-local 4-hour candle archive

**Status: data infrastructure only. It does not authorize Paper or live orders.**

## Why the archive is needed

The project has no verified Tabdeal historical-kline endpoint for the requested 4-hour interval. The familiar `/klines` route returned HTTP 404 in a live read. The archive therefore builds 4-hour candles only from the project's own Tabdeal Spot trade-capture stream; it never substitutes Binance, Kraken or another venue's prices.

## Aggregation contract

The Worker v44 and D1 migration were deployed on 2026-11-30 at 18:53 UTC. The existing one-minute Cron, D1 binding, three Secret bindings and Observability settings were preserved. The read-only endpoint is live. Because deployment occurred after the 16:00 UTC boundary, the first scheduled attempt is at 20:00 UTC for the 16:00–20:00 UTC window; a row is written only if all 240 minutes pass validation.

A 4-hour candle is written only if all of these conditions pass:

- Exactly 240 one-minute rows exist for the aligned UTC window.
- Every minute timestamp is present in order, and every row is closed.
- Every minute has `complete` or `no_trade` coverage.
- All rows belong to one continuity epoch. A detected gap or capture reset rejects the entire 4-hour candle.
- A `complete` row has a positive trade count and positive base/quote volume.
- A `no_trade` row has zero trade count and zero volume, with a flat carried price.
- At least one real trade exists inside the four-hour window.

Volume aggregation uses decimal-string arithmetic. The inserted 4-hour record is immutable and idempotent; an existing candle is never overwritten by a later partial observation.

## Retention and readiness

The 4-hour archive is deliberately separate from the rolling 30-day one-minute raw-capture table and is not deleted by the one-minute retention sweep. It stores compact OHLCV and coverage metadata only.

A slow 200-day regime screen requires at least **1,200 consecutive completed 4-hour candles** for the same symbol, plus a fresh latest close. This takes roughly 200 days of prospective collection from a clean starting point. Existing one-minute rows cover only a few recent days and cannot be extrapolated into missing history.

The read-only endpoint is:

`GET /market-data/local-4h?symbol=BTCUSDT&limit=20`

It reports the number of archived bars, the consecutive tail, freshness, the 200-day readiness flag, and recent OHLCV rows. `slowTrendReady=true` means only that the data-length and continuity requirement is met; it does not mean a strategy is profitable or approved.

## Operational and execution boundary

- No exchange order, account read, transfer, withdrawal or secret is used by this archive.
- USDT and IRT markets remain separate symbols and quote units; IRT is reported in Toman.
- A missing or malformed minute causes a missing 4-hour bar, not a forward-filled or synthetic bar.
- The current forward-Paper portfolio, its negative markout evidence, the historical OOS/FDR gates, and all live execution kill switches remain unchanged.
- The archive is a prerequisite for future same-venue research, not a shortcut to live trading.
