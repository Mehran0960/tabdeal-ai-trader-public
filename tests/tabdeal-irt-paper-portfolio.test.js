import test from "node:test";
import assert from "node:assert/strict";
import {
  TABDEAL_IRT_PAPER_PORTFOLIO_POLICY as POLICY,
  createTabdealIrtPaperPortfolioState,
  advanceTabdealIrtPaperPortfolio
} from "../src/tabdeal-irt-paper-portfolio.js";

const now = Date.parse("2026-12-01T04:00:00.000Z");
const baseCandle = (overrides = {}) => ({
  symbol: "BTCIRT",
  minute_open_ms: now - 60_000,
  open_price: 1_000,
  high_price: 1_005,
  low_price: 995,
  close_price: 1_000,
  continuity_epoch: 0,
  coverage_status: "complete",
  trade_count: 12,
  is_closed: 1,
  ...overrides
});
const candidate = (overrides = {}) => ({
  symbol: "BTCIRT",
  strategyVersion: "test-v1",
  entryAtMs: now,
  candleOpenMs: now - 60_000,
  continuityEpoch: 0,
  entryPrice: 1_000,
  quantity: 75,
  atr14: 10,
  spreadBps: 10,
  ...overrides
});

function openPortfolio() {
  const initial = createTabdealIrtPaperPortfolioState(now);
  return advanceTabdealIrtPaperPortfolio(initial, {
    symbol: "BTCIRT", candidate: candidate(), allowNewEntries: true, nowMs: now
  });
}

test("IRT portfolio is explicitly Toman-denominated and starts with isolated virtual capital", () => {
  const state = createTabdealIrtPaperPortfolioState(now);
  assert.equal(state.quoteAsset, "IRT");
  assert.equal(state.quoteUnit, "TOMAN");
  assert.equal(state.cashToman, 1_000_000);
  assert.equal(state.position, null);
  assert.equal(POLICY.feeBpsPerSide, 40);
  assert.equal(POLICY.maxRiskPerTradePct, 0.005);
  assert.equal(POLICY.newEntriesEnabledByDefault, false);
});

test("valid candidate opens one position, deducts entry fee, and writes a BUY event", () => {
  const result = openPortfolio();
  assert.equal(result.status, "entry_opened");
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].side, "BUY");
  assert.equal(result.events[0].quoteNotionalToman, 75_000);
  assert.equal(result.events[0].feePaidToman, 300);
  assert.equal(result.state.cashToman, 924_700);
  assert.equal(result.state.position.symbol, "BTCIRT");
  assert.equal(result.state.position.stopPrice, 985);
});

test("legacy IRT portfolio blocks new entries by default without consuming virtual cash", () => {
  const initial = createTabdealIrtPaperPortfolioState(now);
  const result = advanceTabdealIrtPaperPortfolio(initial, {
    symbol: "BTCIRT",
    candidate: candidate(),
    nowMs: now
  });
  assert.equal(result.status, "entry_blocked");
  assert.equal(result.reason, "new_entries_disabled");
  assert.equal(result.events.length, 0);
  assert.equal(result.state.position, null);
  assert.equal(result.state.cashToman, initial.cashToman);
  assert.equal(result.state.rejectedEntries, 0);
});

test("disabling legacy entries never prevents stop management on an existing IRT position", () => {
  const opened = openPortfolio();
  const stopBar = baseCandle({
    minute_open_ms: now,
    open_price: 1_000,
    high_price: 1_010,
    low_price: 984,
    close_price: 990
  });
  const result = advanceTabdealIrtPaperPortfolio(opened.state, {
    symbol: "BTCIRT",
    candles: [stopBar],
    candidate: candidate({entryAtMs: now + 60_000, candleOpenMs: now}),
    allowNewEntries: false,
    nowMs: now + 60_000
  });
  assert.equal(result.status, "position_updated");
  assert.equal(result.state.position, null);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].side, "SELL");
  assert.equal(result.events[0].reason, "stop_loss");
});

test("absolute ticket cap, exposure, stale candidates and risk budget fail closed", () => {
  const initial = createTabdealIrtPaperPortfolioState(now);
  const overCap = advanceTabdealIrtPaperPortfolio(initial, {
    symbol: "BTCIRT", candidate: candidate({quantity: 100}), allowNewEntries: true, nowMs: now
  });
  assert.equal(overCap.status, "entry_rejected");
  assert.equal(overCap.reason, "paper_ticket_exceeds_absolute_toman_cap");

  const stale = advanceTabdealIrtPaperPortfolio(initial, {
    symbol: "BTCIRT", candidate: candidate({entryAtMs: now - 180_000}), allowNewEntries: true, nowMs: now
  });
  assert.equal(stale.reason, "entry_candidate_invalid_or_stale");

  const tooWide = advanceTabdealIrtPaperPortfolio(initial, {
    symbol: "BTCIRT", candidate: candidate({atr14: 20}), allowNewEntries: true, nowMs: now
  });
  assert.equal(tooWide.reason, "stop_distance_too_wide");
});

