import test from "node:test";
import assert from "node:assert/strict";
import {
  runTabdealPaperBot,
  updateTabdealLocalPaperMarkouts
} from "../workers/tabdeal-mvp-shadow/index.js";
import {TABDEAL_PAPER_BOT_POLICY} from "../src/tabdeal-paper-bot.js";

const nowMs = Date.now();

function response(payload) {
  return {ok:true,status:200,async json(){return payload;}};
}

function paperDbMock(signalRow) {
  let stateJson = null;
  let leaseToken = null;
  let leaseUntilMs = 0;
  const events = [];
  const prepared = (sql, values) => ({
    bind(...args) { values.args=args; return this; },
    async run() {
      const args=values.args||[];
      if (sql.includes("INSERT OR IGNORE INTO tabdeal_paper_bot_state")) {
        if (stateJson===null) stateJson=args[1];
        return {meta:{changes:1}};
      }
      if (sql.includes("UPDATE tabdeal_paper_bot_state SET lease_token=")) {
        if (leaseUntilMs < Number(args[4])) {
          leaseToken=args[0];
          leaseUntilMs=Number(args[1]);
          return {meta:{changes:1}};
        }
        return {meta:{changes:0}};
      }
      throw new Error("paper_db_unexpected_run");
    },
    async first() {
      const args=values.args||[];
      if (sql.includes("SELECT state_json FROM tabdeal_paper_bot_state")) {
        return leaseToken===args[1] ? {state_json:stateJson} : null;
      }
      if (sql.includes("FROM tabdeal_local_paper_signals s")) {
        return args[0]==="BTCUSDT" ? signalRow : null;
      }
      throw new Error("paper_db_unexpected_first");
    },
    async all() { return {results:[]}; },
    sql,values
  });
  const DB = {
    prepare(sql) { return prepared(sql,{}); },
    async batch(statements) {
      for (const statement of statements) {
        const sql=statement.sql;
        const args=statement.values?.args || [];
        if (sql.includes("INSERT OR IGNORE INTO tabdeal_paper_bot_events")) {
          if (!events.some(row=>row.event_id===args[0])) {
            events.push({
              event_id:args[0],side:args[3],symbol:args[2],
              event_at_ms:args[4],metadata_json:args[12]
            });
          }
        } else if (sql.includes("UPDATE tabdeal_paper_bot_state SET state_json=")) {
          stateJson=args[0];
          leaseToken=null;
          leaseUntilMs=0;
        } else {
          throw new Error("paper_db_unexpected_batch_statement");
        }
      }
      return [];
    }
  };
  return {
    DB,
    holdLease(token, untilMs) { leaseToken=token; leaseUntilMs=untilMs; },
    inspect() {
      return {state:stateJson?JSON.parse(stateJson):null,events:[...events],leaseToken};
    }
  };
}

function signalRow() {
  const candleOpenMs=nowMs-60_000;
  return {
    symbol:"BTCUSDT",signal:"BUY_CANDIDATE",reason:"registered_ema_mtf_momentum_conditions_met",
    candle_open_ms:candleOpenMs,
    open_price:"60000",high_price:"60100",low_price:"59900",close_price:"60050",is_closed:1,
    indicators_json:JSON.stringify({
      latestClose:60050,atr14:200,ema9:60100,ema21:60080,ema50:60020,
      ema5m12:60090,ema5m26:60050,rsi14:58,macdHistogram:20,return60mPct:0.2
    }),
    quality_json:JSON.stringify({
      status:"usable",materialGapCount:0,expectedBars:240,actualBars:240,
      continuityEpoch:0,tradeCount60m:60,tradeCount15m:15
    })
  };
}

