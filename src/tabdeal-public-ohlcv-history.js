const FOUR_HOUR_MS = 4 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_ENDPOINT = "https://api-web.tabdeal.org/r/plots/history/";
const MAX_ROWS = 5_000;
const MAX_CAPTURE_LAG_MS = 15 * MINUTE_MS;

export const TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY = Object.freeze({
  source: "TABDEAL_PUBLIC_CHART_API",
  endpoint: DEFAULT_ENDPOINT,
  interval: "4h",
  resolution: 240,
  intervalMs: FOUR_HOUR_MS,
  defaultLookbackDays: 200,
  slowTrendLookbackBars: 1_200,
  maximumHistoryStalenessMs: 12 * 60 * 60 * 1000,
  maximumProspectiveCaptureLagMs: MAX_CAPTURE_LAG_MS,
  allowedQuoteAssets: Object.freeze(["USDT", "IRT"]),
  executionEligible: false
});

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

function normalizeChartSymbol(value) {
  const raw = String(value ?? "").trim().toUpperCase();
  const compact = raw.replace("_", "");
  const quoteAsset = compact.endsWith("USDT") ? "USDT" :
    compact.endsWith("IRT") ? "IRT" : null;
  if (!quoteAsset) return null;
  const baseAsset = compact.slice(0, -quoteAsset.length);
  if (!/^[A-Z0-9]{2,18}$/.test(baseAsset)) return null;
  return {symbol: compact, chartSymbol: baseAsset + "_" + quoteAsset, baseAsset, quoteAsset};
}

function decimalValue(value, {allowZero = false} = {}) {
  if ((typeof value !== "string" && typeof value !== "number") ||
      (typeof value === "string" && !value.trim())) return null;
  const text = String(value).trim();
  const number = Number(text);
  if (!Number.isFinite(number) || (allowZero ? number < 0 : number <= 0)) return null;
  return {text, number};
}

function invalid(reason, extra = {}) {
  return {
    status: "blocked",
    reason,
    source: TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.source,
    researchOnly: true,
    executionEligible: false,
    closedCandles: [],
    ...extra
  };
}

/**
 * Normalize Tabdeal chart OHLCV without re-bucketing timestamps.
 * Tabdeal's 4h chart bars may use a non-UTC-midnight phase (observed +30m).
 * Missing intervals stay missing; the currently forming candle is never stored.
 */
