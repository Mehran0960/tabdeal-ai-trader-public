# Operational audit — 2026-12-09

**Audit time:** 2026-12-09 17:43 UTC  
**Repository:** `Mehran0960/tabdeal-ai-trader-public`  
**Main HEAD inspected:** `c379f70055dabfebd79b557a892501ec460b502e`  
**Mode:** read-only runtime inspection; no trading or deployment actions.

## GitHub

- The default branch contains `.github/workflows/ci-only.yml` and `.github/workflows/PAUSED.md`.
- CI-only validation is limited to pull requests and manual dispatch. No scheduled GitHub market-collection or trading workflow is enabled.
- The 2026-12-09 mandate amendment is present in the current branch and authorizes conditional autonomous BUY/SELL across Tabdeal product families genuinely supported by both the official API and the owner's account. It does not activate live trading.

## Cloudflare Cron schedules

The five available Cron slots are occupied:

| Worker | Cron | Current interpretation |
|---|---|---|
| `tabdeal-fapi-market-shadow` | `*/5 * * * *` | Tabdeal public FAPI market-data collector |
| `affilio-minute-dispatcher` | `*/2,3,13,23,33,43,53 * * * *` | Other project; left unchanged |
| `goushibaaz-trend-scout` | `0 * * * *` | Filo; left unchanged |
| `mofid-cross-asset-watch` | `*/15 * * * *` | Mofid; left unchanged |
| `mofid-market-monitor` | `*/15 5-9 * * SAT,SUN,MON,TUE,WED` | Mofid; left unchanged |

The FAPI schedule was registered at `2026-12-09T17:30:16Z`. The schedules for `tabdeal-mvp-shadow` and `domestic-exchange-market-shadow` are empty. No Cron schedule was changed during this audit.

## First verified FAPI execution

Cloudflare KV key `fapi/latest` and the immutable snapshot it references show:

- Capture timestamp: `2026-12-09T17:40:58Z`.
- Active USDT markets: 123.
- Books selected: 44.
- Valid books: 44.
- Failed books: 0.
- Rotation groups: 4; estimated full-universe cycle: 20 minutes.
- Median observed spread: 4.9174 bps.

This is a successful public market-data capture, not a signal, simulated fill, realized PnL or strategy qualification. The execution fields explicitly report `liveTradingEnabled=false`, `ordersSubmitted=false`, and `fundsMoved=false`.

The FAPI Worker has the expected KV binding and collector-token binding. Its observability/log persistence is disabled. No secret values were read. The collector's schedule and first run do not prove that the separate Spot/Paper runtime is running.

## Safety and current blockers

- Automatic live trading remains disabled.
- No strategy has passed the required after-cost, untouched out-of-sample and prospective Paper gates.
- Historical account audit showed zero available USDT collateral despite positive wallet/margin balances; this must be rechecked read-only and reconciled before any FAPI activation.
- No fresh continuous Spot/Paper or domestic cross-venue run was verified.
- No account balance, open order, or position was queried in this audit.
- No exchange order, cancellation, leverage change, transfer, deposit or withdrawal was attempted.
- No Worker deployment, secret change, D1 mutation, or Cron modification was made.

## Next steps

1. Verify consecutive FAPI runs and a complete rotation cycle; monitor KV usage and retention against the free-tier budget.
2. Design a Tabdeal-only dispatcher using the existing Tabdeal Cron slot, with explicit internal authentication, idempotency, timeout handling and independent tests. Do not change the four other project schedules.
3. Restore Spot trade-tape and Paper collection only after the dispatcher and deployed/source parity are verified.
4. Recheck product/account entitlements, free collateral, fees, funding, exchange filters and order lifecycle using read-only methods.
5. Add macro/news context as timestamped, attributed research data; never let a news model bypass deterministic risk gates.
6. Keep the engine at WAIT / NO TRADE until all strategy and execution gates pass.