function exchangeInfo() {
  return [{
    symbol:"BTCUSDT",status:"TRADING",baseAsset:"BTC",quoteAsset:"USDT",
    isSpotTradingAllowed:true,permissions:["SPOT"],
    filters:[
      {filterType:"LOT_SIZE",minQty:"0.00001",maxQty:"100",stepSize:"0.00001"},
      {filterType:"MIN_NOTIONAL",minNotional:"1"},
      {filterType:"PRICE_FILTER",tickSize:"0.01"}
    ],
    baseAssetPrecision:8,quoteAssetPrecision:8
  }];
}

function depth() {
  return {
    bids:[["59990","0.03"],["59980","0.03"]],
    asks:[["60010","0.03"],["60020","0.03"]]
  };
}

test("Worker scheduled paper portfolio opens one virtual position and persists an idempotent ledger",async()=>{
  const db=paperDbMock(signalRow());
  const env={DB:db.DB};
  const requests=[];
  const fetchImpl=async(url)=>{
    const value=String(url);
    requests.push(value);
    if(value.endsWith("/exchangeInfo")) return response(exchangeInfo());
    if(value.includes("/depth?symbol=BTCUSDT")) return response(depth());
    throw new Error("unexpected_public_request");
  };
  const result=await runTabdealPaperBot(env,{nowMs,fetchImpl});
  assert.equal(result.status,"evaluated");
  assert.equal(result.action,"BUY");
  assert.equal(result.openPosition,"BTCUSDT");
  assert.equal(result.events,1);
  assert.equal(result.liveTradingEnabled,false);
  assert.equal(result.exchangeOrdersCreated,0);
  assert.equal(result.fundsMoved,false);
  assert.equal(requests.length,2);
  const stored=db.inspect();
  assert.equal(stored.state.position.symbol,"BTCUSDT");
  assert.equal(stored.events.length,1);
  assert.equal(stored.events[0].side,"BUY");
  assert.equal(stored.leaseToken,null);
  assert.equal(stored.state.portfolioId,TABDEAL_PAPER_BOT_POLICY.portfolioId);
});

test("monitor-only Worker tick does not fetch candidate markets or open a legacy position",async()=> {
  const db=paperDbMock(signalRow());
  const env={DB:db.DB};
  const requests=[];
  const result=await runTabdealPaperBot(env,{
    nowMs,allowNewEntries:false,
    fetchImpl:async url=>{
      requests.push(String(url));
      throw new Error("monitor_only_without_position_must_not_fetch_market_data");
    }
  });
  assert.equal(result.status,"evaluated");
  assert.equal(result.action,"WAIT");
  assert.equal(result.reason,
    "paper_bot_new_entries_disabled_authoritative_dual_market_portfolio");
  assert.equal(result.openPosition,null);
  assert.equal(result.events,0);
  assert.equal(requests.length,0);
  assert.equal(db.inspect().state.position,null);
});

test("Worker paper portfolio skips overlapping cron tick while lease is held",async()=>{
  const db=paperDbMock(signalRow());
  const env={DB:db.DB};
  const first=await runTabdealPaperBot(env,{nowMs,fetchImpl:async url=>{
    const value=String(url);
    if(value.endsWith("/exchangeInfo")) return response(exchangeInfo());
    if(value.includes("/depth?symbol=BTCUSDT")) return response(depth());
    throw new Error("unexpected_public_request");
  }});
  assert.equal(first.action,"BUY");
  db.holdLease("another-running-tick",nowMs+60_000);
  const second=await runTabdealPaperBot(env,{nowMs:nowMs+1,fetchImpl:async()=>{
    throw new Error("fetch_should_not_be_needed_when_lease_is_held");
  }});
  assert.equal(second.status,"skipped_lock_held");
  assert.equal(second.action,"WAIT");
  assert.equal(db.inspect().events.length,1);
});


const markoutMinuteMs = 60_000;

