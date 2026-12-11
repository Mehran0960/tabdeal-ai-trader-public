import {
  computeTabdealLocalIndicators,
  classifyTabdealIrtBalancedSignal,
  assessTabdealLocalPaperBook,
  calculateLocalPaperMarkout,
  TABDEAL_LOCAL_PAPER_STRATEGY,
  TABDEAL_LOCAL_PAPER_NOTIONAL_USDT,
  TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS,
  TABDEAL_LOCAL_PAPER_LATENCY_BUFFER_BPS
} from "../../src/tabdeal-local-indicators.js";

import {
  createTabdealPaperBotState,
  evaluateTabdealPaperBotTick,
  TABDEAL_PAPER_BOT_POLICY
} from "../../src/tabdeal-paper-bot.js";

import {
  validateTabdealRuntimeWatchlist,
  TABDEAL_DYNAMIC_WATCHLIST_RUNTIME_POLICY
} from "../../src/tabdeal-dynamic-watchlist.js";

import {buildTabdealMvpReadinessReport} from "../../src/tabdeal-mvp-readiness.js";
import {readDualMarketPaperPortfolioSummary} from "../../src/dual-market-paper-portfolio.js";
import {buildTabdealUnifiedPortfolioAuthorityReport} from "../../src/tabdeal-portfolio-authority.js";

import {
  runTabdealDualMarketOpportunityScan,
  readTabdealDualMarketOpportunitySummary
} from "../../src/dual-market-opportunity-runtime.js";

import {
  shouldAggregateTabdealHigherTimeframe,
  runTabdealHigherTimeframeAggregation
} from "../../src/dual-market-timeframe-aggregation.js";

import {
  TABDEAL_IRT_PAPER_PORTFOLIO_POLICY,
  runTabdealIrtPaperPortfolio,
  readTabdealIrtPaperPortfolioSummary
} from "../../src/tabdeal-irt-paper-portfolio.js";

import {
  backfillTabdealLocalFourHourHistory,
  runTabdealLocalFourHourAggregation,
  readTabdealLocalFourHourHistory,
  shouldAggregateTabdealFourHourWindow,
  shouldRunTabdealFourHourBackfill
} from "../../src/tabdeal-local-four-hour-candles.js";

import {assessTabdealMicroCapitalFeasibility} from "../../src/tabdeal-capital-feasibility.js";
import {dispatchTabdealAuxiliaryCollectors} from "../../src/tabdeal-runtime-orchestration.js";
import {fetchTabdealCentralTradingContext} from "../../src/tabdeal-central-intelligence.js";

const KRAKEN_OHLC = "https://api.kraken.com/0/public/OHLC";
const TABDEAL_API = "https://api1.tabdeal.org/r/api/v1";
const SYMBOL = "BTCUSDT";
const INTERVAL = "4h";
const INTERVAL_MS = 4 * 60 * 60 * 1000;
const MAX_CANDLE_AGE_MS = INTERVAL_MS + 15 * 60 * 1000;
const MAX_SPREAD_BPS = 30;
const MIN_DEPTH_25_QUOTE = 1_000;
const MAX_BOOK_FETCH_MS = 8_000;
const RETENTION_DAYS = 30;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function positive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}
function nonNegative(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0;
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}
async function getJson(url, timeoutMs = MAX_BOOK_FETCH_MS, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: {accept: "application/json"},
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error("public_get_http_" + response.status);
  return response.json();
}
function ema(values, period) {
  if (!Array.isArray(values) || values.length < period) return null;
  const alpha = 2 / (period + 1);
  let result = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  for (let i = period; i < values.length; i++) {
    result = alpha * values[i] + (1 - alpha) * result;
  }
  return result;
}
function normalizeKrakenOhlc(payload, nowMs) {
  if (!isRecord(payload) || !Array.isArray(payload.error) || payload.error.length) {
    throw new Error("kraken_ohlc_payload_error");
  }
  if (!isRecord(payload.result)) throw new Error("kraken_ohlc_result_invalid");
  const rows = Object.entries(payload.result)
    .find(([key, value]) => key !== "last" && Array.isArray(value))?.[1];
  if (!Array.isArray(rows)) throw new Error("kraken_xbtusd_ohlc_rows_missing");

  const candles = [];
  let priorOpen = null;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 8) throw new Error("kraken_ohlc_row_invalid");
    const openTimeSeconds = Number(row[0]);
    const candle = {
      openTimeMs: openTimeSeconds * 1000,
      closeTimeMs: (openTimeSeconds * 1000) + INTERVAL_MS - 1,
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[6]),
      tradeCount: Number(row[7])
    };
    if (!Number.isSafeInteger(openTimeSeconds) ||
        !Number.isSafeInteger(candle.openTimeMs) ||
        candle.openTimeMs <= 0 || candle.openTimeMs % INTERVAL_MS !== 0 ||
        ![candle.open, candle.high, candle.low, candle.close].every(positive) ||
        !nonNegative(candle.volume) ||
        !Number.isSafeInteger(candle.tradeCount) || candle.tradeCount < 0 ||
        candle.high < Math.max(candle.open, candle.close, candle.low) ||
        candle.low > Math.min(candle.open, candle.close, candle.high)) {
      throw new Error("kraken_ohlc_candle_invalid");
    }
    if (priorOpen !== null && candle.openTimeMs - priorOpen !== INTERVAL_MS) {
      throw new Error("kraken_4h_history_gap");
    }
    priorOpen = candle.openTimeMs;
    // Kraken always includes the current, uncommitted interval; never use it.
    if (candle.openTimeMs + INTERVAL_MS <= nowMs) candles.push(candle);
  }
  if (candles.length < 60) throw new Error("kraken_4h_history_insufficient");
  const latest = candles.at(-1);
  const latestClosedAtMs = latest.openTimeMs + INTERVAL_MS;
  const age = nowMs - latestClosedAtMs;
  if (age < 0 || age > MAX_CANDLE_AGE_MS) throw new Error("kraken_4h_latest_candle_stale");
  return {candles, age};
}
function marketRules(market) {
  const find = type => Array.isArray(market.filters)
    ? market.filters.find(item => isRecord(item) && item.filterType === type) || null
    : null;
  const lot = find("LOT_SIZE");
  const notional = find("MIN_NOTIONAL") || find("NOTIONAL");
  const price = find("PRICE_FILTER");
  return {
    minQty: lot?.minQty ?? null,
    maxQty: lot?.maxQty ?? null,
    stepSize: lot?.stepSize ?? null,
    minNotional: notional?.minNotional ?? null,
    tickSize: price?.tickSize ?? null,
    baseAssetPrecision: Number.isInteger(market.baseAssetPrecision) ? market.baseAssetPrecision : null,
    quoteAssetPrecision: Number.isInteger(market.quoteAssetPrecision) ? market.quoteAssetPrecision : null
  };
}
function normalizeTabdealMarket(payload) {
  if (!Array.isArray(payload)) throw new Error("tabdeal_exchange_info_invalid");
  const matches = payload.filter(item => isRecord(item) && String(item.symbol || "").toUpperCase() === SYMBOL);
  if (matches.length !== 1) throw new Error("tabdeal_btcusdt_market_missing_or_duplicated");
  const market = matches[0];
  if (String(market.status || "").toUpperCase() !== "TRADING" ||
      String(market.baseAsset || "").toUpperCase() !== "BTC" ||
      String(market.quoteAsset || "").toUpperCase() !== "USDT" ||
      market.isSpotTradingAllowed !== true ||
      !Array.isArray(market.permissions) || !market.permissions.includes("SPOT")) {
    throw new Error("tabdeal_btcusdt_not_active_spot");
  }
  return {symbol: SYMBOL, status: "TRADING", quoteAsset: "USDT", rules: marketRules(market)};
}
function normalizeTabdealBook(depth, nowMs, requestDurationMs) {
  if (!isRecord(depth) || !Array.isArray(depth.bids) || !Array.isArray(depth.asks)) {
    throw new Error("tabdeal_depth_payload_invalid");
  }
  const levels = rows => rows.map(row => {
    if (!Array.isArray(row) || row.length < 2) return null;
    const price = Number(row[0]), quantity = Number(row[1]);
    return positive(price) && positive(quantity) ? [price, quantity] : null;
  }).filter(Boolean);
  const bids = levels(depth.bids).sort((a,b) => b[0] - a[0]);
  const asks = levels(depth.asks).sort((a,b) => a[0] - b[0]);
  if (!bids.length || !asks.length || asks[0][0] <= bids[0][0]) {
    throw new Error("tabdeal_depth_empty_or_crossed");
  }
  const bestBid = bids[0][0], bestAsk = asks[0][0];
  const mid = (bestBid + bestAsk) / 2;
  const spreadBps = (bestAsk - bestBid) / mid * 10_000;
  const bound = 0.0025;
  const bidDepth25Quote = bids.filter(([price]) => price >= mid * (1-bound))
    .reduce((sum, [price, qty]) => sum + price * qty, 0);
  const askDepth25Quote = asks.filter(([price]) => price <= mid * (1+bound))
    .reduce((sum, [price, qty]) => sum + price * qty, 0);
  const depth25Quote = bidDepth25Quote + askDepth25Quote;
  // Require liquidity independently on both sides; aggregate depth can hide an unusable ask or bid book.
  const bidDepthPass = bidDepth25Quote >= MIN_DEPTH_25_QUOTE;
  const askDepthPass = askDepth25Quote >= MIN_DEPTH_25_QUOTE;
  const depthPass = bidDepthPass && askDepthPass;
  return {
    symbol: SYMBOL,
    quoteUnit: "USDT",
    observedAt: new Date(nowMs).toISOString(),
    requestDurationMs,
    bestBid,
    bestAsk,
    spreadBps,
    bidDepth25Quote,
    askDepth25Quote,
    depth25Quote,
    bidDepthPass,
    askDepthPass,
    spreadPass: spreadBps <= MAX_SPREAD_BPS,
    depthPass
  };
}
function errorCode(error, fallback) {
  const message = String(error?.message || "");
  return /^[a-z0-9_]+$/.test(message) ? message : fallback;
}

async function readTabdealSharedMacroContext(env, nowMs = Date.now()) {
  // Read the canonical cross-asset context directly. The FAPI service remains
  // a separate venue-data adapter and is not a cache or authority for macro/news.
  const binding=env?.MACRO_INTELLIGENCE;
  return fetchTabdealCentralTradingContext(binding,{nowMs,timeoutMs:5_000});
}


export function evaluateTabdealMvpShadow({
  krakenOhlc,
  tabdealExchangeInfo,
  tabdealDepth,
  nowMs = Date.now(),
  bookRequestDurationMs = 0
} = {}) {
  const report = {
    schemaVersion: 1,
    reportType: "TABDEAL_BTCUSDT_LEAN_SPOT_SHADOW",
    capturedAt: new Date(nowMs).toISOString(),
    instrument: {symbol: SYMBOL, venue: "TABDEAL", market: "SPOT", quoteAsset: "USDT"},
    signalSource: {provider: "KRAKEN_SPOT", symbol: "XBTUSD", quoteAsset: "USD", interval: INTERVAL,
      contextOnly: true, executableTabdealQuote: false},
    data: {status: "not_ready", candleCount: 0, latestClosedAt: null, latestClosedAgeMs: null},
    trend: {state: "UNKNOWN", ema20: null, ema50: null, latestClose: null},
    localMarket: {status: "not_ready", spreadBps: null, depth25Quote: null, rules: null},
    researchGate: {approvedStrategyExists: false, status: "BLOCKED_NO_RESEARCH_QUALIFIED_STRATEGY"},
    decision: "WAIT",
    executionGate: "BLOCKED_NO_RESEARCH_QUALIFIED_STRATEGY",
    ordersCreated: 0,
    liveTradingEnabled: false,
    sourceHealth: {
      krakenContext: {status: "not_checked", required: false},
      tabdealMarketMetadata: {status: "not_checked", required: true},
      tabdealOrderBook: {status: "not_checked", required: true}
    },
    safety: {publicGetOnly: true, privateCredentialsUsed: false, accountDataRead: false,
      orderSubmissionAttempted: false, exchangeOrdersPlaced: 0, fundsMoved: false}
  };
  let candles;
  try {
    const normalized = normalizeKrakenOhlc(krakenOhlc, nowMs);
    candles = normalized.candles;
    const closes = candles.map(row => row.close);
    report.data = {
      status: "usable",
      candleCount: candles.length,
      latestClosedAt: new Date(candles.at(-1).closeTimeMs + 1).toISOString(),
      latestClosedAgeMs: normalized.age,
      gaps: 0
    };
    report.trend = {
      state: "SIDEWAYS",
      ema20: ema(closes, 20),
      ema50: ema(closes, 50),
      latestClose: closes.at(-1)
    };
    if (report.trend.ema20 > report.trend.ema50 && closes.at(-1) > report.trend.ema20) {
      report.trend.state = "UP_TREND_WATCH";
    } else if (report.trend.ema20 < report.trend.ema50 && closes.at(-1) < report.trend.ema20) {
      report.trend.state = "DOWN_TREND";
    }
  } catch (error) {
    const safeMessage = String(error?.message || "").slice(0, 120);
    report.data = {
      status: "invalid_or_stale",
      errorCode: errorCode(error, "kraken_history_invalid"),
      errorType: String(error?.name || "Error").slice(0, 40),
      errorDetail: /^[A-Za-z0-9 _:-]+$/.test(safeMessage) ? safeMessage : "normalization_failed"
    };
  }
  report.sourceHealth.krakenContext = {
    status: report.data.status === "usable" ? "usable" : "unavailable",
    required: false,
    role: "independent_trend_context_only"
  };
  let market = null, book = null;
  try {
    market = normalizeTabdealMarket(tabdealExchangeInfo);
    report.sourceHealth.tabdealMarketMetadata = {status: "usable", required: true};
  } catch (error) {
    report.sourceHealth.tabdealMarketMetadata = {
      status: tabdealExchangeInfo === null ? "unavailable" : "invalid",
      required: true,
      errorCode: errorCode(error, "tabdeal_market_invalid")
    };
  }
  try {
    book = normalizeTabdealBook(tabdealDepth, nowMs, bookRequestDurationMs);
    report.sourceHealth.tabdealOrderBook = {
      status: book.spreadPass && book.depthPass ? "usable_snapshot" : "liquidity_gate_failed",
      required: true
    };
  } catch (error) {
    report.sourceHealth.tabdealOrderBook = {
      status: tabdealDepth === null ? "unavailable" : "invalid",
      required: true,
      errorCode: errorCode(error, "tabdeal_book_invalid")
    };
  }
  if (market && book) {
    report.localMarket = {
      status: book.spreadPass && book.depthPass ? "usable_snapshot" : "liquidity_gate_failed",
      ...book,
      rules: market.rules
    };
  } else {
    report.localMarket = {
      status: "invalid_or_unavailable",
      errorCode: !market ? report.sourceHealth.tabdealMarketMetadata.errorCode : report.sourceHealth.tabdealOrderBook.errorCode
    };
  }
  // Kraken is optional context; it cannot disable local Tabdeal monitoring.
  // Strategy qualification remains a separate mandatory promotion gate.
  if (!["usable_snapshot"].includes(report.localMarket.status)) {
    report.executionGate = "BLOCKED_TABDEAL_LOCAL_BOOK";
  }
  // A research failure always vetoes execution, even when the current trend looks bullish.
  report.decision = "WAIT";
  report.researchGate.status = "BLOCKED_NO_RESEARCH_QUALIFIED_STRATEGY";
  report.executionGate = report.executionGate.startsWith("BLOCKED_") && report.executionGate !== "BLOCKED_NO_RESEARCH_QUALIFIED_STRATEGY"
    ? report.executionGate : "BLOCKED_NO_RESEARCH_QUALIFIED_STRATEGY";
  return report;
}


export function buildShadowHealth(report, {nowMs = Date.now(), maxAgeMs = 30 * 60 * 1000} = {}) {
  if (!isRecord(report) || typeof report.capturedAt !== "string" ||
      !Number.isSafeInteger(nowMs) || !Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0) {
    return {status: "invalid_report", latestScan: null, ageMs: null, fresh: false};
  }
  const capturedAtMs = Date.parse(report.capturedAt);
  if (!Number.isFinite(capturedAtMs) || capturedAtMs <= 0) {
    return {status: "invalid_report_time", latestScan: null, ageMs: null, fresh: false};
  }
  const ageMs = Math.max(0, nowMs - capturedAtMs);
  const fresh = nowMs >= capturedAtMs && ageMs <= maxAgeMs;
  return {
    status: fresh ? "fresh" : "stale",
    latestScan: report.capturedAt,
    ageMs,
    fresh,
    expectedCadenceMinutes: 15,
    maxAgeMinutes: Math.floor(maxAgeMs / 60_000)
  };
}

async function runScan(env, fetchImpl = fetch, now = () => Date.now()) {
  const startedAt = now();
  let krakenOhlc = null, tabdealExchangeInfo = null, tabdealDepth = null;
  let bookRequestDurationMs = null;
  const sourceErrors = {};
  const requests = [
    getJson(KRAKEN_OHLC + "?pair=XBTUSD&interval=240", 10_000)
      .then(value => { krakenOhlc = value; })
      .catch(error => { sourceErrors.kraken = errorCode(error, "kraken_ohlc_fetch_failed"); }),
    getJson(TABDEAL_API + "/exchangeInfo", 8_000)
      .then(value => { tabdealExchangeInfo = value; })
      .catch(error => { sourceErrors.tabdealExchangeInfo = errorCode(error, "tabdeal_exchange_info_fetch_failed"); })
  ];
  const bookStarted = now();
  requests.push(
    getJson(TABDEAL_API + "/depth?symbol=" + SYMBOL + "&limit=20", 8_000)
      .then(value => { tabdealDepth = value; bookRequestDurationMs = Math.max(0, now() - bookStarted); })
      .catch(error => {
        sourceErrors.tabdealDepth = errorCode(error, "tabdeal_depth_fetch_failed");
        bookRequestDurationMs = Math.max(0, now() - bookStarted);
      })
  );
  await Promise.all(requests);
  const report = evaluateTabdealMvpShadow({
    krakenOhlc, tabdealExchangeInfo, tabdealDepth, nowMs: now(),
    bookRequestDurationMs: bookRequestDurationMs ?? -1
  });
  report.scanDurationMs = Math.max(0, now() - startedAt);
  report.sourceErrors = sourceErrors;
  report.scanId = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO shadow_scans (scan_id,captured_at,source_status,signal_state,execution_gate,report_json) VALUES (?,?,?,?,?,?)"
  ).bind(
    report.scanId, report.capturedAt, report.data.status + "|" + report.localMarket.status,
    report.trend.state, report.executionGate, JSON.stringify(report)
  ).run();
  await env.DB.prepare(
    "DELETE FROM shadow_scans WHERE captured_at < ?"
  ).bind(new Date(now() - RETENTION_DAYS * 86_400_000).toISOString()).run();
  return report;
}


