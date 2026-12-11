import test from "node:test";
import assert from "node:assert/strict";
import {
  validateTabdealRuntimeWatchlist,
  TABDEAL_DYNAMIC_WATCHLIST_RUNTIME_POLICY
} from "../src/tabdeal-dynamic-watchlist.js";

const NOW = Date.parse("2026-11-29T04:30:00.000Z");
function payload(overrides = {}) {
  const generatedAt = new Date(NOW - 60_000).toISOString();
  return {
    schemaVersion: 2,
    watchlistType: "TABDEAL_DYNAMIC_LOCAL_LIQUIDITY_AND_TRADE_ACTIVITY_RESEARCH",
    status: "ready",
    generatedAt,
    validUntil: new Date(NOW + 7 * 60 * 60_000).toISOString(),
    quoteAsset: "USDT",
    source: {
      venue: "Tabdeal",
      marketUniverse: "active_Tabdeal_Spot_USDT_exchangeInfo",
      liquidityEvidence: "Tabdeal_local_GET_depth_top_five_levels",
      activityEvidence: "Tabdeal_local_GET_trades_last_five_minutes",
      externalTurnoverUsed: false,
      externalPricesUsed: false
    },
    coverage: {selectedSymbolCount: 1, activityQualifiedCount: 1, selectedBookCandidateCount: 1},
    symbols: [{
      rank: 1, symbol: "SUIUSDT", baseAsset: "SUI", quoteAsset: "USDT",
      marketRulesReady: true, activityWindowComplete: true,
      spreadBps: 20, twoSidedDepthUsdt: 20_000, bookAgeMs: 30_000,
      latestTradeAgeMs: 20_000, tradeCountLast5m: 15,
      quoteVolumeLast5mUsdt: 50_000
    }],
    safety: {
      marketDataOnly: true, privateAccountDataUsed: false,
      tradeAuthorization: false, executionAllowed: false,
      liveTradingEnabled: false, exchangeOrdersPlaced: 0, fundsMoved: false
    },
    ...overrides
  };
}

test("accepts a current research-only local-liquidity and trade-activity shortlist", () => {
  const result = validateTabdealRuntimeWatchlist(payload(), {nowMs: NOW});
  assert.equal(result.status, "ready");
  assert.deepEqual(result.symbols, ["SUIUSDT"]);
  assert.equal(result.executionAllowed, false);
  assert.equal(result.liveTradingEnabled, false);
});

test("rejects stale, future, or overlong watchlist validity windows", () => {
  assert.throws(() => validateTabdealRuntimeWatchlist(payload({
    generatedAt: new Date(NOW - 9 * 60 * 60_000).toISOString()
  }), {nowMs: NOW}), /stale_or_invalid_time/);
  assert.throws(() => validateTabdealRuntimeWatchlist(payload({
    generatedAt: new Date(NOW + 60_000).toISOString()
  }), {nowMs: NOW}), /stale_or_invalid_time/);
  assert.throws(() => validateTabdealRuntimeWatchlist(payload({
    validUntil: new Date(NOW + 9 * 60 * 60_000).toISOString()
  }), {nowMs: NOW}), /stale_or_invalid_time/);
});

test("rejects unverified safety flags, duplicate symbols, and malformed coverage", () => {
  assert.throws(() => validateTabdealRuntimeWatchlist(payload({
    safety: {...payload().safety, executionAllowed: true}
  }), {nowMs: NOW}), /safety_contract_invalid/);
  assert.throws(() => validateTabdealRuntimeWatchlist(payload({
    symbols: [...payload().symbols, ...payload().symbols],
    coverage: {selectedSymbolCount: 2, activityQualifiedCount: 2, selectedBookCandidateCount: 2}
  }), {nowMs: NOW}), /symbol_contract_invalid/);
  assert.throws(() => validateTabdealRuntimeWatchlist(payload({
    coverage: {selectedSymbolCount: 2, activityQualifiedCount: 1, selectedBookCandidateCount: 2}
  }), {nowMs: NOW}), /coverage_invalid/);
});

test("rejects symbols without current two-sided depth and local trade activity", () => {
  for (const changes of [
    {spreadBps: 36}, {twoSidedDepthUsdt: 999}, {bookAgeMs: 900_001},
    {latestTradeAgeMs: 180_001}, {tradeCountLast5m: 1},
    {quoteVolumeLast5mUsdt: 99}, {activityWindowComplete: false},
    {marketRulesReady: false}
  ]) {
    const row = {...payload().symbols[0], ...changes};
    assert.throws(() => validateTabdealRuntimeWatchlist(payload({symbols: [row]}), {nowMs: NOW}));
  }
});

