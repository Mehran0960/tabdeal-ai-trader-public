import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTabdealDynamicSpotWatchlist,
  collectTabdealRecentTradeActivity,
  rankTabdealLocalLiquidityCandidates,
  summarizeTabdealTradeActivity,
  TABDEAL_DYNAMIC_WATCHLIST_POLICY
} from "../src/tabdeal-live-watchlist.js";

const NOW = Date.parse("2026-11-29T04:00:00.000Z");
function market(symbol, overrides = {}) {
  return {
    symbol,
    baseAsset: symbol.replace(/USDT$/, ""),
    quoteAsset: "USDT",
    quoteUnit: "USDT",
    tabdealMarketStatus: "TRADING",
    marketDataEligible: true,
    marketRulesReady: true,
    binanceHistoryAvailable: false,
    ...overrides
  };
}
function book(symbol, bidDepth, askDepth, spreadBps, overrides = {}) {
  return {
    symbol,
    status: "ok",
    quoteUnit: "USDT",
    capturedAtMs: NOW - 2_000,
    bidDepthTop5Quote: bidDepth,
    askDepthTop5Quote: askDepth,
    spreadBps,
    ...overrides
  };
}
function activity(symbol, overrides = {}) {
  return {
    symbol,
    status: "ok",
    capturedAtMs: NOW - 1_000,
    newestTradeAgeMs: 1_000,
    tradeCountLast5m: 5,
    quoteVolumeLast5mUsdt: 500,
    activityWindowComplete: true,
    ...overrides
  };
}
function trade(id, time, price = "100", qty = "1") {
  return {id: String(id), time, price, qty, isBuyerMaker: false};
}

test("ranks candidates using Tabdeal two-sided depth and spread, not external turnover", () => {
  const universe = {coverageComplete: true, markets: [
    market("BTCUSDT"),
    market("ETHUSDT", {binanceHistoryAvailable: true}),
    market("SOLUSDT"),
    market("XRPUSDT")
  ]};
  const books = [
    book("BTCUSDT", 20_000, 18_000, 5),
    book("ETHUSDT", 90_000, 80_000, 20),
    book("SOLUSDT", 35_000, 36_000, 8),
    book("XRPUSDT", 2_000, 20_000, 3)
  ];
  const tradeActivity = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"].map(s => activity(s));
  const result = buildTabdealDynamicSpotWatchlist({
    universe, books, tradeActivity, capturedAtMs: NOW,
    maxSymbols: 10, coreSymbols: []
  });
  assert.equal(result.status, "ready");
  assert.deepEqual(result.symbols.map(x => x.symbol), ["ETHUSDT", "SOLUSDT", "BTCUSDT", "XRPUSDT"]);
  assert.equal(result.symbols[0].twoSidedDepthUsdt, 80_000);
  assert.equal(result.symbols[0].binanceHistoryAvailable, true);
  assert.equal(result.source.externalTurnoverUsed, false);
  assert.equal(result.source.externalPricesUsed, false);
  assert.equal(result.safety.exchangeOrdersPlaced, 0);
});

test("excludes core symbols, IRT, inactive markets, and markets without verified order rules", () => {
  const universe = {coverageComplete: true, markets: [
    market("BTCUSDT"),
    market("GOODUSDT"),
    market("IRTUSDT", {quoteAsset: "IRT", quoteUnit: "IRT"}),
    market("OFFUSDT", {tabdealMarketStatus: "BREAK"}),
    market("RULEUSDT", {marketRulesReady: false})
  ]};
  const books = [
    book("BTCUSDT", 100_000, 100_000, 1),
    book("GOODUSDT", 4_000, 5_000, 10),
    book("IRTUSDT", 100_000, 100_000, 1),
    book("OFFUSDT", 100_000, 100_000, 1),
    book("RULEUSDT", 100_000, 100_000, 1)
  ];
  const result = buildTabdealDynamicSpotWatchlist({
    universe, books, tradeActivity: [activity("GOODUSDT")], capturedAtMs: NOW
  });
  assert.deepEqual(result.symbols.map(x => x.symbol), ["GOODUSDT"]);
  assert.equal(result.coverage.rejected.coreSymbol, 1);
  assert.equal(result.coverage.rejected.nonUsdtOrUnverifiedQuote, 1);
  assert.equal(result.coverage.rejected.inactiveOrSpotNotAllowed, 1);
  assert.equal(result.coverage.rejected.marketRulesNotReady, 1);
});

