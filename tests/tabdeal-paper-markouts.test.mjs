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

function makePending({irt = false} = {}) {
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
    ...ALL_NULL_MARKOUTS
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
                  return {results: [pending]};
                }
                if (sql.includes("FROM tabdeal_irt_local_paper_signals ")) {
                  return {results: [pending]};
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

test("USDT markout queue extends from 60m to 72h and uses bounded indexed candle lookups", async () => {
  const db = fakeDb({pending: makePending()});
  const nowMs = ENTRY_AT + 72 * 60 * 60_000 + 10 * 60_000;
  const result = await updateTabdealLocalPaperMarkouts(
    {DB: db.DB},
    [],
    nowMs,
    "BTCUSDT"
  );

  assert.equal(result.resolvedMarkouts, 7);
  assert.deepEqual(updateSuffixes(db).sort(), HORIZONS.map(row => row[0]).sort());

  const queue = db.selects.find(row => row.sql.includes("FROM tabdeal_local_paper_signals "));
  assert.match(queue.sql, /markout_72h_close_price IS NULL/);
  assert.equal(queue.params[2], nowMs - (72 * 60 * 60_000 + 30 * 60_000));

  const candleLookups = db.selects.filter(row => row.sql.includes("FROM tabdeal_spot_candles_1m"));
  assert.equal(candleLookups.length, 7);
  assert.ok(candleLookups.every(row =>
    row.sql.includes("is_closed=1") &&
    row.sql.includes("coverage_status='complete'") &&
    row.sql.includes("trade_count>=1") &&
    row.sql.includes("ORDER BY minute_open_ms LIMIT 1")
  ));

  for (const [suffix, minutes] of HORIZONS) {
    const statement = updateFor(db, suffix);
    assert.ok(statement, "missing " + suffix + " update");
    assert.equal(statement.params[1], minutes * 60_000);
    assert.match(statement.sql, new RegExp("AND markout_" + suffix + "_close_price IS NULL"));
  }
});

test("IRT markouts preserve native Toman notional and the same long-horizon schedule", async () => {
  const db = fakeDb({pending: makePending({irt: true})});
  const nowMs = ENTRY_AT + 72 * 60 * 60_000 + 10 * 60_000;
  const result = await updateTabdealIrtLocalPaperMarkouts(
    {DB: db.DB},
    [],
    nowMs,
    "ETHIRT"
  );

  assert.equal(result.resolvedMarkouts, 7);
  assert.deepEqual(updateSuffixes(db).sort(), HORIZONS.map(row => row[0]).sort());
  const queue = db.selects.find(row => row.sql.includes("FROM tabdeal_irt_local_paper_signals "));
  assert.match(queue.sql, /reference_notional_irt/);
  assert.match(queue.sql, /markout_72h_close_price IS NULL/);
  for (const [suffix] of HORIZONS) {
    const statement = updateFor(db, suffix);
    assert.ok(statement, "missing IRT " + suffix + " update");
  }
});

test("no-trade, unclosed or late candles never become markout prices", async () => {
  const db = fakeDb({
    pending: makePending(),
    lookup: ({params}) => {
      const targetStartMs = Number(params[1]);
      const fourHourTargetStart = ENTRY_AT + 4 * 60 * 60_000 - 60_000;
      if (targetStartMs === fourHourTargetStart) {
        return {coverage_status: "no_trade", trade_count: 0, close_price: "999"};
      }
      return null;
    }
  });
  const result = await updateTabdealLocalPaperMarkouts(
    {DB: db.DB},
    [],
    ENTRY_AT + 4 * 60 * 60_000 + 10 * 60_000,
    "BTCUSDT"
  );
  assert.equal(result.resolvedMarkouts, 0);
  assert.equal(db.updates.length, 0);
});

test("existing shorter markouts are not rewritten while 72h observation remains pending", async () => {
  const pending = {
    ...makePending(),
    markout_5m_close_price: 101,
    markout_15m_close_price: 101,
    markout_60m_close_price: 101
  };
  const db = fakeDb({pending});
  const result = await updateTabdealLocalPaperMarkouts(
    {DB: db.DB},
    [],
    ENTRY_AT + 72 * 60 * 60_000 + 10 * 60_000,
    "BTCUSDT"
  );
  assert.equal(result.resolvedMarkouts, 4);
  assert.deepEqual(updateSuffixes(db).sort(), ["12h", "24h", "4h", "72h"]);
});
