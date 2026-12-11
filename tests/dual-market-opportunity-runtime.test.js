import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateDualMarketForwardMarkout,
  getJson,
  readTabdealDualMarketOpportunitySummary,
  normalizeTabdealMacroResearchContext
} from "../src/dual-market-opportunity-runtime.js";


test("shared macro context is attached only as a fresh research annotation",()=>{
  const nowMs=Date.parse("2026-12-10T04:55:00.000Z");
  const source={
    status:"RESEARCH_CONTEXT_READY",
    capturedAt:new Date(nowMs-60_000).toISOString(),
    globalRegime:"RISK_OFF",
    summaryFa:"بانک مرکزی نرخ سیاستی را تغییر داد.",
    events:[{category:"MONETARY_POLICY",horizon:"DAYS",headline:"Policy decision",
      evidenceStatus:"MULTI_PUBLISHER_CORROBORATED",
      impactStatus:"HYPOTHESIS_ONLY_NOT_MARKET_CONFIRMED",
      impacts:{gold:"BULLISH",oil:"UNCERTAIN",usd:"BEARISH",riskAssets:"BEARISH",crypto:"BEARISH"}}],
    upcomingEvents:[{name:"CPI",category:"INFLATION",country:"US",scheduledDate:"2026-12-11",
      scheduledAtMs:nowMs+86_400_000,timeZone:"America/New_York",timePrecision:"MINUTE"}],
    historicalEventStudy:{
      status:"INSUFFICIENT_SAMPLE",generatedAt:new Date(nowMs-60_000).toISOString(),
      lookbackDays:180,eligibleEventCount:2,independentlyCorroboratedEventCount:1,
      marketObservationCount:12,minimumSampleSize:20,
      groups:[{category:"ENERGY",symbol:"CL=F",horizonSessions:1,sampleCount:2,
        meanReturnBps:12,medianReturnBps:8,positiveRatePct:50,
        p25ReturnBps:-5,p75ReturnBps:20,sampleStatus:"INSUFFICIENT_SAMPLE"}],
      recentEvents:[],researchOnly:true,affectsTradeDirection:false,
      forecastAuthorized:false,tradeAuthority:false
    },
    sourceHealthSummary:{freshPrimary:4,freshAggregated:3,successful:7},
    researchOnly:true,affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false
  };
  const result=normalizeTabdealMacroResearchContext(source,{nowMs});
  assert.equal(result.status,"RESEARCH_CONTEXT_READY");
  assert.equal(result.globalRegime,"RISK_OFF");
  assert.equal(result.events.length,1);
  assert.equal(result.historicalEventStudy.status,"INSUFFICIENT_SAMPLE");
  assert.equal(result.historicalEventStudy.groups[0].sampleCount,2);
  assert.equal(result.historicalEventStudy.tradeAuthority,false);
  assert.equal(result.sourceHealthSummary.freshPrimary,4);
  assert.equal(result.analysisAvailable,false);
  assert.equal(result.analysisStatus,"NOT_AVAILABLE");
  assert.deepEqual(result.recentHeadlines,[]);
  assert.equal(result.affectsTradeDirection,false);
  assert.equal(result.orderAuthorized,false);
  assert.equal(result.liveTradingEnabled,false);
});


