import {runTabdealFapiPublicProbe} from "./fapi-public.js";
import {collectTabdealFapiBroadcastTrades} from "../../src/tabdeal-fapi-broadcast.js";
import {TABDEAL_FAPI_FLOW_POLICY, buildTabdealFapiTradeFlowIntelligence} from "../../src/tabdeal-fapi-flow-intelligence.js";
import {fetchTabdealCentralTradingContext} from "../../src/tabdeal-central-intelligence.js";
import {buildTabdealFapiOpportunityDiscovery} from "../../src/tabdeal-fapi-opportunity-discovery.js";

const RETENTION_SECONDS = 14 * 24 * 60 * 60;
const SCAN_INTERVAL_MINUTES = 5;
// Cloudflare enforces a 50-subrequest budget for this Worker invocation.
// Reserve two for /ping and /exchangeInfo, one for the shared macro service binding,
// and keep one spare slot for runtime variance: 47 depth + 2 probes + 1 context = 50.
// With eight pinned core markets, 47 books still covers 123 active markets in 3 rotations (15m).
const MAX_DEPTH_MARKETS = 47;
const DEPTH_LIMIT = 20;
const QUOTE_NOTIONALS = Object.freeze([0.4, 2, 5, 10, 20]);
const SNAPSHOT_PREFIX = "fapi-snapshots/";
const LATEST_KEY = "fapi/latest";
const MAX_DAILY_SNAPSHOTS = 300;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  }
});

const finiteOrNull = value => value !== null && value !== undefined &&
  value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;

