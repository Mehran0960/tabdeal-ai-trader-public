import test from "node:test";
import assert from "node:assert/strict";
import {
  dispatchTabdealAuxiliaryCollectors,
  shouldRunTabdealAuxiliaryCollectors
} from "../src/tabdeal-runtime-orchestration.js";
import fapiWorker from "../workers/tabdeal-fapi-market-shadow/index.js";

const at = (minute, second = 0) => Date.UTC(2026, 11, 9, 17, minute, second);

test("auxiliary collectors run only on five-minute UTC boundaries", () => {
  assert.equal(shouldRunTabdealAuxiliaryCollectors({scheduledTime: at(0)}), true);
  assert.equal(shouldRunTabdealAuxiliaryCollectors({scheduledTime: at(5)}), true);
  assert.equal(shouldRunTabdealAuxiliaryCollectors({scheduledTime: at(55)}), true);
  assert.equal(shouldRunTabdealAuxiliaryCollectors({scheduledTime: at(6)}), false);
  assert.equal(shouldRunTabdealAuxiliaryCollectors({scheduledTime: at(10, 1)}), true);
  assert.equal(shouldRunTabdealAuxiliaryCollectors({scheduledTime: at(11, 1)}), false);
});

test("accepts delayed delivery within a due five-minute UTC minute", () => {
  assert.equal(shouldRunTabdealAuxiliaryCollectors({scheduledTime: at(15, 17)}), true);
});

test("scheduledTime in epoch seconds is normalized", () => {
  assert.equal(
    shouldRunTabdealAuxiliaryCollectors({scheduledTime: Math.floor(at(15) / 1000)}),
    true
  );
  assert.equal(
    shouldRunTabdealAuxiliaryCollectors({scheduledTime: Math.floor(at(16) / 1000)}),
    false
  );
});

test("invalid or absent scheduledTime falls back to the supplied clock", () => {
  assert.equal(shouldRunTabdealAuxiliaryCollectors({}, at(20)), true);
  assert.equal(shouldRunTabdealAuxiliaryCollectors({scheduledTime: "bad"}, at(21)), false);
  assert.equal(shouldRunTabdealAuxiliaryCollectors({}, 0), false);
});

test("dispatch calls both private services and registers waitUntil", async () => {
  const calls = [];
  let waited = null;
  const env = {
    FAPI_MARKET_SHADOW: {
      fetch: async request => {
        calls.push({service: "fapi", method: request.method, url: request.url});
        return new Response(JSON.stringify({
          capturedAt: new Date(at(25)).toISOString(),
          activeMarketCount: 123,
          selectedForDepth: 38,
          validBooks: 38,
          failedBooks: 0,
          tradeFlow: {status:"MIXED_OR_INSUFFICIENT",direction:"NEUTRAL"},
          macroContext: {status:"DEGRADED",globalRegime:"UNCONFIRMED"},
          liveTradingEnabled: false,
          ordersSubmitted: false
        }), {status: 200, headers: {"content-type": "application/json"}});
      }
    },
    DOMESTIC_MARKET_SHADOW: {
      fetch: async request => {
        calls.push({service: "domestic", method: request.method, url: request.url});
        return new Response(JSON.stringify({status: "accepted"}), {status: 202});
      }
    }
  };
  const ctx = {waitUntil(promise) { waited = promise; }};
  const originalInfo = console.info;
  const capturedLogs = [];
  console.info = (...args) => capturedLogs.push(args);
  const result = dispatchTabdealAuxiliaryCollectors(
    {scheduledTime: at(25)}, env, ctx, at(25)
  );

  assert.equal(result.status, "scheduled");
  assert.equal(result.taskCount, 2);
  assert.ok(waited);
  try {
    await waited;
  } finally {
    console.info = originalInfo;
  }
  const fapiLog = capturedLogs.find(args => args[0] === "TABDEAL_FAPI_AUXILIARY_COLLECTOR");
  assert.ok(fapiLog);
  const fapiMetrics = JSON.parse(fapiLog[1]);
  assert.equal(fapiMetrics.activeMarketCount,123);
  assert.equal(fapiMetrics.selectedForDepth,38);
  assert.equal(fapiMetrics.validBooks,38);
  assert.equal(fapiMetrics.failedBooks,0);
  assert.equal(fapiMetrics.tradeFlowStatus,"MIXED_OR_INSUFFICIENT");
  assert.equal(fapiMetrics.tradeFlowDirection,"NEUTRAL");
  assert.equal(fapiMetrics.macroContextStatus,"DEGRADED");
  assert.equal(fapiMetrics.macroRegime,"UNCONFIRMED");
  assert.deepEqual(calls.map(x => [x.service, x.method]), [
    ["fapi", "POST"],
    ["domestic", "GET"]
  ]);
  assert.equal(calls[0].url, "https://fapi.internal/internal/run-service");
  assert.equal(calls[1].url, "https://domestic.internal/collect");
});

test("missing private bindings are reported instead of silently skipped", () => {
  const result = dispatchTabdealAuxiliaryCollectors(
    {scheduledTime: at(30)}, {}, {waitUntil() {}}, at(30)
  );
  assert.equal(result.status, "unavailable");
  assert.equal(result.taskCount, 0);
  assert.deepEqual(result.missingBindings, [
    "FAPI_MARKET_SHADOW",
    "DOMESTIC_MARKET_SHADOW"
  ]);
});

test("FAPI service route rejects non-POST requests", async () => {
  const response = await fapiWorker.fetch(
    new Request("https://fapi.internal/internal/run-service", {method: "GET"}),
    {}
  );
  assert.equal(response.status, 405);
});
