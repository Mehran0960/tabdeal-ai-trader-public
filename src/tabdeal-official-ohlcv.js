const TABDEAL_CHART_BASE = "https://api-web.tabdeal.org/r/plots/history/";

export const TABDEAL_OFFICIAL_OHLCV_INTERVALS = Object.freeze({
  "1": Object.freeze({interval: "1m", intervalMs: 60_000}),
  "5": Object.freeze({interval: "5m", intervalMs: 5 * 60_000}),
  "15": Object.freeze({interval: "15m", intervalMs: 15 * 60_000}),
  "30": Object.freeze({interval: "30m", intervalMs: 30 * 60_000}),
  "60": Object.freeze({interval: "1h", intervalMs: 60 * 60_000}),
  "120": Object.freeze({interval: "2h", intervalMs: 2 * 60 * 60_000}),
  "180": Object.freeze({interval: "3h", intervalMs: 3 * 60 * 60_000}),
  "240": Object.freeze({interval: "4h", intervalMs: 4 * 60 * 60_000}),
  "360": Object.freeze({interval: "6h", intervalMs: 6 * 60 * 60_000}),
  "480": Object.freeze({interval: "8h", intervalMs: 8 * 60 * 60_000}),
  "720": Object.freeze({interval: "12h", intervalMs: 12 * 60 * 60_000}),
  "1D": Object.freeze({interval: "1d", intervalMs: 24 * 60 * 60_000}),
  "1W": Object.freeze({interval: "1w", intervalMs: 7 * 24 * 60 * 60_000})
});

export const TABDEAL_OFFICIAL_OHLCV_RESEARCH_SYMBOLS = Object.freeze([
  "BTCIRT", "BTCUSDT",
  "ETHIRT", "ETHUSDT", "ETHBTC",
  "SOLIRT", "SOLUSDT",
  "XRPIRT", "XRPUSDT",
  "DOGEIRT", "DOGEUSDT"
]);

