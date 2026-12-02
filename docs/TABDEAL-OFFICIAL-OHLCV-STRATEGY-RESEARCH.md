# Tabdeal official OHLCV short-horizon research

## Purpose

This is a separate historical research track over Tabdeal's own public Spot chart-history source. It does not modify the live Worker, Paper allocator, existing Binance-derived tournament, or the live-trading mandate.

The source is `TABDEAL_OFFICIAL_OHLCV`. It reads only append-only daily JSONL records on `signal-history/data/tabdeal-official-ohlcv`, resolves later `candle_revision` records in memory, and never rewrites original evidence.

## Instrument and timeframe separation

- USDT markets are analyzed only against other USDT markets.
- IRT markets are analyzed only against other IRT markets; the native unit is Toman.
- BTC-quoted markets are excluded from those groups.
- 5m, 15m, 1h and 4h are tested separately. The source timestamps' native interval phase is preserved; no UTC-midnight re-alignment or synthetic bars are introduced.
- Only a common latest contiguous segment across at least three symbols can be screened. Gaps, misaligned phases and stale data make a group unavailable.

## Fixed research hypotheses

Three fixed long-only Spot hypotheses are evaluated:

1. 6h/24h EMA trend plus risk-adjusted 24h cross-sectional momentum, with a broad-market trend filter.
2. 72h Donchian breakout with a 24h channel exit.
3. RSI(2) pullback only while the 7-day trend is rising, with a 6h mean exit and 48h maximum hold.

Signals are formed after a bar closes and filled at the next bar open. No shorting, borrowing, leverage, volume signal, VWAP or order-book inference is used.

## Costs and statistical gates

Each hypothesis is tested under three per-order friction assumptions:

| Scenario | Fee per order | Slippage per order |
|---|---:|---:|
| Base | 40 bps | 10 bps |
| Moderate | 50 bps | 25 bps |
| Severe | 75 bps | 50 bps |

These are explicit research assumptions, not verified account fees or measured fills. Each buy and sell leg pays both fee and slippage. Equal-weight buy-and-hold in the same quote-asset group is the benchmark. Results are split chronologically: first 70% discovery, final 30% out-of-sample, with disjoint 12-hour windows. Benjamini-Hochberg adjustment is applied over all evaluated group/strategy/cost cases.

A strategy becomes a candidate for *prospective Paper review only* if it is positive net of costs, beats the equal-weight benchmark, has drawdown no greater than 20%, at least six switches, at least 12 OOS windows, at least 60% positive outperformance windows, and FDR q <= 0.05 in every cost case.

## Non-negotiable caveats

- Tabdeal's OHLCV `volume` denomination is unverified. Volume is therefore validated but excluded from all features.
- OHLCV does not contain executable order-book prices, queue position, spread, partial fills, market impact or real fees. The modeled next-open fill and slippage remain approximations.
- The initial 70/30 backfill is historical research, not prospective forward validation. Even a qualified historical family cannot activate Paper or live orders.
- The fixed shortlist reflects current markets and may have survivorship/listing bias. It is not a point-in-time historical universe.
- This workflow is diagnostic only: Paper, live execution, leverage, shorting, borrowing and funds movement remain disabled.
