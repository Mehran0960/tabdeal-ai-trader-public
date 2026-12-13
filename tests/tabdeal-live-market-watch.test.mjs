import test from "node:test";
import {
  pushSignalHistoryWithRetry,
  appendPointInTimeMarketSnapshot,
  validateTabdealLiveWatchDuration,
  createTabdealLiveWatchObservation
} from "../scripts/tabdeal-live-market-watch.mjs";
import assert from "node:assert/strict";
import {
  TABDEAL_LIVE_WATCH_POLICY,
  discoverTabdealSpotUniverse,
  buildTabdealSubscriptionBatches,
  normalizeTabdealLiveDepthMessage,
  createTabdealLiveWatchState,
  updateTabdealLiveMinuteBar,
  evaluateTabdealRelativeWatch,
  allocateTabdealDiscoveryCandidatesByQuoteAsset,
  summarizeTabdealLiveWatch,
  resolveTabdealSocketAckWaiters,
  buildTabdealPointInTimeMarketSnapshot
} from "../src/tabdeal-live-market-watch.js";

const NOW=Date.parse("2026-11-27T18:00:00.000Z");
const INTERVAL=60_000;

test("requires enough continuous observation time for the 15-minute history gate",()=>{
  assert.equal(validateTabdealLiveWatchDuration("continuous",20),true);
  assert.throws(()=>validateTabdealLiveWatchDuration("continuous",15),
    /tabdeal_live_watch_continuous_window_too_short_for_15m_history/);
  assert.equal(validateTabdealLiveWatchDuration("probe",3),true);
  assert.throws(()=>validateTabdealLiveWatchDuration("probe",0),
    /tabdeal_live_watch_duration_invalid/);
});

test("final observation evaluates the freshest book state instead of the prior minute boundary",()=>{
  const markets=[
    market("BTCUSDT","BTC"),market("ETHUSDT","ETH"),market("SOLUSDT","SOL"),
    market("XRPUSDT","XRP"),market("DOGEUSDT","DOGE")
  ];
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  for(let index=0;index<markets.length;index++){
    const item=markets[index];
    const start=100+index*10;
    state.barsBySymbol[item.symbol]=Array.from({length:16},(_,barIndex)=>{
      const close=start*(1+barIndex*0.0002);
      return {time:NOW-16*INTERVAL+barIndex*INTERVAL,
        open:close,high:close,low:close,close,updateCount:8};
    });
    state.latestBooks[item.symbol]={
      receivedAtMs:NOW-5_000,eventTimeMs:NOW-5_500,
      bestBid:start*1.0009,bestAsk:start*1.0011,midPrice:start*1.001,
      spreadBps:2,bidDepthTop5Quote:50_000,askDepthTop5Quote:50_000,
      imbalance:0,bidLevelCount:5,askLevelCount:5,eventLagMs:500,
      bookSemantics:"snapshot_vs_delta_not_confirmed_by_exchange"
    };
  }
  const earlierBoundary=createTabdealLiveWatchObservation({
    state,markets,nowMs:NOW-30_000
  });
  const finalObservation=createTabdealLiveWatchObservation({
    state,markets,nowMs:NOW,final:true
  });
  assert.equal(earlierBoundary.marketEvaluations.find(row=>row.symbol==="BTCUSDT")
    .executionReadiness.freshBook,false);
  assert.equal(finalObservation.finalObservation,true);
  assert.equal(finalObservation.observedAt,new Date(NOW).toISOString());
  assert.equal(finalObservation.marketEvaluations.find(row=>row.symbol==="BTCUSDT")
    .executionReadiness.freshBook,true);
  assert.equal(finalObservation.historyReadiness.byQuoteAsset.USDT.symbolsReadyFor15mWatch,5);
  assert.equal(finalObservation.tradeAuthorized,false);
});
const market=(symbol,base,quote="USDT",extra={})=>({
  symbol,baseAsset:base,quoteAsset:quote,status:"TRADING",
  isSpotTradingAllowed:true,permissions:["SPOT"],
  filters:[
    {filterType:"LOT_SIZE",minQty:"0.001",maxQty:"1000000",stepSize:"0.001"},
    {filterType:"MIN_NOTIONAL",minNotional:"1"},
    {filterType:"PRICE_FILTER",tickSize:"0.00000001"}
  ],
  minNotional:"1",
  quoteUnitVerified:true,
  marketRulesReady:true,
  ...extra
});
const depth=(symbol="BTCUSDT",eventTime=NOW)=>({
  stream:symbol.toLowerCase()+"@depth@2000ms",
  data:{e:"depthUpdate",E:eventTime,s:symbol,U:1,u:2,
    b:[["100","100"],["99.9","100"]],a:[["100.1","100"],["100.2","100"]]}
});
function liveStateWithBooks(markets,nowMs){
  const state=createTabdealLiveWatchState(null,{nowMs});
  for(const item of markets){
    const row=normalizeTabdealLiveDepthMessage(depth(item.symbol,nowMs-1000),{
      expectedSymbol:item.symbol,receivedAtMs:nowMs-500,quoteAsset:item.quoteAsset
    });
    updateTabdealLiveMinuteBar(state,row);
  }
  return state;
}

