const INTERVAL_MS = 4 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const TABDEAL_BTC_SLOW_TREND_POLICY = Object.freeze({
  symbol: "BTCUSDT",
  interval: "4h",
  intervalMs: INTERVAL_MS,
  trendSmaBars: 1_200, // 200 days on 4h candles
  trendSlopeLookbackBars: 180, // 30 days
  discoveryFraction: 0.70,
  minimumBars: 2_000,
  minimumOosBars: 60,
  maximumLatestCandleAgeMs: 12 * 60 * 60 * 1000,
  exposureFraction: 0.20,
  initialCapitalUsdt: 1_000,
  costs: Object.freeze([
    Object.freeze({id: "base", feeBpsPerSide: 40, slippageBpsPerSide: 10}),
    Object.freeze({id: "moderate", feeBpsPerSide: 50, slippageBpsPerSide: 25}),
    Object.freeze({id: "severe", feeBpsPerSide: 75, slippageBpsPerSide: 50})
  ])
});

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;
const same = (left, right) => left === right;

function fail(code) {
  throw new Error(code);
}

function normalizeBtcHistory(rows, nowMs) {
  const byTime = new Map();
  let ignoredRecordCount = 0;
  let invalidRecordCount = 0;
  let duplicateCount = 0;
  let incompleteCandleCount = 0;

  for (const row of rows) {
    if (!isRecord(row) ||
        row.recordType !== "candle" ||
        row.provider !== "binance_spot" ||
        row.interval !== "4h" ||
        String(row.symbol || "").toUpperCase() !== "BTCUSDT" ||
        String(row.baseAsset || "").toUpperCase() !== "BTC" ||
        String(row.quoteAsset || "").toUpperCase() !== "USDT" ||
        String(row.quoteUnit || "").toUpperCase() !== "USDT") {
      ignoredRecordCount++;
      continue;
    }

    const bar = {
      time: Number(row.openTimeMs),
      closeTimeMs: Number(row.closeTimeMs),
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close: Number(row.close)
    };
    const expectedClose = bar.time + INTERVAL_MS - 1;
    if (!Number.isSafeInteger(bar.time) ||
        !Number.isSafeInteger(bar.closeTimeMs) ||
        bar.time <= 0 ||
        bar.time % INTERVAL_MS !== 0 ||
        bar.closeTimeMs < bar.time ||
        bar.closeTimeMs > expectedClose ||
        ![bar.open, bar.high, bar.low, bar.close].every(positive) ||
        bar.high < Math.max(bar.open, bar.close, bar.low) ||
        bar.low > Math.min(bar.open, bar.close, bar.high)) {
      invalidRecordCount++;
      continue;
    }

    // Only completed candles enter the model. Incomplete/early-closed bars are
    // excluded rather than forward-filled or synthesized.
    if (bar.closeTimeMs >= nowMs) continue;
    if (bar.closeTimeMs !== expectedClose) {
      incompleteCandleCount++;
      continue;
    }

    const prior = byTime.get(bar.time);
    if (prior) {
      if (!["open", "high", "low", "close"].every(key => same(prior[key], bar[key]))) {
        return {
          available: false,
          reason: "btc_history_conflicting_duplicate_candle",
          ignoredRecordCount, invalidRecordCount, duplicateCount, incompleteCandleCount
        };
      }
      duplicateCount++;
      continue;
    }
    byTime.set(bar.time, bar);
  }

  const sorted = [...byTime.values()].sort((a, b) => a.time - b.time);
  const segments = [];
  let current = [];
  for (const bar of sorted) {
    if (current.length && bar.time - current.at(-1).time !== INTERVAL_MS) {
      segments.push(current);
      current = [];
    }
    current.push(bar);
  }
  if (current.length) segments.push(current);
  const bars = segments.at(-1) || [];
  const latestClosedAtMs = bars.length ? bars.at(-1).closeTimeMs + 1 : null;
  const latestAgeMs = latestClosedAtMs === null ? null : nowMs - latestClosedAtMs;

  if (bars.length < TABDEAL_BTC_SLOW_TREND_POLICY.minimumBars) {
    return {
      available: false,
      reason: "btc_history_below_minimum",
      bars: bars.length,
      requiredBars: TABDEAL_BTC_SLOW_TREND_POLICY.minimumBars,
      ignoredRecordCount, invalidRecordCount, duplicateCount, incompleteCandleCount,
      latestClosedAtMs, latestAgeMs
    };
  }
  if (!Number.isSafeInteger(latestClosedAtMs) ||
      latestAgeMs < 0 ||
      latestAgeMs > TABDEAL_BTC_SLOW_TREND_POLICY.maximumLatestCandleAgeMs) {
    return {
      available: false,
      reason: "btc_latest_candle_stale_or_future",
      bars: bars.length,
      ignoredRecordCount, invalidRecordCount, duplicateCount, incompleteCandleCount,
      latestClosedAtMs, latestAgeMs
    };
  }

  return {
    available: true,
    bars,
    latestClosedAtMs,
    latestAgeMs,
    ignoredRecordCount, invalidRecordCount, duplicateCount, incompleteCandleCount,
    discardedEarlierSegmentBars: sorted.length - bars.length
  };
}

