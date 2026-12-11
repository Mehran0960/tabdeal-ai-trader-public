import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTabdealOfficialOhlcvUrl,
  fetchTabdealOfficialOhlcv,
  normalizeTabdealOfficialOhlcvPayload,
  parseTabdealOfficialOhlcvJson,
  resolveTabdealChartMarket,
  TABDEAL_OFFICIAL_OHLCV_INTERVALS,
  TABDEAL_OFFICIAL_OHLCV_PROFILES,
  TABDEAL_OFFICIAL_OHLCV_SAFETY_POLICY
} from "../src/tabdeal-official-ohlcv.js";

const market = (symbol, baseAsset, quoteAsset) => ({
  symbol, baseAsset, quoteAsset, status: "TRADING",
  isSpotTradingAllowed: true, permissions: ["SPOT"]
});

const row = (time, values = {}) => ({
  time,
  open: values.open ?? 100,
  high: values.high ?? 102,
  low: values.low ?? 99,
  close: values.close ?? 101,
  volume: values.volume ?? 1.25
});

test("resolves exact exchange metadata and native Toman IRT chart symbols", () => {
  const result = resolveTabdealChartMarket([
    market("BTCUSDT", "BTC", "USDT"),
    market("BTCIRT", "BTC", "IRT"),
    market("ETHBTC", "ETH", "BTC")
  ], "BTCIRT");
  assert.equal(result.status, "ok");
  assert.equal(result.chartSymbol, "BTC_IRT");
  assert.equal(result.quoteUnit, "TOMAN");
  assert.equal(resolveTabdealChartMarket([
    market("ETHBTC", "ETH", "BTC")
  ], "ETHBTC").chartSymbol, "ETH_BTC");
});

test("fails closed on inactive, non-Spot, ambiguous, or unit-unknown metadata", () => {
  assert.equal(resolveTabdealChartMarket([
    {...market("BTCUSDT", "BTC", "USDT"), status: "HALT"}
  ], "BTCUSDT").status, "market_not_active_spot");
  assert.equal(resolveTabdealChartMarket([
    {...market("BTCUSDT", "BTC", "USDT"), permissions: ["MARGIN"]}
  ], "BTCUSDT").status, "market_not_active_spot");
  assert.equal(resolveTabdealChartMarket([
    market("BTCUSDT", "BTC", "USDT"),
    market("BTCUSDT", "BTC", "USDT")
  ], "BTCUSDT").status, "duplicate_market_metadata");
  assert.equal(resolveTabdealChartMarket([
    market("BTCUSDC", "BTC", "USDC")
  ], "BTCUSDC").status, "quote_unit_not_allowlisted");
});

test("builds the public chart URL with Unix seconds and exact resolution", () => {
  const url = buildTabdealOfficialOhlcvUrl({
    chartSymbol: "SOL_USDT",
    fromSeconds: 1000,
    toSeconds: 2000,
    resolution: "15"
  });
  assert.equal(url.origin, "https://api-web.tabdeal.org");
  assert.equal(url.pathname, "/r/plots/history/");
  assert.equal(url.searchParams.get("symbol"), "SOL_USDT");
  assert.equal(url.searchParams.get("from"), "1000");
  assert.equal(url.searchParams.get("to"), "2000");
  assert.equal(url.searchParams.get("resolution"), "15");
  assert.throws(() => buildTabdealOfficialOhlcvUrl({
    chartSymbol: "SOLUSDT", fromSeconds: 1000, toSeconds: 2000, resolution: "15"
  }), /request_invalid/);
  assert.throws(() => buildTabdealOfficialOhlcvUrl({
    chartSymbol: "SOL_USDT", fromSeconds: 2000, toSeconds: 1000, resolution: "15"
  }), /request_invalid/);
  assert.throws(() => buildTabdealOfficialOhlcvUrl({
    chartSymbol: "SOL_USDT", fromSeconds: 1000, toSeconds: 2000, resolution: "1M"
  }), /request_invalid/);
});

test("normalizes ascending contiguous rows and excludes the forming candle", () => {
  const capturedAtMs = 16_300_000;
  const intervalMs = TABDEAL_OFFICIAL_OHLCV_INTERVALS["60"].intervalMs;
  const first = 9_000_000;
  const result = normalizeTabdealOfficialOhlcvPayload({
    data: [
      row(first / 1000),
      row((first + intervalMs) / 1000),
      row((first + 2 * intervalMs) / 1000)
    ],
    no_data: false,
    chart_enabled: true
  }, {
    symbol: "BTCUSDT", chartSymbol: "BTC_USDT",
    baseAsset: "BTC", quoteAsset: "USDT", quoteUnit: "USDT",
    resolution: "60", capturedAtMs
  });

  assert.equal(result.status, "ok");
  assert.equal(result.rawRowCount, 3);
  assert.equal(result.closedCandleCount, 2);
  assert.equal(result.formingCandleCount, 1);
  assert.equal(result.quality.continuous, true);
  assert.equal(result.candles[0].source, "TABDEAL_OFFICIAL_OHLCV");
  assert.equal(result.candles[0].symbol, "BTCUSDT");
  assert.equal(result.candles[0].chartSymbol, "BTC_USDT");
  assert.equal(result.candles[0].volumeUnit, "UNVERIFIED");
  assert.equal(result.provenance.historicalBackfill, true);
  assert.equal(result.provenance.prospectiveValidationEligible, false);
  assert.equal(result.safety.ordersPlaced, 0);
});

