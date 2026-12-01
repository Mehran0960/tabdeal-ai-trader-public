export const TABDEAL_IRT_PAPER_PORTFOLIO_POLICY = Object.freeze({
  portfolioId: "tabdeal-irt-toman-paper-v1",
  quoteAsset: "IRT",
  quoteUnit: "TOMAN",
  initialCapitalToman: 1_000_000,
  feeBpsPerSide: 40,
  latencyBufferBps: 5,
  maxEntrySpreadBps: 30,
  maxPositionExposurePct: 0.20,
  maxRiskPerTradePct: 0.005,
  maxDailyLossPct: 0.02,
  maxDrawdownPct: 0.10,
  stopAtrMultiple: 1.5,
  minStopDistancePct: 0.015,
  maxStopDistancePct: 0.02,
  takeProfits: Object.freeze([
    Object.freeze({multipleR: 1, fraction: 0.40, name: "TP1"}),
    Object.freeze({multipleR: 2, fraction: 0.30, name: "TP2"}),
    Object.freeze({multipleR: 3, fraction: 0.30, name: "TP3"})
  ]),
  maxHoldingMs: 24 * 60 * 60_000,
  lossStreakLimit: 3,
  lossStreakCooldownMs: 6 * 60 * 60_000,
  leaseMs: 45_000,
  candleIntervalMs: 60_000,
  candleBatchLimit: 240,
  maxTicketToman: 93_750,
  newEntriesEnabledByDefault: false
});

const POLICY = TABDEAL_IRT_PAPER_PORTFOLIO_POLICY;
const finitePositive = value => Number.isFinite(Number(value)) && Number(value) > 0;
const finiteNonNegative = value => Number.isFinite(Number(value)) && Number(value) >= 0;
const roundMoney = value => Math.round((Number(value) + Number.EPSILON) * 1e4) / 1e4;
const roundQuantity = value => Math.round((Number(value) + Number.EPSILON) * 1e10) / 1e10;
const utcDateKey = value => new Date(value).toISOString().slice(0, 10);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createTabdealIrtPaperPortfolioState(nowMs = Date.now()) {
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) {
    throw new Error("irt_paper_portfolio_clock_invalid");
  }
  return {
    schemaVersion: 1,
    portfolioId: POLICY.portfolioId,
    quoteAsset: POLICY.quoteAsset,
    quoteUnit: POLICY.quoteUnit,
    initialCapitalToman: POLICY.initialCapitalToman,
    cashToman: POLICY.initialCapitalToman,
    equityToman: POLICY.initialCapitalToman,
    realizedPnlToman: 0,
    unrealizedPnlToman: 0,
    peakEquityToman: POLICY.initialCapitalToman,
    maxDrawdownPct: 0,
    dailyDateUtc: utcDateKey(nowMs),
    dailyStartEquityToman: POLICY.initialCapitalToman,
    dailyLossPct: 0,
    completedTrades: 0,
    wins: 0,
    losses: 0,
    lossStreak: 0,
    cooldownUntilMs: 0,
    grossProfitToman: 0,
    grossLossToman: 0,
    rejectedEntries: 0,
    position: null,
    halted: false,
    haltReason: null,
    executionBlockedReason: null,
    lastMarkPrice: null,
    lastMarkAtMs: null,
    lastDecision: {status: "initialized", reason: "paper_portfolio_initialized"},
    updatedAtMs: nowMs
  };
}

function currentLiquidationValue(state, markPrice = null) {
  const position = state.position;
  if (!position) return 0;
  const price = finitePositive(markPrice) ? Number(markPrice) :
    (finitePositive(state.lastMarkPrice) ? Number(state.lastMarkPrice) : Number(position.entryPrice));
  const gross = Number(position.remainingQuantity) * price;
  const estimatedExitCostBps = Number(position.exitCostBps) + POLICY.feeBpsPerSide;
  return Math.max(0, gross * (1 - estimatedExitCostBps / 10_000));
}

function updateEquity(state, markPrice = null, markAtMs = null) {
  const liquidationValue = currentLiquidationValue(state, markPrice);
  const position = state.position;
  const remainingEntryCost = position
    ? Number(position.remainingEntryNotionalToman) + Number(position.remainingEntryFeeToman)
    : 0;
  state.unrealizedPnlToman = roundMoney(liquidationValue - remainingEntryCost);
  state.equityToman = roundMoney(Number(state.cashToman) + liquidationValue);
  if (finitePositive(markPrice)) state.lastMarkPrice = Number(markPrice);
  if (Number.isSafeInteger(markAtMs) && markAtMs > 0) state.lastMarkAtMs = markAtMs;
  if (state.equityToman > Number(state.peakEquityToman)) {
    state.peakEquityToman = state.equityToman;
  }
  const peak = Number(state.peakEquityToman);
  const drawdown = peak > 0 ? Math.max(0, (peak - state.equityToman) / peak) : 0;
  state.maxDrawdownPct = Math.max(Number(state.maxDrawdownPct || 0), drawdown * 100);
  const dailyStart = Number(state.dailyStartEquityToman);
  state.dailyLossPct = dailyStart > 0
    ? Math.max(0, (dailyStart - state.equityToman) / dailyStart * 100)
    : 0;
  return state.equityToman;
}

