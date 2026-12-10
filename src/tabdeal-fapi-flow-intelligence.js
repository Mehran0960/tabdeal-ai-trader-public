const MINUTE_MS = 60_000;

export const TABDEAL_FAPI_FLOW_POLICY = Object.freeze({
  version: "tabdeal-fapi-public-trade-flow-v1",
  symbols: Object.freeze([
    "BTC_USDT", "ETH_USDT", "XRP_USDT",
    "BNB_USDT", "SOL_USDT", "DOGE_USDT"
  ]),
  captureDurationMs: 15_000,
  captureIntervalMs: 5 * MINUTE_MS,
  historySamples: 12,
  confirmationSamples: 2,
  confirmationMaximumGapMs: 10 * MINUTE_MS,
  minimumTradesPerMarket: 12,
  minimumQuoteTurnoverPerMarket: 100,
  minimumDirectionalCoverage: 0.8,
  marketImbalanceThreshold: 0.12,
  aggregateImbalanceThreshold: 0.12,
  minimumDirectionalMarkets: 4,
  maximumHistoryRows: 12,
  liveExecutionAllowed: false
});

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const numberOrZero = value => {
  if (value === null || value === undefined || value === "") return 0;
  const valueNumber = Number(value);
  return Number.isFinite(valueNumber) && valueNumber >= 0 ? valueNumber : 0;
};
const positive = value => Number.isFinite(Number(value)) && Number(value) > 0;

function sumBy(candles, field) {
  return candles.reduce((sum, candle) => sum + numberOrZero(candle?.[field]), 0);
}

function summarizeMarket(symbol, candles) {
  const totalQuote = sumBy(candles, "quoteVolume");
  const buyQuote = sumBy(candles, "reportedBuyQuoteVolume");
  const sellQuote = sumBy(candles, "reportedSellQuoteVolume");
  const directionalQuote = buyQuote + sellQuote;
  const sideCoverage = totalQuote > 0 ? Math.min(1, directionalQuote / totalQuote) : 0;
  const delta = directionalQuote > 0 ? (buyQuote - sellQuote) / directionalQuote : 0;
  const tradeCount = candles.reduce((sum, candle) => sum + Math.max(0, Number(candle?.tradeCount) || 0), 0);
  const first = candles.find(candle => positive(candle?.open));
  const last = [...candles].reverse().find(candle => positive(candle?.close));
  const priceChangeBps = first && last
    ? (Number(last.close) / Number(first.open) - 1) * 10_000 : null;
  const eligible = tradeCount >= TABDEAL_FAPI_FLOW_POLICY.minimumTradesPerMarket &&
    totalQuote >= TABDEAL_FAPI_FLOW_POLICY.minimumQuoteTurnoverPerMarket &&
    sideCoverage >= TABDEAL_FAPI_FLOW_POLICY.minimumDirectionalCoverage &&
    directionalQuote > 0;
  const direction = eligible && delta >= TABDEAL_FAPI_FLOW_POLICY.marketImbalanceThreshold
    ? "BUY"
    : eligible && delta <= -TABDEAL_FAPI_FLOW_POLICY.marketImbalanceThreshold
      ? "SELL" : "NEUTRAL";

  return {
    symbol,
    tradeCount,
    totalQuoteTurnoverUsdt: Number(totalQuote.toFixed(4)),
    reportedBuyQuoteUsdt: Number(buyQuote.toFixed(4)),
    reportedSellQuoteUsdt: Number(sellQuote.toFixed(4)),
    netAggressorQuoteFlowUsdt: Number((buyQuote - sellQuote).toFixed(4)),
    aggressorDelta: Number(delta.toFixed(4)),
    directionalSideCoverage: Number(sideCoverage.toFixed(4)),
    priceChangeBps: Number.isFinite(priceChangeBps) ? Number(priceChangeBps.toFixed(3)) : null,
    direction,
    eligible
  };
}

