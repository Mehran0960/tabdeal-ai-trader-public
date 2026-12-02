import test from "node:test";
import assert from "node:assert/strict";
import worker, {runTabdealFapiCollection} from "../workers/tabdeal-fapi-market-shadow/index.js";

function makeKV() {
  const values = new Map();
  const calls = {puts: [], gets: [], lists: []};
  return {
    values, calls,
    async put(key, value, options) {
      calls.puts.push({key, value, options});
      values.set(key, value);
    },
    async get(key, type) {
      calls.gets.push({key, type});
      const value = values.get(key);
      if (value === undefined) return null;
      return type === "json" ? JSON.parse(value) : value;
    },
    async list({prefix = "", limit = 1000, cursor} = {}) {
      calls.lists.push({prefix, limit, cursor});
      const keys = [...values.keys()].filter(key => key.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const slice = keys.slice(start, start + limit);
      const next = start + slice.length;
      return {
        keys: slice.map(name => ({name})),
        list_complete: next >= keys.length,
        ...(next < keys.length ? {cursor: String(next)} : {})
      };
    }
  };
}

function fakeFetch() {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({url, init});
    assert.equal(init.method, "GET");
    assert.equal(Object.keys(init.headers ?? {}).some(key =>
      /authorization|api-key|signature/i.test(key)), false);
    if (url.endsWith("/ping")) {
      return {ok: true, status: 200, json: async () => ({})};
    }
    if (url.endsWith("/exchangeInfo")) {
      return {ok: true, status: 200, json: async () => ({
        symbols: [{
          symbol: "BTC_USDT", status: "TRADING", baseAsset: "BTC",
          quoteAsset: "USDT", pricePrecision: 1, quantityPrecision: 5, quotePrecision: 3
        }]
      })};
    }
    if (url.includes("/depth?symbol=BTC_USDT")) {
      return {ok: true, status: 200, json: async () => ({
        lastUpdateId: 99,
        bids: [["100", "3"], ["99", "2"]],
        asks: [["100.1", "3"], ["101", "2"]]
      })};
    }
    throw new Error("unexpected_url");
  };
  return {fetchImpl, requests};
}

test("FAPI collector writes one immutable snapshot with 14-day TTL", async () => {
  const FAPI_DATA = makeKV();
  const {fetchImpl, requests} = fakeFetch();
  const report = await runTabdealFapiCollection({FAPI_DATA}, {
    nowMs: 1796234400000,
    fetchImpl,
    rotationIntervalMinutes: 2,
    maxDepthMarkets: 44,
    concurrency: 2
  });

  assert.equal(report.status, "snapshot_complete_for_sampled_markets");
  assert.equal(report.activeMarketCount, 1);
  assert.equal(report.selectedForDepth, 1);
  assert.equal(report.validBooks, 1);
  assert.equal(report.kvWrites, 1);
  assert.equal(report.execution.ordersSubmitted, false);
  assert.equal(FAPI_DATA.calls.puts.length, 1);
  assert.equal(requests.length, 3);

  const snapshotWrite = FAPI_DATA.calls.puts[0];
  assert.ok(snapshotWrite.key.startsWith("fapi-snapshots/"));
  assert.equal(snapshotWrite.options.expirationTtl, 14 * 24 * 60 * 60);
  const stored = JSON.parse(snapshotWrite.value);
  assert.equal(stored.books[0].symbol, "BTC_USDT");
  assert.equal(stored.books[0].bidLevels.length, 2);
  assert.equal(stored.books[0].askLevels.length, 2);
  assert.equal(FAPI_DATA.values.has("fapi/latest"), false);
});

test("collector records failed books and persists the run without enabling execution", async () => {
  const FAPI_DATA = makeKV();
  const {fetchImpl} = fakeFetch();
  const failingFetch = async (url, init) => {
    if (url.includes("/depth?")) return {ok: false, status: 503, json: async () => ({})};
    return fetchImpl(url, init);
  };
  const report = await runTabdealFapiCollection({FAPI_DATA}, {
    nowMs: 1796234400000,
    fetchImpl: failingFetch,
    maxDepthMarkets: 44
  });
  assert.equal(report.status, "no_valid_books");
  assert.equal(report.failedBooks, 1);
  assert.equal(FAPI_DATA.calls.puts.length, 1);
  assert.equal(JSON.parse(FAPI_DATA.calls.puts[0].value).execution.ordersSubmitted, false);
});

test("manual run route is authenticated and read-only routes reject writes", async () => {
  const FAPI_DATA = makeKV();
  const env = {FAPI_DATA, FAPI_COLLECTOR_TOKEN:"a-secure-test-token-with-sufficient-length"};
  const unauth = await worker.fetch(new Request("https://fapi-shadow.test/internal/run", {method:"POST"}), env);
  assert.equal(unauth.status, 404);
  assert.equal(FAPI_DATA.calls.puts.length, 0);

  const denied = await worker.fetch(new Request("https://fapi-shadow.test/summary", {method:"POST"}), env);
  assert.equal(denied.status, 405);
  assert.equal(FAPI_DATA.calls.puts.length, 0);
});

