## Combined project operating addendum — 2026-12-13 (latest engineering correction)

This addendum supersedes earlier Tabdeal full-market watcher timing statements wherever they conflict with the current workflow and source code below. Earlier run reports remain historical evidence.

### Tabdeal full-market Spot watcher

- The full-market watcher now runs a 20-minute read-only public WebSocket observation every 30 minutes. The earlier 13-minute window could not satisfy the existing requirement of 16 contiguous one-minute bars for the 15-minute watch.
- The continuous-mode CLI now rejects a window shorter than the 15-minute history requirement plus a four-minute buffer. The workflow timeout was raised to 24 minutes so a 20-minute observation can finish without being killed by its former 16-minute timeout.
- The scanner now performs one final evaluation at shutdown using the latest received book state before writing its final checkpoint. This avoids publishing only the last minute-boundary evaluation when newer book messages have arrived since that evaluation.
- These are data-capture/evaluation fixes only. Spread, depth, history, bridge, fee, slippage and quote-unit gates are unchanged. The final book stream still has unverified sequence/snapshot semantics and is not execution-grade evidence.
- The 60-minute family still requires at least 61 contiguous bars and cannot be qualified by a single 20-minute full-market run. Keep that horizon blocked unless an independent continuous, same-source history path proves it.
- Workflow and test evidence must be inspected after the change lands; changing the schedule is not proof of data readiness or strategy profitability.

### Safety invariants

- Automatic live trading, leverage activation, order submission and fund movement remain disabled.
- Mofid/Tabdeal balances, prices, quote units, fee assumptions, Paper ledgers and order lifecycles remain separate.
- No Worker/Cron/secret/database belonging to Filo, OfferChin or another project was changed.

---

## Combined project operating addendum — 2026-12-12

This addendum supersedes earlier operational statements in this file wherever they conflict with the verified repository and workflow state below. Historical reports remain historical evidence; do not silently reinterpret their dates.

### Current repository and automation evidence

- The latest main-branch commit observed during the 2026-12-12 review was `0746f101093f7156c9dcaaf92f3680d7d6e6ee54` (2026-12-11 21:22 UTC), titled "Reserve FAPI request budget for shared macro context".
- The main branch currently contains scheduled GitHub Actions workflows; the older statement below claiming that main has only CI is stale:
  - `.github/workflows/tabdeal-full-market-watch.yml`: read-only full Spot opportunity discovery every 15 minutes, with a 13-minute observation window and append-only evidence.
  - `.github/workflows/tabdeal-dynamic-spot-feed.yml`: dynamic market history/watchlist capture every two hours.
  - `.github/workflows/tabdeal-official-ohlcv-history.yml`: official multi-horizon OHLCV history capture every two hours.
  - `.github/workflows/ci-only.yml`: validation for PR/manual events.
- Run `48876297515` (full-market Spot opportunity discovery) completed successfully on 2026-12-11 21:23 UTC and produced artifact `tabdeal-full-market-spot-watch-48876297515-1`. A successful scan proves that workflow execution completed; it does not prove a profitable strategy or live readiness.
- The separate FAPI research collector remains market-data-only. Do not infer account entitlement, order support, or permission to use leverage from public order-book coverage.
- The older 2026-12-09 operational addendum's claim that the FAPI Worker itself owns a five-minute Cron is not a safe current assumption: the later reviewed architecture routes FAPI collection through the Tabdeal runtime/service-binding path. Recheck deployed bindings and schedules before changing runtime topology.

### Artifact-level audit — Tabdeal run 48876297515

The archived `latest.json` artifact was downloaded and inspected rather than relying only on the green workflow status.

