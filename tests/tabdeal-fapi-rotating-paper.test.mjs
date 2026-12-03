import test from "node:test";
import assert from "node:assert/strict";
import {
  TABDEAL_FAPI_ROTATING_PAPER_POLICY,
  normalizeTabdealFapiRotatingHistory,
  runTabdealFapiRotatingPaperResearch
} from "../src/tabdeal-fapi-rotating-paper.js";
import {
  collectTabdealFapiRotatingHistory,
  collectTabdealFapiRotatingHistoryRange,
  runCli
} from "../scripts/tabdeal-fapi-rotating-paper.mjs";

const start = Date.parse("2026-12-03T00:00:00.000Z");
const rotatingSymbols = ["XAUT_USDT", "ZEC_USDT"];

function snapshot(symbol, index, {
  mid = 100 + index * 0.2,
  imbalance = 0.72,
  spreadBps = 1,
  capturedAtMs = start + index * 20 * 60_000
} = {}) {
  const bestBid = mid * (1 - spreadBps / 20_000);
  const bestAsk = mid * (1 + spreadBps / 20_000);
  const buyVwap = bestAsk * (1 + 0.1 / 10_000);
  const sellVwap = bestBid * (1 - 0.1 / 10_000);
  return {
    capturedAt: new Date(capturedAtMs).toISOString(),
    book: {
      symbol,
      status: "valid",
      bestBid,
      bestAsk,
      midPrice: mid,
      spreadBps,
      depthImbalance: imbalance,
      quoteNotionalWalks: {
        "2": {
          buy: {status: "visible_depth_covers_reference_notional", vwap: buyVwap, slippageBps: 0.1},
          sell: {status: "visible_depth_covers_reference_notional", vwap: sellVwap, slippageBps: 0.1}
        }
      }
    }
  };
}

function history(symbol, count = 12, options = {}) {
  return Array.from({length: count}, (_, index) => snapshot(symbol, index, {
    ...options,
    capturedAtMs: options.gapAt !== undefined && index >= options.gapAt
      ? start + index * 20 * 60_000 + 20 * 60_000
      : start + index * 20 * 60_000
  }));
}

test("policy uses 20-minute observed rotating cadence and stays paper-only", () => {
  assert.equal(TABDEAL_FAPI_ROTATING_PAPER_POLICY.expectedSnapshotIntervalMs, 20 * 60_000);
  assert.deepEqual(TABDEAL_FAPI_ROTATING_PAPER_POLICY.markoutHorizonsMinutes, [20, 40, 60, 240]);
  assert.equal(TABDEAL_FAPI_ROTATING_PAPER_POLICY.liveExecutionAllowed, false);
});

test("normalizes non-core USDT books, rejects core markets, invalid books and future rows", () => {
  const rows = history("ZEC_USDT", 6);
  const bad = {...rows[2], book: {...rows[2].book, bestAsk: rows[2].book.bestBid}};
  const future = snapshot("ZEC_USDT", 7, {capturedAtMs: start + 140 * 60_000});
  const result = normalizeTabdealFapiRotatingHistory({
    ZEC_USDT: [...rows.slice(0, 2), bad, ...rows.slice(3), future],
    XAUT_USDT: [],
    BTC_USDT: history("BTC_USDT", 3)
  }, {symbols: ["ZEC_USDT", "XAUT_USDT"], nowMs: start + 130 * 60_000});
  assert.equal(result.status, "ready");
  assert.equal(result.symbols.ZEC_USDT.length, 5);
  assert.equal(result.quality.invalidRows, 1);
  assert.equal(result.quality.futureRows, 1);
  assert.equal(result.quality.continuity, "observed_20m_rotating_snapshots_only_no_interpolation");
  assert.equal(normalizeTabdealFapiRotatingHistory({BTC_USDT: []}, {
    symbols: ["BTC_USDT"], nowMs: start + 1
  }).status, "blocked");
});

test("scores 20m and 40m forward markouts using visible executable bid/ask VWAP", () => {
  const rising = history("ZEC_USDT", 12, {mid: undefined});
  const normalized = normalizeTabdealFapiRotatingHistory({
    ZEC_USDT: rising,
    XAUT_USDT: history("XAUT_USDT", 12)
  }, {symbols: rotatingSymbols, nowMs: start + 240 * 60_000});
  const report = runTabdealFapiRotatingPaperResearch(normalized, {
    generatedAtMs: start + 240 * 60_000
  });
  const combined = report.strategies.find(row => row.family === "IMBALANCE_PLUS_MOMENTUM_1H");
  assert.ok(combined.candidateCount > 0);
  assert.ok(combined.completed20m > 0);
  assert.ok(combined.completed40m > 0);
  assert.equal(combined.latestCandidates[0].side, "LONG");
  assert.equal(combined.latestCandidates[0].referenceQuoteNotional, 2);
  assert.equal(combined.latestCandidates[0].markouts["20m"].positiveBeforeFees, true);
  assert.equal(report.promotionGate.liveExecutionAllowed, false);
  assert.equal(report.safety.ordersSubmitted, false);
});


