# Tabdeal FAPI executable-book Paper research — 2026-12-03

## Purpose and execution boundary

This module turns the existing public, read-only FAPI book snapshots into an auditable *forward markout research* stream. It does not submit simulated orders to the exchange, does not claim exchange fills, and does not authorize live trading.

The source is the dedicated Cloudflare Worker endpoint:

`GET /snapshots?date=YYYY-MM-DD&symbol=BTC_USDT`

The Worker captures up to eight core markets at the five-minute cadence as part of the wider 120-market rotation. The research runner reads only the public snapshot history for those eight core symbols. It does not use account credentials or private endpoints.

## Snapshot quality

A usable row must have:
- A valid UTC capture timestamp.
- A non-crossed best bid/ask and positive mid.
- A non-negative spread.
- A valid depth-imbalance ratio in [0,1].
- Visible orderbook coverage for both sides of the $2 reference notional, with usable VWAPs and reported walk costs.

Duplicate timestamps are counted as invalid rows; future-dated rows are ignored. Snapshot gaps are not interpolated. Four contiguous observations are required to establish a three-interval lookback. The configured interval is five minutes, and each adjacent gap must be between three and eight minutes.

## Pre-registered exploratory families

The thresholds below are initial hypotheses for forward observation. They were not selected or tuned to maximize the current history and have no demonstrated predictive edge.

1. `BOOK_IMBALANCE`: LONG when top-20 bid depth / (bid + ask depth) is at least 0.65; SHORT when it is at most 0.35.
2. `PRICE_MOMENTUM`: LONG when 15-minute mid-price momentum is at least +8 bps; SHORT when it is at most -8 bps.
3. `IMBALANCE_PLUS_MOMENTUM`: require both conditions to agree in direction.

All families require spread <= 5 bps and a visible $2 notional walk on both sides. Entries for the same symbol/family are separated by at least 15 minutes to reduce directly overlapping observations. This does not prove statistical independence.

## Executable-book markout

Reference quote notional is $2 USDT. LONG entry uses the observed ask-side VWAP; LONG exit uses the later bid-side VWAP. SHORT entry uses the observed bid-side VWAP; SHORT exit uses the later ask-side VWAP.

For LONG:

`markout_bps = (exit_bid_vwap / entry_ask_vwap - 1) * 10,000`

For SHORT:

`markout_bps = (entry_bid_vwap / exit_ask_vwap - 1) * 10,000`

Because VWAPs are taken from the actual depth snapshots, the quoted markout already includes the observed spread and visible-book walk at entry and exit. It does not add those same costs a second time.

Markouts are recorded at five and fifteen minutes, using the first later book snapshot at or after the horizon, but no more than two minutes late. If a valid exit snapshot is missing, the outcome remains unresolved.

The report's `breakEvenRoundTripFeeBps` equals the post-book-walk markout. It is the maximum total round-trip fee (in bps) that would reduce that specific observation to zero before funding and other unobserved costs. A negative value means the trade loses before commission. It is not an estimate of Tabdeal's actual FAPI fee rate.

## Interpretation

- Snapshot markout is not an order fill, realized PnL, or a calibrated TP-before-SL probability.
- No stop-loss, take-profit ladder, funding, liquidation, minimum order, account collateral or server-side stop is simulated in this first screen.
- The current account audit did not verify positive FAPI USDT collateral, account-specific trade-fee samples or all eight symbol leverage reads.
- The current report always leaves `liveExecutionAllowed=false`.
- The promotion policy remains the separate FAPI gate: at least 100 independent, untouched OOS outcomes; calibrated lower 95% confidence bound for TP-before-SL >=70% and at least 10 percentage points above cost-adjusted break-even; positive expectancy after all execution and funding costs; no look-ahead; verified collateral, minimum order, margin mode, market/account leverage, stop and liquidation buffer.

## Output and retention

The scheduled runner (every 30 minutes) downloads public book histories for the eight core markets. It writes:
- a short-lived diagnostic/report artifact with the latest candidate observations;
- an append-only daily summary on `signal-history/data/tabdeal-fapi-book-paper/`.

Permanent history stores counts and aggregate markout results only. It does not store raw orderbooks, exact account balances, API keys, signatures or private account data.

## Initial success criteria

The first operational milestone is repeatable snapshot ingestion with correct freshness/gap handling and complete markout resolution. A strategy is not promoted because it generates signals or produces one positive window. Promotion requires chronological out-of-sample validation and all account/execution gates above.