function markoutDbMock(candidate) {
  const writes = [];
  let pendingArgs = null;
  const DB = {
    prepare(sql) {
      return {
        sql,
        values: {args: []},
        bind(...args) {
          this.values.args = args;
          if (sql.includes("FROM tabdeal_local_paper_signals")) pendingArgs = args;
          return this;
        },
        async all() {
          return {results: sql.includes("FROM tabdeal_local_paper_signals") ? [candidate] : []};
        }
      };
    },
    async batch(statements) {
      writes.push(...statements);
      return [];
    }
  };
  return {
    DB,
    inspect() {
      return {writes: [...writes], pendingArgs};
    }
  };
}

test("Paper markout records delayed real-trade observations with their actual elapsed time", async () => {
  const entryObservedAtMs = Date.parse("2026-11-27T18:39:02.514Z");
  const candidate = {
    symbol: "BTCUSDT",
    strategy_version: "ema9-21-50-rsi14-macd-5m-v1",
    candle_open_ms: Date.parse("2026-11-27T18:38:00.000Z"),
    entry_price: 60_000,
    entry_spread_bps: 10,
    entry_observed_at_ms: entryObservedAtMs
  };
  const candles = [
    {minuteOpenMs: Date.parse("2026-11-27T18:45:00.000Z"), close: 60_010,
      coverageStatus: "no_trade", tradeCount: 0},
    {minuteOpenMs: Date.parse("2026-11-27T18:50:00.000Z"), close: 59_900,
      coverageStatus: "complete", tradeCount: 1},
    {minuteOpenMs: Date.parse("2026-11-27T18:55:00.000Z"), close: 60_000,
      coverageStatus: "no_trade", tradeCount: 0},
    {minuteOpenMs: Date.parse("2026-11-27T18:58:00.000Z"), close: 59_950,
      coverageStatus: "complete", tradeCount: 1},
    {minuteOpenMs: Date.parse("2026-11-27T19:39:00.000Z"), close: 60_050,
      coverageStatus: "complete", tradeCount: 1}
  ];
  const nowMs = Date.parse("2026-11-27T19:41:00.000Z");
  const db = markoutDbMock(candidate);
  const result = await updateTabdealLocalPaperMarkouts(
    {DB: db.DB}, candles, nowMs, candidate.symbol
  );
  const stored = db.inspect();
  assert.equal(result.resolvedMarkouts, 3);
  assert.equal(stored.pendingArgs[2], nowMs - 80 * markoutMinuteMs);
  assert.equal(stored.writes.length, 3);
  assert.deepEqual(stored.writes.map(row => row.sql.match(/markout_(5m|15m|60m)_candle_open_ms/)[1]),
    ["5m", "15m", "60m"]);
  assert.deepEqual(stored.writes.map(row => row.values.args[1]), [
    Date.parse("2026-11-27T18:51:00.000Z") - entryObservedAtMs,
    Date.parse("2026-11-27T18:59:00.000Z") - entryObservedAtMs,
    Date.parse("2026-11-27T19:40:00.000Z") - entryObservedAtMs
  ]);
});

test("Paper markout never stretches an observation beyond its 15-minute delay cap", async () => {
  const entryObservedAtMs = Date.parse("2026-11-27T18:39:02.514Z");
  const candidate = {
    symbol: "BTCUSDT",
    strategy_version: "ema9-21-50-rsi14-macd-5m-v1",
    candle_open_ms: Date.parse("2026-11-27T18:38:00.000Z"),
    entry_price: 60_000,
    entry_spread_bps: 10,
    entry_observed_at_ms: entryObservedAtMs
  };
  const candles = [{
    minuteOpenMs: Date.parse("2026-11-27T18:59:00.000Z"),
    close: 60_020, coverageStatus: "complete", tradeCount: 1
  }];
  const db = markoutDbMock(candidate);
  const result = await updateTabdealLocalPaperMarkouts(
    {DB: db.DB}, candles, Date.parse("2026-11-27T19:01:00.000Z"), candidate.symbol
  );
  const writes = db.inspect().writes;
  assert.equal(result.resolvedMarkouts, 1);
  assert.equal(writes.length, 1);
  assert.match(writes[0].sql, /markout_15m_candle_open_ms/);
});
