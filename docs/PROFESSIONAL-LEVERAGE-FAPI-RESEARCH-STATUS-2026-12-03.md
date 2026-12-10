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


## Point-in-time multi-day research rollout — 2026-12-03

The point-in-time correction was merged in [PR #279](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/279) at 17:04:11 UTC (merge commit `0c24bda`) and deployed to the production Worker `tabdeal-fapi-market-shadow` at 17:03:42 UTC.

- The deployed Worker now derives each historical date's USDT market universe from symbols actually present in that date's stored books. It no longer filters older dates through today's active-market list.
- The `/snapshots-batch?date=YYYY-MM-DD` route is GET-only and supports the no-symbol point-in-time mode. Explicit-symbol diagnostics remain supported.
- The existing five-minute Cron (`*/5 * * * *`) and the `FAPI_COLLECTOR_TOKEN` secret plus `FAPI_DATA` KV bindings were preserved.
- Production collector verification after deployment: 2026-12-03 17:05:44 UTC; 120 active USDT markets, 44 selected depth books, 44 valid, zero failures, four rotation groups, approximately 20 minutes for a full-universe cycle.
- [Public Research CI run 47158102376](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/47158102376) passed after merge.
- [Seven-day point-in-time research run 47158102703](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/47158102703) completed successfully. The requested date range was 2026-11-27 through 2026-12-03. The first five dates had no stored captures; only Dec 2 (53 snapshot runs) and Dec 3 (206 snapshot runs) contained data. The combined report covered 112 rotating USDT markets and 7,239 accepted snapshots. This is roughly two days of actual observations, **not seven days of market history**.
- The refreshed report from [run 47158714625](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/47158714625) now exposes normalization quality: 7,240 input rows, 7,239 valid rows, 1 invalid row and 0 future rows. The reporting fix was merged in [PR #280](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/280); its regression test and CI are passing. A separate read-only KV audit identified the one rejected row as `ORDER_USDT` at 2026-12-03 12:30:44 UTC, where the book was marked unavailable; no duplicate symbol/timestamp rows or future-dated rows were found.

### First two-day forward-markout screen

All figures below are after the observed visible-book walk but **before account-specific fees and funding**. They are not realized PnL, filled Paper trades, or independent out-of-sample expectancy.

| Research family | 240m observations | Mean markout | Median markout |
|---|---:|---:|---:|
| Book imbalance | 145 | -13.1 bps | -9.0 bps |
| 1h price momentum | 245 | +13.0 bps | +5.3 bps |
| 1h imbalance + momentum | 113 | -8.8 bps | +9.1 bps |
| 4h price momentum | 217 | -17.4 bps | -46.4 bps |
| 4h imbalance + momentum | 97 | +59.7 bps | +35.9 bps |

The 4h imbalance + momentum family still has fewer than the 100 required independent observations; its 10th-percentile 240m markout is approximately -516 bps. The current two-day sample is not a temporal holdout, and the data cadence is one observed book per rotating symbol approximately every 20 minutes. No family is promoted.

### Current account and execution gates

The latest signed read-only audit was checked at 2026-12-03 09:14:17 UTC:

- Account and balance reads succeeded; `canTrade=true`.
- FAPI USDT `availableBalance` was zero in both endpoints even though wallet, margin and cross-wallet balances were positive.
- No open positions or open orders were observed.
- Leverage was verified for only 3 of 120 active USDT markets: `BTC_USDT=100x`, `SHIB_USDT=100x`, and `ADA_USDT=10x`; 117 remained unresolved, and all core-symbol leverage settings were not verified. No open positions or orders were observed, and no leverage setting was changed.
- No account-specific FAPI fee samples were available. FAPI order permission, minimum quantity/notional, funding costs, server-side stops and liquidation/maintenance-margin rules remain unverified.

The zero-available-collateral discrepancy remains unexplained. Do not infer tradable collateral from wallet balance. No invalid POST probe, order, cancellation, leverage change, transfer or other account mutation is authorized by the existing Spot mandate.

### Current decision and next gates

**RESEARCH / WAIT — FAPI live execution remains disabled.**

1. Accumulate at least 7–14 full days of point-in-time data; distinguish readable dates from dates with actual observations.
2. Add explicit normalization-quality counters (PR #280), fee/funding-aware net markouts, uncertainty intervals and temporal holdouts.
3. Resolve zero available FAPI collateral with authoritative Tabdeal support/API evidence.
4. Verify FAPI fee tier, funding schedule, order minimums, per-symbol leverage, trade permission, maintenance margin and server-side stop semantics.
5. Build a durable fill-aware Paper lifecycle and reconcile entry/exit, partial fills, fees, funding, cancel/replace, restart and emergency-stop behaviour.
6. Only after all gates pass, conduct an independently reviewed, separately authorized tiny-notional live pilot. No live orders are allowed before that release.

The older Spot authorization does not authorize professional-leverage FAPI orders or leverage changes.

## Shared public trade-flow and macro-context rollout — 2026-12-10

The public aggressor-flow and central-context integration was merged in [PR #288](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/288) (merge commit `b6c89c2`) and the sanitized service-binding diagnostic follow-up in [PR #289](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/289) (merge commit `53f516f`). The production FAPI Worker was uploaded at 03:29:57 UTC and refreshed with the diagnostic build at 03:35:09 UTC.

### Public aggressor-flow observation

- The existing `tabdeal-mvp-shadow` Worker keeps its one-minute Cron (`* * * * *`) and dispatches auxiliary market collectors only on UTC minutes divisible by five. No new Cron trigger was created; the FAPI Worker itself still has no Cron.
- The FAPI Worker now samples the public `special_margin/broadcast` trade stream for six major USDT contracts for approximately 15 seconds during each five-minute collection.
- A verified post-deploy capture at 03:35:12 UTC recorded 123 active USDT markets, 15 valid order books in that rotation slot, and six of six Broadcast connections.
- The bounded trade sample contained 56 prints and approximately 10,584.19 USDT of observed quote turnover: 3,873.34 USDT reported buy-side versus 6,710.84 USDT reported sell-side. Only one of six markets passed the per-market evidence threshold (SOL_USDT); therefore the aggregate result was `MIXED_OR_INSUFFICIENT / NEUTRAL`, not a sell instruction.
- Two consecutive neutral samples are currently in history. The flow engine is an observation-only filter, not a whale identifier: public prints do not reveal beneficial owners or prove that a large participant is institutional.
- The history and flow summary reuse the existing two KV writes per FAPI collection; no additional KV write was introduced.

### Shared Mofid macro/event context

The FAPI Worker now uses an internal Cloudflare Service Binding named `MACRO_INTELLIGENCE` to read `GET /trading-context` from `mofid-cross-asset-watch`. The original `FAPI_COLLECTOR_TOKEN` secret and `FAPI_DATA` KV binding remain intact. The shared hub retains its existing 15-minute Cron and its AI/D1 bindings.

The first verified FAPI snapshot after the binding rollout (03:35:12 UTC) successfully stored `macroContext`. Its status was `DEGRADED`, with `globalRegime=UNCONFIRMED`, because the latest central monitor run was still in progress and the available price rows were all marked as closed/last-known quotes. Event impacts remained explicitly uncalibrated hypotheses. The context has no trade authority: `affectsTradeDirection=false`, `orderAuthorized=false`, and `liveTradingEnabled=false`.

The Mofid hub was subsequently tightened in [PR #37](https://github.com/Mehran0960/mofid-ai-trader/pull/37): at least 3 of the 15 monitored assets must have genuinely fresh quotes before the central context can be marked ready. The updated Mofid Worker was deployed at 03:38:45 UTC, its original `*/15 * * * *` Cron and AI/D1 bindings were preserved, and the post-merge read-only smoke workflow passed. The next FAPI collection is expected to apply this stricter freshness gate; do not promote a degraded context.

### Current execution decision

**RESEARCH / WAIT — no live FAPI order is authorized or submitted.** The public trade-flow sampler is operating and the shared context is connected, but neither is a live strategy. The zero-available-USDT-collateral discrepancy from the prior signed audit, account-specific fee schedule, funding costs, order minimums, per-symbol leverage, maintenance-margin/liquidation rules, and server-side protective-stop behaviour remain unresolved. Continue read-only/Paper work and preserve the live-execution block until every account, strategy, risk, and order-lifecycle gate is independently verified.


### Worker subrequest-budget adjustment — 2026-12-10 03:41 UTC

A production snapshot at 03:40:12 UTC successfully collected 44 FAPI depth books but the additional Mofid Service Binding request was rejected by Cloudflare with `Too many subrequests by single Worker invocation`. This is a per-invocation resource limit, not a Mofid endpoint or authentication failure. A previous 15-book rotation successfully read the shared context.

The FAPI depth cap is therefore reduced from 44 to **38**. With 123 active markets and the eight core markets reserved, this still leaves 30 rotating slots, four rotation groups, and an approximately **20-minute** full-universe cycle at five-minute collection intervals. This saves six depth subrequests per run, leaving headroom for the six public Broadcast sockets and the read-only Mofid context binding.

The existing orchestrator Cron (`* * * * *`, dispatching auxiliary services only on UTC minutes divisible by five), FAPI KV namespace and collector secret are unchanged. Orchestrator logs are also corrected to read the flat collector result fields and now include flow/context status, avoiding misleading null metrics. The new default-cap regression test verifies 38 selected markets, four rotation groups, 20-minute universe coverage, two KV writes, and no live execution.


### Post-38-cap production verification — 2026-12-10 03:50:12 UTC

The first five-minute production run after deploying the reduced cap completed successfully:
- 123 active USDT FAPI markets observed.
- 38 of 38 selected order books valid; zero failed books.
- Four rotating groups; approximate full-universe cycle remains 20 minutes.
- The Mofid Service Binding returned a context response; `macroContext=DEGRADED` and `globalRegime=UNCONFIRMED` because the hub's central freshness checks were not all passing. The prior subrequest-limit error did not recur.
- Six Broadcast markets connected; two passed per-market flow eligibility, so cross-market breadth was insufficient and the aggregate stayed `MIXED_OR_INSUFFICIENT / NEUTRAL`.
- Orchestrator logs now report the actual flat collector metrics (123 active, 38 selected, 38 valid, zero failed) plus flow and macro-context status.
- FAPI live execution remains disabled; no orders were submitted and no funds or leverage were changed.

### Exchange and conversion-route selection policy

A larger count of direct asset-to-asset pairs is not, by itself, an exchange advantage. For any Spot conversion or rebalancing workflow, compare the full executable route from source asset to destination asset, including every intermediate leg, taker/maker fee, bid/ask spread, order-book depth at the user's ticket size, expected slippage, minimum order sizes, quote-asset conversion, and any withdrawal/network costs or delays. A two-leg route through USDT can be better or worse than a direct pair; only live all-in route cost decides.

Professional-Leverage FAPI is a separate USDT-margined derivatives product, not a Spot conversion engine. Its exchange-selection criteria are account-available collateral, executable market depth, account-specific trading fees, funding, leverage/maintenance-margin rules, liquidation distance, and reliable protective-order lifecycle. No Tabdeal advantage over another exchange is assumed until those criteria are measured on comparable instruments and ticket sizes.
