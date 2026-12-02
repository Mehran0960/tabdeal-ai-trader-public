import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTimestampMs,
  normalizeBookLevels,
  calculateBookMetrics,
  statusForMarket,
  nobitexStatsKey,
  buildUniverseSnapshot,
  buildUniverseView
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


test("discovers active Bitpin, Nobitex and Tabdeal Spot markets with explicit quote units",()=>{
  const capturedAtMs=1796229000000;
  const snapshot=buildUniverseSnapshot(capturedAtMs,{
    bitpinMarkets:{ok:true,status:200,latencyMs:120,payload:[
      {symbol:"BTC_IRT",base:"BTC",quote:"IRT",tradable:true,suspended:false},
      {symbol:"ETH_USDT",base:"ETH",quote:"USDT",tradable:true,suspended:false},
      {symbol:"DOGE_IRT",base:"DOGE",quote:"IRT",tradable:false,suspended:true},
      {symbol:"BTC_BTC",base:"BTC",quote:"BTC",tradable:true,suspended:false}
    ]},
    bitpinTickers:{ok:true,status:200,latencyMs:90,payload:[
      {symbol:"BTC_IRT",price:"18000000000",daily_change_price:-0.5,timestamp:1796228990},
      {symbol:"ETH_USDT",price:"1670",daily_change_price:1.2,timestamp:1796228995}
    ]},
    nobitexStats:{ok:true,status:200,latencyMs:130,payload:{status:"ok",stats:{
      "btc-rls":{isClosed:false,latest:"180000000000",dayChange:"0.25",
        volumeSrc:"10",volumeDst:"1800000000000",bestBuy:"179900000000",bestSell:"180000000000"},
      "btc-usdt":{isClosed:false,latest:"59700",dayChange:"-1.1",
        volumeSrc:"20",volumeDst:"1194000",bestBuy:"59690",bestSell:"59710"},
      "eth-rls":{isClosed:true,latest:"5000000000",volumeSrc:"20",volumeDst:"100000000000"},
      "xrp-btc":{isClosed:false,latest:"0.00001",volumeSrc:"100",volumeDst:"0.001"}
    }}},
    tabdealMarkets:{ok:true,status:200,latencyMs:100,payload:[
      {symbol:"ETHIRT",baseAsset:"ETH",quoteAsset:"IRT",status:"TRADING",
        isSpotTradingAllowed:true,permissions:["SPOT"],filters:[
          {filterType:"MARKET_LOT_SIZE",minQty:"0.00001",stepSize:"0.000001"},
          {filterType:"MIN_NOTIONAL",minNotional:"50000"},
          {filterType:"PRICE_FILTER",tickSize:"1"}
        ]},
      {symbol:"BTCUSDT",baseAsset:"BTC",quoteAsset:"USDT",status:"TRADING",
        isSpotTradingAllowed:true,permissions:["SPOT"],filters:[
          {filterType:"LOT_SIZE",minQty:"0.000001",stepSize:"0.000001"},
          {filterType:"MIN_NOTIONAL",minNotional:"1"},
          {filterType:"PRICE_FILTER",tickSize:"0.01"}
        ]},
      {symbol:"BTCBUSD",baseAsset:"BTC",quoteAsset:"BUSD",status:"TRADING",
        isSpotTradingAllowed:true,permissions:["SPOT"],filters:[]}
    ]}
  });

  assert.equal(snapshot.runs.length,3);
  assert.equal(snapshot.runs.find(row=>row.venue==="BITPIN").marketCount,3);
  assert.equal(snapshot.runs.find(row=>row.venue==="BITPIN").activeMarketCount,2);
  assert.equal(snapshot.runs.find(row=>row.venue==="NOBITEX").marketCount,3);
  assert.equal(snapshot.runs.find(row=>row.venue==="TABDEAL").marketCount,2);

  const nobitexRial=snapshot.rows.find(row=>row[0]==="NOBITEX"&&row[1]==="BTCRLS");
  assert.equal(nobitexRial[4],"TOMAN");
  assert.equal(nobitexRial[12],"RIAL");
  assert.equal(nobitexRial[13],180000000000);
  assert.equal(nobitexRial[14],0.1);
  const expectedSpread=(180000000000-179900000000)/((180000000000+179900000000)/2)*10000;
  assert.ok(Math.abs(nobitexRial[15]-expectedSpread)<1e-10);

  const bitpinEth=snapshot.rows.find(row=>row[0]==="BITPIN"&&row[1]==="ETH_USDT");
  assert.equal(bitpinEth[7],"active");
  assert.equal(bitpinEth[8],1670);
  assert.equal(bitpinEth[11],null);
  assert.equal(bitpinEth[13],null);

  const tabdealEth=snapshot.rows.find(row=>row[0]==="TABDEAL"&&row[1]==="ETHIRT");
  assert.equal(tabdealEth[7],"active");
  assert.equal(tabdealEth[16],0.00001);
  assert.equal(tabdealEth[17],50000);
  assert.equal(tabdealEth[18],0.000001);
  assert.equal(tabdealEth[19],1);
});

