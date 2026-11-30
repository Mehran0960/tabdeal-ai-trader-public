import test from "node:test";
import assert from "node:assert/strict";
import {
  runTabdealBtcSlowTrendResearch,
  TABDEAL_BTC_SLOW_TREND_POLICY
} from "../src/tabdeal-btc-slow-trend-research.js";

const INTERVAL = TABDEAL_BTC_SLOW_TREND_POLICY.intervalMs;
const START = Date.parse("2020-01-01T00:00:00.000Z");

function makeRows({count = 2_400, closeAt = index => 100 + index * 0.1} = {}) {
  const rows = [];
  let previousClose = closeAt(0);
  for (let i = 0; i < count; i++) {
    const close = closeAt(i);
    const open = i === 0 ? close : previousClose;
    rows.push({
      recordType: "candle",
      provider: "binance_spot",
      symbol: "BTCUSDT",
      baseAsset: "BTC",
      quoteAsset: "USDT",
      quoteUnit: "USDT",
      interval: "4h",
      openTimeMs: START + i * INTERVAL,
      closeTimeMs: START + (i + 1) * INTERVAL - 1,
      open,
      high: Math.max(open, close) * 1.002,
      low: Math.min(open, close) * 0.998,
      close,
      baseVolume: 10,
      tradeCount: 100
    });
    previousClose = close;
  }
  return rows;
}
function nowAfter(rows) {
  return rows.at(-1).closeTimeMs + 2_000;
}

test("uses a 200-day BTC regime with a 30-day rising-SMA confirmation and no more than 20% exposure", () => {
  assert.equal(TABDEAL_BTC_SLOW_TREND_POLICY.trendSmaBars, 1_200);
  assert.equal(TABDEAL_BTC_SLOW_TREND_POLICY.trendSlopeLookbackBars, 180);
  assert.equal(TABDEAL_BTC_SLOW_TREND_POLICY.exposureFraction, 0.20);
  assert.equal(TABDEAL_BTC_SLOW_TREND_POLICY.interval, "4h");
});

test("enters only after the closed-bar trend signal and fills at the next bar open", () => {
  const rows = makeRows();
  const report = runTabdealBtcSlowTrendResearch({rows, nowMs: nowAfter(rows)});
  assert.equal(report.available, true);
  assert.equal(report.status, "exploratory_historical_screen_only");
  assert.equal(report.strategy.symbol, "BTCUSDT");
  assert.equal(report.strategy.exposureFraction, 0.20);
  assert.equal(report.results.length, 3);

  const base = report.results[0];
  assert.equal(base.completedRoundTrips, 1);
  assert.equal(base.orderCount, 2);
  assert.equal(base.exposurePct > 90, true);
  assert.equal(base.netReturnPct > 0, true);
  assert.equal(base.trades[0].side, "BUY");
  assert.equal(
    base.trades[0].executionBarOpenTimeMs,
    base.trades[0].signalBarOpenTimeMs + INTERVAL
  );
  assert.equal(base.trades.at(-1).reason, "research_window_end_liquidation");
  assert.equal(report.promotionAllowed, false);
  assert.equal(report.paperTradingEnabled, false);
  assert.equal(report.liveTradingEnabled, false);
  assert.equal(report.exchangeOrdersPlaced, 0);
});

test("models the observed 40 bps fee and slippage separately from harsher stress cases", () => {
  const rows = makeRows();
  const report = runTabdealBtcSlowTrendResearch({rows, nowMs: nowAfter(rows)});
  const [base, moderate, severe] = report.results;
  assert.equal(base.feeBpsPerSide, 40);
  assert.equal(base.slippageBpsPerSide, 10);
  assert.equal(moderate.feeBpsPerSide, 50);
  assert.equal(severe.feeBpsPerSide, 75);
  assert.ok(base.netReturnPct > moderate.netReturnPct);
  assert.ok(moderate.netReturnPct > severe.netReturnPct);
});

test("exits at the next bar open after a completed close loses the 200-day regime", () => {
  const rows = makeRows({
    closeAt: index => index < 1_800
      ? 100 + index * 0.1
      : Math.max(50, 280 - (index - 1_800) * 8)
  });
  const report = runTabdealBtcSlowTrendResearch({rows, nowMs: nowAfter(rows)});
  assert.equal(report.available, true);
  const base = report.results[0];
  const exit = base.trades.find(row =>
    row.side === "SELL" && row.reason === "btc_close_below_or_200d_sma_slope_lost"
  );
  assert.ok(exit);
  assert.equal(
    exit.executionBarOpenTimeMs,
    exit.signalBarOpenTimeMs + INTERVAL
  );
});

test("refuses insufficient, stale, gapped or conflicting BTC histories", () => {
  const tooShort = makeRows({count: 1_500});
  assert.equal(
    runTabdealBtcSlowTrendResearch({rows: tooShort, nowMs: nowAfter(tooShort)}).available,
    false
  );

  const stale = makeRows();
  assert.equal(
    runTabdealBtcSlowTrendResearch({
      rows: stale,
      nowMs: nowAfter(stale) + 13 * 60 * 60 * 1_000
    }).reason,
    "btc_latest_candle_stale_or_future"
  );

  const gapped = makeRows();
  gapped.splice(1_000, 1);
  assert.equal(
    runTabdealBtcSlowTrendResearch({rows: gapped, nowMs: nowAfter(gapped)}).available,
    false
  );

  const conflicting = makeRows();
  const referenceNow = nowAfter(conflicting);
  conflicting.push({...conflicting[1_500], close: conflicting[1_500].close * 1.001});
  const result = runTabdealBtcSlowTrendResearch({
    rows: conflicting,
    nowMs: referenceNow
  });
  assert.equal(result.reason, "btc_history_conflicting_duplicate_candle");
});

test("ignores other markets and never invents BTC observations", () => {
  const rows = makeRows();
  const other = rows.map(row => ({...row, symbol: "ETHUSDT", baseAsset: "ETH"}));
  const result = runTabdealBtcSlowTrendResearch({
    rows: other,
    nowMs: nowAfter(other)
  });
  assert.equal(result.available, false);
  assert.equal(result.reason, "btc_history_below_minimum");
});
