# IRT / Toman forward-Paper canary

## Scope

- The first IRT capture canary is `ETHIRT` only. It is intentionally capped at one symbol to keep the shared D1 read/write budget bounded.
- Tabdeal Spot `quoteAsset=IRT` is native Toman. Prices, trade turnover, depth, entry notional, quantities and markouts are stored in their native units; no x10 conversion is applied.
- Trade tape and 1-minute candles reuse the symbol-keyed market-data tables. IRT signal and forward-markout observations go to `tabdeal_irt_local_paper_signals`, whose notional column is `reference_notional_irt`. They never enter the USDT-labelled local Paper table or the USDT forward portfolio.
- The `USDTIRT` pair is used only as a fresh conversion bridge for a quote-denominated depth floor. The 1,000 USDT equivalent is multiplied by the current USDTIRT midpoint to derive a Toman depth threshold. This does not convert an ETHIRT price, trade, balance or PnL to USDT.

## Entry observation gates

A forward-Paper entry observation is recorded only when all checks pass:

1. The symbol is in the explicit one-symbol IRT allowlist and Tabdeal's current exchangeInfo shows it as `TRADING`, Spot-enabled, quote asset `IRT`, with valid LOT_SIZE, PRICE_FILTER and MIN_NOTIONAL fields.
2. The USDTIRT bridge book is valid and its spread is no more than 5 bps.
3. The IRT symbol's REST book spread is no more than 30 bps and both sides have at least 1,000 USDT-equivalent visible depth inside 25 bps.
4. The local strategy has 240 usable one-minute trade-derived candles and the five-minute evaluation is fresh.
5. The proposed Toman notional (15,000,000 IRT reference size) can be rounded down to the actual LOT_SIZE step, rounded up to the PRICE_FILTER tick and still clears the exchange MIN_NOTIONAL.

The reference amount is virtual measurement size, not a live allocation and not a statement about the account balance.

## Forward measurement

- Signal strategy: `ema9-21-50-rsi14-macd-5m-irt-v1`.
- Markout horizons: 5, 15 and 60 minutes from actual observation time, using the first complete real-trade candle after the target, with no-trade bars excluded.
- Fee scenarios: 10, 20 and 40 bps per side. The 40 bps scenario matches the currently observed account fee schedule; it is the relevant baseline until a different IRT fee is verified.
- Entry latency and exit-side spread/latency buffers are modeled conservatively. All reported returns are net of round-trip fees and these modeled costs.
- Delayed horizons are stored with actual elapsed time and excluded from strict-window performance averages.

## Safety and rollout

- This is signal-level forward Paper, not a complete virtual cash/position ledger. It does not create, cancel or amend any exchange order and does not use account credentials.
- The deployed USDT Paper portfolio and its risk state are untouched.
- The D1 migration `0012_tabdeal_irt_local_paper_signals.sql` must be applied before deploying the Worker build that references this table.
- Operational status endpoints after deployment:
  - `/market-data/irt-health` — IRT trade-capture health.
  - `/market-data/irt-paper` — latest signal and strict 60-minute net markout summary.
- Do not expand beyond one IRT canary until D1 usage, continuous candle quality, real trade activity and net-after-fee outcomes justify it.
- Do not enable live orders from this canary. Promotion requires a separate IRT virtual portfolio with persistent position accounting, verified private account permissions, idempotent order reconciliation, tested stops/targets, strategy out-of-sample validation and independent risk caps.
