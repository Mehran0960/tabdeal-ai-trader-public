const MINUTE_MS = 60_000;
const CORE_SYMBOLS = new Set([
  "BTC_USDT", "ETH_USDT", "XRP_USDT", "SOL_USDT",
  "BNB_USDT", "DOGE_USDT", "ADA_USDT", "TRX_USDT"
]);

export const TABDEAL_FAPI_ROTATING_PAPER_POLICY = Object.freeze({
  version: "tabdeal-fapi-rotating-paper-v2",
  cohort: "non_core_rotating_usdt_markets",
  quoteAsset: "USDT",
  referenceQuoteNotional: 2,
  expectedSnapshotIntervalMs: 20 * MINUTE_MS,
  minimumSnapshotGapMs: 15 * MINUTE_MS,
  maximumSnapshotGapMs: 25 * MINUTE_MS,
  lookbackSnapshots: 3,
  maximumSpreadBps: 5,
  buyImbalanceThreshold: 0.65,
  sellImbalanceThreshold: 0.35,
  momentumThresholdBps: 8,
  lookbackSnapshotsFourHour: 12,
  momentumThresholdFourHourBps: 30,
  markoutHorizonsMinutes: Object.freeze([20, 40, 60, 240]),
  maximumMarkoutDelayMs: 4 * MINUTE_MS,
  nonOverlappingMarkoutCooldown: true,
  staleAfterMs: 45 * MINUTE_MS,
  minimumIndependentOosTrades: 100,
  feeScheduleVerified: false,
  fundingScheduleVerified: false,
  minimumOrderVerified: false,
  serverSideStopVerified: false,
  liveExecutionAllowed: false
});

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;
const validSymbol = value => typeof value === "string" && /^[A-Z0-9]{1,18}_USDT$/.test(value) && !CORE_SYMBOLS.has(value);

function normalizeBookRow(symbol, row) {
  if (!isRecord(row)) return null;
  const capturedAt = String(row.capturedAt ?? row.captured_at ?? "");
  const capturedAtMs = Date.parse(capturedAt);
  const book = isRecord(row.book) ? row.book : null;
  const bestBid = Number(book?.bestBid);
  const bestAsk = Number(book?.bestAsk);
  const midPrice = Number(book?.midPrice);
  const spreadBps = Number(book?.spreadBps);
  const depthImbalance = Number(book?.depthImbalance);
  const walk = book?.quoteNotionalWalks?.[String(TABDEAL_FAPI_ROTATING_PAPER_POLICY.referenceQuoteNotional)];
  const buy = walk?.buy;
  const sell = walk?.sell;

  if (!Number.isFinite(capturedAtMs) || capturedAtMs <= 0 ||
      !positive(bestBid) || !positive(bestAsk) || bestBid >= bestAsk ||
      !positive(midPrice) || !finite(spreadBps) || Number(spreadBps) < 0 ||
      !finite(depthImbalance) || Number(depthImbalance) < 0 || Number(depthImbalance) > 1 ||
      buy?.status !== "visible_depth_covers_reference_notional" ||
      sell?.status !== "visible_depth_covers_reference_notional" ||
      !positive(buy.vwap) || !positive(sell.vwap) ||
      !finite(buy.slippageBps) || Number(buy.slippageBps) < 0 ||
      !finite(sell.slippageBps) || Number(sell.slippageBps) < 0) {
    return null;
  }

  return {
    symbol,
    capturedAt: new Date(capturedAtMs).toISOString(),
    capturedAtMs,
    bestBid,
    bestAsk,
    midPrice,
    spreadBps: Number(spreadBps),
    depthImbalance: Number(depthImbalance),
    buyVwap: Number(buy.vwap),
    sellVwap: Number(sell.vwap),
    buyWalkBps: Number(buy.slippageBps),
    sellWalkBps: Number(sell.slippageBps)
  };
}