const TRADE_STREAM_SYMBOL = "BTCUSDT";
export const TABDEAL_PAPER_WATCHLIST = Object.freeze(["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "PAXGUSDT", "DOGEUSDT"]);
export const TABDEAL_IRT_PAPER_WATCHLIST = Object.freeze(["BTCIRT", "ETHIRT"]);
export const TABDEAL_IRT_LOCAL_PAPER_STRATEGY = "ema9-21-5m-rsi14-macd-recovery-irt-v2";
export const TABDEAL_IRT_LOCAL_PAPER_NOTIONAL_IRT = 75_000;
export const TABDEAL_IRT_PAPER_MAX_NOTIONAL_MULTIPLE = 1.25;
export const TABDEAL_IRT_PAPER_MAX_NOTIONAL_IRT =
  TABDEAL_IRT_LOCAL_PAPER_NOTIONAL_IRT * TABDEAL_IRT_PAPER_MAX_NOTIONAL_MULTIPLE;
export const TABDEAL_IRT_MIN_SIDE_DEPTH_USDT = 25;
export const TABDEAL_IRT_MIN_SIDE_DEPTH_MULTIPLE = 5;
export const TABDEAL_IRT_MAX_USDTIRT_SPREAD_BPS = 5;

export function shouldRunTabdealIrtPositionManager(stateJson, symbol) {
  const normalizedSymbol = String(symbol ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{2,26}IRT$/.test(normalizedSymbol) || normalizedSymbol === "USDTIRT") return false;
  if (typeof stateJson !== "string" || !stateJson.trim()) return true;
  let state;
  try {
    state = JSON.parse(stateJson);
  } catch {
    return true;
  }
  if (state?.schemaVersion !== 1 ||
      state?.portfolioId !== TABDEAL_IRT_PAPER_PORTFOLIO_POLICY.portfolioId) return true;
  if (state.position == null) return false;
  const positionSymbol = String(state.position.symbol ?? "").trim().toUpperCase();
  // An incomplete position record is uncertain: keep the manager enabled so it
  // can fail closed and surface the integrity issue rather than silently skip it.
  if (!/^[A-Z0-9]{2,26}IRT$/.test(positionSymbol) || positionSymbol === "USDTIRT") return true;
  return positionSymbol === normalizedSymbol;
}

const DYNAMIC_WATCHLIST_REFRESH_MS = 15 * 60_000;
const DYNAMIC_WATCHLIST_STALE_RETRY_MS = 60_000;
const MAX_DYNAMIC_PAPER_SYMBOLS = 2;
const MAX_CONCURRENT_MARKET_POLLS = 6;
const DYNAMIC_WATCHLIST_FETCH_TIMEOUT_MS = 6_000;

function normalizeTabdealPaperSymbols(input) {
  if (!Array.isArray(input)) return [...TABDEAL_PAPER_WATCHLIST];
  const symbols = [];
  for (const value of input) {
    const symbol = String(value ?? "").trim().toUpperCase();
    if (!/^[A-Z0-9]{2,26}USDT$/.test(symbol) || symbols.includes(symbol)) continue;
    symbols.push(symbol);
  }
  return symbols;
}

export function normalizeTabdealSpotCaptureSymbols(input) {
  if (!Array.isArray(input)) return [];
  const symbols = [];
  for (const value of input) {
    const symbol = String(value ?? "").trim().toUpperCase();
    if (!/^[A-Z0-9]{2,26}(?:USDT|IRT)$/.test(symbol) ||
        symbol === "USDTIRT" || symbols.includes(symbol)) continue;
    symbols.push(symbol);
  }
  return symbols;
}

export function getTabdealIrtDepthFloor(usdtIrtBook, minDepthUsdt = TABDEAL_IRT_MIN_SIDE_DEPTH_USDT,
  maxSpreadBps = TABDEAL_IRT_MAX_USDTIRT_SPREAD_BPS) {
  const bid = Number(usdtIrtBook?.bids?.[0]?.[0]);
  const ask = Number(usdtIrtBook?.asks?.[0]?.[0]);
  if (!positive(bid) || !positive(ask) || ask <= bid ||
      !positive(minDepthUsdt) || !Number.isFinite(maxSpreadBps) || maxSpreadBps <= 0) {
    return {usable:false,reason:"usdt_irt_bridge_book_invalid",midPriceIrt:null,spreadBps:null,minSideDepthQuoteIrt:null};
  }
  const midPriceIrt = (bid + ask) / 2;
  const spreadBps = (ask - bid) / midPriceIrt * 10_000;
  if (spreadBps > maxSpreadBps) {
    return {usable:false,reason:"usdt_irt_bridge_spread_gate_failed",midPriceIrt,spreadBps,minSideDepthQuoteIrt:null};
  }
  return {
    usable:true,
    reason:"usdt_irt_bridge_ready",
    midPriceIrt,
    spreadBps,
    minSideDepthQuoteIrt:minDepthUsdt * midPriceIrt
  };
}

export function buildTabdealPaperWatchlist(dynamicSymbols = [], positionSymbol = null) {
  const symbols = [...TABDEAL_PAPER_WATCHLIST];
  const additions = [];
  const position = String(positionSymbol ?? "").trim().toUpperCase();
  // Keep the currently held Paper asset ahead of fresh discovery candidates.
  if (/^[A-Z0-9]{2,26}USDT$/.test(position) && !symbols.includes(position)) {
    additions.push(position);
  }
  for (const symbol of normalizeTabdealPaperSymbols(dynamicSymbols)) {
    if (symbols.includes(symbol) || additions.includes(symbol)) continue;
    additions.push(symbol);
    if (additions.length >= MAX_DYNAMIC_PAPER_SYMBOLS) break;
  }
  return [...symbols, ...additions.slice(0, MAX_DYNAMIC_PAPER_SYMBOLS)];
}

export function chunkTabdealPaperSymbols(symbols, batchSize = MAX_CONCURRENT_MARKET_POLLS) {
  if (!Array.isArray(symbols) || !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 6) {
    throw new Error("tabdeal_paper_symbol_batch_invalid");
  }
  const normalized = normalizeTabdealPaperSymbols(symbols);
  const chunks = [];
  for (let offset = 0; offset < normalized.length; offset += batchSize) {
    chunks.push(normalized.slice(offset, offset + batchSize));
  }
  return chunks;
}

export async function readTabdealDynamicWatchlist(env, {
  nowMs = Date.now(), fetchImpl = fetch, refresh = true
} = {}) {
  let stored = null;
  try {
    stored = await env.DB.prepare(
      "SELECT watchlist_json,generated_at_ms,valid_until_ms,last_attempt_at_ms,last_error_code " +
      "FROM tabdeal_dynamic_watchlist_state WHERE singleton_id=?"
    ).bind("active").first();
  } catch (error) {
    return {
      status: "storage_unavailable", dynamicSymbols: [],
      symbols: [...TABDEAL_PAPER_WATCHLIST], errorCode: errorCode(error, "dynamic_watchlist_state_read_failed")
    };
  }

  let cached = null;
  if (stored?.watchlist_json) {
    try {
      cached = validateTabdealRuntimeWatchlist(JSON.parse(stored.watchlist_json), {nowMs});
    } catch {
      cached = null;
    }
  }
  const cachedFresh = !!cached &&
    Number(stored?.valid_until_ms) > nowMs &&
    cached.validUntilMs > nowMs;
  const lastAttemptAtMs = Number(stored?.last_attempt_at_ms) || 0;
  // A stale-source response can race a successful upstream publication: the
  // Worker may fetch the previous raw-file revision just before the collector
  // pushes the new one. Retry that one error promptly; retain the normal
  // backoff for network, schema, safety and other failures.
  const retryDelayMs = stored?.last_error_code === "tabdeal_dynamic_watchlist_stale_or_invalid_time"
    ? DYNAMIC_WATCHLIST_STALE_RETRY_MS
    : DYNAMIC_WATCHLIST_REFRESH_MS;
  const refreshCoolingDown = lastAttemptAtMs > 0 &&
    nowMs >= lastAttemptAtMs &&
    nowMs - lastAttemptAtMs < retryDelayMs;

  if (!refresh || refreshCoolingDown) {
    return {
      status: cachedFresh
        ? (cached.symbols.length ? "cached_fresh" : "cached_no_candidates")
        : "core_only",
      dynamicSymbols: cachedFresh ? [...cached.symbols] : [],
      symbols: buildTabdealPaperWatchlist(cachedFresh ? cached.symbols : []),
      generatedAtMs: cachedFresh ? cached.generatedAtMs : null,
      validUntilMs: cachedFresh ? cached.validUntilMs : null,
      lastErrorCode: stored?.last_error_code || null
    };
  }

  try {
    const response = await fetchImpl(TABDEAL_DYNAMIC_WATCHLIST_RUNTIME_POLICY.sourceUrl, {
      method: "GET",
      headers: {accept: "application/json"},
      // The publisher is updated by Actions; never serve an older raw GitHub
      // revision from an intermediary cache during a stale-list recovery.
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(DYNAMIC_WATCHLIST_FETCH_TIMEOUT_MS)
    });
    if (!response?.ok) throw new Error("dynamic_watchlist_http_" + (Number(response?.status) || 0));
    const payload = await response.json();
    const validated = validateTabdealRuntimeWatchlist(payload, {nowMs});
    await env.DB.prepare(
      "INSERT INTO tabdeal_dynamic_watchlist_state " +
      "(singleton_id,watchlist_json,generated_at_ms,valid_until_ms,last_attempt_at_ms,last_error_code) " +
      "VALUES (?,?,?,?,?,NULL) ON CONFLICT(singleton_id) DO UPDATE SET " +
      "watchlist_json=excluded.watchlist_json,generated_at_ms=excluded.generated_at_ms," +
      "valid_until_ms=excluded.valid_until_ms,last_attempt_at_ms=excluded.last_attempt_at_ms,last_error_code=NULL"
    ).bind("active", JSON.stringify(payload), validated.generatedAtMs,
      validated.validUntilMs, nowMs).run();
    return {
      status: validated.status === "no_qualifying_dynamic_symbols" ? "refreshed_empty" : "refreshed",
      dynamicSymbols: [...validated.symbols],
      symbols: buildTabdealPaperWatchlist(validated.symbols),
      generatedAtMs: validated.generatedAtMs,
      validUntilMs: validated.validUntilMs,
      lastErrorCode: null
    };
  } catch (error) {
    const code = errorCode(error, "dynamic_watchlist_refresh_failed");
    if (stored) {
      await env.DB.prepare(
        "UPDATE tabdeal_dynamic_watchlist_state SET last_attempt_at_ms=?,last_error_code=? " +
        "WHERE singleton_id=?"
      ).bind(nowMs, code, "active").run().catch(() => {});
    } else {
      await env.DB.prepare(
        "INSERT OR REPLACE INTO tabdeal_dynamic_watchlist_state " +
        "(singleton_id,watchlist_json,generated_at_ms,valid_until_ms,last_attempt_at_ms,last_error_code) " +
        "VALUES (?,?,?,?,?,?)"
      ).bind("active", "{}", 0, 0, nowMs, code).run().catch(() => {});
    }
    return {
      status: cachedFresh ? "cached_refresh_failed" : "core_only",
      dynamicSymbols: cachedFresh ? [...cached.symbols] : [],
      symbols: buildTabdealPaperWatchlist(cachedFresh ? cached.symbols : []),
      generatedAtMs: cachedFresh ? cached.generatedAtMs : null,
      validUntilMs: cachedFresh ? cached.validUntilMs : null,
      lastErrorCode: code
    };
  }
}

export async function readTabdealOperationalWatchlist(env, options = {}) {
  const dynamic = await readTabdealDynamicWatchlist(env, options);
  let positionSymbol = null;
  try {
    const row = await env.DB.prepare(
      "SELECT state_json FROM tabdeal_paper_bot_state WHERE portfolio_id=?"
    ).bind(TABDEAL_PAPER_BOT_POLICY.portfolioId).first();
    const state = parseStoredJson(row?.state_json);
    positionSymbol = state?.position?.symbol ?? null;
  } catch {
    // Preserve the normal watchlist if the optional position lookup is unavailable.
  }
  return {
    ...dynamic,
    positionSymbol: positionSymbol ? String(positionSymbol).toUpperCase() : null,
    symbols: buildTabdealPaperWatchlist(dynamic.dynamicSymbols, positionSymbol)
  };
}
const TRADE_STREAM_LIMIT = 1000;
const TRADE_STREAM_MAX_AGE_MS = 180_000;
const TRADE_STREAM_LEASE_MS = 45_000;
export const TABDEAL_TRADE_STREAM_RETENTION_DAYS = 30;
const TRADE_CANDLE_MS = 60_000;
// Allow only tiny exchange timestamp jitter that cannot move a trade into another minute candle.
const TRADE_TIMESTAMP_ORDER_JITTER_MS = 5;

function tradeId(value) {
  const text = String(value ?? "");
  if (!/^\d{1,30}$/.test(text)) return null;
  try { return BigInt(text) > 0n ? text : null; } catch { return null; }
}
function tradeDecimal(value) {
  const text = String(value ?? "").trim();
  if (!/^\d+(?:\.\d{1,18})?$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) && number > 0 ? text : null;
}
function tradeTimestampMs(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const normalized = numeric < 1_000_000_000_000 ? Math.round(numeric * 1000) : numeric;
  return Number.isSafeInteger(normalized) ? normalized : null;
}
function tradeOrderAnomalySample(payload) {
  if (!Array.isArray(payload)) return [];
  const ordered = payload.map(row => ({
    id: tradeId(row?.id),
    rawTime: String(row?.time ?? ""),
    timeMs: tradeTimestampMs(row?.time)
  })).filter(row => row.id && Number.isSafeInteger(row.timeMs))
    .sort((a, b) => {
      const left = BigInt(a.id), right = BigInt(b.id);
      return left < right ? -1 : left > right ? 1 : 0;
    });
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i].timeMs < ordered[i - 1].timeMs) return [ordered[i - 1], ordered[i]];
  }
  return ordered.slice(0, 3);
}
function tradeDecimalUnits(value) {
  const text = String(value);
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * (10n ** 18n) + BigInt(fraction.padEnd(18, "0"));
}
function formatTradeDecimal(units) {
  const base = 10n ** 18n;
  const whole = units / base;
  const fraction = (units % base).toString().padStart(18, "0").replace(/0+$/, "");
  return fraction ? whole.toString() + "." + fraction : whole.toString();
}
function addTradeDecimals(left, right) {
  return formatTradeDecimal(tradeDecimalUnits(left) + tradeDecimalUnits(right));
}
function multiplyTradeDecimals(left, right) {
  const scale = 10n ** 18n;
  return formatTradeDecimal((tradeDecimalUnits(left) * tradeDecimalUnits(right)) / scale);
}
function compareTradeDecimals(left, right) {
  const a = tradeDecimalUnits(left), b = tradeDecimalUnits(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

export function normalizeTabdealSpotTrades(payload, capturedAtMs = Date.now()) {
  if (!Array.isArray(payload) || payload.length > TRADE_STREAM_LIMIT) {
    throw new Error("tabdeal_trade_payload_invalid");
  }
  const rows = payload.map(row => {
    if (!isRecord(row)) throw new Error("tabdeal_trade_record_invalid");
    const id = tradeId(row.id);
    const price = tradeDecimal(row.price);
    const quantity = tradeDecimal(row.qty);
    const timeMs = tradeTimestampMs(row.time);
    if (!id || !price || !quantity ||
        !Number.isSafeInteger(timeMs) || timeMs <= 0 ||
        typeof row.isBuyerMaker !== "boolean" ||
        timeMs > capturedAtMs + 30_000) {
      throw new Error("tabdeal_trade_fields_invalid");
    }
    // Tabdeal's recent-trades quoteQty is not consistent across the sampled rows.
    // Derive quote volume from execution price × base quantity instead.
    const quoteQuantity = multiplyTradeDecimals(price, quantity);
    return {id, price, quantity, quoteQuantity, timeMs, isBuyerMaker: row.isBuyerMaker};
  }).sort((a, b) => {
    const left = BigInt(a.id), right = BigInt(b.id);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const seen = new Set();
  let previousTimeMs = 0;
  for (const row of rows) {
    if (seen.has(row.id)) throw new Error("tabdeal_trade_duplicate_id");
    seen.add(row.id);
    if (row.timeMs < previousTimeMs) {
      const sameMinute = Math.floor(row.timeMs / TRADE_CANDLE_MS) ===
        Math.floor(previousTimeMs / TRADE_CANDLE_MS);
      const reversalMs = previousTimeMs - row.timeMs;
      if (!sameMinute || reversalMs > TRADE_TIMESTAMP_ORDER_JITTER_MS) {
        throw new Error("tabdeal_trade_id_time_order_invalid");
      }
    }
    // Compare future rows with the maximum timestamp seen, not the immediately
    // preceding row, so several small reversals cannot accumulate into a large one.
    previousTimeMs = Math.max(previousTimeMs, row.timeMs);
  }
  return rows;
}

export function assessTabdealTradePageCoverage(rows, state, limit = TRADE_STREAM_LIMIT) {
  if (!Array.isArray(rows)) throw new Error("tabdeal_trade_rows_invalid");
  if (!state?.last_trade_id) return {status: "baseline_required", newTrades: rows};
  if (!rows.length) return {status: "no_new_trades", newTrades: []};
  const priorId = BigInt(state.last_trade_id);
  const latestId = BigInt(rows.at(-1).id);
  if (latestId < priorId) return {status: "trade_id_rewind", newTrades: []};
  const lastSuccessfulPollAtMs = Number(state.last_successful_poll_at_ms);
  if (rows.length === limit &&
      (BigInt(rows[0].id) > priorId ||
       (Number.isSafeInteger(lastSuccessfulPollAtMs) &&
        rows[0].timeMs >= lastSuccessfulPollAtMs))) {
    return {status: "possible_truncation", newTrades: []};
  }
  const newTrades = rows.filter(row => BigInt(row.id) > priorId);
  const priorTradeTimeMs = Number(state.last_trade_time_ms || 0);
  if (newTrades.some(row => row.timeMs < priorTradeTimeMs)) {
    return {status: "trade_time_reversal", newTrades: []};
  }
  return {status: "complete", newTrades};
}

export function aggregateTabdealTradeCandles(rows, continuityEpoch = 0, symbol = TRADE_STREAM_SYMBOL) {
  if (!Array.isArray(rows)) throw new Error("tabdeal_trade_rows_invalid");
  const sorted = [...rows].sort((a, b) => a.timeMs - b.timeMs ||
    (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0));
  const byMinute = new Map();
  for (const trade of sorted) {
    const minuteOpenMs = Math.floor(trade.timeMs / TRADE_CANDLE_MS) * TRADE_CANDLE_MS;
    let candle = byMinute.get(minuteOpenMs);
    if (!candle) {
      candle = {
        symbol, minute_open_ms: minuteOpenMs,
        open_price: trade.price, high_price: trade.price, low_price: trade.price, close_price: trade.price,
        base_volume: "0", quote_volume: "0", trade_count: 0,
        first_trade_time_ms: trade.timeMs, last_trade_time_ms: trade.timeMs,
        first_trade_id: trade.id, last_trade_id: trade.id,
        continuity_epoch: continuityEpoch, coverage_status: "complete"
      };
      byMinute.set(minuteOpenMs, candle);
    }
    if (compareTradeDecimals(trade.price, candle.high_price) > 0) candle.high_price = trade.price;
    if (compareTradeDecimals(trade.price, candle.low_price) < 0) candle.low_price = trade.price;
    if (trade.timeMs < candle.first_trade_time_ms) {
      candle.open_price = trade.price;
      candle.first_trade_time_ms = trade.timeMs;
      candle.first_trade_id = trade.id;
    }
    if (trade.timeMs > candle.last_trade_time_ms ||
        (trade.timeMs === candle.last_trade_time_ms && BigInt(trade.id) > BigInt(candle.last_trade_id))) {
      candle.close_price = trade.price;
      candle.last_trade_time_ms = trade.timeMs;
      candle.last_trade_id = trade.id;
    }
    candle.base_volume = addTradeDecimals(candle.base_volume, trade.quantity);
    candle.quote_volume = addTradeDecimals(candle.quote_volume, trade.quoteQuantity);
    candle.trade_count++;
  }
  return [...byMinute.values()].sort((a, b) => a.minute_open_ms - b.minute_open_ms);
}


export function buildTabdealRecentTradeCandles(rows, nowMs = Date.now(), windowMinutes = 240, continuityEpoch = 0, symbol = TRADE_STREAM_SYMBOL) {
  if (!Array.isArray(rows) || ![60, 240].includes(windowMinutes)) {
    throw new Error("tabdeal_recent_backfill_input_invalid");
  }
  if (rows.length < 2) return {status: "insufficient_recent_trades", candles: []};
  const sorted = [...rows].sort((a, b) => a.timeMs - b.timeMs ||
    (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0));
  const endMinuteMs = Math.floor(nowMs / TRADE_CANDLE_MS) * TRADE_CANDLE_MS;
  const startMinuteMs = endMinuteMs - windowMinutes * TRADE_CANDLE_MS;
  const earliest = sorted[0];
  const latest = sorted.at(-1);

  // Require an actual pre-window trade to seed carry-forward candles without inventing a price.
  const priorTrade = [...sorted].reverse().find(row => row.timeMs < startMinuteMs);
  if (!priorTrade || earliest.timeMs > startMinuteMs) {
    return {status: "insufficient_window_coverage", candles: []};
  }
  // A stale endpoint response must not be mistaken for a current rolling window.
  // A quiet market is not a stale poll. Retain carry-forward no-trade minutes
  // as long as the newest observed trade is still inside the requested window.
  // Signal eligibility separately enforces a much tighter last-actual-trade age.
  if (latest.timeMs < nowMs - windowMinutes * TRADE_CANDLE_MS) {
    return {status: "stale_recent_trades", candles: []};
  }

  const inWindow = sorted.filter(row => row.timeMs >= startMinuteMs && row.timeMs < endMinuteMs);
  const actual = aggregateTabdealTradeCandles(inWindow, continuityEpoch, symbol);
  const byMinute = new Map(actual.map(candle => [candle.minute_open_ms, candle]));
  const candles = [];
  let carryPrice = priorTrade.price;

  for (let minuteOpenMs = startMinuteMs; minuteOpenMs < endMinuteMs; minuteOpenMs += TRADE_CANDLE_MS) {
    const traded = byMinute.get(minuteOpenMs);
    if (traded) {
      const candle = {...traded, coverage_status: "complete"};
      candles.push(candle);
      carryPrice = candle.close_price;
    } else {
      candles.push({
        symbol,
        minute_open_ms: minuteOpenMs,
        open_price: carryPrice,
        high_price: carryPrice,
        low_price: carryPrice,
        close_price: carryPrice,
        base_volume: "0",
        quote_volume: "0",
        trade_count: 0,
        first_trade_time_ms: 0,
        last_trade_time_ms: 0,
        first_trade_id: "",
        last_trade_id: "",
        continuity_epoch: continuityEpoch,
        coverage_status: "no_trade"
      });
    }
  }

  return {
    status: "complete",
    windowMinutes,
    windowStartMs: startMinuteMs,
    windowEndMs: endMinuteMs,
    pageTradeCount: rows.length,
    windowTradeCount: inWindow.length,
    noTradeMinuteCount: candles.filter(candle => candle.coverage_status === "no_trade").length,
    candles
  };
}

export function getTabdealRecentBackfillWindowOrder(newEpoch, pollGapMs) {
  const gap = Number(pollGapMs);
  const requiresFullWindow = Boolean(newEpoch) || !Number.isFinite(gap) || gap < 0 ||
    gap > 60 * 60_000;
  return requiresFullWindow ? [240, 60] : [60, 240];
}

export async function persistTabdealRecentTradeBackfill(env, rows, capturedAtMs, continuityEpoch, lockToken, state, symbol = TRADE_STREAM_SYMBOL) {
  // The trade poll already maintains candles incrementally. Reconcile only after
  // an epoch reset or a missed-poll gap that could have hidden trades.
  const newEpoch = state.recent_backfill_epoch === null ||
    state.recent_backfill_epoch === undefined ||
    Number(state.recent_backfill_epoch) !== Number(continuityEpoch);
  const lastSuccessfulPollAtMs = Number(state.last_successful_poll_at_ms);
  const pollGapMs = capturedAtMs - lastSuccessfulPollAtMs;
  const recoveryNeeded = !Number.isFinite(lastSuccessfulPollAtMs) ||
    lastSuccessfulPollAtMs <= 0 || pollGapMs < 0 || pollGapMs > 90_000;
  if (!newEpoch && !recoveryNeeded) return 0;

  // A 60-minute recovery window comfortably covers ordinary short poll gaps.
  // New continuity epochs and outages longer than an hour remain 240-minute-first;
  // if the preferred window is incomplete, always fall back to the wider window.
  const [preferredWindowMinutes, fallbackWindowMinutes] =
    getTabdealRecentBackfillWindowOrder(newEpoch, pollGapMs);
  const preferredWindow = buildTabdealRecentTradeCandles(
    rows, capturedAtMs, preferredWindowMinutes, continuityEpoch, symbol
  );
  const backfill = preferredWindow.status === "complete"
    ? preferredWindow
    : buildTabdealRecentTradeCandles(rows, capturedAtMs, fallbackWindowMinutes, continuityEpoch, symbol);
  if (backfill.status !== "complete") return 0;

  const existingRows = await env.DB.prepare(
    "SELECT minute_open_ms,continuity_epoch,coverage_status FROM tabdeal_spot_candles_1m " +
    "WHERE symbol=? AND minute_open_ms>=? AND minute_open_ms<?"
  ).bind(symbol, backfill.windowStartMs, backfill.windowEndMs).all();
  const existingByMinute = new Map((existingRows.results || [])
    .map(row => [Number(row.minute_open_ms), row]));
  const statements = [];

  for (const candle of backfill.candles) {
    const existing = existingByMinute.get(candle.minute_open_ms);
    const existingIsUsable = existing &&
      Number(existing.continuity_epoch) === Number(continuityEpoch) &&
      ["complete", "no_trade"].includes(existing.coverage_status);
    if (!newEpoch && existingIsUsable) continue;

    statements.push(env.DB.prepare(
      "INSERT OR REPLACE INTO tabdeal_spot_candles_1m " +
      "(symbol,minute_open_ms,open_price,high_price,low_price,close_price,base_volume,quote_volume," +
      "trade_count,first_trade_time_ms,last_trade_time_ms,first_trade_id,last_trade_id," +
      "continuity_epoch,coverage_status,is_closed,updated_at_ms) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(
      symbol, candle.minute_open_ms, candle.open_price, candle.high_price,
      candle.low_price, candle.close_price, candle.base_volume, candle.quote_volume,
      candle.trade_count, candle.first_trade_time_ms, candle.last_trade_time_ms,
      candle.first_trade_id, candle.last_trade_id, candle.continuity_epoch,
      candle.coverage_status, 1, capturedAtMs
    ));
  }

  // Keep D1 batches small. The epoch marker is written only after all candle batches succeed,
  // so a partial write is safe to retry on the next one-minute poll.
  for (let i = 0; i < statements.length; i += 80) {
    await env.DB.batch(statements.slice(i, i + 80));
  }
  if (newEpoch) {
    await env.DB.prepare(
      "UPDATE tabdeal_spot_trade_state SET recent_backfill_epoch=?, updated_at_ms=? " +
      "WHERE symbol=? AND lease_token=?"
    ).bind(continuityEpoch, capturedAtMs, symbol, lockToken).run();
    state.recent_backfill_epoch = continuityEpoch;
  }
  return statements.length;
}


export async function fillTabdealNoTradeMinutesSinceLastPoll(env, {
  symbol = TRADE_STREAM_SYMBOL,
  state,
  capturedAtMs = Date.now(),
  continuityEpoch = Number(state?.continuity_epoch || 0),
  latestTradeTimeMs = Number(state?.last_trade_time_ms)
} = {}) {
  const priorPollAtMs = Number(state?.last_successful_poll_at_ms);
  const pollGapMs = capturedAtMs - priorPollAtMs;
  if (!Number.isSafeInteger(priorPollAtMs) || priorPollAtMs <= 0 ||
      !Number.isSafeInteger(capturedAtMs) || capturedAtMs <= priorPollAtMs ||
      pollGapMs > 90_000 || pollGapMs < 0 ||
      !Number.isSafeInteger(continuityEpoch) || continuityEpoch < 0 ||
      !Number.isSafeInteger(latestTradeTimeMs) || latestTradeTimeMs <= 0 ||
      latestTradeTimeMs > capturedAtMs + 5_000) {
    return {status: "skipped", barsAdded: 0, barsClosed: 0};
  }

  // Every successful poll has already persisted all newly observed trade IDs.
  // We may therefore fill only the minute containing the prior successful poll
  // and subsequent completed minutes, never a wider outage/recovery interval.
  const firstMinuteOpenMs = Math.floor(priorPollAtMs / TRADE_CANDLE_MS) * TRADE_CANDLE_MS;
  const lastCompletedMinuteOpenMs =
    Math.floor(capturedAtMs / TRADE_CANDLE_MS) * TRADE_CANDLE_MS - TRADE_CANDLE_MS;
  if (lastCompletedMinuteOpenMs < firstMinuteOpenMs ||
      lastCompletedMinuteOpenMs - firstMinuteOpenMs > 2 * TRADE_CANDLE_MS) {
    return {status: "not_due", barsAdded: 0, barsClosed: 0};
  }

  const previous = await env.DB.prepare(
    "SELECT minute_open_ms,close_price,continuity_epoch,coverage_status,is_closed " +
    "FROM tabdeal_spot_candles_1m WHERE symbol=? AND minute_open_ms=?"
  ).bind(symbol, firstMinuteOpenMs - TRADE_CANDLE_MS).first();
  const previousClose = Number(previous?.close_price);
  if (!previous || Number(previous.minute_open_ms) !== firstMinuteOpenMs - TRADE_CANDLE_MS ||
      Number(previous.continuity_epoch) !== continuityEpoch ||
      !["complete", "no_trade"].includes(previous.coverage_status) ||
      Number(previous.is_closed) !== 1 || !Number.isFinite(previousClose) || previousClose <= 0) {
    return {status: "blocked_no_contiguous_anchor", barsAdded: 0, barsClosed: 0};
  }

  const existingResult = await env.DB.prepare(
    "SELECT minute_open_ms,close_price,continuity_epoch,coverage_status,is_closed " +
    "FROM tabdeal_spot_candles_1m WHERE symbol=? AND minute_open_ms>=? " +
    "AND minute_open_ms<=? ORDER BY minute_open_ms"
  ).bind(symbol, firstMinuteOpenMs, lastCompletedMinuteOpenMs).all();
  const existingByMinute = new Map((existingResult.results || [])
    .map(row => [Number(row.minute_open_ms), row]));
  const statements = [];
  let carriedClose = previousClose;
  let barsAdded = 0;
  let barsClosed = 0;

  for (let minuteOpenMs = firstMinuteOpenMs;
       minuteOpenMs <= lastCompletedMinuteOpenMs;
       minuteOpenMs += TRADE_CANDLE_MS) {
    const existing = existingByMinute.get(minuteOpenMs);
    if (existing) {
      const close = Number(existing.close_price);
      if (Number(existing.continuity_epoch) !== continuityEpoch ||
          !["complete", "no_trade"].includes(existing.coverage_status) ||
          !Number.isFinite(close) || close <= 0) {
        return {status: "blocked_existing_candle_conflict", barsAdded: 0, barsClosed: 0};
      }
      carriedClose = close;
      if (Number(existing.is_closed) !== 1) {
        statements.push(env.DB.prepare(
          "UPDATE tabdeal_spot_candles_1m SET is_closed=1,updated_at_ms=? " +
          "WHERE symbol=? AND minute_open_ms=? AND continuity_epoch=? AND is_closed=0"
        ).bind(capturedAtMs, symbol, minuteOpenMs, continuityEpoch));
        barsClosed++;
      }
      continue;
    }

    statements.push(env.DB.prepare(
      "INSERT OR IGNORE INTO tabdeal_spot_candles_1m " +
      "(symbol,minute_open_ms,open_price,high_price,low_price,close_price,base_volume,quote_volume," +
      "trade_count,first_trade_time_ms,last_trade_time_ms,first_trade_id,last_trade_id," +
      "continuity_epoch,coverage_status,is_closed,updated_at_ms) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(
      symbol, minuteOpenMs, String(carriedClose), String(carriedClose), String(carriedClose),
      String(carriedClose), "0", "0", 0, 0, 0, "", "", continuityEpoch,
      "no_trade", 1, capturedAtMs
    ));
    barsAdded++;
  }

  if (statements.length) await env.DB.batch(statements);
  return {
    status: statements.length ? "reconciled" : "already_contiguous",
    barsAdded,
    barsClosed
  };
}

export function mergeTabdealTradeCandle(existing, incoming) {
  if (!existing) return {...incoming};
  if (Number(existing.continuity_epoch) !== Number(incoming.continuity_epoch) ||
      existing.coverage_status !== "complete") {
    return {...incoming, coverage_status: "partial_after_gap"};
  }
  const merged = {...existing};
  if (Number(incoming.first_trade_time_ms) < Number(existing.first_trade_time_ms)) {
    merged.open_price = incoming.open_price;
    merged.first_trade_time_ms = incoming.first_trade_time_ms;
    merged.first_trade_id = incoming.first_trade_id;
  }
  if (compareTradeDecimals(incoming.high_price, existing.high_price) > 0) merged.high_price = incoming.high_price;
  if (compareTradeDecimals(incoming.low_price, existing.low_price) < 0) merged.low_price = incoming.low_price;
  if (Number(incoming.last_trade_time_ms) > Number(existing.last_trade_time_ms) ||
      (Number(incoming.last_trade_time_ms) === Number(existing.last_trade_time_ms) &&
       BigInt(incoming.last_trade_id) > BigInt(existing.last_trade_id))) {
    merged.close_price = incoming.close_price;
    merged.last_trade_time_ms = incoming.last_trade_time_ms;
    merged.last_trade_id = incoming.last_trade_id;
  }
  merged.base_volume = addTradeDecimals(existing.base_volume, incoming.base_volume);
  merged.quote_volume = addTradeDecimals(existing.quote_volume, incoming.quote_volume);
  merged.trade_count = Number(existing.trade_count) + Number(incoming.trade_count);
  return merged;
}

export function buildTabdealTradeCaptureHealth(state, candleRows, nowMs = Date.now(), symbol = TRADE_STREAM_SYMBOL) {
  if (!state) {
    return {status: "not_started", captureReady: false, fourHourHistoryReady: false,
      consecutiveClosedMinutes: 0, requiredForCaptureReady: 60, requiredForFourHourHistory: 240};
  }
  const lastSuccessfulPollAtMs = Number(state.last_successful_poll_at_ms);
  const lastTradeTimeMs = Number(state.last_trade_time_ms);
  const pollAgeMs = Number.isFinite(lastSuccessfulPollAtMs) ? nowMs - lastSuccessfulPollAtMs : null;
  const latestTradeAgeMs = Number.isFinite(lastTradeTimeMs) ? nowMs - lastTradeTimeMs : null;
  const expectedMinute = Math.floor(nowMs / TRADE_CANDLE_MS) * TRADE_CANDLE_MS - TRADE_CANDLE_MS;
  const rows = [...(Array.isArray(candleRows) ? candleRows : [])]
    .sort((a, b) => Number(b.minute_open_ms) - Number(a.minute_open_ms));
  let consecutiveClosedMinutes = 0;
  let expected = expectedMinute;
  for (const row of rows) {
    if (Number(row.minute_open_ms) !== expected ||
        Number(row.continuity_epoch) !== Number(state.continuity_epoch) ||
        !["complete", "no_trade"].includes(row.coverage_status)) break;
    consecutiveClosedMinutes++;
    expected -= TRADE_CANDLE_MS;
  }
  const statusGood = ["captured", "no_new_trades", "stale_latest_trade"].includes(state.last_poll_status);
  // A quiet market can legitimately have no recent trade; freshness is determined by the successful API poll,
  // while latestTradeAgeMs remains a diagnostic field.
  const sourceFresh = pollAgeMs !== null && pollAgeMs >= 0 && pollAgeMs <= 120_000;
  const captureReady = statusGood && sourceFresh && consecutiveClosedMinutes >= 60;
  return {
    status: captureReady ? "ready_for_extended_paper_validation"
      : sourceFresh ? "collecting_or_history_incomplete" : "stale_or_gap_blocked",
    symbol, lastPollStatus: state.last_poll_status,
    lastSuccessfulPollAt: Number.isFinite(lastSuccessfulPollAtMs) ? new Date(lastSuccessfulPollAtMs).toISOString() : null,
    lastPollAgeMs: pollAgeMs,
    latestTradeAt: Number.isFinite(lastTradeTimeMs) ? new Date(lastTradeTimeMs).toISOString() : null,
    latestTradeAgeMs, gapCount: Number(state.gap_count || 0),
    continuityEpoch: Number(state.continuity_epoch || 0), consecutiveClosedMinutes,
    requiredForCaptureReady: 60, requiredForFourHourHistory: 240,
    captureReady, fourHourHistoryReady: statusGood && sourceFresh && consecutiveClosedMinutes >= 240,
    candleInterval: "1m", recentWindowBackfillSupported: true,
    recentBackfillCompleted: state.recent_backfill_epoch !== null &&
      state.recent_backfill_epoch !== undefined &&
      Number(state.recent_backfill_epoch) === Number(state.continuity_epoch),
    historicalBackfillAvailable: false, liveTradingEnabled: false
  };
}

function nextCompleteTradeMinute(nowMs) {
  return Math.floor(nowMs / TRADE_CANDLE_MS) * TRADE_CANDLE_MS + TRADE_CANDLE_MS;
}

async function saveTradeCaptureState(env, values, lockToken, symbol = TRADE_STREAM_SYMBOL) {
  await env.DB.prepare(
    "UPDATE tabdeal_spot_trade_state SET last_successful_poll_at_ms=?, last_attempt_at_ms=?, last_trade_id=?, last_trade_time_ms=?, " +
    "eligible_from_minute_ms=?, continuity_epoch=?, gap_count=?, last_gap_at_ms=?, " +
    "last_poll_status=?, last_error_code=?, updated_at_ms=? WHERE symbol=? AND lease_token=?"
  ).bind(
    values.last_successful_poll_at_ms, values.last_attempt_at_ms, values.last_trade_id,
    values.last_trade_time_ms, values.eligible_from_minute_ms, values.continuity_epoch,
    values.gap_count, values.last_gap_at_ms, values.last_poll_status, values.last_error_code,
    values.updated_at_ms, symbol, lockToken
  ).run();
}

export async function pollTabdealSpotTrades(env, {
  symbol = TRADE_STREAM_SYMBOL, fetchImpl = fetch, now = () => Date.now(), apiBase = TABDEAL_API,
  allowedSymbols = TABDEAL_PAPER_WATCHLIST
} = {}) {
  symbol = String(symbol).trim().toUpperCase();
  if (!Array.isArray(allowedSymbols) || !normalizeTabdealSpotCaptureSymbols(allowedSymbols).includes(symbol)) {
    return {status: "symbol_not_allowlisted", symbol, ordersPlaced: 0};
  }
  const startedAtMs = now();
  const lockToken = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO tabdeal_spot_trade_state " +
    "(symbol,last_poll_status,continuity_epoch,gap_count,lease_until_ms,updated_at_ms) " +
    "VALUES (?,'uninitialized',0,0,0,?)"
  ).bind(symbol, startedAtMs).run();
  const lock = await env.DB.prepare(
    "UPDATE tabdeal_spot_trade_state SET lease_token=?, lease_until_ms=?, last_attempt_at_ms=?, updated_at_ms=? " +
    "WHERE symbol=? AND lease_until_ms < ?"
  ).bind(lockToken, startedAtMs + TRADE_STREAM_LEASE_MS, startedAtMs, startedAtMs,
    symbol, startedAtMs).run();
  if (Number(lock.meta?.changes || 0) !== 1) {
    return {status: "skipped_lock_held", symbol: symbol, ordersPlaced: 0};
  }
  try {
    const url = new URL(apiBase.replace(/\/+$/, "") + "/trades");
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("limit", String(TRADE_STREAM_LIMIT));
    const response = await fetchImpl(url, {
      method: "GET", headers: {accept: "application/json"}, signal: AbortSignal.timeout(8_000)
    });
    if (!response.ok) throw new Error("tabdeal_trade_http_" + response.status);
    const payload = await response.json();
    let trades;
    try {
      trades = normalizeTabdealSpotTrades(payload, now());
    } catch (error) {
      if (error?.message === "tabdeal_trade_id_time_order_invalid") {
        console.warn("TABDEAL_TRADE_ORDER_ANOMALY", JSON.stringify({
          symbol,
          pageCount: Array.isArray(payload) ? payload.length : null,
          idTimeSample: tradeOrderAnomalySample(payload)
        }));
      }
      throw error;
    }
    const capturedAtMs = now();
    const state = await env.DB.prepare(
      "SELECT * FROM tabdeal_spot_trade_state WHERE symbol=?"
    ).bind(symbol).first();

    if (!trades.length) {
      const values = {
        last_successful_poll_at_ms: capturedAtMs, last_attempt_at_ms: capturedAtMs,
        last_trade_id: state.last_trade_id, last_trade_time_ms: state.last_trade_time_ms,
        eligible_from_minute_ms: state.eligible_from_minute_ms ?? nextCompleteTradeMinute(capturedAtMs),
        continuity_epoch: Number(state.continuity_epoch || 0), gap_count: Number(state.gap_count || 0),
        last_gap_at_ms: state.last_gap_at_ms, last_poll_status: "no_new_trades",
        last_error_code: null, updated_at_ms: capturedAtMs
      };
      await saveTradeCaptureState(env, values, lockToken, symbol);
      const quietBars = await fillTabdealNoTradeMinutesSinceLastPoll(env, {
        symbol, state, capturedAtMs, continuityEpoch: values.continuity_epoch,
        latestTradeTimeMs: Number(state.last_trade_time_ms)
      });
      return {
        status: values.last_poll_status, newTradeCount: 0,
        barsUpdated: quietBars.barsAdded + quietBars.barsClosed,
        noTradeBarsAdded: quietBars.barsAdded, ordersPlaced: 0
      };
    }

    const latest = trades.at(-1);
    if (!state.last_trade_id) {
      const values = {
        last_successful_poll_at_ms: capturedAtMs, last_attempt_at_ms: capturedAtMs,
        last_trade_id: latest.id, last_trade_time_ms: latest.timeMs,
        eligible_from_minute_ms: Math.floor(capturedAtMs / TRADE_CANDLE_MS) * TRADE_CANDLE_MS,
        continuity_epoch: Number(state.continuity_epoch || 0), gap_count: Number(state.gap_count || 0),
        last_gap_at_ms: state.last_gap_at_ms, last_poll_status: "baseline_started",
        last_error_code: null, updated_at_ms: capturedAtMs
      };
      await saveTradeCaptureState(env, values, lockToken, symbol);
      const backfilledBars = await persistTabdealRecentTradeBackfill(
        env, trades, capturedAtMs, values.continuity_epoch, lockToken, state, symbol
      );
      const quietBars = await fillTabdealNoTradeMinutesSinceLastPoll(env, {
        symbol, state, capturedAtMs, continuityEpoch: values.continuity_epoch,
        latestTradeTimeMs: values.last_trade_time_ms
      });
      return {
        status: values.last_poll_status, newTradeCount: 0,
        barsUpdated: backfilledBars + quietBars.barsAdded + quietBars.barsClosed,
        recentBackfillBars: backfilledBars, noTradeBarsAdded: quietBars.barsAdded,
        ordersPlaced: 0
      };
    }

    const coverage = assessTabdealTradePageCoverage(trades, state);
    if (["possible_truncation", "trade_id_rewind", "trade_time_reversal"].includes(coverage.status)) {
      const values = {
        last_successful_poll_at_ms: capturedAtMs, last_attempt_at_ms: capturedAtMs,
        last_trade_id: latest.id, last_trade_time_ms: latest.timeMs,
        eligible_from_minute_ms: nextCompleteTradeMinute(capturedAtMs),
        continuity_epoch: Number(state.continuity_epoch || 0) + 1,
        gap_count: Number(state.gap_count || 0) + 1, last_gap_at_ms: capturedAtMs,
        last_poll_status: coverage.status, last_error_code: null, updated_at_ms: capturedAtMs
      };
      await saveTradeCaptureState(env, values, lockToken, symbol);
      const backfilledBars = await persistTabdealRecentTradeBackfill(
        env, trades, capturedAtMs, values.continuity_epoch, lockToken, state, symbol
      );
      return {status: values.last_poll_status, newTradeCount: 0, barsUpdated: backfilledBars, recentBackfillBars: backfilledBars, ordersPlaced: 0};
    }

    const newTrades = coverage.newTrades;
    if (!newTrades.length) {
      const age = capturedAtMs - latest.timeMs;
      const values = {
        last_successful_poll_at_ms: capturedAtMs, last_attempt_at_ms: capturedAtMs,
        last_trade_id: state.last_trade_id, last_trade_time_ms: state.last_trade_time_ms,
        eligible_from_minute_ms: state.eligible_from_minute_ms,
        continuity_epoch: Number(state.continuity_epoch || 0), gap_count: Number(state.gap_count || 0),
        last_gap_at_ms: state.last_gap_at_ms,
        last_poll_status: age > TRADE_STREAM_MAX_AGE_MS ? "stale_latest_trade" : "no_new_trades",
        last_error_code: null, updated_at_ms: capturedAtMs
      };
      await saveTradeCaptureState(env, values, lockToken, symbol);
      const backfilledBars = await persistTabdealRecentTradeBackfill(
        env, trades, capturedAtMs, values.continuity_epoch, lockToken, state, symbol
      );
      // A successful poll that returns only already-seen trades is still evidence
      // that the feed was reachable. Fill only the bounded quiet minutes since the
      // prior successful poll; the independent last-actual-trade freshness gate
      // remains unchanged and can still block Paper eligibility.
      const quietBars = await fillTabdealNoTradeMinutesSinceLastPoll(env, {
        symbol, state, capturedAtMs, continuityEpoch: values.continuity_epoch,
        latestTradeTimeMs: Number(state.last_trade_time_ms)
      });
      return {
        status: values.last_poll_status, newTradeCount: 0,
        barsUpdated: backfilledBars + quietBars.barsAdded + quietBars.barsClosed,
        recentBackfillBars: backfilledBars,
        noTradeBarsAdded: quietBars.barsAdded,
        noTradeBarsClosed: quietBars.barsClosed,
        ordersPlaced: 0
      };
    }

    const age = capturedAtMs - latest.timeMs;
    // The trade-ID cursor already removes duplicates. Retain every unseen trade, including
    // late-in-minute trades that arrive just after a poll boundary.
    const eligibleFrom = Number(state.eligible_from_minute_ms || 0);
    const eligibleTrades = newTrades;
    const buckets = aggregateTabdealTradeCandles(eligibleTrades, Number(state.continuity_epoch || 0), symbol);
    const statements = [];
    for (const bucket of buckets) {
      const existing = await env.DB.prepare(
        "SELECT * FROM tabdeal_spot_candles_1m WHERE symbol=? AND minute_open_ms=?"
      ).bind(symbol, bucket.minute_open_ms).first();
      const merged = mergeTabdealTradeCandle(existing, bucket);
      const isClosed = bucket.minute_open_ms + TRADE_CANDLE_MS <= capturedAtMs;
      statements.push(env.DB.prepare(
        "INSERT OR REPLACE INTO tabdeal_spot_candles_1m " +
        "(symbol,minute_open_ms,open_price,high_price,low_price,close_price,base_volume,quote_volume," +
        "trade_count,first_trade_time_ms,last_trade_time_ms,first_trade_id,last_trade_id," +
        "continuity_epoch,coverage_status,is_closed,updated_at_ms) " +
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
      ).bind(
        symbol, merged.minute_open_ms, merged.open_price, merged.high_price,
        merged.low_price, merged.close_price, merged.base_volume, merged.quote_volume,
        merged.trade_count, merged.first_trade_time_ms, merged.last_trade_time_ms,
        merged.first_trade_id, merged.last_trade_id, merged.continuity_epoch,
        merged.coverage_status, isClosed ? 1 : 0, capturedAtMs
      ));
    }
    const latestAccepted = newTrades.at(-1);
    const values = {
      last_successful_poll_at_ms: capturedAtMs, last_attempt_at_ms: capturedAtMs,
      last_trade_id: latestAccepted.id, last_trade_time_ms: latestAccepted.timeMs,
      eligible_from_minute_ms: eligibleFrom, continuity_epoch: Number(state.continuity_epoch || 0),
      gap_count: Number(state.gap_count || 0), last_gap_at_ms: state.last_gap_at_ms,
      last_poll_status: age > TRADE_STREAM_MAX_AGE_MS ? "stale_latest_trade" : "captured",
      last_error_code: null, updated_at_ms: capturedAtMs
    };
    statements.push(env.DB.prepare(
      "UPDATE tabdeal_spot_trade_state SET last_successful_poll_at_ms=?, last_attempt_at_ms=?, " +
      "last_trade_id=?, last_trade_time_ms=?, eligible_from_minute_ms=?, continuity_epoch=?, " +
      "gap_count=?, last_gap_at_ms=?, last_poll_status=?, last_error_code=?, updated_at_ms=? " +
      "WHERE symbol=? AND lease_token=?"
    ).bind(
      values.last_successful_poll_at_ms, values.last_attempt_at_ms, values.last_trade_id,
      values.last_trade_time_ms, values.eligible_from_minute_ms, values.continuity_epoch,
      values.gap_count, values.last_gap_at_ms, values.last_poll_status, values.last_error_code,
      values.updated_at_ms, symbol, lockToken
    ));
    await env.DB.batch(statements);
    const backfilledBars = await persistTabdealRecentTradeBackfill(
      env, trades, capturedAtMs, values.continuity_epoch, lockToken, state, symbol
    );
    const quietBars = await fillTabdealNoTradeMinutesSinceLastPoll(env, {
      symbol, state, capturedAtMs, continuityEpoch: values.continuity_epoch,
      latestTradeTimeMs: values.last_trade_time_ms
    });

    if (new Date(capturedAtMs).getUTCHours() === 3 && new Date(capturedAtMs).getUTCMinutes() === 0) {
      await env.DB.prepare(
        "DELETE FROM tabdeal_spot_candles_1m WHERE symbol=? AND minute_open_ms < ?"
      ).bind(symbol, capturedAtMs - TABDEAL_TRADE_STREAM_RETENTION_DAYS * 86_400_000).run();
    }
    return {
      status: values.last_poll_status, newTradeCount: newTrades.length,
      eligibleTradeCount: eligibleTrades.length,
      barsUpdated: buckets.length + backfilledBars + quietBars.barsAdded + quietBars.barsClosed,
      recentBackfillBars: backfilledBars, noTradeBarsAdded: quietBars.barsAdded, ordersPlaced: 0
    };
  } catch (error) {
    const message = String(error?.message || "");
    const code = /^[a-z0-9_]+$/.test(message) ? message : "tabdeal_trade_capture_failed";
    await env.DB.prepare(
      "UPDATE tabdeal_spot_trade_state SET last_attempt_at_ms=?, last_poll_status='fetch_error', " +
      "last_error_code=?, updated_at_ms=? WHERE symbol=? AND lease_token=?"
    ).bind(now(), code, now(), symbol, lockToken).run();
    return {status: "fetch_error", errorCode: code, ordersPlaced: 0};
  } finally {
    // Do not write a second D1 row update just to clear the lease. The 45s
    // lease expires before the next one-minute Cron tick; the next poll safely
    // replaces the token only after expiry. This also keeps failed polls locked
    // against duplicate delivery until the same bounded expiry.
  }
}

async function readTabdealTradeCaptureHealth(env, symbol = TRADE_STREAM_SYMBOL, nowMs = Date.now()) {
  const state = await env.DB.prepare(
    "SELECT * FROM tabdeal_spot_trade_state WHERE symbol=?"
  ).bind(symbol).first();
  const rows = await env.DB.prepare(
    "SELECT minute_open_ms,continuity_epoch,coverage_status,trade_count FROM tabdeal_spot_candles_1m " +
    "WHERE symbol=? AND is_closed=1 ORDER BY minute_open_ms DESC LIMIT 240"
  ).bind(symbol).all();
  return buildTabdealTradeCaptureHealth(state, rows.results || [], nowMs, symbol);
}


export function shouldRunTabdealQuarterHourScan(event, nowMs = Date.now()) {
  const rawScheduledTime = Number(event?.scheduledTime);
  let scheduledAtMs = nowMs;
  if (Number.isSafeInteger(rawScheduledTime) && rawScheduledTime > 0) {
    // Scheduled event telemetry/runtime values may be epoch seconds or milliseconds.
    scheduledAtMs = rawScheduledTime < 1_000_000_000_000
      ? rawScheduledTime * 1000
      : rawScheduledTime;
  }
  return new Date(scheduledAtMs).getUTCMinutes() % 15 === 0;
}

// Keep one-minute trade capture intact, but evaluate local Paper signals and
// the persistent portfolio only every five minutes to avoid redundant D1 reads.
export function shouldRunTabdealPaperBot(event, nowMs = Date.now(), hasOpenPosition = false) {
  if (hasOpenPosition) return true;
  const rawScheduledTime = Number(event?.scheduledTime);
  const scheduledAtMs = Number.isSafeInteger(rawScheduledTime) && rawScheduledTime > 0
    ? (rawScheduledTime < 1_000_000_000_000 ? rawScheduledTime * 1000 : rawScheduledTime)
    : nowMs;
  return new Date(scheduledAtMs).getUTCMinutes() % 5 === 0;
}


const LOCAL_PAPER_MARKOUTS = Object.freeze([
  {minutes: 5, suffix: "5m"},
  {minutes: 15, suffix: "15m"},
  {minutes: 60, suffix: "60m"},
  {minutes: 240, suffix: "4h"},
  {minutes: 720, suffix: "12h"},
  {minutes: 1_440, suffix: "24h"},
  {minutes: 4_320, suffix: "72h"}
]);
// A quiet interval can delay the next real trade. Keep its actual elapsed time
// and distinguish delayed observations from strict target-horizon statistics.
const LOCAL_PAPER_MARKOUT_MAX_DELAY_MS = 15 * 60_000;
// 72h horizon + 15m allowed observation delay + margin for the signal candle
// opening before the actual virtual entry observation.
const LOCAL_PAPER_MARKOUT_PENDING_MAX_AGE_MS = 72 * 60 * 60_000 + 30 * 60_000;

async function findTabdealPaperMarkoutCandle(env, orderedCandles, symbol, targetCloseMs, nowMs,
  allowDatabaseLookup = false) {
  if (!Number.isSafeInteger(targetCloseMs) || targetCloseMs > nowMs) return null;
  const isUsable = candidate => {
    const closeMs = Number(candidate?.minuteOpenMs) + 60_000;
    return closeMs >= targetCloseMs &&
      closeMs <= targetCloseMs + LOCAL_PAPER_MARKOUT_MAX_DELAY_MS &&
      candidate.coverageStatus === "complete" &&
      Number(candidate.tradeCount) >= 1 &&
      positive(candidate.close);
  };
  const inMemory = orderedCandles.find(isUsable);
  if (inMemory) return inMemory;
  if (!allowDatabaseLookup) return null;

  // The live indicator window is intentionally short. Fetch only the 16-minute
  // execution window around a matured long-horizon markout from the indexed
  // local trade-candle table; never read 72 hours of candles on every tick.
  try {
    const result = await env.DB.prepare(
      "SELECT minute_open_ms,close_price,coverage_status,trade_count " +
      "FROM tabdeal_spot_candles_1m WHERE symbol=? AND minute_open_ms>=? AND minute_open_ms<=? " +
      "AND is_closed=1 AND coverage_status='complete' AND trade_count>=1 " +
      "ORDER BY minute_open_ms LIMIT 1"
    ).bind(symbol, Math.max(0, targetCloseMs - 60_000),
      targetCloseMs + LOCAL_PAPER_MARKOUT_MAX_DELAY_MS - 60_000).all();
    const row = result.results?.[0];
    if (!row) return null;
    const candidate = {
      minuteOpenMs: Number(row.minute_open_ms),
      close: Number(row.close_price),
      coverageStatus: String(row.coverage_status),
      tradeCount: Number(row.trade_count)
    };
    return isUsable(candidate) ? candidate : null;
  } catch {
    // A delayed historical lookup must not interrupt live trade capture or
    // prevent the next Paper evaluation. Missing evidence stays unresolved.
    return null;
  }
}

async function readTabdealPendingPaperMarkouts(env, table, symbol, strategyVersion, nowMs) {
  const cutoffShortMs = nowMs - 80 * 60_000;
  const cutoffLongMs = nowMs - LOCAL_PAPER_MARKOUT_PENDING_MAX_AGE_MS;
  const columns =
    "SELECT symbol,strategy_version,candle_open_ms,entry_price,entry_spread_bps,entry_observed_at_ms," +
    (table === "tabdeal_irt_local_paper_signals" ? "reference_notional_irt," : "") +
    "markout_5m_close_price,markout_15m_close_price,markout_60m_close_price," +
    "markout_4h_close_price,markout_12h_close_price,markout_24h_close_price,markout_72h_close_price " +
    "FROM " + table + " WHERE symbol=? AND strategy_version=? AND paper_eligible=1 ";
  // Preserve the original short-horizon queue and its 80-minute bound.
  const shortResult = await env.DB.prepare(
    columns + "AND markout_60m_net_bps_fee10 IS NULL AND candle_open_ms>=? " +
    "ORDER BY candle_open_ms LIMIT 10"
  ).bind(symbol, strategyVersion, cutoffShortMs).all();
  // Older rows stay eligible for 4h..72h markouts after their 60m result is
  // already stored. The partial 72h-pending index bounds this queue separately.
  const longResult = await env.DB.prepare(
    columns + "AND markout_72h_close_price IS NULL AND candle_open_ms<? AND candle_open_ms>=? " +
    "ORDER BY candle_open_ms LIMIT 10"
  ).bind(symbol, strategyVersion, cutoffShortMs, cutoffLongMs).all();
  return [
    ...(longResult.results || []).map(row => ({...row, _longHorizonOnly: true})),
    ...(shortResult.results || []).map(row => ({...row, _longHorizonOnly: false}))
  ];
}

export async function updateTabdealLocalPaperMarkouts(env, candles, nowMs, symbol = TRADE_STREAM_SYMBOL) {
  const pending = await readTabdealPendingPaperMarkouts(
    env, "tabdeal_local_paper_signals", symbol, TABDEAL_LOCAL_PAPER_STRATEGY, nowMs
  );
  const orderedCandles = [...candles].sort((a, b) => a.minuteOpenMs - b.minuteOpenMs);
  const statements = [];
  for (const row of pending) {
    const openMs = Number(row.candle_open_ms);
    const entryObservedAtMs = Number(row.entry_observed_at_ms);
    const entryPrice = Number(row.entry_price);
    const spread = Number(row.entry_spread_bps);
    if (!Number.isSafeInteger(entryObservedAtMs) || entryObservedAtMs <= 0 ||
        !Number.isFinite(entryPrice) || entryPrice <= 0 ||
        !Number.isFinite(spread) || spread < 0) continue;
    for (const horizon of LOCAL_PAPER_MARKOUTS) {
      if (row._longHorizonOnly ? horizon.minutes < 240 : horizon.minutes > 60) continue;
      if (row["markout_" + horizon.suffix + "_close_price"] !== null &&
          row["markout_" + horizon.suffix + "_close_price"] !== undefined) continue;
      const targetCloseMs = entryObservedAtMs + horizon.minutes * 60_000;
      const closeRow = await findTabdealPaperMarkoutCandle(
        env, orderedCandles, row.symbol, targetCloseMs, nowMs, horizon.minutes >= 240
      );
      if (!closeRow) continue;
      const actualElapsedMs = closeRow.minuteOpenMs + 60_000 - entryObservedAtMs;
      const base = calculateLocalPaperMarkout({
        entryPrice, exitClose: closeRow.close, entrySpreadBps: spread,
        feeBpsPerSide: TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS[0]
      });
      const fee20 = calculateLocalPaperMarkout({
        entryPrice, exitClose: closeRow.close, entrySpreadBps: spread,
        feeBpsPerSide: TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS[1]
      });
      const fee40 = calculateLocalPaperMarkout({
        entryPrice, exitClose: closeRow.close, entrySpreadBps: spread,
        feeBpsPerSide: TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS[2]
      });
      const suffix = horizon.suffix;
      statements.push(env.DB.prepare(
        "UPDATE tabdeal_local_paper_signals SET " +
        "markout_" + suffix + "_candle_open_ms=?,markout_" + suffix + "_actual_elapsed_ms=?," +
        "markout_" + suffix + "_close_price=?,markout_" + suffix + "_modeled_exit_price=?," +
        "markout_" + suffix + "_gross_bps=?,markout_" + suffix + "_net_bps_fee10=?," +
        "markout_" + suffix + "_net_bps_fee20=?,markout_" + suffix + "_net_bps_fee40=?," +
        "updated_at_ms=? WHERE symbol=? AND strategy_version=? AND candle_open_ms=? " +
        "AND markout_" + suffix + "_close_price IS NULL"
      ).bind(closeRow.minuteOpenMs, actualElapsedMs, closeRow.close, base.modeledExitPrice,
        base.grossReturnBps, base.netReturnBps, fee20.netReturnBps, fee40.netReturnBps,
        nowMs, row.symbol, row.strategy_version, openMs));
    }
  }
  if (statements.length) await env.DB.batch(statements);
  return {resolvedMarkouts: statements.length};
}

export async function updateTabdealIrtLocalPaperMarkouts(env, candles, nowMs, symbol = TABDEAL_IRT_PAPER_WATCHLIST[0]) {
  const pending = await readTabdealPendingPaperMarkouts(
    env, "tabdeal_irt_local_paper_signals", symbol, TABDEAL_IRT_LOCAL_PAPER_STRATEGY, nowMs
  );
  const orderedCandles = [...candles].sort((a,b)=>a.minuteOpenMs-b.minuteOpenMs);
  const statements=[];
  for(const row of pending){
    const openMs=Number(row.candle_open_ms);
    const entryObservedAtMs=Number(row.entry_observed_at_ms);
    const entryPrice=Number(row.entry_price);
    const spread=Number(row.entry_spread_bps);
    if(!Number.isSafeInteger(entryObservedAtMs)||entryObservedAtMs<=0||
       !positive(entryPrice)||!Number.isFinite(spread)||spread<0)continue;
    for(const horizon of LOCAL_PAPER_MARKOUTS){
      if(row._longHorizonOnly ? horizon.minutes < 240 : horizon.minutes > 60) continue;
      if(row["markout_"+horizon.suffix+"_close_price"]!==null&&
         row["markout_"+horizon.suffix+"_close_price"]!==undefined)continue;
      const targetCloseMs=entryObservedAtMs+horizon.minutes*60_000;
      const closeRow=await findTabdealPaperMarkoutCandle(
        env,orderedCandles,row.symbol,targetCloseMs,nowMs,horizon.minutes>=240
      );
      if(!closeRow)continue;
      const actualElapsedMs=closeRow.minuteOpenMs+60_000-entryObservedAtMs;
      const quoteNotionalIrt=Number(row.reference_notional_irt);
      if(!positive(quoteNotionalIrt))continue;
      const base=calculateLocalPaperMarkout({
        entryPrice,exitClose:closeRow.close,entrySpreadBps:spread,notionalQuote:quoteNotionalIrt,
        feeBpsPerSide:TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS[0]
      });
      const fee20=calculateLocalPaperMarkout({
        entryPrice,exitClose:closeRow.close,entrySpreadBps:spread,notionalQuote:quoteNotionalIrt,
        feeBpsPerSide:TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS[1]
      });
      const fee40=calculateLocalPaperMarkout({
        entryPrice,exitClose:closeRow.close,entrySpreadBps:spread,notionalQuote:quoteNotionalIrt,
        feeBpsPerSide:TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS[2]
      });
      const suffix=horizon.suffix;
      statements.push(env.DB.prepare(
        "UPDATE tabdeal_irt_local_paper_signals SET " +
        "markout_"+suffix+"_candle_open_ms=?,markout_"+suffix+"_actual_elapsed_ms=?,"+
        "markout_"+suffix+"_close_price=?,markout_"+suffix+"_modeled_exit_price=?,"+
        "markout_"+suffix+"_gross_bps=?,markout_"+suffix+"_net_bps_fee10=?,"+
        "markout_"+suffix+"_net_bps_fee20=?,markout_"+suffix+"_net_bps_fee40=?,"+
        "updated_at_ms=? WHERE symbol=? AND strategy_version=? AND candle_open_ms=? "+
        "AND markout_"+suffix+"_close_price IS NULL"
      ).bind(closeRow.minuteOpenMs,actualElapsedMs,closeRow.close,base.modeledExitPrice,
        base.grossReturnBps,base.netReturnBps,fee20.netReturnBps,fee40.netReturnBps,
        nowMs,row.symbol,row.strategy_version,openMs));
    }
  }
  if(statements.length)await env.DB.batch(statements);
  return {resolvedMarkouts:statements.length};
}

function normalizeTabdealIrtPaperMarket(exchangeInfo,symbol){
  const markets=Array.isArray(exchangeInfo)?exchangeInfo:
    isRecord(exchangeInfo)&&Array.isArray(exchangeInfo.symbols)?exchangeInfo.symbols:null;
  if(!markets)return null;
  const matches=markets.filter(row=>isRecord(row)&&String(row.symbol||"").toUpperCase()===symbol);
  if(matches.length!==1)return null;
  const market=matches[0];
  if(market.status!=="TRADING"||
     String(market.baseAsset||"").toUpperCase()+String(market.quoteAsset||"").toUpperCase()!==symbol||
     String(market.quoteAsset||"").toUpperCase()!=="IRT"||
     market.isSpotTradingAllowed!==true||
     !Array.isArray(market.permissions)||!market.permissions.includes("SPOT"))return null;
  const rules=marketRules(market);
  if(!positive(rules.minQty)||!positive(rules.stepSize)||!positive(rules.minNotional)||!positive(rules.tickSize))return null;
  return {market,rules};
}

function floorIrtQuantityToStep(quantity,stepSize){
  if(!positive(quantity)||!positive(stepSize))return null;
  const decimals=Math.min(12,(String(stepSize).split(".")[1]||"").length);
  const units=Math.floor(quantity/stepSize+1e-10);
  const rounded=Number((units*stepSize).toFixed(decimals));
  return positive(rounded)?rounded:null;
}

function ceilIrtPriceToTick(price,tickSize){
  if(!positive(price)||!positive(tickSize))return null;
  const decimals=Math.min(12,(String(tickSize).split(".")[1]||"").length);
  return Number((Math.ceil(price/tickSize-1e-10)*tickSize).toFixed(decimals));
}

/**
 * Size an IRT Paper observation around the owner's 75,000-Toman reference.
 * Quantity/step rounding and exchange minimums may move it slightly, but a
 * symbol is rejected rather than simulating an oversized ticket.
 * This is measurement-only and never constructs or submits a live order.
 */
export function calculateTabdealIrtPaperTicket({
  price,
  referenceNotionalIrt=TABDEAL_IRT_LOCAL_PAPER_NOTIONAL_IRT,
  maxNotionalIrt=referenceNotionalIrt*TABDEAL_IRT_PAPER_MAX_NOTIONAL_MULTIPLE,
  minQty,
  stepSize,
  minNotional
}={}) {
  const values=[price,referenceNotionalIrt,maxNotionalIrt,minQty,stepSize,minNotional].map(Number);
  if(!values.every(positive)||Number(maxNotionalIrt)<Number(referenceNotionalIrt)) {
    return {usable:false,reason:"irt_paper_ticket_rules_invalid"};
  }
  const [p,reference,maximum,minQ,step,minimumNotional]=values;
  const requiredQuantity=Math.max(reference/p,minQ,minimumNotional/p);
  const decimals=Math.min(12,(String(stepSize).split(".")[1]||"").length);
  const units=Math.ceil(requiredQuantity/step-1e-10);
  const quantity=Number((units*step).toFixed(decimals));
  const notionalIrt=p*quantity;
  if(!positive(quantity)||quantity+step*1e-8<minQ||
     notionalIrt+Math.max(1e-7,minimumNotional*1e-10)<minimumNotional) {
    return {usable:false,reason:"irt_paper_ticket_cannot_meet_exchange_minimums"};
  }
  if(notionalIrt>maximum+Math.max(1e-7,maximum*1e-10)) {
    return {
      usable:false,
      reason:"irt_paper_ticket_exceeds_target_size_tolerance",
      requiredNotionalIrt:notionalIrt,
      referenceNotionalIrt:reference,
      maxNotionalIrt:maximum
    };
  }
  return {
    usable:true,
    quantity,
    notionalIrt,
    referenceNotionalIrt:reference,
    maxNotionalIrt:maximum,
    minimumQuantity:minQ,
    minimumNotionalIrt:minimumNotional,
    expandedForExchangeMinimum:notionalIrt>reference+Math.max(1e-7,reference*1e-10)
  };
}

export async function runTabdealLocalIrtPaperCapture(env,{
  nowMs=Date.now(),symbol=TABDEAL_IRT_PAPER_WATCHLIST[0],
  allowedSymbols=TABDEAL_IRT_PAPER_WATCHLIST,fetchImpl=fetch,apiBase=TABDEAL_API
}={}){
  symbol=String(symbol).trim().toUpperCase();
  if(!Array.isArray(allowedSymbols)||!normalizeTabdealSpotCaptureSymbols(allowedSymbols).includes(symbol)||
     !symbol.endsWith("IRT")||symbol==="USDTIRT"){
    return {status:"blocked",reason:"irt_symbol_not_allowlisted",symbol,liveTradingEnabled:false,exchangeOrdersCreated:0};
  }
  const evaluationCandleOpenMs=latestTabdealFiveMinuteEvaluationCandleOpenMs(nowMs);
  if(evaluationCandleOpenMs===null)return {status:"not_ready",reason:"paper_evaluation_clock_invalid",symbol,liveTradingEnabled:false};
  const [state,evaluationCandle]=await Promise.all([
    env.DB.prepare(
      "SELECT last_successful_poll_at_ms,last_trade_time_ms,continuity_epoch,last_poll_status "+
      "FROM tabdeal_spot_trade_state WHERE symbol=?"
    ).bind(symbol).first(),
    env.DB.prepare(
      "SELECT minute_open_ms FROM tabdeal_spot_candles_1m WHERE symbol=? AND minute_open_ms=? AND is_closed=1"
    ).bind(symbol,evaluationCandleOpenMs).first()
  ]);
  if(!state)return {status:"not_ready",reason:"local_trade_state_unavailable",symbol,liveTradingEnabled:false};
  if(!["captured","no_new_trades","stale_latest_trade"].includes(state.last_poll_status)){
    return {status:"blocked",reason:"latest_market_poll_not_usable",symbol,liveTradingEnabled:false};
  }
  if(!evaluationCandle||Number(evaluationCandle.minute_open_ms)!==evaluationCandleOpenMs||
     !isTabdealFiveMinuteEvaluationDue(evaluationCandle.minute_open_ms)){
    return {status:"skipped",reason:"awaiting_five_minute_close",symbol,latestCandleOpenMs:evaluationCandleOpenMs,
      liveTradingEnabled:false,exchangeOrdersCreated:0};
  }
  const evaluationDelayMs=nowMs-(evaluationCandleOpenMs+TRADE_CANDLE_MS);
  if(!Number.isFinite(evaluationDelayMs)||evaluationDelayMs<0||evaluationDelayMs>120_000){
    return {status:"skipped",reason:evaluationDelayMs>120_000?"five_minute_evaluation_candle_too_old":"awaiting_five_minute_close",
      symbol,latestCandleOpenMs:evaluationCandleOpenMs,evaluationDelayMs,liveTradingEnabled:false,exchangeOrdersCreated:0};
  }
  const priorEvaluation=await env.DB.prepare(
    "SELECT candle_open_ms FROM tabdeal_irt_local_paper_signals WHERE symbol=? AND strategy_version=? "+
    "ORDER BY candle_open_ms DESC LIMIT 1"
  ).bind(symbol,TABDEAL_IRT_LOCAL_PAPER_STRATEGY).first();
  if(Number(priorEvaluation?.candle_open_ms)>=evaluationCandleOpenMs){
    return {status:"skipped",reason:"five_minute_candle_already_evaluated",symbol,
      latestCandleOpenMs:evaluationCandleOpenMs,liveTradingEnabled:false,exchangeOrdersCreated:0};
  }
  const result=await env.DB.prepare(
    "SELECT minute_open_ms,open_price,high_price,low_price,close_price,quote_volume,trade_count,"+
    "continuity_epoch,coverage_status,is_closed FROM tabdeal_spot_candles_1m "+
    "WHERE symbol=? AND is_closed=1 AND minute_open_ms<=? ORDER BY minute_open_ms DESC LIMIT 240"
  ).bind(symbol,evaluationCandleOpenMs).all();
  if(!result.results?.length)return {status:"not_ready",reason:"local_candle_history_unavailable",symbol,liveTradingEnabled:false};
  const candles=[...result.results].reverse();
  const pollAgeMs=nowMs-Number(state.last_successful_poll_at_ms);
  const lastTradeAgeMs=nowMs-Number(state.last_trade_time_ms);
  const analysis=computeTabdealLocalIndicators(candles,{nowMs,pollAgeMs,lastTradeAgeMs,expectedBars:240});
  if(!analysis.candles?.length)return {status:analysis.status,reason:analysis.reason,symbol,liveTradingEnabled:false};
  const balancedSignal=classifyTabdealIrtBalancedSignal(analysis);
  const lastCandle=analysis.candles.at(-1);
  await updateTabdealIrtLocalPaperMarkouts(env,analysis.candles,nowMs,symbol);

  let paperEligible=0,entryPrice=null,entrySpreadBps=null,bookJson=null,referenceNotionalIrt=null,entryQuantity=null;
  let decisionReason=balancedSignal.reason;
  if(analysis.status==="ready"&&balancedSignal.signal==="BUY_CANDIDATE"){
    try{
      const [exchangeInfo,bridgeBook,book]=await Promise.all([
        getJson(apiBase+"/exchangeInfo",MAX_BOOK_FETCH_MS,fetchImpl),
        getJson(apiBase+"/depth?symbol=USDTIRT&limit=20",MAX_BOOK_FETCH_MS,fetchImpl),
        getJson(apiBase+"/depth?symbol="+encodeURIComponent(symbol)+"&limit=100",MAX_BOOK_FETCH_MS,fetchImpl)
      ]);
      const marketInfo=normalizeTabdealIrtPaperMarket(exchangeInfo,symbol);
      const bridge=getTabdealIrtDepthFloor(bridgeBook);
      if(!marketInfo){
        decisionReason+="|paper_market_rules_block:irt_market_or_filters_unverified";
      }else if(!bridge.usable){
        decisionReason+="|paper_bridge_block:"+bridge.reason;
      }else{
        // Validate spread first; depth is then scaled to the actual virtual
        // ticket after applying the exchange LOT_SIZE and MIN_NOTIONAL floors.
        const priceGate=assessTabdealLocalPaperBook(book,{
          maxSpreadBps:MAX_SPREAD_BPS,minSideDepthQuote:0
        });
        if(!priceGate.usable){
          bookJson=JSON.stringify({
            ...priceGate,quoteAsset:"IRT",quoteUnit:"TOMAN",usdtIrtMid:bridge.midPriceIrt,
            usdtIrtSpreadBps:bridge.spreadBps,minSideDepthQuoteIrt:bridge.minSideDepthQuoteIrt,
            observedAt:new Date(nowMs).toISOString(),source:"Tabdeal public Spot REST depth",
            sourceTimestampProvided:false
          });
          decisionReason+="|paper_book_block:"+priceGate.reason;
        }else{
          const tickSize=Number(marketInfo.rules.tickSize);
          const proposedPrice=ceilIrtPriceToTick(
            priceGate.ask*(1+TABDEAL_LOCAL_PAPER_LATENCY_BUFFER_BPS/10_000),tickSize
          );
          const ticket=calculateTabdealIrtPaperTicket({
            price:proposedPrice,
            referenceNotionalIrt:TABDEAL_IRT_LOCAL_PAPER_NOTIONAL_IRT,
            minQty:marketInfo.rules.minQty,
            stepSize:marketInfo.rules.stepSize,
            minNotional:marketInfo.rules.minNotional
          });
          if(!positive(proposedPrice)||!ticket.usable){
            bookJson=JSON.stringify({
              ...priceGate,quoteAsset:"IRT",quoteUnit:"TOMAN",usdtIrtMid:bridge.midPriceIrt,
              usdtIrtSpreadBps:bridge.spreadBps,observedAt:new Date(nowMs).toISOString(),
              source:"Tabdeal public Spot REST depth",sourceTimestampProvided:false,
              marketMinimums:{minQty:marketInfo.rules.minQty,stepSize:marketInfo.rules.stepSize,
                minNotional:marketInfo.rules.minNotional},
              ticketSizing:{reason:ticket.reason??null,
                referenceNotionalIrt:TABDEAL_IRT_LOCAL_PAPER_NOTIONAL_IRT,
                maxNotionalIrt:TABDEAL_IRT_PAPER_MAX_NOTIONAL_IRT,
                requiredNotionalIrt:ticket.requiredNotionalIrt??null}
            });
            decisionReason+="|paper_target_size_or_exchange_minimum_block:"+
              String(ticket.reason||"unknown");
          }else{
            const minSideDepthQuoteIrt=Math.max(
              bridge.minSideDepthQuoteIrt,
              ticket.notionalIrt*TABDEAL_IRT_MIN_SIDE_DEPTH_MULTIPLE
            );
            const gate=assessTabdealLocalPaperBook(book,{
              maxSpreadBps:MAX_SPREAD_BPS,minSideDepthQuote:minSideDepthQuoteIrt
            });
            bookJson=JSON.stringify({
              ...gate,quoteAsset:"IRT",quoteUnit:"TOMAN",usdtIrtMid:bridge.midPriceIrt,
              usdtIrtSpreadBps:bridge.spreadBps,minSideDepthQuoteIrt,
              minSideDepthUsdtEquivalent:minSideDepthQuoteIrt/bridge.midPriceIrt,
              virtualTicketNotionalIrt:ticket.notionalIrt,
              virtualTicketExpandedForExchangeMinimum:ticket.expandedForExchangeMinimum,
              marketMinimums:{minQty:ticket.minimumQuantity,stepSize:marketInfo.rules.stepSize,
                minNotional:ticket.minimumNotionalIrt},
              observedAt:new Date(nowMs).toISOString(),source:"Tabdeal public Spot REST depth",
              sourceTimestampProvided:false
            });
            if(!gate.usable){
              decisionReason+="|paper_book_block:"+gate.reason;
            }else{
              const active=await env.DB.prepare(
                "SELECT candle_open_ms FROM tabdeal_irt_local_paper_signals WHERE symbol=? "+
                "AND strategy_version=? AND paper_eligible=1 AND markout_60m_close_price IS NULL "+
                "AND candle_open_ms>=? ORDER BY candle_open_ms DESC LIMIT 1"
              ).bind(symbol,TABDEAL_IRT_LOCAL_PAPER_STRATEGY,
                nowMs-LOCAL_PAPER_MARKOUT_PENDING_MAX_AGE_MS).first();
              if(active?.candle_open_ms!==undefined){
                decisionReason+="|paper_block:prior_60m_observation_pending";
              }else{
                entryPrice=proposedPrice;
                entryQuantity=ticket.quantity;
                referenceNotionalIrt=ticket.notionalIrt;
                entrySpreadBps=gate.spreadBps;
                paperEligible=1;
                decisionReason+=ticket.expandedForExchangeMinimum
                  ?"|forward_irt_paper_entry_recorded_exchange_minimum_adjusted"
                  :"|forward_irt_paper_entry_reference_recorded";
              }
            }
          }
        }
      }
    }catch(error){
      decisionReason+="|paper_market_data_unavailable:"+String(error?.message||error).slice(0,100);
    }
  }
  const quality=analysis.dataQuality||{status:analysis.status,reason:analysis.reason,actualBars:analysis.candles.length};
  await env.DB.prepare(
    "INSERT OR IGNORE INTO tabdeal_irt_local_paper_signals ("+
    "symbol,strategy_version,candle_open_ms,candle_close_ms,continuity_epoch,signal,reason,"+
    "paper_eligible,entry_price,reference_notional_irt,entry_quantity,entry_spread_bps,"+
    "entry_observed_at_ms,indicators_json,quality_json,book_json,created_at_ms,updated_at_ms) "+
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(
    symbol,TABDEAL_IRT_LOCAL_PAPER_STRATEGY,lastCandle.minuteOpenMs,lastCandle.minuteOpenMs+60_000,
    lastCandle.continuityEpoch,analysis.status==="ready"?balancedSignal.signal:"WAIT",
    String(decisionReason||"signal_not_confirmed").slice(0,240),paperEligible,entryPrice,
    referenceNotionalIrt,entryQuantity,entrySpreadBps,paperEligible?nowMs:null,
    JSON.stringify(analysis.indicators||{}),JSON.stringify(quality),bookJson,nowMs,nowMs
  ).run();
  let portfolioUpdate = null;
  if (paperEligible === 1) {
    try {
      portfolioUpdate = await runTabdealIrtPaperPortfolio(env, {
        symbol,
        nowMs,
        allowNewEntries:false,
        candidate: {
          symbol,
          strategyVersion: TABDEAL_IRT_LOCAL_PAPER_STRATEGY,
          entryAtMs: nowMs,
          candleOpenMs: lastCandle.minuteOpenMs,
          continuityEpoch: lastCandle.continuityEpoch,
          entryPrice,
          quantity: entryQuantity,
          atr14: Number(analysis.indicators?.atr14),
          spreadBps: entrySpreadBps
        }
      });
      if (portfolioUpdate.status === "entry_rejected") {
        decisionReason += "|portfolio_reject:" + String(portfolioUpdate.reason || "unknown");
      } else if (portfolioUpdate.entrySuppressed === true) {
        decisionReason += "|legacy_entry_suppressed_shared_dual_market_portfolio";
      }
    } catch (error) {
      portfolioUpdate = {status:"unavailable",reason:errorCode(error,"irt_paper_portfolio_update_failed")};
      decisionReason += "|portfolio_update_failed";
    }
  }
  return {
    symbol,quoteAsset:"IRT",quoteUnit:"TOMAN",
    status:analysis.status,signal:analysis.status==="ready"?balancedSignal.signal:"WAIT",
    reason:decisionReason,indicators:analysis.indicators||null,dataQuality:quality,
    paper:{
      eligibleEntryRecorded:paperEligible===1,
      portfolioEntryOpened:portfolioUpdate?.status==="entry_opened",
      portfolioEntrySuppressed:portfolioUpdate?.entrySuppressed===true,
      virtualNotionalIrt:paperEligible?referenceNotionalIrt:null,
      virtualQuantity:paperEligible?entryQuantity:null,
      feeScenariosBpsPerSide:TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS,
      markoutHorizonsMinutes:[5,15,60],summaryDeferredToReadEndpoint:true,
      portfolioUpdate
    },
    liveTradingEnabled:false,exchangeOrdersCreated:0,fundsMoved:false
  };
}

export async function readTabdealIrtLocalPaperSummary(env,symbol=TABDEAL_IRT_PAPER_WATCHLIST[0]){
  const [latest,stats,targetSizeStats]=await Promise.all([
    env.DB.prepare(
      "SELECT * FROM tabdeal_irt_local_paper_signals WHERE symbol=? AND strategy_version=? "+
      "ORDER BY candle_open_ms DESC LIMIT 1"
    ).bind(symbol,TABDEAL_IRT_LOCAL_PAPER_STRATEGY).first(),
    env.DB.prepare(
      "SELECT COUNT(*) AS evaluation_count,"+
      "SUM(CASE WHEN signal='BUY_CANDIDATE' THEN 1 ELSE 0 END) AS buy_candidate_count,"+
      "SUM(CASE WHEN paper_eligible=1 THEN 1 ELSE 0 END) AS paper_entry_count,"+
      "SUM(CASE WHEN markout_60m_net_bps_fee40 IS NOT NULL THEN 1 ELSE 0 END) AS completed_60m_count,"+
      "AVG(CASE WHEN markout_60m_actual_elapsed_ms<=3780000 THEN markout_60m_net_bps_fee40 END) AS avg_60m_net_bps_fee40,"+
      "SUM(CASE WHEN markout_60m_actual_elapsed_ms<=3780000 AND markout_60m_net_bps_fee40>0 THEN 1 ELSE 0 END) AS wins_60m_fee40 "+
      "FROM tabdeal_irt_local_paper_signals WHERE symbol=? AND strategy_version=?"
    ).bind(symbol,TABDEAL_IRT_LOCAL_PAPER_STRATEGY).first(),
    env.DB.prepare(
      "SELECT COUNT(*) AS target_size_paper_entry_count,"+
      "SUM(CASE WHEN markout_60m_net_bps_fee40 IS NOT NULL THEN 1 ELSE 0 END) AS target_size_completed_60m_count,"+
      "AVG(CASE WHEN markout_60m_actual_elapsed_ms<=3780000 THEN markout_60m_net_bps_fee40 END) AS target_size_avg_60m_net_bps_fee40,"+
      "SUM(CASE WHEN markout_60m_actual_elapsed_ms<=3780000 AND markout_60m_net_bps_fee40>0 THEN 1 ELSE 0 END) AS target_size_wins_60m_fee40 "+
      "FROM tabdeal_irt_local_paper_signals WHERE symbol=? AND strategy_version=? "+
      "AND paper_eligible=1 AND reference_notional_irt<=?"
    ).bind(symbol,TABDEAL_IRT_LOCAL_PAPER_STRATEGY,TABDEAL_IRT_PAPER_MAX_NOTIONAL_IRT).first()
  ]);
  const parse=value=>{try{return value?JSON.parse(value):null;}catch{return null;}};
  return {
    provider:"TABDEAL",market:"SPOT",symbol,quoteAsset:"IRT",quoteUnit:"TOMAN",
    strategyVersion:TABDEAL_IRT_LOCAL_PAPER_STRATEGY,
    latest:latest?{
      candleCloseAt:new Date(Number(latest.candle_close_ms)).toISOString(),
      signal:latest.signal,reason:latest.reason,paperEligible:Number(latest.paper_eligible)===1,
      entryPrice:latest.entry_price===null?null:Number(latest.entry_price),
      referenceNotionalIrt:latest.reference_notional_irt===null?null:Number(latest.reference_notional_irt),
      entryQuantity:latest.entry_quantity===null?null:Number(latest.entry_quantity),
      indicators:parse(latest.indicators_json),dataQuality:parse(latest.quality_json),book:parse(latest.book_json),
      entryObservedAt:latest.entry_observed_at_ms?new Date(Number(latest.entry_observed_at_ms)).toISOString():null,
      markouts:{
        fiveMinuteNetBpsFee40:latest.markout_5m_net_bps_fee40,
        fifteenMinuteNetBpsFee40:latest.markout_15m_net_bps_fee40,
        sixtyMinuteNetBpsFee40:latest.markout_60m_net_bps_fee40,
        sixtyMinuteActualElapsedMs:latest.markout_60m_actual_elapsed_ms
      }
    }:null,
    performance:stats||{},
    performanceAtTargetSize:targetSizeStats||{},
    referenceNotionalIrt:TABDEAL_IRT_LOCAL_PAPER_NOTIONAL_IRT,
    maximumTargetNotionalIrt:TABDEAL_IRT_PAPER_MAX_NOTIONAL_IRT,
    feeScenariosBpsPerSide:TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS,
    execution:{paperOnly:true,liveTradingEnabled:false,accountApiUsed:false,exchangeOrdersCreated:0,fundsMoved:false}
  };
}

export function isTabdealFiveMinuteEvaluationDue(latestClosedMinuteOpenMs) {
  const minuteOpenMs = Number(latestClosedMinuteOpenMs);
  return Number.isSafeInteger(minuteOpenMs) && minuteOpenMs > 0 &&
    (minuteOpenMs + TRADE_CANDLE_MS) % (5 * TRADE_CANDLE_MS) === 0;
}

export function latestTabdealFiveMinuteEvaluationCandleOpenMs(nowMs = Date.now()) {
  const timestamp = Number(nowMs);
  if (!Number.isSafeInteger(timestamp) || timestamp <= TRADE_CANDLE_MS) return null;
  const boundaryMs = Math.floor(timestamp / (5 * TRADE_CANDLE_MS)) * (5 * TRADE_CANDLE_MS);
  const candleOpenMs = boundaryMs - TRADE_CANDLE_MS;
  return Number.isSafeInteger(candleOpenMs) && candleOpenMs > 0 ? candleOpenMs : null;
}

export async function runTabdealLocalPaperCapture(env, {
  nowMs = Date.now(), symbol = TRADE_STREAM_SYMBOL, allowedSymbols = TABDEAL_PAPER_WATCHLIST
} = {}) {
  symbol = String(symbol).trim().toUpperCase();
  if (!Array.isArray(allowedSymbols) || !normalizeTabdealPaperSymbols(allowedSymbols).includes(symbol)) {
    return {status: "blocked", reason: "symbol_not_allowlisted", symbol, liveTradingEnabled: false};
  }
  const evaluationCandleOpenMs = latestTabdealFiveMinuteEvaluationCandleOpenMs(nowMs);
  if (evaluationCandleOpenMs === null) {
    return {status:"not_ready",reason:"paper_evaluation_clock_invalid",symbol,liveTradingEnabled:false};
  }
  const [state, evaluationCandle] = await Promise.all([
    env.DB.prepare(
      "SELECT last_successful_poll_at_ms,last_trade_time_ms,continuity_epoch,last_poll_status " +
      "FROM tabdeal_spot_trade_state WHERE symbol=?"
    ).bind(symbol).first(),
    env.DB.prepare(
      "SELECT minute_open_ms FROM tabdeal_spot_candles_1m " +
      "WHERE symbol=? AND minute_open_ms=? AND is_closed=1"
    ).bind(symbol, evaluationCandleOpenMs).first()
  ]);
  if (!state) {
    return {status:"not_ready",reason:"local_trade_state_unavailable",symbol,liveTradingEnabled:false};
  }
  if (!["captured", "no_new_trades", "stale_latest_trade"].includes(state.last_poll_status)) {
    return {status:"blocked",reason:"latest_market_poll_not_usable",symbol,liveTradingEnabled:false};
  }
  if (!evaluationCandle || Number(evaluationCandle.minute_open_ms) !== evaluationCandleOpenMs ||
      !isTabdealFiveMinuteEvaluationDue(evaluationCandle.minute_open_ms)) {
    return {
      status:"skipped",reason:"awaiting_five_minute_close",symbol,
      latestCandleOpenMs:evaluationCandleOpenMs,
      liveTradingEnabled:false,exchangeOrdersCreated:0
    };
  }
  const evaluationDelayMs = nowMs - (evaluationCandleOpenMs + TRADE_CANDLE_MS);
  if (!Number.isFinite(evaluationDelayMs) || evaluationDelayMs < 0) {
    return {
      status:"skipped",reason:"awaiting_five_minute_close",symbol,
      latestCandleOpenMs:evaluationCandleOpenMs,
      liveTradingEnabled:false,exchangeOrdersCreated:0
    };
  }
  if (evaluationDelayMs > 120_000) {
    return {
      status:"skipped",reason:"five_minute_evaluation_candle_too_old",symbol,
      latestCandleOpenMs:evaluationCandleOpenMs,evaluationDelayMs,
      liveTradingEnabled:false,exchangeOrdersCreated:0
    };
  }
  const priorEvaluation = await env.DB.prepare(
    "SELECT candle_open_ms FROM tabdeal_local_paper_signals WHERE symbol=? AND strategy_version=? " +
    "ORDER BY candle_open_ms DESC LIMIT 1"
  ).bind(symbol, TABDEAL_LOCAL_PAPER_STRATEGY).first();
  if (Number(priorEvaluation?.candle_open_ms) >= evaluationCandleOpenMs) {
    return {
      status:"skipped",reason:"five_minute_candle_already_evaluated",symbol,
      latestCandleOpenMs:evaluationCandleOpenMs,
      liveTradingEnabled:false,exchangeOrdersCreated:0
    };
  }
  const result = await env.DB.prepare(
    "SELECT minute_open_ms,open_price,high_price,low_price,close_price,quote_volume," +
    "trade_count,continuity_epoch,coverage_status,is_closed " +
    "FROM tabdeal_spot_candles_1m WHERE symbol=? AND is_closed=1 AND minute_open_ms<=? " +
    "ORDER BY minute_open_ms DESC LIMIT 240"
  ).bind(symbol, evaluationCandleOpenMs).all();
  if (!result.results?.length) {
    return {status: "not_ready", reason: "local_candle_history_unavailable", symbol, liveTradingEnabled: false};
  }
  const candles = [...result.results].reverse();
  const pollAgeMs = nowMs - Number(state.last_successful_poll_at_ms);
  const lastTradeAgeMs = nowMs - Number(state.last_trade_time_ms);
  const analysis = computeTabdealLocalIndicators(candles, {
    nowMs, pollAgeMs, lastTradeAgeMs, expectedBars: 240
  });
  if (!analysis.candles?.length) {
    return {status: analysis.status, reason: analysis.reason, liveTradingEnabled: false};
  }

  const lastCandle = analysis.candles.at(-1);
  await updateTabdealLocalPaperMarkouts(env, analysis.candles, nowMs, symbol);

  let paperEligible = 0;
  let entryPrice = null;
  let entrySpreadBps = null;
  let bookJson = null;
  let decisionReason = analysis.reason;

  if (analysis.status === "ready" && analysis.signal === "BUY_CANDIDATE") {
    try {
      const book = await getJson(TABDEAL_API + "/depth?symbol=" +
        encodeURIComponent(symbol) + "&limit=100");
      const gate = assessTabdealLocalPaperBook(book);
      bookJson = JSON.stringify({
        ...gate, observedAt: new Date(nowMs).toISOString(),
        source: "Tabdeal public Spot REST depth", sourceTimestampProvided: false
      });
      if (!gate.usable) {
        decisionReason += "|paper_book_block:" + gate.reason;
      } else {
        const active = await env.DB.prepare(
          "SELECT candle_open_ms FROM tabdeal_local_paper_signals WHERE symbol=? " +
          "AND strategy_version=? AND paper_eligible=1 AND markout_60m_close_price IS NULL " +
          "AND candle_open_ms>=? ORDER BY candle_open_ms DESC LIMIT 1"
        ).bind(symbol, TABDEAL_LOCAL_PAPER_STRATEGY,
          nowMs - LOCAL_PAPER_MARKOUT_PENDING_MAX_AGE_MS).first();
        if (active?.candle_open_ms !== undefined) {
          decisionReason += "|paper_block:prior_60m_observation_pending";
        } else {
          entryPrice = gate.ask * (1 + TABDEAL_LOCAL_PAPER_LATENCY_BUFFER_BPS / 10_000);
          entrySpreadBps = gate.spreadBps;
          paperEligible = 1;
          decisionReason += "|forward_paper_entry_reference_recorded";
        }
      }
    } catch (error) {
      decisionReason += "|paper_book_unavailable:" +
        String(error?.message || error).slice(0, 100);
    }
  }

  const quality = analysis.dataQuality || {
    status: analysis.status, reason: analysis.reason,
    actualBars: analysis.candles.length
  };
  await env.DB.prepare(
    "INSERT OR IGNORE INTO tabdeal_local_paper_signals (" +
    "symbol,strategy_version,candle_open_ms,candle_close_ms,continuity_epoch,signal,reason," +
    "paper_eligible,entry_price,reference_notional_usdt,entry_quantity,entry_spread_bps," +
    "entry_observed_at_ms,indicators_json,quality_json,book_json,created_at_ms,updated_at_ms) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(
    symbol, TABDEAL_LOCAL_PAPER_STRATEGY, lastCandle.minuteOpenMs,
    lastCandle.minuteOpenMs + 60_000, lastCandle.continuityEpoch,
    analysis.status === "ready" ? analysis.signal : "WAIT",
    String(decisionReason || "signal_not_confirmed").slice(0, 240),
    paperEligible, entryPrice, paperEligible ? TABDEAL_LOCAL_PAPER_NOTIONAL_USDT : null,
    paperEligible ? TABDEAL_LOCAL_PAPER_NOTIONAL_USDT / entryPrice : null,
    entrySpreadBps, paperEligible ? nowMs : null,
    JSON.stringify(analysis.indicators || {}),
    JSON.stringify(quality), bookJson, nowMs, nowMs
  ).run();

  return {
    symbol,
    status: analysis.status,
    signal: analysis.status === "ready" ? analysis.signal : "WAIT",
    reason: decisionReason,
    indicators: analysis.indicators || null,
    dataQuality: quality,
    paper: {
      eligibleEntryRecorded: paperEligible === 1,
      virtualNotionalUsdt: paperEligible ? TABDEAL_LOCAL_PAPER_NOTIONAL_USDT : null,
      feeScenariosBpsPerSide: TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS,
      markoutHorizonsMinutes: [5, 15, 60],
      summary: null,
      summaryDeferredToReadEndpoint: true
    },
    liveTradingEnabled: false,
    exchangeOrdersCreated: 0
  };
}



function parseStoredJson(value) {
  try {
    const parsed = JSON.parse(String(value ?? ""));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizePaperBotMarket(exchangeInfo, symbol) {
  const markets = Array.isArray(exchangeInfo) ? exchangeInfo
    : isRecord(exchangeInfo) && Array.isArray(exchangeInfo.symbols) ? exchangeInfo.symbols
    : null;
  if (!markets) return null;
  const matches = markets.filter(row => isRecord(row) &&
    String(row.symbol || "").toUpperCase() === symbol);
  if (matches.length !== 1) return null;
  const market = matches[0];
  if (market.status !== "TRADING" ||
      String(market.baseAsset || "").toUpperCase() + String(market.quoteAsset || "").toUpperCase() !== symbol ||
      String(market.quoteAsset || "").toUpperCase() !== "USDT" ||
      market.isSpotTradingAllowed !== true ||
      !Array.isArray(market.permissions) || !market.permissions.includes("SPOT")) return null;
  return market;
}

async function readLatestPaperBotSignal(env, symbol) {
  return env.DB.prepare(
    "SELECT s.symbol,s.signal,s.reason,s.candle_open_ms,s.indicators_json,s.quality_json," +
    "c.open_price,c.high_price,c.low_price,c.close_price,c.is_closed " +
    "FROM tabdeal_local_paper_signals s " +
    "JOIN tabdeal_spot_candles_1m c ON c.symbol=s.symbol AND c.minute_open_ms=s.candle_open_ms " +
    "WHERE s.symbol=? AND s.strategy_version=? " +
    "ORDER BY s.candle_open_ms DESC LIMIT 1"
  ).bind(symbol, TABDEAL_LOCAL_PAPER_STRATEGY).first();
}

export async function runTabdealPaperBot(env, {
  nowMs = Date.now(), fetchImpl = fetch, symbols = TABDEAL_PAPER_WATCHLIST,
  allowNewEntries = true
} = {}) {
  const requestedSymbols = normalizeTabdealPaperSymbols(symbols);
  const portfolioId = TABDEAL_PAPER_BOT_POLICY.portfolioId;
  const lockToken = crypto.randomUUID();
  const initialState = createTabdealPaperBotState({nowMs});
  await env.DB.prepare(
    "INSERT OR IGNORE INTO tabdeal_paper_bot_state " +
    "(portfolio_id,state_json,lease_token,lease_until_ms,updated_at_ms) VALUES (?,?,NULL,0,?)"
  ).bind(portfolioId, JSON.stringify(initialState), nowMs).run();

  const lease = await env.DB.prepare(
    "UPDATE tabdeal_paper_bot_state SET lease_token=?,lease_until_ms=?,updated_at_ms=? " +
    "WHERE portfolio_id=? AND lease_until_ms<?"
  ).bind(lockToken, nowMs + 45_000, nowMs, portfolioId, nowMs).run();
  if (Number(lease.meta?.changes || 0) !== 1) {
    return {status:"skipped_lock_held",action:"WAIT",portfolioId,events:0,
      liveTradingEnabled:false,exchangeOrdersCreated:0,fundsMoved:false};
  }

  let stateCommitted = false;
  try {
    const stored = await env.DB.prepare(
      "SELECT state_json FROM tabdeal_paper_bot_state WHERE portfolio_id=? AND lease_token=?"
    ).bind(portfolioId, lockToken).first();
    const state = parseStoredJson(stored?.state_json);
    if (!state || state.portfolioId !== portfolioId) {
      throw new Error("paper_bot_persisted_state_invalid");
    }

    // In monitor-only mode, fetch data only for an existing legacy position.
    // Do not scan candidate symbols or consume public API quota for retired entries.
    const scanSymbols = [...new Set([
      ...(allowNewEntries === true ? requestedSymbols : []),
      ...(state.position?.symbol ? [String(state.position.symbol).toUpperCase()] : [])
    ])].filter(symbol => /^[A-Z0-9]{2,26}USDT$/.test(symbol));
    const latestRows = await Promise.all(
      scanSymbols.map(symbol => readLatestPaperBotSignal(env, symbol))
    );
    const bySymbol = new Map(latestRows.filter(Boolean).map(row => [String(row.symbol).toUpperCase(), row]));
    const needed = new Set();
    if (state.position?.symbol) needed.add(String(state.position.symbol).toUpperCase());
    for (const row of latestRows) {
      if (row && row.signal === "BUY_CANDIDATE") needed.add(String(row.symbol).toUpperCase());
    }

    let exchangeInfo = null;
    if (needed.size) {
      exchangeInfo = await getJson(TABDEAL_API + "/exchangeInfo", 8_000, fetchImpl);
    }

    const signals = [];
    const sourceErrors = {};
    for (const symbol of needed) {
      const row = bySymbol.get(symbol);
      if (!row) {
        sourceErrors[symbol] = "paper_bot_latest_signal_missing";
        continue;
      }
      const market = normalizePaperBotMarket(exchangeInfo, symbol);
      if (!market) {
        sourceErrors[symbol] = "paper_bot_market_not_active_usdt_spot";
        continue;
      }
      let book = null;
      let bookObservedAtMs = 0;
      try {
        book = await getJson(TABDEAL_API + "/depth?symbol=" +
          encodeURIComponent(symbol) + "&limit=100", 8_000, fetchImpl);
        bookObservedAtMs = Date.now();
      } catch (error) {
        sourceErrors[symbol] = errorCode(error, "paper_bot_local_book_unavailable");
      }
      const quality = parseStoredJson(row.quality_json);
      const indicators = parseStoredJson(row.indicators_json);
      if (!quality || !indicators) {
        sourceErrors[symbol] = "paper_bot_signal_payload_invalid";
        continue;
      }
      signals.push({
        symbol,
        signal: String(row.signal || "WAIT"),
        reason: String(row.reason || ""),
        candle: {
          minuteOpenMs: Number(row.candle_open_ms),
          open: Number(row.open_price),
          high: Number(row.high_price),
          low: Number(row.low_price),
          close: Number(row.close_price),
          isClosed: Number(row.is_closed) === 1
        },
        analysis: {
          status: quality.status === "usable" ? "ready" : "blocked",
          signal: String(row.signal || "WAIT"),
          dataQuality: quality,
          indicators
        },
        book,
        bookObservedAtMs,
        marketRules: marketRules(market)
      });
    }

    const evaluatedAtMs = Date.now();
    const result = evaluateTabdealPaperBotTick({
      state,signals,nowMs:evaluatedAtMs,allowNewEntries
    });
    const statements = [];
    for (const event of result.events) {
      statements.push(env.DB.prepare(
        "INSERT OR IGNORE INTO tabdeal_paper_bot_events " +
        "(event_id,portfolio_id,symbol,side,event_at_ms,candle_open_ms,quantity,average_price," +
        "quote_notional,fee_paid,realized_pnl_usdt,reason,metadata_json) " +
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"
      ).bind(
        event.eventId,portfolioId,event.symbol,event.side,event.eventAtMs,event.candleOpenMs,
        event.quantity,event.averagePrice,event.quoteNotional,event.feePaid,
        event.realizedPnlUsdt,event.reason,JSON.stringify(event)
      ));
    }
    statements.push(env.DB.prepare(
      "UPDATE tabdeal_paper_bot_state SET state_json=?,updated_at_ms=?,lease_token=NULL,lease_until_ms=0 " +
      "WHERE portfolio_id=? AND lease_token=?"
    ).bind(JSON.stringify(result.state),evaluatedAtMs,portfolioId,lockToken));
    await env.DB.batch(statements);
    stateCommitted = true;

    return {
      status:"evaluated",portfolioId,action:result.action,reason:result.reason,
      events:result.events.length,openPosition:result.state.position?.symbol || null,
      cashBalanceUsdt:result.state.cashBalanceUsdt,
      realizedPnlUsdt:result.state.realizedPnlUsdt,
      maxDrawdownPct:result.state.maxDrawdownPct,
      halted:result.state.halted,haltReason:result.state.haltReason,
      sourceErrors,
      liveTradingEnabled:false,exchangeOrdersCreated:0,fundsMoved:false
    };
  } finally {
    if (!stateCommitted) {
      await env.DB.prepare(
        "UPDATE tabdeal_paper_bot_state SET lease_token=NULL,lease_until_ms=0,updated_at_ms=? " +
        "WHERE portfolio_id=? AND lease_token=?"
      ).bind(Date.now(),portfolioId,lockToken).run();
    }
  }
}

async function readTabdealUnifiedPortfolioSummary(env, nowMs = Date.now()) {
  const safeRead = async operation => {
    try { return await operation(); } catch { return null; }
  };
  const [dualMarket, legacyUsdt, legacyIrt] = await Promise.all([
    safeRead(() => readDualMarketPaperPortfolioSummary(env)),
    safeRead(() => readTabdealPaperBotSummary(env)),
    safeRead(() => readTabdealIrtPaperPortfolioSummary(env))
  ]);
  return buildTabdealUnifiedPortfolioAuthorityReport({
    nowMs, dualMarket, legacyUsdt, legacyIrt
  });
}

async function readTabdealMvpReadiness(env, nowMs = Date.now()) {
  const safeRead = async operation => {
    try { return await operation(); } catch { return null; }
  };
  const [usdt, btcIrt, ethIrt, irtPortfolio, localHistory, dualMarketPortfolio] = await Promise.all([
    safeRead(() => readTabdealPaperBotSummary(env)),
    safeRead(() => readTabdealIrtLocalPaperSummary(env, "BTCIRT")),
    safeRead(() => readTabdealIrtLocalPaperSummary(env, "ETHIRT")),
    safeRead(() => readTabdealIrtPaperPortfolioSummary(env)),
    safeRead(() => readTabdealLocalFourHourHistory(env, {symbol: "BTCUSDT", nowMs, limit: 1})),
    safeRead(() => readDualMarketPaperPortfolioSummary(env))
  ]);
  const strategyEvidenceAtMs = Date.parse("2026-12-02T11:04:11.744Z");
  const summarizeIrt = (symbol, report) => ({
    symbol,
    evaluations: Number(report?.performance?.evaluation_count || 0),
    buyCandidates: Number(report?.performance?.buy_candidate_count || 0),
    forwardPaperObservations: Number(report?.performance?.paper_entry_count || 0),
    completed60mMarkouts: Number(report?.performance?.completed_60m_count || 0)
  });
  return buildTabdealMvpReadinessReport({
    generatedAtMs: nowMs,
    strategyQualification: {
      status: "failed",
      qualifiedFamilies: 0,
      testedHypotheses: 18,
      observedAtMs: strategyEvidenceAtMs,
      source: "strategy-family-tournament workflow run 46867440143 (no_family_passed_all_gates)"
    },
    paper: {
      usdtLedger: {
        status: usdt?.status ?? "unavailable",
        updatedAt: usdt?.updatedAt ?? null,
        tradeEvents: Number(usdt?.state?.tradeCount || 0),
        hasOpenPosition: Boolean(usdt?.state?.position),
        haltReason: usdt?.state?.haltReason ?? null
      },
      irtLedger: {
        status: irtPortfolio?.status ?? "unavailable",
        lifecycleVerified: irtPortfolio?.lifecycleVerified === true &&
          !irtPortfolio?.executionBlockedReason && !irtPortfolio?.halted,
        symbols: [
          summarizeIrt("BTCIRT", btcIrt),
          summarizeIrt("ETHIRT", ethIrt)
        ],
        tradeEvents: Array.isArray(irtPortfolio?.recentEvents) ? irtPortfolio.recentEvents.length : 0,
        hasOpenPosition: Boolean(irtPortfolio?.position),
        realizedPnlToman: Number.isFinite(Number(irtPortfolio?.realizedPnlToman))
          ? Number(irtPortfolio.realizedPnlToman) : null,
        executionBlockedReason: irtPortfolio?.executionBlockedReason ?? null,
        haltReason: irtPortfolio?.haltReason ?? null
      },
      dualMarketLedger: dualMarketPortfolio ? {
        portfolioId: dualMarketPortfolio.portfolioId,
        status: dualMarketPortfolio.status,
        updatedAt: dualMarketPortfolio.updatedAt,
        virtualCapital: dualMarketPortfolio.virtualCapital === true,
        quoteUnits: dualMarketPortfolio.quoteUnits,
        position: dualMarketPortfolio.position,
        halted: dualMarketPortfolio.halted === true,
        executionBlockedReason: dualMarketPortfolio.executionBlockedReason,
        performance: dualMarketPortfolio.performance,
        execution: dualMarketPortfolio.execution
      } : {status: "unavailable"}
    },
    localHistory: localHistory ?? {},
    requiresSlowTrendHistory: true,
    execution: {
      orderBookSemanticsVerified: false,
      durableOrderLifecycleVerified: false,
      accountFreeBalanceVerified: false
    }
  });
}

async function readTabdealPaperBotSummary(env) {
  const portfolioId = TABDEAL_PAPER_BOT_POLICY.portfolioId;
  const [stored, eventRows] = await Promise.all([
    env.DB.prepare(
      "SELECT state_json,updated_at_ms,lease_until_ms FROM tabdeal_paper_bot_state WHERE portfolio_id=?"
    ).bind(portfolioId).first(),
    env.DB.prepare(
      "SELECT event_id,symbol,side,event_at_ms,candle_open_ms,quantity,average_price,quote_notional," +
      "fee_paid,realized_pnl_usdt,reason,metadata_json FROM tabdeal_paper_bot_events " +
      "WHERE portfolio_id=? ORDER BY event_at_ms DESC LIMIT 20"
    ).bind(portfolioId).all()
  ]);
  const state = parseStoredJson(stored?.state_json);
  return {
    provider:"TABDEAL",market:"SPOT",mode:"forward_paper_only",
    portfolioId,policy:TABDEAL_PAPER_BOT_POLICY,
    status:state ? (state.halted ? "halted" : "running") : "not_started",
    state,updatedAt:stored?.updated_at_ms ? new Date(Number(stored.updated_at_ms)).toISOString() : null,
    recentEvents:(eventRows.results || []).map(row=>({
      eventId:row.event_id,symbol:row.symbol,side:row.side,
      eventAt:new Date(Number(row.event_at_ms)).toISOString(),
      candleOpenAt:new Date(Number(row.candle_open_ms)).toISOString(),
      quantity:Number(row.quantity),averagePrice:Number(row.average_price),
      quoteNotional:Number(row.quote_notional),feePaid:Number(row.fee_paid),
      realizedPnlUsdt:row.realized_pnl_usdt===null?null:Number(row.realized_pnl_usdt),
      reason:row.reason
    })),
    execution:{paperOnly:true,liveTradingEnabled:false,exchangeOrdersCreated:0,
      fundsMoved:false,privateAccountApiUsed:false}
  };
}

async function readTabdealLocalPaperSummary(env, symbol = TRADE_STREAM_SYMBOL) {
  const [latest, stats] = await Promise.all([
    env.DB.prepare(
      "SELECT * FROM tabdeal_local_paper_signals WHERE symbol=? AND strategy_version=? " +
      "ORDER BY candle_open_ms DESC LIMIT 1"
    ).bind(symbol, TABDEAL_LOCAL_PAPER_STRATEGY).first(),
    env.DB.prepare(
      "SELECT COUNT(*) AS evaluation_count," +
      "SUM(CASE WHEN signal='BUY_CANDIDATE' THEN 1 ELSE 0 END) AS buy_candidate_count," +
      "SUM(CASE WHEN paper_eligible=1 THEN 1 ELSE 0 END) AS paper_entry_count," +
      "SUM(CASE WHEN markout_5m_net_bps_fee10 IS NOT NULL THEN 1 ELSE 0 END) AS completed_5m_count," +
      "SUM(CASE WHEN markout_15m_net_bps_fee10 IS NOT NULL THEN 1 ELSE 0 END) AS completed_15m_count," +
      "SUM(CASE WHEN markout_60m_net_bps_fee10 IS NOT NULL THEN 1 ELSE 0 END) AS completed_60m_count," +
      "SUM(CASE WHEN markout_5m_net_bps_fee10 IS NOT NULL AND markout_5m_actual_elapsed_ms<=480000 THEN 1 ELSE 0 END) AS timely_5m_count," +
      "SUM(CASE WHEN markout_5m_net_bps_fee10 IS NOT NULL AND markout_5m_actual_elapsed_ms>480000 THEN 1 ELSE 0 END) AS delayed_5m_count," +
      "SUM(CASE WHEN markout_15m_net_bps_fee10 IS NOT NULL AND markout_15m_actual_elapsed_ms<=1080000 THEN 1 ELSE 0 END) AS timely_15m_count," +
      "SUM(CASE WHEN markout_15m_net_bps_fee10 IS NOT NULL AND markout_15m_actual_elapsed_ms>1080000 THEN 1 ELSE 0 END) AS delayed_15m_count," +
      "SUM(CASE WHEN markout_60m_net_bps_fee10 IS NOT NULL AND markout_60m_actual_elapsed_ms<=3780000 THEN 1 ELSE 0 END) AS timely_60m_count," +
      "SUM(CASE WHEN markout_60m_net_bps_fee10 IS NOT NULL AND markout_60m_actual_elapsed_ms>3780000 THEN 1 ELSE 0 END) AS delayed_60m_count," +
      "AVG(CASE WHEN markout_5m_actual_elapsed_ms<=480000 THEN markout_5m_net_bps_fee10 END) AS avg_5m_net_bps_fee10," +
      "AVG(CASE WHEN markout_5m_actual_elapsed_ms>480000 THEN markout_5m_net_bps_fee10 END) AS avg_5m_net_bps_fee10_delayed," +
      "AVG(CASE WHEN markout_15m_actual_elapsed_ms<=1080000 THEN markout_15m_net_bps_fee10 END) AS avg_15m_net_bps_fee10," +
      "AVG(CASE WHEN markout_15m_actual_elapsed_ms>1080000 THEN markout_15m_net_bps_fee10 END) AS avg_15m_net_bps_fee10_delayed," +
      "AVG(CASE WHEN markout_60m_actual_elapsed_ms<=3780000 THEN markout_60m_net_bps_fee10 END) AS avg_60m_net_bps_fee10," +
      "AVG(CASE WHEN markout_60m_actual_elapsed_ms>3780000 THEN markout_60m_net_bps_fee10 END) AS avg_60m_net_bps_fee10_delayed," +
      "AVG(CASE WHEN markout_60m_actual_elapsed_ms<=3780000 THEN markout_60m_net_bps_fee20 END) AS avg_60m_net_bps_fee20," +
      "AVG(CASE WHEN markout_60m_actual_elapsed_ms>3780000 THEN markout_60m_net_bps_fee20 END) AS avg_60m_net_bps_fee20_delayed," +
      "AVG(CASE WHEN markout_60m_actual_elapsed_ms<=3780000 THEN markout_60m_net_bps_fee40 END) AS avg_60m_net_bps_fee40," +
      "AVG(CASE WHEN markout_60m_actual_elapsed_ms>3780000 THEN markout_60m_net_bps_fee40 END) AS avg_60m_net_bps_fee40_delayed," +
      "SUM(CASE WHEN markout_60m_actual_elapsed_ms<=3780000 AND markout_60m_net_bps_fee10>0 THEN 1 ELSE 0 END) AS wins_60m_fee10," +
      "SUM(CASE WHEN markout_60m_actual_elapsed_ms>3780000 AND markout_60m_net_bps_fee10>0 THEN 1 ELSE 0 END) AS delayed_wins_60m_fee10 " +
      "FROM tabdeal_local_paper_signals WHERE symbol=? AND strategy_version=?"
    ).bind(symbol, TABDEAL_LOCAL_PAPER_STRATEGY).first()
  ]);
  const parse = value => {
    try { return value ? JSON.parse(value) : null; } catch { return null; }
  };
  return {
    provider: "TABDEAL", market: "SPOT", symbol: symbol,
    strategyVersion: TABDEAL_LOCAL_PAPER_STRATEGY,
    latest: latest ? {
      candleCloseAt: new Date(Number(latest.candle_close_ms)).toISOString(),
      signal: latest.signal, reason: latest.reason,
      paperEligible: Number(latest.paper_eligible) === 1,
      entryPrice: latest.entry_price === null ? null : Number(latest.entry_price),
      indicators: parse(latest.indicators_json),
      dataQuality: parse(latest.quality_json),
      book: parse(latest.book_json),
      entryObservedAt: latest.entry_observed_at_ms
        ? new Date(Number(latest.entry_observed_at_ms)).toISOString() : null,
      markouts: {
        fiveMinuteNetBpsFee10: latest.markout_5m_net_bps_fee10,
        fiveMinuteActualElapsedMs: latest.markout_5m_actual_elapsed_ms,
        fiveMinuteCandleCloseAt: latest.markout_5m_candle_open_ms
          ? new Date(Number(latest.markout_5m_candle_open_ms) + 60_000).toISOString() : null,
        fifteenMinuteNetBpsFee10: latest.markout_15m_net_bps_fee10,
        fifteenMinuteActualElapsedMs: latest.markout_15m_actual_elapsed_ms,
        fifteenMinuteCandleCloseAt: latest.markout_15m_candle_open_ms
          ? new Date(Number(latest.markout_15m_candle_open_ms) + 60_000).toISOString() : null,
        sixtyMinuteNetBpsFee10: latest.markout_60m_net_bps_fee10,
        sixtyMinuteActualElapsedMs: latest.markout_60m_actual_elapsed_ms,
        sixtyMinuteCandleCloseAt: latest.markout_60m_candle_open_ms
          ? new Date(Number(latest.markout_60m_candle_open_ms) + 60_000).toISOString() : null,
        sixtyMinuteNetBpsFee20: latest.markout_60m_net_bps_fee20,
        sixtyMinuteNetBpsFee40: latest.markout_60m_net_bps_fee40
      }
    } : null,
    performance: stats || {},
    feeScenariosBpsPerSide: TABDEAL_LOCAL_PAPER_FEE_SCENARIOS_BPS,
    markoutHorizonsMinutes: [5, 15, 60],
    virtualNotionalUsdt: TABDEAL_LOCAL_PAPER_NOTIONAL_USDT,
    execution: {
      paperOnly: true, liveTradingEnabled: false,
      accountApiUsed: false, exchangeOrdersCreated: 0, fundsMoved: false
    }
  };
}

async function readTabdealWatchlistSummary(env, watchlist = TABDEAL_PAPER_WATCHLIST) {
  const symbols = normalizeTabdealPaperSymbols(watchlist);
  const assets = await Promise.all(symbols.map(async symbol => {
    try {
      const [health, paper] = await Promise.all([
        readTabdealTradeCaptureHealth(env, symbol),
        readTabdealLocalPaperSummary(env, symbol)
      ]);
      return {symbol, health, paper};
    } catch (error) {
      return {symbol, health: {status: "unavailable"}, paper: null,
        errorCode: errorCode(error, "watchlist_read_failed")};
    }
  }));
  return {
    provider: "TABDEAL", market: "SPOT",
    mode: "multi_asset_forward_paper_diagnostics",
    watchlist: symbols,
    coreWatchlist: [...TABDEAL_PAPER_WATCHLIST],
    dynamicSymbolCount: symbols.filter(symbol => !TABDEAL_PAPER_WATCHLIST.includes(symbol)).length,
    assets, liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
  };
}

export function shouldRunTabdealDailyRetention(event, nowMs = Date.now()) {
  const raw = Number(event?.scheduledTime);
  const scheduledAtMs = Number.isSafeInteger(raw) && raw > 0
    ? (raw < 1_000_000_000_000 ? raw * 1000 : raw)
    : nowMs;
  const date = new Date(scheduledAtMs);
  return date.getUTCHours() === 0 && date.getUTCMinutes() === 0;
}

async function runTabdealPaperRetention(env, nowMs = Date.now()) {
  const cutoff = nowMs - 30 * 24 * 60 * 60_000;
  const [usdt,irt] = await Promise.all([
    env.DB.prepare("DELETE FROM tabdeal_local_paper_signals WHERE candle_open_ms < ?").bind(cutoff).run(),
    env.DB.prepare("DELETE FROM tabdeal_irt_local_paper_signals WHERE candle_open_ms < ?").bind(cutoff).run()
  ]);
  return Number(usdt.meta?.changes || 0)+Number(irt.meta?.changes || 0);
}


export async function runTabdealCloudflareReadOnlyAuthDiagnostic(env, fetchImpl = fetch, nowMs = Date.now()) {
  const apiKey = env.TABDEAL_API_KEY;
  const apiSecret = env.TABDEAL_API_SECRET;
  if (typeof apiKey !== "string" || !apiKey.trim() ||
      typeof apiSecret !== "string" || !apiSecret.trim()) {
    return {status: "credentials_missing", credentialsPresent: {
      apiKey: typeof apiKey === "string" && !!apiKey.trim(),
      apiSecret: typeof apiSecret === "string" && !!apiSecret.trim()
    }, accountRead: {ok: false, result: "not_attempted"},
    ordersSubmitted: false, fundsMoved: false};
  }
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) {
    return {status: "diagnostic_clock_invalid", accountRead: {ok: false, result: "not_attempted"},
      ordersSubmitted: false, fundsMoved: false};
  }
  try {
    const query = new URLSearchParams({timestamp: String(nowMs), recvWindow: "5000"});
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(apiSecret),
      {name: "HMAC", hash: "SHA-256"}, false, ["sign"]
    );
    const signatureBytes = new Uint8Array(await crypto.subtle.sign(
      "HMAC", key, new TextEncoder().encode(query.toString())
    ));
    const signature = Array.from(signatureBytes, byte => byte.toString(16).padStart(2, "0")).join("");
    const response = await fetchImpl(
      TABDEAL_API + "/account?" + query.toString() + "&signature=" + signature,
      {method: "GET", headers: {accept: "application/json", "X-MBX-APIKEY": apiKey},
        redirect: "error", signal: AbortSignal.timeout(10_000)}
    );
    if (!response.ok) {
      return {status: "signed_account_read_failed", credentialsPresent: {apiKey: true, apiSecret: true},
        accountRead: {ok: false, httpStatus: response.status, result: "http_error"},
        ordersSubmitted: false, fundsMoved: false};
    }
    const payload = await response.json();
    if (!isRecord(payload)) {
      return {status: "signed_account_read_invalid_response",
        credentialsPresent: {apiKey: true, apiSecret: true},
        accountRead: {ok: false, httpStatus: response.status, result: "unexpected_schema"},
        ordersSubmitted: false, fundsMoved: false};
    }
    return {
      status: "signed_account_read_confirmed",
      checkedAt: new Date(nowMs).toISOString(),
      credentialsPresent: {apiKey: true, apiSecret: true},
      accountRead: {ok: true, httpStatus: response.status,
        accountType: typeof payload.accountType === "string" ? payload.accountType : null,
        canTrade: typeof payload.canTrade === "boolean" ? payload.canTrade : null},
      securityClass: "TRADE_READ_ONLY",
      ordersSubmitted: false, cancelAttempted: false, fundsMoved: false,
      balancesExtracted: false, balancesLogged: false, credentialsLogged: false
    };
  } catch {
    return {status: "signed_account_read_error", credentialsPresent: {apiKey: true, apiSecret: true},
      accountRead: {ok: false, result: "network_or_signing_error"},
      ordersSubmitted: false, fundsMoved: false};
  }
}


function parseTabdealBalanceDecimal(value) {
  if ((typeof value !== "string" && typeof value !== "number") ||
      String(value).trim() === "") return null;
  const text = String(value).trim();
  if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,24})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  if (whole.length > 40) return null;
  return {text, whole, fraction};
}

function addTabdealBalanceDecimals(left, right) {
  const a = parseTabdealBalanceDecimal(left), b = parseTabdealBalanceDecimal(right);
  if (!a || !b) return null;
  const scale = Math.max(a.fraction.length, b.fraction.length);
  const aInt = BigInt(a.whole) * (10n ** BigInt(scale)) +
    BigInt((a.fraction + "0".repeat(scale)).slice(0, scale) || "0");
  const bInt = BigInt(b.whole) * (10n ** BigInt(scale)) +
    BigInt((b.fraction + "0".repeat(scale)).slice(0, scale) || "0");
  const total = aInt + bInt;
  const base = 10n ** BigInt(scale);
  const whole = (total / base).toString();
  const fraction = scale
    ? (total % base).toString().padStart(scale, "0").replace(/0+$/, "")
    : "";
  return fraction ? whole + "." + fraction : whole;
}

function sumTabdealDecimalRows(rows, field) {
  let total = "0";
  for (const row of rows) {
    const value = parseTabdealBalanceDecimal(row?.[field]);
    if (!value) return null;
    total = addTabdealBalanceDecimals(total, value.text);
    if (total === null) return null;
  }
  return total;
}

function readTabdealQuoteBalance(balances, asset, quoteUnit) {
  const matches = balances.filter(row =>
    isRecord(row) && String(row.asset ?? "").trim().toUpperCase() === asset
  );
  if (matches.length === 0) {
    return {status: "not_returned", asset, quoteUnit, free: null, freeze: null,
      locked: null, total: null, rowCount: 0};
  }
  const normalized = matches.map(row => ({
    free: parseTabdealBalanceDecimal(row.free)?.text ?? null,
    freeze: parseTabdealBalanceDecimal(row.freeze)?.text ?? null,
    locked: parseTabdealBalanceDecimal(row.locked)?.text ?? null
  }));
  if (normalized.some(row => row.free === null || row.freeze === null || row.locked === null)) {
    return {status: "invalid_amount", asset, quoteUnit, free: null, freeze: null,
      locked: null, total: null, rowCount: matches.length};
  }
  const nonZeroRows = normalized.filter(row =>
    Number(row.free) !== 0 || Number(row.freeze) !== 0 || Number(row.locked) !== 0
  );
  // Tabdeal may return repeated zero rows. Sum those safely, but block multiple
  // non-zero rows because the balance payload has no wallet identifier to distinguish them.
  if (nonZeroRows.length > 1) {
    return {status: "ambiguous_nonzero_rows", asset, quoteUnit, free: null,
      freeze: null, locked: null, total: null, rowCount: matches.length,
      nonZeroRowCount: nonZeroRows.length};
  }
  const free = sumTabdealDecimalRows(matches, "free");
  const freeze = sumTabdealDecimalRows(matches, "freeze");
  const locked = sumTabdealDecimalRows(matches, "locked");
  if (free === null || freeze === null || locked === null) {
    return {status: "invalid_amount", asset, quoteUnit, free: null, freeze: null,
      locked: null, total: null, rowCount: matches.length};
  }
  // Tabdeal's Spot account schema defines free + freeze as the wallet total.
  // Keep the compatibility locked field visible separately, not double-counted.
  const total = addTabdealBalanceDecimals(free, freeze);
  if (total === null) {
    return {status: "invalid_amount", asset, quoteUnit, free: null, freeze: null,
      locked: null, total: null, rowCount: matches.length};
  }
  return {status: "verified", asset, quoteUnit, free, freeze, locked, total,
    rowCount: matches.length, nonZeroRowCount: nonZeroRows.length};
}

async function readTabdealFundingAsset(env, asset, fetchImpl, nowMs) {
  try {
    const query = new URLSearchParams({asset, timestamp: String(nowMs), recvWindow: "5000"});
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(env.TABDEAL_API_SECRET),
      {name: "HMAC", hash: "SHA-256"}, false, ["sign"]
    );
    const signatureBytes = new Uint8Array(await crypto.subtle.sign(
      "HMAC", key, new TextEncoder().encode(query.toString())
    ));
    const signature = Array.from(signatureBytes, byte => byte.toString(16).padStart(2, "0")).join("");
    const response = await fetchImpl(
      TABDEAL_API + "/asset/get-funding-asset?" + query.toString() + "&signature=" + signature,
      {method: "GET", headers: {accept: "application/json", "X-MBX-APIKEY": env.TABDEAL_API_KEY},
        redirect: "manual", signal: AbortSignal.timeout(10_000)}
    );
    if (response.status >= 300 && response.status < 400) {
      return {status: "redirect", asset, httpStatus: response.status};
    }
    if (!response.ok) return {status: "http_error", asset, httpStatus: response.status};
    const payload = await response.json();
    const rows = Array.isArray(payload) ? payload : isRecord(payload) ? [payload] : [];
    const matches = rows.filter(row =>
      isRecord(row) && String(row.asset ?? "").trim().toUpperCase() === asset
    );
    if (matches.length === 0) return {status: "not_returned", asset, rowCount: 0};
    const normalized = matches.map(row => ({
      free: parseTabdealBalanceDecimal(row.free)?.text ?? null,
      freeze: parseTabdealBalanceDecimal(row.freeze)?.text ?? null
    }));
    if (normalized.some(row => row.free === null || row.freeze === null)) {
      return {status: "invalid_amount", asset, rowCount: matches.length};
    }
    const nonZeroRows = normalized.filter(row => Number(row.free) !== 0 || Number(row.freeze) !== 0);
    if (nonZeroRows.length > 1) {
      return {status: "ambiguous_nonzero_rows", asset, rowCount: matches.length,
        nonZeroRowCount: nonZeroRows.length};
    }
    const free = normalized.reduce((sum, row) => addTabdealBalanceDecimals(sum, row.free), "0");
    const freeze = normalized.reduce((sum, row) => addTabdealBalanceDecimals(sum, row.freeze), "0");
    if (free === null || freeze === null) return {status: "invalid_amount", asset, rowCount: matches.length};
    const total = addTabdealBalanceDecimals(free, freeze);
    return {status: "verified", asset, free, freeze, total,
      rowCount: matches.length, nonZeroRowCount: nonZeroRows.length};
  } catch {
    return {status: "read_error", asset};
  }
}

export async function runTabdealCloudflareReadOnlyBalanceDiagnostic(
  env, fetchImpl = fetch, nowMs = Date.now()
) {
  const apiKey = env.TABDEAL_API_KEY;
  const apiSecret = env.TABDEAL_API_SECRET;
  const safety = {
    securityClass: "TRADE_READ_ONLY",
    ordersSubmitted: false,
    cancelAttempted: false,
    fundsMoved: false,
    rawBalancesReturned: false,
    balancesLogged: false,
    credentialsLogged: false
  };
  if (typeof apiKey !== "string" || !apiKey.trim() ||
      typeof apiSecret !== "string" || !apiSecret.trim()) {
    return {status: "credentials_missing", credentialsPresent: {
      apiKey: typeof apiKey === "string" && !!apiKey.trim(),
      apiSecret: typeof apiSecret === "string" && !!apiSecret.trim()
    }, accountRead: {ok: false, result: "not_attempted"}, ...safety};
  }
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) {
    return {status: "diagnostic_clock_invalid", accountRead: {ok: false, result: "not_attempted"}, ...safety};
  }
  try {
    const query = new URLSearchParams({timestamp: String(nowMs), recvWindow: "5000"});
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(apiSecret),
      {name: "HMAC", hash: "SHA-256"}, false, ["sign"]
    );
    const signatureBytes = new Uint8Array(await crypto.subtle.sign(
      "HMAC", key, new TextEncoder().encode(query.toString())
    ));
    const signature = Array.from(signatureBytes, byte => byte.toString(16).padStart(2, "0")).join("");
    const response = await fetchImpl(
      TABDEAL_API + "/account?" + query.toString() + "&signature=" + signature,
      {method: "GET", headers: {accept: "application/json", "X-MBX-APIKEY": apiKey},
        redirect: "manual", signal: AbortSignal.timeout(10_000)}
    );
    if (response.status >= 300 && response.status < 400) {
      return {status: "signed_account_redirect_detected",
        credentialsPresent: {apiKey: true, apiSecret: true},
        accountRead: {ok: false, httpStatus: response.status, result: "redirect_received"},
        ...safety};
    }
    if (!response.ok) {
      return {status: "signed_account_read_failed",
        credentialsPresent: {apiKey: true, apiSecret: true},
        accountRead: {ok: false, httpStatus: response.status, result: "http_error"}, ...safety};
    }
    const payload = await response.json();
    if (!isRecord(payload) || !Array.isArray(payload.balances)) {
      return {status: "signed_account_read_invalid_response",
        credentialsPresent: {apiKey: true, apiSecret: true},
        accountRead: {ok: false, httpStatus: response.status, result: "unexpected_schema"}, ...safety};
    }
    const assets = {
      USDT: readTabdealQuoteBalance(payload.balances, "USDT", "USDT"),
      IRT: readTabdealQuoteBalance(payload.balances, "IRT", "TOMAN")
    };
    const fundingAssets = {
      USDT: await readTabdealFundingAsset(env, "USDT", fetchImpl, nowMs),
      IRT: await readTabdealFundingAsset(env, "IRT", fetchImpl, nowMs)
    };
    const combined = {};
    for (const asset of ["USDT", "IRT"]) {
      const spot = assets[asset], funding = fundingAssets[asset];
      if (spot.status === "verified" && funding.status === "verified") {
        const identicalReadings = spot.free === funding.free &&
          spot.freeze === funding.freeze && spot.total === funding.total &&
          spot.locked === "0";
        combined[asset] = {
          status: identicalReadings ? "verified_same_balance" : "sources_differ_do_not_sum",
          quoteUnit: asset === "IRT" ? "TOMAN" : "USDT",
          spotFree: spot.free, spotFrozen: spot.freeze, spotLockedField: spot.locked,
          fundingFree: funding.free, fundingFrozen: funding.freeze,
          sourcesIdentical: identicalReadings,
          total: identicalReadings ? spot.total : null
        };
      } else {
        combined[asset] = {
          status: "incomplete", quoteUnit: asset === "IRT" ? "TOMAN" : "USDT",
          spotStatus: spot.status, fundingStatus: funding.status, total: null
        };
      }
    }
    const complete = Object.values(assets).every(item => item.status === "verified") &&
      Object.values(fundingAssets).every(item => item.status === "verified");
    // Public market metadata supplies the current active Spot minimum-order
    // filters. A failure here must not invalidate the private balance read;
    // it only makes the capital-feasibility assessment unavailable.
    let exchangeInfo = null;
    try {
      exchangeInfo = await getJson(TABDEAL_API + "/exchangeInfo", MAX_BOOK_FETCH_MS, fetchImpl);
    } catch {
      exchangeInfo = null;
    }
    const capitalFeasibility = assessTabdealMicroCapitalFeasibility({
      spotBalances: assets, exchangeInfo, nowMs
    });
    return {
      status: complete ? "signed_account_balances_confirmed" : "signed_account_balance_rows_incomplete",
      checkedAt: new Date(nowMs).toISOString(),
      credentialsPresent: {apiKey: true, apiSecret: true},
      accountRead: {ok: true, httpStatus: response.status,
        accountType: typeof payload.accountType === "string" ? payload.accountType : null},
      assets,
      fundingAssets,
      combined,
      capitalFeasibility,
      quoteUnits: {USDT: "USDT", IRT: "TOMAN"},
      ...safety
    };
  } catch {
    return {status: "signed_account_read_error",
      credentialsPresent: {apiKey: true, apiSecret: true},
      accountRead: {ok: false, result: "network_or_signing_error"}, ...safety};
  }
}

