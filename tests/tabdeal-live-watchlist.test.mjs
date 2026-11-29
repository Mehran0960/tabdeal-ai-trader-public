import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTabdealDynamicSpotWatchlist,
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
    isSpotTradingAllowed: true,
    marketRulesReady: true,
    marketDataEligible: true,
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
  const result = buildTabdealDynamicSpotWatchlist({
    universe, books, capturedAtMs: NOW,
    maxSymbols: 10, coreSymbols: []
  });
  assert.equal(result.status, "ready");
  assert.deepEqual(result.symbols.map(x => x.symbol), ["ETHUSDT", "SOLUSDT", "BTCUSDT", "XRPUSDT"]);
  assert.equal(result.symbols[0].twoSidedDepthUsdt, 80_000);
  assert.equal(result.symbols[0].binanceHistoryAvailable, true);
  assert.equal(result.source.externalTurnoverUsed, false);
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
  const result = buildTabdealDynamicSpotWatchlist({universe, books, capturedAtMs: NOW});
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
  const result = buildTabdealDynamicSpotWatchlist({universe, books, capturedAtMs: NOW});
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
  const result = buildTabdealDynamicSpotWatchlist({
    universe, books, capturedAtMs: NOW, maxSymbols: 2, coreSymbols: []
  });
  assert.deepEqual(result.symbols.map(x => x.symbol), ["AAAUSDT", "BBBUSDT"]);
  assert.equal(result.coverage.capped, true);
  assert.equal(result.coverage.selectedSymbolCount, 2);
});

test("uses a bounded validity window and emits no execution authorization", () => {
  const result = buildTabdealDynamicSpotWatchlist({
    universe: {coverageComplete: true, markets: [market("NEWUSDT")]},
    books: [book("NEWUSDT", 2_000, 3_000, 15)],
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
    capturedAtMs: NOW
  }), /tabdeal_dynamic_watchlist_input_invalid/);
});

test("rejects duplicate market metadata rather than ranking the same symbol twice", () => {
  const result = buildTabdealDynamicSpotWatchlist({
    universe: {coverageComplete: true, markets: [market("AUSDT"), market("AUSDT")]},
    books: [book("AUSDT", 10_000, 10_000, 5)],
    capturedAtMs: NOW,
    coreSymbols: []
  });
  assert.equal(result.symbols.length, 1);
  assert.equal(result.coverage.rejected.duplicateMarket, 1);
});

test("fails closed on malformed parameters", () => {
  assert.throws(() => buildTabdealDynamicSpotWatchlist({universe: null, books: []}),
    /tabdeal_dynamic_watchlist_input_invalid/);
  assert.throws(() => buildTabdealDynamicSpotWatchlist({
    universe: {coverageComplete: true, markets: []}, books: [], capturedAtMs: NOW, maxSymbols: 101
  }), /tabdeal_dynamic_watchlist_input_invalid/);
});