export function normalizeTabdealFapiRotatingHistory(input, {
  symbols = [],
  nowMs = Date.now(),
  maximumRowsPerSymbol = 20_000
} = {}) {
  if (!Array.isArray(symbols) || symbols.length < 1 ||
      symbols.some(symbol => !validSymbol(symbol)) ||
      new Set(symbols).size !== symbols.length ||
      !Number.isSafeInteger(nowMs) || nowMs <= 0 ||
      !Number.isSafeInteger(maximumRowsPerSymbol) ||
      maximumRowsPerSymbol < 1 || maximumRowsPerSymbol > 50_000) {
    return {status: "blocked", reason: "rotating_paper_input_invalid", symbols: {}};
  }

  const normalized = {};
  let inputRows = 0;
  let invalidRows = 0;
  let futureRows = 0;

  for (const symbol of symbols) {
    const rawRows = input?.[symbol];
    if (!Array.isArray(rawRows) || rawRows.length > maximumRowsPerSymbol) {
      normalized[symbol] = [];
      invalidRows++;
      continue;
    }
    inputRows += rawRows.length;
    const valid = [];
    for (const row of rawRows) {
      const book = normalizeBookRow(symbol, row);
      if (!book) {
        invalidRows++;
        continue;
      }
      if (book.capturedAtMs > nowMs) {
        futureRows++;
        continue;
      }
      valid.push(book);
    }
    valid.sort((a, b) => a.capturedAtMs - b.capturedAtMs);
    const deduped = [];
    for (const row of valid) {
      if (deduped.length && deduped.at(-1).capturedAtMs === row.capturedAtMs) {
        invalidRows++;
        continue;
      }
      deduped.push(row);
    }
    normalized[symbol] = deduped;
  }

  const allRows = Object.values(normalized).flat();
  return {
    status: allRows.length ? "ready" : "warming_up",
    symbols: normalized,
    quality: {
      inputRows,
      validRows: allRows.length,
      invalidRows,
      futureRows,
      symbolCount: symbols.length,
      symbolsWithData: symbols.filter(symbol => normalized[symbol].length > 0).length,
      earliestCaptureAt: allRows.length
        ? new Date(Math.min(...allRows.map(row => row.capturedAtMs))).toISOString() : null,
      latestCaptureAt: allRows.length
        ? new Date(Math.max(...allRows.map(row => row.capturedAtMs))).toISOString() : null,
      expectedIntervalMs: TABDEAL_FAPI_ROTATING_PAPER_POLICY.expectedSnapshotIntervalMs,
      continuity: "observed_20m_rotating_snapshots_only_no_interpolation"
    }
  };
}

function contiguousLookback(rows, index, count = TABDEAL_FAPI_ROTATING_PAPER_POLICY.lookbackSnapshots) {
  if (index < count) return null;
  const window = rows.slice(index - count, index + 1);
  if (window.length !== count + 1) return null;
  for (let i = 1; i < window.length; i++) {
    const gap = window[i].capturedAtMs - window[i - 1].capturedAtMs;
    if (gap < TABDEAL_FAPI_ROTATING_PAPER_POLICY.minimumSnapshotGapMs ||
        gap > TABDEAL_FAPI_ROTATING_PAPER_POLICY.maximumSnapshotGapMs) return null;
  }
  return window;
}

function directionForFamily(family, current, lookback, momentumThresholdBps) {
  const momentumBps = (current.midPrice / lookback.midPrice - 1) * 10_000;
  const imbalance = current.depthImbalance;
  const policy = TABDEAL_FAPI_ROTATING_PAPER_POLICY;
  if (family === "BOOK_IMBALANCE") {
    if (imbalance >= policy.buyImbalanceThreshold) return {side: "LONG", momentumBps};
    if (imbalance <= policy.sellImbalanceThreshold) return {side: "SHORT", momentumBps};
  } else if (family.startsWith("PRICE_MOMENTUM")) {
    if (momentumBps >= momentumThresholdBps) return {side: "LONG", momentumBps};
    if (momentumBps <= -momentumThresholdBps) return {side: "SHORT", momentumBps};
  } else if (family.startsWith("IMBALANCE_PLUS_MOMENTUM")) {
    if (imbalance >= policy.buyImbalanceThreshold && momentumBps >= momentumThresholdBps) {
      return {side: "LONG", momentumBps};
    }
    if (imbalance <= policy.sellImbalanceThreshold && momentumBps <= -momentumThresholdBps) {
      return {side: "SHORT", momentumBps};
    }
  }
  return null;
}

function targetSnapshot(rows, entryIndex, horizonMinutes) {
  const targetAt = rows[entryIndex].capturedAtMs + horizonMinutes * MINUTE_MS;
  for (let i = entryIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.capturedAtMs < targetAt) continue;
    if (row.capturedAtMs - targetAt > TABDEAL_FAPI_ROTATING_PAPER_POLICY.maximumMarkoutDelayMs) return null;
    return row;
  }
  return null;
}

