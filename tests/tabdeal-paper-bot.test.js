import test from "node:test";
import assert from "node:assert/strict";
import {
  createTabdealPaperBotState,
  evaluateTabdealPaperBotTick,
  TABDEAL_PAPER_BOT_POLICY
} from "../src/tabdeal-paper-bot.js";

const nowMs = Date.parse("2026-11-28T05:00:00.000Z");
const baseBook = () => ({
  bids: [["59990", "0.03"], ["59980", "0.03"]],
  asks: [["60010", "0.03"], ["60020", "0.03"]]
});
const goodSignal = (symbol = "BTCUSDT", minuteOpenMs = nowMs - 60_000) => ({
  symbol,
  signal: "BUY_CANDIDATE",
  candle: {
    minuteOpenMs, open: 60000, high: 60100, low: 59900,
    close: 60050, isClosed: true
  },
  analysis: {
    status: "ready",
    signal: "BUY_CANDIDATE",
    dataQuality: {status: "usable", materialGapCount: 0},
    indicators: {
      latestClose: 60050, atr14: 200, ema9: 60100, ema21: 60080, ema50: 60020,
      ema5m12: 60090, ema5m26: 60050, rsi14: 58, macdHistogram: 20,
      return60mPct: 0.2
    }
  },
  book: baseBook(),
  bookObservedAtMs: nowMs,
  marketRules: {
    minQty: "0.00001", maxQty: "100", stepSize: "0.00001", minNotional: "1", tickSize: "0.01"
  }
});

test("creates a paper-only portfolio with the registered virtual risk limits", () => {
  const state = createTabdealPaperBotState({nowMs});
  assert.equal(state.cashBalanceUsdt, 100);
  assert.equal(state.position, null);
  assert.equal(state.halted, false);
  assert.equal(TABDEAL_PAPER_BOT_POLICY.maxExposureFraction, 0.2);
  assert.equal(TABDEAL_PAPER_BOT_POLICY.riskFraction, 0.0025);
});

test("opens one virtual position from a fresh, usable signal and executable local book", () => {
  const state = createTabdealPaperBotState({nowMs});
  const result = evaluateTabdealPaperBotTick({state, signals: [goodSignal()], nowMs});
  assert.equal(result.action, "BUY");
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].side, "BUY");
  assert.equal(result.state.position.symbol, "BTCUSDT");
  assert.ok(result.state.cashBalanceUsdt < 100);
  assert.equal(result.liveTradingEnabled, false);
  assert.equal(result.exchangeOrdersCreated, 0);
  assert.equal(result.fundsMoved, false);
});

test("monitor-only mode rejects new legacy USDT entries", () => {
  const state = createTabdealPaperBotState({nowMs});
  const result = evaluateTabdealPaperBotTick({
    state, signals: [goodSignal()], nowMs, allowNewEntries: false
  });
  assert.equal(result.action, "WAIT");
  assert.equal(result.reason,
    "paper_bot_new_entries_disabled_authoritative_dual_market_portfolio");
  assert.equal(result.state.position, null);
  assert.equal(result.events.length, 0);
  assert.equal(result.liveTradingEnabled, false);
  assert.equal(result.exchangeOrdersCreated, 0);
});

test("monitor-only mode still manages and closes an existing legacy position", () => {
  const entered = evaluateTabdealPaperBotTick({
    state: createTabdealPaperBotState({nowMs}),
    signals: [goodSignal()], nowMs
  });
  const position = entered.state.position;
  const exitAt = nowMs + 60_000;
  const signal = goodSignal(position.symbol, nowMs);
  signal.bookObservedAtMs = exitAt;
  signal.candle.low = Number(position.stopPrice) - 1;
  const result = evaluateTabdealPaperBotTick({
    state: entered.state, signals: [signal], nowMs: exitAt, allowNewEntries: false
  });
  assert.equal(result.action, "SELL");
  assert.equal(result.state.position, null);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].side, "SELL");
  assert.equal(result.liveTradingEnabled, false);
});

