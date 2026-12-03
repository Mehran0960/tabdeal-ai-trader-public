#!/usr/bin/env node
import {mkdir, writeFile} from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {
  normalizeTabdealFapiRotatingHistory,
  runTabdealFapiRotatingPaperResearch
} from "../src/tabdeal-fapi-rotating-paper.js";

const DEFAULT_BASE_URL = "https://tabdeal-fapi-market-shadow.m-hoseyni-6966.workers.dev";
const CORE_SYMBOLS = new Set([
  "BTC_USDT", "ETH_USDT", "XRP_USDT", "SOL_USDT",
  "BNB_USDT", "DOGE_USDT", "ADA_USDT", "TRX_USDT"
]);
const SYMBOL_PATTERN = /^[A-Z0-9]{1,18}_USDT$/;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

function parseArgs(args) {
  const read = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : fallback;
  };
  return {
    date: read("--date", new Date().toISOString().slice(0, 10)),
    days: Number(read("--days", "7")),
    baseUrl: read("--base-url", process.env.FAPI_BOOK_HISTORY_BASE_URL || DEFAULT_BASE_URL),
    output: read("--output", "artifacts/tabdeal-fapi-rotating-paper/latest.json")
  };
}

function validDate(value) {
  if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const parsed = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function dateRangeEnding(endDate, days) {
  if (!validDate(endDate)) throw new Error("rotating_paper_date_invalid");
  if (!Number.isSafeInteger(days) || days < 1 || days > 14) {
    throw new Error("rotating_paper_days_invalid");
  }
  const endMs = Date.parse(endDate + "T00:00:00.000Z");
  return Array.from({length: days}, (_, index) =>
    new Date(endMs - (days - index - 1) * 24 * 60 * 60_000).toISOString().slice(0, 10)
  );
}

async function requestJson(fetchImpl, url) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: {accept: "application/json"},
    redirect: "error",
    signal: globalThis.AbortSignal?.timeout
      ? globalThis.AbortSignal.timeout(20_000) : undefined
  });
  if (!response?.ok) return {ok: false, httpStatus: response?.status ?? null, data: null};
  try {
    return {ok: true, httpStatus: response.status, data: await response.json()};
  } catch {
    return {ok: false, httpStatus: response.status, data: null};
  }
}

export async function collectTabdealFapiRotatingHistory({
  date = new Date().toISOString().slice(0, 10),
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
  concurrency = 6
} = {}) {
  if (!validDate(date)) throw new Error("rotating_paper_date_invalid");
  if (typeof baseUrl !== "string" || !/^https:\\/\\//.test(baseUrl)) {
    throw new Error("rotating_paper_base_url_invalid");
  }
  if (typeof fetchImpl !== "function") throw new Error("rotating_paper_fetch_missing");
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 12) {
    throw new Error("rotating_paper_concurrency_invalid");
  }

  const root = baseUrl.replace(/\\/$/, "");
  let batchResult;
  try {
    // The Worker derives this day's point-in-time universe from its stored
    // snapshots. Never filter historical data using today's /markets result.
    const query = new URLSearchParams({date});
    batchResult = await requestJson(fetchImpl, root + "/snapshots-batch?" + query.toString());
  } catch {
    batchResult = {ok: false, httpStatus: null, data: null};
  }

  const batchData = batchResult.data;
  const rawSymbols = Array.isArray(batchData?.symbols) ? batchData.symbols : [];
  const symbols = [...new Set(rawSymbols
    .filter(symbol => typeof symbol === "string" && SYMBOL_PATTERN.test(symbol) &&
      !CORE_SYMBOLS.has(symbol)))]
    .sort();
  const batchSchemaValid = batchResult.ok &&
    batchData?.date === date &&
    Array.isArray(batchData?.symbols) &&
    batchData?.symbolCount === batchData.symbols.length &&
    batchData.symbols.every(symbol => typeof symbol === "string" && SYMBOL_PATTERN.test(symbol)) &&
    isRecord(batchData?.snapshotsBySymbol) &&
    symbols.every(symbol => Array.isArray(batchData.snapshotsBySymbol[symbol]));

  const histories = {};
  const sources = symbols.map(symbol => {
    const rows = batchSchemaValid ? batchData.snapshotsBySymbol[symbol] : null;
    histories[symbol] = Array.isArray(rows) ? rows : [];
    return {
      symbol,
      status: !batchResult.ok ? "batch_http_error" : batchSchemaValid
        ? "read" : "batch_schema_invalid",
      httpStatus: batchResult.httpStatus,
      rowCount: histories[symbol].length
    };
  });

  return {
    date,
    symbols,
    symbolsByAssetUniverse: batchData?.symbolCount ?? null,
    pointInTimeUniverse: batchSchemaValid,
    histories,
    batchEndpoint: {
      path: "/snapshots-batch",
      status: !batchResult.ok ? "http_error" : batchSchemaValid ? "read" : "schema_invalid",
      httpStatus: batchResult.httpStatus,
      snapshotRuns: batchData?.snapshotRuns ?? null,
      listAndReadPasses: batchSchemaValid ? 1 : 0
    },
    sources
  };
}