export function normalizeTabdealPublicChartHistory(payload, {
  symbol,
  nowMs = Date.now(),
  fromSeconds,
  toSeconds
} = {}) {
  const market = normalizeChartSymbol(symbol);
  if (!market) return invalid("chart_symbol_not_supported");
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0 ||
      !Number.isSafeInteger(fromSeconds) || fromSeconds <= 0 ||
      !Number.isSafeInteger(toSeconds) || toSeconds <= fromSeconds) {
    return invalid("chart_history_window_invalid");
  }
  if (!isRecord(payload)) return invalid("chart_history_payload_invalid");
  if (payload.chart_enabled === false) {
    return invalid("chart_history_disabled", {chartDisableReason: String(payload.chart_disable_reason || "").slice(0, 120)});
  }
  if (payload.no_data === true) {
    return {
      status: "no_data",
      reason: "chart_history_no_data",
      source: TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.source,
      symbol: market.symbol,
      chartSymbol: market.chartSymbol,
      quoteAsset: market.quoteAsset,
      quoteUnit: market.quoteAsset === "IRT" ? "TOMAN" : "USDT",
      receivedCount: 0,
      closedCount: 0,
      closedCandles: [],
      researchOnly: true,
      executionEligible: false
    };
  }
  if (!Array.isArray(payload.data) || payload.data.length > MAX_ROWS) {
    return invalid("chart_history_rows_invalid");
  }
  if (payload.data.length === 0) return invalid("chart_history_empty_without_no_data_flag");

  const fromMs = fromSeconds * 1000;
  const toMs = toSeconds * 1000;
  const parsed = [];
  let alignmentOffsetMs = null;

  for (let index = 0; index < payload.data.length; index++) {
    const row = payload.data[index];
    if (!isRecord(row)) return invalid("chart_history_row_invalid", {rowIndex: index});
    const timeSeconds = Number(row.time);
    if (!Number.isSafeInteger(timeSeconds) || timeSeconds <= 0) {
      return invalid("chart_history_timestamp_invalid", {rowIndex: index});
    }
    const openMs = timeSeconds * 1000;
    if (!Number.isSafeInteger(openMs) || openMs < fromMs || openMs > toMs ||
        openMs > nowMs + 30_000) {
      return invalid("chart_history_timestamp_out_of_range", {rowIndex: index});
    }
    const open = decimalValue(row.open);
    const high = decimalValue(row.high);
    const low = decimalValue(row.low);
    const close = decimalValue(row.close);
    const volume = decimalValue(row.volume, {allowZero: true});
    if (![open, high, low, close, volume].every(Boolean) ||
        high.number < Math.max(open.number, close.number, low.number) ||
        low.number > Math.min(open.number, close.number, high.number)) {
      return invalid("chart_history_ohlcv_invalid", {rowIndex: index});
    }
    const phase = openMs % FOUR_HOUR_MS;
    if (alignmentOffsetMs === null) alignmentOffsetMs = phase;
    if (phase !== alignmentOffsetMs) {
      return invalid("chart_history_timestamp_phase_changed", {rowIndex: index});
    }
    parsed.push({
      symbol: market.symbol,
      candle_open_ms: openMs,
      candle_close_ms: openMs + FOUR_HOUR_MS,
      open_price: open.text,
      high_price: high.text,
      low_price: low.text,
      close_price: close.text,
      base_volume: volume.text,
      alignment_offset_ms: phase
    });
  }

  parsed.sort((a, b) => a.candle_open_ms - b.candle_open_ms);
  for (let index = 1; index < parsed.length; index++) {
    const difference = parsed[index].candle_open_ms - parsed[index - 1].candle_open_ms;
    if (difference === 0) return invalid("chart_history_duplicate_timestamp", {rowIndex: index});
    if (difference % FOUR_HOUR_MS !== 0) {
      return invalid("chart_history_irregular_timestamp_gap", {rowIndex: index});
    }
  }

  const closedCandles = parsed.filter(row => row.candle_close_ms <= nowMs);
  const currentCandleCount = parsed.length - closedCandles.length;
  let missingIntervals = 0;
  let maximumGapMs = 0;
  for (let index = 1; index < closedCandles.length; index++) {
    const difference = closedCandles[index].candle_open_ms - closedCandles[index - 1].candle_open_ms;
    maximumGapMs = Math.max(maximumGapMs, difference);
    missingIntervals += Math.max(0, Math.round(difference / FOUR_HOUR_MS) - 1);
  }

  let consecutiveClosedBars = closedCandles.length ? 1 : 0;
  for (let index = closedCandles.length - 1; index > 0; index--) {
    if (closedCandles[index].candle_open_ms - closedCandles[index - 1].candle_open_ms !== FOUR_HOUR_MS) break;
    consecutiveClosedBars++;
  }

  return {
    status: "ready",
    source: TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.source,
    symbol: market.symbol,
    chartSymbol: market.chartSymbol,
    baseAsset: market.baseAsset,
    quoteAsset: market.quoteAsset,
    quoteUnit: market.quoteAsset === "IRT" ? "TOMAN" : "USDT",
    resolution: TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.resolution,
    intervalMs: FOUR_HOUR_MS,
    alignmentOffsetMs,
    alignmentOffsetMinutes: alignmentOffsetMs / MINUTE_MS,
    requestedFromSeconds: fromSeconds,
    requestedToSeconds: toSeconds,
    receivedCount: parsed.length,
    closedCount: closedCandles.length,
    currentCandleExcludedCount: currentCandleCount,
    missingIntervals,
    maximumGapMs,
    consecutiveClosedBars,
    closedCandles,
    firstClosedOpenMs: closedCandles[0]?.candle_open_ms ?? null,
    latestClosedOpenMs: closedCandles.at(-1)?.candle_open_ms ?? null,
    latestClosedAtMs: closedCandles.at(-1)?.candle_close_ms ?? null,
    researchOnly: true,
    executionEligible: false
  };
}

