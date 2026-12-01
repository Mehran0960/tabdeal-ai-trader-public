# Tabdeal read-only quote-balance diagnostic

The Worker exposes `GET /internal/diagnostics/tabdeal-balances`.

- It signs one private `GET /account` request with the Worker-bound Tabdeal API credentials.
- It returns only the native `USDT` and `IRT` balance rows: free, locked and exact decimal-string total. `IRT` is displayed as Toman in the project; no ×10 conversion is applied.
- Every other asset is discarded before creating the response. The raw account response is never returned, persisted or logged.
- Missing, duplicated or malformed asset rows fail closed; an absent row is not assumed to be zero.
- The route requires a Bearer token matching `TABDEAL_DIAGNOSTIC_TOKEN` (or a separately installed temporary one-shot token). It rejects query strings and non-GET methods.
- It cannot place/cancel orders, withdraw, transfer or move funds. This is a read-only account query.

Example (run from a trusted terminal; do not put the token in a URL or commit it):

```sh
curl -H "Authorization: Bearer $TABDEAL_DIAGNOSTIC_TOKEN" \
  "https://<worker-host>/internal/diagnostics/tabdeal-balances"
```

The response is a point-in-time snapshot. A trading decision must still re-check the free balance immediately before sizing any future order and account for open orders, fees, minimum notional, market depth and existing exposure. A balance snapshot alone does not grant live-trading readiness.
