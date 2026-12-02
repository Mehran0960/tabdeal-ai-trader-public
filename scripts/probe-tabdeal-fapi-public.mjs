import {appendFile, mkdir, writeFile} from "node:fs/promises";
import {dirname} from "node:path";
import {runTabdealFapiPublicProbe} from "../src/tabdeal-fapi-public.js";

const maxDepthMarkets = Number(process.env.FAPI_MAX_MARKETS ?? 44);
const report = await runTabdealFapiPublicProbe({maxDepthMarkets});
const outputPath = "artifacts/tabdeal-fapi-public-probe/latest.json";
await mkdir(dirname(outputPath), {recursive: true});
await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");

const rows = report.bookSummary.lowestObservedSpreads.map(row =>
  "| " + row.symbol + " | " + row.spreadBps.toFixed(3) + " bps |"
).join("\n");
const summary = [
  "## Tabdeal FAPI public read-only market probe",
  "",
  "- Captured: " + report.capturedAt,
  "- Status: " + report.status,
  "- Active FAPI markets: " + report.marketUniverse.activeMarketCount,
  "- Quote assets: " + report.marketUniverse.quoteAssets.join(", "),
  "- Depth books fetched: " + report.marketUniverse.selectedForDepth,
  "- Valid books: " + report.bookSummary.validBooks,
  "- Rotation: " + report.marketUniverse.rotationSlot + " / " + report.marketUniverse.rotationGroupCount,
  "- Estimated full-universe coverage at 15-minute schedule: " +
    report.marketUniverse.approximateMinutesForFullUniverseAt15mCadence + " minutes",
  "- Median observed spread: " + (report.bookSummary.medianSpreadBps === null
    ? "unknown" : report.bookSummary.medianSpreadBps.toFixed(3) + " bps"),
  "",
  "| Lowest observed spreads (not a signal ranking) | Spread |",
  "|---|---:|",
  rows || "| No valid order books | unknown |",
  "",
  "- Minimum order and account-specific FAPI fees: unverified.",
  "- Private account access and balances: not queried.",
  "- Orders, leverage changes, transfers and withdrawals: none."
].join("\n");

console.log(JSON.stringify(report, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n", "utf8");
}
if (report.status === "unavailable" || report.bookSummary.validBooks === 0) {
  process.exitCode = 1;
}