test("forwards sanitized Iranian reference prices into the final opportunity report without directional authority",()=>{
  const nowMs=Date.parse("2026-12-10T05:05:00.000Z");
  const source={
    status:"RESEARCH_CONTEXT_READY",capturedAt:new Date(nowMs-60_000).toISOString(),
    globalRegime:"RISK_OFF",researchOnly:true,affectsTradeDirection:false,
    orderAuthorized:false,liveTradingEnabled:false,
    localMarketReferences:{
      provider:"Arzbin",status:"READY",capturedAt:new Date(nowMs-30_000).toISOString(),
      ageMs:30_000,indicativeOnly:true,affectsTradeDirection:false,
      fiat:[
        {code:"USD",name:"US Dollar",buyToman:291000,sellToman:293000,change:"up",
          canonicalUrl:"https://www.arzbin.com/currency/usd-to-toman"},
        {code:"EUR",name:"Untrusted",buyToman:100,sellToman:101,change:"up",
          canonicalUrl:"https://example.com/fx"}
      ],
      gold:[{code:"GOLD_GRAM",name:"Gold",buyToman:null,sellToman:26000000,
        canonicalUrl:"https://www.arzbin.com/gold"}],
      crypto:[{code:"USDT",name:"Tether",tomanPrice:298000,usdPrice:1,
        change24hPct:0.2,change7dPct:0.1,isStale:false,updatedAt:"2026-12-10T05:04:00Z",
        canonicalUrl:"https://www.arzbin.com/crypto"}]
    }
  };
  const result=normalizeTabdealMacroResearchContext(source,{nowMs});
  assert.equal(result.localMarketReferences.provider,"Arzbin");
  assert.equal(result.localMarketReferences.status,"READY");
  assert.equal(result.localMarketReferences.fiat.length,1);
  assert.equal(result.localMarketReferences.fiat[0].sellToman,293000);
  assert.equal(result.localMarketReferences.gold[0].buyToman,null);
  assert.equal(result.localMarketReferences.crypto[0].code,"USDT");
  assert.equal(result.localMarketReferences.indicativeOnly,true);
  assert.equal(result.localMarketReferences.affectsTradeDirection,false);
  assert.equal(result.affectsTradeDirection,false);
  assert.equal(result.orderAuthorized,false);
  assert.equal(result.liveTradingEnabled,false);
});

test("stale or authority-unsafe macro context is fail-closed and cannot set a regime",()=>{
  const nowMs=Date.parse("2026-12-10T04:55:00.000Z");
  const base={
    status:"RESEARCH_CONTEXT_READY",capturedAt:new Date(nowMs-31*60_000).toISOString(),
    globalRegime:"RISK_ON",events:[{headline:"Old event"}],
    researchOnly:true,affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false
  };
  const stale=normalizeTabdealMacroResearchContext(base,{nowMs});
  assert.equal(stale.status,"DEGRADED");
  assert.equal(stale.globalRegime,"UNCONFIRMED");
  assert.equal(stale.events.length,0);
  const unsafe=normalizeTabdealMacroResearchContext({...base,orderAuthorized:true},{nowMs});
  assert.equal(unsafe.status,"UNAVAILABLE");
  assert.equal(unsafe.orderAuthorized,false);
  assert.equal(unsafe.liveTradingEnabled,false);
});


test("fresh degraded macro context remains available for research but cannot set market regime",()=>{
  const nowMs=Date.parse("2026-12-10T05:10:00.000Z");
  const result=normalizeTabdealMacroResearchContext({
    status:"DEGRADED",capturedAt:new Date(nowMs-60_000).toISOString(),
    globalRegime:"RISK_OFF",summaryFa:"Fresh event summary.",
    events:[{category:"INFLATION",horizon:"DAYS",headline:"CPI release",
      impacts:{gold:"UNCERTAIN",oil:"UNCERTAIN",usd:"BULLISH",riskAssets:"BEARISH",crypto:"UNCERTAIN"}}],
    upcomingEvents:[{name:"PPI",category:"INFLATION",country:"US",scheduledDate:"2026-12-15",
      scheduledAtMs:nowMs+5*86_400_000,timeZone:"America/New_York",timePrecision:"MINUTE"}],
    sourceHealthSummary:{freshPrimary:5,freshAggregated:4,successful:9},
    researchOnly:true,affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false
  },{nowMs});
  assert.equal(result.status,"DEGRADED");
  assert.equal(result.globalRegime,"UNCONFIRMED");
  assert.equal(result.summaryFa,"Fresh event summary.");
  assert.equal(result.events.length,1);
  assert.equal(result.upcomingEvents.length,1);
  assert.equal(result.affectsTradeDirection,false);
  assert.equal(result.orderAuthorized,false);
  assert.equal(result.liveTradingEnabled,false);
});