export const TABDEAL_OFFICIAL_OHLCV_PROFILES = Object.freeze([
  Object.freeze({resolution: "5", interval: "5m", intervalMs: 5 * 60_000, lookbackDays: 30}),
  Object.freeze({resolution: "15", interval: "15m", intervalMs: 15 * 60_000, lookbackDays: 90}),
  Object.freeze({resolution: "60", interval: "1h", intervalMs: 60 * 60_000, lookbackDays: 202}),
  Object.freeze({resolution: "240", interval: "4h", intervalMs: 4 * 60 * 60_000, lookbackDays: 202}),
  Object.freeze({resolution: "1D", interval: "1d", intervalMs: 24 * 60 * 60_000, lookbackDays: 402}),
  Object.freeze({resolution: "1W", interval: "1w", intervalMs: 7 * 24 * 60 * 60_000, lookbackDays: 1_460})
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function expandDecimalString(value) {
  const raw = typeof value === "string"
    ? value.trim()
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : "";
  const match = raw.match(/^(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
  if (!match) return null;
  const exponent = Number(match[3] || 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1_000) return null;

  const integer = match[1];
  const fraction = match[2] || "";
  const digits = integer + fraction;
  const decimalPosition = integer.length + exponent;
  let expanded;
  if (decimalPosition <= 0) {
    expanded = "0." + "0".repeat(-decimalPosition) + digits;
  } else if (decimalPosition >= digits.length) {
    expanded = digits + "0".repeat(decimalPosition - digits.length);
  } else {
    expanded = digits.slice(0, decimalPosition) + "." + digits.slice(decimalPosition);
  }

  const [whole, fractional = ""] = expanded.split(".");
  const normalizedWhole = whole.replace(/^0+(?=\d)/, "") || "0";
  return fractional ? normalizedWhole + "." + fractional : normalizedWhole;
}

function safeInteger(value) {
  const raw = expandDecimalString(value);
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const number = Number(raw);
  return Number.isSafeInteger(number) ? number : null;
}

function decimalString(value, {allowZero = false} = {}) {
  const raw = expandDecimalString(value);
  if (raw === null || (!allowZero && compareDecimal(raw, "0") <= 0)) return null;
  return raw;
}

function compareDecimal(left, right) {
  const [leftInteger, leftFraction = ""] = left.split(".");
  const [rightInteger, rightFraction = ""] = right.split(".");
  const normalizedLeftInteger = leftInteger.replace(/^0+(?=\d)/, "");
  const normalizedRightInteger = rightInteger.replace(/^0+(?=\d)/, "");
  if (normalizedLeftInteger.length !== normalizedRightInteger.length) {
    return normalizedLeftInteger.length < normalizedRightInteger.length ? -1 : 1;
  }
  if (normalizedLeftInteger !== normalizedRightInteger) {
    return normalizedLeftInteger < normalizedRightInteger ? -1 : 1;
  }
  const width = Math.max(leftFraction.length, rightFraction.length);
  const a = leftFraction.padEnd(width, "0");
  const b = rightFraction.padEnd(width, "0");
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * JSON.parse converts source decimal literals to IEEE-754 numbers and can lose
 * exchange precision. Quote every JSON number token before parsing so the
 * original numeric lexeme is retained exactly as a string.
 */
export function parseTabdealOfficialOhlcvJson(text) {
  if (typeof text !== "string" || text.length > 20_000_000) {
    fail("tabdeal_official_ohlcv_json_text_invalid");
  }
  let output = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length;) {
    const character = text[index];
    if (inString) {
      output += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      index++;
      continue;
    }
    if (character === '"') {
      inString = true;
      output += character;
      index++;
      continue;
    }
    if (character === "-" || (character >= "0" && character <= "9")) {
      const match = text.slice(index).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
      if (match) {
        output += JSON.stringify(match[0]);
        index += match[0].length;
        continue;
      }
    }
    output += character;
    index++;
  }

  try {
    return JSON.parse(output);
  } catch {
    fail("tabdeal_official_ohlcv_json_invalid");
  }
}

function fail(code) {
  throw new Error(code);
}

export function tabdealQuoteUnit(quoteAsset) {
  const quote = String(quoteAsset || "").trim().toUpperCase();
  if (quote === "IRT") return "TOMAN";
  if (quote === "USDT" || quote === "BTC") return quote;
  return "UNVERIFIED";
}

/**
 * Resolve BASE_QUOTE only from exact exchangeInfo metadata. Never infer the
 * asset split from symbol length or ticker text.
 */
export function resolveTabdealChartMarket(exchangeInfo, internalSymbol) {
  const symbol = String(internalSymbol || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{3,30}$/.test(symbol) || !Array.isArray(exchangeInfo)) {
    return {status: "invalid_market_input", symbol};
  }
  const matches = exchangeInfo.filter(row =>
    isRecord(row) &&
    String(row.symbol || "").trim().toUpperCase() === symbol
  );
  if (matches.length !== 1) {
    return {
      status: matches.length ? "duplicate_market_metadata" : "market_not_found",
      symbol,
      matchCount: matches.length
    };
  }
  const market = matches[0];
  const baseAsset = String(market.baseAsset || "").trim().toUpperCase();
  const quoteAsset = String(market.quoteAsset || "").trim().toUpperCase();
  if (!baseAsset || !quoteAsset || baseAsset + quoteAsset !== symbol) {
    return {status: "market_asset_mismatch", symbol};
  }
  if (market.status !== "TRADING" ||
      market.isSpotTradingAllowed !== true ||
      !Array.isArray(market.permissions) ||
      !market.permissions.includes("SPOT")) {
    return {status: "market_not_active_spot", symbol, baseAsset, quoteAsset};
  }
  const quoteUnit = tabdealQuoteUnit(quoteAsset);
  if (quoteUnit === "UNVERIFIED") {
    return {status: "quote_unit_not_allowlisted", symbol, baseAsset, quoteAsset};
  }
  return {
    status: "ok",
    provider: "TABDEAL",
    market: "SPOT",
    symbol,
    chartSymbol: baseAsset + "_" + quoteAsset,
    baseAsset,
    quoteAsset,
    quoteUnit
  };
}

export function buildTabdealOfficialOhlcvUrl({
  chartSymbol,
  fromSeconds,
  toSeconds,
  resolution
} = {}) {
  const normalizedSymbol = String(chartSymbol || "").trim().toUpperCase();
  const from = safeInteger(fromSeconds);
  const to = safeInteger(toSeconds);
  const interval = TABDEAL_OFFICIAL_OHLCV_INTERVALS[String(resolution)] || null;
  if (!/^[A-Z0-9]{1,20}_[A-Z0-9]{1,20}$/.test(normalizedSymbol) ||
      from === null || to === null || from <= 0 || to <= from || !interval) {
    fail("tabdeal_official_ohlcv_request_invalid");
  }
  const url = new URL(TABDEAL_CHART_BASE);
  url.searchParams.set("symbol", normalizedSymbol);
  url.searchParams.set("from", String(from));
  url.searchParams.set("to", String(to));
  url.searchParams.set("resolution", String(resolution));
  return url;
}

/**
 * Validate source order before filtering the in-progress candle. Chart
 * timestamps are not assumed to be Unix-epoch interval-aligned: observed
 * 4h bars have a stable offset. Only relative spacing is tested.
 */
export function normalizeTabdealOfficialOhlcvPayload(payload, {
  symbol,
  chartSymbol,
  baseAsset,
  quoteAsset,
  quoteUnit,
  resolution,
  capturedAtMs = Date.now()
} = {}) {
  const intervalConfig = TABDEAL_OFFICIAL_OHLCV_INTERVALS[String(resolution)];
  if (!intervalConfig || !Number.isSafeInteger(capturedAtMs) || capturedAtMs <= 0) {
    fail("tabdeal_official_ohlcv_normalization_input_invalid");
  }
  if (!isRecord(payload)) fail("tabdeal_official_ohlcv_payload_invalid");

  if (payload.chart_enabled === false) {
    return {
      status: "chart_disabled",
      reason: typeof payload.chart_disable_reason === "string"
        ? payload.chart_disable_reason.slice(0, 120)
        : null,
      candles: [],
      rawRowCount: 0,
      formingCandleCount: 0,
      quality: {continuous: false, gapCount: null, missingIntervalCount: null}
    };
  }
  if (payload.no_data === true) {
    return {
      status: "no_data",
      candles: [],
      rawRowCount: 0,
      formingCandleCount: 0,
      quality: {continuous: false, gapCount: null, missingIntervalCount: null}
    };
  }
  if (!Array.isArray(payload.data) || payload.data.length > 20_000) {
    fail("tabdeal_official_ohlcv_data_array_invalid");
  }
  if (payload.data.length === 0) {
    return {
      status: "empty",
      candles: [],
      rawRowCount: 0,
      formingCandleCount: 0,
      quality: {continuous: false, gapCount: null, missingIntervalCount: null}
    };
  }

  const intervalSeconds = intervalConfig.intervalMs / 1000;
  const normalized = [];
  let previousTimeSeconds = null;
  let gapCount = 0;
  let missingIntervalCount = 0;
  let nonAlignedGapCount = 0;

  for (let index = 0; index < payload.data.length; index++) {
    const row = payload.data[index];
    if (!isRecord(row)) fail("tabdeal_official_ohlcv_row_invalid");

    const timeSeconds = safeInteger(row.time);
    const open = decimalString(row.open);
    const high = decimalString(row.high);
    const low = decimalString(row.low);
    const close = decimalString(row.close);
    const volume = decimalString(row.volume, {allowZero: true});
    if (timeSeconds === null || timeSeconds <= 0 || timeSeconds >= 10_000_000_000 ||
        !open || !high || !low || !close || volume === null) {
      fail("tabdeal_official_ohlcv_row_fields_invalid");
    }
    if (compareDecimal(high, open) < 0 ||
        compareDecimal(high, close) < 0 ||
        compareDecimal(high, low) < 0 ||
        compareDecimal(low, open) > 0 ||
        compareDecimal(low, close) > 0 ||
        compareDecimal(low, high) > 0) {
      fail("tabdeal_official_ohlcv_ohlc_relationship_invalid");
    }
    if (timeSeconds * 1000 > capturedAtMs + 30_000) {
      fail("tabdeal_official_ohlcv_future_timestamp");
    }
    if (previousTimeSeconds !== null) {
      const difference = timeSeconds - previousTimeSeconds;
      if (difference <= 0) fail("tabdeal_official_ohlcv_timestamp_order_invalid");
      if (difference !== intervalSeconds) {
        gapCount++;
        if (difference > intervalSeconds && difference % intervalSeconds === 0) {
          missingIntervalCount += Math.max(0, difference / intervalSeconds - 1);
        } else {
          nonAlignedGapCount++;
        }
      }
    }
    previousTimeSeconds = timeSeconds;

    const openTimeMs = timeSeconds * 1000;
    normalized.push({
      recordType: "candle",
      source: "TABDEAL_OFFICIAL_OHLCV",
      provider: "TABDEAL",
      venue: "TABDEAL",
      market: "SPOT",
      symbol: String(symbol || "").toUpperCase(),
      chartSymbol: String(chartSymbol || "").toUpperCase(),
      baseAsset: String(baseAsset || "").toUpperCase(),
      quoteAsset: String(quoteAsset || "").toUpperCase(),
      quoteUnit: String(quoteUnit || tabdealQuoteUnit(quoteAsset)),
      resolution: String(resolution),
      interval: intervalConfig.interval,
      intervalMs: intervalConfig.intervalMs,
      openTimeMs,
      closeTimeMs: openTimeMs + intervalConfig.intervalMs - 1,
      open,
      high,
      low,
      close,
      volume,
      volumeUnit: "UNVERIFIED",
      capturedAtMs
    });
  }

  const closedCandles = normalized.filter(candle =>
    candle.openTimeMs + intervalConfig.intervalMs <= capturedAtMs
  );
  const formingCandleCount = normalized.length - closedCandles.length;
  return {
    status: "ok",
    candles: closedCandles,
    rawRowCount: normalized.length,
    closedCandleCount: closedCandles.length,
    formingCandleCount,
    quality: {
      continuous: gapCount === 0,
      gapCount,
      missingIntervalCount,
      nonAlignedGapCount,
      expectedIntervalSeconds: intervalSeconds,
      firstOpenTimeMs: normalized[0].openTimeMs,
      lastOpenTimeMs: normalized.at(-1).openTimeMs
    },
    provenance: {
      source: "TABDEAL_OFFICIAL_OHLCV",
      historicalBackfill: true,
      prospectiveValidationEligible: false,
      volumeUnit: "UNVERIFIED",
      executionEvidence: false
    },
    safety: {
      publicEndpointOnly: true,
      apiKeyUsed: false,
      apiSecretUsed: false,
      privateEndpointUsed: false,
      accountDataRead: false,
      ordersPlaced: 0,
      fundsMoved: false,
      liveTradingEnabled: false
    }
  };
}

export async function fetchTabdealOfficialOhlcv({
  chartSymbol,
  symbol,
  baseAsset,
  quoteAsset,
  quoteUnit,
  fromSeconds,
  toSeconds,
  resolution,
  fetchImpl = fetch,
  clock = () => Date.now(),
  timeoutMs = 12_000
} = {}) {
  const url = buildTabdealOfficialOhlcvUrl({
    chartSymbol, fromSeconds, toSeconds, resolution
  });
  // Anchor candle-closure checks before the request. A bar that closes while
  // the HTTP request is in flight must not be treated as present in its payload.
  const capturedAtMs = clock();
  const response = await fetchImpl(url, {
    method: "GET",
    headers: {accept: "application/json"},
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response || !response.ok) {
    throw new Error("tabdeal_official_ohlcv_http_" + Number(response?.status || 0));
  }
  const payload = parseTabdealOfficialOhlcvJson(await response.text());
  const normalized = normalizeTabdealOfficialOhlcvPayload(payload, {
    symbol,
    chartSymbol,
    baseAsset,
    quoteAsset,
    quoteUnit,
    resolution,
    capturedAtMs
  });
  return {
    ...normalized,
    request: {
      method: "GET",
      endpoint: "/plots/history/",
      chartSymbol,
      resolution,
      fromSeconds,
      toSeconds,
      httpStatus: response.status
    }
  };
}

export const TABDEAL_OFFICIAL_OHLCV_SAFETY_POLICY = Object.freeze({
  source: "official_public_tabdeal_spot_chart_history",
  market: "SPOT",
  liveSignalUse: false,
  prospectiveValidationEligible: false,
  strategyPromotionEligible: false,
  exchangeExecutionEligible: false,
  volumeUnit: "UNVERIFIED",
  apiKeyRequired: false,
  privateEndpointsUsed: false,
  orderSubmissionAllowed: false,
  automaticLiveTradingEnabled: false
});
