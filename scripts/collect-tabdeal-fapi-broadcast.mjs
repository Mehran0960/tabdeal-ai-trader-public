#!/usr/bin/env node
import {mkdir, writeFile} from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {
  TABDEAL_FAPI_BROADCAST_DEFAULT_SYMBOLS,
  collectTabdealFapiBroadcastTrades
} from "../src/tabdeal-fapi-broadcast.js";

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

export async function runCli({
  args = process.argv.slice(2),
  collector = collectTabdealFapiBroadcastTrades,
  outputWriter = writeFile,
  directoryCreator = mkdir,
  logger = console
} = {}) {
  const readArg = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : fallback;
  };
  const durationSeconds = Number(readArg("--duration-seconds", "150"));
  if (!Number.isSafeInteger(durationSeconds) || durationSeconds < 5 || durationSeconds > 240) {
    throw new Error("tabdeal_fapi_broadcast_cli_duration_invalid");
  }
  const symbolsRaw = readArg("--symbols", TABDEAL_FAPI_BROADCAST_DEFAULT_SYMBOLS.join(","));
  const symbols = String(symbolsRaw).split(",").map(value => value.trim()).filter(Boolean);
  const outputPath = path.resolve(readArg("--output", "artifacts/tabdeal-fapi-broadcast/latest.json"));

  const report = await collector({symbols, durationMs: durationSeconds * 1000});
  await directoryCreator(path.dirname(outputPath), {recursive: true});
  await outputWriter(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");

  const summary = {
    captureId: report.captureId,
    startedAt: report.startedAt,
    endedAt: report.endedAt,
    requestedSymbols: report.requestedSymbols.length,
    connectedSymbols: report.quality.connectedSymbolCount,
    symbolsWithTrades: report.quality.symbolsWithTrades,
    trades: report.quality.totalTradeCount,
    candles: report.candles.length,
    outputPath,
    coverage: report.quality.candleCoverage,
    liveTradingEnabled: report.safety.liveTradingEnabled
  };
  logger.log("TABDEAL_FAPI_BROADCAST_CAPTURE");
  logger.log(JSON.stringify(summary, null, 2));

  if (report.quality.connectedSymbolCount < 1) {
    throw new Error("tabdeal_fapi_broadcast_no_connected_symbols");
  }
  if (report.quality.totalTradeCount < 1 || report.candles.length < 1) {
    throw new Error("tabdeal_fapi_broadcast_no_trades_observed");
  }
  return {summary, report};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch(error => {
    console.error("TABDEAL_FAPI_BROADCAST_CAPTURE_FAILED");
    console.error(String(error?.message || error).slice(0, 200));
    process.exitCode = 1;
  });
}
