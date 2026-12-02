import test from "node:test";
import assert from "node:assert/strict";
import {
  readTabdealDynamicWatchlist,
  pollTabdealSpotTrades,
  persistTabdealRecentTradeBackfill,
  runTabdealLocalPaperCapture,
  TABDEAL_PAPER_WATCHLIST,
  buildTabdealPaperWatchlist,
  chunkTabdealPaperSymbols
} from "../workers/tabdeal-mvp-shadow/index.js";

const NOW = Date.parse("2026-11-29T04:30:00.000Z");

function validPayload() {
  return {
    schemaVersion: 2,
    watchlistType: "TABDEAL_DYNAMIC_LOCAL_LIQUIDITY_AND_TRADE_ACTIVITY_RESEARCH",
    status: "ready",
    generatedAt: new Date(NOW - 60_000).toISOString(),
    validUntil: new Date(NOW + 7 * 60 * 60_000).toISOString(),
    quoteAsset: "USDT",
    source: {
      venue: "Tabdeal",
      marketUniverse: "active_Tabdeal_Spot_USDT_exchangeInfo",
      liquidityEvidence: "Tabdeal_local_GET_depth_top_five_levels",
      activityEvidence: "Tabdeal_local_GET_trades_last_five_minutes",
      externalTurnoverUsed: false,
      externalPricesUsed: false
    },
    coverage: {selectedSymbolCount: 1, activityQualifiedCount: 1, selectedBookCandidateCount: 1},
    symbols: [{
      rank: 1, symbol: "SUIUSDT", baseAsset: "SUI", quoteAsset: "USDT",
      marketRulesReady: true, activityWindowComplete: true,
      spreadBps: 20, twoSidedDepthUsdt: 20_000, bookAgeMs: 30_000,
      latestTradeAgeMs: 20_000, tradeCountLast5m: 15,
      quoteVolumeLast5mUsdt: 50_000
    }],
    safety: {
      marketDataOnly: true, privateAccountDataUsed: false,
      tradeAuthorization: false, executionAllowed: false,
      liveTradingEnabled: false, exchangeOrdersPlaced: 0, fundsMoved: false
    }
  };
}

function dynamicWatchlistDb() {
  const calls = [];
  let row = null;
  const DB = {
    prepare(sql) {
      let params = [];
      const statement = {
        bind(...values) { params = values; return statement; },
        async first() {
          calls.push({type: "first", sql, params});
          if (sql.includes("FROM tabdeal_dynamic_watchlist_state")) return row;
          return null;
        },
        async run() {
          calls.push({type: "run", sql, params});
          if (sql.includes("INSERT INTO tabdeal_dynamic_watchlist_state") ||
              sql.includes("INSERT OR REPLACE INTO tabdeal_dynamic_watchlist_state")) {
            row = {
              watchlist_json: params[1],
              generated_at_ms: params[2],
              valid_until_ms: params[3],
              last_attempt_at_ms: params[4],
              last_error_code: params[5] ?? null
            };
          } else if (sql.includes("UPDATE tabdeal_dynamic_watchlist_state")) {
            if (row) {
              row.last_attempt_at_ms = params[0];
              row.last_error_code = params[1];
            }
          }
          return {meta: {changes: 1}};
        }
      };
      return statement;
    }
  };
  return {DB, calls, get row() { return row; }};
}

test("skips redundant recent-candle backfill on a healthy one-minute poll", async () => {
  let dbCalls = 0;
  const DB = {
    prepare() {
      dbCalls++;
      throw new Error("backfill_database_read_not_expected");
    },
    async batch() {
      dbCalls++;
      throw new Error("backfill_batch_not_expected");
    }
  };
  const skipped = await persistTabdealRecentTradeBackfill(
    {DB}, [], NOW, 0, "lease-token", {
      recent_backfill_epoch: 0,
      last_successful_poll_at_ms: NOW - 60_000
    }, "BTCUSDT"
  );
  assert.equal(skipped, 0);
  assert.equal(dbCalls, 0);
});

