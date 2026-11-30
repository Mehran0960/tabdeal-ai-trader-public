import test from "node:test";
import assert from "node:assert/strict";
import {
  updateTabdealLocalPaperMarkouts,
  updateTabdealIrtLocalPaperMarkouts
} from "../workers/tabdeal-mvp-shadow/index.js";

const ENTRY_AT = Date.parse("2026-11-26T00:00:00.000Z");
const HORIZONS = [
  ["5m", 5],
  ["15m", 15],
  ["60m", 60],
  ["4h", 240],
  ["12h", 720],
  ["24h", 1_440],
  ["72h", 4_320]
];
const ALL_NULL_MARKOUTS = Object.fromEntries(
  HORIZONS.map(([suffix]) => ["markout_" + suffix + "_close_price", null])
);

function makePending({irt = false, targetMinutes = 0} = {}) {
  const resolved = Object.fromEntries(
    HORIZONS.filter(([, minutes]) => minutes < targetMinutes)
      .map(([suffix]) => ["markout_" + suffix + "_close_price", 101])
  );
  return {
    symbol: irt ? "ETHIRT" : "BTCUSDT",
    strategy_version: irt
      ? "ema9-21-5m-rsi14-macd-recovery-irt-v2"
      : "ema9-21-50-rsi14-macd-5m-v1",
    candle_open_ms: ENTRY_AT - 60_000,
    entry_price: 100,
    entry_spread_bps: 12,
    entry_observed_at_ms: ENTRY_AT,
    ...(irt ? {reference_notional_irt: 75_000} : {}),
    ...ALL_NULL_MARKOUTS,
    ...resolved,
    _testTargetMinutes: targetMinutes
  };
}

function fakeDb({pending, lookup = () => ({
  coverage_status: "complete",
  trade_count: 1,
  close_price: "101.25"
})}) {
  const selects = [];
  const updates = [];
  return {
    selects,
    updates,
    DB: {
      prepare(sql) {
        return {
          bind(...params) {
            return {
              sql,
              params,
              async all() {
                selects.push({sql, params});
                if (sql.includes("FROM tabdeal_local_paper_signals ")) {
                  const isLong = sql.includes("markout_72h_close_price IS NULL");
                  return {results: (isLong ? pending._testTargetMinutes >= 240
                    : pending._testTargetMinutes < 240) ? [pending] : []};
                }
                if (sql.includes("FROM tabdeal_irt_local_paper_signals ")) {
                  const isLong = sql.includes("markout_72h_close_price IS NULL");
                  return {results: (isLong ? pending._testTargetMinutes >= 240
                    : pending._testTargetMinutes < 240) ? [pending] : []};
                }
                if (sql.includes("FROM tabdeal_spot_candles_1m")) {
                  const extra = lookup({sql, params});
                  return {results: extra ? [{
                    minute_open_ms: params[1],
                    ...extra
                  }] : []};
                }
                throw new Error("unexpected_test_select");
              }
            };
          }
        };
      },
      async batch(statements) {
        updates.push(...statements);
        return [];
      }
    }
  };
}

function updateSuffixes(db) {
  return db.updates.map(statement => {
    const match = statement.sql.match(/SET markout_([a-z0-9]+)_candle_open_ms=/);
    return match?.[1] ?? null;
  });
}

function updateFor(db, suffix) {
  return db.updates.find(statement => statement.sql.includes("SET markout_" + suffix + "_candle_open_ms="));
}

