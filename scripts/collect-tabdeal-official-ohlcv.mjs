#!/usr/bin/env node
import {createHash} from "node:crypto";
import {appendFile,mkdir,readdir,readFile,writeFile} from "node:fs/promises";
import path from "node:path";
import {
  fetchTabdealOfficialOhlcv,
  resolveTabdealChartMarket,
  TABDEAL_OFFICIAL_OHLCV_PROFILES,
  TABDEAL_OFFICIAL_OHLCV_RESEARCH_SYMBOLS
} from "../src/tabdeal-official-ohlcv.js";

const EXCHANGE_INFO_URL = "https://api1.tabdeal.org/r/api/v1/exchangeInfo";
const DEFAULT_HISTORY_DIR = path.join("signal-history","data","tabdeal-official-ohlcv");
const DEFAULT_OUTPUT_PATH = path.join("artifacts","tabdeal-official-ohlcv","latest.json");
const REQUEST_TIMEOUT_MS = 15_000;
const REQUEST_SPACING_MS = 250;

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
}

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function fingerprint(candle) {
  return sha256([
    candle.open, candle.high, candle.low, candle.close, candle.volume
  ].join("|"));
}

function candleKey(candle) {
  return [
    candle.symbol, candle.resolution, candle.openTimeMs
  ].join("|");
}

function dayFor(openTimeMs) {
  return new Date(openTimeMs).toISOString().slice(0, 10);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function getJson(url, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: {accept: "application/json"},
    redirect: "follow",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error("tabdeal_exchange_info_http_" + response.status);
  return response.json();
}

function activeMarketMap(payload, symbols) {
  if (!Array.isArray(payload) || payload.length > 10_000) {
    throw new Error("tabdeal_exchange_info_payload_invalid");
  }
  const wanted = new Set(symbols);
  const grouped = new Map();
  for (const row of payload) {
    const symbol = String(row?.symbol || "").trim().toUpperCase();
    if (!wanted.has(symbol)) continue;
    if (!grouped.has(symbol)) grouped.set(symbol, []);
    grouped.get(symbol).push(row);
  }
  const output = new Map();
  for (const symbol of symbols) {
    const rows = grouped.get(symbol) || [];
    if (rows.length === 1) {
      const resolved = resolveTabdealChartMarket([rows[0]], symbol);
      if (resolved.status === "ok") output.set(symbol, {...resolved, marketMetadata: rows[0]});
    }
  }
  return output;
}

export async function readArchiveState(historyDir) {
  const current = new Map();
  const files = [];
  try {
    files.push(...(await readdir(historyDir))
      .filter(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)).sort());
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  for (const name of files) {
    const content = await readFile(path.join(historyDir, name), "utf8");
    for (const [index, line] of content.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        throw new Error("tabdeal_ohlcv_history_jsonl_corrupt_" + name + "_" + (index + 1));
      }
      if (!["candle", "candle_revision"].includes(row?.recordType) ||
          row?.source !== "TABDEAL_OFFICIAL_OHLCV" ||
          typeof row.symbol !== "string" ||
          typeof row.resolution !== "string" ||
          !Number.isSafeInteger(Number(row.openTimeMs))) {
        throw new Error("tabdeal_ohlcv_history_record_invalid_" + name + "_" + (index + 1));
      }
      const key = candleKey(row);
      const capturedAtMs = Number(row.capturedAtMs) || 0;
      const previous = current.get(key);
      if (!previous || capturedAtMs >= previous.capturedAtMs) {
        current.set(key, {
          fingerprint: fingerprint(row),
          capturedAtMs,
          revisionNumber: Number(row.revisionNumber) || 0
        });
      }
    }
  }
  return current;
}