export async function collectTabdealFapiRotatingHistoryRange({
  date = new Date().toISOString().slice(0, 10),
  days = 7,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch
} = {}) {
  const dates = dateRangeEnding(date, days);
  const daily = [];
  const histories = {};
  const symbolSet = new Set();

  // Read days sequentially to bound concurrent requests and preserve clear
  // per-date completeness diagnostics. No missing rows or candles are filled.
  for (const day of dates) {
    const result = await collectTabdealFapiRotatingHistory({date: day, baseUrl, fetchImpl});
    daily.push({
      date: day,
      status: result.batchEndpoint.status,
      httpStatus: result.batchEndpoint.httpStatus,
      snapshotRuns: result.batchEndpoint.snapshotRuns,
      observedUniverseCount: result.symbolsByAssetUniverse,
      eligibleRotatingUsdtMarkets: result.symbols.length,
      totalSnapshots: Object.values(result.histories).reduce((sum, rows) => sum + rows.length, 0),
      pointInTimeUniverse: result.pointInTimeUniverse
    });
    for (const symbol of result.symbols) {
      symbolSet.add(symbol);
      if (!histories[symbol]) histories[symbol] = [];
      histories[symbol].push(...result.histories[symbol]);
    }
  }

  const symbols = [...symbolSet].sort();
  for (const symbol of symbols) {
    histories[symbol].sort((a, b) =>
      Date.parse(a?.capturedAt ?? a?.captured_at ?? "") -
      Date.parse(b?.capturedAt ?? b?.captured_at ?? "")
    );
  }
  const observedDateCount = daily.filter(item => item.status === "read" &&
    item.pointInTimeUniverse).length;
  return {
    date,
    startDate: dates[0],
    endDate: dates.at(-1),
    daysRequested: days,
    observedDateCount,
    allDatesReadable: observedDateCount === dates.length,
    pointInTimeUniverse: true,
    symbols,
    symbolsByAssetUniverse: daily.reduce((max, item) =>
      Math.max(max, Number(item.observedUniverseCount) || 0), 0),
    histories,
    dailyCoverage: daily,
    batchEndpoint: {
      path: "/snapshots-batch",
      status: observedDateCount === dates.length ? "read" : "partial",
      dailyReads: observedDateCount,
      requestedDays: dates.length,
      snapshotRuns: daily.reduce((sum, item) => sum + (Number(item.snapshotRuns) || 0), 0),
      listAndReadPasses: observedDateCount
    },
    sources: symbols.map(symbol => ({
      symbol,
      status: daily.every(item => item.status === "read") ? "read" : "partial",
      rowCount: histories[symbol].length
    }))
  };
}

