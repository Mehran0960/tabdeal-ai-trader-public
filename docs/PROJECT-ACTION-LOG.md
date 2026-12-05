# Project action log — append-only

This file is an append-only record of meaningful project actions. Add a new dated section for each material inspection, change, deployment, test run or decision. Do not rewrite historical entries; correct mistakes in a new entry.

## 2026-12-05 — Repository, Cloudflare and D1 read-only handoff audit

**Scope:** \`Mehran0960/tabdeal-ai-trader-public\`, Cloudflare Workers and production D1 metadata/data timestamps.  
**Repository baseline:** \`main\` at \`17955fc6d03c6cb0d11f95788566c8b1a38f26e3\`.  
**Action type:** Read-only inspection plus documentation addition.  
**Safety:** No exchange API key, Cloudflare secret value, private account balance, order endpoint, funds movement, schedule update or Worker deployment was used.

### GitHub findings

- Confirmed default branch \`main\`.
- Confirmed HEAD \`17955fc6d03c6cb0d11f95788566c8b1a38f26e3\`, commit message \`ops: suspend all GitHub Actions automation for project pause\`, authored 2026-12-04 05:45:53 UTC.
- Confirmed \`.github/workflows/\` on \`main\` contains only \`PAUSED.md\`; workflow YAML definitions have been removed from the default branch.
- Confirmed backup branch \`automation-backup/pre-suspension-2026-12-04\` exists.
- Read the README, pause notice, live-trading mandate/config, Spot executor defaults, capital feasibility module, trading decision charter, MVP readiness report, dual-market operations report, dual-market opportunity-engine documentation and 2026-12-02 strategy-economics report.

### Cloudflare findings

Read-only API inspection found the following Workers and latest listed production deployments:

- \`tabdeal-mvp-shadow\`: deployment \`90196644-ce35-4ff0-94ba-093dc9fbd927\`, version \`535b9199-8892-452a-983e-0774e982a702\`, created 2026-12-02 15:06:52 UTC, version allocation 100%.
- \`domestic-exchange-market-shadow\`: deployment \`289a11c9-27f7-4795-a962-e64e6fbf46dc\`, version \`f80f4d02-4477-4ef3-a6cb-eadbba0f7aa0\`, created 2026-12-02 16:55:26 UTC, version allocation 100%.
- \`tabdeal-fapi-market-shadow\`: deployment \`fff58ae9-3da1-4c0c-bd1a-ec7a30a0462f\`, version \`a4462ab6-2bbc-4569-acd7-acb2a9358eae\`, created 2026-12-03 17:03:42 UTC, version allocation 100%.

The Cron schedule API returned an empty \`schedules\` list for all three Workers. No schedule was modified.

### D1 findings

Read-only SELECTs against the production \`tabdeal-mvp-shadow\` database found 26 application tables and these dataset summaries:

| Dataset | Rows | Latest timestamp (UTC) |
|---|---:|---|
| \`tabdeal_dual_market_opportunity_snapshots\` | 423 | 2026-12-02 20:45:04.353 |
| \`tabdeal_dual_market_paper_state\` | 1 | 2026-12-02 19:10:18.310 |
| \`domestic_exchange_cross_venue_book_snapshots\` | 113 | 2026-12-02 18:50:33.930 |
| \`domestic_exchange_book_sampling_runs\` | 7 | 2026-12-02 18:50:33.930 |
| \`tabdeal_spot_candles_1m\` | 60,046 | 2026-12-02 19:10:11.952 |
| \`tabdeal_spot_trade_state\` | 14 | 2026-12-02 19:10:11.952 |

The D1 API reported \`changed_db: false\` and \`rows_written: 0\` for the data-summary queries. Historical D1 rows are not proof of active collection.

### Evidence and decisions recorded

- Existing owner mandate authorizes conditional autonomous BUY/SELL on Tabdeal Spot, while \`automaticLiveTradingEnabled\` remains false.
- The configured exclusions include margin, futures, leverage, short selling, borrowing, loans, deposits, withdrawals, transfers and external venue execution.
- The executor defaults remain fail-closed: live disabled, kill switch active and automatic POST retry disabled.
- The available 2026-11-30 strategy tournament produced zero qualifying families.
- The 2026-12-02 strategy-economics report records negative average net 5-minute markouts: approximately -125.61 bps for USDT and -160.25 bps for Toman. These are modeled observations, not realized account PnL.
- Decision: preserve the paused state, keep live disabled, restore no schedules, and prioritize workflow/runtime reconciliation followed by CI-only validation.

### Files added in this documentation change

- \`AI-START-HERE.md\` — canonical onboarding and state snapshot for a future AI/developer.
- \`docs/PROJECT-ROADMAP-AND-DECISION-REGISTER-2026-12-05.md\` — phased execution roadmap, durable decisions and blockers.
- \`docs/PROJECT-ACTION-LOG.md\` — this append-only audit log.

### Validation limits

- No local \`npm run check\` or \`npm test\` was run in this audit.
- No GitHub Actions workflow was triggered.
- No backup workflow was restored or changed.
- No Worker code, deployment, binding, secret, Cron schedule, D1 schema or stored D1 data was changed.
- No exchange account balance, open order, trade, deposit or withdrawal was queried or changed.
- No strategy result was recomputed. The cited economic results are from the existing dated repository report.

### Next action

Review the complete pre-suspension workflow set on \`automation-backup/pre-suspension-2026-12-04\`, classify every workflow by risk/permission/schedule, then prepare a CI-only restoration proposal. Do not re-enable Cron or trading workflows as part of that change.



## 2026-12-05 — Documentation publication commit chain

The documentation change was published directly to \`main\` as four sequential commits:

1. \`84831671cfa47b7f622209d0562f988cddc9ac31\` — add \`AI-START-HERE.md\`.
2. \`b257afcf42fcb9f4980bfa06997c8f3c9178963d\` — add \`docs/PROJECT-ROADMAP-AND-DECISION-REGISTER-2026-12-05.md\`.
3. \`d99304e31491f438b612ce74ded6c33f29b683c3\` — add this \`docs/PROJECT-ACTION-LOG.md\` audit record.
4. \`9a8229d618f3204040710cbcb5bf444c7e8d81f1\` — add the canonical handoff pointer to \`README.md\`.

A post-write read confirmed all three documents exist on \`main\`, the README links to them, and \`.github/workflows/\` still contains only \`PAUSED.md\`. No workflow, Cron trigger, Worker deployment, D1 record, code, secret or account setting was changed by these documentation commits.

