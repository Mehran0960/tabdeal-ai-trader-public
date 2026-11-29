const DEFAULT_TABDEAL_API_BASE = "https://api1.tabdeal.org/r/api/v1";

export const TABDEAL_DYNAMIC_WATCHLIST_POLICY = Object.freeze({
  maxSymbols: 20,
  maxBookCandidates: 60,
  maxBookAgeMs: 15 * 60_000,
  maxSpreadBps: 35,
  minTwoSidedTopFiveDepthUsdt: 1_000,
  activityWindowMs: 5 * 60_000,
  maxNewestTradeAgeMs: 3 * 60_000,
  minTradesInWindow: 2,
  minQuoteVolumeInWindowUsdt: 100,
  tradeLimit: 1_000,
  defaultValidityMs: 8 * 60 * 60_000,
  coreSymbols: Object.freeze([
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "PAXGUSDT", "DOGEUSDT"
  ])
});

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(Number(value)) ? Number(value) : null;

function fail(code) {
  throw new Error(code);
}
function retryDelay(response, attempt) {
  const seconds = Number(response?.headers?.get?.("retry-after"));
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(30_000, seconds * 1_000);
  return Math.min(10_000, 500 * (2 ** attempt));
}
function normalizeTradeId(value) {
  const text = String(value ?? "");
  if (!/^\d{1,30}$/.test(text)) return null;
  try { return BigInt(text) > 0n ? text : null; } catch { return null; }
}

/**
 * Parses the exchange's latest unpaginated Spot trades page and measures
 * local quote turnover only inside the fixed recent window.
 *
 * When the 1,000-row page is full and its oldest row is still inside the
 * requested window, the window is marked incomplete rather than overstated.
 */