test("AI failure does not invalidate fresh shared macro context or headlines",()=>{
  const nowMs=Date.parse("2026-12-10T20:32:00.000Z");
  const result=normalizeTabdealMacroResearchContext({
    status:"RESEARCH_CONTEXT_READY",
    capturedAt:new Date(nowMs-30_000).toISOString(),
    globalRegime:"RISK_OFF",
    summaryFa:"",
    analysisStatus:"INVALID_OUTPUT",
    analysisAvailable:false,
    events:[],
    recentHeadlines:[{
      title:"Central bank policy update",
      source:"Federal Reserve",
      url:"https://www.federalreserve.gov/newsevents/test.htm",
      publishedAtMs:nowMs-20_000,
      capturedAtMs:nowMs-10_000
    }],
    upcomingEvents:[{
      name:"CPI release",category:"INFLATION",country:"US",
      scheduledDate:"2026-12-15",scheduledAtMs:nowMs+5*86_400_000,
      timeZone:"America/New_York",timePrecision:"MINUTE"
    }],
    sourceHealthSummary:{freshPrimary:10,freshAggregated:6,successful:16},
    researchOnly:true,affectsTradeDirection:false,
    orderAuthorized:false,liveTradingEnabled:false
  },{nowMs});
  assert.equal(result.status,"RESEARCH_CONTEXT_READY");
  assert.equal(result.globalRegime,"RISK_OFF");
  assert.equal(result.analysisStatus,"INVALID_OUTPUT");
  assert.equal(result.analysisAvailable,false);
  assert.equal(result.recentHeadlines.length,1);
  assert.equal(result.recentHeadlines[0].source,"Federal Reserve");
  assert.equal(result.sourceHealthSummary.freshPrimary,10);
  assert.equal(result.orderAuthorized,false);
  assert.equal(result.liveTradingEnabled,false);
});
test("forward markout elapsed time starts at the actual observation timestamp",()=>{
  const signalAtMs=Date.UTC(2026,11,1,8,0,30);
  const target=signalAtMs+5*60_000;
  const minuteBars=[
    {minute_open_ms:target-60_000,coverage_status:"no_trade",trade_count:0,close_price:"100"},
    {minute_open_ms:target,coverage_status:"complete",trade_count:3,close_price:"101"}
  ];
  const result=calculateDualMarketForwardMarkout({
    signalAtMs,horizonMinutes:5,entryPrice:100,frictionBps:90,minuteBars
  });
  assert.equal(result.status,"ready");
  assert.equal(result.targetCloseMs,target);
  assert.equal(result.actualElapsedMs,6*60_000);
  assert.ok(Math.abs(result.grossBps-100)<1e-8);
  assert.ok(Math.abs(result.netBps-10)<1e-8);
});

test("forward markout waits for a real trade candle and rejects invalid inputs",()=>{
  const signalAtMs=Date.UTC(2026,11,1,8,0,0);
  const pending=calculateDualMarketForwardMarkout({
    signalAtMs,horizonMinutes:5,entryPrice:100,frictionBps:80,
    minuteBars:[{minute_open_ms:signalAtMs+4*60_000,coverage_status:"no_trade",trade_count:0,close_price:"100"}]
  });
  assert.equal(pending.status,"pending");
  assert.equal(calculateDualMarketForwardMarkout({signalAtMs,horizonMinutes:0}).status,"blocked");
});

test("public market data fetch uses manual redirects and parses JSON",async()=>{
  let requestUrl=null,requestOptions=null;
  const payload=[{symbol:"BTCUSDT"}];
  const result=await getJson("https://api1.tabdeal.org/r/api/v1/exchangeInfo",
    async(url,options)=>{
      requestUrl=url;requestOptions=options;
      return {ok:true,status:200,json:async()=>payload};
    });
  assert.equal(requestUrl,"https://api1.tabdeal.org/r/api/v1/exchangeInfo");
  assert.equal(requestOptions.method,"GET");
  assert.equal(requestOptions.redirect,"manual");
  assert.deepEqual(result,payload);
});

