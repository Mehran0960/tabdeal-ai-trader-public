import test from "node:test";
import assert from "node:assert/strict";
import {
  TABDEAL_FAPI_FLOW_POLICY,
  buildTabdealFapiTradeFlowIntelligence
} from "../src/tabdeal-fapi-flow-intelligence.js";

const start = Date.parse("2026-12-10T00:00:00.000Z");

function capture({
  at = start,
  direction = "BUY",
  coverage = 1,
  tradesPerMarket = 24,
  turnoverPerMarket = 200
} = {}) {
  const buyShare = direction === "BUY" ? 0.6 : 0.4;
  const buy = turnoverPerMarket * buyShare;
  const sell = turnoverPerMarket - buy;
  return {
    endedAt: new Date(at).toISOString(),
    durationMs: TABDEAL_FAPI_FLOW_POLICY.captureDurationMs,
    requestedSymbols: [...TABDEAL_FAPI_FLOW_POLICY.symbols],
    candles: TABDEAL_FAPI_FLOW_POLICY.symbols.map(symbol => ({
      symbol,
      open: "100",
      close: direction === "BUY" ? "100.1" : "99.9",
      tradeCount: tradesPerMarket,
      quoteVolume: String(turnoverPerMarket / coverage),
      reportedBuyQuoteVolume: String(buy),
      reportedSellQuoteVolume: String(sell)
    })),
    quality: {
      connectedSymbolCount: TABDEAL_FAPI_FLOW_POLICY.symbols.length,
      symbolsWithTrades: TABDEAL_FAPI_FLOW_POLICY.symbols.length
    }
  };
}

test("requires multi-market breadth and adequate side coverage before flagging flow pressure", () => {
  const report = buildTabdealFapiTradeFlowIntelligence(capture(), {
    generatedAtMs: start + 20_000
  });
  assert.equal(report.direction, "BUY");
  assert.equal(report.status, "WATCH_BUY_PRESSURE");
  assert.equal(report.confirmed, false);
  assert.equal(report.buyBreadth, 6);
  assert.equal(report.eligibleMarketCount, 6);
  assert.equal(report.aggregateAggressorDelta, 0.2);
  assert.equal(report.directionalSideCoverage, 1);
});

test("confirms direction only after a second consistent sample within the allowed interval", () => {
  const first = buildTabdealFapiTradeFlowIntelligence(capture(), {
    generatedAtMs: start + 20_000
  });
  const secondAt = start + 5 * 60_000;
  const second = buildTabdealFapiTradeFlowIntelligence(capture({at: secondAt}), {
    previousHistory: first.history,
    generatedAtMs: secondAt + 20_000
  });
  assert.equal(second.status, "CONFIRMED_BUY_PRESSURE");
  assert.equal(second.confirmed, true);
  assert.equal(second.consecutiveSamples, 2);
});

test("resets confirmation after a missed collection interval", () => {
  const first = buildTabdealFapiTradeFlowIntelligence(capture(), {
    generatedAtMs: start + 20_000
  });
  const lateAt = start + 20 * 60_000;
  const late = buildTabdealFapiTradeFlowIntelligence(capture({at: lateAt}), {
    previousHistory: first.history,
    generatedAtMs: lateAt + 20_000
  });
  assert.equal(late.status, "WATCH_BUY_PRESSURE");
  assert.equal(late.confirmed, false);
  assert.equal(late.consecutiveSamples, 1);
});

test("does not count incomplete side reports as directional market evidence", () => {
  const report = buildTabdealFapiTradeFlowIntelligence(capture({
    coverage: 0.6
  }), {generatedAtMs: start + 20_000});
  assert.equal(report.direction, "NEUTRAL");
  assert.equal(report.status, "MIXED_OR_INSUFFICIENT");
  assert.equal(report.eligibleMarketCount, 0);
  assert.equal(report.directionalSideCoverage, 0.6);
});

test("labels broad sell pressure separately and never enables execution", () => {
  const first = buildTabdealFapiTradeFlowIntelligence(capture({direction:"SELL"}), {
    generatedAtMs: start + 20_000
  });
  const secondAt = start + 5 * 60_000;
  const second = buildTabdealFapiTradeFlowIntelligence(capture({
    at:secondAt, direction:"SELL"
  }), {
    previousHistory:first.history,
    generatedAtMs:secondAt + 20_000
  });
  assert.equal(second.status, "CONFIRMED_SELL_PRESSURE");
  assert.equal(second.direction, "SELL");
  assert.equal(second.safety.liveTradingEnabled, false);
  assert.equal(second.safety.ordersSubmitted, false);
});

test("does not invent a directional signal when the sample contains no trade candles", () => {
  const report = buildTabdealFapiTradeFlowIntelligence({
    endedAt:new Date(start).toISOString(),
    requestedSymbols:[...TABDEAL_FAPI_FLOW_POLICY.symbols],
    candles:[],
    quality:{connectedSymbolCount:0,symbolsWithTrades:0}
  }, {generatedAtMs:start+1});
  assert.equal(report.direction,"NEUTRAL");
  assert.equal(report.status,"MIXED_OR_INSUFFICIENT");
  assert.equal(report.connectedMarketCount,0);
});