test("rejects stale, wide, shallow, duplicate, and incomplete books", () => {
  const universe = {coverageComplete: true, markets: [
    market("STALEUSDT"), market("WIDEUSDT"), market("THINUSDT"),
    market("DUPUSDT"), market("MISSINGUSDT")
  ]};
  const books = [
    book("STALEUSDT", 9_000, 9_000, 5, {capturedAtMs: NOW - 16 * 60_000}),
    book("WIDEUSDT", 9_000, 9_000, 36),
    book("THINUSDT", 999, 9_000, 5),
    book("DUPUSDT", 9_000, 9_000, 5),
    book("DUPUSDT", 9_000, 9_000, 5),
    book("INVALIDUSDT", 9_000, 9_000, 5, {status: "fetch_error"})
  ];
  const result = buildTabdealDynamicSpotWatchlist({
    universe, books, tradeActivity: [], capturedAtMs: NOW
  });
  assert.deepEqual(result.symbols, []);
  assert.equal(result.coverage.rejected.staleBook, 1);
  assert.equal(result.coverage.rejected.wideSpread, 1);
  assert.equal(result.coverage.rejected.shallowBidOrAsk, 1);
  assert.equal(result.coverage.rejected.duplicateBook, 1);
  assert.equal(result.coverage.rejected.missingOrInvalidBook, 1);
});

test("selects only the requested maximum and keeps deterministic tie ordering", () => {
  const universe = {coverageComplete: true, markets: ["AAAUSDT", "BBBUSDT", "CCCUSDT"].map(s => market(s))};
  const books = ["CCCUSDT", "BBBUSDT", "AAAUSDT"].map(s => book(s, 5_000, 5_000, 5));
  const tradeActivity = ["CCCUSDT", "BBBUSDT", "AAAUSDT"].map(s => activity(s));
  const result = buildTabdealDynamicSpotWatchlist({
    universe, books, tradeActivity, capturedAtMs: NOW,
    maxSymbols: 2, maxBookCandidates: 3, coreSymbols: []
  });
  assert.deepEqual(result.symbols.map(x => x.symbol), ["AAAUSDT", "BBBUSDT"]);
  assert.equal(result.coverage.capped, true);
  assert.equal(result.coverage.selectedSymbolCount, 2);
});

test("uses a bounded validity window and emits no execution authorization", () => {
  const result = buildTabdealDynamicSpotWatchlist({
    universe: {coverageComplete: true, markets: [market("NEWUSDT")]},
    books: [book("NEWUSDT", 2_000, 3_000, 15)],
    tradeActivity: [activity("NEWUSDT")],
    capturedAtMs: NOW
  });
  assert.equal(Date.parse(result.validUntil) - Date.parse(result.generatedAt),
    TABDEAL_DYNAMIC_WATCHLIST_POLICY.defaultValidityMs);
  assert.equal(result.policy.intendedUse, "incremental_market_data_and_forward_Paper_discovery_only");
  assert.equal(result.safety.executionAllowed, false);
  assert.equal(result.safety.liveTradingEnabled, false);
});

test("rejects a capped or incomplete point-in-time market universe", () => {
  assert.throws(() => buildTabdealDynamicSpotWatchlist({
    universe: {coverageComplete: false, markets: [market("AUSDT")]},
    books: [book("AUSDT", 10_000, 10_000, 5)],
    tradeActivity: [activity("AUSDT")], capturedAtMs: NOW
  }), /tabdeal_dynamic_watchlist_input_invalid/);
});

test("rejects duplicate market metadata rather than ranking the same symbol twice", () => {
  const result = buildTabdealDynamicSpotWatchlist({
    universe: {coverageComplete: true, markets: [market("AUSDT"), market("AUSDT")]},
    books: [book("AUSDT", 10_000, 10_000, 5)],
    tradeActivity: [activity("AUSDT")],
    capturedAtMs: NOW,
    coreSymbols: []
  });
  assert.equal(result.symbols.length, 1);
  assert.equal(result.coverage.rejected.duplicateMarket, 1);
});

test("rejects markets with stale trades, too few trades, low quote volume or a truncated activity window", () => {
  const cases = [
    activity("STALEUSDT", {newestTradeAgeMs: 181_000}),
    activity("QUIETUSDT", {tradeCountLast5m: 1}),
    activity("LOWVOLUSDT", {quoteVolumeLast5mUsdt: 99.99}),
    activity("TRUNCATEDUSDT", {activityWindowComplete: false}),
    activity("DELAYEDUSDT", {capturedAtMs: NOW - 180_000})
  ];
  const universe = {coverageComplete: true, markets: cases.map(row => market(row.symbol))};
  const books = cases.map(row => book(row.symbol, 9_000, 9_000, 5));
  const result = buildTabdealDynamicSpotWatchlist({
    universe, books, tradeActivity: cases, capturedAtMs: NOW, coreSymbols: []
  });
  assert.equal(result.symbols.length, 0);
  assert.equal(result.coverage.activityRejected.insufficientTradeCount, 1);
  assert.equal(result.coverage.activityRejected.insufficientQuoteVolume, 1);
  assert.equal(result.coverage.activityRejected.truncatedActivityWindow, 1);
  assert.equal(result.coverage.activityRejected.staleLatestTrade, 2);
});