test("retains every valid exchangeInfo market for evaluation while subscribing all active Spot pairs",()=>{
  const payload=[
    market("BTCUSDT","BTC","USDT"),
    market("ETHBTC","ETH","BTC"),
    market("ETHIRT","ETH","IRT"),
    market("FAKEUSDT","FAKE","USDT",{status:"BREAK"}),
    market("MARGINUSDT","MARGIN","USDT",{isSpotTradingAllowed:false}),
    market("BASEIRT","IRT","USDT")
  ];
  const result=discoverTabdealSpotUniverse(payload);
  assert.deepEqual(result.markets.map(row=>row.symbol),["BTCUSDT","BASEIRT","ETHIRT","ETHBTC"]);
  assert.equal(result.evaluationMarkets.length,6);
  assert.equal(result.universe.totalExchangeInfoMarkets,6);
  assert.equal(result.universe.totalEvaluationMarkets,6);
  assert.equal(result.universe.activeSupportedSpotMarkets,4);
  assert.equal(result.universe.selectedMarketCount,4);
  assert.equal(result.universe.marketRulesReadyCount,6);
  assert.deepEqual(result.universe.quoteAssets,["BTC","IRT","USDT"]);
  assert.deepEqual(result.universe.unverifiedQuoteAssets,[]);
  assert.equal(result.markets.find(row=>row.symbol==="ETHIRT").quoteUnitVerified,true);
  assert.equal(result.markets.find(row=>row.symbol==="BASEIRT").baseAsset,"IRT");
  assert.equal(result.evaluationMarkets.find(row=>row.symbol==="FAKEUSDT").status,"BREAK");
  assert.equal(result.evaluationMarkets.find(row=>row.symbol==="MARGINUSDT").spotPermission,false);
  assert.equal(result.evaluationMarkets.every(row=>row.evaluationIncluded),true);
  assert.equal(result.universe.excluded.excludedAsset,0);
  assert.equal(result.universe.excluded.inactive,1);
  assert.equal(result.universe.excluded.nonSpot,1);
});

test("enforces the documented internal market cap without silently changing market metadata",()=>{
  const payload=[
    market("AAAUSDT","AAA"),
    market("BBBUSD","BBB","USD"),
    market("CCCUSDT","CCC")
  ];
  const result=discoverTabdealSpotUniverse(payload,{maxMarkets:1});
  assert.equal(result.universe.activeSupportedSpotMarkets,3);
  assert.equal(result.universe.selectedMarketCount,1);
  assert.equal(result.universe.omittedBySafetyCap,2);
  assert.equal(result.markets[0].symbol,"AAAUSDT");
  assert.equal(result.evaluationMarkets.length,3);
  assert.ok(result.evaluationMarkets.some(row=>row.symbol==="BBBUSD"&&row.quoteUnitVerified===false));
  assert.equal(result.universe.totalEvaluationMarkets,3);
});

test("rejects malformed or duplicate active Spot metadata",()=>{
  assert.throws(()=>discoverTabdealSpotUniverse({}),/exchange_info_invalid/);
  const result=discoverTabdealSpotUniverse([
    market("BTCUSDT","BTC"),market("BTCUSDT","BTC")
  ]);
  assert.equal(result.markets.length,0);
  assert.equal(result.evaluationMarkets.length,2);
  assert.equal(result.universe.excluded.invalid,1);
  assert.equal(result.universe.excluded.duplicateSymbolMetadata,1);
  const malformed=discoverTabdealSpotUniverse([
    market("GOODUSDT","GOOD"),
    {symbol:"BROKENUSDT",baseAsset:"BROKEN"}
  ]);
  assert.equal(malformed.evaluationMarkets.length,2);
  assert.ok(malformed.evaluationMarkets.find(row=>row.symbol==="BROKENUSDT")
    .evaluationBlockers.includes("market_identity_fields_invalid"));
  assert.equal(malformed.markets.some(row=>row.symbol==="BROKENUSDT"),false);

  const malformedKnownQuote=discoverTabdealSpotUniverse([
    market("GOODUSDT","GOOD"),
    {symbol:"MISSINGBASEUSDT",quoteAsset:"USDT",status:"TRADING",isSpotTradingAllowed:true,permissions:["SPOT"]}
  ]);
  assert.equal(malformedKnownQuote.evaluationMarkets.length,2);
  assert.ok(malformedKnownQuote.evaluationMarkets.some(row=>
    row.symbol==="MISSINGBASEUSDT"&&row.quoteAsset==="USDT"&&row.baseAsset===null
  ));
});

test("evaluates every market and surfaces small early moves even when the book is missing",()=>{
  const payload=[
    market("AAAUSDT","AAA"),
    market("MISSINGUSD","MISS","USD"),
    market("DELISTEDIRT","OLD","IRT",{status:"BREAK"}),
    market("NONSPOTUSDT","NO","USDT",{isSpotTradingAllowed:false})
  ];
  const universe=discoverTabdealSpotUniverse(payload);
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  const start=10;
  state.barsBySymbol.AAAUSDT=Array.from({length:10},(_,i)=>{
    const close=start*Math.pow(1.0004,i);
    return {time:NOW-10*INTERVAL+i*INTERVAL,open:close,high:close,low:close,
      close,updateCount:10};
  });
  const result=evaluateTabdealRelativeWatch({
    state,markets:universe.evaluationMarkets,nowMs:NOW
  });
  assert.equal(result.evaluatedMarketCount,4);
  assert.equal(result.evaluationCoverage.complete,true);
  assert.equal(result.marketEvaluations.length,4);
  const aaa=result.marketEvaluations.find(row=>row.symbol==="AAAUSDT");
  assert.ok(aaa.signalFamilies.includes("micro_momentum_1m_5m"));
  assert.ok(aaa.blockers.includes("order_book_missing"));
  assert.equal(aaa.executionReadiness.bookQualityGatePassed,false);
  const micro=result.discoveryCandidates.find(row=>
    row.symbol==="AAAUSDT"&&row.family==="micro_momentum_1m_5m"
  );
  assert.ok(micro);
  assert.equal(micro.tradeAuthorized,false);
  assert.equal(micro.executionReadiness.freshBook,false);
  assert.ok(micro.executionReadiness.blockedReasons.includes("order_book_missing"));
  const missing=result.marketEvaluations.find(row=>row.symbol==="MISSINGUSD");
  assert.equal(missing.status,"awaiting_market_history");
  assert.equal(missing.quoteUnitVerified,false);
  const delisted=result.marketEvaluations.find(row=>row.symbol==="DELISTEDIRT");
  assert.ok(delisted.blockers.includes("market_not_active_spot"));
  const nonSpot=result.marketEvaluations.find(row=>row.symbol==="NONSPOTUSDT");
  assert.ok(nonSpot.blockers.includes("market_not_active_spot"));
  assert.equal(result.tradeAuthorized,false);
});

