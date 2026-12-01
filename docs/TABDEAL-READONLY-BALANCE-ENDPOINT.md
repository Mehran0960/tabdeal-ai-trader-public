# Tabdeal read-only quote-balance diagnostic

The Worker exposes `GET /internal/diagnostics/tabdeal-balances`.

- It signs read-only `GET /account` and `GET /asset/get-funding-asset?asset=...` requests with the Worker-bound Tabdeal API credentials.
- It requests only the native `USDT` and `IRT` assets. The Spot and funding-wallet views are returned separately.
- The Spot account may contain repeated zero-value rows. Those zero rows are summed safely; multiple non-zero rows without a wallet identifier fail closed.
- The endpoint reports `free`, `freeze`, and the compatibility `locked` field separately. Exact decimal-string arithmetic is used; `IRT` is represented as Toman in the project and is never multiplied by ten.
- If the Spot and funding endpoints return exactly the same balance components, the combined view counts the amount once. If they differ, it returns both views but does not guess an aggregate; the caller must reconcile the wallet relationship before using a combined total.
- Every other asset is discarded before creating the response. The raw account response is never returned, persisted or logged.
- Missing, duplicated non-zero, or malformed rows fail closed. An absent asset row is not assumed to be zero.
- The route requires a Bearer token matching `TABDEAL_DIAGNOSTIC_TOKEN`. It rejects query strings and non-GET methods.
- It cannot place/cancel orders, withdraw, transfer or move funds. This is a read-only account query.

Example (run from a trusted terminal; do not put the token in a URL or commit it):

```sh
curl -H "Authorization: Bearer $TABDEAL_DIAGNOSTIC_TOKEN" \
  "https://<worker-host>/internal/diagnostics/tabdeal-balances"
```

The response is a point-in-time snapshot. A trading decision must still re-check the Spot free balance immediately before sizing any future order and account for open orders, fees, minimum notional, market depth and existing exposure. Funding-wallet funds are not assumed to be available for Spot orders without a verified transfer or venue-specific mechanism. A balance snapshot alone does not grant live-trading readiness.