test("tests relative interval spacing without imposing Unix epoch alignment", () => {
  const result = normalizeTabdealOfficialOhlcvPayload({
    data: [row(1_234_530), row(1_234_590)]
  }, {
    symbol: "BTCUSDT", chartSymbol: "BTC_USDT",
    baseAsset: "BTC", quoteAsset: "USDT", quoteUnit: "USDT",
    resolution: "1", capturedAtMs: 1_240_000_000
  });
  assert.equal(result.quality.continuous, true);
  assert.equal(result.quality.gapCount, 0);
});

test("reports missing bars without filling or sorting timestamp gaps", () => {
  const result = normalizeTabdealOfficialOhlcvPayload({
    data: [row(10_000), row(10_060), row(10_180)]
  }, {
    symbol: "BTCUSDT", chartSymbol: "BTC_USDT",
    baseAsset: "BTC", quoteAsset: "USDT", quoteUnit: "USDT",
    resolution: "1", capturedAtMs: 20_000_000
  });
  assert.equal(result.quality.continuous, false);
  assert.equal(result.quality.gapCount, 1);
  assert.equal(result.quality.missingIntervalCount, 1);
  assert.equal(result.candles.length, 3);
});

test("rejects duplicate, descending, or millisecond timestamps", () => {
  const options = {
    symbol: "BTCUSDT", chartSymbol: "BTC_USDT",
    baseAsset: "BTC", quoteAsset: "USDT", quoteUnit: "USDT",
    resolution: "60", capturedAtMs: 20_000_000_000_000
  };
  assert.throws(() => normalizeTabdealOfficialOhlcvPayload({
    data: [row(10_000), row(10_000)]
  }, options), /timestamp_order_invalid/);
  assert.throws(() => normalizeTabdealOfficialOhlcvPayload({
    data: [row(10_060), row(10_000)]
  }, options), /timestamp_order_invalid/);
  assert.throws(() => normalizeTabdealOfficialOhlcvPayload({
    data: [row(10_000_000_000_000)]
  }, options), /row_fields_invalid/);
});

test("rejects invalid OHLC relationships and missing volume", () => {
  const options = {
    symbol: "BTCUSDT", chartSymbol: "BTC_USDT",
    baseAsset: "BTC", quoteAsset: "USDT", quoteUnit: "USDT",
    resolution: "60", capturedAtMs: 20_000_000
  };
  assert.throws(() => normalizeTabdealOfficialOhlcvPayload({
    data: [row(10_000, {high: 98})]
  }, options), /ohlc_relationship_invalid/);
  const invalid = row(10_000);
  delete invalid.volume;
  assert.throws(() => normalizeTabdealOfficialOhlcvPayload({
    data: [invalid]
  }, options), /row_fields_invalid/);
});

test("preserves no-data and chart-disabled states", () => {
  const options = {
    symbol: "BTCUSDT", chartSymbol: "BTC_USDT",
    baseAsset: "BTC", quoteAsset: "USDT", quoteUnit: "USDT",
    resolution: "240", capturedAtMs: 20_000_000
  };
  assert.equal(normalizeTabdealOfficialOhlcvPayload({
    no_data: true, data: []
  }, options).status, "no_data");
  const disabled = normalizeTabdealOfficialOhlcvPayload({
    chart_enabled: false, chart_disable_reason: "market paused"
  }, options);
  assert.equal(disabled.status, "chart_disabled");
  assert.deepEqual(disabled.candles, []);
});

test("fetcher uses only public GET and attaches an auditable status", async () => {
  const calls = [];
  const result = await fetchTabdealOfficialOhlcv({
    chartSymbol: "ETH_USDT",
    symbol: "ETHUSDT",
    baseAsset: "ETH",
    quoteAsset: "USDT",
    quoteUnit: "USDT",
    fromSeconds: 1000,
    toSeconds: 2000,
    resolution: "60",
    clock: () => 10_000_000,
    fetchImpl: async (url, options) => {
      calls.push({url: String(url), options});
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({data: [row(9000)]})
      };
    }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.method, "GET");
  assert.equal(new URL(calls[0].url).hostname, "api-web.tabdeal.org");
  assert.equal(result.request.httpStatus, 200);
  assert.equal(result.request.method, "GET");
  assert.equal(result.safety.privateEndpointUsed, false);
  assert.equal(result.safety.liveTradingEnabled, false);
});

test("public OHLCV history never qualifies for live execution", () => {
  assert.equal(TABDEAL_OFFICIAL_OHLCV_SAFETY_POLICY.liveSignalUse, false);
  assert.equal(TABDEAL_OFFICIAL_OHLCV_SAFETY_POLICY.prospectiveValidationEligible, false);
  assert.equal(TABDEAL_OFFICIAL_OHLCV_SAFETY_POLICY.exchangeExecutionEligible, false);
  assert.equal(TABDEAL_OFFICIAL_OHLCV_SAFETY_POLICY.orderSubmissionAllowed, false);
});

