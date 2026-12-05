# Project roadmap and decision register — 2026-12-05

**Repository:** \`Mehran0960/tabdeal-ai-trader-public\`  
**Baseline:** \`main\` at \`17955fc6d03c6cb0d11f95788566c8b1a38f26e3\`  
**Purpose:** A phased, evidence-first path from the current paused state to a validated Tabdeal Spot research/Paper system. This roadmap does not authorize live execution.

## Executive decision

**Keep the project paused at the GitHub Actions layer and keep live trading disabled.** The source code and Cloudflare resources remain, but the latest audit found no Cron schedules on the three relevant Workers and the D1 records stop on 2026-12-02. The available strategy evidence is negative or statistically inadequate. Immediate work should focus on preserving state, validating code and re-establishing safe observability—not placing trades.

## Current phase status

| Phase | Status | Exit condition |
|---|---|---|
| 0. Preserve and document | Complete for 2026-12-05 audit | Canonical handoff, roadmap and append-only log committed |
| 1. Backup/workflow/runtime review | In progress | Pre-suspension branch diffed; workflows classified; Worker/D1 state backed up and reconciled |
| 2. CI-only restoration | Not started | Syntax and all tests pass on a reviewed change; no scheduled or trading workflow |
| 3. Public read-only collection | Blocked | Explicitly reviewed Cron schedules, quotas, observability and D1 retention; fresh records verified |
| 4. Forward Shadow/Paper | Blocked | Source/deployed parity; durable state, leases, event idempotency and separate quote ledgers verified |
| 5. Strategy qualification | Not passed | Frozen strategy passes cost-stressed OOS and prospective Paper gates |
| 6. Execution readiness | Not passed | Full order lifecycle and multi-asset risk controls pass independent tests |
| 7. Live release | Disabled | Separate reviewed release after every gate and current account/venue checks |

## Phase 1 — Preserve and reconcile

1. Keep \`main\` paused. Preserve \`automation-backup/pre-suspension-2026-12-04\`.
2. Compare the backup branch with current \`main\`; list every removed workflow and classify it as CI, public read-only data collection, account read-only, research, Paper, or trading.
3. Inspect workflow permissions, token use, event triggers, Cron intervals, concurrency, retries, artifact retention, and any deployment side effects.
4. Inspect the Cloudflare Worker bindings, Cron schedules, deployed versions and public endpoints without reading secret values.
5. Export/backup the D1 database before any schema change or reset. Record row counts and latest timestamps per critical dataset.
6. Produce a parity matrix: Git SHA, deployed Worker version, migrations, D1 schema and secret-binding names (names only).

**Do not** restore all workflows in one operation. The backup branch is a source of evidence, not an instruction to re-enable everything.

## Phase 2 — CI-only restoration

Restore one minimal workflow on a reviewed branch or pull request:

- Trigger only on pull request, push to a review branch, and manual dispatch if needed.
- Use read-only repository permissions.
- No schedules.
- No Cloudflare credentials, exchange API keys, account secrets, or production deploy step.
- Run the exact \`npm run check\` and \`npm test\` commands on Node.js 22.
- Pin or review third-party actions and use least-privilege permissions.
- Record run URL, commit SHA, job results and test counts.

Do not restore the research/collector/Worker deployment workflows until CI-only restoration is stable and individually reviewed.

## Phase 3 — Bounded public read-only collection

Once the schedule design and quota budget are reviewed:

- Restore only public, unauthenticated GET market-data collection.
- Begin with a conservative sampling interval and a bounded rotating universe; justify each request against observed quota limits.
- Store source timestamp, local capture timestamp, latency, HTTP status, market status, quote unit, spread, top-of-book depth and error status.
- Treat a missing venue response as unavailable, not as zero activity or a valid price.
- Keep each venue's own quote asset and fee model. Do not infer arbitrage from asynchronous snapshots.
- Keep 30-day retention or a reviewed alternative that fits the quota and storage budget.
- Add heartbeat, freshness and quota dashboards/reports; report the newest observation per source.
- Never mix public data polling with private account reads or order execution.

Acceptance: after the schedule is intentionally restored, several consecutive cycles must produce fresh timestamps without duplicate or corrupted snapshots, and the budget/limits must be known. A deployed Worker without a Cron trigger is not an operating collector.

## Phase 4 — Reliable Shadow and Paper pipeline

Audit and verify, do not assume:

- One-minute candles are built only from local executed trades.
- Continuity epochs and gap detection work; incomplete windows are excluded.
- Higher timeframes are aggregated only from complete closed candles.
- Book snapshots are synchronized, fresh and recover correctly after sequence gaps.
- Paper position state, events and leases survive Worker restarts.
- Event writes are idempotent and duplicate entry/exit events are impossible.
- USDT and Toman balances, PnL, fees, stops and drawdowns remain separate.
- A reporting FX mark is timestamped and is never counted as realized trading PnL.
- Paper fills account for spread, depth walk, fee, slippage, latency and conservative exit availability.
- \`successProbability\` remains null until calibrated on untouched data.

Acceptance: end-to-end repeated Paper ticks, complete persistent position lifecycle, restart/recovery and reconciliation tests, and a machine-readable readiness report that fails closed.

## Phase 5 — Research and strategy qualification

The latest available evidence has not qualified any strategy. Do not add more strategy families until the dataset and Paper pipeline can support a fair test.

1. Pre-register one or a small number of research hypotheses, including entry, exit, risk, universe, timeframe and cost assumptions.
2. Freeze the strategy version and parameters before the holdout window.
3. Use point-in-time local market eligibility and closed local trade-derived data.
4. Separate development, validation, untouched test and forward Paper windows.
5. Correct for multiple testing; keep all attempted hypotheses in the report.
6. Include normal, stressed and adverse cost cases; never lower costs merely to pass a gate.
7. Measure net expectancy, confidence intervals, profit factor, max drawdown, tail losses, turnover, holding time, capital-hours and sensitivity to parameter changes.
8. Evaluate several market regimes. Use enough independent observations for confidence bounds; 50–100 trades is a useful minimum checkpoint, not a guarantee of statistical power or profitability.
9. Do not promote a candidate that only works after retrospective selection, has negative gross predictive value, or is fragile to modest cost changes.

Acceptance: a frozen strategy shows stable positive net expectancy with a meaningful safety margin, acceptable drawdown and no critical data/execution blocker. Otherwise the system stays in Paper/WAIT.

## Phase 6 — Execution readiness

Before even considering live orders, prove all of the following:

- Current read-only balance and free quote balance in the correct Spot wallet.
- Current instrument status, pair-specific minimum notional, quantity step, tick size and order type permissions.
- Current account-specific maker/taker fee and fee asset.
- Fresh executable local book and depth walk at the exact proposed order size.
- Durable client order ID/idempotency and duplicate prevention.
- Submit acknowledgement, timeout, uncertain POST, partial fill, cancel/replace, OCO, cancel failure and rejected order paths.
- Exchange-side order/position reconciliation after network failure and Worker restart.
- Portfolio-wide exposure, risk sizing, daily loss, drawdown, open-order and reserve controls.
- Kill-switch behavior and operator visibility.
- No withdrawal or transfer permissions in execution credentials.

A request builder or unit test alone is not a production-ready order manager.

## Phase 7 — Separate live release

Automatic live execution remains false until every prior gate passes and a reviewed release explicitly enables it. The current standing BUY/SELL authorization removes routine per-order prompts only after activation; it is not permission to bypass readiness gates.

If a live release is eventually approved, begin with a small, bounded, manually reviewed canary. Verify actual fills, fees, slippage, balance deltas, exits and reconciliation before expanding. Stop automatically on any mismatch, stale data, unknown order state, risk breach, or unexplained PnL discrepancy.

## Durable decision register

### D-2026-12-05-01 — Keep the project Spot-only

Tabdeal Spot is the sole approved execution venue. USDT and IRT (native Toman) are in scope. Futures, perpetuals, margin and leverage are excluded. The separate FAPI market-shadow track is research-only and outside this mandate.

### D-2026-12-05-02 — Do not resume production automation wholesale

GitHub Actions were deliberately suspended on 2026-12-04. The backup branch must be reviewed workflow by workflow. CI-only restoration is the first allowed automation candidate; no Cron or trading workflow is to be restored in the same change.

### D-2026-12-05-03 — Treat the data pipeline as stale until proven fresh

The latest D1 timestamps audited on 2026-12-05 are from 2026-12-02. The relevant Cloudflare Cron schedule lists are empty. No current continuous monitoring claim is permitted.

### D-2026-12-05-04 — Strategy edge is not established

The 2026-11-30 strategy tournament had zero qualifying families. The 2026-12-02 markout report was negative on average after modeled friction in both quote groups. Continue research/Paper; do not enable live.

### D-2026-12-05-05 — Preserve quote-unit boundaries

USDT and IRT/Toman remain separate ledgers. Never convert Toman to Rial or multiply/divide by 10 unless an exact data source explicitly uses Rial and a documented conversion is required. Reporting FX is not trading PnL.

### D-2026-12-05-06 — AI is subordinate to deterministic risk controls

AI can research, classify, explain and rank. Hard eligibility, sizing, order validation, kill switches and final allow/deny decisions must be deterministic and auditable.

### D-2026-12-05-07 — Small capital does not justify oversized tickets

Exchange minimums, account free balance, fees, liquidity and risk limits must all pass simultaneously. If an appropriately sized order cannot satisfy minimums, return WAIT. Never enlarge a ticket just to force a fill.

### D-2026-12-05-08 — Public project documentation must not leak private data

Do not commit credentials, secret values, account balances, personal identity information, account identifiers or private audit payloads. Keep only sanitized system-level evidence, resource names and public-safe timestamps.

## Open blockers

- The pre-suspension workflow set has not yet been audited file by file.
- No CI-only workflow is currently active on \`main\`.
- No Cron schedule was listed for the three checked Tabdeal/research Workers.
- D1 collection data is stale relative to the audit date.
- The latest strategy evidence does not establish positive after-cost expectancy.
- Full execution lifecycle, current account eligibility, live balances and current fee/minimum filters have not been re-verified in this audit.
- The owner's current residence/access jurisdiction must be confirmed before any exchange-specific legal/eligibility decision; do not infer it from the exchange account location.

