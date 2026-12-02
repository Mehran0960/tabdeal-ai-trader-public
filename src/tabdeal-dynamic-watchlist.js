export const TABDEAL_DYNAMIC_WATCHLIST_RUNTIME_POLICY = Object.freeze({
  sourceUrl: "https://raw.githubusercontent.com/Mehran0960/tabdeal-ai-trader-public/signal-history/data/dynamic-tabdeal-rotation-universe/latest-watchlist.json",
  maxSymbols: 20,
  maxBookCandidateRank: 100,
  maxRuntimeSymbols: 2,
  maxAgeMs: 8 * 60 * 60_000,
  emptySelectionMaxAgeMs: 15 * 60_000,
  maxFutureSkewMs: 30_000,
  maxBookAgeMs: 15 * 60_000,
  maxSpreadBps: 35,
  minTwoSidedDepthUsdt: 1_000,
  maxLatestTradeAgeMs: 3 * 60_000,
  minTradesInWindow: 2,
  minQuoteVolumeInWindowUsdt: 100
});

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(Number(value)) ? Number(value) : null;

function fail(code) {
  throw new Error(code);
}

/**
 * Validates the public, research-only dynamic watchlist before a Worker
 * accepts it for incremental local market-data capture and forward Paper.
 * It never grants order authority.
 */
export function validateTabdealRuntimeWatchlist(payload, {nowMs = Date.now()} = {}) {
  const policy = TABDEAL_DYNAMIC_WATCHLIST_RUNTIME_POLICY;
  if (!isRecord(payload) || !Number.isSafeInteger(nowMs) || nowMs <= 0 ||
      payload.schemaVersion !== 2 ||
      payload.watchlistType !== "TABDEAL_DYNAMIC_LOCAL_LIQUIDITY_AND_TRADE_ACTIVITY_RESEARCH" ||
      !["ready", "no_market_passed_book_and_activity_gates"].includes(payload.status) ||
      payload.quoteAsset !== "USDT" ||
      !Array.isArray(payload.symbols) ||
      payload.symbols.length > policy.maxSymbols ||
      (payload.status === "ready" && payload.symbols.length < 1) ||
      (payload.status === "no_market_passed_book_and_activity_gates" && payload.symbols.length !== 0) ||
      !isRecord(payload.coverage) || !isRecord(payload.safety) ||
      !isRecord(payload.source)) {
    fail("tabdeal_dynamic_watchlist_schema_invalid");
  }

  const generatedAtMs = Date.parse(payload.generatedAt);
  const validUntilMs = Date.parse(payload.validUntil);
  if (!Number.isSafeInteger(generatedAtMs) || !Number.isSafeInteger(validUntilMs) ||
      generatedAtMs > nowMs + policy.maxFutureSkewMs ||
      nowMs - generatedAtMs > policy.maxAgeMs ||
      validUntilMs <= nowMs ||
      validUntilMs <= generatedAtMs ||
      validUntilMs - generatedAtMs > policy.maxAgeMs + policy.maxFutureSkewMs) {
    fail("tabdeal_dynamic_watchlist_stale_or_invalid_time");
  }

  if (payload.source.venue !== "Tabdeal" ||
      payload.source.marketUniverse !== "active_Tabdeal_Spot_USDT_exchangeInfo" ||
      payload.source.liquidityEvidence !== "Tabdeal_local_GET_depth_top_five_levels" ||
      payload.source.activityEvidence !== "Tabdeal_local_GET_trades_last_five_minutes" ||
      payload.source.externalTurnoverUsed !== false ||
      payload.source.externalPricesUsed !== false ||
      payload.safety.marketDataOnly !== true ||
      payload.safety.privateAccountDataUsed !== false ||
      payload.safety.tradeAuthorization !== false ||
      payload.safety.executionAllowed !== false ||
      payload.safety.liveTradingEnabled !== false ||
      Number(payload.safety.exchangeOrdersPlaced) !== 0 ||
      payload.safety.fundsMoved !== false) {
    fail("tabdeal_dynamic_watchlist_safety_contract_invalid");
  }

  if (Number(payload.coverage.selectedSymbolCount) !== payload.symbols.length ||
      Number(payload.coverage.activityQualifiedCount) < payload.symbols.length ||
      Number(payload.coverage.selectedBookCandidateCount) < payload.symbols.length) {
    fail("tabdeal_dynamic_watchlist_coverage_invalid");
  }

  const seen = new Set();
  const symbols = [];
  for (const row of payload.symbols) {
    if (!isRecord(row)) fail("tabdeal_dynamic_watchlist_symbol_invalid");
    const symbol = String(row.symbol ?? "").trim().toUpperCase();
    const baseAsset = String(row.baseAsset ?? "").trim().toUpperCase();
    if (!/^[A-Z0-9]{2,26}USDT$/.test(symbol) ||
        !/^[A-Z0-9]{2,20}$/.test(baseAsset) ||
        symbol !== baseAsset + "USDT" || seen.has(symbol) ||
        String(row.quoteAsset).toUpperCase() !== "USDT" ||
        row.marketRulesReady !== true || row.activityWindowComplete !== true) {
      fail("tabdeal_dynamic_watchlist_symbol_contract_invalid");
    }
    const spreadBps = finite(row.spreadBps);
    const depth = finite(row.twoSidedDepthUsdt);
    const bookAgeMs = finite(row.bookAgeMs);
    const tradeAgeMs = finite(row.latestTradeAgeMs);
    const trades = finite(row.tradeCountLast5m);
    const turnover = finite(row.quoteVolumeLast5mUsdt);
    const rank = finite(row.rank);
    if (spreadBps === null || spreadBps < 0 || spreadBps > policy.maxSpreadBps ||
        depth === null || depth < policy.minTwoSidedDepthUsdt ||
        bookAgeMs === null || bookAgeMs < 0 || bookAgeMs > policy.maxBookAgeMs ||
        tradeAgeMs === null || tradeAgeMs < 0 || tradeAgeMs > policy.maxLatestTradeAgeMs ||
        trades === null || trades < policy.minTradesInWindow ||
        turnover === null || turnover < policy.minQuoteVolumeInWindowUsdt ||
        !Number.isSafeInteger(rank) || rank < 1 || rank > policy.maxBookCandidateRank) {
      fail("tabdeal_dynamic_watchlist_symbol_quality_invalid");
    }
    seen.add(symbol);
    symbols.push(symbol);
  }

  const noQualifiedSymbols = payload.symbols.length === 0;
  // A no-candidate result is fresh for a short cache window from the time it
  // is observed, not from its generation timestamp. The source timestamp has
  // already passed the maxAge and validUntil checks above. This lets a valid
  // empty scan remain usable between the upstream two-hour scans while still
  // forcing the Worker to re-fetch it every 15 minutes.
  const effectiveValidUntilMs = noQualifiedSymbols
    ? Math.min(validUntilMs, nowMs + policy.emptySelectionMaxAgeMs)
    : validUntilMs;
  if (effectiveValidUntilMs <= nowMs) {
    fail("tabdeal_dynamic_watchlist_stale_or_invalid_time");
  }

  return Object.freeze({
    status: noQualifiedSymbols ? "no_qualifying_dynamic_symbols" : "ready",
    source: "tabdeal_dynamic_local_liquidity_and_trade_activity_research",
    generatedAtMs,
    validUntilMs: effectiveValidUntilMs,
    symbols: Object.freeze(symbols.slice(0, policy.maxRuntimeSymbols)),
    executionAllowed: false,
    liveTradingEnabled: false
  });
}
