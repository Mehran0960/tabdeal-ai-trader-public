import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTimestampMs,
  normalizeBookLevels,
  calculateBookMetrics,
  statusForMarket,
  nobitexStatsKey
} from "../workers/domestic-exchange-market-shadow/index.js";

test("normalizes numeric, seconds, millisecond and ISO timestamps",()=>{
  assert.equal(parseTimestampMs(1796190000),1796190000000);
  assert.equal(parseTimestampMs(1796190000000),1796190000000);
  assert.equal(parseTimestampMs("2026-12-02T09:00:00.000Z"),Date.parse("2026-12-02T09:00:00.000Z"));
  assert.equal(parseTimestampMs(null),null);
});

test("normalizes array and object levels in the correct price order",()=>{
  const bids=normalizeBookLevels([["100","2"],{price:"101",quantity:"3"}],"bid");
  const asks=normalizeBookLevels([{price:"103",quantity:"1"},["102","4"]],"ask");
  assert.deepEqual(bids,[{price:101,quantity:3},{price:100,quantity:2}]);
  assert.deepEqual(asks,[{price:102,quantity:4},{price:103,quantity:1}]);
});

test("calculates spread and top-five quote depth",()=>{
  const result=calculateBookMetrics(
    [["100","2"],["99","3"],["98","4"],["97","5"],["96","6"],["95","9"]],
    [["101","1"],["102","2"],["103","3"],["104","4"],["105","5"],["106","9"]]
  );
  assert.equal(result.status,"ready");
  assert.equal(result.bestBid,100);
  assert.equal(result.bestAsk,101);
  assert.ok(Math.abs(result.spreadBps-99.50248756218905)<1e-10);
  assert.equal(result.bidDepth5Quote,100*2+99*3+98*4+97*5+96*6);
  assert.equal(result.askDepth5Quote,101+102*2+103*3+104*4+105*5);
});

test("fails closed on unavailable, one-sided and crossed books",()=>{
  assert.equal(calculateBookMetrics(null,[]).status,"unavailable");
  assert.equal(calculateBookMetrics([["100","1"]],[]).status,"unavailable");
  assert.equal(calculateBookMetrics([["101","1"]],[["100","1"]]).status,"crossed_book");
});

test("public collection route uses the bounded D1 cooldown and submits work to waitUntil",async()=>{
  const statements=[];
  const env={DB:{prepare(sql){
    const row={sql,params:[],bind(...params){this.params=params;return this;},
      async run(){return {meta:{changes:0}};}};
    statements.push(row);
    return row;
  }}};
  const pending=[];
  const ctx={waitUntil(promise){pending.push(promise);}};
  const response=await (await import("../workers/domestic-exchange-market-shadow/index.js"))
    .default.fetch(new Request("https://collector.example/collect"),env,ctx);
  assert.equal(response.status,202);
  assert.equal(pending.length,1);
  await Promise.all(pending);
  assert.match(statements[0].sql,/domestic_exchange_shadow_control/);
  assert.match(statements[0].sql,/last_started_at_ms/);
});

test("Nobitex IRT market status reads btc-rls rather than btc-usdt and fails closed",()=>{
  const payloads={
    nobitexIrtStats:{ok:true,payload:{stats:{
      "btc-rls":{isClosed:false},
      "btc-usdt":{isClosed:true}
    }}},
    nobitexUsdtStats:{ok:true,payload:{stats:{
      "btc-rls":{isClosed:false},
      "btc-usdt":{isClosed:true}
    }}}
  };
  assert.equal(statusForMarket({
    venue:"NOBITEX",symbol:"BTCIRT",quote:"RIAL",marketKey:"nobitexIrtStats"
  },payloads),"active");
  assert.equal(statusForMarket({
    venue:"NOBITEX",symbol:"BTCUSDT",quote:"USDT",marketKey:"nobitexUsdtStats"
  },payloads),"inactive");
  const unknown={nobitexIrtStats:{ok:true,payload:{stats:{"btc-rls":{}}}}};
  assert.equal(statusForMarket({
    venue:"NOBITEX",symbol:"BTCIRT",quote:"RIAL",marketKey:"nobitexIrtStats"
  },unknown),"unknown");
});

test("Nobitex quote asset selects the correct market-stats key for status and ticker data",()=>{
  assert.equal(nobitexStatsKey("RIAL"),"btc-rls");
  assert.equal(nobitexStatsKey("USDT"),"btc-usdt");
});
