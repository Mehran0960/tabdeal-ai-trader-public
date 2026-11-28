# Dynamic Tabdeal Spot rotation universe

Status: **Tabdeal-first local discovery is implemented and the first expanded capture succeeded.** Binance is optional historical enrichment, not a market-eligibility dependency or execution venue.

## Authoritative local universe

The collector reads Tabdeal `GET /exchangeInfo` and admits markets only when they are active Spot USDT pairs, have valid local lot-size / minimum-notional / tick-size rules, and are not excluded stablecoin/fiat proxies or leveraged-token products.

The latest verified capture (2026-11-28 19:52 UTC, GitHub Actions run [46183426049](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46183426049)) reported:

- 500 eligible Tabdeal USDT Spot markets; all 500 selected.
- Local observation cap: 1,200; zero markets omitted, `coverageComplete=true`.
- 344 of the 500 were cross-listed on Binance and therefore had optional external 4h history available.
- The collector attempted fresh Tabdeal depth snapshots for the full selected local universe. A successful workflow is not proof every book was valid; use the sanitized run artifact's `validTabdealBooks` and `failedTabdealBooks` counts for that distinction.
- No account endpoints, credentials, orders or funds were used.

The local universe is sorted deterministically by symbol. Binance listing, volume and trade count never filter or rank local Tabdeal markets.

## Optional historical enrichment

- Binance Spot public Market Data Only is used for 4h OHLCV history where the same asset/quote pair is listed and active. It is not required for local discovery or Tabdeal book capture.
- Historical capture is capped at 400 symbols per run (increased from 300 so the currently observed 344 cross-listed markets fit within the cap).
- Backfill horizon is up to 730 days; incremental history is appended and deduplicated on the `signal-history` branch.
- If Binance is unavailable, Tabdeal discovery and local-book capture continue. A symbol without enough external or independently verified local history is excluded from history-dependent tournament research; it is not assigned fabricated candles.
- Kraken remains a separate cross-source research lane for supported symbols and intervals, not a local execution source.

If the number of Binance-cross-listed Tabdeal markets grows beyond 400, the collector must report the historical-coverage shortfall and the selection policy must be revisited; do not silently claim complete historical coverage. The 1,200 local observation cap and 400 history cap are separate controls.

## IRT and other quote assets

IRT and other non-USDT pairs are kept outside the USDT universe. The live watcher can observe IRT metadata/books, but IRT is not eligible for strategy comparison or automated execution until the quote denomination, settlement unit, conversion semantics and market-rule interpretation are independently verified. Never treat IRT, IRR and Toman as interchangeable.

## Research and execution boundaries

- Market listing is not a buy/sell signal.
- Binance/Kraken candles are research context, never Tabdeal executable prices.
- Local spread, depth, fees, tick/lot rules, latency, partial fills and order eligibility must be evaluated using Tabdeal evidence.
- A capped or stale data set cannot be described as complete.
- No market-data collector can authorize a trade or bypass risk controls.