test("chooses one strongest candidate and never opens two simultaneous positions", () => {
  const state = createTabdealPaperBotState({nowMs});
  const btc = goodSignal("BTCUSDT");
  const eth = goodSignal("ETHUSDT");
  eth.analysis.indicators.rsi14 = 57.5;
  eth.analysis.indicators.ema9 = 60200;
  const result = evaluateTabdealPaperBotTick({state, signals: [btc, eth], nowMs});
  assert.equal(result.action, "BUY");
  assert.equal(result.state.position !== null, true);
  assert.equal(result.events.length, 1);
});

test("does not enter on stale signals, stale books, unusable candles or gaps", () => {
  const state = createTabdealPaperBotState({nowMs});
  const staleSignal = goodSignal();
  staleSignal.candle.minuteOpenMs = nowMs - 10 * 60_000;
  const staleBook = goodSignal("ETHUSDT");
  staleBook.bookObservedAtMs = nowMs - 30_000;
  const gap = goodSignal("SOLUSDT");
  gap.analysis.dataQuality.materialGapCount = 1;
  const result = evaluateTabdealPaperBotTick({
    state, signals: [staleSignal, staleBook, gap], nowMs
  });
  assert.equal(result.action, "WAIT");
  assert.equal(result.state.position, null);
  assert.equal(result.events.length, 0);
});

test("blocks a thin or wide order book", () => {
  const state = createTabdealPaperBotState({nowMs});
  const signal = goodSignal();
  signal.book.asks = [["60010", "0.001"]];
  const result = evaluateTabdealPaperBotTick({state, signals: [signal], nowMs});
  assert.equal(result.action, "WAIT");
  assert.equal(result.state.position, null);
});

test("uses conservative stop-first handling when both stop and target are inside one candle", () => {
  const state = createTabdealPaperBotState({nowMs});
  const entered = evaluateTabdealPaperBotTick({state, signals: [goodSignal()], nowMs});
  assert.equal(entered.action, "BUY");
  const position = entered.state.position;
  const nextNow = nowMs + 60_000;
  const exitSignal = goodSignal(position.symbol, nowMs);
  exitSignal.candle.low = position.stopPrice - 1;
  exitSignal.candle.high = position.takeProfitPrice + 1;
  exitSignal.book = {
    bids: [["59800", "0.03"], ["59790", "0.03"]],
    asks: [["59810", "0.03"], ["59820", "0.03"]]
  };
  exitSignal.bookObservedAtMs = nextNow;
  const exited = evaluateTabdealPaperBotTick({
    state: entered.state, signals: [exitSignal], nowMs: nextNow
  });
  assert.equal(exited.action, "SELL");
  assert.equal(exited.reason, "stop_loss");
  assert.equal(exited.state.position, null);
  assert.ok(exited.state.realizedPnlUsdt < 0);
  assert.equal(exited.events[0].side, "SELL");
});

test("holds an open position when exit liquidity is unavailable", () => {
  const state = createTabdealPaperBotState({nowMs});
  const entered = evaluateTabdealPaperBotTick({state, signals: [goodSignal()], nowMs});
  const nextNow = nowMs + 60_000;
  const signal = goodSignal("BTCUSDT", nowMs);
  signal.candle.low = entered.state.position.stopPrice - 10;
  signal.book = {bids: [["59800", "0.000001"]], asks: [["59810", "0.000001"]]};
  signal.bookObservedAtMs = nextNow;
  const result = evaluateTabdealPaperBotTick({
    state: entered.state, signals: [signal], nowMs: nextNow
  });
  assert.equal(result.action, "EXIT_PENDING");
  assert.equal(result.state.position.symbol, "BTCUSDT");
  assert.equal(result.events.length, 0);
});

test("ignores an already processed candle and does not duplicate paper entries", () => {
  const state = createTabdealPaperBotState({nowMs});
  state.lastProcessedCandleBySymbol.BTCUSDT = nowMs - 60_000;
  const result = evaluateTabdealPaperBotTick({state, signals: [goodSignal()], nowMs});
  assert.equal(result.action, "WAIT");
  assert.equal(result.events.length, 0);
  assert.equal(result.state.position, null);
});