function movingAverage(values, period) {
  const output = Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) output[i] = sum / period;
  }
  return output;
}

function maximumDrawdown(curve) {
  let peak = 0;
  let maximum = 0;
  for (const value of curve) {
    peak = Math.max(peak, value);
    if (peak > 0) maximum = Math.max(maximum, (peak - value) / peak * 100);
  }
  return maximum;
}

function benchmark({bars, startIndex, cost, initialCapital, exposureFraction}) {
  const lastIndex = bars.length - 1;
  const feeRate = cost.feeBpsPerSide / 10_000;
  const slippageRate = cost.slippageBpsPerSide / 10_000;
  const buyOpen = bars[startIndex + 1].open;
  const budget = initialCapital * exposureFraction;
  const quantity = budget / (buyOpen * (1 + slippageRate) * (1 + feeRate));
  const cash = initialCapital - budget;
  const finalProceeds = quantity * bars[lastIndex].close * (1 - slippageRate) * (1 - feeRate);
  return {
    finalEquityUsdt: cash + finalProceeds,
    returnPct: (cash + finalProceeds) / initialCapital * 100 - 100
  };
}

function simulate({bars, sma, splitIndex, cost, initialCapital, exposureFraction}) {
  const lastIndex = bars.length - 1;
  const feeRate = cost.feeBpsPerSide / 10_000;
  const slippageRate = cost.slippageBpsPerSide / 10_000;
  let cash = initialCapital;
  let position = null;
  let orderCount = 0;
  let exposedBars = 0;
  const events = [];
  const completedTrades = [];
  const equityCurve = [initialCapital];
  const riskCurve = [initialCapital];

  for (let i = splitIndex; i < lastIndex; i++) {
    const average = sma[i];
    const priorAverage = sma[i - TABDEAL_BTC_SLOW_TREND_POLICY.trendSlopeLookbackBars];
    const trendOn = positive(average) &&
      positive(priorAverage) &&
      bars[i].close > average &&
      average > priorAverage;

    const executionBar = bars[i + 1];
    if (!position && trendOn) {
      const currentEquity = cash;
      const budget = currentEquity * exposureFraction;
      const quantity = budget /
        (executionBar.open * (1 + slippageRate) * (1 + feeRate));
      if (positive(quantity) && budget <= cash) {
        cash -= budget;
        position = {
          quantity,
          entryCostUsdt: budget,
          entryPrice: executionBar.open * (1 + slippageRate),
          entryTimeMs: executionBar.time,
          entryBarIndex: i + 1
        };
        orderCount++;
        events.push({
          side: "BUY",
          signalBarOpenTimeMs: bars[i].time,
          executionBarOpenTimeMs: executionBar.time,
          reason: "btc_close_above_rising_200d_sma",
          price: executionBar.open,
          quantity,
          exposureFraction
        });
      }
    } else if (position && !trendOn) {
      const proceeds = position.quantity * executionBar.open *
        (1 - slippageRate) * (1 - feeRate);
      cash += proceeds;
      orderCount++;
      const pnl = proceeds - position.entryCostUsdt;
      completedTrades.push({
        pnlUsdt: pnl,
        returnPctOnAllocatedCapital: position.entryCostUsdt > 0
          ? pnl / position.entryCostUsdt * 100 : null,
        holdBars: i + 1 - position.entryBarIndex
      });
      events.push({
        side: "SELL",
        signalBarOpenTimeMs: bars[i].time,
        executionBarOpenTimeMs: executionBar.time,
        reason: "btc_close_below_or_200d_sma_slope_lost",
        price: executionBar.open,
        quantity: position.quantity,
        realizedPnlUsdt: pnl
      });
      position = null;
    }

    if (position) exposedBars++;
    const closeValue = position
      ? position.quantity * executionBar.close * (1 - slippageRate) * (1 - feeRate)
      : 0;
    const closeEquity = cash + closeValue;
    const lowValue = position
      ? position.quantity * executionBar.low * (1 - slippageRate) * (1 - feeRate)
      : 0;
    equityCurve.push(closeEquity);
    riskCurve.push(cash + Math.min(closeValue, lowValue));
  }

  let finalEquity = cash;
  if (position) {
    const finalBar = bars[lastIndex];
    const proceeds = position.quantity * finalBar.close *
      (1 - slippageRate) * (1 - feeRate);
    finalEquity += proceeds;
    orderCount++;
    const pnl = proceeds - position.entryCostUsdt;
    completedTrades.push({
      pnlUsdt: pnl,
      returnPctOnAllocatedCapital: position.entryCostUsdt > 0
        ? pnl / position.entryCostUsdt * 100 : null,
      holdBars: lastIndex - position.entryBarIndex
    });
    events.push({
      side: "SELL",
      signalBarOpenTimeMs: finalBar.time,
      executionBarOpenTimeMs: finalBar.time + INTERVAL_MS,
      reason: "research_window_end_liquidation",
      price: finalBar.close,
      quantity: position.quantity,
      realizedPnlUsdt: pnl
    });
  }

  const windowBars = Math.max(1, lastIndex - splitIndex);
  const years = windowBars * INTERVAL_MS / (365.25 * DAY_MS);
  const returnPct = (finalEquity / initialCapital - 1) * 100;
  const winningTrades = completedTrades.filter(row => row.pnlUsdt > 0).length;
  const holdBars = completedTrades.map(row => row.holdBars);
  const avgHoldBars = holdBars.length
    ? holdBars.reduce((sum, value) => sum + value, 0) / holdBars.length : null;
  return {
    costScenario: cost.id,
    feeBpsPerSide: cost.feeBpsPerSide,
    slippageBpsPerSide: cost.slippageBpsPerSide,
    initialCapitalUsdt: initialCapital,
    finalEquityUsdt: finalEquity,
    netReturnPct: returnPct,
    annualizedReturnPct: finalEquity > 0
      ? (Math.pow(finalEquity / initialCapital, 1 / Math.max(years, 1 / 365.25)) - 1) * 100
      : -100,
    maxDrawdownPct: maximumDrawdown(riskCurve),
    benchmark20PctBtcHoldReturnPct: benchmark({
      bars, startIndex: splitIndex, cost, initialCapital, exposureFraction
    }).returnPct,
    excessVsBenchmarkPct: returnPct - benchmark({
      bars, startIndex: splitIndex, cost, initialCapital, exposureFraction
    }).returnPct,
    exposurePct: exposedBars / windowBars * 100,
    orderCount,
    completedRoundTrips: completedTrades.length,
    winRatePct: completedTrades.length ? winningTrades / completedTrades.length * 100 : null,
    averageHoldBars: avgHoldBars,
    averageHoldDays: avgHoldBars === null ? null : avgHoldBars * INTERVAL_MS / DAY_MS,
    trades: events.slice(-40)
  };
}

