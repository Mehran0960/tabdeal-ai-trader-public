# Tabdeal Professional-Leverage (FAPI) Research Status

**Evidence timestamp:** 2026-12-03 09:28 UTC  
**Main revision:** `6cf76d6e2`  
**Mode:** public market observation + research-only Paper markouts  
**Live execution:** disabled

## Scope and authority boundary

The current engineering focus is Tabdeal's professional-leverage FAPI market-data path. This is a separate execution product from Tabdeal Spot; the older Spot standing mandate and dual-market charter do not automatically authorize FAPI orders, leverage changes, or margin operations.

The professional-leverage path is therefore **research-only** until a separate, explicit FAPI live-trading mandate is recorded and all account, strategy, risk, and execution gates pass. No order placement/cancellation, leverage mutation, transfer, deposit, withdrawal, or API-permission change is part of the current workflow.

## Verified automated runs

- [Public Research CI](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/47076293218): success on main revision `6cf76d6e2`.
- [Rotating-market FAPI Paper research](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/47076293034): success; research artifact [15704526856](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/47076293034/artifacts/15704526856).
- [Five-minute core-book FAPI Paper research](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/47074001530): success; result appended to the `signal-history` branch.
- [Signed read-only FAPI account audit](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/47074001506): request and reporting workflow succeeded, but important account fields remain unresolved.

## Live Cloudflare collector audit

Read-only Cloudflare account inspection on 2026-12-03 independently confirmed the production Worker configuration and actual KV timestamps:

- Worker: `tabdeal-fapi-market-shadow`; active deployment carries 100% traffic.
- Cron trigger: `*/5 * * * *` (every five minutes).
- The KV namespace contained 115 timestamped snapshots for 2026-12-03 between 00:00:44 and 09:30:44 UTC. All 114 observed gaps were exactly five minutes; no one- or two-minute cadence was present.
- Main-branch Worker code writes one immutable snapshot plus one `fapi/latest` pointer per collection run: two KV writes per run. At 288 runs/day, the expected total is 576 writes/day.
- Cloudflare's [Workers KV pricing page](https://developers.cloudflare.com/kv/platform/pricing/) (updated 2026-10-30) lists 1,000 KV writes/day on the Free plan. The observed five-minute schedule therefore uses about 57.6% of that allowance, before any other KV writer.
- The main-branch daily-history cap is 300 snapshots; 288 scheduled snapshots/day fit, with 12 extra slots. Do not increase collection frequency without a new budget and list-limit review.