test("universe view groups cross-listed assets without mixing USDT and Toman turnover",()=>{
  const capturedAtMs=1796229000000;
  const snapshot=buildUniverseSnapshot(capturedAtMs,{
    bitpinMarkets:{ok:true,status:200,latencyMs:120,payload:[
      {symbol:"BTC_IRT",base:"BTC",quote:"IRT",tradable:true,suspended:false},
      {symbol:"BTC_USDT",base:"BTC",quote:"USDT",tradable:true,suspended:false},
      {symbol:"ETH_IRT",base:"ETH",quote:"IRT",tradable:true,suspended:false}
    ]},
    bitpinTickers:{ok:true,status:200,latencyMs:90,payload:[]},
    nobitexStats:{ok:true,status:200,latencyMs:130,payload:{status:"ok",stats:{
      "btc-rls":{isClosed:false,latest:"180000000000",volumeSrc:"10",volumeDst:"1800000000000"},
      "btc-usdt":{isClosed:false,latest:"59700",volumeSrc:"20",volumeDst:"1194000"}
    }}},
    tabdealMarkets:{ok:true,status:200,latencyMs:100,payload:[
      {symbol:"ETHIRT",baseAsset:"ETH",quoteAsset:"IRT",status:"TRADING",
        isSpotTradingAllowed:true,permissions:["SPOT"],filters:[]}
    ]}
  });
  const col=row=>({
    venue:row[0],symbol:row[1],base_asset:row[2],quote_asset:row[3],quote_unit:row[4],
    captured_at_ms:row[5],source_timestamp_ms:row[6],market_status:row[7],last_price:row[8],
    daily_change_raw:row[9],base_volume_24h:row[10],quote_volume_24h_raw:row[11],
    quote_volume_unit:row[12],comparable_quote_volume_24h:row[13],
    quote_conversion_factor:row[14],spread_bps:row[15],min_base_qty:row[16],
    min_quote_notional:row[17],base_step:row[18],price_tick:row[19],error_code:row[20]
  });
  const view=buildUniverseView({
    latestRows:snapshot.rows.map(col),
    latestRuns:snapshot.runs.map(run=>({
      captured_at_ms:capturedAtMs,venue:run.venue,http_status:run.httpStatus,
      request_latency_ms:run.latencyMs,market_count:run.marketCount,
      active_market_count:run.activeMarketCount,error_code:run.errorCode
    })),
    history:[{venue:"BITPIN",capture_count:12,markets_observed:3,latest_capture_ms:capturedAtMs}],
    latestCaptureMs:capturedAtMs,lookbackHours:168
  });
  const btcToman=view.groups.find(group=>group.market==="BTC/TOMAN");
  const btcUsdt=view.groups.find(group=>group.market==="BTC/USDT");
  const ethToman=view.groups.find(group=>group.market==="ETH/TOMAN");
  assert.equal(btcToman.activeVenueCount,2);
  assert.equal(btcToman.crossListedForResearch,true);
  assert.equal(btcToman.turnoverReference.quoteUnit,"TOMAN");
  assert.equal(btcToman.turnoverReference.quoteVolume24h,180000000000);
  assert.equal(btcUsdt.turnoverReference.quoteUnit,"USDT");
  assert.equal(btcUsdt.turnoverReference.quoteVolume24h,1194000);
  assert.equal(ethToman.activeVenueCount,2);
  assert.equal(view.summary.executionEligibleMarkets,0);
  assert.equal(view.limitations.automaticRoutingAllowed,false);
  assert.equal(view.safety.ordersPlaced,0);
  assert.equal(view.safety.fundsMoved,false);
});

test("market-universe capture never fabricates market coverage when a public source fails",()=>{
  const result=buildUniverseSnapshot(1796229000000,{
    bitpinMarkets:{ok:false,status:403,errorCode:"http_403"},
    bitpinTickers:{ok:false,status:403,errorCode:"http_403"},
    nobitexStats:{ok:false,status:503,errorCode:"http_503"},
    tabdealMarkets:{ok:true,status:200,payload:[]}
  });
  assert.equal(result.rows.length,0);
  assert.equal(result.runs.find(row=>row.venue==="BITPIN").errorCode,"http_403");
  assert.equal(result.runs.find(row=>row.venue==="NOBITEX").errorCode,"http_503");
  assert.equal(result.runs.find(row=>row.venue==="TABDEAL").marketCount,0);
});
