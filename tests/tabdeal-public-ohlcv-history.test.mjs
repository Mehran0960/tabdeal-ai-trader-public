import test from "node:test";
import assert from "node:assert/strict";

import {
  fetchTabdealPublicChartHistory,
  ingestTabdealPublicChartHistory,
  normalizeTabdealPublicChartHistory,
  shouldRunTabdealPublicChartHistoryIngest
} from "../src/tabdeal-public-ohlcv-history.js";

const HOUR = 60 * 60 * 1000;
const INTERVAL = 4 * HOUR;
const START = Date.UTC(2026, 0, 1, 0, 30);

function row(openMs, overrides = {}) {
  return {
    time: openMs / 1000,
    open: 100,
    high: 105,
    low: 98,
    close: 103,
    volume: 12.5,
    ...overrides
  };
}

function normalize(rows, nowMs = START + 10 * HOUR + 1_000, symbol = "BTCUSDT") {
  return normalizeTabdealPublicChartHistory({data: rows, no_data: false, chart_enabled: true}, {
    symbol,
    nowMs,
    fromSeconds: START / 1000,
    toSeconds: Math.floor(nowMs / 1000)
  });
}

test("preserves Tabdeal's native +30m 4h phase and excludes the forming candle", () => {
  const result = normalize([
    row(START),
    row(START + INTERVAL),
    row(START + 2 * INTERVAL),
    row(START + 3 * INTERVAL)
  ], START + 3 * INTERVAL + HOUR);

  assert.equal(result.status, "ready");
  assert.equal(result.alignmentOffsetMs, 30 * 60 * 1000);
  assert.equal(result.alignmentOffsetMinutes, 30);
  assert.equal(result.receivedCount, 4);
  assert.equal(result.closedCount, 3);
  assert.equal(result.currentCandleExcludedCount, 1);
  assert.equal(result.closedCandles.at(-1).candle_open_ms, START + 2 * INTERVAL);
  assert.equal(result.closedCandles[0].base_volume, "12.5");
  assert.equal(result.quoteUnit, "USDT");
  assert.equal(result.researchOnly, true);
  assert.equal(result.executionEligible, false);
});

test("keeps missing 4h intervals visible and breaks the contiguous tail", () => {
  const result = normalize([
    row(START),
    row(START + INTERVAL),
    row(START + 3 * INTERVAL)
  ], START + 4 * INTERVAL + 1_000);

  assert.equal(result.status, "ready");
  assert.equal(result.closedCount, 3);
  assert.equal(result.missingIntervals, 1);
  assert.equal(result.maximumGapMs, 2 * INTERVAL);
  assert.equal(result.consecutiveClosedBars, 1);
});

test("rejects duplicate timestamps and an unexpected timestamp phase change", () => {
  const duplicate = normalize([
    row(START),
    row(START + INTERVAL),
    row(START + INTERVAL)
  ], START + 3 * INTERVAL);
  assert.equal(duplicate.status, "blocked");
  assert.equal(duplicate.reason, "chart_history_duplicate_timestamp");

  const changedPhase = normalize([
    row(START),
    row(START + INTERVAL + 60_000)
  ], START + 3 * INTERVAL);
  assert.equal(changedPhase.status, "blocked");
  assert.equal(changedPhase.reason, "chart_history_timestamp_phase_changed");
});

test("rejects malformed OHLCV and never turns bad rows into valid candles", () => {
  const badOhlc = normalize([row(START, {high: 99})], START + INTERVAL + 1_000);
  assert.equal(badOhlc.status, "blocked");
  assert.equal(badOhlc.reason, "chart_history_ohlcv_invalid");

  const negativeVolume = normalize([row(START, {volume: -1})], START + INTERVAL + 1_000);
  assert.equal(negativeVolume.status, "blocked");
  assert.equal(negativeVolume.reason, "chart_history_ohlcv_invalid");
});

test("handles chart no-data and disabled responses distinctly", () => {
  const args = {symbol: "BTCUSDT", nowMs: START + INTERVAL,
    fromSeconds: START / 1000, toSeconds: (START + INTERVAL) / 1000};
  const noData = normalizeTabdealPublicChartHistory({no_data: true, data: []}, args);
  assert.equal(noData.status, "no_data");

  const disabled = normalizeTabdealPublicChartHistory({
    chart_enabled: false, chart_disable_reason: "market disabled", data: []
  }, args);
  assert.equal(disabled.status, "blocked");
  assert.equal(disabled.reason, "chart_history_disabled");
});

