# Tabdeal Spot historical market-data limits

Last verified: 2026-12-01

## Published official API surface

The public Tabdeal Spot API documentation lists these public market-data endpoints:

- `GET /r/api/v1/depth`
- `GET /r/api/v1/trades`
- `GET /r/api/v1/exchangeInfo`
- `GET /r/api/v1/ping`
- `GET /r/api/v1/time`

The published market section does not document a Spot `klines`, `candles`, or OHLCV-history endpoint.

The public `trades` endpoint accepts `symbol` (or `tabdealSymbol`) and `limit`, with a documented maximum of 1,000. It does not document `startTime`, `endTime`, `fromId`, or a pagination cursor. It is therefore not a documented route to exhaustive historical market trades.

The authenticated `myTrades` endpoint supports `startTime` and `endTime`, but returns executions belonging to the authenticated user. It is not market-wide price history and must not be used to construct candles for the full market.

The official Python SDK's Spot market wrapper similarly exposes `depth`, `trades(symbol, limit)`, and `exchange_info`; it does not expose a Spot Kline/history method.

## Engineering decision

1. Do not assume an undocumented endpoint or infer a Kline route from another exchange's API.
2. Do not import OHLCV from another venue as if it were Tabdeal execution history.
3. Continue building the native local archive from Tabdeal's own trade feed, with explicit gap/continuity checks and provenance.
4. Ask Tabdeal support whether a documented historical Spot OHLCV endpoint or a paginated market-wide trade-history feed exists. Only integrate it after the endpoint, pagination semantics, retention window, symbol format, and response schema are independently verified.
5. Keep historical archive bars separate from prospective validation data. Backfilled history must never count as future/untouched evidence.

## Official references

- [Tabdeal API documentation](https://docs.tabdeal.org/) — sections “بازار / لیست معاملات”, “بازار / لیست سفارشات”, and “معاملات من”.
- [Official Tabdeal Python SDK — Spot client](https://github.com/Tabdeal-Exchange/tabdeal-python/blob/master/tabdeal/spot.py).
- [Official Tabdeal Postman collection](https://github.com/Tabdeal-Exchange/tabdeal-api-postman).

This document records the published interface as checked on the date above. It is not a guarantee that Tabdeal has no private, undocumented, or newly introduced data service; verify with Tabdeal before adding a new ingestion source.