- The run observed 1,020 active Spot markets and received updates for all 1,020 symbols. It opened six WebSocket connections and reconnected five times.
- It recorded 266,947 recognized depth-stream messages and 40,245 invalid messages (about 15.1% of recognized messages). The current parser rejects a message when either side of the depth update is empty; because the stream's snapshot/delta semantics have not been independently confirmed, do not relax this validation or treat those messages as valid book snapshots without a correct sequence-aware local book reconstruction.
- At the final observation, all 1,020 markets had only 8–10 minute bars and three trailing contiguous minute bars; 861 were blocked by book-quality gates, 159 passed the preliminary book-quality gate, and zero discovery candidates were emitted in that final observation. The report status was `warming_up`, with zero 15-minute-ready markets and zero 60-minute-ready markets.
- The artifact reported no restored symbols at run start. The workflow does load rolling state from the `signal-history` checkout, and it persisted a checkpoint at run end. The next run must be checked to confirm that the state actually restores and contiguous history grows; one green run is not proof of continuous multi-run readiness.
- The USDT/IRT bridge was unavailable in the artifact, blocking all 508 IRT-quoted markets from liquidity qualification. This must be resolved from fresh, validated bridge data before IRT depth can be compared on a common scale.
- The configured provisional friction was 40 bps per order in fees plus 10 bps per order in slippage (nominally 100 bps round trip before spread and other execution effects). This is a conservative placeholder, not a verified account fee schedule. Strategy ranking must use actual venue/account costs where available.
- No trade was authorized, no private account data was read, no orders were placed and no funds were moved.

**Engineering decision:** do not lower spread/depth/history gates to manufacture candidates. Verify cross-run state restoration, bridge freshness, message semantics and actual fee assumptions first. A valid book-quality pass or a watch candidate is not an executable opportunity.

### Coordinated Mofid status observed on 2026-12-12

The companion repository is https://github.com/Mehran0960/mofid-ai-trader. Its latest main commit observed was `efbd71f37c1e6370a08a010a37df56d7fce91c1a` (2026-12-11 21:02 UTC).

- `daily-opportunity-scan.yml`: scheduled paper-only opportunity scan.
- `afterhours-flow-scan.yml`: read-only historical flow scan.
- `historical-research.yml`: weekly multi-horizon research.
- `mofid-account-snapshot.yml`: read-only private account snapshot, explicitly with live order writes disabled.
- The Mofid daily opportunity scan run `48875082332` completed successfully on 2026-12-11.
- The historical multi-horizon run `48874577059` was cancelled during its evaluation step after setup and tests passed. The reason is not established by the available evidence; investigate the job logs before changing timeouts, data limits, or schedules.
- A successful account-snapshot workflow trigger is not proof that a fresh account snapshot was retrieved; the workflow's session/time-window gates must be checked.

### Combined project architecture and decision

Treat "تبدیل مفید" as one research and decision-support system with two isolated venue adapters, not as a codebase that blindly merges order execution:

1. Shared research/intelligence: timestamped macro, news, cross-asset and market-regime context with source, freshness, coverage and confidence diagnostics. Context may rank or veto research hypotheses; it cannot directly authorize orders.
2. Venue-specific data adapters: preserve each venue's native symbols, quote units, trading calendar, market rules, fee model, liquidity and data provenance.
3. Independent strategy evaluation: separate Spot/USDT/Toman and Mofid instrument universes; no cross-venue price, fee, account or execution assumptions without explicit normalization and validation.
4. Independent paper ledgers and risk gates: never net balances or positions across venues. A combined dashboard may aggregate reporting only after currency/time normalization.
5. Separate execution adapters: Mofid UI/offline-order lifecycle and Tabdeal Spot/FAPI semantics remain isolated. Unknown order state, stale data, incomplete account checks, unsupported products, or failed reconciliation must fail closed to WAIT / NO TRADE.

### Promotion policy