test("validates the 20-symbol discovery ceiling but selects only the top two Paper canaries", () => {
  const rows = Array.from({length: TABDEAL_DYNAMIC_WATCHLIST_RUNTIME_POLICY.maxSymbols + 1}, (_, i) => ({
    ...payload().symbols[0], rank: i + 1, symbol: "A" + i + "USDT", baseAsset: "A" + i
  }));
  const twenty = rows.slice(0, TABDEAL_DYNAMIC_WATCHLIST_RUNTIME_POLICY.maxSymbols);
  const accepted = validateTabdealRuntimeWatchlist(payload({
    symbols: twenty,
    coverage: {selectedSymbolCount: twenty.length, activityQualifiedCount: twenty.length, selectedBookCandidateCount: twenty.length}
  }), {nowMs: NOW});
  assert.equal(accepted.symbols.length, 2);
  assert.deepEqual(accepted.symbols, ["A0USDT", "A1USDT"]);
  assert.throws(() => validateTabdealRuntimeWatchlist(payload({
    symbols: rows,
    coverage: {selectedSymbolCount: rows.length, activityQualifiedCount: rows.length, selectedBookCandidateCount: rows.length}
  }), {nowMs: NOW}), /schema_invalid/);
});


test("accepts selected symbols ranked anywhere in the 100-book-candidate shortlist", () => {
  const ranked50 = {
    ...payload().symbols[0],
    rank: 100,
    symbol: "MINAUSDT",
    baseAsset: "MINA",
    spreadBps: 33.397559,
    twoSidedDepthUsdt: 8949.043734,
    bookAgeMs: 105649,
    latestTradeAgeMs: 161324,
    tradeCountLast5m: 2,
    quoteVolumeLast5mUsdt: 120.092333
  };
  const accepted = validateTabdealRuntimeWatchlist(payload({symbols:[ranked50]}), {nowMs:NOW});
  assert.deepEqual(accepted.symbols, ["MINAUSDT"]);
  assert.equal(accepted.executionAllowed, false);
  assert.throws(() => validateTabdealRuntimeWatchlist(payload({
    symbols:[{...ranked50,rank:101}]
  }), {nowMs:NOW}), /symbol_quality_invalid/);
});


test("accepts an explicit empty-selection outcome and retries it on a short cache window", () => {
  const emptyPayload = payload({
    status: "no_market_passed_book_and_activity_gates",
    symbols: [],
    coverage: {selectedSymbolCount: 0, activityQualifiedCount: 0, selectedBookCandidateCount: 60},
    validUntil: new Date(NOW + 7 * 60 * 60_000).toISOString()
  });
  const observedAt = NOW + 60 * 60_000;
  const result = validateTabdealRuntimeWatchlist(emptyPayload, {nowMs: observedAt});
  assert.equal(result.status, "no_qualifying_dynamic_symbols");
  assert.deepEqual(result.symbols, []);
  assert.equal(result.executionAllowed, false);
  assert.equal(result.liveTradingEnabled, false);
  assert.equal(result.generatedAtMs, Date.parse(emptyPayload.generatedAt));
  assert.equal(result.validUntilMs, observedAt +
    TABDEAL_DYNAMIC_WATCHLIST_RUNTIME_POLICY.emptySelectionMaxAgeMs);
  assert.throws(() => validateTabdealRuntimeWatchlist(payload({
    status: "no_market_passed_book_and_activity_gates"
  }), {nowMs: NOW}), /schema_invalid/);
});


test("reads only the public signal-history watchlist and keeps its strict eight-hour freshness gate", () => {
  const policy = TABDEAL_DYNAMIC_WATCHLIST_RUNTIME_POLICY;
  assert.equal(
    policy.sourceUrl,
    "https://raw.githubusercontent.com/Mehran0960/tabdeal-ai-trader-public/signal-history/data/dynamic-tabdeal-rotation-universe/latest-watchlist.json"
  );
  assert.equal(policy.maxAgeMs, 8 * 60 * 60_000);
  assert.equal(policy.maxRuntimeSymbols, 2);
  assert.equal(policy.maxBookAgeMs, 15 * 60_000);
  assert.equal(policy.maxLatestTradeAgeMs, 3 * 60_000);
});
