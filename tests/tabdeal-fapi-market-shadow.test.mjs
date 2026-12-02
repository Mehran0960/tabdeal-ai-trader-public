import test from "node:test";
import assert from "node:assert/strict";
import worker, {runTabdealFapiCollection} from "../workers/tabdeal-fapi-market-shadow/index.js";

function makeDb() {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        sql,
        bind(...values) {
          return {sql, values};
        },
        async first() {
          return null;
        },
        async all() {
          return {results: []};
        }
      };
    },
    async batch(statements) {
      calls.push(...statements);
      return statements.map(() => ({success: true, meta: {changes: 1}}));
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

test("FAPI collector persists universe, full top-20 books, quote walks and a run summary", async () => {
  const DB = makeDb();
  const {fetchImpl, requests} = fakeFetch();
  const report = await runTabdealFapiCollection({DB}, {
    nowMs: 1796234400000,
    fetchImpl,
    rotationIntervalMinutes: 5,
    maxDepthMarkets: 44,
    concurrency: 2
  });

  assert.equal(report.status, "snapshot_complete_for_sampled_markets");
  assert.equal(report.activeMarketCount, 1);
  assert.equal(report.selectedForDepth, 1);
  assert.equal(report.validBooks, 1);
  assert.equal(report.persistedUniverseRows, 1);
  assert.equal(report.persistedBookRows, 1);
  assert.equal(report.execution.ordersSubmitted, false);
  assert.equal(requests.length, 3);

  const snapshot = DB.calls.find(x => x.sql.includes("INSERT OR REPLACE INTO tabdeal_fapi_market_snapshots"));
  assert.ok(snapshot);
  assert.equal(snapshot.values[0], "BTC_USDT");
  assert.equal(snapshot.values[4], 100);
  assert.equal(snapshot.values[5], 100.1);
  assert.ok(JSON.parse(snapshot.values[15]).length === 2);
  assert.ok(JSON.parse(snapshot.values[16]).length === 2);
  assert.ok(JSON.parse(snapshot.values[17])["2"]);
  assert.ok(DB.calls.some(x => x.sql.includes("INSERT INTO tabdeal_fapi_market_universe")));
  assert.ok(DB.calls.some(x => x.sql.includes("INSERT OR REPLACE INTO tabdeal_fapi_probe_runs")));
});

test("collector records failed books without dropping the scan run", async () => {
  const DB = makeDb();
  const {fetchImpl} = fakeFetch();
  const failingFetch = async (url, init) => {
    if (url.includes("/depth?")) return {ok: false, status: 503, json: async () => ({})};
    return fetchImpl(url, init);
  };
  const report = await runTabdealFapiCollection({DB}, {
    nowMs: 1796234400000,
    fetchImpl: failingFetch,
    maxDepthMarkets: 44
  });
  assert.equal(report.status, "no_valid_books");
  assert.equal(report.failedBooks, 1);
  assert.ok(DB.calls.some(x => x.sql.includes("INSERT OR REPLACE INTO tabdeal_fapi_market_snapshots")));
  assert.ok(DB.calls.some(x => x.sql.includes("INSERT OR REPLACE INTO tabdeal_fapi_probe_runs")));
  assert.equal(report.execution.liveTradingApproved, undefined);
});

test("HTTP endpoints are read-only and expose only market observations", async () => {
  const DB = makeDb();
  const health = await worker.fetch(new Request("https://fapi-shadow.test/health"), {DB});
  assert.equal(health.status, 200);
  const body = await health.json();
  assert.equal(body.mode, "PUBLIC_READ_ONLY");
  assert.equal(body.liveTradingEnabled, false);
  assert.equal(body.ordersSubmitted, false);

  const denied = await worker.fetch(new Request("https://fapi-shadow.test/summary", {method:"POST"}), {DB});
  assert.equal(denied.status, 405);
});