test("runtime canary caps dynamic symbols at two and prioritizes an open Paper position", () => {
  const symbols = buildTabdealPaperWatchlist(["SUIUSDT", "AVAXUSDT", "ADAUSDT"], "MATICUSDT");
  assert.deepEqual(symbols.slice(0, TABDEAL_PAPER_WATCHLIST.length), TABDEAL_PAPER_WATCHLIST);
  assert.deepEqual(symbols.slice(TABDEAL_PAPER_WATCHLIST.length), ["MATICUSDT", "SUIUSDT"]);
  assert.equal(symbols.length, TABDEAL_PAPER_WATCHLIST.length + 2);
});

test("symbol capture work is chunked into no more than six concurrent polls", () => {
  const symbols = [...TABDEAL_PAPER_WATCHLIST, "SUIUSDT", "AVAXUSDT"];
  const chunks = chunkTabdealPaperSymbols(symbols, 6);
  assert.deepEqual(chunks.map(chunk => chunk.length), [6, 2]);
  assert.deepEqual(chunks.flat(), symbols);
  assert.ok(chunks.every(chunk => chunk.length <= 6));
  assert.throws(() => chunkTabdealPaperSymbols(symbols, 7), /batch_invalid/);
});

test("refreshes and persists a validated dynamic list, then reuses the cached list during cooldown", async () => {
  const db = dynamicWatchlistDb();
  let fetchCount = 0;
  let fetchOptions = null;
  const fetchImpl = async (_url, options) => {
    fetchCount++;
    fetchOptions = options;
    return {ok: true, json: async () => validPayload()};
  };
  const first = await readTabdealDynamicWatchlist({DB: db.DB}, {nowMs: NOW, fetchImpl});
  assert.equal(fetchOptions.cache, "no-store");
  assert.equal(first.status, "refreshed");
  assert.deepEqual(first.dynamicSymbols, ["SUIUSDT"]);
  assert.ok(first.symbols.includes("BTCUSDT"));
  assert.ok(first.symbols.includes("SUIUSDT"));
  assert.equal(db.row.last_error_code, null);

  const second = await readTabdealDynamicWatchlist({DB: db.DB}, {
    nowMs: NOW + 60_000, fetchImpl
  });
  assert.equal(second.status, "cached_fresh");
  assert.deepEqual(second.dynamicSymbols, ["SUIUSDT"]);
  assert.equal(fetchCount, 1);
});

test("rejects unsafe upstream data and backs off repeated failed refreshes", async () => {
  const db = dynamicWatchlistDb();
  let fetchCount = 0;
  const fetchImpl = async () => {
    fetchCount++;
    return {
      ok: true,
      json: async () => ({
        ...validPayload(),
        safety: {...validPayload().safety, tradeAuthorization: true}
      })
    };
  };
  const first = await readTabdealDynamicWatchlist({DB: db.DB}, {nowMs: NOW, fetchImpl});
  assert.equal(first.status, "core_only");
  assert.deepEqual(first.dynamicSymbols, []);
  assert.equal(db.row.last_attempt_at_ms, NOW);
  assert.match(db.row.last_error_code, /safety_contract_invalid/);

  const second = await readTabdealDynamicWatchlist({DB: db.DB}, {
    nowMs: NOW + 60_000, fetchImpl
  });
  assert.equal(second.status, "core_only");
  assert.equal(fetchCount, 1);
});