function dateKey(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function safeCode(error) {
  const value = String(error?.message ?? "");
  return /^[a-z0-9_]+$/.test(value) ? value : "collection_failed";
}

function snapshotKey(report) {
  const millis = Date.parse(report.capturedAt);
  return SNAPSHOT_PREFIX + dateKey(millis) + "/" + String(millis).padStart(16, "0");
}

function latestPointer(report, key, tradeFlow = null, tradeFlowHistory = [], macroContext = null, opportunityDiscovery = null) {
  return {
    capturedAt: report.capturedAt,
    snapshotKey: key,
    status: report.status,
    activeMarketCount: report.marketUniverse.activeMarketCount,
    quoteAssets: report.marketUniverse.quoteAssets,
    selectedForDepth: report.marketUniverse.selectedForDepth,
    validBooks: report.bookSummary.validBooks,
    failedBooks: report.bookSummary.unavailableOrInvalidBooks,
    rotationSlot: report.marketUniverse.rotationSlot,
    rotationGroupCount: report.marketUniverse.rotationGroupCount,
    fullUniverseCycleMinutes: report.marketUniverse.approximateMinutesForFullUniverse,
    medianSpreadBps: finiteOrNull(report.bookSummary.medianSpreadBps),
    ...(tradeFlow ? {tradeFlow} : {}),
    tradeFlowHistory,
    ...(macroContext ? {macroContext} : {}),
    ...(opportunityDiscovery ? {
      opportunityDiscovery: {
        generatedAt: opportunityDiscovery.generatedAt,
        status: opportunityDiscovery.status,
        universe: opportunityDiscovery.universe,
        candidateSummary: opportunityDiscovery.candidateSummary
      },
      opportunityBookHistoryBySymbol: opportunityDiscovery.bookHistoryBySymbol
    } : {}),
    liveTradingEnabled: false,
    ordersSubmitted: false,
    fundsMoved: false
  };
}

export async function runTabdealFapiCollection(env, {
  nowMs = Date.now(),
  fetchImpl = globalThis.fetch,
  maxDepthMarkets = MAX_DEPTH_MARKETS,
  rotationIntervalMinutes = SCAN_INTERVAL_MINUTES,
  concurrency = 6,
  broadcastCollector = null,
  broadcastDurationMs = TABDEAL_FAPI_FLOW_POLICY.captureDurationMs,
  macroContextProvider = null
} = {}) {
  const kv = env?.FAPI_DATA;
  if (!kv || typeof kv.put !== "function" || typeof kv.get !== "function" ||
      typeof kv.list !== "function") {
    throw new TypeError("tabdeal_fapi_kv_binding_missing");
  }
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) {
    throw new TypeError("tabdeal_fapi_clock_invalid");
  }

  const capturedAt = new Date(nowMs);
  const report = await runTabdealFapiPublicProbe({
    fetchImpl,
    now: () => capturedAt,
    timeoutMs: 10_000,
    maxDepthMarkets,
    rotationIntervalMinutes,
    rotationSlot: Math.floor(nowMs / (Math.max(1, rotationIntervalMinutes) * 60 * 1000)),
    depthLimit: DEPTH_LIMIT,
    quoteNotionals: QUOTE_NOTIONALS,
    concurrency
  });

  let previousPointer = null;
  try { previousPointer = await kv.get(LATEST_KEY, "json"); } catch { previousPointer = null; }
  const previousBookHistoryBySymbol = previousPointer?.opportunityBookHistoryBySymbol ?? {};

  let tradeFlow = null;
  let tradeFlowHistory = [];
  if (typeof broadcastCollector === "function") {
    const previousHistory = Array.isArray(previousPointer?.tradeFlowHistory) ? previousPointer.tradeFlowHistory : [];
    try {
      const capture = await broadcastCollector({
        symbols: [...TABDEAL_FAPI_FLOW_POLICY.symbols],
        durationMs: broadcastDurationMs,
        connectionTimeoutMs: 10_000
      });
      tradeFlow = buildTabdealFapiTradeFlowIntelligence(capture, {
        previousHistory,
        generatedAtMs: Date.parse(capture?.endedAt) || Date.now()
      });
      tradeFlowHistory = tradeFlow.history;
    } catch (error) {
      tradeFlow = {
        schemaVersion: 1,
        engine: "TABDEAL_FAPI_PUBLIC_AGGRESSOR_FLOW",
        generatedAt: new Date().toISOString(),
        capturedAt: null,
        status: "UNAVAILABLE",
        direction: "NEUTRAL",
        reason: safeCode(error),
        confirmed: false,
        consecutiveSamples: 0,
        previousHistoryPreserved: previousHistory.length,
        limitations: ["public_trade_flow_capture_failed", "no_trade_direction_is_inferred_from_order_book_depth", "signals_are_observation_only_and_are_not_trade_instructions"],
        safety: {publicWebsocketOnly:true,privateEndpointsUsed:false,ordersSubmitted:false,fundsMoved:false,leverageChanged:false,liveTradingEnabled:false}
      };
      tradeFlowHistory = previousHistory.slice(-TABDEAL_FAPI_FLOW_POLICY.maximumHistoryRows);
    }
    report.tradeFlow = tradeFlow;
  }

  let macroContext = null;
  if (typeof macroContextProvider === "function") {
    try {
      const candidate = await macroContextProvider();
      if (candidate && candidate.orderAuthorized === false &&
          candidate.liveTradingEnabled === false &&
          candidate.affectsTradeDirection === false &&
          candidate.researchOnly === true) {
        macroContext = candidate;
      } else {
        macroContext = {
          schemaVersion:1,service:"mofid-cross-asset-watch",status:"UNAVAILABLE",
          reason:"central_context_authority_or_schema_rejected",
          globalRegime:"UNCONFIRMED",researchOnly:true,
          affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false
        };
      }
    } catch (error) {
      macroContext = {
        schemaVersion:1,service:"mofid-cross-asset-watch",status:"UNAVAILABLE",
        reason:safeCode(error),globalRegime:"UNCONFIRMED",researchOnly:true,
        affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false
      };
    }
    report.macroContext = macroContext;
  }

  report.opportunityDiscovery = buildTabdealFapiOpportunityDiscovery({
    capturedAt: report.capturedAt,
    markets: report.marketUniverse?.symbols ?? [],
    books: report.books ?? [],
    previousBookHistoryBySymbol,
    tradeFlow
  });

  const key = snapshotKey(report);
  const pointer = latestPointer(report, key, tradeFlow, tradeFlowHistory, macroContext, report.opportunityDiscovery);
  const snapshotValue = JSON.stringify(report);
  if (new TextEncoder().encode(snapshotValue).byteLength > 20 * 1024 * 1024) {
    throw new Error("tabdeal_fapi_snapshot_exceeds_safe_kv_size");
  }

  await Promise.all([
    kv.put(key, snapshotValue, {expirationTtl: RETENTION_SECONDS}),
    kv.put(LATEST_KEY, JSON.stringify(pointer), {expirationTtl: RETENTION_SECONDS})
  ]);

  return {
    ...pointer,
    snapshotBytes: new TextEncoder().encode(snapshotValue).byteLength,
    snapshotRetentionSeconds: RETENTION_SECONDS,
    kvWrites: 2,
    execution: report.execution
  };
}