test("reports raw, valid, invalid and future snapshot counts in the research artifact", () => {
  const rawRows = [
    ...history("ZEC_USDT", 4),
    {capturedAt:"not-a-timestamp",book:{}}
  ];
  const normalized = normalizeTabdealFapiRotatingHistory({
    ZEC_USDT: rawRows,
    XAUT_USDT: []
  }, {symbols:rotatingSymbols,nowMs:start+240*60_000});
  const report = runTabdealFapiRotatingPaperResearch(normalized, {
    generatedAtMs:start+240*60_000
  });

  assert.equal(report.dataset.totalSnapshots,4);
  assert.deepEqual(report.dataset.dataQuality,{
    inputRows:5,
    validRows:4,
    invalidRows:1,
    futureRows:0,
    symbolCount:2,
    symbolsWithData:1,
    expectedIntervalMs:20*60_000,
    continuity:"observed_20m_rotating_snapshots_only_no_interpolation"
  });
});

test("4h momentum uses twelve observed 20m intervals and 4h outcomes do not overlap per symbol", () => {
  const normalized = normalizeTabdealFapiRotatingHistory({
    ZEC_USDT: history("ZEC_USDT", 30),
    XAUT_USDT: history("XAUT_USDT", 30)
  }, {symbols: rotatingSymbols, nowMs: start + 600 * 60_000});
  const report = runTabdealFapiRotatingPaperResearch(normalized, {
    generatedAtMs: start + 600 * 60_000
  });
  const fourHour = report.strategies.find(row => row.family === "PRICE_MOMENTUM_4H");
  assert.equal(fourHour.momentumLookbackMinutes, 240);
  assert.ok(fourHour.candidateCount > 0);
  assert.equal(fourHour.completed240m, 2);
  assert.equal(fourHour.outcomes240m.count, 2);
  assert.ok(fourHour.latestCandidates.every(row => row.momentumLookbackMinutes === 240));
});

test("reports median, percentiles and trimmed mean to expose outlier-driven average returns", () => {
  const normalized = normalizeTabdealFapiRotatingHistory({
    ZEC_USDT: history("ZEC_USDT", 16),
    XAUT_USDT: history("XAUT_USDT", 16)
  }, {symbols: rotatingSymbols, nowMs: start + 320 * 60_000});
  const report = runTabdealFapiRotatingPaperResearch(normalized, {
    generatedAtMs: start + 320 * 60_000
  });
  const stats = report.strategies.find(row => row.family === "PRICE_MOMENTUM_1H").outcomes20m;
  assert.ok(Object.hasOwn(stats, "p10AfterBookWalkBps"));
  assert.ok(Object.hasOwn(stats, "p25AfterBookWalkBps"));
  assert.ok(Object.hasOwn(stats, "p75AfterBookWalkBps"));
  assert.ok(Object.hasOwn(stats, "p90AfterBookWalkBps"));
  assert.ok(Object.hasOwn(stats, "trimmedMeanAfterBookWalkBps"));
});

test("does not mistake 5m core-cadence data for 20m rotating-market continuity", () => {
  const fiveMinute = Array.from({length: 18}, (_, index) => snapshot("ZEC_USDT", index, {
    capturedAtMs: start + index * 5 * 60_000
  }));
  const normalized = normalizeTabdealFapiRotatingHistory({
    ZEC_USDT: fiveMinute, XAUT_USDT: []
  }, {symbols: rotatingSymbols, nowMs: start + 100 * 60_000});
  const report = runTabdealFapiRotatingPaperResearch(normalized, {
    generatedAtMs: start + 100 * 60_000
  });
  assert.equal(report.strategies.reduce((sum, row) => sum + row.candidateCount, 0), 0);
});

test("does not bridge a missed 20m rotation cycle or interpolate a forward markout", () => {
  const gapRows = history("ZEC_USDT", 10, {gapAt: 6});
  const normalized = normalizeTabdealFapiRotatingHistory({
    ZEC_USDT: gapRows, XAUT_USDT: []
  }, {symbols: rotatingSymbols, nowMs: start + 240 * 60_000});
  const report = runTabdealFapiRotatingPaperResearch(normalized, {
    generatedAtMs: start + 240 * 60_000
  });
  assert.ok(report.strategies.every(row => row.latestCandidates.every(candidate =>
    candidate.markouts["20m"] === null ||
    Date.parse(candidate.markouts["20m"].exitCapturedAt) <= Date.parse(candidate.entryAt) + 24 * 60_000
  )));
});

function dayRows(symbol, date, count = 2) {
  const dayStart = Date.parse(date+"T00:00:00.000Z");
  return Array.from({length:count},(_,index)=>snapshot(symbol,index,{
    capturedAtMs:dayStart+index*20*60_000
  }));
}