function normalizeCandle(row, symbol) {
  const candle = {
    symbol: String(row?.symbol || symbol || "").trim().toUpperCase(),
    minuteOpenMs: Number(row?.minute_open_ms ?? row?.minuteOpenMs),
    open: Number(row?.open_price ?? row?.open),
    high: Number(row?.high_price ?? row?.high),
    low: Number(row?.low_price ?? row?.low),
    close: Number(row?.close_price ?? row?.close),
    continuityEpoch: Number(row?.continuity_epoch ?? row?.continuityEpoch),
    coverageStatus: String(row?.coverage_status ?? row?.coverageStatus ?? ""),
    tradeCount: Number(row?.trade_count ?? row?.tradeCount ?? 0),
    isClosed: row?.is_closed === undefined && row?.isClosed === undefined
      ? true : Number(row?.is_closed ?? row?.isClosed) === 1 || row?.isClosed === true
  };
  if (!/^[A-Z0-9]{2,26}IRT$/.test(candle.symbol) || candle.symbol === "USDTIRT" ||
      !Number.isSafeInteger(candle.minuteOpenMs) || candle.minuteOpenMs <= 0 ||
      ![candle.open, candle.high, candle.low, candle.close].every(finitePositive) ||
      candle.high < Math.max(candle.open, candle.close, candle.low) ||
      candle.low > Math.min(candle.open, candle.close, candle.high) ||
      !Number.isSafeInteger(candle.continuityEpoch) || candle.continuityEpoch < 0 ||
      !["complete", "no_trade"].includes(candle.coverageStatus) ||
      !Number.isSafeInteger(candle.tradeCount) || candle.tradeCount < 0 ||
      !candle.isClosed ||
      (candle.coverageStatus === "complete" && candle.tradeCount < 1) ||
      (candle.coverageStatus === "no_trade" && candle.tradeCount !== 0)) {
    throw new Error("irt_paper_portfolio_candle_invalid");
  }
  return candle;
}

function makeEvent({eventId, symbol, side, eventAtMs, candleOpenMs, quantity,
  price, notional, fee, realizedPnl = null, reason, metadata = {}}) {
  return {
    eventId,
    symbol,
    side,
    eventAtMs,
    candleOpenMs,
    quantity: roundQuantity(quantity),
    averagePrice: roundMoney(price),
    quoteNotionalToman: roundMoney(notional),
    feePaidToman: roundMoney(fee),
    realizedPnlToman: realizedPnl === null ? null : roundMoney(realizedPnl),
    reason,
    metadata
  };
}

function sellQuantity(state, position, quantity, candle, price, reason, nowMs, events) {
  const available = Number(position.remainingQuantity);
  const amount = Math.min(available, Number(quantity));
  if (!finitePositive(amount) || !finitePositive(price)) return false;
  const fraction = Math.min(1, amount / available);
  const allocatedNotional = Number(position.remainingEntryNotionalToman) * fraction;
  const allocatedEntryFee = Number(position.remainingEntryFeeToman) * fraction;
  const notional = amount * price;
  const exitFee = notional * POLICY.feeBpsPerSide / 10_000;
  const netProceeds = notional - exitFee;
  const realized = netProceeds - allocatedNotional - allocatedEntryFee;

  position.remainingQuantity = roundQuantity(Math.max(0, available - amount));
  position.remainingEntryNotionalToman = roundMoney(
    Math.max(0, Number(position.remainingEntryNotionalToman) - allocatedNotional)
  );
  position.remainingEntryFeeToman = roundMoney(
    Math.max(0, Number(position.remainingEntryFeeToman) - allocatedEntryFee)
  );
  position.tradeRealizedPnlToman = roundMoney(Number(position.tradeRealizedPnlToman) + realized);
  position.exitFeePaidToman = roundMoney(Number(position.exitFeePaidToman) + exitFee);
  state.realizedPnlToman = roundMoney(Number(state.realizedPnlToman) + realized);

  state.cashToman = roundMoney(Number(state.cashToman) + netProceeds);

  events.push(makeEvent({
    eventId: "irtp-v1:" + position.symbol + ":SELL:" + position.entryCandleOpenMs +
      ":" + candle.minuteOpenMs + ":" + reason,
    symbol: position.symbol,
    side: "SELL",
    eventAtMs: nowMs,
    candleOpenMs: candle.minuteOpenMs,
    quantity: amount,
    price,
    notional,
    fee: exitFee,
    realizedPnl: realized,
    reason,
    metadata: {
      entryEventId: position.entryEventId,
      entryPrice: position.entryPrice,
      targetR: position.initialRiskPerUnit > 0
        ? (Number(price) - Number(position.entryPrice)) / Number(position.initialRiskPerUnit)
        : null,
      exitCostBps: position.exitCostBps,
      feeBpsPerSide: POLICY.feeBpsPerSide,
      allocatedEntryNotionalToman: roundMoney(allocatedNotional),
      allocatedEntryFeeToman: roundMoney(allocatedEntryFee)
    }
  }));

  if (position.remainingQuantity <= Math.max(1e-10, Number(position.initialQuantity) * 1e-9)) {
    position.remainingQuantity = 0;
  }
  return true;
}