export async function fetchTabdealPublicChartHistory({
  symbol,
  fromSeconds,
  toSeconds,
  endpoint = DEFAULT_ENDPOINT,
  fetchImpl = fetch,
  timeoutMs = 12_000
} = {}) {
  const market = normalizeChartSymbol(symbol);
  if (!market) throw new Error("chart_symbol_not_supported");
  if (!Number.isSafeInteger(fromSeconds) || fromSeconds <= 0 ||
      !Number.isSafeInteger(toSeconds) || toSeconds <= fromSeconds) {
    throw new Error("chart_history_window_invalid");
  }
  const url = new URL(endpoint);
  url.searchParams.set("symbol", market.chartSymbol);
  url.searchParams.set("from", String(fromSeconds));
  url.searchParams.set("to", String(toSeconds));
  url.searchParams.set("resolution", "240");
  const response = await fetchImpl(url.toString(), {
    method: "GET",
    headers: {accept: "application/json"},
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response?.ok) throw new Error("tabdeal_chart_history_http_" + (response?.status ?? 0));
  return response.json();
}

/** Trigger after each Tabdeal chart candle closes at the observed :30 UTC phase. */
export function shouldRunTabdealPublicChartHistoryIngest(event = {}, nowMs = Date.now()) {
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) return false;
  const raw = Number(event?.scheduledTime);
  const scheduledMs = Number.isFinite(raw) && raw > 0
    ? (raw < 1_000_000_000_000 ? raw * 1000 : raw)
    : nowMs;
  if (!Number.isSafeInteger(Math.trunc(scheduledMs))) return false;
  const minuteStart = Math.floor(scheduledMs / MINUTE_MS) * MINUTE_MS;
  const delay = nowMs - minuteStart;
  const shifted = ((minuteStart - 30 * MINUTE_MS) % FOUR_HOUR_MS + FOUR_HOUR_MS) % FOUR_HOUR_MS;
  return shifted === 0 && delay >= 0 && delay <= 15 * MINUTE_MS;
}