function markout(entry, exit, side) {
  const entryPrice = side === "LONG" ? entry.buyVwap : entry.sellVwap;
  const exitPrice = side === "LONG" ? exit.sellVwap : exit.buyVwap;
  if (!positive(entryPrice) || !positive(exitPrice)) return null;
  const grossBps = side === "LONG"
    ? (exitPrice / entryPrice - 1) * 10_000
    : (entryPrice / exitPrice - 1) * 10_000;
  return {
    grossAfterVisibleBookWalkBps: Number(grossBps.toFixed(4)),
    breakEvenRoundTripFeeBps: Number(grossBps.toFixed(4)),
    maximumSymmetricFeePerSideBps: Number((grossBps / 2).toFixed(4)),
    positiveBeforeFees: grossBps > 0,
    entryReferenceVwap: entryPrice,
    exitReferenceVwap: exitPrice,
    entryCapturedAt: entry.capturedAt,
    exitCapturedAt: exit.capturedAt
  };
}

function summarizeOutcomes(outcomes) {
  if (!outcomes.length) {
    return {
      count: 0, wins: 0, losses: 0, winRate: null,
      meanAfterBookWalkBps: null, medianAfterBookWalkBps: null,
      trimmedMeanAfterBookWalkBps: null, p10AfterBookWalkBps: null,
      p25AfterBookWalkBps: null, p75AfterBookWalkBps: null,
      p90AfterBookWalkBps: null, meanBreakEvenRoundTripFeeBps: null
    };
  }
  const values = outcomes.map(row => row.grossAfterVisibleBookWalkBps).sort((a, b) => a - b);
  const wins = outcomes.filter(row => row.grossAfterVisibleBookWalkBps > 0).length;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const percentile = p => values[Math.min(values.length - 1, Math.floor((values.length - 1) * p))];
  const trim = Math.floor(values.length * 0.1);
  const trimmed = values.slice(trim, values.length - trim);
  const trimmedMean = trimmed.reduce((sum, value) => sum + value, 0) / trimmed.length;
  return {
    count: outcomes.length,
    wins,
    losses: outcomes.length - wins,
    winRate: Number((wins / outcomes.length * 100).toFixed(2)),
    meanAfterBookWalkBps: Number(mean.toFixed(4)),
    medianAfterBookWalkBps: Number(percentile(0.5).toFixed(4)),
    trimmedMeanAfterBookWalkBps: Number(trimmedMean.toFixed(4)),
    p10AfterBookWalkBps: Number(percentile(0.1).toFixed(4)),
    p25AfterBookWalkBps: Number(percentile(0.25).toFixed(4)),
    p75AfterBookWalkBps: Number(percentile(0.75).toFixed(4)),
    p90AfterBookWalkBps: Number(percentile(0.9).toFixed(4)),
    meanBreakEvenRoundTripFeeBps: Number(mean.toFixed(4))
  };
}