test("creates bounded multi-subscribe frames with unique IDs and documented depth topics",()=>{
  const batches=buildTabdealSubscriptionBatches(
    ["BTCUSDT","ETHBTC","SOLUSDT","XRPUSDT","DOGEUSDT"],
    {batchSize:2,firstId:7}
  );
  assert.equal(batches.length,3);
  assert.deepEqual(batches.map(row=>row.id),[7,8,9]);
  assert.deepEqual(batches[0].message,{
    method:"SUBSCRIBE",id:7,
    params:["btcusdt@depth@2000ms","ethbtc@depth@2000ms"]
  });
  assert.equal(batches[2].symbols.length,1);
  assert.throws(()=>buildTabdealSubscriptionBatches(["BTCUSDT","BTCUSDT"]),/symbols_invalid/);
  assert.throws(()=>buildTabdealSubscriptionBatches(["BTCUSDT"],{batchSize:0}),/batch_input_invalid/);
});

test("normalizes combined Spot depth events, lag and book diagnostics without assuming sequence semantics",()=>{
  const message=depth("ETHBTC",NOW-500);
  const row=normalizeTabdealLiveDepthMessage(message,{
    expectedSymbol:"ETHBTC",receivedAtMs:NOW,quoteAsset:"BTC"
  });
  assert.equal(row.symbol,"ETHBTC");
  assert.equal(row.quoteAsset,"BTC");
  assert.equal(row.bestBid,100);
  assert.equal(row.bestAsk,100.1);
  assert.equal(row.eventLagMs,500);
  assert.equal(row.bookSemantics,"snapshot_vs_delta_not_confirmed_by_exchange");
  assert.deepEqual(row.sequenceFields,["U","u"]);
  assert.ok(row.spreadBps>0);
  assert.equal(normalizeTabdealLiveDepthMessage(message,{
    expectedSymbol:"BTCUSDT",receivedAtMs:NOW
  }),null);
});

test("rejects crossed, one-sided, stale and malformed depth events",()=>{
  const crossed={
    stream:"btcusdt@depth@2000ms",
    data:{e:"depthUpdate",E:NOW,s:"BTCUSDT",b:[["101","1"]],a:[["100","1"]]}
  };
  assert.equal(normalizeTabdealLiveDepthMessage(crossed,{receivedAtMs:NOW}),null);
  const oneSided={
    stream:"btcusdt@depth@2000ms",
    data:{e:"depthUpdate",E:NOW,s:"BTCUSDT",b:[["100","1"]],a:[]}
  };
  assert.equal(normalizeTabdealLiveDepthMessage(oneSided,{receivedAtMs:NOW}),null);
  assert.equal(normalizeTabdealLiveDepthMessage(depth("BTCUSDT",NOW),{receivedAtMs:NaN}),null);
  assert.equal(normalizeTabdealLiveDepthMessage({data:{e:"trade"}},{receivedAtMs:NOW}),null);
});

test("restores only recent, valid, ordered minute bars and never restores stale books",()=>{
  const source={
    schemaVersion:TABDEAL_LIVE_WATCH_POLICY.stateSchemaVersion,
    barsBySymbol:{
      BTCUSDT:[
        {time:NOW-3*INTERVAL,open:100,high:101,low:99,close:100,updateCount:10},
        {time:NOW-2*INTERVAL,open:100,high:102,low:99,close:101,updateCount:10},
        {time:NOW-3*60*60*1000,open:100,high:101,low:99,close:100,updateCount:1},
        {time:NOW-INTERVAL,open:100,high:98,low:99,close:98,updateCount:1}
      ]
    },
    latestBooks:{BTCUSDT:{midPrice:100}}
  };
  const state=createTabdealLiveWatchState(source,{nowMs:NOW});
  assert.equal(state.barsBySymbol.BTCUSDT.length,2);
  assert.equal(state.barsBySymbol.BTCUSDT[0].time,NOW-3*INTERVAL);
  assert.deepEqual(state.latestBooks,{});
  assert.equal(state.historyRestoredSymbols,1);
});

test("updates one-minute OHLC bars but does not fill missing minutes or accept older updates",()=>{
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  const first=normalizeTabdealLiveDepthMessage(depth("BTCUSDT",NOW-2*INTERVAL),{
    expectedSymbol:"BTCUSDT",receivedAtMs:NOW-2*INTERVAL+1000,quoteAsset:"USDT"
  });
  const second=normalizeTabdealLiveDepthMessage({
    stream:"btcusdt@depth@2000ms",
    data:{...depth("BTCUSDT",NOW).data,E:NOW,s:"BTCUSDT",b:[["101","100"]],a:[["101.1","100"]]}
  },{expectedSymbol:"BTCUSDT",receivedAtMs:NOW,quoteAsset:"USDT"});
  assert.equal(updateTabdealLiveMinuteBar(state,first).accepted,true);
  assert.equal(updateTabdealLiveMinuteBar(state,second).accepted,true);
  assert.equal(state.barsBySymbol.BTCUSDT.length,2);
  assert.equal(state.barsBySymbol.BTCUSDT[1].time-state.barsBySymbol.BTCUSDT[0].time,2*INTERVAL);
  const older=updateTabdealLiveMinuteBar(state,{
    ...first,eventTimeMs:NOW-3*INTERVAL,receivedAtMs:NOW-3*INTERVAL+1000
  });
  assert.equal(older.accepted,false);
  assert.equal(state.barsBySymbol.BTCUSDT.length,2);
});