function finalizePosition(state, position, nowMs) {
  const pnl = roundMoney(Number(position.tradeRealizedPnlToman));
  state.completedTrades = Number(state.completedTrades) + 1;
  if (pnl > 0) {
    state.wins = Number(state.wins) + 1;
    state.lossStreak = 0;
    state.grossProfitToman = roundMoney(Number(state.grossProfitToman) + pnl);
  } else {
    state.losses = Number(state.losses) + 1;
    state.lossStreak = Number(state.lossStreak) + 1;
    state.grossLossToman = roundMoney(Number(state.grossLossToman) + Math.abs(pnl));
    if (state.lossStreak >= POLICY.lossStreakLimit) {
      state.cooldownUntilMs = nowMs + POLICY.lossStreakCooldownMs;
    }
  }
  state.lastClosedTrade = {
    symbol: position.symbol,
    entryAtMs: position.entryAtMs,
    exitAtMs: nowMs,
    realizedPnlToman: pnl,
    exitReason: position.lastExitReason || "position_closed"
  };
  state.position = null;
}

function closeRemaining(state, position, candle, referencePrice, reason, nowMs, events) {
  const exitPrice = referencePrice * (1 - Number(position.exitCostBps) / 10_000);
  const wasSold = sellQuantity(state, position, Number(position.remainingQuantity), candle,
    exitPrice, reason, nowMs, events);
  if (wasSold) {
    position.lastExitReason = reason;
    if (position.remainingQuantity === 0) {
      state.position = position;
      finalizePosition(state, position, nowMs);
    }
  }
  return wasSold;
}

function checkRiskHalt(state, position, candle, nowMs, events) {
  updateEquity(state, candle.close, candle.minuteOpenMs + POLICY.candleIntervalMs);
  const dailyLimit = state.dailyLossPct >= POLICY.maxDailyLossPct * 100;
  const drawdownLimit = state.maxDrawdownPct >= POLICY.maxDrawdownPct * 100;
  if (!dailyLimit && !drawdownLimit) return false;
  if (position && state.position) {
    closeRemaining(state, position, candle, candle.close,
      dailyLimit ? "portfolio_daily_loss_halt" : "portfolio_drawdown_halt", nowMs, events);
  }
  state.halted = true;
  state.haltReason = dailyLimit ? "daily_loss_limit_reached" : "maximum_drawdown_reached";
  state.lastDecision = {status: "halted", reason: state.haltReason, atMs: nowMs};
  return true;
}

