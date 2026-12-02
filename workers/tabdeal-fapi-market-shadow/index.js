import {runTabdealFapiPublicProbe} from "./fapi-public.js";

const RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const SCAN_INTERVAL_MINUTES = 5;
const MAX_DEPTH_MARKETS = 44;
const DEPTH_LIMIT = 20;
const QUOTE_NOTIONALS = Object.freeze([0.4, 2, 5, 10, 20]);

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

function asSnapshotStatement(db, book, capturedAtMs) {
  return db.prepare(
    \`INSERT OR REPLACE INTO tabdeal_fapi_market_snapshots (
      symbol, captured_at_ms, market_status, book_status, best_bid, best_ask,
      mid_price, spread_bps, bid_top5_quote, ask_top5_quote, bid_top20_quote,
      ask_top20_quote, depth_imbalance, request_latency_ms, exchange_update_id,
      bid_levels_json, ask_levels_json, quote_walk_json, error_code
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)\`
  ).bind(
    book.symbol,
    capturedAtMs,
    book.marketStatus ?? "UNKNOWN",
    book.status ?? "unavailable",
    finiteOrNull(book.bestBid),
    finiteOrNull(book.bestAsk),
    finiteOrNull(book.midPrice),
    finiteOrNull(book.spreadBps),
    finiteOrNull(book.bidTop5Quote),
    finiteOrNull(book.askTop5Quote),
    finiteOrNull(book.bidTop20Quote),
    finiteOrNull(book.askTop20Quote),
    finiteOrNull(book.depthImbalance),
    finiteOrNull(book.requestLatencyMs),
    finiteOrNull(book.lastUpdateId),
    JSON.stringify(Array.isArray(book.bidLevels) ? book.bidLevels : []),
    JSON.stringify(Array.isArray(book.askLevels) ? book.askLevels : []),
    JSON.stringify(book.quoteNotionalWalks ?? {}),
    book.error ? String(book.error).slice(0, 120) : null
  );
}

function asUniverseStatement(db, market) {
  return db.prepare(
    \`INSERT INTO tabdeal_fapi_market_universe (
      symbol, base_asset, quote_asset, market_status,
      price_precision, quantity_precision, quote_precision
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(symbol) DO UPDATE SET
      base_asset=excluded.base_asset,
      quote_asset=excluded.quote_asset,
      market_status=excluded.market_status,
      price_precision=excluded.price_precision,
      quantity_precision=excluded.quantity_precision,
      quote_precision=excluded.quote_precision
    WHERE tabdeal_fapi_market_universe.base_asset IS NOT excluded.base_asset
       OR tabdeal_fapi_market_universe.quote_asset IS NOT excluded.quote_asset
       OR tabdeal_fapi_market_universe.market_status IS NOT excluded.market_status
       OR tabdeal_fapi_market_universe.price_precision IS NOT excluded.price_precision
       OR tabdeal_fapi_market_universe.quantity_precision IS NOT excluded.quantity_precision
       OR tabdeal_fapi_market_universe.quote_precision IS NOT excluded.quote_precision\`
  ).bind(
    market.symbol,
    market.baseAsset ?? "",
    market.quoteAsset ?? "",
    market.status ?? "UNKNOWN",
    finiteOrNull(market.pricePrecision),
    finiteOrNull(market.quantityPrecision),
    finiteOrNull(market.quotePrecision)
  );
}

export async function runTabdealFapiCollection(env, {
  nowMs = Date.now(),
  fetchImpl = globalThis.fetch,
  maxDepthMarkets = MAX_DEPTH_MARKETS,
  rotationIntervalMinutes = SCAN_INTERVAL_MINUTES,
  concurrency = 6
} = {}) {
  if (!env?.DB || typeof env.DB.prepare !== "function" || typeof env.DB.batch !== "function") {
    throw new TypeError("tabdeal_fapi_d1_binding_missing");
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

  const statements = [];
  for (const market of report.marketUniverse.symbols) {
    statements.push(asUniverseStatement(env.DB, market));
  }
  for (const book of report.books) {
    statements.push(asSnapshotStatement(env.DB, book, nowMs));
  }

  statements.push(env.DB.prepare(
    \`INSERT OR REPLACE INTO tabdeal_fapi_probe_runs (
      captured_at_ms, status, active_market_count, selected_market_count,
      valid_book_count, failed_book_count, rotation_slot, rotation_group_count,
      median_spread_bps, quote_assets_json, error_code
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)\`
  ).bind(
    nowMs,
    report.status,
    report.marketUniverse.activeMarketCount,
    report.marketUniverse.selectedForDepth,
    report.bookSummary.validBooks,
    report.bookSummary.unavailableOrInvalidBooks,
    report.marketUniverse.rotationSlot,
    report.marketUniverse.rotationGroupCount,
    finiteOrNull(report.bookSummary.medianSpreadBps),
    JSON.stringify(report.marketUniverse.quoteAssets),
    report.errors?.exchangeInfo ?? report.errors?.ping ?? null
  ));

  statements.push(env.DB.prepare(
    \`UPDATE tabdeal_fapi_probe_control
     SET last_started_at_ms=?, last_finished_at_ms=?, last_status=?, last_error_code=?
     WHERE singleton_id=1\`
  ).bind(
    nowMs,
    Date.now(),
    report.status,
    report.errors?.exchangeInfo ?? report.errors?.ping ?? null
  ));

  if (capturedAt.getUTCHours() === 0 && capturedAt.getUTCMinutes() < SCAN_INTERVAL_MINUTES) {
    const cutoff = nowMs - RETENTION_MS;
    statements.push(env.DB.prepare(
      "DELETE FROM tabdeal_fapi_market_snapshots WHERE captured_at_ms < ?"
    ).bind(cutoff));
    statements.push(env.DB.prepare(
      "DELETE FROM tabdeal_fapi_probe_runs WHERE captured_at_ms < ?"
    ).bind(cutoff));
  }

  await env.DB.batch(statements);

  return {
    capturedAt: report.capturedAt,
    status: report.status,
    activeMarketCount: report.marketUniverse.activeMarketCount,
    quoteAssets: report.marketUniverse.quoteAssets,
    selectedForDepth: report.marketUniverse.selectedForDepth,
    validBooks: report.bookSummary.validBooks,
    failedBooks: report.bookSummary.unavailableOrInvalidBooks,
    rotationSlot: report.marketUniverse.rotationSlot,
    rotationGroupCount: report.marketUniverse.rotationGroupCount,
    fullUniverseCycleMinutes: report.marketUniverse.approximateMinutesForFullUniverse,
    medianSpreadBps: report.bookSummary.medianSpreadBps,
    persistedUniverseRows: report.marketUniverse.symbols.length,
    persistedBookRows: report.books.length,
    d1Statements: statements.length,
    execution: report.execution
  };
}

async function health(env) {
  const [lastRun, counts, control] = await Promise.all([
    env.DB.prepare(
      "SELECT * FROM tabdeal_fapi_probe_runs ORDER BY captured_at_ms DESC LIMIT 1"
    ).first(),
    env.DB.prepare(
      "SELECT COUNT(*) AS snapshot_count, COUNT(DISTINCT symbol) AS symbol_count, MAX(captured_at_ms) AS latest_snapshot_ms FROM tabdeal_fapi_market_snapshots"
    ).first(),
    env.DB.prepare(
      "SELECT last_started_at_ms, last_finished_at_ms, last_status, last_error_code FROM tabdeal_fapi_probe_control WHERE singleton_id=1"
    ).first()
  ]);
  return {
    service: "tabdeal-fapi-market-shadow",
    mode: "PUBLIC_READ_ONLY",
    status: lastRun?.status ?? "not_started",
    lastRun,
    history: counts,
    control,
    liveTradingEnabled: false,
    ordersSubmitted: false,
    fundsMoved: false,
    retentionDays: 14,
    scanIntervalMinutes: SCAN_INTERVAL_MINUTES
  };
}

async function summary(env, url) {
  const hours = Math.max(1, Math.min(336, Number(url.searchParams.get("hours")) || 24));
  const since = Date.now() - hours * 60 * 60 * 1000;
  const result = await env.DB.prepare(
    \`SELECT symbol,
       COUNT(*) AS samples,
       SUM(CASE WHEN book_status='valid' THEN 1 ELSE 0 END) AS valid_samples,
       AVG(spread_bps) AS average_spread_bps,
       MIN(spread_bps) AS minimum_spread_bps,
       MAX(spread_bps) AS maximum_spread_bps,
       MAX(captured_at_ms) AS latest_snapshot_ms
     FROM tabdeal_fapi_market_snapshots
     WHERE captured_at_ms >= ?
     GROUP BY symbol
     ORDER BY average_spread_bps ASC, samples DESC\`
  ).bind(since).all();
  return {
    generatedAt: new Date().toISOString(),
    hours,
    since,
    note: "Spread and depth history are market-quality observations, not trading signals or realized execution results.",
    symbols: result.results ?? []
  };
}

async function marketHistory(env, url) {
  const symbol = String(url.searchParams.get("symbol") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9_]{2,40}$/.test(symbol)) {
    return json({error: "valid_symbol_required"}, 400);
  }
  const hours = Math.max(1, Math.min(336, Number(url.searchParams.get("hours")) || 24));
  const limit = Math.max(1, Math.min(2000, Number(url.searchParams.get("limit")) || 500));
  const since = Date.now() - hours * 60 * 60 * 1000;
  const result = await env.DB.prepare(
    \`SELECT * FROM tabdeal_fapi_market_snapshots
     WHERE symbol=? AND captured_at_ms>=?
     ORDER BY captured_at_ms DESC LIMIT ?\`
  ).bind(symbol, since, limit).all();
  const snapshots = (result.results ?? []).map(row => ({
    ...row,
    bid_levels: JSON.parse(row.bid_levels_json || "[]"),
    ask_levels: JSON.parse(row.ask_levels_json || "[]"),
    quote_walk: JSON.parse(row.quote_walk_json || "{}")
  }));
  return json({symbol, hours, snapshots});
}

export default {
  async scheduled(controller, env, ctx) {
    const promise = runTabdealFapiCollection(env, {
      nowMs: Number(controller?.scheduledTime) || Date.now()
    });
    if (ctx?.waitUntil) ctx.waitUntil(promise);
    else await promise;
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (request.method !== "GET") return json({error: "method_not_allowed"}, 405);
      if (url.pathname === "/health") return json(await health(env));
      if (url.pathname === "/summary") return json(await summary(env, url));
      if (url.pathname === "/markets") {
        const result = await env.DB.prepare(
          "SELECT * FROM tabdeal_fapi_market_universe ORDER BY symbol"
        ).all();
        return json({markets: result.results ?? []});
      }
      if (url.pathname === "/snapshots") return await marketHistory(env, url);
      return json({service: "tabdeal-fapi-market-shadow", routes: ["/health", "/summary", "/markets", "/snapshots"]});
    } catch (error) {
      return json({
        error: "internal_error",
        code: /^[a-z0-9_]+$/.test(String(error?.message ?? "")) ? error.message : "request_failed"
      }, 500);
    }
  }
};