test("a daily-loss kill switch prevents new virtual entries", () => {
  const state = createTabdealPaperBotState({nowMs});
  state.cashBalanceUsdt = 97.9;
  const result = evaluateTabdealPaperBotTick({state, signals: [goodSignal()], nowMs});
  assert.equal(result.action, "HALTED");
  assert.equal(result.state.halted, true);
  assert.equal(result.state.haltReason, "paper_bot_daily_loss_limit");
  assert.equal(result.events.length, 0);
});

test("never creates exchange orders or moves funds", () => {
  const result = evaluateTabdealPaperBotTick({
    state: createTabdealPaperBotState({nowMs}),
    signals: [goodSignal()], nowMs
  });
  assert.equal(result.liveTradingEnabled, false);
  assert.equal(result.exchangeOrdersCreated, 0);
  assert.equal(result.fundsMoved, false);
  for (const event of result.events) assert.equal(event.exchangeOrderCreated, false);
});


test("creates three rounded TP tranches whose quantities sum exactly to the paper position", () => {
  const state = createTabdealPaperBotState({nowMs});
  const result = evaluateTabdealPaperBotTick({state, signals: [goodSignal()], nowMs});
  assert.equal(result.action, "BUY");
  const position = result.state.position;
  assert.equal(position.takeProfitTargets.length, 3);
  assert.deepEqual(position.takeProfitTargets.map(target => target.name), ["TP1", "TP2", "TP3"]);
  assert.deepEqual(position.takeProfitTargets.map(target => target.fraction), [0.4, 0.3, 0.3]);
  assert.ok(position.takeProfitTargets[0].targetPrice < position.takeProfitTargets[1].targetPrice);
  assert.ok(position.takeProfitTargets[1].targetPrice < position.takeProfitTargets[2].targetPrice);
  const trancheTotal = position.takeProfitTargets.reduce((sum, target) => sum + target.quantity, 0);
  assert.ok(Math.abs(trancheTotal - position.initialQuantity) < 1e-12);
  for (const target of position.takeProfitTargets) {
    assert.ok(target.quantity >= Number(goodSignal().marketRules.minQty));
    assert.ok(target.stopLimitPrice < target.stopTriggerPrice);
    assert.ok(target.stopNotional === undefined || target.stopLimitPrice * target.quantity >= 1);
  }
  assert.equal(result.liveTradingEnabled, false);
});

test("TP1 sells only its allocated base-asset tranche and credits net USDT to cash", () => {
  const entered = evaluateTabdealPaperBotTick({
    state: createTabdealPaperBotState({nowMs}), signals: [goodSignal()], nowMs
  });
  const position = entered.state.position;
  const beforeCash = entered.state.cashBalanceUsdt;
  const beforeQuantity = position.quantity;
  const tp1 = position.takeProfitTargets[0];
  const nextNow = nowMs + 60_000;
  const next = goodSignal(position.symbol, nowMs);
  next.candle.high = tp1.targetPrice + 30;
  next.book = {
    bids: [[String(tp1.targetPrice + 40), "0.03"], [String(tp1.targetPrice + 30), "0.03"]],
    asks: [[String(tp1.targetPrice + 50), "0.03"], [String(tp1.targetPrice + 60), "0.03"]]
  };
  next.bookObservedAtMs = nextNow;

  const result = evaluateTabdealPaperBotTick({
    state: entered.state, signals: [next], nowMs: nextNow
  });
  assert.equal(result.action, "PARTIAL_SELL");
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].reason, "take_profit_tp1");
  assert.equal(result.events[0].side, "SELL");
  assert.ok(result.events[0].quoteNotional > 0);
  assert.ok(result.events[0].feePaid > 0);
  assert.ok(result.state.cashBalanceUsdt > beforeCash);
  assert.ok(result.state.position.quantity < beforeQuantity);
  assert.ok(Math.abs(result.state.position.quantity -
    (beforeQuantity - tp1.quantity)) < 1e-10);
  assert.equal(result.state.position.takeProfitTargets[0].status, "FILLED");
  assert.ok(result.state.position.takeProfitTargets[1].remainingQuantity > 0);
  assert.ok(result.state.position.entryCostRemainingUsdt < position.entryDebitUsdt);
  assert.equal(result.liveTradingEnabled, false);
  assert.equal(result.exchangeOrdersCreated, 0);
  assert.equal(result.fundsMoved, false);
});