The open [PR #254](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/254) describes a two-minute cadence and 800-key cap, but it is not deployed and is stale relative to the verified five-minute production schedule. Do not merge it as-is. The current pointer costs an extra KV write but avoids a KV list operation on every `/health` and `/markets` lookup; at the measured cadence, that trade-off remains within the documented write allowance.

## Rotating-market sample

The latest rotating-market report recorded:

- 120 active USDT FAPI markets in the observed universe; 112 non-core markets eligible for rotation.
- All 112 rotating markets were readable.
- The batch history endpoint returned HTTP 200 and read 114 snapshot runs in one history pass.
- 3,208 observed book snapshots; report marked the data as not stale.
- Reference order-book walk notional: 2 USDT. These are market observations, not executed or simulated fills in an order ledger.

Selected forward markout summaries (basis points after the observed entry/exit visible-book VWAP, **before exchange fees and funding**):

| Research family | Horizon | Completed observations | Mean bps | Median bps |
|---|---:|---:|---:|---:|
| Book imbalance | 20m | 308 | -3.48 | -5.84 |
| Book imbalance | 60m | 157 | 9.59 | -9.09 |
| Book imbalance | 240m | 43 | 112.58 | 80.25 |
| 1h momentum | 20m | 836 | 2.06 | -4.66 |
| 1h momentum | 60m | 332 | 25.79 | -7.68 |
| 1h momentum | 240m | 90 | 106.26 | 1.15 |
| 1h imbalance + momentum | 60m | 91 | 35.27 | -6.78 |
| 4h momentum | 60m | 204 | 51.88 | 7.79 |
| 4h momentum | 240m | 49 | -129.53 | -359.91 |
| 4h imbalance + momentum | 240m | 24 | 10.85 | -23.15 |

The divergence between means and medians, thin 240-minute samples, and negative 4h-momentum tail show why a positive mean is not a promotion criterion. These markouts are not net PnL, win-rate proof, calibrated expectancy, or real Paper trade fills. No strategy is approved by this report.

## Core-book research

The separate core-market report used observed 5-minute books and 2 USDT reference notional. It reported the following average markouts before fees:

| Family | Candidates | Mean 5m bps | Mean 15m bps |
|---|---:|---:|---:|
| Book imbalance | 146 | 4.88 | 14.69 |
| Price momentum | 247 | 3.10 | 6.65 |
| Imbalance + momentum | 66 | 6.38 | 18.71 |

The account-specific fee schedule is not verified. The reported 5-minute averages are break-even round-trip fee ceilings, not expected net returns. Funding, minimum order, and server-side protective-stop semantics are also not verified.

## Account audit — sanitized findings

The latest authenticated read-only audit reported:

- Account read succeeded and the generic account `canTrade` flag was true.
- Available USDT collateral was reported as zero.
- No open positions were observed.
- The API's accepted FAPI symbol form was `BASE_QUOTE` (for example `BTC_USDT`); compact `BTCUSDT` was rejected by that endpoint.
- Not all core/active market leverage settings were verified.
- Zero markets had an account-specific USDT fee sample.
- Live execution allowed: false; orders submitted: false; funds moved: false.

The mismatch between positive wallet-level status and zero available collateral remains unexplained. Do not infer that funds are tradable from wallet balance alone. Preserve the support escalation and wait for authoritative explanation before considering any account or margin mutation.

## Hard blockers before any FAPI live pilot

1. Record a separate explicit owner mandate for professional-leverage FAPI, including allowed directions, instruments, loss/exposure limits, collateral policy, and excluded account actions. Spot authorization does not carry over.
2. Resolve the zero-available-USDT-collateral condition using authoritative Tabdeal support/API evidence.
3. Verify FAPI trade permission, account type/mode, leverage limits for each approved symbol, actual maker/taker fees, funding schedule, minimum order/notional, and liquidation/maintenance-margin rules.
4. Continue prospective, point-in-time FAPI book capture over multiple days. Add fee/funding-aware net markouts, uncertainty intervals, per-symbol and per-regime breakdowns, and untouched temporal validation before strategy promotion.
5. Build and test a durable FAPI Paper position/order lifecycle: entry, partial fills, stop/target placement, liquidation-distance checks, funding, cancellation, restart recovery, and reconciliation.
6. Conduct a separate no-order dry run and independent security/risk review. Live remains disabled until every gate passes and a reviewed release explicitly enables it.

## Next implementation sequence

- Keep the public GET-only collector and research reports running within verified free-tier quotas.
- Keep the verified five-minute collection cadence. Recheck actual timestamps and full KV write/list usage before any schedule or storage change; do not merge PR #254 as-is.
- Extend the rotating sample with multi-day fee/funding stress tests, robust quantiles, and independent temporal holdouts.
- Keep account audits read-only; no leverage changes or fund movements.
- Retire or clearly label stale Spot-only status pages so they cannot be mistaken for the current FAPI readiness state.

**Current decision: RESEARCH / WAIT.** No live order is permitted or submitted.


## Point-in-time multi-day research correction — PR #279

A separate draft [PR #279](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/279) addresses a survivorship-bias risk in the rotating-market research path:

- Historical symbol universes are derived from each day's actually captured books, not today's active-market list.
- The researcher can combine 1–14 UTC dates (default seven), using the current 14-day KV retention window.
- Per-day coverage is reported explicitly; observed 20-minute gaps remain gaps and are never interpolated.
- The change adds no private account requests, trading, leverage changes, or fund movement.

Validation: [Public Research CI run 47079068764](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/47079068764) passed syntax checks and **757/757 unit tests**.

**Rollout status: not merged and not deployed.** The deployed Worker currently has the previous batch-history contract; the Worker update and the matching research client must be rolled out together. Do not merge or trigger the new scheduled research client against the old production Worker.