test("keeps dynamic symbols outside the default poll allowlist until the active list supplies them", async () => {
  const now = NOW;
  const state = {
    last_trade_id: "123", last_trade_time_ms: now - 30_000,
    eligible_from_minute_ms: now - 60_000, continuity_epoch: 0,
    gap_count: 0, last_successful_poll_at_ms: now - 60_000,
    last_gap_at_ms: null, recent_backfill_epoch: 0
  };
  const DB = {
    prepare(sql) {
      let params = [];
      const statement = {
        bind(...values) { params = values; return statement; },
        async first() {
          if (sql.includes("SELECT * FROM tabdeal_spot_trade_state")) return state;
          return null;
        },
        async run() { return {meta: {changes: 1}}; },
        async all() { return {results: []}; }
      };
      return statement;
    },
    async batch() { return []; }
  };
  let fetchCount = 0;
  const fetchImpl = async () => {
    fetchCount++;
    return {ok: true, json: async () => []};
  };

  const blocked = await pollTabdealSpotTrades({DB}, {
    symbol: "SUIUSDT", now: () => now, fetchImpl
  });
  assert.equal(blocked.status, "symbol_not_allowlisted");
  assert.equal(fetchCount, 0);

  const accepted = await pollTabdealSpotTrades({DB}, {
    symbol: "SUIUSDT",
    allowedSymbols: [...TABDEAL_PAPER_WATCHLIST, "SUIUSDT"],
    now: () => now,
    fetchImpl
  });
  assert.equal(accepted.status, "no_new_trades");
  assert.equal(fetchCount, 1);
});


test("does not reread 240 candles when the current five-minute candle was already evaluated", async () => {
  const latestOpenMs = Date.parse("2026-11-29T04:29:00.000Z");
  const queries = [];
  const DB = {
    prepare(sql) {
      const statement = {
        bind() { return statement; },
        async first() {
          queries.push(sql);
          if (sql.includes("SELECT last_successful_poll_at_ms")) {
            return {
              last_successful_poll_at_ms: NOW - 5_000,
              last_trade_time_ms: NOW - 5_000,
              continuity_epoch: 0,
              last_poll_status: "captured"
            };
          }
          if (sql.includes("SELECT minute_open_ms FROM tabdeal_spot_candles_1m")) {
            return {minute_open_ms: latestOpenMs};
          }
          if (sql.includes("SELECT candle_open_ms FROM tabdeal_local_paper_signals")) {
            return {candle_open_ms: latestOpenMs};
          }
          throw new Error("unexpected_first_query");
        },
        async all() {
          queries.push(sql);
          throw new Error("240_candle_query_must_not_run");
        }
      };
      return statement;
    }
  };
  const result = await runTabdealLocalPaperCapture({DB}, {
    nowMs: NOW, symbol: "SUIUSDT", allowedSymbols: [...TABDEAL_PAPER_WATCHLIST, "SUIUSDT"]
  });
  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "five_minute_candle_already_evaluated");
  assert.equal(result.exchangeOrdersCreated, 0);
  assert.equal(queries.length, 3);
});

test("runs five-minute Paper gating for an explicitly active dynamic symbol", async () => {
  const nowMs = NOW;
  const state = {
    last_successful_poll_at_ms: nowMs - 5_000,
    last_trade_time_ms: nowMs - 5_000,
    continuity_epoch: 0,
    last_poll_status: "captured"
  };
  const queries = [];
  const DB = {
    prepare(sql) {
      const statement = {
        bind() { return statement; },
        async first() {
          queries.push(sql);
          if (sql.includes("SELECT last_successful_poll_at_ms")) return state;
          if (sql.includes("SELECT minute_open_ms FROM tabdeal_spot_candles_1m")) {
            return {minute_open_ms: Date.parse("2026-11-29T04:28:00.000Z")};
          }
          throw new Error("unexpected_first_query");
        },
        async all() {
          queries.push(sql);
          throw new Error("240_candle_query_must_not_run");
        }
      };
      return statement;
    }
  };
  const result = await runTabdealLocalPaperCapture({DB}, {
    nowMs, symbol: "SUIUSDT", allowedSymbols: [...TABDEAL_PAPER_WATCHLIST, "SUIUSDT"]
  });
  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "awaiting_five_minute_close");
  assert.equal(result.exchangeOrdersCreated, 0);
  assert.equal(queries.length, 2);
});