function processPositionCandle(state, position, candle, nowMs, events) {
  if (candle.minuteOpenMs <= Number(position.lastProcessedCandleOpenMs)) return "unchanged";
  const expected = Number(position.lastProcessedCandleOpenMs) + POLICY.candleIntervalMs;
  if (candle.minuteOpenMs !== expected ||
      candle.continuityEpoch !== Number(position.continuityEpoch)) {
    state.executionBlockedReason = "position_candle_gap_or_epoch_change";
    state.lastDecision = {
      status: "blocked",
      reason: state.executionBlockedReason,
      expectedMinuteOpenMs: expected,
      actualMinuteOpenMs: candle.minuteOpenMs
    };
    return "blocked";
  }
  position.lastProcessedCandleOpenMs = candle.minuteOpenMs;
  position.lastMarkPrice = candle.close;
  position.lastMarkAtMs = candle.minuteOpenMs + POLICY.candleIntervalMs;

  // A carry-forward no-trade bar advances continuity and time, but cannot create
  // a simulated fill. Exits wait for the next observed execution trade candle.
  if (candle.coverageStatus === "no_trade") {
    updateEquity(state, candle.close, position.lastMarkAtMs);
    return "marked";
  }

  const dailyLimitAlreadyReached = state.dailyLossPct >= POLICY.maxDailyLossPct * 100;
  const drawdownLimitAlreadyReached = state.maxDrawdownPct >= POLICY.maxDrawdownPct * 100;
  if (dailyLimitAlreadyReached || drawdownLimitAlreadyReached) {
    const reason = dailyLimitAlreadyReached ? "portfolio_daily_loss_halt" : "portfolio_drawdown_halt";
    closeRemaining(state, position, candle, candle.open, reason, nowMs, events);
    state.halted = true;
    state.haltReason = dailyLimitAlreadyReached ? "daily_loss_limit_reached" : "maximum_drawdown_reached";
    state.lastDecision = {status: "halted", reason: state.haltReason, atMs: nowMs};
    updateEquity(state, candle.close, position.lastMarkAtMs);
    return "halted";
  }

  const stop = Number(position.stopPrice);
  if (candle.low <= stop) {
    const reference = candle.open <= stop ? Math.min(candle.open, stop) : stop;
    closeRemaining(state, position, candle, reference, "stop_loss", nowMs, events);
    updateEquity(state, candle.close, position.lastMarkAtMs);
    checkRiskHalt(state, state.position, candle, nowMs, events);
    return "stopped";
  }

  for (const target of POLICY.takeProfits) {
    if (position.targetsHit.includes(target.name)) continue;
    const targetPrice = Number(position.entryPrice) +
      Number(position.initialRiskPerUnit) * target.multipleR;
    if (candle.high < targetPrice) continue;
    const desiredQuantity = target.name === "TP3"
      ? Number(position.remainingQuantity)
      : Number(position.initialQuantity) * target.fraction;
    const sold = sellQuantity(state, position, desiredQuantity, candle,
      targetPrice * (1 - Number(position.exitCostBps) / 10_000),
      target.name, nowMs, events);
    if (!sold) continue;
    position.targetsHit.push(target.name);
    position.lastExitReason = target.name;
    if (target.name === "TP1") {
      const costAdjustedBreakEven = Number(position.entryPrice) *
        (1 + (2 * POLICY.feeBpsPerSide + Number(position.exitCostBps)) / 10_000);
      position.stopPrice = Math.max(Number(position.stopPrice), costAdjustedBreakEven);
      position.stopActivationAfterCandleOpenMs = candle.minuteOpenMs;
    } else if (target.name === "TP2") {
      const firstTarget = Number(position.entryPrice) + Number(position.initialRiskPerUnit);
      position.stopPrice = Math.max(Number(position.stopPrice), firstTarget);
      position.stopActivationAfterCandleOpenMs = candle.minuteOpenMs;
    }
    if (position.remainingQuantity === 0) {
      state.position = position;
      finalizePosition(state, position, nowMs);
      break;
    }
  }

  if (state.position) {
    if (nowMs - Number(position.entryAtMs) >= POLICY.maxHoldingMs) {
      closeRemaining(state, position, candle, candle.close, "time_stop_24h", nowMs, events);
    }
  }
  updateEquity(state, candle.close, position.lastMarkAtMs);
  checkRiskHalt(state, state.position, candle, nowMs, events);
  return state.halted ? "halted" : "processed";
}

function normalizePortfolioState(input, nowMs) {
  if (!input) return createTabdealIrtPaperPortfolioState(nowMs);
  if (input.schemaVersion !== 1 || input.portfolioId !== POLICY.portfolioId ||
      input.quoteUnit !== "TOMAN" || !finiteNonNegative(input.cashToman) ||
      !finiteNonNegative(input.initialCapitalToman)) {
    throw new Error("irt_paper_portfolio_state_invalid");
  }
  const state = clone(input);
  state.position = state.position || null;
  state.halted = state.halted === true;
  state.updatedAtMs = nowMs;
  return state;
}

