# Tabdeal support API clarification — 2026-12-02

## Confirmed in the support reply

The following points were provided by Tabdeal support in a written conversation on 2026-12-02.

### Public Spot chart OHLCV history

`GET https://api-web.tabdeal.org/r/plots/history/`

Parameters:
- `symbol`: `BASE_QUOTE`, e.g. `SOL_USDT`
- `from`, `to`: Unix seconds, UTC
- `resolution`: `1, 5, 15, 30, 60, 120, 180, 240, 360, 480, 720, 1D, 1W, 1M`

Rows contain `time, open, high, low, close, volume`.

### Spot WebSocket

`wss://api1.tabdeal.org/stream/` supports public depth updates such as `solusdt@depth@2000ms`. Support explicitly stated that this is not an executed-trades stream and that a public documented Spot executed-trades WebSocket is not currently available.

### Recent Spot trades

`GET https://api1.tabdeal.org/r/api/v1/trades`

Supported query parameters are `symbol` or `tabdealSymbol`, and `limit` (default 50, maximum 1,000). `startTime`, `endTime`, and `fromId` are not supported. The endpoint therefore returns only the latest available trades, newest first, without a documented historical pagination mechanism.

### API-key statement

Support stated: all active API keys have access to all API features and there is no IP restriction.

This statement must be treated as a security concern, not as permission to use every endpoint. The current bot continues to use public market-data endpoints only. No private balance, account, trading, transfer, withdrawal or permission-change endpoint was called for this research.

## Consequences for architecture

| Need | Preferred source | What it does not prove |
|---|---|---|
| Historical candles | Public `/r/plots/history/` | Executable prices or fills |
| Recent trade snapshot | Public `/r/api/v1/trades` | Complete trade history or a live trade stream |
| Live order book | Public Spot depth WebSocket | Executed trades, complete order lifecycle or durable book synchronization |

Historical chart bars are stored and tested separately from trade-derived local bars. Source timestamp phases are preserved; unclosed bars are excluded; missing intervals are not synthesized. Chart volume denomination remains unverified and is not used by the strategy research.

## Open security questions for support

Before any private API key is used for automation, obtain written confirmation of:
1. Whether API keys can be created with withdrawals and internal transfers technically disabled.
2. Whether order/trading permissions can be restricted independently from account-read permissions.
3. Whether a separate key or account can be restricted to read-only access.
4. Whether API key creation, rotation and revocation are available without enabling any withdrawal scope.
5. Whether the “no IP restriction” statement means there is no allowlist feature at all, or merely no mandatory IP lock.

Until these points are clear, keep all current project paths public-data-only. Never put API key or secret values in Git, logs, reports or project documents.