export function summarizeTabdealTradeActivity(payload, {
  capturedAtMs = Date.now(),
  windowMs = TABDEAL_DYNAMIC_WATCHLIST_POLICY.activityWindowMs,
  tradeLimit = TABDEAL_DYNAMIC_WATCHLIST_POLICY.tradeLimit
} = {}) {
  if (!Array.isArray(payload) || payload.length > tradeLimit ||
      !Number.isSafeInteger(capturedAtMs) || capturedAtMs <= 0 ||
      !Number.isSafeInteger(windowMs) || windowMs < 60_000 ||
      !Number.isSafeInteger(tradeLimit) || tradeLimit < 1 || tradeLimit > 1_000) {
    return {status: "invalid_trade_payload", tradeCount: 0, tradeCountLast5m: 0,
      quoteVolumeLast5mUsdt: 0, activityWindowComplete: false};
  }
  if (payload.length === 0) {
    return {status: "ok", tradeCount: 0, tradeCountLast5m: 0,
      quoteVolumeLast5mUsdt: 0, newestTradeAgeMs: null, oldestTradeAgeMs: null,
      pageCapped: false, activityWindowComplete: true};
  }

  const rows = [];
  for (const row of payload) {
    if (!isRecord(row)) return {status: "invalid_trade_fields", tradeCount: 0,
      tradeCountLast5m: 0, quoteVolumeLast5mUsdt: 0, activityWindowComplete: false};
    const id = normalizeTradeId(row.id);
    const timeMs = Number(row.time);
    const price = finite(row.price);
    const quantity = finite(row.qty);
    if (!id || !Number.isSafeInteger(timeMs) || timeMs <= 0 ||
        price === null || price <= 0 || quantity === null || quantity <= 0) {
      return {status: "invalid_trade_fields", tradeCount: 0,
        tradeCountLast5m: 0, quoteVolumeLast5mUsdt: 0, activityWindowComplete: false};
    }
    const quoteNotional = price * quantity;
    if (!Number.isFinite(quoteNotional) || quoteNotional <= 0) {
      return {status: "invalid_trade_notional", tradeCount: 0,
        tradeCountLast5m: 0, quoteVolumeLast5mUsdt: 0, activityWindowComplete: false};
    }
    if (timeMs > capturedAtMs + 30_000) {
      return {status: "future_trade_timestamp", tradeCount: 0,
        tradeCountLast5m: 0, quoteVolumeLast5mUsdt: 0, activityWindowComplete: false};
    }
    rows.push({id, timeMs, quoteNotional});
  }
  rows.sort((a, b) => {
    const left = BigInt(a.id), right = BigInt(b.id);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const seen = new Set();
  let previousTime = 0;
  for (const row of rows) {
    if (seen.has(row.id)) return {status: "duplicate_trade_id", tradeCount: 0,
      tradeCountLast5m: 0, quoteVolumeLast5mUsdt: 0, activityWindowComplete: false};
    seen.add(row.id);
    if (row.timeMs < previousTime) return {status: "trade_id_time_order_inconsistent",
      tradeCount: 0, tradeCountLast5m: 0, quoteVolumeLast5mUsdt: 0,
      activityWindowComplete: false};
    previousTime = row.timeMs;
  }

  const cutoffMs = capturedAtMs - windowMs;
  const recent = rows.filter(row => row.timeMs >= cutoffMs && row.timeMs <= capturedAtMs);
  const newestTimeMs = rows.at(-1).timeMs;
  const oldestTimeMs = rows[0].timeMs;
  const pageCapped = rows.length === tradeLimit;
  const activityWindowComplete = !pageCapped || oldestTimeMs <= cutoffMs;
  const quoteVolumeLast5mUsdt = recent.reduce((sum, row) => sum + row.quoteNotional, 0);
  return {
    status: "ok",
    tradeCount: rows.length,
    tradeCountLast5m: recent.length,
    quoteVolumeLast5mUsdt: Number(quoteVolumeLast5mUsdt.toFixed(8)),
    newestTradeAgeMs: Math.max(0, capturedAtMs - newestTimeMs),
    oldestTradeAgeMs: Math.max(0, capturedAtMs - oldestTimeMs),
    newestTradeTimeMs: newestTimeMs,
    oldestTradeTimeMs: oldestTimeMs,
    pageCapped,
    activityWindowComplete,
    coverageStatus: activityWindowComplete
      ? "recent_trade_window_complete"
      : "possible_truncation_inside_activity_window"
  };
}

/**
 * Captures a small, rate-spaced sample of local Tabdeal recent-trade pages.
 * Each symbol is isolated: one failure does not block the rest of the shortlist.
 */
export async function collectTabdealRecentTradeActivity({
  symbols,
  apiBase = DEFAULT_TABDEAL_API_BASE,
  fetchImpl = fetch,
  sleepImpl = ms => new Promise(resolve => setTimeout(resolve, ms)),
  now = () => Date.now(),
  requestSpacingMs = 100,
  timeoutMs = 8_000,
  maxRetries = 2,
  tradeLimit = TABDEAL_DYNAMIC_WATCHLIST_POLICY.tradeLimit
} = {}) {
  if (!Array.isArray(symbols) || symbols.length > 100 ||
      symbols.some(value => !/^[A-Z0-9]{3,30}$/.test(String(value).trim().toUpperCase())) ||
      new Set(symbols.map(value => String(value).trim().toUpperCase())).size !== symbols.length ||
      typeof fetchImpl !== "function" || !Number.isSafeInteger(requestSpacingMs) ||
      requestSpacingMs < 0 || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 ||
      !Number.isSafeInteger(maxRetries) || maxRetries < 0 || maxRetries > 3) {
    fail("tabdeal_trade_activity_collection_policy_invalid");
  }
  const base = String(apiBase).replace(/\/+$/, "");
  const activities = [];
  let requestCount = 0;
  for (let index = 0; index < symbols.length; index++) {
    const symbol = String(symbols[index]).trim().toUpperCase();
    if (index > 0 && requestSpacingMs > 0) await sleepImpl(requestSpacingMs);
    try {
      const url = new URL(base + "/trades");
      url.searchParams.set("symbol", symbol);
      url.searchParams.set("limit", String(tradeLimit));
      let payload = null;
      let lastStatus = 0;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        requestCount++;
        let response;
        try {
          response = await fetchImpl(url, {
            method: "GET", headers: {accept: "application/json"},
            redirect: "follow", signal: AbortSignal.timeout(timeoutMs)
          });
        } catch (error) {
          if (attempt === maxRetries) throw new Error("tabdeal_trade_activity_network_error");
          await sleepImpl(retryDelay(null, attempt));
          continue;
        }
        lastStatus = Number(response?.status) || 0;
        if (response?.ok) {
          try { payload = await response.json(); }
          catch { throw new Error("tabdeal_trade_activity_invalid_json"); }
          break;
        }
        if ([418, 429].includes(lastStatus) || lastStatus >= 500) {
          if (attempt === maxRetries) throw new Error("tabdeal_trade_activity_http_" + lastStatus);
          await sleepImpl(retryDelay(response, attempt));
          continue;
        }
        throw new Error("tabdeal_trade_activity_http_" + lastStatus);
      }
      if (!Array.isArray(payload)) throw new Error("tabdeal_trade_activity_payload_invalid");
      const summary = summarizeTabdealTradeActivity(payload, {
        capturedAtMs: now(), tradeLimit
      });
      activities.push({symbol, ...summary});
    } catch (error) {
      activities.push({
        symbol, status: "fetch_error", errorCode: String(error?.message || error).slice(0, 100),
        tradeCount: 0, tradeCountLast5m: 0, quoteVolumeLast5mUsdt: 0,
        activityWindowComplete: false
      });
    }
  }
  return {
    activities,
    summary: {
      requestedSymbols: symbols.length,
      completedSymbols: activities.filter(row => row.status === "ok").length,
      failedSymbols: activities.filter(row => row.status !== "ok").length,
      completeActivityWindows: activities.filter(row => row.activityWindowComplete === true).length,
      activeSymbols: activities.filter(row => row.status === "ok" &&
        row.activityWindowComplete === true &&
        Number(row.tradeCountLast5m) >= TABDEAL_DYNAMIC_WATCHLIST_POLICY.minTradesInWindow &&
        Number(row.quoteVolumeLast5mUsdt) >= TABDEAL_DYNAMIC_WATCHLIST_POLICY.minQuoteVolumeInWindowUsdt &&
        Number(row.newestTradeAgeMs) <= TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxNewestTradeAgeMs).length,
      requestCount
    }
  };
}

/**
 * Ranks a complete Tabdeal active-USDT universe using its local REST books.
 * No external turnover or external executable price enters this ranking.
 */
export function rankTabdealLocalLiquidityCandidates({
  universe,
  books,
  capturedAtMs = Date.now(),
  maxBookCandidates = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxBookCandidates,
  maxBookAgeMs = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxBookAgeMs,
  maxSpreadBps = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxSpreadBps,
  minTwoSidedTopFiveDepthUsdt = TABDEAL_DYNAMIC_WATCHLIST_POLICY.minTwoSidedTopFiveDepthUsdt,
  coreSymbols = TABDEAL_DYNAMIC_WATCHLIST_POLICY.coreSymbols
} = {}) {
  if (!isRecord(universe) || universe.coverageComplete !== true ||
      !Array.isArray(universe.markets) || !Array.isArray(books) ||
      !Number.isSafeInteger(capturedAtMs) || capturedAtMs <= 0 ||
      !Number.isSafeInteger(maxBookCandidates) || maxBookCandidates < 1 || maxBookCandidates > 200 ||
      !Number.isSafeInteger(maxBookAgeMs) || maxBookAgeMs < 1 ||
      !Number.isFinite(maxSpreadBps) || maxSpreadBps <= 0 ||
      !Number.isFinite(minTwoSidedTopFiveDepthUsdt) || minTwoSidedTopFiveDepthUsdt <= 0 ||
      !Array.isArray(coreSymbols)) {
    fail("tabdeal_dynamic_watchlist_input_invalid");
  }

  const core = new Set(coreSymbols.map(value => String(value).trim().toUpperCase()));
  const bookRows = new Map();
  const duplicateBooks = new Set();
  for (const book of books) {
    if (!isRecord(book) || typeof book.symbol !== "string") continue;
    const symbol = book.symbol.trim().toUpperCase();
    if (!symbol) continue;
    if (bookRows.has(symbol)) duplicateBooks.add(symbol);
    else bookRows.set(symbol, book);
  }

  const candidates = [];
  const rejected = {
    coreSymbol: 0,
    duplicateMarket: 0,
    nonUsdtOrUnverifiedQuote: 0,
    inactiveOrSpotNotAllowed: 0,
    marketRulesNotReady: 0,
    duplicateBook: 0,
    missingOrInvalidBook: 0,
    staleBook: 0,
    wideSpread: 0,
    shallowBidOrAsk: 0
  };
  const seenMarketSymbols = new Set();
  for (const market of universe.markets) {
    if (!isRecord(market) || typeof market.symbol !== "string") continue;
    const symbol = market.symbol.trim().toUpperCase();
    if (!symbol) continue;
    if (seenMarketSymbols.has(symbol)) {
      rejected.duplicateMarket++;
      continue;
    }
    seenMarketSymbols.add(symbol);
    if (core.has(symbol)) {
      rejected.coreSymbol++;
      continue;
    }
    const baseAsset = String(market.baseAsset ?? "").trim().toUpperCase();
    const quoteAsset = String(market.quoteAsset ?? market.quoteUnit ?? "").trim().toUpperCase();
    if (!baseAsset || quoteAsset !== "USDT" ||
        String(market.quoteUnit ?? quoteAsset).toUpperCase() !== "USDT") {
      rejected.nonUsdtOrUnverifiedQuote++;
      continue;
    }
    if (market.tabdealMarketStatus !== "TRADING" || market.marketDataEligible !== true) {
      rejected.inactiveOrSpotNotAllowed++;
      continue;
    }
    if (market.marketRulesReady !== true && market.marketRules?.ready !== true) {
      rejected.marketRulesNotReady++;
      continue;
    }
    if (duplicateBooks.has(symbol)) {
      rejected.duplicateBook++;
      continue;
    }
    const book = bookRows.get(symbol);
    if (!isRecord(book) || book.status !== "ok" || book.quoteUnit !== "USDT") {
      rejected.missingOrInvalidBook++;
      continue;
    }
    const bookAt = finite(book.capturedAtMs);
    const ageMs = bookAt === null ? null : capturedAtMs - bookAt;
    if (ageMs === null || ageMs < -30_000 || ageMs > maxBookAgeMs) {
      rejected.staleBook++;
      continue;
    }
    const spreadBps = finite(book.spreadBps);
    const bidDepth = finite(book.bidDepthTop5Quote);
    const askDepth = finite(book.askDepthTop5Quote);
    if (spreadBps === null || spreadBps < 0 || spreadBps > maxSpreadBps) {
      rejected.wideSpread++;
      continue;
    }
    if (bidDepth === null || askDepth === null ||
        bidDepth < minTwoSidedTopFiveDepthUsdt ||
        askDepth < minTwoSidedTopFiveDepthUsdt) {
      rejected.shallowBidOrAsk++;
      continue;
    }
    const twoSidedDepthUsdt = Math.min(bidDepth, askDepth);
    const liquidityScore = twoSidedDepthUsdt / (1 + spreadBps / maxSpreadBps);
    candidates.push({
      symbol, baseAsset, quoteAsset: "USDT",
      rankScore: Number(liquidityScore.toFixed(8)),
      twoSidedDepthUsdt: Number(twoSidedDepthUsdt.toFixed(8)),
      bidDepthTop5Quote: Number(bidDepth.toFixed(8)),
      askDepthTop5Quote: Number(askDepth.toFixed(8)),
      spreadBps: Number(spreadBps.toFixed(6)),
      bookCapturedAtMs: bookAt,
      bookAgeMs: Math.max(0, ageMs),
      marketRulesReady: true,
      binanceHistoryAvailable: market.binanceHistoryAvailable === true
    });
  }
  candidates.sort((a, b) =>
    b.rankScore - a.rankScore ||
    b.twoSidedDepthUsdt - a.twoSidedDepthUsdt ||
    a.spreadBps - b.spreadBps ||
    a.symbol.localeCompare(b.symbol)
  );
  const selected = candidates.slice(0, maxBookCandidates).map((row, index) => ({rank: index + 1, ...row}));
  return {
    status: selected.length ? "ready" : "no_market_passed_local_book_gates",
    candidates: selected,
    coverage: {
      universeMarketCount: universe.markets.length,
      orderBookSnapshotCount: books.length,
      qualifiedBookCandidateCount: candidates.length,
      selectedBookCandidateCount: selected.length,
      capped: candidates.length > selected.length,
      rejected
    },
    safety: {marketDataOnly: true, executionAllowed: false, liveTradingEnabled: false}
  };
}

/**
 * Selects up to 20 additional symbols only when both the Tabdeal local book
 * and the recent local trade activity pass. Incomplete 1,000-row activity
 * pages, stale last-trade timestamps, low count/turnover, and errors are vetoes.
 */
export function buildTabdealDynamicSpotWatchlist({
  universe,
  books,
  tradeActivity,
  capturedAtMs = Date.now(),
  maxSymbols = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxSymbols,
  maxBookCandidates = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxBookCandidates,
  maxBookAgeMs = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxBookAgeMs,
  maxSpreadBps = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxSpreadBps,
  minTwoSidedTopFiveDepthUsdt = TABDEAL_DYNAMIC_WATCHLIST_POLICY.minTwoSidedTopFiveDepthUsdt,
  maxNewestTradeAgeMs = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxNewestTradeAgeMs,
  minTradesInWindow = TABDEAL_DYNAMIC_WATCHLIST_POLICY.minTradesInWindow,
  minQuoteVolumeInWindowUsdt = TABDEAL_DYNAMIC_WATCHLIST_POLICY.minQuoteVolumeInWindowUsdt,
  validityMs = TABDEAL_DYNAMIC_WATCHLIST_POLICY.defaultValidityMs,
  coreSymbols = TABDEAL_DYNAMIC_WATCHLIST_POLICY.coreSymbols
} = {}) {
  if (!Array.isArray(tradeActivity) || !Number.isSafeInteger(maxSymbols) ||
      maxSymbols < 1 || maxSymbols > 100 || !Number.isSafeInteger(maxNewestTradeAgeMs) ||
      maxNewestTradeAgeMs < 1 || !Number.isSafeInteger(minTradesInWindow) || minTradesInWindow < 1 ||
      !Number.isFinite(minQuoteVolumeInWindowUsdt) || minQuoteVolumeInWindowUsdt < 0 ||
      !Number.isSafeInteger(validityMs) || validityMs < 60_000) {
    fail("tabdeal_dynamic_watchlist_input_invalid");
  }
  const bookRank = rankTabdealLocalLiquidityCandidates({
    universe, books, capturedAtMs, maxBookCandidates, maxBookAgeMs,
    maxSpreadBps, minTwoSidedTopFiveDepthUsdt, coreSymbols
  });
  const activityRows = new Map();
  const duplicateActivity = new Set();
  for (const row of tradeActivity) {
    if (!isRecord(row) || typeof row.symbol !== "string") continue;
    const symbol = row.symbol.trim().toUpperCase();
    if (!symbol) continue;
    if (activityRows.has(symbol)) duplicateActivity.add(symbol);
    else activityRows.set(symbol, row);
  }

  const rejectedActivity = {
    missingActivity: 0,
    duplicateActivity: 0,
    activityFetchOrParseFailure: 0,
    truncatedActivityWindow: 0,
    staleLatestTrade: 0,
    insufficientTradeCount: 0,
    insufficientQuoteVolume: 0
  };
  const active = [];
  for (const row of bookRank.candidates) {
    if (duplicateActivity.has(row.symbol)) {
      rejectedActivity.duplicateActivity++;
      continue;
    }
    const activity = activityRows.get(row.symbol);
    if (!activity) {
      rejectedActivity.missingActivity++;
      continue;
    }
    if (activity.status !== "ok") {
      rejectedActivity.activityFetchOrParseFailure++;
      continue;
    }
    if (activity.activityWindowComplete !== true) {
      rejectedActivity.truncatedActivityWindow++;
      continue;
    }
    const age = finite(activity.newestTradeAgeMs);
    const activityCapturedAtMs = finite(activity.capturedAtMs);
    const activityObservationAgeMs = activityCapturedAtMs === null ? null : capturedAtMs - activityCapturedAtMs;
    const effectiveTradeAgeMs = age === null || activityObservationAgeMs === null
      ? null : age + Math.max(0, activityObservationAgeMs);
    if (age === null || age < 0 || activityObservationAgeMs === null ||
        activityObservationAgeMs < -30_000 || effectiveTradeAgeMs > maxNewestTradeAgeMs) {
      rejectedActivity.staleLatestTrade++;
      continue;
    }
    const count = finite(activity.tradeCountLast5m);
    if (count === null || count < minTradesInWindow) {
      rejectedActivity.insufficientTradeCount++;
      continue;
    }
    const volume = finite(activity.quoteVolumeLast5mUsdt);
    if (volume === null || volume < minQuoteVolumeInWindowUsdt) {
      rejectedActivity.insufficientQuoteVolume++;
      continue;
    }
    active.push({
      ...row,
      latestTradeAgeMs: effectiveTradeAgeMs,
      activityObservationAgeMs: Math.max(0, activityObservationAgeMs),
      tradeCountLast5m: count,
      quoteVolumeLast5mUsdt: Number(volume.toFixed(8)),
      activityWindowComplete: true,
      activityCapturedAtMs: finite(activity.capturedAtMs) ?? null
    });
  }
  const selected = active.slice(0, maxSymbols).map((row, index) => ({rank: index + 1, ...row}));
  const generatedAt = new Date(capturedAtMs).toISOString();
  return {
    schemaVersion: 2,
    watchlistType: "TABDEAL_DYNAMIC_LOCAL_LIQUIDITY_AND_TRADE_ACTIVITY_RESEARCH",
    status: selected.length ? "ready" : "no_market_passed_book_and_activity_gates",
    generatedAt,
    validUntil: new Date(capturedAtMs + validityMs).toISOString(),
    quoteAsset: "USDT",
    source: {
      venue: "Tabdeal",
      marketUniverse: "active_Tabdeal_Spot_USDT_exchangeInfo",
      liquidityEvidence: "Tabdeal_local_GET_depth_top_five_levels",
      activityEvidence: "Tabdeal_local_GET_trades_last_five_minutes",
      externalTurnoverUsed: false,
      externalPricesUsed: false
    },
    policy: {
      maxSymbols, maxBookCandidates, maxBookAgeMs, maxSpreadBps,
      minTwoSidedTopFiveDepthUsdt, maxNewestTradeAgeMs,
      minTradesInWindow, minQuoteVolumeInWindowUsdt,
      activityWindowMs: TABDEAL_DYNAMIC_WATCHLIST_POLICY.activityWindowMs,
      coreSymbolsExcluded: [...new Set(coreSymbols.map(value => String(value).trim().toUpperCase()))].sort(),
      intendedUse: "incremental_market_data_and_forward_Paper_discovery_only"
    },
    coverage: {
      ...bookRank.coverage,
      activityCandidateCount: tradeActivity.length,
      activityQualifiedCount: active.length,
      selectedSymbolCount: selected.length,
      activityRejected: rejectedActivity,
      capped: active.length > selected.length
    },
    symbols: selected,
    safety: {
      marketDataOnly: true,
      privateAccountDataUsed: false,
      tradeAuthorization: false,
      executionAllowed: false,
      liveTradingEnabled: false,
      exchangeOrdersPlaced: 0,
      fundsMoved: false
    }
  };
}

/**
 * Rate-limited public GET collector for the ranked book-candidate pool.
 * Returns a per-symbol result even when a provider call fails or is rate-limited.
 */
export async function collectTabdealRecentTradeActivity({
  symbols,
  apiBase = DEFAULT_TABDEAL_API_BASE,
  fetchImpl = fetch,
  sleepImpl = ms => new Promise(resolve => setTimeout(resolve, ms)),
  now = () => Date.now(),
  requestSpacingMs = 100,
  timeoutMs = 8_000,
  maxRetries = 2,
  tradeLimit = TABDEAL_DYNAMIC_WATCHLIST_POLICY.tradeLimit
} = {}) {
  if (!Array.isArray(symbols) || symbols.length > 100 ||
      symbols.some(value => !/^[A-Z0-9]{3,30}$/.test(String(value).trim().toUpperCase())) ||
      new Set(symbols.map(value => String(value).trim().toUpperCase())).size !== symbols.length ||
      typeof fetchImpl !== "function" || !Number.isSafeInteger(requestSpacingMs) ||
      requestSpacingMs < 0 || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 ||
      !Number.isSafeInteger(maxRetries) || maxRetries < 0 || maxRetries > 3) {
    fail("tabdeal_trade_activity_collection_policy_invalid");
  }
  const base = String(apiBase).replace(/\/+$/, "");
  const activities = [];
  let requestCount = 0;
  for (let index = 0; index < symbols.length; index++) {
    const symbol = String(symbols[index]).trim().toUpperCase();
    if (index > 0 && requestSpacingMs > 0) await sleepImpl(requestSpacingMs);
    try {
      const url = new URL(base + "/trades");
      url.searchParams.set("symbol", symbol);
      url.searchParams.set("limit", String(tradeLimit));
      let payload = null;
      let accepted = false;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        requestCount++;
        let response;
        try {
          response = await fetchImpl(url, {
            method: "GET", headers: {accept: "application/json"},
            redirect: "follow", signal: AbortSignal.timeout(timeoutMs)
          });
        } catch {
          if (attempt === maxRetries) throw new Error("tabdeal_trade_activity_network_error");
          await sleepImpl(retryDelay(null, attempt));
          continue;
        }
        const status = Number(response?.status) || 0;
        if (response?.ok) {
          try { payload = await response.json(); }
          catch { throw new Error("tabdeal_trade_activity_invalid_json"); }
          accepted = true;
          break;
        }
        if ([418, 429].includes(status) || status >= 500) {
          if (attempt === maxRetries) throw new Error("tabdeal_trade_activity_http_" + status);
          await sleepImpl(retryDelay(response, attempt));
          continue;
        }
        throw new Error("tabdeal_trade_activity_http_" + status);
      }
      if (!accepted || !Array.isArray(payload)) throw new Error("tabdeal_trade_activity_payload_invalid");
      const summary = summarizeTabdealTradeActivity(payload, {
        capturedAtMs: now(), tradeLimit
      });
      activities.push({symbol, capturedAtMs: now(), ...summary});
    } catch (error) {
      activities.push({
        symbol, status: "fetch_error", errorCode: String(error?.message || error).slice(0, 100),
        capturedAtMs: now(), tradeCount: 0, tradeCountLast5m: 0,
        quoteVolumeLast5mUsdt: 0, activityWindowComplete: false
      });
    }
  }
  return {
    activities,
    summary: {
      requestedSymbols: symbols.length,
      completedSymbols: activities.filter(row => row.status === "ok").length,
      failedSymbols: activities.filter(row => row.status !== "ok").length,
      completeActivityWindows: activities.filter(row => row.activityWindowComplete === true).length,
      activeSymbols: activities.filter(row => row.status === "ok" &&
        row.activityWindowComplete === true &&
        Number(row.tradeCountLast5m) >= TABDEAL_DYNAMIC_WATCHLIST_POLICY.minTradesInWindow &&
        Number(row.quoteVolumeLast5mUsdt) >= TABDEAL_DYNAMIC_WATCHLIST_POLICY.minQuoteVolumeInWindowUsdt &&
        Number(row.newestTradeAgeMs) <= TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxNewestTradeAgeMs).length,
      requestCount
    }
  };
}