test("watch candidate compares live USDT-equivalent prices, applies reversal and liquidity gates, and never authorizes a trade",()=>{
  const symbols=[
    ["BTCUSDT","BTC",50_000],["ETHUSDT","ETH",2_500],["SOLUSDT","SOL",100],
    ["XRPUSDT","XRP",0.5],["DOGEUSDT","DOGE",0.1],["LTCUSDT","LTC",80],
    ...Array.from({length:20},(_,index)=>[`ALT${index}USDT`,`ALT${index}`,10+index])
  ];
  const markets=symbols.map(([symbol,base])=>market(symbol,base));
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  for(const [symbol,base,start] of symbols){
    for(let i=0;i<20;i++){
      let close=start*(1+0.0004*i);
      if(base==="ETH"||base==="XRP"){
        if(i<=14)close=start*(1-0.0012*i);
        else close=start*(1-0.0012*14)*(1+0.001*(i-14));
      }
      const time=NOW-19*INTERVAL+i*INTERVAL;
      const mid=close;
      const bid=mid*0.9995,ask=mid*1.0005;
      const row={
        symbol,quoteAsset:"USDT",eventTimeMs:time+30_000,receivedAtMs:NOW-500,
        eventLagMs:0,midPrice:mid,bestBid:bid,bestAsk:ask,
        spreadBps:10,bidDepthTop5Quote:50_000,askDepthTop5Quote:50_000,
        imbalance:0,bidLevelCount:5,askLevelCount:5,sequenceFields:["U","u"],
        bookSemantics:"snapshot_vs_delta_not_confirmed_by_exchange"
      };
      updateTabdealLiveMinuteBar(state,row);
    }
    const last=state.barsBySymbol[symbol].at(-1);
    state.latestBooks[symbol]={
      receivedAtMs:NOW-500,eventTimeMs:NOW-1000,bestBid:last.close*0.9995,
      bestAsk:last.close*1.0005,midPrice:last.close,spreadBps:10,
      bidDepthTop5Quote:50_000,askDepthTop5Quote:50_000,
      imbalance:0,bidLevelCount:5,askLevelCount:5,eventLagMs:0,
      bookSemantics:"snapshot_vs_delta_not_confirmed_by_exchange"
    };
  }
  const result=evaluateTabdealRelativeWatch({state,markets,nowMs:NOW});
  assert.equal(result.status,"provisional_relative_value_watch_candidate");
  assert.equal(result.candidate.targetAsset,"ETH");
  assert.equal(result.candidate.sourceAsset,"BTC");
  assert.ok(result.candidate.estimatedSwitchFrictionBps>0);
  assert.ok(result.candidate.relativeUnderperformanceBps<-100);
  assert.deepEqual(result.candidates.map(row=>row.targetAsset),["ETH","XRP"]);
  assert.deepEqual(result.quoteGroups.find(row=>row.quoteUnit==="USDT").candidates
    .map(row=>row.targetAsset),["ETH","XRP"]);
  assert.equal(result.assets.length,symbols.length);
  assert.ok(result.assets.some(row=>row.asset==="ALT19"));
  assert.equal(result.tradeAuthorized,false);
  assert.ok(result.statusLimitations.length>=3);
});

test("retains two hours of full-market bars and discovers independent momentum, trend, breakout and volatility families",()=>{
  const symbols=[
    ["BTCUSDT","BTC",50_000],["ETHUSDT","ETH",2_500],["SOLUSDT","SOL",100],
    ["XRPUSDT","XRP",0.5],["DOGEUSDT","DOGE",0.1],["LTCUSDT","LTC",80]
  ];
  const markets=symbols.map(([symbol,base])=>market(symbol,base));
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  for(const [symbol,base,start] of symbols){
    for(let i=0;i<120;i++){
      const oscillation=1+Math.sin(i*0.37)*0.0001;
      let close=start*oscillation*(1+i*0.000002);
      if(base==="ETH"&&i>59)close*=1+0.002*(i-59);
      if(base==="SOL"&&i>114)close*=1+0.01*(i-114);
      const eventTimeMs=NOW-120*INTERVAL+i*INTERVAL+30_000;
      updateTabdealLiveMinuteBar(state,{
        symbol,eventTimeMs,receivedAtMs:eventTimeMs+100,
        midPrice:close,bestBid:close*0.9995,bestAsk:close*1.0005,
        spreadBps:10,bidDepthTop5Quote:50_000,askDepthTop5Quote:50_000,
        imbalance:0,bidLevelCount:5,askLevelCount:5,eventLagMs:100,
        bookSemantics:"snapshot_vs_delta_not_confirmed_by_exchange"
      });
    }
    const last=state.barsBySymbol[symbol].at(-1);
    state.latestBooks[symbol]={
      receivedAtMs:NOW-500,eventTimeMs:NOW-1000,
      bestBid:last.close*0.9995,bestAsk:last.close*1.0005,
      midPrice:last.close,spreadBps:10,
      bidDepthTop5Quote:50_000,askDepthTop5Quote:50_000,
      imbalance:0,bidLevelCount:5,askLevelCount:5,eventLagMs:500,
      bookSemantics:"snapshot_vs_delta_not_confirmed_by_exchange"
    };
  }
  assert.equal(state.barsBySymbol.ETHUSDT.length,120);
  // ETH remains a discovery candidate even when its current book is too wide
  // and shallow for an executable Paper entry.
  state.latestBooks.ETHUSDT.spreadBps=75;
  state.latestBooks.ETHUSDT.bidDepthTop5Quote=100;
  state.latestBooks.ETHUSDT.askDepthTop5Quote=100;
  const result=evaluateTabdealRelativeWatch({state,markets,nowMs:NOW});
  assert.ok(result.discoveryCandidates.length>0);
  assert.ok(result.discoveryCandidates.some(row=>
    row.family==="cross_sectional_momentum"&&row.symbol==="ETHUSDT"));
  assert.ok(result.discoveryCandidates.some(row=>
    row.family==="multi_horizon_trend_continuation"&&row.symbol==="ETHUSDT"));
  assert.ok(result.discoveryCandidates.some(row=>
    row.family==="15m_midprice_breakout"&&row.symbol==="ETHUSDT"));
  assert.ok(result.discoveryCandidates.some(row=>
    row.family==="volatility_expansion_momentum"&&row.symbol==="SOLUSDT"));
  const blockedEth=result.discoveryCandidates.find(row=>row.symbol==="ETHUSDT");
  assert.ok(blockedEth);
  assert.equal(blockedEth.marketQualityStatus,"blocked_book_quality");
  assert.equal(blockedEth.executionReadiness.spreadGatePassed,false);
  assert.equal(blockedEth.executionReadiness.bidDepthGatePassed,false);
  assert.equal(blockedEth.executionReadiness.askDepthGatePassed,false);
  assert.deepEqual(blockedEth.executionReadiness.blockedReasons,[
    "spread_above_discovery_gate","bid_depth_below_discovery_gate","ask_depth_below_discovery_gate"
  ]);
  assert.ok(result.discoveryCandidateMarketQualityCounts.blockedByBookQuality>0);
  assert.ok(result.discoveryCandidates.every(row=>
    row.tradeAuthorized===false&&row.requiresActualTradeTapeConfirmation===true));
  assert.equal(result.tradeAuthorized,false);
});