function calculateFamily(rowsBySymbol, {
  family,
  lookbackSnapshots = TABDEAL_FAPI_ROTATING_PAPER_POLICY.lookbackSnapshots,
  momentumThresholdBps = TABDEAL_FAPI_ROTATING_PAPER_POLICY.momentumThresholdBps,
  momentumLookbackMinutes = 60
}) {
  const candidates = [];
  const lastEntryBySymbolAndHorizon = new Map();
  for (const [symbol, rows] of Object.entries(rowsBySymbol)) {
    for (let i = lookbackSnapshots; i < rows.length; i++) {
      const window = contiguousLookback(rows, i, lookbackSnapshots);
      if (!window) continue;
      const current = window.at(-1);
      if (current.spreadBps > TABDEAL_FAPI_ROTATING_PAPER_POLICY.maximumSpreadBps) continue;
      const decision = directionForFamily(family, current, window[0], momentumThresholdBps);
      if (!decision) continue;

      const markouts = {};
      for (const horizon of TABDEAL_FAPI_ROTATING_PAPER_POLICY.markoutHorizonsMinutes) {
        const key = symbol + "|" + horizon;
        const previousEntry = lastEntryBySymbolAndHorizon.get(key) ?? 0;
        if (TABDEAL_FAPI_ROTATING_PAPER_POLICY.nonOverlappingMarkoutCooldown &&
            current.capturedAtMs - previousEntry < horizon * MINUTE_MS) {
          markouts[horizon + "m"] = null;
          continue;
        }
        const exit = targetSnapshot(rows, i, horizon);
        const outcome = exit ? markout(current, exit, decision.side) : null;
        markouts[horizon + "m"] = outcome;
        if (outcome) lastEntryBySymbolAndHorizon.set(key, current.capturedAtMs);
      }

      candidates.push({
        symbol,
        family,
        side: decision.side,
        entryAt: current.capturedAt,
        spreadBps: Number(current.spreadBps.toFixed(4)),
        depthImbalance: Number(current.depthImbalance.toFixed(4)),
        momentumLookbackMinutes,
        momentumBps: Number(decision.momentumBps.toFixed(4)),
        referenceQuoteNotional: TABDEAL_FAPI_ROTATING_PAPER_POLICY.referenceQuoteNotional,
        markouts,
        methodology: "20m_public_depth_snapshots_non_overlapping_forward_markout_only"
      });
    }
  }

  const outcomes = Object.fromEntries(
    TABDEAL_FAPI_ROTATING_PAPER_POLICY.markoutHorizonsMinutes.map(horizon => [
      horizon,
      candidates.flatMap(row => row.markouts[horizon + "m"] ? [row.markouts[horizon + "m"]] : [])
    ])
  );
  const result = {
    family,
    momentumLookbackMinutes,
    momentumThresholdBps,
    candidateCount: candidates.length,
    latestCandidates: candidates.slice(-100)
  };
  for (const horizon of TABDEAL_FAPI_ROTATING_PAPER_POLICY.markoutHorizonsMinutes) {
    result["completed" + horizon + "m"] = outcomes[horizon].length;
    result["outcomes" + horizon + "m"] = summarizeOutcomes(outcomes[horizon]);
  }
  return result;
}