function safeCaptureTime(value) {
  const parsed = typeof value === "number" ? value : Date.parse(value ?? "");
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function buildTabdealFapiTradeFlowIntelligence(captureReport, {
  previousHistory = [],
  generatedAtMs = Date.now()
} = {}) {
  if (!isRecord(captureReport) || !Array.isArray(captureReport.candles) ||
      !Number.isSafeInteger(generatedAtMs) || generatedAtMs <= 0 ||
      !Array.isArray(previousHistory) || previousHistory.length > 100) {
    throw new Error("tabdeal_fapi_flow_input_invalid");
  }

  const capturedAtMs = safeCaptureTime(captureReport.endedAt) ?? generatedAtMs;
  const requested = Array.isArray(captureReport.requestedSymbols)
    ? captureReport.requestedSymbols.filter(symbol =>
      TABDEAL_FAPI_FLOW_POLICY.symbols.includes(symbol))
    : [...TABDEAL_FAPI_FLOW_POLICY.symbols];
  const candlesBySymbol = new Map(requested.map(symbol => [symbol, []]));
  for (const candle of captureReport.candles) {
    if (!isRecord(candle) || !candlesBySymbol.has(candle.symbol)) continue;
    candlesBySymbol.get(candle.symbol).push(candle);
  }

  const markets = requested.map(symbol =>
    summarizeMarket(symbol, candlesBySymbol.get(symbol) ?? []));
  const eligibleMarkets = markets.filter(row => row.eligible);
  const buyBreadth = eligibleMarkets.filter(row => row.direction === "BUY").length;
  const sellBreadth = eligibleMarkets.filter(row => row.direction === "SELL").length;
  const totalQuote = eligibleMarkets.reduce((sum, row) => sum + row.totalQuoteTurnoverUsdt, 0);
  const buyQuote = eligibleMarkets.reduce((sum, row) => sum + row.reportedBuyQuoteUsdt, 0);
  const sellQuote = eligibleMarkets.reduce((sum, row) => sum + row.reportedSellQuoteUsdt, 0);
  const directionalQuote = buyQuote + sellQuote;
  const aggregateDelta = directionalQuote > 0 ? (buyQuote - sellQuote) / directionalQuote : 0;
  const sideCoverage = totalQuote > 0 ? directionalQuote / totalQuote : 0;
  const tradeCount = markets.reduce((sum, row) => sum + row.tradeCount, 0);

  let direction = "NEUTRAL";
  let reason = "insufficient_cross_market_trade_flow";
  if (eligibleMarkets.length >= TABDEAL_FAPI_FLOW_POLICY.minimumDirectionalMarkets &&
      sideCoverage >= TABDEAL_FAPI_FLOW_POLICY.minimumDirectionalCoverage &&
      aggregateDelta >= TABDEAL_FAPI_FLOW_POLICY.aggregateImbalanceThreshold &&
      buyBreadth >= TABDEAL_FAPI_FLOW_POLICY.minimumDirectionalMarkets) {
    direction = "BUY";
    reason = "broad_taker_buy_dominance";
  } else if (eligibleMarkets.length >= TABDEAL_FAPI_FLOW_POLICY.minimumDirectionalMarkets &&
      sideCoverage >= TABDEAL_FAPI_FLOW_POLICY.minimumDirectionalCoverage &&
      aggregateDelta <= -TABDEAL_FAPI_FLOW_POLICY.aggregateImbalanceThreshold &&
      sellBreadth >= TABDEAL_FAPI_FLOW_POLICY.minimumDirectionalMarkets) {
    direction = "SELL";
    reason = "broad_taker_sell_dominance";
  } else if (eligibleMarkets.length > 0) {
    reason = "cross_market_flow_mixed_or_below_threshold";
  }

  const previous = previousHistory.at(-1);
  const previousAtMs = safeCaptureTime(previous?.capturedAt);
  const previousIsRecent = previousAtMs !== null &&
    capturedAtMs > previousAtMs &&
    capturedAtMs - previousAtMs <= TABDEAL_FAPI_FLOW_POLICY.confirmationMaximumGapMs;
  const sameDirectionAsPrevious = direction !== "NEUTRAL" &&
    previous?.direction === direction && previousIsRecent;
  const consecutiveSamples = direction === "NEUTRAL"
    ? 0 : sameDirectionAsPrevious
      ? Math.max(1, Number(previous?.consecutiveSamples) || 1) + 1 : 1;
  const confirmed = direction !== "NEUTRAL" &&
    consecutiveSamples >= TABDEAL_FAPI_FLOW_POLICY.confirmationSamples;
  const status = direction === "NEUTRAL" ? "MIXED_OR_INSUFFICIENT"
    : confirmed ? "CONFIRMED_" + direction + "_PRESSURE"
      : "WATCH_" + direction + "_PRESSURE";

  const currentHistoryRow = {
    capturedAt: new Date(capturedAtMs).toISOString(),
    direction,
    aggregateAggressorDelta: Number(aggregateDelta.toFixed(4)),
    directionalSideCoverage: Number(sideCoverage.toFixed(4)),
    eligibleMarketCount: eligibleMarkets.length,
    buyBreadth,
    sellBreadth,
    tradeCount,
    consecutiveSamples
  };
  const history = [...previousHistory, currentHistoryRow]
    .filter(row => safeCaptureTime(row?.capturedAt) !== null)
    .slice(-TABDEAL_FAPI_FLOW_POLICY.maximumHistoryRows);

  const quality = isRecord(captureReport.quality) ? captureReport.quality : {};
  const connectedMarkets = Number(quality.connectedSymbolCount) || 0;
  const symbolsWithTrades = Number(quality.symbolsWithTrades) || 0;

  return {
    schemaVersion: 1,
    engine: "TABDEAL_FAPI_PUBLIC_AGGRESSOR_FLOW",
    generatedAt: new Date(generatedAtMs).toISOString(),
    capturedAt: new Date(capturedAtMs).toISOString(),
    status,
    direction,
    reason,
    confirmed,
    consecutiveSamples,
    sampleIntervalMinutes: TABDEAL_FAPI_FLOW_POLICY.captureIntervalMs / MINUTE_MS,
    captureDurationSeconds: Math.round((Number(captureReport.durationMs) || 0) / 1000),
    requestedMarketCount: requested.length,
    connectedMarketCount: connectedMarkets,
    marketsWithTrades: symbolsWithTrades,
    eligibleMarketCount: eligibleMarkets.length,
    buyBreadth,
    sellBreadth,
    totalTradeCount: tradeCount,
    totalObservedQuoteTurnoverUsdt: Number(totalQuote.toFixed(4)),
    reportedAggressorBuyQuoteUsdt: Number(buyQuote.toFixed(4)),
    reportedAggressorSellQuoteUsdt: Number(sellQuote.toFixed(4)),
    netAggressorQuoteFlowUsdt: Number((buyQuote - sellQuote).toFixed(4)),
    aggregateAggressorDelta: Number(aggregateDelta.toFixed(4)),
    directionalSideCoverage: Number(sideCoverage.toFixed(4)),
    markets,
    history,
    limitations: [
      "public_trade_prints_do_not_identify_beneficial_owners_or_wallets",
      "large_prints_do_not_prove_a_whale_or_institutional_order",
      "this_is_a_15_second_sample_every_5_minutes_not_a_continuous_tape",
      "reported_side_is_used_for_direction;_legacy_buyer_maker_fields_are_not_guessed",
      "signals_are_observation_only_and_are_not_trade_instructions"
    ],
    safety: {
      publicWebsocketOnly: true,
      privateEndpointsUsed: false,
      ordersSubmitted: false,
      fundsMoved: false,
      leverageChanged: false,
      liveTradingEnabled: false
    }
  };
}