test("health and markets derive latest data from the most recent snapshot key", async () => {
  const FAPI_DATA = makeKV();
  const date = new Date().toISOString().slice(0,10);
  const olderMs = Date.parse(date+"T00:00:00.000Z");
  const newerMs = olderMs + 120_000;
  const older = {
    capturedAt:new Date(olderMs).toISOString(),
    status:"snapshot_complete_for_sampled_markets",
    marketUniverse:{symbols:[{symbol:"ETH_USDT"}],quoteAssets:["USDT"]},
    books:[]
  };
  const newer = {
    capturedAt:new Date(newerMs).toISOString(),
    status:"snapshot_complete_for_sampled_markets",
    bookSummary:{validBooks:1,unavailableOrInvalidBooks:0,medianSpreadBps:0.1},
    marketUniverse:{symbols:[{symbol:"BTC_USDT"}],quoteAssets:["USDT"]},
    books:[]
  };
  FAPI_DATA.values.set("fapi-snapshots/"+date+"/"+String(olderMs).padStart(16,"0"),JSON.stringify(older));
  FAPI_DATA.values.set("fapi-snapshots/"+date+"/"+String(newerMs).padStart(16,"0"),JSON.stringify(newer));

  const health = await worker.fetch(new Request("https://fapi-shadow.test/health"), {FAPI_DATA});
  const healthBody=await health.json();
  assert.equal(healthBody.status,"snapshot_complete_for_sampled_markets");
  assert.equal(healthBody.lastRun.capturedAt,newer.capturedAt);
  assert.equal(healthBody.kvWritesPerRun,1);
  assert.equal(healthBody.dailyKvWriteBudgetAtTwoMinuteCadence,720);

  const markets = await worker.fetch(new Request("https://fapi-shadow.test/markets"), {FAPI_DATA});
  const marketBody=await markets.json();
  assert.equal(marketBody.markets[0].symbol, "BTC_USDT");
});

test("health exposes a recent scheduled failure when no snapshot has succeeded", async () => {
  const FAPI_DATA=makeKV();
  FAPI_DATA.values.set("fapi/last-error",JSON.stringify({
    at:"2026-12-02T18:00:00.000Z",
    code:"exchange_info_failed",
    message:"upstream unavailable"
  }));
  const response=await worker.fetch(new Request("https://fapi-shadow.test/health"),{FAPI_DATA});
  const result=await response.json();
  assert.equal(result.status,"last_run_failed");
  assert.equal(result.lastError.code,"exchange_info_failed");
});

test("daily summary and market history read only that day's bounded KV key set", async () => {
  const FAPI_DATA = makeKV();
  const date = "2026-12-02";
  for (let i=0;i<2;i++) {
    const report = {
      capturedAt:new Date(Date.parse(date+"T00:00:00Z")+i*120000).toISOString(),
      marketUniverse:{activeMarketCount:1,rotationSlot:i},
      books:[{symbol:"BTC_USDT",status:"valid",spreadBps:2+i}]
    };
    FAPI_DATA.values.set(
      "fapi-snapshots/"+date+"/"+String(Date.parse(report.capturedAt)).padStart(16,"0"),
      JSON.stringify(report)
    );
  }

  const summary = await worker.fetch(new Request("https://fapi-shadow.test/summary?date="+date), {FAPI_DATA});
  const summaryBody = await summary.json();
  assert.equal(summaryBody.snapshotRuns,2);
  assert.equal(summaryBody.symbols[0].samples,2);
  assert.equal(summaryBody.symbols[0].averageSpreadBps,2.5);

  const history = await worker.fetch(new Request(
    "https://fapi-shadow.test/snapshots?date="+date+"&symbol=BTC_USDT"
  ), {FAPI_DATA});
  const historyBody = await history.json();
  assert.equal(historyBody.snapshotCount,2);
  assert.equal(historyBody.snapshots[1].book.spreadBps,3);
  assert.equal(FAPI_DATA.calls.lists.length,2);
});

test("scheduled event awaits collection and persists exactly one KV key", async () => {
  const FAPI_DATA = makeKV();
  const {fetchImpl} = fakeFetch();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    await worker.scheduled({scheduledTime:1796234400000},{FAPI_DATA});
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(FAPI_DATA.calls.puts.length,1);
  assert.ok(FAPI_DATA.calls.puts[0].key.startsWith("fapi-snapshots/"));
  assert.equal(JSON.parse(FAPI_DATA.calls.puts[0].value).status,
    "snapshot_complete_for_sampled_markets");
});