test("public market data fetch rejects redirects rather than following them",async()=>{
  let jsonCalled=false;
  await assert.rejects(
    getJson("https://api1.tabdeal.org/r/api/v1/exchangeInfo",async(_url,options)=>{
      assert.equal(options.redirect,"manual");
      return {ok:false,status:302,json:async()=>{jsonCalled=true;return {};}};
    }),
    /dual_market_public_get_http_302/
  );
  assert.equal(jsonCalled,false);
});


test("opportunity summary separates gross forward markouts from costs and net results",async()=>{
  const report={
    universe:{evaluatedMarketCount:2,byQuoteAsset:{USDT:{markets:2},IRT:{markets:0}}},
    topCandidates:[],paperEligibleCount:0,timeframeCoverage:{},limitations:[],
    regimeSummary:{evaluatedMarkets:2,classifiedMarkets:1,
      byTrendState:{trending_up:1,trending_down:0,range:0,transition:0,insufficient_history:1}},
    marketRegimes:[{symbol:"BTCUSDT",quoteAsset:"USDT",quoteUnit:"USDT",
      status:"ready",primaryTimeframe:"5m",trendState:"trending_up",volatilityState:"high"}],
    execution:{paperOnly:true,liveTradingEnabled:false,automaticLiveTradingEnabled:false,
      privateAccountApiUsed:false,exchangeOrdersCreated:0,fundsMoved:false}
  };
  const groupRow={
    quote_asset:"USDT",strategy_family:"scalp_momentum",timeframe:"1m",signal_count:10,
    paper_eligible_count:2,avg_observed_move_bps:60,avg_friction_bps:88,
    marked_5m:8,avg_5m_gross_bps:55,avg_5m_net_bps:-33,avg_5m_elapsed_ms:360000,
    avg_5m_net_bps_per_hour:-330,wins_5m:2,
    marked_15m:7,avg_15m_gross_bps:105,avg_15m_net_bps:17,avg_15m_elapsed_ms:900000,
    avg_15m_net_bps_per_hour:68,wins_15m:4,
    marked_60m:5,avg_60m_gross_bps:140,avg_60m_net_bps:52,avg_60m_elapsed_ms:3600000,
    avg_60m_net_bps_per_hour:52,wins_60m:3
  };
  const recentRow={
    signal_id:"BTCUSDT:scalp_momentum:1m:1",symbol:"BTCUSDT",
    quote_asset:"USDT",quote_unit:"USDT",strategy_family:"scalp_momentum",
    timeframe:"1m",signal_at_ms:Date.UTC(2026,11,1,8,0,0),
    observed_move_bps:60,friction_bps:88,rank_score:70,paper_eligible:0,
    markout_5m_gross_bps:55,markout_5m_net_bps:-33,
    markout_15m_gross_bps:105,markout_15m_net_bps:17,
    markout_60m_gross_bps:null,markout_60m_net_bps:null
  };
  const db={
    prepare(sql){
      return {
        bind(){return this;},
        async first(){
          if(sql.includes("report_json"))return {
            generated_at_ms:Date.UTC(2026,11,1,9,0,0),
            report_json:JSON.stringify(report)
          };
          if(sql.includes("state_json"))return {state_json:null,updated_at_ms:0};
          throw new Error("unexpected_first_query");
        },
        async all(){
          if(sql.includes("GROUP BY quote_asset"))return {results:[groupRow]};
          if(sql.includes("SELECT signal_id"))return {results:[recentRow]};
          if(sql.includes("tabdeal_dual_market_paper_events"))return {results:[]};
          throw new Error("unexpected_all_query");
        }
      };
    }
  };
  const summary=await readTabdealDualMarketOpportunitySummary({DB:db});
  const family=summary.performanceByFamily[0];
  assert.deepEqual(summary.summary.regimeSummary,report.regimeSummary);
  assert.equal(summary.summary.marketRegimes[0].trendState,"trending_up");
  assert.equal(summary.summary.marketRegimes[0].primaryTimeframe,"5m");
  assert.equal(family.averageObservedMoveBps,60);
  assert.equal(family.averageFrictionBps,88);
  assert.equal(family.timeframe,"1m");
  assert.deepEqual(family.markouts.fiveMinute,{
    count:8,averageGrossBps:55,averageNetBps:-33,
    averageActualElapsedMs:360000,averageNetBpsPerElapsedHour:-330,
    netPositiveCount:2,netPositiveRatePct:25
  });
  assert.deepEqual(family.markouts.fifteenMinute,{
    count:7,averageGrossBps:105,averageNetBps:17,
    averageActualElapsedMs:900000,averageNetBpsPerElapsedHour:68,
    netPositiveCount:4,netPositiveRatePct:4/7*100
  });
  assert.deepEqual(family.markouts.sixtyMinute,{
    count:5,averageGrossBps:140,averageNetBps:52,
    averageActualElapsedMs:3600000,averageNetBpsPerElapsedHour:52,
    netPositiveCount:3,netPositiveRatePct:60
  });
  assert.match(summary.methodology.forwardHorizonEfficiency,/not a trade win rate/);
  assert.equal(summary.recentSignals[0].markouts.fiveMinuteGrossBps,55);
  assert.equal(summary.recentSignals[0].markouts.fiveMinuteNetBps,-33);
  assert.equal(summary.recentSignals[0].markouts.sixtyMinuteGrossBps,null);
});