test("research collection profiles include intraday and multi-horizon native Tabdeal candles", () => {
  assert.deepEqual(TABDEAL_OFFICIAL_OHLCV_PROFILES.map(row => row.resolution), [
    "5", "15", "60", "240", "1D", "1W"
  ]);
  assert.equal(TABDEAL_OFFICIAL_OHLCV_PROFILES.find(row => row.resolution === "1W").lookbackDays, 1_460);
  assert.equal(TABDEAL_OFFICIAL_OHLCV_INTERVALS["1W"].interval, "1w");
  assert.equal(TABDEAL_OFFICIAL_OHLCV_PROFILES.find(row => row.resolution === "5").lookbackDays, 30);
  assert.equal(TABDEAL_OFFICIAL_OHLCV_PROFILES.find(row => row.resolution === "15").lookbackDays, 90);
  assert.equal(TABDEAL_OFFICIAL_OHLCV_PROFILES.find(row => row.resolution === "240").lookbackDays, 202);
  assert.equal(TABDEAL_OFFICIAL_OHLCV_PROFILES.find(row => row.resolution === "1D").lookbackDays, 402);
});

test("preserves exact decimal lexemes from JSON without IEEE-754 rounding", () => {
  const raw = '{"chart_enabled":true,"data":[{"time":1234567890,"open":60000.12345678901234567890,"high":60000.12345678901234567892,"low":60000.12345678901234567889,"close":60000.12345678901234567891,"volume":0.000000000000000000123456}],"label":"literal 123:456"}';
  const parsed = parseTabdealOfficialOhlcvJson(raw);
  assert.equal(parsed.data[0].time, "1234567890");
  assert.equal(parsed.data[0].open, "60000.12345678901234567890");
  assert.equal(parsed.data[0].volume, "0.000000000000000000123456");
  assert.equal(parsed.label, "literal 123:456");
});

test("validates and stores high-precision OHLCV values using exact decimal comparisons", () => {
  const result = normalizeTabdealOfficialOhlcvPayload({
    data: [row(9000, {
      open: "60000.12345678901234567890",
      high: "60000.12345678901234567892",
      low: "60000.12345678901234567889",
      close: "60000.12345678901234567891",
      volume: "0.000000000000000000123456"
    })]
  }, {
    symbol: "BTCUSDT", chartSymbol: "BTC_USDT",
    baseAsset: "BTC", quoteAsset: "USDT", quoteUnit: "USDT",
    resolution: "1", capturedAtMs: 10_000_000
  });
  assert.equal(result.candles.length, 1);
  assert.equal(result.candles[0].open, "60000.12345678901234567890");
  assert.equal(result.candles[0].close, "60000.12345678901234567891");
  assert.equal(result.candles[0].volume, "0.000000000000000000123456");

  assert.throws(() => normalizeTabdealOfficialOhlcvPayload({
    data: [row(9000, {
      open: "60000.12345678901234567890",
      high: "60000.12345678901234567890",
      low: "60000.12345678901234567880",
      close: "60000.12345678901234567891",
      volume: "0.000000000000000000123456"
    })]
  }, {
    symbol: "BTCUSDT", chartSymbol: "BTC_USDT",
    baseAsset: "BTC", quoteAsset: "USDT", quoteUnit: "USDT",
    resolution: "1", capturedAtMs: 10_000_000
  }), /ohlc_relationship_invalid/);
});

test("rejects empty or non-decimal raw OHLCV strings instead of coercing them to zero", () => {
  assert.throws(() => normalizeTabdealOfficialOhlcvPayload({
    data: [row(9000, {open: "", volume: " "})]
  }, {
    symbol: "BTCUSDT", chartSymbol: "BTC_USDT",
    baseAsset: "BTC", quoteAsset: "USDT", quoteUnit: "USDT",
    resolution: "1", capturedAtMs: 10_000_000
  }), /row_fields_invalid/);
});

test("expands scientific JSON decimals exactly before validation", () => {
  const parsed = parseTabdealOfficialOhlcvJson(
    '{"data":[{"time":1234567890,"open":1.234567890123456789e-10,"high":1.234567890123456790e-10,"low":1.234567890123456788e-10,"close":1.234567890123456789e-10,"volume":1e-12}]}'
  );
  const result = normalizeTabdealOfficialOhlcvPayload(parsed, {
    symbol: "BTCUSDT", chartSymbol: "BTC_USDT",
    baseAsset: "BTC", quoteAsset: "USDT", quoteUnit: "USDT",
    resolution: "1", capturedAtMs: 2_000_000_000_000
  });
  assert.equal(result.candles[0].open, "0.0000000001234567890123456789");
  assert.equal(result.candles[0].high, "0.0000000001234567890123456790");
  assert.equal(result.candles[0].volume, "0.000000000001");
});