function constantTimeTokenMatch(expected, supplied) {
  if (typeof expected !== "string" || expected.length < 24 ||
      typeof supplied !== "string") return false;
  const length = Math.max(expected.length, supplied.length);
  let difference = expected.length ^ supplied.length;
  for (let i = 0; i < length; i++) {
    difference |= (expected.charCodeAt(i % expected.length) || 0) ^
      (supplied.charCodeAt(i % supplied.length) || 0);
  }
  return difference === 0;
}

async function listDailySnapshotKeys(kv, date) {
  const prefix = SNAPSHOT_PREFIX + date + "/";
  const keys = [];
  let cursor;
  do {
    const page = await kv.list({prefix, limit: 1000, ...(cursor ? {cursor} : {})});
    keys.push(...(page.keys ?? []));
    cursor = page.list_complete ? undefined : page.cursor;
    if (keys.length > MAX_DAILY_SNAPSHOTS) {
      throw new Error("tabdeal_fapi_daily_history_limit_exceeded");
    }
  } while (cursor);
  return keys.sort((a, b) => a.name.localeCompare(b.name));
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value
    ? value : null;
}

function aggregateDailyReports(date, reports) {
  const bySymbol = new Map();
  for (const report of reports) {
    for (const book of report.books ?? []) {
      const current = bySymbol.get(book.symbol) ?? {
        symbol: book.symbol,
        samples: 0,
        validSamples: 0,
        spreadSum: 0,
        spreadCount: 0,
        minSpreadBps: null,
        maxSpreadBps: null,
        latestCapturedAt: null
      };
      current.samples++;
      if (book.status === "valid") current.validSamples++;
      if (Number.isFinite(book.spreadBps)) {
        current.spreadSum += book.spreadBps;
        current.spreadCount++;
        current.minSpreadBps = current.minSpreadBps === null
          ? book.spreadBps : Math.min(current.minSpreadBps, book.spreadBps);
        current.maxSpreadBps = current.maxSpreadBps === null
          ? book.spreadBps : Math.max(current.maxSpreadBps, book.spreadBps);
      }
      if (!current.latestCapturedAt ||
          String(report.capturedAt).localeCompare(current.latestCapturedAt) > 0) {
        current.latestCapturedAt = report.capturedAt;
      }
      bySymbol.set(book.symbol, current);
    }
  }
  return {
    date,
    snapshotRuns: reports.length,
    symbols: [...bySymbol.values()].map(item => ({
      ...item,
      averageSpreadBps: item.spreadCount
        ? item.spreadSum / item.spreadCount : null
    })).sort((a, b) =>
      (a.averageSpreadBps ?? Number.POSITIVE_INFINITY) -
      (b.averageSpreadBps ?? Number.POSITIVE_INFINITY)
    ),
    note: "Daily spread and depth statistics are market-quality observations, not trading signals, fills or realized PnL."
  };
}

async function health(env) {
  const [latest, lastError] = await Promise.all([
    env.FAPI_DATA.get(LATEST_KEY, "json"),
    env.FAPI_DATA.get("fapi/last-error", "json")
  ]);
  const errorIsNewer = lastError &&
    (!latest || Date.parse(lastError.at) > Date.parse(latest.capturedAt));
  return {
    service: "tabdeal-fapi-market-shadow",
    mode: "PUBLIC_READ_ONLY",
    status: latest?.status ?? (errorIsNewer ? "last_run_failed" : "not_started"),
    lastRun: latest,
    lastError: errorIsNewer ? lastError : null,
    storage: "WORKERS_KV",
    retentionDays: 14,
    scanIntervalMinutes: SCAN_INTERVAL_MINUTES,
    liveTradingEnabled: false,
    ordersSubmitted: false,
    fundsMoved: false
  };
}

async function summary(env, url) {
  const date = validDate(url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10));
  if (!date) return json({error: "valid_utc_date_required"}, 400);
  const keys = await listDailySnapshotKeys(env.FAPI_DATA, date);
  const reports = await Promise.all(keys.map(item => env.FAPI_DATA.get(item.name, "json")));
  return json(aggregateDailyReports(date, reports.filter(Boolean)));
}