export function advanceTabdealIrtPaperPortfolio(inputState, {
  symbol,
  candles = [],
  candidate = null,
  nowMs = Date.now(),
  allowNewEntries = POLICY.newEntriesEnabledByDefault
} = {}) {
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) {
    throw new Error("irt_paper_portfolio_clock_invalid");
  }
  const normalizedSymbol = String(symbol || candidate?.symbol || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{2,26}IRT$/.test(normalizedSymbol) || normalizedSymbol === "USDTIRT") {
    throw new Error("irt_paper_portfolio_symbol_invalid");
  }
  if (!Array.isArray(candles)) throw new Error("irt_paper_portfolio_candles_invalid");
  const state = normalizePortfolioState(inputState, nowMs);
  const events = [];
  let status = "idle";
  let reason = "no_position_or_entry_candidate";

  const today = utcDateKey(nowMs);
  if (state.dailyDateUtc !== today) {
    const startEquity = Number(state.equityToman || state.initialCapitalToman);
    state.dailyDateUtc = today;
    state.dailyStartEquityToman = startEquity;
    state.dailyLossPct = 0;
  }

  let orderedCandles = candles.map(row => normalizeCandle(row, normalizedSymbol))
    .filter(row => row.symbol === normalizedSymbol)
    .sort((a, b) => a.minuteOpenMs - b.minuteOpenMs);
  for (let i = 1; i < orderedCandles.length; i++) {
    if (orderedCandles[i].minuteOpenMs === orderedCandles[i - 1].minuteOpenMs) {
      throw new Error("irt_paper_portfolio_duplicate_candle");
    }
  }

  let position = state.position;
  if (position && position.symbol !== normalizedSymbol) {
    state.updatedAtMs = nowMs;
    return {status: "position_open_on_other_symbol", reason: "single_position_limit", state, events};
  }
  if (position) {
    for (const candle of orderedCandles) {
      if (!state.position) break;
      const result = processPositionCandle(state, position, candle, nowMs, events);
      if (result === "blocked") {
        state.updatedAtMs = nowMs;
        return {status: "blocked", reason: state.executionBlockedReason, state, events};
      }
      if (!state.position || result === "halted") {
        position = null;
        break;
      }
      position = state.position;
    }
    if (state.executionBlockedReason && orderedCandles.length) {
      state.executionBlockedReason = null;
    }
    if (state.position) {
      const latest = orderedCandles.at(-1);
      if (latest) updateEquity(state, latest.close, latest.minuteOpenMs + POLICY.candleIntervalMs);
    }
    status = events.length ? "position_updated" : "position_monitored";
    reason = events.length ? "paper_exit_events_recorded" : "position_marked_to_market";
  }

  if (state.halted) {
    state.updatedAtMs = nowMs;
    return {status: "halted", reason: state.haltReason || "portfolio_halted", state, events};
  }

  if (candidate && !allowNewEntries) {
    if (status === "idle") {
      status = "entry_blocked";
      reason = "new_entries_disabled";
      state.lastDecision = {status, reason, symbol: normalizedSymbol, atMs: nowMs};
    }
  } else if (candidate) {
    const entryAtMs = Number(candidate.entryAtMs ?? nowMs);
    const entryPrice = Number(candidate.entryPrice);
    const quantity = Number(candidate.quantity);
    const atr14 = Number(candidate.atr14);
    const spreadBps = Number(candidate.spreadBps);
    const candleOpenMs = Number(candidate.candleOpenMs);
    const continuityEpoch = Number(candidate.continuityEpoch);
    let rejectReason = null;

    if (String(candidate.symbol || normalizedSymbol).toUpperCase() !== normalizedSymbol ||
        !finitePositive(entryPrice) || !finitePositive(quantity) || !finitePositive(atr14) ||
        !Number.isFinite(spreadBps) || spreadBps < 0 || spreadBps > POLICY.maxEntrySpreadBps ||
        !Number.isSafeInteger(candleOpenMs) || candleOpenMs <= 0 ||
        !Number.isSafeInteger(continuityEpoch) || continuityEpoch < 0 ||
        !Number.isSafeInteger(entryAtMs) || entryAtMs > nowMs || nowMs - entryAtMs > 120_000) {
      rejectReason = "entry_candidate_invalid_or_stale";
    } else if (state.executionBlockedReason) {
      rejectReason = state.executionBlockedReason;
    } else if (state.position) {
      rejectReason = "single_position_limit";
    } else if (state.cooldownUntilMs > nowMs) {
      rejectReason = "loss_streak_cooldown";
    } else {
      const notional = entryPrice * quantity;
      const entryFee = notional * POLICY.feeBpsPerSide / 10_000;
      const stopDistance = Math.max(atr14 * POLICY.stopAtrMultiple,
        entryPrice * POLICY.minStopDistancePct);
      const stopDistancePct = stopDistance / entryPrice;
      const exitCostBps = spreadBps / 2 + POLICY.latencyBufferBps;
      const estimatedRoundTripCost = entryFee +
        notional * (POLICY.feeBpsPerSide + exitCostBps) / 10_000;
      const estimatedRisk = quantity * stopDistance + estimatedRoundTripCost;
      const equity = updateEquity(state);
      if (state.dailyLossPct >= POLICY.maxDailyLossPct * 100) {
        state.halted = true;
        state.haltReason = "daily_loss_limit_reached";
        rejectReason = state.haltReason;
      } else if (state.maxDrawdownPct >= POLICY.maxDrawdownPct * 100) {
        state.halted = true;
        state.haltReason = "maximum_drawdown_reached";
        rejectReason = state.haltReason;
      } else if (notional > POLICY.maxTicketToman) {
        rejectReason = "paper_ticket_exceeds_absolute_toman_cap";
      } else if (notional / equity > POLICY.maxPositionExposurePct) {
        rejectReason = "portfolio_exposure_limit";
      } else if (estimatedRisk / equity > POLICY.maxRiskPerTradePct) {
        rejectReason = "risk_per_trade_limit";
      } else if (stopDistancePct > POLICY.maxStopDistancePct) {
        rejectReason = "stop_distance_too_wide";
      } else if (Number(state.cashToman) < notional + entryFee) {
        rejectReason = "insufficient_virtual_cash";
      } else {
        const entryEventId = "irtp-v1:" + normalizedSymbol + ":BUY:" + candleOpenMs;
        const stopPrice = entryPrice - stopDistance;
        const positionRecord = {
          symbol: normalizedSymbol,
          strategyVersion: String(candidate.strategyVersion || "unknown"),
          entryEventId,
          entryAtMs,
          entryCandleOpenMs: candleOpenMs,
          continuityEpoch,
          entryPrice,
          initialQuantity: roundQuantity(quantity),
          remainingQuantity: roundQuantity(quantity),
          entryNotionalToman: roundMoney(notional),
          remainingEntryNotionalToman: roundMoney(notional),
          entryFeeToman: roundMoney(entryFee),
          remainingEntryFeeToman: roundMoney(entryFee),
          initialRiskPerUnit: roundMoney(stopDistance),
          stopPrice: roundMoney(stopPrice),
          stopActivationAfterCandleOpenMs: candleOpenMs,
          targetsHit: [],
          entrySpreadBps: spreadBps,
          exitCostBps,
          exitFeePaidToman: 0,
          tradeRealizedPnlToman: 0,
          lastProcessedCandleOpenMs: candleOpenMs,
          lastMarkPrice: entryPrice,
          lastMarkAtMs: entryAtMs
        };
        state.cashToman = roundMoney(Number(state.cashToman) - notional - entryFee);
        state.position = positionRecord;
        state.lastMarkPrice = entryPrice;
        state.lastMarkAtMs = entryAtMs;
        events.push(makeEvent({
          eventId: entryEventId,
          symbol: normalizedSymbol,
          side: "BUY",
          eventAtMs: entryAtMs,
          candleOpenMs,
          quantity,
          price: entryPrice,
          notional,
          fee: entryFee,
          reason: "strategy_entry",
          metadata: {
            strategyVersion: positionRecord.strategyVersion,
            quoteUnit: "TOMAN",
            stopPrice,
            riskToman: roundMoney(estimatedRisk),
            riskPct: estimatedRisk / equity * 100,
            exposurePct: notional / equity * 100,
            feeBpsPerSide: POLICY.feeBpsPerSide,
            exitCostBps,
            takeProfitPrices: POLICY.takeProfits.map(item => ({
              name: item.name, price: roundMoney(entryPrice + stopDistance * item.multipleR),
              fraction: item.fraction
            }))
          }
        }));
        updateEquity(state, entryPrice, entryAtMs);
        status = "entry_opened";
        reason = "risk_checked_paper_entry_opened";
        state.lastDecision = {status, reason, symbol: normalizedSymbol, atMs: nowMs};
      }
    }

    if (rejectReason) {
      state.rejectedEntries = Number(state.rejectedEntries) + 1;
      state.lastDecision = {status: "entry_rejected", reason: rejectReason, symbol: normalizedSymbol, atMs: nowMs};
      status = "entry_rejected";
      reason = rejectReason;
    }
  }

  state.updatedAtMs = nowMs;
  return {status, reason, state, events};
}