test("summarizes only recent trades and rejects duplicate or future trade rows", () => {
  const rows = [
    trade(1, NOW - 240_000, "10", "2"),
    trade(2, NOW - 120_000, "20", "3"),
    trade(3, NOW - 5_000, "30", "1")
  ];
  const summary = summarizeTabdealTradeActivity(rows, {capturedAtMs: NOW});
  assert.equal(summary.status, "ok");
  assert.equal(summary.tradeCountLast5m, 3);
  assert.equal(summary.quoteVolumeLast5mUsdt, 110);
  assert.equal(summary.newestTradeAgeMs, 5_000);
  assert.equal(summary.activityWindowComplete, true);
  assert.equal(summarizeTabdealTradeActivity([rows[0], rows[0]], {capturedAtMs: NOW}).status, "duplicate_trade_id");
  assert.equal(summarizeTabdealTradeActivity([trade(4, NOW + 60_000)], {capturedAtMs: NOW}).status, "future_trade_timestamp");
});

test("marks a full 1,000-row page truncated when the oldest row remains inside the recent window", () => {
  const rows = Array.from({length: 1_000}, (_, i) =>
    trade(i + 1, NOW - (60_000 - i * 10), "1", "1"));
  const summary = summarizeTabdealTradeActivity(rows, {capturedAtMs: NOW});
  assert.equal(summary.pageCapped, true);
  assert.equal(summary.activityWindowComplete, false);
  assert.equal(summary.coverageStatus, "possible_truncation_inside_activity_window");
});

test("collects recent local trade activity with rate-spaced public GET requests", async () => {
  const calls = [];
  const result = await collectTabdealRecentTradeActivity({
    symbols: ["AAAUSDT", "BBBUSDT"],
    apiBase: "https://api1.tabdeal.org/r/api/v1",
    fetchImpl: async (url, init) => {
      const value = new URL(String(url));
      calls.push({value, init});
      return {ok: true, status: 200, json: async () => [trade(1, NOW - 2_000), trade(2, NOW - 1_000)]};
    },
    sleepImpl: async () => {},
    now: () => NOW,
    requestSpacingMs: 0
  });
  assert.equal(result.summary.completedSymbols, 2);
  assert.equal(result.summary.activeSymbols, 2);
  assert.equal(result.activities[0].capturedAtMs, NOW);
  assert.equal(result.activities[0].newestTradeAgeMs, 1_000);
  assert.equal(result.summary.requestCount, 2);
  assert.deepEqual(calls.map(x => x.value.searchParams.get("symbol")), ["AAAUSDT", "BBBUSDT"]);
  assert.ok(calls.every(x => x.init.method === "GET"));
});


test("ranks up to 100 locally liquid candidates without changing the book-quality gates", () => {
  const markets = [];
  const books = [];
  for (let i = 0; i < 101; i++) {
    const symbol = "COIN" + String(i).padStart(3, "0") + "USDT";
    markets.push(market(symbol));
    const depth = 2_000 + i * 100;
    books.push(book(symbol, depth, depth + 50, 10));
  }
  const result = rankTabdealLocalLiquidityCandidates({
    universe: {coverageComplete: true, markets},
    books,
    capturedAtMs: NOW,
    maxBookCandidates: 100,
    coreSymbols: []
  });
  assert.equal(result.coverage.qualifiedBookCandidateCount, 101);
  assert.equal(result.coverage.selectedBookCandidateCount, 100);
  assert.equal(result.coverage.capped, true);
  assert.equal(result.candidates[0].rank, 1);
  assert.equal(result.candidates.at(-1).rank, 100);
  assert.ok(result.candidates.every(row =>
    row.spreadBps <= TABDEAL_DYNAMIC_WATCHLIST_POLICY.maxSpreadBps &&
    row.bidDepthTop5Quote >= TABDEAL_DYNAMIC_WATCHLIST_POLICY.minTwoSidedTopFiveDepthUsdt &&
    row.askDepthTop5Quote >= TABDEAL_DYNAMIC_WATCHLIST_POLICY.minTwoSidedTopFiveDepthUsdt
  ));
});
