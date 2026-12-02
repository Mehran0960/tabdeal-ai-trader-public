import {calculateRiskPlan} from "./risk.js";
import {walkPaperOrderbook} from "./paper-engine.js";
import {buildSpotTakeProfitLadder, SPOT_TAKE_PROFIT_TARGETS} from "./spot-take-profit-ladder.js";

export const TABDEAL_PAPER_BOT_POLICY = Object.freeze({
  portfolioId: "tabdeal-forward-paper-v1",
  strategyVersion: "ema9-21-50-rsi14-macd-5m-v1",
  initialCapitalUsdt: 100,
  riskFraction: 0.0025,
  maxExposureFraction: 0.20,
  maxDailyLossFraction: 0.02,
  maxDrawdownFraction: 0.20,
  feeBpsPerSide: 40,
  latencyBufferBps: 5,
  targetExitLatencyBufferBps: 5,
  minimumWeightedTakeProfitNetBps: 20,
  maximumSlippageBps: 25,
  maximumSpreadBps: 30,
  minimumSideDepthUsdt: 1000,
  maximumBookAgeMs: 8000,
  maximumSignalAgeMs: 120000,
  stopAtrMultiple: 2,
  takeProfitRiskMultiple: 3,
  stopLimitOffsetBps: 50,
  takeProfitTargets: SPOT_TAKE_PROFIT_TARGETS
});

const finite = value => Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

function fail(code) {
  throw new Error(code);
}

