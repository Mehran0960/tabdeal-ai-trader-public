# تبدیل مفید — coordinated operating model

**Status date:** 2026-12-12  
**Repositories:** [Tabdeal](https://github.com/Mehran0960/tabdeal-ai-trader-public) · [Mofid](https://github.com/Mehran0960/mofid-ai-trader)

## Purpose

Coordinate discovery, research, evidence and risk reporting across both systems without conflating venue rules, account state, quote currencies or order semantics.

## Architecture

- **Shared intelligence context:** timestamped macro/news/cross-asset observations, market regime, source provenance, freshness, coverage and uncertainty.
- **Venue-native ingestion:** each adapter retains original symbol identifiers, timestamps, quote units, market sessions, fees, tick/lot rules, depth and data quality.
- **Opportunity research:** candidate generation and ranking may share schema and diagnostics, but each venue's returns, friction and eligibility are evaluated independently.
- **Separate paper portfolios:** independent cash, positions, fees, fills, stops and drawdown state. Aggregated reporting is allowed only with explicit currency and timestamp normalization.
- **Separate execution adapters:** Tabdeal and Mofid order lifecycle, authentication and reconciliation remain independent. The shared layer has no direct credential or order-writing authority.
- **Fail-closed risk controller:** stale or incomplete data, unknown fees/limits, account mismatch, unresolved orders, strategy failure or kill-switch activation means WAIT / NO TRADE.

## Canonical opportunity evidence record

Each candidate should preserve, at minimum:

| Field | Meaning |
|---|---|
| `venue`, `product_type`, `symbol_native` | Exact execution venue and native instrument identity |
| `observed_at`, `source_timestamp`, `age_seconds` | Observation time and source freshness |
| `quote_currency`, `price_scale` | Explicit quote denomination and unit |
| `market_state`, `session_id` | Venue-specific trading state |
| `coverage`, `missing_fields`, `quality_flags` | Data completeness and known defects |
| `strategy_id`, `strategy_version`, `horizon` | Reproducible hypothesis identity |
| `gross_edge_bps`, `fees_bps`, `spread_bps`, `slippage_bps`, `net_edge_bps` | Transparent cost decomposition |
| `paper_eligible`, `live_eligible`, `block_reasons` | Explicit eligibility; never infer from rank |
| `evidence_run_id`, `code_commit`, `config_hash` | Reproducibility and audit trail |

A model score is not a calibrated probability. Missing costs must not be silently set to zero. A watchlist candidate is not an order intent.

## Research and promotion gates

1. Validate source coverage, timestamp ordering, symbol identity and stale-data rejection.
2. Freeze strategy and cost assumptions before untouched out-of-sample evaluation.
3. Include venue/account-specific fees, spread, depth-walk slippage, latency, partial fills and funding/financing where applicable.
4. Record prospective paper outcomes independently from historical backtests.
5. Require sufficient trades and time, positive after-cost expectancy, controlled drawdown, stable performance across regimes, and no leakage/survivorship shortcuts.
6. Validate order idempotency, uncertain-response reconciliation, partial fills, cancel/replace, restart recovery, limits and kill switches in the venue-specific adapter.
7. Only then prepare a separately reviewed, explicitly gated live-release proposal.

## Current decision

**Research / Paper / WAIT. Live order writing remains disabled.** Recent successful scanner runs are evidence of workflow execution, not evidence of profitable strategies. The Mofid historical multi-horizon evaluation run observed on 2026-12-11 was cancelled during its evaluation step; investigate its logs before altering timeouts or schedules.

## Resource policy

Do not delete, merge, move or reconfigure another project's Workers, Cron schedules, secrets or databases as a capacity shortcut. Any such proposal must identify the exact resource, impact and rollback plan and be presented to the owner before action.

## Next steps

- Diagnose the cancelled Mofid evaluation from job logs.
- Inspect current artifacts from both scanners and compare their coverage and cost-adjusted forward outcomes.
- Implement a shared evidence schema and reporting contract without merging execution code.
- Update this document and the repository action log when verified state changes.

## Latest verified implementation checkpoint — 2026-12-13

See [combined project checkpoint](COMBINED-PROJECT-CHECKPOINT-2026-12-13.md) for the read-only operational audit, completed fixes, current evidence and blockers. The current decision remains **RESEARCH / SHADOW / PAPER ONLY**; automatic live orders remain disabled in both venue adapters.
