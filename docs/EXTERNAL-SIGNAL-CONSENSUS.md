# Independent external-signal consensus

## Purpose
Treat explicit recommendations from authorized external providers as a separate research input for the Mofid + Tabdeal system. Source agreement is a discovery feature, not an instruction to trade.

## Intake contract
- Accept only licensed APIs, provider exports, direct feeds or user-authorized submissions.
- Verify rights for capture, model processing, historical storage and research before ingestion.
- Store structured fields and a content hash; do not persist copied raw message bodies by default.
- Each source must declare an `independenceGroupId`. Different Telegram/X/website accounts operated by the same analyst or publisher must share one group ID.
- Do not scrape private groups, bypass paywalls, evade platform restrictions or use account cookies/session tokens.

## Consensus rules
- Signals must be normalized, time-stamped, unexpired and above the parser-confidence threshold.
- Cluster by asset, market, quote unit, product type and timeframe. Do not mix spot with derivatives or currencies/quote units.
- Count at most one vote per independence group in a cluster. If one group issues both LONG and SHORT calls in the same cluster, exclude that group's votes.
- A research consensus requires at least three independent groups and a support ratio of at least 0.67. Both values are screening defaults, not statistical guarantees.
- Cross-posted or syndicated copies do not increase the count. Source popularity, follower count, likes and self-reported win rate do not change source weight.

## Performance validation
- Score each source separately using prospective timestamped observations, actual entry availability, missed/expired calls, fees, spread, slippage and (for derivatives) funding/borrow costs.
- Keep source-specific results split by market, instrument, timeframe and regime.
- Do not assign positive source weights until a source has enough resolved forward observations; shrink small samples toward neutral and publish uncertainty.
- Compare (1) native strategy only, (2) external source consensus only, and (3) combined strategy on chronological walk-forward/holdout periods with multiple-testing correction.
- Promotion requires positive net expectancy, acceptable drawdown, stable out-of-sample results and a forward Paper phase. The consensus output never authorizes Paper or live execution.

## Operational boundary
The function returns research-only candidates. Existing market-data, liquidity, account, cost, risk, order-reconciliation and live-execution gates remain authoritative. No order endpoint is called by this module.