test("future shared macro context is rejected",()=>{
  const nowMs=Date.parse("2026-12-10T04:55:00.000Z");
  const result=normalizeTabdealMacroResearchContext({
    status:"RESEARCH_CONTEXT_READY",capturedAt:new Date(nowMs+6*60_000).toISOString(),
    globalRegime:"RISK_ON",researchOnly:true,affectsTradeDirection:false,
    orderAuthorized:false,liveTradingEnabled:false
  },{nowMs});
  assert.equal(result.status,"UNAVAILABLE");
  assert.equal(result.reason,"macro_timestamp_in_future");
  assert.equal(result.globalRegime,"UNCONFIRMED");
});


test("forwards fresh Gate.io derivatives into the dual-market report as research-only context",()=>{
  const nowMs=Date.parse("2026-12-11T15:40:00.000Z");
  const source={
    status:"RESEARCH_CONTEXT_READY",
    capturedAt:new Date(nowMs-30_000).toISOString(),
    globalRegime:"RISK_OFF",
    researchOnly:true,affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false,
    cryptoDerivatives:{
      provider:"Gate.io API v4 public USDT perpetual futures",
      status:"READY",capturedAt:new Date(nowMs-30_000).toISOString(),ageMs:30_000,
      researchOnly:true,affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false,
      markets:[{
        symbol:"BTCUSDT",status:"READY",fundingRate:0.0001,markPrice:100,indexPrice:99.9,
        nextFundingTimeMs:nowMs+8*60*60_000,markIndexBasisBps:10,
        openInterestContracts:1000,openInterestValueUsd:100000,
        openInterestValue1hChangePct:1.5,takerBuySellRatio:1.2,
        takerLongSize:120,takerShortSize:100,
        checks:{premium:true,openInterest:true,taker:true,oiHistory:true},
        observedAtMs:{premium:nowMs-20_000,openInterest:nowMs-10_000,takerRatio:nowMs-10_000}
      }]
    }
  };
  const result=normalizeTabdealMacroResearchContext(source,{nowMs});
  assert.equal(result.status,"RESEARCH_CONTEXT_READY");
  assert.equal(result.globalRegime,"RISK_OFF");
  assert.equal(result.cryptoDerivatives.provider,"Gate.io API v4 public USDT perpetual futures");
  assert.equal(result.cryptoDerivatives.status,"READY");
  assert.equal(result.cryptoDerivatives.markets.length,1);
  assert.equal(result.cryptoDerivatives.markets[0].symbol,"BTCUSDT");
  assert.equal(result.cryptoDerivatives.markets[0].openInterestValueUsd,100000);
  assert.equal(result.cryptoDerivatives.markets[0].takerBuySellRatio,1.2);
  assert.equal(result.cryptoDerivatives.affectsTradeDirection,false);
  assert.equal(result.cryptoDerivatives.orderAuthorized,false);
  assert.equal(result.cryptoDerivatives.liveTradingEnabled,false);
  assert.equal(result.affectsTradeDirection,false);
  assert.equal(result.orderAuthorized,false);
  assert.equal(result.liveTradingEnabled,false);
});