async function markets(env) {
  const latest = await env.FAPI_DATA.get(LATEST_KEY, "json");
  if (!latest?.snapshotKey) return json({status: "not_started", markets: []}, 503);
  const report = await env.FAPI_DATA.get(latest.snapshotKey, "json");
  return json({
    capturedAt: latest.capturedAt,
    markets: report?.marketUniverse?.symbols ?? [],
    quoteAssets: report?.marketUniverse?.quoteAssets ?? []
  });
}

async function marketHistory(env, url) {
  const date = validDate(url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10));
  const symbol = String(url.searchParams.get("symbol") ?? "").trim().toUpperCase();
  if (!date) return json({error: "valid_utc_date_required"}, 400);
  if (!/^[A-Z0-9_]{2,40}$/.test(symbol)) return json({error: "valid_symbol_required"}, 400);
  const keys = await listDailySnapshotKeys(env.FAPI_DATA, date);
  const reports = await Promise.all(keys.map(item => env.FAPI_DATA.get(item.name, "json")));
  const snapshots = reports.filter(Boolean).flatMap(report => {
    const book = report.books?.find(row => row.symbol === symbol);
    return book ? [{
      capturedAt: report.capturedAt,
      marketUniverse: {
        activeMarketCount: report.marketUniverse.activeMarketCount,
        rotationSlot: report.marketUniverse.rotationSlot
      },
      book
    }] : [];
  });
  return json({symbol, date, snapshotCount: snapshots.length, snapshots});
}

async function marketHistoryBatch(env, url) {
  const date = validDate(url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10));
  const symbolsValue = String(url.searchParams.get("symbols") ?? "").trim().toUpperCase();
  if (!date) return json({error: "valid_utc_date_required"}, 400);
  if (symbolsValue.length > 6000) return json({error: "valid_symbols_required"}, 400);

  // Validate explicit requests before any KV list/read operation. Malformed
  // requests must not consume storage quota.
  const explicitSymbols = symbolsValue ? symbolsValue.split(",") : null;
  if (explicitSymbols && (
    explicitSymbols.length < 1 ||
    explicitSymbols.length > 120 ||
    explicitSymbols.some(symbol => !/^[A-Z0-9]{1,18}_USDT$/.test(symbol)) ||
    new Set(explicitSymbols).size !== explicitSymbols.length
  )) {
    return json({error: "valid_unique_usdt_symbols_required"}, 400);
  }

  const keys = await listDailySnapshotKeys(env.FAPI_DATA, date);
  const reports = (await Promise.all(
    keys.map(item => env.FAPI_DATA.get(item.name, "json"))
  )).filter(Boolean);

  // When symbols are omitted, derive the universe only from markets actually
  // observed in that UTC day's captured books. This avoids using today's
  // exchangeInfo universe to filter historical days (survivorship bias).
  const observedSymbols = [...new Set(reports.flatMap(report =>
    (report.books ?? []).map(book => String(book?.symbol ?? "").trim().toUpperCase())
      .filter(symbol => /^[A-Z0-9]{1,18}_USDT$/.test(symbol))
  ))].sort();

  const symbols = explicitSymbols ?? observedSymbols;
  if (symbols.length > 120) return json({error: "too_many_observed_usdt_symbols"}, 400);

  const requested = new Set(symbols);
  const snapshotsBySymbol = Object.fromEntries(symbols.map(symbol => [symbol, []]));

  for (const report of reports) {
    for (const book of report.books ?? []) {
      if (!requested.has(book.symbol)) continue;
      snapshotsBySymbol[book.symbol].push({
        capturedAt: report.capturedAt,
        book: {
          symbol: book.symbol,
          status: book.status,
          bestBid: book.bestBid,
          bestAsk: book.bestAsk,
          midPrice: book.midPrice,
          spreadBps: book.spreadBps,
          depthImbalance: book.depthImbalance,
          quoteNotionalWalks: {
            "2": book.quoteNotionalWalks?.["2"] ?? null
          }
        }
      });
    }
  }

  return json({
    date,
    symbolCount: symbols.length,
    symbols,
    snapshotRuns: reports.length,
    snapshotsBySymbol
  });
}