test("reports 16-minute and 60-minute readiness separately for IRT and USDT",()=>{
  const bases=["BTC","ETH","SOL","XRP","DOGE"];
  const markets=[];
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  for(const quote of ["USDT","IRT"]){
    for(let index=0;index<bases.length;index++){
      const base=bases[index],symbol=base+quote,start=quote==="IRT"?18_000_000:50_000;
      markets.push(market(symbol,base,quote));
      state.barsBySymbol[symbol]=Array.from({length:61},(_,barIndex)=>{
        const close=start*(1+barIndex*0.0001);
        return {time:NOW-60*INTERVAL+barIndex*INTERVAL,
          open:close,high:close,low:close,close,updateCount:10};
      });
      state.latestBooks[symbol]={
        receivedAtMs:NOW-1000,eventTimeMs:NOW-1500,
        bestBid:start*1.001,bestAsk:start*1.0012,midPrice:start*1.0011,
        spreadBps:2,bidDepthTop5Quote:quote==="IRT"?500_000_000:50_000,
        askDepthTop5Quote:quote==="IRT"?500_000_000:50_000
      };
    }
  }
  markets.push(market("USDTIRT","USDT","IRT"));
  state.latestBooks.USDTIRT={
    receivedAtMs:NOW-1000,eventTimeMs:NOW-1500,
    bestBid:299_950,bestAsk:300_050,midPrice:300_000,spreadBps:3.333,
    bidDepthTop5Quote:3_000_000_000,askDepthTop5Quote:3_000_000_000
  };
  const readiness=evaluateTabdealRelativeWatch({state,markets,nowMs:NOW}).historyReadiness;
  for(const quote of ["IRT","USDT"]){
    assert.equal(readiness.byQuoteAsset[quote].symbolCount,quote==="IRT"?6:5);
    assert.equal(readiness.byQuoteAsset[quote].symbolsWith16ContiguousBars,5);
    assert.equal(readiness.byQuoteAsset[quote].symbolsWith61ContiguousBars,5);
    assert.equal(readiness.byQuoteAsset[quote].symbolsReadyFor15mWatch,5);
    assert.equal(readiness.byQuoteAsset[quote].symbolsReadyFor60mFamilies,5);
    assert.equal(readiness.byQuoteAsset[quote].symbolsReadyFor15mLiquidityQualification,5);
    assert.equal(readiness.byQuoteAsset[quote].symbolsReadyFor60mLiquidityQualification,5);
  }
  assert.equal(readiness.usdtIrtBridge.ready,true);
});

test("does not produce watch candidates while data is warming up or books are stale",()=>{
  const markets=[market("BTCUSDT","BTC"),market("ETHUSDT","ETH"),market("SOLUSDT","SOL"),
    market("XRPUSDT","XRP"),market("DOGEUSDT","DOGE")];
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  const warming=evaluateTabdealRelativeWatch({state,markets,nowMs:NOW});
  assert.equal(warming.status,"warming_up");
  assert.equal(warming.tradeAuthorized,false);
  assert.equal(warming.historyReadiness.byQuoteAsset.USDT.symbolCount,5);
  assert.equal(warming.historyReadiness.byQuoteAsset.USDT.symbolsWith16ContiguousBars,0);
  assert.equal(warming.historyReadiness.byQuoteAsset.USDT.symbolsReadyFor15mWatch,0);
  assert.equal(warming.historyReadiness.byQuoteAsset.USDT.blockers.missingMinuteHistory,5);
});

test("summarizes live coverage and guarantees that the watcher itself places no orders",()=>{
  const markets=[market("BTCUSDT","BTC"),market("ETHUSDT","ETH")];
  const universe=discoverTabdealSpotUniverse(markets);
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  const report=summarizeTabdealLiveWatch({
    universe,stats:{connectionsOpened:1,reconnects:0,subscriptionAcks:1,
      subscriptionRejections:0,receivedMessages:0,invalidMessages:0,ignoredMessages:0,
      eventLagSum:0,eventLagCount:0,maxAbsoluteEventLagMs:0,bySymbol:{}},
    state,nowMs:NOW,durationMs:60_000,mode:"probe"
  });
  assert.equal(report.connectionStats.distinctSymbolsWithUpdates,0);
  assert.equal(report.safety.exchangeOrdersPlaced,0);
  assert.equal(report.safety.liveTradingEnabled,false);
  assert.equal(report.source.bookSemantics,"unverified_snapshot_or_delta");
  assert.equal(report.history.readiness.byQuoteAsset.USDT.symbolCount,2);
  assert.equal(report.history.readiness.minimumBarsFor15mWatch,16);
  assert.equal(report.history.readiness.minimumBarsFor60mFamilies,61);
});