export function runTabdealFapiRotatingPaperResearch(normalizedHistory, {
  generatedAtMs = Date.now()
} = {}) {
  if (!isRecord(normalizedHistory) || !isRecord(normalizedHistory.symbols) ||
      !Number.isSafeInteger(generatedAtMs) || generatedAtMs <= 0) {
    throw new Error("rotating_paper_input_invalid");
  }
  const symbols = Object.keys(normalizedHistory.symbols);
  if (!symbols.length || symbols.some(symbol => !validSymbol(symbol))) {
    throw new Error("rotating_paper_symbols_invalid");
  }
  const rowsBySymbol = Object.fromEntries(symbols.map(symbol => [
    symbol,
    Array.isArray(normalizedHistory.symbols[symbol])
      ? normalizedHistory.symbols[symbol].filter(row => row && Number.isSafeInteger(row.capturedAtMs))
      : []
  ]));
  const strategies = [
    {
      family: "BOOK_IMBALANCE",
      lookbackSnapshots: TABDEAL_FAPI_ROTATING_PAPER_POLICY.lookbackSnapshots,
      momentumThresholdBps: TABDEAL_FAPI_ROTATING_PAPER_POLICY.momentumThresholdBps,
      momentumLookbackMinutes: 60
    },
    {
      family: "PRICE_MOMENTUM_1H",
      lookbackSnapshots: TABDEAL_FAPI_ROTATING_PAPER_POLICY.lookbackSnapshots,
      momentumThresholdBps: TABDEAL_FAPI_ROTATING_PAPER_POLICY.momentumThresholdBps,
      momentumLookbackMinutes: 60
    },
    {
      family: "IMBALANCE_PLUS_MOMENTUM_1H",
      lookbackSnapshots: TABDEAL_FAPI_ROTATING_PAPER_POLICY.lookbackSnapshots,
      momentumThresholdBps: TABDEAL_FAPI_ROTATING_PAPER_POLICY.momentumThresholdBps,
      momentumLookbackMinutes: 60
    },
    {
      family: "PRICE_MOMENTUM_4H",
      lookbackSnapshots: TABDEAL_FAPI_ROTATING_PAPER_POLICY.lookbackSnapshotsFourHour,
      momentumThresholdBps: TABDEAL_FAPI_ROTATING_PAPER_POLICY.momentumThresholdFourHourBps,
      momentumLookbackMinutes: 240
    },
    {
      family: "IMBALANCE_PLUS_MOMENTUM_4H",
      lookbackSnapshots: TABDEAL_FAPI_ROTATING_PAPER_POLICY.lookbackSnapshotsFourHour,
      momentumThresholdBps: TABDEAL_FAPI_ROTATING_PAPER_POLICY.momentumThresholdFourHourBps,
      momentumLookbackMinutes: 240
    }
  ].map(spec => calculateFamily(rowsBySymbol, spec));
  const allRows = Object.values(rowsBySymbol).flat();
  const latestAt = allRows.length ? Math.max(...allRows.map(row => row.capturedAtMs)) : null;
  const stale = latestAt === null ||
    generatedAtMs - latestAt > TABDEAL_FAPI_ROTATING_PAPER_POLICY.staleAfterMs;

  return {
    schemaVersion: 1,
    engine: "TABDEAL_FAPI_ROTATING_MARKET_PAPER_RESEARCH",
    status: allRows.length >= 4 ? "RESEARCH_ONLY" : "WARMING_UP",
    generatedAt: new Date(generatedAtMs).toISOString(),
    policy: TABDEAL_FAPI_ROTATING_PAPER_POLICY,
    dataset: {
      source: "public_tabdeal_fapi_depth_worker",
      collectionMode: "read_only",
      cohort: TABDEAL_FAPI_ROTATING_PAPER_POLICY.cohort,
      symbolCount: symbols.length,
      totalSnapshots: allRows.length,
      dataQuality: isRecord(normalizedHistory.quality) ? {
        inputRows: Number(normalizedHistory.quality.inputRows) || 0,
        validRows: Number(normalizedHistory.quality.validRows) || 0,
        invalidRows: Number(normalizedHistory.quality.invalidRows) || 0,
        futureRows: Number(normalizedHistory.quality.futureRows) || 0,
        symbolCount: Number(normalizedHistory.quality.symbolCount) || symbols.length,
        symbolsWithData: Number(normalizedHistory.quality.symbolsWithData) || 0,
        expectedIntervalMs: Number(normalizedHistory.quality.expectedIntervalMs) || null,
        continuity: normalizedHistory.quality.continuity ?? "unknown"
      } : null,
      snapshotsBySymbol: Object.fromEntries(symbols.map(symbol => [symbol, rowsBySymbol[symbol].length])),
      earliestCaptureAt: allRows.length
        ? new Date(Math.min(...allRows.map(row => row.capturedAtMs))).toISOString() : null,
      latestCaptureAt: latestAt ? new Date(latestAt).toISOString() : null,
      latestDataStale: stale,
      continuity: "observed_20m_rotating_snapshots_only_no_interpolation"
    },
    strategies,
    promotionGate: {
      minimumIndependentOutOfSampleTrades: TABDEAL_FAPI_ROTATING_PAPER_POLICY.minimumIndependentOosTrades,
      independentOutOfSampleTradesVerified: false,
      accountFeeScheduleVerified: false,
      fundingScheduleVerified: false,
      exchangeMinimumOrderVerified: false,
      accountCollateralVerified: false,
      apiOrderPermissionVerified: false,
      serverSideStopVerified: false,
      liquidationMaintenanceScheduleVerified: false,
      allCostPositiveExpectancyVerified: false,
      liveExecutionAllowed: false,
      blockers: [
        ...(stale ? ["latest_rotating_book_history_stale"] : []),
        "sample_is_not_an_independent_walk_forward_holdout",
        "20_minute_rotating_snapshots_are_not_a_continuous_trade_tape",
        "account_fapi_usdt_collateral_not_verified",
        "account_specific_fapi_fee_schedule_not_verified",
        "funding_cost_and_schedule_not_verified",
        "exchange_minimum_order_not_verified",
        "private_symbol_leverage_not_verified_for_all_markets",
        "server_side_stop_and_liquidation_buffer_not_verified",
        "paper_markouts_are_not_actual_fills_or_realized_pnl"
      ]
    },
    safety: {
      publicDataOnly: true,
      privateEndpointsUsed: false,
      ordersSubmitted: false,
      ordersCancelled: false,
      leverageChanged: false,
      stopsChanged: false,
      fundsMoved: false,
      liveTradingEnabled: false
    }
  };
}