test("stop loss closes the full position with fees and slippage included", () => {
  const opened = openPortfolio();
  const stopBar = baseCandle({
    minute_open_ms: now,
    open_price: 1_000,
    high_price: 1_010,
    low_price: 984,
    close_price: 990
  });
  const result = advanceTabdealIrtPaperPortfolio(opened.state, {
    symbol: "BTCIRT", candles: [stopBar], nowMs: now + 60_000
  });
  assert.equal(result.status, "position_updated");
  assert.equal(result.state.position, null);
  assert.equal(result.state.completedTrades, 1);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].reason, "stop_loss");
  assert.ok(result.events[0].realizedPnlToman < 0);
  assert.equal(result.state.realizedPnlToman, result.events[0].realizedPnlToman);
  assert.equal(result.state.lastClosedTrade.realizedPnlToman, result.events[0].realizedPnlToman);
  assert.ok(result.state.cashToman < 1_000_000);
});

test("take-profit ladder books 40%, then moves the stop above fee-adjusted break-even", () => {
  const opened = openPortfolio();
  const targetBar = baseCandle({
    minute_open_ms: now,
    open_price: 1_000,
    high_price: 1_020,
    low_price: 990,
    close_price: 1_018
  });
  const result = advanceTabdealIrtPaperPortfolio(opened.state, {
    symbol: "BTCIRT", candles: [targetBar], nowMs: now + 60_000
  });
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].reason, "TP1");
  assert.equal(result.events[0].quantity, 30);
  assert.ok(result.state.position);
  assert.equal(result.state.position.remainingQuantity, 45);
  assert.ok(result.state.position.stopPrice > result.state.position.entryPrice);
  assert.ok(result.events[0].feePaidToman > 0);
});

test("carry-forward no-trade candles advance the cursor but cannot trigger simulated exits", () => {
  const opened = openPortfolio();
  const quietBar = baseCandle({
    minute_open_ms: now,
    open_price: 1_000,
    high_price: 1_000,
    low_price: 1_000,
    close_price: 1_000,
    coverage_status: "no_trade",
    trade_count: 0
  });
  const result = advanceTabdealIrtPaperPortfolio(opened.state, {
    symbol: "BTCIRT", candles: [quietBar], nowMs: now + 60_000
  });
  assert.equal(result.events.length, 0);
  assert.equal(result.state.position.remainingQuantity, 75);
  assert.equal(result.state.position.lastProcessedCandleOpenMs, now);
  assert.equal(result.state.realizedPnlToman, 0);
});
test("contiguous minute history is mandatory; a gap blocks the ledger without fabricating a fill", () => {
  const opened = openPortfolio();
  const gapBar = baseCandle({
    minute_open_ms: now + 60_000,
    low_price: 980,
    high_price: 1_010
  });
  const result = advanceTabdealIrtPaperPortfolio(opened.state, {
    symbol: "BTCIRT", candles: [gapBar], nowMs: now + 120_000
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.reason, "position_candle_gap_or_epoch_change");
  assert.ok(result.state.position);
  assert.equal(result.events.length, 0);
});

test("a single portfolio cannot hold BTCIRT and ETHIRT simultaneously", () => {
  const opened = openPortfolio();
  const result = advanceTabdealIrtPaperPortfolio(opened.state, {
    symbol: "ETHIRT",
    candidate: candidate({symbol: "ETHIRT", candleOpenMs: now}),
    allowNewEntries: true,
    nowMs: now + 60_000
  });
  assert.equal(result.status, "position_open_on_other_symbol");
  assert.equal(result.state.position.symbol, "BTCIRT");
  assert.equal(result.events.length, 0);
});

test("repeated losing completed trades trigger a bounded cooldown", () => {
  const state = createTabdealIrtPaperPortfolioState(now);
  state.lossStreak = 2;
  const opened = advanceTabdealIrtPaperPortfolio(state, {
    symbol: "BTCIRT", candidate: candidate(), allowNewEntries: true, nowMs: now
  });
  const stopped = advanceTabdealIrtPaperPortfolio(opened.state, {
    symbol: "BTCIRT",
    candles: [baseCandle({minute_open_ms: now, low_price: 984, close_price: 990})],
    nowMs: now + 60_000
  });
  assert.equal(stopped.state.lossStreak, 3);
  assert.equal(stopped.state.cooldownUntilMs, now + 60_000 + POLICY.lossStreakCooldownMs);
});