function constantTimeTokenMatch(expected, supplied) {
  if (typeof expected !== "string" || !expected || typeof supplied !== "string") return false;
  const encoder = new TextEncoder();
  const a = encoder.encode(expected), b = encoder.encode(supplied);
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET") return json({error: "method_not_allowed"}, 405);
    if (url.pathname === "/internal/diagnostics/tabdeal-auth") {
      const expectedToken = env.TABDEAL_DIAGNOSTIC_TOKEN;
      const authorization = request.headers.get("authorization") || "";
      const suppliedToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
      if (request.method !== "GET" || url.search || !constantTimeTokenMatch(expectedToken, suppliedToken)) {
        return json({error: "not_found"}, 404);
      }
      const result = await runTabdealCloudflareReadOnlyAuthDiagnostic(env);
      return json(result, result.status === "signed_account_read_confirmed" ? 200 : 503);
    }
    if (url.pathname === "/internal/diagnostics/tabdeal-balances") {
      const authorization = request.headers.get("authorization") || "";
      const suppliedToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
      if (url.search || !constantTimeTokenMatch(env.TABDEAL_DIAGNOSTIC_TOKEN, suppliedToken)) {
        return json({error: "not_found"}, 404);
      }
      const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env);
      return json(result, result.status === "signed_account_balances_confirmed" ? 200 : 503);
    }
    if (url.pathname === "/market-data/irt-health") {
      const symbol=String(url.searchParams.get("symbol")||TABDEAL_IRT_PAPER_WATCHLIST[0]).trim().toUpperCase();
      if(!TABDEAL_IRT_PAPER_WATCHLIST.includes(symbol))return json({error:"symbol_not_allowlisted"},400);
      try{return json({provider:"TABDEAL",market:"SPOT",symbol,quoteAsset:"IRT",quoteUnit:"TOMAN",
        ...await readTabdealTradeCaptureHealth(env,symbol)});}
      catch{return json({provider:"TABDEAL",market:"SPOT",symbol,quoteAsset:"IRT",quoteUnit:"TOMAN",
        status:"unavailable",captureReady:false},503);}
    }
    if (url.pathname === "/market-data/irt-paper") {
      const symbol=String(url.searchParams.get("symbol")||TABDEAL_IRT_PAPER_WATCHLIST[0]).trim().toUpperCase();
      if(!TABDEAL_IRT_PAPER_WATCHLIST.includes(symbol))return json({error:"symbol_not_allowlisted"},400);
      try{return json(await readTabdealIrtLocalPaperSummary(env,symbol));}
      catch{return json({provider:"TABDEAL",market:"SPOT",symbol,quoteAsset:"IRT",quoteUnit:"TOMAN",
        status:"unavailable",execution:{paperOnly:true,liveTradingEnabled:false,exchangeOrdersCreated:0}},503);}
    }
    if (url.pathname === "/market-data/irt-portfolio") {
      try {
        return json(await readTabdealIrtPaperPortfolioSummary(env));
      } catch {
        return json({
          provider:"TABDEAL",market:"SPOT",status:"unavailable",
          quoteAsset:"IRT",quoteUnit:"TOMAN",
          execution:{paperOnly:true,liveTradingEnabled:false,accountApiUsed:false,
            exchangeOrdersCreated:0,fundsMoved:false}
        },503);
      }
    }
    if (url.pathname === "/market-data/portfolio") {
      try {
        return json(await readTabdealUnifiedPortfolioSummary(env));
      } catch {
        return json({
          schemaVersion: 1,
          generatedAt: new Date().toISOString(),
          status: "unavailable",
          mode: "paper_only",
          authority: {status: "blocked", primaryPortfolioId: "tabdeal-dual-market-paper-v1"},
          execution: {paperOnly: true, liveTradingEnabled: false,
            exchangeOrdersCreated: 0, fundsMoved: false}
        }, 503);
      }
    }
    if (url.pathname === "/market-data/opportunities") {
      try {
        return json(await readTabdealDualMarketOpportunitySummary(env));
      } catch {
        return json({
          provider:"TABDEAL",market:"SPOT",
          engine:"dual-market-opportunity-v1",status:"unavailable",
          execution:{paperOnly:true,liveTradingEnabled:false,automaticLiveTradingEnabled:false,
            privateAccountApiUsed:false,exchangeOrdersCreated:0,fundsMoved:false}
        },503);
      }
    }
    if (url.pathname === "/market-data/health") {
      const symbol = String(url.searchParams.get("symbol") || TRADE_STREAM_SYMBOL).trim().toUpperCase();
      const watch = await readTabdealOperationalWatchlist(env, {refresh: false});
      if (!watch.symbols.includes(symbol)) return json({error: "symbol_not_allowlisted"}, 400);
      try {
        return json({provider: "TABDEAL", market: "SPOT", ...await readTabdealTradeCaptureHealth(env, symbol)});
      } catch {
        return json({provider: "TABDEAL", market: "SPOT", status: "unavailable", captureReady: false}, 503);
      }
    }
    if (url.pathname === "/market-data/local-paper") {
      const symbol = String(url.searchParams.get("symbol") || TRADE_STREAM_SYMBOL).trim().toUpperCase();
      const watch = await readTabdealOperationalWatchlist(env, {refresh: false});
      if (!watch.symbols.includes(symbol)) return json({error: "symbol_not_allowlisted"}, 400);
      try {
        return json(await readTabdealLocalPaperSummary(env, symbol));
      } catch {
        return json({provider: "TABDEAL", market: "SPOT", status: "unavailable", liveTradingEnabled: false}, 503);
      }
    }
    if (url.pathname === "/market-data/local-4h") {
      const symbol=String(url.searchParams.get("symbol")||"BTCUSDT").trim().toUpperCase();
      const rawLimit=url.searchParams.get("limit");
      const limit=rawLimit===null?20:Number(rawLimit);
      if(!Number.isSafeInteger(limit)||limit<1||limit>1200){
        return json({error:"four_hour_history_limit_invalid"},400);
      }
      try{
        const watch=await readTabdealOperationalWatchlist(env,{refresh:false});
        const allowed=new Set([...watch.symbols,...TABDEAL_IRT_PAPER_WATCHLIST]);
        if(!allowed.has(symbol))return json({error:"symbol_not_allowlisted"},400);
        return json(await readTabdealLocalFourHourHistory(env,{symbol,nowMs:Date.now(),limit}));
      }catch{
        return json({provider:"TABDEAL",market:"SPOT",symbol,status:"unavailable",
          slowTrendReady:false,execution:{researchOnly:true,liveTradingEnabled:false,
            exchangeOrdersPlaced:0,fundsMoved:false}},503);
      }
    }
    if (url.pathname === "/market-data/readiness") {
      try {
        return json(await readTabdealMvpReadiness(env));
      } catch {
        return json({
          schemaVersion: 1,
          generatedAt: new Date().toISOString(),
          overallStatus: "unavailable",
          mode: "shadow_paper_only",
          decision: "WAIT",
          blockers: [{gate: "readinessReport", reason: "readiness_evidence_unavailable"}],
          execution: {
            automaticLiveTradingEnabled: false,
            exchangeOrdersAllowed: false,
            accountApiWritesAllowed: false,
            transfersAllowed: false,
            requiresSeparateReviewedRelease: true
          }
        }, 503);
      }
    }
    if (url.pathname === "/market-data/paper-bot") {
      try {
        return json(await readTabdealPaperBotSummary(env));
      } catch {
        return json({provider:"TABDEAL",market:"SPOT",mode:"forward_paper_only",
          status:"unavailable",liveTradingEnabled:false,exchangeOrdersCreated:0,fundsMoved:false},503);
      }
    }
    if (url.pathname === "/market-data/watchlist") {
      try {
        const watch = await readTabdealOperationalWatchlist(env, {refresh: false});
        return json({
          ...(await readTabdealWatchlistSummary(env, watch.symbols)),
          dynamic: {status: watch.status, symbolCount: watch.dynamicSymbols.length,
            generatedAt: watch.generatedAtMs ? new Date(watch.generatedAtMs).toISOString() : null,
            validUntil: watch.validUntilMs ? new Date(watch.validUntilMs).toISOString() : null,
            lastErrorCode: watch.lastErrorCode},
          positionSymbol: watch.positionSymbol
        });
      } catch {
        return json({provider: "TABDEAL", market: "SPOT", status: "unavailable",
          watchlist: [...TABDEAL_PAPER_WATCHLIST], assets: [], liveTradingEnabled: false}, 503);
      }
    }
    if (url.pathname === "/health") {
      const row = await env.DB.prepare(
        "SELECT report_json FROM shadow_scans ORDER BY captured_at DESC LIMIT 1"
      ).first();
      if (!row?.report_json) {
        return json({status: "no_shadow_scan_yet", fresh: false}, 503);
      }
      const report = JSON.parse(row.report_json);
      let tradeCapture;
      try {
        tradeCapture = await readTabdealTradeCaptureHealth(env);
      } catch {
        tradeCapture = {status: "unavailable", captureReady: false, fourHourHistoryReady: false};
      }
      return json({...report, tradeCapture, health: buildShadowHealth(report)});
    }
    // Scans run only on the scheduled trigger. Do not expose a public endpoint
    // that lets arbitrary callers fan out requests to upstream exchange APIs.
    return json({error: "not_found"}, 404);
  },
  async scheduled(event, env, ctx) {
    dispatchTabdealAuxiliaryCollectors(event, env, ctx);
    let operationalWatchlist;
    try {
      operationalWatchlist = await readTabdealOperationalWatchlist(env, {refresh: true});
    } catch (error) {
      operationalWatchlist = {
        status: "core_only", dynamicSymbols: [], symbols: [...TABDEAL_PAPER_WATCHLIST],
        lastErrorCode: errorCode(error, "dynamic_watchlist_load_failed")
      };
    }
    const activeSymbols = operationalWatchlist.symbols;
    console.info("TABDEAL_DYNAMIC_WATCHLIST", JSON.stringify({
      status: operationalWatchlist.status,
      dynamicSymbolCount: operationalWatchlist.dynamicSymbols.length,
      symbols: activeSymbols,
      positionSymbol: operationalWatchlist.positionSymbol || null,
      lastErrorCode: operationalWatchlist.lastErrorCode || null
    }));
    const symbolBatches = chunkTabdealPaperSymbols(activeSymbols, MAX_CONCURRENT_MARKET_POLLS);
    let paperEvaluationProcessed = false;
    for (const batch of symbolBatches) {
      const symbolTasks = batch.map(async symbol => {
        let poll;
        try {
          poll = await pollTabdealSpotTrades(env, {symbol, allowedSymbols: activeSymbols});
        } catch (error) {
          console.error("tabdeal_spot_trade_poll_failed", JSON.stringify({
            symbol, error: String(error?.message || error)
          }));
          return;
        }
        if (!["captured", "no_new_trades", "stale_latest_trade"].includes(poll.status)) {
          console.warn("tabdeal_local_paper_skipped_after_poll", JSON.stringify({
            symbol, pollStatus: poll.status
          }));
          return;
        }
        try {
          const result = await runTabdealLocalPaperCapture(env, {symbol, allowedSymbols: activeSymbols});
          if (result.indicators && result.paper) paperEvaluationProcessed = true;
          const routineSkips = [
            "awaiting_five_minute_close",
            "five_minute_candle_already_evaluated",
            "five_minute_evaluation_candle_too_old"
          ];
          if (result.reason === "five_minute_evaluation_candle_too_old" &&
              shouldRunTabdealPaperBot(event)) {
            console.warn("tabdeal_local_paper_evaluation_late", JSON.stringify({
              symbol, evaluationDelayMs: result.evaluationDelayMs
            }));
          } else if (!routineSkips.includes(result.reason)) {
            const message = {
              symbol,
              status: result.status,
              signal: result.signal || "WAIT",
              reason: result.reason || null,
              candleCloseAt: result.indicators?.latestCandleCloseAt || null,
              paperEntryRecorded: result.paper?.eligibleEntryRecorded === true
            };
            if (result.indicators && result.paper) {
              console.info("TABDEAL_LOCAL_PAPER_EVALUATION " + JSON.stringify(message));
            } else {
              console.warn("TABDEAL_LOCAL_PAPER_EVALUATION_SKIPPED " + JSON.stringify(message));
            }
          }
        } catch (error) {
          console.error("tabdeal_local_paper_capture_failed", JSON.stringify({
            symbol, error: String(error?.message || error)
          }));
        }
      });
      await Promise.allSettled(symbolTasks);
    }
    // The small IRT canary set is captured separately: no IRT balance, notional or PnL enters the USDT bot.
    for(const symbol of TABDEAL_IRT_PAPER_WATCHLIST){
      try{
        const poll=await pollTabdealSpotTrades(env,{symbol,allowedSymbols:TABDEAL_IRT_PAPER_WATCHLIST});
        if(!["captured","no_new_trades","stale_latest_trade"].includes(poll.status)){
          console.warn("TABDEAL_IRT_LOCAL_PAPER_POLL_SKIPPED",JSON.stringify({symbol,pollStatus:poll.status}));
          continue;
        }
        // The IRT ledger has one shared virtual portfolio. Only acquire its D1
        // lease on the minute loop when this symbol actually owns an open
        // position. Five-minute signal evaluation below remains active while flat.
        const portfolioState=await env.DB.prepare(
          "SELECT state_json FROM tabdeal_irt_paper_portfolio_state WHERE portfolio_id=?"
        ).bind(TABDEAL_IRT_PAPER_PORTFOLIO_POLICY.portfolioId).first();
        if(shouldRunTabdealIrtPositionManager(portfolioState?.state_json,symbol)){
          const positionUpdate=await runTabdealIrtPaperPortfolio(env,{
            symbol,nowMs:Date.now(),allowNewEntries:false
          });
          if(positionUpdate.status==="position_updated"||positionUpdate.status==="blocked"||
             positionUpdate.status==="halted"||Number(positionUpdate.eventsRecorded||0)>0){
            console.info("TABDEAL_IRT_PAPER_PORTFOLIO",JSON.stringify({
              symbol,status:positionUpdate.status,reason:positionUpdate.reason||null,
              eventsRecorded:Number(positionUpdate.eventsRecorded||0),
              liveTradingEnabled:false,exchangeOrdersCreated:0,fundsMoved:false
            }));
          }
        }
        if(shouldRunTabdealPaperBot(event)){
          const result=await runTabdealLocalIrtPaperCapture(env,{symbol,allowedSymbols:TABDEAL_IRT_PAPER_WATCHLIST});
          const routineSkips=["awaiting_five_minute_close","five_minute_candle_already_evaluated","five_minute_evaluation_candle_too_old"];
          if(!routineSkips.includes(result.reason)){
            console.info("TABDEAL_IRT_LOCAL_PAPER_EVALUATION "+JSON.stringify({
              symbol,quoteUnit:"TOMAN",status:result.status,signal:result.signal||"WAIT",
              reason:result.reason||null,
              signalEligible:result.paper?.eligibleEntryRecorded===true,
              paperPortfolioEntryOpened:result.paper?.portfolioEntryOpened===true,
              legacyEntrySuppressed:result.paper?.portfolioEntrySuppressed===true,
              liveTradingEnabled:false,exchangeOrdersCreated:0
            }));
          }
        }
      }catch(error){
        console.error("tabdeal_irt_local_paper_capture_failed",JSON.stringify({
          symbol,error:String(error?.message||error).slice(0,160)
        }));
      }
    }
    // Persist one immutable local 4h OHLCV bar at each UTC 4h boundary.
    // The builder rejects gaps, partial minutes and mixed continuity epochs.
    if (shouldAggregateTabdealFourHourWindow(event,Date.now())) {
      const aggregationSymbols=[...new Set([...activeSymbols,...TABDEAL_IRT_PAPER_WATCHLIST])];
      const aggregationResults=await Promise.all(aggregationSymbols.map(async symbol=>{
        try{
          return await runTabdealLocalFourHourAggregation(env,{symbol,nowMs:Date.now()});
        }catch(error){
          return {status:"error",symbol,reason:errorCode(error,"tabdeal_four_hour_aggregation_failed")};
        }
      }));
      for(const result of aggregationResults){
        if(result.status==="aggregated"){
          console.info("TABDEAL_LOCAL_4H_CANDLE_AGGREGATED "+JSON.stringify(result));
        }else if(result.status==="incomplete"||result.status==="error"){
          console.warn("TABDEAL_LOCAL_4H_CANDLE_SKIPPED "+JSON.stringify(result));
        }
      }

    }
    // Historical 4h recovery is best-effort and runs once daily. The live 4h
    // boundary aggregator above remains every four hours; reducing this broad
    // seven-day scan avoids repeatedly reading the full minute-candle history.
    // It writes only archival research rows and never creates trading signals.
    if(shouldRunTabdealFourHourBackfill(event)){
      const backfillSymbols=[...new Set([...activeSymbols,...TABDEAL_IRT_PAPER_WATCHLIST])];
      const backfillNowMs=Date.now();
      const backfillResults=await Promise.all(backfillSymbols.map(async symbol=>{
        try{
          return await backfillTabdealLocalFourHourHistory(env,{
            symbol,nowMs:backfillNowMs,lookbackDays:7,maxWindows:2
          });
        }catch(error){
          const diagnostic=String(error?.message||error||"unknown_error")
            .replace(/[\\r\\n\\t]+/g," ")
            .replace(/(api[-_ ]?key|secret|signature)\\s*[:=]\\s*[^\\s,;]+/gi,"$1=[redacted]")
            .slice(0,180);
          return {status:"error",symbol,
            reason:errorCode(error,"tabdeal_four_hour_backfill_failed"),diagnostic};
        }
      }));
      for(const result of backfillResults){
        if(Number(result.aggregatedCount||0)>0){
          console.info("TABDEAL_LOCAL_4H_BACKFILL "+JSON.stringify(result));
        }else if(result.status==="error"||result.status==="blocked"){
          console.warn("TABDEAL_LOCAL_4H_BACKFILL_SKIPPED "+JSON.stringify(result));
        }
      }
    }
    // Persist native trade-derived 1h and 1d candles only at their UTC

    // boundaries. 4h candles use the existing independent 4h aggregator above.
    const higherTimeframeSymbols=[...new Set([...activeSymbols,...TABDEAL_IRT_PAPER_WATCHLIST])];
    for(const intervalMinutes of [60,1_440]){
      if(!shouldAggregateTabdealHigherTimeframe(event,Date.now(),intervalMinutes))continue;
      const results=await Promise.all(higherTimeframeSymbols.map(async symbol=>{
        try{
          return await runTabdealHigherTimeframeAggregation(env,{
            symbol,intervalMinutes,nowMs:Date.now()
          });
        }catch(error){
          return {status:"error",symbol,intervalMinutes,
            reason:errorCode(error,"higher_timeframe_aggregation_failed")};
        }
      }));
      for(const result of results){
        if(result.status==="aggregated"){
          console.info("TABDEAL_HIGHER_TIMEFRAME_CANDLE_AGGREGATED "+JSON.stringify(result));
        }else if(result.status==="incomplete"||result.status==="error"){
          console.warn("TABDEAL_HIGHER_TIMEFRAME_CANDLE_SKIPPED "+JSON.stringify(result));
        }
      }
    }
    if (shouldRunTabdealDailyRetention(event)) {
      try {
        const deleted = await runTabdealPaperRetention(env);
        console.info("TABDEAL_PAPER_RETENTION " + JSON.stringify({deleted}));
      } catch (error) {
        console.error("tabdeal_paper_retention_failed", String(error?.message || error));
      }
    }
    const hasOpenPaperPosition = Boolean(operationalWatchlist.positionSymbol);
    if (shouldRunTabdealPaperBot(event, Date.now(), hasOpenPaperPosition) || paperEvaluationProcessed) {
      try {
        const paperBot = await runTabdealPaperBot(env, {
          symbols: activeSymbols,
          // The dual-market USDT/Toman portfolio is the only Paper entry authority.
          // Keep the historical USDT ledger alive solely to manage any old open position.
          allowNewEntries: false
        });
        console.info("TABDEAL_FORWARD_PAPER_BOT " + JSON.stringify(paperBot));
      } catch (error) {
        console.error("tabdeal_forward_paper_bot_failed", String(error?.message || error));
      }
    }
    // Independent dual-market opportunity engine: use the bounded set of
    // symbols with real local trade-tape capture. Broad book-only discovery
    // remains a separate research workflow and never creates executable fills.
    if (shouldRunTabdealPaperBot(event)) {
      try {
        const sharedMacroContext=await readTabdealSharedMacroContext(env,Date.now());
        const dualMarket = await runTabdealDualMarketOpportunityScan(env, {
          symbols: [...new Set([...activeSymbols, ...TABDEAL_IRT_PAPER_WATCHLIST])],
          macroContext:sharedMacroContext
        });
        console.info("TABDEAL_DUAL_MARKET_OPPORTUNITY_SCAN " + JSON.stringify({
          status: dualMarket.status,
          evaluatedMarketCount: dualMarket.evaluatedMarketCount,
          candidateCount: dualMarket.candidateCount,
          paperEligibleCount: dualMarket.paperEligibleCount,
          signalRowsInserted: dualMarket.signalRowsInserted,
          forwardMarkoutsUpdated: dualMarket.forwardMarkoutsUpdated,
          macroContextStatus:dualMarket.report?.sharedMacroContext?.status||"UNAVAILABLE",
          macroRegime:dualMarket.report?.sharedMacroContext?.globalRegime||"UNCONFIRMED",
          macroContextAgeMs:dualMarket.report?.sharedMacroContext?.ageMs??null,
          macroSourceHealth:dualMarket.report?.sharedMacroContext?.sourceHealthSummary||null,
          liveTradingEnabled: false,
          exchangeOrdersCreated: 0,
          fundsMoved: false
        }));
      } catch (error) {
        console.error("tabdeal_dual_market_opportunity_scan_failed",
          String(error?.message || error).slice(0,200));
      }
    }
    if (shouldRunTabdealQuarterHourScan(event)) {
      await runScan(env).catch(error => {
        console.error("tabdeal_shadow_scan_failed", String(error?.message || error));
      });
    }
  }
};