test("resolves only pending WebSocket acknowledgements belonging to the closed socket",()=>{
  const oldSocket={name:"old"};
  const currentSocket={name:"current"};
  const waiters=new Map();
  const results=[];
  waiters.set(1001,{ws:oldSocket,resolve:value=>{results.push([1001,value]);waiters.delete(1001);}});
  waiters.set(1002,{ws:currentSocket,resolve:value=>{results.push([1002,value]);waiters.delete(1002);}});
  waiters.set(1003,{ws:oldSocket,resolve:value=>{results.push([1003,value]);waiters.delete(1003);}});
  const resolved=resolveTabdealSocketAckWaiters(waiters,oldSocket,"websocket_disconnected");
  assert.equal(resolved,2);
  assert.deepEqual(results.map(row=>row[0]),[1001,1003]);
  assert.deepEqual(results[0][1],{ok:false,error:{id:1001,code:"websocket_disconnected"}});
  assert.equal(waiters.size,1);
  assert.equal(waiters.has(1002),true);
  assert.equal(resolveTabdealSocketAckWaiters(waiters,currentSocket),1);
  assert.equal(waiters.size,0);
});


test("evaluates USDT and IRT markets in separate quote groups with native Toman depth",()=>{
  const assets=[
    ["BTCUSDT","BTC","USDT",50_000],["ETHUSDT","ETH","USDT",2_500],
    ["SOLUSDT","SOL","USDT",100],["XRPUSDT","XRP","USDT",0.5],
    ["DOGEUSDT","DOGE","USDT",0.1],
    ["BTCIRT","BTC","IRT",18_000_000_000],["ETHIRT","ETH","IRT",75_000_000],
    ["SOLIRT","SOL","IRT",3_000_000],["XRPIRT","XRP","IRT",15_000],
    ["DOGEIRT","DOGE","IRT",3_000]
  ];
  const markets=assets.map(([symbol,base,quote])=>market(symbol,base,quote));
  markets.push(market("USDTIRT","USDT","IRT"));
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  for(const [symbol,base,quote,start] of assets){
    for(let i=0;i<20;i++){
      let close=start*(1+0.0004*i);
      if(base==="ETH"){
        if(i<=14)close=start*(1-0.0012*i);
        else close=start*(1-0.0012*14)*(1+0.001*(i-14));
      }
      const time=NOW-19*INTERVAL+i*INTERVAL;
      updateTabdealLiveMinuteBar(state,{
        symbol,quoteAsset:quote,eventTimeMs:time+30_000,receivedAtMs:NOW-500,
        eventLagMs:0,midPrice:close,bestBid:close*0.9995,bestAsk:close*1.0005,
        spreadBps:10,
        bidDepthTop5Quote:quote==="IRT"?500_000_000:50_000,
        askDepthTop5Quote:quote==="IRT"?500_000_000:50_000,
        imbalance:0,bidLevelCount:5,askLevelCount:5,sequenceFields:["U","u"],
        bookSemantics:"snapshot_vs_delta_not_confirmed_by_exchange"
      });
    }
    const last=state.barsBySymbol[symbol].at(-1);
    state.latestBooks[symbol]={
      receivedAtMs:NOW-500,eventTimeMs:NOW-1000,
      bestBid:last.close*0.9995,bestAsk:last.close*1.0005,
      midPrice:last.close,spreadBps:10,
      bidDepthTop5Quote:quote==="IRT"?500_000_000:50_000,
      askDepthTop5Quote:quote==="IRT"?500_000_000:50_000,
      imbalance:0,bidLevelCount:5,askLevelCount:5,eventLagMs:0,
      bookSemantics:"snapshot_vs_delta_not_confirmed_by_exchange"
    };
  }
  state.latestBooks.USDTIRT={
    receivedAtMs:NOW-500,eventTimeMs:NOW-1000,midPrice:300_000,
    bestBid:299_950,bestAsk:300_050,spreadBps:3.333,
    bidDepthTop5Quote:3_000_000_000,askDepthTop5Quote:3_000_000_000
  };
  const result=evaluateTabdealRelativeWatch({state,markets,nowMs:NOW});
  assert.equal(result.status,"provisional_relative_value_watch_candidate");
  assert.deepEqual(new Set(result.candidates.map(row=>row.quoteUnit)),new Set(["USDT","IRT"]));
  assert.equal(result.candidate.tradeAuthorized,false);
  const irt=result.candidates.find(row=>row.quoteUnit==="IRT");
  assert.ok(irt);
  assert.equal(irt.targetAsset,"ETH");
  assert.equal(irt.quoteUnitVerified,true);
  assert.equal(irt.classification,"verified_quote_watch_candidate");
  assert.equal(irt.tradeAuthorized,false);
  const irtEth=result.assets.find(row=>row.symbol==="ETHIRT");
  assert.ok(irtEth);
  assert.equal(irtEth.quoteToUsdtRate,300_000);
  assert.equal(irtEth.minimumDepthTop5Quote,150_000_000);
  assert.ok(result.statusLimitations.some(row=>row.includes("Iranian Toman")));
  const irtOnly=evaluateTabdealRelativeWatch({
    state,markets:markets.filter(row=>row.quoteAsset==="IRT"),nowMs:NOW
  });
  assert.equal(irtOnly.status,"provisional_relative_value_watch_candidate");
  assert.equal(irtOnly.candidate.targetAsset,"ETH");
  assert.equal(irtOnly.observationOnlyCandidates.length,0);
  assert.equal(result.tradeAuthorized,false);

  // The missing/stale USDTIRT bridge blocks IRT liquidity qualification,
  // but must not erase raw IRT price-action discovery.
  const noBridgeState=structuredClone(state);
  delete noBridgeState.latestBooks.USDTIRT;
  // Create a clear native IRT price-action signal so the missing FX bridge
  // is the only blocker being tested.
  noBridgeState.barsBySymbol.BTCIRT.at(-1).close*=1.02;
  const noBridge=evaluateTabdealRelativeWatch({
    state:noBridgeState,markets:markets.filter(row=>row.quoteAsset==="IRT"),nowMs:NOW
  });
  const retainedIrt=noBridge.discoveryCandidates.find(row=>row.quoteUnit==="IRT");
  assert.ok(retainedIrt);
  assert.equal(retainedIrt.executionReadiness.quoteBridgeReady,false);
  assert.equal(retainedIrt.marketQualityStatus,"blocked_book_quality");
  assert.ok(retainedIrt.executionReadiness.blockedReasons.includes(
    "usdt_irt_bridge_unavailable_or_stale"
  ));
  assert.equal(noBridge.candidates.length,0);
  assert.equal(noBridge.historyReadiness.byQuoteAsset.IRT.symbolsReadyFor15mWatch,5);
  assert.equal(noBridge.historyReadiness.byQuoteAsset.IRT.symbolsReadyFor15mLiquidityQualification,0);
  assert.equal(noBridge.historyReadiness.byQuoteAsset.IRT.blockers.staleOrWideUsdtIrtBridge,6);
});