export default {
  async scheduled(controller, env) {
    const scheduledAt = Number(controller?.scheduledTime) || Date.now();
    console.log("[fapi-shadow] scheduled_start", new Date(scheduledAt).toISOString());
    try {
      const result = await runTabdealFapiCollection(env, {
        nowMs: scheduledAt,
        broadcastCollector: env?.FAPI_BROADCAST_COLLECTOR ?? collectTabdealFapiBroadcastTrades,
        macroContextProvider: env?.MACRO_INTELLIGENCE
          ? () => fetchTabdealCentralTradingContext(env.MACRO_INTELLIGENCE, {nowMs:scheduledAt})
          : null
      });
      console.log("[fapi-shadow] scheduled_complete", JSON.stringify({
        capturedAt: result.capturedAt,
        status: result.status,
        activeMarketCount: result.activeMarketCount,
        selectedForDepth: result.selectedForDepth,
        validBooks: result.validBooks,
        failedBooks: result.failedBooks,
        tradeFlowStatus: result.tradeFlow?.status ?? "not_collected",
        tradeFlowDirection: result.tradeFlow?.direction ?? "NEUTRAL",
        macroContextStatus: result.macroContext?.status ?? "not_collected",
        macroRegime: result.macroContext?.globalRegime ?? "UNCONFIRMED",
        snapshotBytes: result.snapshotBytes
      }));
      return result;
    } catch (error) {
      const diagnostic = {
        at: new Date().toISOString(),
        code: safeCode(error),
        message: String(error?.message ?? "unknown").slice(0, 240)
      };
      try {
        await env.FAPI_DATA.put("fapi/last-error", JSON.stringify(diagnostic), {
          expirationTtl: 600
        });
      } catch (storageError) {
        console.error("[fapi-shadow] diagnostic_write_failed", safeCode(storageError));
      }
      console.error("[fapi-shadow] scheduled_error", JSON.stringify(diagnostic));
      throw error;
    }
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/internal/run") {
        if (request.method !== "POST") return json({error: "method_not_allowed"}, 405);
        const authorization = request.headers.get("authorization") ?? "";
        const supplied = authorization.startsWith("Bearer ")
          ? authorization.slice(7) : "";
        if (!constantTimeTokenMatch(env.FAPI_COLLECTOR_TOKEN, supplied)) {
          return json({error: "not_found"}, 404);
        }
        const report = await runTabdealFapiCollection(env, {
          broadcastCollector: env?.FAPI_BROADCAST_COLLECTOR ?? collectTabdealFapiBroadcastTrades,
          macroContextProvider: env?.MACRO_INTELLIGENCE
            ? () => fetchTabdealCentralTradingContext(env.MACRO_INTELLIGENCE)
            : null
        });
        return json(report, report.status === "unavailable" ? 503 : 200);
      }
      // Private service-binding route. This Worker must remain without public ingress.
      if (url.pathname === "/internal/run-service") {
        if (request.method !== "POST") return json({error: "method_not_allowed"}, 405);
        const report = await runTabdealFapiCollection(env, {
          broadcastCollector: env?.FAPI_BROADCAST_COLLECTOR ?? collectTabdealFapiBroadcastTrades,
          macroContextProvider: env?.MACRO_INTELLIGENCE
            ? () => fetchTabdealCentralTradingContext(env.MACRO_INTELLIGENCE)
            : null
        });
        return json(report, report.status === "unavailable" ? 503 : 200);
      }
      if (request.method !== "GET") return json({error: "method_not_allowed"}, 405);
      if (url.pathname === "/health") return json(await health(env));
      if (url.pathname === "/opportunities") {
        const latest = await env.FAPI_DATA.get(LATEST_KEY, "json");
        if (!latest?.snapshotKey) return json({status:"not_started",opportunityDiscovery:null},503);
        const report = await env.FAPI_DATA.get(latest.snapshotKey, "json");
        return json({capturedAt:latest.capturedAt,opportunityDiscovery:report?.opportunityDiscovery ?? null});
      }
      if (url.pathname === "/summary") return await summary(env, url);
      if (url.pathname === "/markets") return await markets(env);
      if (url.pathname === "/snapshots") return await marketHistory(env, url);
      if (url.pathname === "/snapshots-batch") return await marketHistoryBatch(env, url);
      return json({
        service: "tabdeal-fapi-market-shadow",
        routes: ["/health", "/opportunities", "/summary?date=YYYY-MM-DD", "/markets",
          "/snapshots?date=YYYY-MM-DD&symbol=BTC_USDT",
          "/snapshots-batch?date=YYYY-MM-DD&symbols=BTC_USDT,ETH_USDT"]
      });
    } catch (error) {
      return json({error: "internal_error", code: safeCode(error)}, 500);
    }
  }
};
