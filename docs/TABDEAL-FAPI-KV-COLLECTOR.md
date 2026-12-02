# Tabdeal FAPI persistent market research Worker — free-tier KV budget

## Storage choice

The free D1 daily row-write quota was exhausted in this account. R2 is not enabled. The FAPI research Worker therefore uses a dedicated Workers KV namespace with a 14-day TTL. It does not write into the shared D1 database used by the Spot Paper collector.

## Write-budget policy

The Worker stores exactly one immutable timestamped snapshot per successful or failed collection run:

- Key: fapi-snapshots/YYYY-MM-DD/<UTC epoch milliseconds>
- TTL: 14 days
- Writes per run: one
- Cron target: every two minutes (720 writes/day)
- Free-tier KV write allowance: 1,000 writes/day
- Safety headroom: approximately 280 writes/day for diagnostics or manual recovery

The collector no longer writes a separate fapi/latest pointer. /health and /markets find the newest daily snapshot key and read that snapshot. MAX_DAILY_SNAPSHOTS is set to 800, below the KV list limit of 1,000 and above the 720 expected snapshots per UTC day at two-minute cadence.

At the observed 120-market universe, eight core books are sampled each run and the remaining 112 markets rotate in four groups. With two-minute runs, the full universe is covered in approximately eight minutes.

## Worker operation

- Public unauthenticated GET only: FAPI ping, exchangeInfo and depth.
- Routes: /health, /summary?date=YYYY-MM-DD, /markets, /snapshots?date=YYYY-MM-DD&symbol=BTC_USDT.
- /internal/run is POST-only and requires the secret FAPI_COLLECTOR_TOKEN; it triggers the same public-data collection.
- There is no account API, trading, leverage mutation, transfer or withdrawal code in this Worker.

## Quota incident and correction

On 2026-12-02, the first production deployment produced a one-minute snapshot cadence even though the schedule API reported */5 * * * *. This would have required 2,880 KV writes/day with the former two-key design and exceeded the free daily allowance. The collector schedule was stopped while the design was corrected.

The new design halves the key writes and targets */2 * * * *, for approximately 720 writes/day. This cadence must still be verified from actual snapshot timestamps after deployment; the Cron configuration alone is not treated as proof of the run rate.

## Research and execution boundary

This Worker stores market quality, depth and book-walk observations; it does not generate trade entries or calibrated probabilities of profit. FAPI public exchangeInfo did not expose a verified minimum notional in the inspected response. User-specific fees, margin balance, account permission, leverage limit and liquidation schedule remain unverified. Keep leveraged execution disabled until after-cost untouched OOS evidence and a separately reviewed account execution lifecycle pass.