test("caches a valid no-candidate result briefly instead of recording a schema error", async () => {
  const db = dynamicWatchlistDb();
  let fetchCount = 0;
  const emptyPayload = {
    ...validPayload(),
    status: "no_market_passed_book_and_activity_gates",
    symbols: [],
    coverage: {selectedSymbolCount: 0, activityQualifiedCount: 0, selectedBookCandidateCount: 60}
  };
  const fetchImpl = async () => {
    fetchCount++;
    // The upstream source is only refreshed every two hours. Repeated reads
    // may therefore return the same valid empty result; each read should grant
    // a fresh 15-minute Worker cache window without changing the source time.
    return {
      ok: true,
      json: async () => emptyPayload
    };
  };
  const first = await readTabdealDynamicWatchlist({DB: db.DB}, {nowMs: NOW, fetchImpl});
  assert.equal(first.status, "refreshed_empty");
  assert.deepEqual(first.dynamicSymbols, []);
  assert.deepEqual(first.symbols, [...TABDEAL_PAPER_WATCHLIST]);
  assert.equal(first.lastErrorCode, null);
  assert.equal(db.row.last_error_code, null);

  const second = await readTabdealDynamicWatchlist({DB: db.DB}, {
    nowMs: NOW + 60_000, fetchImpl
  });
  assert.equal(second.status, "cached_no_candidates");
  assert.deepEqual(second.dynamicSymbols, []);
  assert.equal(fetchCount, 1);

  const third = await readTabdealDynamicWatchlist({DB: db.DB}, {
    nowMs: NOW + 16 * 60_000, fetchImpl
  });
  assert.equal(third.status, "refreshed_empty");
  assert.equal(fetchCount, 2);
});


test("retries a stale dynamic source shortly after publication may have advanced", async () => {
  const db = dynamicWatchlistDb();
  let fetchCount = 0;
  const stalePayload = {
    ...validPayload(),
    generatedAt: new Date(NOW - 9 * 60 * 60_000).toISOString(),
    validUntil: new Date(NOW - 60 * 60_000).toISOString()
  };
  const fetchImpl = async () => {
    fetchCount++;
    return {
      ok: true,
      json: async () => fetchCount === 1 ? stalePayload : validPayload()
    };
  };

  const first = await readTabdealDynamicWatchlist({DB: db.DB}, {
    nowMs: NOW, fetchImpl
  });
  assert.equal(first.status, "core_only");
  assert.match(first.lastErrorCode, /stale_or_invalid_time/);
  assert.equal(fetchCount, 1);

  const beforeRetry = await readTabdealDynamicWatchlist({DB: db.DB}, {
    nowMs: NOW + 59_000, fetchImpl
  });
  assert.equal(beforeRetry.status, "core_only");
  assert.equal(fetchCount, 1);

  const retry = await readTabdealDynamicWatchlist({DB: db.DB}, {
    nowMs: NOW + 60_000, fetchImpl
  });
  assert.equal(retry.status, "refreshed");
  assert.deepEqual(retry.dynamicSymbols, ["SUIUSDT"]);
  assert.equal(fetchCount, 2);
});

test("keeps the normal fifteen-minute backoff for non-stale refresh failures", async () => {
  const db = dynamicWatchlistDb();
  let fetchCount = 0;
  const fetchImpl = async () => {
    fetchCount++;
    return {ok: false, status: 503, json: async () => ({})};
  };
  const first = await readTabdealDynamicWatchlist({DB: db.DB}, {
    nowMs: NOW, fetchImpl
  });
  assert.equal(first.status, "core_only");
  assert.equal(db.row.last_error_code, "dynamic_watchlist_http_503");

  const second = await readTabdealDynamicWatchlist({DB: db.DB}, {
    nowMs: NOW + 60_000, fetchImpl
  });
  assert.equal(second.status, "core_only");
  assert.equal(fetchCount, 1);
});