export async function ingestTabdealPublicChartHistory(env, {
  symbol,
  nowMs = Date.now(),
  lookbackDays = TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.defaultLookbackDays,
  fetchImpl = fetch,
  endpoint = DEFAULT_ENDPOINT
} = {}) {
  const market = normalizeChartSymbol(symbol);
  if (!market || !Number.isSafeInteger(nowMs) || nowMs <= 0 ||
      !Number.isSafeInteger(lookbackDays) || lookbackDays < 30 || lookbackDays > 240 ||
      !env?.DB?.prepare || !env?.DB?.batch) {
    return {status: "blocked", reason: "chart_history_ingest_request_invalid",
      symbol: market?.symbol ?? String(symbol ?? "").toUpperCase(), researchOnly: true, executionEligible: false};
  }

  const existing = await env.DB.prepare(
    "SELECT COUNT(*) AS candle_count,MAX(candle_open_ms) AS latest_open_ms," +
    "MIN(alignment_offset_ms) AS minimum_alignment_offset_ms," +
    "MAX(alignment_offset_ms) AS maximum_alignment_offset_ms " +
    "FROM tabdeal_public_chart_candles_4h WHERE symbol=?"
  ).bind(market.symbol).first();

  const existingCount = Number(existing?.candle_count || 0);
  const existingLatestOpenMs = existing?.latest_open_ms === null ||
    existing?.latest_open_ms === undefined ? null : Number(existing.latest_open_ms);
  const oldMinimumPhase = existing?.minimum_alignment_offset_ms === null ||
    existing?.minimum_alignment_offset_ms === undefined ? null : Number(existing.minimum_alignment_offset_ms);
  const oldMaximumPhase = existing?.maximum_alignment_offset_ms === null ||
    existing?.maximum_alignment_offset_ms === undefined ? null : Number(existing.maximum_alignment_offset_ms);
  if (!Number.isSafeInteger(existingCount) || existingCount < 0 ||
      (existingCount > 0 && (!Number.isSafeInteger(existingLatestOpenMs) ||
        !Number.isSafeInteger(oldMinimumPhase) || oldMinimumPhase !== oldMaximumPhase))) {
    return {status: "blocked", reason: "chart_history_existing_archive_invalid",
      symbol: market.symbol, researchOnly: true, executionEligible: false};
  }

  const toSeconds = Math.floor(nowMs / 1000);
  const oldestAllowedSeconds = Math.floor((nowMs - lookbackDays * DAY_MS) / 1000);
  const overlapSeconds = (2 * FOUR_HOUR_MS) / 1000;
  const fromSeconds = existingCount > 0
    ? Math.max(oldestAllowedSeconds, Math.floor(existingLatestOpenMs / 1000) - overlapSeconds)
    : oldestAllowedSeconds;
  if (fromSeconds >= toSeconds) {
    return {status: "blocked", reason: "chart_history_incremental_window_invalid",
      symbol: market.symbol, researchOnly: true, executionEligible: false};
  }

  const payload = await fetchTabdealPublicChartHistory({
    symbol: market.symbol, fromSeconds, toSeconds, endpoint, fetchImpl
  });
  const normalized = normalizeTabdealPublicChartHistory(payload, {
    symbol: market.symbol, nowMs, fromSeconds, toSeconds
  });
  if (normalized.status !== "ready") {
    return {...normalized, existingCount, upsertStatementsSent: 0};
  }
  if (existingCount > 0 && normalized.alignmentOffsetMs !== oldMinimumPhase) {
    return {status: "blocked", reason: "chart_history_alignment_changed",
      symbol: market.symbol, priorAlignmentOffsetMs: oldMinimumPhase,
      receivedAlignmentOffsetMs: normalized.alignmentOffsetMs,
      receivedCount: normalized.receivedCount, upsertStatementsSent: 0,
      researchOnly: true, executionEligible: false};
  }

  const statements = normalized.closedCandles.map(candle => env.DB.prepare(
    "INSERT INTO tabdeal_public_chart_candles_4h " +
    "(symbol,candle_open_ms,candle_close_ms,open_price,high_price,low_price,close_price," +
    "base_volume,alignment_offset_ms,source,first_captured_at_ms,last_verified_at_ms) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?) " +
    "ON CONFLICT(symbol,candle_open_ms) DO UPDATE SET " +
    "candle_close_ms=excluded.candle_close_ms,open_price=excluded.open_price," +
    "high_price=excluded.high_price,low_price=excluded.low_price,close_price=excluded.close_price," +
    "base_volume=excluded.base_volume,last_verified_at_ms=excluded.last_verified_at_ms " +
    "WHERE tabdeal_public_chart_candles_4h.candle_close_ms!=excluded.candle_close_ms OR " +
    "tabdeal_public_chart_candles_4h.open_price!=excluded.open_price OR " +
    "tabdeal_public_chart_candles_4h.high_price!=excluded.high_price OR " +
    "tabdeal_public_chart_candles_4h.low_price!=excluded.low_price OR " +
    "tabdeal_public_chart_candles_4h.close_price!=excluded.close_price OR " +
    "tabdeal_public_chart_candles_4h.base_volume!=excluded.base_volume"
  ).bind(
    market.symbol, candle.candle_open_ms, candle.candle_close_ms,
    candle.open_price, candle.high_price, candle.low_price, candle.close_price,
    candle.base_volume, candle.alignment_offset_ms,
    TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.source, nowMs, nowMs
  ));

  let batchesSent = 0;
  for (let index = 0; index < statements.length; index += 100) {
    await env.DB.batch(statements.slice(index, index + 100));
    batchesSent++;
  }

  return {
    status: statements.length ? "ingested" : "no_new_closed_candles",
    source: TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.source,
    symbol: market.symbol,
    chartSymbol: market.chartSymbol,
    quoteUnit: market.quoteAsset === "IRT" ? "TOMAN" : "USDT",
    requestedFromSeconds: fromSeconds,
    requestedToSeconds: toSeconds,
    existingCount,
    receivedCount: normalized.receivedCount,
    closedCount: normalized.closedCount,
    currentCandleExcludedCount: normalized.currentCandleExcludedCount,
    upsertStatementsSent: statements.length,
    batchesSent,
    alignmentOffsetMs: normalized.alignmentOffsetMs,
    alignmentOffsetMinutes: normalized.alignmentOffsetMinutes,
    missingIntervalsInResponse: normalized.missingIntervals,
    maximumGapMsInResponse: normalized.maximumGapMs,
    consecutiveClosedBarsInResponse: normalized.consecutiveClosedBars,
    capturedAtMs: nowMs,
    liveTradingEnabled: false,
    researchOnly: true,
    executionEligible: false
  };
}