function utcDayKey(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function floorToStep(value, step) {
  if (!positive(value) || !positive(step)) return 0;
  const decimals = Math.min(12, Math.max(
    (String(value).split(".")[1] || "").length,
    (String(step).split(".")[1] || "").length
  ));
  const scale = 10 ** decimals;
  const valueUnits = Math.floor(Number(value) * scale + 1e-8);
  const stepUnits = Math.round(Number(step) * scale);
  if (stepUnits <= 0) return 0;
  return Math.floor(valueUnits / stepUnits) * stepUnits / scale;
}

function normalizeBook(book) {
  if (!record(book) || !Array.isArray(book.bids) || !Array.isArray(book.asks)) return null;
  const normalize = (rows, descending) => rows
    .map(row => Array.isArray(row)
      ? [Number(row[0]), Number(row[1])]
      : [Number(row?.price), Number(row?.quantity)])
    .filter(row => positive(row[0]) && positive(row[1]))
    .sort((a, b) => descending ? b[0] - a[0] : a[0] - b[0]);
  const bids = normalize(book.bids, true);
  const asks = normalize(book.asks, false);
  if (!bids.length || !asks.length || asks[0][0] <= bids[0][0]) return null;
  const mid = (bids[0][0] + asks[0][0]) / 2;
  const spreadBps = (asks[0][0] - bids[0][0]) / mid * 10000;
  const bidDepth25 = bids.filter(([price]) => price >= mid * 0.9975)
    .reduce((sum, [price, quantity]) => sum + price * quantity, 0);
  const askDepth25 = asks.filter(([price]) => price <= mid * 1.0025)
    .reduce((sum, [price, quantity]) => sum + price * quantity, 0);
  return {bids, asks, bid: bids[0][0], ask: asks[0][0], spreadBps, bidDepth25, askDepth25};
}

function bookGate(input, nowMs) {
  const age = nowMs - Number(input.bookObservedAtMs);
  if (!Number.isFinite(age) || age < -10000 || age > TABDEAL_PAPER_BOT_POLICY.maximumBookAgeMs) {
    return {ok: false, reason: "paper_bot_book_stale_or_clock_skewed"};
  }
  const book = normalizeBook(input.book);
  if (!book) return {ok: false, reason: "paper_bot_book_invalid"};
  if (book.spreadBps > TABDEAL_PAPER_BOT_POLICY.maximumSpreadBps) {
    return {ok: false, reason: "paper_bot_spread_gate_failed", book};
  }
  if (book.bidDepth25 < TABDEAL_PAPER_BOT_POLICY.minimumSideDepthUsdt ||
      book.askDepth25 < TABDEAL_PAPER_BOT_POLICY.minimumSideDepthUsdt) {
    return {ok: false, reason: "paper_bot_two_sided_depth_gate_failed", book};
  }
  return {ok: true, reason: "paper_bot_book_gate_passed", book, ageMs: age};
}

function validSignal(input, nowMs) {
  const candle = input?.candle;
  const analysis = input?.analysis;
  const signalAge = nowMs - (Number(candle?.minuteOpenMs) + 60000);
  if (!record(candle) || candle.isClosed !== true ||
      !Number.isSafeInteger(Number(candle.minuteOpenMs)) ||
      ![candle.open, candle.high, candle.low, candle.close].every(positive) ||
      candle.high < Math.max(candle.open, candle.close, candle.low) ||
      candle.low > Math.min(candle.open, candle.close, candle.high)) {
    return {ok: false, reason: "paper_bot_closed_candle_invalid"};
  }
  if (!Number.isFinite(signalAge) || signalAge < -10000 ||
      signalAge > TABDEAL_PAPER_BOT_POLICY.maximumSignalAgeMs) {
    return {ok: false, reason: "paper_bot_signal_stale"};
  }
  if (!record(analysis) || analysis.status !== "ready" ||
      !record(analysis.dataQuality) || analysis.dataQuality.status !== "usable" ||
      Number(analysis.dataQuality.materialGapCount || 0) !== 0 ||
      !record(analysis.indicators)) {
    return {ok: false, reason: "paper_bot_signal_quality_not_usable"};
  }
  return {ok: true, signalAgeMs: signalAge};
}

function marketRulesReady(rules) {
  return record(rules) && positive(rules.minQty) && positive(rules.stepSize) &&
    positive(rules.minNotional) && positive(rules.tickSize) &&
    (!rules.maxQty || positive(rules.maxQty));
}

function paperEquity(state, bookBySymbol = {}) {
  const position = state.position;
  if (!position) return Number(state.cashBalanceUsdt);
  const supplied = bookBySymbol[position.symbol];
  const book = supplied?.book || normalizeBook(supplied);
  if (!book) return null;
  const markGross = Number(position.quantity) * book.bid *
    (1 - TABDEAL_PAPER_BOT_POLICY.latencyBufferBps / 10000);
  const markFee = markGross * TABDEAL_PAPER_BOT_POLICY.feeBpsPerSide / 10000;
  return Number(state.cashBalanceUsdt) + markGross - markFee;
}

function updateRiskState(state, equity, nowMs) {
  if (!positive(equity)) return {ok: false, reason: "paper_bot_equity_unavailable"};
  const day = utcDayKey(nowMs);
  if (state.dayKeyUtc !== day) {
    state.dayKeyUtc = day;
    state.dayStartEquityUsdt = equity;
  }
  state.peakEquityUsdt = Math.max(Number(state.peakEquityUsdt), equity);
  const dailyLossFraction = Math.max(0,
    (Number(state.dayStartEquityUsdt) - equity) / Number(state.dayStartEquityUsdt));
  const drawdownFraction = Math.max(0,
    (Number(state.peakEquityUsdt) - equity) / Number(state.peakEquityUsdt));
  state.maxDrawdownPct = Math.max(Number(state.maxDrawdownPct || 0), drawdownFraction * 100);
  if (dailyLossFraction >= TABDEAL_PAPER_BOT_POLICY.maxDailyLossFraction ||
      drawdownFraction >= TABDEAL_PAPER_BOT_POLICY.maxDrawdownFraction) {
    state.halted = true;
    state.haltReason = dailyLossFraction >= TABDEAL_PAPER_BOT_POLICY.maxDailyLossFraction
      ? "paper_bot_daily_loss_limit"
      : "paper_bot_max_drawdown_limit";
  }
  return {ok: true, equity, dailyLossFraction, drawdownFraction,
    halted: state.halted === true, haltReason: state.haltReason || null};
}

function makeEvent({symbol, side, quantity, price, notional, fee, reason, nowMs, candleOpenMs, realizedPnlUsdt = null}) {
  return {
    eventId: [symbol, side, candleOpenMs, reason, nowMs].join(":"),
    symbol, side, quantity, averagePrice: price, quoteNotional: notional,
    feePaid: fee, reason, eventAtMs: nowMs, candleOpenMs, realizedPnlUsdt,
    execution: "PAPER_ONLY_LOCAL_TABDEAL_ORDERBOOK",
    exchangeOrderCreated: false
  };
}

function remainingEntryCost(position) {
  const quantity = Number(position.quantity);
  const stored = Number(position.entryCostRemainingUsdt);
  if (Number.isFinite(stored) && stored >= 0) return stored;
  const initial = Number(position.initialQuantity || position.quantity);
  const originalDebit = Number(position.entryDebitUsdt);
  if (positive(initial) && Number.isFinite(originalDebit) && originalDebit >= 0) {
    return originalDebit * quantity / initial;
  }
  return 0;
}

function applySellBookFills(remainingLevels, eligibleIndexes, fills) {
  for (const fill of fills) {
    const originalIndex = eligibleIndexes[fill.levelIndex];
    if (!Number.isInteger(originalIndex) || !remainingLevels[originalIndex]) continue;
    remainingLevels[originalIndex][1] = Math.max(
      0, Number(remainingLevels[originalIndex][1]) - Number(fill.quantity)
    );
  }
}

function tryPaperExit(state, input, reason, nowMs, bookOverride = null) {
  const position = state.position;
  const gate = bookOverride ? {ok: true, book: bookOverride} : bookGate(input, nowMs);
  if (!gate.ok) return {changed: false, reason: gate.reason};
  const quantity = Number(position.quantity);
  const fill = walkPaperOrderbook({
    side: "sell", quantity, levels: gate.book.bids,
    latencyBufferBps: TABDEAL_PAPER_BOT_POLICY.latencyBufferBps,
    maxSlippageBps: TABDEAL_PAPER_BOT_POLICY.maximumSlippageBps
  });
  if (fill.status !== "filled" ||
      Math.abs(fill.filledQuantity - quantity) > Math.max(1e-12, quantity * 1e-8)) {
    return {changed: false, reason: "paper_bot_exit_not_fully_fillable"};
  }
  const notional = fill.quoteNotional;
  const minNotional = Number(input.marketRules?.minNotional);
  if (!positive(minNotional) || notional + 1e-10 < minNotional) {
    return {changed: false, reason: "paper_bot_exit_below_market_minimum"};
  }
  const fee = notional * TABDEAL_PAPER_BOT_POLICY.feeBpsPerSide / 10000;
  const netProceeds = notional - fee;
  const allocatedEntryCost = remainingEntryCost(position);
  const realizedPnlUsdt = netProceeds - allocatedEntryCost;
  state.cashBalanceUsdt = Number(state.cashBalanceUsdt) + netProceeds;
  state.realizedPnlUsdt = Number(state.realizedPnlUsdt || 0) + realizedPnlUsdt;
  const event = makeEvent({
    symbol: position.symbol, side: "SELL", quantity: fill.filledQuantity,
    price: fill.avgFillPrice, notional, fee, reason, nowMs,
    candleOpenMs: Number(input.candle.minuteOpenMs), realizedPnlUsdt
  });
  state.position = null;
  state.lastProcessedCandleBySymbol[position.symbol] = Number(input.candle.minuteOpenMs);
  return {changed: true, event, reason: "paper_bot_position_closed"};
}

function tryPaperTargetExits(state, input, gate, nowMs) {
  const position = state.position;
  if (!Array.isArray(position.takeProfitTargets) || !position.takeProfitTargets.length) {
    return {changed: false, events: [], reason: "paper_bot_take_profit_ladder_missing"};
  }
  const remainingBids = gate.book.bids.map(([price, quantity]) => [price, quantity]);
  const buffer = TABDEAL_PAPER_BOT_POLICY.latencyBufferBps / 10000;
  const targets = [...position.takeProfitTargets]
    .filter(target => Number(input.candle.high) >= Number(target.targetPrice) &&
      Number(target.remainingQuantity) > 1e-12)
    .sort((a, b) => Number(b.riskMultiple) - Number(a.riskMultiple));
  const events = [];

  for (const target of targets) {
    if (!state.position) break;
    const targetQuantity = Math.min(
      Number(target.remainingQuantity), Number(state.position.quantity)
    );
    if (!positive(targetQuantity)) continue;

    const eligibleIndexes = [];
    const eligibleBids = [];
    for (let index = 0; index < remainingBids.length; index++) {
      const [price, amount] = remainingBids[index];
      if (Number(amount) > 1e-12 && Number(price) * (1 - buffer) >= Number(target.targetPrice)) {
        eligibleIndexes.push(index);
        eligibleBids.push([price, amount]);
      }
    }
    if (!eligibleBids.length) continue;

    const fill = walkPaperOrderbook({
      side: "sell", quantity: targetQuantity, levels: eligibleBids,
      latencyBufferBps: TABDEAL_PAPER_BOT_POLICY.latencyBufferBps,
      maxSlippageBps: TABDEAL_PAPER_BOT_POLICY.maximumSlippageBps
    });
    if (!positive(fill.filledQuantity) || !positive(fill.avgFillPrice)) continue;

    const filledQuantity = Math.min(
      Number(fill.filledQuantity), Number(target.remainingQuantity), Number(state.position.quantity)
    );
    const notional = fill.quoteNotional * filledQuantity / Number(fill.filledQuantity);
    if (!positive(notional)) continue;

    const fee = notional * TABDEAL_PAPER_BOT_POLICY.feeBpsPerSide / 10000;
    const netProceeds = notional - fee;
    const currentQuantity = Number(state.position.quantity);
    const currentEntryCost = remainingEntryCost(state.position);
    const allocatedEntryCost = currentEntryCost * filledQuantity / currentQuantity;
    const realizedPnlUsdt = netProceeds - allocatedEntryCost;

    state.cashBalanceUsdt = Number(state.cashBalanceUsdt) + netProceeds;
    state.realizedPnlUsdt = Number(state.realizedPnlUsdt || 0) + realizedPnlUsdt;
    state.position.quantity = Math.max(0, currentQuantity - filledQuantity);
    state.position.entryCostRemainingUsdt = Math.max(0, currentEntryCost - allocatedEntryCost);
    target.remainingQuantity = Math.max(0, Number(target.remainingQuantity) - filledQuantity);
    target.filledQuantity = Number(target.filledQuantity || 0) + filledQuantity;
    target.status = target.remainingQuantity <= Math.max(1e-12, Number(target.quantity) * 1e-8)
      ? "FILLED" : "PARTIALLY_FILLED";

    applySellBookFills(remainingBids, eligibleIndexes, fill.fills || []);
    const event = makeEvent({
      symbol: position.symbol, side: "SELL", quantity: filledQuantity,
      price: fill.avgFillPrice, notional, fee,
      reason: "take_profit_" + String(target.name).toLowerCase(),
      nowMs, candleOpenMs: Number(input.candle.minuteOpenMs), realizedPnlUsdt
    });
    events.push(event);
  }

  if (!events.length) return {
    changed: false, events, reason: targets.length
      ? "paper_bot_target_touched_but_no_executable_bid_at_limit"
      : "paper_bot_no_take_profit_target_touched"
  };

  const symbol = position.symbol;
  state.lastProcessedCandleBySymbol[symbol] = Number(input.candle.minuteOpenMs);
  if (Number(state.position?.quantity || 0) <= 1e-12) state.position = null;
  return {
    changed: true, events,
    reason: state.position ? "paper_bot_take_profit_partial_fills" : "paper_bot_take_profit_ladder_completed"
  };
}

function entryScore(input) {
  const x = input.analysis.indicators;
  const rsiDistance = Math.abs(Number(x.rsi14) - 58);
  const trendSpread = (Number(x.ema9) / Number(x.ema50) - 1) * 10000;
  const macdBps = Number(x.macdHistogram) / Number(x.latestClose) * 10000;
  return -rsiDistance + trendSpread * 0.02 + macdBps;
}

export function createTabdealPaperBotState({initialCapitalUsdt = TABDEAL_PAPER_BOT_POLICY.initialCapitalUsdt, nowMs = Date.now()} = {}) {
  if (!positive(initialCapitalUsdt) || !Number.isSafeInteger(nowMs)) fail("paper_bot_initial_state_invalid");
  return {
    schemaVersion: 1,
    portfolioId: TABDEAL_PAPER_BOT_POLICY.portfolioId,
    strategyVersion: TABDEAL_PAPER_BOT_POLICY.strategyVersion,
    initialCapitalUsdt: Number(initialCapitalUsdt),
    cashBalanceUsdt: Number(initialCapitalUsdt),
    peakEquityUsdt: Number(initialCapitalUsdt),
    dayStartEquityUsdt: Number(initialCapitalUsdt),
    dayKeyUtc: utcDayKey(nowMs),
    realizedPnlUsdt: 0,
    maxDrawdownPct: 0,
    halted: false,
    haltReason: null,
    position: null,
    lastProcessedCandleBySymbol: {},
    tradeCount: 0,
    lastRunAtMs: null
  };
}

export function evaluateTabdealPaperBotTick({state, signals, nowMs = Date.now(), allowNewEntries = true} = {}) {
  if (!Number.isSafeInteger(nowMs) || !Array.isArray(signals)) fail("paper_bot_tick_input_invalid");
  const current = state === undefined || state === null
    ? createTabdealPaperBotState({nowMs})
    : structuredClone(state);
  if (current.schemaVersion !== 1 ||
      current.portfolioId !== TABDEAL_PAPER_BOT_POLICY.portfolioId ||
      !positive(current.initialCapitalUsdt) ||
      !finite(current.cashBalanceUsdt) || Number(current.cashBalanceUsdt) < 0 ||
      !record(current.lastProcessedCandleBySymbol) ||
      (current.position && (!positive(current.position.quantity) ||
        typeof current.position.symbol !== "string"))) {
    fail("paper_bot_state_invalid");
  }

  const events = [];
  const normalized = signals.filter(row => record(row) &&
    /^[A-Z0-9]{2,20}USDT$/.test(String(row.symbol || "").toUpperCase()))
    .map(row => ({...row, symbol: String(row.symbol).toUpperCase()}));

  if (current.position) {
    const input = normalized.find(row => row.symbol === current.position.symbol);
    if (!input) return {
      state: current, events, changed: false, action: "HOLD",
      reason: "paper_bot_open_position_signal_missing",
      liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
    };

    const position = current.position;
    const signalCheck = validSignal(input, nowMs);
    const bookAgeMs = nowMs - Number(input.bookObservedAtMs);
    const bookIsFresh = Number.isFinite(bookAgeMs) && bookAgeMs >= -10_000 &&
      bookAgeMs <= TABDEAL_PAPER_BOT_POLICY.maximumBookAgeMs;
    const executionBook = bookIsFresh ? normalizeBook(input.book) : null;
    const gate = bookGate(input, nowMs);

    // A one-minute closed trade candle can be quiet while the executable best
    // bid has already crossed the stop. Use the live, fresh bid as an additional
    // trigger; keep candle-low triggering only for a fresh, quality-valid signal.
    const candleStopTouched = signalCheck.ok &&
      Number(input.candle.low) <= Number(position.stopPrice);
    const bidAfterLatency = executionBook
      ? executionBook.bid * (1 - TABDEAL_PAPER_BOT_POLICY.latencyBufferBps / 10_000)
      : null;
    const liveBidStopTouched = Number.isFinite(bidAfterLatency) &&
      bidAfterLatency <= Number(position.stopPrice);
    const stopTouched = candleStopTouched || liveBidStopTouched;
    const indicators = signalCheck.ok ? input.analysis.indicators : null;
    const trendLost = indicators
      ? Number(indicators.ema9) <= Number(indicators.ema21) ||
        Number(indicators.ema21) <= Number(indicators.ema50) ||
        Number(indicators.ema5m12) <= Number(indicators.ema5m26)
      : false;

    if (!executionBook) return {
      state: current, events, changed: false,
      action: stopTouched || current.halted || trendLost ? "EXIT_PENDING" : "HOLD",
      reason: stopTouched || current.halted || trendLost
        ? "exit_pending_" + (stopTouched ? "stop_loss" : current.haltReason || "trend_alignment_lost") +
          "_paper_bot_book_stale_or_invalid"
        : "paper_bot_book_stale_or_invalid",
      liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
    };

    // Mark equity using the executable bid even when the ordinary entry/TP book
    // gate rejects the spread or aggregate depth. A stop exit is independently
    // fill-tested against the live bids and the slippage cap.
    const equity = paperEquity(current, {[position.symbol]: {book: executionBook}});
    const risk = updateRiskState(current, equity, nowMs);
    // If stop and targets occur together, conservatively assume the stop came first.
    const finalReason = stopTouched ? "stop_loss"
      : risk.halted ? risk.haltReason
      : trendLost ? "trend_alignment_lost"
      : null;

    if (finalReason) {
      const exit = tryPaperExit(current, input, finalReason, nowMs, executionBook);
      if (!exit.changed) return {
        state: current, events, changed: false, action: "EXIT_PENDING",
        reason: exit.reason, risk,
        liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
      };
      events.push(exit.event);
      current.tradeCount += 1;
      current.lastRunAtMs = nowMs;
      const postExitRisk = updateRiskState(current, current.cashBalanceUsdt, nowMs);
      return {
        state: current, events, changed: true, action: "SELL",
        reason: finalReason, risk: postExitRisk,
        liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
      };
    }

    // Stale or degraded analysis must never suppress stop monitoring, but it
    // cannot authorize trend-based or candle-high take-profit decisions.
    let targetExitReason = null;
    if (signalCheck.ok && gate.ok) {
      const targetExit = tryPaperTargetExits(current, input, gate, nowMs);
      targetExitReason = targetExit.reason;
      if (targetExit.changed) {
        events.push(...targetExit.events);
        current.tradeCount += targetExit.events.length;
        current.lastRunAtMs = nowMs;
        const equityAfter = current.position
          ? paperEquity(current, {[position.symbol]: {book: executionBook}})
          : current.cashBalanceUsdt;
        const postExitRisk = updateRiskState(current, equityAfter, nowMs);
        return {
          state: current, events, changed: true,
          action: current.position ? "PARTIAL_SELL" : "SELL",
          reason: targetExit.reason, risk: postExitRisk,
          liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
        };
      }
    }

    const candleOpenMs = Number(input.candle?.minuteOpenMs);
    if (Number.isSafeInteger(candleOpenMs) && candleOpenMs > 0) {
      current.lastProcessedCandleBySymbol[position.symbol] = Math.max(
        candleOpenMs, Number(current.lastProcessedCandleBySymbol[position.symbol] || 0)
      );
    }
    current.position.lastMarkPrice = executionBook.bid;
    current.position.lastUpdatedAtMs = nowMs;
    current.lastRunAtMs = nowMs;
    const holdReason = !signalCheck.ok
      ? "paper_bot_position_monitor_only_" + signalCheck.reason
      : !gate.ok ? gate.reason
      : targetExitReason === "paper_bot_target_touched_but_no_executable_bid_at_limit"
        ? targetExitReason : "paper_bot_position_within_exit_rules";
    return {
      state: current, events, changed: true, action: "HOLD",
      reason: holdReason, risk,
      liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
    };
  }
  const equity = Number(current.cashBalanceUsdt);
  const risk = updateRiskState(current, equity, nowMs);
  if (current.halted) return {
    state: current, events, changed: false, action: "HALTED",
    reason: current.haltReason || "paper_bot_kill_switch_active", risk,
    liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
  };

  // Legacy USDT Paper ledger is now monitor-only. Preserve management of any
  // historical open position above, but never allocate another virtual entry
  // while the dual-market portfolio is the single authoritative Paper book.
  if (allowNewEntries !== true) {
    for (const input of normalized) {
      const candleOpenMs = Number(input.candle?.minuteOpenMs);
      if (Number.isSafeInteger(candleOpenMs) && candleOpenMs > 0) {
        current.lastProcessedCandleBySymbol[input.symbol] = Math.max(
          candleOpenMs, Number(current.lastProcessedCandleBySymbol[input.symbol] || 0)
        );
      }
    }
    current.lastRunAtMs = nowMs;
    return {
      state: current, events, changed: true, action: "WAIT",
      reason: "paper_bot_new_entries_disabled_authoritative_dual_market_portfolio",
      risk, liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
    };
  }

  const candidates = [];
  const rejectedEntryReasons = [];
  for (const input of normalized) {
    const check = validSignal(input, nowMs);
    if (!check.ok || input.analysis.signal !== "BUY_CANDIDATE") continue;
    const candleOpenMs = Number(input.candle.minuteOpenMs);
    if (candleOpenMs <= Number(current.lastProcessedCandleBySymbol[input.symbol] || 0)) continue;
    const book = bookGate(input, nowMs);
    if (!book.ok || !marketRulesReady(input.marketRules)) continue;
    const indicators = input.analysis.indicators;
    if (![indicators.atr14, indicators.ema9, indicators.ema21, indicators.ema50,
      indicators.ema5m12, indicators.ema5m26, indicators.rsi14, indicators.macdHistogram,
      indicators.latestClose].every(finite)) continue;
    candidates.push({...input, signalCheck: check, normalizedBook: book.book,
      score: entryScore(input)});
  }
  candidates.sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));

  for (const input of candidates) {
    const book = input.normalizedBook;
    const atr = Number(input.analysis.indicators.atr14);
    const referenceEntry = book.ask;
    const proposedStop = referenceEntry - TABDEAL_PAPER_BOT_POLICY.stopAtrMultiple * atr;
    if (!positive(proposedStop) || proposedStop >= referenceEntry) {
      current.lastProcessedCandleBySymbol[input.symbol] = Number(input.candle.minuteOpenMs);
      continue;
    }
    const plan = calculateRiskPlan({
      equity: current.cashBalanceUsdt,
      entryPrice: referenceEntry,
      stopPrice: proposedStop,
      feeBps: TABDEAL_PAPER_BOT_POLICY.feeBpsPerSide,
      slippageBps: TABDEAL_PAPER_BOT_POLICY.latencyBufferBps,
      riskFraction: TABDEAL_PAPER_BOT_POLICY.riskFraction,
      maxExposureFraction: TABDEAL_PAPER_BOT_POLICY.maxExposureFraction,
      maxDailyLossFraction: TABDEAL_PAPER_BOT_POLICY.maxDailyLossFraction,
      maxDrawdownFraction: TABDEAL_PAPER_BOT_POLICY.maxDrawdownFraction,
      killSwitch: current.halted
    });
    if (!plan.approved) {
      current.lastProcessedCandleBySymbol[input.symbol] = Number(input.candle.minuteOpenMs);
      continue;
    }
    const step = Number(input.marketRules.stepSize);
    const quantity = floorToStep(plan.quantity, step);
    const minQty = Number(input.marketRules.minQty);
    const maxQty = Number(input.marketRules.maxQty || Number.POSITIVE_INFINITY);
    if (!positive(quantity) || quantity < minQty || quantity > maxQty) {
      current.lastProcessedCandleBySymbol[input.symbol] = Number(input.candle.minuteOpenMs);
      continue;
    }
    const fill = walkPaperOrderbook({
      side: "buy", quantity, levels: book.asks,
      latencyBufferBps: TABDEAL_PAPER_BOT_POLICY.latencyBufferBps,
      maxSlippageBps: TABDEAL_PAPER_BOT_POLICY.maximumSlippageBps
    });
    if (fill.status !== "filled" ||
        Math.abs(fill.filledQuantity - quantity) > Math.max(1e-12, quantity * 1e-8)) {
      current.lastProcessedCandleBySymbol[input.symbol] = Number(input.candle.minuteOpenMs);
      continue;
    }
    const notional = fill.quoteNotional;
    const minNotional = Number(input.marketRules.minNotional);
    const fee = notional * TABDEAL_PAPER_BOT_POLICY.feeBpsPerSide / 10000;
    const debit = notional + fee;
    if (!positive(minNotional) || notional + 1e-10 < minNotional ||
        debit > Number(current.cashBalanceUsdt) + 1e-8) {
      current.lastProcessedCandleBySymbol[input.symbol] = Number(input.candle.minuteOpenMs);
      continue;
    }
    const proposedStopPrice = fill.avgFillPrice - TABDEAL_PAPER_BOT_POLICY.stopAtrMultiple * atr;
    const executableBidAfterLatency = book.bid *
      (1 - TABDEAL_PAPER_BOT_POLICY.latencyBufferBps / 10_000);
    if (!positive(proposedStopPrice) || executableBidAfterLatency <= proposedStopPrice) {
      current.lastProcessedCandleBySymbol[input.symbol] = Number(input.candle.minuteOpenMs);
      rejectedEntryReasons.push({
        symbol: input.symbol,
        reason: "paper_bot_entry_bid_already_below_stop_after_latency"
      });
      continue;
    }
    const exitLadder = buildSpotTakeProfitLadder({
      symbol: input.symbol,
      quantity: fill.filledQuantity,
      entryPrice: fill.avgFillPrice,
      stopPrice: proposedStopPrice,
      quantityStep: input.marketRules.stepSize,
      minQuantity: input.marketRules.minQty,
      maxQuantity: input.marketRules.maxQty,
      minNotional: input.marketRules.minNotional,
      priceTick: input.marketRules.tickSize,
      stopLimitOffsetBps: TABDEAL_PAPER_BOT_POLICY.stopLimitOffsetBps,
      targets: TABDEAL_PAPER_BOT_POLICY.takeProfitTargets
    });
    if (!exitLadder.ok) {
      current.lastProcessedCandleBySymbol[input.symbol] = Number(input.candle.minuteOpenMs);
      continue;
    }

    // Reject a mathematically unviable ladder before opening the virtual position.
    // The weighted targets must cover both confirmed entry+exit fees, a conservative
    // exit-latency buffer, and a minimum net cushion; this is a cost floor, not an
    // expectancy guarantee or a substitute for forward validation.
    const weightedTargetNotional = exitLadder.ladder.reduce(
      (sum, target) => sum + Number(target.quantity) * Number(target.targetPrice), 0
    );
    const weightedTargetGrossBps = (weightedTargetNotional / notional - 1) * 10_000;
    const roundTripFeeBps = TABDEAL_PAPER_BOT_POLICY.feeBpsPerSide * 2;
    const targetExitLatencyBufferBps = TABDEAL_PAPER_BOT_POLICY.targetExitLatencyBufferBps;
    const weightedTargetNetBps = weightedTargetGrossBps -
      roundTripFeeBps - targetExitLatencyBufferBps;
    if (!finite(weightedTargetNetBps) ||
        weightedTargetNetBps < TABDEAL_PAPER_BOT_POLICY.minimumWeightedTakeProfitNetBps) {
      current.lastProcessedCandleBySymbol[input.symbol] = Number(input.candle.minuteOpenMs);
      rejectedEntryReasons.push({
        symbol: input.symbol,
        reason: "paper_bot_target_ladder_cannot_cover_round_trip_costs",
        weightedTargetGrossBps: Number(weightedTargetGrossBps.toFixed(2)),
        roundTripFeeBps,
        targetExitLatencyBufferBps,
        weightedTargetNetBps: Number(weightedTargetNetBps.toFixed(2)),
        minimumWeightedNetBps: TABDEAL_PAPER_BOT_POLICY.minimumWeightedTakeProfitNetBps
      });
      continue;
    }

    const takeProfitTargets = exitLadder.ladder.map(target => ({
      name: target.name,
      riskMultiple: target.riskMultiple,
      fraction: target.fraction,
      quantity: target.quantity,
      remainingQuantity: target.quantity,
      filledQuantity: 0,
      targetPrice: target.targetPrice,
      stopTriggerPrice: target.stopTriggerPrice,
      stopLimitPrice: target.stopLimitPrice,
      status: "PENDING"
    }));
    const stopPrice = exitLadder.stopPrice;
    const takeProfitPrice = takeProfitTargets.at(-1).targetPrice;
    current.cashBalanceUsdt = Math.max(0, Number(current.cashBalanceUsdt) - debit);
    current.position = {
      symbol: input.symbol,
      strategyVersion: TABDEAL_PAPER_BOT_POLICY.strategyVersion,
      quantity: fill.filledQuantity,
      initialQuantity: fill.filledQuantity,
      entryPrice: fill.avgFillPrice,
      entryNotionalUsdt: notional,
      entryFeeUsdt: fee,
      entryDebitUsdt: debit,
      entryCostRemainingUsdt: debit,
      stopPrice,
      takeProfitPrice,
      takeProfitTargets,
      entryCandleOpenMs: Number(input.candle.minuteOpenMs),
      entryAtMs: nowMs,
      lastMarkPrice: book.bid
    };
    current.lastProcessedCandleBySymbol[input.symbol] = Number(input.candle.minuteOpenMs);
    current.tradeCount += 1;
    current.lastRunAtMs = nowMs;
    const event = makeEvent({
      symbol: input.symbol, side: "BUY", quantity: fill.filledQuantity,
      price: fill.avgFillPrice, notional, fee, reason: "local_mtf_momentum_candidate",
      nowMs, candleOpenMs: Number(input.candle.minuteOpenMs)
    });
    events.push(event);
    return {
      state: current, events, changed: true, action: "BUY",
      reason: "paper_bot_entry_approved",
      risk: updateRiskState(current, current.cashBalanceUsdt + notional, nowMs),
      liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
    };
  }

  for (const input of normalized) {
    const time = Number(input.candle?.minuteOpenMs);
    if (Number.isSafeInteger(time) &&
        time > Number(current.lastProcessedCandleBySymbol[input.symbol] || 0)) {
      current.lastProcessedCandleBySymbol[input.symbol] = time;
    }
  }
  current.lastRunAtMs = nowMs;
  return {
    state: current, events, changed: true, action: "WAIT",
    reason: candidates.length ? "paper_bot_candidates_failed_entry_guards" : "no_fresh_qualified_paper_signal",
    entryGuardFailures: rejectedEntryReasons,
    risk, liveTradingEnabled: false, exchangeOrdersCreated: 0, fundsMoved: false
  };
}