test("TP limit is not marked filled merely because the candle high touched it; executable bids must meet the limit", () => {
  const entered = evaluateTabdealPaperBotTick({
    state: createTabdealPaperBotState({nowMs}), signals: [goodSignal()], nowMs
  });
  const position = entered.state.position;
  const tp1 = position.takeProfitTargets[0];
  const nextNow = nowMs + 60_000;
  const next = goodSignal(position.symbol, nowMs);
  next.candle.high = tp1.targetPrice + 100;
  next.book = {
    bids: [["60000", "0.03"], ["59990", "0.03"]],
    asks: [["60010", "0.03"], ["60020", "0.03"]]
  };
  next.bookObservedAtMs = nextNow;

  const result = evaluateTabdealPaperBotTick({
    state: entered.state, signals: [next], nowMs: nextNow
  });
  assert.equal(result.action, "HOLD");
  assert.equal(result.reason, "paper_bot_target_touched_but_no_executable_bid_at_limit");
  assert.equal(result.state.position.takeProfitTargets[0].status, "PENDING");
  assert.equal(result.events.length, 0);
});

test("when all targets are crossed, the paper simulator consumes shared bid depth once and closes the whole position", () => {
  const entered = evaluateTabdealPaperBotTick({
    state: createTabdealPaperBotState({nowMs}), signals: [goodSignal()], nowMs
  });
  const position = entered.state.position;
  const tp3 = position.takeProfitTargets[2];
  const nextNow = nowMs + 60_000;
  const next = goodSignal(position.symbol, nowMs);
  next.candle.high = tp3.targetPrice + 100;
  next.book = {
    bids: [[String(tp3.targetPrice + 100), "0.03"], [String(tp3.targetPrice + 90), "0.03"]],
    asks: [[String(tp3.targetPrice + 110), "0.03"], [String(tp3.targetPrice + 120), "0.03"]]
  };
  next.bookObservedAtMs = nextNow;

  const result = evaluateTabdealPaperBotTick({
    state: entered.state, signals: [next], nowMs: nextNow
  });
  assert.equal(result.action, "SELL");
  assert.equal(result.state.position, null);
  assert.equal(result.events.length, 3);
  assert.deepEqual(result.events.map(event => event.reason), [
    "take_profit_tp3", "take_profit_tp2", "take_profit_tp1"
  ]);
  assert.ok(result.events.every(event => event.side === "SELL" && event.quoteNotional > 0));
  assert.ok(result.state.cashBalanceUsdt > entered.state.cashBalanceUsdt);
  assert.equal(result.liveTradingEnabled, false);
  assert.equal(result.exchangeOrdersCreated, 0);
  assert.equal(result.fundsMoved, false);
});


test("exits when the fresh executable best bid breaches the stop even if candle low does not", () => {
  const state = createTabdealPaperBotState({nowMs});
  const entered = evaluateTabdealPaperBotTick({state, signals: [goodSignal()], nowMs});
  assert.equal(entered.action, "BUY");
  const position = entered.state.position;
  const nextNow = nowMs + 60_000;
  const exitSignal = goodSignal(position.symbol, nowMs);
  exitSignal.candle.low = position.stopPrice + 25;
  exitSignal.candle.high = position.stopPrice + 75;
  exitSignal.book = {
    bids: [[String(position.stopPrice - 2), "0.03"], [String(position.stopPrice - 12), "0.03"]],
    asks: [[String(position.stopPrice + 8), "0.03"], [String(position.stopPrice + 18), "0.03"]]
  };
  exitSignal.bookObservedAtMs = nextNow;
  const exited = evaluateTabdealPaperBotTick({
    state: entered.state, signals: [exitSignal], nowMs: nextNow
  });
  assert.equal(exited.action, "SELL");
  assert.equal(exited.reason, "stop_loss");
  assert.equal(exited.state.position, null);
  assert.equal(exited.events.length, 1);
  assert.equal(exited.events[0].reason, "stop_loss");
  assert.ok(exited.state.realizedPnlUsdt < 0);
});