- Keep all order-writing and fund-moving paths disabled during this research phase.
- Do not promote a strategy on in-sample performance, a model score, a single successful scan, or a simulated fill.
- Require realistic after-cost results, untouched out-of-sample testing, prospective paper evidence, drawdown and concentration limits, data-quality gates, and complete order lifecycle/recovery tests before proposing a separately reviewed live release.
- Never alter or reclaim another project's Worker, Cron, secret, database, or schedule as a capacity shortcut. Existing shared resources remain untouched unless the owner is informed and separately approves a specific change.

### Immediate engineering priorities

1. Inspect and explain the cancelled Mofid historical evaluation from its job logs; fix only a demonstrated cause.
2. Reconcile this handoff with the current workflow YAMLs and maintain a dated action log.
3. Compare the latest Tabdeal and Mofid artifacts using common timestamped diagnostics: coverage, stale/missing data, opportunity counts, cost assumptions, net markouts, paper fills and failure reasons.
4. Build a common read-only opportunity/evidence schema while preserving venue-native source records and ledgers.
5. Keep WAIT / NO TRADE until strategy and execution gates are demonstrably passed.

No Worker/Cron was moved, deleted, merged or reconfigured during this review. No live order, transfer, leverage change, or deployment was performed.
 
---

# AI Start Here — Tabdeal AI Trader