test("records each short and long horizon from its own eligible queue", async () => {
  for (const [suffix, minutes] of HORIZONS) {
    const db = fakeDb({pending: makePending({targetMinutes: minutes})});
    const targetCloseMs = ENTRY_AT + minutes * 60_000;
    const nowMs = targetCloseMs + 10 * 60_000;
    const candles = minutes < 240 ? [{
      minuteOpenMs: targetCloseMs - 60_000,
      close: 101.25,
      coverageStatus: "complete",
      tradeCount: 1
    }] : [];
    const result = await updateTabdealLocalPaperMarkouts(
      {DB: db.DB},
      candles,
      nowMs,
      "BTCUSDT"
    );

    assert.equal(result.resolvedMarkouts, 1, suffix);
    assert.deepEqual(updateSuffixes(db), [suffix]);

    const shortQueue = db.selects.find(row =>
      row.sql.includes("FROM tabdeal_local_paper_signals ") &&
      row.sql.includes("markout_60m_net_bps_fee10 IS NULL"));
    const longQueue = db.selects.find(row =>
      row.sql.includes("FROM tabdeal_local_paper_signals ") &&
      row.sql.includes("markout_72h_close_price IS NULL"));
    assert.ok(shortQueue);
    assert.ok(longQueue);
    assert.equal(shortQueue.params[2], nowMs - 80 * 60_000);
    assert.equal(longQueue.params[2], nowMs - 80 * 60_000);
    assert.equal(longQueue.params[3], nowMs - (72 * 60 * 60_000 + 30 * 60_000));

    const candleLookups = db.selects.filter(row => row.sql.includes("FROM tabdeal_spot_candles_1m"));
    if (minutes < 240) {
      assert.equal(candleLookups.length, 0);
    } else {
      assert.equal(candleLookups.length, 1);
      const lookup = candleLookups[0];
      assert.ok(lookup.sql.includes("is_closed=1"));
      assert.ok(lookup.sql.includes("coverage_status='complete'"));
      assert.ok(lookup.sql.includes("trade_count>=1"));
      assert.ok(lookup.sql.includes("ORDER BY minute_open_ms LIMIT 1"));
      assert.equal(lookup.params[1], targetCloseMs - 60_000);
      assert.equal(lookup.params[2], targetCloseMs + 15 * 60_000 - 60_000);
    }

    const statement = updateFor(db, suffix);
    assert.ok(statement);
    assert.equal(statement.params[1], minutes * 60_000);
    assert.match(statement.sql, new RegExp("AND markout_" + suffix + "_close_price IS NULL"));
  }
});

test("IRT long-horizon markouts retain native Toman notional and the same fee schedule", async () => {
  for (const [suffix, minutes] of HORIZONS.filter(([, minutes]) => minutes >= 240)) {
    const db = fakeDb({pending: makePending({irt: true, targetMinutes: minutes})});
    const targetCloseMs = ENTRY_AT + minutes * 60_000;
    const nowMs = targetCloseMs + 10 * 60_000;
    const result = await updateTabdealIrtLocalPaperMarkouts(
      {DB: db.DB},
      [],
      nowMs,
      "ETHIRT"
    );

    assert.equal(result.resolvedMarkouts, 1, suffix);
    assert.deepEqual(updateSuffixes(db), [suffix]);
    const queue = db.selects.find(row =>
      row.sql.includes("FROM tabdeal_irt_local_paper_signals ") &&
      row.sql.includes("markout_72h_close_price IS NULL"));
    assert.ok(queue.sql.includes("reference_notional_irt"));
    assert.ok(queue.sql.includes("markout_72h_close_price IS NULL"));
    const statement = updateFor(db, suffix);
    assert.ok(statement);
    assert.equal(statement.params[1], minutes * 60_000);
  }
});

test("no-trade, unclosed or late candles never become markout prices", async () => {
  const pending = makePending({targetMinutes: 240});
  const noTrade = fakeDb({
    pending,
    lookup: () => ({
      coverage_status: "no_trade",
      trade_count: 0,
      close_price: "999"
    })
  });
  const result = await updateTabdealLocalPaperMarkouts(
    {DB: noTrade.DB},
    [],
    ENTRY_AT + 4 * 60 * 60_000 + 10 * 60_000,
    "BTCUSDT"
  );
  assert.equal(result.resolvedMarkouts, 0);
  assert.equal(noTrade.updates.length, 0);

  const late = fakeDb({pending, lookup: () => null});
  const lateResult = await updateTabdealLocalPaperMarkouts(
    {DB: late.DB},
    [],
    ENTRY_AT + 4 * 60 * 60_000 + 16 * 60_000,
    "BTCUSDT"
  );
  assert.equal(lateResult.resolvedMarkouts, 0);
  assert.equal(late.selects.filter(row => row.sql.includes("FROM tabdeal_spot_candles_1m")).length, 1);
});

test("uses the current in-memory real-trade window without an extra D1 candle read", async () => {
  const minutes = 60;
  const db = fakeDb({pending: makePending({targetMinutes: minutes})});
  const targetCloseMs = ENTRY_AT + minutes * 60_000;
  const candles = [{
    minuteOpenMs: targetCloseMs - 60_000,
    close: 101.25,
    coverageStatus: "complete",
    tradeCount: 2
  }];
  const result = await updateTabdealLocalPaperMarkouts(
    {DB: db.DB},
    candles,
    targetCloseMs + 10 * 60_000,
    "BTCUSDT"
  );
  assert.equal(result.resolvedMarkouts, 1);
  assert.deepEqual(updateSuffixes(db), ["60m"]);
  assert.equal(db.selects.filter(row => row.sql.includes("FROM tabdeal_spot_candles_1m")).length, 0);
});
