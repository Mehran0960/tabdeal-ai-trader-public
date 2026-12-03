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

function parseArgs(args) {
  const read = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : fallback;
  };
  return {
    date: read("--date", new Date().toISOString().slice(0, 10)),
    baseUrl: read("--base-url", process.env.FAPI_BOOK_HISTORY_BASE_URL || DEFAULT_BASE_URL),
    output: read("--output", "artifacts/tabdeal-fapi-rotating-paper/latest.json")
  };
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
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

async function mapWithConcurrency(items, concurrency, callback) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({length: Math.min(concurrency, items.length)}, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await callback(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function collectTabdealFapiRotatingHistory({
  date = new Date().toISOString().slice(0, 10),
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
  concurrency = 6
} = {}) {
  if (!validDate(date)) throw new Error("rotating_paper_date_invalid");
  if (typeof baseUrl !== "string" || !/^https:\/\//.test(baseUrl)) {
    throw new Error("rotating_paper_base_url_invalid");
  }
  if (typeof fetchImpl !== "function") throw new Error("rotating_paper_fetch_missing");
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 12) {
    throw new Error("rotating_paper_concurrency_invalid");
  }

  const root = baseUrl.replace(/\/$/, "");
  const marketResult = await requestJson(fetchImpl, root + "/markets");
  if (!marketResult.ok || !Array.isArray(marketResult.data?.markets)) {
    throw new Error("rotating_paper_market_universe_unavailable");
  }
  const markets = marketResult.data.markets;
  if (markets.length > 300) throw new Error("rotating_paper_market_universe_too_large");
  const symbols = [...new Set(markets
    .filter(row => row?.status === "TRADING" &&
      String(row?.quoteAsset ?? "").toUpperCase() === "USDT" &&
      SYMBOL_PATTERN.test(String(row?.symbol ?? "")) &&
      !CORE_SYMBOLS.has(row.symbol))
    .map(row => row.symbol))].sort();

  if (!symbols.length) throw new Error("rotating_paper_no_eligible_markets");

  const results = await mapWithConcurrency(symbols, concurrency, async symbol => {
    const url = root + "/snapshots?date=" + encodeURIComponent(date) +
      "&symbol=" + encodeURIComponent(symbol);
    try {
      const response = await requestJson(fetchImpl, url);
      if (!response.ok) {
        return {symbol, status: "http_error", httpStatus: response.httpStatus, rows: []};
      }
      const data = response.data;
      if (data?.symbol !== symbol || data?.date !== date || !Array.isArray(data?.snapshots)) {
        return {symbol, status: "schema_invalid", httpStatus: response.httpStatus, rows: []};
      }
      return {symbol, status: "read", httpStatus: response.httpStatus, rows: data.snapshots};
    } catch {
      return {symbol, status: "network_or_json_error", httpStatus: null, rows: []};
    }
  });

  return {
    date,
    symbols,
    symbolsByAssetUniverse: markets.length,
    histories: Object.fromEntries(results.map(row => [row.symbol, row.rows])),
    sources: results.map(({symbol, status, httpStatus, rows}) => ({
      symbol, status, httpStatus, rowCount: rows.length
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
  const gathered = await collectTabdealFapiRotatingHistory({
    date: options.date,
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
    baseUrl: options.baseUrl,
    marketUniverseCount: gathered.symbolsByAssetUniverse,
    eligibleRotatingUsdtMarketCount: gathered.symbols.length,
    endpoints: gathered.sources,
    allSymbolsReadable: gathered.sources.every(row => row.status === "read"),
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
  await outputWriter(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");

  const summary = {
    status: report.status,
    generatedAt: report.generatedAt,
    requestedDate: gathered.date,
    marketUniverseCount: gathered.symbolsByAssetUniverse,
    eligibleRotatingUsdtMarkets: gathered.symbols.length,
    readableMarkets: gathered.sources.filter(row => row.status === "read").length,
    totalSnapshots: report.dataset.totalSnapshots,
    stale: report.dataset.latestDataStale,
    strategies: report.strategies.map(item => ({
      family: item.family,
      candidates: item.candidateCount,
      completed20m: item.completed20m,
      completed40m: item.completed40m,
      mean20mBps: item.outcomes20m.meanAfterBookWalkBps,
      mean40mBps: item.outcomes40m.meanAfterBookWalkBps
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