export async function appendArchive(candles, current, historyDir) {
  const additionsByDay = new Map();
  let duplicates = 0;
  let revisions = 0;

  for (const candle of candles) {
    const key = candleKey(candle);
    const nextFingerprint = fingerprint(candle);
    const previous = current.get(key);
    if (previous && previous.fingerprint === nextFingerprint) {
      duplicates++;
      continue;
    }
    const day = dayFor(candle.openTimeMs);
    if (!additionsByDay.has(day)) additionsByDay.set(day, []);
    const record = previous
      ? {
          ...candle,
          recordType: "candle_revision",
          revisionNumber: previous.revisionNumber + 1,
          supersedesFingerprint: previous.fingerprint
        }
      : {...candle, recordType: "candle"};
    if (previous) revisions++;
    additionsByDay.get(day).push(record);
    current.set(key, {
      fingerprint: nextFingerprint,
      capturedAtMs: candle.capturedAtMs,
      revisionNumber: record.revisionNumber || 0
    });
  }

  await mkdir(historyDir, {recursive: true});
  const appendedFiles = [];
  for (const [day, rows] of additionsByDay) {
    const outputPath = path.join(historyDir, day + ".jsonl");
    let existing = "";
    try {
      existing = await readFile(outputPath, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const addition = rows.map(row => JSON.stringify(row)).join("\n") + "\n";
    await writeFile(
      outputPath,
      existing + (existing && !existing.endsWith("\n") ? "\n" : "") + addition,
      "utf8"
    );
    appendedFiles.push({date: day, recordCount: rows.length});
  }
  return {
    appendedRecordCount: [...additionsByDay.values()].reduce((sum, rows) => sum + rows.length, 0),
    duplicateRecordCount: duplicates,
    revisionRecordCount: revisions,
    appendedFiles
  };
}

async function collect({
  historyDir,
  mode,
  symbols,
  profiles,
  fetchImpl = fetch,
  clock = () => Date.now(),
  sleepImpl = sleep
}) {
  const capturedAtStartMs = clock();
  const exchangeInfo = await getJson(EXCHANGE_INFO_URL, fetchImpl);
  const markets = activeMarketMap(exchangeInfo, symbols);
  const current = await readArchiveState(historyDir);
  const candles = [];
  const series = [];
  const errors = [];

  for (const symbol of symbols) {
    const market = markets.get(symbol);
    if (!market) {
      errors.push({symbol, code: "market_missing_inactive_duplicate_or_non_spot"});
      for (const profile of profiles) {
        series.push({
          symbol,
          resolution: String(profile.resolution),
          interval: profile.interval,
          status: "market_unavailable"
        });
      }
      continue;
    }

    for (const profile of profiles) {
      const resolution = String(profile.resolution);
      const intervalSeconds = profile.intervalMs / 1000;
      const seriesPrefix = symbol + "|" + resolution + "|";
      const existingRows = [...current.keys()]
        .filter(key => key.startsWith(seriesPrefix))
        .map(key => Number(key.slice(seriesPrefix.length)))
        .filter(Number.isSafeInteger);
      const latestOpenTimeMs = existingRows.length ? Math.max(...existingRows) : null;
      const capturedAtMs = clock();
      const toSeconds = Math.floor(capturedAtMs / 1000);
      const fromSeconds = mode === "backfill" || latestOpenTimeMs === null
        ? toSeconds - Number(profile.lookbackDays) * 86_400
        : Math.max(0, Math.floor(latestOpenTimeMs / 1000) - 2 * intervalSeconds);

      try {
        const result = await fetchTabdealOfficialOhlcv({
          chartSymbol: market.chartSymbol,
          symbol,
          baseAsset: market.baseAsset,
          quoteAsset: market.quoteAsset,
          quoteUnit: market.quoteUnit,
          fromSeconds,
          toSeconds,
          resolution,
          fetchImpl,
          clock,
          timeoutMs: REQUEST_TIMEOUT_MS
        });
        const enriched = result.candles.map(candle => ({
          ...candle,
          marketStatusAtCapture: "TRADING",
          historicalBackfill: true,
          prospectiveValidationEligible: false,
          strategyPromotionEligible: false,
          liveTradingEnabled: false
        }));
        candles.push(...enriched);
        series.push({
          symbol,
          chartSymbol: market.chartSymbol,
          quoteUnit: market.quoteUnit,
          resolution,
          interval: profile.interval,
          status: result.status,
          fromSeconds,
          toSeconds,
          rawRowCount: result.rawRowCount,
          closedCandleCount: result.closedCandleCount || 0,
          formingCandleCount: result.formingCandleCount || 0,
          continuous: result.quality?.continuous ?? false,
          gapCount: result.quality?.gapCount ?? null,
          missingIntervalCount: result.quality?.missingIntervalCount ?? null,
          firstOpenTimeMs: result.quality?.firstOpenTimeMs ?? null,
          lastOpenTimeMs: result.quality?.lastOpenTimeMs ?? null
        });
      } catch (error) {
        errors.push({
          symbol,
          resolution,
          code: String(error?.message || error).replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 100)
        });
        series.push({symbol, chartSymbol: market.chartSymbol, resolution, status: "error"});
      }
      await sleepImpl(REQUEST_SPACING_MS);
    }
  }

  const captureAtMs = clock();
  const snapshotId = sha256([
    captureAtMs,
    ...candles.map(candle => candleKey(candle) + "|" + fingerprint(candle))
  ].join("\n"));
  const archive = await appendArchive(candles, current, historyDir);
  const successfulSeries = series.filter(row => row.status === "ok");
  const unavailableSeries = series.filter(row => row.status === "market_unavailable");
  const failedSeries = series.filter(row =>
    row.status !== "ok" && row.status !== "market_unavailable"
  );
  return {
    schemaVersion: 1,
    provider: "TABDEAL_OFFICIAL_OHLCV_ARCHIVE",
    source: "TABDEAL_OFFICIAL_OHLCV",
    snapshotId,
    capturedAt: new Date(captureAtMs).toISOString(),
    capturedAtStart: new Date(capturedAtStartMs).toISOString(),
    mode,
    symbolsRequested: symbols,
    profiles,
    summary: {
      requestedSeries: symbols.length * profiles.length,
      successfulSeries: successfulSeries.length,
      failedSeries: failedSeries.length,
      unavailableMarkets: errors.filter(row =>
        row.code === "market_missing_inactive_duplicate_or_non_spot"
      ).length,
      unavailableSeries: unavailableSeries.length,
      closedCandlesReceived: candles.length,
      continuousSeries: successfulSeries.filter(row => row.continuous === true).length,
      seriesWithGaps: successfulSeries.filter(row => row.continuous === false).length,
      totalGapCount: successfulSeries.reduce((sum, row) => sum + Number(row.gapCount || 0), 0)
    },
    series,
    errors,
    archive,
    methodology: {
      marketDiscovery: "official exchangeInfo; exact symbol/base/quote metadata; active Spot permission required",
      chartHistory: "official Tabdeal public /plots/history endpoint",
      chartSymbol: "baseAsset_quoteAsset derived from exact exchangeInfo metadata",
      timeUnits: "from/to and row.time are Unix seconds UTC",
      formingCandles: "excluded unless openTime + interval <= capture timestamp",
      gaps: "timestamp gaps are reported; no synthetic bars are inserted",
      volume: "raw source volume retained; base-versus-quote denomination remains unverified",
      revisions: "changed closed bars are appended as candle_revision records; original rows are not overwritten",
      historyUse: "historical research archive only; not prospective validation, exchange fills, or live execution"
    },
    safety: {
      unauthenticatedPublicGetOnly: true,
      apiKeyUsed: false,
      apiSecretUsed: false,
      privateEndpointsUsed: false,
      accountDataRead: false,
      databaseWriteEndpointUsed: false,
      exchangeOrdersPlaced: 0,
      cancellations: 0,
      transfers: 0,
      withdrawals: 0,
      fundsMoved: false,
      liveTradingEnabled: false
    }
  };
}

async function main() {
  const historyDir = argument("--history-dir", process.env.TABDEAL_OHLCV_HISTORY_DIR || DEFAULT_HISTORY_DIR);
  const outputPath = argument("--output", DEFAULT_OUTPUT_PATH);
  const requestedMode = argument("--mode", "auto");
  if (!["auto", "incremental", "backfill"].includes(requestedMode)) {
    throw new Error("tabdeal_ohlcv_mode_invalid");
  }

  const report = await collect({
    historyDir,
    mode: requestedMode,
    symbols: TABDEAL_OFFICIAL_OHLCV_RESEARCH_SYMBOLS,
    profiles: TABDEAL_OFFICIAL_OHLCV_PROFILES
  });

  await mkdir(path.dirname(outputPath), {recursive: true});
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");

  const summary = [
    "## Tabdeal official Spot OHLCV history",
    "",
    "- Capture: " + report.capturedAt,
    "- Mode: **" + report.mode + "**",
    "- Successful series: " + report.summary.successfulSeries + "/" + report.summary.requestedSeries,
    "- Closed candles received: " + report.summary.closedCandlesReceived,
    "- Continuous series: " + report.summary.continuousSeries,
    "- Series with gaps: " + report.summary.seriesWithGaps,
    "- New archive records: " + report.archive.appendedRecordCount,
    "- Duplicate rows skipped: " + report.archive.duplicateRecordCount,
    "- Revision rows appended: " + report.archive.revisionRecordCount,
    "- Source errors: " + report.errors.length,
    "- Orders submitted: 0",
    "- Live trading enabled: false",
    "",
    "Backfilled chart candles are isolated research history. They do not qualify prospective validation or live strategy promotion."
  ].join("\n");
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n", "utf8");
  }
  if (!report.summary.successfulSeries || report.summary.failedSeries > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) {
  main().catch(error => {
    console.error("TABDEAL_OFFICIAL_OHLCV_COLLECTION_FAILED");
    console.error(String(error?.message || error).slice(0, 200));
    process.exitCode = 1;
  });
}
