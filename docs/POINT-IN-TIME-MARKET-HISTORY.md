# Point-in-time Tabdeal Spot market history

**Status:** Implemented in the GitHub market-watch collector; starts collecting prospectively after this change is merged. Historical records are not backfilled.

## Storage

The continuous Tabdeal Spot market watcher writes a daily JSONL file to the `signal-history` branch:

`data/tabdeal-market-universe/YYYY-MM-DD.jsonl`

The rolling one-minute bar history remains in `data/tabdeal-live-market-watch/rolling-state.json`. These datasets are separate: rolling bars support current relative-watch calculations, while point-in-time snapshots preserve the market universe and local market evidence as it appeared at a specific time.

The scheduled GitHub Actions watcher currently persists at its configured 60-minute checkpoint interval and once more when the session ends. Each run can therefore add several snapshots; the append helper rejects more than 96 records in one daily file. Snapshot capture IDs are unique per workflow run, attempt and checkpoint. Repeated IDs are idempotent; a conflicting record with the same ID, malformed JSONL history or path traversal is rejected. Publication uses the existing pull/rebase/push retry flow and never force-pushes.

## Snapshot schema

Each record contains:

- capture timestamp, workflow capture ID and schema version;
- total markets returned by the exchange metadata endpoint, supported active Spot universe counts, quote assets, exclusions and safety-cap coverage;
- for every market selected into the current watch: symbol, base/quote assets, trading status, Spot permission, quote-unit verification, MIN_NOTIONAL, LOT_SIZE, PRICE_FILTER and market-rule readiness;
- contemporaneous local book evidence when captured: event/receive timestamps, age/freshness, best bid/ask, mid, spread, top-five depth, level counts, event lag and observed sequence-field names;
- the watch evaluation and all current provisional/observation-only candidate identifiers and summary metrics.

The snapshot is sanitized public market information only. It excludes API credentials, private balances, order IDs, trades, personal data and execution instructions. IRT remains explicitly quote-unit-unverified and observation-only.

## Known limitations

- The snapshot covers the selected supported active Spot universe. If the exchange universe exceeds the configured safety cap, the snapshot marks coverage incomplete and records the omitted count; it must not be presented as complete.
- The book is a sampled depth-stream observation, **not an execution-grade synchronized order book**. Tabdeal's snapshot/delta and sequence recovery semantics remain unverified. Every stored book row is explicitly marked `executionGrade: false` and `sequenceSemanticsVerified: false`.
- A snapshot is one time point, not continuous depth history. It records stale/missing books as stale/null instead of filling forward.
- These records only begin after deployment of this collector. They cannot repair historical universe-selection bias in earlier backtests. The strategy tournament remains Paper/live blocked until a sufficiently long prospective record and untouched after-cost validation are complete.
- Data reuse remains subject to source terms and provenance review. These records are for the project's own research and do not imply permission to redistribute exchange data.

## Promotion use

A later point-in-time tournament may construct each historical test's universe exclusively from snapshots available before that test period, using only symbols with contemporaneous two-sided Tabdeal liquidity evidence. Missing snapshots, stale books, incomplete coverage or unverified quote units must remove or block that symbol/period rather than being inferred from today's market list.

This dataset is a prerequisite for better research validity, not a trading signal and not an instruction to enable live execution.