test("converts compact pair names to BASE_QUOTE and makes a read-only GET request", async () => {
  let requested;
  const payload = {data: [row(START)], no_data: false};
  const response = await fetchTabdealPublicChartHistory({
    symbol: "BTCUSDT",
    fromSeconds: START / 1000,
    toSeconds: (START + 2 * INTERVAL) / 1000,
    fetchImpl: async (url, options) => {
      requested = {url: new URL(url), options};
      return {ok: true, json: async () => payload};
    }
  });

  assert.equal(response, payload);
  assert.equal(requested.url.searchParams.get("symbol"), "BTC_USDT");
  assert.equal(requested.url.searchParams.get("resolution"), "240");
  assert.equal(requested.url.searchParams.get("from"), String(START / 1000));
  assert.equal(requested.url.searchParams.get("to"), String((START + 2 * INTERVAL) / 1000));
  assert.equal(requested.options.method, "GET");
});

test("runs only at the native 4h chart close phase and rejects delayed invocations", () => {
  const boundary = Date.UTC(2026, 0, 1, 4, 30);
  assert.equal(shouldRunTabdealPublicChartHistoryIngest(
    {scheduledTime: boundary}, boundary + 20_000
  ), true);
  assert.equal(shouldRunTabdealPublicChartHistoryIngest(
    {scheduledTime: boundary + 60_000}, boundary + 60_000
  ), false);
  assert.equal(shouldRunTabdealPublicChartHistoryIngest(
    {scheduledTime: boundary}, boundary + 16 * 60_000
  ), false);
  assert.equal(shouldRunTabdealPublicChartHistoryIngest({}, boundary), true);
  assert.equal(shouldRunTabdealPublicChartHistoryIngest({}, boundary + 60_000), false);
});

test("ingests closed candles in independent D1 rows and never persists a forming candle", async () => {
  const nowMs = START + 3 * INTERVAL + HOUR;
  const fromSeconds = Math.floor((nowMs - 200 * 24 * HOUR) / 1000);
  const writes = [];
  let existingRead = false;
  const DB = {
    prepare(sql) {
      const statement = {sql, args: [], bind(...args) { this.args = args; return this; }};
      statement.first = async () => {
        if (sql.includes("FROM tabdeal_public_chart_candles_4h")) {
          existingRead = true;
          return {
            candle_count: 0,
            latest_open_ms: null,
            minimum_alignment_offset_ms: null,
            maximum_alignment_offset_ms: null
          };
        }
        throw new Error("unexpected_first_query");
      };
      return statement;
    },
    async batch(statements) {
      for (const statement of statements) writes.push({sql: statement.sql, args: statement.args});
      return statements.map(() => ({meta: {changes: 1}}));
    }
  };
  const fetchImpl = async (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get("symbol"), "BTC_USDT");
    assert.equal(options.method, "GET");
    return {
      ok: true,
      json: async () => ({
        data: [
          row(START),
          row(START + INTERVAL),
          row(START + 2 * INTERVAL),
          row(START + 3 * INTERVAL)
        ],
        no_data: false,
        chart_enabled: true
      })
    };
  };

  const result = await ingestTabdealPublicChartHistory({DB}, {
    symbol: "BTCUSDT", nowMs, lookbackDays: 200, fetchImpl
  });
  assert.equal(existingRead, true);
  assert.equal(result.status, "ingested");
  assert.equal(result.receivedCount, 4);
  assert.equal(result.closedCount, 3);
  assert.equal(result.currentCandleExcludedCount, 1);
  assert.equal(result.upsertStatementsSent, 3);
  assert.equal(writes.length, 3);
  assert.ok(writes.every(item => item.sql.includes("tabdeal_public_chart_candles_4h")));
  assert.ok(writes.every(item => item.args[9] === "TABDEAL_PUBLIC_CHART_API"));
  assert.ok(writes.every(item => item.args[10] === nowMs));
  assert.ok(writes.every(item => !item.args.includes(START + 3 * INTERVAL)));
});

test("refuses unsupported quote assets and invalid historical request limits", async () => {
  const unsupported = normalizeTabdealPublicChartHistory({data: []}, {
    symbol: "BTCETH", nowMs: START + INTERVAL,
    fromSeconds: START / 1000, toSeconds: (START + INTERVAL) / 1000
  });
  assert.equal(unsupported.status, "blocked");
  assert.equal(unsupported.reason, "chart_symbol_not_supported");

  const invalidIngest = await ingestTabdealPublicChartHistory({DB: {}}, {
    symbol: "BTCUSDT", nowMs: START, lookbackDays: 241
  });
  assert.equal(invalidIngest.status, "blocked");
  assert.equal(invalidIngest.reason, "chart_history_ingest_request_invalid");
});