test("captures the complete point-in-time Spot universe with real filters and local book evidence",()=>{
  const capturedAt=NOW;
  const universe=discoverTabdealSpotUniverse([
    market("BTCUSDT","BTC","USDT"),
    market("ETHUSDT","ETH","USDT"),
    market("XRPIRT","XRP","IRT")
  ]);
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  updateTabdealLiveMinuteBar(state,{
    symbol:"BTCUSDT",eventTimeMs:NOW-500,receivedAtMs:NOW-250,
    midPrice:50_000,bestBid:49_999,bestAsk:50_001,spreadBps:0.4,
    bidDepthTop5Quote:12_000,askDepthTop5Quote:13_000,
    imbalance:0.1,bidLevelCount:5,askLevelCount:5,eventLagMs:20
  });
  const stats={bySymbol:{
    BTCUSDT:{updateCount:8,lastEventAtMs:NOW-500,sequenceFields:["u","U"]},
    ETHUSDT:{updateCount:0,lastEventAtMs:null,sequenceFields:[]},
    XRPIRT:{updateCount:0,lastEventAtMs:null,sequenceFields:[]}
  }};
  const evaluation={
    status:"provisional_relative_value_watch_candidate",availableAssets:2,
    candidates:[
      {sourceSymbol:"BTCUSDT",sourceAsset:"BTC",targetSymbol:"ETHUSDT",
        targetAsset:"ETH",quoteUnit:"USDT",quoteUnitVerified:true,relativeUnderperformanceBps:-180,
        relativeZScore:-2.2,estimatedSwitchFrictionBps:95,tradeAuthorized:false},
      {sourceSymbol:"BTCIRT",sourceAsset:"BTC",targetSymbol:"XRPIRT",
        targetAsset:"XRP",quoteUnit:"IRT",quoteUnitVerified:true,
        classification:"verified_quote_watch_candidate",tradeAuthorized:false}
    ],
    observationOnlyCandidates:[],
    discoveryCandidates:[{
      family:"15m_midprice_breakout",symbol:"XRPIRT",asset:"XRP",quoteUnit:"IRT",
      quoteUnitVerified:true,classification:"provisional_multi_family_watch_candidate",
      marketQualityStatus:"blocked_book_quality",
      executionReadiness:{
        freshBook:true,marketRulesReady:true,quoteBridgeReady:false,
        spreadGatePassed:false,bidDepthGatePassed:false,askDepthGatePassed:false,
        bookQualityGatePassed:false,
        blockedReasons:["usdt_irt_bridge_unavailable_or_stale","spread_above_discovery_gate"]
      },
      signalStrengthBps:80,recentMoveToCostRatioHistoricalOnly:0.5,
      estimatedRoundTripFrictionBps:160,signalBasis:"tabdeal_orderbook_mid_price_1m",
      requiresActualTradeTapeConfirmation:true,tradeAuthorized:false
    }],
    discoveryCandidateQuoteCounts:{IRT:1},
    discoveryCandidateMarketQualityCounts:{bookQualityPassed:0,blockedByBookQuality:1},
    tradeAuthorized:false
  };
  const snapshot=buildTabdealPointInTimeMarketSnapshot({
    universe:universe.universe,markets:universe.markets,stats,state,evaluation,
    nowMs:capturedAt,captureId:"run-1:1:minute-1"
  });
  assert.equal(snapshot.snapshotType,"TABDEAL_POINT_IN_TIME_SPOT_UNIVERSE");
  assert.equal(snapshot.captureId,"run-1:1:minute-1");
  assert.equal(snapshot.marketCount,3);
  assert.equal(snapshot.coverage.completeSelectedUniverse,true);
  const btc=snapshot.markets.find(row=>row.symbol==="BTCUSDT");
  const eth=snapshot.markets.find(row=>row.symbol==="ETHUSDT");
  const xrp=snapshot.markets.find(row=>row.symbol==="XRPIRT");
  assert.equal(btc.marketRulesReady,true);
  assert.equal(btc.bookEvidence.bookFresh,true);
  assert.equal(btc.bookEvidence.bestBid,49_999);
  assert.deepEqual(btc.bookEvidence.sequenceFieldsObserved,["U","u"]);
  assert.equal(btc.bookEvidence.sequenceSemanticsVerified,false);
  assert.equal(btc.bookEvidence.executionGrade,false);
  assert.equal(eth.bookEvidence,null);
  assert.equal(xrp.quoteUnitVerified,true);
  assert.equal(snapshot.evaluation.candidates[0].tradeAuthorized,false);
  assert.equal(snapshot.evaluation.candidates[1].quoteUnitVerified,true);
  assert.equal(snapshot.evaluation.observationOnlyCandidates.length,0);
  assert.equal(snapshot.evaluation.discoveryCandidates[0].marketQualityStatus,"blocked_book_quality");
  assert.equal(snapshot.evaluation.discoveryCandidates[0].executionReadiness.quoteBridgeReady,false);
  assert.deepEqual(snapshot.evaluation.discoveryCandidates[0].executionReadiness.blockedReasons,[
    "usdt_irt_bridge_unavailable_or_stale","spread_above_discovery_gate"
  ]);
  assert.deepEqual(snapshot.evaluation.discoveryCandidateMarketQualityCounts,{
    bookQualityPassed:0,blockedByBookQuality:1
  });
  assert.equal(snapshot.source.orderBookSequenceSemanticsVerified,false);
});