**Last verified:** 2026-12-09  
**Canonical repository:** https://github.com/Mehran0960/tabdeal-ai-trader-public  
**Default branch at audit:** \`main\`  
**Default-branch HEAD at audit:** \`c379f70055dabfebd79b557a892501ec460b502e\`  
**Current operating decision:** FAPI public read-only collection is active on a five-minute Cron and its first fresh snapshot is verified; Spot/Domestic scheduled collection is not active; live execution remains disabled.

> This file is the canonical onboarding document for any future AI agent, developer, or operator taking over the project. Read it before changing code, schedules, runtime resources, account settings, or strategy policy. The dated reports linked below contain deeper historical evidence. A newer verified fact supersedes an older report; never treat an old timestamp as a current status.


> **Owner mandate amendment — 2026-12-09:** The owner has expanded autonomous trading authorization from Spot-only to all Tabdeal product families and active symbols genuinely supported by both the official API and the owner's account, including Spot and Special Margin/Professional Leverage. Product-specific adapters, account entitlements, risk/cost controls and readiness gates are mandatory. This amendment supersedes older Spot-only scope statements below. It does **not** enable live trading; `automaticLiveTradingEnabled` remains false until every activation gate passes.

## Current operational addendum — 2026-12-09 (supersedes older status statements below)

**Repository HEAD:** `c379f70055dabfebd79b557a892501ec460b502e` on `main`.

### Runtime state verified at 2026-12-09 17:43 UTC

- GitHub Actions on `main` contains the CI-only workflow. It runs on pull requests and manual dispatch; no scheduled GitHub market/trading workflow is enabled.
- Cloudflare's five Cron slots are occupied:
  - `tabdeal-fapi-market-shadow`: `*/5 * * * *` (registered 17:30:16 UTC on 2026-12-09).
  - `affilio-minute-dispatcher`: `*/2,3,13,23,33,43,53 * * * *`.
  - `goushibaaz-trend-scout`: `0 * * * *`.
  - `mofid-cross-asset-watch`: `*/15 * * * *`.
  - `mofid-market-monitor`: `*/15 5-9 * * SAT,SUN,MON,TUE,WED`.
- The first fresh FAPI snapshot after the new schedule was verified at `2026-12-09T17:40:58Z`: 123 active USDT markets discovered, 44/44 selected books valid, zero failed books, and an estimated 20-minute rotation cycle. Median observed spread was 4.9174 bps. This is market-data collection only, not a strategy signal, Paper fill, or profitability result.
- The FAPI snapshot explicitly reports `liveTradingEnabled=false`, `ordersSubmitted=false`, and `fundsMoved=false`.
- `tabdeal-mvp-shadow` and `domestic-exchange-market-shadow` currently have no Cron schedules. Therefore the Spot trade-tape/Paper runtime and domestic cross-venue collector are not confirmed to be running continuously.
- FAPI Worker observability/log persistence is disabled. Do not enable it until the free-tier limits, retention and any cost implications are checked.
- The four non-Tabdeal Cron schedules were read and left unchanged. Do not move or merge them. No sixth Cron slot is available.

### Current authority and readiness

The 2026-12-09 owner amendment in `config/live-trading-mandate.json` and `docs/STANDING-LIVE-TRADING-MANDATE.md` supersedes the older Spot-only scope statements in this historical handoff. Autonomous BUY/SELL authority covers Tabdeal products only when both the official API and the owner's account support them, with a product-specific adapter and every product-specific gate passing. External venues remain research-only. Unsupported directions and unverified products remain blocked.

**Live execution remains disabled.** The current FAPI collector does not submit orders or change leverage. No strategy has passed the required after-cost, untouched out-of-sample and prospective Paper gates. Do not treat the first fresh snapshot as readiness to trade.

### Next operational sequence

1. Verify several consecutive five-minute FAPI runs and the full 20-minute rotation, then verify daily KV usage/retention remains within the documented free-tier budget.
2. Keep the four other projects' schedules untouched. Design any Tabdeal-only orchestration as a reviewed, tested change using the existing Tabdeal slot; do not deploy an untested dispatcher.
3. Restore a fresh Spot trade-tape/Paper cycle only after safe orchestration and source-to-deployed parity are demonstrated.
4. Recheck account permissions, free collateral, fees, funding, minimums and product-specific order semantics through read-only endpoints. Never probe permissions with an order.
5. Integrate macro/news context as a timestamped research input with source/latency/attribution controls; it must not directly authorize orders.
6. Keep the system at WAIT / NO TRADE until strategy and execution gates pass.

---

## 1. First instructions to the next agent

1. Read this file, \`docs/PROJECT-ROADMAP-AND-DECISION-REGISTER-2026-12-05.md\`, and \`docs/PROJECT-ACTION-LOG.md\`.
2. Read the trading policy and evidence files named in section 9 before touching execution-related code.
3. Fetch the latest repository HEAD and inspect the diff since this audit. Do not assume the HEAD or runtime state is unchanged.
4. Check the pre-suspension branch and current GitHub Actions definitions before restoring anything.
5. Verify Cloudflare Worker schedules and D1 timestamps independently. A deployed Worker with a \`scheduled\` handler is not proof that a Cron trigger is configured or that the Worker is running.
6. Preserve the fail-closed behaviour. Unknown, stale, conflicting, or missing evidence must produce WAIT / NO TRADE.
7. Record every meaningful action and decision in \`docs/PROJECT-ACTION-LOG.md\`, update the roadmap, and update this file when canonical architecture or control rules change.
8. Do not place an exchange order, move funds, enable live execution, create/replace credentials, or restore production schedules as a shortcut. Follow the gates in this document and obtain the required separate release authorization.

## 2. Verified state on 2026-12-05

### GitHub repository

| Item | Verified state |
|---|---|
| Repository | Public repository \`Mehran0960/tabdeal-ai-trader-public\` |
| Default branch | \`main\` |
| HEAD | \`17955fc6d03c6cb0d11f95788566c8b1a38f26e3\` |
| Latest commit message | \`ops: suspend all GitHub Actions automation for project pause\` |
| Latest commit date | 2026-12-04 05:45:53 UTC |
| Previous commit | \`45cdfbc176cbea4fb47289717c6ab762528f7b90\` |
| Backup branch | \`automation-backup/pre-suspension-2026-12-04\` exists |
| Main-branch workflow directory | Contains only \`.github/workflows/PAUSED.md\`; no workflow YAML definitions remain on \`main\` |
| Source and research | Source, tests, migrations, docs, Worker code and Git history remain in the repository |

The 2026-12-04 pause commit removed 1,807 lines of workflow definitions and added the pause notice. It explicitly says the pre-suspension state is preserved on the backup branch. Do not delete, overwrite, or force-push that branch.

### Cloudflare runtime and schedules

A read-only Cloudflare API audit confirmed that these resources still exist:

- Worker \`tabdeal-mvp-shadow\`: latest listed deployment created 2026-12-02 15:06:52 UTC; deployed version \`535b9199-8892-452a-983e-0774e982a702\` was assigned 100%.
- Worker \`domestic-exchange-market-shadow\`: latest listed deployment created 2026-12-02 16:55:26 UTC; deployed version \`f80f4d02-4477-4ef3-a6cb-eadbba0f7aa0\` was assigned 100%.
- Worker \`tabdeal-fapi-market-shadow\`: latest listed deployment created 2026-12-03 17:03:42 UTC; deployed version \`a4462ab6-2bbc-4569-acd7-acb2a9358eae\` was assigned 100%.

**Important:** the Cloudflare Cron schedule API returned an empty schedule list for all three Workers on 2026-12-05. The Workers may still expose \`fetch\` and/or \`scheduled\` handlers and their deployed versions still exist, but no Cron trigger was listed. Treat scheduled collection as stopped until a new read-only check proves otherwise.

### D1 persistence

The production D1 database \`tabdeal-mvp-shadow\` remains present. A read-only SQLite metadata query found 26 application tables, including the dual-market opportunity/Paper ledgers, Spot trade state, local candle history, and cross-venue sampling tables. The SELECT queries reported zero rows written.

Latest persisted timestamps observed on 2026-12-05:

| Dataset | Rows | Latest stored timestamp (UTC) |
|---|---:|---|
| Dual-market opportunity snapshots | 423 | 2026-12-02 20:45:04.353 |
| Dual-market Paper state | 1 | 2026-12-02 19:10:18.310 |
| Cross-venue book snapshots | 113 | 2026-12-02 18:50:33.930 |
| Cross-venue sampling runs | 7 | 2026-12-02 18:50:33.930 |
| Local Spot 1-minute candles | 60,046 | 2026-12-02 19:10:11.952 |
| Local Spot trade-state rows | 14 | 2026-12-02 19:10:11.952 |

These are persisted historical records, not evidence of fresh data on 2026-12-05. The most recent confirmed market-data timestamps are more than two days old at this audit. Re-check freshness before drawing any market conclusion.

### Operational conclusion

GitHub Actions are paused, the three relevant Cloudflare Cron schedules are empty, and D1's latest records are from 2026-12-02. The project is therefore **not confirmed to be continuously collecting data today**. Do not tell the owner that the bot is monitoring continuously unless new telemetry proves it.

## 3. Owner-approved scope and hard boundaries

The canonical owner mandate is in \`config/live-trading-mandate.json\` and \`docs/STANDING-LIVE-TRADING-MANDATE.md\`. It records standing BUY/SELL authorization for the Tabdeal Spot account, but that authorization is conditional on every activation gate passing.

### Allowed project scope

- Tabdeal Spot is the only currently authorized execution venue.
- Quote groups are USDT and IRT. In this project, IRT prices and notionals are **Toman**, not Rial. Never apply a Rial ×10 conversion to a Toman-native IRT amount.
- Separate USDT and Toman accounting must be maintained. An FX bridge may be used for reporting only if timestamped and independently checked.
- Public market data from other exchanges may be gathered for read-only comparison/research. This does not authorize account access or orders on those venues.
- The system may discover, rank, and Paper-test opportunities broadly; actual trade eligibility remains narrow and evidence-based.

### Explicitly forbidden

- Margin, futures, perpetuals, leverage, short selling, borrowing, and loans.
- Deposits, withdrawals, transfers, or moving funds to other exchanges.
- Changing API permissions or bypassing exchange/account restrictions.
- Committing API keys, secrets, tokens, cookies, account balances, or personal account data to Git.
- Treating a model score as a calibrated probability or treating a Paper fill as a real exchange fill.
- Blindly retrying an order POST after an uncertain response.

The separate \`tabdeal-fapi-market-shadow\` is a historical research/runtime track for professional-leverage FAPI. It is **outside the current owner-approved Spot-only mandate** and must not be used to enable leverage or futures trading. Keep it excluded from the capital-building execution path unless the owner explicitly changes the mandate.

### Standing authorization is not activation

The recorded mandate says per-order confirmation is not required after the engine has been approved for live execution. It does **not** make the engine live now.

The activation object in \`config/live-trading-mandate.json\` currently says:

- \`automaticLiveTradingEnabled: false\`
- No strategy family had passed the required out-of-sample gates.
- Prospective after-cost Paper validation, order-book semantics, complete order lifecycle/recovery, multi-asset risk allocation, kill switches, and IRT/Toman account checks remain prerequisites.

The executor's safe defaults in \`src/tabdeal-spot-execution.js\` include live trading disabled, kill switch active, a narrow symbol allowlist, and automatic POST retry disabled. Do not weaken these defaults to make a demonstration work.

### Risk settings currently recorded in the mandate

- Maximum planned loss per entry: 0.25% of portfolio equity.
- Maximum gross exposure: 20% of portfolio equity.
- Daily-loss stop: 2% of portfolio equity.
- Portfolio drawdown stop: 20%.
- One concurrent position in the current allocator policy.

These are configured policy ceilings, not a promise that a 20% loss is acceptable in practice and not proof that current code enforces every item end-to-end. Validate the actual active path before any release.

No current authenticated account balance was checked in this audit. Do not assume the owner's previous conversational balance estimates are still current. Do not size or recommend a live order from an old estimate.

## 4. What the codebase already contains

This is not a blank bot scaffold. The correct approach is to audit and strengthen the existing system rather than add more indicators or rebuild the core.

| Layer | Main implementation | Notes |
|---|---|---|
| Opportunity discovery | \`src/dual-market-opportunity-engine.js\` | Pure market normalization, indicator, strategy, cost and ranking logic |
| Opportunity runtime | \`src/dual-market-opportunity-runtime.js\` | Public market reads, D1 snapshots, forward markouts, Paper integration |
| Shared Paper portfolio | \`src/dual-market-paper-portfolio.js\` | Separate USDT/Toman wallets, one shared position, fee/slippage accounting, stops and partial exits |
| Higher-timeframe aggregation | \`src/dual-market-timeframe-aggregation.js\` | Strict local aggregation; missing/incomplete periods are not fabricated |
| Market discovery / venue probe | \`src/domestic-exchange-probe.js\` and related scripts | Public/read-only exchange comparisons |
| Capital feasibility | \`src/tabdeal-capital-feasibility.js\` | Capital/minimum-notional lower-bound diagnostic; explicitly does not approve a trade |
| Execution request builders | \`src/tabdeal-spot-execution.js\` | Signed Tabdeal Spot request builders; not by itself a complete autonomous executor |
| Risk allocator | \`src/live-portfolio-allocator.js\` | Risk and eligibility gate primitives; current policy is USDT-oriented |
| Worker entrypoint | \`workers/tabdeal-mvp-shadow/index.js\` | Shadow/Paper runtime entrypoint |
| Database migrations | \`migrations/\` | D1 schema history |
| Tests | \`tests/\` | Unit and integration coverage |
| Package scripts | \`package.json\` | Node.js >=22; \`npm run check\` and \`npm test\` |

The repository also contains older and parallel tracks. Inspect imports and runtime entrypoints before assuming a module is active. A file's presence is not proof that it is deployed or called.

## 5. Evidence: there is no proven profitable strategy yet

The latest strategy-economics report available at this audit is \`docs/STRATEGY-ECONOMICS-AND-READINESS-2026-12-02.md\`.

It records 636 opportunity signals and 572 resolved 5-minute markouts. The reported average net 5-minute markout was approximately:

- USDT: **-125.61 bps**
- Toman: **-160.25 bps**

These are modelled forward price markouts after assumed friction, not realized exchange PnL or completed order fills. They show that the current short-term signal families have not demonstrated positive gross predictive value after costs. Do not invert the signals, lower the assumed costs, or tune parameters to this same sample to manufacture a positive result.

The 2026-11-30 six-family tournament tested 18 strategy/cost hypotheses and produced zero families passing all promotion gates. The dual-momentum case lost 19.30% after base costs in its out-of-sample test and recorded 23.08% maximum drawdown. It is not promotable.

The 2026-12-02 report described one completed virtual USDT round trip with -0.224985 USDT simulated net PnL and one completed virtual Toman trade with +191.6169 Toman simulated net PnL. These are tiny Paper samples, not evidence of a repeatable edge. Paper and historical markout results must never be labelled as real account returns.

**Research decision: WAIT. No strategy is qualified for live promotion.**

## 6. Architecture rules that must remain true

1. **Market universe:** Tabdeal's active Spot metadata defines the local execution universe. Broad watch signals and external venue data are discovery context only.
2. **Data provenance:** use closed, trade-derived local candles for signal validation. Do not mistake order-book midpoint changes for executed trades.
3. **Timeframes:** keep native local history and continuity checks. Higher-timeframe candles must not be fabricated from incomplete minute data.
4. **Costs:** calculate net outcomes after actual account/market fees, spread, depth-walk slippage, latency, market impact and partial-fill risk. Unknown fees block promotion.
5. **Quote units:** USDT and Toman ledgers remain isolated. Reporting conversion is not trading PnL, and cross-quote arbitrage remains watch-only.
6. **AI role:** models may classify regimes, research, explain and rank hypotheses. A deterministic risk/execution policy must have final authority; an LLM must not have direct access to private keys or an unconstrained order tool.
7. **Paper:** persist position state, events, fills, fees, stops, take-profit stages and restart recovery. A simulated fill is never called an exchange fill.
8. **Execution:** before any live order, prove idempotency, uncertain-POST reconciliation, partial-fill handling, cancel/replace semantics, OCO lifecycle, restart recovery, and duplicate prevention.
9. **Fail closed:** missing market rules, balances, stale data, invalid units, weak liquidity, unresolved order state, active breaker, or unqualified strategy means WAIT.
10. **Secrets:** only named Cloudflare secret bindings or GitHub Actions secrets may hold credentials. Never read or print secret values during documentation or status audits. Never request withdrawal permission.

## 7. Roadmap summary

The full phase plan and decision register live in \`docs/PROJECT-ROADMAP-AND-DECISION-REGISTER-2026-12-05.md\`.

| Phase | Objective | Current state |
|---|---|---|
| 0 | Preserve evidence and keep unsafe automation paused | Done for the current audit |
| 1 | Review backup branch, workflows, credentials boundaries, Worker schedules and D1 freshness | In progress |
| 2 | Restore a CI-only validation path; no Cron, account credentials or trading | Not started |
| 3 | Restore bounded, public read-only market collection with observable timestamps and quotas | Blocked pending review |
| 4 | Verify a durable forward Paper pipeline and separate USDT/Toman accounting | Blocked by stale runtime data and schedule absence |
| 5 | Qualify a frozen strategy with realistic after-cost prospective and untouched OOS evidence | Not passed |
| 6 | Audit full Spot execution lifecycle and multi-asset risk controls | Not passed |
| 7 | Separately review a tiny, owner-controlled live release after all gates pass | Not authorized by current readiness state |

Do not skip phases. More strategies, symbols, indicators, AI calls, or order types are not the current priority.

## 8. Required validation and live-release gates

### Engineering and operations

- Restore CI first, without scheduled jobs or exchange credentials.
- Run Node syntax checks and the complete test suite on the exact commit.
- Verify source-to-deployed Worker version and D1 migration parity.
- Verify Cron schedules, last successful invocation, D1 last-write time, error rates, and quota usage.
- Add a machine-readable readiness/health report with explicit blockers and evidence timestamps.
- Back up D1 and preserve the pre-suspension branch before any production change.

### Strategy

- Freeze the exact strategy code and parameters before the prospective evaluation window.
- Use only point-in-time, locally executable evidence.
- Keep training, validation, and untouched test windows separate; correct for multiple testing.
- Include conservative fee, spread, slippage, latency, depth and partial-fill assumptions.
- Run forward Paper over multiple market regimes and enough independent trades for meaningful confidence bounds. A raw trade count alone is not proof of edge.
- Report net expectancy, profit factor, drawdown, tail loss, turnover, holding time, capital-hours, and parameter sensitivity.
- Require positive, stable after-cost evidence with a margin of safety. If the evidence is inconclusive, WAIT.

### Account and execution

- Reconfirm account eligibility and applicable legal/venue conditions from the owner's actual place of residence and access. An Iranian account does not establish where the account owner is currently resident or which rules apply.
- Use read-only account access first. Confirm free Spot balances only; do not add Funding balances or assume transfers.
- Verify current per-symbol exchange filters, minimum notional, lot/tick sizes, allowed order types, fee asset and account-specific maker/taker fees.
- Prove local order-book snapshot/delta recovery and the entire order lifecycle, including uncertain responses and restart recovery.
- Ensure no withdrawal/transfer capability exists in bot credentials.
- Keep live disabled until a separately reviewed release explicitly enables it. The owner's standing mandate removes per-order prompts only after this release gate passes.

## 9. Canonical documents — read in this order

1. \`AI-START-HERE.md\` — this document; canonical orientation and current safety state.
2. \`docs/PROJECT-ROADMAP-AND-DECISION-REGISTER-2026-12-05.md\` — phased plan and durable decisions.
3. \`docs/PROJECT-ACTION-LOG.md\` — append-only audit trail.
4. \`docs/STANDING-LIVE-TRADING-MANDATE.md\` and \`config/live-trading-mandate.json\` — owner authorization and hard exclusions.
5. \`docs/TRADING-DECISION-CHARTER.md\` — opportunity selection, hard eligibility and risk governance.
6. \`docs/MVP-READINESS-2026-12-01.md\` — architecture inventory and known blockers.
7. \`docs/DUAL-MARKET-OPERATIONS-STATUS-2026-12-01.md\` — prior runtime/Paper status; older than this audit.
8. \`docs/STRATEGY-ECONOMICS-AND-READINESS-2026-12-02.md\` — latest available signal-economics evidence.
9. \`docs/DUAL-MARKET-OPPORTUNITY-ENGINE.md\` — dual-market engine internals.
10. \`docs/EXCHANGE-VENUE-EVALUATION.md\` and \`docs/REPOSITORY-RELATIONSHIP.md\` — venue and repository boundaries.

## 10. Documentation and handoff contract

Documentation is part of the project, not an optional afterthought.

For every significant action, record:

- Date/time in UTC.
- Repository branch and starting/ending commit SHA.
- What was inspected or changed, with exact file/resource names.
- Why it was done and the decision it implements.
- Commands/tests actually run and their real results.
- Cloudflare Worker version/deployment IDs and D1 timestamps when applicable.
- Whether any account endpoint, order endpoint, credential, schedule, deployment, or production resource was touched.
- Remaining risks, blockers and exact next action.

Never claim a test, deployment, order, or schedule change succeeded unless the corresponding result was observed. Never store secrets, account balances, or personal identifiers in this public repository. Historical action-log entries are append-only; correct mistakes with a later dated entry instead of rewriting history.

