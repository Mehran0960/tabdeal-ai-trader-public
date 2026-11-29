export const TABDEAL_DYNAMIC_WATCHLIST_POLICY = Object.freeze({
  maxSymbols: 20,
  maxBookAgeMs: 15 * 60_000,
  maxSpreadBps: 35,
  minTwoSidedTopFiveDepthUsdt: 1_000,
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

/**
 * Builds a discovery-only watchlist from Tabdeal's own active Spot USDT
 * universe and its contemporaneous local REST order-book snapshots.
 *
 * It ranks by the weaker side of top-five quote depth, discounted by spread.
 * It never uses Binance turnover, external prices, or IRT-denominated books.
 * The output is for incremental market-data/Paper coverage only.
 */
export function buildTabdealDynamicSpotWatchlist({
  universe,
  books,
  capturedAtMs = Date.now(),
  maxSymbols = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxSymbols,
  maxBookAgeMs = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxBookAgeMs,
  maxSpreadBps = TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxSpreadBps,
  minTwoSidedTopFiveDepthUsdt = TABDEAL_DYNAMIC_WATCHLIST_POLICY.minTwoSidedTopFiveDepthUsdt,
  validityMs = TABDEAL_DYNAMIC_WATCHLIST_POLICY.defaultValidityMs,
  coreSymbols = TABDEAL_DYNAMIC_WATCHLIST_POLICY.coreSymbols
} = {}) {
  if (!isRecord(universe) || universe.coverageComplete !== true || !Array.isArray(universe.markets) ||
      !Array.isArray(books) || !Number.isSafeInteger(capturedAtMs) || capturedAtMs <= 0 ||
      !Number.isSafeInteger(maxSymbols) || maxSymbols < 1 || maxSymbols > 100 ||
      !Number.isSafeInteger(maxBookAgeMs) || maxBookAgeMs < 1 ||
      !Number.isFinite(maxSpreadBps) || maxSpreadBps <= 0 ||
      !Number.isFinite(minTwoSidedTopFiveDepthUsdt) || minTwoSidedTopFiveDepthUsdt <= 0 ||
      !Number.isSafeInteger(validityMs) || validityMs < 60_000 ||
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
    if (!baseAsset || quoteAsset !== "USDT" || String(market.quoteUnit ?? quoteAsset).toUpperCase() !== "USDT") {
      rejected.nonUsdtOrUnverifiedQuote++;
      continue;
    }
    if (market.tabdealMarketStatus !== "TRADING" || market.marketDataEligible !== true) {
      rejected.inactiveOrSpotNotAllowed++;
      continue;
    }
    const rulesReady = market.marketRulesReady === true || market.marketRules?.ready === true;
    if (!rulesReady) {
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
      symbol,
      baseAsset,
      quoteAsset: "USDT",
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
  const selected = candidates.slice(0, maxSymbols).map((row, index) => ({rank: index + 1, ...row}));
  const generatedAt = new Date(capturedAtMs).toISOString();
  return {
    schemaVersion: 1,
    watchlistType: "TABDEAL_DYNAMIC_LOCAL_LIQUIDITY_RESEARCH",
    status: selected.length ? "ready" : "no_market_passed_liquidity_gates",
    generatedAt,
    validUntil: new Date(capturedAtMs + validityMs).toISOString(),
    quoteAsset: "USDT",
    source: {
      venue: "Tabdeal",
      marketUniverse: "active_Tabdeal_Spot_USDT_exchangeInfo",
      liquidityEvidence: "Tabdeal_local_GET_depth_top_five_levels",
      ranking: "minimum_of_two_sided_top_five_quote_depth_discounted_by_spread",
      externalTurnoverUsed: false,
      externalPricesUsed: false
    },
    policy: {
      maxSymbols,
      maxBookAgeMs,
      maxSpreadBps,
      minTwoSidedTopFiveDepthUsdt,
      coreSymbolsExcluded: [...core].sort(),
      intendedUse: "incremental_market_data_and_forward_Paper_discovery_only"
    },
    coverage: {
      universeMarketCount: universe.markets.length,
      orderBookSnapshotCount: books.length,
      qualifiedCandidateCount: candidates.length,
      selectedSymbolCount: selected.length,
      capped: candidates.length > selected.length,
      rejected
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
