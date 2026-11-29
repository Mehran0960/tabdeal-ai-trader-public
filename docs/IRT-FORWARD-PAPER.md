# IRT / Toman forward-Paper canary

## Scope

- The IRT capture canary set is `BTCIRT` and `ETHIRT`, capped at two symbols to keep the shared D1 read/write budget bounded. BTCIRT is included because its live public order book showed materially stronger two-sided depth than ETHIRT.
- Tabdeal Spot `quoteAsset=IRT` is native Toman. Prices, trade turnover, depth, entry notional, quantities and markouts are stored in their native units; no x10 conversion is applied.
- Trade tape and 1-minute candles reuse the symbol-keyed market-data tables. IRT signal and forward-markout observations go to `tabdeal_irt_local_paper_signals`, whose notional column is `reference_notional_irt`. They never enter the USDT-labelled local Paper table or the USDT forward portfolio.
- The `USDTIRT` pair is used only as a fresh conversion bridge for a quote-denominated depth floor. The 25 USDT equivalent is multiplied by the current USDTIRT midpoint to derive a Toman depth threshold. This does not convert a BTCIRT or ETHIRT price, trade, balance or PnL to USDT.

## Entry observation gates

A forward-Paper entry observation is recorded only when all checks pass:

1. The symbol is in the explicit two-symbol IRT allowlist and Tabdeal's current exchangeInfo shows it as `TRADING`, Spot-enabled, quote asset `IRT`, with valid LOT_SIZE, PRICE_FILTER and MIN_NOTIONAL fields.
2. The USDTIRT bridge book is valid and its spread is no more than 5 bps.
3. The IRT symbol's REST book spread is no more than 30 bps and both sides have at least 25 USDT-equivalent visible depth inside 25 bps (five times the approximately 5 USDT micro-ticket at the current bridge rate).
4. The local strategy has 240 usable one-minute trade-derived candles and the five-minute evaluation is fresh.
5. The proposed Toman notional (1,500,000 IRT micro reference size) can be rounded down to the actual LOT_SIZE step, rounded up to the PRICE_FILTER tick and still clears the exchange MIN_NOTIONAL.

The reference amount is virtual measurement size, not a live allocation and not a statement about the account balance.

## Forward measurement

- The alpha trigger is intentionally broader than the first EMA alignment: it accepts either EMA9 above EMA21 with a bullish 5m trend, or a rising EMA9 / price recovery above EMA9 while the 5m trend is bullish and the MACD histogram is improving. RSI range is 45–72 and the ATR band is 0.015%–1.0%.
- This relaxes signal selection and scales the IRT book-depth floor to the current reference ticket: 25 USDT-equivalent per side, still about 5× the 5 USDT virtual micro-notional. The 240-minute history, 15m/60m trade-count floors, 75% maximum no-trade share, 5-minute evaluation freshness, ≤5 bps USDTIRT bridge spread, ≤30 bps IRT book spread, two-sided depth, exchange lot/tick/min-notional checks, and 40 bps/side baseline fee accounting remain enforced.
- The previous v1 observations remain in the table for historical comparison; this new signal version is separately keyed and will not rewrite the old results.
- Signal strategy: `ema9-21-5m-rsi14-macd-recovery-irt-v2`.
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
- Do not expand beyond two IRT canaries until D1 usage, continuous candle quality, real trade activity and net-after-fee outcomes justify it.
- Do not enable live orders from this canary. Promotion requires a separate IRT virtual portfolio with persistent position accounting, verified private account permissions, idempotent order reconciliation, tested stops/targets, strategy out-of-sample validation and independent risk caps.