test("rejects unknown, stale and incomplete Gate.io derivatives context without affecting macro status",()=>{
  const nowMs=Date.parse("2026-12-11T15:40:00.000Z");
  const valid={
    provider:"Gate.io API v4 public USDT perpetual futures",
    status:"READY",capturedAt:new Date(nowMs-30_000).toISOString(),ageMs:30_000,
    researchOnly:true,affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false,
    markets:[{
      symbol:"BTCUSDT",status:"READY",fundingRate:0.0001,markPrice:100,indexPrice:99.9,
      openInterestValueUsd:100000,openInterestValue1hChangePct:1.5,takerBuySellRatio:1.2,
      checks:{premium:true,openInterest:true,taker:true,oiHistory:true},
      observedAtMs:{premium:nowMs-20_000,openInterest:nowMs-10_000,takerRatio:nowMs-10_000}
    }]
  };
  const base={status:"RESEARCH_CONTEXT_READY",capturedAt:new Date(nowMs-30_000).toISOString(),
    globalRegime:"RISK_OFF",researchOnly:true,affectsTradeDirection:false,
    orderAuthorized:false,liveTradingEnabled:false};
  const unknown=normalizeTabdealMacroResearchContext({...base,cryptoDerivatives:{
    ...valid,provider:"Unknown public feed"
  }},{nowMs});
  assert.equal(unknown.status,"RESEARCH_CONTEXT_READY");
  assert.equal(unknown.cryptoDerivatives.status,"UNAVAILABLE");
  assert.equal(unknown.cryptoDerivatives.markets.length,0);

  const stale=normalizeTabdealMacroResearchContext({...base,cryptoDerivatives:{
    ...valid,capturedAt:new Date(nowMs-21*60_000).toISOString()
  }},{nowMs});
  assert.equal(stale.status,"RESEARCH_CONTEXT_READY");
  assert.equal(stale.cryptoDerivatives.status,"STALE");
  assert.equal(stale.cryptoDerivatives.markets.length,0);

  const incomplete=normalizeTabdealMacroResearchContext({...base,cryptoDerivatives:{
    ...valid,markets:[{...valid.markets[0],checks:{premium:true,openInterest:false,taker:true,oiHistory:false}}]
  }},{nowMs});
  assert.equal(incomplete.cryptoDerivatives.status,"PARTIAL");
  assert.equal(incomplete.cryptoDerivatives.markets[0].status,"PARTIAL");
  assert.equal(incomplete.orderAuthorized,false);

  const metricStale=normalizeTabdealMacroResearchContext({...base,cryptoDerivatives:{
    ...valid,markets:[{...valid.markets[0],
      observedAtMs:{premium:nowMs-21*60_000,openInterest:nowMs-10*60_000,takerRatio:nowMs-10*60_000}}]
  }},{nowMs});
  assert.equal(metricStale.status,"RESEARCH_CONTEXT_READY");
  assert.equal(metricStale.cryptoDerivatives.status,"PARTIAL");
  assert.equal(metricStale.cryptoDerivatives.markets[0].checks.premium,false);
  assert.equal(metricStale.cryptoDerivatives.orderAuthorized,false);
});