test("a fresh executable Bid stop is monitored even when the signal and indicator snapshot are stale", () => {
  const entered = evaluateTabdealPaperBotTick({
    state: createTabdealPaperBotState({nowMs}), signals: [goodSignal()], nowMs
  });
  const position = entered.state.position;
  const nextNow = nowMs + 6 * 60_000;
  const stale = goodSignal(position.symbol, nowMs - 5 * 60_000);
  stale.analysis.status = "blocked";
  stale.analysis.dataQuality.status = "degraded";
  stale.book = {
    bids: [[String(position.stopPrice - 3), "0.03"], [String(position.stopPrice - 13), "0.03"]],
    asks: [[String(position.stopPrice + 7), "0.03"], [String(position.stopPrice + 17), "0.03"]]
  };
  stale.bookObservedAtMs = nextNow;
  const exited = evaluateTabdealPaperBotTick({
    state: entered.state, signals: [stale], nowMs: nextNow
  });
  assert.equal(exited.action, "SELL");
  assert.equal(exited.reason, "stop_loss");
  assert.equal(exited.state.position, null);
});

test("blocks a new Paper entry when the executable best Bid is already below its planned stop", () => {
  const signal = goodSignal();
  signal.analysis.indicators.atr14 = 100;
  signal.book = {
    bids: [["59835", "0.03"], ["59825", "0.03"]],
    asks: [["60010", "0.03"], ["60020", "0.03"]]
  };
  const result = evaluateTabdealPaperBotTick({
    state: createTabdealPaperBotState({nowMs}), signals: [signal], nowMs
  });
  assert.equal(result.action, "WAIT");
  assert.equal(result.state.position, null);
  assert.equal(result.events.length, 0);
  assert.deepEqual(result.entryGuardFailures, [{
    symbol: "BTCUSDT",
    reason: "paper_bot_entry_bid_already_below_stop_after_latency"
  }]);
});


test("rejects a target ladder that cannot cover actual round-trip fees and execution cushion", () => {
  const signal = goodSignal();
  signal.analysis.indicators.atr14 = 100;
  const result = evaluateTabdealPaperBotTick({
    state: createTabdealPaperBotState({nowMs}), signals: [signal], nowMs
  });
  assert.equal(result.action, "WAIT");
  assert.equal(result.state.position, null);
  assert.equal(result.events.length, 0);
  assert.equal(TABDEAL_PAPER_BOT_POLICY.feeBpsPerSide, 40);
  assert.equal(TABDEAL_PAPER_BOT_POLICY.targetExitLatencyBufferBps, 5);
  assert.equal(TABDEAL_PAPER_BOT_POLICY.minimumWeightedTakeProfitNetBps, 20);
  assert.deepEqual(result.entryGuardFailures, [{
    symbol: "BTCUSDT",
    reason: "paper_bot_target_ladder_cannot_cover_round_trip_costs",
    weightedTargetGrossBps: result.entryGuardFailures[0].weightedTargetGrossBps,
    roundTripFeeBps: 80,
    targetExitLatencyBufferBps: 5,
    weightedTargetNetBps: result.entryGuardFailures[0].weightedTargetNetBps,
    minimumWeightedNetBps: 20
  }]);
  assert.ok(result.entryGuardFailures[0].weightedTargetNetBps < 20);
});

test("allows a Paper ladder only when its weighted targets cover fees, latency and the minimum net cushion", () => {
  const result = evaluateTabdealPaperBotTick({
    state: createTabdealPaperBotState({nowMs}), signals: [goodSignal()], nowMs
  });
  assert.equal(result.action, "BUY");
  assert.ok(result.state.position);
  assert.ok(result.events.length === 1);
  assert.ok(result.state.position.takeProfitTargets.length === 3);
  assert.equal(result.liveTradingEnabled, false);
  assert.equal(result.exchangeOrdersCreated, 0);
});