export async function runCli({
  args = process.argv.slice(2),
  fetchImpl = globalThis.fetch,
  outputWriter = writeFile,
  directoryCreator = mkdir,
  logger = console,
  clock = () => Date.now()
} = {}) {
  const options = parseArgs(args);
  const gathered = await collectTabdealFapiRotatingHistoryRange({
    date: options.date,
    days: options.days,
    baseUrl: options.baseUrl,
    fetchImpl
  });
  const nowMs = clock();
  const normalized = normalizeTabdealFapiRotatingHistory(gathered.histories, {
    symbols: gathered.symbols,
    nowMs
  });
  const report = runTabdealFapiRotatingPaperResearch(normalized, {generatedAtMs: nowMs});
  report.collection = {
    requestedDate: gathered.date,
    rangeStartDate: gathered.startDate,
    rangeEndDate: gathered.endDate,
    daysRequested: gathered.daysRequested,
    observedDateCount: gathered.observedDateCount,
    allDatesReadable: gathered.allDatesReadable,
    dailyCoverage: gathered.dailyCoverage,
    pointInTimeUniverse: gathered.pointInTimeUniverse,
    baseUrl: options.baseUrl,
    marketUniverseCount: gathered.symbolsByAssetUniverse,
    eligibleRotatingUsdtMarketCount: gathered.symbols.length,
    batchEndpoint: gathered.batchEndpoint,
    endpoints: gathered.sources,
    allSymbolsReadable: gathered.sources.every(row => row.status === "read") &&
      gathered.allDatesReadable,
    rawSnapshotsPersisted: false
  };
  report.policy = {
    ...report.policy,
    feeScheduleVerified: false,
    fundingScheduleVerified: false,
    minimumOrderVerified: false,
    serverSideStopVerified: false
  };

  const outputPath = path.resolve(options.output);
  await directoryCreator(path.dirname(outputPath), {recursive: true});
  await outputWriter(outputPath, JSON.stringify(report, null, 2) + "\\n", "utf8");

  const summary = {
    status: report.status,
    generatedAt: report.generatedAt,
    requestedDate: gathered.date,
    rangeStartDate: gathered.startDate,
    rangeEndDate: gathered.endDate,
    daysRequested: gathered.daysRequested,
    observedDateCount: gathered.observedDateCount,
    allDatesReadable: gathered.allDatesReadable,
    marketUniverseCount: gathered.symbolsByAssetUniverse,
    eligibleRotatingUsdtMarkets: gathered.symbols.length,
    batchEndpoint: gathered.batchEndpoint,
    readableMarkets: gathered.sources.filter(row => row.status === "read").length,
    totalSnapshots: report.dataset.totalSnapshots,
    stale: report.dataset.latestDataStale,
    strategies: report.strategies.map(item => ({
      family: item.family,
      candidates: item.candidateCount,
      completed20m: item.completed20m,
      completed40m: item.completed40m,
      completed60m: item.completed60m,
      completed240m: item.completed240m,
      mean20mBps: item.outcomes20m.meanAfterBookWalkBps,
      median20mBps: item.outcomes20m.medianAfterBookWalkBps,
      trimmedMean20mBps: item.outcomes20m.trimmedMeanAfterBookWalkBps,
      mean60mBps: item.outcomes60m.meanAfterBookWalkBps,
      median60mBps: item.outcomes60m.medianAfterBookWalkBps,
      mean240mBps: item.outcomes240m.meanAfterBookWalkBps,
      median240mBps: item.outcomes240m.medianAfterBookWalkBps
    })),
    liveExecutionAllowed: report.promotionGate.liveExecutionAllowed,
    ordersSubmitted: report.safety.ordersSubmitted,
    outputPath
  };
  logger.log("TABDEAL_FAPI_ROTATING_MARKET_PAPER_RESEARCH");
  logger.log(JSON.stringify(summary, null, 2));
  return {report, summary, outputPath};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch(error => {
    console.error("TABDEAL_FAPI_ROTATING_MARKET_PAPER_RESEARCH_FAILED");
    console.error(String(error?.message || error).slice(0, 180));
    process.exitCode = 1;
  });
}