export function runTabdealBtcSlowTrendResearch({
  rows,
  nowMs = Date.now(),
  initialCapitalUsdt = TABDEAL_BTC_SLOW_TREND_POLICY.initialCapitalUsdt,
  exposureFraction = TABDEAL_BTC_SLOW_TREND_POLICY.exposureFraction
} = {}) {
  if (!Array.isArray(rows) ||
      !Number.isSafeInteger(nowMs) ||
      !positive(initialCapitalUsdt) ||
      !Number.isFinite(exposureFraction) ||
      exposureFraction <= 0 ||
      exposureFraction > 0.20) {
    fail("btc_slow_trend_input_invalid");
  }

  const history = normalizeBtcHistory(rows, nowMs);
  if (!history.available) {
    return {
      available: false,
      status: "data_not_ready",
      reason: history.reason,
      history: {
        bars: history.bars ?? 0,
        requiredBars: history.requiredBars ?? TABDEAL_BTC_SLOW_TREND_POLICY.minimumBars,
        ignoredRecordCount: history.ignoredRecordCount,
        invalidRecordCount: history.invalidRecordCount,
        duplicateCount: history.duplicateCount,
        incompleteCandleCount: history.incompleteCandleCount,
        discardedEarlierSegmentBars: history.discardedEarlierSegmentBars ?? null,
        latestClosedAt: history.latestClosedAtMs
          ? new Date(history.latestClosedAtMs).toISOString() : null,
        latestAgeMs: history.latestAgeMs ?? null
      },
      liveTradingEnabled: false,
      paperTradingEnabled: false,
      exchangeOrdersPlaced: 0,
      fundsMoved: false
    };
  }

  const bars = history.bars;
  const splitIndex = Math.floor(bars.length * TABDEAL_BTC_SLOW_TREND_POLICY.discoveryFraction);
  const firstDecisionIndex = TABDEAL_BTC_SLOW_TREND_POLICY.trendSmaBars - 1 +
    TABDEAL_BTC_SLOW_TREND_POLICY.trendSlopeLookbackBars;
  const oosBars = bars.length - splitIndex;
  if (splitIndex <= firstDecisionIndex ||
      oosBars < TABDEAL_BTC_SLOW_TREND_POLICY.minimumOosBars) {
    return {
      available: false,
      status: "data_not_ready",
      reason: "btc_slow_trend_oos_window_too_short",
      history: {
        bars: bars.length,
        splitIndex,
        firstDecisionIndex,
        oosBars,
        requiredOosBars: TABDEAL_BTC_SLOW_TREND_POLICY.minimumOosBars
      },
      liveTradingEnabled: false,
      paperTradingEnabled: false,
      exchangeOrdersPlaced: 0,
      fundsMoved: false
    };
  }

  const closes = bars.map(row => row.close);
  const sma = movingAverage(closes, TABDEAL_BTC_SLOW_TREND_POLICY.trendSmaBars);
  const results = [];
  for (const cost of TABDEAL_BTC_SLOW_TREND_POLICY.costs) {
    results.push(simulate({
      bars, sma, splitIndex, cost,
      initialCapital: Number(initialCapitalUsdt),
      exposureFraction: Number(exposureFraction)
    }));
  }

  return {
    available: true,
    status: "exploratory_historical_screen_only",
    reportType: "TABDEAL_BTC_200D_TREND_CASH_FILTER",
    generatedAt: new Date(nowMs).toISOString(),
    strategy: {
      id: "btc_200d_sma_rising_cash_filter",
      symbol: "BTCUSDT",
      interval: "4h",
      entry: "Completed 4h BTC close above the 200-day SMA, with the SMA above its value 30 days earlier",
      exit: "Completed 4h BTC close at/below the 200-day SMA or the SMA no longer rising versus 30 days earlier",
      execution: "Next 4h bar open; one long-only position; otherwise cash",
      exposureFraction,
      leverage: false,
      shortSelling: false
    },
    history: {
      symbol: "BTCUSDT",
      bars: bars.length,
      latestClosedAt: new Date(history.latestClosedAtMs).toISOString(),
      latestAgeMs: history.latestAgeMs,
      startAt: new Date(bars[0].time).toISOString(),
      outOfSampleStartAt: new Date(bars[splitIndex].time).toISOString(),
      outOfSampleEndAt: new Date(bars.at(-1).closeTimeMs + 1).toISOString(),
      discoveryFraction: TABDEAL_BTC_SLOW_TREND_POLICY.discoveryFraction,
      outOfSampleBars: oosBars,
      ignoredRecordCount: history.ignoredRecordCount,
      invalidRecordCount: history.invalidRecordCount,
      duplicateCount: history.duplicateCount,
      incompleteCandleCount: history.incompleteCandleCount,
      discardedEarlierSegmentBars: history.discardedEarlierSegmentBars
    },
    results,
    validationCaveats: [
      "This candidate was defined after the existing tournament holdout had already been inspected for other strategy families; this historical screen is not an untouched independent holdout.",
      "Historical candles are from Binance Spot, not Tabdeal executable prices. This screen does not replay Tabdeal's local order book or actual fills.",
      "The 40 bps per-side base fee is the latest observed account schedule; slippage is a model assumption, not measured execution evidence.",
      "A 200-day trend filter is deliberately low turnover and can remain in cash for long periods; it does not promise daily or continuous income.",
      "Historical results cannot activate Paper or live trading. Prospective Tabdeal-local validation is required."
    ],
    promotionAllowed: false,
    paperTradingEnabled: false,
    liveTradingEnabled: false,
    exchangeOrdersPlaced: 0,
    fundsMoved: false
  };
}
