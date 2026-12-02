import test from "node:test";
import assert from "node:assert/strict";
import {
  buildVenueComparison,
  parseTimestampMs,
  normalizeBookLevels,
  calculateBookMetrics,
  statusForMarket,
  nobitexStatsKey
} from "../workers/domestic-exchange-market-shadow/index.js";

const HOUR = 3_600_000;
const now = Date.UTC(2026, 11, 2, 18, 0, 0);

function summaryRow(overrides = {}) {
  return {
    venue: "BITPIN",
    symbol: "BTC_IRT",
    base_asset: "BTC",
    quote_asset: "IRT",
    quote_unit: "TOMAN",
    snapshots: 2016,
    valid_books: 2016,
    valid_book_pct: 100,
    avg_spread_bps: 8,
    avg_bid_depth_5_quote: 1_000_000_000,
    avg_ask_depth_5_quote: 1_200_000_000,
    avg_latency_ms: 500,
    first_capture_ms: now - 167 * HOUR,
    latest_capture_ms: now,
    latest_trade_time_ms: now - 30_000,
    latest_market_status: "active",
    ...overrides
  };
}

test("normalizes Rial-denominated depth into Toman without altering spread", () => {
  const result = buildVenueComparison({
    lookbackHours: 168,
    summary: [
      summaryRow(),
      summaryRow({
        venue: "NOBITEX",
        symbol: "BTCIRT",
        quote_asset: "RIAL",
        quote_unit: "RIAL",
        avg_spread_bps: 11,
        avg_bid_depth_5_quote: 10_000_000_000,
        avg_ask_depth_5_quote: 12_000_000_000
      })
    ]
  }, now);

  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].market, "BTC/TOMAN");
  const nobitex = result.groups[0].venues.find(row => row.venue === "NOBITEX");
  assert.equal(nobitex.quoteNormalization, "RIAL_TO_TOMAN_DIVIDE_BY_10");
  assert.equal(nobitex.averageBidDepth5ComparableQuote, 1_000_000_000);
  assert.equal(nobitex.averageAskDepth5ComparableQuote, 1_200_000_000);
  assert.equal(nobitex.averageSpreadBps, 11);
  assert.equal(result.groups[0].comparisonReady, true);
});

test("keeps USDT and Toman markets in separate comparison groups", () => {
  const result = buildVenueComparison({
    lookbackHours: 168,
    summary: [
      summaryRow({quote_unit:"USDT",quote_asset:"USDT",symbol:"BTCUSDT"}),
      summaryRow({venue:"NOBITEX",quote_unit:"RIAL",quote_asset:"RIAL",symbol:"BTCIRT"})
    ]
  }, now);

  assert.deepEqual(result.groups.map(group => group.market).sort(), ["BTC/TOMAN","BTC/USDT"]);
  assert.equal(result.groups.every(group => !group.comparisonReady), true);
});

test("does not claim comparison readiness with one venue or incomplete history", () => {
  const oneVenue = buildVenueComparison({lookbackHours:168,summary:[summaryRow()]},now);
  assert.equal(oneVenue.groups[0].comparisonReady,false);
  const shortHistory = buildVenueComparison({
    lookbackHours:24,
    summary:[
      summaryRow({snapshots:288,valid_books:288,valid_book_pct:100,first_capture_ms:now-23*HOUR}),
      summaryRow({venue:"NOBITEX",snapshots:288,valid_books:288,valid_book_pct:100,first_capture_ms:now-23*HOUR})
    ]
  },now);
  assert.equal(shortHistory.groups[0].comparisonReady,false);
  assert.ok(shortHistory.groups[0].venues.every(row =>
    row.researchScreeningBlockers.includes("less_than_seven_days_of_observations")
  ));
});

test("inactive markets and poor book coverage remain ineligible", () => {
  const result = buildVenueComparison({
    lookbackHours:168,
    summary:[
      summaryRow({latest_market_status:"inactive"}),
      summaryRow({venue:"NOBITEX",quote_unit:"RIAL",quote_asset:"RIAL",
        valid_books:1000,valid_book_pct:49.6})
    ]
  },now);
  assert.equal(result.groups[0].comparisonReady,false);
  const inactive = result.groups[0].venues.find(row=>row.venue==="BITPIN");
  const thin = result.groups[0].venues.find(row=>row.venue==="NOBITEX");
  assert.ok(inactive.researchScreeningBlockers.includes("market_not_confirmed_active"));
  assert.ok(thin.researchScreeningBlockers.includes("valid_book_coverage_below_95_percent"));
});

test("comparison endpoint data never authorizes execution or claims verified fees", () => {
  const result = buildVenueComparison({
    lookbackHours:168,
    summary:[summaryRow()]
  },now);
  assert.equal(result.limitations.accountSpecificFeesIncluded,false);
  assert.equal(result.limitations.venueRankingProduced,false);
  assert.equal(result.limitations.liveRoutingAllowed,false);
  assert.equal(result.safety.ordersPlaced,0);
  assert.equal(result.safety.fundsMoved,false);
});

test("normalizes numeric, seconds, millisecond and ISO timestamps",()=>{
  assert.equal(parseTimestampMs(1796190000),1796190000000);
  assert.equal(parseTimestampMs(1796190000000),1796190000000);
  assert.equal(parseTimestampMs("2026-12-02T12:00:00Z"),Date.parse("2026-12-02T12:00:00Z"));
  assert.equal(parseTimestampMs(null),null);
});

test("normalizes and sorts book levels and rejects crossed books",()=>{
  assert.deepEqual(normalizeBookLevels([[10,2],[11,1]],"bid"),[
    {price:11,quantity:1},{price:10,quantity:2}
  ]);
  assert.equal(calculateBookMetrics([[11,1]],[[10,1]]).status,"crossed_book");
});

test("maps Nobitex stats keys by quote asset",()=>{
  assert.equal(nobitexStatsKey("RIAL"),"btc-rls");
  assert.equal(nobitexStatsKey("USDT"),"btc-usdt");
});

test("missing depth and trade timestamps remain null instead of becoming zero", () => {
  const result = buildVenueComparison({
    lookbackHours: 168,
    summary: [
      summaryRow({
        avg_bid_depth_5_quote: null,
        avg_ask_depth_5_quote: null,
        latest_trade_time_ms: null
      })
    ]
  }, now);
  const row = result.groups[0].venues[0];
  assert.equal(row.averageBidDepth5QuoteRaw, null);
  assert.equal(row.averageAskDepth5QuoteRaw, null);
  assert.equal(row.latestTradeAt, null);
  assert.equal(row.latestTradeAgeSeconds, null);
  assert.equal(row.latestTradeFreshWithin180s, false);
});

test("short requested lookback cannot pass the seven-day evidence gate", () => {
  const result = buildVenueComparison({
    lookbackHours: 24,
    summary: [
      summaryRow(),
      summaryRow({venue:"NOBITEX",quote_unit:"RIAL",quote_asset:"RIAL"})
    ]
  }, now);
  assert.equal(result.groups[0].comparisonReady, false);
  assert.ok(result.groups[0].venues.every(row =>
    row.researchScreeningBlockers.includes("requested_lookback_below_seven_days")
  ));
});
