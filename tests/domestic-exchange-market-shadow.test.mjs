import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTimestampMs,
  normalizeBookLevels,
  calculateBookMetrics,
  statusForMarket,
  nobitexStatsKey,
  buildUniverseSnapshot,
  buildUniverseView,
  DOMESTIC_UNIVERSE_CAPTURE_COOLDOWN_MS,
  selectCrossVenueBookCandidates,
  crossVenueBookSymbol,
  crossVenueBookUrl,
  crossVenueTradeUrl,
  makeCrossVenueBookSnapshot,
  buildCrossVenueBookView,
  publicSubrequestBudget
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

test("domestic universe discovery is throttled separately from live cross-venue book sampling",()=>{
  assert.equal(DOMESTIC_UNIVERSE_CAPTURE_COOLDOWN_MS,24*60*60_000);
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


test("cross-venue book sampler balances Nobitex turnover priority with oldest-sample rotation",()=>{
  const latestRows=[];
  const samples=[
    ["BTC","USDT",100],["ETH","USDT",200],["ZEC","USDT",300],
    ["XRP","USDT",400],["SOL","USDT",500]
  ];
  const volumes={BTC:1000,ETH:900,ZEC:800,XRP:700,SOL:600,ADA:500};
  for(const [base,quote,last] of samples) {
    for(const venue of ["BITPIN","NOBITEX","TABDEAL"]) {
      latestRows.push({
        venue,symbol:base+(quote==="USDT"?"_USDT":"_IRT"),
        base_asset:base,quote_asset:venue==="NOBITEX"?(quote==="USDT"?"USDT":"RIAL"):(quote==="USDT"?"USDT":"IRT"),
        quote_unit:quote==="USDT"?"USDT":"TOMAN",market_status:"active",
        quote_conversion_factor:venue==="NOBITEX"&&quote==="TOMAN"?0.1:1,
        comparable_quote_volume_24h:venue==="NOBITEX"?volumes[base]:null
      });
    }
  }
  for(const base of ["BTC","ETH","ZEC","XRP","SOL","ADA"]) {
    for(const venue of ["BITPIN","NOBITEX"]) {
      latestRows.push({
        venue,symbol:base+(venue==="NOBITEX"?"IRT":"_IRT"),
        base_asset:base,quote_asset:venue==="NOBITEX"?"RIAL":"IRT",
        quote_unit:"TOMAN",market_status:"active",quote_conversion_factor:venue==="NOBITEX"?0.1:1,
        comparable_quote_volume_24h:venue==="NOBITEX"?volumes[base]:null
      });
    }
  }
  latestRows.push({
    venue:"BITPIN",symbol:"ONE_SIDED_USDT",base_asset:"ONE_SIDED",
    quote_asset:"USDT",quote_unit:"USDT",market_status:"active",
    comparable_quote_volume_24h:999999
  });
  const lastSamples=samples
    .filter(([base])=>base==="BTC"||base==="ETH")
    .flatMap(([base,quote,last])=>[
      {base_asset:base,quote_unit:quote,last_sample_ms:last+5000},
      {base_asset:base,quote_unit:"TOMAN",last_sample_ms:last+5000}
    ]);
  const chosen=selectCrossVenueBookCandidates(latestRows,lastSamples,{
    maxVolumePerQuote:2,maxRotationPerQuote:2
  });
  const usdt=chosen.filter(x=>x.quoteUnit==="USDT");
  const toman=chosen.filter(x=>x.quoteUnit==="TOMAN");
  assert.equal(usdt.length,4);
  assert.equal(toman.length,4);
  assert.ok(usdt.some(x=>x.baseAsset==="BTC"&&x.selectionReason==="TURNOVER_REFERENCE_PRIORITY"));
  assert.ok(usdt.some(x=>x.baseAsset==="ZEC"&&x.selectionReason==="OLDEST_SAMPLE_ROTATION"));
  const overlap=selectCrossVenueBookCandidates(latestRows,[],{
    maxVolumePerQuote:2,maxRotationPerQuote:1
  });
  assert.ok(overlap.some(x=>x.quoteUnit==="USDT"&&x.baseAsset==="BTC"&&
    x.selectionReason==="TURNOVER_AND_ROTATION"));
  assert.ok(!chosen.some(x=>x.baseAsset==="ONE_SIDED"));
  assert.ok(chosen.every(x=>x.listings.length>=2));
  assert.equal(chosen.filter(x=>x.quoteUnit==="USDT").some(x=>x.baseAsset==="BTC"),true);
  assert.equal(chosen.filter(x=>x.quoteUnit==="TOMAN").some(x=>x.baseAsset==="BTC"),true);
});

test("book sampler maps venue-specific order-book symbols without confusing Rial and Toman",()=>{
  assert.equal(crossVenueBookSymbol({
    venue:"NOBITEX",baseAsset:"ETH",rawQuoteAsset:"RIAL",symbol:"ETHRLS"
  }),"ETHIRT");
  assert.equal(crossVenueBookSymbol({
    venue:"NOBITEX",baseAsset:"ETH",rawQuoteAsset:"USDT",symbol:"ETHUSDT"
  }),"ETHUSDT");
  assert.equal(crossVenueBookSymbol({
    venue:"BITPIN",baseAsset:"ETH",rawQuoteAsset:"IRT",symbol:"ETH_IRT"
  }),"ETH_IRT");
  assert.match(crossVenueBookUrl({
    venue:"TABDEAL",baseAsset:"ETH",rawQuoteAsset:"IRT",symbol:"ETHIRT"
  }),/symbol=ETHIRT/);
});

test("normalizes Nobitex Rial top-five book depth to Toman and preserves raw data",()=>{
  const capturedAt=1796230000000;
  const result=makeCrossVenueBookSnapshot({
    venue:"NOBITEX",baseAsset:"ETH",symbol:"ETHRLS",quoteUnit:"TOMAN",
    rawQuoteAsset:"RIAL",quoteConversionFactor:0.1,marketStatus:"active"
  },{
    ok:true,status:200,latencyMs:180,payload:{
      status:"ok",lastUpdate:capturedAt-1000,
      bids:[["5039786630","0.12"],["5039000000","0.1"]],
      asks:[["5049000000","0.21"],["5050000000","0.1"]]
    }
  },capturedAt,capturedAt-5000,"TURNOVER_AND_ROTATION");
  assert.equal(result[0],"NOBITEX");
  assert.equal(result[2],"ETHIRT");
  assert.equal(result[3],"TOMAN");
  assert.equal(result[4],"RIAL");
  assert.equal(result[7],capturedAt-1000);
  assert.equal(result[11],"ready");
  assert.equal(result[12],5039786630);
  assert.equal(result[14],503978663);
  assert.ok(Math.abs(result[17]-1108674395.6)<1e-6);
  assert.ok(Math.abs(result[18]-1565290000)<1e-6);
  assert.ok(Math.abs(result[19]-result[17]*0.1)<1e-6);
  assert.ok(Math.abs(result[20]-result[18]*0.1)<1e-6);
  assert.equal(result[21],0.1);
  assert.equal(result[22],"TURNOVER_AND_ROTATION");
});

test("book sampler records outages and crossed books without substituting prices",()=>{
  const listing={venue:"BITPIN",baseAsset:"ZEC",symbol:"ZEC_USDT",
    quoteUnit:"USDT",rawQuoteAsset:"USDT",quoteConversionFactor:1,marketStatus:"active"};
  const failed=makeCrossVenueBookSnapshot(listing,{
    ok:false,status:403,latencyMs:30,errorCode:"http_403"
  },1796230000000,1796229000000,"OLDEST_SAMPLE_ROTATION");
  assert.equal(failed[11],"unavailable");
  assert.equal(failed[12],null);
  assert.equal(failed[16],null);
  assert.equal(failed[23],"http_403");
  const crossed=makeCrossVenueBookSnapshot(listing,{
    ok:true,status:200,latencyMs:40,payload:{
      bids:[["790","1"]],asks:[["789","1"]]
    }
  },1796230001000,1796229000000,"OLDEST_SAMPLE_ROTATION");
  assert.equal(crossed[11],"crossed_book");
  assert.equal(crossed[16],null);
  assert.equal(crossed[23],"book_crossed_book");
});

test("book view groups valid cross-venue snapshots but never marks them execution eligible",()=>{
  const capturedAt=1796230000000;
  const now=capturedAt+2000;
  const rows=[
    ["BITPIN","BTC","BTC_USDT","USDT","USDT",capturedAt,capturedAt-500,capturedAt-500,100,200,"active","ready",60000,60010,60000,60010,1.666,1000,1000,1000,1000,1,"TURNOVER_REFERENCE_PRIORITY",null,10,capturedAt-20000,80,200,null],
    ["NOBITEX","BTC","BTCUSDT","USDT","USDT",capturedAt,capturedAt-500,capturedAt-500,120,200,"active","ready",59990,60020,59990,60020,5,1200,1100,1200,1100,1,"TURNOVER_REFERENCE_PRIORITY",null,20,capturedAt-15000,90,200,null],
    ["TABDEAL","BTC","BTCUSDT","USDT","USDT",capturedAt,capturedAt-500,null,130,200,"active","unavailable",null,null,null,null,null,null,null,null,null,1,"TURNOVER_REFERENCE_PRIORITY","book_unavailable",15,capturedAt-10000,110,200,null]
  ].map(row=>({
    venue:row[0],base_asset:row[1],symbol:row[2],quote_unit:row[3],raw_quote_asset:row[4],
    captured_at_ms:row[5],universe_capture_ms:row[6],source_timestamp_ms:row[7],
    request_latency_ms:row[8],http_status:row[9],market_status:row[10],book_status:row[11],
    best_bid_raw:row[12],best_ask_raw:row[13],best_bid_comparable:row[14],best_ask_comparable:row[15],
    spread_bps:row[16],bid_depth_5_quote_raw:row[17],ask_depth_5_quote_raw:row[18],
    bid_depth_5_quote_comparable:row[19],ask_depth_5_quote_comparable:row[20],
    quote_conversion_factor:row[21],selection_reason:row[22],error_code:row[23],
    trade_count:row[24],latest_trade_time_ms:row[25],trade_request_latency_ms:row[26],
    trade_http_status:row[27],trade_error_code:row[28]
  }));
  const view=buildCrossVenueBookView({
    latestRows:rows,
    history:[{venue:"BITPIN",base_asset:"BTC",quote_unit:"USDT",capture_count:3,latest_capture_ms:capturedAt}],
    latestRun:{selected_group_count:1,venue_request_count:3,valid_book_count:2,failed_book_count:1,
      trade_tape_count:3,fresh_trade_count:3,failed_trade_count:0,error_code:null},
    latestCaptureMs:capturedAt,lookbackHours:168,nowMs:now
  });
  assert.equal(view.groups.length,1);
  assert.equal(view.groups[0].market,"BTC/USDT");
  assert.equal(view.groups[0].validBookVenueCount,2);
  assert.equal(view.groups[0].crossVenueBookReady,true);
  assert.equal(view.groups[0].freshTradeVenueCount,2);
  assert.equal(view.groups[0].crossVenueResearchReady,true);
  assert.equal(view.latestRun.tradeTapes,3);
  assert.equal(view.latestRun.freshTradeTapes,3);
  assert.equal(view.summary.executionEligibleMarkets,0);
  assert.equal(view.limitations.bestVenueRankingProduced,false);
  assert.equal(view.limitations.liveRoutingAllowed,false);
  assert.equal(view.safety.ordersPlaced,0);
  assert.equal(view.safety.fundsMoved,false);
});


test("cross-venue recent-trade routes use venue-native symbols",()=>{
  assert.match(crossVenueTradeUrl({
    venue:"BITPIN",baseAsset:"MEME",rawQuoteAsset:"IRT",symbol:"MEME_IRT"
  }),/matches\/MEME_IRT\/\?limit=50/);
  assert.match(crossVenueTradeUrl({
    venue:"NOBITEX",baseAsset:"MEME",rawQuoteAsset:"RIAL",symbol:"MEMERLS"
  }),/v2\/trades\/MEMEIRT$/);
  assert.match(crossVenueTradeUrl({
    venue:"TABDEAL",baseAsset:"MEME",rawQuoteAsset:"IRT",symbol:"MEMEIRT"
  }),/trades\?symbol=MEMEIRT&limit=100/);
});

test("cross-venue sampler parses seconds and millisecond trade timestamps into one timeline",()=>{
  const capturedAt=1796229700000;
  const listing={
    venue:"BITPIN",baseAsset:"MEME",symbol:"MEME_IRT",quoteUnit:"TOMAN",
    rawQuoteAsset:"IRT",quoteConversionFactor:1,marketStatus:"active"
  };
  const result=makeCrossVenueBookSnapshot(listing,{
    book:{ok:true,status:200,latencyMs:90,payload:{
      bids:[["188.58","100"]],asks:[["188.60","100"]]
    }},
    trades:{ok:true,status:200,latencyMs:120,payload:[
      {time:1796229689.827,price:"188.58",base_amount:"10"},
      {time:1796229623.138,price:"188.50",base_amount:"5"}
    ]}
  },capturedAt,capturedAt-10000,"TURNOVER_REFERENCE_PRIORITY");
  assert.equal(result[11],"ready");
  assert.equal(result[24],2);
  assert.equal(result[25],1796229689827);
  assert.equal(result[26],120);
  assert.equal(result[27],200);
  assert.equal(result[28],null);
});

test("book remains valid when recent-trade endpoint fails, but trade freshness stays unknown",()=>{
  const listing={
    venue:"NOBITEX",baseAsset:"ETH",symbol:"ETHRLS",quoteUnit:"TOMAN",
    rawQuoteAsset:"RIAL",quoteConversionFactor:0.1,marketStatus:"active"
  };
  const result=makeCrossVenueBookSnapshot(listing,{
    book:{ok:true,status:200,latencyMs:100,payload:{
      status:"ok",lastUpdate:1796229689000,
      bids:[["5039786630","0.1"]],asks:[["5049000000","0.1"]]
    }},
    trades:{ok:false,status:403,latencyMs:60,errorCode:"http_403"}
  },1796229690000,1796229600000,"OLDEST_SAMPLE_ROTATION");
  assert.equal(result[11],"ready");
  assert.equal(result[24],null);
  assert.equal(result[25],null);
  assert.equal(result[27],403);
  assert.equal(result[28],"http_403");
});


test("book freshness alone is insufficient when fewer than two venue trade tapes are fresh",()=>{
  const now=1796229700000;
  const rows=["BITPIN","NOBITEX"].map((venue,index)=>({
    venue,base_asset:"MEME",symbol:"MEME_IRT",quote_unit:"TOMAN",raw_quote_asset:"RIAL",
    captured_at_ms:now-1000,source_timestamp_ms:null,market_status:"active",book_status:"ready",
    best_bid_raw:100,best_ask_raw:101,best_bid_comparable:100,best_ask_comparable:101,
    spread_bps:99,bid_depth_5_quote_raw:1000,ask_depth_5_quote_raw:1000,
    bid_depth_5_quote_comparable:1000,ask_depth_5_quote_comparable:1000,
    quote_conversion_factor:1,selection_reason:"ROTATION",error_code:null,
    trade_count:5,latest_trade_time_ms:index===0?now-182000:now-10000,
    trade_request_latency_ms:100,trade_http_status:200,trade_error_code:null
  }));
  const view=buildCrossVenueBookView({
    latestRows:rows,latestCaptureMs:now-1000,
    latestRun:{selected_group_count:1,venue_request_count:2,valid_book_count:2,
      failed_book_count:0,trade_tape_count:2,fresh_trade_count:1,failed_trade_count:0},
    nowMs:now
  });
  assert.equal(view.groups[0].crossVenueBookReady,true);
  assert.equal(view.groups[0].freshTradeVenueCount,1);
  assert.equal(view.groups[0].crossVenueResearchReady,false);
  assert.equal(view.summary.groupsWithAtLeastTwoFreshBooks,0);
  assert.equal(view.latestRun.freshTradeTapes,1);
});

test("rejects trade timestamps beyond the allowed future clock-skew tolerance",()=>{
  const now=1796229700000;
  const view=buildCrossVenueBookView({
    latestRows:[{
      venue:"BITPIN",base_asset:"BTC",symbol:"BTC_USDT",quote_unit:"USDT",
      captured_at_ms:now,market_status:"active",book_status:"ready",
      latest_trade_time_ms:now+30001,trade_count:10,quote_conversion_factor:1
    },{
      venue:"NOBITEX",base_asset:"BTC",symbol:"BTCUSDT",quote_unit:"USDT",
      captured_at_ms:now,market_status:"active",book_status:"ready",
      latest_trade_time_ms:now+30001,trade_count:10,quote_conversion_factor:1
    }],
    latestCaptureMs:now,nowMs:now
  });
  assert.equal(view.groups[0].validBookVenueCount,2);
  assert.equal(view.groups[0].freshTradeVenueCount,0);
  assert.equal(view.groups[0].crossVenueResearchReady,false);
});


test("worker market-data schedule stays within the 50 external subrequest free-plan ceiling",()=>{
  const budget=publicSubrequestBudget();
  assert.equal(budget.baseMarketCaptureRequests,15);
  assert.equal(budget.universeDiscoveryRequests,4);
  assert.equal(budget.maxSamplerMarketGroups,4);
  assert.equal(budget.maxActiveVenuesPerGroup,3);
  assert.equal(budget.bookAndTradeRequestsPerVenue,2);
  assert.equal(budget.maxSamplerRequests,24);
  assert.equal(budget.maxExternalSubrequestsPerInvocation,43);
  assert.equal(budget.safetyMarginAgainst50ExternalSubrequests,7);
  assert.equal(budget.maxSimultaneousOutgoingConnections,4);
});

test("default book sampler selects at most two markets per quote unit",()=>{
  const latestRows=[];
  for(const [quoteUnit,rawQuote] of [["USDT","USDT"],["TOMAN","IRT"]]) {
    for(const base of ["BTC","ETH","MEME","ZEC","XAUT","USDC","SOL"]) {
      for(const venue of ["BITPIN","NOBITEX","TABDEAL"]) {
        latestRows.push({
          venue,base_asset:base,quote_unit:quoteUnit,
          quote_asset:venue==="NOBITEX"&&quoteUnit==="TOMAN"?"RIAL":rawQuote,
          symbol:venue==="BITPIN"?base+"_"+rawQuote:base+(rawQuote==="IRT"?"IRT":rawQuote),
          market_status:"active",
          quote_conversion_factor:venue==="NOBITEX"&&quoteUnit==="TOMAN"?0.1:1,
          comparable_quote_volume_24h:venue==="NOBITEX"?1000-(["BTC","ETH","MEME","ZEC","XAUT","USDC","SOL"].indexOf(base)*10):null
        });
      }
    }
  }
  const chosen=selectCrossVenueBookCandidates(latestRows,[]);
  assert.ok(chosen.length<=4);
  assert.equal(chosen.filter(x=>x.quoteUnit==="TOMAN").length<=2,true);
  assert.equal(chosen.filter(x=>x.quoteUnit==="USDT").length<=2,true);
  assert.deepEqual(new Set(chosen.map(x=>x.quoteUnit)),new Set(["TOMAN","USDT"]));
  assert.ok(chosen.every(x=>x.listings.length===3));
});


test("trade freshness is anchored to book capture while sample age remains separate",()=>{
  const capturedAt=1796231000000;
  const now=capturedAt+10*60_000;
  const rows=["BITPIN","NOBITEX"].map(venue=>({
    venue,base_asset:"BTC",symbol:venue==="BITPIN"?"BTC_USDT":"BTCUSDT",
    quote_unit:"USDT",raw_quote_asset:"USDT",captured_at_ms:capturedAt,
    source_timestamp_ms:null,market_status:"active",book_status:"ready",
    best_bid_raw:60000,best_ask_raw:60010,best_bid_comparable:60000,best_ask_comparable:60010,
    spread_bps:1.666,bid_depth_5_quote_raw:1000,ask_depth_5_quote_raw:1000,
    bid_depth_5_quote_comparable:1000,ask_depth_5_quote_comparable:1000,
    quote_conversion_factor:1,selection_reason:"ROTATION",error_code:null,
    trade_count:10,latest_trade_time_ms:capturedAt-15000,
    trade_request_latency_ms:100,trade_http_status:200,trade_error_code:null
  }));
  const view=buildCrossVenueBookView({
    latestRows:rows,latestCaptureMs:capturedAt,nowMs:now
  });
  assert.equal(view.groups[0].validBookVenueCount,2);
  assert.equal(view.groups[0].freshTradeVenueCount,2);
  assert.equal(view.groups[0].crossVenueResearchReady,true);
  assert.equal(view.groups[0].listings[0].sampleAgeSeconds,600);
  assert.equal(view.groups[0].listings[0].tradeAgeAtCaptureSeconds,15);
  assert.equal(view.groups[0].listings[0].latestTradeAgeSeconds,615);
  assert.equal(view.groups[0].listings[0].recentTradeFreshAtCapture,true);
});
