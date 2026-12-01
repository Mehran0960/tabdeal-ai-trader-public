# Dual-Market MVP Operating Report — 2026-12-01

## Release

- Repository: `Mehran0960/tabdeal-ai-trader-public`
- Main commit: `00e05d7b26c70792c36d7866350c46e1139d8f71`
- Conservative FX valuation change: PR [#189](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/189), merged after successful PR CI and successful main CI run [#46584455327](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/46584455327).
- Cloudflare Worker: `tabdeal-mvp-shadow`
- Active Worker version: `46c81d21-e8b1-4124-8829-cdaaeb97c386` (version 53), 100% traffic.
- D1 migration `0016_tabdeal_dual_market_opportunity_engine.sql` is applied; opportunity, signal, Paper ledger and 1h/1d candle tables are present.
- Existing D1 and secret bindings were preserved. No secret values were read or changed.
- Cron remains every minute; the dual-market discovery scan cadence is five minutes.

## Live operating snapshot

Latest persisted opportunity snapshot observed at **2026-12-01 05:40:04 UTC**:

- 8 markets evaluated: 6 USDT-quoted and 2 IRT-quoted (Toman).
- No markets were excluded from this bounded watchlist.
- 1m, 5m and 15m local trade-derived timeframes were ready for all 8 markets.
- 1h, 4h and 1d histories were not yet sufficient for the configured strategy thresholds.
- Synthetic USDT/Toman valuation bridge was usable, derived from BTCUSDT/BTCIRT and ETHUSDT/ETHIRT books. The conservative ask-side rate was used for IRT-equivalent valuation and sizing. This is a valuation reference, not an executable conversion route.
- 0 ranked candidates and 0 Paper-eligible entries in the latest scan. The engine correctly declined to manufacture a trade when estimated costs and signal conditions did not justify entry.

## Paper portfolio

- Virtual starting wallets: 100 USDT and 30,000,000 Toman.
- Latest stored USDT-equivalent equity: approximately 200.24 USDT, valued using the conservative FX ask.
- Realized PnL: 0; completed trades: 0; open positions: 0.
- The equity difference from earlier snapshots is FX revaluation of the virtual Toman wallet, not realized trading loss.
- Paper entries use order-book depth walking; exits use local trade-candle triggers with conservative cost reserves. They are estimates, not exchange fills.
- The older standalone IRT canary continues to manage and close its pre-existing virtual position, but new entries in that legacy ledger are disabled. New IRT and USDT Paper entries must pass through the shared dual-market portfolio; the legacy IRT signal/markout stream remains research-only.

## Risk controls

- Maximum planned loss per entry: 0.25% of total virtual equity.
- Maximum gross exposure: 20% of equity.
- Quote-wallet cash reserve: 20%.
- Daily loss stop: 2%.
- Peak-to-trough drawdown stop: 20%.
- Maximum concurrent positions: 1.
- ATR-based stops wider than 2% are rejected.
- Profit ladder: 40% / 30% / 30% at 1R / 2R / 3R; maximum holding time 24 hours; three consecutive losing trades trigger a six-hour cooldown.
- Kill switch: Worker variable `TABDEAL_DUAL_MARKET_KILL_SWITCH=true` blocks new entries for this subsystem.

## Live-trading gate

The readiness endpoint remains **BLOCKED / WAIT** with five blockers:

1. No strategy qualified in the latest 18-hypothesis research screen.
2. Slow-trend history is insufficient (2 contiguous local 4h candles versus 1,200 required by the separate slow-trend gate).
3. Exchange order-book snapshot/delta sequencing and recovery are not verified to execution grade.
4. Durable live order lifecycle (idempotency, ambiguous submission recovery, partial fills, cancel/replace and restart reconciliation) is not verified.
5. Fresh read-only free balances are not verified for portfolio allocation.

The dual-market subsystem remains Paper-only: zero exchange orders, no private account API use, and no funds moved. No automatic live-trading, account-write, order or transfer permissions were enabled.

## Scope and known limitations

- This MVP scans a bounded operational watchlist, not every listed Spot market. Current coverage is six core USDT symbols plus BTCIRT and ETHIRT.
- Higher timeframes become eligible only as sufficient native local Tabdeal trade-derived history accumulates. No guessed historical-kline endpoint or foreign OHLCV substitution is used.
- Cross-quote basis is observation-only. It is not treated as executable arbitrage without a real conversion route, inventory controls and three-leg partial-fill/recovery handling.
- The heuristic rank score is not a calibrated success probability. No Sharpe, Sortino, expectancy or profitability claim is made from the current sample.

## Endpoints

- `GET /market-data/opportunities`
- `GET /market-data/readiness`
- `GET /health`

**Operating decision: continue autonomous discovery and forward Paper observation; do not activate live orders.**


## Legacy IRT Paper entry consolidation — 2026-12-01

The standalone `tabdeal-irt-toman-paper-v1` ledger is now a close-only compatibility path. The Worker explicitly disables new entries in that ledger while continuing to process its existing open position through the same local candle, stop, take-profit and time-stop lifecycle. The legacy signal/markout capture remains active for research, but it no longer opens portfolio positions. New Paper entries in either quote asset belong to `tabdeal-dual-market-paper-v1`, which enforces one shared position limit and shared risk sizing. The pure ledger transition remains testable with explicit `allowNewEntries: true`; its production runner defaults to `false`.

This change does not merge or relabel historical balances, events, or PnL between the two ledgers. The old IRT position is allowed to close under its original Toman-denominated assumptions. No actual Tabdeal order or account balance is touched.