test("marks old or future books stale and never promotes them into execution-grade evidence",()=>{
  const universe=discoverTabdealSpotUniverse([market("BTCUSDT","BTC")]);
  for(const receivedAtMs of [NOW-20_000,NOW+1_000]) {
    const state=createTabdealLiveWatchState(null,{nowMs:NOW});
    updateTabdealLiveMinuteBar(state,{
      symbol:"BTCUSDT",eventTimeMs:NOW-500,receivedAtMs,
      midPrice:50_000,bestBid:49_999,bestAsk:50_001,spreadBps:0.4,
      bidDepthTop5Quote:10_000,askDepthTop5Quote:10_000,
      imbalance:0,bidLevelCount:5,askLevelCount:5,eventLagMs:20
    });
    const snapshot=buildTabdealPointInTimeMarketSnapshot({
      universe:universe.universe,markets:universe.markets,stats:{bySymbol:{}},
      state,nowMs:NOW,captureId:"stale-"+receivedAtMs
    });
    assert.equal(snapshot.markets[0].bookEvidence.bookFresh,false);
    assert.equal(snapshot.markets[0].bookEvidence.executionGrade,false);
  }
});

test("appends point-in-time snapshots once per capture ID and rejects corrupted history",()=>{
  const sample={
    schemaVersion:1,snapshotType:"TABDEAL_POINT_IN_TIME_SPOT_UNIVERSE",
    captureId:"run-42:1:minute-100",capturedAt:new Date(NOW).toISOString(),
    markets:[{symbol:"BTCUSDT"}]
  };
  const first=appendPointInTimeMarketSnapshot("",sample);
  assert.equal(first.appended,true);
  assert.equal(first.content.trim().split("\n").length,1);
  const duplicate=appendPointInTimeMarketSnapshot(first.content,sample);
  assert.equal(duplicate.appended,false);
  assert.equal(duplicate.reason,"capture_already_persisted");
  assert.equal(duplicate.content,first.content);
  assert.throws(()=>appendPointInTimeMarketSnapshot(first.content,{...sample,markets:[{symbol:"ETHUSDT"}]}),/point_in_time_snapshot_capture_id_conflict/);
  assert.throws(()=>appendPointInTimeMarketSnapshot("{bad json}\\n",{
    ...sample,captureId:"another-capture"
  }),/point_in_time_snapshot_history_corrupt/);
  assert.throws(()=>appendPointInTimeMarketSnapshot(first.content,{
    ...sample,captureId:"run-42:1:minute-101"
  },{maxSnapshotsPerDay:1}),/point_in_time_snapshot_daily_limit_reached/);
});

test("retries shared history publication with fetch and rebase after a push race",()=>{
  const calls=[];
  const result=pushSignalHistoryWithRetry(args=>{
    calls.push(args);
    if(args[0]==="push"&&calls.filter(row=>row[0]==="push").length===1)throw new Error("non_fast_forward");
  });
  assert.deepEqual(result,{pushed:true,attempts:2});
  assert.deepEqual(calls,[
    ["push","origin","HEAD:signal-history"],
    ["fetch","origin","signal-history"],
    ["rebase","origin/signal-history"],
    ["push","origin","HEAD:signal-history"]
  ]);
});

test("aborts rather than force-pushing when concurrent history changes conflict",()=>{
  const calls=[];
  assert.throws(()=>pushSignalHistoryWithRetry(args=>{
    calls.push(args);
    if(args[0]==="push")throw new Error("non_fast_forward");
    if(args[0]==="rebase")throw new Error("conflict");
  }),/signal_history_rebase_conflict_or_fetch_failure/);
  assert.deepEqual(calls,[
    ["push","origin","HEAD:signal-history"],
    ["fetch","origin","signal-history"],
    ["rebase","origin/signal-history"],
    ["rebase","--abort"]
  ]);
  assert.equal(calls.some(args=>args.includes("--force")),false);
});


test("discovery candidate budget reserves coverage per quote group before global ranking",()=>{
  const candidates=[
    ...Array.from({length:100},(_,i)=>({
      quoteUnit:"USDT",symbol:"U"+String(i).padStart(3,"0"),family:"momentum",
      recentMoveToCostRatioHistoricalOnly:100-i,tradeAuthorized:false
    })),
    ...Array.from({length:10},(_,i)=>({
      quoteUnit:"IRT",symbol:"I"+String(i).padStart(3,"0"),family:"breakout",
      recentMoveToCostRatioHistoricalOnly:10-i,tradeAuthorized:false
    }))
  ];
  const selected=allocateTabdealDiscoveryCandidatesByQuoteAsset(candidates,{maximumCandidates:100});
  const counts=selected.reduce((out,row)=>{
    out[row.quoteUnit]=(out[row.quoteUnit]||0)+1;
    return out;
  },{});
  assert.equal(selected.length,100);
  assert.equal(counts.IRT,10);
  assert.equal(counts.USDT,90);
  assert.ok(selected.some(row=>row.symbol==="I000"));
  assert.ok(selected.every(row=>row.tradeAuthorized===false));
});

test("discovery candidate budget remains bounded and deterministic with one quote group",()=>{
  const candidates=Array.from({length:150},(_,i)=>({
    quoteUnit:"IRT",symbol:"PAIR"+i,family:"trend",
    recentMoveToCostRatioHistoricalOnly:i,tradeAuthorized:false
  }));
  const first=allocateTabdealDiscoveryCandidatesByQuoteAsset(candidates,{maximumCandidates:100});
  const second=allocateTabdealDiscoveryCandidatesByQuoteAsset([...candidates].reverse(),{maximumCandidates:100});
  assert.equal(first.length,100);
  assert.deepEqual(first.map(row=>row.symbol),second.map(row=>row.symbol));
});