test("market collector uses the day's observed universe and never consults today's markets", async () => {
  const calls = [];
  const observedSymbols = [...rotatingSymbols, "BTC_USDT"];
  const response = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  });
  const fetched = await collectTabdealFapiRotatingHistory({
    date: "2026-12-03",
    baseUrl: "https://example.test",
    fetchImpl: async (url, options) => {
      const parsed = new URL(url);
      calls.push({url: parsed, method: options.method});
      assert.equal(parsed.pathname,"/snapshots-batch");
      assert.equal(parsed.searchParams.get("date"),"2026-12-03");
      assert.equal(parsed.searchParams.has("symbols"),false);
      return response({
        date: "2026-12-03",
        symbols: observedSymbols,
        symbolCount: observedSymbols.length,
        snapshotRuns: 2,
        snapshotsBySymbol: Object.fromEntries(observedSymbols.map(symbol =>
          [symbol,dayRows(symbol,"2026-12-03")]
        ))
      });
    }
  });
  assert.deepEqual(fetched.symbols,rotatingSymbols);
  assert.equal(fetched.symbolsByAssetUniverse,3);
  assert.equal(fetched.pointInTimeUniverse,true);
  assert.equal(fetched.sources.length,2);
  assert.ok(calls.every(call=>call.method==="GET"));
  assert.equal(calls.length,1);
});

test("multi-day collector preserves each day's observed symbols without survivorship filtering or gap filling", async () => {
  const calls = [];
  const dailySymbols = {
    "2026-12-02": ["XAUT_USDT","ZEC_USDT","BTC_USDT"],
    "2026-12-03": ["ZEC_USDT","BTC_USDT"]
  };
  const response = body => ({ok:true,status:200,json:async()=>body});
  const result = await collectTabdealFapiRotatingHistoryRange({
    date:"2026-12-03",
    days:2,
    baseUrl:"https://example.test",
    fetchImpl:async(url,options)=>{
      const parsed = new URL(url);
      calls.push({url:parsed,method:options.method});
      assert.equal(parsed.pathname,"/snapshots-batch");
      assert.equal(parsed.searchParams.has("symbols"),false);
      const date = parsed.searchParams.get("date");
      const symbols = dailySymbols[date];
      return response({
        date,
        symbols,
        symbolCount:symbols.length,
        snapshotRuns:date==="2026-12-02"?10:8,
        snapshotsBySymbol:Object.fromEntries(symbols.map(symbol=>[
          symbol,dayRows(symbol,date)
        ]))
      });
    }
  });
  assert.deepEqual(result.symbols,["XAUT_USDT","ZEC_USDT"]);
  assert.equal(result.startDate,"2026-12-02");
  assert.equal(result.endDate,"2026-12-03");
  assert.equal(result.observedDateCount,2);
  assert.equal(result.allDatesReadable,true);
  assert.equal(result.pointInTimeUniverse,true);
  assert.equal(result.histories.XAUT_USDT.length,2);
  assert.equal(result.histories.ZEC_USDT.length,4);
  assert.ok(result.histories.XAUT_USDT.every(row=>row.capturedAt.startsWith("2026-12-02")));
  assert.ok(result.histories.ZEC_USDT[0].capturedAt < result.histories.ZEC_USDT.at(-1).capturedAt);
  assert.deepEqual(result.dailyCoverage.map(row=>row.snapshotRuns),[10,8]);
  assert.equal(calls.length,2);
  assert.ok(calls.every(call=>call.method==="GET"));
  assert.ok(calls.every(call=>!call.url.pathname.endsWith("/markets")));
});

test("runner writes a sanitized research report and never unlocks live execution", async () => {
  const now = Date.parse("2026-12-03T01:00:00.000Z");
  let written = "";
  const response = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  });
  const result = await runCli({
    args: ["--date", "2026-12-03", "--days", "1", "--base-url", "https://example.test", "--output", "artifacts/paper/latest.json"],
    clock: () => now,
    fetchImpl: async url => {
      const parsed = new URL(url);
      assert.equal(parsed.pathname, "/snapshots-batch");
      assert.equal(parsed.searchParams.get("date"),"2026-12-03");
      assert.equal(parsed.searchParams.has("symbols"),false);
      return response({
        date: "2026-12-03",
        symbols: rotatingSymbols,
        symbolCount: rotatingSymbols.length,
        snapshotRuns: 0,
        snapshotsBySymbol: Object.fromEntries(rotatingSymbols.map(symbol => [symbol, []]))
      });
    },
    outputWriter: async (path, contents) => { written = contents; },
    directoryCreator: async () => {},
    logger: {log() {}}
  });
  const report = JSON.parse(written);
  assert.equal(report.collection.eligibleRotatingUsdtMarketCount, 2);
  assert.equal(report.collection.allSymbolsReadable, true);
  assert.equal(report.collection.allDatesReadable,true);
  assert.equal(report.collection.daysRequested,1);
  assert.equal(report.status, "WARMING_UP");
  assert.equal(report.promotionGate.liveExecutionAllowed, false);
  assert.equal(report.safety.fundsMoved, false);
  assert.equal(result.summary.ordersSubmitted, false);
});

test("fails closed for invalid dates and non-HTTPS sources", async () => {
  await assert.rejects(collectTabdealFapiRotatingHistory({
    date: "2026-13-40", baseUrl: "https://example.test"
  }), /date_invalid/);
  await assert.rejects(collectTabdealFapiRotatingHistory({
    date: "2026-12-03", baseUrl: "http://example.test"
  }), /base_url_invalid/);
});