function parseStoredState(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    throw new Error("irt_paper_portfolio_state_json_invalid");
  }
}

export async function runTabdealIrtPaperPortfolio(env, {
  symbol,
  nowMs = Date.now(),
  candidate = null,
  allowNewEntries = POLICY.newEntriesEnabledByDefault
} = {}) {
  const normalizedSymbol = String(symbol || candidate?.symbol || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{2,26}IRT$/.test(normalizedSymbol) || normalizedSymbol === "USDTIRT") {
    return {status: "blocked", reason: "irt_symbol_not_allowlisted", liveTradingEnabled: false};
  }
  const initialState = createTabdealIrtPaperPortfolioState(nowMs);
  const lockToken = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO tabdeal_irt_paper_portfolio_state " +
    "(portfolio_id,state_json,lease_token,lease_until_ms,updated_at_ms) VALUES (?,?,NULL,0,?)"
  ).bind(POLICY.portfolioId, JSON.stringify(initialState), nowMs).run();
  const lock = await env.DB.prepare(
    "UPDATE tabdeal_irt_paper_portfolio_state SET lease_token=?,lease_until_ms=?,updated_at_ms=? " +
    "WHERE portfolio_id=? AND lease_until_ms<=?"
  ).bind(lockToken, nowMs + POLICY.leaseMs, nowMs, POLICY.portfolioId, nowMs).run();
  if (Number(lock.meta?.changes || 0) !== 1) {
    return {status: "skipped_lock_held", reason: "irt_portfolio_lease_held", symbol: normalizedSymbol};
  }

  let committed = false;
  try {
    const stored = await env.DB.prepare(
      "SELECT state_json FROM tabdeal_irt_paper_portfolio_state WHERE portfolio_id=? AND lease_token=?"
    ).bind(POLICY.portfolioId, lockToken).first();
    const priorState = parseStoredState(stored?.state_json);
    if (!priorState) throw new Error("irt_paper_portfolio_state_missing");

    let candles = [];
    if (priorState.position?.symbol === normalizedSymbol) {
      const from = Number(priorState.position.lastProcessedCandleOpenMs);
      const until = Math.floor(nowMs / POLICY.candleIntervalMs) * POLICY.candleIntervalMs -
        POLICY.candleIntervalMs;
      if (!Number.isSafeInteger(from) || from <= 0) throw new Error("irt_paper_position_cursor_invalid");
      if (until > from) {
        const result = await env.DB.prepare(
          "SELECT symbol,minute_open_ms,open_price,high_price,low_price,close_price," +
          "continuity_epoch,coverage_status,trade_count,is_closed " +
          "FROM tabdeal_spot_candles_1m WHERE symbol=? AND minute_open_ms>? AND minute_open_ms<=? " +
          "AND is_closed=1 ORDER BY minute_open_ms ASC LIMIT ?"
        ).bind(normalizedSymbol, from, until, POLICY.candleBatchLimit).all();
        candles = result.results || [];
      }
    }

    const advanced = advanceTabdealIrtPaperPortfolio(priorState, {
      symbol: normalizedSymbol,
      candles,
      candidate,
      nowMs,
      allowNewEntries
    });
    const statements = [
      env.DB.prepare(
        "UPDATE tabdeal_irt_paper_portfolio_state SET state_json=?,updated_at_ms=? " +
        "WHERE portfolio_id=? AND lease_token=?"
      ).bind(JSON.stringify(advanced.state), nowMs, POLICY.portfolioId, lockToken)
    ];
    for (const event of advanced.events) {
      statements.push(env.DB.prepare(
        "INSERT OR IGNORE INTO tabdeal_irt_paper_portfolio_events " +
        "(event_id,portfolio_id,symbol,side,event_at_ms,candle_open_ms,quantity,average_price," +
        "quote_notional_toman,fee_paid_toman,realized_pnl_toman,reason,metadata_json) " +
        "SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (" +
        "SELECT 1 FROM tabdeal_irt_paper_portfolio_state WHERE portfolio_id=? AND lease_token=?)"
      ).bind(
        event.eventId, POLICY.portfolioId, event.symbol, event.side, event.eventAtMs,
        event.candleOpenMs, event.quantity, event.averagePrice, event.quoteNotionalToman,
        event.feePaidToman, event.realizedPnlToman, event.reason, JSON.stringify(event.metadata),
        POLICY.portfolioId, lockToken
      ));
    }
    statements.push(env.DB.prepare(
      "UPDATE tabdeal_irt_paper_portfolio_state SET lease_token=NULL,lease_until_ms=0 " +
      "WHERE portfolio_id=? AND lease_token=?"
    ).bind(POLICY.portfolioId, lockToken));
    await env.DB.batch(statements);
    committed = true;
    return {
      status: advanced.status,
      reason: advanced.reason,
      symbol: normalizedSymbol,
      state: advanced.state,
      eventsRecorded: advanced.events.length,
      newEntriesAllowed: allowNewEntries,
      entrySuppressed: Boolean(candidate && !allowNewEntries),
      liveTradingEnabled: false,
      exchangeOrdersCreated: 0,
      fundsMoved: false
    };
  } finally {
    if (!committed) {
      await env.DB.prepare(
        "UPDATE tabdeal_irt_paper_portfolio_state SET lease_token=NULL,lease_until_ms=0,updated_at_ms=? " +
        "WHERE portfolio_id=? AND lease_token=?"
      ).bind(Date.now(), POLICY.portfolioId, lockToken).run().catch(() => {});
    }
  }
}

