# Tabdeal FAPI persistent market research Worker — KV edition

## Storage choice

The free D1 daily row-write quota was exhausted in this account during initial migration. R2 is not enabled in the account. To avoid a paid upgrade, this Worker uses a dedicated Workers KV namespace with a 14-day TTL.

Free-tier plan checks: 1,000 writes/day, 100,000 reads/day, 1,000 list operations/day, and 1 GB of storage. The collector performs two key writes per 5-minute run (one immutable timestamped snapshot and one latest pointer), or approximately 576 writes/day. Daily history routes list one UTC date and fetch at most 288 snapshots, staying below the per-invocation 1,000 external-operation bound.

## Worker operation

- Cron: every five minutes.
- Markets per scan: 44.
- Core markets: BTC, ETH, XRP, SOL, BNB, DOGE, ADA and TRX.
- Remaining active markets rotate across four groups, giving full 120-market coverage in about 20 minutes at the current universe size.
- Public unauthenticated GET only: FAPI ping, exchangeInfo and depth.
- Per-run object key prefix: fapi-snapshots/YYYY-MM-DD/ plus UTC epoch milliseconds.
- Latest pointer key: fapi/latest.
- TTL: 14 days.
- Routes are GET-only except /internal/run, which requires the Worker secret FAPI_COLLECTOR_TOKEN and accepts POST. It only triggers the same public-data collection.
- There is no account API, trading, leverage mutation, transfer or withdrawal code in this Worker.

## Read-only endpoints

- /health: latest run pointer.
- /markets: latest observed market universe.
- /summary?date=YYYY-MM-DD: daily per-symbol spread observations.
- /snapshots?date=YYYY-MM-DD&symbol=BTC_USDT: individual book history for one symbol and UTC day.
- /snapshots-batch?date=YYYY-MM-DD: returns the USDT symbols actually present in that UTC day's stored book snapshots, then projects history for that point-in-time universe. This no-symbol form is used for historical research so today's active-market list cannot exclude symbols that were delisted later.
- /snapshots-batch?date=YYYY-MM-DD&symbols=BTC_USDT,ETH_USDT: optional explicit-symbol projection for bounded diagnostics.

## Research and execution boundary

This Worker stores market quality and book-walk observations; it does not generate a trade entry or calibrated probability of profit. FAPI public exchangeInfo does not expose verified minimum notional in the observed response. User-specific fees, margin balance, account permission, leverage limit and liquidation schedule remain unverified. Keep the strategy in Shadow/Paper until after-cost untouched OOS evidence and a separately reviewed account execution lifecycle pass.