export async function readTabdealPublicChartHistory(env, {
  symbol,
  nowMs = Date.now(),
  limit = TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.slowTrendLookbackBars
} = {}) {
  const market = normalizeChartSymbol(symbol);
  if (!market || !Number.isSafeInteger(nowMs) || nowMs <= 0 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 1_200) {
    throw new Error("chart_history_read_request_invalid");
  }
  const [summary, result] = await Promise.all([
    env.DB.prepare(
      "SELECT COUNT(*) AS candle_count,MIN(candle_open_ms) AS first_open_ms," +
      "MAX(candle_open_ms) AS latest_open_ms,MAX(candle_close_ms) AS latest_close_ms," +
      "MIN(alignment_offset_ms) AS minimum_alignment_offset_ms," +
      "MAX(alignment_offset_ms) AS maximum_alignment_offset_ms " +
      "FROM tabdeal_public_chart_candles_4h WHERE symbol=?"
    ).bind(market.symbol).first(),
    env.DB.prepare(
      "SELECT candle_open_ms,candle_close_ms,open_price,high_price,low_price,close_price," +
      "base_volume,alignment_offset_ms,source,first_captured_at_ms,last_verified_at_ms " +
      "FROM tabdeal_public_chart_candles_4h WHERE symbol=? " +
      "ORDER BY candle_open_ms DESC LIMIT ?"
    ).bind(market.symbol, TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.slowTrendLookbackBars).all()
  ]);

  const rows = result.results || [];
  const candleCount = Number(summary?.candle_count || 0);
  const latestCloseMs = summary?.latest_close_ms === null ||
    summary?.latest_close_ms === undefined ? null : Number(summary.latest_close_ms);
  const latestClosedAgeMs = latestCloseMs === null ? null : nowMs - latestCloseMs;
  const minimumPhase = summary?.minimum_alignment_offset_ms === null ||
    summary?.minimum_alignment_offset_ms === undefined ? null : Number(summary.minimum_alignment_offset_ms);
  const maximumPhase = summary?.maximum_alignment_offset_ms === null ||
    summary?.maximum_alignment_offset_ms === undefined ? null : Number(summary.maximum_alignment_offset_ms);
  const phaseStable = minimumPhase !== null && minimumPhase === maximumPhase;

  let consecutiveBars = 0;
  let prospectiveConsecutiveBars = 0;
  let consecutiveTailOpen = true;
  let prospectiveTailOpen = true;
  let previousOpenMs = null;
  let previousPhase = null;
  const normalizedRows = [];

  for (const row of rows) {
    const openMs = Number(row.candle_open_ms);
    const closeMs = Number(row.candle_close_ms);
    const phase = Number(row.alignment_offset_ms);
    const capturedAtMs = Number(row.first_captured_at_ms);
    const lastVerifiedAtMs = Number(row.last_verified_at_ms);
    const valid = Number.isSafeInteger(openMs) && Number.isSafeInteger(closeMs) &&
      closeMs === openMs + FOUR_HOUR_MS && Number.isSafeInteger(phase) &&
      phase >= 0 && phase < FOUR_HOUR_MS && openMs % FOUR_HOUR_MS === phase &&
      Number.isSafeInteger(capturedAtMs) && capturedAtMs >= closeMs &&
      Number.isSafeInteger(lastVerifiedAtMs) && lastVerifiedAtMs >= capturedAtMs &&
      row.source === TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.source &&
      [row.open_price,row.high_price,row.low_price,row.close_price,row.base_volume]
        .every(value => decimalValue(value, {allowZero: value === row.base_volume}) !== null);
    if (!valid) {
      consecutiveTailOpen = false;
      prospectiveTailOpen = false;
      break;
    }

    if (previousOpenMs === null) {
      consecutiveBars = 1;
    } else if (consecutiveTailOpen &&
        previousOpenMs - openMs === FOUR_HOUR_MS && previousPhase === phase) {
      consecutiveBars++;
    } else {
      consecutiveTailOpen = false;
    }

    const captureLagMs = capturedAtMs - closeMs;
    const prospectiveCapture = captureLagMs >= 0 && captureLagMs <= MAX_CAPTURE_LAG_MS;
    if (prospectiveTailOpen && prospectiveCapture &&
        (previousOpenMs === null || previousOpenMs - openMs === FOUR_HOUR_MS) &&
        (previousPhase === null || previousPhase === phase)) {
      prospectiveConsecutiveBars++;
    } else {
      prospectiveTailOpen = false;
    }

    normalizedRows.push({
      symbol: market.symbol,
      candleOpenMs: openMs,
      candleCloseMs: closeMs,
      open: String(row.open_price),
      high: String(row.high_price),
      low: String(row.low_price),
      close: String(row.close_price),
      baseVolume: String(row.base_volume),
      alignmentOffsetMs: phase,
      firstCapturedAtMs: capturedAtMs,
      lastVerifiedAtMs,
      captureLagMs,
      historicalBackfill: !prospectiveCapture,
      prospectiveCapture
    });
    previousOpenMs = openMs;
    previousPhase = phase;
  }

  const historyReady = candleCount >= TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.slowTrendLookbackBars &&
    consecutiveBars >= TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.slowTrendLookbackBars &&
    phaseStable && latestClosedAgeMs !== null && latestClosedAgeMs >= 0 &&
    latestClosedAgeMs <= TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.maximumHistoryStalenessMs;
  const prospectiveReady = prospectiveConsecutiveBars >=
    TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.slowTrendLookbackBars;
  const candles = normalizedRows.slice(0, limit).reverse();

  return {
    status: historyReady ? "historical_200_day_chart_history_ready" : "collecting_tabdeal_chart_history",
    source: TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.source,
    symbol: market.symbol,
    chartSymbol: market.chartSymbol,
    baseAsset: market.baseAsset,
    quoteAsset: market.quoteAsset,
    quoteUnit: market.quoteAsset === "IRT" ? "TOMAN" : "USDT",
    interval: "4h",
    candleCount,
    barsInReadWindow: rows.length,
    consecutiveBars,
    prospectiveConsecutiveBars,
    firstOpenMs: summary?.first_open_ms ?? null,
    latestOpenMs: summary?.latest_open_ms ?? null,
    latestCloseMs,
    latestClosedAgeMs,
    alignmentOffsetMs: phaseStable ? minimumPhase : null,
    alignmentOffsetMinutes: phaseStable ? minimumPhase / MINUTE_MS : null,
    historyReady,
    prospectiveReady,
    slowTrendReady: prospectiveReady,
    maximumHistoryStalenessMs: TABDEAL_PUBLIC_OHLCV_HISTORY_POLICY.maximumHistoryStalenessMs,
    maximumProspectiveCaptureLagMs: MAX_CAPTURE_LAG_MS,
    missingOrInvalidTail: rows.length > 0 && normalizedRows.length < rows.length,
    candles,
    researchOnly: true,
    liveSignalEligible: false,
    executionEligible: false,
    liveTradingEnabled: false,
    exchangeOrdersPlaced: 0,
    fundsMoved: false
  };
}