export async function readTabdealIrtPaperPortfolioSummary(env) {
  const [stored, eventRows] = await Promise.all([
    env.DB.prepare(
      "SELECT state_json,updated_at_ms FROM tabdeal_irt_paper_portfolio_state WHERE portfolio_id=?"
    ).bind(POLICY.portfolioId).first(),
    env.DB.prepare(
      "SELECT event_id,symbol,side,event_at_ms,candle_open_ms,quantity,average_price," +
      "quote_notional_toman,fee_paid_toman,realized_pnl_toman,reason,metadata_json " +
      "FROM tabdeal_irt_paper_portfolio_events WHERE portfolio_id=? ORDER BY event_at_ms DESC LIMIT 25"
    ).bind(POLICY.portfolioId).all()
  ]);
  const state = parseStoredState(stored?.state_json);
  const status = !state ? "not_started" : state.halted ? "halted" :
    state.executionBlockedReason ? "blocked" : "running";
  const recentEvents = (eventRows.results || []).map(row => {
    let metadata = {};
    try { metadata = JSON.parse(row.metadata_json || "{}"); } catch {}
    return {
      eventId: row.event_id,
      symbol: row.symbol,
      side: row.side,
      eventAt: new Date(Number(row.event_at_ms)).toISOString(),
      candleOpenAt: new Date(Number(row.candle_open_ms)).toISOString(),
      quantity: Number(row.quantity),
      averagePrice: Number(row.average_price),
      quoteNotionalToman: Number(row.quote_notional_toman),
      feePaidToman: Number(row.fee_paid_toman),
      realizedPnlToman: row.realized_pnl_toman === null ? null : Number(row.realized_pnl_toman),
      reason: row.reason,
      metadata
    };
  });
  const wins = Number(state?.wins || 0);
  const losses = Number(state?.losses || 0);
  const completedTrades = Number(state?.completedTrades || 0);
  return {
    provider: "TABDEAL",
    market: "SPOT",
    portfolioId: POLICY.portfolioId,
    status,
    quoteAsset: "IRT",
    quoteUnit: "TOMAN",
    policy: POLICY,
    initialCapitalToman: Number(state?.initialCapitalToman ?? POLICY.initialCapitalToman),
    cashToman: state ? Number(state.cashToman) : null,
    equityToman: state ? Number(state.equityToman) : null,
    realizedPnlToman: state ? Number(state.realizedPnlToman) : null,
    unrealizedPnlToman: state ? Number(state.unrealizedPnlToman) : null,
    maxDrawdownPct: state ? Number(state.maxDrawdownPct) : null,
    dailyLossPct: state ? Number(state.dailyLossPct) : null,
    position: state?.position ? {
      symbol: state.position.symbol,
      entryAt: new Date(Number(state.position.entryAtMs)).toISOString(),
      entryPrice: Number(state.position.entryPrice),
      remainingQuantity: Number(state.position.remainingQuantity),
      stopPrice: Number(state.position.stopPrice),
      targetsHit: [...state.position.targetsHit],
      lastMarkPrice: Number(state.position.lastMarkPrice),
      unrealizedPnlToman: Number(state.unrealizedPnlToman)
    } : null,
    performance: {
      completedTrades,
      wins,
      losses,
      winRatePct: completedTrades ? wins / completedTrades * 100 : null,
      profitFactor: Number(state?.grossLossToman) > 0
        ? Number(state.grossProfitToman) / Number(state.grossLossToman)
        : Number(state?.grossProfitToman) > 0 ? null : 0,
      rejectedEntries: Number(state?.rejectedEntries || 0),
      cooldownUntil: state?.cooldownUntilMs ? new Date(Number(state.cooldownUntilMs)).toISOString() : null
    },
    lastDecision: state?.lastDecision || null,
    halted: state?.halted === true,
    haltReason: state?.haltReason || null,
    executionBlockedReason: state?.executionBlockedReason || null,
    updatedAt: stored?.updated_at_ms ? new Date(Number(stored.updated_at_ms)).toISOString() : null,
    recentEvents,
    lifecycleVerified: Boolean(state && state.schemaVersion === 1 &&
      state.portfolioId === POLICY.portfolioId && state.quoteUnit === "TOMAN"),
    execution: {
      paperOnly: true,
      liveTradingEnabled: false,
      accountApiUsed: false,
      exchangeOrdersCreated: 0,
      fundsMoved: false
    }
  };
}
